import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

const read = (p: string) => readFileSync(p, 'utf8');

describe('1.0.24 話筒滑桿不被封面診斷擋／診斷面板上移／歌詞標題列切換／話筒海報旁拍照發音旁', () => {
  it('version 1.0.24 / versionCode 25', () => {
    expect(JSON.parse(read('package.json')).version).toBe('1.0.24');
    const g = read('android/app/build.gradle');
    expect(g).toContain('versionName "1.0.24"');
    expect(g).toContain('versionCode 25');
    expect(read('.github/workflows/zh-tw-build.yml')).toContain('ARM64-v1.0.24');
  });

  it('封面手勢排除話筒／滑桿／按鈕等互動元素，不誤觸診斷', () => {
    const np = read('src/components/NowPlayingSheet.vue');
    expect(np).toContain('isCoverGestureIgnoredTarget');
    expect(np).toContain(
      "'[data-np-karaoke-mic-btn],[data-np-karaoke-slider],[data-np-motion-diag-sheet],button,input,a,select,textarea,[role=\"slider\"]'",
    );
    expect(np).toContain('coverGestureIgnored = isCoverGestureIgnoredTarget(e);');
    // move/end/cancel 都守衛，避免 stale 座標在 touchend 誤排診斷
    expect(np).toContain('if (coverGestureIgnored) return;');
    expect(np).toContain('if (coverGestureIgnored) { coverGestureIgnored = false; return; }');
  });

  it('人聲滑桿開啟時不彈診斷；開滑桿先關診斷', () => {
    const np = read('src/components/NowPlayingSheet.vue');
    expect(np).toContain('if (karaokeSliderOpen.value) return; // 1.0.22 人聲滑桿開啟時不彈診斷');
    expect(np).toContain(
      '@click.stop="karaokeSliderOpen = !karaokeSliderOpen; if (karaokeSliderOpen) motionDiagOpen = false"',
    );
  });

  it('話筒區 touch 不冒泡到封面 pane（直屏＋平板兩處）', () => {
    const np = read('src/components/NowPlayingSheet.vue');
    const wrap =
      '<span class="np-karaoke-mic-wrap" @touchstart.stop @touchmove.stop @touchend.stop @touchcancel.stop>';
    expect(np.split(wrap).length - 1).toBe(2);
    const slider =
      'data-np-karaoke-slider @click.stop @touchstart.stop @touchmove.stop @touchend.stop @touchcancel.stop @pointerdown.stop="onKaraokeSliderPointer"';
    expect(np.split(slider).length - 1).toBe(2);
  });

  it('診斷面板上移，下緣在歌名列與控制區之上不壓話筒', () => {
    const np = read('src/components/NowPlayingSheet.vue');
    const sheet = np.slice(np.indexOf('.np-motion-diag-sheet {'));
    expect(sheet).toContain('bottom: calc(var(--safe-bottom, 0px) + 448px);');
    expect(sheet).toContain(
      'max-height: min(52%, calc(100% - var(--safe-top, 0px) - 448px - 76px));',
    );
    expect(sheet).not.toContain('bottom: calc(var(--safe-bottom, 0px) + 12px);');
  });

  it('歌詞標題列切換顯示：點標題列隱藏 HUD，點空白再顯示', () => {
    const np = read('src/components/NowPlayingSheet.vue');
    expect(np).toContain('data-np-lyrics-title-bar');
    expect(np).toContain('@click="onLyricsTitleBarTap"');
    expect(np).toContain('function onLyricsTitleBarTap()');
    const fn = np.slice(np.indexOf('function onLyricsTitleBarTap()'));
    expect(fn).toContain("ui.nowPlayingMode === 'lyrics'");
    expect(fn).toContain('lyricsHudVisible.value = false;');
    // 非歌詞模式仍回封面；空白處切換顯示保留
    expect(fn).toContain('returnToCover();');
    expect(np).toContain('function onLyricsTapBlank()');
  });

  it('話筒加海報旁、拍照加發音旁（歌詞底部膠囊順序）', () => {
    const np = read('src/components/NowPlayingSheet.vue');
    const row = np.slice(
      np.indexOf('data-np-lyrics-bottom-capsules'),
      np.indexOf('data-np-lyrics-bottom-capsules') + 6000,
    );
    const idx = (k: string) => row.indexOf(k);
    // 音 -> 拍照 -> 譯 -> 繁 -> 封面 -> 海報 -> 話筒
    expect(idx('data-np-romanization-btn')).toBeGreaterThan(-1);
    expect(idx('data-np-lyrics-camera-btn')).toBeGreaterThan(idx('data-np-romanization-btn'));
    expect(idx('data-np-translation-btn')).toBeGreaterThan(idx('data-np-lyrics-camera-btn'));
    expect(idx('data-np-lyrics-poster-btn')).toBeGreaterThan(idx('data-np-lyrics-cover-btn'));
    expect(idx('data-np-lyrics-mic-btn')).toBeGreaterThan(idx('data-np-lyrics-poster-btn'));
    expect(row).toContain('data-np-lyrics-karaoke-slider');
    expect(row).toContain('selfieSingOpen = true');
  });

  it('自拍錄完保存與拍下一個', () => {
    const s = read('src/components/SelfieSingOverlay.vue');
    expect(s).toContain('data-selfie-save-btn');
    expect(s).toContain('data-selfie-next-btn');
    expect(s).toContain('function saveRecording()');
    expect(s).toContain('async function shootNext()');
    expect(s).toContain('mein-selfie-sing-${stamp}.${ext}');
    // 拍下一個把串流接回預覽
    expect(s).toContain('videoRef.value.srcObject = stream;');
  });

  it('自拍拍攝畫質選擇與焦距調整', () => {
    const s = read('src/components/SelfieSingOverlay.vue');
    expect(s).toContain('data-selfie-camera-controls');
    expect(s).toContain(':data-selfie-quality="q"');
    expect(s).toContain("'480p': { width: 854, height: 480");
    expect(s).toContain("'1080p': { width: 1920, height: 1080");
    expect(s).toContain('videoBitsPerSecond: QUALITY_PRESETS[quality.value].bitrate');
    expect(s).toContain('data-selfie-zoom-slider');
    expect(s).toContain('function onZoomInput(event: Event)');
    expect(s).toContain('advanced: [{ zoom: zoom.value }');
    expect(s).toContain('焦距 {{ zoom.toFixed(1) }}x');
  });
});
