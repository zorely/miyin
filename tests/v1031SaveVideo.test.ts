import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
const read = (p: string) => readFileSync(p, 'utf8');

describe('1.0.32 錄播保存影片修復', () => {
  it('版號 1.0.32 / 32', () => {
    expect(JSON.parse(read('package.json')).version).toBe('1.0.38');
    const g = read('android/app/build.gradle');
    expect(g).toContain('versionCode 39');
    expect(g).toContain('versionName "1.0.38"');
  });
  it('mime 正規化去掉 codecs 參數（MediaStore 拒 insert 根因）', () => {
    const ts = read('src/native/echoSystem.ts');
    expect(ts).toContain("split(';')[0]");
    const kt = read('android/app/src/main/java/com/xhd2005/puretone/plugins/EchoSystemPlugin.kt');
    expect(kt).toContain('fun normalizeVideoMime');
    expect(kt).toContain('fun saveVideoAbort');
  });
  it('bytes 核實通過不因 IS_PENDING update 回 0 刪檔', () => {
    const kt = read('android/app/src/main/java/com/xhd2005/puretone/plugins/EchoSystemPlugin.kt');
    expect(kt).not.toContain('saved = context.contentResolver.update(session.uri, values, null, null) > 0');
    expect(kt).toContain('已保存到相簿（Movies/Mein）');
  });
  it('重編碼逾時保護、錄製優先 mp4、保存回饋帶 message', () => {
    const s = read('src/components/SelfieSingOverlay.vue');
    expect(s).toContain('process timeout');
    expect(s).toContain("['video/mp4', 'video/webm']");
    expect(s).toContain('result.message');
  });
  it('歌詞頁規格無背景文字、專輯頁頂部上移藥丸縮小', () => {
    const np = read('src/components/NowPlayingSheet.vue');
    expect(np).toContain('歌詞頁規格不要膠囊');
    const album = read('src/views/AlbumDetailView.vue');
    expect(album).toContain('album-top-bar');
    expect(album).toContain('height: 36px');
  });
});
