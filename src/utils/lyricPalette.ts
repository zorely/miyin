import type { CoverPalette } from '@/types/music';
import { hexToRgb, hslToHex, rgbToHsl } from '@/services/playback/coverPalette';

/**
 * Cover-adaptive lyric colours (v2.5): the lyric ink takes the album
 * cover's dominant hue so each album tints its own lyrics, while
 * lightness floors guarantee contrast on the dark immersive backdrop
 * (fluid palette / blurred cover, always darkened by a scrim).
 *
 * - active: near-white tinted with the cover hue (readable at alpha 1)
 * - highlight: the cover hue at singing lightness (karaoke sweep)
 * - inactive: muted hue tint, still legible at the canvas alphas
 * - sub: translation / romanization ink
 * A near-grey cover (low saturation) falls back to plain white ink
 * rather than inventing a hue.
 */
export interface LyricPalette {
  activeRgb: string;
  highlightRgb: string;
  inactiveRgb: string;
  subRgb: string;
  /** CSS colours for DOM lyric surfaces (live single-line lyric). */
  activeCss: string;
  /** 封面主色的亮色變體：即時歌詞已唱段用，深底保持對比可讀。 */
  highlightCss: string;
  upcomingCss: string;
  subCss: string;
}

const FALLBACK: LyricPalette = {
  activeRgb: '255, 255, 255',
  highlightRgb: '255, 255, 255',
  inactiveRgb: '255, 255, 255',
  subRgb: '255, 255, 255',
  activeCss: 'rgba(255, 255, 255, 0.96)',
  highlightCss: 'rgba(255, 255, 255, 0.98)',
  upcomingCss: 'rgba(255, 255, 255, 0.42)',
  subCss: 'rgba(255, 255, 255, 0.62)',
};

function rgbString(hex: string): string {
  const rgb = hexToRgb(hex);
  return rgb ? `${rgb.r}, ${rgb.g}, ${rgb.b}` : '255, 255, 255';
}

/**
 * 1.0.20 當前歌詞行隨機漸變：每一行隨機挑一個色相偏移目標
 * （封面主色 ±42° 內，不跳出專輯色系、不與封面主色衝突），
 * 以 smoothstep 在 1.4 秒內平滑過渡到目標色；明度下限與
 * 封面主色版完全相同（active L=0.92、highlight L=0.78），
 * 深底對比不變、不閃爍刺眼。灰階封面無主色時改用呼叫端
 * 隨機挑的 fallback 色相，偏移規則相同。
 */
export const LYRIC_GRADIENT_MAX_HUE_OFFSET_DEG = 42;
export const LYRIC_GRADIENT_MIN_HUE_OFFSET_DEG = 16;
export const LYRIC_GRADIENT_TRANSITION_MS = 1400;

/** 隨機挑下一個色相偏移：絕對值 16–42°，且與前一個至少差 24°，變化看得出來。 */
export function pickRandomLyricHueOffset(
  rng: () => number = Math.random,
  previousOffsetDeg = 0,
): number {
  for (let attempt = 0; attempt < 24; attempt += 1) {
    const magnitude =
      LYRIC_GRADIENT_MIN_HUE_OFFSET_DEG +
      rng() * (LYRIC_GRADIENT_MAX_HUE_OFFSET_DEG - LYRIC_GRADIENT_MIN_HUE_OFFSET_DEG);
    const offset = rng() < 0.5 ? -magnitude : magnitude;
    if (Math.abs(offset - previousOffsetDeg) >= 24) return offset;
  }
  // 隨機多次都太接近前值時，取反向最大偏移保證有變化。
  return previousOffsetDeg > 0
    ? -LYRIC_GRADIENT_MAX_HUE_OFFSET_DEG
    : LYRIC_GRADIENT_MAX_HUE_OFFSET_DEG;
}

/** smoothstep 平滑插值：起訖速度為零，顏色漸變不跳、不閃。 */
export function smoothLyricHueOffset(fromDeg: number, toDeg: number, progress: number): number {
  const p = Math.max(0, Math.min(1, progress));
  const eased = p * p * (3 - 2 * p);
  return fromDeg + (toDeg - fromDeg) * eased;
}

export function lyricPaletteFromCover(
  palette?: CoverPalette | null,
  hueOffsetDeg = 0,
  fallbackHueDeg?: number,
): LyricPalette {
  const source =
    palette?.dominant || palette?.fluidColors?.[0] || palette?.accentDark || '';
  const rgb = hexToRgb(source);
  if (!rgb && fallbackHueDeg === undefined) return FALLBACK;
  const hsl = rgb ? rgbToHsl(rgb) : { h: fallbackHueDeg ?? 0, s: 0.5, l: 0.5 };
  // Grey / near-black covers have no usable hue: keep honest white ink,
  // unless the caller supplies a random fallback hue for the gradient.
  if (hsl.s < 0.12 && fallbackHueDeg === undefined) return FALLBACK;
  const baseHue = hsl.s < 0.12 ? (fallbackHueDeg ?? hsl.h) : hsl.h;
  const hue = (((baseHue + hueOffsetDeg) % 360) + 360) % 360;

  const sat = Math.min(0.85, Math.max(0.35, hsl.s));
  // Lightness floors are the contrast guarantee: active text sits on a
  // darkened backdrop (relative luminance well under 0.1), so L>=0.86
  // tinted ink keeps >7:1 contrast; inactive L>=0.72 stays readable at
  // the canvas line alphas (0.16-0.48) as a deliberate fade, not a wash.
  const active = hslToHex({ h: hue, s: Math.min(0.45, sat * 0.55), l: 0.92 });
  const highlight = hslToHex({ h: hue, s: sat, l: 0.78 });
  const inactive = hslToHex({ h: baseHue, s: Math.min(0.5, sat * 0.7), l: 0.8 });
  const sub = hslToHex({ h: baseHue, s: Math.min(0.4, sat * 0.5), l: 0.84 });
  return {
    activeRgb: rgbString(active),
    highlightRgb: rgbString(highlight),
    inactiveRgb: rgbString(inactive),
    subRgb: rgbString(sub),
    activeCss: `rgba(${rgbString(active)}, 0.98)`,
    // 主色亮色變體（L=0.78、彩度保留）：沉浸深底上仍有足夠對比，
    // 顏色明顯跟著專輯主色走，不只是近白微 tint。
    highlightCss: `rgba(${rgbString(highlight)}, 0.98)`,
    upcomingCss: `rgba(${rgbString(inactive)}, 0.45)`,
    subCss: `rgba(${rgbString(sub)}, 0.72)`,
  };
}
