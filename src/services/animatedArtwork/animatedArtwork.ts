/**
 * Apple Music 動態封面自動抓取（v2.8.1 第 19 條）。
 *
 * 資料來源：第三方公開服務 m8tec/apple-music-animated-artworks 的
 * 公開 API（只呼叫公開端點，不複製該專案程式碼）：
 *   GET https://artwork.m8tec.top/api/v1/artwork/search?artist={}&album={}
 * 實測回應（2026-12-18）：
 *   找到：{ "url": "<方形 HLS m3u8>", "url_tall": "<直式 HLS m3u8>",
 *           "artist": "...", "album": "...", "isCached": true }
 *   找不到：{ "message": "No animated artwork found." }
 * m3u8 指向 Apple 圖床（mvod.itunes.apple.com）。主清單含多個
 * 解析度變體（H.264 / HEVC）；變體清單是單一 fMP4 檔的
 * byte-range 分段（#EXT-X-MAP + #EXT-X-BYTERANGE 依序平鋪整檔），
 * 因此整檔下載即為可直接播放的 mp4，不需轉檔、不需 HLS 播放器。
 *
 * 本地零聯網原則不變：只有使用者主動按「抓動態封面」才連線；
 * 下載後的 mp4 存進 App 檔案目錄（原生 downloadArtwork），
 * 之後播放只讀本地檔，離線照樣動。歌手＋專輯名到檔案路徑的
 * 對應關係（mapping）以 echoSystem kv 持久化。
 *
 * 專輯資料夾裡已有本地動態影片時永遠優先用本地影片，
 * 抓取快取只是沒有本地影片時的補位。
 *
 * 地區：iTunes 搜尋／補齊預設台灣區（country=TW，設定可切換）。
 * 本服務的公開 API 不支援地區參數（2026-12-18 核實：專案 README
 * 只記載 artist／album 與 url 兩種查詢；實測帶 country=ZZ 也被
 * 忽略、回同一筆快取），因此動態封面以歌手＋專輯名查詢，
 * 名稱以本地標籤為準（經 iTunes 台灣區補齊的資料即台灣區名稱）。
 */
import { ref } from 'vue';
import { echoSystem, motionCoverNative } from '@/native/echoSystem';
import {
  ensureItunesMetaLoaded,
  getItunesMetaOverride,
} from '@/services/itunes/itunesMeta';
import {
  convertToTraditionalChars,
  ensureZhConvertLoaded,
  zhConvertVersion,
} from '@/utils/zhConvert';

export const ANIMATED_ARTWORK_API_BASE = 'https://artwork.m8tec.top/api/v1/artwork';

export type AnimatedArtworkErrorCode =
  | 'empty-query'
  | 'not-found'
  | 'network'
  | 'http'
  | 'parse'
  | 'unsupported'
  | 'download';

export class AnimatedArtworkError extends Error {
  code: AnimatedArtworkErrorCode;
  status?: number;
  constructor(code: AnimatedArtworkErrorCode, status?: number) {
    super(`animated-artwork:${code}`);
    this.name = 'AnimatedArtworkError';
    this.code = code;
    this.status = status;
  }
}

export interface AnimatedArtworkSearchResult {
  /** 方形版 HLS m3u8（可能為空字串）。 */
  squareUrl: string;
  /** 直式 tall 版 HLS m3u8（可能為空字串）。 */
  tallUrl: string;
  artist: string;
  album: string;
}

export interface AnimatedArtworkRecord {
  /** 對應鍵（animatedArtworkCacheKey）。 */
  key: string;
  artist: string;
  album: string;
  /** 已下載的方形 mp4 本地路徑。 */
  squarePath?: string;
  /** 已下載的直式 mp4 本地路徑。 */
  tallPath?: string;
  /** 來源 m3u8（僅供追溯，播放不載入）。 */
  squareSourceUrl?: string;
  tallSourceUrl?: string;
  bytes: number;
  updatedAt: number;
}

// ---------------------------------------------------------------------------
// 純函式：查詢網址 / 回應解析（容錯多種欄位名）/ 快取鍵
// ---------------------------------------------------------------------------

export function buildArtworkSearchUrl(artist: string, album: string): string {
  const params = new URLSearchParams({
    artist: String(artist || '').trim(),
    album: String(album || '').trim(),
  });
  return `${ANIMATED_ARTWORK_API_BASE}/search?${params.toString()}`;
}

function httpsUrlOrEmpty(raw: unknown): string {
  const clean = typeof raw === 'string' ? raw.trim() : '';
  return /^https:\/\//i.test(clean) ? clean : '';
}

function pickField(obj: Record<string, unknown>, names: string[]): unknown {
  for (const name of names) {
    if (obj[name] !== undefined && obj[name] !== null && obj[name] !== '') return obj[name];
  }
  return undefined;
}

/**
 * 解析搜尋回應。容錯：外層可能包 data / result / artwork；
 * 方形欄位名 url / squareUrl / square_url / artworkUrl；
 * 直式欄位名 url_tall / urlTall / tallUrl / tall_url。
 * 找不到（只有 message）或兩種版本皆缺時回 null。
 */
