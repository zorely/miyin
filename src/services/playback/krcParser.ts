import pako from 'pako';
import { Buffer } from 'buffer';
import type { LyricLine, LyricWord, ParsedLyrics, Song } from '@/types/music';
import { kugouApi } from '@/services/kugou/kugouEngine';
import { nativeHttpRequest } from '@/native/echoHttp';
import { echoSystem, type LocalLyricsResult } from '@/native/echoSystem';
import { pluginRuntime } from '@/services/plugins/pluginRuntime';
import { isLocalSong, logLocalOfflineBlock } from './localOfflineGuard';
import { isTtmlText, parseTtmlLyrics } from './ttmlParser';

// Standard KuGou KRC XOR decryption key (16 bytes)
const KRC_XOR_KEY = [64, 71, 97, 119, 94, 50, 116, 71, 81, 54, 49, 45, 206, 210, 110, 105];

/**
 * Decode Base64-encoded encrypted KuGou KRC payload -> UTF-8 KRC text
 */
export function decodeKrcBase64(base64Content: string): string {
  const raw = Buffer.from(base64Content.trim(), 'base64');
  // KRC starts with 4-byte magic header "krc1"
  if (raw.length < 5) return raw.toString('utf8');
  const isMagic = raw[0] === 0x6b && raw[1] === 0x72 && raw[2] === 0x63 && raw[3] === 0x31;
  if (!isMagic) {
    // Already plain text / LRC encoded in base64
    return raw.toString('utf8');
  }
  const decrypted = new Uint8Array(raw.length - 4);
  for (let i = 0; i < decrypted.length; i += 1) {
    decrypted[i] = raw[i + 4] ^ KRC_XOR_KEY[i % KRC_XOR_KEY.length];
  }
  const inflated = pako.inflate(decrypted);
  return Buffer.from(inflated).toString('utf8').replace(/^\uFEFF/, '');
}

interface KrcLanguageTrack {
  type: number; // 0 = romanization/transliteration, 1 = translation
  lyricContent: string[][];
}

function parseKrcLanguageHeader(krcText: string): { translations: string[]; romanizations: string[] } {
  const m = /\[language:([A-Za-z0-9+/=]+)\]/i.exec(krcText);
  if (!m) return { translations: [], romanizations: [] };
  try {
    const jsonStr = Buffer.from(m[1], 'base64').toString('utf8');
    const parsed = JSON.parse(jsonStr) as { content?: KrcLanguageTrack[] };
    const tracks = Array.isArray(parsed?.content) ? parsed.content : [];
    const translations: string[] = [];
    const romanizations: string[] = [];
    for (const track of tracks) {
      if (!Array.isArray(track?.lyricContent)) continue;
      if (track.type === 1) {
        for (const row of track.lyricContent) {
          translations.push(Array.isArray(row) ? row.join('').trim() : String(row || '').trim());
        }
      } else if (track.type === 0) {
        for (const row of track.lyricContent) {
          romanizations.push(Array.isArray(row) ? row.join(' ').trim() : String(row || '').trim());
        }
      }
    }
    return { translations, romanizations };
  } catch {
    return { translations: [], romanizations: [] };
  }
}

/**
 * Parse decoded KRC text into word-by-word LyricLine[] with translations
 */
