import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import {
  coverFrameRect,
  coverLayerVisibility,
  isReadyForCurrentSrc,
} from '@/utils/coverFrameGeometry';
import {
  availableLandscapeModes,
  clampLandscapeMode,
  coloredVinylColors,
  LANDSCAPE_MODE_LABELS,
  nextLandscapeMode,
} from '@/utils/landscapeModes';
import { isSameMotionSrc } from '@/utils/seamlessCover';

const read = (p: string) => readFileSync(p, 'utf8');

describe('1.0.46 直屏封面單層同框', () => {
  it('版號 1.0.46 / versionCode 47 全來源同步', () => {
    expect(JSON.parse(read('package.json')).version).toBe('1.0.46');
    const g = read('android/app/build.gradle');
    expect(g).toContain('versionName "1.0.46"');
    expect(g).toContain('versionCode 47');
    expect(read('.github/workflows/zh-tw-build.yml')).toContain('ARM64-v1.0.46');
  });

  it('tall/square/full 三種 variant 同一矩形公式、置中貼頂', () => {
    // tall：框高夾限時寬隨 3:4 收窄置中
    expect(
      coverFrameRect({ viewportWidth: 390, viewportHeight: 844, frameHeight: 460, variant: 'tall' }),
    ).toEqual({ left: 22.5, top: 0, width: 345, height: 460, variant: 'tall' });
    // tall：框高充足時全寬 3:4
    expect(
      coverFrameRect({ viewportWidth: 390, viewportHeight: 844, frameHeight: 700, variant: 'tall' }),
    ).toEqual({ left: 0, top: 0, width: 390, height: 520, variant: 'tall' });
    // square：邊長 min(寬,框高) 貼頂置中（不再垂直置中錯位）
    expect(
      coverFrameRect({ viewportWidth: 390, viewportHeight: 844, frameHeight: 500, variant: 'square' }),
    ).toEqual({ left: 0, top: 0, width: 390, height: 390, variant: 'square' });
    expect(
      coverFrameRect({ viewportWidth: 844, viewportHeight: 390, frameHeight: 300, variant: 'square' }),
    ).toEqual({ left: 272, top: 0, width: 300, height: 300, variant: 'square' });
    // full（本地/橫式）：全寬×框高
    expect(
      coverFrameRect({ viewportWidth: 390, viewportHeight: 844, frameHeight: 460, variant: 'full' }),
    ).toEqual({ left: 0, top: 0, width: 390, height: 460, variant: 'full' });
  });

  it('任一時刻只一層銳利封面可見', () => {
    expect(
      coverLayerVisibility({ immersive: true, hasPoster: true, videoReadyForCurrent: false }),
    ).toEqual({ poster: true, ringArt: false, video: false });
    expect(
      coverLayerVisibility({ immersive: true, hasPoster: true, videoReadyForCurrent: true }),
    ).toEqual({ poster: false, ringArt: false, video: true });
    expect(
      coverLayerVisibility({ immersive: true, hasPoster: false, videoReadyForCurrent: false }),
    ).toEqual({ poster: false, ringArt: true, video: false });
    expect(
      coverLayerVisibility({ immersive: false, hasPoster: false, videoReadyForCurrent: true }),
    ).toEqual({ poster: false, ringArt: false, video: true });
  });

  it('切歌舊層先撤：就緒來源不是目前歌曲不算就緒', () => {
    expect(isReadyForCurrentSrc('/a/old.mp4', '/a/new.mp4', isSameMotionSrc)).toBe(false);
    expect(isReadyForCurrentSrc('file:///a/new.mp4', '/a/new.mp4', isSameMotionSrc)).toBe(true);
    expect(isReadyForCurrentSrc('', '/a/new.mp4', isSameMotionSrc)).toBe(false);
    expect(isReadyForCurrentSrc('/a/new.mp4', '', isSameMotionSrc)).toBe(false);
    const np = read('src/components/NowPlayingSheet.vue');
    // 切歌立即撤就緒、靜幀先上
    expect(np).toContain('切歌先撤舊層後上新層');
    expect(np).toContain('motionBackdropReadySrc.value = \'\';');
    // 遲到首幀來源不符直接忽略
    expect(np).toContain('isSameMotionSrc(src, motionCoverCenterSrc.value)');
  });

  it('variant 不吃轉場 wanted、三層共用同一矩形、轉場收尾保證', () => {
    const np = read('src/components/NowPlayingSheet.vue');
    expect(np).toContain('motionBackdropWantedRaw.value && motionBackdropVariant.value');
    expect(np).toContain("'--np-cover-frame-left'");
    expect(np).toContain(':backdrop-rect="coverFrame"');
    expect(np).toContain(':cover-frame="immersiveCover"');
    // 槽位框扣 host 偏移，與貼頂靜幀同原點
    expect(np).toContain('top: -hostTop');
    // finish/cancel/逾時三路結算，轉場不卡死
    expect(np).toContain('anim.oncancel');
    expect(np).toContain('armNpTransitionSettle');
    expect(np).toContain('轉場結束強制同框');
    const mc = read('src/components/MotionCover.vue');
    expect(mc).toContain('props.backdropRect?.left');
    expect(mc).toContain('.motion-cover-anchor.is-cover-frame');
    const kt = read(
      'android/app/src/main/java/com/xhd2005/puretone/plugins/MotionCoverPlugin.kt',
    );
    // 1.0.46 方案 C：漸層獨立全屏層、影片維持封面框同框。
    expect(kt).toContain('方案 C');
    expect(kt).toContain('ensureBackdropGradientView');
    expect(kt).not.toContain('featherFramePx');
  });
});