export function parseArtworkSearchResponse(raw: unknown): AnimatedArtworkSearchResult | null {
  if (!raw || typeof raw !== 'object') return null;
  let obj = raw as Record<string, unknown>;
  for (const wrapper of ['data', 'result', 'artwork']) {
    const inner = obj[wrapper];
    if (inner && typeof inner === 'object' && !Array.isArray(inner)) {
      obj = inner as Record<string, unknown>;
      break;
    }
  }
  const squareUrl = httpsUrlOrEmpty(
    pickField(obj, ['url', 'squareUrl', 'square_url', 'artworkUrl', 'animatedArtworkUrl']),
  );
  const tallUrl = httpsUrlOrEmpty(
    pickField(obj, ['url_tall', 'urlTall', 'tallUrl', 'tall_url', 'tallArtworkUrl']),
  );
  if (!squareUrl && !tallUrl) return null;
  return {
    squareUrl,
    tallUrl,
    artist: typeof obj.artist === 'string' ? obj.artist.trim() : '',
    album: typeof obj.album === 'string' ? obj.album.trim() : '',
  };
}

/**
 * 快取鍵正規化（v2.8.2 強化）：NFKC、全形轉半形、簡體字形折疊成
 * 繁體（只做字形 s2t，不做詞彙轉換，歌手名不會被改壞）、小寫、
 * 標點轉空白、空白摺疊。抓取時存的歌手／專輯名與播放時歌曲標籤
 * 常差在簡繁、標點與大小寫（例如專輯頁用顯示名抓取、播放用原始
 * 標籤查詢），舊版只做 NFKC＋小寫，鍵一差就查不到快取，封面
 * 看起來就像沒抓過。字典未載入時先原樣比對，載入後
 * zhConvertVersion 遞增，讀取端 computed 會自動重查。
 */
export function normalizeArtworkName(raw: string): string {
  return convertToTraditionalChars(String(raw || '').normalize('NFKC'))
    .toLowerCase()
    .replace(/['’`]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function animatedArtworkCacheKey(artist: string, album: string): string {
  return `${normalizeArtworkName(artist)}|${normalizeArtworkName(album)}`;
}

/**
 * 主歌手名：去掉 feat.／featuring 段與合唱分隔後的第一位。
 * 專輯歌手常寫全名、單曲標籤常帶 feat.，兩邊取主歌手才對得上。
 */
export function primaryArtworkArtist(raw: string): string {
  const clean = String(raw || '').normalize('NFKC');
  const withoutFeat = clean
    .replace(/[（(][^）)]*\b(?:feat\.?|featuring|ft\.)\b[^）)]*[）)]/gi, ' ')
    .split(/\b(?:feat\.?|featuring|ft\.)\b/i)[0];
  const first = withoutFeat.split(/[、&/／×]/)[0] || '';
  return normalizeArtworkName(first);
}

const ALBUM_EDITION_SUFFIX_RE =
  /\s*[-–—]\s*(?:single|ep|deluxe(?:\s+edition)?|remaster(?:ed)?(?:\s+\d{4})?|explicit|clean|bonus\s+track\s+version)\s*$/i;
const ALBUM_EDITION_PAREN_RE =
  /[（([][^）)\]]*(?:deluxe|remaster|explicit|豪華|豪华|精裝|精装|特別|特别|限定|紀念|纪念)[^）)\]]*[）)\]]/gi;

/**
 * 專輯名核心：去掉版次尾綴（- Single／- EP／(Deluxe Edition)／
 * （豪華版）等）。本地標籤與 Apple 發行名常差在版次標示，
 * 動態封面是同一張，不該因此查不到。
 */
export function artworkAlbumCore(raw: string): string {
  let clean = String(raw || '').normalize('NFKC').trim();
  clean = clean.replace(ALBUM_EDITION_PAREN_RE, ' ');
  let prev = '';
  while (prev !== clean) {
    prev = clean;
    clean = clean.replace(ALBUM_EDITION_SUFFIX_RE, '').trim();
  }
  return normalizeArtworkName(clean);
}

/**
 * 快取紀錄比對分數（0 = 不對應）。以紀錄存的原始歌手／專輯名
 * 重新正規化比對，不依賴存下來的 key 字串，因此正規化規則
 * 升級後舊紀錄照樣查得到：
 * 100 歌手＋專輯正規化後完全相同
 *  80 主歌手相同＋專輯核心相同（feat.／版次差異）
 *  60 專輯核心相同＋歌手名互含（例如副標題帶「歌手 · 12 首」）
 */
export function animatedArtworkMatchScore(
  record: Pick<AnimatedArtworkRecord, 'artist' | 'album'>,
  artist: string,
  album: string,
): number {
  const queryArtist = normalizeArtworkName(artist);
  const queryAlbum = normalizeArtworkName(album);
  if (!queryArtist || !queryAlbum) return 0;
  const recordArtist = normalizeArtworkName(record.artist);
  const recordAlbum = normalizeArtworkName(record.album);
  if (recordArtist === queryArtist && recordAlbum === queryAlbum) return 100;
  const queryCore = artworkAlbumCore(album);
  const recordCore = artworkAlbumCore(record.album);
  if (!queryCore || queryCore !== recordCore) return 0;
  const queryPrimary = primaryArtworkArtist(artist);
  const recordPrimary = primaryArtworkArtist(record.artist);
  if (queryPrimary && queryPrimary === recordPrimary) return 80;
  if (
    recordArtist &&
    (recordArtist.includes(queryArtist) || queryArtist.includes(recordArtist))
  ) {
    return 60;
  }
  return 0;
}

/** 在紀錄清單中找最對應的一筆（分數最高；同分取最新抓取）。 */
export function matchAnimatedArtworkRecord(
  list: readonly AnimatedArtworkRecord[],
  artist: string,
  album: string,
  minScore = 60,
): AnimatedArtworkRecord | null {
  let best: AnimatedArtworkRecord | null = null;
  let bestScore = 0;
  for (const record of list) {
    const score = animatedArtworkMatchScore(record, artist, album);
    if (score < minScore) continue;
    if (
      score > bestScore ||
      (score === bestScore && best !== null && record.updatedAt > best.updatedAt)
    ) {
      best = record;
      bestScore = score;
    }
  }
  return best;
}