export function parseKrcText(krcText: string): ParsedLyrics {
  const cleaned = String(krcText || '').replace(/^\uFEFF/, '');
  const { translations, romanizations } = parseKrcLanguageHeader(cleaned);
  const rawLines = cleaned.split(/\r?\n/);

  const lineRe = /^\[(\d+),(\d+)\](.*)$/;
  const wordRe = /<(\d+),(\d+),\d+>([^<]*)/g;

  const lines: LyricLine[] = [];
  let lyricIdx = 0;
  // 1.0.29 發音/翻譯錯位根因：language 陣列有時不含空行、主歌詞
  // 卻逐行計數，索引整首偏移一行，發音落到下一句下。先數非空行：
  // 陣列長度與非空行數相等時只對非空行計數，否則逐行計數。
  const timedTexts = rawLines.map((raw) => lineRe.exec(raw.trim())).filter(Boolean)
    .map((m) => (m![3] || '').replace(/<[^>]+>/g, '').trim());
  const nonEmptyCount = timedTexts.filter(Boolean).length;
  const alignNonEmpty = (arr: string[]) => arr.length > 0 && arr.length === nonEmptyCount && nonEmptyCount !== timedTexts.length;
  const transNonEmpty = alignNonEmpty(translations);
  const romaNonEmpty = alignNonEmpty(romanizations);
  let transIdx = 0; let romaIdx = 0;

  for (const raw of rawLines) {
    const m = lineRe.exec(raw.trim());
    if (!m) continue;
    const lineStart = Number(m[1]);
    const lineDur = Number(m[2]);
    const body = m[3] || '';

    const words: LyricWord[] = [];
    let fullText = '';
    wordRe.lastIndex = 0;
    let wm: RegExpExecArray | null;
    while ((wm = wordRe.exec(body)) !== null) {
      const wOffset = Number(wm[1]);
      const wDur = Number(wm[2]);
      const wText = wm[3] || '';
      if (wText.length > 0) {
        words.push({
          startMs: lineStart + wOffset,
          durationMs: Math.max(40, wDur),
          text: wText,
        });
        fullText += wText;
      }
    }

    const trimmedText = (fullText || body.replace(/<[^>]+>/g, '')).trim();
    const translation = translations[transNonEmpty ? transIdx : lyricIdx] || undefined;
    const romanization = romanizations[romaNonEmpty ? romaIdx : lyricIdx] || undefined;
    lyricIdx += 1;
    if (trimmedText) { transIdx += 1; romaIdx += 1; }

    if (!trimmedText) continue;
    lines.push({
      startMs: lineStart,
      endMs: lineStart + Math.max(200, lineDur),
      text: trimmedText,
      translation: translation && translation !== '//' ? translation : undefined,
      romanization: romanization && romanization !== '//' ? romanization : undefined,
      words: words.length > 0 ? words : undefined,
    });
  }

  lines.sort((a, b) => a.startMs - b.startMs);
  return {
    lines,
    timingKind: 'timed',
    hasWordTiming: lines.some((l) => Boolean(l.words && l.words.length > 0)),
    hasTranslation: lines.some((l) => Boolean(l.translation)),
    hasRomanization: lines.some((l) => Boolean(l.romanization)),
    source: 'kugou-krc',
  };
}

/**
 * Parse standard LRC (supporting optional interleaved bilingual translation and romanization/transliteration tracks)
 */
export function parseLrcText(
  lrcText: string,
  translationLrc?: string,
  source: ParsedLyrics['source'] = 'kugou-lrc',
  romanizationLrc?: string,
): ParsedLyrics {
  const timeRe = /\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/g;
  const entries = new Map<number, string[]>();
  const romaMap = new Map<number, string>();

  const parseTimestampedMap = (text: string, onEntry: (startMs: number, content: string) => void) => {
    for (const raw of String(text || '').replace(/^\uFEFF/, '').split(/\r?\n/)) {
      const matches = [...raw.matchAll(timeRe)];
      if (!matches.length) continue;
      const content = raw.replace(timeRe, '').trim();
      if (!content || content === '//') continue;
      for (const m of matches) {
        const min = Number(m[1]) || 0;
        const sec = Number(m[2]) || 0;
        const ms = Number(String(m[3] || '0').padEnd(3, '0').slice(0, 3)) || 0;
        const startMs = min * 60000 + sec * 1000 + ms;
        onEntry(startMs, content);
      }
    }
  };

  parseTimestampedMap(lrcText, (startMs, content) => {
    const bucket = entries.get(startMs) ?? [];
    if (!bucket.includes(content)) bucket.push(content);
    entries.set(startMs, bucket);
  });
  // 1.0.27 翻譯錯位修：翻譯/發音 LRC 時間戳常與原文差數十至
  // 數百毫秒（或只到秒），舊版只認完全相同時間戳，翻譯被拆成
  // 獨立行、整首錯位。改配到最近的原文行（容差 1.5 秒）。
  const mainTimes = Array.from(entries.keys()).sort((a, b) => a - b);
  // 1.0.29 根因：舊版用「最近時間戳」配對，發音軌時間戳常比主行
  // 晚半句以上，離下一句更近就被配到下一句、顯示在下一句下面。
  // 改法：條數與主行相等時按順序一一配對（免疫系統性偏移）；
  // 否則用區間配對——屬於 start<=t<nextStart 的那一行，容許提前 1.5 秒。
  const pairSubTrack = (subLrc: string, put: (target: number, content: string) => void) => {
    const subs: { startMs: number; content: string }[] = [];
    parseTimestampedMap(subLrc, (startMs, content) => subs.push({ startMs, content }));
    subs.sort((a, b) => a.startMs - b.startMs);
    if (subs.length === mainTimes.length && subs.length > 0) {
      subs.forEach((s, i) => put(mainTimes[i], s.content));
      return;
    }
    for (const s of subs) {
      let target: number | null = null;
      for (const mt of mainTimes) { if (mt <= s.startMs + 400) target = mt; else break; }
      if (target === null && mainTimes.length && mainTimes[0] - s.startMs <= 1500) target = mainTimes[0];
      if (target !== null) put(target, s.content);
    }
  };
  if (translationLrc) {
    pairSubTrack(translationLrc, (target, content) => {
      const bucket = entries.get(target) ?? [];
      if (!bucket.includes(content)) bucket.push(content);
      entries.set(target, bucket);
    });
  }
  if (romanizationLrc) {
    pairSubTrack(romanizationLrc, (target, content) => {
      if (!romaMap.has(target)) romaMap.set(target, content);
    });
  }

  const sortedTimes = Array.from(entries.keys()).sort((a, b) => a - b);
  const lines: LyricLine[] = sortedTimes.map((startMs, idx) => {
    const texts = entries.get(startMs)!;
    const nextStart = sortedTimes[idx + 1] ?? startMs + 4000;
    const roma = romaMap.get(startMs);
    return {
      startMs,
      endMs: Math.max(startMs + 300, nextStart),
      text: texts[0],
      translation: texts.length > 1 ? texts[1] : undefined,
      romanization: roma && roma !== texts[0] ? roma : undefined,
    };
  });

  return {
    lines,
    timingKind: 'timed',
    hasWordTiming: false,
    hasTranslation: lines.some((l) => Boolean(l.translation)),
    hasRomanization: lines.some((l) => Boolean(l.romanization)),
    source,
  };
}

