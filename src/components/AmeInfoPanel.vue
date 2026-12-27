<script setup lang="ts">
/**
 * 1.0.40 Ame 資訊面板（原創實現，版面感覺參考效果圖）：
 * 逐首音質檢查、專輯資訊表、地區上架狀態與 storefront、
 * 高解析封面入口。所有聯網都由使用者點擊觸發；
 * 本地檔案逐首檢查零聯網，播放不因本地區檢查而聯網。
 */
import { computed, ref } from 'vue';
import type { Song } from '@/types/music';
import { useSettingsStore } from '@/stores/settings';
import { useUiStore } from '@/stores/ui';
import { echoSystem } from '@/native/echoSystem';
import { nativeHttpRequest } from '@/native/echoHttp';
import { kugouApi } from '@/services/kugou/kugouEngine';
import { isLocalSong } from '@/services/playback/localOfflineGuard';
import {
  isrcSourceLabel,
  musicBrainzThrottle,
  resolveIsrc,
} from '@/services/isrc/isrcLookup';
import {
  normalizeMatchText,
  searchItunes,
  type ItunesAlbum,
} from '@/services/itunes/itunesClient';
import {
  artworkEntryState,
  browserStorefrontSignals,
  buildAlbumInfoRows,
  checkTrackQuality,
  detectStorefront,
  fetchAlbumCatalogInfo,
  fetchRegionAvailability,
  hiResArtworkUrl,
  planRegionPlayback,
  REGION_STATE_LABELS,
  STOREFRONT_REGIONS,
  trackQualitySummary,
  type AlbumCatalogInfo,
  type RegionAvailability,
  type RegionPlaybackPlan,
  type TrackQualitySummary,
} from '@/services/ame/ameInfo';
import QualityBadgeRow from './QualityBadgeRow.vue';

const props = withDefaults(
  defineProps<{
    songs: Song[];
    title: string;
    artist?: string;
    mode?: 'album' | 'playlist' | 'song';
    itunesAlbum?: ItunesAlbum | null;
    company?: string;
    genre?: string;
    releaseDate?: string;
    defaultOpen?: boolean;
  }>(),
  {
    artist: '',
    mode: 'album',
    itunesAlbum: null,
    company: '',
    genre: '',
    releaseDate: '',
    defaultOpen: true,
  },
);

const emit = defineEmits<{
  'region-play': [plan: RegionPlaybackPlan];
}>();

const settings = useSettingsStore();
const ui = useUiStore();
const open = ref(props.defaultOpen);

const isAlbum = computed(() => props.mode === 'album');
// 1.0.43 單曲模式同專輯顯示全套（資訊表／地區／封面）；歌單維持精簡
const showFull = computed(() => props.mode !== 'playlist');
const albumName = computed(() => props.songs[0]?.album || props.title);
const artistName = computed(() => props.artist || props.songs[0]?.artist || '');

// storefront：設定優先，其次語系／時區偵測；都沒有明說未知。
const storefront = computed(() =>
  detectStorefront({
    settingCountry: settings.itunesEnabled ? settings.itunesCountry : null,
    ...browserStorefrontSignals(),
  }),
);

// ---- 逐首音質檢查 ----
const checked = ref<Record<string, TrackQualitySummary>>({});
const checking = ref<Record<string, boolean>>({});
const checkingAll = ref(false);

function songKey(song: Song, idx: number): string {
  return `${song.hash || song.id || idx}-${idx}`;
}
function summaryOf(song: Song, idx: number): TrackQualitySummary {
  return checked.value[songKey(song, idx)] || trackQualitySummary(song);
}
const checkedDetails = computed(() =>
  props.songs
    .map((song, idx) => ({
      key: songKey(song, idx),
      title: song.title,
      detail: checked.value[songKey(song, idx)]?.detail || '',
    }))
    .filter((row) => row.detail),
);
async function checkOne(song: Song, idx: number) {
  const key = songKey(song, idx);
  if (checking.value[key]) return;
  checking.value = { ...checking.value, [key]: true };
  try {
    const result = await checkTrackQuality(song, {
      fetchEnriched: (s) => kugouApi.getSongEnrichedMeta(s),
    });
    checked.value = { ...checked.value, [key]: result };
  } finally {
    checking.value = { ...checking.value, [key]: false };
  }
}
async function checkAll() {
  if (checkingAll.value) return;
  checkingAll.value = true;
  try {
    // 逐首依序查，避免一次打爆目錄介面；本地曲目零聯網直接回規格。
    for (const [idx, song] of props.songs.entries()) {
      await checkOne(song, idx);
    }
  } finally {
    checkingAll.value = false;
  }
}

