<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { Icon } from '@iconify/vue';
import iconRefresh from '@iconify/icons-tabler/refresh';
import { useI18n } from '@/i18n';
import { echoSystem, motionCoverNative, type MotionCoverState } from '@/native/echoSystem';
import { usePlayerStore } from '@/stores/player';
import { useSettingsStore } from '@/stores/settings';
import { isLocalSong } from '@/services/playback/localOfflineGuard';
import {
  animatedArtworkRecordCount,
  animatedArtworkVersion,
  ensureAnimatedArtworkLoaded,
  isNativeMotionCoverFileForSong,
  motionCoverSourceForSong,
  refreshAnimatedArtworkCacheFiles,
} from '@/services/animatedArtwork/animatedArtwork';
import { useAnimatedArtworkFetch } from '@/composables/useAnimatedArtworkFetch';

/**
 * Motion-cover diagnostics (Settings + now-playing long-press sheet):
 * one screenshot should show where the chain is stuck — switches,
 * video permission, source (album-folder video vs fetched cache),
 * tall/square variant, lookup names, cache records, native owner /
 * priority, first frame, overlay visibility, playback state, region
 * and the last error with its Media3 code.
 */
const props = withDefaults(defineProps<{ active?: boolean }>(), { active: true });

const { t } = useI18n();
const player = usePlayerStore();
const settings = useSettingsStore();

const state = ref<MotionCoverState | null>(null);
const videoGranted = ref<boolean | null>(null);
const supported = motionCoverNative.isSupported();
let refreshTimer: ReturnType<typeof setInterval> | null = null;

void ensureAnimatedArtworkLoaded();

async function refresh() {
  // 重新偵測同步磁碟快取清單：來源判定與實際檔案一致。
  await refreshAnimatedArtworkCacheFiles();
  state.value = await motionCoverNative.getState();
  const perms = await echoSystem
    .checkLocalMediaPermissions()
    .catch(() => ({ audioGranted: false, videoGranted: false }));
  videoGranted.value = perms.videoGranted;
}

async function requestVideoPermission() {
  echoSystem.haptic('light');
  await echoSystem.requestLocalAudioPermission().catch(() => false);
  await refresh();
}

function startPolling() {
  stopPolling();
  void refresh();
  refreshTimer = setInterval(() => void refresh(), 2000);
}
function stopPolling() {
  if (refreshTimer) clearInterval(refreshTimer);
  refreshTimer = null;
}

watch(
  () => props.active,
  (active) => (active ? startPolling() : stopPolling()),
  { immediate: true },
);
onMounted(() => {
  if (props.active) startPolling();
});
onBeforeUnmount(stopPolling);

const song = computed(() => player.currentSong);
// 統一來源判定（與播放介面同一份）：有對應影片檔就認來源，
// 無來源只靜態；原生播放器殘留的上一首檔不算目前來源。
const source = computed(() => {
  void animatedArtworkVersion.value;
  if (!song.value || !isLocalSong(song.value)) {
    return motionCoverSourceForSong(null, false);
  }
  return motionCoverSourceForSong(song.value, settings.animatedArtworkEnabled);
});
const pair = computed(() => source.value.pair);
const found = computed(() => source.value.kind !== 'none');
const nativeStaleFile = computed(() => {
  const st = state.value;
  if (!st?.hasVideo || !st.fileName || !song.value) return '';
  return isNativeMotionCoverFileForSong(st.fileName, song.value, pair.value)
    ? ''
    : st.fileName;
});

// 抓取觸發（與歌曲選單／專輯頁同一條件）：診斷看到「來源：無」
// 時可直接在這裡抓，不必繞回專輯頁找入口。只在使用者按下時
// 連線，抓到存快取後 refresh 立即認來源、封面同框動起來。
const { fetchingArtwork, fetchAnimatedArtworkFor } = useAnimatedArtworkFetch();
const showFetchArtwork = computed(() => {
  const s = song.value;
  return Boolean(
    supported &&
      settings.animatedArtworkEnabled &&
      s &&
      isLocalSong(s) &&
      s.artist &&
      s.album,
  );
});
const fetchArtworkLabel = computed(() =>
  fetchingArtwork.value
    ? t('animatedArtwork.fetching')
    : found.value
      ? t('animatedArtwork.refetch')
      : t('animatedArtwork.fetch'),
);
async function onFetchArtwork() {
  const s = song.value;
  if (!s) return;
  echoSystem.haptic('light');
  await fetchAnimatedArtworkFor(s.artist, s.album);
  await refresh();
}