const LRC_TIMESTAMP_RE = /\[\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?\]/;
const LRC_METADATA_RE = /^\[(?:ti|ar|al|by|offset|length|re|ve|id|hash|sign|qq|total|language)\s*:[^\]]*\]$/i;
// Enhanced-LRC per-word tags like <00:12.50>
const ENHANCED_LRC_WORD_TAG_RE = /<\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?>/g;

export function hasLrcTimestamps(text: string): boolean {
  return LRC_TIMESTAMP_RE.test(String(text || ''));
}

/**
 * Parse plain (untimed) lyrics text: one line per lyric line, spread evenly
 * across the track duration (4s per line when the duration is unknown).
 */
export function parsePlainLyricsText(
  text: string,
  durationSec: number,
  source: ParsedLyrics['source'] = 'embedded',
  subLines?: { translation?: string; romanization?: string },
): ParsedLyrics {
  const texts = String(text || '')
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .map((raw) =>
      raw
        .replace(ENHANCED_LRC_WORD_TAG_RE, '')
        .replace(/\[\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?\]/g, '')
        .trim(),
    )
    .filter((line) => line.length > 0 && !LRC_METADATA_RE.test(line));

  const totalMs =
    Number.isFinite(durationSec) && durationSec > 0 ? Math.round(durationSec * 1000) : texts.length * 4000;
  const slotMs = texts.length > 0 ? totalMs / texts.length : 0;
  // 翻譯／發音若也是靜態逐行且行數相同，按順序配到主行下
  // （緊跟當前主歌詞）；行數不同就不配，寧缺勿錯位。
  const plainSub = (raw?: string): string[] => {
    const rows = String(raw || '')
      .replace(/^\uFEFF/, '')
      .split(/\r?\n/)
      .map((r) => r.replace(/\[\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?\]/g, '').trim())
      .filter((r) => r.length > 0 && !LRC_METADATA_RE.test(r));
    return rows.length === texts.length ? rows : [];
  };
  const translations = plainSub(subLines?.translation);
  const romanizations = plainSub(subLines?.romanization);
  const lines: LyricLine[] = texts.map((lineText, idx) => {
    const startMs = Math.round(idx * slotMs);
    const endMs = Math.round((idx + 1) * slotMs);
    return {
      startMs,
      endMs: Math.max(startMs + 300, endMs),
      text: lineText,
      translation: translations[idx] && translations[idx] !== lineText ? translations[idx] : undefined,
      romanization: romanizations[idx] && romanizations[idx] !== lineText ? romanizations[idx] : undefined,
    };
  });

  return {
    lines,
    timingKind: 'static',
    hasWordTiming: false,
    hasTranslation: lines.some((l) => Boolean(l.translation)),
    hasRomanization: lines.some((l) => Boolean(l.romanization)),
    source,
  };
}

/**
 * Local lyrics payload. `sidecarTtml` is the same-name .ttml sidecar
 * (Apple Music word-by-word); native layers that do not return it yet
 * simply omit the field. TTML found inside the .lrc/embedded strings
 * (some tools embed it in tags) is detected and parsed as TTML too.
 */
