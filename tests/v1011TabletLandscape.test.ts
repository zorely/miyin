import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (p: string) => readFileSync(p, 'utf8');

describe('1.0.11 平板橫屏修復', () => {
  it('版號 1.0.11 / versionCode 12', () => {
    expect(JSON.parse(read('package.json')).version).toBe('1.0.11');
    const gradle = read('android/app/build.gradle');
    expect(gradle).toContain('versionCode 12');
    expect(gradle).toContain('versionName "1.0.11"');
    expect(read('.github/workflows/zh-tw-build.yml')).toContain('ARM64-v1.0.11');
    expect(read('CHANGELOG.md')).toContain('## v1.0.11');
  });

  it('封面視界內建指紋與打包程式一致，舊儲存會刷新', () => {
    const code = read('src/services/plugins/builtin/melune-folia.js');
    const sha = createHash('sha256').update(code, 'utf8').digest('hex');
    const builtin = read('src/services/plugins/builtin/builtinPlugins.ts');
    expect(builtin).toContain(`sha256: '${sha}'`);
    expect(builtin).toContain('existing.sourceUrl === builtinPluginSourceUrl(manifest.id)');
    expect(builtin).toContain('existing.code = CODE[manifest.id]');
  });

  it('平板分欄不透出整張封面背景', () => {
    const np = read('src/components/NowPlayingSheet.vue');
    expect(np).toContain("!renderedLandscape && !isTabletLandscapeSplit");
    expect(np).toContain('background: rgba(16, 16, 22, 0.52)');
  });

  it('專輯頁平板橫屏模糊延伸加置中', () => {
    const album = read('src/views/AlbumDetailView.vue');
    expect(album).toContain('album-motion-poster-ext');
    expect(album).toContain('@media (orientation: landscape) and (min-width: 768px)');
  });

  it('本地音樂定位到當前播放歌曲捲動高亮', () => {
    const local = read('src/views/LocalMusicView.vue');
    expect(local).toContain('data-local-locate-btn');
    expect(local).toContain('locateCurrentSong');
    expect(local).toContain("scrollIntoView({ behavior: 'smooth', block: 'center' })");
    expect(local).toContain('local-locate-flash');
    expect(local).toContain('data-local-song-id');
  });

  it('本地音樂 Salt 式掃描設定', () => {
    const local = read('src/views/LocalMusicView.vue');
    expect(local).toContain('data-local-scan-settings');
    expect(local).toContain('Android 媒體庫');
    expect(local).toContain('自訂資料夾');
    expect(local).toContain('minDurationSec: skipUnder60.value ? 60 : 0');
    expect(local).toContain('excludeFolders: blockedFolders.value');
    expect(local).toContain("mediaLibrary: sourceMode.value !== 'custom'");
    expect(read('src/native/echoSystem.ts')).toContain('mediaLibrary?: boolean');
    expect(read('android/app/src/main/java/com/xhd2005/puretone/plugins/EchoSystemPlugin.kt'))
      .toContain('if (mediaGranted && mediaLibrary)');
  });

  it('平板側欄本地音樂直達曲庫頁不開個人中心', () => {
    const shell = read('src/layouts/AppShell.vue');
    expect(shell).toContain("void router.push('/local-music')");
    expect(shell).not.toContain("openAccountSheet('plugins')");
  });

  it('本地音樂不自動掃描', () => {
    const local = read('src/views/LocalMusicView.vue');
    expect(local).toContain('不自動掃描');
    expect(local).not.toContain('void scan(false);\n  }\n});');
  });

  it('本地音樂虛擬捲動無載入更多', () => {
    const local = read('src/views/LocalMusicView.vue');
    expect(local).toContain('virtualSongs');
    expect(local).toContain('virtualPadTop');
    expect(local).not.toContain('載入更多');
  });

  it('平板橫屏動態封面靜幀退場', () => {
    const np = read('src/components/NowPlayingSheet.vue');
    expect(np).toContain('tabletMotionReady');
    expect(np).toContain('data-tablet-motion-cover');
    expect(np).toContain('.np-tablet-poster.is-video-ready { opacity: 0; }');
  });

  it('BUFFERING 不無限重試、診斷按鈕不重疊', () => {
    const kt = read('android/app/src/main/java/com/xhd2005/puretone/plugins/MotionCover.kt');
    expect(kt).toContain('LOAD_MAX_RETRIES = 2');
    expect(kt).toContain('if (bufferedMs > 0L) return LoadAction.WAIT');
    const np = read('src/components/NowPlayingSheet.vue');
    // 關閉鈕在診斷頂列右端（space-between），不再 float／單獨 sticky 重疊
    expect(np).toContain('.np-motion-diag-head');
    expect(np).toContain('justify-content: space-between');
    expect(np).not.toContain('float: right;\n  margin: 8px 8px 0 0;');
  });

  it('滿屏歌詞雙指放大縮小字體', () => {
    const krc = read('src/components/KrcLyricsView.vue');
    expect(krc).toContain('touchDistance');
    expect(krc).toContain('settings.setLyricFontSizePx(next)');
    expect(krc).toContain('data-lyric-pinch-indicator');
  });

  it('3D 面板歌手英文名', () => {
    const folia = read('src/components/FoliaCanvasMosaicStage.vue');
    expect(folia).toContain('player.currentDisplayArtist');
    expect(folia).toContain('formatArtistDisplayName');
  });

  it('3D 封面牆中央面板不用模糊封面', () => {
    const folia = read('src/components/FoliaCanvasMosaicStage.vue');
    expect(folia).not.toContain('ctx.drawImage(heroBlurCanvas');
    expect(folia).toContain('中央面板改深色玻璃漸層');
  });
});
