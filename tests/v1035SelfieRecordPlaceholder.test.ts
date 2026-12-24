import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
const read = (p: string) => readFileSync(p, 'utf8');
describe('1.0.36 錄製佔位圖修復', () => {
  const s = read('src/components/SelfieSingOverlay.vue');
  it('版號 1.0.36 / versionCode 40', () => {
    expect(JSON.parse(read('package.json')).version).toBe('1.0.39');
    expect(read('android/app/build.gradle')).toContain('versionName "1.0.39"');
    expect(read('android/app/build.gradle')).toContain('versionCode 40');
  });
  it('mime 存獨立變數，onstop 用它標 blob，recorder 在 onstop 內才清', () => {
    expect(s).toContain('let recordMimeType =');
    expect(s).toContain('recordMimeType = recorder.mimeType || recordMime');
    expect(s).toContain("new Blob(myChunks, { type: recordMimeType || 'video/webm' })");
    expect(s).not.toContain("recorder?.mimeType || 'video/webm'");
    const stopFn = s.slice(s.indexOf('function stopRecording'), s.indexOf('function toggleRecording'));
    expect(stopFn).not.toContain('recorder = null');
    const onstop = s.slice(s.indexOf('recorder.onstop'), s.indexOf('recorder.start(250)'));
    expect(onstop).toContain('recorder = null');
  });
  it('合成 canvas 掛 DOM 透明不擋觸控，逐幀 requestFrame', () => {
    expect(s).toContain('mountHiddenCanvas(canvas)');
    expect(s).toContain('opacity:0;pointer-events:none');
    expect(s).toContain('document.body.appendChild(canvas)');
    expect(s).toContain('requestFrame?.()');
    expect(s).toContain('unmountCompositeCanvas()');
  });
  it('roundRect fallback，合成迴圈 try/finally 不被單幀錯誤殺死', () => {
    expect(s).toContain("typeof ctx.roundRect === 'function'");
    expect(s).toContain('else ctx.rect(left, headerTop, coverSize, coverSize)');
    const loop = s.slice(s.indexOf('function startCompositeLoop'), s.indexOf('function mountHiddenCanvas'));
    expect(loop).toContain('try {');
    expect(loop).toContain('} finally {');
    expect(loop).toContain('compositeRaf = requestAnimationFrame(loop)');
  });
  it('錄完像素自驗，失敗明確報錯', () => {
    expect(s).toContain('async function verifyRecordedBlob');
    expect(s).toContain('getImageData(0, 0, c.width, c.height)');
    expect(s).toContain('colors.size >= 12');
    expect(s).toContain('這段錄製畫面驗證失敗');
    expect(s).toContain('data-selfie-recorded-error');
  });
});
