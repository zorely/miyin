<script setup lang="ts">
import { computed, nextTick, onUnmounted, ref, watch } from 'vue';
import { echoSystem } from '@/native/echoSystem';
import { usePlayerStore } from '@/stores/player';

// 1.0.17 自拍即唱：全屏前鏡頭、歌詞疊在下方、歌詞下方紅色錄製鈕。
// 錄製用 MediaRecorder（鏡頭＋麥克風），停止後可預覽／儲存影片。
const props = defineProps<{ open: boolean }>();
const emit = defineEmits<{ close: [] }>();
const player = usePlayerStore();

const videoRef = ref<HTMLVideoElement | null>(null);
const errorText = ref('');
const recording = ref(false);
const recordedUrl = ref('');
const elapsedSec = ref(0);
const hasStream = ref(false);
const requesting = ref(false);
// 1.0.27 默認 1080P 錄製，不再選畫質、畫面上不標示。
const QUALITY_PRESET = { width: 1920, height: 1080, bitrate: 10_000_000 };
const zoom = ref(1);
const nativeZoomSupported = ref(false);
const savedOnce = ref(false);
// 1.0.26 Apple Sing 式自拍錄歌：最多 1 分鐘、錄完音效/剪輯/咪高風音量後保存
const MAX_RECORD_SEC = 60;
type SingEffect = 'none' | 'ambience' | 'reverb' | 'echo' | 'distortion';
const SING_EFFECTS: { id: SingEffect; label: string }[] = [
  { id: 'none', label: '無' }, { id: 'ambience', label: '氛圍' },
  { id: 'reverb', label: '殘響' }, { id: 'echo', label: '回音' },
  { id: 'distortion', label: '破音' },
];
const singEffect = ref<SingEffect>('none');
const micVolume = ref(100);
const trimStartSec = ref(0);
const trimEndSec = ref(0);
const recordedDurationSec = ref(0);
const processing = ref(false);
const vocalPct = computed(() => player.karaokeVocalPct);
const vocalOpen = ref(false);
// 1.0.34 美顏/焦距啟動後常駐不消失，開始錄歌才自動隱藏；
// 錄製中點畫面叫出控制，2.5 秒後再隱藏。右上叉叉同進同出。
const controlsVisible = ref(true);
let controlsTimer: ReturnType<typeof setTimeout> | null = null;
function showControls() {
  controlsVisible.value = true;
  if (controlsTimer) clearTimeout(controlsTimer);
  if (recording.value) controlsTimer = setTimeout(() => { controlsVisible.value = false; }, 2500);
}
function hideControlsForRecording() {
  if (controlsTimer) clearTimeout(controlsTimer);
  controlsVisible.value = false;
}
function onStageTap() {
  if (!recording.value) { showControls(); return; } // 未錄製不因點畫面消失
  if (controlsVisible.value) hideControlsForRecording();
  else showControls();
}
let recordedBlob: Blob | null = null;
let stream: MediaStream | null = null;
let recorder: MediaRecorder | null = null;
let chunks: Blob[] = [];
// 1.0.35 佔位圖根因一：stopRecording 在 onstop（非同步）前就把
// recorder 清成 null，onstop 讀 recorder?.mimeType 拿到 null，
// MP4 位元組被標成 video/webm，WebView 預覽解不出畫面只剩佔位圖。
// 改：mime 存獨立變數，onstop 用它標 blob，recorder 在 onstop 內才清。
let recordMimeType = '';
let compositeCanvas: HTMLCanvasElement | null = null;
let compositeTrack: MediaStreamTrack | null = null;
let timer: ReturnType<typeof setInterval> | null = null;

// 1.0.29 錄播歌詞卡頓根因：舊版吃原生 250ms 採樣的 currentTimeMs
// 且無插值，逐字變色整段落後；每次 tick 還重建三行逐字陣列全量重渲染，
// 與 1080P 相機預覽搶 GPU。改：rAF 插值時間（getInterpolatedTimeMs）
// 只在歌詞時鐘變化時更新、二分找當前行、逐字只算當前行。
const nowMs = ref(0);
let lyricRaf = 0;
function lyricClockLoop() {
  const next = player.getInterpolatedTimeMs();
  if (Math.abs(next - nowMs.value) >= 40) nowMs.value = next;
  lyricRaf = requestAnimationFrame(lyricClockLoop);
}
const activeLyricIndex = computed(() => {
  const lines = player.lyrics.lines;
  const now = nowMs.value;
  let lo = 0; let hi = lines.length - 1; let idx = -1;
  while (lo <= hi) { const mid = (lo + hi) >> 1; if (lines[mid].startMs <= now) { idx = mid; lo = mid + 1; } else hi = mid - 1; }
  return idx;
});
// 1.0.34 錄製中拖動歌詞跳句：拖動時顯示目標句前後共五行，
// 放開 seek 到該句繼續錄（不停止錄製）；輕點某句直接跳。
const dragTargetIndex = ref<number | null>(null);
let lyricDrag: { pointerId: number; startY: number; startIndex: number; moved: boolean } | null = null;
const LYRIC_DRAG_STEP_PX = 40;
function seekToLyricLine(index: number) {
  const line = player.lyrics.lines[index];
  if (!line) return;
  nowMs.value = line.startMs;
  void player.seek(line.startMs, { autoResume: true });
}
function onLyricsPointerDown(event: PointerEvent) {
  const lines = player.lyrics.lines;
  if (!lines.length) return;
  event.stopPropagation();
  const startIndex = Math.max(0, activeLyricIndex.value);
  lyricDrag = { pointerId: event.pointerId, startY: event.clientY, startIndex, moved: false };
  (event.currentTarget as HTMLElement).setPointerCapture?.(event.pointerId);
}
function onLyricsPointerMove(event: PointerEvent) {
  if (!lyricDrag || event.pointerId !== lyricDrag.pointerId) return;
  const dy = lyricDrag.startY - event.clientY; // 上拖看後面的句子
  if (Math.abs(dy) > 6) lyricDrag.moved = true;
  if (!lyricDrag.moved) return;
  const lines = player.lyrics.lines;
  const target = lyricDrag.startIndex + Math.round(dy / LYRIC_DRAG_STEP_PX);
  dragTargetIndex.value = Math.max(0, Math.min(lines.length - 1, target));
}
function onLyricsPointerUp(event: PointerEvent) {
  if (!lyricDrag || event.pointerId !== lyricDrag.pointerId) return;
  event.stopPropagation();
  const wasDrag = lyricDrag.moved;
  const target = dragTargetIndex.value;
  lyricDrag = null;
  dragTargetIndex.value = null;
  if (wasDrag && target !== null) { seekToLyricLine(target); return; }
  // 輕點某句：跳到那句
  const el = (event.target as HTMLElement).closest?.('[data-lyric-index]') as HTMLElement | null;
  const index = el ? Number(el.dataset.lyricIndex) : NaN;
  if (Number.isFinite(index)) seekToLyricLine(index);
}
const visibleLyrics = computed(() => {
  const lines = player.lyrics.lines;
  const dragging = dragTargetIndex.value !== null;
  const idx = dragging ? dragTargetIndex.value! : activeLyricIndex.value;
  const now = nowMs.value;
  return (dragging ? [idx - 2, idx - 1, idx, idx + 1, idx + 2] : [idx - 1, idx, idx + 1])
    .filter((i) => i >= 0 && i < lines.length)
    .map((i) => {
      const line = lines[i];
      // 1.0.27 錄播逐字歌詞變色：有逐字時間用逐字，否則依行時長均分到字
      let words = i === idx && line.words?.length ? line.words : null;
      if (!words && i === idx && line.text) {
        const end = line.endMs > line.startMs ? line.endMs : (lines[i + 1]?.startMs || line.startMs + 3000);
        const chars = Array.from(line.text);
        const each = Math.max(60, (end - line.startMs) / Math.max(1, chars.length));
        words = chars.map((text, k) => ({ text, startMs: line.startMs + k * each, durationMs: each }));
      }
      return {
        i, text: line.text, translation: line.translation || '', active: i === idx,
        words: (words || []).map((w) => ({
          text: w.text,
          sung: !dragging && now >= w.startMs + (w.durationMs || 0),
          current: !dragging && now >= w.startMs && now < w.startMs + (w.durationMs || 0),
        })),
      };
    });
});
// 1.0.29 美顏自由調整 0-100，預覽即時套用（亮度/柔膚近似）
const beauty = ref(30);
const beautyFilter = computed(() => `brightness(${1 + beauty.value / 500}) saturate(${1 + beauty.value / 400}) contrast(${1 - beauty.value / 800})`);
const elapsedLabel = computed(() => {
  const m = Math.floor(elapsedSec.value / 60);
  const s = elapsedSec.value % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
});

