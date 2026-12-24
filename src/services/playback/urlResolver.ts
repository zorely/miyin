import type { AudioQuality, Song } from '@/types/music';
import { echoPlayer } from '@/native/echoPlayer';
import { kugouApi } from '@/services/kugou/kugouEngine';
import { extractUrlsFromPayload, getTrackKey } from './trackUtils';
import { pluginRuntime } from '@/services/plugins/pluginRuntime';
import { sourcePrioritySignature } from '@/utils/seamlessCover';
import {
  getLocalFileUri,
  isLanNasAudioUri,
  isLocalAudioUri,
  isLocalSong,
  logLocalOfflineBlock,
} from './localOfflineGuard';

export { isLanNasAudioUri, isLocalAudioUri };

export interface ResolvedStream {
  url: string;
  quality: AudioQuality;
  sourceTag: string;
  isUnblocked: boolean;
  headers?: Record<string, string>;
  cacheKey?: string;
  availableQualities?: AudioQuality[];
  qualityCapReason?: string;
}

const ORDERED_QUALITIES: readonly AudioQuality[] = ['128', '320', 'flac', 'high'];

export function allQualities(): AudioQuality[] {
  return [...ORDERED_QUALITIES];
}

export function qualitiesUpTo(maxQuality: AudioQuality): AudioQuality[] {
  const idx = ORDERED_QUALITIES.indexOf(maxQuality);
  if (idx < 0) return ['128'];
  return ORDERED_QUALITIES.slice(0, idx + 1);
}

export function formatQualityShortName(q: AudioQuality): string {
  if (q === 'high') return '母帶 Hi-Res';
  if (q === 'flac') return '無損 FLAC';
  if (q === '320') return '高品 320k';
  return '標準 128k';
}

/** 1.0.37 音質誠實：選高檔、資源只有低檔時明說來源最高，不假裝。 */
export function qualityCapReasonFor(
  desired: AudioQuality,
  actual: AudioQuality,
  sourceLabel = '',
  actualLabel = '',
): string | undefined {
  const rank: Record<AudioQuality, number> = { '128': 1, '320': 2, flac: 3, high: 4 };
  if (rank[actual] >= rank[desired]) return undefined;
  const src = sourceLabel ? `「${sourceLabel}」` : '';
  const actualName = actualLabel || formatQualityShortName(actual);
  return `已選 ${formatQualityShortName(desired)}，來源${src}最高 ${actualName}，播實際拿到的 ${actualName}`;
}

/**
 * 1.0.38 外掛串流檔位核實：ALAC 常封裝在 .m4a，外掛宣稱無損 /
 * 母帶但無位元率證據時，誠實標「無損 ALAC」（flac 檔位），
 * 不因 .m4a 被誤判 128k，也不冒充母帶 high。
 */