/**
 * 對應快取檔的候選鍵：抓取時以當下輸入的歌手／專輯名算雜湊，
 * 播放標籤常差在 feat.、版次尾綴或英文名。把這些等價寫法都
 * 列成候選鍵，檔名只要命中任一候選，就是這張專輯的對應檔——
 * mapping 紀錄遺失／對不上時，有對應影片檔就認來源，
 * 不再出現「診斷來源無、aa-…-square.mp4 卻在」的矛盾。
 */
export function animatedArtworkCandidateKeys(
  artist: string,
  album: string,
  artistEnglishName?: string | null,
): string[] {
  const artistForms = new Set<string>();
  for (const raw of [artist, artistEnglishName || '']) {
    if (!String(raw || '').trim()) continue;
    const normalized = normalizeArtworkName(raw);
    if (normalized) artistForms.add(normalized);
    const primary = primaryArtworkArtist(raw);
    if (primary) artistForms.add(primary);
  }
  const albumForms = new Set<string>();
  const normalizedAlbum = normalizeArtworkName(album);
  if (normalizedAlbum) albumForms.add(normalizedAlbum);
  const albumCore = artworkAlbumCore(album);
  if (albumCore) albumForms.add(albumCore);
  const keys: string[] = [];
  for (const a of artistForms) {
    for (const b of albumForms) keys.push(`${a}|${b}`);
  }
  return keys;
}

/** 快取檔名：雙雜湊避免歌手／專輯名的特殊字元與碰撞。 */
export function animatedArtworkFileName(key: string, variant: 'square' | 'tall'): string {
  let djb2 = 5381;
  let fnv = 0x811c9dc5;
  for (let i = 0; i < key.length; i += 1) {
    const c = key.charCodeAt(i);
    djb2 = ((djb2 << 5) + djb2 + c) >>> 0;
    fnv = Math.imul(fnv ^ c, 0x01000193) >>> 0;
  }
  const hash = `${djb2.toString(16).padStart(8, '0')}${fnv.toString(16).padStart(8, '0')}`;
  return `aa-${hash}-${variant}.mp4`;
}

// ---------------------------------------------------------------------------
// 純函式：HLS 主清單變體選擇 / 媒體清單單檔判定
// ---------------------------------------------------------------------------

export interface HlsVariant {
  uri: string;
  width: number;
  height: number;
  bandwidth: number;
  codecs: string;
}

function parseHlsAttributes(line: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const body = line.slice(line.indexOf(':') + 1);
  const re = /([A-Z0-9_-]+)=("[^"]*"|[^,]*)/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(body)) !== null) {
    attrs[m[1].toUpperCase()] = m[2].replace(/^"|"$/g, '');
  }
  return attrs;
}

function resolveUri(uri: string, baseUrl: string): string {
  try {
    return new URL(uri, baseUrl).toString();
  } catch {
    return uri;
  }
}

/** 解析主清單的 #EXT-X-STREAM-INF 變體（略過 I-frame trick-play）。 */
export function parseHlsMasterPlaylist(text: string, baseUrl: string): HlsVariant[] {
  const lines = String(text || '').split(/\r?\n/);
  const variants: HlsVariant[] = [];
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i].trim();
    if (!line.startsWith('#EXT-X-STREAM-INF')) continue;
    const attrs = parseHlsAttributes(line);
    let uri = '';
    for (let j = i + 1; j < lines.length; j += 1) {
      const next = lines[j].trim();
      if (!next) continue;
      if (!next.startsWith('#')) uri = next;
      break;
    }
    if (!uri) continue;
    const res = /^(\d+)x(\d+)$/.exec(attrs.RESOLUTION || '');
    variants.push({
      uri: resolveUri(uri, baseUrl),
      width: res ? Number(res[1]) : 0,
      height: res ? Number(res[2]) : 0,
      bandwidth: Number(attrs.BANDWIDTH || attrs['AVERAGE-BANDWIDTH'] || 0) || 0,
      codecs: attrs.CODECS || '',
    });
  }
  return variants;
}

/**
 * 選變體：優先 H.264（avc1，相容性最佳；HEVC 原生也能播但
 * 桌面 WebView 不行），在長邊不超過上限（預設 1080）的變體中
 * 取面積最大者；全部超過上限時取面積最小者。無變體回 null。
 */
export function pickHlsVariant(
  variants: HlsVariant[],
  maxDimension = 1080,
): HlsVariant | null {
  const usable = variants.filter((v) => v.uri && v.width > 0 && v.height > 0);
  const pool = usable.length ? usable : variants.filter((v) => v.uri);
  if (!pool.length) return null;
  const h264 = pool.filter((v) => /(^|,)\s*avc1/i.test(v.codecs));
  const candidates = h264.length ? h264 : pool;
  const area = (v: HlsVariant) => v.width * v.height;
  const withinCap = candidates.filter((v) => Math.max(v.width, v.height) <= maxDimension);
  if (withinCap.length) {
    return [...withinCap].sort((a, b) => area(b) - area(a) || b.bandwidth - a.bandwidth)[0];
  }
  return [...candidates].sort((a, b) => area(a) - area(b) || a.bandwidth - b.bandwidth)[0];
}

export interface HlsSingleFile {
  /** 可整檔下載的 mp4 網址。 */
  fileUrl: string;
  /** 清單宣告的總位元組數（未知為 0）。 */
  totalBytes: number;
}

