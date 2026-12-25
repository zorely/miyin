import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (p: string) => readFileSync(p, 'utf8');

describe('1.0.26 錄歌保存/下一個/人聲伴奏漸變', () => {
  it('版本 1.0.26', () => {
    expect(read('package.json')).toContain('"version": "1.0.42"');
    expect(read('android/app/build.gradle')).toContain('versionCode 43');
    expect(read('android/app/build.gradle')).toContain('versionName "1.0.42"');
  });
  it('保存走原生 MediaStore，不用 WebView download 連結', () => {
    const overlay = read('src/components/SelfieSingOverlay.vue');
    expect(overlay).toContain('echoSystem.saveVideoToGallery');
    expect(overlay).not.toContain("a.download = `mein-selfie-sing-");
    expect(read('src/native/echoSystem.ts')).toContain('saveVideoToGallery');
    const plugin = read('android/app/src/main/java/com/xhd2005/puretone/plugins/EchoSystemPlugin.kt');
    expect(plugin).toContain('fun saveVideoToGallery');
    expect(plugin).toContain('MediaStore.Video.Media.EXTERNAL_CONTENT_URI');
  });
  it('拍下一個：串流結束時重開鏡頭', () => {
    expect(read('src/components/SelfieSingOverlay.vue')).toContain("readyState === 'ended'");
  });
  it('人聲滑桿：初始 100% 原唱、插件不覆寫、bit-perfect 不繞過、0.8 秒漸變', () => {
    expect(read('src/stores/player.ts')).toContain('mein-karaoke-vocal');
    expect(read('src/stores/plugins.ts')).not.toContain('setAudioEffectStrength(Math.max(0.1');
    const dsp = read('android/app/src/main/java/com/xhd2005/puretone/player/PureToneDspAudioProcessor.kt');
    expect(dsp).toContain('bitPerfectBypass && vocalRemovalStrength < 0.005');
    expect(dsp).toContain('0.8 * tapSampleRateHz');
  });
  it('規格膠囊漸變玻璃、歌詞下移標題下', () => {
    expect(read('src/components/NowPlayingSheet.vue')).toContain('規格＋跳轉副歌同款漸變玻璃色');
    expect(read('src/components/LandscapeStudioStage.vue')).toContain('np-capsule--gradient-glass');
    expect(read('src/components/NowPlayingSheet.vue')).toContain('padding-top: calc(var(--safe-top, 0px) + 132px)');
  });
  it('浮條不被動態封面擋', () => {
    expect(read('src/components/LandscapeStudioStage.vue')).toContain('浮條最上不被動態封面擋');
    expect(read('src/components/LandscapeStudioStage.vue')).toContain('z-index: 80');
  });
});
