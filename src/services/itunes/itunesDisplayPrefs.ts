/**
 * iTunes 資訊顯示勾選（1.0.32）。
 *
 * 設定頁逐項開關，歌手頁 / 專輯頁依勾選顯示或隱藏對應區塊與欄位。
 * 持久化走 settings store 既有機制（itunesDisplay 欄位），本模組只
 * 負責鍵清單、預設值與壞資料清理，純函式可測。
 */
export const ITUNES_DISPLAY_KEYS = [
  'artistPhoto', // 歌手照片（全屏 hero）
  'englishName', // 歌手英文名
  'genre', // 類型 primaryGenreName
  'latestSingle', // 最新單曲卡
  'hotSongs', // 熱門歌曲
  'albums', // 專輯捲動區塊
  'moreWorks', // 更多作品（單曲 / EP）
  'bio', // 簡介
  'copyright', // 版權 copyright
  'releaseDate', // 發行日期
  'price', // 價格 collectionPrice / trackPrice + currency
  'country', // 國家 country
  'explicit', // explicit 標記
  'trackCount', // 曲目數 trackCount
  'links', // iTunes 連結 artistLinkUrl / collectionViewUrl
] as const;

export type ItunesDisplayKey = (typeof ITUNES_DISPLAY_KEYS)[number];
export type ItunesDisplayPrefs = Record<ItunesDisplayKey, boolean>;

/** 預設全部顯示；使用者在設定頁逐項關閉。 */
export const DEFAULT_ITUNES_DISPLAY: ItunesDisplayPrefs = Object.fromEntries(
  ITUNES_DISPLAY_KEYS.map((k) => [k, true]),
) as ItunesDisplayPrefs;

/** 清理任意來源的勾選資料：未知鍵丟棄、缺鍵補預設、非 boolean 補預設。 */
export function sanitizeItunesDisplay(raw: unknown): ItunesDisplayPrefs {
  const src = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const out = { ...DEFAULT_ITUNES_DISPLAY };
  for (const key of ITUNES_DISPLAY_KEYS) {
    if (typeof src[key] === 'boolean') out[key] = src[key] as boolean;
  }
  return out;
}
