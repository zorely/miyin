/**
 * ISRC 取得（1.0.33）。
 *
 * 路線（研究結論，不走 Apple token / amp-api）：
 * 1. 本地檔案 tag 有 ISRC 直接顯示，零聯網。
 * 2. 沒有時，只在使用者打開歌曲資訊頁才查 Deezer 公開 API
 *    （免帳號免 key），查不到再查 MusicBrainz（免 key，限速
 *    1 req/s、帶可聯絡 User-Agent）。掃描與播放本地檔案永不觸發。
 * 3. 嚴格配對：歌名＋歌手正規化相同、專輯相同或相容、時長差
 *    ≤2 秒；多候選分不出（不同 ISRC）就留空，不亂填不編造。
 * 4. 查到的 ISRC 只快取在本機並標示來源，不寫回檔案 tag。
 */
import { nativeHttpRequest } from '@/native/echoHttp';

export type IsrcSource = 'local' | 'deezer' | 'musicbrainz';

export interface IsrcResult {
  isrc: string;
  source: IsrcSource;
}

export interface IsrcSongLike {
  title?: string | null;
  artist?: string | null;
  album?: string | null;
  /** 秒。 */
  duration?: number | null;
  /** 本地 tag 的 ISRC（掃描器解析）。 */
  isrc?: string | null;
}

/** 候選曲目（Deezer / MusicBrainz 統一形狀，純函式可測）。 */
export interface IsrcCandidate {
  isrc?: string | null;
  title: string;
  artist: string;
  album?: string | null;
  durationSec?: number | null;
}

/** ISRC 正規化：去連字號/空白、轉大寫，格式不符回 ''（不猜）。 */
export function normalizeIsrc(raw: unknown): string {
  const clean = String(raw ?? '')
    .replace(/[\s-]/g, '')
    .toUpperCase();
  // 國家碼2 + 登記人碼3 + 年份2 + 序號5 = 12 碼。
  return /^[A-Z]{2}[A-Z0-9]{3}\d{7}$/.test(clean) ? clean : '';
}

/**
 * 配對正規化：NFKC、小寫、去標點空白。刻意不拿掉 (Live)/(Remix)
 * 等版本字樣——不同版本 ISRC 可能不同，嚴格配對必須分得出來。
 */