const sourceText = computed(() => {
  if (!song.value) return t('settings.motionCoverDiagNoSong');
  const name = source.value.fileName;
  if (source.value.kind === 'cache') {
    const label = source.value.fromCacheFile
      ? t('settings.motionCoverDiagSourceCacheFile')
      : t('settings.motionCoverDiagSourceCache');
    return name ? `${label} · ${name}` : label;
  }
  if (source.value.kind === 'local') {
    return name
      ? `${t('settings.motionCoverDiagSourceLocal')} · ${name}`
      : t('settings.motionCoverDiagSourceLocal');
  }
  return t('settings.motionCoverDiagSourceNone');
});

const variantText = computed(() => {
  const p = pair.value;
  if (!p.square && !p.tall) return '—';
  if (!p.fromCache) return t('settings.motionCoverDiagSourceLocal');
  const parts: string[] = [];
  if (p.tall && p.tall !== p.square) parts.push(t('settings.motionCoverDiagVariantTall'));
  if (p.square) parts.push(t('settings.motionCoverDiagVariantSquare'));
  return parts.join(' + ') || '—';
});

const fileText = computed(() => {
  if (!song.value) return t('settings.motionCoverDiagNoSong');
  if (!found.value) {
    // 無來源只靜態；原生殘留檔明標非目前歌曲，不誤認來源。
    return nativeStaleFile.value
      ? `${t('audioV26.motionCoverNone')}（${t('settings.motionCoverDiagStaleFile')} · ${nativeStaleFile.value}）`
      : t('audioV26.motionCoverNone');
  }
  const st = state.value;
  const nativeMatches = Boolean(st?.fileName) && !nativeStaleFile.value;
  const name =
    (nativeMatches ? st?.fileName : '') || source.value.fileName || '—';
  const parts = [name];
  if (nativeMatches && st?.sizeBytes && st.sizeBytes > 0) {
    parts.push(`${(st.sizeBytes / 1048576).toFixed(1)} MB`);
  }
  return parts.join(' · ');
});

const formatText = computed(() => {
  const st = state.value;
  if (!st || !found.value || nativeStaleFile.value) return '—';
  const parts: string[] = [];
  const codec = (st.videoCodecs || st.videoMime || '').replace('video/', '');
  if (codec) parts.push(codec);
  if (st.videoWidth && st.videoHeight) parts.push(`${st.videoWidth}×${st.videoHeight}`);
  if (st.srcScheme) parts.push(st.srcScheme);
  if (st.hasVideo) {
    parts.push(
      `track:${st.videoTrackSelected ? t('settings.motionCoverDiagYes') : t('settings.motionCoverDiagNo')}`,
    );
  }
  return parts.length ? parts.join(' · ') : '—';
});

const playbackText = computed(() => {
  if (!settings.motionCoverEnabled) return t('audioV26.motionCoverDisabled');
  const st = state.value;
  if (!found.value) return t('audioV26.motionCoverNone');
  if (st?.isPlaying) return t('audioV26.motionCoverPlaying');
  if (st?.failed || st?.error) return t('audioV26.motionCoverError');
  if (st?.playbackState === 2) return t('audioV26.motionCoverBuffering');
  return t('audioV26.motionCoverPaused');
});

const regionText = computed(() => {
  const st = state.value;
  if (!st?.hasVideo || !found.value || nativeStaleFile.value) return '—';
  const region = st.backdrop
    ? t('audioV26.motionCoverRegionFullscreen')
    : typeof window !== 'undefined' && window.innerWidth > window.innerHeight
      ? t('audioV26.motionCoverRegionLandscape')
      : t('audioV26.motionCoverRegionCover');
  const rect =
    st.rectWidth && st.rectHeight
      ? ` ${Math.round(st.rectWidth)}×${Math.round(st.rectHeight)}`
      : '';
  // Overlay 是否顯示有專列；這裡不再尾加「已暫停」與載入中矛盾。
  return `${region}${rect}`;
});

const errorText = computed(() => {
  const st = state.value;
  if (!st?.error?.trim()) return '—';
  return st.errorCode ? `${st.errorCode}: ${st.error.trim()}` : st.error.trim();
});

const yesNo = (v: boolean | undefined | null) =>
  v === null || v === undefined
    ? '—'
    : v
      ? t('settings.motionCoverDiagYes')
      : t('settings.motionCoverDiagNo');

