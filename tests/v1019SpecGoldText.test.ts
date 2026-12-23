import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
const read = (p: string) => readFileSync(p, 'utf8');
describe('規格漸變玻璃色（1.0.26 無黃/金）／右上切換按鈕取消', () => {
  it('version 1.0.19 / versionCode 25', () => {
    expect(JSON.parse(read('package.json')).version).toBe('1.0.34');
    const g = read('android/app/build.gradle');
    expect(g).toContain('versionName "1.0.34"');
    expect(g).toContain('versionCode 35');
    expect(read('.github/workflows/zh-tw-build.yml')).toContain('ARM64-v1.0.34');
  });
  it('橫屏規格漸變玻璃，24Bit 48kHz 上 ALAC 下', () => {
    const ls = read('src/components/LandscapeStudioStage.vue');
    expect(ls).toContain('上「24Bit 48kHz」下「ALAC」');
    const block = ls.slice(ls.indexOf('.ls-compact-deck.ls-compact-deck .ls-deck-spec .np-capsule--frosted {'));
    const css = block.slice(0, block.indexOf('}'));
    expect(css).toContain('linear-gradient(135deg, rgba(255, 255, 255, 0.30)');
    expect(css).toContain('border: 1px solid rgba(255, 255, 255, 0.34)');
    expect(css).toContain('inset 0 1px 0');
    expect(css).toContain('color: #ffffff');
    expect(css).not.toContain('240, 201, 106');
    // 兩行順序：rest（24Bit 48kHz）在前、format（ALAC）在後
    expect(ls).toContain('return rest ? [rest, format] : [format];');
  });
  it('直屏規格＋跳轉副歌同款漸變玻璃，上面規格不顯示', () => {
    const np = read('src/components/NowPlayingSheet.vue');
    expect(np).toContain('np-capsule--gradient-glass');
    expect(np).not.toContain('data-np-mini-spec-label');
    const css = np.slice(np.indexOf('.np-capsule--gradient-glass {'));
    const block = css.slice(0, css.indexOf('}'));
    expect(block).toContain('linear-gradient(135deg, rgba(255, 255, 255, 0.30)');
    expect(block).toContain('border: 1px solid rgba(255, 255, 255, 0.34)');
    expect(block).toContain('color: #ffffff');
    expect(block).not.toContain('240, 201, 106');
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
