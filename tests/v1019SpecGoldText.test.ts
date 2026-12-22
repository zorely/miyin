import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
const read = (p: string) => readFileSync(p, 'utf8');
describe('1.0.19 規格金字無框無底／右上切換按鈕取消', () => {
  it('version 1.0.19 / versionCode 25', () => {
    expect(JSON.parse(read('package.json')).version).toBe('1.0.25');
    const g = read('android/app/build.gradle');
    expect(g).toContain('versionName "1.0.25"');
    expect(g).toContain('versionCode 26');
    expect(read('.github/workflows/zh-tw-build.yml')).toContain('ARM64-v1.0.25');
  });
  it('橫屏規格金字無框無底，24Bit 48kHz 上 ALAC 下', () => {
    const ls = read('src/components/LandscapeStudioStage.vue');
    expect(ls).toContain('規格膠囊漸變玻璃、不加粗，上「24Bit 48kHz」下「ALAC」');
    const block = ls.slice(ls.indexOf('.ls-compact-deck.ls-compact-deck .ls-deck-spec .np-capsule--frosted {'));
    const css = block.slice(0, block.indexOf('}'));
    expect(css).toContain('linear-gradient(135deg, rgba(240, 201, 106');
    expect(css).toContain('border: 1px solid rgba(240, 201, 106');
    expect(css).toContain('inset 0 1px 0');
    expect(css).toContain('color: #f7dc8f');
    expect(css).not.toContain('rgba(255, 255, 255, 0.12)');
    // 兩行順序：rest（24Bit 48kHz）在前、format（ALAC）在後
    expect(ls).toContain('return rest ? [rest, format] : [format];');
  });
  it('直屏規格金字無框無底，跳轉副歌維持金邊', () => {
    const np = read('src/components/NowPlayingSheet.vue');
    expect(np).toContain('np-capsule--spec-gold-text');
    const css = np.slice(np.indexOf('.np-capsule--spec-gold-text {'));
    const block = css.slice(0, css.indexOf('}'));
    expect(block).toContain('linear-gradient(135deg, rgba(240, 201, 106');
    expect(block).toContain('border: 1px solid rgba(240, 201, 106');
    expect(block).toContain('color: #f7dc8f');
    expect(np).toContain('data-np-chorus-pill');
  });
  it('右上切換按鈕取消', () => {
    const ls = read('src/components/LandscapeStudioStage.vue');
    expect(ls).not.toContain('data-landscape-mode-switch');
    expect(ls).toContain('右上切換按鈕取消');
    expect(ls).toContain('data-exit-landscape-btn');
  });
  it('左上切換按鈕取消', () => {
    const ls = read('src/components/LandscapeStudioStage.vue');
    expect(ls).not.toContain('data-landscape-art-style-btn');
    expect(ls).toContain('左上切換按鈕取消');
  });
});
