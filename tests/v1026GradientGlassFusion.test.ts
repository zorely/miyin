import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
const read = (p: string) => readFileSync(p, 'utf8');

describe('1.0.26 漸變玻璃雙膠囊／橫屏融合無硬邊／浮條最上', () => {
  it('version 1.0.26 / versionCode 35', () => {
    expect(JSON.parse(read('package.json')).version).toBe('1.0.37');
    const g = read('android/app/build.gradle');
    expect(g).toContain('versionName "1.0.37"');
    expect(g).toContain('versionCode 38');
    expect(read('.github/workflows/zh-tw-build.yml')).toContain('ARM64-v1.0.37');
  });
  it('上面規格不顯示，下面規格＋跳轉副歌同款漸變玻璃、無黃/金', () => {
    const np = read('src/components/NowPlayingSheet.vue');
    expect(np).not.toContain('data-np-mini-spec-label');
    expect(np).not.toContain('data-np-tablet-spec-label');
    expect(np).toContain('data-np-spec-pill');
    expect(np).toContain('data-np-tablet-spec-pill');
    expect(np.match(/data-np-chorus-pill/g)?.length).toBe(2);
    const css = np.slice(np.indexOf('.np-capsule--gradient-glass {'));
    const block = css.slice(0, css.indexOf('}'));
    expect(block).toContain('linear-gradient(135deg, rgba(255, 255, 255, 0.30)');
    expect(block).not.toContain('240, 201, 106');
    expect(block).not.toContain('217, 164, 65');
    expect(block).not.toContain('#f7dc8f');
    expect(np).not.toContain('np-capsule--gold');
    expect(np).not.toContain('np-capsule--spec-gold-text');
  });
  it('橫屏浮條規格旁加跳轉副歌，浮條無金邊、薄、暫停鍵無圓圈', () => {
    const ls = read('src/components/LandscapeStudioStage.vue');
    expect(ls).toContain('data-landscape-chorus-pill');
    expect(ls).toContain('ls-chorus-pill');
    expect(ls).toContain('player.jumpToClimax()');
    expect(ls).not.toContain('240, 201, 106');
    expect(ls).not.toContain('#f7dc8f');
    expect(ls).toContain('border: 1px solid rgba(255,255,255,0.22)');
    expect(ls).toContain('height: 46px');
    expect(ls).toContain('background: transparent; box-shadow: none; border-radius: 0; color: #fff;');
  });
  it('橫屏融合無硬邊：靜態 mask 寬漸隱＋原生 fadeRight＋浮條挖洞', () => {
    const ls = read('src/components/LandscapeStudioStage.vue');
    expect(ls).toContain(':fade-right="0.42"');
    expect(ls).toContain('clip-out-selector="[data-landscape-deck]"');
    expect(ls).toContain('mask-image: linear-gradient(90deg, #000 52%, transparent 100%)');
    expect(ls).toContain('data-landscape-fusion-bg');
    const mc = read('src/components/MotionCover.vue');
    expect(mc).toContain('fadeRight');
    expect(mc).toContain('clipOutSelector');
    const kt = read('android/app/src/main/java/com/xhd2005/puretone/plugins/MotionCoverPlugin.kt');
    expect(kt).toContain('fadeRightFraction');
    expect(kt).toContain('PorterDuff.Mode.DST_OUT');
    expect(kt).toContain('notchRectsPx');
  });
  it('歌詞在標題下不重疊', () => {
    const np = read('src/components/NowPlayingSheet.vue');
    expect(np).toContain('歌詞下移至標題列下方');
    expect(np).toContain('padding-top: calc(var(--safe-top, 0px) + 132px)');
  });
});
