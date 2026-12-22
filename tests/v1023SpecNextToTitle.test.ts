import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
const read = (p: string) => readFileSync(p, 'utf8');
describe('1.0.24 規格緊跟歌名右邊／人聲滑桿可拖動', () => {
  it('version 1.0.24 / versionCode 25', () => {
    expect(JSON.parse(read('package.json')).version).toBe('1.0.25');
    const g = read('android/app/build.gradle');
    expect(g).toContain('versionName "1.0.25"');
    expect(g).toContain('versionCode 26');
    expect(read('.github/workflows/zh-tw-build.yml')).toContain('ARM64-v1.0.25');
  });
  it('歌名欄貼合內容寬，規格欄緊跟其右', () => {
    const ls = read('src/components/LandscapeStudioStage.vue');
    const block = ls.slice(ls.indexOf('1.0.23 規格緊跟歌名右邊'));
    expect(block).toContain('grid-template-columns: fit-content(220px) auto minmax(88px, 1fr) auto');
    expect(block).toContain('grid-template-columns: fit-content(150px) auto minmax(64px, 1fr) auto');
    expect(block).toContain('justify-self: start');
    // 舊拉伸歌名欄只留在歷史區塊，1.0.24 區塊後不再出現
    expect(block).not.toContain('minmax(176px, 1.4fr)');
  });
  it('規格金字無框無底兩行保留', () => {
    const ls = read('src/components/LandscapeStudioStage.vue');
    expect(ls).toContain('規格膠囊漸變玻璃、不加粗，上「24Bit 48kHz」下「ALAC」');
    expect(ls).toContain('return rest ? [rest, format] : [format];');
  });
  it('人聲滑桿本地樂觀值＋pointer 拖動，不被受控值拉回', () => {
    const np = read('src/components/NowPlayingSheet.vue');
    expect(np).toContain('karaokeVocalLocal');
    expect(np).toContain('function onKaraokeSliderPointer(event: PointerEvent)');
    expect(np).toContain('setPointerCapture');
    expect(np.split('@pointerdown.stop="onKaraokeSliderPointer"').length - 1).toBe(3);
    expect(np).toContain('touch-action: none; cursor: pointer;');
    expect(np).not.toContain('step="5"');
  });
});
