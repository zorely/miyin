/**
 * 1.0.44 橫屏形式盤點與切換（原創實現）。
 *
 * 程式碼中實際存在的橫屏播放形式（melune-folia 註冊 +
 * 本版新增彩膠）：
 * - studio：Duo（左封面、右歌詞，含歌詞／佇列右欄）
 * - mosaic：封面矩陣（2×2 主卡＋封面牆）
 * - coverflow：3D 封面牆
 * - vinyl：彩膠（本版新增，左彩膠唱盤、右歌詞，共用 Duo 版面）
 * 唱片架／堆疊（AlbumShelf/AlbumStack）是資料庫檢視，
 * 不是橫屏播放形式，不在此列、不做假入口。
 *
 * 根因證據（橫屏切不了 3D）：toggleMode 切換邏輯一直都在，
 * 但入口按鈕在 1.0.19 被移除（「右上切換按鈕取消」註解），
 * 之後只能靠設定預設或插件面板預覽進其他形式，橫屏內無入口。
 * 修法：HUD 內列出全部可用形式的可點膠囊，HUD 自動隱藏時
 * 點按舞台喚出；切換只改 mode，不重載歌曲、不跳進度。
 */
import { coverFusionColors } from '@/utils/coverFusion';
import { hexToRgb, hslToHex, rgbToHsl } from '@/services/playback/coverPalette';

export type LandscapeModeId = 'studio' | 'mosaic' | 'coverflow' | 'vinyl';

export const LANDSCAPE_MODE_ORDER: readonly LandscapeModeId[] = [
  'studio',
  'mosaic',
  'coverflow',
  'vinyl',
] as const;

/** 介面標籤（繁體正體；不吃插件註冊的簡體短標籤）。 */
export const LANDSCAPE_MODE_LABELS: Record<LandscapeModeId, string> = {
  studio: 'Duo',
  mosaic: '封面矩陣',
  coverflow: '3D 封面牆',
  vinyl: '彩膠',
};

export function isLandscapeModeId(value: unknown): value is LandscapeModeId {
  return (
    value === 'studio' || value === 'mosaic' || value === 'coverflow' || value === 'vinyl'
  );
}

/**
 * 由已註冊舞台推導可用形式：studio/mosaic/coverflow 依插件
 * 註冊（停用該模組就不出現，不做假入口）；vinyl 為本版內建
 * 形式，只要橫屏舞台有掛載就可切。順序固定，入口列穩定。
 */
export function availableLandscapeModes(registeredIds: Iterable<string>): LandscapeModeId[] {
  const registered = new Set(registeredIds);
  return LANDSCAPE_MODE_ORDER.filter(
    (id) => id === 'vinyl' || registered.has(id),
  );
}

/** 夾限到可用形式：候選不可用時退回第一個可用（Duo 優先）。 */
export function clampLandscapeMode(
  candidate: unknown,
  available: readonly LandscapeModeId[],
): LandscapeModeId {
  if (isLandscapeModeId(candidate) && available.includes(candidate)) return candidate;
  return available[0] || 'studio';
}

/** 循環切換的下一個形式（全部形式互相可達）。 */
export function nextLandscapeMode(
  current: LandscapeModeId,
  available: readonly LandscapeModeId[],
): LandscapeModeId {
  if (!available.length) return current;
  const idx = available.indexOf(current);
  return available[(idx + 1) % available.length] || available[0];
}

export interface ColoredVinylColors {
  /** 膠片主色（封面主色正規化，同色系）。 */
  base: string;
  /** 膠片深色（紋路暗部／邊緣）。 */
  deep: string;
  /** 膠片亮部（同色相提亮，漸變高光）。 */
  light: string;
  /** 中心標籤底色（封面置於其上）。 */
  label: string;
}

/**
 * 彩膠顏色由專輯封面主色生成：同色相漸變（亮→主→深），
 * 紋路以同色系深淺交替，不用固定黑膠色。無主色退回融合
 * 色票的品牌藍推導，不猜其他顏色。
 */
export function coloredVinylColors(dominant?: string | null): ColoredVinylColors {
  const fusion = coverFusionColors(dominant);
  const baseRgb = hexToRgb(fusion.base) || { r: 40, g: 70, b: 158 };
  const hsl = rgbToHsl(baseRgb);
  const light = hslToHex({
    h: hsl.h,
    s: Math.min(0.72, hsl.s * 1.08),
    l: Math.min(0.68, hsl.l + 0.2),
  });
  const label = hslToHex({
    h: hsl.h,
    s: Math.min(0.6, hsl.s),
    l: Math.min(0.58, hsl.l + 0.1),
  });
  return { base: fusion.base, deep: fusion.deep, light, label };
}
