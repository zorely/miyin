import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { clampSquareAboveLimit } from '@/utils/heroMorph';
import { evaluateViewportLayout, shouldAutoLandscape } from '@/composables/useResponsiveViewport';

const np = readFileSync('src/components/NowPlayingSheet.vue', 'utf8');
const ls = readFileSync('src/components/LandscapeStudioStage.vue', 'utf8');
const ui = readFileSync('src/stores/ui.ts', 'utf8');

describe('1.0.12 方形歌詞不被封面壓半行', () => {
  it('封面底邊不越過歌詞頂緣：先上移、不夠才縮小', () => {
    // 未越界不動
    expect(clampSquareAboveLimit({ left: 28, top: 50, width: 353, height: 353 }, 430, 54))
      .toEqual({ left: 28, top: 50, width: 353, height: 353 });
    // 越界但上移可容納：邊長不變、底邊貼齊上限
    const shifted = clampSquareAboveLimit({ left: 28, top: 114, width: 353, height: 353 }, 430, 54);
    expect(shifted.width).toBe(353);
    expect(shifted.top + shifted.height).toBe(430);
    // 上移仍放不下（旋轉後舊量測）：縮小且水平置中、底邊貼齊上限
    const shrunk = clampSquareAboveLimit({ left: 210, top: 114, width: 496, height: 496 }, 430, 54);
    expect(shrunk.top).toBe(54);
    expect(shrunk.top + shrunk.height).toBe(430);
    expect(shrunk.left + shrunk.width / 2).toBe(210 + 496 / 2);
  });

  it('量測以歌詞預覽實際頂緣硬夾限，歌詞 pane 層級高於封面槽位', () => {
    expect(np).toContain('clampSquareAboveLimit(nextCover, lr.top - 14, hr.top + 4)');
    expect(np).toContain('contentBounds');
    const tail = np.slice(np.indexOf('1.0.12 方形歌詞'));
    expect(tail).toContain('.np-pane-cover.is-active');
    expect(tail).toContain('z-index: 25');
    expect(tail).toContain('gap: 14px');
  });
});

describe('1.0.12 滿屏歌詞填滿不留半屏', () => {
  it('HUD 顯示時控制區浮層、歌詞 pane 零頂預留填滿舞台', () => {
    const tail = np.slice(np.indexOf('1.0.12 方形歌詞'));
    expect(tail).toContain('.np-content.is-lyrics-mode .np-pane-lyrics');
    expect(tail).toContain('padding-top: 0');
    expect(tail).toContain('.np-content.is-lyrics-mode .np-controls');
    expect(tail).toContain('position: absolute');
    expect(np).toContain("'is-lyrics-mode': ui.nowPlayingMode === 'lyrics'");
  });

  it('橫屏右欄純歌詞填滿全高，不再預留浮條高度擠成上半屏', () => {
    const tail = ls.slice(ls.indexOf('1.0.12 橫屏 Duo'));
    expect(tail).toContain('.ls-right-col');
    expect(tail).toContain('padding: 0 clamp(20px, 3.5vw, 44px) 0 clamp(8px, 2vw, 28px)');
    expect(tail).not.toMatch(/\.ls-right-col \{[^}]*124px/);
  });
});

describe('1.0.12 橫屏 Duo 手機/平板自適應', () => {
  it('底部浮條掛舞台根層，不在左欄內以左欄中心定位', () => {
    const rightColIdx = ls.indexOf('class="ls-right-col"');
    const deckIdx = ls.indexOf('data-landscape-deck @click'); // 1.0.26 clip-out-selector 也含此字串，找浮條本體
    const leftColIdx = ls.indexOf('class="ls-left-col"');
    expect(leftColIdx).toBeGreaterThan(-1);
    expect(deckIdx).toBeGreaterThan(rightColIdx);
    expect(ls).toContain('ls-deck-title');
    expect(ls).toContain('ls-deck-artist');
    expect(ls).toContain('ls-deck-spec');
  });

  it('左封面鋪滿漸層、右純歌詞，平板比例與字級自適應', () => {
    const tail = ls.slice(ls.indexOf('1.0.12 橫屏 Duo'));
    expect(tail).toContain('@media (max-width: 899px)');
    expect(tail).toContain('@media (min-width: 900px)');
    expect(tail).toContain('grid-template-columns: 46% 54%');
    expect(tail).toContain('grid-template-columns: 44% 56%');
    expect(ls).toContain('object-fit: cover');
    expect(ls).toContain('duoLyricFontPx');
    expect(ls).toContain(':font-size-px="duoLyricFontPx"');
  });
});

describe('1.0.12 旋轉不錯亂、轉向不重建', () => {
  it('物理旋轉自動 Duo 判定：開頁+橫向+未抑制+有能力才進', () => {
    const base = {
      nowPlayingOpen: true,
      viewportLandscape: true,
      suppressed: false,
      hasLandscapeCapability: true,
    };
    expect(shouldAutoLandscape(base)).toBe(true);
    expect(shouldAutoLandscape({ ...base, viewportLandscape: false })).toBe(false);
    expect(shouldAutoLandscape({ ...base, suppressed: true })).toBe(false);
    expect(shouldAutoLandscape({ ...base, hasLandscapeCapability: false })).toBe(false);
    expect(shouldAutoLandscape({ ...base, nowPlayingOpen: false })).toBe(false);
    // 手機橫向與平板橫向都判定為橫向視窗
    expect(evaluateViewportLayout(915, 412).isLandscape).toBe(true);
    expect(evaluateViewportLayout(1280, 800).isLandscape).toBe(true);
    expect(evaluateViewportLayout(412, 915).isLandscape).toBe(false);
  });

  it('舞台保持掛載 v-show 切換，退出抑制自動跳回', () => {
    expect(np).toContain('v-if="landscapeStageMounted && plugins.hasLandscapeCapability"');
    expect(np).toContain('v-show="effectiveLandscape"');
    expect(np).toContain('v-show="!effectiveLandscape && !showTabletSplit"');
    expect(np).toContain('v-show="showTabletSplit"');
    expect(ui).toContain('autoLandscapeSuppressed');
    expect(ls).toContain('ui.autoLandscapeSuppressed = true');
    // 轉回直向不重置舞台模式
    expect(ls).not.toContain('mode.value = clampAvailableMode(settings.landscapeDefaultMode);\n      return;');
  });

  it('scrubbing 在 HUD 排程前宣告，active=true 掛載不 TDZ 崩潰', () => {
    const declIdx = ls.indexOf('const scrubbing = ref(false)');
    const scheduleIdx = ls.indexOf('function scheduleHudAutoHide');
    expect(declIdx).toBeGreaterThan(-1);
    expect(declIdx).toBeLessThan(scheduleIdx);
    expect(ls.match(/const scrubbing = ref\(false\)/g)).toHaveLength(1);
  });
});
