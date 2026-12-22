import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
const read = (p: string) => readFileSync(p, 'utf8');
describe('1.0.26 Apple Sing 自拍錄歌', () => {
  const s = read('src/components/SelfieSingOverlay.vue');
  it('版號 1.0.26 / 27', () => {
    expect(JSON.parse(read('package.json')).version).toBe('1.0.26');
    expect(read('android/app/build.gradle')).toContain('versionName "1.0.26"');
    expect(read('android/app/build.gradle')).toContain('versionCode 27');
  });
  it('全屏前鏡頭＋小封面標題＋歌詞翻譯疊加', () => {
    expect(s).toContain('data-selfie-song-header');
    expect(s).toContain('player.currentDisplayArtist');
    expect(s).toContain('selfie-sing-translation');
    expect(s).toContain("facingMode: 'user'");
  });
  it('紅色錄影最多 1 分鐘自動停', () => {
    expect(s).toContain('MAX_RECORD_SEC = 60');
    expect(s).toContain('elapsedSec.value >= MAX_RECORD_SEC');
    expect(s).toContain('/ 1:00');
  });
  it('音效五種＋剪輯＋咪高風音量，保存真的重編', () => {
    for (const fx of ['none','ambience','reverb','echo','distortion']) expect(s).toContain(`'${fx}'`);
    for (const label of ['無','氛圍','殘響','回音','破音']) expect(s).toContain(label);
    expect(s).toContain('data-selfie-trim-start');
    expect(s).toContain('data-selfie-mic-volume');
    expect(s).toContain('createConvolver');
    expect(s).toContain('createDelay');
    expect(s).toContain('createWaveShaper');
    expect(s).toContain('captureStream(30)');
    expect(s).toContain('saveVideoToGallery');
  });
  it('右下話筒人聲伴奏滑桿', () => {
    expect(s).toContain('data-selfie-vocal-slider');
    expect(s).toContain('setKaraokeStrength(1 - vocalPct.value / 100)');
  });
});
