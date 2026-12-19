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
  playSequence(1950);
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

      <!-- 迷音 Mein 啟動頁：月亮音符品牌圖（與系統 splash 同圖）
           ＋品牌名＋tagline，深藍星空、優雅留白。 -->
      <div class="flex flex-col items-center text-center relative z-10 -mt-6 max-w-[340px]">
        <div class="ml-brand-copy" :class="{ 'is-on': revealed }">
          <svg class="ml-emblem" viewBox="0 0 108 108" aria-hidden="true">
            <path fill="#ffffff" d="M53.16,54.41 L53.16,30.16 C53.16,26.58 56.11,24.05 59.70,24.79 C67.93,26.47 75.31,31.01 79.32,37.44 C81.00,40.18 80.05,43.77 77.21,45.14 C74.78,46.30 71.93,45.46 70.35,43.35 C67.61,39.66 64.34,37.44 61.17,36.49 L61.17,67.92 A15.40,15.40 0 1,1 30.39,67.36 A11.18,11.18 0 1,0 44.55,52.57 A15.40,15.40 0 0,1 53.16,54.41 Z" />
          </svg>
          <div class="mt-5 text-[30px] font-bold tracking-[0.18em] text-white">
            {{ t('app.fullName') }}
          </div>
          <div class="ml-brand-sub mt-4" :class="{ 'is-on': revealed }">
            <div class="w-8 h-[1px] bg-white/25 mx-auto mb-3.5" />
            <p class="text-[13px] font-normal tracking-[0.14em] text-[#cfe2ff]/80 leading-relaxed m-0">
              me in music — 戴上耳機 進入我的音樂世界
            </p>
          </div>
        </div>
      </div>

      <!-- Bottom Subtle Signature -->
      <div class="pb-[calc(var(--safe-bottom)+26px)] text-[11px] tracking-[0.08em] text-white/45 relative z-10">
        v1.0.1
      </div>
    </div>
  </Transition>
</template>

<style scoped>
.ml-splash-root {
  background: radial-gradient(circle at 50% 24%, #1a2d70 0%, #0f1a46 42%, #0b1336 100%);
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

.ml-emblem {
  width: 96px;
  height: 96px;
  margin: 0 auto;
  filter: drop-shadow(0 10px 34px rgba(145, 192, 255, 0.35));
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