/**
 * 判定媒體清單是否為「單一 fMP4 檔的 byte-range 平鋪」：
 * #EXT-X-MAP 初始化段與所有分段指向同一檔、範圍自 0 起
 * 依序相連。成立時整檔下載即完整 mp4；多檔分段或範圍不連續
 * 回 null（不硬湊，避免下載出播不了的檔案）。
 * 單一分段且無 byte-range 時，該分段本身就是整檔。
 */
export function parseHlsSingleFile(text: string, baseUrl: string): HlsSingleFile | null {
  const lines = String(text || '').split(/\r?\n/);
  interface Range {
    uri: string;
    start: number;
    length: number;
  }
  const ranges: Range[] = [];
  let pendingRange: { length: number; start: number } | null = null;
  let segmentCount = 0;
  let lastSegmentUri = '';

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    if (line.startsWith('#EXT-X-MAP')) {
      const attrs = parseHlsAttributes(line);
      if (!attrs.URI) return null;
      const range = parseByteRange(attrs.BYTERANGE);
      if (!range) return null;
      ranges.push({ uri: resolveUri(attrs.URI, baseUrl), ...range });
    } else if (line.startsWith('#EXT-X-BYTERANGE')) {
      pendingRange = parseByteRange(line.slice(line.indexOf(':') + 1));
      if (!pendingRange) return null;
    } else if (!line.startsWith('#')) {
      segmentCount += 1;
      lastSegmentUri = resolveUri(line, baseUrl);
      if (pendingRange) {
        ranges.push({ uri: lastSegmentUri, ...pendingRange });
        pendingRange = null;
      }
    }
  }

  if (!ranges.length) {
    // 無 byte-range：只有單一分段時才等同整檔。
    if (segmentCount === 1 && lastSegmentUri) return { fileUrl: lastSegmentUri, totalBytes: 0 };
    return null;
  }
  const fileUrl = ranges[0].uri;
  let expectedStart = 0;
  let totalBytes = 0;
  for (const range of ranges) {
    if (range.uri !== fileUrl) return null;
    if (range.start !== expectedStart) return null;
    expectedStart += range.length;
    totalBytes += range.length;
  }
  return { fileUrl, totalBytes };
}

function parseByteRange(raw: string | undefined): { length: number; start: number } | null {
  const m = /^(\d+)@(\d+)$/.exec(String(raw || '').trim());
  if (!m) return null;
  return { length: Number(m[1]), start: Number(m[2]) };
}

// ---------------------------------------------------------------------------
// 純函式：方形／直式選擇與本地影片優先
// ---------------------------------------------------------------------------

export type MotionCoverSurface = 'square' | 'tall';

export interface MotionCoverPair {
  square: string;
  tall: string;
  /** 是否來自抓取快取（false = 專輯資料夾本地影片或無影片）。 */
  fromCache: boolean;
}

/** 依顯示區域選版本，缺該版本時退回另一版本。 */
export function pickMotionCoverSrc(pair: MotionCoverPair, surface: MotionCoverSurface): string {
  if (surface === 'tall') return pair.tall || pair.square;
  return pair.square || pair.tall;
}

/**
 * 解析一首歌／一張專輯的動態封面雙版本：
 * 專輯資料夾本地影片優先（方形與直式都用它），
 * 沒有本地影片才用抓取快取的方形／直式 mp4。
 */
export function resolveMotionCoverPair(
  input: { localMotionCover?: string | null },
  record: AnimatedArtworkRecord | null | undefined,
): MotionCoverPair {
  const local = String(input.localMotionCover || '').trim();
  if (local) return { square: local, tall: local, fromCache: false };
  if (record && (record.squarePath || record.tallPath)) {
    return {
      square: record.squarePath || '',
      tall: record.tallPath || '',
      fromCache: true,
    };
  }
  return { square: '', tall: '', fromCache: false };
}

/** 原生快取目錄裡實際存在的動態封面檔（listArtworkCache 回報）。 */
export interface AnimatedArtworkCacheFile {
  fileName: string;
  path: string;
  bytes: number;
}

export type MotionCoverSourceKind = 'local' | 'cache' | 'none';

/**
 * 統一動態封面來源（Apple EditorialVideo 模型：靜幀 poster 與
 * 影片同框同模型，來源判定只有一處）。播放介面、專輯頁、迷你
 * 播放器與診斷面板都讀這份結果，不再各自推導而互相矛盾：
 * kind=none 就是只顯示靜態封面，絕不亂載入任何影片。
 */
export interface MotionCoverSource {
  pair: MotionCoverPair;
  kind: MotionCoverSourceKind;
  /** 代表檔名（tall 優先，其次 square；無來源為空字串）。 */
  fileName: string;
  /** 來源是靠快取目錄裡的對應檔認出（mapping 缺失／對不上）。 */
  fromCacheFile: boolean;
}

export function motionCoverFileNameOf(raw: string): string {
  const last = String(raw || '').split('/').pop() || '';
  try {
    return decodeURIComponent(last);
  } catch {
    return last;
  }
}

/**
 * 只憑快取目錄檔案清單認來源：候選鍵算出的檔名實際存在，
 * 就是這張專輯的方形／直式動態封面。mapping 遺失、歌手名
 * 寫法不同（feat.／版次／英文名）都靠這裡補回。
 */
export function pairFromCacheFiles(
  artist: string,
  album: string,
  artistEnglishName: string | null | undefined,
  files: readonly AnimatedArtworkCacheFile[],
): MotionCoverPair {
  const byName = new Map(files.map((f) => [f.fileName, f.path]));
  const keys = animatedArtworkCandidateKeys(artist, album, artistEnglishName);
  const find = (variant: 'square' | 'tall'): string => {
    for (const key of keys) {
      const path = byName.get(animatedArtworkFileName(key, variant));
      if (path) return path;
    }
    return '';
  };
  const square = find('square');
  const tall = find('tall');
  if (!square && !tall) return { square: '', tall: '', fromCache: false };
  return { square, tall, fromCache: true };
}

