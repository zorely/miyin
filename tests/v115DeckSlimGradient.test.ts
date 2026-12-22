import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
const read = (p: string) => readFileSync(p, 'utf8');
describe('1.0.15 浮條縮短變薄/去圓圈/主色融合', () => {
  it('版號 1.0.15 / versionCode 25', () => {
    expect(JSON.parse(read('package.json')).version).toBe('1.0.25');
    const g = read('android/app/build.gradle');
    expect(g).toContain('versionName "1.0.25"');
    expect(g).toContain('versionCode 26');
    expect(read('.github/workflows/zh-tw-build.yml')).toContain('ARM64-v1.0.25');
    expect(read('CHANGELOG.md')).toContain('## v1.0.15');
  });
  it('浮條縮短變薄，暫停鍵背景圓圈去掉', () => {
    const ls = read('src/components/LandscapeStudioStage.vue');
    const tail = ls.slice(ls.indexOf('1.0.15 浮條再縮短變薄'));
    expect(tail).toContain('width: min(680px, 78vw)');
    expect(tail).toContain('height: 46px');
    expect(tail).toContain('background: transparent; box-shadow: none; border-radius: 0');
  });
  it('歌名欄加寬不被徽章壓', () => {
    const ls = read('src/components/LandscapeStudioStage.vue');
    const tail = ls.slice(ls.indexOf('1.0.15 浮條再縮短變薄'));
    expect(tail).toContain('minmax(158px, 1.15fr)');
    expect(tail).toContain('flex: 1 1 auto; min-width: 0; overflow: hidden');
  });
  it('右邊專輯主色漸變融合無色塊，右上隱藏真正消失', () => {
    const ls = read('src/components/LandscapeStudioStage.vue');
    const tail = ls.slice(ls.indexOf('1.0.15 浮條再縮短變薄'));
    expect(tail).toContain('var(--fluid-2');
    expect(tail).toContain('.ls-right-col { background: transparent; }');
    expect(tail).toContain('.ls-corner-hud.is-hidden');
    expect(tail).toContain('visibility: hidden');
    expect(ls).toContain("ls-corner-hud\"\n      :class=\"{ 'is-hidden': !hudVisible }\"");
  });
  it('動態封面置底層不遮浮條', () => {
    const ls = read('src/components/LandscapeStudioStage.vue');
    const tail = ls.slice(ls.indexOf('1.0.15 浮條再縮短變薄'));
    expect(tail).toContain('動態封面置底層，不遮浮條');
    expect(tail).toContain('.ls-compact-deck.ls-compact-deck { z-index: 60; }');
  });
  it('本地同資料夾 tall/square 自動成對', () => {
    const mc = read('android/app/src/main/java/com/xhd2005/puretone/plugins/MotionCover.kt');
    expect(mc).toContain('fun choosePair');
    expect(mc).toContain('Variant.TALL');
    const aa = read('src/services/animatedArtwork/animatedArtwork.ts');
    expect(aa).toContain('motionCoverSquare');
    expect(aa).toContain('motionCoverTall');
  });
  it('動態封面沒有就自動抓取無需授權', () => {
    const np = read('src/components/NowPlayingSheet.vue');
    expect(np).toContain('動態封面沒有就自動抓取、無需授權');
    expect(np).toContain('fetchAndCacheAnimatedArtwork(artist, album)');
    expect(np).toContain('autoFetchTried');
  });
  it('歌手英文名同步（歌手 (英文名)）', () => {
    const ls = read('src/components/LandscapeStudioStage.vue');
    expect(ls).toContain('player.currentDisplayArtist');
    const pl = read('src/stores/player.ts');
    expect(pl).toContain('formatArtistDisplayName(');
  });
});
