<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue';
import { Icon } from '@iconify/vue';
import iconX from '@iconify/icons-tabler/x';
import iconWaveSine from '@iconify/icons-tabler/wave-sine';
import { usePlayerStore } from '@/stores/player';
import { useSettingsStore } from '@/stores/settings';
import { echoPlayer } from '@/native/echoPlayer';
import { echoSystem } from '@/native/echoSystem';
import {
  analyzeAudio,
  cumulativeLoudness,
  emaSmoothDb,
  emaSmoothPeakDb,
  formatCumulativeDynamicRange,
  formatCumulativeLoudness,
  formatDb,
  spectrumAxisTicks,
  spectrumMaxHz,
} from '@/services/playback/audioAnalysis';
import { formatSpecLabel, specCodecDisplayName } from '@/services/playback/hiResBadge';

// 音質分析面板：頻譜／響度（LUFS）／峰值／動態範圍／規格。
// 全部真資料（原生頻譜 tap＋響度遙測＋解碼規格），估計值有標示。
const emit = defineEmits<{ close: [] }>();
const player = usePlayerStore();
const settings = useSettingsStore();

const analysis = computed(() =>
  analyzeAudio({
    spectrum: player.audioSpectrum,
    measuredLufs: player.loudnessTelemetry.measuredLufs,
    integratedLufs: player.loudnessTelemetry.integratedLufs,
    targetLufs: player.loudnessTelemetry.targetLufs,
    appliedGainDb: player.loudnessTelemetry.appliedGainDb,
    levelingEnabled: player.loudnessTelemetry.levelingEnabled,
  }),
);
const spec = computed(() => player.displayAudioSpec);
const specLabel = computed(() => formatSpecLabel(spec.value) || '待解碼檢測');
// 頻譜上限按歌曲取樣率 Nyquist（48k→24k、96k→48k、192k→96k），不截 20kHz
const axisTicks = computed(() => spectrumAxisTicks(spec.value?.sampleRate || 48000));
const axisMaxLabel = computed(() => `${spectrumMaxHz(spec.value?.sampleRate || 48000) / 1000} kHz`);
// 邊播邊算：整合響度／動態範圍顯示目前累積值＋已分析進度，
// 播放中每 320ms 遙測更新，不用播完就看得到累積值。
const cumulative = computed(() =>
  cumulativeLoudness({
    integratedLufs: player.loudnessTelemetry.integratedLufs,
    peakDbfs: player.loudnessTelemetry.peakDbfs,
    analyzedMs: player.loudnessTelemetry.analyzedMs,
    durationMs: player.durationMs,
    positionMs: player.currentTimeMs,
  }),
);
const loudnessProgressPct = computed(() => Math.round(cumulative.value.progress * 100));

