import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
const ls = readFileSync('src/components/LandscapeStudioStage.vue', 'utf8');
describe('1.0.13 橫屏浮條縮小變薄一行＋自動隱藏', () => {
  it('版號 1.0.13 / versionCode 14', () => {
    expect(JSON.parse(readFileSync('package.json', 'utf8')).version).toBe('1.0.13');
    const g = readFileSync('android/app/build.gradle', 'utf8');
    expect(g).toContain('versionName "1.0.13"');
    expect(g).toContain('versionCode 14');
  });
  it('浮條單行薄條', () => {
    const tail = ls.slice(ls.indexOf('1.0.13 橫屏浮條'));
    expect(tail).toContain('grid-template-rows: 1fr');
    expect(tail).toContain('border-radius: 999px');
    expect(tail).toContain('.ls-compact-deck .ls-play-btn { width: 40px; height: 40px; }');
  });
  it('浮條/左上切換/右上同步自動隱藏，點按喚出', () => {
    expect(ls).toContain(`class="ls-compact-deck" :class="{ 'is-hidden': !hudVisible }"`);
    expect(ls).toContain(`class="ls-art-style-btn am-tap" :class="{ 'is-hidden': !hudVisible }"`);
    expect(ls).toContain('.ls-compact-deck.is-hidden');
    expect(ls).toContain('.ls-art-style-btn.is-hidden');
    expect(ls).toContain('@click="revealHud(true)"');
  });
  it('選單開著不隱藏', () => {
    expect(ls).toContain("lsMenuOpen.value || rightPane.value === 'queue'");
  });
});

describe('1.0.13 橫屏動態封面要動', () => {
  it('訂閱快取版本重算來源', () => {
    expect(ls).toContain('void animatedArtworkVersion.value;');
    expect(ls).toContain('data-landscape-motion-cover');
  });
  it('active 不被 orientationPhase 卡住', () => {
    const np = readFileSync('src/components/NowPlayingSheet.vue', 'utf8');
    expect(np).toContain(':active="ui.nowPlayingOpen && effectiveLandscape"');
  });
});
