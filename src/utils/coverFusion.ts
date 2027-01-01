/**
 * 封面融合共用色票（原創實現，1.0.40 建立、1.0.43 對比根治）。
 *
 * 原理（公開行為觀察）：封面鋪滿上半部，整頁底色取封面主色，
 * 越往下疊加同色系深色漸變（scrim），控制區落在壓深後的底色上，
 * 封面下緣因此融進頁面、沒有硬邊；專輯頁與播放頁共用同一組
 * 主色→深色，展開轉場前後底色一致、不跳色。
 *
 * 1.0.43 根因修正（真機三截圖）：舊推導 base = 主色原值、
 * deep = 明度 −0.11（下限 0.16），三首歌三種下半部——紅封面
 * 平坦紅、深色主色壓成純黑、淺粉主色壓不深（白字看不清）。
 * 修法是把主色正規化成同一套可測規則，而不是逐首調色：
 * - base：色相保留，飽和封頂、明度夾進 [0.30, 0.46]，淺粉
 *   變同色相玫瑰、近黑變同色相深棕，整頁底永遠有封面色。
 * - deep：同色相往下壓深，直到與白字的 WCAG 對比 ≥ 4.8
 *   （相對亮度迭代，明度下限 0.15 不壓成純黑）；歌名／歌手／
 *   時間／膠囊／頻譜／進度／按鈕一律白系文字落在 deep 上可讀。
 * - 全屏只有一條 scrim 漸變（停點單調、底部全 deep），不再
 *   另疊框底淡出條／黑色漸變——多層分開算正是橫向色帶與
 *   硬邊的來源。
 *
 * 本模組是唯一推導入口：專輯頁（useCoverTheme）、播放頁
 * （NowPlayingSheet overlay/scrim）與原生 backdrop 漸層都吃
 * 同一組 base/deep，禁止各頁自己再疊黑或乘暗係數。
 */
import {
  computeRelativeLuminance,
  hexToRgb,
  hslToHex,
  rgbToHsl,
} from '@/services/playback/coverPalette';

export interface CoverFusionColors {
  /** 正規化主色（頁面上半底色，同色相、明度夾限）。 */
  base: string;
  /** 同色系壓深色（頁面底部底色，白字對比達標，專輯／播放共用）。 */
  deep: string;
  /** base 與 deep 之間的中段色（底色漸變中停點，避免平坦色塊）。 */
  mid: string;
  baseRgb: string;
  deepRgb: string;
  /** 落在 deep 上的主文字色（恆白，對比由 deep 保證）。 */
  ink: string;
  /** 落在 deep 上的次要文字（歌手／時間）。 */
  inkSecondary: string;
  /** deep 與白字的 WCAG 對比比值（可測，≥ FUSION_DEEP_MIN_WHITE_CONTRAST）。 */
  contrastOnDeep: number;
  /** 全屏底色漸層：主色鋪滿、中段過渡、底部壓深。 */
  backgroundCss: string;
  /** 封面之上唯一 scrim：頂部透明露出封面，越下越濃、底部全深色。 */
  scrimCss: string;
  /**
   * 相容舊呼叫端的框底淡出（1.0.43 起播放頁不再渲染獨立淡出條，
   * 融合只靠全屏 scrim＋封面羽化；此值保留給既有測試／診斷）。
   */
  frameFadeCss: string;
}

/** scrim 停點（位置%, 深色 alpha）：單調遞增、底部 1 全覆蓋。 */
export const COVER_SCRIM_STOPS: ReadonlyArray<readonly [number, number]> = [
  [0, 0],
  [32, 0],
  [44, 0.1],
  [54, 0.3],
  [64, 0.56],
  [74, 0.8],
  [84, 0.94],
  [100, 1],
] as const;

/** base 明度夾限：淺色主色壓到可承托白字、深色主色抬離純黑。 */
export const FUSION_BASE_LIGHTNESS_MIN = 0.3;
export const FUSION_BASE_LIGHTNESS_MAX = 0.46;
/** deep 明度下限：壓深不壓黑，保留封面色相。 */
export const FUSION_DEEP_LIGHTNESS_FLOOR = 0.15;
/** deep 與白字最低對比（WCAG AA 一般文字 4.5，再留餘裕給次要字）。 */
export const FUSION_DEEP_MIN_WHITE_CONTRAST = 4.8;

const FALLBACK_BASE = '#28469e';

function rgbTriplet(hex: string): string {
  const rgb = hexToRgb(hex) || { r: 40, g: 70, b: 158 };
  return `${rgb.r}, ${rgb.g}, ${rgb.b}`;
}

/** WCAG 對比比值（相對亮度），1..21。 */
export function contrastRatio(hexA: string, hexB: string): number {
  const la = computeRelativeLuminance(hexA);
  const lb = computeRelativeLuminance(hexB);
  const hi = Math.max(la, lb);
  const lo = Math.min(la, lb);
  return (hi + 0.05) / (lo + 0.05);
}

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** 1.0.45 scrim 錨定框底的羽化帶高（CSS px，與封面 mask 底部一致）。 */
export const COVER_SCRIM_FEATHER_PX = 140;

