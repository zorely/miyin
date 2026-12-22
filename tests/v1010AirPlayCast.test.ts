import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (p: string) => readFileSync(p, 'utf8');

describe('1.0.10 AirPlay 音訊投送', () => {
  it('版號 1.0.10 / versionCode 13', () => {
    expect(JSON.parse(read('package.json')).version).toBe('1.0.25');
    const gradle = read('android/app/build.gradle');
    expect(gradle).toContain('versionCode 26');
    expect(gradle).toContain('versionName "1.0.25"');
    expect(read('.github/workflows/zh-tw-build.yml')).toContain('ARM64-v1.0.25');
    expect(read('CHANGELOG.md')).toContain('## v1.0.10');
  });

  it('響投協定碼與 NOTICE 已納入（Apache-2.0）', () => {
    const base = 'android/app/src/main/java/com/shengqiong/glow';
    for (const f of [
      `${base}/ReceiverSession.java`,
      `${base}/AudioBuffer.java`,
      `${base}/airplay/AirPlaySession.kt`,
      `${base}/airplay/AirPlayPairing.kt`,
      `${base}/airplay/AlacCodec.kt`,
      'android/app/src/main/jniLibs/arm64-v8a/libalac.so',
      'docs/airplay-xiangtou/NOTICE',
      'docs/airplay-xiangtou/LICENSE',
    ]) {
      expect(existsSync(f), f).toBe(true);
    }
    expect(read('docs/airplay-xiangtou/NOTICE')).toContain('Apache');
    expect(read('THIRD_PARTY_NOTICES.md')).toContain('非響投官方版本');
    // 單裝置接線：不再相依響投群組協調器
    expect(read(`${base}/ReceiverSession.java`)).not.toContain('CastCoordinator');
  });

  it('投送鏈接通：選單 → echoSystem → 插件 → 播放服務 tap → 控制器', () => {
    const menu = read('src/components/CastMenuSection.vue');
    expect(menu).toContain('echoSystem.startAirPlayCast(device.id');
    expect(menu).not.toContain('尚不能投送');
    const plugin = read(
      'android/app/src/main/java/com/xhd2005/puretone/plugins/EchoSystemPlugin.kt',
    );
    expect(plugin).toContain('svc.startAirPlayCast');
    expect(plugin).not.toContain('airplay_not_implemented');
    const svc = read(
      'android/app/src/main/java/com/xhd2005/puretone/player/EchoPlaybackService.kt',
    );
    expect(svc).toContain('airPlayCastController.onProcessedPcm');
    expect(svc).toContain('fun startAirPlayCast');
    const ctl = read(
      'android/app/src/main/java/com/xhd2005/puretone/player/AirPlayCastController.java',
    );
    expect(ctl).toContain('ReceiverSession(');
    expect(ctl).toContain('44100');
  });
});