// 顯示平滑（1.0.12）：遙測 320ms 一跳，即時 LUFS／整合 LUFS／峰值／
// 增益顯示走 EMA（峰值快攻慢放），數字不再跳；原始遙測不改。
// 切歌重置，避免上一首的數值拖到下一首。
const smoothMeasuredLufs = ref<number | null>(null);
const smoothIntegratedLufs = ref<number | null>(null);
const smoothPeakDbfs = ref<number | null>(null);
const smoothGainDb = ref<number | null>(null);
function applyTelemetrySmoothing() {
  const tel = player.loudnessTelemetry;
  smoothMeasuredLufs.value = emaSmoothDb(smoothMeasuredLufs.value, tel.measuredLufs, 0.25);
  smoothIntegratedLufs.value = emaSmoothDb(smoothIntegratedLufs.value, tel.integratedLufs, 0.2);
  if (typeof tel.peakDbfs === 'number') {
    smoothPeakDbfs.value = emaSmoothPeakDb(smoothPeakDbfs.value, tel.peakDbfs);
  }
  smoothGainDb.value = emaSmoothDb(smoothGainDb.value, tel.appliedGainDb, 0.25);
}
watch(
  () => player.currentSong ? `${player.currentSong.id}::${player.currentSong.hash}` : '',
  () => {
    smoothMeasuredLufs.value = null;
    smoothIntegratedLufs.value = null;
    smoothPeakDbfs.value = null;
    smoothGainDb.value = null;
    applyTelemetrySmoothing();
  },
);
watch(() => player.loudnessTelemetry, applyTelemetrySmoothing, { immediate: true });
// 無累積峰值（桌面舊橋接）時，頻譜估計峰值同樣 EMA 平滑後顯示。
watch(
  () => analysis.value.peakDbfs,
  (peak) => {
    if (cumulative.value.peakDbfs === null && peak !== null) {
      smoothPeakDbfs.value = emaSmoothPeakDb(smoothPeakDbfs.value, peak);
    }
  },
);
const displayCumulative = computed(() => {
  const integrated = smoothIntegratedLufs.value ?? cumulative.value.integratedLufs;
  const peak = smoothPeakDbfs.value ?? cumulative.value.peakDbfs;
  return {
    ...cumulative.value,
    integratedLufs: cumulative.value.integratedLufs === null ? null : integrated,
    peakDbfs: peak,
    dynamicRangeDb:
      cumulative.value.integratedLufs !== null && integrated !== null && peak !== null
        ? Math.max(0, peak - integrated)
        : cumulative.value.dynamicRangeDb,
  };
});
const rows = computed(() => [
  {
    label: '即時響度',
    value:
      smoothMeasuredLufs.value !== null && cumulative.value.analyzedMs > 0
        ? `${smoothMeasuredLufs.value.toFixed(1)} LUFS`
        : '累積中（播放後即時計算）',
  },
  { label: '整合響度（累積）', value: formatCumulativeLoudness(displayCumulative.value) },
  {
    label: '響度目標',
    value: player.loudnessTelemetry.levelingEnabled
      ? `${player.loudnessTelemetry.targetLufs} LUFS（增益 ${(smoothGainDb.value ?? player.loudnessTelemetry.appliedGainDb) >= 0 ? '+' : ''}${(smoothGainDb.value ?? player.loudnessTelemetry.appliedGainDb).toFixed(1)} dB）`
      : '未開啟音量平衡',
  },
  {
    label: '累積峰值',
    value:
      cumulative.value.peakDbfs !== null && displayCumulative.value.peakDbfs !== null
        ? `${displayCumulative.value.peakDbfs.toFixed(1)} dBFS`
        : analysis.value.peakDbfs !== null
          ? `${formatDb(smoothPeakDbfs.value ?? analysis.value.peakDbfs)}（頻譜估計）`
          : '累積中（播放後即時計算）',
  },
  {
    label: '動態範圍（累積）',
    value: formatCumulativeDynamicRange(displayCumulative.value),
  },
  {
    label: '取樣率 / 位深',
    value:
      spec.value?.sampleRate
        ? `${(spec.value.sampleRate / 1000).toFixed(spec.value.sampleRate % 1000 === 0 ? 0 : 1)} kHz${spec.value.bitDepth ? ` / ${spec.value.bitDepth} Bit` : ''}`
        : '待解碼檢測',
  },
  {
    label: '編碼 / 位元率',
    value:
      [specCodecDisplayName(spec.value?.codec), spec.value?.bitrateKbps ? `${Math.round(spec.value.bitrateKbps)} kbps` : '']
        .filter(Boolean)
        .join(' · ') || '待解碼檢測',
  },
]);

onMounted(() => {
  // 面板開啟期間啟用原生頻譜 tap，關閉後依設定還原。
  void echoPlayer.setSpectrumTapEnabled?.(true);
  // 立即抓目前累積值，之後靠 320ms 遙測邊播邊更新。
  void echoPlayer
    .getLoudnessStats?.()
    .then((stats) => {
      if (stats) player.loudnessTelemetry = stats;
    })
    .catch(() => undefined);
});
onUnmounted(() => {
  void echoPlayer.setSpectrumTapEnabled?.(settings.spectrumBarsEnabled);
});
</script>

