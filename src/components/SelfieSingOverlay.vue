<script setup lang="ts">
import { computed, nextTick, onUnmounted, ref, watch } from 'vue';
import { echoSystem } from '@/native/echoSystem';
import { usePlayerStore } from '@/stores/player';
import { usePluginsStore } from '@/stores/plugins';

// 1.0.17 自拍即唱：全屏前鏡頭、歌詞疊在下方、歌詞下方紅色錄製鈕。
// 錄製用 MediaRecorder（鏡頭＋麥克風），停止後可預覽／儲存影片。
const props = defineProps<{ open: boolean }>();
const emit = defineEmits<{ close: [] }>();
const player = usePlayerStore();
const plugins = usePluginsStore();

const videoRef = ref<HTMLVideoElement | null>(null);
const errorText = ref('');
const recording = ref(false);
const recordedUrl = ref('');
const elapsedSec = ref(0);
const hasStream = ref(false);
const requesting = ref(false);
// 1.0.22 拍攝畫質選擇＋焦距（變焦）調整＋錄完保存／拍下一個
type SelfieQuality = '480p' | '720p' | '1080p';
const QUALITY_PRESETS: Record<SelfieQuality, { width: number; height: number; bitrate: number; label: string }> = {
  '480p': { width: 854, height: 480, bitrate: 2_500_000, label: '480p' },
  '720p': { width: 1280, height: 720, bitrate: 5_000_000, label: '720p' },
  '1080p': { width: 1920, height: 1080, bitrate: 10_000_000, label: '1080p' },
};
const quality = ref<SelfieQuality>(
  (typeof localStorage !== 'undefined' &&
    (localStorage.getItem('mein-selfie-quality') as SelfieQuality)) || '720p',
);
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
const vocalPct = ref(Number(localStorage.getItem('mein-karaoke-vocal-pct') ?? 100) || 100);
const vocalOpen = ref(false);
let recordedBlob: Blob | null = null;
let stream: MediaStream | null = null;
let recorder: MediaRecorder | null = null;
let chunks: Blob[] = [];
let timer: ReturnType<typeof setInterval> | null = null;