export function verifyPluginStreamQuality(ext: {
  url: string;
  quality: AudioQuality;
  sourceTag: string;
  bitrateKbps?: number;
  bitrate?: number;
  extName?: string;
  extname?: string;
  headers?: Record<string, string>;
}, durationSec = 0): { url: string; quality: AudioQuality; sourceTag: string; headers?: Record<string, string>; actualLabel?: string } {
  const urlExt = (/\.([a-z0-9]+)(?:\?|#|$)/i.exec(ext.url || '')?.[1] || '').toLowerCase();
  const declaredExt = String(ext.extName ?? ext.extname ?? '').trim().toLowerCase();
  const bitrate = Number(ext.bitrateKbps ?? ext.bitrate ?? 0);
  const claimsLossless = ext.quality === 'flac' || ext.quality === 'high';
  if (
    claimsLossless &&
    !bitrate &&
    (declaredExt === 'alac' || (urlExt === 'm4a' && declaredExt !== 'aac'))
  ) {
    return { ...ext, quality: 'flac', actualLabel: '無損 ALAC' };
  }
  const verified = formatVerifiedQualityTag(
    { bitRate: bitrate || undefined, extName: declaredExt || undefined },
    ext.quality,
    ext.url,
    durationSec,
  );
  return {
    ...ext,
    quality: verified.quality,
    actualLabel: declaredExt === 'alac' || urlExt === 'alac' ? '無損 ALAC' : undefined,
  };
}

export interface ExtractedQualityHashes {
  high?: string;
  flac?: string;
  ogg320?: string;
  mp3320?: string;
  ogg128?: string;
  mp3128?: string;
}

interface CachedStreamEntry {
  stream: ResolvedStream;
  quality: AudioQuality;
  cachedAt: number;
  /** 1.0.37：音源順序簽名，換源後舊來源快取自動失效。 */
  signature: string;
}

export const PREFETCH_TTL_MS = 5 * 60 * 1000;
const resolvedCache = new Map<string, CachedStreamEntry>();

export function isDirectAudioUri(url?: string | null): boolean {
  return isLocalAudioUri(url) || isLanNasAudioUri(url);
}

export function classifyAudioSourceBucket(sourceTag?: string, isUnblocked?: boolean): string {
  const tag = String(sourceTag || '').trim();
  if (tag === '试听片段' || tag === '試聽片段' || /试听|試聽/i.test(tag)) return 'trial';
  if (tag === '音乐云盘' || tag === '音樂雲端硬碟') return 'cloud';
  if (/本地缓存|本地快取|本地音频|本地音訊|本地无损|本地無損|本地音乐|本地音樂|PC 无损 NAS|PC 無損 NAS|PC NAS/i.test(tag)) return 'local';
  if (/网易云|網易雲|netease|ncm/i.test(tag)) return 'netease';
  if (/qq\s*音乐|qq\s*音樂|qqmusic|qqm/i.test(tag)) return 'qqmusic';
  if (/汽水|qishui|soda/i.test(tag)) return 'qishui';
  if (/酷狗异版|酷狗異版|kugou-alt/i.test(tag)) return 'kugou-alt';
  if (/酷我|kuwo/i.test(tag)) return 'kuwo';
  if (/joox/i.test(tag)) return 'joox';
  if (/b站|bilibili/i.test(tag)) return 'bilibili';
  if (isUnblocked || /解灰/i.test(tag)) return 'unblock';
  return 'official';
}

/**
 * Generates a quality- and source-isolated SimpleCache key so switching quality (128/320/FLAC/Hi-Res)
 * or unblocked sources NEVER collides with previously cached byte spans or lengths.
 * Trial snippets intentionally return `undefined` so they are never persisted into audio cache.
 */
export function buildAudioCacheKey(
  song: Pick<Song, 'hash' | 'id' | 'title' | 'artist'>,
  quality: AudioQuality,
  sourceTag?: string,
  isUnblocked?: boolean,
): string | undefined {
  const bucket = classifyAudioSourceBucket(sourceTag, isUnblocked);
  if (bucket === 'trial' || bucket === 'local') return undefined;
  const baseKey = getTrackKey(song);
  if (!baseKey) return undefined;
  return `v2:${baseKey}:${quality}:${bucket}`;
}

export function getCachedResolvedStream(
  song: Song,
  quality: AudioQuality,
  signature = '',
): ResolvedStream | null {
  const key = getTrackKey(song);
  const entry = resolvedCache.get(key);
  if (!entry) return null;
  if (
    entry.quality !== quality ||
    entry.signature !== signature ||
    Date.now() - entry.cachedAt > PREFETCH_TTL_MS
  ) {
    resolvedCache.delete(key);
    return null;
  }
  return entry.stream;
}

export function setCachedResolvedStream(
  song: Song,
  quality: AudioQuality,
  stream: ResolvedStream,
  signature = '',
): void {
  const key = getTrackKey(song);
  resolvedCache.set(key, { stream, quality, cachedAt: Date.now(), signature });
  if (resolvedCache.size > 40) {
    const firstKey = resolvedCache.keys().next().value;
    if (firstKey) resolvedCache.delete(firstKey);
  }
}

export function clearCachedResolvedStream(song?: Song): void {
  if (!song) {
    resolvedCache.clear();
    return;
  }
  resolvedCache.delete(getTrackKey(song));
}

function cleanHash(val: unknown): string | undefined {
  const s = String(val || '').trim();
  return s.length >= 16 ? s : undefined;
}

export function extractAvailableQualities(hashes: ExtractedQualityHashes): AudioQuality[] {
  const list: AudioQuality[] = [];
  if (hashes.mp3128 || hashes.ogg128) list.push('128');
  if (hashes.mp3320 || hashes.ogg320) list.push('320');
  if (hashes.flac) list.push('flac');
  if (hashes.high) list.push('high');
  return list;
}

/**
 * Extracts independent per-tier hashes from KuGou `/privilege/lite` (`relate_goods`, `trans_param`,
 * and `quality_vip`) so Hi-Res / FLAC / OGG 320 / MP3 320 / 128 NEVER silently fall back to a
 * 128k hash while mislabeling itself as 320k/FLAC/Hi-Res!
 */
export function extractQualityHashesFromPrivilege(
  privBody: any,
  song?: Partial<Pick<Song, 'hash' | 'hash320' | 'hashFlac' | 'hashHigh'>>,
): ExtractedQualityHashes {
  const firstData = Array.isArray(privBody?.data) ? privBody.data[0] : privBody?.data;
  const goods = Array.isArray(firstData?.relate_goods) ? firstData.relate_goods : [];
  const qVipList = Array.isArray(privBody?.quality_vip?.[0]?.qualities) ? privBody.quality_vip[0].qualities : [];
  const hasAuthoritativeCatalog = goods.length > 0 || qVipList.length > 0;

  const out: ExtractedQualityHashes = hasAuthoritativeCatalog
    ? {
        mp3128: cleanHash(song?.hash),
      }
    : {
        high: cleanHash(song?.hashHigh),
        flac: cleanHash(song?.hashFlac),
        mp3320: cleanHash(song?.hash320),
        mp3128: cleanHash(song?.hash),
      };

  const transParam = firstData?.trans_param;
  if (transParam && typeof transParam === 'object') {
    const ogg320 = cleanHash(transParam.ogg_320_hash);
    const ogg128 = cleanHash(transParam.ogg_128_hash);
    if (ogg320) out.ogg320 = ogg320;
    if (ogg128) out.ogg128 = ogg128;
  }

  for (const g of goods) {
    const h = cleanHash(g?.hash);
    if (!h) continue;
    const size = Number(g?.info?.filesize ?? g?.filesize ?? 1);
    if (size === 0) continue;
    const lvl = Number(g?.level ?? 0);
    const q = String(g?.quality || '').toLowerCase();
    const ext = String(g?.info?.extname || '').toLowerCase();
    const br = Number(g?.info?.bitrate ?? 0);
    if (!out.high && (lvl === 6 || q === 'high') && ext !== 'mp3' && ext !== 'ogg') {
      out.high = h;
    } else if (!out.flac && (lvl === 5 || q === 'flac') && ext !== 'mp3' && ext !== 'ogg') {
      out.flac = h;
    } else if (!out.mp3320 && (lvl === 4 || q === '320') && (br === 0 || br >= 256)) {
      out.mp3320 = h;
    } else if (!out.ogg128 && lvl === 1 && q === '128') {
      out.ogg128 = h;
    } else if (!out.mp3128 && (lvl === 2 || q === '128')) {
      out.mp3128 = h;
    }
  }

  for (const item of qVipList) {
    const h = cleanHash(item?.hash);
    if (!h || item?.exists === false) continue;
    const q = String(item?.quality || '').toLowerCase();
    const ext = String(item?.extname || '').toLowerCase();
    if (q === 'high' && !out.high && ext !== 'mp3' && ext !== 'ogg') out.high = h;
    else if (q === 'flac' && !out.flac && ext !== 'mp3' && ext !== 'ogg') out.flac = h;
    else if (q === '320') {
      if (ext === 'ogg' && !out.ogg320) out.ogg320 = h;
      else if (!out.mp3320) out.mp3320 = h;
    } else if (q === '128') {
      if (ext === 'ogg' && !out.ogg128) out.ogg128 = h;
      else if (!out.mp3128) out.mp3128 = h;
    }
  }

  // Never allow duplicated lower-tier hashes to masquerade as higher tiers
  const low128 = out.mp3128?.toLowerCase();
  const mid320 = out.mp3320?.toLowerCase();
  const flacH = out.flac?.toLowerCase();
  if (out.mp3320 && low128 && out.mp3320.toLowerCase() === low128) out.mp3320 = undefined;
  if (out.flac && ((low128 && out.flac.toLowerCase() === low128) || (mid320 && out.flac.toLowerCase() === mid320))) {
    out.flac = undefined;
  }
  if (
    out.high &&
    ((low128 && out.high.toLowerCase() === low128) ||
      (mid320 && out.high.toLowerCase() === mid320) ||
      (flacH && out.high.toLowerCase() === flacH))
  ) {
    out.high = undefined;
  }

  return out;
}

/**
 * Computes the honest stream quality tier & display badge directly from upstream response metadata
 * (`bitRate`, `extName`, resolved URL extension, and `fileSize / duration` bitrate inference)
 * instead of blindly trusting the requested quality.
 */
export function formatVerifiedQualityTag(
  body: any,
  fallbackQuality: AudioQuality,
  resolvedUrl = '',
  expectedDurationSec = 0,
): { quality: AudioQuality; sourceTag: string } {
  const firstItem = Array.isArray(body?.data) ? body.data[0] : null;
  const rawBitrate = Number(
    body?.bitRate ??
      body?.bitrate ??
      body?.data?.bitRate ??
      body?.data?.bitrate ??
      firstItem?.info?.bitrate ??
      0,
  );
  // Some KuGou responses report bps (e.g. 320000) instead of kbps (320)
  let bitRateKbps = rawBitrate > 10000 ? Math.round(rawBitrate / 1000) : Math.round(rawBitrate);

  let ext = String(
    body?.extName ??
      body?.extname ??
      body?.data?.extName ??
      body?.data?.extname ??
      firstItem?.info?.extname ??
      '',
  )
    .trim()
    .toLowerCase();

  let urlExt = '';
  if (resolvedUrl) {
    const m = /\.(flac|ogg|mp3|m4a|wav|aac|alac|dsf|dff)(?:\?|#|$)/i.exec(resolvedUrl);
    if (m) urlExt = m[1].toLowerCase();
  }

  // CRITICAL (Issue #22): `/v6/priv_url` returns an indexed `url[]` array where selecting
  // the FLAC/Hi-Res slot can yield a `.flac` URL even though the top-level `body.extName`
  // or `body.bitRate` still reflects the input 128k catalog hash (`mp3` / `128`).
  // Always prioritize an explicit lossless URL extension over conflicting lossy body metadata,
  // and conversely trust an explicit lossy URL extension when body metadata is empty/lossless.
  const isUrlLossless = urlExt === 'flac' || urlExt === 'wav' || urlExt === 'alac' || urlExt === 'dsf' || urlExt === 'dff';
  const isUrlLossy = urlExt === 'mp3' || urlExt === 'ogg' || urlExt === 'aac' || urlExt === 'm4a';
  const bodyWasLossy = ext === 'mp3' || ext === 'ogg' || ext === 'aac' || ext === 'm4a';
  if (isUrlLossless) {
    ext = urlExt;
    if (bodyWasLossy && bitRateKbps > 0 && bitRateKbps < 400) {
      // Discard stale lossy bitrate belonging to the input hash rather than the selected lossless URL
      bitRateKbps = 0;
    }
  } else if (isUrlLossy && (!ext || ext === 'flac' || ext === 'wav')) {
    ext = urlExt;
  } else if (!ext && urlExt) {
    ext = urlExt;
  }

  // Infer honest bitrate from fileSize / duration when upstream omits bitRate
  if (bitRateKbps <= 0 && !(isUrlLossless && bodyWasLossy)) {
    const fileSize = Number(
      body?.fileSize ??
        body?.filesize ??
        body?.data?.fileSize ??
        body?.data?.filesize ??
        firstItem?.info?.filesize ??
        0,
    );
    const rawTimeLen = Number(
      body?.timeLength ??
        body?.timelength ??
        body?.data?.timeLength ??
        body?.data?.timelength ??
        firstItem?.info?.duration ??
        0,
    );
    const durSec = rawTimeLen > 1000 ? rawTimeLen / 1000 : rawTimeLen > 0 ? rawTimeLen : expectedDurationSec;
    if (fileSize > 64_000 && durSec >= 15) {
      bitRateKbps = Math.round((fileSize * 8) / (durSec * 1000));
    }
  }

  const isLossyExt = ext === 'mp3' || ext === 'ogg' || ext === 'aac' || ext === 'm4a';
  if (isLossyExt) {
    if (bitRateKbps >= 256 || (bitRateKbps === 0 && fallbackQuality === '320')) {
      return { quality: '320', sourceTag: ext === 'ogg' ? 'OGG 320k' : '高品 320k' };
    }
    return { quality: '128', sourceTag: ext === 'ogg' ? 'OGG 128k' : '標準 128k' };
  }

  if (ext === 'flac' || ext === 'wav' || ext === 'alac' || ext === 'dsf' || ext === 'dff') {
    if (bitRateKbps >= 1100 || (bitRateKbps === 0 && fallbackQuality === 'high')) {
      return { quality: 'high', sourceTag: 'Hi-Res' };
    }
    return { quality: 'flac', sourceTag: '無損 FLAC' };
  }

  if (bitRateKbps >= 1100) {
    return { quality: 'high', sourceTag: 'Hi-Res' };
  }
  if (bitRateKbps >= 500) {
    return { quality: 'flac', sourceTag: '無損 FLAC' };
  }
  if (bitRateKbps >= 256) {
    return { quality: '320', sourceTag: '高品 320k' };
  }
  if (bitRateKbps > 0) {
    return { quality: '128', sourceTag: '標準 128k' };
  }

  switch (fallbackQuality) {
    case 'high':
      return { quality: 'high', sourceTag: 'Hi-Res' };
    case 'flac':
      return { quality: 'flac', sourceTag: '無損 FLAC' };
    case '320':
      return { quality: '320', sourceTag: '高品 320k' };
    default:
      return { quality: '128', sourceTag: '標準 128k' };
  }
}

const PRIV_URL_QUALITIES: readonly string[] = [
  '128',
  '320',
  'flac',
  'high',
  'multitrack',
  'viper_atmos',
  'viper_tape',
  'viper_clear',
  'super',
];

const QUALITY_TIER_RANK: Record<AudioQuality, number> = {
  '128': 1,
  '320': 2,
  flac: 3,
  high: 4,
};

/**
 * Picks the exact URL matching `desiredQuality` from KuGou `/v6/priv_url` (`/song/url/new`)
 * where `url[]` aligns index-by-index with `PRIV_URL_QUALITIES` (derived from `md3Music` `apply_quality`).
 * Never blindly grabs `urls[0]` (which is 128k MP3!) when FLAC / Hi-Res is requested.
 */
export function pickPrivUrlForQuality(body: any, desiredQuality: AudioQuality): string {
  const firstItem = Array.isArray(body?.data) ? body.data[0] : body?.data;
  const rawUrlField = firstItem?.url ?? body?.url;
  if (typeof rawUrlField === 'string') {
    const clean = rawUrlField.trim();
    return /^https?:\/\//i.test(clean) ? clean : '';
  }
  if (Array.isArray(rawUrlField) && rawUrlField.length > 0) {
    const list = rawUrlField.map((v: unknown) => (typeof v === 'string' ? v.trim() : ''));
    const valid = (u: string) => /^https?:\/\//i.test(u);
    if (list.length === 1) {
      return valid(list[0]) ? list[0] : '';
    }
    const desiredIdx = PRIV_URL_QUALITIES.indexOf(desiredQuality);
    if (desiredIdx >= 0) {
      let idx = Math.min(desiredIdx, list.length - 1);
      while (idx >= 0) {
        if (valid(list[idx])) return list[idx];
        idx -= 1;
      }
    }
    // Fallback: pick highest valid index within standard 128..high range or any valid URL
    for (let i = Math.min(3, list.length - 1); i >= 0; i -= 1) {
      if (valid(list[i])) return list[i];
    }
    return list.find(valid) || '';
  }
  const fallback = extractUrlsFromPayload(body);
  return fallback[0] || '';
}

/**
 * Intercepts KuGou `fail_process: ['buy']` responses (which return a 30s VIP preview URL
 * for paid tiers) so higher-tier probes cleanly fall through instead of short-circuiting.
 */
export function hasBuyFailProcess(body: any): boolean {
  const firstItem = Array.isArray(body?.data) ? body.data[0] : body?.data;
  const fp = body?.fail_process ?? firstItem?.fail_process;
  return Array.isArray(fp) && fp.some((x) => String(x || '').toLowerCase() === 'buy');
}

export function isTrialSnippet(
  body: any,
  expectedDurationSec: number,
  quality: AudioQuality = '128',
  resolvedUrl = '',
): boolean {
  if (
    body?.is_try_listen === 1 ||
    body?.free_part === 1 ||
    body?.data?.is_try_listen === 1 ||
    body?.data?.free_part === 1 ||
    body?.data?.is_free_part === 1 ||
    body?.trans_param?.is_free_part === 1
  ) {
    return true;
  }

  const firstItem = Array.isArray(body?.data) ? body.data[0] : null;
  const rawTimeLen = Number(
    body?.timeLength ??
      body?.timelength ??
      body?.data?.timeLength ??
      body?.data?.timelength ??
      firstItem?.info?.duration ??
      firstItem?.timelength ??
      firstItem?.timeLength ??
      0,
  );
  const actualSec = rawTimeLen > 1000 ? rawTimeLen / 1000 : rawTimeLen;
  if (expectedDurationSec >= 90 && actualSec > 0 && actualSec <= 75 && expectedDurationSec - actualSec >= 30) {
    return true;
  }
  // If upstream explicitly reports a full-length track (>75s), trust it instead of rough byte heuristics
  if (actualSec > 75) {
    return false;
  }

  // Secondary check via byte size + bitrate ONLY when we know the real bitrate (or conservative lossy bitrate)
  const fileSize = Number(
    body?.fileSize ??
      body?.filesize ??
      body?.data?.fileSize ??
      body?.data?.filesize ??
      firstItem?.info?.filesize ??
      0,
  );
  const rawBitrate = Number(
    body?.bitRate ?? body?.bitrate ?? body?.data?.bitRate ?? body?.data?.bitrate ?? firstItem?.info?.bitrate ?? 0,
  );
  const normalizedBr = rawBitrate > 10000 ? rawBitrate / 1000 : rawBitrate;
  let ext = String(body?.extName ?? body?.extname ?? firstItem?.info?.extname ?? '')
    .trim()
    .toLowerCase();
  if (!ext && resolvedUrl) {
    const m = /\.(flac|ogg|mp3|m4a|wav|aac)(?:\?|#|$)/i.exec(resolvedUrl);
    if (m) ext = m[1].toLowerCase();
  }
  const bitrateKbps =
    normalizedBr >= 64 && normalizedBr <= 6400
      ? normalizedBr
      : ext === 'mp3' || ext === 'ogg' || ext === 'aac' || ext === 'm4a'
        ? 128
        : ext === 'flac'
          ? 700
          : quality === 'high'
            ? 1100
            : quality === 'flac'
              ? 700
              : quality === '320'
                ? 320
                : 128;
  if (expectedDurationSec >= 90 && fileSize > 0 && bitrateKbps > 0) {
    const estSec = (fileSize * 8) / (bitrateKbps * 1000);
    if (estSec <= 72 && estSec < expectedDurationSec * 0.62) {
      return true;
    }
  }

  return false;
}

async function tryResolveLocalCachedStream(
  song: Song,
  preferredQuality: AudioQuality,
): Promise<ResolvedStream | null> {
  const baseKey = getTrackKey(song);
  if (!baseKey) return null;

  const qualityOrder: AudioQuality[] = Array.from(
    new Set<AudioQuality>([preferredQuality, 'high', 'flac', '320', '128']),
  );
  const bucketOrder = ['official', 'kugou-alt', 'kuwo', 'joox', 'bilibili', 'unblock'];

  for (const q of qualityOrder) {
    for (const bucket of bucketOrder) {
      const candidateKey = `v2:${baseKey}:${q}:${bucket}`;
      const cached = await echoPlayer.isTrackCached(candidateKey).catch(() => false);
      if (cached) {
        return {
          url: `https://melune.local.cache/${encodeURIComponent(candidateKey)}`,
          quality: q,
          sourceTag: '本地快取',
          isUnblocked: bucket !== 'official',
          cacheKey: candidateKey,
        };
      }
    }
  }
  return null;
}

export async function resolvePlayableStream(
  song: Song,
  preferredQuality: AudioQuality = '320',
  options: {
    enableUnblock?: boolean;
    bypassCache?: boolean;
    forceUnblock?: boolean;
    sourcePriority?: string[];
    /**
     * Explicit non-playback callers only (e.g. a user-invoked download).
     * Playback paths must never set this: a local file is played from the
     * file itself, never replaced by an online matched stream.
     */
    allowOnlineForLocal?: boolean;
  } = {},
): Promise<ResolvedStream> {
  // 0. Local device audio or PC LAN Lossless NAS stream fast-path (0ms direct stream, zero disk duplication!)
  // A local-library song whose playable URI was lost in queue assembly must
  // fall back to its on-device file path — never to online matching.
  const localFileUri = isLocalSong(song) ? getLocalFileUri(song) : '';
  if (localFileUri && !isLanNasAudioUri(song.resolvedUrl)) {
    song = { ...song, resolvedUrl: localFileUri };
  }
  if (isLocalAudioUri(song.resolvedUrl) || isLanNasAudioUri(song.resolvedUrl)) {
    const isNas = isLanNasAudioUri(song.resolvedUrl);
    const rawTag = String(song.sourceTag || '').trim();
    const isLossless =
      song.resolvedQuality === 'flac' ||
      song.resolvedQuality === 'high' ||
      /flac|wav|ape|alac|dsd|dsf|dff|hi-res|无损|無損/i.test(rawTag) ||
      /\.(flac|wav|ape|alac|dsf|dff|dsd)(?:$|\?)/i.test(song.resolvedUrl || '');
    const resolvedLocalQuality: AudioQuality = song.resolvedQuality || (isLossless ? 'flac' : '320');
    return {
      url: song.resolvedUrl!,
      quality: resolvedLocalQuality,
      sourceTag: rawTag || (isNas ? (isLossless ? 'PC 無損 NAS' : 'PC 曲庫 NAS') : isLossless ? '本地無損 FLAC' : '本地音訊'),
      isUnblocked: false,
      cacheKey: undefined,
      availableQualities: [resolvedLocalQuality],
      qualityCapReason: isNas ? 'PC 區域網無損直傳（原始音質）' : '本地音訊檔案（原始音質）',
    };
  }

  if (isLocalSong(song) && !options.allowOnlineForLocal) {
    // Local track without a usable file URI: refuse online source matching
    // (pinned/pre-Kugou/origin plugins, KuGou catalog, unblock) so playback
    // can never silently turn into a stream. Caller stops on the same track.
    logLocalOfflineBlock('online source matching in resolvePlayableStream', song);
    throw new Error('本地檔案不可用：找不到本地檔案路徑，已停在原曲（不以線上音源替代）');
  }

  const cacheSignature = sourcePrioritySignature(
    options.sourcePriority,
    song.sourcePluginId,
  );
  const hasPluginResolver = pluginRuntime.hasAudioResolvers();
  const enablePluginFallback = options.enableUnblock !== false && hasPluginResolver;
  const forcePluginFallback = Boolean(options.forceUnblock) && hasPluginResolver;
  const bypassCache = Boolean(options.bypassCache || forcePluginFallback);

  // 0a. Fast return from in-memory prefetch cache (instant track switch!)
  if (!bypassCache) {
    const cached = getCachedResolvedStream(song, preferredQuality, cacheSignature);
    if (cached) return cached;
  }

  // 0a-offline. When device is strictly offline, immediately serve local Media3 SimpleCache audio!
  if (!forcePluginFallback && typeof navigator !== 'undefined' && navigator.onLine === false) {
    const offlineLocal = await tryResolveLocalCachedStream(song, preferredQuality);
    if (offlineLocal) return offlineLocal;
  }

  // 0a-cloud. KuGou Personal Cloud Disk priority path (fixes auto-next failing on private/unmatched cloud tracks!)
  const isCloudTrack = Boolean(song.isCloudTrack || song.sourceTag === '音乐云盘' || song.sourceTag === '音樂雲端硬碟');
  const cloudTargetHash = (song.cloudHash || song.hash || '').trim();
  if (isCloudTrack && cloudTargetHash && !forcePluginFallback) {
    try {
      const cloudUrl = await kugouApi.getCloudSongUrl(cloudTargetHash, {
        albumAudioId: song.mixSongId,
        audioId: song.fileId,
        name: song.title,
      });
      if (cloudUrl) {
        const verified = formatVerifiedQualityTag({}, '128', cloudUrl, song.duration);
        const cloudRes: ResolvedStream = {
          url: cloudUrl,
          quality: verified.quality,
          sourceTag: '音樂雲端硬碟',
          isUnblocked: false,
          cacheKey: buildAudioCacheKey(song, verified.quality, '音樂雲端硬碟', false),
          availableQualities: [verified.quality],
          qualityCapReason: qualityCapReasonFor(preferredQuality, verified.quality, '音樂雲端硬碟') || `音樂雲端硬碟原始檔案（${formatQualityShortName(verified.quality)}）`,
        };
        setCachedResolvedStream(song, preferredQuality, cloudRes, cacheSignature);
        return cloudRes;
      }
    } catch {
      // fall through gracefully to standard catalog / unblock fallback
    }
  }

  // 1.0.37：外掛回報檔位不可盲信，以 URL 副檔名/位元率證據核實
  // 實播檔位（mp3 串流標 high 會被降回實際低檔並明說）。
  const verifyPluginStream = (ext: {
    url: string;
    quality: AudioQuality;
    sourceTag: string;
    headers?: Record<string, string>;
  }) => verifyPluginStreamQuality(ext as any, song.duration);

  // 1.0.38 音源首選嚴格生效（根因修復）：
  // 舊版三條路徑覆寫顯示的首選——(1) pinned 鎖定源在順序判斷前
  // 無條件先播；(2) origin-first 在順序只有 ['kugou']（預設、UI
  // 卻顯示酷狗首選）時讓來源外掛（如 QQ）搶先；(3) 酷狗首選但
  // 檔位低於已選音質時，後段外掛只要檔位較高就取代酷狗。
  // 新規則：effective 順序 = 使用者順序 + 未列入的已啟用外掛
  // （依序附後）；首選源先解析，達已選音質就播首選；首選低於
  // 已選音質先保留為後備，後段源只有「完全達到已選音質」才可
  // 取代並明說，否則播首選實際拿到的並明說來源最高。
  const activePluginIds = (() => {
    try {
      return (pluginRuntime.listAudioSourcePlugins?.() || []).map((x: any) => x.pluginId);
    } catch {
      return [] as string[];
    }
  })();
  const rawPriorityInput = Array.isArray(options.sourcePriority)
    ? options.sourcePriority
    : ['kugou'];
  const effectivePriority: string[] = [];
  for (const id of [...rawPriorityInput, ...activePluginIds]) {
    const clean = String(id || '').trim();
    if (clean && !effectivePriority.includes(clean)) effectivePriority.push(clean);
  }
  if (!effectivePriority.includes('kugou')) effectivePriority.push('kugou');
  const firstSourceId = effectivePriority[0] || 'kugou';
  const firstSourceLabel = firstSourceId === 'kugou' ? '酷狗曲庫' : firstSourceId;
  const kugouPriorityIdx = effectivePriority.indexOf('kugou');
  const preKugouPlugins = effectivePriority
    .slice(0, kugouPriorityIdx)
    .filter((pid) => pid && pid !== 'kugou');
  const postKugouPlugins = effectivePriority
    .slice(kugouPriorityIdx + 1)
    .filter((pid) => pid && pid !== 'kugou');
  const originPluginId = String(song.sourcePluginId || '').trim();
  const desiredRankEarly = QUALITY_TIER_RANK[preferredQuality] || 1;
  // 首選（或鎖定）源低於已選音質時的後備串流與其實際標籤。
  let preferredBelowDesired: ResolvedStream | null = null;
  let preferredBelowLabel = '';

  const pluginStreamToResolved = (
    raw: { url: string; quality: AudioQuality; sourceTag: string; headers?: Record<string, string> },
    notice?: string,
  ): ResolvedStream => {
    const resolvedExt = verifyPluginStream(raw);
    return {
      url: resolvedExt.url,
      quality: resolvedExt.quality,
      sourceTag: resolvedExt.sourceTag,
      headers: resolvedExt.headers,
      isUnblocked: true,
      cacheKey: buildAudioCacheKey(song, resolvedExt.quality, resolvedExt.sourceTag, true),
      availableQualities: allQualities(),
      qualityCapReason:
        notice ||
        qualityCapReasonFor(
          preferredQuality,
          resolvedExt.quality,
          resolvedExt.sourceTag || '擴充套件音源',
          resolvedExt.actualLabel,
        ) ||
        `目前為「${resolvedExt.sourceTag || '擴充套件音源'}」 · 實播 ${resolvedExt.actualLabel || formatQualityShortName(resolvedExt.quality)}`,
    };
  };
  const holdOrReturnPreferred = (res: ResolvedStream, label: string): ResolvedStream | null => {
    if ((QUALITY_TIER_RANK[res.quality] || 1) >= desiredRankEarly) {
      setCachedResolvedStream(song, preferredQuality, res, cacheSignature);
      return res;
    }
    if (!preferredBelowDesired) {
      preferredBelowDesired = res;
      preferredBelowLabel = label;
    }
    return null;
  };

  // 0b. 鎖定源：酷狗為首選時不搶先（只作後段後備）；外掛首選時
  // 與首選同級處理，低於已選音質先保留、讓後段達標源取代並明說。
  if (enablePluginFallback && !forcePluginFallback && firstSourceId !== 'kugou') {
    const pinned = await pluginRuntime.getPinnedAudio(song).catch(() => null);
    if (pinned) {
      const rawPinned = await pluginRuntime.resolveFallbackAudio(song, preferredQuality);
      if (rawPinned) {
        const hit = holdOrReturnPreferred(
          pluginStreamToResolved(rawPinned),
          rawPinned.sourceTag || '鎖定音源',
        );
        if (hit) return hit;
      }
    }
  }

  // 0c/0d. 排在酷狗之前的首選外掛（含 origin 恰為首選時）依序解析。
  // origin 不在首位永遠不搶先，只按 effective 順位在後段出現。
  if (!forcePluginFallback && enablePluginFallback && preKugouPlugins.length > 0) {
    for (const pid of preKugouPlugins) {
      if (!pluginRuntime.hasAudioResolver(pid)) continue;
      const rawPre = await pluginRuntime.resolveFallbackAudio(song, preferredQuality, {
        onlyPluginId: pid,
      });
      if (!rawPre) continue;
      const heldPreferred = preferredBelowDesired as ResolvedStream | null;
      const notice = heldPreferred
        ? `首選「${preferredBelowLabel || firstSourceLabel}」最高 ${formatQualityShortName(heldPreferred.quality)}，改用來源「${rawPre.sourceTag || pid}」實播 ${formatQualityShortName(verifyPluginStream(rawPre).quality)}`
        : undefined;
      const hit = holdOrReturnPreferred(
        pluginStreamToResolved(rawPre, notice),
        rawPre.sourceTag || pid,
      );
      if (hit) return hit;
      // 首選源低於已選音質先保留，繼續讓後續順位源嘗試達標。
    }
  }

  // 1. Official KuGou catalog resolution
  // Never blindly skip official probes on `song.isGray` — KuGou Concept Edition allows
  // favorited no-copyright tracks to unlock natively via `ppage_id=356753938`!
  let fallbackTrial: ResolvedStream | null = null;
  // 1.0.36: official stream below the requested tier is only a fallback;
  // external resolvers get a chance at the requested tier first.
  let officialBelowDesired: ResolvedStream | null = null;
  const skipOfficialRetries = forcePluginFallback;

  if (song.hash && !skipOfficialRetries) {
    let hashes: ExtractedQualityHashes = {
      high: cleanHash(song.hashHigh),
      flac: cleanHash(song.hashFlac),
      mp3320: cleanHash(song.hash320),
      mp3128: cleanHash(song.hash),
    };

    let privResolved = false;
    let privCatalogKnown = false;
    let catalogHash = song.hash;
    try {
      const priv = await kugouApi.getSongPrivilegeLite(catalogHash, song.albumId);
      if (priv?.body) {
        const firstRec = Array.isArray(priv.body?.data) ? priv.body.data[0] : priv.body?.data;
        const goods = Array.isArray(firstRec?.relate_goods) ? firstRec.relate_goods : [];
        const qVip = Array.isArray(priv.body?.quality_vip?.[0]?.qualities)
          ? priv.body.quality_vip[0].qualities
          : [];
        privCatalogKnown = goods.length > 0 || qVip.length > 0;
        // EchoMusic mediastore _errno=6 re-discovery: probe tracker once with album_audio_id to recover moved hash
        if (Number(firstRec?._errno) === 6 && goods.length === 0) {
          try {
            const probeRes = await kugouApi.getSongUrl(catalogHash, '', {
              albumId: song.albumId,
              albumAudioId: song.mixSongId,
            });
            const probeUrls = extractUrlsFromPayload(probeRes?.body);
            const recoveredHash = cleanHash(probeRes?.body?.hash ?? probeRes?.body?.data?.hash);
            if (recoveredHash && recoveredHash.toLowerCase() !== catalogHash.toLowerCase()) {
              catalogHash = recoveredHash;
              const refreshedPriv = await kugouApi.getSongPrivilegeLite(catalogHash, song.albumId);
              if (refreshedPriv?.body) {
                hashes = extractQualityHashesFromPrivilege(refreshedPriv.body, { ...song, hash: catalogHash });
                const rFirst = Array.isArray(refreshedPriv.body?.data)
                  ? refreshedPriv.body.data[0]
                  : refreshedPriv.body?.data;
                privCatalogKnown =
                  (Array.isArray(rFirst?.relate_goods) && rFirst.relate_goods.length > 0) ||
                  (Array.isArray(refreshedPriv.body?.quality_vip?.[0]?.qualities) &&
                    refreshedPriv.body.quality_vip[0].qualities.length > 0);
                privResolved = true;
              }
            } else if (
              preferredQuality === '128' &&
              probeUrls.length > 0 &&
              !isTrialSnippet(probeRes?.body, song.duration, '128', probeUrls[0])
            ) {
              const verified = formatVerifiedQualityTag(probeRes?.body, '128', probeUrls[0], song.duration);
              const recoveredStream: ResolvedStream = {
                url: probeUrls[0],
                quality: verified.quality,
                sourceTag: verified.sourceTag,
                isUnblocked: false,
                cacheKey: buildAudioCacheKey(song, verified.quality, verified.sourceTag, false),
                availableQualities: allQualities(),
              };
              setCachedResolvedStream(song, preferredQuality, recoveredStream, cacheSignature);
              return recoveredStream;
            }
          } catch {
            // fall through to normal resolution
          }
        }
        if (!privResolved) {
          hashes = extractQualityHashesFromPrivilege(priv.body, { ...song, hash: catalogHash });
          privResolved = true;
        }
      }
    } catch {
      // non-fatal
    }
    // availableQualities = catalog tiers that exist (grey only those the
    // catalog truly lacks). Unknown catalog -> all tiers selectable; a
    // tier the account cannot obtain yet (VIP) stays selectable so the
    // preference can be set / retried instead of being greyed forever.
    const catalogQualities = extractAvailableQualities(hashes);
    const availableQualities =
      privResolved && privCatalogKnown
        ? catalogQualities
        : catalogQualities.length > 1
          ? catalogQualities
          : allQualities();

    const attempts: Array<{ hash: string; quality: string; useNew?: boolean; label: AudioQuality }> = [];
    const seen = new Set<string>();
    const pushAttempt = (hash: string | undefined, quality: string, label: AudioQuality, useNew = false) => {
      if (!hash) return;
      const key = `${hash.toLowerCase()}|${quality}|${useNew ? 'new' : 'v5'}`;
      if (seen.has(key)) return;
      seen.add(key);
      attempts.push({ hash, quality, label, useNew });
    };

    // High-tier lossless priority (aligned with md3Music):
    // Try BOTH `/v6/priv_url` (which honors `vip_token` & returns indexed qualities array) AND `/v5/url`
    // for Hi-Res / FLAC BEFORE falling back to 320k / 128k so downloads & VIP playback never prematurely downgrade!
    if (preferredQuality === 'high') {
      pushAttempt(hashes.high || catalogHash, 'high', 'high', true);
      pushAttempt(hashes.high, 'high', 'high', false);
      pushAttempt(hashes.flac || catalogHash, 'flac', 'flac', true);
      pushAttempt(hashes.flac, 'flac', 'flac', false);
      pushAttempt(hashes.ogg320, '320', '320', false);
      pushAttempt(hashes.mp3320, '320', '320', false);
      pushAttempt(hashes.mp3320 || catalogHash, '320', '320', true);
    } else if (preferredQuality === 'flac') {
      pushAttempt(hashes.flac || catalogHash, 'flac', 'flac', true);
      pushAttempt(hashes.flac, 'flac', 'flac', false);
      pushAttempt(hashes.ogg320, '320', '320', false);
      pushAttempt(hashes.mp3320, '320', '320', false);
      pushAttempt(hashes.mp3320 || catalogHash, '320', '320', true);
    } else if (preferredQuality === '320') {
      pushAttempt(hashes.ogg320, '320', '320', false);
      pushAttempt(hashes.mp3320, '320', '320', false);
      pushAttempt(hashes.mp3320 || catalogHash, '320', '320', true);
    }

    pushAttempt(hashes.ogg128, '128', '128', false);
    pushAttempt(hashes.mp3128 || catalogHash, '128', '128', false);
    pushAttempt(catalogHash, '', '128', false);
    pushAttempt(catalogHash, '128', '128', true);

    const urlMetaOpts = { albumId: song.albumId, albumAudioId: song.mixSongId };
    const desiredRank = QUALITY_TIER_RANK[preferredQuality] || 1;
    let bestOfficial: ResolvedStream | null = null;
    let sawBuyReject = false;

    const finalizeOfficialQualities = (winner: ResolvedStream): ResolvedStream => {
      const winRank = QUALITY_TIER_RANK[winner.quality] || 1;
      const baseList = Array.from(
        new Set<AudioQuality>([...availableQualities, winner.quality]),
      ).sort((a, b) => (QUALITY_TIER_RANK[a] || 1) - (QUALITY_TIER_RANK[b] || 1));
      let capReason: string | undefined;
      if (winRank < desiredRank) {
        capReason = sawBuyReject
          ? `來源最高 ${formatQualityShortName(winner.quality)}（${formatQualityShortName(preferredQuality)}需 VIP / 單曲權限）· 播實際拿到的，偏好已保留`
          : `來源最高 ${formatQualityShortName(winner.quality)} · 已選 ${formatQualityShortName(preferredQuality)}，播實際拿到的（偏好已保留，可換源重試）`;
      }
      return {
        ...winner,
        availableQualities: baseList,
        qualityCapReason:
          capReason ||
          (preferredBelowDesired
            ? `首選「${preferredBelowLabel || firstSourceLabel}」最高 ${formatQualityShortName(preferredBelowDesired.quality)}，改用酷狗曲庫實播 ${formatQualityShortName(winner.quality)}`
            : undefined),
      };
    };

    for (const attempt of attempts) {
      try {
        const res = attempt.useNew
          ? await kugouApi.getSongUrlNew(attempt.hash, attempt.quality, { albumAudioId: song.mixSongId })
          : await kugouApi.getSongUrl(attempt.hash, attempt.quality, urlMetaOpts);
        const chosenUrl = attempt.useNew
          ? pickPrivUrlForQuality(res?.body, attempt.label)
          : extractUrlsFromPayload(res?.body)[0] || '';
        if (!chosenUrl) continue;

        // Intercept KuGou `fail_process: ['buy']` on higher-tier probes (returns 30s preview URL)
        if (hasBuyFailProcess(res?.body) && attempt.label !== '128') {
          sawBuyReject = true;
          continue;
        }

        const verified = formatVerifiedQualityTag(res?.body, attempt.label, chosenUrl, song.duration);
        const trial = isTrialSnippet(res?.body, song.duration, verified.quality, chosenUrl);
        const effectiveAvail = Array.from(
          new Set<AudioQuality>([...availableQualities, verified.quality]),
        );
        const candidate: ResolvedStream = {
          url: chosenUrl,
          quality: verified.quality,
          sourceTag: verified.sourceTag,
          isUnblocked: false,
          cacheKey: trial ? undefined : buildAudioCacheKey(song, verified.quality, verified.sourceTag, false),
          availableQualities: effectiveAvail,
        };
        if (trial) {
          sawBuyReject = true;
          if (!fallbackTrial) fallbackTrial = candidate;
          continue;
        }
        const candRank = QUALITY_TIER_RANK[candidate.quality] || 1;
        if (!bestOfficial || candRank > (QUALITY_TIER_RANK[bestOfficial.quality] || 0)) {
          bestOfficial = candidate;
        }
        // Satisfied requested quality (or attempt already stepped down to <= candidate quality) -> return immediately!
        if (candRank >= desiredRank || candRank >= (QUALITY_TIER_RANK[attempt.label] || 1)) {
          // Only keep hunting if we haven't met desiredRank AND there are still higher-tier attempts left ahead
          const remainingBetter =
            candRank < desiredRank &&
            attempts
              .slice(attempts.indexOf(attempt) + 1)
              .some((rem) => (QUALITY_TIER_RANK[rem.label] || 1) > candRank);
          if (!remainingBetter) {
            const finalized = finalizeOfficialQualities(bestOfficial);
            if (
              (QUALITY_TIER_RANK[finalized.quality] || 1) < desiredRank &&
              enablePluginFallback
            ) {
              officialBelowDesired = finalized;
              break;
            }
            setCachedResolvedStream(song, preferredQuality, finalized, cacheSignature);
            return finalized;
          }
        }
      } catch {
        // continue
      }
    }

    if (bestOfficial && !officialBelowDesired) {
      const finalized = finalizeOfficialQualities(bestOfficial);
      if (
        (QUALITY_TIER_RANK[finalized.quality] || 1) < desiredRank &&
        enablePluginFallback
      ) {
        officialBelowDesired = finalized;
      } else {
        setCachedResolvedStream(song, preferredQuality, finalized, cacheSignature);
        return finalized;
      }
    }

    // 1b. KuGou Concept Edition Official Favorite-Page Unlock (`ppage_id=356753938`, md3Music / EchoMusic parity):
    // Tracks favorited in the user's KuGou account can unlock full official playback even when marked no-copyright/gray!
    // Must execute BEFORE external unblock plugins and BEFORE 30s trial snippets.
    try {
      if (officialBelowDesired || preferredBelowDesired) throw new Error('preferred fallback held for plugin tier attempt');
      const favUnlockRes = await kugouApi.getSongUrl(catalogHash, '', {
        albumId: song.albumId,
        albumAudioId: song.mixSongId,
        ppageId: '356753938',
      });
      const favUrl = extractUrlsFromPayload(favUnlockRes?.body)[0] || '';
      if (favUrl && !isTrialSnippet(favUnlockRes?.body, song.duration, '128', favUrl)) {
        const verified = formatVerifiedQualityTag(favUnlockRes?.body, '128', favUrl, song.duration);
        const tag = song.isGray ? `官方收藏解鎖 · ${verified.sourceTag}` : verified.sourceTag;
        const unlocked: ResolvedStream = {
          url: favUrl,
          quality: verified.quality,
          sourceTag: tag,
          isUnblocked: false,
          cacheKey: buildAudioCacheKey(song, verified.quality, tag, false),
          availableQualities: allQualities(),
          qualityCapReason: song.isGray
            ? `官方收藏解鎖通道 · 目前實播 ${formatQualityShortName(verified.quality)}，可選其他音質重試`
            : undefined,
        };
        setCachedResolvedStream(song, preferredQuality, unlocked, cacheSignature);
        return unlocked;
      }
    } catch {
      // fall through cleanly to external audio.resolver plugins
    }
  }

  // 2. 後段外掛（effective 順序酷狗之後；origin 未列入時附在最後）。
  // 1.0.38：首選 / 官方已有可播串流但低於已選音質時，後段源只有
  // 完全達到已選音質才可取代（並明說首選最高多少、改用誰）；
  // 只是中間檔位較高（如選母帶、酷狗 320、QQ ALAC）不換源，
  // 播首選實際拿到的。首選完全解析不到才退下一源並明說。
  const isExternalPluginTrack =
    !song.hash && (Boolean(originPluginId) || /^(?:ncm|qqm|qishui)_/i.test(String(song.id || '')));
  if (enablePluginFallback || forcePluginFallback || (isExternalPluginTrack && hasPluginResolver)) {
    const fallbackOrder = [...postKugouPlugins];
    if (originPluginId && !fallbackOrder.includes(originPluginId) && originPluginId !== firstSourceId) {
      fallbackOrder.push(originPluginId);
    }
    const rawExt = await pluginRuntime.resolveFallbackAudio(song, preferredQuality, {
      priorityOrder: fallbackOrder.length ? fallbackOrder : undefined,
    });
    if (rawExt) {
      const held = preferredBelowDesired || officialBelowDesired;
      const heldRank = held ? QUALITY_TIER_RANK[held.quality] || 1 : 0;
      const extVerified = verifyPluginStream(rawExt);
      const extRank = QUALITY_TIER_RANK[extVerified.quality] || 1;
      const meetsDesired = extRank >= desiredRankEarly;
      if (!held || (meetsDesired && extRank > heldRank)) {
        const notice = held
          ? `首選「${preferredBelowDesired ? preferredBelowLabel || firstSourceLabel : firstSourceLabel}」最高 ${formatQualityShortName(held.quality)}，改用來源「${rawExt.sourceTag || '擴充套件音源'}」實播 ${extVerified.actualLabel || formatQualityShortName(extVerified.quality)}`
          : firstSourceId === 'kugou' && !forcePluginFallback
            ? `首選「酷狗曲庫」暫無可用串流，改用來源「${rawExt.sourceTag || '擴充套件音源'}」實播 ${extVerified.actualLabel || formatQualityShortName(extVerified.quality)}`
            : undefined;
        const res = pluginStreamToResolved(rawExt, notice);
        res.availableQualities = officialBelowDesired?.availableQualities ?? allQualities();
        setCachedResolvedStream(song, preferredQuality, res, cacheSignature);
        return res;
      }
    }
  }

  // 首選 / 官方後備優先於離線快取，避免舊源快取覆寫首選。
  const heldBelowDesired = preferredBelowDesired || officialBelowDesired;
  if (heldBelowDesired) {
    setCachedResolvedStream(song, preferredQuality, heldBelowDesired, cacheSignature);
    return heldBelowDesired;
  }

  // 3. Offline / weak-network local cache fallback (Media3 SimpleCache up to 2GB+!)
  if (!forcePluginFallback) {
    const offlineFallback = await tryResolveLocalCachedStream(song, preferredQuality);
    if (offlineFallback) {
      return {
        ...offlineFallback,
        availableQualities: allQualities(),
        qualityCapReason: `目前為離線快取（${formatQualityShortName(offlineFallback.quality)}）`,
      };
    }
  }

  if (fallbackTrial) {
    return {
      ...fallbackTrial,
      sourceTag: '試聽片段',
      cacheKey: undefined,
      availableQualities: allQualities(),
      qualityCapReason: '當前僅可試聽 30 秒片段，可開啟解灰或切換其他音源',
    };
  }

  throw new Error(
    hasPluginResolver ? '暫無可用音源，點擊「換源」試試其他擴充套件音源' : '暫無可用官方音源，可在「擴充套件外掛」中安裝音源擴充套件',
  );
}