<template>
  <div
    class="absolute inset-0 z-[45] flex items-end justify-center"
    data-audio-analysis-panel
    @click="emit('close')"
  >
    <div
      class="w-full max-w-[440px] mx-3 mb-[calc(var(--safe-bottom)+16px)] rounded-[24px] bg-[var(--bg-card)] shadow-xl border border-[var(--hairline)] p-4 space-y-3"
      @click.stop
    >
      <div class="flex items-center justify-between">
        <div class="flex items-center gap-2">
          <Icon :icon="iconWaveSine" class="w-5 h-5 am-accent-text" />
          <span class="text-[15px] font-bold text-[var(--text-primary)]">音質分析</span>
          <span class="text-[11.5px] text-[var(--text-secondary)] tabular-nums">{{ specLabel }}</span>
        </div>
        <button
          type="button"
          class="w-8 h-8 rounded-full border-0 bg-[var(--bg-subtle)] text-[var(--text-secondary)] inline-flex items-center justify-center am-tap"
          aria-label="關閉音質分析"
          @click="echoSystem.haptic('light'); emit('close')"
        >
          <Icon :icon="iconX" class="w-4 h-4" />
        </button>
      </div>

      <!-- 即時頻譜（原生 tap 真資料） -->
      <div class="flex items-end gap-[3px] h-[72px] px-1" data-audio-analysis-spectrum>
        <div
          v-for="(v, i) in player.audioSpectrum"
          :key="i"
          class="flex-1 rounded-t-[3px] am-accent-bg transition-[height] duration-100"
          :style="{ height: `${Math.max(3, Math.round(v * 100))}%`, opacity: 0.35 + v * 0.65 }"
        />
      </div>
      <!-- 對數頻率軸：刻度隨 Nyquist 上限調整 -->
      <div class="relative h-4 mx-1" data-audio-analysis-axis>
        <span
          v-for="tick in axisTicks"
          :key="tick.hz"
          class="absolute -translate-x-1/2 text-[9.5px] text-[var(--text-tertiary)] tabular-nums"
          :style="{ left: `${Math.min(97, Math.max(3, tick.position * 100))}%` }"
        >
          {{ tick.label }}
        </span>
      </div>
      <p class="text-[10.5px] text-[var(--text-tertiary)] text-right m-0 tabular-nums">
        頻譜上限 {{ axisMaxLabel }}（取樣率 Nyquist）
      </p>
      <p v-if="!analysis.hasSignal" class="text-[11.5px] text-[var(--text-tertiary)] text-center m-0">
        播放中才有即時頻譜資料
      </p>

      <div class="divide-y divide-[var(--hairline)]">
        <div
          v-for="row in rows"
          :key="row.label"
          class="flex items-center justify-between py-2 text-[13px]"
        >
          <span class="text-[var(--text-secondary)]">{{ row.label }}</span>
          <span class="font-semibold text-[var(--text-primary)] tabular-nums">{{ row.value }}</span>
        </div>
      </div>
      <!-- 整合響度累積進度：邊播邊算，已分析比例即時更新 -->
      <div data-audio-analysis-loudness-progress>
        <div class="h-1.5 rounded-full bg-[var(--bg-subtle)] overflow-hidden">
          <div
            class="h-full rounded-full am-accent-bg transition-[width] duration-300"
            :style="{ width: `${loudnessProgressPct}%` }"
          />
        </div>
        <p class="text-[10.5px] text-[var(--text-tertiary)] text-right m-0 mt-1 tabular-nums">
          響度累積 {{ loudnessProgressPct }}%（邊播邊算，不用播完）
        </p>
      </div>
    </div>
  </div>
</template>