let retriedBasicConstraints = false;
async function startCamera() {
  if (requesting.value || stream) return;
  requesting.value = true;
  errorText.value = '';
  // 1.0.24 先通知原生自拍中（忽略 focus loss 暫停），歌曲不中斷；
  // 若進來前已被暫停且原本在播，開鏡後自動續播，歌詞繼續走。
  const wasPlaying = player.isPlaying;
  await echoSystem.setSelfieSingActive(true);
  try {
    // 1.0.18 自拍權限根因：舊版直接 getUserMedia，Capacitor 申請的
    // MODIFY_AUDIO_SETTINGS 未宣告於 manifest，整批被拒、永遠開不了。
    // 先走原生申請相機＋麥克風，授權後再進 WebView。
    const granted = await echoSystem.requestSelfieSingPermission();
    if (!granted) {
      errorText.value = '無法開啟前鏡頭，請允許相機與麥克風權限';
      return;
    }
    const preset = QUALITY_PRESET;
    // 1.0.24 自拍黑屏根因之一：直式前鏡頭卻要求橫式 1920x1080，
    // 部分裝置回黑幀。改直式約束（寬高互換）。
    const videoConstraints: MediaTrackConstraints = {
      facingMode: 'user',
      width: { ideal: preset.height },
      height: { ideal: preset.width },
      frameRate: { ideal: 30 },
    };
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        video: videoConstraints,
        // 關閉通話式處理，避免切到 MODE_IN_COMMUNICATION 把歌曲壓掉/暫停
        audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
      });
    } catch {
      // 麥克風被拒時退到只錄影像，不整頁失敗。
      stream = await navigator.mediaDevices.getUserMedia({
        video: videoConstraints,
        audio: false,
      });
      errorText.value = '麥克風未允許，只錄影像';
    }
    hasStream.value = true;
    detectNativeZoom();
    await applyZoom();
    await nextTick();
    if (videoRef.value) {
      videoRef.value.srcObject = stream;
      await videoRef.value.play().catch(() => undefined);
    }
    if (wasPlaying && !player.isPlaying) void player.togglePlay(true);
    // 黑屏自救：1.5 秒後仍無畫面（videoWidth=0），用最基本約束重開一次
    setTimeout(() => {
      if (!props.open || recordedUrl.value) return;
      if (videoRef.value && videoRef.value.videoWidth === 0 && !retriedBasicConstraints) {
        retriedBasicConstraints = true;
        stream?.getTracks().forEach((track) => track.stop());
        stream = null;
        hasStream.value = false;
        void (async () => {
          try {
            stream = await navigator.mediaDevices.getUserMedia({
              video: { facingMode: 'user' },
              audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
            });
          } catch {
            stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user' }, audio: false }).catch(() => null);
          }
          if (!stream) { errorText.value = '無法開啟前鏡頭，請允許相機與麥克風權限'; return; }
          hasStream.value = true;
          await nextTick();
          if (videoRef.value) {
            videoRef.value.srcObject = stream;
            await videoRef.value.play().catch(() => undefined);
          }
        })();
      }
    }, 1500);
  } catch {
    hasStream.value = false;
    errorText.value = '無法開啟前鏡頭，請允許相機與麥克風權限';
  } finally {
    requesting.value = false;
  }
}
function stopCamera() {
  void echoSystem.setSelfieSingActive(false);
  if (recording.value) stopRecording();
  stream?.getTracks().forEach((track) => track.stop());
  stream = null;
  hasStream.value = false;
  if (videoRef.value) videoRef.value.srcObject = null;
}
function detectNativeZoom() {
  const track = stream?.getVideoTracks()[0];
  const caps = (track?.getCapabilities?.() ?? {}) as { zoom?: { min: number; max: number } };
  nativeZoomSupported.value = Boolean(caps.zoom);
}
async function applyZoom() {
  const track = stream?.getVideoTracks()[0];
  if (track && nativeZoomSupported.value) {
    try {
      await track.applyConstraints({ advanced: [{ zoom: zoom.value } as MediaTrackConstraintSet] });
      return;
    } catch { /* fall through to digital preview zoom */ }
  }
  // 無原生變焦：預覽數位放大（錄製檔不含數位變焦，已在介面標示）
}
function onZoomInput(event: Event) {
  zoom.value = Number((event.target as HTMLInputElement).value);
  void applyZoom();
  showControls(); // 1.0.34 調焦距不隱藏，開始錄歌才隱藏
}
const saving = ref(false);
function makeImpulse(ctx: AudioContext, seconds: number, decay: number) {
  const len = Math.floor(ctx.sampleRate * seconds);
  const buf = ctx.createBuffer(2, len, ctx.sampleRate);
  for (let ch = 0; ch < 2; ch += 1) {
    const d = buf.getChannelData(ch);
    for (let i = 0; i < len; i += 1) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, decay);
  }
  return buf;
}
// 保存時真的套音效＋剪輯＋咪高風音量重編（canvas+WebAudio），不是只改介面。
// 1.0.34 封面歌詞已合成進錄製幀，重編逐幀 drawImage 會原樣保留。
async function processRecording(): Promise<Blob> {
  if (!recordedBlob) throw new Error('no blob');
  const needProcess = singEffect.value !== 'none' || micVolume.value !== 100
    || trimStartSec.value > 0.05
    || (trimEndSec.value > 0 && trimEndSec.value < recordedDurationSec.value - 0.05);
  if (!needProcess) return recordedBlob;
  const url = URL.createObjectURL(recordedBlob);
  const video = document.createElement('video');
  video.src = url; video.playsInline = true; video.crossOrigin = 'anonymous';
  await new Promise<void>((res, rej) => { video.onloadedmetadata = () => res(); video.onerror = () => rej(new Error('load')); });
  const dur = Number.isFinite(video.duration) ? video.duration : recordedDurationSec.value;
  const start = Math.max(0, Math.min(trimStartSec.value, dur - 0.1));
  const end = trimEndSec.value > start ? Math.min(trimEndSec.value, dur) : dur;
  const canvas = document.createElement('canvas');
  canvas.width = video.videoWidth || 720; canvas.height = video.videoHeight || 1280;
  mountHiddenCanvas(canvas); // 同 1.0.35：未掛 DOM 的 canvas 可能不產幀
  const cctx = canvas.getContext('2d'); if (!cctx) throw new Error('canvas');
  const actx = new AudioContext();
  const src = actx.createMediaElementSource(video);
  const gain = actx.createGain(); gain.gain.value = micVolume.value / 100;
  const dest = actx.createMediaStreamDestination();
  src.connect(gain);
  if (singEffect.value === 'reverb' || singEffect.value === 'ambience') {
    const conv = actx.createConvolver();
    conv.buffer = makeImpulse(actx, singEffect.value === 'reverb' ? 2.4 : 1.4, 2.2);
    const wet = actx.createGain(); wet.gain.value = singEffect.value === 'reverb' ? 0.55 : 0.3;
    gain.connect(dest); gain.connect(conv); conv.connect(wet); wet.connect(dest);
  } else if (singEffect.value === 'echo') {
    const delay = actx.createDelay(1); delay.delayTime.value = 0.28;
    const fb = actx.createGain(); fb.gain.value = 0.35;
    const wet = actx.createGain(); wet.gain.value = 0.4;
    gain.connect(dest); gain.connect(delay); delay.connect(fb); fb.connect(delay);
    delay.connect(wet); wet.connect(dest);
  } else if (singEffect.value === 'distortion') {
    const shaper = actx.createWaveShaper();
    const curve = new Float32Array(512);
    for (let i = 0; i < 512; i += 1) { const x = (i / 256) - 1; curve[i] = Math.tanh(3 * x); }
    shaper.curve = curve; gain.connect(shaper); shaper.connect(dest);
  } else gain.connect(dest);
  const stream = new MediaStream([...canvas.captureStream(30).getVideoTracks(), ...dest.stream.getAudioTracks()]);
  const mime = MediaRecorder.isTypeSupported('video/mp4') ? 'video/mp4' : 'video/webm';
  const rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: QUALITY_PRESET.bitrate });
  const out: Blob[] = [];
  rec.ondataavailable = (e) => { if (e.data.size) out.push(e.data); };
  const done = new Promise<Blob>((res) => { rec.onstop = () => res(new Blob(out, { type: mime })); });
  video.currentTime = start;
  await new Promise<void>((res) => { video.onseeked = () => res(); setTimeout(res, 800); });
  rec.start(250);
  await video.play();
  // 1.0.31：重編碼是即時播放錄製，影片卡住/不前進時舊版永遠
  // 停在「處理音效中」像無法保存。加逾時與停滯偵測，逾時丟出
  // 由 saveRecording 改存原片，不無限等。
  await new Promise<void>((res, rej) => {
    const deadline = Date.now() + (end - start) * 1000 + 15000;
    let lastTime = -1; let lastAdvance = Date.now();
    const draw = () => {
      cctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      if (video.currentTime >= end || video.ended) { res(); return; }
      if (video.currentTime > lastTime + 0.05) { lastTime = video.currentTime; lastAdvance = Date.now(); }
      if (Date.now() > deadline || Date.now() - lastAdvance > 8000) { rej(new Error('process timeout')); return; }
      requestAnimationFrame(draw);
    };
    draw();
  });
  video.pause(); rec.stop();
  const blob = await done;
  canvas.remove();
  await actx.close().catch(() => undefined);
  URL.revokeObjectURL(url);
  if (!blob.size) throw new Error('empty');
  return blob;
}
async function saveRecording() {
  if (!recordedBlob || saving.value || processing.value) return;
  saving.value = true;
  errorText.value = '';
  try {
    processing.value = true;
    let blob = recordedBlob;
    try { blob = await processRecording(); }
    catch { errorText.value = '音效處理失敗，已保存原片'; blob = recordedBlob; }
    processing.value = false;
    const ext = blob.type.split(';')[0].includes('mp4') ? 'mp4' : 'webm';
    const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
    const result = await echoSystem.saveVideoToGallery(blob, `mein-selfie-sing-${stamp}.${ext}`);
    if (result.saved) { savedOnce.value = true; errorText.value = result.message || '已保存到相簿'; }
    else errorText.value = result.message || '保存失敗，請再試一次';
  } catch {
    errorText.value = '保存失敗，請再試一次';
  } finally {
    saving.value = false; processing.value = false;
  }
}
function onVocalInput(event: Event) {
  // 1.0.27 與伴奏合併：滑到底伴奏、滑到頂原唱（共用狀態）
  player.setKaraokeVocalPct(Number((event.target as HTMLInputElement).value));
}
async function shootNext() {
  // 拍下一個：清掉上一段預覽，回到前鏡頭待錄（串流還活著就直接接回）
  if (recordedUrl.value) URL.revokeObjectURL(recordedUrl.value);
  recordedUrl.value = '';
  recordedBlob = null;
  savedOnce.value = false;
  elapsedSec.value = 0; recordedDurationSec.value = 0; trimStartSec.value = 0; trimEndSec.value = 0; singEffect.value = 'none'; micVolume.value = 100;
  errorText.value = '';
  // 拍下一個是新一段，歌曲續播；錄完那段的停播只管預覽編輯期間
  if (!player.isPlaying) void player.togglePlay(true);
  showControls(); // 回到待錄，美顏/焦距常駐
  // 串流軌道若已結束（錄製後被系統回收），重開鏡頭，否則接回黑畫面像沒反應
  if (!stream || stream.getVideoTracks().every((t) => t.readyState === 'ended')) {
    stream = null;
    hasStream.value = false;
    await startCamera();
    return;
  }
  await nextTick();
  if (videoRef.value) {
    videoRef.value.srcObject = stream;
    await videoRef.value.play().catch(() => undefined);
  }
}

