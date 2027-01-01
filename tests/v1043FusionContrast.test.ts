import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { computeRelativeLuminance, rgbToHsl, hexToRgb } from '@/services/playback/coverPalette';
import {
  COVER_SCRIM_STOPS,
  FUSION_BASE_LIGHTNESS_MAX,
  FUSION_BASE_LIGHTNESS_MIN,
  FUSION_DEEP_MIN_WHITE_CONTRAST,
  contrastRatio,
  coverFusionColors,
} from '@/utils/coverFusion';

const read = (path: string) => readFileSync(path, 'utf8');

/**
 * 1.0.46 封面融合根治（真機三截圖：紅封面色帶、tall 淺色邊柱＋
 * 純黑下半、淺粉白字看不清）。對比邏輯可測：主色正規化＋deep
 * 迭代壓深至白字對比達標，不逐首調色。
 */
describe('1.0.46 融合色票對比適配', () => {
  // 三截圖代表主色：深紅、tall 淺色（近黑主色）、淺粉
  const cases = ['#a63a2a', '#2a1c16', '#e8b7c3', '#f5f0e8', '#101010', '#f7e017', '#7a4a8c'];

  it('任何主色 deep 與白字對比都達標、且不壓成純黑', () => {
    for (const c of cases) {
      const f = coverFusionColors(c);
      expect(f.contrastOnDeep).toBeGreaterThanOrEqual(FUSION_DEEP_MIN_WHITE_CONTRAST);
      expect(contrastRatio('#ffffff', f.deep)).toBeGreaterThanOrEqual(4.5);
      expect(f.deep).not.toBe('#000000');
      expect(computeRelativeLuminance(f.deep)).toBeGreaterThan(0.004);
    }
  });

  it('base 明度夾限、色相保留：淺粉變玫瑰、近黑變深棕，不再三首三樣', () => {
    for (const c of cases) {
      const f = coverFusionColors(c);
      const baseHsl = rgbToHsl(hexToRgb(f.base)!);
      expect(baseHsl.l).toBeGreaterThanOrEqual(FUSION_BASE_LIGHTNESS_MIN - 0.01);
      expect(baseHsl.l).toBeLessThanOrEqual(FUSION_BASE_LIGHTNESS_MAX + 0.01);
      const srcHsl = rgbToHsl(hexToRgb(c)!);
      if (srcHsl.s > 0.15) {
        const dh = Math.min(
          Math.abs(baseHsl.h - srcHsl.h),
          360 - Math.abs(baseHsl.h - srcHsl.h),
        );
        expect(dh).toBeLessThan(6);
      }
    }
    // 淺粉 deep 是同色相深玫瑰（紅色相），不是灰黑
    const pink = coverFusionColors('#e8b7c3');
    const deepRgb = hexToRgb(pink.deep)!;
    expect(deepRgb.r).toBeGreaterThan(deepRgb.b);
    // 近黑主色 deep 仍帶暖色相、非純黑塊
    const dark = coverFusionColors('#2a1c16');
    expect(dark.base).not.toBe('#2a1c16');
    expect(hexToRgb(dark.deep)!.r).toBeGreaterThan(hexToRgb(dark.deep)!.b);
  });

  it('次要白字（82%）在 deep 上仍可讀', () => {
    for (const c of cases) {
      const f = coverFusionColors(c);
      const d = hexToRgb(f.deep)!;
      const blend = (v: number) => Math.round(255 * 0.82 + v * 0.18);
      const blended = `#${[d.r, d.g, d.b].map((v) => blend(v).toString(16).padStart(2, '0')).join('')}`;
      expect(contrastRatio(blended, f.deep)).toBeGreaterThanOrEqual(3.5);
    }
  });

  it('scrim 單調、底部全 deep；底色漸變中段過渡不平坦', () => {
    const alphas = COVER_SCRIM_STOPS.map(([, a]) => a);
    for (let i = 1; i < alphas.length; i += 1) {
      expect(alphas[i]).toBeGreaterThanOrEqual(alphas[i - 1]);
    }
    expect(alphas[alphas.length - 1]).toBe(1);
    const f = coverFusionColors('#e8b7c3');
    expect(f.scrimCss).toContain(`rgba(${f.deepRgb}, 1) 100%`);
    expect(f.backgroundCss).toContain(f.base);
    expect(f.backgroundCss).toContain(f.mid);
    expect(f.backgroundCss).toContain(`${f.deep} 72%`);
  });
});

