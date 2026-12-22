import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
const read = (p: string) => readFileSync(p, 'utf8');

describe('1.0.8 橫屏 Duo 佈局', () => {
  const ls = read('src/components/LandscapeStudioStage.vue');
  it('左欄繼續右移、傳輸列 space-between 隨機鍵不被切', () => {
    expect(ls).toContain('clamp(48px, 7vw, 72px)');
    expect(ls).toContain('data-landscape-shuffle-btn');
    const tail = ls.slice(ls.indexOf('1.0.8 橫屏 Duo'));
    expect(tail).toContain('justify-content: space-between;');
    expect(tail).toContain('width: clamp(30px, 9vw, 38px);');
  });
  it('進度條與時間同欄寬、時間在條下兩端', () => {
    expect(ls).toContain('data-landscape-scrub-block');
    expect(ls).toContain('data-landscape-scrub-times');
    const tail = ls.slice(ls.indexOf('1.0.8 橫屏 Duo'));
    expect(tail).toMatch(/\.ls-scrub-times \{[^}]*justify-content: space-between;/);
    expect(tail).toMatch(/\.ls-scrub-block \{\s*\n\s*width: 100%;/);
  });
  it('封面鋪滿左欄、右緣漸層融右欄；左愛心⋯移除、右上星號⋯與右下切換鈕保留', () => {
    const tail = ls.slice(ls.indexOf('1.0.8 橫屏 Duo'));
    expect(tail).toContain('.ls-cover-card::after');
    expect(tail).toContain('linear-gradient(90deg, transparent 76%');
    expect(ls).not.toContain('aria-label="Favorite"');
    expect(ls).not.toContain('data-landscape-star-btn'); // 1.0.20 三點旁星號移除
    expect(ls).toContain('data-landscape-menu-btn');
    expect(ls).toContain('ls-art-style-btn');
  });
  it('播放/暫停封面不縮放、靜幀影片同框', () => {
    expect(ls).not.toContain('.ls-cover-card.is-paused');
    expect(ls).not.toContain("scale(0.92)");
    const tail = ls.slice(ls.indexOf('1.0.8 橫屏 Duo'));
    expect(tail).toContain('object-fit: contain;');
    expect(tail).toContain('inset: 0;');
  });
});

describe('1.0.8 方形封面與無縫切換', () => {
  const np = read('src/components/NowPlayingSheet.vue');
  it('方形置中上移、歌詞 2-3 行完整可見不被覆蓋', () => {
    const tail = np.slice(np.indexOf('1.0.8 方形封面'));
    expect(tail).toContain('margin-inline: auto;');
    expect(tail).toContain('padding-bottom: clamp(12px, 3dvh, 28px);');
    expect(tail).toContain('-webkit-line-clamp: 2;');
    expect(tail).toContain('min-height: clamp(64px, 9dvh, 84px);');
  });
  it('播放/暫停 rest scale 恆 1、靜幀影片同框', () => {
    expect(np).toContain('const baseScale = 1;');
    expect(np).not.toContain('player.isPlaying ? 1 : 0.84');
    const tail = np.slice(np.indexOf('1.0.8 方形封面'));
    expect(tail).toContain('.motion-cover-video');
    expect(tail).toContain('transform: none;');
  });
});

describe('1.0.8 專輯頁 Apple/Duo 結構', () => {
  const album = read('src/views/AlbumDetailView.vue');
  it('全幅動態下半漸層、置中資訊、徽章有證據才顯示', () => {
    const tail = album.slice(album.indexOf('1.0.8 專輯頁'));
    expect(tail).toContain('height: 50%;');
    expect(album).toContain('AlbumMetaLine');
    expect(album).toContain('data-album-adm-badge');
    expect(album).toContain('hasAppleDigitalMasterEvidence');
    expect(album).toContain('data-album-quality-row');
    expect(album).toContain('data-album-quality-atmos');
    expect(album).toContain('data-album-quality-lossless');
    expect(album).toContain('data-album-quality-hr');
    expect(album).toContain('data-album-quality-hifi');
    expect(album).toContain('hide-badges');
    expect(album).toContain('albumIsDolbyAtmos');
    expect(album).toContain('albumIsHr');
    expect(album).toContain('albumIsHiFi');
  });
  it('隨機/播放/下載鈕、曲目、底部發行資訊', () => {
    expect(album).toContain('shufflePlay');
    expect(album).toContain('playAll');
    expect(album).toContain('data-album-download-btn');
    expect(album).toContain('enqueueMediaDownload');
    expect(album).toContain('data-album-tracklist');
    expect(album).toContain('data-album-release-info');
    expect(album).toContain('data-album-release-date');
    expect(album).toContain('data-album-release-company');
    expect(album).toContain('albumTotalDurationText');
  });
  it('橫屏左封面資訊右曲目 Duo Unfolded', () => {
    expect(album).toContain('grid-template-columns: minmax(260px, 38%) minmax(0, 1fr)');
    const tail = album.slice(album.indexOf('1.0.8 專輯頁'));
    expect(tail).toContain('grid-column: 2;');
  });
});
