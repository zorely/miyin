import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  IMMERSIVE_COVER_FRAME_GAP_PX,
  IMMERSIVE_COVER_FRAME_MIN_PX,
  immersiveCoverFrameHeight,
} from '@/utils/immersiveCoverFrame';

const read = (path: string) => readFileSync(path, 'utf8');

/**
 * 1.0.39 播放頁下半壓封面根治：沉浸封面框高由下半部實測高決定，
 * 框底緣永遠在歌名列頂緣上方。方形／橫屏／歌詞各走自己的佈局。
 */
describe('1.0.39 immersive cover frame height', () => {
  it('screenshot geometry: 372x819 sharp cover no longer reaches the meta row', () => {
    // 截圖量測：歌名頂緣約 408px，下半部總高約 411px；
    // 舊 tall 框固定 372*4/3=496px，重疊約 88px。
    const frame = immersiveCoverFrameHeight({ viewportHeight: 819, blockHeight: 411 });
    expect(frame).toBe(819 - 411 - IMMERSIVE_COVER_FRAME_GAP_PX);
    expect(frame).toBeLessThan(408);
    expect(frame).toBeLessThan(Math.round((372 * 4) / 3));
  });

  it('taller screen / spectrum off: frame grows with the space above the block', () => {
    const tall = immersiveCoverFrameHeight({ viewportHeight: 917, blockHeight: 401 });
    const noSpectrum = immersiveCoverFrameHeight({ viewportHeight: 819, blockHeight: 379 });
    expect(tall).toBe(917 - 401 - IMMERSIVE_COVER_FRAME_GAP_PX);
    expect(noSpectrum).toBeGreaterThan(
      immersiveCoverFrameHeight({ viewportHeight: 819, blockHeight: 411 }),
    );
  });

  it('unknown block height falls back to fullscreen; short screens keep a floor', () => {
    expect(immersiveCoverFrameHeight({ viewportHeight: 819, blockHeight: 0 })).toBe(819);
    expect(immersiveCoverFrameHeight({ viewportHeight: 0, blockHeight: 411 })).toBe(0);
    expect(immersiveCoverFrameHeight({ viewportHeight: 640, blockHeight: 411 })).toBe(
      IMMERSIVE_COVER_FRAME_MIN_PX,
    );
  });

  it('now playing measures the real block and feeds one frame var to every layer', () => {
    const np = read('src/components/NowPlayingSheet.vue');
    expect(np).toContain('immersiveCoverFrameHeight');
    expect(np).toContain('ref="controlsRef"');
    expect(np).toContain('ref="metaRowRef"');
    expect(np).toContain('controls.offsetHeight + meta.offsetHeight');
    expect(np).toContain("'--np-cover-frame-height'");
    expect(np).toContain(':backdrop-height="immersiveFrameHeightPx"');
    expect(np).toContain('data-np-immersive-scrim'); // 1.0.46 淡出條併入全屏 scrim
    // 靜幀 tall／square／local 與槽位圖都受同一框高夾限
    expect(np).toContain(
      'height: min(calc(100vw * 4 / 3), var(--np-cover-frame-height, 100%))',
    );
    expect(np).toContain('height: min(100vw, var(--np-cover-frame-height, 100vw))');
    // 只量沉浸封面模式，不套方形／歌詞
    expect(np).toContain("if (!immersiveCover.value || ui.nowPlayingMode !== 'cover') return;");
  });

  it('native backdrop container follows the single cover frame rect (1.0.46)', () => {
    const motion = read('src/components/MotionCover.vue');
    expect(motion).toContain('backdropHeight');
    expect(motion).toContain('Math.min(props.backdropHeight, window.innerHeight)');
    const plugin = read(
      'android/app/src/main/java/com/xhd2005/puretone/plugins/MotionCoverPlugin.kt',
    );
    // 1.0.46 方案 C：漸層獨立全屏層、影片 overlay 維持封面框。
    expect(plugin).toContain('方案 C');
    expect(plugin).toContain('backdropGradientView');
    expect(plugin).toContain('MATCH_PARENT');
    expect(plugin).toContain('frameWidthPx = widthPx');
    expect(plugin).not.toContain('featherFramePx');
  });

  it('square, landscape and lyrics layouts are not forced into the immersive frame', () => {
    const np = read('src/components/NowPlayingSheet.vue');
    // 方形：量測框仍夾在歌詞預覽上方
    expect(np).toContain('clampSquareAboveLimit(nextCover, lr.top - 14, hr.top + 4)');
    // 橫屏：獨立舞台，沉浸框與淡出層都不進橫屏
    expect(np).toContain('<LandscapeStudioStage');
    expect(np).toContain(
      "v-if=\"immersiveCover && ui.nowPlayingMode === 'cover' && !effectiveLandscape && !showTabletSplit\"",
    );
    // 歌詞：滿屏 pane 與標題列預留維持原規則
    expect(np).toContain('padding-top: calc(var(--safe-top, 0px) + 92px)');
    expect(np).toContain('padding-bottom: calc(var(--safe-bottom, 0px) + 164px)');
  });

  it('version 1.0.39 / versionCode 40 everywhere', () => {
    expect(JSON.parse(read('package.json')).version).toBe('1.0.46');
    const gradle = read('android/app/build.gradle');
    expect(gradle).toContain('versionName "1.0.46"');
    expect(gradle).toContain('versionCode 47');
    expect(read('.github/workflows/zh-tw-build.yml')).toContain('ARM64-v1.0.46');
    expect(read('src/services/update/updateService.ts')).toContain("'1.0.46'");
  });
});
