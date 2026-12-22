import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

const read = (p: string) => readFileSync(p, 'utf8');

describe('1.0.18 金邊毛玻璃／橫屏融合／右上隱藏／自拍權限', () => {
  it('version 1.0.18 / versionCode 19', () => {
    expect(JSON.parse(read('package.json')).version).toBe('1.0.18');
    const g = read('android/app/build.gradle');
    expect(g).toContain('versionName "1.0.18"');
    expect(g).toContain('versionCode 19');
    expect(read('.github/workflows/zh-tw-build.yml')).toContain('ARM64-v1.0.18');
  });

  it('規格按定版圖：金邊毛玻璃白字，不是實心金', () => {
    const ls = read('src/components/LandscapeStudioStage.vue');
    const np = read('src/components/NowPlayingSheet.vue');
    for (const src of [ls, np]) {
      expect(src).toContain('金邊毛玻璃白字、不加粗');
      expect(src).toContain('background: rgba(255, 255, 255, 0.12)');
      expect(src).toContain('border: 1.5px solid #d9a441');
      expect(src).toContain('backdrop-filter: blur(14px) saturate(1.5)');
    }
    // 規格膠囊不再用實心金漸層
    expect(ls).not.toContain('background: linear-gradient(135deg, #e9c46a 0%, #d4af37 55%, #b8912f 100%);\n  border: 1.5px');
    expect(np).not.toMatch(/\.np-capsule--gold \{[^}]*linear-gradient\(135deg, #e9c46a/);
  });

  it('橫屏右邊真圖模糊融合，不再 CSS 變數壓黑', () => {
    const ls = read('src/components/LandscapeStudioStage.vue');
    expect(ls).toContain('data-landscape-fusion-bg');
    expect(ls).toContain('<img :src="displayedCoverUrl"');
    expect(ls).toContain('filter: blur(64px) saturate(1.45) brightness(0.98)');
    expect(ls).toContain('.ls-root::before { display: none !important; }');
  });

  it('右上隱藏：tap-blank 同 click 不被根層喚回，詞軸調整自動隱藏', () => {
    const ls = read('src/components/LandscapeStudioStage.vue');
    expect(ls).toContain('lastHudToggleAt');
    expect(ls).toContain('if (Date.now() - lastHudToggleAt < 400) return;');
    expect(ls).not.toContain('revealHud(false)');
    expect(ls).toContain('showOffsetBar.value = false;');
  });

  it('自拍權限：manifest 補 MODIFY_AUDIO_SETTINGS，原生先申請', () => {
    const manifest = read('android/app/src/main/AndroidManifest.xml');
    expect(manifest).toContain('android.permission.MODIFY_AUDIO_SETTINGS');
    expect(manifest).toContain('android.permission.CAMERA');
    const kt = read('android/app/src/main/java/com/xhd2005/puretone/plugins/EchoSystemPlugin.kt');
    expect(kt).toContain('alias = "selfieSing"');
    expect(kt).toContain('fun requestSelfieSingPermission');
    const overlay = read('src/components/SelfieSingOverlay.vue');
    expect(overlay).toContain('echoSystem.requestSelfieSingPermission()');
    expect(overlay.indexOf('requestSelfieSingPermission')).toBeLessThan(
      overlay.indexOf('navigator.mediaDevices.getUserMedia'),
    );
    expect(overlay).toContain('data-selfie-retry-btn');
    expect(overlay).toContain('v-show="hasStream"');
  });

  it('愛心換話筒、相機移愛心位、三點同大小縮小', () => {
    const np = read('src/components/NowPlayingSheet.vue');
    expect(np).toContain('相機移到愛心位、愛心換話筒、三點與話筒同大小縮小');
    expect(np).toContain('.np-meta-circle-btn { width: 34px; height: 34px;');
    expect(np.match(/data-np-karaoke-mic-btn/g)?.length).toBe(2);
    expect(np.match(/data-np-selfie-sing-btn/g)?.length).toBe(2);
    expect(np).not.toContain('class="np-karaoke-mic-btn am-tap shrink-0"');
    expect(np.indexOf('data-np-selfie-sing-btn')).toBeLessThan(np.indexOf('data-np-karaoke-mic-btn'));
  });
});