export interface LocalLyricsInput extends Omit<LocalLyricsResult, 'sidecarTtml'> {
  sidecarTtml?: string | null;
}

/**
 * Pick lyrics from a local file result, in priority order:
 * sidecar .ttml > sidecar .lrc (timed or plain) > embedded tag lyrics
 * (TTML, timed or plain). A malformed/empty TTML falls through to the
 * next candidate instead of masking usable .lrc/embedded lyrics.
 * Returns null when nothing yields any line.
 */
export function pickLocalLyrics(
  result: LocalLyricsInput | null | undefined,
  durationSec: number,
): ParsedLyrics | null {
  if (!result) return null;

  const ttml = String(result.sidecarTtml || '').trim();
  if (ttml) {
    const parsed = parseTtmlLyrics(ttml, { durationSec, source: 'local-ttml' });
    if (parsed.lines.length > 0) return parsed;
  }

  const candidates: Array<{ text: string | null; source: 'local-lrc' | 'embedded' }> = [
    { text: result.sidecarLyrics, source: 'local-lrc' },
    { text: result.embeddedLyrics, source: 'embedded' },
  ];
  for (const { text, source } of candidates) {
    const clean = String(text || '').trim();
    if (!clean) continue;
    if (isTtmlText(clean)) {
      const parsed = parseTtmlLyrics(clean, {
        durationSec,
        source: source === 'local-lrc' ? 'local-ttml' : 'embedded',
      });
      if (parsed.lines.length > 0) return parsed;
      continue;
    }
    const parsed = hasLrcTimestamps(clean)
      ? parseLrcText(clean.replace(ENHANCED_LRC_WORD_TAG_RE, ''), undefined, source)
      : parsePlainLyricsText(clean, durationSec, source);
    if (parsed.lines.length > 0) return parsed;
  }
  return null;
}

