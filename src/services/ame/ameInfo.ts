/**
 * Ame 功能原創實現（1.0.40）：音質徽章列、逐首音質檢查、專輯資訊表、
 * 地區上架狀態、storefront 偵測與地區匹配、高解析封面入口。
 *
 * 只參考功能概念，全部自行實作，不複製任何第三方程式碼／素材／文案。
 * 誠實原則貫穿全檔：
 * - 徽章只認證據（實際規格／JOC／mha1·mhm1／[M] 標記），無證據不顯示。
 * - 360RA（MPEG-H）與 Dolby Atmos 互斥，360RA 證據優先。
 * - 母帶只認 [M]（hasAppleDigitalMasterEvidence），已購不推母帶。
 * - 逐首音質有什麼顯示什麼；檢查失敗／無資源明說，不假裝高檔。
 * - 資訊表本地標籤優先，缺的才以公開資料補；補不到留空，不編造；
 *   永不顯示購買人／購買日期（本模組根本不讀這類欄位）。
 * - 地區查不到明說未知；storefront 偵測失敗明說未知。
 * - 所有聯網都由使用者在資訊面板主動觸發；播放本地檔案零聯網不變。
 */
import type { AudioQuality, Song, SongQualitySpec } from '@/types/music';
import {
  formatSpecLabel,
  has360RaEvidence,
  hasAppleDigitalMasterEvidence,
  hasAtmosEvidence,
  isAacCodec,
  isHiFiSpec,
  isHiResSpec,
  isLosslessCodec,
} from '@/services/playback/hiResBadge';
import { albumIsDolbyAtmos, albumIsHiFi, albumIsHr } from '@/utils/albumBadges';
import { isLocalSong } from '@/services/playback/localOfflineGuard';
import { normalizeIsrc } from '@/services/isrc/isrcLookup';
import {
  normalizeMatchText,
  upgradeArtworkUrl,
  type ItunesAlbum,
} from '@/services/itunes/itunesClient';

// ---------------------------------------------------------------------------
// 1. 音質徽章列（文字徽章；規格圖標等使用者給圖，未給前不自行設計整套）
// ---------------------------------------------------------------------------

export type QualityBadgeKind =
  | 'spatial'
  | 'atmos'
  | 'ra360'
  | 'aac'
  | 'lossless'
  | 'hires-lossless'
  | 'adm';

export interface QualityBadge {
  kind: QualityBadgeKind;
  label: string;
}

export const QUALITY_BADGE_LABELS: Record<QualityBadgeKind, string> = {
  spatial: 'Spatial Audio',
  atmos: 'Dolby Atmos',
  ra360: '360RA',
  aac: 'AAC',
  lossless: 'Lossless',
  'hires-lossless': 'Hi-Res Lossless',
  adm: 'Apple Digital Master',
};

function badge(kind: QualityBadgeKind): QualityBadge {
  return { kind, label: QUALITY_BADGE_LABELS[kind] };
}

export type BadgeSongLike = Partial<Song>;

/**
 * 單曲徽章列：依該曲實際證據。
 * - 360RA 證據 → 只標 360RA（與 Atmos 互斥，殘留 Atmos 旗標不算）。
 * - Atmos（E-AC-3 JOC）證據 → Spatial Audio + Dolby Atmos。
 * - [M] → Apple Digital Master（與規格徽章並列，不互相取代）。
 * - 無損 24-bit 以上 → Hi-Res Lossless；無損 16-bit → Lossless；
 *   AAC → AAC；未知規格不標任何規格徽章。
 */
export function trackQualityBadges(song?: BadgeSongLike | null): QualityBadge[] {
  if (!song) return [];
  const out: QualityBadge[] = [];
  if (has360RaEvidence(song, song)) {
    out.push(badge('ra360'));
  } else if (hasAtmosEvidence(song, song)) {
    out.push(badge('spatial'), badge('atmos'));
  }
  if (isHiResSpec(song)) out.push(badge('hires-lossless'));
  else if (isHiFiSpec(song)) out.push(badge('lossless'));
  else if (isLosslessCodec(song.codec) && Number(song.bitDepth || 0) > 0) {
    // 無損但位深非 16/24+（如 32-bit float 容器標記）：只標 Lossless，
    // 不冒充 Hi-Res。
    out.push(badge('lossless'));
  } else if (isAacCodec(song.codec)) {
    out.push(badge('aac'));
  }
  if (hasAppleDigitalMasterEvidence(song)) out.push(badge('adm'));
  return out;
}

