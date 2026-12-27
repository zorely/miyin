import { computed, ref, watch, type ComputedRef, type Ref } from 'vue';
import type { CoverPalette } from '@/types/music';
import {
  extractPaletteFromCoverUrl,
  hexToRgb,
} from '@/services/playback/coverPalette';
import { coverFusionColors } from '@/utils/coverFusion';

/**
 * Cover-dominant-colour theme for album / playlist detail pages: the whole
 * page backdrop takes the cover's dominant colour (mint cover -> mint page,
 * purple cover -> purple page) and ink flips between dark and light by
 * luminance so text stays readable on either. Existing design tokens are
 * remapped on the detail root only, so SongRow, toolbars and buttons pick
 * the theme up without changes; teleported sheets and the mini player live
 * outside the root and keep their normal glass look.
 */
export function useCoverTheme(coverUrl: Ref<string> | ComputedRef<string>) {
  const palette = ref<CoverPalette | null>(null);
  let requestSeq = 0;

  watch(
    coverUrl,
    (url) => {
      const seq = ++requestSeq;
      if (!url) {
        palette.value = null;
        return;
      }
      void extractPaletteFromCoverUrl(url).then((p) => {
        if (seq === requestSeq) palette.value = p;
      });
    },
    { immediate: true },
  );

  const dominant = computed(() => palette.value?.dominant || palette.value?.fluidColors[0] || '');
  // 1.0.43：底色經融合正規化後恆為中深色、白字對比達標，
  // 不再依主色原值亮度翻轉墨色（淺粉封面白字看不清的根因）。
  const isLightBg = computed(() => false);

  const themeStyle = computed<Record<string, string>>(() => {
    const bg = dominant.value;
    if (!bg) return {} as Record<string, string>;
    // 1.0.40：deep 與播放頁共用同一推導（coverFusionColors），
    // 專輯／播放同底色，展開不跳色。1.0.43：墨色與底色 token
    // 一律吃正規化後的 fusion.base/deep，與播放頁同一色票。
    const fusion = coverFusionColors(bg);
    const deep = fusion.deep;
    const ink = fusion.ink;
    const inkRgb = hexToRgb(ink) || { r: 255, g: 255, b: 255 };
    const bgRgb = hexToRgb(fusion.base) || { r: 40, g: 70, b: 158 };
    const rgba = (c: { r: number; g: number; b: number }, a: number) =>
      `rgba(${c.r}, ${c.g}, ${c.b}, ${a})`;
    return {
      '--detail-bg': fusion.base,
      '--cover-fusion-base': fusion.base,
      '--cover-fusion-deep': fusion.deep,
      '--cover-fusion-deep-rgb': fusion.deepRgb,
      '--detail-bg-deep': deep,
      '--detail-ink': ink,
      background: fusion.backgroundCss,
      color: ink,
      '--bg-canvas': fusion.base,
      '--bg-grouped': deep,
      '--bg-card': rgba(inkRgb, 0.1),
      '--bg-subtle': rgba(inkRgb, 0.13),
      '--text-primary': ink,
      '--text-secondary': rgba(inkRgb, 0.82),
      '--text-tertiary': rgba(inkRgb, 0.68),
      '--hairline': rgba(inkRgb, 0.2),
      '--accent': ink,
      '--accent-fg': fusion.deep,
      '--sticky-glass-bg': rgba(bgRgb, 0.8),
      '--glass-bg': rgba(bgRgb, 0.55),
      '--seg-thumb-bg': rgba(inkRgb, 0.18),
    };
  });

  return { palette, dominant, isLightBg, themeStyle };
}
