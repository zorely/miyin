<script setup lang="ts">
import { computed, defineAsyncComponent, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { Icon } from '@iconify/vue';
import iconChevronLeft from '@iconify/icons-tabler/chevron-left';
import iconPlayerPlayFilled from '@iconify/icons-tabler/player-play-filled';
import iconArrowsShuffle from '@iconify/icons-tabler/arrows-shuffle';
import iconDisc from '@iconify/icons-tabler/disc';
import iconChevronRight from '@iconify/icons-tabler/chevron-right';
import iconPlaylistAdd from '@iconify/icons-tabler/playlist-add';
import iconPlus from '@iconify/icons-tabler/plus';
import iconMovie from '@iconify/icons-tabler/movie';
import iconDownload from '@iconify/icons-tabler/download';
import type { AlbumDetail, Song } from '@/types/music';
import { kugouApi } from '@/services/kugou/kugouEngine';
import { navigateToArtistRef } from '@/services/playback/artistNavigation';
import { usePlayerStore } from '@/stores/player';
import { useUiStore } from '@/stores/ui';
import { usePluginsStore } from '@/stores/plugins';
import HrBadge from '@/components/HrBadge.vue';
import DolbyAtmosBadge from '@/components/DolbyAtmosBadge.vue';
import { albumIsDolbyAtmos, albumIsHiFi, albumIsHr } from '@/utils/albumBadges';
import { hasAppleDigitalMasterEvidence } from '@/services/playback/hiResBadge';
import { useI18n } from '@/i18n';
import { echoSystem } from '@/native/echoSystem';
import { isDesktopUiMode } from '@/platform/runtime';
import SongRow from '@/components/SongRow.vue';
import AlbumMetaLine from '@/components/AlbumMetaLine.vue';
import FluidCoverBackground from '@/components/FluidCoverBackground.vue';
import { resolveFluidTheme } from '@/utils/playerUi';
import MotionCover from '@/components/MotionCover.vue';
import { MOTION_COVER_PRIORITY } from '@/utils/motionCover';
import { coverUrlAtSize, pickCoverUrl } from '@/utils/coverImage';
import { normalizeCoverUrl } from '@/services/cover/artwork';
import { useSettingsStore } from '@/stores/settings';
import { isLocalSong } from '@/services/playback/localOfflineGuard';
import {
  formatArtistDisplayName,
  formatItunesPrice,
  formatReleaseDate,
  isExplicitItunes,
  normalizeMatchText,
  searchItunes,
  type ItunesAlbum,
} from '@/services/itunes/itunesClient';
import { ensureItunesMetaLoaded, getItunesMetaOverride } from '@/services/itunes/itunesMeta';
import { useCoverTheme } from '@/composables/useCoverTheme';
import { useAnimatedArtworkFetch } from '@/composables/useAnimatedArtworkFetch';
import {
  animatedArtworkVersion,
  ensureAnimatedArtworkLoaded,
  motionCoverSourceForSong,
  pickMotionCoverSrc,
} from '@/services/animatedArtwork/animatedArtwork';
import { convertToTraditional, convertToTraditionalChars, ensureZhConvertLoaded, zhConvertVersion } from '@/utils/zhConvert';
const DesktopPlaylistHero = defineAsyncComponent(() => import('@/desktop/DesktopPlaylistHero.vue'));
const DesktopSongTable = defineAsyncComponent(() => import('@/desktop/DesktopSongTable.vue'));

const route = useRoute();
const router = useRouter();
const player = usePlayerStore();
const ui = useUiStore();
const settings = useSettingsStore();
const plugins = usePluginsStore();
const { t } = useI18n();
const isDesktop = computed(() => isDesktopUiMode());

const albumId = computed(() => decodeURIComponent(String(route.params.id || '')));
const fallbackName = computed(() => String(route.query.name || ''));
const fallbackCover = computed(() => String(route.query.cover || ''));
const fallbackArtist = computed(() => String(route.query.artist || ''));
const fallbackArtistId = computed(() => String(route.query.artistId || ''));

const album = ref<AlbumDetail | null>(null);
const loading = ref(true);
const introExpanded = ref(false);
const scrollTop = ref(0);
const albumMotionReady = ref(false);
// 1.0.32：iTunes 專輯全欄位（本地 tag 優先、缺才補），顯示依勾選。
const itunesAlbum = ref<ItunesAlbum | null>(null);
const showItunes = computed(() => settings.itunesDisplay);
async function loadItunesAlbum() {
  itunesAlbum.value = null;
  if (!settings.itunesEnabled) return;
  const name = album.value?.name || fallbackName.value;
  const artist = album.value?.artist || fallbackArtist.value;
  if (!name) return;
  try {
    const res = await searchItunes(`${artist} ${name}`.trim(), {
      country: settings.itunesCountry,
    });
    itunesAlbum.value =
      res.albums.find(
        (a) => normalizeMatchText(a.collectionName) === normalizeMatchText(name),
      ) ||
      res.albums.find(
        (a) => normalizeMatchText(a.artistName) === normalizeMatchText(artist),
      ) ||
      null;
  } catch {
    itunesAlbum.value = null; // 查不到留空不編造
  }
}

// Display-layer Traditional conversion only: English titles/artists stay
// exactly as-is, Simplified characters become Taiwan Traditional.
const displayTitle = computed(() => {
  void zhConvertVersion.value;
  return convertToTraditionalChars(album.value?.name || fallbackName.value || 'Album');
});
void ensureItunesMetaLoaded();
const songs = computed(() => album.value?.songs || []);
// Album hero / motion header are large surfaces: iTunes override cover
// first, otherwise the large cover tier (local original, remote upgraded).
const displayCover = computed(() => {
  const overrideCover = songs.value
    .map((s) => getItunesMetaOverride(s)?.coverDataUrl)
    .find(Boolean);
  if (overrideCover) return overrideCover;
  const songCover = songs.value.find((s) => s.coverUrl || s.coverThumbUrl);
  const raw = album.value?.coverUrl || fallbackCover.value || '';
  if (raw) return coverUrlAtSize(normalizeCoverUrl(raw), 1080);
  return songCover ? pickCoverUrl(songCover, 420) : '';
});
const displayReleaseDate = computed(
  () =>
    formatReleaseDate(album.value?.releaseDate || album.value?.publishDate) ||
    album.value?.publishDate?.slice(0, 4) ||
    itunesAlbum.value?.releaseDate ||
    '',
);
const displayGenre = computed(
  () => album.value?.genre || album.value?.language || itunesAlbum.value?.genre || '',
);
const displayLanguage = computed(() => album.value?.language || ''); // 1.0.29 粵語等語言與類型分開顯示
const displayArtist = computed(() => {
  void zhConvertVersion.value;
  const local = convertToTraditionalChars(album.value?.artist || fallbackArtist.value || '');
  const english = showItunes.value.englishName
    ? album.value?.artistEnglishName || album.value?.songs?.[0]?.artistEnglishName
    : '';
  return formatArtistDisplayName(local, english);
});
const displayIntro = computed(() => {
  void zhConvertVersion.value;
  return album.value?.intro ? convertToTraditional(album.value.intro) : '';
});
// 1.0.29 製作資訊：本地 tag 優先彙總，缺的留空不編造
const creditRows = computed(() => {
  const pick = (key: 'composer' | 'lyricist' | 'producer' | 'arranger') =>
    [...new Set(songs.value.map((s) => s[key]).filter(Boolean))].join('、');
  return [
    { label: '演出藝人', value: displayArtist.value },
    { label: '作曲', value: pick('composer') },
    { label: '作詞', value: pick('lyricist') },
    { label: '製作', value: pick('producer') },
    { label: '編曲', value: pick('arranger') },
    { label: '類型', value: showItunes.value.genre ? displayGenre.value : '' },
    { label: '發行', value: showItunes.value.releaseDate ? displayReleaseDate.value : '' },
  ].filter((r) => r.value);
});
const { themeStyle, palette: coverPalette } = useCoverTheme(displayCover);
const displayArtistId = computed(() => album.value?.artistId || fallbackArtistId.value || '');

// Motion-cover album header (v2.6.2, Apple Music behaviour): when a
// local track of this album carries an album-folder motion video, the
// header is a full-width video with a bottom gradient melting into
// the page background; the track list sits below the gradient.
// v2.6.3: aspect-fit (whole frame, never cropped) over a blurred
// extension of the static cover. No motion video -> the classic
// square cover hero below, also aspect-fit over the blurred fill.
watch(
  () => songs.value.find((s) => s.motionCover)?.motionCover || '',
  () => {
    albumMotionReady.value = false;
  },
);
const albumMotionCoverSrc = computed(() => {
  if (!settings.motionCoverEnabled || isDesktop.value) return '';
  // 專輯頁 uber header 用直式 tall（全寬 3:4 貼頂），缺版退回方形。
  return pickMotionCoverSrc(albumMotionCoverPair.value, 'tall');
});
const albumMotionIsTall = computed(
  () =>
    albumMotionCoverPair.value.fromCache &&
    Boolean(albumMotionCoverPair.value.tall) &&
    albumMotionCoverSrc.value === albumMotionCoverPair.value.tall,
);

// ---- v2.8.1 第 19 條：Apple Music 動態封面抓取 ----
// 本地專輯沒有動態影片時提供「抓動態封面」入口（已有本地影片或
// 已抓過則顯示重新抓取）。只在使用者主動點擊時連線；抓到的方形／
// 直式 mp4 存 App 快取，之後播放讀本地檔。查詢用原始標籤的
// 歌手＋專輯名（不經繁簡轉換）。
void ensureAnimatedArtworkLoaded();
const { fetchingArtwork, fetchAnimatedArtworkFor } = useAnimatedArtworkFetch();
// 抓取與查詢都優先用本地歌曲標籤，與播放時以 song.artist／
// song.album 查詢同一組名稱；專輯物件／路由參數可能是顯示名
// 或資料夾名，拿來存 mapping 會讓播放查不到（v2.8.2）。
const albumQueryArtist = computed(
  () =>
    songs.value.find((s) => isLocalSong(s) && s.artist)?.artist ||
    album.value?.artist ||
    fallbackArtist.value ||
    songs.value[0]?.artist ||
    '',
);
const albumQueryName = computed(
  () =>
    songs.value.find((s) => isLocalSong(s) && s.album)?.album ||
    album.value?.name ||
    fallbackName.value ||
    songs.value[0]?.album ||
    '',
);
const albumHasLocalSongs = computed(() => songs.value.some((s) => isLocalSong(s)));
const albumLocalMotionCover = computed(
  () => songs.value.find((s) => s.motionCover && isLocalSong(s))?.motionCover || '',
);
// 統一來源判定（與播放介面／診斷同一份）：本地明確封面影片
// 優先，快取有對應檔就認來源，無來源只靜態不亂載入。
const albumMotionSource = computed(() => {
  void animatedArtworkVersion.value;
  return motionCoverSourceForSong(
    {
      motionCover: albumLocalMotionCover.value,
      artist: albumQueryArtist.value,
      album: albumQueryName.value,
    },
    settings.animatedArtworkEnabled,
  );
});
const albumMotionCoverPair = computed(() => albumMotionSource.value.pair);
const showFetchArtwork = computed(
  () =>
    !isDesktop.value &&
    settings.animatedArtworkEnabled &&
    albumHasLocalSongs.value &&
    Boolean(albumQueryArtist.value && albumQueryName.value),
);
const fetchArtworkLabel = computed(() =>
  fetchingArtwork.value
    ? t('animatedArtwork.fetching')
    : albumMotionSource.value.kind !== 'none'
      ? t('animatedArtwork.refetch')
      : t('animatedArtwork.fetch'),
);
function onFetchArtwork() {
  echoSystem.haptic('light');
  void fetchAnimatedArtworkFor(albumQueryArtist.value, albumQueryName.value);
}
watch(albumMotionCoverSrc, () => {
  albumMotionReady.value = false;
});
// 1.0.37：專輯影片就緒就登記無縫來源，迷你播放器展開也走同一支。
watch([albumMotionCoverSrc, albumMotionReady], ([src, ready]) => {
  if (src && ready && !ui.nowPlayingOpen) {
    ui.seamlessCover = { src, rect: ui.seamlessCover?.src === src ? ui.seamlessCover.rect : null, videoTime: 0, ready: true };
  }
});

// Group by disc only when the source carries disc numbers.
const discGroups = computed(() => {
  if (!songs.value.some((s) => s.discNumber)) return null;
  const groups = new Map<number, Song[]>();
  for (const song of songs.value) {
    const disc = song.discNumber || 1;
    if (!groups.has(disc)) groups.set(disc, []);
    groups.get(disc)!.push(song);
  }
  return [...groups.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([disc, list]) => ({
      disc,
      // v2.7：碟內依曲號排序（無曲號者保持原順序排後）。
      list: [...list].sort((x, y) => (x.trackNumber || 9999) - (y.trackNumber || 9999)),
    }));
});

const compactTitleOpacity = computed(() => Number(Math.max(0, Math.min(1, (scrollTop.value - 200) / 40)).toFixed(3)));
const headerGlassActive = computed(() => scrollTop.value > 180);

function onScroll(e: Event) {
  scrollTop.value = (e.target as HTMLElement)?.scrollTop ?? 0;
}

async function loadAlbum() {
  loading.value = true;
  introExpanded.value = false;
  try {
    album.value = await kugouApi.getAlbumDetail(albumId.value);
  } catch {
    album.value = null;
  } finally {
    loading.value = false;
  }
  void loadItunesAlbum();
}

const seamlessHold = computed(
  () =>
    Boolean(albumMotionCoverSrc.value) &&
    ui.seamlessCover?.src === albumMotionCoverSrc.value,
);
function captureSeamlessCover() {
  // 1.0.37 無縫展開：登記專輯 header 矩形＋影片來源＋Web 秒數，
  // 播放頁以同一原生影片 FLIP 展開（不從迷你播放器跳）。
  const header = document.querySelector('[data-album-motion-header]');
  const rect = header?.getBoundingClientRect();
  const video = header?.querySelector('video') as HTMLVideoElement | null;
  if (albumMotionCoverSrc.value && rect && rect.width > 40) {
    ui.seamlessCover = {
      src: albumMotionCoverSrc.value,
      rect: { left: rect.left, top: rect.top, width: rect.width, height: rect.height },
      videoTime: video?.currentTime || 0,
      ready: albumMotionReady.value,
    };
    return true;
  }
  return false;
}
function expandToNowPlaying() {
  if (!captureSeamlessCover()) {
    ui.seamlessCover = null;
    const pill = document.querySelector('.mini-pill');
    const rect = pill?.getBoundingClientRect();
    ui.miniPlayerRect = rect
      ? { left: rect.left, top: rect.top, width: rect.width, height: rect.height }
      : null;
  }
  ui.openNowPlaying('cover');
}

function playAll() {
  if (!songs.value.length) return;
  echoSystem.haptic('medium');
  void player.playQueue(songs.value, 0);
  expandToNowPlaying();
}

function shufflePlay() {
  if (!songs.value.length) return;
  echoSystem.haptic('medium');
  const idx = Math.floor(Math.random() * songs.value.length);
  void player.playQueue(songs.value, idx, 'shuffle');
  expandToNowPlaying();
}

// 1.0.8 專輯徽章：Digital Master 有證據才顯示（多數曲目檔案標記），
// Lossless/Hi-Res/Atmos 由 AlbumMetaLine 依實際規格多數判定。
const albumIsAdm = computed(
  () =>
    songs.value.length > 0 &&
    songs.value.filter((song) => hasAppleDigitalMasterEvidence(song)).length * 2 >
      songs.value.length,
);
// 音質全列：專輯有什麼顯示什麼，依曲目實際規格彙總（多數判定、
// 有證據才標）：Atmos / 保真壓縮 / HR 或 HiFi / Apple Digital Master。
const albumQuality = computed(() => {
  const atmos = albumIsDolbyAtmos(songs.value);
  const hr = albumIsHr(songs.value);
  const hifi = !hr && albumIsHiFi(songs.value);
  return {
    atmos,
    lossless: hr || hifi,
    hr,
    hifi,
    adm: albumIsAdm.value,
    any: atmos || hr || hifi || albumIsAdm.value,
  };
});
// 底部發行資訊：發行日期/公司/曲數總時長，有資料才顯示不編造。
const albumCompany = computed(() => album.value?.company?.trim() || '');
const albumTotalDurationText = computed(() => {
  const totalSec = songs.value.reduce((sum, song) => sum + (Number(song.duration) || 0), 0);
  if (!totalSec) return '';
  const h = Math.floor(totalSec / 3600);
  const m = Math.round((totalSec % 3600) / 60);
  return h > 0 ? `${h} 小時 ${m} 分鐘` : `${m} 分鐘`;
});
async function downloadAlbum() {
  if (!songs.value.length) return;
  echoSystem.haptic('light');
  if (plugins.hasMediaDownloader) {
    await plugins.enqueueMediaDownload(songs.value, displayTitle.value);
  } else {
    ui.openSongActions(songs.value[0]);
  }
}

function playSong(song: Song) {
  const idx = songs.value.findIndex((s) => s.id === song.id && s.hash === song.hash);
  void player.playQueue(songs.value, idx >= 0 ? idx : 0);
}

async function openArtist() {
  if (!displayArtist.value) return;
  echoSystem.haptic('light');
  await navigateToArtistRef(
    { id: displayArtistId.value, name: displayArtist.value },
    router,
    ui,
    { resolving: t('artist.resolving'), notFound: t('artist.notFound') },
  );
}

onMounted(() => {
  void ensureZhConvertLoaded();
  void loadAlbum();
});
watch(albumId, () => void loadAlbum());
</script>

<template>
  <div class="h-full flex flex-col relative bg-[var(--bg-canvas)] detail-themed" :style="themeStyle" data-album-detail>
    <!-- v2.5 flowing cover-colour background (breathing orbs over the
         dominant-colour gradient; static under reduced-motion/low battery) -->
    <FluidCoverBackground
      v-if="coverPalette && !isDesktop"
      :active="true"
      :colors="coverPalette.fluidColors"
      :theme="resolveFluidTheme(settings.fluidThemeMode, settings.isDark)"
      :animated="settings.fluidDynamicEnabled"
      data-album-fluid-bg
    />
    <header v-if="!isDesktop" class="sticky-bar album-top-bar relative z-[1]" :class="{ 'sticky-glass': headerGlassActive }">
      <div class="h-10 px-3 flex items-center justify-between gap-2">
        <button
          type="button"
          class="flex items-center gap-0.5 text-[15.5px] font-medium am-accent-text bg-transparent border-0 p-1 am-tap shrink-0"
          @click="router.back()"
        >
          <Icon :icon="iconChevronLeft" class="w-6 h-6" />
          <span>{{ t('common.back') }}</span>
        </button>
        <span
          class="text-[16px] font-bold truncate flex-1 text-center text-[var(--text-primary)] pointer-events-none"
          :style="{ opacity: compactTitleOpacity }"
        >
          {{ displayTitle }}
        </span>
        <div class="flex items-center justify-end shrink-0">
          <button
            v-if="songs.length"
            type="button"
            class="w-9 h-9 rounded-full bg-transparent border-0 flex items-center justify-center am-accent-text am-tap"
            :aria-label="t('song.download')"
            data-album-download-btn
            @click="downloadAlbum"
          >
            <Icon :icon="iconDownload" class="w-5 h-5" />
          </button>
          <button
            v-if="songs.length"
            type="button"
            class="w-9 h-9 rounded-full bg-transparent border-0 flex items-center justify-center am-accent-text am-tap"
            :aria-label="t('song.addToPlaylist')"
            @click="ui.openAddToPlaylist(songs)"
          >
            <Icon :icon="iconPlaylistAdd" class="w-5 h-5" />
          </button>
        </div>
      </div>
    </header>

    <div
      class="flex-1 am-scroll pb-48 relative z-[1] album-scroll"
      data-album-scroll
      :style="{ '--album-cover-dominant': coverPalette?.dominant || coverPalette?.fluidColors?.[0] || '#1a2b22' }"
      @scroll.passive="onScroll"
    >
      <!-- Apple Music Desktop Left-Cover Hero -->
      <DesktopPlaylistHero
        v-if="isDesktop"
        :playlist-key="`album_${albumId}`"
        :title="displayTitle"
        :subtitle="displayArtist"
        :description="displayIntro"
        :cover-url="displayCover"
        :badge-text="t('album.badge')"
        :track-count="songs.length"
        @play-all="playAll"
        @shuffle-all="shufflePlay"
      >
        <template #meta>
          <AlbumMetaLine :genre="displayGenre" :year="displayReleaseDate" :songs="songs" />
        </template>
      </DesktopPlaylistHero>

      <!-- Full-width 3:4 top motion-cover header (Apple Music
           treatment; only when a local motion video exists) -->
      <div
        v-if="!isDesktop"
        class="relative w-full overflow-hidden album-motion-header"
        :class="{ 'is-motion-ready': albumMotionReady, 'is-tall': albumMotionIsTall }"
        data-album-motion-header
      >
        <img
          v-if="displayCover"
          :src="displayCover"
          alt=""
          aria-hidden="true"
          class="absolute inset-0 w-full h-full album-motion-poster-ext"
          referrerpolicy="no-referrer"
        />
        <img
          v-if="displayCover"
          :src="displayCover"
          :alt="displayTitle"
          class="absolute inset-0 w-full h-full object-contain album-motion-poster"
          referrerpolicy="no-referrer"
        />
        <div
          v-else
          class="absolute inset-0 album-motion-poster-placeholder"
          data-album-poster-placeholder
          aria-hidden="true"
        />
        <MotionCover
          v-if="albumMotionCoverSrc"
          :src="albumMotionCoverSrc"
          :active="!ui.nowPlayingOpen || seamlessHold"
          :claim="!ui.nowPlayingOpen || seamlessHold"
          :hold-claim="seamlessHold && ui.nowPlayingOpen"
          label="album"
          :priority="MOTION_COVER_PRIORITY.albumHeader"
          :tall-frame="albumMotionIsTall"
          data-album-motion-cover
          @ready="albumMotionReady = true"
          @error="albumMotionReady = false"
        />
        <div class="album-motion-legibility" aria-hidden="true" />
        <!-- Bottom gradient melts the header into the page background
             (Apple Music album header treatment): it fades the poster
             and blurred letterbox extension; the aspect-fit video
             keeps its whole frame above it. -->
        <div
          class="absolute inset-x-0 bottom-0 pointer-events-none album-motion-gradient"
          aria-hidden="true"
        />
      </div>

      <!-- Apple Music Album Hero: Centered on Phone, Horizontal Split on Tablet (>= 768px) -->
      <section
        v-if="!isDesktop"
        class="px-5 md:px-7 pb-5 max-w-[1380px] mx-auto w-full space-y-3 album-hero-over-motion"
        data-album-hero
      >
        <div class="flex flex-col md:flex-row items-center md:items-end text-center md:text-left gap-3.5 md:gap-7">
          <div
            v-if="false"
            class="detail-cover-enter relative album-square-cover overflow-hidden bg-[var(--bg-subtle)] flex items-center justify-center shrink-0"
          >
            <img v-if="displayCover" :src="displayCover" :alt="displayTitle" class="relative w-full h-full object-contain" />
            <Icon v-else :icon="iconDisc" class="w-14 h-14 text-[var(--text-tertiary)]" />
          </div>

          <div class="space-y-2 min-w-0 flex-1 w-full">
            <div class="space-y-1 max-w-full px-2 md:px-0">
              <span class="inline-block px-2 py-0.5 rounded-md bg-[var(--bg-subtle)] text-[10px] font-extrabold am-accent-text tracking-wider">
                {{ t('album.badge') }}
              </span>
              <h1 class="album-hero-title text-[32px] md:text-[32px] font-bold tracking-tight leading-snug m-0">
                {{ displayTitle }}
              </h1>
              <button
                v-if="displayArtist"
                type="button"
                class="album-hero-artist inline-flex items-center gap-0.5 bg-transparent border-0 p-0 text-[20px] md:text-[15px] font-semibold am-tap"
                @click="openArtist"
              >
                <span>{{ displayArtist }}</span>
                <Icon :icon="iconChevronRight" class="w-4 h-4 opacity-70" />
              </button>
              <div class="album-hero-meta text-[11px] flex items-center justify-center md:justify-start gap-1.5 flex-wrap">
                <AlbumMetaLine :genre="showItunes.genre ? displayGenre : ''" :year="showItunes.releaseDate ? displayReleaseDate : ''" :songs="songs" hide-badges />
                <template v-if="displayLanguage && displayLanguage !== displayGenre"><span class="opacity-55">·</span><span data-album-language>{{ displayLanguage }}</span></template>
                <template v-if="songs.length"><span class="opacity-55">·</span><span class="tabular-nums">{{ t('common.songsCount', { count: songs.length }) }}</span></template>
              </div>
            </div>

            <!-- 音質全列：置中資訊區下方一列，單色 logo+字樣式 -->
            <div
              v-if="albumQuality.any"
              class="album-quality-row"
              data-album-quality-row
            >
              <DolbyAtmosBadge v-if="albumQuality.atmos" data-album-quality-atmos />
              <HrBadge v-if="albumQuality.lossless" kind="lossless" data-album-quality-lossless />
              <HrBadge v-if="albumQuality.hr" kind="hr" data-album-quality-hr />
              <HrBadge v-if="albumQuality.hifi" kind="hifi" data-album-quality-hifi />
              <HrBadge v-if="albumQuality.adm" kind="adm" data-album-adm-badge />
            </div>

            <!-- 播放／隨機等寬藥丸＋加入圓鈕（定版：高 44、圓角 30、
                 文字 18、間隔 16、上下 margin 16） -->
            <div class="album-pill-row">
              <button
                type="button"
                class="album-pill-btn am-tap"
                :disabled="!songs.length"
                @click="shufflePlay"
              >
                <Icon :icon="iconArrowsShuffle" class="w-5 h-5" />
                <span>{{ t('common.shuffle') }}</span>
              </button>
              <button
                type="button"
                class="album-pill-btn album-pill-btn--primary am-tap"
                :disabled="!songs.length"
                @click="playAll"
              >
                <Icon :icon="iconPlayerPlayFilled" class="w-5 h-5" />
                <span>{{ t('common.play') }}</span>
              </button>
              <button
                type="button"
                class="album-add-btn am-tap"
                :disabled="!songs.length"
                :aria-label="t('song.addToPlaylist')"
                data-album-add-btn
                @click="ui.openAddToPlaylist(songs)"
              >
                <Icon :icon="iconPlus" class="w-5 h-5" />
              </button>
            </div>

            <!-- v2.8.1 第 19 條：抓 Apple Music 動態封面（使用者主動觸發才連網） -->
            <div v-if="showFetchArtwork" class="w-full max-w-sm md:max-w-[320px] mx-auto md:mx-0 pt-1 space-y-1.5">
              <button
                type="button"
                class="w-full h-10 rounded-full bg-[var(--bg-subtle)] am-accent-text text-[13.5px] font-semibold border-0 inline-flex items-center justify-center gap-1.5 shadow-xs am-tap disabled:opacity-50"
                :disabled="fetchingArtwork"
                data-album-fetch-animated-artwork
                @click="onFetchArtwork"
              >
                <Icon :icon="iconMovie" class="w-4 h-4" />
                <span>{{ fetchArtworkLabel }}</span>
              </button>
              <p
                v-if="albumMotionCoverPair.fromCache"
                class="text-[11px] text-[var(--text-tertiary)] text-center md:text-left m-0"
                data-album-animated-artwork-source
              >
                {{ t('animatedArtwork.source') }}
              </p>
            </div>
          </div>
        </div>

        <!-- Expandable Album Intro -->
        <div
          v-if="showItunes.bio && displayIntro"
          class="w-full text-left rounded-[18px] bg-[var(--bg-card)] px-4 py-3 shadow-xs space-y-1 cursor-pointer" data-album-intro-collapsible
          @click="introExpanded = !introExpanded"
        >
          <div class="text-[12px] font-bold text-[var(--text-primary)]">{{ t('album.introTitle') }}</div>
          <p
            class="text-[12.5px] leading-relaxed text-[var(--text-secondary)] m-0"
            :class="{ 'line-clamp-2': !introExpanded }"
          >
            {{ displayIntro }}
          </p>
          <div class="text-right text-[11.5px] font-semibold am-accent-text">
            {{ introExpanded ? t('album.collapseIntro') : t('album.expandIntro') }}
          </div>
        </div>
      </section>

      <!-- Tracklist -->
      <section class="album-tracklist" data-album-tracklist>
        <div v-if="loading" class="py-12 text-center text-[13.5px] text-[var(--text-secondary)]">
          {{ t('common.loading') }}
        </div>
        <div v-else-if="!songs.length" class="py-12 text-center text-[13.5px] text-[var(--text-secondary)]">
          {{ t('album.empty') }}
        </div>
        <DesktopSongTable
          v-else-if="isDesktop"
          :songs="songs"
          :empty-text="t('album.empty')"
          @play="(song) => playSong(song)"
        />
        <div v-else-if="discGroups">
          <template v-for="group in discGroups" :key="group.disc">
            <h2 class="px-5 pt-4 pb-1 text-[15px] font-bold text-[var(--text-primary)] m-0">
              {{ t('album.discNumber', { count: group.disc }) }}
            </h2>
            <SongRow
              v-for="(song, idx) in group.list"
              :key="`${song.hash || song.id}-${group.disc}-${idx}`"
              :song="song"
              :index="song.trackNumber ? song.trackNumber - 1 : idx"
              :show-cover="false"
              show-index
              show-duration
              @play="playSong(song)"
            />
          </template>
        </div>
        <div v-else>
          <SongRow
            v-for="(song, idx) in songs"
            :key="`${song.hash || song.id}-${idx}`"
            :song="song"
            :index="song.trackNumber ? song.trackNumber - 1 : idx"
            :show-cover="false"
            show-index
            show-duration
            @play="playSong(song)"
          />
        </div>
      </section>

      <!-- 1.0.29 演出藝人/詞曲/製作團隊/資訊/更多作品 -->
      <section v-if="!isDesktop && creditRows.length" class="px-5 py-4" data-album-credits>
        <h2 class="text-[17px] font-bold m-0 mb-2">製作團隊</h2>
        <div v-for="row in creditRows" :key="row.label" class="flex gap-3 py-1 text-[13.5px]">
          <span class="w-20 shrink-0 text-[var(--text-secondary)]">{{ row.label }}</span><span>{{ row.value }}</span>
        </div>
        <button v-if="displayArtistId" type="button" class="mt-3 text-[14px] font-semibold bg-transparent border-0 p-0" data-album-more-works @click="openArtist">更多作品 ›</button>
      </section>
      <!-- 底部發行資訊（照 Apple 結構，獨立實作）：日期/公司/曲數總時長 -->
      <footer
        v-if="!isDesktop && songs.length"
        class="album-release-info"
        data-album-release-info
      >
        <div v-if="showItunes.releaseDate && displayReleaseDate" data-album-release-date>{{ displayReleaseDate }}</div>
        <div v-if="albumCompany" data-album-release-company>{{ albumCompany }}</div>
        <div v-if="showItunes.copyright && itunesAlbum?.copyright" data-album-itunes-copyright>{{ itunesAlbum.copyright }}</div>
        <div v-if="showItunes.price && itunesAlbum && formatItunesPrice(itunesAlbum.collectionPrice, itunesAlbum.currency)" data-album-itunes-price>
          {{ t('itunes.fieldPrice') }} {{ formatItunesPrice(itunesAlbum.collectionPrice, itunesAlbum.currency) }}
        </div>
        <div v-if="showItunes.country && itunesAlbum?.storeCountry" data-album-itunes-country>
          {{ t('itunes.fieldCountry') }} {{ itunesAlbum.storeCountry }}
        </div>
        <div v-if="showItunes.explicit && itunesAlbum && isExplicitItunes(itunesAlbum)" data-album-itunes-explicit>Explicit</div>
        <div v-if="showItunes.links && itunesAlbum?.collectionViewUrl" class="break-all" data-album-itunes-link>
          {{ itunesAlbum.collectionViewUrl }}
        </div>
        <div class="tabular-nums" data-album-release-count>
          {{ t('common.songsCount', { count: songs.length }) }}<template v-if="albumTotalDurationText"> · {{ albumTotalDurationText }}</template>
        </div>
      </footer>
    </div>
  </div>
</template>

<style scoped>
/* Full-width motion header (v2.8.1): poster crossfades once the video
   first frame is up, bottom gradient melts into the page background. */
.album-motion-header {
  transition: opacity 0.45s ease;
}
.album-motion-poster {
  transition: opacity 0.45s ease;
}
.album-motion-header.is-motion-ready .album-motion-poster {
  /* 首幀就緒後靜幀完全退場，影片全幅鋪滿不蒙霧 */
  opacity: 0;
}
.album-motion-poster-placeholder {
  background: linear-gradient(180deg, #3b2d5c 0%, #241a3d 45%, var(--bg-canvas) 100%);
  transition: opacity 0.45s ease;
}
.album-motion-header.is-motion-ready .album-motion-poster-placeholder {
  opacity: 0;
}
.album-motion-header {
  height: min(68vw, 460px);
}
.album-motion-header.is-tall {
  /* 全寬 3:4 貼頂 */
  height: min(calc(100vw * 4 / 3), 78dvh);
}
.album-motion-gradient {
  /* 底部 150px 色漸層融進頁面底色 */
  height: 150px;
  background: linear-gradient(
    to bottom,
    transparent 0%,
    color-mix(in srgb, var(--bg-canvas) 62%, transparent) 55%,
    var(--bg-canvas) 100%
  );
}
.album-motion-legibility {
  /* 頂部 120px legibility：黑 25% → 透明 */
  position: absolute;
  inset: 0 0 auto 0;
  height: 120px;
  pointer-events: none;
  background: linear-gradient(to bottom, rgba(0, 0, 0, 0.25), transparent);
}
/* 標題區疊在 header 底部漸層上，置中白字 */
.album-hero-over-motion {
  position: relative;
  margin-top: -150px;
  padding-top: 0;
  color: #ffffff;
}
.album-hero-over-motion .album-hero-title,
.album-hero-over-motion .album-hero-artist,
.album-hero-over-motion .album-hero-meta {
  color: #ffffff;
  text-shadow: 0 1px 10px rgba(0, 0, 0, 0.45);
}
.album-hero-title {
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
  color: var(--text-primary);
}
.album-hero-artist {
  color: var(--accent);
}
.album-hero-meta {
  color: var(--text-secondary);
}
/* 無動態素材：1:1 方圖左右留 72、圓角 8、陰影 10 */
.album-square-cover {
  width: min(calc(100vw - 144px), 360px);
  height: min(calc(100vw - 144px), 360px);
  border-radius: 8px;
  box-shadow: 0 10px 28px rgba(0, 0, 0, 0.32);
}
@media (min-width: 768px) {
  .album-square-cover {
    width: 196px;
    height: 196px;
  }
}
/* 1.0.31 專輯頁：返回/加入上移貼頂（safe-top 只留小半），
   隨機/播放藥丸縮小上移、半透明玻璃跟封面漸變融合 */
.album-top-bar { padding-top: calc(var(--safe-top) * 0.35); }
.album-hero-over-motion { margin-top: -168px; }
.album-pill-row {
  display: flex;
  align-items: center;
  gap: 12px;
  margin: 8px auto 10px;
  width: 100%;
  max-width: 480px;
}
.album-pill-btn {
  flex: 1;
  height: 36px;
  border-radius: 30px;
  border: 0;
  background: rgba(0, 0, 0, 0.55);
  backdrop-filter: blur(14px);
  -webkit-backdrop-filter: blur(14px);
  color: #ffffff;
  font-size: 15px;
  font-weight: 600;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
}
.album-add-btn {
  width: 36px;
  height: 36px;
  flex-shrink: 0;
  border-radius: 50%;
  border: 0;
  background: rgba(0, 0, 0, 0.55);
  backdrop-filter: blur(14px);
  -webkit-backdrop-filter: blur(14px);
  color: #ffffff;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}
/* Blurred cover extension behind the aspect-fit artwork (v2.6.3). */

/* v2.8.4 Craft 專輯頁：uber 比例 3.2 參考（非 tall 動態封面
   頂部全幅高約寬/1.47 與 3:4 tall 協調）、底部漸層 150px、
   標題 32 置中、歌手 20、類型·年份 11、播放藥丸高 44 圓角 30、
   播放圖標區 36。學版面參數獨立實作。 */
.album-motion-header {
  --album-uber-ratio: 3.2;
  --album-gradient-height: 150px;
}
.album-hero-over-motion .album-hero-title {
  font-size: 32px;
  line-height: 1.15;
  text-align: center;
}
.album-hero-over-motion .album-hero-artist {
  font-size: 20px;
  justify-content: center;
}
.album-hero-over-motion .album-hero-meta {
  font-size: 11px;
  justify-content: center;
}
.album-pill-btn svg {
  width: 20px;
  height: 20px;
  padding: 0;
  box-sizing: border-box;
}
/* 專輯頁折疊/展開（獨立實作）：
   直屏＝全幅動態封面＋置中資訊＋播放鈕＋曲目（上方既有版面）；
   橫屏＝左封面資訊、右曲目清單獨立捲動，迷你播放器在底部
   （全域 AppShell），曲目區底部預留其高度不被遮。 */
@media (orientation: landscape) and (max-height: 600px) {
  .album-scroll {
    display: grid;
    grid-template-columns: minmax(260px, 38%) minmax(0, 1fr);
    grid-template-rows: minmax(0, 1fr) auto;
    column-gap: 24px;
    overflow: hidden;
    padding-bottom: calc(var(--safe-bottom) + 84px);
  }
  .album-motion-header {
    grid-column: 1;
    grid-row: 1;
    height: 100%;
    min-height: 0;
    border-radius: 16px;
  }
  .album-motion-header.is-tall {
    height: 100%;
  }
  .album-hero-over-motion {
    grid-column: 1;
    grid-row: 2;
    margin-top: 10px;
    padding: 0 4px 4px;
  }
  .album-hero-over-motion .album-hero-title {
    font-size: 22px;
    text-align: left;
  }
  .album-hero-over-motion .album-hero-artist {
    font-size: 15px;
    justify-content: flex-start;
  }
  .album-hero-over-motion .album-hero-meta {
    justify-content: flex-start;
  }
  .album-tracklist {
    grid-column: 2;
    grid-row: 1 / span 2;
    min-height: 0;
    overflow-y: auto;
    padding-bottom: 16px;
  }
}

/* ===== 1.0.8 專輯頁（照 Apple/Duo 結構，獨立實作不抄素材）=====
   全幅動態封面下半漸層融進內容（漸層佔 header 下半、hero 疊其上，
   專輯名/歌手/類型年份徽章置中）；隨機/播放/下載鈕；
   底部發行資訊；橫屏 Duo Unfolded 左封面資訊、右曲目。 */
.album-motion-gradient {
  height: 50%;
  min-height: 180px;
  background: linear-gradient(
    to bottom,
    transparent 0%,
    color-mix(in srgb, var(--bg-canvas) 38%, transparent) 42%,
    color-mix(in srgb, var(--bg-canvas) 78%, transparent) 74%,
    var(--bg-canvas) 100%
  );
}
.album-quality-row {
  display: flex;
  align-items: center;
  justify-content: center;
  flex-wrap: wrap;
  gap: 10px;
  margin-top: 8px;
  color: #ffffff;
}
.album-release-info {
  padding: 20px 20px 8px;
  font-size: 12px;
  line-height: 1.7;
  color: var(--text-secondary);
  text-align: left;
}
@media (orientation: landscape) and (max-height: 600px) {
  .album-release-info {
    grid-column: 2;
    grid-row: 2;
    padding: 8px 4px 16px;
  }
  .album-tracklist {
    grid-row: 1;
  }
  .album-quality-row {
    justify-content: flex-start;
  }
}

/* ===== 1.0.11 平板橫屏專輯頁 =====
   平板寬度下 header 是寬幅、封面方形 contain 置中，左右露出
   流體底色形成硬邊；歌手又被 md: 左對齊拉到左邊，與置中封面
   脫節。修：模糊延伸層鋪滿 header 融合兩側、hero 全置中、
   內容區加深色漸層壓住過飽和流體底色。 */
.album-motion-poster-ext {
  object-fit: cover;
  filter: blur(56px) saturate(150%) brightness(0.72);
  transform: scale(1.25);
}
.album-motion-header.is-motion-ready .album-motion-poster-ext {
  opacity: 0;
  transition: opacity 0.45s ease;
}
@media (orientation: landscape) and (min-width: 768px) {
  .album-motion-header { height: min(62dvh, 560px); }
  .album-motion-header.is-tall { height: min(68dvh, 620px); }
  .album-hero-over-motion .flex { flex-direction: column; align-items: center; text-align: center; }
  .album-hero-over-motion .album-hero-artist { justify-content: center; }
  .album-hero-over-motion .album-hero-meta { justify-content: center; }
  .album-scroll {
    background: linear-gradient(180deg, transparent 0, rgba(10, 10, 14, 0.42) 42%, rgba(10, 10, 14, 0.66) 100%);
  }
}

/* ===== 1.0.37 專輯頁全屏動態封面＋三按鈕置中 =====
   根因：藥丸列 flex:1+flex:1+36+36 四顆不對稱，視覺重心左偏；
   改三顆（隨機/播放/加到曲庫）grid 置中、播放白底主按鈕，
   下載移頂欄。header 全寬鋪滿、底部封面主色柔漸變融合。 */
.album-motion-header { height: min(100vw, 68dvh); }
.album-motion-header.is-tall { height: min(calc(100vw * 4 / 3), 78dvh); }
.album-motion-poster { object-fit: cover; }
.album-motion-gradient {
  height: 58%;
  min-height: 200px;
  background: linear-gradient(
    to bottom,
    transparent 0%,
    color-mix(in srgb, var(--album-cover-dominant, #1a2b22) 8%, transparent) 34%,
    color-mix(in srgb, var(--album-cover-dominant, #1a2b22) 22%, transparent) 52%,
    color-mix(in srgb, var(--album-cover-dominant, #1a2b22) 42%, transparent) 68%,
    color-mix(in srgb, var(--album-cover-dominant, #1a2b22) 64%, transparent) 82%,
    color-mix(in srgb, var(--album-cover-dominant, #1a2b22) 84%, var(--bg-canvas)) 93%,
    var(--bg-canvas) 100%
  );
}
.album-pill-row {
  display: grid;
  grid-template-columns: 1fr 1.18fr 44px;
  align-items: center;
  justify-content: center;
  gap: 12px;
  margin: 10px auto 12px;
  width: 100%;
  max-width: 430px;
}
.album-pill-btn { height: 44px; font-size: 16px; min-width: 0; }
.album-pill-btn--primary {
  background: #ffffff;
  color: #111111;
  backdrop-filter: none;
  -webkit-backdrop-filter: none;
}
.album-add-btn { width: 44px; height: 44px; justify-self: center; }
@media (orientation: landscape) and (max-height: 600px) {
  .album-pill-row { max-width: 100%; }
}
</style>