function majority(count: number, total: number): boolean {
  return total > 0 && count * 2 > total;
}

/**
 * 專輯／播放清單徽章列：多數曲目證據判定（沿用 albumBadges 多數政策），
 * 單首展示曲不代表整張。無證據（線上目錄曲目無規格）整列不顯示。
 * 360RA 多數時不標 Atmos／Spatial；反之亦然（互斥）。
 */
export function albumQualityBadges(songs?: BadgeSongLike[] | null): QualityBadge[] {
  const list = (songs || []).filter(Boolean);
  if (!list.length) return [];
  const out: QualityBadge[] = [];
  const ra360 = majority(list.filter((s) => has360RaEvidence(s, s)).length, list.length);
  const atmos = !ra360 && albumIsDolbyAtmos(list);
  if (ra360) out.push(badge('ra360'));
  else if (atmos) out.push(badge('spatial'), badge('atmos'));
  const hr = albumIsHr(list);
  const hifi = !hr && albumIsHiFi(list);
  if (hr) out.push(badge('hires-lossless'));
  else if (hifi) out.push(badge('lossless'));
  else {
    // AAC 多數：已知 codec 曲目過半且其中 AAC 過半才標。
    const known = list.filter((s) => String(s.codec || '').trim());
    if (
      majority(known.length, list.length) &&
      majority(known.filter((s) => isAacCodec(s.codec)).length, known.length)
    ) {
      out.push(badge('aac'));
    }
  }
  if (majority(list.filter((s) => hasAppleDigitalMasterEvidence(s)).length, list.length)) {
    out.push(badge('adm'));
  }
  return out;
}

// ---------------------------------------------------------------------------
// 2. 逐首音質檢查（按資源匹配，有什麼顯示什麼）
// ---------------------------------------------------------------------------

export type TrackQualityState =
  | 'known' // 有證據的實際規格／目錄檔位
  | 'unknown' // 無規格證據，明說未知
  | 'unavailable' // 無可用資源（灰歌／無 hash 且非本地）
  | 'failed'; // 檢查請求失敗，明說失敗

export interface TrackQualitySummary {
  state: TrackQualityState;
  /** 主標籤，如「ALAC 24 Bit 96 kHz」「無損 FLAC（目錄檔位）」。 */
  label: string;
  /** 補充說明，如可用檔位清單／失敗原因。 */
  detail: string;
  /** 最高可用檔位（線上目錄）；本地／未知為 null，不假裝。 */
  highestTier: AudioQuality | null;
  /** 全部可用檔位（低到高）；未知為空陣列。 */
  availableTiers: AudioQuality[];
}

export const TIER_LABELS: Record<AudioQuality, string> = {
  '128': '標準 128k',
  '320': '高品 320k',
  flac: '無損 FLAC',
  high: 'Hi-Res',
};

const TIER_ORDER: AudioQuality[] = ['128', '320', 'flac', 'high'];

/** 目錄 hash 證據 → 可用檔位（hash 本身即 128 檔位資源）。 */
export function catalogTiersOf(song?: BadgeSongLike | null): AudioQuality[] {
  if (!song) return [];
  const tiers: AudioQuality[] = [];
  const has = (v: unknown) => String(v || '').trim().length >= 16;
  if (has(song.hash)) tiers.push('128');
  if (has(song.hash320)) tiers.push('320');
  if (has(song.hashFlac)) tiers.push('flac');
  if (has(song.hashHigh)) tiers.push('high');
  return tiers;
}

function highestOf(tiers: AudioQuality[]): AudioQuality | null {
  return tiers.length ? tiers[tiers.length - 1] : null;
}

/**
 * 不聯網的逐首摘要（列表直接顯示）：
 * 本地看實際規格；線上看目錄 hash 檔位；都沒有就明說未知／無資源。
 */
