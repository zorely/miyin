<script setup lang="ts">
/**
 * 投送選單（1.0.8）：AirPlay / DLNA / Chromecast 並列，進「⋯」選單。
 *
 * - AirPlay：原生 mDNS 裝置發現 + 音訊投送（1.0.10，44.1 kHz ALAC）。
 * - DLNA：沿用 player.castCurrentToDlna（本地檔案、目前播放曲目）。
 * - Chromecast：沿用 echoPlayer.startChromecast（目前播放曲目資訊）。
 */
import { computed, ref } from 'vue';
import { Icon } from '@iconify/vue';
import iconBroadcast from '@iconify/icons-tabler/broadcast';
import iconDeviceSpeaker from '@iconify/icons-tabler/device-speaker';
import iconDeviceTv from '@iconify/icons-tabler/device-tv';
import iconChevronDown from '@iconify/icons-tabler/chevron-down';
import iconSearch from '@iconify/icons-tabler/search';
import type { Song } from '@/types/music';
import { usePlayerStore } from '@/stores/player';
import { useUiStore } from '@/stores/ui';
import { useI18n } from '@/i18n';
import { echoSystem, type AirPlayDevice, type DlnaRenderer } from '@/native/echoSystem';
import { echoPlayer, type ChromecastDeviceInfo } from '@/native/echoPlayer';

const props = defineProps<{ song: Song; isCurrent: boolean }>();

const player = usePlayerStore();
const ui = useUiStore();
const { t } = useI18n();

type CastProtocol = 'airplay' | 'dlna' | 'chromecast';
const openProtocol = ref<CastProtocol | null>(null);

const airplayDevices = ref<AirPlayDevice[]>([]);
const dlnaRenderers = ref<DlnaRenderer[]>([]);
const chromecastDevices = ref<ChromecastDeviceInfo[]>([]);
const searching = ref<CastProtocol | null>(null);
const searched = ref<Record<CastProtocol, boolean>>({
  airplay: false,
  dlna: false,
  chromecast: false,
});
const busyId = ref('');

const protocols = computed<
  Array<{ id: CastProtocol; title: string; sub: string; icon: typeof iconBroadcast; badge: string }>
>(() => [
  {
    id: 'airplay',
    title: t('cast.airplay'),
    sub: t('cast.airplaySub'),
    icon: iconBroadcast,
    badge: 'bg-[#007aff]/12 text-[#007aff]',
  },
  {
    id: 'dlna',
    title: t('cast.dlna'),
    sub: t('cast.dlnaSub'),
    icon: iconDeviceTv,
    badge: 'bg-[#34c759]/12 text-[#2fb350]',
  },
  {
    id: 'chromecast',
    title: t('cast.chromecast'),
    sub: t('cast.chromecastSub'),
    icon: iconDeviceSpeaker,
    badge: 'bg-[#ff9500]/12 text-[#e08200]',
  },
]);

function kindLabel(device: AirPlayDevice): string {
  if (device.kind === 'homepod') return t('cast.kindHomepod');
  if (device.kind === 'apple-tv') return t('cast.kindAppleTv');
  if (device.kind === 'mac') return t('cast.kindMac');
  return t('cast.kindAirplay');
}

async function toggle(protocol: CastProtocol) {
  echoSystem.haptic('selection');
  if (openProtocol.value === protocol) {
    openProtocol.value = null;
    return;
  }
  openProtocol.value = protocol;
  if (!searched.value[protocol]) await search(protocol);
}

async function search(protocol: CastProtocol) {
  searching.value = protocol;
  try {
    if (protocol === 'airplay') {
      const res = await echoSystem.discoverAirPlayDevices();
      airplayDevices.value = res.devices;
      if (res.error) ui.showToast(res.error, 3200);
    } else if (protocol === 'dlna') {
      const res = await echoSystem.discoverDlnaRenderers();
      dlnaRenderers.value = res.renderers;
      if (res.error) ui.showToast(res.error, 3200);
    } else {
      const res = await echoPlayer.discoverChromecast();
      chromecastDevices.value = res.devices;
      if (res.error) ui.showToast(res.error, 3200);
    }
  } finally {
    searching.value = null;
    searched.value[protocol] = true;
  }
}

/** AirPlay 音訊投送尚未完成：如實提示，不假裝能投。 */
async function onAirPlayDevice(device: AirPlayDevice) {
  echoSystem.haptic('light');
  if (!props.isCurrent) {
    ui.showToast(t('cast.needCurrent'), 3200);
    return;
  }
  const song = player.currentSong || props.song;
  busyId.value = device.id;
  try {
    const res = await echoSystem.startAirPlayCast(device.id, {
      title: song.title || '',
      artist: song.artist || '',
      album: song.album || '',
      durationMs: Math.round((song.duration || 0) * 1000),
    });
    ui.showToast(
      res.ok ? t('cast.castTo', { name: res.deviceName || device.name }) : res.error || t('cast.failed'),
      3600,
    );
  } finally {
    busyId.value = '';
  }
}

async function onDlnaRenderer(renderer: DlnaRenderer) {
  if (!props.isCurrent) {
    ui.showToast(t('cast.needCurrent'), 3200);
    return;
  }
  busyId.value = renderer.id;
  try {
    const ok = await player.castCurrentToDlna(renderer);
    if (!ok) ui.showToast(t('cast.failed'), 3200);
  } finally {
    busyId.value = '';
  }
}