// ---- 專輯資訊表 ----
const catalog = ref<AlbumCatalogInfo | null>(null);
const lookedUpIsrc = ref('');
const lookedUpIsrcSource = ref('');
const infoChecking = ref(false);
const infoMessage = ref('');

const infoRows = computed(() =>
  buildAlbumInfoRows({
    songs: props.songs,
    albumName: albumName.value,
    artist: artistName.value,
    company: props.company,
    genre: props.genre,
    releaseDate: props.releaseDate,
    itunesAlbum: props.itunesAlbum,
    catalog: catalog.value,
    lookedUpIsrc: lookedUpIsrc.value,
    lookedUpIsrcSource: lookedUpIsrcSource.value,
  }),
);

async function fetchJson(url: string, headers?: Record<string, string>): Promise<any> {
  const res = await nativeHttpRequest({
    method: 'GET',
    url,
    headers: { Accept: 'application/json', 'User-Agent': 'Mein/1.0.43 (https://github.com/zorely/miyin)', ...headers },
    readTimeoutMs: 12000,
  });
  if (res.status < 200 || res.status >= 300) throw new Error(`http:${res.status}`);
  return JSON.parse(res.body);
}

/** 使用者點擊才查：UPC／廠牌目錄資料 + 無本地標籤時的 ISRC。 */
async function checkAlbumInfo() {
  if (infoChecking.value) return;
  infoChecking.value = true;
  infoMessage.value = '';
  try {
    const [catalogResult, isrcResult] = await Promise.all([
      fetchAlbumCatalogInfo(albumName.value, artistName.value, fetchJson, musicBrainzThrottle),
      props.songs[0] && !props.songs.some((s) => s.isrc)
        ? resolveIsrc(props.songs[0])
        : Promise.resolve(null),
    ]);
    catalog.value = catalogResult;
    if (isrcResult) {
      lookedUpIsrc.value = isrcResult.isrc;
      lookedUpIsrcSource.value = isrcSourceLabel(isrcResult.source);
    }
    if (!catalogResult && !isrcResult) {
      infoMessage.value = '公開目錄查不到更多資料，缺的欄位留空，不編造';
    }
  } catch {
    infoMessage.value = '查詢失敗，缺的欄位留空，不編造';
  } finally {
    infoChecking.value = false;
  }
}

// ---- 地區上架狀態 ----
const regionList = ref<RegionAvailability[]>([]);
const regionChecking = ref(false);
const regionMessage = ref('');

function regionStateOf(code: string): RegionAvailability | undefined {
  return regionList.value.find((r) => r.code === code);
}
async function checkRegions() {
  if (regionChecking.value) return;
  regionChecking.value = true;
  regionMessage.value = '';
  try {
    const collectionId =
      props.itunesAlbum?.collectionId ||
      props.songs.find((s) => s.itunesCollectionId)?.itunesCollectionId;
    const trackId = props.songs.find((s) => s.itunesTrackId)?.itunesTrackId;
    regionList.value = await fetchRegionAvailability(
      {
        collectionId,
        trackId: collectionId ? undefined : trackId,
        albumName: albumName.value,
        artist: artistName.value,
        expectedTrackCount: isAlbum.value ? props.songs.length || undefined : undefined,
      },
      (url) => fetchJson(url),
    );
  } catch {
    regionMessage.value = '地區查詢失敗，狀態未知，不編造';
  } finally {
    regionChecking.value = false;
  }
}

