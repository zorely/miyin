import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
const read = (p: string) => readFileSync(p, 'utf8');
describe('1.0.15 浮條縮小/隱藏/歌詞繁體/方形放大', () => {
  it('版號 1.0.15 / versionCode 16', () => {
    expect(JSON.parse(read('package.json')).version).toBe('1.0.15');
    const g = read('android/app/build.gradle');
    expect(g).toContain('versionName "1.0.15"');
    expect(g).toContain('versionCode 16');
    expect(read('.github/workflows/zh-tw-build.yml')).toContain('ARM64-v1.0.15');
    expect(read('CHANGELOG.md')).toContain('## v1.0.15');
  });
  it('浮條真單行薄條，歌手在條內不被切', () => {
    const ls = read('src/components/LandscapeStudioStage.vue');
    const tail = ls.slice(ls.indexOf('1.0.15 橫屏浮條'));
    expect(tail).toContain('height: 58px');
    expect(tail).toContain('.ls-compact-deck.ls-compact-deck > div.ls-deck-artist');
    expect(tail).toContain('grid-row: 2; align-self: start; transform: none');
    expect(tail).toContain('grid-column: 3; grid-row: 1 / span 2');
  });
  it('左上右上浮條自動隱藏，根層點按只喚出不反喚', () => {
    const ls = read('src/components/LandscapeStudioStage.vue');
    expect(ls).toContain('@click="onRootTap"');
    expect(ls).toContain('if (!hudVisible.value) revealHud(true);');
    expect(ls).toContain("ls-corner-hud\"\n      :class=\"{ 'is-hidden': !hudVisible }\"");
    expect(ls).toContain("'is-hidden': !hudVisible }\" data-landscape-art-style-btn");
    expect(ls).toContain('}, 2500);');
  });
  it('繁體介面歌詞一律繁體', () => {
    const pl = read('src/stores/player.ts');
    expect(pl).toContain("resolveEffectiveLocale(settingsStore.locale) === 'zh-TW'");
    expect(pl).toContain('wantTraditional');
  });
  it('方形封面放大居中', () => {
    const np = read('src/components/NowPlayingSheet.vue');
    const tail = np.slice(np.indexOf('1.0.15 方形封面放大居中'));
    expect(tail).toContain('width: min(100cqw, 100cqh, 640px)');
    expect(tail).toContain('justify-content: center');
    expect(tail).toContain('padding-left: 20px');
  });
});