export interface ArtworkLookupForms {
  artists: string[];
  albums: string[];
}

/**
 * 快取對應的查詢名稱形式：歌曲標籤之外，iTunes 補齊覆寫紀錄裡的
 * 歌手／專輯／英文名也要算——顯示層（播放頁、歌曲列）都讀覆寫
 * 紀錄，唯獨來源判定只看標籤時，抓取當下用補齊名稱存的快取在
 * 播放時就對不上，診斷只剩「來源：無、未找到影片」。
 * override 參數供測試注入；省略時讀覆寫紀錄（純本地 kv）。
 */
export function animatedArtworkLookupForms(
  song: MotionCoverSongInput,
  override?: {
    artist?: string | null;
    album?: string | null;
    artistEnglishName?: string | null;
  } | null,
): ArtworkLookupForms {
  const forms = (values: Array<string | null | undefined>): string[] => {
    const out: string[] = [];
    for (const value of values) {
      const clean = String(value || '').trim();
      if (clean && !out.includes(clean)) out.push(clean);
    }
    return out;
  };
  if (!song) return { artists: [], albums: [] };
  const record =
    override === undefined
      ? getItunesMetaOverride(
          song as Parameters<typeof getItunesMetaOverride>[0],
        )
      : override;
  return {
    artists: forms([
      song.artist,
      song.artistEnglishName,
      record?.artist,
      record?.artistEnglishName,
    ]),
    albums: forms([song.album, record?.album]),
  };
}

/**
 * 原生播放器目前載著的檔是否屬於這首歌的來源。切歌後播放器
 * 保溫殘留上一首的 aa-… 檔時回 false，診斷據此標「殘留、
 * 非目前歌曲」，不把殘留檔誤認成目前來源、也不誤報來源無
 * 卻有檔案的矛盾。
 */
export function isNativeMotionCoverFileForSong(
  nativeFileName: string,
  song: MotionCoverSongInput,
  pair: MotionCoverPair,
): boolean {
  const name = motionCoverFileNameOf(nativeFileName);
  if (!name || !song) return false;
  if (
    name === motionCoverFileNameOf(pair.square) ||
    name === motionCoverFileNameOf(pair.tall)
  ) {
    return true;
  }
  const { artists, albums } = animatedArtworkLookupForms(song);
  return artists.some((artist) =>
    albums.some((album) =>
      animatedArtworkCandidateKeys(artist, album).some(
        (key) =>
          name === animatedArtworkFileName(key, 'square') ||
          name === animatedArtworkFileName(key, 'tall'),
      ),
    ),
  );
}

// ---------------------------------------------------------------------------
// Mapping 持久化（echoSystem kv，與 iTunes 覆寫紀錄同一模式）
// ---------------------------------------------------------------------------

const STORAGE_KEY = 'animated-artwork.cache.v2';
const LEGACY_STORAGE_KEY = 'animated-artwork.cache.v1';

/** 快取版本號：顯示層 computed 讀它即可在抓取／清除後自動更新。 */
export const animatedArtworkVersion = ref(0);

let records: AnimatedArtworkRecord[] = [];
let loaded = false;
let loadPromise: Promise<void> | null = null;
// 快取目錄實際檔案（原生 listArtworkCache）。loaded 旗標分開記：
// 桌面／非原生拿不到清單時不拿空清單去否定 mapping 紀錄。
let cacheFiles: AnimatedArtworkCacheFile[] = [];
let cacheFilesLoaded = false;

/**
 * 重新讀原生快取目錄清單（診斷重新偵測、抓取／清除後呼叫）。
 * 清單是「有對應影片檔就認來源」的依據，必須與磁碟同步。
 */
export async function refreshAnimatedArtworkCacheFiles(): Promise<void> {
  const files = await motionCoverNative.listArtworkCache().catch(() => null);
  if (!files) return;
  cacheFiles = files;
  cacheFilesLoaded = true;
  animatedArtworkVersion.value += 1;
}

function sanitizeRecord(raw: unknown): AnimatedArtworkRecord | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const key = typeof obj.key === 'string' ? obj.key.trim() : '';
  if (!key) return null;
  const str = (v: unknown) =>
    typeof v === 'string' && v.trim() ? v.trim() : undefined;
  const squarePath = str(obj.squarePath);
  const tallPath = str(obj.tallPath);
  if (!squarePath && !tallPath) return null;
  return {
    key,
    artist: str(obj.artist) || '',
    album: str(obj.album) || '',
    squarePath,
    tallPath,
    squareSourceUrl: str(obj.squareSourceUrl),
    tallSourceUrl: str(obj.tallSourceUrl),
    bytes: Number(obj.bytes) || 0,
    updatedAt: Number(obj.updatedAt) || 0,
  };
}

