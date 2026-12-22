import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { buildPaletteFromSamples, rgbToHsl, hexToRgb } from '@/services/playback/coverPalette';

const read = (p: string) => readFileSync(p, 'utf8');

describe('1.0.17 歌名右移／規格兩行／封面融合／右上隱藏／迷你展開', () => {
  it('version 1.0.19 / versionCode 25', () => {
    expect(JSON.parse(read('package.json')).version).toBe('1.0.26');
    const g = read('android/app/build.gradle');
    expect(g).toContain('versionName "1.0.26"');
    expect(g).toContain('versionCode 27');
    expect(read('.github/workflows/zh-tw-build.yml')).toContain('ARM64-v1.0.26');
  });

  it('淡粉封面主色面積加權，不被小塊飽和紅染成深紅', () => {
    const palePink = { r: 232, g: 183, b: 190 };
    const grey = { r: 168, g: 170, b: 164 };
    const saturatedRed = { r: 200, g: 20, b: 30 };
    const samples = [
      ...Array.from({ length: 60 }, () => palePink),
      ...Array.from({ length: 30 }, () => grey),
      ...Array.from({ length: 10 }, () => saturatedRed),
    ];
    const palette = buildPaletteFromSamples(samples);
    const fluid = hexToRgb(palette.fluidColors[0]!)!;
    const hsl = rgbToHsl(fluid);
    // 主色相應接近淡粉（約 350°）且飽和度不被硬拉高
    expect(Math.min(Math.abs(hsl.h - 350), 360 - Math.abs(hsl.h - 350))).toBeLessThan(25);
    expect(hsl.s).toBeLessThan(0.45);
    const dominant = rgbToHsl(hexToRgb(palette.dominant!)!);
    expect(dominant.s).toBeLessThan(0.45);
  });

  it('規格膠囊上 24Bit 48kHz 下 ALAC，歌名右移', () => {
    const ls = read('src/components/LandscapeStudioStage.vue');
    expect(ls).toContain("return rest ? [rest, format] : [format];");
    expect(ls).toContain('上「24Bit 48kHz」下「ALAC」');
    expect(ls).toContain('.ls-deck-title,\n.ls-compact-deck.ls-compact-deck > div.ls-deck-artist { margin-left: 8px; }');
  });

  it('右邊同張專輯圖模糊融合，詞軸開啟也自動隱藏', () => {
    const ls = read('src/components/LandscapeStudioStage.vue');
    expect(ls).toContain('lsCoverFusionStyle');
    expect(ls).toContain('var(--ls-cover-url, none)');
    expect(ls).toContain('filter: blur(64px) saturate(1.45) brightness(0.98)'); // 1.0.19 真圖融合
    expect(ls).toContain('showOffsetBar = !showOffsetBar; revealHud(true)');
    expect(ls).not.toContain('revealHud(!showOffsetBar)');
    expect(ls).toContain('showOffsetBar.value = false;');
  });

  it('跳轉副歌與規格同款漸變玻璃去圖標（1.0.26 無黃/金）', () => {
    const np = read('src/components/NowPlayingSheet.vue');
    expect(np.match(/np-capsule--gradient-glass am-tap shrink-0"\s+data-np-chorus-pill/g)?.length).toBe(2);
    expect(np).not.toMatch(/iconSparkles[^>]*>\s*<span>\{\{ t\('np\.chorusJump'\)/);
    const ls = read('src/components/LandscapeStudioStage.vue');
    expect(ls).toContain('規格膠囊漸變玻璃色（中性半透明、取消黃/金）');
    expect(np).toContain('取消黃色/金色（無金底、金邊、金字）');
  });

  it('K歌話筒圓鈕展開垂直滑桿控人聲', () => {
    const np = read('src/components/NowPlayingSheet.vue');
    expect(np).toContain('data-np-karaoke-mic-btn');
    expect(np).toContain('data-np-karaoke-slider');
    expect(np).toContain('writing-mode: vertical-lr');
    expect(np).toContain('plugins.setKaraokeStrength(1 - vocal / 100)');
  });

  it('自拍即唱全屏前鏡頭歌詞下方紅錄製鈕', () => {
    const overlay = read('src/components/SelfieSingOverlay.vue');
    expect(overlay).toContain("facingMode: 'user'");
    expect(overlay).toContain('data-selfie-record-btn');
    expect(overlay).toContain('background: #ff3b30');
    expect(overlay.indexOf('selfie-sing-lyrics')).toBeLessThan(overlay.indexOf('data-selfie-record-btn'));
    const np = read('src/components/NowPlayingSheet.vue');
    expect(np).toContain('data-np-selfie-sing-btn');
    expect(np).toContain('<SelfieSingOverlay');
  });

  it('迷你展開量測用佈局座標不受動畫縮放影響', () => {
    const np = read('src/components/NowPlayingSheet.vue');
    expect(np).toContain('function layoutRectInHost');
    expect(np).toContain('const hr = layoutRectInHost(host, host);');
    expect(np).toContain('const br = layoutRectInHost(boundsEl, host);');
    expect(np).toContain('展開動畫結束後重測一次');
  });
});
