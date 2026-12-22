import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import {
  LYRIC_GRADIENT_MAX_HUE_OFFSET_DEG,
  LYRIC_GRADIENT_TRANSITION_MS,
  lyricPaletteFromCover,
  pickRandomLyricHueOffset,
  smoothLyricHueOffset,
} from '@/utils/lyricPalette';

const read = (p: string) => readFileSync(p, 'utf8');

describe('1.0.20 浮條左對齊／詞軸面板完整／歌詞隨機漸變／刪星號', () => {
  it('version 1.0.24 / versionCode 25', () => {
    expect(JSON.parse(read('package.json')).version).toBe('1.0.28');
    const g = read('android/app/build.gradle');
    expect(g).toContain('versionName "1.0.28"');
    expect(g).toContain('versionCode 29');
    expect(read('.github/workflows/zh-tw-build.yml')).toContain('ARM64-v1.0.28');
  });

  it('橫屏浮條歌名歌手左對齊（取代歌手居中），規格兩行仍置中', () => {
    const ls = read('src/components/LandscapeStudioStage.vue');
    const tail = ls.slice(ls.indexOf('1.0.20 浮條歌名歌手左對齊'));
    expect(tail).toContain('.ls-deck-artist { justify-content: flex-start; }');
    expect(tail).toContain('text-align: left; margin-inline: 0;');
    expect(tail).not.toContain('justify-content: center; }\n.ls-compact-deck.ls-compact-deck .ls-deck-artist button');
    // 歌名與歌手同 margin-left，左邊緣對齊
    expect(ls).toContain('.ls-deck-title,\n.ls-compact-deck.ls-compact-deck > div.ls-deck-artist { margin-left: 8px; }');
    // 規格兩行置中不回退
    expect(ls).toContain('.ls-spec-row { display: block;');
    expect(ls).toContain('text-align: center; white-space: nowrap; }');
    expect(ls).not.toContain('color: #f7dc8f');
  });

  it('詞軸面板以按鈕右緣錨定往左展開，五鈕完整不超出右緣', () => {
    const ls = read('src/components/LandscapeStudioStage.vue');
    const tail = ls.slice(ls.indexOf('1.0.20 浮條歌名歌手左對齊'));
    expect(tail).toContain('.ls-offset-panel {\n  left: auto;\n  right: 0;');
    expect(tail).toContain('max-width: calc(100vw - 32px);');
    // 面板仍在詞軸按鈕下方（top 錨定不變）、五鈕齊全
    expect(ls).toContain('top: calc(100% + 8px);');
    for (const label of ['-1s', '-0.5s', '+0.5s', '+1s']) {
      expect(ls).toContain(`>${label}</button>`);
    }
    expect(ls).toContain('data-landscape-lyric-offset-panel');
  });

  it('右上三點旁星號移除，只留三點；選單內喜好保留', () => {
    const ls = read('src/components/LandscapeStudioStage.vue');
    expect(ls).not.toContain('data-landscape-star-btn');
    expect(ls).toContain('data-landscape-menu-btn');
    expect(ls).toContain('data-landscape-menu-favorite');
    expect(ls).toContain('三點旁星號收藏鈕移除，只留三點');
  });

  it('歌詞隨機漸變：偏移在封面主色 ±42° 內、與前值拉開距離', () => {
    // 確定性 rng 掃過整個區間
    for (let i = 0; i < 200; i += 1) {
      let seed = i * 7919 + 13;
      const rng = () => {
        seed = (seed * 1103515245 + 12345) % 2147483648;
        return seed / 2147483648;
      };
      const prev = pickRandomLyricHueOffset(rng, 0);
      const next = pickRandomLyricHueOffset(rng, prev);
      expect(Math.abs(next)).toBeGreaterThanOrEqual(16);
      expect(Math.abs(next)).toBeLessThanOrEqual(LYRIC_GRADIENT_MAX_HUE_OFFSET_DEG);
      expect(Math.abs(next - prev)).toBeGreaterThanOrEqual(24);
    }
    expect(LYRIC_GRADIENT_TRANSITION_MS).toBe(1400);
  });

  it('歌詞隨機漸變：smoothstep 平滑過渡，起訖不跳', () => {
    expect(smoothLyricHueOffset(-30, 30, 0)).toBe(-30);
    expect(smoothLyricHueOffset(-30, 30, 1)).toBe(30);
    expect(smoothLyricHueOffset(-30, 30, 0.5)).toBeCloseTo(0);
    // 前段變化慢於線性（起步不閃）
    expect(smoothLyricHueOffset(0, 40, 0.1)).toBeLessThan(4);
    expect(smoothLyricHueOffset(0, 40, -1)).toBe(0);
    expect(smoothLyricHueOffset(0, 40, 2)).toBe(40);
  });

  it('歌詞隨機漸變：當前行色相偏移、非當前行錨定封面主色、明度下限不變', () => {
    const cover = { dominant: '#2244cc' } as never;
    const base = lyricPaletteFromCover(cover, 0);
    const shifted = lyricPaletteFromCover(cover, 42);
    expect(shifted.activeRgb).not.toBe(base.activeRgb);
    expect(shifted.highlightRgb).not.toBe(base.highlightRgb);
    // 非當前行與副行維持封面主色，不跟著亂跳
    expect(shifted.inactiveRgb).toBe(base.inactiveRgb);
    expect(shifted.subRgb).toBe(base.subRgb);
    // 明度下限：active 近白（每通道 >= 200），深底可讀
    for (const rgb of [base.activeRgb, shifted.activeRgb]) {
      const parts = rgb.split(',').map((v) => Number(v.trim()));
      expect(Math.min(...parts)).toBeGreaterThanOrEqual(200);
    }
    // 灰階封面 + 隨機 fallback 色相也能漸變；無 fallback 維持白字
    const grey = { dominant: '#808080' } as never;
    expect(lyricPaletteFromCover(grey, 30).activeRgb).toBe('255, 255, 255');
    expect(lyricPaletteFromCover(grey, 30, 200).activeRgb).not.toBe('255, 255, 255');
    expect(lyricPaletteFromCover(grey, -30, 200).highlightRgb).not.toBe(
      lyricPaletteFromCover(grey, 30, 200).highlightRgb,
    );
  });

  it('歌詞隨機漸變接線：Canvas 換行觸發、減少動態效果時停用', () => {
    const krc = read('src/components/KrcLyricsView.vue');
    expect(krc).toContain('pickRandomLyricHueOffset');
    expect(krc).toContain('smoothLyricHueOffset');
    expect(krc).toContain('startNextLyricGradient');
    expect(krc).toContain('prefers-reduced-motion: reduce');
    expect(krc).toContain('gradientFallbackHueDeg');
  });
});
