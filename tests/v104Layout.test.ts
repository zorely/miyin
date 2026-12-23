import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
const read = (p: string) => readFileSync(p, 'utf8');
describe('1.0.5 各介面各自佈局', () => {
  it('版號 1.0.10 / versionCode 13', () => {
    expect(JSON.parse(read('package.json')).version).toBe('1.0.30');
    const g = read('android/app/build.gradle');
    expect(g).toContain('versionName "1.0.30"');
    expect(g).toContain('versionCode 31');
    expect(read('.github/workflows/zh-tw-build.yml')).toContain('ARM64-v1.0.30');
  });
  it('控制區入流、HUD 隱藏退出流，不共用猜測預留', () => {
    const np = read('src/components/NowPlayingSheet.vue');
    expect(np).toContain('1.0.5 各介面各自佈局');
    expect(np).toContain('.np-content .np-controls {\n  position: relative;');
    expect(np).toContain('.np-content .np-controls.is-immersive-hidden {\n  position: absolute;');
  });
  it('沉浸/方形/滿屏歌詞各自 padding', () => {
    const np = read('src/components/NowPlayingSheet.vue');
    expect(np).toContain('.np-content.is-immersive.has-spectrum .np-cover-stage {\n  padding-bottom: 6px;');
    expect(np).toContain('.np-content:not(.is-immersive).has-spectrum .np-cover-stage {\n  padding-bottom: 6px;');
    expect(np).toContain('.np-content.has-spectrum .np-pane-lyrics {\n  padding-bottom: 0;');
  });
  it('歌詞邊緣遮罩填滿上下', () => {
    const k = read('src/components/KrcLyricsView.vue');
    expect(k).toContain('addColorStop(0.04');
    expect(k).toContain('addColorStop(0.94');
  });
  it('橫屏/專輯頁各自元件佈局未被直屏預留影響', () => {
    expect(read('src/components/LandscapeStudioStage.vue')).toContain('min(46vw,');
    expect(read('src/views/AlbumDetailView.vue')).toContain('grid-template-columns: minmax(260px, 38%) minmax(0, 1fr)');
  });
});