/** 依地區匹配播放：先明說計畫，無資源不播，有資源播實際拿到的。 */
async function playByRegion() {
  if (!regionList.value.length) await checkRegions();
  const plan = planRegionPlayback({
    storefront: storefront.value.code,
    availability: regionList.value,
    hasLocalResource: props.songs.some((s) => isLocalSong(s)),
    hasOnlineResource: props.songs.some((s) => Boolean(s.hash) && !s.isGray),
  });
  ui.showToast(plan.message, 3600);
  if (plan.playable) emit('region-play', plan);
}

// ---- 高解析封面入口 ----
const coverUrl = ref('');
const coverSearching = ref(false);
const coverMessage = ref('');
// 1.0.43：只在使用者按搜尋、真的取得連結後才顯示結果；
// 不以 iTunes artwork 預填（未搜尋就露空白圖框＋裸長 URL 的根因）。
const coverEntry = computed(() => artworkEntryState(coverUrl.value));

async function searchHiResCover() {
  if (coverSearching.value) return;
  coverSearching.value = true;
  coverMessage.value = '';
  try {
    const known = hiResArtworkUrl(props.itunesAlbum?.artworkUrlHiRes || props.itunesAlbum?.artworkUrl);
    if (known) {
      coverUrl.value = known;
      return;
    }
    if (!settings.itunesEnabled) {
      coverMessage.value = 'iTunes 資料已在設定中關閉，無法搜尋高解析封面';
      return;
    }
    const res = await searchItunes(`${artistName.value} ${albumName.value}`.trim(), {
      country: settings.itunesCountry,
    });
    const hit =
      res.albums.find(
        (a) => normalizeMatchText(a.collectionName) === normalizeMatchText(albumName.value),
      ) || null;
    if (hit?.artworkUrlHiRes) {
      coverUrl.value = hiResArtworkUrl(hit.artworkUrlHiRes);
    } else {
      coverMessage.value = '查不到高解析封面，不給假連結';
    }
  } catch {
    coverMessage.value = '搜尋失敗，高解析封面未知';
  } finally {
    coverSearching.value = false;
  }
}
async function copyCoverUrl() {
  if (!coverEntry.value.available) return;
  try {
    await navigator.clipboard.writeText(coverEntry.value.url);
    ui.showToast('已複製高解析封面連結');
  } catch {
    ui.showToast('複製失敗，請再試一次', 3200);
  }
}
</script>