describe('1.0.46 播放頁圖層與版面', () => {
  const np = read('src/components/NowPlayingSheet.vue');

  it('唯一全屏 scrim 在 overlay 座標系，無獨立框底淡出條', () => {
    expect(np).toContain('data-np-immersive-scrim');
    expect(np).not.toContain('data-np-cover-frame-fade');
    expect(np).toContain('.np-overlay > .np-immersive-scrim');
    expect(np).toContain('background: var(--np-fusion-scrim)');
    // 封面四邊羽化、延伸層向下淡出（無邊柱／色帶硬邊）
    expect(np).toContain('mask-composite: intersect');
    expect(np).toContain('saturate(115%) brightness(0.94)');
  });

  it('iTunes 購買併入歌手列同行，切歌不跳版；同屏一處', () => {
    const meta = np.slice(np.indexOf('data-title-badge-row="cover"'), np.indexOf('data-np-selfie-sing-btn'));
    expect(meta).toContain('data-np-meta-badges');
    expect(meta).not.toContain('mt-1.5');
    expect(np.match(/data-np-meta-badges/g)).toHaveLength(1);
  });

  it('控制區下移收斂留白、次要文字提亮', () => {
    expect(np).toContain('min-height: clamp(42px, 6dvh, 56px)');
    expect(np).toContain('padding-bottom: calc(var(--safe-bottom) + 6px)');
    expect(np).toContain('text-white/85');
    expect(np).not.toContain("text-white/58");
  });

  it('toast 完整換行顯示、不蓋頂部按鈕、不截斷', () => {
    const app = read('src/App.vue');
    const toast = app.slice(app.indexOf('data-app-toast-pill'), app.indexOf('data-app-toast-pill') + 500);
    expect(toast).toContain('whitespace-normal');
    expect(toast).toContain('break-words');
    expect(toast).not.toContain('truncate');
    expect(toast).toContain('top-[calc(var(--safe-top)+54px)]');
  });

  it('專輯／播放同一色票：專輯吃 fusion.base/deep 與白墨', () => {
    const theme = read('src/composables/useCoverTheme.ts');
    expect(theme).toContain("'--detail-bg': fusion.base");
    expect(theme).toContain('const ink = fusion.ink');
    const album = read('src/views/AlbumDetailView.vue');
    expect(album).toContain("'--album-cover-dominant': albumFusion.base");
    expect(album).toContain('var(--album-cover-deep');
  });

  it('version 1.0.46 / versionCode 47 everywhere', () => {
    expect(JSON.parse(read('package.json')).version).toBe('1.0.46');
    const gradle = read('android/app/build.gradle');
    expect(gradle).toContain('versionName "1.0.46"');
    expect(gradle).toContain('versionCode 47');
    expect(read('.github/workflows/zh-tw-build.yml')).toContain('ARM64-v1.0.46');
    expect(read('src/services/update/updateService.ts')).toContain("'1.0.46'");
  });
});

describe('1.0.46 Ame 面板（秋葉緣截圖）', () => {
  const ame = read('src/components/AmeInfoPanel.vue');
  it('地區膠囊捲動避開頂欄：scroll-margin＋專輯捲動 scroll-padding', () => {
    expect(ame).toContain('scroll-margin-top: calc(var(--safe-top, 0px) + 56px)');
    expect(read('src/views/AlbumDetailView.vue')).toContain(
      'scroll-padding-top: calc(var(--safe-top, 0px) + 56px)',
    );
  });
  it('無資料不渲染空框：資訊卡有列才顯示、封面未搜尋不預填', () => {
    expect(ame).toContain('v-if="infoRows.length" class="ame-card"');
    expect(ame).toContain('artworkEntryState(coverUrl.value)');
    expect(ame).not.toContain('coverUrl.value || props.itunesAlbum?.artworkUrl');
  });
  it('高解析封面不裸露長 URL：短標籤＋複製按鈕，複製功能保留', () => {
    expect(ame).not.toContain('ame-cover-url');
    expect(ame).not.toContain('{{ coverEntry.url }}');
    expect(ame).toContain('高解析封面已取得');
    expect(ame).toContain('data-ame-copy-cover');
    expect(ame).toContain('navigator.clipboard.writeText(coverEntry.value.url)');
  });
});
