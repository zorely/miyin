import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

describe('1.0.24 標題融合/自拍/人聲滑桿', () => {
  it('版本 1.0.24', () => {
    expect(read('package.json')).toContain('"version": "1.0.28"');
    expect(read('android/app/build.gradle')).toContain('versionCode 29');
  });
  it('歌詞標題無背景、貼頂、與背景融合', () => {
    const s = read('src/components/NowPlayingSheet.vue');
    expect(s).toContain('標題無背景、與背景融為一體');
    expect(s).toContain('background: transparent;\n  border-radius: 0;\n  top: 6px;');
    expect(s).not.toContain('rgba(10, 8, 14, 0.72)');
  });
  it('自拍直式約束＋黑屏自救＋歌曲不中斷', () => {
    const s = read('src/components/SelfieSingOverlay.vue');
    expect(s).toContain('width: { ideal: preset.height }');
    expect(s).toContain('黑屏自救');
    expect(s).toContain('setSelfieSingActive(true)');
    expect(s).toContain('echoCancellation: false');
    const svc = read('android/app/src/main/java/com/xhd2005/puretone/player/EchoPlaybackService.kt');
    expect(svc).toContain('selfieSingActive');
    expect(svc).toContain('Selfie-sing active -> keep playing');
  });
  it('人聲滑桿接內置 DSP，不再 no-op', () => {
    const svc = read('android/app/src/main/java/com/xhd2005/puretone/player/EchoPlaybackService.kt');
    expect(svc).not.toContain('Legacy no-op shim');
    expect(svc).toContain('deck.dsp.setVocalRemovalStrength(vocalRemovalStrength)');
    const dsp = read('android/app/src/main/java/com/xhd2005/puretone/player/PureToneDspAudioProcessor.kt');
    expect(dsp).toContain('fun setVocalRemovalStrength');
    expect(dsp).toContain('vocalBassLpState');
    const store = read('src/stores/plugins.ts');
    expect(store).toContain('echoPlayer.setVocalRemovalConfig({ enabled: strength > 0.01, strength })');
  });
});
