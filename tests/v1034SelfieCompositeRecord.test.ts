import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
const read = (p: string) => readFileSync(p, 'utf8');
describe('1.0.34 錄製合成封面歌詞背景＋拖歌詞跳句＋錄完停播', () => {
  const s = read('src/components/SelfieSingOverlay.vue');
  it('版號已升至 1.0.36 / versionCode 39（1.0.34 合成錄製保留）', () => {
    expect(JSON.parse(read('package.json')).version).toBe('1.0.38');
    expect(read('android/app/build.gradle')).toContain('versionName "1.0.38"');
    expect(read('android/app/build.gradle')).toContain('versionCode 39');
  });
  it('錄 canvas 合成幀＋麥克風，不再只錄相機原始串流', () => {
    expect(s).toContain('drawCompositeFrame(canvas)');
    expect(s).toContain('canvas.captureStream(30).getVideoTracks()');
    expect(s).toContain('...stream.getAudioTracks()');
    expect(s).toContain('new MediaRecorder(recordStream');
    const startFn = s.slice(s.indexOf('async function startRecording'), s.indexOf('function stopRecording'));
    expect(startFn).not.toContain('new MediaRecorder(stream,');
  });
  it('合成幀含相機背景/封面/歌名/歌手/逐字歌詞', () => {
    expect(s).toContain('ctx.drawImage(video, sx, sy, sw, sh, 0, 0, w, h)');
    expect(s).toContain('ctx.drawImage(coverImage, left, headerTop, coverSize, coverSize)');
    expect(s).toContain('player.currentDisplayTitle');
    expect(s).toContain('player.currentDisplayArtist');
    expect(s).toContain("word.sung ? '#ffd60a'");
    expect(s).toContain("img.crossOrigin = 'anonymous'");
  });
  it('錄完預覽不疊 DOM 封面、影片不鏡像翻字', () => {
    expect(s).toContain('v-if="!recordedUrl" class="selfie-sing-song"');
    expect(s).toContain('selfie-sing-recorded-video');
    expect(s).toContain('.selfie-sing-recorded-video { transform: none; }');
  });
  it('錄製中拖動歌詞跳句繼續錄、輕點跳句', () => {
    expect(s).toContain('@pointerdown="onLyricsPointerDown"');
    expect(s).toContain('dragTargetIndex');
    expect(s).toContain('player.seek(line.startMs, { autoResume: true })');
    expect(s).toContain('放開跳到這句，繼續錄');
    expect(s).toContain('data-lyric-index');
    // 跳句不清錄製狀態
    const seekFn = s.slice(s.indexOf('function seekToLyricLine'), s.indexOf('function onLyricsPointerDown'));
    expect(seekFn).not.toContain('stopRecording');
  });
  it('美顏焦距啟動後常駐，開始錄歌才隱藏', () => {
    expect(s).toContain('美顏/焦距啟動後常駐不消失，開始錄歌才自動隱藏');
    expect(s).toContain('if (recording.value) controlsTimer = setTimeout');
    expect(s).toContain('hideControlsForRecording(); // 開始錄歌才自動隱藏美顏/焦距');
    expect(s).toContain('未錄製不因點畫面消失');
    expect(s).not.toContain('選好焦距後自動隱藏');
  });
  it('錄完歌曲停止不繼續播，拍下一個才續播', () => {
    expect(s).toContain('if (wasRecording && player.isPlaying) void player.togglePlay(false)');
    expect(s).toContain('拍下一個是新一段，歌曲續播');
  });
});