const rows = computed(() => [
  {
    label: t('settings.motionCoverDiagEnabled'),
    value: settings.motionCoverEnabled
      ? t('settings.motionCoverDiagOn')
      : t('settings.motionCoverDiagOff'),
  },
  {
    label: t('animatedArtwork.settingsEnabled'),
    value: settings.animatedArtworkEnabled
      ? t('settings.motionCoverDiagOn')
      : t('settings.motionCoverDiagOff'),
  },
  {
    label: t('settings.motionCoverDiagVideoPermission'),
    value: yesNo(videoGranted.value),
  },
  { label: t('settings.motionCoverDiagSource'), value: sourceText.value },
  { label: t('settings.motionCoverDiagVariant'), value: variantText.value },
  { label: t('settings.motionCoverDiagFound'), value: fileText.value },
  {
    label: t('settings.motionCoverDiagLookup'),
    value: song.value ? `${song.value.artist || '—'}｜${song.value.album || '—'}` : '—',
  },
  {
    label: t('settings.motionCoverDiagCacheCount'),
    value: String(animatedArtworkRecordCount()),
  },
  { label: t('settings.motionCoverDiagFormat'), value: formatText.value },
  { label: t('settings.motionCoverDiagState'), value: playbackText.value },
  { label: t('settings.motionCoverDiagRegion'), value: regionText.value },
  {
    label: t('settings.motionCoverDiagOwner'),
    value: state.value?.owner
      ? `${state.value.owner} · ${state.value.priority ?? 0}`
      : '—',
  },
  {
    label: t('settings.motionCoverDiagFirstFrame'),
    value: yesNo(state.value?.firstFrameRendered),
  },
  {
    label: t('settings.motionCoverDiagOverlay'),
    value: yesNo(state.value?.overlayVisible),
  },
  {
    label: t('settings.motionCoverDiagClaims'),
    value: state.value?.claims || '—',
  },
  {
    label: t('settings.motionCoverDiagTakeover'),
    value: state.value?.takeoverLog || '—',
  },
  {
    label: t('settings.motionCoverDiagPlayer'),
    value: state.value
      ? `${state.value.playbackStateName || state.value.playbackState || 0} · playWhenReady ${yesNo(state.value.playWhenReady)} · surface ${yesNo(state.value.surfaceAvailable)}`
      : '—',
  },
  {
    label: t('settings.motionCoverDiagLoad'),
    value: state.value
      ? `${state.value.loadElapsedMs || 0}ms / ${state.value.loadRetries || 0}`
      : '—',
  },
  { label: t('settings.motionCoverDiagError'), value: errorText.value },
]);
</script>

<template>
  <div class="px-4 py-3 space-y-2.5" data-motion-cover-diagnostics>
    <div class="flex items-start justify-between gap-3">
      <div class="min-w-0">
        <div class="text-[14px] font-medium text-[var(--text-primary)] leading-snug">
          {{ t('settings.motionCoverDiagTitle') }}
        </div>
        <div class="text-[11px] text-[var(--text-secondary)] leading-snug mt-0.5">
          {{ t('settings.motionCoverDiagSub') }}
        </div>
      </div>
      <button
        type="button"
        class="shrink-0 inline-flex items-center gap-1 h-8 px-3 rounded-full bg-[var(--bg-subtle)] text-[12px] font-semibold am-accent-text border-0 am-tap"
        data-motion-cover-diag-refresh
        @click="refresh"
      >
        <Icon :icon="iconRefresh" class="w-3.5 h-3.5" />
        <span>{{ t('settings.motionCoverDiagRefresh') }}</span>
      </button>
    </div>
    <p
      v-if="!supported"
      class="text-[12px] text-[var(--text-secondary)] leading-relaxed m-0"
      data-motion-cover-diag-unsupported
    >
      {{ t('settings.motionCoverDiagUnsupported') }}
    </p>
    <dl
      v-else
      class="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1.5 text-[12.5px] m-0"
    >
      <template v-for="row in rows" :key="row.label">
        <dt class="text-[var(--text-secondary)] whitespace-nowrap">{{ row.label }}</dt>
        <dd
          class="text-right font-semibold text-[var(--text-primary)] m-0 break-all min-w-0"
          data-motion-cover-diag-row
        >
          {{ row.value }}
        </dd>
      </template>
    </dl>
    <button
      v-if="showFetchArtwork"
      type="button"
      class="w-full h-9 rounded-full bg-[var(--bg-subtle)] text-[12.5px] font-semibold am-accent-text border-0 am-tap disabled:opacity-50"
      :disabled="fetchingArtwork"
      data-motion-cover-diag-fetch
      @click="onFetchArtwork"
    >
      {{ fetchArtworkLabel }}
    </button>
    <button
      v-if="supported && videoGranted === false"
      type="button"
      class="w-full h-9 rounded-full bg-[var(--bg-subtle)] text-[12.5px] font-semibold am-accent-text border-0 am-tap"
      data-motion-cover-diag-request-permission
      @click="requestVideoPermission"
    >
      {{ t('settings.motionCoverDiagRequestPermission') }}
    </button>
  </div>
</template>