/**
 * 1.0.45 scrim 停點以封面框底為錨（真機橫向硬邊根因）：舊停點是
 * 固定螢幕百分比，框底落在螢幕 47% 時 alpha 只有約 0.18，
 * 亮封面下緣直接切到平坦 deep。改法：框底前 140px 內 alpha
 * 由 0 拉到接近 1（框底 0.97），框底以下全 deep；框底位置
 * 隨量測變，停點跟著變，任何框高都不留階梯。
 * 回傳 [位置%, alpha] 單調遞增停點（可測）。
 */
export function coverScrimStopsForFrame(
  frameBottomFraction: number,
  viewportHeightPx: number,
): Array<readonly [number, number]> {
  const vh = Math.max(1, Number(viewportHeightPx) || 1);
  const bottom = clamp(Number(frameBottomFraction) || 0, 0.05, 1);
  const feather = Math.min(COVER_SCRIM_FEATHER_PX / vh, bottom);
  const start = Math.max(0, bottom - feather);
  const stops: Array<readonly [number, number]> = [
    [0, 0],
    [start * 100, 0],
    [(start + feather * 0.45) * 100, 0.42],
    [(start + feather * 0.75) * 100, 0.74],
    [bottom * 100, 0.97],
    [100, 1],
  ];
  // 位置單調化（框底貼近底部時停點可能重疊，夾到不倒退）。
  let lastPos = 0;
  let lastAlpha = 0;
  return stops.map(([pos, alpha]) => {
    lastPos = Math.max(lastPos, Math.min(100, pos));
    lastAlpha = Math.max(lastAlpha, alpha);
    return [Number(lastPos.toFixed(2)), lastAlpha] as const;
  });
}

/** 以框底為錨的 scrim CSS（deepRgb 為 "r, g, b"）。 */
export function coverScrimCssForFrame(
  deepRgb: string,
  frameBottomFraction: number,
  viewportHeightPx: number,
): string {
  const stops = coverScrimStopsForFrame(frameBottomFraction, viewportHeightPx)
    .map(([pos, alpha]) => `rgba(${deepRgb}, ${alpha}) ${pos}%`)
    .join(', ');
  return `linear-gradient(180deg, ${stops})`;
}

/**
 * 由封面主色推導融合色票。同一主色永遠推導同一組色；
 * 無主色時退回品牌藍，不猜其他顏色。
 */
export function coverFusionColors(dominant?: string | null): CoverFusionColors {
  const clean = String(dominant || '').trim();
  const source = hexToRgb(clean) ? clean.toLowerCase() : FALLBACK_BASE;
  const hsl = rgbToHsl(hexToRgb(source)!);
  // 色相保留；飽和封頂避免螢光色塊，近灰封面維持近灰（不硬湊顏色）。
  const sat = clamp(hsl.s, 0, 0.62);
  const baseL = clamp(hsl.l, FUSION_BASE_LIGHTNESS_MIN, FUSION_BASE_LIGHTNESS_MAX);
  const base = hslToHex({ h: hsl.h, s: sat, l: baseL });

  // deep：同色相壓深至白字對比達標；飽和略提讓深色仍讀得出封面色。
  const deepSat = clamp(sat * 1.08, 0, 0.68);
  let deepL = Math.min(baseL - 0.12, 0.34);
  let deep = hslToHex({ h: hsl.h, s: deepSat, l: deepL });
  while (
    contrastRatio('#ffffff', deep) < FUSION_DEEP_MIN_WHITE_CONTRAST &&
    deepL > FUSION_DEEP_LIGHTNESS_FLOOR
  ) {
    deepL = Math.max(FUSION_DEEP_LIGHTNESS_FLOOR, deepL - 0.01);
    deep = hslToHex({ h: hsl.h, s: deepSat, l: deepL });
  }
  const mid = hslToHex({ h: hsl.h, s: sat, l: (baseL + deepL) / 2 });
  const deepRgb = rgbTriplet(deep);
  const scrimStops = COVER_SCRIM_STOPS.map(
    ([pos, alpha]) => `rgba(${deepRgb}, ${alpha}) ${pos}%`,
  ).join(', ');
  return {
    base,
    deep,
    mid,
    baseRgb: rgbTriplet(base),
    deepRgb,
    ink: '#ffffff',
    inkSecondary: 'rgba(255, 255, 255, 0.82)',
    contrastOnDeep: contrastRatio('#ffffff', deep),
    backgroundCss:
      `linear-gradient(180deg, ${base} 0%, ${mid} 42%, ` +
      `${deep} 72%, ${deep} 100%)`,
    scrimCss: `linear-gradient(180deg, ${scrimStops})`,
    frameFadeCss:
      `linear-gradient(180deg, rgba(${deepRgb}, 0) 0%, ` +
      `rgba(${deepRgb}, 0.55) 62%, rgba(${deepRgb}, 1) 100%)`,
  };
}
