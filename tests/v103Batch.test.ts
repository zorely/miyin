import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (p: string) => readFileSync(p, 'utf8');

describe('1.0.5 批次', () => {
  it('版號 1.0.10 / versionCode 13', () => {
    expect(JSON.parse(read('package.json')).version).toBe('1.0.25');
    const gradle = read('android/app/build.gradle');
    expect(gradle).toContain('versionName "1.0.25"');
    expect(gradle).toContain('versionCode 26');
    expect(read('.github/workflows/zh-tw-build.yml')).toContain('ARM64-v1.0.25');
  });

  it('系統啟動單音符刪除，啟動頁彩虹雙音符，上游圖形全清', () => {
    const splash = read('android/app/src/main/res/drawable/ic_splash_brand.xml');
    expect(splash).toContain('#00000000');
    const overlay = read('src/components/SplashOverlay.vue');
    expect(overlay).toContain('戴上耳機 進入我的音樂世界');
    for (const f of [
      'src/components/SplashOverlay.vue',
      'src/services/share/lyricPosterRenderer.ts',
      'android/app/src/main/res/drawable/ic_launcher_monochrome.xml',
      'android/app/src/main/res/drawable/ic_stat_puretone.xml',
      'android/app/src/main/res/drawable/ic_splash_brand.xml',
    ]) {
      expect(read(f)).not.toContain('53.16,54.41');
    }
  });

  it('沉浸預留同步控制區、封面下緣漸層、頻譜適中', () => {
    const np = read('src/components/NowPlayingSheet.vue');
    expect(np).toContain('348px');
    expect(np).toContain('mask-image: linear-gradient(180deg, #000 58%, transparent 100%)');
    expect(np).toContain(':max-height-px="36"');
  });

  it('橫屏同背景＋HUD 自動隱藏', () => {
    const ls = read('src/components/LandscapeStudioStage.vue');
    expect(ls).toContain('左右同一背景');
    expect(ls).toContain('is-hud-hidden');
    expect(ls).toContain('scheduleHudAutoHide');
  });

  it('滿屏歌詞沉浸式：右上只留 ⋯、底部膠囊、HUD 隱藏', () => {
    const np = read('src/components/NowPlayingSheet.vue');
    expect(np).toContain('data-np-lyrics-more-btn');
    expect(np).toContain('data-np-lyrics-bottom-capsules');
    expect(np).toContain('data-np-lyrics-cover-btn');
    expect(np).toContain('.np-mini-header.is-hud-hidden');
  });

  it('迷你播放器歌名後音質標識', () => {
    const mini = read('src/components/MiniPlayerPill.vue');
    expect(mini).toContain('data-mini-quality-badge');
    expect(mini).toContain("kind === 'hr' || kind === 'hifi' || kind === 'aac'");
  });

  it('[E] 小灰方塊、ADM 黑底白字波形', () => {
    const badge = read('src/components/HrBadge.vue');
    expect(badge).toContain("return 'E'");
    expect(badge).toContain('rgba(142, 142, 147, 0.85)');
    expect(badge).toContain('.hr-badge.is-adm');
    expect(badge).toContain('background: #000');
  });
});

describe('1.0.5 橫屏 Apple 參考排版', () => {
  it('左大封面、右上歌名歌手星號⋯、毛玻璃選單', () => {
    const ls = read('src/components/LandscapeStudioStage.vue');
    expect(ls).toContain('data-landscape-right-header');
    expect(ls).not.toContain('data-landscape-star-btn'); // 1.0.20 三點旁星號移除
    expect(ls).toContain('data-landscape-menu-card');
    for (const item of ['download', 'favorite', 'share', 'playlist', 'album', 'artist']) {
      expect(ls).toContain(`data-landscape-menu-${item}`);
    }
    expect(ls).toContain('backdrop-filter: blur(24px)');
    expect(ls).toContain('min(46vw,');
  });
  it('歌詞當前句清晰、其他距離模糊淡出', () => {
    const engine = read('src/utils/lyricCanvasEngine.ts');
    expect(engine).toContain('lineDistance === 1');
    expect(engine).toContain('? 3.6');
  });
});

describe('1.0.5 專輯頁折疊展開', () => {
  it('直屏全幅動態封面置中資訊，橫屏左封面資訊右曲目', () => {
    const album = read('src/views/AlbumDetailView.vue');
    expect(album).toContain('data-album-motion-header');
    expect(album).toContain('data-album-hero');
    expect(album).toContain('@media (orientation: landscape)');
    expect(album).toContain('.album-tracklist');
    expect(album).toContain('grid-template-columns: minmax(260px, 38%) minmax(0, 1fr)');
  });
});
