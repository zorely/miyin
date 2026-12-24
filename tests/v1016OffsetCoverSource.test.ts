import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { coverSourceLabel } from '@/services/playback/localOfflineGuard';

const read = (p: string) => readFileSync(p, 'utf8');

describe('1.0.16 詞軸下方展開／封面來源／浮條無 HR／規格膠囊金色', () => {
  it('version 1.0.16 / versionCode 25', () => {
    expect(JSON.parse(read('package.json')).version).toBe('1.0.36');
    const g = read('android/app/build.gradle');
    expect(g).toContain('versionName "1.0.36"');
    expect(g).toContain('versionCode 37');
    expect(read('.github/workflows/zh-tw-build.yml')).toContain('ARM64-v1.0.36');
  });

  it('詞軸內容錨定在詞軸按鈕下方，不再渲染到右欄頂部', () => {
    const ls = read('src/components/LandscapeStudioStage.vue');
    const anchor = ls.indexOf('ls-offset-anchor');
    const panel = ls.indexOf('data-landscape-lyric-offset-panel');
    expect(anchor).toBeGreaterThan(-1);
    expect(panel).toBeGreaterThan(anchor);
    // 面板在角落 HUD 內（詞軸下方），右欄不再有舊 offset bar
    expect(ls).toContain('top: calc(100% + 8px)');
    expect(ls.match(/nudgeOffset\(-1000\)/g)).toHaveLength(1);
    expect(ls).not.toContain('<Transition name="am-expand">');
  });

  it('浮條不要 HR 圖標', () => {
    const ls = read('src/components/LandscapeStudioStage.vue');
    expect(ls).not.toContain('<HrBadge');
    expect(ls).not.toContain('data-landscape-hr-badge');
    expect(ls).not.toContain('data-landscape-quality-badge');
  });

  it('規格膠囊漸變玻璃色直屏橫屏一致（1.0.26 取消黃/金）', () => {
    const np = read('src/components/NowPlayingSheet.vue');
    const ls = read('src/components/LandscapeStudioStage.vue');
    expect(np).toContain('np-capsule np-capsule--gradient-glass');
    expect(ls).toContain('np-capsule np-capsule--frosted'); // 毛玻璃兩行放歌名歌手旁
    expect(ls).toContain('currentSpecLines');
    expect(ls).toContain('規格膠囊漸變玻璃色（中性半透明、取消黃/金）');
    expect(ls).toContain('歌手名居中、規格字小一點');
    expect(ls).toContain('.ls-spec-row { font-size: 8.5px;');
    expect(ls).toContain('width: min(560px, 68vw)'); // 浮條再縮短
    expect(ls).not.toContain('color: #f7dc8f'); // 1.0.26 無金字
    expect(np).toContain('.np-capsule--gradient-glass');
    expect(np).not.toContain('.np-capsule--gold');
  });

  it('封面來源依實際匹配本地靜態／動態封面', () => {
    const local = { id: '1', coverUrl: 'file:///music/cover.jpg' } as never;
    expect(coverSourceLabel(local, true, '', { hasMotion: false, fromCache: false })).toBe('本地靜態封面');
    expect(coverSourceLabel(local, true, '', { hasMotion: true, fromCache: false })).toBe('本地動態封面');
    expect(coverSourceLabel(local, true, '', { hasMotion: true, fromCache: true })).toBe('本地動態封面（抓取快取）');
    expect(coverSourceLabel(local, true, 'data:image/jpeg;base64,x')).toBe('本地靜態封面（內嵌）');
    const np = read('src/components/NowPlayingSheet.vue');
    expect(np).toContain('封面來源：{{ coverSource }}');
    expect(np).not.toContain('靜態封面來源');
  });
});