export function trackQualitySummary(song?: BadgeSongLike | null): TrackQualitySummary {
  if (!song) {
    return { state: 'unavailable', label: '無可用資源', detail: '', highestTier: null, availableTiers: [] };
  }
  const local = isLocalSong(song as Song);
  const specLabel = formatSpecLabel(song);
  if (has360RaEvidence(song, song)) {
    return {
      state: 'known',
      label: specLabel ? `360RA · ${specLabel}` : '360RA（MPEG-H）',
      detail: '本地實際規格',
      highestTier: null,
      availableTiers: [],
    };
  }
  if (hasAtmosEvidence(song, song)) {
    return {
      state: 'known',
      label: specLabel ? `Dolby Atmos · ${specLabel}` : 'Dolby Atmos',
      detail: '本地實際規格',
      highestTier: null,
      availableTiers: [],
    };
  }
  if (local) {
    if (specLabel) {
      return { state: 'known', label: specLabel, detail: '本地實際規格', highestTier: null, availableTiers: [] };
    }
    return {
      state: 'unknown',
      label: '音質未知',
      detail: '本地檔案無規格證據，播放時以實際解碼為準',
      highestTier: null,
      availableTiers: [],
    };
  }
  const tiers = catalogTiersOf(song);
  if (tiers.length) {
    const highest = highestOf(tiers)!;
    return {
      state: 'known',
      label: `${TIER_LABELS[highest]}（目錄檔位）`,
      detail: `可用檔位：${tiers.map((t) => TIER_LABELS[t]).join('、')}`,
      highestTier: highest,
      availableTiers: tiers,
    };
  }
  if (song.isGray) {
    return {
      state: 'unavailable',
      label: '無可用資源',
      detail: '此曲目前無可播資源，不假裝高檔',
      highestTier: null,
      availableTiers: [],
    };
  }
  if (specLabel) {
    return { state: 'known', label: specLabel, detail: '來源標示規格', highestTier: null, availableTiers: [] };
  }
  return {
    state: 'unknown',
    label: '音質未知',
    detail: '尚無規格證據，按「檢查」查目錄最高可用檔位',
    highestTier: null,
    availableTiers: [],
  };
}

export interface TrackQualityCheckDeps {
  /** 線上曲目查目錄檔位（酷狗 privilege）；測試注入。 */
  fetchEnriched?: (song: Song) => Promise<{ qualities: SongQualitySpec[] } | null>;
}

/**
 * 主動檢查單首最高可用檔位（使用者點擊才呼叫）：
 * 本地零聯網直接回實際規格；線上查目錄 exists 檔位；
 * 失敗／查不到明說，不回退成假的高檔。
 */
export async function checkTrackQuality(
  song: Song,
  deps: TrackQualityCheckDeps = {},
): Promise<TrackQualitySummary> {
  const base = trackQualitySummary(song);
  if (isLocalSong(song)) return base; // 本地不聯網
  if (!song.hash) {
    return base.state === 'known'
      ? base
      : {
          state: 'unavailable',
          label: '無可用資源',
          detail: '此曲無線上資源識別，無法檢查檔位',
          highestTier: null,
          availableTiers: [],
        };
  }
  if (!deps.fetchEnriched) return base;
  let enriched: { qualities: SongQualitySpec[] } | null;
  try {
    enriched = await deps.fetchEnriched(song);
  } catch {
    return {
      state: 'failed',
      label: '檢查失敗',
      detail: '目錄查詢失敗，最高可用檔位未知，不假裝高檔',
      highestTier: null,
      availableTiers: [],
    };
  }
  const qualities = (enriched?.qualities || []).filter((q) => q && q.quality);
  if (!qualities.length) {
    return {
      state: 'unknown',
      label: '音質未知',
      detail: '目錄未回報可用檔位，不假裝高檔',
      highestTier: null,
      availableTiers: [],
    };
  }
  const tiers = TIER_ORDER.filter((t) => qualities.some((q) => q.quality === t));
  const atmosSpec = qualities.find((q) => q.quality === 'viper_atmos');
  const highest = highestOf(tiers);
  const detailParts = qualities.map((q) => {
    const bits = [q.label || q.quality];
    if (q.extname) bits.push(q.extname);
    if (q.bitrate > 0) bits.push(`${Math.round(q.bitrate)} kbps`);
    if (q.needVip) bits.push('需會員');
    if (!q.obtainable) bits.push('目前不可取得');
    return bits.join(' ');
  });
  if (!highest && !atmosSpec) {
    return {
      state: 'unknown',
      label: '音質未知',
      detail: detailParts.join('；'),
      highestTier: null,
      availableTiers: [],
    };
  }
  return {
    state: 'known',
    label: atmosSpec
      ? `全景聲（目錄檔位）${highest ? ` · 最高 ${TIER_LABELS[highest]}` : ''}`
      : `${TIER_LABELS[highest!]}（目錄最高檔位）`,
    detail: detailParts.join('；'),
    highestTier: highest,
    availableTiers: tiers,
  };
}

