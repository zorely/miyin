<script setup lang="ts">
import { onMounted, onUnmounted, ref, watch } from 'vue';
import { useUiStore } from '@/stores/ui';
import { useI18n } from '@/i18n';

const props = withDefaults(
  defineProps<{
    skipInitial?: boolean;
  }>(),
  {
    skipInitial: false,
  },
);

const emit = defineEmits<{
  done: [];
}>();

const ui = useUiStore();
const { t } = useI18n();
const visible = ref(!props.skipInitial);
const revealed = ref(false);
let revealTimer: ReturnType<typeof setTimeout> | null = null;
let dismissTimer: ReturnType<typeof setTimeout> | null = null;
let finishTimer: ReturnType<typeof setTimeout> | null = null;
let finished = false;
let isInitialBoot = true;

function clearTimers() {
  if (revealTimer) {
    clearTimeout(revealTimer);
    revealTimer = null;
  }
  if (dismissTimer) {
    clearTimeout(dismissTimer);
    dismissTimer = null;
  }
  if (finishTimer) {
    clearTimeout(finishTimer);
    finishTimer = null;
  }
}

function dismiss() {
  if (finished) return;
  finished = true;
  clearTimers();
  visible.value = false;
  if (isInitialBoot) {
    isInitialBoot = false;
    finishTimer = setTimeout(() => emit('done'), 320);
  }
}

function playSequence(durationMs = 1950) {
  clearTimers();
  finished = false;
  revealed.value = false;
  visible.value = true;
  revealTimer = setTimeout(() => {
    revealed.value = true;
  }, 45);
  dismissTimer = setTimeout(() => {
    dismiss();
  }, durationMs);
}

watch(
  () => ui.splashReplaySeq,
  (seq, prev) => {
    if (seq > 0 && seq !== prev) {
      isInitialBoot = false;
      playSequence(2600);
    }
  },
);

watch(
  () => props.skipInitial,
  (skip) => {
    if (skip && isInitialBoot && visible.value) {
      finished = true;
      isInitialBoot = false;
      clearTimers();
      visible.value = false;
      emit('done');
    }
  },
);

onMounted(() => {
  if (props.skipInitial) {
    finished = true;
    isInitialBoot = false;
    visible.value = false;
    emit('done');
    return;
  }
  playSequence(1200);
});

onUnmounted(() => {
  clearTimers();
});
</script>

<template>
  <Transition name="ml-splash">
    <div
      v-if="visible"
      class="ml-splash-root fixed inset-0 z-[120] flex flex-col items-center justify-between px-8 select-none"
      @click="dismiss"
    >
      <!-- Ambient Moonlit Aurora Halos -->
      <div class="ml-halo-top pointer-events-none" :class="{ 'is-on': revealed }" />
      <div class="ml-halo-bottom pointer-events-none" :class="{ 'is-on': revealed }" />

      <!-- Top Safe Spacer + Skip Hint -->
      <div class="w-full pt-[calc(var(--safe-top)+14px)] flex justify-end relative z-10">
        <button
          type="button"
          class="px-3 py-1 rounded-full bg-white/10 text-white/65 text-[11px] font-medium border-0"
          @click.stop="dismiss"
        >
          {{ t('common.skip') }}
        </button>
      </div>

      <!-- 啟動頁定版 A：深紫星空、彩虹音符金邊圓角方塊 icon、
           字標迷音＋Mein、me in music 彩虹、tagline 暖白金、
           彩虹進度條、底部版本號。系統 splash 同色同圖。 -->
      <div class="ml-stars pointer-events-none" aria-hidden="true" />
      <div class="flex flex-col items-center text-center relative z-10 -mt-4 w-full max-w-[360px]">
        <div class="ml-brand-copy" :class="{ 'is-on': revealed }">
          <div class="ml-icon-badge" aria-hidden="true">
            <svg class="ml-emblem" viewBox="0 0 108 108">
              <defs>
                <linearGradient id="ml-rainbow" x1="0" y1="0" x2="1" y2="1">
                  <stop offset="0" stop-color="#ff5f6d" />
                  <stop offset="0.25" stop-color="#ffc371" />
                  <stop offset="0.5" stop-color="#7ee787" />
                  <stop offset="0.75" stop-color="#58a6ff" />
                  <stop offset="1" stop-color="#bc8cff" />
                </linearGradient>
              </defs>
              <path fill="url(#ml-rainbow)" d="M53.16,54.41 L53.16,30.16 C53.16,26.58 56.11,24.05 59.70,24.79 C67.93,26.47 75.31,31.01 79.32,37.44 C81.00,40.18 80.05,43.77 77.21,45.14 C74.78,46.30 71.93,45.46 70.35,43.35 C67.61,39.66 64.34,37.44 61.17,36.49 L61.17,67.92 A15.40,15.40 0 1,1 30.39,67.36 A11.18,11.18 0 1,0 44.55,52.57 A15.40,15.40 0 0,1 53.16,54.41 Z" />
            </svg>
          </div>
          <div class="ml-wordmark">
            <span class="ml-wordmark-zh">迷音</span>
            <span class="ml-wordmark-en"><span class="ml-m">M</span><span class="ml-ein">ein</span></span>
          </div>
          <p class="ml-me-in-music">me in music</p>
          <p class="ml-tagline">戴上耳機 進入我的音樂世界</p>
        </div>
      </div>

      <div class="relative z-10 w-full flex flex-col items-center pb-[calc(var(--safe-bottom)+30px)]">
        <div class="ml-progress" aria-hidden="true">
          <div class="ml-progress-fill" :class="{ 'is-on': revealed }" />
        </div>
        <div class="mt-4 text-[11px] tracking-[0.14em] text-white/45">v1.0.1</div>
      </div>
    </div>
  </Transition>
