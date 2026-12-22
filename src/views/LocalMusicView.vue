<script setup lang="ts">
import { computed, nextTick, onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import { Icon } from '@iconify/vue';
import iconChevronLeft from '@iconify/icons-tabler/chevron-left';
import iconRefresh from '@iconify/icons-tabler/refresh';
import iconFolderPlus from '@iconify/icons-tabler/folder-plus';
import iconMusic from '@iconify/icons-tabler/music';
import iconSearch from '@iconify/icons-tabler/search';
import iconX from '@iconify/icons-tabler/x';
import iconPlayerPlayFilled from '@iconify/icons-tabler/player-play-filled';
import iconShieldCheck from '@iconify/icons-tabler/shield-check';
import iconCurrentLocation from '@iconify/icons-tabler/current-location';
import type { LocalAudioTrackInfo } from '@/native/echoSystem';
import { echoSystem } from '@/native/echoSystem';
import { usePlayerStore } from '@/stores/player';
import { useUiStore } from '@/stores/ui';
import { localTrackToSong } from '@/desktop/localAudioHelper';
import SongRow from '@/components/SongRow.vue';
import {
  LOCAL_PREFS_KEY,
  LOCAL_SCAN_CACHE_KEY,
  dedupeTracks,
  filterTracks,
  findCurrentLocalIndex,
  groupByAlbum,
  groupByArtist,
  groupByFolder,
  normalizeSafFolders,
  parseScanCache,
  trackAlbum,
  trackArtist,
  trackTitle,
  type LocalGroup,
  type LocalSafFolder,
} from '@/services/localMusic/localLibrary';
import type { Song } from '@/types/music';

// 本地音樂內建曲庫頁（固定入口）。原「本地音樂」擴充套件仍保留在
// 商店可取得／開啟，兩者並存；掃描快取與 SAF 資料夾共用同一份儲存。
const router = useRouter();
const player = usePlayerStore();
const ui = useUiStore();

type TabId = 'songs' | 'albums' | 'artists' | 'folders';
const TABS: Array<{ id: TabId; label: string }> = [
  { id: 'songs', label: '歌曲' },
  { id: 'albums', label: '專輯' },
  { id: 'artists', label: '歌手' },
  { id: 'folders', label: '資料夾' },
];
const PAGE_SIZE = 100;

const tab = ref<TabId>('songs');
const tracks = ref<LocalAudioTrackInfo[]>([]);
const safFolders = ref<LocalSafFolder[]>([]);
const scanning = ref(false);
const loaded = ref(false);
const audioGranted = ref(false);
const videoGranted = ref(false);
const scannedAt = ref('');
const keyword = ref('');
const visibleLimit = ref(PAGE_SIZE);
const activeGroup = ref<LocalGroup | null>(null);
// Salt 式掃描設定：媒體來源（Android 媒體庫／自訂資料夾）、
// 60 秒以下不掃、屏蔽資料夾。與原套件共用同一份 prefs。
type SourceMode = 'both' | 'library' | 'custom';
const sourceMode = ref<SourceMode>('both');
const skipUnder60 = ref(true);
const blockedFolders = ref<string[]>([]);
const showScanSettings = ref(false);
const knownFolders = computed(() => {
  const map = new Map<string, number>();
  for (const tr of tracks.value) {
    const f = String(tr.folder || tr.relativePath || '').trim();
    if (f) map.set(f, (map.get(f) || 0) + 1);
  }
  for (const f of blockedFolders.value) if (!map.has(f)) map.set(f, 0);
  return [...map.entries()].map(([path, count]) => ({ path, count })).sort((a, b) => b.count - a.count);
});
async function saveScanPrefs() {
  const prefs = await loadPrefs();
  await echoSystem.kvSetJson(LOCAL_PREFS_KEY, {
    ...prefs,
    sourceMode: sourceMode.value,
    skipUnder60: skipUnder60.value,
    filterShort: skipUnder60.value,
    excludedFolders: blockedFolders.value,
    safFolders: safFolders.value,
  }).catch(() => {});
}
function toggleBlockedFolder(path: string) {
  blockedFolders.value = blockedFolders.value.includes(path)
    ? blockedFolders.value.filter((f) => f !== path)
    : [...blockedFolders.value, path];
  void saveScanPrefs();
}

const filtered = computed(() => filterTracks(tracks.value, keyword.value));
const groups = computed<LocalGroup[]>(() => {
  const artistDisplayOf = (t: LocalAudioTrackInfo) => player.displayArtistOf(toSong(t));
  if (tab.value === 'albums') return groupByAlbum(filtered.value, artistDisplayOf);
  if (tab.value === 'artists') return groupByArtist(filtered.value, artistDisplayOf);
  if (tab.value === 'folders') return groupByFolder(filtered.value);
  return [];
});
const visibleTracks = computed(() => filtered.value.slice(0, visibleLimit.value));
// 虛擬捲動：全部歌曲直接顯示，只渲染可視窗格。
const ROW_H = 64;
const allSongs = computed(() => filtered.value.map(toSong));
const listScrollRef = ref<HTMLElement | null>(null);
const virtualStart = ref(0);
const virtualSongs = computed(() => {
  const start = Math.max(0, virtualStart.value - 8);
  return allSongs.value.slice(start, start + 48).map((song, i) => ({ song, index: start + i }));
});
const virtualPadTop = computed(() => Math.max(0, virtualStart.value - 8) * ROW_H);
const virtualPadBottom = computed(() =>
  Math.max(0, allSongs.value.length - (Math.max(0, virtualStart.value - 8) + virtualSongs.value.length)) * ROW_H,
);
function onListScroll(e: Event) {
  const el = e.target as HTMLElement;
  const list = listScrollRef.value;
  if (!list) return;
  const offset = el.scrollTop - list.offsetTop;
  virtualStart.value = Math.max(0, Math.floor(offset / ROW_H));
}

function toSong(t: LocalAudioTrackInfo): Song {
  const song = localTrackToSong(t);
  return { ...song, title: trackTitle(t), artist: trackArtist(t), album: trackAlbum(t) };
}
const visibleSongs = computed(() => visibleTracks.value.map(toSong));
const groupSongs = computed(() => (activeGroup.value?.tracks || []).map(toSong));

async function loadPrefs(): Promise<Record<string, unknown>> {
  const prefs = await echoSystem
    .kvGetJson<Record<string, unknown>>(LOCAL_PREFS_KEY, {})
    .catch(() => ({}));
  return prefs && typeof prefs === 'object' ? (prefs as Record<string, unknown>) : {};
}

async function refreshPermissions() {
  const res = await echoSystem.checkLocalMediaPermissions().catch(() => ({
    audioGranted: false,
    videoGranted: false,
  }));
  audioGranted.value = res.audioGranted;
  videoGranted.value = res.videoGranted;
}

async function scan(autoRequestPermission: boolean) {
  if (scanning.value) return;
  scanning.value = true;
  try {
    await refreshPermissions();
    if (!audioGranted.value && autoRequestPermission) {
      await echoSystem.requestLocalAudioPermission().catch(() => false);
      await refreshPermissions();
    }
    if (sourceMode.value === 'custom' && !safFolders.value.length) {
      ui.showToast('媒體來源為自訂資料夾，請先選資料夾。');
      return;
    }
    if (!audioGranted.value && !safFolders.value.length) {
      ui.showToast('尚未取得本地音樂權限，請授權後重新掃描，或先選資料夾。');
      return;
    }
    const prefs = await loadPrefs();
    const res = await echoSystem.scanLocalAudio({
      // 60 秒以下不掃（Salt 預設），關閉則全掃
      minDurationSec: skipUnder60.value ? 60 : 0,
      limit: 2000,
      excludeRecordings: prefs.excludeRecordings !== false,
      // 媒體來源：媒體庫／自訂資料夾／兩者
      mediaLibrary: sourceMode.value !== 'custom',
      includeFolders: [],
      excludeFolders: blockedFolders.value,
      safTreeUris: sourceMode.value === 'library' ? [] : safFolders.value.map((s) => s.treeUri),
    });
    audioGranted.value = Boolean(res.granted) || audioGranted.value;
    tracks.value = dedupeTracks(res.tracks || []);
    scannedAt.value = new Date().toISOString().slice(0, 16).replace('T', ' ');
    visibleLimit.value = PAGE_SIZE;
    activeGroup.value = null;
    // 與原套件共用同一份掃描快取，兩邊資料一致、不重複。
    await echoSystem
      .kvSetJson(LOCAL_SCAN_CACHE_KEY, {
        tracks: tracks.value.slice(0, 2000),
        folders: res.folders || [],
        scannedAt: scannedAt.value,
      })
      .catch(() => {});
    ui.showToast(
      tracks.value.length ? `已找到 ${tracks.value.length} 首本地音樂` : '未找到本地音樂，可選資料夾再掃描一次。',
    );
  } catch {
    ui.showToast('掃描本地音樂失敗，請稍後再試。');
  } finally {
    scanning.value = false;
  }
}

async function pickFolder() {
  echoSystem.haptic('light');
  const res = await echoSystem.pickLocalAudioFolder().catch(() => ({ cancelled: true }) as Awaited<ReturnType<typeof echoSystem.pickLocalAudioFolder>>);
  if (res.cancelled || !res.treeUri) return;
  const entry: LocalSafFolder = {
    treeUri: res.treeUri,
    path: res.path || res.treeUri,
    label: res.label || res.path || '本機資料夾',
  };
  safFolders.value = normalizeSafFolders([...safFolders.value, entry]);
  const prefs = await loadPrefs();
  await echoSystem
    .kvSetJson(LOCAL_PREFS_KEY, { ...prefs, safFolders: safFolders.value })
    .catch(() => {});
  await scan(false);
}

async function removeSafFolder(treeUri: string) {
  safFolders.value = safFolders.value.filter((s) => s.treeUri !== treeUri);
  const prefs = await loadPrefs();
  await echoSystem
    .kvSetJson(LOCAL_PREFS_KEY, { ...prefs, safFolders: safFolders.value })
    .catch(() => {});
  ui.showToast('已移除該資料夾，重新掃描後生效。');
}

async function requestPermissionAndScan() {
  await echoSystem.requestLocalAudioPermission().catch(() => false);
  await refreshPermissions();
  if (audioGranted.value) {
    await scan(false);
  } else {
    ui.showToast('尚未取得本地音樂權限，請授權後重新掃描，或先選資料夾。');
  }
}

function playFrom(list: Song[], song: Song) {
  const idx = list.findIndex((s) => s.id === song.id);
  void player.playQueue(list, idx >= 0 ? idx : 0);
}
function playAll() {
  const list = filtered.value.map(toSong);
  if (list.length) void player.playQueue(list, 0);
}
function openGroup(g: LocalGroup) {
  echoSystem.haptic('light');
  activeGroup.value = g;
}
// 定位到當前播放歌曲：切回歌曲分頁、清搜尋、展開到該首，
// 平滑捲動置中並閃爍高亮。按鈕常駐可見；不在曲庫時點按給提示。
const locateFlashId = ref('');
let locateFlashTimer: ReturnType<typeof setTimeout> | null = null;
const currentLocalIndex = computed(() =>
  findCurrentLocalIndex(tracks.value, player.currentSong),
);
async function locateCurrentSong() {
  const idx = currentLocalIndex.value;
  if (idx < 0) {
    ui.showToast(
      player.currentSong
        ? '目前播放歌曲不在本地曲庫'
        : '目前沒有正在播放的歌曲',
    );
    return;
  }
  echoSystem.haptic('selection');
  tab.value = 'songs';
  activeGroup.value = null;
  keyword.value = '';
  virtualStart.value = idx;
  await nextTick();
  // 只用 scrollIntoView 一次捲動置中；先前再加 scrollTo 會互相打架，
  // 虛擬清單在捲動中重算窗格，目標列可能被卸載而定位失敗。
  const id = toSong(tracks.value[idx]).id;
  const el = document.querySelector(`[data-local-song-id="${CSS.escape(id)}"]`);
  el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  locateFlashId.value = id;
  if (locateFlashTimer) clearTimeout(locateFlashTimer);
  locateFlashTimer = setTimeout(() => { locateFlashId.value = ''; }, 1800);
}
function switchTab(id: TabId) {
  echoSystem.haptic('selection');
  tab.value = id;
  activeGroup.value = null;
  visibleLimit.value = PAGE_SIZE;
}

onMounted(async () => {
  const [cache, prefs] = await Promise.all([
    echoSystem.kvGetJson(LOCAL_SCAN_CACHE_KEY, null).catch(() => null),
    loadPrefs(),
  ]);
  const parsed = parseScanCache(cache);
  tracks.value = parsed.tracks;
  scannedAt.value = parsed.scannedAt;
  safFolders.value = normalizeSafFolders(prefs.safFolders);
  if (prefs.sourceMode === 'library' || prefs.sourceMode === 'custom' || prefs.sourceMode === 'both') {
    sourceMode.value = prefs.sourceMode;
  }
  skipUnder60.value = prefs.skipUnder60 !== false;
  blockedFolders.value = Array.isArray(prefs.excludedFolders)
    ? prefs.excludedFolders.filter((x): x is string => typeof x === 'string')
    : [];
  await refreshPermissions();
  loaded.value = true;
  // 不自動掃描：先顯示上次快取，使用者手動點「掃描」才掃。
});
</script>

<template>
  <div class="h-full flex flex-col relative" data-local-music-page>
    <header class="sticky-bar sticky-glass">
      <div class="h-11 px-3 flex items-center justify-between gap-2">
        <button
          type="button"
          class="min-h-[44px] min-w-[68px] flex items-center gap-0.5 text-[16px] font-medium am-accent-text bg-transparent border-0 px-1 am-tap shrink-0"
          @click="router.back()"
        >
          <Icon :icon="iconChevronLeft" class="w-6 h-6 shrink-0" />
          <span>返回</span>
        </button>
        <span class="flex-1 text-center text-[16.5px] font-semibold text-[var(--text-primary)] truncate">
          本地音樂
        </span>
        <span class="min-w-[68px] shrink-0" />
      </div>
    </header>

    <div class="flex-1 am-scroll px-4 pt-[calc(var(--safe-top)+52px)] pb-48" data-local-scroll @scroll.passive="onListScroll">
      <!-- 標題與操作 -->
      <div class="flex items-end justify-between gap-3 px-1 pt-2">
        <div class="min-w-0">
          <h1 class="text-[26px] font-bold tracking-tight text-[var(--text-primary)] m-0">本地音樂</h1>
          <p class="text-[12.5px] text-[var(--text-secondary)] mt-1 mb-0 tabular-nums">
            <template v-if="tracks.length">{{ tracks.length }} 首 · 本機離線播放</template>
            <template v-else>掃描本機音訊，或選資料夾加入曲庫</template>
            <template v-if="scannedAt"> · 上次掃描 {{ scannedAt }}</template>
          </p>
        </div>
        <button
          v-if="tracks.length"
          type="button"
          class="h-9.5 px-4 rounded-full am-accent-bg text-[var(--accent-fg)] text-[13px] font-semibold border-0 inline-flex items-center gap-1.5 shrink-0 am-tap"
          @click="playAll"
        >
          <Icon :icon="iconPlayerPlayFilled" class="w-3.5 h-3.5" />
          全部播放
        </button>
      </div>

      <div class="flex items-center gap-2 mt-4">
        <button
          type="button"
          class="flex-1 h-10 rounded-full bg-[var(--bg-card)] border border-[var(--hairline)] text-[13px] font-semibold text-[var(--text-primary)] inline-flex items-center justify-center gap-1.5 am-tap"
          :disabled="scanning"
          data-local-scan-btn
          @click="scan(true)"
        >
          <Icon :icon="iconRefresh" class="w-4 h-4 am-accent-text" :class="{ 'animate-spin': scanning }" />
          {{ scanning ? '掃描中…' : tracks.length ? '重新掃描' : '掃描本地音樂' }}
        </button>
        <button
          type="button"
          class="flex-1 h-10 rounded-full bg-[var(--bg-card)] border border-[var(--hairline)] text-[13px] font-semibold text-[var(--text-primary)] inline-flex items-center justify-center gap-1.5 am-tap"
          :disabled="scanning"
          data-local-pick-folder-btn
          @click="pickFolder"
        >
          <Icon :icon="iconFolderPlus" class="w-4 h-4 am-accent-text" />
          選資料夾
        </button>
      </div>

      <!-- Salt 式掃描設定 -->
      <button
        type="button"
        class="mt-2 w-full h-10 rounded-full bg-[var(--bg-card)] border border-[var(--hairline)] text-[13px] font-semibold text-[var(--text-primary)] inline-flex items-center justify-center gap-1.5 am-tap"
        data-local-scan-settings-btn
        @click="showScanSettings = !showScanSettings"
      >
        掃描設定（媒體來源 · 60 秒 · 屏蔽資料夾）
      </button>
      <div v-if="showScanSettings" class="mt-2 rounded-[22px] bg-[var(--bg-card)] shadow-xs p-4 space-y-4" data-local-scan-settings>
        <div>
          <div class="text-[13px] font-semibold text-[var(--text-primary)]">媒體來源</div>
          <div class="mt-2 grid grid-cols-3 gap-1 p-1 rounded-full bg-[var(--bg-subtle)]">
            <button v-for="m in ([['both','全部'],['library','Android 媒體庫'],['custom','自訂資料夾']] as const)" :key="m[0]" type="button"
              class="h-8.5 rounded-full border-0 text-[12.5px] font-semibold am-tap"
              :class="sourceMode === m[0] ? 'bg-[var(--bg-card)] text-[var(--text-primary)] shadow-xs' : 'bg-transparent text-[var(--text-secondary)]'"
              :data-local-source-mode="m[0]"
              @click="sourceMode = m[0]; saveScanPrefs()">{{ m[1] }}</button>
          </div>
          <p class="text-[11.5px] text-[var(--text-secondary)] mt-1.5 mb-0">自訂資料夾用下方「選資料夾」加入；改完重新掃描生效。</p>
        </div>
        <label class="flex items-center justify-between gap-3">
          <span class="text-[13px] font-semibold text-[var(--text-primary)]">60 秒以下不掃</span>
          <input v-model="skipUnder60" type="checkbox" class="w-5 h-5 accent-[var(--accent)]" data-local-skip-under-60 @change="saveScanPrefs" />
        </label>
        <div>
          <div class="text-[13px] font-semibold text-[var(--text-primary)]">屏蔽資料夾</div>
          <p v-if="!knownFolders.length" class="text-[11.5px] text-[var(--text-secondary)] mt-1 mb-0">掃描後這裡會列出資料夾，勾選即屏蔽。</p>
          <label v-for="f in knownFolders" :key="f.path" class="flex items-center justify-between gap-3 py-1.5">
            <span class="min-w-0 truncate text-[12.5px] text-[var(--text-primary)]">{{ f.path }}<span class="text-[var(--text-tertiary)]">（{{ f.count }} 首）</span></span>
            <input type="checkbox" class="w-5 h-5 shrink-0 accent-[var(--accent)]" :checked="blockedFolders.includes(f.path)" data-local-block-folder @change="toggleBlockedFolder(f.path)" />
          </label>
        </div>
      </div>

      <!-- 已選資料夾 -->
      <div v-if="safFolders.length" class="flex flex-wrap gap-2 mt-3">
        <span
          v-for="f in safFolders"
          :key="f.treeUri"
          class="inline-flex items-center gap-1.5 h-7.5 pl-3 pr-1.5 rounded-full bg-[var(--bg-subtle)] text-[12px] font-medium text-[var(--text-primary)] max-w-full"
        >
          <span class="truncate">{{ f.label }}</span>
          <button
            type="button"
            class="w-5.5 h-5.5 rounded-full border-0 bg-transparent text-[var(--text-secondary)] inline-flex items-center justify-center am-tap shrink-0"
            aria-label="移除資料夾"
            @click="removeSafFolder(f.treeUri)"
          >
            <Icon :icon="iconX" class="w-3.5 h-3.5" />
          </button>
        </span>
      </div>

      <!-- 影片權限提示（動態封面用） -->
      <div
        v-if="loaded && audioGranted && !videoGranted"
        class="mt-3 rounded-[18px] bg-[var(--bg-card)] border border-[var(--hairline)] px-4 py-3 flex items-center gap-3"
      >
        <Icon :icon="iconShieldCheck" class="w-5 h-5 am-accent-text shrink-0" />
        <p class="flex-1 text-[12.5px] leading-relaxed text-[var(--text-secondary)] m-0">
          尚未取得影片權限，專輯資料夾裡的動態封面影片可能找不到。
        </p>
        <button
          type="button"
          class="h-8 px-3.5 rounded-full am-accent-bg text-[var(--accent-fg)] text-[12.5px] font-semibold border-0 shrink-0 am-tap"
          @click="requestPermissionAndScan"
        >
          授權
        </button>
      </div>

      <!-- 搜尋 -->
      <div v-if="tracks.length" class="mt-4 flex items-center gap-2 h-10 px-3.5 rounded-full bg-[var(--bg-subtle)]">
        <Icon :icon="iconSearch" class="w-4 h-4 text-[var(--text-tertiary)] shrink-0" />
        <input
          v-model="keyword"
          type="search"
          placeholder="搜尋歌曲、專輯或歌手"
          class="flex-1 min-w-0 bg-transparent border-0 outline-none text-[14px] text-[var(--text-primary)]"
          @input="visibleLimit = PAGE_SIZE"
        />
        <button
          v-if="keyword"
          type="button"
          class="border-0 bg-transparent text-[var(--text-secondary)] inline-flex am-tap shrink-0"
          aria-label="清除搜尋"
          @click="keyword = ''"
        >
          <Icon :icon="iconX" class="w-4 h-4" />
        </button>
      </div>

      <!-- 分頁 -->
      <div v-if="tracks.length && !activeGroup" class="mt-4 grid grid-cols-4 gap-1 p-1 rounded-full bg-[var(--bg-subtle)]" data-local-tabs>
        <button
          v-for="t in TABS"
          :key="t.id"
          type="button"
          class="h-8.5 rounded-full border-0 text-[13px] font-semibold am-tap"
          :class="tab === t.id ? 'bg-[var(--bg-card)] text-[var(--text-primary)] shadow-xs' : 'bg-transparent text-[var(--text-secondary)]'"
          @click="switchTab(t.id)"
        >
          {{ t.label }}
        </button>
      </div>

      <!-- 群組詳情 -->
      <template v-if="activeGroup">
        <button
          type="button"
          class="mt-4 inline-flex items-center gap-0.5 text-[14px] font-medium am-accent-text bg-transparent border-0 p-0 am-tap"
          @click="activeGroup = null"
        >
          <Icon :icon="iconChevronLeft" class="w-5 h-5" />
          {{ TABS.find((t) => t.id === tab)?.label }}
        </button>
        <div class="flex items-center gap-3.5 mt-3 px-1">
          <div class="w-[64px] h-[64px] rounded-[14px] overflow-hidden bg-[var(--bg-subtle)] shrink-0 flex items-center justify-center">
            <img v-if="activeGroup.coverUrl" :src="activeGroup.coverUrl" :alt="activeGroup.title" class="w-full h-full object-cover" />
            <Icon v-else :icon="iconMusic" class="w-6 h-6 text-[var(--text-tertiary)]" />
          </div>
          <div class="min-w-0">
            <div class="text-[17px] font-bold text-[var(--text-primary)] leading-snug line-clamp-2">{{ activeGroup.title }}</div>
            <div class="text-[12.5px] text-[var(--text-secondary)] mt-0.5">{{ activeGroup.subtitle }}</div>
          </div>
        </div>
        <div class="mt-3 rounded-[22px] bg-[var(--bg-card)] shadow-xs overflow-hidden">
          <div
            v-for="(song, i) in groupSongs"
            :key="song.id"
            :data-local-song-id="song.id"
            :class="{ 'local-locate-flash': locateFlashId === song.id }"
          >
            <SongRow :song="song" :index="i" show-duration @play="playFrom(groupSongs, $event)" />
          </div>
        </div>
      </template>

      <!-- 空狀態 -->
      <div
        v-else-if="loaded && !tracks.length && !scanning"
        class="mt-6 rounded-[22px] bg-[var(--bg-card)] px-5 py-8 text-center shadow-xs space-y-3"
        data-local-empty
      >
        <Icon :icon="iconMusic" class="w-10 h-10 text-[var(--text-tertiary)] mx-auto" />
        <div class="text-[15px] font-semibold text-[var(--text-primary)]">
          {{ audioGranted ? '還沒有本地歌曲' : '需要授權才能讀取本地音樂' }}
        </div>
        <p class="text-[12.5px] leading-relaxed text-[var(--text-secondary)] m-0">
          <template v-if="audioGranted">
            掃描後仍找不到的話，用「選資料夾」直接指定存放音樂的資料夾。
          </template>
          <template v-else>
            授權讀取音訊與影片後即可掃描本機曲庫；也可以不授權，直接選資料夾加入。
          </template>
        </p>
        <div class="flex items-center justify-center gap-2 pt-1">
          <button
            type="button"
            class="h-9.5 px-4.5 rounded-full am-accent-bg text-[var(--accent-fg)] text-[13px] font-semibold border-0 am-tap"
            @click="audioGranted ? scan(false) : requestPermissionAndScan()"
          >
            {{ audioGranted ? '重新掃描' : '授權並掃描' }}
          </button>
          <button
            type="button"
            class="h-9.5 px-4.5 rounded-full bg-[var(--bg-subtle)] text-[var(--text-primary)] text-[13px] font-semibold border-0 am-tap"
            @click="pickFolder"
          >
            選資料夾
          </button>
        </div>
      </div>

      <div v-else-if="scanning && !tracks.length" class="mt-6 rounded-[22px] bg-[var(--bg-card)] p-6 text-center text-[13px] text-[var(--text-secondary)] shadow-xs">
        正在掃描本地音樂…
      </div>

      <!-- 歌曲清單 -->
      <template v-else-if="tab === 'songs'">
        <div v-if="allSongs.length" ref="listScrollRef" class="mt-4 rounded-[22px] bg-[var(--bg-card)] shadow-xs overflow-hidden" data-local-song-list>
          <div :style="{ height: virtualPadTop + 'px' }" aria-hidden="true" />
          <div
            v-for="{ song, index } in virtualSongs"
            :key="song.id"
            :data-local-song-id="song.id"
            :class="{ 'local-locate-flash': locateFlashId === song.id }"
            :style="{ height: ROW_H + 'px', overflow: 'hidden' }"
          >
            <SongRow :song="song" :index="index" show-duration @play="playFrom(allSongs, $event)" />
          </div>
          <div :style="{ height: virtualPadBottom + 'px' }" aria-hidden="true" />
        </div>
        <p v-else class="mt-6 text-center text-[13px] text-[var(--text-secondary)]">找不到符合的歌曲。</p>
      </template>

      <!-- 專輯／歌手／資料夾分組 -->
      <template v-else>
        <div v-if="groups.length" class="mt-4 grid grid-cols-2 gap-3" data-local-group-grid>
          <button
            v-for="g in groups"
            :key="g.key"
            type="button"
            class="rounded-[20px] bg-[var(--bg-card)] border-0 shadow-xs p-3 text-left am-tap"
            @click="openGroup(g)"
          >
            <div class="aspect-square rounded-[14px] overflow-hidden bg-[var(--bg-subtle)] flex items-center justify-center">
              <img v-if="g.coverUrl" :src="g.coverUrl" :alt="g.title" loading="lazy" class="w-full h-full object-cover" />
              <Icon v-else :icon="iconMusic" class="w-8 h-8 text-[var(--text-tertiary)]" />
            </div>
            <div class="mt-2.5 text-[13.5px] font-semibold text-[var(--text-primary)] leading-snug line-clamp-2">{{ g.title }}</div>
            <div class="text-[11.5px] text-[var(--text-secondary)] mt-0.5 truncate tabular-nums">{{ g.subtitle }}</div>
          </button>
        </div>
        <p v-else class="mt-6 text-center text-[13px] text-[var(--text-secondary)]">找不到符合的項目。</p>
      </template>
    </div>

    <!-- 定位到當前播放歌曲 -->
    <button
      v-if="tracks.length"
      type="button"
      class="local-locate-btn am-tap"
      :class="{ 'has-mini': Boolean(player.currentSong), 'is-unavailable': currentLocalIndex < 0 }"
      aria-label="定位到當前播放歌曲"
      data-local-locate-btn
      @click="locateCurrentSong"
    >
      <Icon :icon="iconCurrentLocation" class="w-5 h-5" />
      <span>定位</span>
    </button>
  </div>
</template>

<style scoped>
.local-locate-btn {
  position: absolute;
  right: 16px;
  /* 避開 tabbar＋迷你播放器（與歌單頁 locate-fab 同公式）；
     寫死 96px 時正好被迷你播放器蓋住，看不到也點不到。 */
  bottom: calc(var(--safe-bottom) + var(--tabbar-height) + 22px);
  z-index: 25;
  transition: bottom 320ms var(--spring-ease);
  height: 40px;
  padding: 0 14px;
  border-radius: 999px;
  border: 0.5px solid var(--hairline);
  background: var(--bg-card);
  color: var(--text-primary);
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 13px;
  font-weight: 600;
  box-shadow: 0 10px 28px rgba(0, 0, 0, 0.28);
}
.local-locate-btn.has-mini {
  bottom: calc(var(--safe-bottom) + var(--tabbar-height) + var(--miniplayer-height) + 32px);
}
.local-locate-btn.is-unavailable {
  opacity: 0.55;
}
@media (min-width: 768px) {
  .local-locate-btn {
    bottom: calc(var(--safe-bottom) + 24px);
  }
  .local-locate-btn.has-mini {
    bottom: calc(var(--safe-bottom) + var(--miniplayer-height) + 30px);
  }
}
.local-locate-flash {
  animation: local-locate-flash 1.8s ease;
  border-radius: 14px;
}
@keyframes local-locate-flash {
  0%, 55% { background: color-mix(in srgb, var(--accent) 26%, transparent); }
  100% { background: transparent; }
}
</style>
