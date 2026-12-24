/**
 * 1.0.40 封面融合共用色票（原創實現）。
 *
 * 原理（公開行為觀察）：封面鋪滿上半部，整頁底色取封面主色，
 * 越往下疊加同色系深色漸變（scrim），控制區落在壓深後的底色上，
 * 封面下緣因此融進頁面、沒有硬邊；專輯頁與播放頁共用同一組
 * 主色→深色，展開轉場前後底色一致、不跳色。
 *
 * 本模組是唯一推導入口：專輯頁（useCoverTheme）、播放頁
 * （NowPlayingSheet overlay/scrim/框底淡出）與原生 backdrop
 * 漸層都吃同一組 base/deep，禁止各頁自己再疊黑或乘暗係數，
 * 那正是先前專輯底（主色）與播放底（主色疊黑）不一致的根因。
 */
import { hexToRgb, hslToHex, rgbToHsl } from '@/services/playback/coverPalette';

export interface CoverFusionColors {
  /** 封面主色（頁面上半底色）。 */
  base: string;
  /** 同色系壓深色（頁面底部底色，專輯／播放共用）。 */
  deep: string;
  baseRgb: string;
  deepRgb: string;
  /** 全屏底色漸層：主色鋪滿、底部壓深。 */
  backgroundCss: string;
  /** 封面之上 scrim：頂部透明露出封面，越下越濃、底部全深色。 */
  scrimCss: string;
  /** 封面框底緣淡出：短距離融進深色。 */
  frameFadeCss: string;
}

/** scrim 停點（位置%, 深色 alpha）：單調遞增、底部 1 全覆蓋。 */
export const COVER_SCRIM_STOPS: ReadonlyArray<readonly [number, number]> = [
  [0, 0],
  [34, 0.04],
  [48, 0.12],
  [60, 0.28],
  [72, 0.5],
  [84, 0.74],
  [93, 0.92],
  [100, 1],
] as const;

const FALLBACK_BASE = '#28469e';

function rgbTriplet(hex: string): string {
  const rgb = hexToRgb(hex) || { r: 40, g: 70, b: 158 };
  return `${rgb.r}, ${rgb.g}, ${rgb.b}`;
}

/**
 * 由封面主色推導融合色票。deep = 同色相、同飽和、明度 -0.11
 * （下限 0.16 避免壓成黑）；與先前專輯頁 deep 推導一致，
 * 現在播放頁也用同一支，兩頁底色因此逐像素同源。
 */
export function coverFusionColors(dominant?: string | null): CoverFusionColors {
  const clean = String(dominant || '').trim();
  const base = hexToRgb(clean) ? clean.toLowerCase() : FALLBACK_BASE;
  const hsl = rgbToHsl(hexToRgb(base)!);
  const deep = hslToHex({ h: hsl.h, s: hsl.s, l: Math.max(0.16, hsl.l - 0.11) });
  const deepRgb = rgbTriplet(deep);
  const scrimStops = COVER_SCRIM_STOPS.map(
    ([pos, alpha]) => `rgba(${deepRgb}, ${alpha}) ${pos}%`,
  ).join(', ');
  return {
    base,
    deep,
    baseRgb: rgbTriplet(base),
    deepRgb,
    backgroundCss: `linear-gradient(180deg, ${base} 0%, ${deep} 100%)`,
    scrimCss: `linear-gradient(180deg, ${scrimStops})`,
    frameFadeCss:
      `linear-gradient(180deg, rgba(${deepRgb}, 0) 0%, ` +
      `rgba(${deepRgb}, 0.55) 62%, rgba(${deepRgb}, 1) 100%)`,
  };
}