<template>
  <section class="ame-panel" data-ame-panel>
    <button
      type="button"
      class="ame-panel-head am-tap"
      data-ame-panel-toggle
      @click="open = !open"
    >
      <span>{{ isAlbum ? '專輯資訊與音質' : '音質與地區資訊' }}</span>
      <span class="ame-panel-chevron" aria-hidden="true">{{ open ? '⌃' : '⌄' }}</span>
    </button>

    <div v-if="open" class="ame-panel-body">
      <QualityBadgeRow :songs="songs" align="start" />

      <!-- 逐首音質檢查 -->
      <div class="ame-block" data-ame-track-quality>
        <div class="ame-block-head">
          <div>
            <h3>逐首音質檢查</h3>
            <p>點一首看實際規格與目錄最高可用檔位，不看宣傳標籤</p>
          </div>
          <button
            type="button"
            class="ame-chip-btn am-tap"
            :disabled="checkingAll || !songs.length"
            data-ame-check-all
            @click="checkAll"
          >{{ checkingAll ? '檢查中…' : '檢查全部' }}</button>
        </div>
        <div class="ame-card">
          <button
            v-for="(song, idx) in songs"
            :key="songKey(song, idx)"
            type="button"
            class="ame-track-row am-tap"
            data-ame-track-row
            @click="checkOne(song, idx)"
          >
            <span class="ame-track-title">{{ idx + 1 }}. {{ song.title }}</span>
            <span
              class="ame-track-quality"
              :class="`is-${summaryOf(song, idx).state}`"
              data-ame-track-quality-label
            >{{ checking[songKey(song, idx)] ? '檢查中…' : summaryOf(song, idx).label }}</span>
          </button>
          <p v-if="!songs.length" class="ame-empty">尚無曲目可檢查</p>
        </div>
        <p
          v-for="row in checkedDetails"
          :key="row.key"
          class="ame-detail"
          data-ame-track-detail
        >{{ row.title }}：{{ row.detail }}</p>
      </div>

      <!-- 專輯資訊表 -->
      <div v-if="showFull" class="ame-block" data-ame-album-info>
        <div class="ame-block-head">
          <h3>專輯資訊</h3>
          <button
            type="button"
            class="ame-chip-btn am-tap"
            :disabled="infoChecking"
            data-ame-check-info
            @click="checkAlbumInfo"
          >{{ infoChecking ? '查詢中…' : '查詢公開資料' }}</button>
        </div>
        <div v-if="infoRows.length" class="ame-card">
          <div
            v-for="row in infoRows"
            :key="row.key"
            class="ame-info-row"
            :data-ame-info-row="row.key"
          >
            <span class="ame-info-label">{{ row.label }}</span>
            <span class="ame-info-value">
              {{ row.value || '未知' }}
              <small v-if="row.source">（{{ row.source }}）</small>
            </span>
          </div>
        </div>
        <p v-if="infoMessage" class="ame-detail">{{ infoMessage }}</p>
      </div>

      <!-- 地區上架狀態 + storefront -->
      <div class="ame-block" data-ame-region>
        <div class="ame-block-head">
          <div>
            <h3>地區上架狀態</h3>
            <p data-ame-storefront>
              目前地區：{{ storefront.code ? `${storefront.label}（${storefront.code}，來源：${storefront.source}）` : '未知（偵測不到，不編造）' }}
            </p>
          </div>
          <button
            v-if="showFull"
            type="button"
            class="ame-chip-btn am-tap"
            :disabled="regionChecking"
            data-ame-check-region
            @click="checkRegions"
          >{{ regionChecking ? '查詢中…' : '查詢地區' }}</button>
        </div>
        <div v-if="showFull" class="ame-region-row">
          <span
            v-for="region in STOREFRONT_REGIONS"
            :key="region.code"
            class="ame-region-chip"
            :class="`is-${regionStateOf(region.code)?.state || 'unknown'}`"
            :data-ame-region-chip="region.code"
          >
            <i aria-hidden="true" />
            {{ region.label }}<template v-if="regionStateOf(region.code)"> · {{ REGION_STATE_LABELS[regionStateOf(region.code)!.state] }}</template>
          </span>
        </div>
        <p v-if="showFull" class="ame-detail">綠＝完整上架　黃＝缺歌　灰＝未上架／未知；未查詢前一律未知</p>
        <p v-if="regionMessage" class="ame-detail">{{ regionMessage }}</p>
        <button
          v-if="showFull"
          type="button"
          class="ame-chip-btn am-tap"
          data-ame-region-play
          @click="playByRegion"
        >依地區匹配播放</button>
      </div>

      <!-- 高解析封面入口 -->
      <div v-if="showFull" class="ame-block" data-ame-cover>
        <button
          type="button"
          class="ame-cover-btn am-tap"
          :disabled="coverSearching"
          data-ame-search-cover
          @click="searchHiResCover"
        >{{ coverSearching ? '搜尋中…' : '搜尋高解析封面' }}</button>
        <div v-if="coverEntry.available" class="ame-cover-result" data-ame-cover-result>
          <img
            :src="coverEntry.url"
            :alt="`${title} 高解析封面`"
            referrerpolicy="no-referrer"
            @error="coverUrl = ''; coverMessage = '高解析封面載入失敗，連結未顯示'"
          />
          <div class="ame-cover-actions">
            <span class="ame-cover-label">高解析封面已取得</span>
            <button type="button" class="ame-chip-btn am-tap" data-ame-copy-cover @click="copyCoverUrl">
              複製連結
            </button>
          </div>
        </div>
        <p v-else class="ame-detail">{{ coverMessage || coverEntry.message }}</p>
      </div>
    </div>
  </section>
</template>