/** 載入 mapping（只載一次；壞資料丟棄）。純本地讀取，不連網。 */
export function ensureAnimatedArtworkLoaded(): Promise<void> {
  if (loaded) return Promise.resolve();
  if (!loadPromise) {
    loadPromise = (async () => {
      // 清掉舊版錯誤快取（可能含不對應專輯的動態封面）：刪舊 mapping
      // 與原生檔案，之後只認嚴格對應的新抓取。
      const legacy = await echoSystem.kvGetJson<unknown[]>(LEGACY_STORAGE_KEY, []).catch(() => []);
      if (Array.isArray(legacy) && legacy.length) {
        await echoSystem.kvDelete(LEGACY_STORAGE_KEY).catch(() => undefined);
        if (motionCoverNative.isSupported()) {
          await motionCoverNative.clearArtworkCache().catch(() => undefined);
        }
      }
      return echoSystem.kvGetJson<unknown[]>(STORAGE_KEY, []);
    })()
      .then(async (raw) => {
        records = (Array.isArray(raw) ? raw : [])
          .map(sanitizeRecord)
          .filter((r): r is AnimatedArtworkRecord => Boolean(r));
        loaded = true;
        animatedArtworkVersion.value += 1;
        // mapping 與磁碟檔案一起載入，來源判定才統一：
        // 紀錄指向已刪檔不算來源，目錄裡的對應檔直接認來源。
        await refreshAnimatedArtworkCacheFiles();
      })
      .catch(() => {
        records = [];
        loaded = true;
      });
  }
  return loadPromise;
}

/** 查已抓取的紀錄（同步讀記憶體；先 ensureAnimatedArtworkLoaded）。 */
export function getAnimatedArtworkRecord(
  artist: string,
  album: string,
): AnimatedArtworkRecord | null {
  // 簡繁字典載入後正規化結果會變；讀版本號讓 computed 重查，
  // 並主動觸發字典載入（本地檔案，不連網）。
  void zhConvertVersion.value;
  void ensureZhConvertLoaded();
  if (!String(artist || '').trim() || !String(album || '').trim()) return null;
  return matchAnimatedArtworkRecord(records, artist, album, 80);
}

/** 目前快取紀錄筆數（診斷顯示用；同步讀記憶體）。 */
export function animatedArtworkRecordCount(): number {
  void animatedArtworkVersion.value;
  return records.length;
}

/**
 * 一首歌的動態封面雙版本（所有播放介面共用，v2.8.2）：
 * 本地影片優先，沒有才用抓取快取。歌手名查不到時再用英文名
 * 查一次（抓取時可能用 Apple 英文名、標籤是中文名，反之亦然）。
 * 呼叫端仍負責 motionCoverEnabled 與 isLocalSong 守衛。
 * 直屏沉浸、方形框、歌詞迷你封面、橫屏、3D 封面牆都走這裡，
 * 避免某個介面只看本地影片、抓了快取卻在該介面靜態。
 */
/**
 * 本地動態封面嚴格對應檢查（真機樓梯照片亂載入根治）：
 * 只有明確封面命名（cover/artwork/animated/motion/front/folder）
 * 或檔名含專輯名才算對應來源；解析度命名、任意影片一律不用，
 * 只顯示靜態封面。舊掃描存下的錯誤 motionCover 在此擋掉，
 * 不需重新掃描即清掉錯誤指派。
 */
export function isExplicitLocalMotionCover(src: string, album: string): boolean {
  const clean = String(src || '').trim();
  if (!clean) return false;
  let name = clean.split('/').pop() || '';
  try { name = decodeURIComponent(name); } catch { /* keep raw */ }
  const base = name.replace(/\.[^.]+$/, '').trim().toLowerCase();
  if (['cover', 'folder', 'artwork', 'animated', 'motion', 'front', 'tall', 'square'].includes(base)) return true;
  const tokens = base.split(/[^a-z0-9]+/).filter(Boolean);
  if (tokens.some((t) => ['cover', 'artwork', 'animated', 'motion', 'front', 'folder'].includes(t))) return true;
  // 1.0.27 連寫命名（animatedartwork／motioncover／albumcover／coverart）
  const joined = tokens.join('');
  if (['animatedartwork', 'motioncover', 'albumcover', 'coverart', 'animatedcover'].some((k) => joined.includes(k))) return true;
  if (tokens.some((t) => ['tall', 'square'].includes(t)) && tokens.length <= 3) return true;
  const albumCore = artworkAlbumCore(album || '');
  // 1.0.27 分隔符差異（底線/連字號/空格）不該檢測不到：去空白再比
  const baseNorm = normalizeArtworkName(base);
  if (albumCore.length >= 2 && (baseNorm.includes(albumCore) || baseNorm.replace(/ /g, '').includes(albumCore.replace(/ /g, '')))) return true;
  return false;
}

export type MotionCoverSongInput =
  | {
      motionCover?: string | null;
      motionCoverSquare?: string | null;
      motionCoverTall?: string | null;
      artist?: string | null;
      album?: string | null;
      artistEnglishName?: string | null;
      /** 以下供 iTunes 補齊覆寫紀錄對應查詢（名稱形式補齊）。 */
      id?: string | null;
      hash?: string | null;
      localFilePath?: string | null;
      resolvedUrl?: string | null;
    }
  | null
  | undefined;

/**
 * 統一來源判定（所有表面共用）：本地明確封面影片優先；
 * 其次抓取快取——mapping 紀錄與磁碟檔案互相校驗，紀錄指向
 * 已不存在的檔不算來源（不載入死檔卡 BUFFERING），目錄裡
 * 有對應 aa-… 檔就直接認來源（mapping 遺失也救得回）。
 * 都沒有就是 kind=none，只顯示靜態封面、不亂載入。
 * files 參數供測試注入；省略時用已載入的原生快取清單。
 */
