import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

const read = (p: string) => readFileSync(p, 'utf8');

describe('1.0.23 歌詞不壓標題／相機自拍／話筒滑桿／歌名完整', () => {
  it('version 1.0.23 / versionCode 24', () => {
    expect(JSON.parse(read('package.json')).version).toBe('1.0.23');
    const g = read('android/app/build.gradle');
    expect(g).toContain('versionName "1.0.23"');
    expect(g).toContain('versionCode 24');
    expect(read('.github/workflows/zh-tw-build.yml')).toContain('ARM64-v1.0.23');
  });

  it('全屏歌詞 HUD 顯示時頂部預留標題列，歌詞不壓標題；隱藏才滿屏', () => {
    const np = read('src/components/NowPlayingSheet.vue');
    expect(np).toContain("'is-lyrics-hud-visible': ui.nowPlayingMode === 'lyrics' && !isLyricsImmersive");
    const tail = np.slice(np.indexOf('1.0.21 全屏歌詞不壓標題'));
    expect(tail).toContain('.np-content.is-lyrics-mode.is-lyrics-hud-visible .np-pane-lyrics');
    expect(tail).toContain('padding-top: calc(var(--safe-top) + 92px);');
    // 歌手跑馬燈完整顯示，不被規格擠成截斷
    expect(np).toContain('data-np-mini-artist');
  });

  it('自拍：空 recordedUrl 不渲染 video 蓋住前鏡頭', () => {
    const s = read('src/components/SelfieSingOverlay.vue');
    expect(s).toContain('v-else-if="recordedUrl"');
    expect(s).not.toContain('<video v-else :src="recordedUrl"');
    expect(s).toContain('data-selfie-preview-video');
    expect(s).toContain('data-selfie-recorded-video');
    expect(s).toContain("facingMode: 'user'");
    expect(s).toContain('requestSelfieSingPermission');
    expect(s).toContain('data-selfie-retry-btn');
  });

  it('話筒膠囊向上展開縮短，不壓進度條與控制列', () => {
    const np = read('src/components/NowPlayingSheet.vue');
    expect(np).toContain('.np-karaoke-slider-pop--down { bottom: calc(100% + 10px); top: auto;');
    expect(np).toContain('width: 54px; padding: 10px 6px; border-radius: 999px;');
    expect(np).toContain('width: 24px; height: 76px;');
    expect(np).not.toContain('height: 120px; accent-color');
  });

  it('橫屏浮條移除來源膠囊、歌名欄加寬，歌名完整', () => {
    const ls = read('src/components/LandscapeStudioStage.vue');
    expect(ls).not.toContain('data-landscape-source-tag');
    expect(ls).not.toContain('specialSourceTag');
    const tail = ls.slice(ls.indexOf('1.0.21 橫屏浮條歌名完整'));
    expect(tail).toContain('width: min(640px, 76vw);');
    expect(tail).toContain('grid-template-columns: minmax(176px, 1.4fr) auto minmax(88px, 1fr) auto;');
    // 歌名跑馬燈 + 左對齊 + 規格金字保留
    expect(ls).toContain('data-landscape-title-marquee');
    expect(ls).toContain('color: #f0c96a');
    // 直屏來源膠囊保留
    expect(read('src/components/NowPlayingSheet.vue')).toContain('player.specialSourceTag');
  });
});