<style scoped>
.ame-panel {
  padding: 8px 20px 4px;
  color: var(--text-primary);
  /* 1.0.43：捲動定位避開 absolute 頂欄（safe-top＋頂欄高），
     地區膠囊不再被頂欄壓住只露下半。 */
  scroll-margin-top: calc(var(--safe-top, 0px) + 56px);
}
.ame-block {
  scroll-margin-top: calc(var(--safe-top, 0px) + 56px);
}
.ame-panel-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  width: 100%;
  padding: 10px 0 2px;
  background: transparent;
  border: 0;
  color: inherit;
  font-size: 17px;
  font-weight: 700;
}
.ame-panel-chevron {
  color: var(--text-secondary);
  font-size: 15px;
}
.ame-block {
  margin-top: 18px;
}
.ame-block-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 10px;
}
.ame-block h3 {
  margin: 0;
  font-size: 20px;
  font-weight: 700;
}
.ame-block-head p {
  margin: 3px 0 0;
  font-size: 13px;
  color: var(--text-secondary);
}
.ame-card {
  border-radius: 18px;
  background: var(--bg-card, rgba(127, 127, 127, 0.12));
  padding: 6px 16px;
}
.ame-track-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
  width: 100%;
  padding: 13px 0;
  background: transparent;
  border: 0;
  border-bottom: 0.5px solid var(--separator, rgba(127, 127, 127, 0.25));
  color: inherit;
  text-align: left;
  font-size: 15px;
}
.ame-track-row:last-child {
  border-bottom: 0;
}
.ame-track-title {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--text-secondary);
}
.ame-track-quality {
  flex-shrink: 0;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}
.ame-track-quality.is-unknown,
.ame-track-quality.is-failed,
.ame-track-quality.is-unavailable {
  color: var(--text-secondary);
  font-weight: 500;
}
.ame-info-row {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 16px;
  padding: 12px 0;
  border-bottom: 0.5px solid var(--separator, rgba(127, 127, 127, 0.25));
  font-size: 15px;
}
.ame-info-row:last-child {
  border-bottom: 0;
}
.ame-info-label {
  flex-shrink: 0;
  color: var(--text-secondary);
}
.ame-info-value {
  text-align: right;
  overflow-wrap: anywhere;
}
.ame-info-value small {
  color: var(--text-secondary);
}
.ame-chip-btn {
  flex-shrink: 0;
  padding: 7px 14px;
  border: 0;
  border-radius: 999px;
  background: var(--bg-subtle, rgba(127, 127, 127, 0.16));
  color: var(--accent, #fa2d48);
  font-size: 13.5px;
  font-weight: 600;
}
.ame-chip-btn:disabled {
  opacity: 0.5;
}
.ame-region-row {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
.ame-region-chip {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  padding: 8px 14px;
  border-radius: 999px;
  background: var(--bg-card, rgba(127, 127, 127, 0.12));
  font-size: 14.5px;
  font-weight: 600;
}
.ame-region-chip i {
  width: 9px;
  height: 9px;
  border-radius: 50%;
  background: #8e8e93;
}
.ame-region-chip.is-available i {
  background: #30d158;
}
.ame-region-chip.is-partial i {
  background: #ffd60a;
}
.ame-detail {
  margin: 8px 0 0;
  font-size: 12.5px;
  line-height: 1.6;
  color: var(--text-secondary);
  overflow-wrap: anywhere;
}
.ame-empty {
  margin: 0;
  padding: 14px 0;
  color: var(--text-secondary);
  font-size: 14px;
}
.ame-cover-btn {
  width: 100%;
  height: 52px;
  border: 0;
  border-radius: 16px;
  background: var(--accent, #fa2d48);
  color: #fff;
  font-size: 17px;
  font-weight: 700;
}
.ame-cover-btn:disabled {
  opacity: 0.55;
}
.ame-cover-result {
  margin-top: 12px;
}
.ame-cover-result img {
  width: 100%;
  aspect-ratio: 1;
  object-fit: cover;
  border-radius: 16px;
  display: block;
  background: var(--bg-subtle, rgba(127, 127, 127, 0.16));
}
.ame-cover-actions {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-top: 10px;
}
.ame-cover-label {
  font-size: 13.5px;
  font-weight: 600;
  color: var(--text-secondary);
}
</style>