/** Filesystem path / content URI for a local song, or '' when not local. */
export function getLocalSongPath(song: Song): string {
  const localPath = String(song.localFilePath || '').trim();
  if (localPath) return localPath;
  const resolved = String(song.resolvedUrl || '').trim();
  if (/^(?:file|content):\/\//i.test(resolved)) return resolved;
  return '';
}

async function fetchNeteaseFallbackLyrics(song: Song): Promise<ParsedLyrics | null> {
  try {
    const kw = encodeURIComponent(`${song.title} ${song.artist}`.trim());
    const searchRes = await nativeHttpRequest({
      method: 'GET',
      url: `https://music.163.com/api/search/get/web?s=${kw}&type=1&offset=0&limit=5`,
      headers: { Referer: 'https://music.163.com/', 'User-Agent': 'Mozilla/5.0' },
      readTimeoutMs: 6000,
    });
    const parsedSearch = JSON.parse(searchRes.body);
    const id = parsedSearch?.result?.songs?.[0]?.id;
    if (!id) return null;

    const lrcRes = await nativeHttpRequest({
      method: 'GET',
      url: `https://music.163.com/api/song/lyric?id=${id}&lv=1&tv=1&rv=1`,
      headers: { Referer: 'https://music.163.com/', 'User-Agent': 'Mozilla/5.0' },
      readTimeoutMs: 6000,
    });
    const parsedLrc = JSON.parse(lrcRes.body);
    const orig = String(parsedLrc?.lrc?.lyric || '').trim();
    const trans = String(parsedLrc?.tlyric?.lyric || '').trim();
    const roma = String(parsedLrc?.romalrc?.lyric || '').trim();
    if (!orig) return null;
    if (!hasLrcTimestamps(orig)) {
      // 只有靜態歌詞：保留逐行文字，交給裝置端自動對時（1.0.41）
      const plain = parsePlainLyricsText(orig, song.duration, 'netease', {
        translation: trans,
        romanization: roma,
      });
      return plain.lines.length > 0 ? plain : null;
    }
    const parsed = parseLrcText(orig, trans, 'netease', roma);
    return parsed.lines.length > 0 ? parsed : null;
  } catch {
    return null;
  }
}

async function fetchLrclibFallbackLyrics(song: Song): Promise<ParsedLyrics | null> {
  try {
    const url = `https://lrclib.net/api/get?track_name=${encodeURIComponent(song.title)}&artist_name=${encodeURIComponent(song.artist)}`;
    const res = await nativeHttpRequest({
      method: 'GET',
      url,
      headers: { 'User-Agent': 'EchoMusicMobile/1.0' },
      readTimeoutMs: 6000,
    });
    if (res.status !== 200) return null;
    const data = JSON.parse(res.body);
    const synced = String(data?.syncedLyrics || '').trim();
    if (synced) {
      const parsed = parseLrcText(synced, undefined, 'lrclib');
      if (parsed.lines.length > 0) return parsed;
    }
    // 只有靜態歌詞：保留逐行文字，交給裝置端自動對時（1.0.41）
    const plainText = String(data?.plainLyrics || '').trim();
    if (!plainText) return null;
    const plain = parsePlainLyricsText(plainText, song.duration, 'lrclib');
    return plain.lines.length > 0 ? plain : null;
  } catch {
    return null;
  }
}

const lyricsCache = new Map<string, ParsedLyrics>();

export function clearLyricsCache(): void {
  lyricsCache.clear();
}

export async function fetchLyricsForSong(
  song: Song,
  options?: {
    /**
     * Online lyric lookup for a LOCAL song. Defaults to false (hard rule:
     * local playback is zero-network; lyrics come from sidecar .ttml/
     * .lrc / embedded tags only). Callers may pass true only when the user has
     * explicitly turned off local offline mode or explicitly invoked an
     * online match — and the result only fills lyrics metadata.
     */
    allowOnlineForLocal?: boolean;
  },
): Promise<ParsedLyrics> {
  const localPath = getLocalSongPath(song);
  // Local songs are keyed by file path so their lyrics never mix with the
  // online cache entries of a same-title streaming track (or vice versa).
  const cacheKey = localPath ? `local:${localPath}` : song.hash || `${song.artist}:${song.title}`;
  const cached = lyricsCache.get(cacheKey);
  if (cached) {
    // Local offline: plugin lyric filters can reach the network via
    // ctx.http/ctx.kugou, so local lyrics bypass them entirely.
    if (isLocalSong(song) && !options?.allowOnlineForLocal) return cached;
    return pluginRuntime.applyLyricFilters(cached, song);
  }

  // 0. Local file: sidecar .ttml > sidecar .lrc > embedded, before online
  if (localPath) {
    const localResult = await echoSystem.readLocalLyrics(localPath).catch(() => null);
    const localLyrics = pickLocalLyrics(localResult, song.duration);
    if (localLyrics) {
      lyricsCache.set(cacheKey, localLyrics);
      if (!options?.allowOnlineForLocal) return localLyrics;
      return pluginRuntime.applyLyricFilters(localLyrics, song);
    }
  }

  if (isLocalSong(song) && !options?.allowOnlineForLocal) {
    logLocalOfflineBlock('online lyrics lookup', song);
    return { lines: [], hasWordTiming: false, hasTranslation: false, source: 'none' };
  }

  // 1. KuGou KRC (word-by-word + embedded translation)
  try {
    const keyword = `${song.artist} - ${song.title}`.trim();
    const searchRes = await kugouApi.searchLyric(keyword, song.hash, song.duration * 1000);
    const candidates = searchRes?.body?.candidates ?? [];
    if (Array.isArray(candidates) && candidates.length > 0) {
      const best = candidates[0];
      const dlRes = await kugouApi.downloadLyric(String(best.id), String(best.accesskey), 'krc');
      const content = String(dlRes?.body?.content || '');
      if (content) {
        const decoded = decodeKrcBase64(content);
        const parsed =
          decoded.includes('<') && /\[\d+,\d+\]/.test(decoded)
            ? parseKrcText(decoded)
            : hasLrcTimestamps(decoded)
              ? parseLrcText(decoded, undefined, 'kugou-lrc')
              : parsePlainLyricsText(decoded, song.duration, 'kugou-lrc');
        if (parsed.lines.length > 0) {
          lyricsCache.set(cacheKey, parsed);
          return pluginRuntime.applyLyricFilters(parsed, song);
        }
      }
    }
  } catch {
    // continue to fallback
  }

  // 2. NetEase bilingual LRC fallback
  const neLyrics = await fetchNeteaseFallbackLyrics(song);
  if (neLyrics) {
    lyricsCache.set(cacheKey, neLyrics);
    return pluginRuntime.applyLyricFilters(neLyrics, song);
  }

  // 3. LRCLIB international fallback
  const lrcLib = await fetchLrclibFallbackLyrics(song);
  if (lrcLib) {
    lyricsCache.set(cacheKey, lrcLib);
    return pluginRuntime.applyLyricFilters(lrcLib, song);
  }

  return { lines: [], hasWordTiming: false, hasTranslation: false, source: 'none' };
}
