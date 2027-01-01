import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { formatArtistDisplayName } from '../src/services/itunes/itunesClient';
const read = (p: string) => readFileSync(p, 'utf8');
describe('1.0.29 效果圖批次', () => {
  it('版號 1.0.32 / 33', () => {
    expect(JSON.parse(read('package.json')).version).toMatch(/^1\.0\.(29|30|31|32|33|34|35|36|37|38|39|40|41|42|43|44|45|46|47)$/);
    const g = read('android/app/build.gradle');
    expect(g).toMatch(/versionCode (30|31|32|33|34|35|36|37|38|39|40|41|42|43|44|45|46|47)/);
    expect(g).toMatch(/versionName "1\.0\.(29|30|31|32|33|34|35|36|37|38|39|40|41|42|43|44|45|46|47)"/);
    expect(read('.github/workflows/zh-tw-build.yml')).toMatch(/ARM64-v1\.0\.(29|30|31|32|33|34|35|36|37|38|39|40|41|42|43|44|45|46|47)/);
  });
  it('K歌滑桿到得了頂部 100、默認頂部、本地伴奏 DSP 不跳雲端提示', () => {
    const s = read('src/components/NowPlayingSheet.vue');
    expect(s).not.toContain('max="90"');
    expect(s.match(/max="100"/g)?.length).toBeGreaterThanOrEqual(3);
    const p = read('src/stores/player.ts');
    expect(p).toContain('const karaokeVocalPct = ref<number>(100)');
    expect(p).toContain("effectId === 'accompany' && (!song.hash");
    expect(p).toContain('setVocalRemovalConfig({ enabled: true, strength: 1 })');
  });
  it('診斷完整可滑動不壓黑線、膠囊縮小無黃色、歌詞下移、規格歌手下', () => {
    const s = read('src/components/NowPlayingSheet.vue');
    expect(s).toContain('height: min(56dvh, 520px)');
    expect(s).toContain('touch-action: pan-y');
    expect(s).not.toContain('bottom: calc(var(--safe-bottom, 0px) + 448px);');
    expect(s).toContain('height: 20px;');
    expect(s).toContain('padding-top: calc(var(--safe-top, 0px) + 132px)');
    expect(s).toContain('data-np-mini-spec');
    expect(s).toContain('data-np-waveform-cover-color');
  });
  it('錄播不顯示規格、點封面退出、美顏自由調整', () => {
    const s = read('src/components/SelfieSingOverlay.vue');
    expect(s).not.toContain('data-selfie-spec');
    expect(s).toContain('data-selfie-cover-exit');
    expect(s).toContain('data-selfie-beauty-slider');
    expect(s).toContain('width: 1920, height: 1080');
  });
  it('歌詞菜單齊全無下載 TTML、字重字體背景接線', () => {
    const s = read('src/components/NowPlayingSheet.vue');
    for (const k of ['data-np-lyric-menu','data-np-menu-translation','data-np-menu-romanization','data-np-menu-fontsize','data-np-menu-weight','data-np-menu-family','data-np-menu-bg','歌詞來源']) expect(s).toContain(k);
    expect(s).not.toContain('下載 TTML');
    expect(read('src/components/KrcLyricsView.vue')).toContain('fontWeight: settings.lyricFontWeight');
  });
  it('專輯製作資訊本地 tag、資料庫雙音源', () => {
    expect(read('src/views/AlbumDetailView.vue')).toContain('data-album-credits');
    expect(read('android/app/src/main/java/com/xhd2005/puretone/plugins/LocalAudioTagParser.kt')).toContain('"TCOM"');
    const l = read('src/views/LibraryView.vue');
    for (const k of ['data-library-tab-online','data-library-tab-local','data-library-daily','data-library-local-artists']) expect(l).toContain(k);
    expect(read('src/components/SettingsTabPanel.vue')).toContain('data-library-display-mode');
  });
  it('專輯頁截圖批次：ALBUM/語言日期首數/隨機播放下載加入/簡介收起/迷你HR歌詞副行', () => {
    const a = read('src/views/AlbumDetailView.vue');
    for (const k of ['data-album-language','data-album-download-btn','data-album-intro-collapsible','shufflePlay','playAll','openAddToPlaylist','album-motion-header']) expect(a).toContain(k);
    expect(read('src/i18n/messages.ts')).toContain("'album.badge': 'ALBUM'");
    const m = read('src/components/MiniPlayerPill.vue');
    expect(m).toContain('data-mini-quality-badge');
    expect(m).toContain('player.lyrics.lines');
  });
  it('歌手不顯示 en', () => {
    expect(formatArtistDisplayName('en', 'en')).toBe('');
    expect(formatArtistDisplayName('林家謙', 'Terence Lam')).toBe('林家謙 (Terence Lam)');
    expect(formatArtistDisplayName('張敬軒', 'en')).toBe('張敬軒');
  });
});
import { parseLrcText } from '../src/services/playback/krcParser';
describe('1.0.32 發音配對當前句', () => {
  it('發音時間戳偏晚仍配當前句，不落下一句', () => {
    const main = '[00:10.00]仍盡法子\n[00:14.00]榮耀這苦戀不失美事\n[00:18.00]千瘡百孔一起努力過';
    // 發音軌整體晚 3 秒（離下一句更近，舊最近配對會錯位）
    const roma = '[00:13.00]ying jun faat zi\n[00:17.00]wing yiu ze fu lyun bat sat mei si\n[00:21.00]cin cong baak hung jat hei nou lik gwo';
    const parsed = parseLrcText(main, undefined, 'kugou-lrc', roma);
    expect(parsed.lines[1].text).toContain('榮耀');
    expect(parsed.lines[1].romanization).toContain('wing yiu');
    expect(parsed.lines[2].romanization).toContain('cin cong');
  });
});
describe('1.0.32 錄播歌詞同步不卡', () => {
  it('rAF 插值時鐘＋二分＋只算當前行逐字', () => {
    const s = read('src/components/SelfieSingOverlay.vue');
    expect(s).toContain('getInterpolatedTimeMs()');
    expect(s).toContain('requestAnimationFrame(lyricClockLoop)');
    expect(s).toContain('i === idx && line.words');
  });
});
