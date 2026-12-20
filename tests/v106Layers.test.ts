import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
const read = (p: string) => readFileSync(p, 'utf8');
describe('1.0.6 圖層根治', () => {
  it('版號 1.0.6 / versionCode 7', () => {
    expect(JSON.parse(read('package.json')).version).toBe('1.0.6');
    const g = read('android/app/build.gradle');
    expect(g).toContain('versionName "1.0.6"');
    expect(g).toContain('versionCode 7');
    expect(read('.github/workflows/zh-tw-build.yml')).toContain('ARM64-v1.0.6');
  });
  it('播放頁全屏不透明，僅原生影片 backdrop 就緒才透明', () => {
    const np = read('src/components/NowPlayingSheet.vue');
    expect(np).toContain('1.0.6 圖層根治');
    expect(np).toContain("'is-motion-backdrop': motionBackdropReady");
    expect(np).toMatch(/\.np-overlay \{\s*\n\s*background: #0d0d10;/);
    expect(np).toMatch(/\.np-overlay\.is-motion-backdrop \{\s*\n\s*background: transparent;/);
  });
  it('scrim 貼底強漸層，不再 160%/-60% 弱透', () => {
    const np = read('src/components/NowPlayingSheet.vue');
    const tail = np.slice(np.indexOf('1.0.6 圖層根治'));
    expect(tail).toContain('height: 82%');
    expect(tail).toContain('rgba(8, 8, 12, 0.97) 100%');
    expect(tail).not.toContain('height: 160%');
  });
  it('沉浸封面只留一層：有靜幀時槽位圖退場', () => {
    const np = read('src/components/NowPlayingSheet.vue');
    expect(np).toContain("'has-static-poster': immersiveCover");
    expect(np).toContain('.np-content.is-immersive.has-static-poster .np-shared-artwork .art-layer');
  });
  it('封面延伸鋪滿全屏', () => {
    const np = read('src/components/NowPlayingSheet.vue');
    expect(np).toContain('np-static-poster-ext');
    expect(np).toContain('封面延伸鋪滿全屏');
    expect(np).toContain('blur(56px)');
  });
  it('motion backdrop 時底層 shell 隱藏（既有）', () => {
    expect(read('src/styles/apple-music.css')).toContain('html.np-motion-backdrop .shell-stage');
  });
});
