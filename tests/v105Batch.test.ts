import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
const read = (p: string) => readFileSync(p, 'utf8');
describe('1.0.5 真機截圖修正', () => {
  it('版號 1.0.10 / versionCode 13', () => {
    expect(JSON.parse(read('package.json')).version).toBe('1.0.22');
    const g = read('android/app/build.gradle');
    expect(g).toContain('versionName "1.0.22"');
    expect(g).toContain('versionCode 23');
    expect(read('.github/workflows/zh-tw-build.yml')).toContain('ARM64-v1.0.22');
  });
  it('沉浸歌名貼舞台底部、靜幀自然比例無硬邊', () => {
    const np = read('src/components/NowPlayingSheet.vue');
    expect(np).toContain('1.0.5 沉浸獨立佈局');
    expect(np).toContain('.np-content.is-immersive .np-pane-cover .np-meta-row');
    expect(np).toContain('max-height: 68dvh');
    expect(np).toContain('fetchpriority="high"');
    expect(np).toContain('posterCoverUrl)"');
  });
  it('跑馬燈兩份不同時可見', () => {
    const mq = read('src/components/MarqueeTitle.vue');
    expect(mq).toContain('effectiveGapPx');
    expect(mq).toContain('Math.max(props.gapPx, boxWidth)');
  });
  it('橫屏 Duo：歌名只左欄一處，右上無重複', () => {
    const ls = read('src/components/LandscapeStudioStage.vue');
    expect(ls).not.toContain('data-landscape-header-title');
    expect(ls).not.toContain('data-landscape-header-artist');
    expect(ls).toContain('data-landscape-title-marquee');
    expect(ls).not.toContain('data-landscape-star-btn'); // 1.0.20 三點旁星號移除
    expect(ls).toContain('Duo 排版');
  });
});