// ---------------------------------------------------------------------------
// 3. 專輯資訊表（本地標籤優先，公開資料補缺，補不到留空）
// ---------------------------------------------------------------------------

export interface AlbumInfoRow {
  key: string;
  label: string;
  value: string;
  /** 來源標示：本地標籤／iTunes／Deezer／MusicBrainz／酷狗。 */
  source: string;
}

export interface AlbumCatalogInfo {
  upc?: string;
  recordLabel?: string;
  releaseDate?: string;
  source: 'deezer' | 'musicbrainz';
}

export interface AlbumInfoInput {
  songs: BadgeSongLike[];
  albumName?: string;
  artist?: string;
  /** 酷狗專輯公司欄位（發行公司證據）。 */
  company?: string;
  genre?: string;
  releaseDate?: string;
  itunesAlbum?: ItunesAlbum | null;
  catalog?: AlbumCatalogInfo | null;
  /** 資訊頁查到的 ISRC（首曲或代表曲）；本地標籤優先於此。 */
  lookedUpIsrc?: string;
  lookedUpIsrcSource?: string;
}

function uniqueJoined(values: Array<string | undefined | null>): string {
  return [...new Set(values.map((v) => String(v || '').trim()).filter(Boolean))].join('、');
}

/** UPC 正規化：只認 12/13 碼數字（UPC-A/EAN-13），格式不符留空不猜。 */
export function normalizeUpc(raw: unknown): string {
  const clean = String(raw ?? '').replace(/[\s-]/g, '');
  return /^\d{12,13}$/.test(clean) ? clean : '';
}

/**
 * 組專輯資訊表。欄位固定齊列（ISRC／UPC／廠牌／作曲…），
 * 值補不到留空字串由 UI 顯示「未知」；不含購買人／購買日期欄位。
 */
export function buildAlbumInfoRows(input: AlbumInfoInput): AlbumInfoRow[] {
  const songs = input.songs || [];
  const rows: AlbumInfoRow[] = [];
  const push = (key: string, label: string, value: string, source: string) =>
    rows.push({ key, label, value: value.trim(), source: value.trim() ? source : '' });

  // ISRC：本地標籤優先。專輯逐首 ISRC 本就不同：唯一值直接列，
  // 多個明說逐首不同；本地全無才用資訊頁查到的代表值。
  const localIsrcs = [
    ...new Set(songs.map((s) => normalizeIsrc(s.isrc)).filter(Boolean)),
  ];
  if (localIsrcs.length === 1) push('isrc', 'ISRC', localIsrcs[0], '本地標籤');
  else if (localIsrcs.length > 1)
    push('isrc', 'ISRC', `逐首不同（共 ${localIsrcs.length} 個）`, '本地標籤');
  else if (normalizeIsrc(input.lookedUpIsrc))
    push('isrc', 'ISRC', normalizeIsrc(input.lookedUpIsrc), input.lookedUpIsrcSource || '');
  else push('isrc', 'ISRC', '', '');

  // UPC：本地標籤 → 目錄公開資料（Deezer/MusicBrainz）→ iTunes extra（若有）。
  const localUpc = songs.map((s) => normalizeUpc(s.upc)).find(Boolean) || '';
  const extraUpc = normalizeUpc(
    (input.itunesAlbum?.extra as Record<string, unknown> | undefined)?.upc,
  );
  if (localUpc) push('upc', 'UPC', localUpc, '本地標籤');
  else if (normalizeUpc(input.catalog?.upc))
    push('upc', 'UPC', normalizeUpc(input.catalog?.upc), input.catalog?.source === 'deezer' ? 'Deezer' : 'MusicBrainz');
  else if (extraUpc) push('upc', 'UPC', extraUpc, 'iTunes');
  else push('upc', 'UPC', '', '');

  // 廠牌／版權：本地標籤 → 酷狗公司 → 目錄廠牌 → iTunes copyright。
  const localLabel = uniqueJoined(songs.map((s) => s.recordLabel));
  if (localLabel) push('label', '廠牌／版權', localLabel, '本地標籤');
  else if (String(input.company || '').trim()) push('label', '廠牌／版權', String(input.company), '酷狗');
  else if (String(input.catalog?.recordLabel || '').trim())
    push('label', '廠牌／版權', String(input.catalog?.recordLabel), input.catalog?.source === 'deezer' ? 'Deezer' : 'MusicBrainz');
  else if (String(input.itunesAlbum?.copyright || '').trim())
    push('label', '廠牌／版權', String(input.itunesAlbum?.copyright), 'iTunes');
  else push('label', '廠牌／版權', '', '');

  push('composer', '作曲', uniqueJoined(songs.map((s) => s.composer)), '本地標籤');
  push('lyricist', '作詞', uniqueJoined(songs.map((s) => s.lyricist)), '本地標籤');
  push('arranger', '編曲', uniqueJoined(songs.map((s) => s.arranger)), '本地標籤');
  push('producer', '製作', uniqueJoined(songs.map((s) => s.producer)), '本地標籤');

  const genre = String(input.genre || '').trim() || String(input.itunesAlbum?.genre || '').trim();
  push('genre', '類型', genre, input.genre ? '' : 'iTunes');
  const release =
    String(input.releaseDate || '').trim() ||
    String(input.itunesAlbum?.releaseDate || '').trim() ||
    String(input.catalog?.releaseDate || '').trim();
  push(
    'releaseDate',
    '發行日期',
    release,
    input.releaseDate ? '' : input.itunesAlbum?.releaseDate ? 'iTunes' : input.catalog ? '公開目錄' : '',
  );
  const trackCount = songs.length || input.itunesAlbum?.trackCount || 0;
  push('trackCount', '曲目數', trackCount ? `${trackCount} 首` : '', songs.length ? '' : 'iTunes');
  return rows;
}