describe('1.0.46 橫屏全部形式互相切換＋彩膠', () => {
  it('盤點：Duo/封面矩陣/3D 封面牆/彩膠，停用模組不做假入口', () => {
    expect(availableLandscapeModes(['studio', 'mosaic', 'coverflow'])).toEqual([
      'studio',
      'mosaic',
      'coverflow',
      'vinyl',
    ]);
    expect(availableLandscapeModes(['studio'])).toEqual(['studio', 'vinyl']);
    expect(availableLandscapeModes(['mosaic'])).toEqual(['mosaic', 'vinyl']);
    expect(LANDSCAPE_MODE_LABELS).toEqual({
      studio: 'Duo',
      mosaic: '封面矩陣',
      coverflow: '3D 封面牆',
      vinyl: '彩膠',
    });
  });

  it('循環切換全部形式互相可達、夾限退回第一可用', () => {
    const all = availableLandscapeModes(['studio', 'mosaic', 'coverflow']);
    const seen: string[] = [];
    let cur = all[0];
    for (let i = 0; i < all.length; i += 1) {
      seen.push(cur);
      cur = nextLandscapeMode(cur, all);
    }
    expect(seen).toEqual(['studio', 'mosaic', 'coverflow', 'vinyl']);
    expect(cur).toBe('studio');
    expect(clampLandscapeMode('coverflow', ['studio', 'vinyl'])).toBe('studio');
    expect(clampLandscapeMode('vinyl', ['studio', 'vinyl'])).toBe('vinyl');
    expect(clampLandscapeMode('bogus', ['mosaic', 'vinyl'])).toBe('mosaic');
  });

  it('入口可見可點、HUD 隱藏點按喚出、切換不動播放狀態', () => {
    const ls = read('src/components/LandscapeStudioStage.vue');
    expect(ls).toContain('data-landscape-mode-switch');
    expect(ls).toContain(':data-landscape-mode-btn="item.id"');
    expect(ls).toContain('@click="selectMode(item.id)"');
    expect(ls).toContain('不重載歌曲');
    // 矩陣/3D 舞台不再 @click.stop 擋住根層點按喚出 HUD
    expect(ls).not.toContain('data-landscape-mosaic\n        @click.stop');
    expect(ls).not.toContain('data-landscape-coverflow\n        @click.stop');
    expect(ls).toContain('function onRootTap()');
    expect(ls).toContain('scheduleHudAutoHide');
  });

  it('彩膠：主色生成同色系、中心封面標籤、轉動/停、唱針落針抬起', () => {
    const red = coloredVinylColors('#c0392b');
    const blue = coloredVinylColors('#28469e');
    expect(red.base).not.toBe(blue.base);
    expect(red.light).not.toBe(red.deep);
    // 無主色退回品牌藍推導，不猜色
    expect(coloredVinylColors('').base).toBe(coloredVinylColors(null).base);
    const ls = read('src/components/LandscapeStudioStage.vue');
    expect(ls).toContain('data-landscape-vinyl');
    expect(ls).toContain('data-vinyl-disc');
    expect(ls).toContain('data-vinyl-tonearm');
    expect(ls).toContain("'is-paused': !player.isPlaying");
    expect(ls).toContain("'is-playing': player.isPlaying");
    expect(ls).toContain('ls-vinyl-label');
    expect(ls).toContain('coloredVinylColors(player.palette.dominant');
  });
});