export function motionCoverSourceForSong(
  song: MotionCoverSongInput,
  animatedArtworkEnabled: boolean,
  files?: readonly AnimatedArtworkCacheFile[],
): MotionCoverSource {
  void animatedArtworkVersion.value;
  const none: MotionCoverSource = {
    pair: { square: '', tall: '', fromCache: false },
    kind: 'none',
    fileName: '',
    fromCacheFile: false,
  };
  if (!song) return none;
  const localSquare = isExplicitLocalMotionCover(song.motionCoverSquare || '', song.album || '')
    ? String(song.motionCoverSquare || '').trim() : '';
  const localTall = isExplicitLocalMotionCover(song.motionCoverTall || '', song.album || '')
    ? String(song.motionCoverTall || '').trim() : '';
  const localOk = isExplicitLocalMotionCover(song.motionCover || '', song.album || '');
  if (localSquare || localTall || (localOk && song.motionCover)) {
    const generic = localOk ? String(song.motionCover || '').trim() : '';
    const pair: MotionCoverPair = {
      square: localSquare || generic || localTall,
      tall: localTall || generic || localSquare,
      fromCache: false,
    };
    return {
      pair,
      kind: 'local',
      fileName: motionCoverFileNameOf(pair.tall || pair.square),
      fromCacheFile: false,
    };
  }
  if (!animatedArtworkEnabled) return none;
  const knownFiles = files ?? (cacheFilesLoaded ? cacheFiles : undefined);
  // 覆寫紀錄載入後 itunesMetaVersion 遞增，讀取端 computed 重查，
  // 補齊名稱形式才會進到對應判定（純本地 kv，不連網）。
  void ensureItunesMetaLoaded();
  const { artists, albums } = animatedArtworkLookupForms(song);
  let record: AnimatedArtworkRecord | null = null;
  for (const artist of artists) {
    for (const album of albums) {
      record = getAnimatedArtworkRecord(artist, album);
      if (record) break;
    }
    if (record) break;
  }
  if (record && (record.squarePath || record.tallPath)) {
    let pair = resolveMotionCoverPair({}, record);
    if (knownFiles) {
      // 與磁碟校驗：只保留實際存在的版本，兩版都沒了就退到
      // 對應檔認來源，不把已刪檔送進播放器。
      const existing = new Set(knownFiles.map((f) => f.fileName));
      pair = {
        square:
          pair.square && existing.has(motionCoverFileNameOf(pair.square))
            ? pair.square
            : '',
        tall:
          pair.tall && existing.has(motionCoverFileNameOf(pair.tall)) ? pair.tall : '',
        fromCache: true,
      };
    }
    if (pair.square || pair.tall) {
      return {
        pair,
        kind: 'cache',
        fileName: motionCoverFileNameOf(pair.tall || pair.square),
        fromCacheFile: false,
      };
    }
  }
  if (knownFiles?.length) {
    // 所有名稱形式（標籤／英文名／iTunes 補齊名）逐一認對應檔，
    // 方形與直式可能分別以不同形式存檔，合併成同一組 pair。
    const pair: MotionCoverPair = { square: '', tall: '', fromCache: true };
    for (const artist of artists) {
      for (const album of albums) {
        const foundPair = pairFromCacheFiles(artist, album, null, knownFiles);
        if (!pair.square && foundPair.square) pair.square = foundPair.square;
        if (!pair.tall && foundPair.tall) pair.tall = foundPair.tall;
      }
    }
    if (pair.square || pair.tall) {
      return {
        pair,
        kind: 'cache',
        fileName: motionCoverFileNameOf(pair.tall || pair.square),
        fromCacheFile: true,
      };
    }
  }
  return none;
}

export function motionCoverPairForSong(
  song: MotionCoverSongInput,
  animatedArtworkEnabled: boolean,
): MotionCoverPair {
  return motionCoverSourceForSong(song, animatedArtworkEnabled).pair;
}

async function persistRecords(): Promise<void> {
  await echoSystem.kvSetJson(STORAGE_KEY, records);
  animatedArtworkVersion.value += 1;
}

// ---------------------------------------------------------------------------
// 抓取流程（使用者主動觸發才呼叫）
// ---------------------------------------------------------------------------

export type ArtworkFetchImpl = (url: string, init?: { signal?: AbortSignal }) => Promise<{
  ok: boolean;
  status: number;
  json: () => Promise<unknown>;
  text: () => Promise<string>;
}>;

export type ArtworkDownloadImpl = (
  url: string,
  fileName: string,
) => Promise<{ path: string; bytes: number }>;

export interface FetchAnimatedArtworkDeps {
  fetchImpl?: ArtworkFetchImpl;
  downloadImpl?: ArtworkDownloadImpl;
  maxDimension?: number;
}

const FETCH_TIMEOUT_MS = 20000;