export type CatalogFetchJson = (url: string, headers?: Record<string, string>) => Promise<any>;

/**
 * 專輯目錄公開資料（UPC／廠牌）：Deezer 專輯搜尋嚴格配對後查詳情，
 * 查不到再查 MusicBrainz release（barcode／label）。只應由資訊面板
 * 使用者點擊觸發；配對不嚴格就回 null 留空，不亂填。
 */
export async function fetchAlbumCatalogInfo(
  albumName: string,
  artist: string,
  fetchJson: CatalogFetchJson,
  throttle?: () => Promise<void>,
): Promise<AlbumCatalogInfo | null> {
  const name = String(albumName || '').trim();
  const who = String(artist || '').trim();
  if (!name) return null;
  // Deezer
  try {
    const q = encodeURIComponent([who, name].filter(Boolean).join(' '));
    const search = await fetchJson(`https://api.deezer.com/search/album?q=${q}&limit=10`);
    const rows = Array.isArray(search?.data) ? search.data : [];
    const hit = rows.find(
      (r: any) =>
        normalizeMatchText(String(r?.title || '')) === normalizeMatchText(name) &&
        (!who || normalizeMatchText(String(r?.artist?.name || '')) === normalizeMatchText(who)),
    );
    if (hit?.id) {
      const detail = await fetchJson(`https://api.deezer.com/album/${hit.id}`);
      const upc = normalizeUpc(detail?.upc);
      const label = String(detail?.label || '').trim();
      if (upc || label) {
        return {
          upc: upc || undefined,
          recordLabel: label || undefined,
          releaseDate: String(detail?.release_date || '').trim() || undefined,
          source: 'deezer',
        };
      }
    }
  } catch {
    /* 換 MusicBrainz */
  }
  // MusicBrainz
  try {
    if (throttle) await throttle();
    const esc = (s: string) => s.replace(/"/g, '').trim();
    const query = [`release:"${esc(name)}"`, who ? `artist:"${esc(who)}"` : '']
      .filter(Boolean)
      .join(' AND ');
    const params = new URLSearchParams({ query, fmt: 'json', limit: '10' });
    const payload = await fetchJson(
      `https://musicbrainz.org/ws/2/release/?${params.toString()}`,
    );
    const releases = Array.isArray(payload?.releases) ? payload.releases : [];
    for (const rel of releases) {
      if (normalizeMatchText(String(rel?.title || '')) !== normalizeMatchText(name)) continue;
      const credits = (Array.isArray(rel?.['artist-credit']) ? rel['artist-credit'] : [])
        .map((c: any) => String(c?.name ?? c?.artist?.name ?? ''))
        .filter(Boolean)
        .join(' / ');
      if (who && normalizeMatchText(credits) !== normalizeMatchText(who)) continue;
      const upc = normalizeUpc(rel?.barcode);
      const label = String(rel?.['label-info']?.[0]?.label?.name || '').trim();
      if (upc || label) {
        return {
          upc: upc || undefined,
          recordLabel: label || undefined,
          releaseDate: String(rel?.date || '').trim() || undefined,
          source: 'musicbrainz',
        };
      }
    }
  } catch {
    /* 查不到留空 */
  }
  return null;
}

// ---------------------------------------------------------------------------
// 4+追加. 地區上架狀態、storefront 偵測、地區匹配播放
// ---------------------------------------------------------------------------

export type StorefrontCode = 'TW' | 'HK' | 'US' | 'JP' | 'CN';

export const STOREFRONT_REGIONS: Array<{ code: StorefrontCode; label: string }> = [
  { code: 'TW', label: '台灣' },
  { code: 'HK', label: '香港' },
  { code: 'US', label: '美國' },
  { code: 'JP', label: '日本' },
  { code: 'CN', label: '中國大陸' },
];

export function storefrontLabel(code?: StorefrontCode | null): string {
  return STOREFRONT_REGIONS.find((r) => r.code === code)?.label || '未知地區';
}

export interface StorefrontSignals {
  /** 使用者設定選的 iTunes 地區（明確選擇優先）。 */
  settingCountry?: string | null;
  /** navigator.language / languages。 */
  locales?: Array<string | null | undefined>;
  /** Intl 時區，如 Asia/Taipei。 */
  timeZone?: string | null;
}

export interface StorefrontDetection {
  code: StorefrontCode | null;
  source: '設定' | '語系' | '時區' | '未知';
  label: string;
}

const LOCALE_REGION: Record<string, StorefrontCode> = {
  TW: 'TW',
  HK: 'HK',
  US: 'US',
  JP: 'JP',
  CN: 'CN',
};

function regionFromLocale(locale: string): StorefrontCode | null {
  const clean = String(locale || '').trim().replace(/_/g, '-');
  if (!clean) return null;
  const parts = clean.split('-');
  // zh-TW / zh-HK / ja-JP / en-US / zh-CN：取地區子標籤。
  for (const part of parts.slice(1)) {
    const hit = LOCALE_REGION[part.toUpperCase()];
    if (hit) return hit;
  }
  // 無地區子標籤時只認語言本身強訊號：ja → JP；zh/en 太廣不猜。
  if (parts[0].toLowerCase() === 'ja') return 'JP';
  return null;
}

function regionFromTimeZone(tz: string): StorefrontCode | null {
  const clean = String(tz || '').trim();
  if (clean === 'Asia/Taipei') return 'TW';
  if (clean === 'Asia/Hong_Kong' || clean === 'Asia/Macau') return 'HK';
  if (clean === 'Asia/Tokyo') return 'JP';
  if (clean === 'Asia/Shanghai' || clean === 'Asia/Chongqing' || clean === 'Asia/Urumqi') return 'CN';
  if (/^America\/(New_York|Chicago|Denver|Los_Angeles|Anchorage|Phoenix|Detroit|Boise|Indiana|Kentucky|North_Dakota)/.test(clean))
    return 'US';
  if (clean === 'Pacific/Honolulu') return 'US';
  return null;
}

/**
 * storefront 偵測（原創邏輯）：設定 > 語系地區 > 時區。
 * 訊號不足回未知，不編造；語系與時區衝突時以語系為準並標來源。
 */
export function detectStorefront(signals: StorefrontSignals = {}): StorefrontDetection {
  const setting = String(signals.settingCountry || '').trim().toUpperCase();
  if (LOCALE_REGION[setting]) {
    const code = LOCALE_REGION[setting];
    return { code, source: '設定', label: storefrontLabel(code) };
  }
  for (const locale of signals.locales || []) {
    const code = regionFromLocale(String(locale || ''));
    if (code) return { code, source: '語系', label: storefrontLabel(code) };
  }
  const byTz = regionFromTimeZone(String(signals.timeZone || ''));
  if (byTz) return { code: byTz, source: '時區', label: storefrontLabel(byTz) };
  return { code: null, source: '未知', label: '未知地區' };
}

/** 瀏覽器／WebView 環境訊號（設定另傳）；無環境回空訊號。 */
export function browserStorefrontSignals(): StorefrontSignals {
  const locales: string[] = [];
  let timeZone = '';
  try {
    if (typeof navigator !== 'undefined') {
      if (navigator.language) locales.push(navigator.language);
      for (const l of navigator.languages || []) if (l && !locales.includes(l)) locales.push(l);
    }
  } catch {
    /* 無訊號 */
  }
  try {
    timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || '';
  } catch {
    /* 無訊號 */
  }
  return { locales, timeZone };
}

export type RegionAvailabilityState = 'available' | 'partial' | 'unavailable' | 'unknown';

export interface RegionAvailability {
  code: StorefrontCode;
  label: string;
  state: RegionAvailabilityState;
  detail: string;
}

export const REGION_STATE_LABELS: Record<RegionAvailabilityState, string> = {
  available: '完整上架',
  partial: '缺歌',
  unavailable: '未上架',
  unknown: '未知',
};

/**
 * 地區狀態判定（純函式）：
 * - 以 id lookup 查到專輯：曲目數達預期 → 完整上架；較少 → 缺歌。
 * - 以 id lookup 查無 → 未上架（id 是強證據）。
 * - 只能搜尋且嚴格配對不到 → 未知（名稱差異也可能， 不斷言未上架）。
 * - 請求失敗 → 未知。
 */
export function classifyRegionAvailability(input: {
  code: StorefrontCode;
  mode: 'lookup' | 'search';
  found: boolean;
  trackCount?: number;
  expectedTrackCount?: number;
  error?: boolean;
}): RegionAvailability {
  const label = storefrontLabel(input.code);
  if (input.error) return { code: input.code, label, state: 'unknown', detail: '查詢失敗，狀態未知' };
  if (!input.found) {
    return input.mode === 'lookup'
      ? { code: input.code, label, state: 'unavailable', detail: '此地區商店查無此專輯' }
      : { code: input.code, label, state: 'unknown', detail: '搜尋未嚴格配對到，狀態未知' };
  }
  const expected = Number(input.expectedTrackCount || 0);
  const count = Number(input.trackCount || 0);
  if (expected > 0 && count > 0 && count < expected) {
    return { code: input.code, label, state: 'partial', detail: `此地區 ${count} 首，預期 ${expected} 首` };
  }
  return {
    code: input.code,
    label,
    state: 'available',
    detail: count > 0 ? `此地區 ${count} 首` : '此地區已上架',
  };
}

export type RegionFetchJson = (url: string) => Promise<any>;

export interface RegionCheckInput {
  collectionId?: number;
  trackId?: number;
  albumName?: string;
  artist?: string;
  expectedTrackCount?: number;
  regions?: StorefrontCode[];
}

/**
 * 逐地區查 iTunes 上架狀態（使用者點擊才呼叫）。
 * 有 collectionId/trackId 用 lookup（強證據）；沒有用專輯搜尋嚴格配對。
 */
export async function fetchRegionAvailability(
  input: RegionCheckInput,
  fetchJson: RegionFetchJson,
): Promise<RegionAvailability[]> {
  const regions = input.regions?.length ? input.regions : STOREFRONT_REGIONS.map((r) => r.code);
  const id = Number(input.collectionId || input.trackId || 0);
  const out: RegionAvailability[] = [];
  for (const code of regions) {
    try {
      if (id > 0) {
        const params = new URLSearchParams({ id: String(id), country: code, limit: '200' });
        if (input.collectionId) params.set('entity', 'song');
        const payload = await fetchJson(`https://itunes.apple.com/lookup?${params.toString()}`);
        const results = Array.isArray(payload?.results) ? payload.results : [];
        const album = results.find((r: any) => r?.wrapperType === 'collection');
        const track = results.find((r: any) => r?.wrapperType === 'track');
        const found = Boolean(album || track);
        const songCount = results.filter((r: any) => r?.wrapperType === 'track').length;
        out.push(
          classifyRegionAvailability({
            code,
            mode: 'lookup',
            found,
            trackCount: Number(album?.trackCount || 0) || songCount || undefined,
            expectedTrackCount: input.expectedTrackCount,
          }),
        );
      } else {
        const term = [input.artist, input.albumName].filter(Boolean).join(' ').trim();
        if (!term || !input.albumName) {
          out.push(classifyRegionAvailability({ code, mode: 'search', found: false }));
          continue;
        }
        const params = new URLSearchParams({
          term,
          media: 'music',
          entity: 'album',
          country: code,
          limit: '10',
        });
        const payload = await fetchJson(`https://itunes.apple.com/search?${params.toString()}`);
        const results = Array.isArray(payload?.results) ? payload.results : [];
        const hit = results.find(
          (r: any) =>
            normalizeMatchText(String(r?.collectionName || '')) ===
              normalizeMatchText(String(input.albumName || '')) &&
            (!input.artist ||
              normalizeMatchText(String(r?.artistName || '')) ===
                normalizeMatchText(String(input.artist || ''))),
        );
        out.push(
          classifyRegionAvailability({
            code,
            mode: 'search',
            found: Boolean(hit),
            trackCount: Number(hit?.trackCount || 0) || undefined,
            expectedTrackCount: input.expectedTrackCount,
          }),
        );
      }
    } catch {
      out.push(classifyRegionAvailability({ code, mode: id > 0 ? 'lookup' : 'search', found: false, error: true }));
    }
  }
  return out;
}

export interface RegionPlaybackPlan {
  action: 'local' | 'online' | 'region-mismatch' | 'unavailable' | 'unknown';
  /** 是否可播（有實際資源才 true，不假裝）。 */
  playable: boolean;
  message: string;
  /** 建議改用的可用地區（當前地區未上架時）。 */
  suggestedRegion: StorefrontCode | null;
}

/**
 * 播放地區匹配（純函式）：資源優先、地區其次。
 * - 本地檔永遠播本地（零聯網，地區狀態不影響）。
 * - 當前 storefront 完整／缺歌但有線上資源 → 照播並明說。
 * - 當前地區未上架但其他地區上架且有線上音源 → 明說並依可用
 *   地區／音源播實際拿到的資源（有什麼播什麼）。
 * - 無任何資源 → 不播、明說無可用資源。
 * - 地區未知 → 不斷言，依資源播並明說地區未知。
 */
export function planRegionPlayback(input: {
  storefront: StorefrontCode | null;
  availability?: RegionAvailability[] | null;
  hasLocalResource: boolean;
  hasOnlineResource: boolean;
}): RegionPlaybackPlan {
  if (input.hasLocalResource) {
    return {
      action: 'local',
      playable: true,
      message: '本地檔案直接播放，不受地區上架狀態影響',
      suggestedRegion: null,
    };
  }
  if (!input.hasOnlineResource) {
    return {
      action: 'unavailable',
      playable: false,
      message: '無可用資源，此曲目前無法播放，不假裝有資源',
      suggestedRegion: null,
    };
  }
  const list = input.availability || [];
  const current = input.storefront
    ? list.find((r) => r.code === input.storefront)
    : undefined;
  if (!input.storefront || !current || current.state === 'unknown') {
    return {
      action: 'unknown',
      playable: true,
      message: '地區上架狀態未知，依現有音源播放實際拿到的資源',
      suggestedRegion: null,
    };
  }
  if (current.state === 'available') {
    return {
      action: 'online',
      playable: true,
      message: `目前地區（${current.label}）已上架，依音源播放`,
      suggestedRegion: null,
    };
  }
  if (current.state === 'partial') {
    return {
      action: 'online',
      playable: true,
      message: `目前地區（${current.label}）缺歌，依現有音源播實際拿到的資源`,
      suggestedRegion: null,
    };
  }
  const alternative = list.find((r) => r.state === 'available' || r.state === 'partial');
  return {
    action: 'region-mismatch',
    playable: true,
    message: alternative
      ? `目前地區（${current.label}）未上架；${alternative.label}有上架，依可用音源播實際拿到的資源`
      : `目前地區（${current.label}）未上架，依可用音源播實際拿到的資源`,
    suggestedRegion: alternative?.code ?? null,
  };
}

// ---------------------------------------------------------------------------
// 5. 高解析封面入口（iTunes artwork 高解析 URL，使用者主動觸發）
// ---------------------------------------------------------------------------

/** 由任意 iTunes artwork URL 取得高解析版（預設 3000px，上限以圖床為準）。 */
export function hiResArtworkUrl(url?: string | null, size = 3000): string {
  const clean = String(url || '').trim();
  if (!clean) return '';
  return upgradeArtworkUrl(clean, size);
}

/** 封面入口狀態：無 URL 明說查不到，不給假連結。 */
export function artworkEntryState(url?: string | null): {
  available: boolean;
  url: string;
  message: string;
} {
  const hiRes = hiResArtworkUrl(url);
  if (!hiRes) {
    return { available: false, url: '', message: '尚無高解析封面連結，按「搜尋高解析封面」查詢' };
  }
  return { available: true, url: hiRes, message: '已取得高解析封面連結' };
}
