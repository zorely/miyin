/**
* iTunes Search API client（v2.8.1）。
*
* 本地零聯網原則：本模組只在使用者主動搜尋 / 補齊資料 / 套用封面時
* 才發出請求，播放與瀏覽本地曲庫不會觸發任何 iTunes 連線。
*
* - 免金鑰公開 API：https://itunes.apple.com/search 與 /lookup
* - 節流：滑動視窗約 20 次 / 分鐘（Apple 公開建議上限），超額排隊等待
* - 快取：記憶體 + localStorage 持久，鍵含 country / term / id，
* 命中快取不佔節流額度
* - 錯誤一律以 ItunesError 代碼回報，UI 映射繁體提示，不露 raw 英文
*/
import type { ItunesCountry} from '@/types/music';
import { convertToTraditionalChars } from '@/utils/zhConvert';

export type { ItunesCountry};

export const ITUNES_COUNTRIES: ItunesCountry[] = ['TW', 'HK', 'US', 'JP'];

export function sanitizeItunesCountry(raw: unknown): ItunesCountry {
return raw === 'HK' || raw === 'US' || raw === 'JP' || raw === 'TW'? raw: 'TW';
}

export interface ItunesTrack {
wrapperType?: string;
kind?: string;
trackId: number;
trackCensoredName?: string;
collectionCensoredName?: string;
artistViewUrl?: string;
collectionViewUrl?: string;
trackViewUrl?: string;
artworkUrl30?: string;
artworkUrl60?: string;
artworkUrl100?: string;
collectionPrice?: number;
trackPrice?: number;
currency?: string;
/** API 回傳的 country 原文（如 TWN）；country 欄位為查詢商店。 */
storeCountry?: string;
releaseDateRaw?: string;
primaryGenreName?: string;
genreIds?: number[];
trackExplicitness?: string;
collectionExplicitness?: string;
trackTimeMillis?: number;
isStreamable?: boolean;
/** 其餘公開欄位原文保存（previewUrl 除外：不取得不播放 30 秒預覽）。 */
extra?: Record<string, unknown>;
trackName: string;
artistId: number;
artistName: string;
collectionId: number;
collectionName: string;
artworkUrl: string;
/** 升解析後的高解析封面（1000x1000bb）。 */
artworkUrlHiRes: string;
/** YYYY-MM-DD（取 releaseDate 日期部分，不受時區影響）。 */
releaseDate: string;
genre: string;
durationSec: number;
trackNumber?: number;
trackCount?: number;
discNumber?: number;
discCount?: number;
country: ItunesCountry;
}

export interface ItunesAlbum {
wrapperType?: string;
collectionType?: string;
collectionId: number;
collectionCensoredName?: string;
collectionArtistId?: number;
collectionArtistName?: string;
collectionArtistViewUrl?: string;
artistViewUrl?: string;
collectionViewUrl?: string;
artworkUrl30?: string;
artworkUrl60?: string;
artworkUrl100?: string;
collectionPrice?: number;
currency?: string;
storeCountry?: string;
releaseDateRaw?: string;
primaryGenreName?: string;
genreIds?: number[];
collectionExplicitness?: string;
contentAdvisoryRating?: string;
extra?: Record<string, unknown>;
collectionName: string;
artistId: number;
artistName: string;
artworkUrl: string;
artworkUrlHiRes: string;
releaseDate: string;
genre: string;
trackCount?: number;
copyright?: string;
country: ItunesCountry;
}

export interface ItunesArtist {
wrapperType?: string;
artistType?: string;
artistId: number;
artistName: string;
artistLinkUrl?: string;
amgArtistId?: number;
primaryGenreId?: number;
primaryGenreName?: string;
genre: string;
country: ItunesCountry;
extra?: Record<string, unknown>;
}

export interface ItunesSearchResult {
songs: ItunesTrack[];
albums: ItunesAlbum[];
artists: ItunesArtist[];
}

export type ItunesErrorCode = 'network' | 'http' | 'parse' | 'disabled' | 'empty';

export class ItunesError extends Error {
code: ItunesErrorCode;
status?: number;
constructor(code: ItunesErrorCode, status?: number) {
super(`itunes:${code}`);
this.name = 'ItunesError';
this.code = code;
this.status = status;
}
}

// ---------------------------------------------------------------------------
// 純函式：封面升解析 / 發行日 / 英文名 / 候選評分
// ---------------------------------------------------------------------------

