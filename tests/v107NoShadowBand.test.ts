import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
const read = (p: string) => readFileSync(p, 'utf8');
describe('1.0.7 去陰影帶＋整體下移', () => {
  it('版號 1.0.10 / versionCode 12', () => {
    expect(JSON.parse(read('package.json')).version).toBe('1.0.11');
    const g = read('android/app/build.gradle');
    expect(g).toContain('versionName "1.0.11"');
    expect(g).toContain('versionCode 12');
    expect(read('.github/workflows/zh-tw-build.yml')).toContain('ARM64-v1.0.11');
  });
  it('scrim 延伸覆蓋控制區到螢幕底部，無 0.97 黑帶硬邊', () => {
    const np = read('src/components/NowPlayingSheet.vue');
    const tail = np.slice(np.indexOf('1.0.7 去陰影帶'));
    expect(tail).toContain('height: calc(100% + 480px)');
    expect(tail).toContain('bottom: -480px');
    expect(tail).toContain('rgba(8, 8, 12, 0.74) 100%');
    expect(tail).not.toContain('rgba(8, 8, 12, 0.97)');
    expect(tail).not.toContain('height: 82%');
  });
  it('歌名下移貼進度：頻譜壓矮、meta 貼舞台底部', () => {
    const np = read('src/components/NowPlayingSheet.vue');
    const tail = np.slice(np.indexOf('1.0.7 去陰影帶'));
    expect(tail).toMatch(/\.np-pane-cover \.np-meta-row \{\s*\n\s*bottom: 2px;/);
    expect(tail).toContain('height: 26px !important');
  });
  it('其他整體下移、歌詞下移：控制間距收緊讓舞台變高', () => {
    const np = read('src/components/NowPlayingSheet.vue');
    const tail = np.slice(np.indexOf('1.0.7 去陰影帶'));
    expect(tail).toMatch(/\.np-transport \{\s*\n\s*margin: 8px 0 2px;/);
    expect(tail).toMatch(/\.np-live-lyric \{[^}]*margin-top: 14px;/);
  });
});

describe('1.0.7 橫屏 Duo 按鈕自動隱藏', () => {
  it('右上按鈕列不限模式/播放中，3 秒自動隱藏點按喚出', () => {
    const ls = read('src/components/LandscapeStudioStage.vue');
    expect(ls).toContain('右上按鈕列一律自動隱藏');
    expect(ls).toContain("'is-hidden': !hudVisible");
    expect(ls).not.toContain("!hudVisible && mode === 'studio'");
    expect(ls).toContain('}, 3000);');
    expect(ls).toContain('@click="revealHud(true)"');
  });
});