async function fetchWithTimeout(
  fetchImpl: ArtworkFetchImpl,
  url: string,
): Promise<Awaited<ReturnType<ArtworkFetchImpl>>> {
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = controller
    ? setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS)
    : null;
  try {
    return await fetchImpl(url, controller ? { signal: controller.signal } : undefined);
  } catch {
    throw new AnimatedArtworkError('network');
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** m3u8（主清單或媒體清單）解析成可整檔下載的 mp4 網址。 */
async function resolveDownloadableMp4(
  fetchImpl: ArtworkFetchImpl,
  playlistUrl: string,
  maxDimension: number,
): Promise<string> {
  if (/\.mp4($|\?)/i.test(playlistUrl)) return playlistUrl;
  const res = await fetchWithTimeout(fetchImpl, playlistUrl);
  if (!res.ok) throw new AnimatedArtworkError('http', res.status);
  const text = await res.text().catch(() => '');
  if (!text.includes('#EXTM3U')) throw new AnimatedArtworkError('parse');

  const variants = parseHlsMasterPlaylist(text, playlistUrl);
  if (!variants.length) {
    // 本身就是媒體清單。
    const single = parseHlsSingleFile(text, playlistUrl);
    if (!single) throw new AnimatedArtworkError('unsupported');
    return single.fileUrl;
  }
  const variant = pickHlsVariant(variants, maxDimension);
  if (!variant) throw new AnimatedArtworkError('unsupported');
  const variantRes = await fetchWithTimeout(fetchImpl, variant.uri);
  if (!variantRes.ok) throw new AnimatedArtworkError('http', variantRes.status);
  const variantText = await variantRes.text().catch(() => '');
  const single = parseHlsSingleFile(variantText, variant.uri);
  if (!single) throw new AnimatedArtworkError('unsupported');
  return single.fileUrl;
}

/**
 * 抓取並快取一張專輯的動態封面（方形＋直式）。
 * 任一版本成功即存 mapping；兩種版本都失敗才拋錯。
 * 只應由使用者主動操作觸發（本地零聯網守衛不動）。
 */
export async function fetchAndCacheAnimatedArtwork(
  artist: string,
  album: string,
  deps: FetchAnimatedArtworkDeps = {},
): Promise<AnimatedArtworkRecord> {
  const cleanArtist = String(artist || '').trim();
  const cleanAlbum = String(album || '').trim();
  if (!cleanArtist || !cleanAlbum) throw new AnimatedArtworkError('empty-query');

  const fetchImpl =
    deps.fetchImpl ??
    (typeof fetch !== 'undefined' ? (fetch as unknown as ArtworkFetchImpl) : null);
  if (!fetchImpl) throw new AnimatedArtworkError('network');
  const downloadImpl = deps.downloadImpl ?? defaultDownloadImpl;
  const maxDimension = deps.maxDimension ?? 1080;

  const searchRes = await fetchWithTimeout(
    fetchImpl,
    buildArtworkSearchUrl(cleanArtist, cleanAlbum),
  );
  if (!searchRes.ok) throw new AnimatedArtworkError('http', searchRes.status);
  const raw = await searchRes.json().catch(() => null);
  if (raw === null) throw new AnimatedArtworkError('parse');
  const found = parseArtworkSearchResponse(raw);
  if (!found) throw new AnimatedArtworkError('not-found');
  // 來源回傳的歌手／專輯必須與查詢對應，否則視為無對應來源，
  // 不下載、不猜測，只顯示靜態封面。
  if (
    found.artist && found.album &&
    animatedArtworkMatchScore(found, cleanArtist, cleanAlbum) < 80
  ) {
    throw new AnimatedArtworkError('not-found');
  }

  const key = animatedArtworkCacheKey(cleanArtist, cleanAlbum);
  const record: AnimatedArtworkRecord = {
    key,
    artist: cleanArtist,
    album: cleanAlbum,
    squareSourceUrl: found.squareUrl || undefined,
    tallSourceUrl: found.tallUrl || undefined,
    bytes: 0,
    updatedAt: Date.now(),
  };

  let lastError: AnimatedArtworkError | null = null;
  const jobs: Array<{ variant: 'square' | 'tall'; url: string }> = [];
  if (found.squareUrl) jobs.push({ variant: 'square', url: found.squareUrl });
  if (found.tallUrl) jobs.push({ variant: 'tall', url: found.tallUrl });

  for (const job of jobs) {
    try {
      const mp4Url = await resolveDownloadableMp4(fetchImpl, job.url, maxDimension);
      const saved = await downloadImpl(mp4Url, animatedArtworkFileName(key, job.variant));
      if (!saved.path) throw new AnimatedArtworkError('download');
      if (job.variant === 'square') record.squarePath = saved.path;
      else record.tallPath = saved.path;
      record.bytes += saved.bytes || 0;
    } catch (e) {
      lastError =
        e instanceof AnimatedArtworkError ? e : new AnimatedArtworkError('download');
    }
  }

  if (!record.squarePath && !record.tallPath) {
    throw lastError ?? new AnimatedArtworkError('download');
  }

  await ensureAnimatedArtworkLoaded();
  // 同一張專輯以不同寫法重新抓取時取代舊紀錄，不留兩筆互相遮蔽。
  records = [
    record,
    ...records.filter(
      (r) =>
        r.key !== key &&
        animatedArtworkMatchScore(r, cleanArtist, cleanAlbum) < 80,
    ),
  ];
  await persistRecords();
  // 磁碟清單同步：新下載的檔立即成為可認來源。
  await refreshAnimatedArtworkCacheFiles();
  return record;
}

async function defaultDownloadImpl(
  url: string,
  fileName: string,
): Promise<{ path: string; bytes: number }> {
  if (!motionCoverNative.isSupported()) throw new AnimatedArtworkError('unsupported');
  try {
    return await motionCoverNative.downloadArtwork(url, fileName);
  } catch {
    throw new AnimatedArtworkError('download');
  }
}

/** 清除全部抓取快取（原生檔案＋mapping）。 */
export async function clearAnimatedArtworkCache(): Promise<void> {
  if (motionCoverNative.isSupported()) {
    await motionCoverNative.clearArtworkCache().catch(() => undefined);
  }
  records = [];
  cacheFiles = [];
  loaded = true;
  await echoSystem.kvDelete(STORAGE_KEY).catch(() => undefined);
  animatedArtworkVersion.value += 1;
}

export async function getAnimatedArtworkCacheStats(): Promise<{
  files: number;
  bytes: number;
}> {
  if (motionCoverNative.isSupported()) {
    const stats = await motionCoverNative.getArtworkCacheStats().catch(() => null);
    if (stats) return stats;
  }
  await ensureAnimatedArtworkLoaded();
  return {
    files: records.reduce(
      (n, r) => n + (r.squarePath ? 1 : 0) + (r.tallPath ? 1 : 0),
      0,
    ),
    bytes: records.reduce((n, r) => n + (r.bytes || 0), 0),
  };
}