/**
* artworkUrl100 升解析：Apple 圖床路徑以 `100x100bb.jpg` 結尾，
* 換成 `1000x1000bb.jpg` 即取得高解析封面。非此格式原樣回傳。
*/
export function upgradeArtworkUrl(url: string, size = 1000): string {
const clean = String(url || '').trim();
if (!clean) return '';
return clean.replace(/\/\d+x\d+bb(\.[a-z0-9]+)?(?=$|[?#])/i, `/${size}x${size}bb$1`);
}

/**
* 解析 iTunes releaseDate（ISO 8601，如 2026-12-18T08:00:00Z）為
* YYYY-MM-DD。直接取日期部分，不經 Date 換算，避免時區差一天。
* 無法解析回 ''。
*/
export function parseItunesReleaseDate(raw: unknown): string {
const clean = String(raw?? '').trim();
const m = clean.match(/^(\d{4})-(\d{2})-(\d{2})/);
if (!m) return '';
const month = Number(m[2]);
const day = Number(m[3]);
if (month < 1 || month > 12 || day < 1 || day > 31) return '';
return `${m[1]}-${m[2]}-${m[3]}`;
}

/** 任意來源的日期字串正規化為 YYYY-MM-DD（專輯頁顯示到年月日用）。 */
export function formatReleaseDate(raw: unknown): string {
return parseItunesReleaseDate(raw);
}

const CJK_RE = /[\u3400-\u9fff\uf900-\ufaff]/;
const LATIN_RE = /[A-Za-z]/;

export function containsCjk(text: string): boolean {
return CJK_RE.test(String(text || ''));
}

/** 是否為拉丁字母為主的名字（可視為英文名）：含拉丁字母且不含中日韓漢字。 */
export function isLatinName(text: string): boolean {
const clean = String(text || '').trim();
return Boolean(clean) && LATIN_RE.test(clean) &&!CJK_RE.test(clean);
}

/**
* 歌手顯示名：本地名含中文且 iTunes 英文名為拉丁字母時組合
* 「林家謙 (Terence Lam)」；避免重複（英文名已含在本地名中、
* 兩者相同、或本地名本身就是英文時只顯示本地名）。
*
* 播放頁整合介面：`formatArtistDisplayName(song.artist, song.artistEnglishName)`。
*/
export function formatArtistDisplayName(
localName: string,
englishName?: string | null,
): string {
const rawLocal = String(localName || '').trim();
// 1.0.29 語言碼（en/zh-TW）不是歌手名，永遠不顯示
const isLangCode = (s: string) => /^[a-z]{2}(-[A-Za-z]{2,4})?$/.test(s);
const local = isLangCode(rawLocal) ? '' : rawLocal;
const english = isLangCode(String(englishName || '').trim()) ? '' : String(englishName || '').trim();
if (!local) return english;
if (!english) return local;
if (!containsCjk(local)) return local;
if (!isLatinName(english)) return local;
if (local.toLowerCase() === english.toLowerCase()) return local;
if (local.toLowerCase().includes(english.toLowerCase())) return local;
return `${local} (${english})`;
}

/**
* 由 iTunes artistName 推導英文名：本地名含中文、iTunes 名為拉丁字母
* 時，iTunes 名即英文名；其餘情況回 ''（需另查 US 商店，見
* fetchArtistEnglishName）。
*/
export function deriveArtistEnglishName(localName: string, itunesArtistName: string): string {
const itunes = String(itunesArtistName || '').trim();
if (!containsCjk(localName)) return '';
if (!isLatinName(itunes)) return '';
if (String(localName).toLowerCase().includes(itunes.toLowerCase())) return '';
return itunes;
}

/** 候選比對正規化：小寫、去標點空白、去 feat. 後綴標記。 */
export function normalizeMatchText(raw: string): string {
return convertToTraditionalChars(String(raw || ''))
.toLowerCase()
.replace(/[（(][^）)]*(?:feat\.?|ft\.?|with)[^）)]*[）)]/gi, '')
.replace(/\b(?:feat\.?|ft\.?)\b.*$/i, '')
.replace(/[\s\-_·・,，.。:：;；'"“”‘’()（）[\]/\\|&＋+]/g, '')
.trim();
}

export interface CandidateScoreInput {
title: string;
artist: string;
/** 歌手英文名（Kelly Chen），與中文名互為別名一起配對。 */
artistEnglishName?: string;
album?: string;
durationSec?: number;
}

export interface ScoredItunesCandidate {
track: ItunesTrack;
score: number;
/** 夠格預選 / 自動套用：歌名對上且歌手或專輯+時長佐證。 */
eligible: boolean;
}

/** 預選門檻：低於此分（尤其 0%）絕不預選、絕不自動套用。 */
export const ITUNES_CANDIDATE_MIN_SCORE = 60;

function artistAliases(local: CandidateScoreInput): string[] {
const raw = [local.artist, local.artistEnglishName || ''];
const out = new Set<string>();
for (const name of raw) {
const clean = String(name || '').trim();
if (!clean) continue;
out.add(normalizeMatchText(clean));
// 「陳慧琳 (Kelly Chen)」拆出括號內外兩個名字都當別名。
for (const part of clean.split(/[()（）]/)) {
const n = normalizeMatchText(part);
if (n) out.add(n);
}
}
return [...out].filter(Boolean);
}

function candidateScoreParts(local: CandidateScoreInput, cand: ItunesTrack) {
let title = 0;
const lt = normalizeMatchText(local.title);
const ct = normalizeMatchText(cand.trackName);
if (lt && ct) {
if (lt === ct) title = 50;
else if (lt.includes(ct) || ct.includes(lt)) title = 32;
}
let artist = 0;
const ca = normalizeMatchText(cand.artistName);
for (const la of artistAliases(local)) {
if (!la || !ca) continue;
if (la === ca) artist = Math.max(artist, 30);
else if (la.includes(ca) || ca.includes(la)) artist = Math.max(artist, 18);
}
let album = 0;
const stripSingle = (x: string) => x.replace(/(single|ep)$/i, '');
const lb = stripSingle(normalizeMatchText(local.album || ''));
const cb = stripSingle(normalizeMatchText(cand.collectionName));
if (lb && cb && (lb === cb || lb.includes(cb) || cb.includes(lb))) album = 10;
let duration = 0;
const ld = Number(local.durationSec || 0);
if (ld > 0 && cand.durationSec > 0) {
const diff = Math.abs(ld - cand.durationSec);
if (diff <= 2) duration = 10;
else if (diff <= 5) duration = 5;
}
return { title, artist, album, duration };
}

/**
 * 補齊資料候選評分（0–100）：歌名完全相同 50 / 互相包含 32，
 * 歌手（中文名 / 英文名別名，繁簡正規化後）完全相同 30 /
 * 互相包含 18，專輯相同 10，時長差 ≤2 秒 10 / ≤5 秒 5。
 */
export function scoreItunesCandidate(local: CandidateScoreInput, cand: ItunesTrack): number {
const p = candidateScoreParts(local, cand);
return Math.min(100, p.title + p.artist + p.album + p.duration);
}

/**
 * 1.0.38 候選排序與預選資格：依分數、時長差、發行日新到舊排序。
 * eligible 需同時滿足：總分 >= 60、歌名對上（>=32），且歌手對上
 * 或專輯+時長雙佐證（英文名 / 繁簡對不上時靠後者，如
 * Kelly Chen ↔ 陳慧琳）。0% 或低分候選永遠不夠格。
 */
export function rankItunesCandidates(
local: CandidateScoreInput,
tracks: ItunesTrack[],
): ScoredItunesCandidate[] {
const ld = Number(local.durationSec || 0);
return tracks
.map((track) => {
const parts = candidateScoreParts(local, track);
const score = Math.min(100, parts.title + parts.artist + parts.album + parts.duration);
const eligible =
score >= ITUNES_CANDIDATE_MIN_SCORE &&
parts.title >= 32 &&
(parts.artist > 0 || (parts.album > 0 && parts.duration >= 10));
return { track, score, eligible };
})
.sort((a, b) => {
if (b.score !== a.score) return b.score - a.score;
const da = ld > 0 && a.track.durationSec ? Math.abs(ld - a.track.durationSec) : 9999;
const db = ld > 0 && b.track.durationSec ? Math.abs(ld - b.track.durationSec) : 9999;
if (da !== db) return da - db;
return b.track.releaseDate.localeCompare(a.track.releaseDate);
});
}

/** 可預選的候選：排序第一且夠格才回，否則 null（明說未找到）。 */
export function pickPreselectCandidate(
local: CandidateScoreInput,
tracks: ItunesTrack[],
): ScoredItunesCandidate | null {
const ranked = rankItunesCandidates(local, tracks);
return ranked[0]?.eligible ? ranked[0] : null;
}

// ---------------------------------------------------------------------------
// API 回應解析（fixture 可測，不打真 API）
// ---------------------------------------------------------------------------

function num(raw: unknown): number {
const n = Number(raw);
return Number.isFinite(n)? n: 0;
}

function str(raw: unknown): string {
return typeof raw === 'string'? raw.trim(): '';
}


// 1.0.32：公開欄位全部解析保存。已知欄位型別化，其餘標量欄位進
// extra 原文保存；previewUrl 明確丟棄（使用者規則：不要 30 秒預覽，
// 不取得、不保存、不播放）。
const ITUNES_KNOWN_KEYS = new Set([
  'wrapperType','kind','collectionType','artistType','trackId','trackName',
  'trackCensoredName','artistId','artistName','artistViewUrl','artistLinkUrl',
  'amgArtistId','collectionId','collectionName','collectionCensoredName',
  'collectionArtistId','collectionArtistName','collectionArtistViewUrl',
  'collectionViewUrl','trackViewUrl','artworkUrl30','artworkUrl60',
  'artworkUrl100','collectionPrice','trackPrice','currency','country',
  'releaseDate','primaryGenreName','primaryGenreId','genreIds','copyright',
  'trackCount','discCount','discNumber','trackNumber','trackTimeMillis',
  'trackExplicitness','collectionExplicitness','contentAdvisoryRating',
  'isStreamable','previewUrl',
]);

function extraFields(raw: any): Record<string, unknown> | undefined {
  const extra: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(raw || {})) {
    if (ITUNES_KNOWN_KEYS.has(k)) continue;
    if (v === null || ['string', 'number', 'boolean'].includes(typeof v)) extra[k] = v;
    else if (Array.isArray(v) && v.every((x) => ['string', 'number'].includes(typeof x))) extra[k] = v;
  }
  return Object.keys(extra).length ? extra : undefined;
}

function optNum(raw: unknown): number | undefined {
  const n = Number(raw);
  return raw !== undefined && raw !== null && raw !== '' && Number.isFinite(n) ? n : undefined;
}

function optStr(raw: unknown): string | undefined {
  const v = str(raw);
  return v || undefined;
}

function numArray(raw: unknown): number[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const list = raw.map((x) => Number(x)).filter((n) => Number.isFinite(n));
  return list.length ? list : undefined;
}

export function parseItunesTrack(raw: any, country: ItunesCountry): ItunesTrack | null {
if (!raw || typeof raw!== 'object') return null;
const trackId = num(raw.trackId);
const trackName = str(raw.trackName);
if (!trackId ||!trackName) return null;
const artworkUrl = str(raw.artworkUrl100) || str(raw.artworkUrl60) || str(raw.artworkUrl30);
return {
trackId,
trackName,
artistId: num(raw.artistId),
artistName: str(raw.artistName),
collectionId: num(raw.collectionId),
collectionName: str(raw.collectionName),
artworkUrl,
artworkUrlHiRes: upgradeArtworkUrl(artworkUrl),
releaseDate: parseItunesReleaseDate(raw.releaseDate),
genre: str(raw.primaryGenreName),
durationSec: raw.trackTimeMillis? Math.round(num(raw.trackTimeMillis) / 1000): 0,
trackNumber: num(raw.trackNumber) > 0? num(raw.trackNumber): undefined,
trackCount: num(raw.trackCount) > 0? num(raw.trackCount): undefined,
discNumber: num(raw.discNumber) > 0? num(raw.discNumber): undefined,
discCount: num(raw.discCount) > 0? num(raw.discCount): undefined,
wrapperType: optStr(raw.wrapperType),
kind: optStr(raw.kind),
trackCensoredName: optStr(raw.trackCensoredName),
collectionCensoredName: optStr(raw.collectionCensoredName),
artistViewUrl: optStr(raw.artistViewUrl),
collectionViewUrl: optStr(raw.collectionViewUrl),
trackViewUrl: optStr(raw.trackViewUrl),
artworkUrl30: optStr(raw.artworkUrl30),
artworkUrl60: optStr(raw.artworkUrl60),
artworkUrl100: optStr(raw.artworkUrl100),
collectionPrice: optNum(raw.collectionPrice),
trackPrice: optNum(raw.trackPrice),
currency: optStr(raw.currency),
storeCountry: optStr(raw.country),
releaseDateRaw: optStr(raw.releaseDate),
primaryGenreName: optStr(raw.primaryGenreName),
genreIds: numArray(raw.genreIds),
trackExplicitness: optStr(raw.trackExplicitness),
collectionExplicitness: optStr(raw.collectionExplicitness),
trackTimeMillis: optNum(raw.trackTimeMillis),
isStreamable: typeof raw.isStreamable === 'boolean' ? raw.isStreamable : undefined,
extra: extraFields(raw),
country,
};
}

export function parseItunesAlbum(raw: any, country: ItunesCountry): ItunesAlbum | null {
if (!raw || typeof raw!== 'object') return null;
const collectionId = num(raw.collectionId);
const collectionName = str(raw.collectionName);
if (!collectionId ||!collectionName) return null;
const artworkUrl = str(raw.artworkUrl100) || str(raw.artworkUrl60) || str(raw.artworkUrl30);
return {
collectionId,
collectionName,
artistId: num(raw.artistId),
artistName: str(raw.artistName),
artworkUrl,
artworkUrlHiRes: upgradeArtworkUrl(artworkUrl),
releaseDate: parseItunesReleaseDate(raw.releaseDate),
genre: str(raw.primaryGenreName),
trackCount: num(raw.trackCount) > 0? num(raw.trackCount): undefined,
copyright: str(raw.copyright) || undefined,
wrapperType: optStr(raw.wrapperType),
collectionType: optStr(raw.collectionType),
collectionCensoredName: optStr(raw.collectionCensoredName),
collectionArtistId: optNum(raw.collectionArtistId),
collectionArtistName: optStr(raw.collectionArtistName),
collectionArtistViewUrl: optStr(raw.collectionArtistViewUrl),
artistViewUrl: optStr(raw.artistViewUrl),
collectionViewUrl: optStr(raw.collectionViewUrl),
artworkUrl30: optStr(raw.artworkUrl30),
artworkUrl60: optStr(raw.artworkUrl60),
artworkUrl100: optStr(raw.artworkUrl100),
collectionPrice: optNum(raw.collectionPrice),
currency: optStr(raw.currency),
storeCountry: optStr(raw.country),
releaseDateRaw: optStr(raw.releaseDate),
primaryGenreName: optStr(raw.primaryGenreName),
genreIds: numArray(raw.genreIds),
collectionExplicitness: optStr(raw.collectionExplicitness),
contentAdvisoryRating: optStr(raw.contentAdvisoryRating),
extra: extraFields(raw),
country,
};
}

export function parseItunesArtist(raw: any, country: ItunesCountry): ItunesArtist | null {
if (!raw || typeof raw!== 'object') return null;
const artistId = num(raw.artistId);
const artistName = str(raw.artistName);
if (!artistId ||!artistName) return null;
return {
artistId,
artistName,
genre: str(raw.primaryGenreName),
wrapperType: optStr(raw.wrapperType),
artistType: optStr(raw.artistType),
artistLinkUrl: optStr(raw.artistLinkUrl),
amgArtistId: optNum(raw.amgArtistId),
primaryGenreId: optNum(raw.primaryGenreId),
primaryGenreName: optStr(raw.primaryGenreName),
extra: extraFields(raw),
country,
};
}

/** 解析 /search 或 /lookup 回應，依 wrapperType / kind 分三區。 */
export function parseItunesResponse(payload: any, country: ItunesCountry): ItunesSearchResult {
const results = Array.isArray(payload?.results)? payload.results: [];
const songs: ItunesTrack[] = [];
const albums: ItunesAlbum[] = [];
const artists: ItunesArtist[] = [];
const seenSongs = new Set<number>();
const seenAlbums = new Set<number>();
const seenArtists = new Set<number>();
for (const raw of results) {
const wrapper = str(raw?.wrapperType);
const kind = str(raw?.kind);
if (wrapper === 'track' || kind === 'song') {
const track = parseItunesTrack(raw, country);
if (track &&!seenSongs.has(track.trackId)) {
seenSongs.add(track.trackId);
songs.push(track);
}
} else if (wrapper === 'collection' || kind === 'album') {
const album = parseItunesAlbum(raw, country);
if (album &&!seenAlbums.has(album.collectionId)) {
seenAlbums.add(album.collectionId);
albums.push(album);
}
} else if (wrapper === 'artist') {
const artist = parseItunesArtist(raw, country);
if (artist &&!seenArtists.has(artist.artistId)) {
seenArtists.add(artist.artistId);
artists.push(artist);
}
}
}
return { songs, albums, artists};
}

// ---------------------------------------------------------------------------
// 快取鍵 / 快取（記憶體 + localStorage）
// ---------------------------------------------------------------------------

// 1.0.38：快取鍵升 v2，舊版（lookup limit=50、可能在新單曲發行前
// 存下）快取不再命中；TTL 由 7 天縮為 24 小時，最新單曲不被舊
// 資料擋一週（罪過 2026-12-21 發行、歌手頁仍只見舊歌的成因之一）。
export const ITUNES_CACHE_PREFIX = 'melune.itunes.cache.v2:';
const CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const CACHE_MAX_ENTRIES = 200;

export function itunesSearchCacheKey(country: ItunesCountry, term: string): string {
const normalized = String(term || '').trim().toLowerCase().replace(/\s+/g, ' ');
return `search:${country}:${normalized}`;
}

export function itunesLookupCacheKey(
country: ItunesCountry,
id: number,
entity: string,
): string {
return `lookup:${country}:${id}:${entity}`;
}

interface CacheEntry<T> {
t: number;
v: T;
}

const memoryCache = new Map<string, CacheEntry<unknown>>();

function webStorage(): Storage | null {
try {
return typeof localStorage!== 'undefined'? localStorage: null;
} catch {
return null;
}
}

function cacheGet<T>(key: string, now = Date.now()): T | null {
const mem = memoryCache.get(key) as CacheEntry<T> | undefined;
if (mem) {
if (now - mem.t <= CACHE_TTL_MS) return mem.v;
memoryCache.delete(key);
}
const store = webStorage();
if (!store) return null;
try {
const raw = store.getItem(ITUNES_CACHE_PREFIX + key);
if (!raw) return null;
const entry = JSON.parse(raw) as CacheEntry<T>;
if (!entry || typeof entry.t!== 'number' || now - entry.t > CACHE_TTL_MS) {
store.removeItem(ITUNES_CACHE_PREFIX + key);
return null;
}
memoryCache.set(key, entry as CacheEntry<unknown>);
return entry.v;
} catch {
return null;
}
}

function cacheSet<T>(key: string, value: T, now = Date.now()): void {
const entry: CacheEntry<T> = { t: now, v: value};
memoryCache.set(key, entry as CacheEntry<unknown>);
const store = webStorage();
if (!store) return;
try {
store.setItem(ITUNES_CACHE_PREFIX + key, JSON.stringify(entry));
prunePersistentCache(store);
} catch {
// localStorage 滿了就只留記憶體快取，不讓搜尋失敗。
}
}

function prunePersistentCache(store: Storage): void {
const keys: Array<{ key: string; t: number}> = [];
for (let i = 0; i < store.length; i += 1) {
const key = store.key(i);
if (!key ||!key.startsWith(ITUNES_CACHE_PREFIX)) continue;
let t = 0;
try {
t = Number(JSON.parse(store.getItem(key) || '{}')?.t) || 0;
} catch {
t = 0;
}
keys.push({ key, t});
}
if (keys.length <= CACHE_MAX_ENTRIES) return;
keys.sort((a, b) => a.t - b.t);
for (const item of keys.slice(0, keys.length - CACHE_MAX_ENTRIES)) {
store.removeItem(item.key);
}
}

/** 清除 iTunes 快取（記憶體 + localStorage），回傳清除筆數。 */
export function clearItunesCache(): number {
const memCount = memoryCache.size;
memoryCache.clear();
let removed = 0;
const store = webStorage();
if (store) {
const keys: string[] = [];
for (let i = 0; i < store.length; i += 1) {
const key = store.key(i);
if (key && key.startsWith(ITUNES_CACHE_PREFIX)) keys.push(key);
}
for (const key of keys) store.removeItem(key);
removed = keys.length;
}
return Math.max(memCount, removed);
}

/** 測試用：直接寫入 / 讀取快取，驗證鍵與 TTL 行為。 */
export const __itunesCacheForTest = { cacheGet, cacheSet, memoryCache};

// ---------------------------------------------------------------------------
// 節流（滑動視窗，約 20 次 / 分鐘）
// ---------------------------------------------------------------------------

export class ItunesRateLimiter {
private stamps: number[] = [];
private queue: Promise<void> = Promise.resolve();
constructor(
private limit = 20,
private windowMs = 60_000,
private now: () => number = () => Date.now(),
private sleep: (ms: number) => Promise<void> = (ms) =>
new Promise((resolve) => setTimeout(resolve, ms)),
) {}

/** 取得一次請求額度；超額時排隊等到視窗滑出，不丟棄請求。 */
acquire(): Promise<void> {
const run = async () => {
for (;;) {
const now = this.now();
this.stamps = this.stamps.filter((t) => now - t < this.windowMs);
if (this.stamps.length < this.limit) {
this.stamps.push(now);
return;
}
const waitMs = this.windowMs - (now - this.stamps[0]) + 10;
await this.sleep(Math.max(10, waitMs));
}
};
this.queue = this.queue.then(run, run);
return this.queue;
}
}

const rateLimiter = new ItunesRateLimiter(20, 60_000);

// ---------------------------------------------------------------------------
// 請求層
// ---------------------------------------------------------------------------

export type ItunesFetch = (url: string, init?: RequestInit) => Promise<Response>;

export interface ItunesRequestOptions {
country?: ItunesCountry;
/** 測試注入用；正式環境用全域 fetch。 */
fetchImpl?: ItunesFetch;
/** 測試注入用節流器；正式環境用共用節流器。 */
limiter?: ItunesRateLimiter;
timeoutMs?: number;
}

async function requestJson(url: string, opts: ItunesRequestOptions): Promise<any> {
const fetchImpl = opts.fetchImpl?? (typeof fetch!== 'undefined'? fetch: null);
if (!fetchImpl) throw new ItunesError('network');
await (opts.limiter?? rateLimiter).acquire();
const controller = typeof AbortController!== 'undefined'? new AbortController(): null;
const timer = controller
? setTimeout(() => controller.abort(), opts.timeoutMs?? 15_000)
: null;
let res: Response;
try {
res = await fetchImpl(url, controller? { signal: controller.signal}: undefined);
} catch {
throw new ItunesError('network');
} finally {
if (timer) clearTimeout(timer);
}
if (!res.ok) throw new ItunesError('http', res.status);
try {
return await res.json();
} catch {
throw new ItunesError('parse');
}
}

export function buildItunesSearchUrl(term: string, country: ItunesCountry, limit = 30): string {
const params = new URLSearchParams({
term: term.trim(),
media: 'music',
entity: 'song,album,musicArtist',
country,
limit: String(limit),
});
return `https://itunes.apple.com/search?${params.toString()}`;
}

export function buildItunesLookupUrl(
id: number,
entity: 'song' | 'album' | 'musicArtist' | '',
country: ItunesCountry,
limit = 200,
): string {
const params = new URLSearchParams({ id: String(id), country, limit: String(limit)});
if (entity) params.set('entity', entity);
return `https://itunes.apple.com/lookup?${params.toString()}`;
}

/**
 * 1.0.38 歌手作品搜尋：以歌手名為 artistTerm 查歌曲 + 專輯，
 * limit 拉到 API 上限 200。lookup entity=album/song 只回子集
 * （舊版 limit=50，熱門序為主），作品多的歌手最新單曲會被截斷
 * 在子集之外；此搜尋與 lookup 合併後再依 releaseDate 排序，
 * 嚴格以 artistId 配對，避免同名歌手 / 同名異曲混入。
 */
export function buildItunesArtistWorksSearchUrl(
artistName: string,
country: ItunesCountry,
limit = 200,
): string {
const params = new URLSearchParams({
term: artistName.trim(),
media: 'music',
entity: 'song,album',
attribute: 'artistTerm',
country,
limit: String(limit),
});
return `https://itunes.apple.com/search?${params.toString()}`;
}

/** 搜尋歌曲 / 專輯 / 歌手三區（使用者主動搜尋時才呼叫）。 */
export async function searchItunes(
term: string,
opts: ItunesRequestOptions = {},
): Promise<ItunesSearchResult> {
const country = sanitizeItunesCountry(opts.country);
const clean = String(term || '').trim();
if (!clean) throw new ItunesError('empty');
const key = itunesSearchCacheKey(country, clean);
const cached = cacheGet<ItunesSearchResult>(key);
if (cached) return cached;
const payload = await requestJson(buildItunesSearchUrl(clean, country), opts);
const result = parseItunesResponse(payload, country);
cacheSet(key, result);
return result;
}

async function lookupItunes(
id: number,
entity: 'song' | 'album' | 'musicArtist' | '',
opts: ItunesRequestOptions,
limit = 200,
): Promise<ItunesSearchResult> {
const country = sanitizeItunesCountry(opts.country);
if (!id) throw new ItunesError('empty');
const key = `${itunesLookupCacheKey(country, id, entity || 'self')}:${limit}`;
const cached = cacheGet<ItunesSearchResult>(key);
if (cached) return cached;
const payload = await requestJson(buildItunesLookupUrl(id, entity, country, limit), opts);
const result = parseItunesResponse(payload, country);
cacheSet(key, result);
return result;
}

export function buildItunesSongSearchUrl(
term: string,
country: ItunesCountry,
limit = 50,
): string {
const params = new URLSearchParams({
term: term.trim(),
media: 'music',
entity: 'song',
country,
limit: String(limit),
});
return `https://itunes.apple.com/search?${params.toString()}`;
}

/**
 * 1.0.38 補齊候選專用搜尋：只查歌曲 entity=song、limit=50。
 * 舊版用三區混合搜尋 limit=30，專輯 / 歌手結果會擠掉歌曲，
 * 罪過這類新單曲可能根本不在候選清單裡，剩下全是錯的。
 */
export async function searchItunesSongs(
term: string,
opts: ItunesRequestOptions = {},
): Promise<ItunesTrack[]> {
const country = sanitizeItunesCountry(opts.country);
const clean = String(term || '').trim();
if (!clean) throw new ItunesError('empty');
const key = `songs:${country}:${clean.toLowerCase().replace(/\s+/g, ' ')}`;
const cached = cacheGet<ItunesTrack[]>(key);
if (cached) return cached;
const payload = await requestJson(buildItunesSongSearchUrl(clean, country), opts);
const songs = parseItunesResponse(payload, country).songs;
cacheSet(key, songs);
return songs;
}

/** 查專輯曲目清單（依碟號 / 曲號排序）。 */
export async function lookupItunesAlbumTracks(
collectionId: number,
opts: ItunesRequestOptions = {},
): Promise<{ album: ItunesAlbum | null; tracks: ItunesTrack[]}> {
const result = await lookupItunes(collectionId, 'song', opts);
const tracks = [...result.songs].sort(
(a, b) =>
(a.discNumber || 1) - (b.discNumber || 1) ||
(a.trackNumber || 9999) - (b.trackNumber || 9999),
);
return { album: result.albums[0]?? null, tracks};
}

/** 查歌手專輯（依發行日新到舊）。 */
export async function lookupItunesArtistAlbums(
artistId: number,
opts: ItunesRequestOptions = {},
): Promise<{ artist: ItunesArtist | null; albums: ItunesAlbum[]}> {
const result = await lookupItunes(artistId, 'album', opts);
const albums = [...result.albums].sort((a, b) => b.releaseDate.localeCompare(a.releaseDate));
return { artist: result.artists[0]?? null, albums};
}

/** 查歌手熱門曲（lookup entity=song 回傳熱門曲目，Apple 熱門序）。 */
export async function lookupItunesArtistTopSongs(
artistId: number,
opts: ItunesRequestOptions = {},
): Promise<ItunesTrack[]> {
const result = await lookupItunes(artistId, 'song', opts);
return result.songs.filter((s) => !s.artistId || s.artistId === artistId);
}

/**
 * 1.0.38 以歌手名搜尋作品補齊 lookup 子集：只保留 artistId
 * 嚴格相同者（專輯另認 collectionArtistId），同名歌手不混入。
 * 查不到回空，不拋錯擋歌手頁。
 */
export async function searchItunesArtistWorks(
artistId: number,
artistName: string,
opts: ItunesRequestOptions = {},
): Promise<{ songs: ItunesTrack[]; albums: ItunesAlbum[] }> {
const country = sanitizeItunesCountry(opts.country);
const clean = String(artistName || '').trim();
if (!artistId || !clean) return { songs: [], albums: [] };
const key = `artistWorks:${country}:${artistId}:${clean.toLowerCase().replace(/\s+/g, ' ')}`;
const cached = cacheGet<{ songs: ItunesTrack[]; albums: ItunesAlbum[] }>(key);
if (cached) return cached;
try {
const payload = await requestJson(buildItunesArtistWorksSearchUrl(clean, country), opts);
const result = parseItunesResponse(payload, country);
const works = {
songs: result.songs.filter((s) => s.artistId === artistId),
albums: result.albums.filter(
(a) => a.artistId === artistId || a.collectionArtistId === artistId,
),
};
cacheSet(key, works);
return works;
} catch {
return { songs: [], albums: [] };
}
}

/**
* 查歌手英文名：本地名含中文、目前商店 artistName 非拉丁字母時，
* 以同一 artistId 查 US 商店取得英文名（如林家謙 → Terence Lam）。
* 查不到或不適用回 ''，不拋錯（英文名是加分項，不擋補齊流程）。
*/
export async function fetchArtistEnglishName(
artistId: number,
localName: string,
opts: ItunesRequestOptions = {},
): Promise<string> {
if (!artistId ||!containsCjk(localName)) return '';
try {
const result = await lookupItunes(artistId, '', {...opts, country: 'US'});
const name = result.artists[0]?.artistName || '';
return deriveArtistEnglishName(localName, name);
} catch {
return '';
}
}

// ---------------------------------------------------------------------------
// 歌手頁彙總（1.0.32）：最新發行 / 專輯 / 更多作品分類，純函式可測
// ---------------------------------------------------------------------------

export interface ItunesArtistPage {
  artist: ItunesArtist | null;
  englishName: string;
  /** 最新發行（單曲優先判讀由 UI 依 trackCount 標示，不編造）。 */
  latest: ItunesAlbum | null;
  /** 專輯：曲目數 >= 4 或未知。 */
  albums: ItunesAlbum[];
  /** 更多作品：單曲 / EP（曲目數 1–3），不含已列為最新發行者。 */
  moreWorks: ItunesAlbum[];
  /** 熱門歌曲（lookup entity=song 順序）。 */
  topSongs: ItunesTrack[];
}

/** 由搜尋結果挑歌手：正規化完全相同優先，其次互相包含，否則第一位。 */
export function pickItunesArtist(
  artists: ItunesArtist[],
  name: string,
): ItunesArtist | null {
  if (!artists.length) return null;
  const target = normalizeMatchText(name);
  if (!target) return artists[0];
  return (
    artists.find((a) => normalizeMatchText(a.artistName) === target) ||
    artists.find((a) => {
      const n = normalizeMatchText(a.artistName);
      return n && (n.includes(target) || target.includes(n));
    }) ||
    artists[0]
  );
}

/** 依 releaseDate 新到舊排序；無日期墊底，同日以 collectionId 大者先。 */
export function sortAlbumsByReleaseDateDesc(albums: ItunesAlbum[]): ItunesAlbum[] {
  return [...albums].sort(
    (a, b) =>
      b.releaseDate.localeCompare(a.releaseDate) || b.collectionId - a.collectionId,
  );
}

/** 由曲目組其所屬發行（單曲）資料：欄位全取自 iTunes 曲目本身。 */
export function albumFromItunesTrack(track: ItunesTrack): ItunesAlbum | null {
  if (!track.collectionId || !track.collectionName) return null;
  return {
    collectionId: track.collectionId,
    collectionName: track.collectionName,
    collectionCensoredName: track.collectionCensoredName,
    collectionArtistId: track.artistId || undefined,
    collectionArtistName: track.artistName || undefined,
    artistViewUrl: track.artistViewUrl,
    collectionViewUrl: track.collectionViewUrl,
    artworkUrl30: track.artworkUrl30,
    artworkUrl60: track.artworkUrl60,
    artworkUrl100: track.artworkUrl100,
    collectionPrice: track.collectionPrice,
    currency: track.currency,
    storeCountry: track.storeCountry,
    releaseDateRaw: track.releaseDateRaw,
    primaryGenreName: track.primaryGenreName,
    genreIds: track.genreIds,
    collectionExplicitness: track.collectionExplicitness,
    artistId: track.artistId,
    artistName: track.artistName,
    artworkUrl: track.artworkUrl,
    artworkUrlHiRes: track.artworkUrlHiRes,
    releaseDate: track.releaseDate,
    genre: track.genre,
    trackCount: track.trackCount,
    country: track.country,
  };
}

/**
 * 1.0.38 合併歌手作品：lookup 專輯 + 搜尋專輯去重後依發行日
 * 排序；若曲目清單中有比所有專輯都新的發行（最新單曲只在歌曲
 * 結果出現、專輯 lookup 子集沒收），以該曲目所屬 collection
 * 補入，確保最新單曲不漏。嚴格 artistId 配對，缺資料留空不編造。
 */
export function mergeArtistWorks(
  albums: ItunesAlbum[],
  tracks: ItunesTrack[],
  artistId: number,
): ItunesAlbum[] {
  const byId = new Map<number, ItunesAlbum>();
  for (const album of albums) {
    if (!album.collectionId) continue;
    if (artistId && album.artistId && album.artistId !== artistId
      && album.collectionArtistId !== artistId) continue;
    if (!byId.has(album.collectionId)) byId.set(album.collectionId, album);
  }
  const ownTracks = tracks.filter(
    (t) => t.collectionId && t.releaseDate && (!artistId || t.artistId === artistId),
  );
  const newestTrack = [...ownTracks].sort(
    (a, b) => b.releaseDate.localeCompare(a.releaseDate) || b.trackId - a.trackId,
  )[0];
  if (newestTrack && !byId.has(newestTrack.collectionId)) {
    const newestAlbumDate = sortAlbumsByReleaseDateDesc([...byId.values()])[0]?.releaseDate || '';
    if (!newestAlbumDate || newestTrack.releaseDate > newestAlbumDate) {
      const derived = albumFromItunesTrack(newestTrack);
      if (derived) byId.set(derived.collectionId, derived);
    }
  }
  return sortAlbumsByReleaseDateDesc([...byId.values()]);
}

/** 專輯分類：依發行日新到舊；最新一張獨立成卡，其餘分專輯 / 更多作品。 */
export function splitArtistWorks(albums: ItunesAlbum[]): {
  latest: ItunesAlbum | null;
  albums: ItunesAlbum[];
  moreWorks: ItunesAlbum[];
} {
  const sorted = sortAlbumsByReleaseDateDesc(albums);
  const latest = sorted[0] ?? null;
  const rest = sorted.slice(1);
  return {
    latest,
    albums: rest.filter((a) => !a.trackCount || a.trackCount >= 4),
    moreWorks: rest.filter((a) => a.trackCount && a.trackCount < 4),
  };
}

/**
 * 歌手頁 iTunes 資料：搜尋歌手 → lookup 專輯 + 熱門曲 → 英文名
 * （本地名含中文且商店名非拉丁時查 US）。查不到回空彙總不拋錯，
 * 歌手頁仍以酷狗 / 本地資料呈現，缺的留空不編造。
 */
export async function fetchItunesArtistPage(
  name: string,
  opts: ItunesRequestOptions = {},
): Promise<ItunesArtistPage> {
  const empty: ItunesArtistPage = {
    artist: null, englishName: '', latest: null, albums: [], moreWorks: [], topSongs: [],
  };
  const clean = String(name || '').trim();
  if (!clean) return empty;
  try {
    const found = await searchItunes(clean, opts);
    const artist = pickItunesArtist(found.artists, clean);
    if (!artist) return empty;
    const [albumRes, topSongs, englishName, searched] = await Promise.all([
      lookupItunesArtistAlbums(artist.artistId, opts).catch(() => ({ artist, albums: [] as ItunesAlbum[] })),
      lookupItunesArtistTopSongs(artist.artistId, opts).catch(() => [] as ItunesTrack[]),
      fetchArtistEnglishName(artist.artistId, clean, opts),
      searchItunesArtistWorks(artist.artistId, artist.artistName || clean, opts),
    ]);
    // 1.0.38：lookup 子集 + 歌手名搜尋作品合併去重，最新單曲
    // 只在歌曲結果出現時也補入，再依 releaseDate 取最新。
    const works = mergeArtistWorks(
      [
        ...albumRes.albums,
        ...searched.albums,
        ...found.albums.filter((a) => a.artistId === artist.artistId),
      ],
      [...searched.songs, ...topSongs, ...found.songs],
      artist.artistId,
    );
    return {
      artist,
      englishName: englishName || deriveArtistEnglishName(clean, artist.artistName),
      ...splitArtistWorks(works),
      topSongs: topSongs.filter((s) => !s.artistId || s.artistId === artist.artistId),
    };
  } catch {
    return empty;
  }
}

/** 是否 explicit（track / collection 任一標 explicit）。 */
export function isExplicitItunes(item: {
  trackExplicitness?: string;
  collectionExplicitness?: string;
  contentAdvisoryRating?: string;
}): boolean {
  return (
    item.trackExplicitness === 'explicit' ||
    item.collectionExplicitness === 'explicit' ||
    item.contentAdvisoryRating === 'Explicit'
  );
}

/** 價格顯示：有價格才組「NT$90」式字串，缺留空不編造。 */
export function formatItunesPrice(price?: number, currency?: string): string {
  if (price === undefined || !Number.isFinite(price)) return '';
  const cur = String(currency || '').trim();
  return cur ? `${cur} ${price}` : String(price);
}