export function normalizeIsrcMatchText(raw: unknown): string {
  return String(raw ?? '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\s\-_·・,，.。:：;；'"“”‘’()（）[\]/\\|&＋+]/g, '')
    .trim();
}

/** 主歌手：合作標記（feat./ft./與/&/、/／）之後不計入主名比對。 */
function primaryArtist(raw: unknown): string {
  return normalizeIsrcMatchText(
    String(raw ?? '').split(/\s*(?:feat\.?|ft\.?|with|&|、|\/|／|,|，)\s*/i)[0],
  );
}

function artistMatches(local: unknown, candidate: unknown): boolean {
  const a = normalizeIsrcMatchText(local);
  const b = normalizeIsrcMatchText(candidate);
  if (!a || !b) return false;
  if (a === b) return true;
  // 「A / B」對「A」：主歌手相同才算（完整名單不同不硬湊）。
  const pa = primaryArtist(local);
  const pb = primaryArtist(candidate);
  return Boolean(pa) && pa === pb;
}

/** 專輯相容：相同，或僅差版本括號（Deluxe/Remastered 等）；單曲/EP 不與專輯互通。 */
export function albumCompatible(local: unknown, candidate: unknown): boolean {
  const a = normalizeIsrcMatchText(local);
  const b = normalizeIsrcMatchText(candidate);
  if (!a || !b) return true; // 一邊未知：靠歌名/歌手/時長與唯一性把關
  if (a === b) return true;
  const stripEdition = (s: string) =>
    s.replace(
      /(deluxe|expanded|remaster(ed)?|anniversary|explicit|clean|special|limited|edition|version|豪華|特別|限定|重製|紀念)(版|edition|version)?$/g,
      '',
    );
  const sa = stripEdition(a);
  const sb = stripEdition(b);
  return Boolean(sa) && sa === sb;
}

/** 單一候選是否通過嚴格配對（歌名/歌手/專輯/時長差 ≤2 秒）。 */
export function isStrictIsrcMatch(song: IsrcSongLike, cand: IsrcCandidate): boolean {
  const title = normalizeIsrcMatchText(song.title);
  if (!title || title !== normalizeIsrcMatchText(cand.title)) return false;
  if (!artistMatches(song.artist, cand.artist)) return false;
  if (!albumCompatible(song.album, cand.album)) return false;
  const localDur = Number(song.duration || 0);
  const candDur = Number(cand.durationSec || 0);
  if (localDur <= 0 || candDur <= 0) return false; // 時長未知不猜
  return Math.abs(localDur - candDur) <= 2;
}

/**
 * 從候選挑唯一 ISRC：通過嚴格配對者若指向多個不同 ISRC
 * （同名不同版本分不出）回 null 留空，絕不任選一個。
 */
export function pickStrictIsrc(
  song: IsrcSongLike,
  candidates: IsrcCandidate[],
): string | null {
  const found = new Set<string>();
  for (const cand of candidates) {
    const isrc = normalizeIsrc(cand.isrc);
    if (isrc && isStrictIsrcMatch(song, cand)) found.add(isrc);
  }
  return found.size === 1 ? [...found][0] : null;
}

// ---------------------------------------------------------------------------
// 請求層（可注入測試；正式走原生 HTTP 才能帶 User-Agent）
// ---------------------------------------------------------------------------

export type IsrcFetchJson = (
  url: string,
  headers?: Record<string, string>,
) => Promise<any>;

const USER_AGENT = 'Mein/1.0.33 (https://github.com/zorely/miyin)';

async function defaultFetchJson(
  url: string,
  headers?: Record<string, string>,
): Promise<any> {
  const res = await nativeHttpRequest({
    method: 'GET',
    url,
    headers: { Accept: 'application/json', 'User-Agent': USER_AGENT, ...headers },
    readTimeoutMs: 12000,
  });
  if (res.status < 200 || res.status >= 300) throw new Error(`http:${res.status}`);
  return JSON.parse(res.body);
}

// MusicBrainz 限速 1 req/s：全域串行排隊，間隔不足就等。
let mbQueue: Promise<void> = Promise.resolve();
let mbLastAt = 0;
export function musicBrainzThrottle(
  now: () => number = () => Date.now(),
  sleep: (ms: number) => Promise<void> = (ms) =>
    new Promise((resolve) => setTimeout(resolve, ms)),
): Promise<void> {
  const run = async () => {
    const wait = 1000 - (now() - mbLastAt);
    if (mbLastAt > 0 && wait > 0) await sleep(wait);
    mbLastAt = now();
  };
  mbQueue = mbQueue.then(run, run);
  return mbQueue;
}

// ---------------------------------------------------------------------------
// Deezer（優先）→ MusicBrainz（備援）
// ---------------------------------------------------------------------------

export function buildDeezerSearchUrl(song: IsrcSongLike): string {
  const q = [song.title, song.artist].filter(Boolean).join(' ').trim();
  const params = new URLSearchParams({ q, limit: '25' });
  return `https://api.deezer.com/search?${params.toString()}`;
}

/** Deezer search 回應 → 候選（search 結果未必帶 isrc，缺的再查 track）。 */
export function parseDeezerSearch(payload: any): Array<IsrcCandidate & { id?: number }> {
  const rows = Array.isArray(payload?.data) ? payload.data : [];
  return rows.map((row: any) => ({
    id: Number(row?.id) || undefined,
    isrc: typeof row?.isrc === 'string' ? row.isrc : '',
    title: String(row?.title ?? ''),
    artist: String(row?.artist?.name ?? ''),
    album: String(row?.album?.title ?? ''),
    durationSec: Number(row?.duration) || 0,
  }));
}

async function lookupDeezer(
  song: IsrcSongLike,
  fetchJson: IsrcFetchJson,
): Promise<string | null> {
  const candidates = parseDeezerSearch(await fetchJson(buildDeezerSearchUrl(song)));
  // 先以歌名/歌手/專輯/時長嚴格過濾，再補 ISRC（search 缺 isrc 時查 track）。
  const passing = candidates.filter((c) => isStrictIsrcMatch(song, c));
  const withIsrc: IsrcCandidate[] = [];
  for (const cand of passing.slice(0, 5)) {
    if (normalizeIsrc(cand.isrc)) {
      withIsrc.push(cand);
    } else if (cand.id) {
      const track = await fetchJson(`https://api.deezer.com/track/${cand.id}`);
      withIsrc.push({ ...cand, isrc: String(track?.isrc ?? '') });
    }
  }
  return pickStrictIsrc(song, withIsrc);
}

export function buildMusicBrainzSearchUrl(song: IsrcSongLike): string {
  const esc = (s: unknown) => String(s ?? '').replace(/"/g, '').trim();
  const parts = [`recording:"${esc(song.title)}"`, `artist:"${esc(song.artist)}"`];
  if (esc(song.album)) parts.push(`release:"${esc(song.album)}"`);
  const params = new URLSearchParams({
    query: parts.join(' AND '),
    fmt: 'json',
    limit: '25',
    inc: 'isrcs+releases+artist-credits',
  });
  return `https://musicbrainz.org/ws/2/recording/?${params.toString()}`;
}

/** MusicBrainz recording 搜尋回應 → 候選（一錄音多 ISRC 展開成多候選）。 */
export function parseMusicBrainzSearch(payload: any): IsrcCandidate[] {
  const rows = Array.isArray(payload?.recordings) ? payload.recordings : [];
  const out: IsrcCandidate[] = [];
  for (const row of rows) {
    const artist = (Array.isArray(row?.['artist-credit']) ? row['artist-credit'] : [])
      .map((c: any) => String(c?.name ?? c?.artist?.name ?? ''))
      .filter(Boolean)
      .join(' / ');
    const album = String(row?.releases?.[0]?.title ?? '');
    const durationSec = Number(row?.length) > 0 ? Number(row.length) / 1000 : 0;
    const isrcs = Array.isArray(row?.isrcs) ? row.isrcs : [];
    for (const isrc of isrcs) {
      out.push({
        isrc: String(isrc ?? ''),
        title: String(row?.title ?? ''),
        artist,
        album,
        durationSec,
      });
    }
  }
  return out;
}

async function lookupMusicBrainz(
  song: IsrcSongLike,
  fetchJson: IsrcFetchJson,
  throttle: () => Promise<void>,
): Promise<string | null> {
  await throttle();
  const payload = await fetchJson(buildMusicBrainzSearchUrl(song), {
    'User-Agent': USER_AGENT,
  });
  return pickStrictIsrc(song, parseMusicBrainzSearch(payload));
}

// ---------------------------------------------------------------------------
// 本機快取（只快取查到的；查不到不快取，下次開資訊頁可再查）
// ---------------------------------------------------------------------------

const CACHE_PREFIX = 'mein-isrc-v1:';

export function isrcCacheKey(song: IsrcSongLike): string {
  return (
    CACHE_PREFIX +
    [
      normalizeIsrcMatchText(song.title),
      normalizeIsrcMatchText(song.artist),
      normalizeIsrcMatchText(song.album),
      Math.round(Number(song.duration || 0)),
    ].join('|')
  );
}

export interface IsrcStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

function defaultStorage(): IsrcStorage | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

export interface ResolveIsrcOptions {
  fetchJson?: IsrcFetchJson;
  storage?: IsrcStorage | null;
  /** 測試注入 MusicBrainz 節流；正式用全域 1 req/s。 */
  throttle?: () => Promise<void>;
}

/**
 * 取得 ISRC：本地 tag 優先（不聯網）→ 本機快取 → Deezer → MusicBrainz。
 * 只應由歌曲資訊頁開啟時呼叫；查不到/歧義/網路失敗一律回 null 留空。
 */
export async function resolveIsrc(
  song: IsrcSongLike,
  opts: ResolveIsrcOptions = {},
): Promise<IsrcResult | null> {
  const local = normalizeIsrc(song.isrc);
  if (local) return { isrc: local, source: 'local' };
  if (!normalizeIsrcMatchText(song.title) || !normalizeIsrcMatchText(song.artist)) {
    return null;
  }
  const storage = opts.storage === undefined ? defaultStorage() : opts.storage;
  const key = isrcCacheKey(song);
  try {
    const cached = storage?.getItem(key);
    if (cached) {
      const parsed = JSON.parse(cached) as IsrcResult;
      const isrc = normalizeIsrc(parsed?.isrc);
      if (isrc && (parsed.source === 'deezer' || parsed.source === 'musicbrainz')) {
        return { isrc, source: parsed.source };
      }
    }
  } catch {
    /* 快取壞掉就重查 */
  }
  const fetchJson = opts.fetchJson ?? defaultFetchJson;
  const attempts: Array<{ source: IsrcSource; run: () => Promise<string | null> }> = [
    { source: 'deezer', run: () => lookupDeezer(song, fetchJson) },
    {
      source: 'musicbrainz',
      run: () => lookupMusicBrainz(song, fetchJson, opts.throttle ?? musicBrainzThrottle),
    },
  ];
  for (const attempt of attempts) {
    try {
      const isrc = await attempt.run();
      if (isrc) {
        const result: IsrcResult = { isrc, source: attempt.source };
        try {
          storage?.setItem(key, JSON.stringify(result));
        } catch {
          /* 快取寫入失敗不影響顯示 */
        }
        return result;
      }
    } catch {
      /* 單一來源失敗就試下一個；全失敗留空 */
    }
  }
  return null;
}

/** 資訊頁來源標示（繁體）。 */
export function isrcSourceLabel(source: IsrcSource): string {
  return source === 'local'
    ? '本地標籤'
    : source === 'deezer'
      ? 'Deezer'
      : 'MusicBrainz';
}