const activeLyricIndex = computed(() => {
  const lines = player.lyrics.lines;
  const now = player.currentTimeMs;
  let idx = -1;
  for (let i = 0; i < lines.length; i += 1) {
    if (lines[i].startMs <= now) idx = i;
    else break;
  }
  return idx;
});
const visibleLyrics = computed(() => {
  const lines = player.lyrics.lines;
  const idx = activeLyricIndex.value;
  return [idx - 1, idx, idx + 1]
    .filter((i) => i >= 0 && i < lines.length)
    .map((i) => ({ i, text: lines[i].text, translation: lines[i].translation || '', active: i === idx }));
});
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
    const preset = QUALITY_PRESETS[quality.value];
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
}
async function setQuality(next: SelfieQuality) {
  if (recording.value || quality.value === next) return;
  quality.value = next;
  try { localStorage.setItem('mein-selfie-quality', next); } catch { /* ignore */ }
  // 換畫質重開鏡頭套用新解析度約束
  stream?.getTracks().forEach((track) => track.stop());
  stream = null;
  hasStream.value = false;
  await startCamera();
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
  const rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: QUALITY_PRESETS[quality.value].bitrate });
  const out: Blob[] = [];
  rec.ondataavailable = (e) => { if (e.data.size) out.push(e.data); };
  const done = new Promise<Blob>((res) => { rec.onstop = () => res(new Blob(out, { type: mime })); });
  video.currentTime = start;
  await new Promise<void>((res) => { video.onseeked = () => res(); setTimeout(res, 800); });
  rec.start(250);
  await video.play();
  await new Promise<void>((res) => {
    const draw = () => {
      cctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      if (video.currentTime >= end || video.ended) { res(); return; }
      requestAnimationFrame(draw);
    };
    draw();
  });
  video.pause(); rec.stop();
  const blob = await done;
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
    const ext = blob.type.includes('mp4') ? 'mp4' : 'webm';
    const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
    const ok = await echoSystem.saveVideoToGallery(blob, `mein-selfie-sing-${stamp}.${ext}`);
    if (ok) savedOnce.value = true;
    else errorText.value = '保存失敗，請再試一次';
  } catch {
    errorText.value = '保存失敗，請再試一次';
  } finally {
    saving.value = false; processing.value = false;
  }
}
function onVocalInput(event: Event) {
  vocalPct.value = Number((event.target as HTMLInputElement).value);
  try { localStorage.setItem('mein-karaoke-vocal-pct', String(vocalPct.value)); } catch { /* ignore */ }
  void plugins.setKaraokeStrength(1 - vocalPct.value / 100);
}
async function shootNext() {
  // 拍下一個：清掉上一段預覽，回到前鏡頭待錄（串流還活著就直接接回）
  if (recordedUrl.value) URL.revokeObjectURL(recordedUrl.value);
  recordedUrl.value = '';
  recordedBlob = null;
  savedOnce.value = false;
  elapsedSec.value = 0; recordedDurationSec.value = 0; trimStartSec.value = 0; trimEndSec.value = 0; singEffect.value = 'none'; micVolume.value = 100;
  errorText.value = '';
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
function startRecording() {
  if (!stream || recording.value) return;
  chunks = [];
  if (recordedUrl.value) URL.revokeObjectURL(recordedUrl.value);
  recordedUrl.value = '';
  recordedBlob = null;
  savedOnce.value = false;
  try {
    recorder = new MediaRecorder(stream, {
      videoBitsPerSecond: QUALITY_PRESETS[quality.value].bitrate,
    });
  } catch {
    errorText.value = '此裝置不支援錄製';
    return;
  }
  recorder.ondataavailable = (event) => {
    if (event.data.size > 0) chunks.push(event.data);
  };
  recorder.onstop = () => {
    const blob = new Blob(chunks, { type: recorder?.mimeType || 'video/webm' });
    recordedBlob = blob;
    recordedUrl.value = URL.createObjectURL(blob);
    recordedDurationSec.value = Math.max(1, elapsedSec.value);
    trimStartSec.value = 0;
    trimEndSec.value = recordedDurationSec.value;
  };
  recorder.start(250);
  recording.value = true;
  elapsedSec.value = 0;
  timer = setInterval(() => { elapsedSec.value += 1; if (elapsedSec.value >= MAX_RECORD_SEC) stopRecording(); }, 1000);
}
function stopRecording() {
  if (timer) { clearInterval(timer); timer = null; }
  recording.value = false;
  try { recorder?.stop(); } catch { /* already stopped */ }
  recorder = null;
}
function toggleRecording() {
  if (recording.value) stopRecording();
  else startRecording();
}
function close() {
  stopCamera();
  emit('close');
}

watch(
  () => props.open,
  (open) => {
    if (open) void startCamera();
    else stopCamera();
  },
);
onUnmounted(stopCamera);
</script>

<template>
  <div v-if="open" class="selfie-sing" data-selfie-sing>
    <video
      v-if="!recordedUrl"
      v-show="hasStream"
      ref="videoRef"
      class="selfie-sing-video"
      autoplay
      muted
      playsinline
      :style="nativeZoomSupported ? undefined : { transform: `scaleX(${-zoom}) scaleY(${zoom})` }"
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
    <video v-else-if="recordedUrl" :src="recordedUrl" class="selfie-sing-video" controls playsinline data-selfie-recorded-video />
    <button type="button" class="selfie-sing-close am-tap" aria-label="關閉自拍即唱" @click="close">✕</button>
    <div v-if="recording" class="selfie-sing-timer tabular-nums">● {{ elapsedLabel }} / 1:00</div>
    <!-- 1.0.26 Apple Sing 式小封面＋歌名歌手（左側，融在畫面上無背景框） -->
    <div class="selfie-sing-song" data-selfie-song-header>
      <img v-if="player.currentSong?.coverUrl" :src="player.currentSong.coverUrl" alt="" class="selfie-sing-song-cover" />
      <div class="selfie-sing-song-text">
        <strong>{{ player.currentDisplayTitle }}</strong>
        <span>{{ player.currentDisplayArtist }}</span>
      </div>
    </div>
    <!-- 1.0.22 畫質選擇＋焦距調整 -->
    <div v-if="!recordedUrl" class="selfie-sing-camera-controls" data-selfie-camera-controls>
      <div class="selfie-sing-quality" role="group" aria-label="拍攝畫質">
        <button
          v-for="q in (['480p', '720p', '1080p'] as const)"
          :key="q"
          type="button"
          class="selfie-sing-quality-btn am-tap"
          :class="{ 'is-on': quality === q }"
          :disabled="recording"
          :data-selfie-quality="q"
          @click="setQuality(q)"
        >{{ q }}</button>
      </div>
      <label class="selfie-sing-zoom">
        <span>焦距 {{ zoom.toFixed(1) }}x{{ nativeZoomSupported ? '' : '（預覽）' }}</span>
        <input
          type="range"
          min="1"
          max="3"
          step="0.1"
          :value="zoom"
          data-selfie-zoom-slider
          aria-label="焦距調整"
          @input="onZoomInput"
        />
      </label>
    </div>
    <div class="selfie-sing-bottom">
      <div class="selfie-sing-lyrics">
        <p v-if="errorText" class="selfie-sing-error">{{ errorText }}</p>
        <p
          v-for="line in visibleLyrics"
          :key="line.i"
          :class="{ 'is-active': line.active }"
        >{{ line.text }}<small v-if="line.translation" class="selfie-sing-translation">{{ line.translation }}</small></p>
        <p v-if="!errorText && !visibleLyrics.length" class="is-active">{{ player.currentDisplayTitle }}</p>
      </div>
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
.selfie-sing-song-cover { width:52px; height:52px; border-radius:8px; object-fit:cover; }
.selfie-sing-song-text { display:flex; flex-direction:column; color:#fff; }
.selfie-sing-song-text strong { font-size:17px; } .selfie-sing-song-text span { font-size:14px; opacity:.85; }
.selfie-sing-lyrics { text-align: left; align-self: stretch; min-height: 96px; }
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
.selfie-sing-quality { display: flex; gap: 6px; }
.selfie-sing-quality-btn {
  padding: 7px 14px; border-radius: 999px; border: 1px solid rgba(255,255,255,0.35);
  background: rgba(0, 0, 0, 0.45); color: #fff; font-size: 13px; font-weight: 600;
}
.selfie-sing-quality-btn.is-on { background: rgba(217, 164, 65, 0.35); border-color: #d9a441; color: #f7dc8f; }
.selfie-sing-quality-btn:disabled { opacity: 0.45; }
.selfie-sing-zoom {
  display: flex; align-items: center; gap: 8px; color: #fff; font-size: 12.5px;
  background: rgba(0, 0, 0, 0.45); border-radius: 999px; padding: 7px 14px;
}
.selfie-sing-zoom input { width: 110px; accent-color: #d4af37; }
</style>