async function onChromecastDevice(device: ChromecastDeviceInfo) {
  if (!props.isCurrent) {
    ui.showToast(t('cast.needCurrent'), 3200);
    return;
  }
  const song = player.currentSong || props.song;
  busyId.value = device.id;
  try {
    const res = await echoPlayer.startChromecast({
      deviceId: device.id,
      sampleRateCapHz: 96000,
      useProcessedAudio: false,
      format: 'flac',
      title: song.title || '',
      artist: song.artist || '',
      album: song.album || '',
      durationMs: Math.round((song.duration || 0) * 1000),
      originalFilePath: song.localFilePath || '',
      originalMimeType: '',
    });
    ui.showToast(
      res.ok ? t('cast.castTo', { name: res.deviceName || device.name }) : res.error || t('cast.failed'),
      3200,
    );
  } finally {
    busyId.value = '';
  }
}
</script>

<template>
  <div
    class="rounded-[20px] bg-[var(--bg-card)] border border-[var(--hairline)] overflow-hidden divide-y divide-[var(--hairline)] shadow-xs"
    data-cast-menu
  >
    <div class="px-4 pt-3 pb-1 text-[12px] font-semibold text-[var(--text-secondary)]">
      {{ t('cast.title') }}
    </div>
    <div v-for="protocol in protocols" :key="protocol.id" :data-cast-protocol="protocol.id">
      <button
        type="button"
        class="cast-row am-tap"
        :aria-expanded="openProtocol === protocol.id"
        @click="toggle(protocol.id)"
      >
        <span class="flex items-center gap-2.5 min-w-0">
          <span class="cast-row-icon" :class="protocol.badge">
            <Icon :icon="protocol.icon" class="w-4 h-4" />
          </span>
          <span class="min-w-0 text-left">
            <span class="block truncate">{{ protocol.title }}</span>
            <span class="block truncate text-[11px] text-[var(--text-secondary)]">{{ protocol.sub }}</span>
          </span>
        </span>
        <Icon
          :icon="iconChevronDown"
          class="w-4 h-4 text-[var(--text-tertiary)] shrink-0 transition-transform"
          :class="{ 'rotate-180': openProtocol === protocol.id }"
        />
      </button>

      <div v-if="openProtocol === protocol.id" class="px-4 pb-3 space-y-1.5">
        <p v-if="protocol.id === 'airplay'" class="text-[11.5px] leading-snug text-[var(--text-secondary)]" data-cast-airplay-dev>
          {{ t('cast.airplayDev') }}
        </p>
        <button
          type="button"
          class="cast-search-btn am-tap disabled:opacity-50"
          :disabled="searching === protocol.id"
          :data-cast-search="protocol.id"
          @click="search(protocol.id)"
        >
          <Icon :icon="iconSearch" class="w-3.5 h-3.5" :class="{ 'animate-pulse': searching === protocol.id }" />
          {{ searching === protocol.id ? t('cast.searching') : t('cast.search') }}
        </button>

        <template v-if="protocol.id === 'airplay'">
          <p v-if="searched.airplay && !searching && !airplayDevices.length" class="cast-empty">
            {{ t('cast.noDevices') }}
          </p>
          <button
            v-for="device in airplayDevices"
            :key="device.id"
            type="button"
            class="cast-device am-tap"
            data-cast-airplay-device
            @click="onAirPlayDevice(device)"
          >
            <span class="min-w-0 truncate">{{ device.name }}</span>
            <span class="shrink-0 text-[11px] text-[var(--text-secondary)]">{{ kindLabel(device) }}</span>
          </button>
        </template>

        <template v-else-if="protocol.id === 'dlna'">
          <p v-if="searched.dlna && !searching && !dlnaRenderers.length" class="cast-empty">
            {{ t('cast.noDevices') }}
          </p>
          <button
            v-for="renderer in dlnaRenderers"
            :key="renderer.id"
            type="button"
            class="cast-device am-tap disabled:opacity-50"
            :disabled="busyId === renderer.id"
            data-cast-dlna-device
            @click="onDlnaRenderer(renderer)"
          >
            <span class="min-w-0 truncate">{{ t('cast.castTo', { name: renderer.name }) }}</span>
            <span v-if="renderer.modelName" class="shrink-0 text-[11px] text-[var(--text-secondary)]">
              {{ renderer.modelName }}
            </span>
          </button>
        </template>

        <template v-else>
          <p v-if="searched.chromecast && !searching && !chromecastDevices.length" class="cast-empty">
            {{ t('cast.noDevices') }}
          </p>
          <button
            v-for="device in chromecastDevices"
            :key="device.id"
            type="button"
            class="cast-device am-tap disabled:opacity-50"
            :disabled="busyId === device.id"
            data-cast-chromecast-device
            @click="onChromecastDevice(device)"
          >
            <span class="min-w-0 truncate">{{ t('cast.castTo', { name: device.name }) }}</span>
            <span v-if="device.modelName" class="shrink-0 text-[11px] text-[var(--text-secondary)]">
              {{ device.modelName }}
            </span>
          </button>
        </template>
      </div>
    </div>
  </div>
</template>

<style scoped>
.cast-row {
  width: 100%;
  min-height: 52px;
  padding: 6px 14px;
  background: transparent;
  border: 0;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  font-size: 14.5px;
  font-weight: 500;
  color: var(--text-primary);
}
.cast-row-icon {
  width: 28px;
  height: 28px;
  border-radius: 8px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}
.cast-search-btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 32px;
  padding: 0 12px;
  border: 0;
  border-radius: 999px;
  background: var(--bg-subtle);
  color: var(--text-primary);
  font-size: 12px;
  font-weight: 600;
}
.cast-device {
  width: 100%;
  min-height: 40px;
  padding: 6px 12px;
  border: 0;
  border-radius: 12px;
  background: var(--bg-subtle);
  color: var(--text-primary);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  font-size: 13.5px;
  text-align: left;
}
.cast-empty {
  font-size: 12px;
  color: var(--text-tertiary);
}
</style>
