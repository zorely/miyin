import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
const read = (p: string) => readFileSync(p, 'utf8');
describe('1.0.30 翻譯發音跟當前主歌詞下面', () => {
  it('版號 1.0.30 / 29', () => {
    expect(JSON.parse(read('package.json')).version).toBe('1.0.30');
    const g = read('android/app/build.gradle');
    expect(g).toContain('versionCode 31');
    expect(g).toContain('versionName "1.0.30"');
    expect(read('.github/workflows/zh-tw-build.yml')).toContain('ARM64-v1.0.30');
  });
  it('即時歌詞順序：上一句→當前→發音→翻譯→下一句', () => {
    const s = read('src/components/NowPlayingSheet.vue');
    const iPrev = s.indexOf('data-np-live-lyric-prev');
    const iText = s.indexOf('np-live-lyric-text is-sung');
    const iRoma = s.indexOf('data-np-live-lyric-romanization');
    const iTrans = s.indexOf('data-np-live-lyric-translation');
    const iNext = s.indexOf('data-np-live-lyric-next');
    expect(iPrev).toBeGreaterThan(-1);
    expect(iPrev).toBeLessThan(iText);
    expect(iText).toBeLessThan(iRoma);
    expect(iRoma).toBeLessThan(iTrans);
    expect(iTrans).toBeLessThan(iNext);
  });
});