// 1.0.34 合成錄製根因：舊版 MediaRecorder 直接錄相機原始串流，
// 封面/歌名/歌手/歌詞只是 DOM 疊加、黃色背景是預覽畫面，都沒進影片，
// 錄完預覽只剩 DOM 的封面歌名歌手＋灰黑原始幀。改：canvas 每幀合成
// 相機背景（鏡像/美顏/數位焦距同預覽）＋封面＋歌名歌手＋逐字歌詞，
// 錄 canvas.captureStream＋麥克風音軌，看到什麼錄到什麼。
let compositeRaf = 0;
let coverImage: HTMLImageElement | null = null;
async function loadCoverImage(url: string) {
  coverImage = null;
  if (!url) return;
  await new Promise<void>((resolve) => {
    const img = new Image();
    // 跨域封面必須 CORS 載入，否則 canvas 被污染 captureStream 會黑/丟錯；
    // 載不到就用佔位圖，不拖垮整段錄製。
    if (!/^(data:|blob:)/.test(url)) img.crossOrigin = 'anonymous';
    const timer = setTimeout(resolve, 1000);
    img.onload = () => { coverImage = img; clearTimeout(timer); resolve(); };
    img.onerror = () => { clearTimeout(timer); resolve(); };
    img.src = url;
  });
}
function drawWrappedText(
  ctx: CanvasRenderingContext2D,
  parts: { text: string; color: string }[],
  x: number, y: number, maxWidth: number, lineHeight: number,
): number {
  let cx = x; let cy = y;
  for (const part of parts) {
    ctx.fillStyle = part.color;
    for (const ch of Array.from(part.text)) {
      const w = ctx.measureText(ch).width;
      if (cx > x && cx + w > x + maxWidth) { cx = x; cy += lineHeight; }
      ctx.fillText(ch, cx, cy);
      cx += w;
    }
  }
  return cy + lineHeight;
}
function ellipsize(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string {
  if (ctx.measureText(text).width <= maxWidth) return text;
  let out = text;
  while (out && ctx.measureText(`${out}…`).width > maxWidth) out = out.slice(0, -1);
  return `${out}…`;
}
function drawCompositeFrame(canvas: HTMLCanvasElement) {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const w = canvas.width; const h = canvas.height;
  const u = w / 440; // 以預覽 CSS 寬約 440 為基準等比縮放
  // 背景：相機幀未就緒時先鋪深色漸層，不出灰黑空幀
  const bg = ctx.createLinearGradient(0, 0, 0, h);
  bg.addColorStop(0, '#23262b'); bg.addColorStop(1, '#101114');
  ctx.fillStyle = bg; ctx.fillRect(0, 0, w, h);
  const video = videoRef.value;
  if (video && video.readyState >= 2 && video.videoWidth > 0) {
    // object-fit: cover 裁切＋鏡像＋美顏＋數位焦距，與預覽一致
    const aspect = w / h;
    let sw = video.videoWidth; let sh = video.videoHeight;
    if (sw / sh > aspect) sw = sh * aspect; else sh = sw / aspect;
    if (!nativeZoomSupported.value && zoom.value > 1) { sw /= zoom.value; sh /= zoom.value; }
    const sx = (video.videoWidth - sw) / 2; const sy = (video.videoHeight - sh) / 2;
    ctx.save();
    ctx.translate(w, 0); ctx.scale(-1, 1);
    try { ctx.filter = beautyFilter.value; } catch { /* 舊 WebView 無 filter 就原圖 */ }
    ctx.drawImage(video, sx, sy, sw, sh, 0, 0, w, h);
    ctx.restore();
  }
  // 底部漸層壓暗，歌詞在亮背景上也可讀（同預覽）
  const shade = ctx.createLinearGradient(0, h * 0.55, 0, h);
  shade.addColorStop(0, 'rgba(0,0,0,0)'); shade.addColorStop(1, 'rgba(0,0,0,0.45)');
  ctx.fillStyle = shade; ctx.fillRect(0, h * 0.55, w, h * 0.45);
  ctx.textBaseline = 'top';
  ctx.shadowColor = 'rgba(0,0,0,0.7)'; ctx.shadowBlur = 8 * u; ctx.shadowOffsetY = u;
  // 封面＋歌名＋歌手（位置同預覽：左 20、top 38%）
  const left = 20 * u; const headerTop = h * 0.38; const coverSize = 64 * u;
  ctx.save();
  ctx.beginPath();
  // 1.0.35 根因三：舊 WebView 無 ctx.roundRect，每幀丟錯且 rAF 不再
  // 排程，合成迴圈第一幀就停。不支援就退回 rect。
  if (typeof ctx.roundRect === 'function') ctx.roundRect(left, headerTop, coverSize, coverSize, 8 * u);
  else ctx.rect(left, headerTop, coverSize, coverSize);
  ctx.clip();
  if (coverImage) ctx.drawImage(coverImage, left, headerTop, coverSize, coverSize);
  else {
    const g = ctx.createLinearGradient(left, headerTop, left + coverSize, headerTop + coverSize);
    g.addColorStop(0, '#5b4a8a'); g.addColorStop(1, '#2a2438');
    ctx.fillStyle = g; ctx.fillRect(left, headerTop, coverSize, coverSize);
    ctx.fillStyle = 'rgba(255,255,255,0.85)';
    ctx.font = `${28 * u}px system-ui, sans-serif`;
    ctx.fillText('♪', left + coverSize * 0.36, headerTop + coverSize * 0.3);
  }
  ctx.restore();
  const textX = left + coverSize + 10 * u;
  const textMax = w - textX - 20 * u;
  ctx.fillStyle = '#fff';
  ctx.font = `700 ${17 * u}px system-ui, sans-serif`;
  ctx.fillText(ellipsize(ctx, player.currentDisplayTitle || '', textMax), textX, headerTop + 8 * u);
  ctx.fillStyle = 'rgba(255,255,255,0.85)';
  ctx.font = `400 ${14 * u}px system-ui, sans-serif`;
  ctx.fillText(ellipsize(ctx, player.currentDisplayArtist || '', textMax), textX, headerTop + 34 * u);
  // 歌詞：上一句/當前逐字變色/下一句＋翻譯（拖動跳句時五行同預覽）
  let y = headerTop + 92 * u;
  const lyricMax = w - left - 96 * u;
  const lines = visibleLyrics.value;
  if (!lines.length && player.currentDisplayTitle) {
    ctx.font = `800 ${24 * u}px system-ui, sans-serif`;
    y = drawWrappedText(ctx, [{ text: player.currentDisplayTitle, color: '#fff' }], left, y, lyricMax, 32 * u);
  }
  for (const line of lines) {
    const size = (line.active ? 24 : 19) * u;
    ctx.font = `${line.active ? 800 : 600} ${size}px system-ui, sans-serif`;
    const parts = line.active && line.words.length
      ? line.words.map((word) => ({
        text: word.text,
        color: word.sung ? '#ffd60a' : word.current ? '#ffffff' : 'rgba(255,255,255,0.45)',
      }))
      : [{ text: line.text, color: line.active ? '#fff' : 'rgba(255,255,255,0.55)' }];
    y = drawWrappedText(ctx, parts, left, y, lyricMax, size * 1.35) + 12 * u;
    if (line.translation) {
      ctx.font = `500 ${14 * u}px system-ui, sans-serif`;
      y = drawWrappedText(ctx, [{ text: line.translation, color: 'rgba(255,255,255,0.75)' }], left, y - 8 * u, lyricMax, 19 * u) + 8 * u;
    }
  }
  ctx.shadowBlur = 0; ctx.shadowOffsetY = 0;
}
function startCompositeLoop(canvas: HTMLCanvasElement) {
  const loop = () => {
    // try/finally 保證單幀丟錯不殺死整個合成迴圈
    try {
      drawCompositeFrame(canvas);
      // 明確要求 captureStream 產幀（有支援才呼叫）
      (compositeTrack as (MediaStreamTrack & { requestFrame?: () => void }) | null)?.requestFrame?.();
    } catch { /* 單幀失敗跳過，下一幀繼續 */ } finally {
      compositeRaf = requestAnimationFrame(loop);
    }
  };
  loop();
}
// 1.0.35 根因二：合成 canvas 未掛 DOM，部分 Android WebView 不產幀
// 或只產空白幀。掛進 DOM（透明、不擋觸控）再 captureStream。
function mountHiddenCanvas(canvas: HTMLCanvasElement) {
  canvas.style.cssText = 'position:fixed;left:0;top:0;width:2px;height:2px;opacity:0;pointer-events:none;z-index:-1;';
  canvas.setAttribute('aria-hidden', 'true');
  document.body.appendChild(canvas);
}
function unmountCompositeCanvas() {
  compositeCanvas?.remove();
  compositeCanvas = null;
  compositeTrack = null;
}
// 1.0.35 錄完像素自驗：把 blob 載入暫時 video、seek 0.1 秒、畫到
// 小 canvas 檢查非全灰/非單色且有亮部（歌名歌詞白字黃字）。
// 驗不過明確報錯，不再把空白佔位圖丟給使用者。
async function verifyRecordedBlob(blob: Blob): Promise<boolean> {
  const url = URL.createObjectURL(blob);
  try {
    const video = document.createElement('video');
    video.muted = true; video.playsInline = true; video.src = url;
    const loaded = await new Promise<boolean>((res) => {
      const t = setTimeout(() => res(false), 3000);
      video.onloadeddata = () => { clearTimeout(t); res(true); };
      video.onerror = () => { clearTimeout(t); res(false); };
    });
    if (!loaded || !video.videoWidth || !video.videoHeight) return false;
    await new Promise<void>((res) => {
      const t = setTimeout(res, 800);
      video.onseeked = () => { clearTimeout(t); res(); };
      try { video.currentTime = Math.min(0.1, (video.duration || 1) / 2); } catch { clearTimeout(t); res(); }
    });
    const c = document.createElement('canvas');
    c.width = 90; c.height = 160;
    const cctx = c.getContext('2d', { willReadFrequently: true });
    if (!cctx) return false;
    cctx.drawImage(video, 0, 0, c.width, c.height);
    const data = cctx.getImageData(0, 0, c.width, c.height).data;
    const colors = new Set<number>();
    let bright = 0; let samples = 0;
    for (let i = 0; i < data.length; i += 16) {
      const r = data[i]; const g = data[i + 1]; const b = data[i + 2];
      colors.add(((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4));
      if (r > 200 && g > 200 && b > 200) bright += 1; // 白字
      else if (r > 200 && g > 170 && b < 90) bright += 1; // 黃字 #ffd60a
      samples += 1;
    }
    return colors.size >= 12 && bright >= Math.max(2, samples * 0.001);
  } catch {
    return false;
  } finally {
    URL.revokeObjectURL(url);
  }
}
async function startRecording() {
  if (!stream || recording.value || (recorder && recorder.state !== 'inactive')) return;
  chunks = [];
  if (recordedUrl.value) URL.revokeObjectURL(recordedUrl.value);
  recordedUrl.value = '';
  recordedBlob = null;
  savedOnce.value = false;
  // 1.0.34 合成錄製：先載封面、畫第一幀，再錄 canvas＋麥克風
  await loadCoverImage(player.currentSong?.coverUrl || '');
  if (!stream || recording.value) return;
  const portrait = window.innerHeight >= window.innerWidth;
  const canvas = document.createElement('canvas');
  canvas.width = portrait ? 1080 : 1920;
  canvas.height = portrait ? 1920 : 1080;
  mountHiddenCanvas(canvas);
  compositeCanvas = canvas;
  drawCompositeFrame(canvas);
  let recordStream: MediaStream = stream;
  try {
    const canvasTracks = canvas.captureStream(30).getVideoTracks();
    compositeTrack = canvasTracks[0] || null;
    recordStream = new MediaStream([
      ...canvasTracks,
      ...stream.getAudioTracks(),
    ]);
    startCompositeLoop(canvas);
  } catch {
    errorText.value = '此裝置不支援合成錄製，只錄鏡頭畫面';
    recordStream = stream;
  }
  try {
    // 1.0.31：預設 mime 常是 webm，部分相簿不顯示 webm 像沒保存；
    // 支援就明指定 mp4，不支援才退回預設。
    const recordMime = ['video/mp4', 'video/webm'].find((m) => MediaRecorder.isTypeSupported(m));
    recorder = new MediaRecorder(recordStream, {
      ...(recordMime ? { mimeType: recordMime } : {}),
      videoBitsPerSecond: QUALITY_PRESET.bitrate,
    });
    // 實際 mime 以 recorder 回報為準，存獨立變數供 onstop 標 blob
    recordMimeType = recorder.mimeType || recordMime || 'video/webm';
  } catch {
    errorText.value = '此裝置不支援錄製';
    cancelAnimationFrame(compositeRaf);
    unmountCompositeCanvas();
    return;
  }
  const myChunks: Blob[] = [];
  chunks = myChunks;
  recorder.ondataavailable = (event) => {
    if (event.data.size > 0) myChunks.push(event.data);
  };
  recorder.onstop = () => {
    cancelAnimationFrame(compositeRaf);
    unmountCompositeCanvas();
    recorder = null; // onstop 內才清，不在 stopRecording 先清
    const blob = new Blob(myChunks, { type: recordMimeType || 'video/webm' });
    recordedBlob = blob;
    recordedUrl.value = URL.createObjectURL(blob);
    recordedDurationSec.value = Math.max(1, elapsedSec.value);
    trimStartSec.value = 0;
    trimEndSec.value = recordedDurationSec.value;
    // 像素自驗：解不出畫面/空白幀就明說，不假裝錄好
    void verifyRecordedBlob(blob).then((ok) => {
      if (!ok && recordedBlob === blob) {
        errorText.value = '這段錄製畫面驗證失敗（預覽解不出影像），請拍下一個重錄';
      }
    });
  };
  recorder.start(250);
  recording.value = true;
  hideControlsForRecording(); // 開始錄歌才自動隱藏美顏/焦距
  elapsedSec.value = 0;
  timer = setInterval(() => { elapsedSec.value += 1; if (elapsedSec.value >= MAX_RECORD_SEC) stopRecording(); }, 1000);
}
function stopRecording() {
  if (timer) { clearInterval(timer); timer = null; }
  const wasRecording = recording.value;
  recording.value = false;
  // 1.0.34 錄完歌曲停止，不要繼續播（預覽/編輯/保存期間保持暫停）
  if (wasRecording && player.isPlaying) void player.togglePlay(false);
  // 不在這裡清 recorder：onstop 非同步，清了 mime 就讀不到（1.0.35）
  try { recorder?.stop(); } catch { /* already stopped */ }
}
function toggleRecording() {
  if (recording.value) stopRecording();
  else void startRecording();
}
function close() {
  stopCamera();
  emit('close');
}

watch(
  () => props.open,
  (open) => {
    if (open) { showControls(); nowMs.value = player.getInterpolatedTimeMs(); cancelAnimationFrame(lyricRaf); lyricRaf = requestAnimationFrame(lyricClockLoop); void startCamera(); }
    else { cancelAnimationFrame(lyricRaf); stopCamera(); }
  },
);
onUnmounted(() => { cancelAnimationFrame(lyricRaf); stopCamera(); });
</script>

<template>
  <div v-if="open" class="selfie-sing" data-selfie-sing @click.self="onStageTap">
    <video
      v-if="!recordedUrl"
      v-show="hasStream"
      ref="videoRef"
      class="selfie-sing-video"
      autoplay
      muted
      playsinline
      :style="{ filter: beautyFilter, ...(nativeZoomSupported ? {} : { transform: `scaleX(${-zoom}) scaleY(${zoom})` }) }"
      data-selfie-preview-video
      @canplay="($event.target as HTMLVideoElement).play().catch(() => undefined)"
    />
    <div v-if="!recordedUrl && !hasStream" class="selfie-sing-placeholder">
      <span>{{ requesting ? '正在開啟前鏡頭…' : '前鏡頭未開啟' }}</span>
      <button
        v-if="errorText && !requesting"
        type="button"
        class="selfie-sing-retry am-tap"
        data-selfie-retry-btn
        @click="startCamera"
      >重新申請權限</button>
    </div>
    <!-- 1.0.21 根因：舊版 v-else 綁在 placeholder 上，hasStream=true 時
         placeholder 不顯示，空 recordedUrl 的 video 反而渲染（灰黑＋巨大
         播放三角＋圖片圖示）蓋住前鏡頭。改 v-else-if 有錄影才顯示。 -->
    <video v-else-if="recordedUrl" :src="recordedUrl" class="selfie-sing-video selfie-sing-recorded-video" controls playsinline data-selfie-recorded-video />
    <button v-show="controlsVisible" type="button" class="selfie-sing-close am-tap" data-selfie-close-btn aria-label="關閉自拍即唱" @click="close">✕</button>
    <div v-if="recording" class="selfie-sing-timer tabular-nums">● {{ elapsedLabel }} / 1:00</div>
    <!-- 1.0.26 Apple Sing 式小封面＋歌名歌手（左側，融在畫面上無背景框） -->
    <!-- 1.0.34 錄完封面歌名歌手已在影片幀內，DOM 不再疊一份 -->
    <div v-if="!recordedUrl" class="selfie-sing-song" data-selfie-song-header>
      <img v-if="player.currentSong?.coverUrl" :src="player.currentSong.coverUrl" alt="" class="selfie-sing-song-cover" data-selfie-cover-exit role="button" aria-label="點封面退出錄製" @click.stop="close" />
      <div class="selfie-sing-song-text">
        <strong>{{ player.currentDisplayTitle }}</strong>
        <span>{{ player.currentDisplayArtist }}</span>
        <!-- 1.0.29 錄播不顯示規格 -->
      </div>
    </div>
    <!-- 1.0.27 只留焦距（選好自動隱藏），畫質默認 1080P 不顯示 -->
    <div v-if="!recordedUrl && controlsVisible" class="selfie-sing-camera-controls" data-selfie-camera-controls>
      <label class="selfie-sing-zoom">
        <span>美顏 {{ beauty }}</span>
        <input type="range" min="0" max="100" step="1" :value="beauty" data-selfie-beauty-slider aria-label="美顏調整" @input="beauty = Number(($event.target as HTMLInputElement).value)" @click.stop />
      </label>
      <label class="selfie-sing-zoom">
        <span>焦距 {{ zoom.toFixed(1) }}x</span>
        <input type="range" min="1" max="3" step="0.1" :value="zoom" data-selfie-zoom-slider aria-label="焦距調整" @input="onZoomInput" @click.stop />
      </label>
    </div>
      <!-- 1.0.27 歌詞在標題區塊下 -->
    <div v-if="!recordedUrl" class="selfie-sing-lyrics" :class="{ 'is-dragging': dragTargetIndex !== null }" data-selfie-lyrics
        @pointerdown="onLyricsPointerDown" @pointermove="onLyricsPointerMove"
        @pointerup="onLyricsPointerUp" @pointercancel="onLyricsPointerUp" @click.stop>
        <p v-if="errorText" class="selfie-sing-error">{{ errorText }}</p>
        <p
          v-for="line in visibleLyrics"
          :key="line.i"
          :data-lyric-index="line.i"
          :class="{ 'is-active': line.active, 'is-target': dragTargetIndex === line.i }"
        ><template v-if="line.active && line.words.length"><span v-for="(w, wi) in line.words" :key="wi" class="selfie-sing-word" :class="{ 'is-sung': w.sung, 'is-current': w.current }">{{ w.text }}</span></template><template v-else>{{ line.text }}</template><small v-if="line.translation" class="selfie-sing-translation">{{ line.translation }}</small></p>
        <p v-if="!errorText && !visibleLyrics.length" class="is-active">{{ player.currentDisplayTitle }}</p>
        <p v-if="dragTargetIndex !== null" class="selfie-sing-drag-hint">放開跳到這句，繼續錄</p>
      </div>
    <div class="selfie-sing-bottom">
      <button
        type="button"
        class="selfie-sing-record am-tap"
        :class="{ 'is-recording': recording }"
        data-selfie-record-btn
        :aria-label="recording ? '停止錄製' : '開始錄製'"
        @click="toggleRecording"
      >
        <span class="selfie-sing-record-dot" />
      </button>
      <!-- 1.0.26 右下話筒膠囊：點開垂直人聲滑桿（上人聲下伴奏） -->
      <div v-if="!recordedUrl" class="selfie-sing-vocal" data-selfie-vocal>
        <div v-if="vocalOpen" class="selfie-sing-vocal-panel">
          <span>人聲</span>
          <input type="range" min="0" max="100" step="1" :value="vocalPct" class="selfie-sing-vocal-slider" data-selfie-vocal-slider aria-label="人聲大小" @input="onVocalInput" />
          <span>伴奏</span>
        </div>
        <button type="button" class="selfie-sing-vocal-btn am-tap" data-selfie-vocal-btn aria-label="人聲伴奏" @click="vocalOpen = !vocalOpen">🎤</button>
      </div>
      <!-- 1.0.26 錄完編輯：音效/剪輯/咪高風音量 -->
      <div v-if="recordedUrl && !recording" class="selfie-sing-edit" data-selfie-edit-panel>
        <div class="selfie-sing-effects" role="group" aria-label="演唱音效">
          <button v-for="fx in SING_EFFECTS" :key="fx.id" type="button" class="selfie-sing-effect-btn am-tap" :class="{ 'is-on': singEffect === fx.id }" :data-selfie-effect="fx.id" @click="singEffect = fx.id">{{ singEffect === fx.id ? '✓ ' : '' }}{{ fx.label }}</button>
        </div>
        <label class="selfie-sing-edit-row"><span>咪高風音量 {{ micVolume }}%</span>
          <input type="range" min="0" max="150" step="5" v-model.number="micVolume" data-selfie-mic-volume aria-label="咪高風音量" /></label>
        <label class="selfie-sing-edit-row"><span>剪輯開始 {{ trimStartSec.toFixed(0) }}s</span>
          <input type="range" min="0" :max="Math.max(0, recordedDurationSec - 1)" step="1" v-model.number="trimStartSec" data-selfie-trim-start aria-label="剪輯開始" /></label>
        <label class="selfie-sing-edit-row"><span>剪輯結束 {{ trimEndSec.toFixed(0) }}s / {{ recordedDurationSec }}s</span>
          <input type="range" min="1" :max="recordedDurationSec" step="1" v-model.number="trimEndSec" data-selfie-trim-end aria-label="剪輯結束" /></label>
      </div>
      <p v-if="recordedUrl && errorText" class="selfie-sing-error" data-selfie-recorded-error>{{ errorText }}</p>
      <!-- 1.0.22 錄完保存與拍下一個 -->
      <div v-if="recordedUrl && !recording" class="selfie-sing-done-actions">
        <button
          type="button"
          class="selfie-sing-save am-tap"
          data-selfie-save-btn
          @click="saveRecording"
        >{{ processing ? '處理音效中…' : saving ? '保存中…' : savedOnce ? '已保存到相簿' : '保存演唱片段' }}</button>
        <button
          type="button"
          class="selfie-sing-next am-tap"
          data-selfie-next-btn
          @click="shootNext"
        >拍下一個</button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.selfie-sing-placeholder {
  position: absolute; inset: 0; z-index: 1;
  display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 16px;
  color: rgba(255, 255, 255, 0.75); font-size: 15px;
  background: linear-gradient(180deg, #23262b 0%, #101114 100%);
}
.selfie-sing-retry {
  padding: 10px 22px; border-radius: 999px; color: #fff; font-size: 14px;
  background: rgba(255, 255, 255, 0.12); border: 1.5px solid #d9a441;
}
.selfie-sing {
  position: fixed; inset: 0; z-index: 120; background: #000; overflow: hidden;
}
.selfie-sing-video {
  position: absolute; inset: 0; width: 100%; height: 100%;
  object-fit: cover; transform: scaleX(-1);
}
.selfie-sing-close {
  position: absolute; top: max(var(--safe-top, 0px), 16px); right: 16px; z-index: 3;
  width: 38px; height: 38px; border-radius: 999px; border: 0;
  background: rgba(0, 0, 0, 0.45); color: #fff; font-size: 16px;
}
.selfie-sing-timer {
  position: absolute; top: max(var(--safe-top, 0px), 20px); left: 50%;
  transform: translateX(-50%); z-index: 3; color: #ff3b30; font-weight: 700;
  text-shadow: 0 1px 6px rgba(0, 0, 0, 0.6);
}
.selfie-sing-bottom {
  position: absolute; left: 0; right: 0; bottom: 0; z-index: 5;
  display: flex; flex-direction: column; align-items: center; gap: 16px;
  padding: 64px 24px calc(max(var(--safe-bottom, 0px), 20px) + 8px);
  background: linear-gradient(0deg, rgba(0, 0, 0, 0.72) 0%, transparent 100%);
}
.selfie-sing-song { position:absolute; left:20px; top:38%; z-index:3; display:flex; gap:10px; align-items:center; text-shadow:0 1px 8px rgba(0,0,0,.7); }
.selfie-sing-song-cover { width:64px; height:64px; border-radius:8px; object-fit:cover; }
.selfie-sing-song-text { display:flex; flex-direction:column; color:#fff; }
.selfie-sing-song-text strong { font-size:17px; } .selfie-sing-song-text span { font-size:14px; opacity:.85; }
.selfie-sing-recorded-video { transform: none; } /* 1.0.34 合成幀已鏡像，預覽不再翻，歌詞文字才正 */
.selfie-sing-lyrics { touch-action: none; cursor: grab; contain: layout paint; transform: translateZ(0); position:absolute; left:20px; right:96px; top:calc(38% + 92px); z-index:3; text-align:left; min-height:96px; }
.selfie-sing-spec { font-size:12.5px; opacity:.8; margin-top:2px; }
.selfie-sing-translation { display:block; font-size:14px; font-weight:500; opacity:.75; margin-top:2px; }
.selfie-sing-vocal { position:absolute; right:18px; bottom:calc(max(var(--safe-bottom,0px),20px) + 8px); z-index:6; display:flex; flex-direction:column; align-items:center; gap:10px; }
.selfie-sing-vocal-btn { width:52px; height:76px; border-radius:999px; border:0; background:#fff; font-size:22px; }
.selfie-sing-vocal-panel { display:flex; flex-direction:column; align-items:center; gap:6px; color:#fff; font-size:12px; background:rgba(0,0,0,.5); border-radius:999px; padding:12px 8px; }
.selfie-sing-vocal-slider { writing-mode: vertical-lr; direction: rtl; height:150px; accent-color:#ff3b30; }
.selfie-sing-edit { align-self:stretch; display:flex; flex-direction:column; gap:10px; background:rgba(28,28,32,.72); backdrop-filter:blur(18px); border-radius:24px; padding:16px; }
.selfie-sing-effects { display:flex; gap:8px; flex-wrap:wrap; }
.selfie-sing-effect-btn { padding:9px 16px; border-radius:999px; border:1px solid rgba(255,255,255,.3); background:rgba(255,255,255,.08); color:#fff; font-size:14px; }
.selfie-sing-effect-btn.is-on { background:#fff; color:#111; font-weight:700; }
.selfie-sing-edit-row { display:flex; align-items:center; gap:12px; color:#fff; font-size:13px; }
.selfie-sing-edit-row span { min-width:118px; } .selfie-sing-edit-row input { flex:1; accent-color:#fff; }
.selfie-sing-lyrics p {
  margin: 6px 0; font-size: 19px; font-weight: 600; color: rgba(255, 255, 255, 0.55);
  text-shadow: 0 1px 8px rgba(0, 0, 0, 0.7);
}
.selfie-sing-lyrics p.is-active { font-size: 24px; font-weight: 800; color: #fff; }
.selfie-sing-error { color: #ffb3ab !important; }
.selfie-sing-lyrics.is-dragging { cursor: grabbing; }
.selfie-sing-lyrics p.is-target { color: #ffd60a; }
.selfie-sing-drag-hint { font-size: 13px !important; color: #ffd60a !important; }
.selfie-sing-word { color: rgba(255,255,255,.45); transition: color 120ms linear; }
.selfie-sing-word.is-sung { color: #ffd60a; }
.selfie-sing-word.is-current { color: #fff; text-shadow: 0 0 14px rgba(255,214,10,.95), 0 1px 8px rgba(0,0,0,.7); }
.selfie-sing-record {
  width: 72px; height: 72px; border-radius: 999px;
  border: 4px solid #fff; background: transparent;
  display: flex; align-items: center; justify-content: center;
}
.selfie-sing-record-dot {
  width: 54px; height: 54px; border-radius: 999px; background: #ff3b30;
  transition: border-radius 200ms ease, width 200ms ease, height 200ms ease;
}
.selfie-sing-record.is-recording .selfie-sing-record-dot {
  width: 28px; height: 28px; border-radius: 8px;
}
.selfie-sing-save {
  color: #1a1405; background: #f0c96a; border: 0; border-radius: 999px;
  padding: 12px 28px; font-size: 15px; font-weight: 700;
}
.selfie-sing-done-actions { display: flex; gap: 14px; align-items: center; }
.selfie-sing-next {
  color: #fff; background: rgba(255, 255, 255, 0.16);
  border: 1.5px solid rgba(255, 255, 255, 0.45); border-radius: 999px;
  padding: 12px 28px; font-size: 15px; font-weight: 700;
}
.selfie-sing-camera-controls {
  position: absolute; top: max(var(--safe-top, 0px), 16px); left: 16px; z-index: 3;
  display: flex; flex-direction: column; gap: 10px;
}
.selfie-sing-zoom {
  display: flex; align-items: center; gap: 8px; color: #fff; font-size: 12.5px;
  background: rgba(0, 0, 0, 0.45); border-radius: 999px; padding: 7px 14px;
}
.selfie-sing-zoom input { width: 110px; accent-color: #d4af37; }
</style>
