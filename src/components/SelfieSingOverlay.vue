<script setup lang="ts">
import { computed, onUnmounted, ref, watch } from 'vue';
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
    .map((i) => ({ i, text: lines[i].text, active: i === idx }));
});
const elapsedLabel = computed(() => {
  const m = Math.floor(elapsedSec.value / 60);
  const s = elapsedSec.value % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
});

async function startCamera() {
  errorText.value = '';
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: 'user' },
      audio: true,
    });
    if (videoRef.value) {
      videoRef.value.srcObject = stream;
      await videoRef.value.play().catch(() => undefined);
    }
  } catch {
    errorText.value = '無法開啟前鏡頭，請允許相機與麥克風權限';
  }
}
function stopCamera() {
  if (recording.value) stopRecording();
  stream?.getTracks().forEach((track) => track.stop());
  stream = null;
  if (videoRef.value) videoRef.value.srcObject = null;
}
function startRecording() {
  if (!stream || recording.value) return;
  chunks = [];
  if (recordedUrl.value) URL.revokeObjectURL(recordedUrl.value);
  recordedUrl.value = '';
  try {
    recorder = new MediaRecorder(stream);
  } catch {
    errorText.value = '此裝置不支援錄製';
    return;
  }
  recorder.ondataavailable = (event) => {
    if (event.data.size > 0) chunks.push(event.data);
  };
  recorder.onstop = () => {
    const blob = new Blob(chunks, { type: recorder?.mimeType || 'video/webm' });
    recordedUrl.value = URL.createObjectURL(blob);
  };
  recorder.start(250);
  recording.value = true;
  elapsedSec.value = 0;
  timer = setInterval(() => { elapsedSec.value += 1; }, 1000);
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
      ref="videoRef"
      class="selfie-sing-video"
      autoplay
      muted
      playsinline
    />
    <video v-else :src="recordedUrl" class="selfie-sing-video" controls playsinline />
    <button type="button" class="selfie-sing-close am-tap" aria-label="關閉自拍即唱" @click="close">✕</button>
    <div v-if="recording" class="selfie-sing-timer tabular-nums">● {{ elapsedLabel }}</div>
    <div class="selfie-sing-bottom">
      <div class="selfie-sing-lyrics">
        <p v-if="errorText" class="selfie-sing-error">{{ errorText }}</p>
        <p
          v-for="line in visibleLyrics"
          :key="line.i"
          :class="{ 'is-active': line.active }"
        >{{ line.text }}</p>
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
      <a
        v-if="recordedUrl && !recording"
        :href="recordedUrl"
        download="mein-selfie-sing.webm"
        class="selfie-sing-save"
      >儲存影片</a>
    </div>
  </div>
</template>

<style scoped>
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
  position: absolute; left: 0; right: 0; bottom: 0; z-index: 2;
  display: flex; flex-direction: column; align-items: center; gap: 16px;
  padding: 64px 24px calc(max(var(--safe-bottom, 0px), 20px) + 8px);
  background: linear-gradient(0deg, rgba(0, 0, 0, 0.72) 0%, transparent 100%);
}
.selfie-sing-lyrics { text-align: center; min-height: 96px; }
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
  color: #f7dc8f; font-size: 14px; font-weight: 600; text-decoration: none;
}
</style>