</template>

<style scoped>
.ml-splash-root {
  background: radial-gradient(circle at 50% 22%, #3b1d6e 0%, #24104a 46%, #150833 100%);
  overflow: hidden;
}

.ml-halo-top {
  position: absolute;
  top: -120px;
  left: 50%;
  width: 440px;
  height: 440px;
  transform: translateX(-50%) scale(0.84);
  border-radius: 50%;
  background: radial-gradient(circle, rgba(145, 192, 255, 0.30) 0%, rgba(92, 134, 248, 0.08) 46%, transparent 72%);
  opacity: 0;
  transition: opacity 720ms ease, transform 900ms cubic-bezier(0.22, 1, 0.36, 1);
}
.ml-halo-top.is-on {
  opacity: 1;
  transform: translateX(-50%) scale(1.06);
}

.ml-halo-bottom {
  position: absolute;
  bottom: -140px;
  right: -80px;
  width: 380px;
  height: 380px;
  border-radius: 50%;
  background: radial-gradient(circle, rgba(123, 107, 255, 0.24) 0%, transparent 66%);
  opacity: 0;
  transition: opacity 820ms ease;
}
.ml-halo-bottom.is-on {
  opacity: 1;
}

.ml-stars {
  position: absolute;
  inset: 0;
  background-image:
    radial-gradient(1.5px 1.5px at 12% 18%, rgba(255,255,255,0.9), transparent),
    radial-gradient(1px 1px at 82% 12%, rgba(255,255,255,0.8), transparent),
    radial-gradient(1.5px 1.5px at 68% 30%, rgba(255,224,178,0.9), transparent),
    radial-gradient(1px 1px at 24% 42%, rgba(255,255,255,0.7), transparent),
    radial-gradient(1.5px 1.5px at 90% 52%, rgba(255,255,255,0.85), transparent),
    radial-gradient(1px 1px at 8% 66%, rgba(255,255,255,0.7), transparent),
    radial-gradient(1.5px 1.5px at 76% 78%, rgba(255,224,178,0.8), transparent),
    radial-gradient(1px 1px at 36% 86%, rgba(255,255,255,0.75), transparent);
}
.ml-icon-badge {
  width: 118px;
  height: 118px;
  margin: 0 auto;
  border-radius: 30px;
  border: 2px solid rgba(255, 205, 110, 0.9);
  background: linear-gradient(150deg, rgba(88, 44, 160, 0.55), rgba(24, 10, 54, 0.72));
  box-shadow: 0 18px 48px rgba(0, 0, 0, 0.45), inset 0 1px 0 rgba(255, 255, 255, 0.22);
  display: flex;
  align-items: center;
  justify-content: center;
}
.ml-emblem {
  width: 84px;
  height: 84px;
  filter: drop-shadow(0 8px 22px rgba(188, 140, 255, 0.45));
}
.ml-wordmark {
  width: 100%;
  text-align: center;
  margin-top: 26px;
  display: flex;
  align-items: baseline;
  justify-content: center;
  gap: 14px;
}
.ml-wordmark-zh {
  font-size: 40px;
  font-weight: 800;
  letter-spacing: 0.22em;
  color: #fff7e8;
}
.ml-wordmark-en {
  font-size: 34px;
  color: #fff7e8;
}
.ml-m {
  font-weight: 800;
  background: linear-gradient(120deg, #ff5f6d, #ffc371, #7ee787, #58a6ff, #bc8cff);
  -webkit-background-clip: text;
  background-clip: text;
  color: transparent;
}
.ml-ein {
  font-weight: 300;
  letter-spacing: 0.34em;
}
.ml-me-in-music {
  text-align: center;
  margin: 12px 0 0;
  font-size: 15px;
  font-weight: 600;
  letter-spacing: 0.42em;
  text-indent: 0.42em;
  background: linear-gradient(90deg, #ff5f6d, #ffc371, #7ee787, #58a6ff, #bc8cff);
  -webkit-background-clip: text;
  background-clip: text;
  color: transparent;
}
.ml-tagline {
  text-align: center;
  margin: 20px 0 0;
  font-size: 21px;
  font-weight: 700;
  letter-spacing: 0.16em;
  text-indent: 0.16em;
  color: #ffe9c4;
}
.ml-progress {
  width: min(78vw, 320px);
  height: 8px;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.14);
  overflow: hidden;
}
.ml-progress-fill {
  height: 100%;
  width: 0;
  border-radius: 999px;
  background: linear-gradient(90deg, #ff5f6d, #ffc371, #7ee787, #58a6ff, #bc8cff);
  transition: width 1100ms cubic-bezier(0.22, 1, 0.36, 1);
}
.ml-progress-fill.is-on {
  width: 100%;
}
.ml-brand-copy {
  opacity: 0;
  transform: translate3d(0, 12px, 0);
  transition: opacity 540ms ease 100ms, transform 640ms cubic-bezier(0.22, 1, 0.36, 1) 100ms;
}
.ml-brand-copy.is-on {
  opacity: 1;
  transform: translate3d(0, 0, 0);
}

.ml-brand-sub {
  opacity: 0;
  transform: translate3d(0, 8px, 0);
  transition: opacity 560ms ease 260ms, transform 640ms cubic-bezier(0.22, 1, 0.36, 1) 260ms;
}
.ml-brand-sub.is-on {
  opacity: 1;
  transform: translate3d(0, 0, 0);
}

.ml-splash-leave-active {
  transition: opacity 340ms ease, transform 380ms cubic-bezier(0.22, 1, 0.36, 1);
}
.ml-splash-leave-to {
  opacity: 0;
  transform: scale(1.03);
}
</style>
