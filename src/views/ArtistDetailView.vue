<script setup lang="ts">
/**
 * 歌手頁（1.0.32 改造）：全屏歌手照片底部漸變融合、置中歌手名
 * （英文名）、資訊 / 播放 / 收藏、最新單曲卡、熱門歌曲、專輯與
 * 更多作品捲動區塊。版面概念參考 Apple Music 歌手頁，獨立實作。
 *
 * 資料：酷狗提供可播放歌曲 / 專輯 / 簡介 / 關注；iTunes（設定開啟
 * 且使用者進入本頁時才查詢）補英文名、類型、最新發行、專輯清單與
 * 全欄位資訊。本地 / 酷狗已有值優先，iTunes 只補缺，補不到留空
 * 不編造。各區塊與欄位依設定「iTunes 資訊顯示」勾選顯示隱藏。
 */
import { computed, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { Icon } from '@iconify/vue';
import iconChevronLeft from '@iconify/icons-tabler/chevron-left';
import iconPlayerPlayFilled from '@iconify/icons-tabler/player-play-filled';
import iconStar from '@iconify/icons-tabler/star';
import iconStarFilled from '@iconify/icons-tabler/star-filled';
import iconInfoCircle from '@iconify/icons-tabler/info-circle';
import iconShare from '@iconify/icons-tabler/share';
import iconDots from '@iconify/icons-tabler/dots';
import iconPlus from '@iconify/icons-tabler/plus';
import iconMusic from '@iconify/icons-tabler/music';
import iconDisc from '@iconify/icons-tabler/disc';
import iconX from '@iconify/icons-tabler/x';
import iconCopy from '@iconify/icons-tabler/copy';
import type { AlbumSummary, ArtistDetail, Song } from '@/types/music';
import { formatCompactCount, kugouApi } from '@/services/kugou/kugouEngine';
import { useAccountsStore } from '@/stores/accounts';
import { usePlayerStore } from '@/stores/player';
import { useUiStore } from '@/stores/ui';
import { useI18n } from '@/i18n';
import { echoSystem } from '@/native/echoSystem';
import AlbumStackView from '@/components/AlbumStackView.vue';
import AlbumShelfView from '@/components/AlbumShelfView.vue';
import AlbumDisplayToggle from '@/components/AlbumDisplayToggle.vue';
import { useSettingsStore } from '@/stores/settings';
import {
  fetchItunesArtistPage,
  formatArtistDisplayName,
  formatItunesPrice,
  isExplicitItunes,
  normalizeMatchText,
  type ItunesAlbum,
  type ItunesArtistPage,
} from '@/services/itunes/itunesClient';
import { convertToTraditionalChars, ensureZhConvertLoaded, zhConvertVersion } from '@/utils/zhConvert';
import { latestTrackTitle, pickLatestPlayable } from '@/utils/latestSingle';

const route = useRoute();
const router = useRouter();
const accounts = useAccountsStore();
const player = usePlayerStore();
const ui = useUiStore();
const { t, effectiveLocale } = useI18n();
const settings = useSettingsStore();
const show = computed(() => settings.itunesDisplay);

const artistId = computed(() => decodeURIComponent(String(route.params.id || '')));
const fallbackName = computed(() => String(route.query.name || ''));
const fallbackAvatar = computed(() => String(route.query.avatar || ''));

const detail = ref<ArtistDetail | null>(null);
const loadingMeta = ref(true);
const songs = ref<Song[]>([]);
const songsPage = ref(1);
const songsHasMore = ref(false);
const loadingSongs = ref(false);
const albums = ref<AlbumSummary[]>([]); // 酷狗專輯（可播放，iTunes 無資料時用）
const itunesPage = ref<ItunesArtistPage | null>(null);
const isFollowed = ref(false);
const togglingFollow = ref(false);
const infoOpen = ref(false);
const menuOpen = ref(false);
const scrollTop = ref(0);

// 歌名 / 歌手 / 專輯只做字形簡轉繁，不改原始資料。
const tc = (text: string) => {
  void zhConvertVersion.value;
  return convertToTraditionalChars(text || '');
};
const rawName = computed(() => detail.value?.name || fallbackName.value || 'Artist');
const englishName = computed(
  () => detail.value?.englishName || itunesPage.value?.englishName || '',
);
const displayName = computed(() =>
  formatArtistDisplayName(
    player.displayTextOf(rawName.value),
    show.value.englishName ? englishName.value : '',
  ),
);
const heroName = computed(() => tc(rawName.value));
const genre = computed(() => itunesPage.value?.artist?.genre || '');
/**
 * 全屏歌手照片：酷狗頭像優先；iTunes Search API 不提供歌手照片，
 * 缺頭像時以最新發行高解析封面墊底，仍缺則漸變佔位，不編造照片。
 */
const heroPhoto = computed(() =>
  show.value.artistPhoto
    ? detail.value?.avatar || fallbackAvatar.value || itunesPage.value?.latest?.artworkUrlHiRes || ''
    : '',
);
const latest = computed(() => itunesPage.value?.latest ?? null);
const latestIsSingle = computed(() => (latest.value?.trackCount ?? 0) === 1);
const itunesAlbums = computed(() => itunesPage.value?.albums ?? []);
const moreWorks = computed(() => itunesPage.value?.moreWorks ?? []);
/** 專輯區塊資料：iTunes 專輯優先，缺則酷狗專輯（皆可點入）。 */
const albumItems = computed(() =>
  itunesAlbums.value.length
    ? itunesAlbums.value.map((a) => ({
        id: `itunes:${a.collectionId}`,
        name: a.collectionName,
        subtitle: a.releaseDate ? a.releaseDate.slice(0, 4) : '',
        artist: a.artistName,
        coverUrl: a.artworkUrlHiRes || a.artworkUrl,
      }))
    : albums.value.map((a) => ({
        id: a.id,
        name: a.name,
        subtitle: a.publishDate || '',
        artist: a.artist || rawName.value,
        coverUrl: a.coverUrl,
      })),
);
const bioText = computed(() => detail.value?.intro || detail.value?.longIntro || '');
const compactTitleOpacity = computed(() =>
  Number(Math.max(0, Math.min(1, (scrollTop.value - 260) / 40)).toFixed(3)),
);

/** 熱門歌曲列副標：專輯 · 年份（年份取歌曲發行日，缺留空）。 */
function songSub(song: Song): string {
  const year = (song.releaseDate || '').slice(0, 4);
  return [tc(song.album), year ? `${year}年` : ''].filter(Boolean).join(' · ');
}
/** explicit 標記：歌曲本身或 iTunes 熱門曲同名比對命中才標。 */
function songExplicit(song: Song): boolean {
  if (song.itunesExplicit) return true;
  const hit = itunesPage.value?.topSongs.find(
    (s) => normalizeMatchText(s.trackName) === normalizeMatchText(song.title),
  );
  return hit ? isExplicitItunes(hit) : false;
}

/** 資訊面板列：依勾選組 iTunes 全欄位，缺值不列。 */
const infoRows = computed(() => {
  const a = itunesPage.value?.artist;
  const l = latest.value;
  const rows: Array<{ label: string; value: string }> = [];
  const add = (on: boolean, label: string, value?: string) => {
    if (on && value) rows.push({ label, value });
  };
  add(show.value.englishName, t('itunes.fieldArtistEnglish'), englishName.value);
  add(show.value.genre, t('itunes.fieldGenre'), genre.value);
  add(show.value.releaseDate, t('itunes.fieldReleaseDate'), l?.releaseDate);
  add(show.value.copyright, t('itunes.fieldCopyright'), l?.copyright);
  add(show.value.price, t('itunes.fieldPrice'), l ? formatItunesPrice(l.collectionPrice, l.currency) : '');
  add(show.value.country, t('itunes.fieldCountry'), l?.storeCountry || a?.country);
  add(show.value.trackCount, t('itunes.fieldTrackCount'), l?.trackCount ? String(l.trackCount) : '');
  add(show.value.explicit, t('itunes.fieldExplicit'), l && isExplicitItunes(l) ? 'Explicit' : '');
  add(show.value.links, t('itunes.fieldLink'), a?.artistLinkUrl);
  if (detail.value?.birthday) rows.push({ label: t('artist.info'), value: detail.value.birthday });
  return rows;
});

function onScroll(e: Event) {
  scrollTop.value = (e.target as HTMLElement)?.scrollTop ?? 0;
}

async function loadArtistMeta() {
  loadingMeta.value = true;
  try {
    const d = await kugouApi.getArtistDetail(artistId.value);
    detail.value = d;
    isFollowed.value = Boolean(d?.isFollow);
  } catch {
    detail.value = null;
  } finally {
    loadingMeta.value = false;
  }
}

async function loadSongs(reset = true) {
  if (loadingSongs.value || (!reset && !songsHasMore.value)) return;
  loadingSongs.value = true;
  const targetPage = reset ? 1 : songsPage.value + 1;
  try {
    const res = await kugouApi.getArtistSongs(artistId.value, 'hot', targetPage, 30);
    songsPage.value = targetPage;
    songsHasMore.value = res.hasMore;
    if (reset) songs.value = res.songs;
    else {
      const seen = new Set(songs.value.map((s) => s.hash || s.id));
      songs.value = [...songs.value, ...res.songs.filter((s) => !seen.has(s.hash || s.id))];
    }
  } finally {
    loadingSongs.value = false;
  }
}

async function loadAlbums() {
  try {
    const res = await kugouApi.getArtistAlbums(artistId.value, 1, 24);
    albums.value = res.albums;
  } catch {
    albums.value = [];
  }
}

/** iTunes 彙總：設定開啟才查；查不到留空，頁面照常以酷狗資料呈現。 */
async function loadItunes() {
  itunesPage.value = null;
  if (!settings.itunesEnabled) return;
  const name = fallbackName.value || detail.value?.name || '';
  if (!name) return;
  itunesPage.value = await fetchItunesArtistPage(name, { country: settings.itunesCountry });
}

async function toggleFollow() {
  if (!accounts.isLoggedIn) {
    ui.showToast(t('artist.followNeedLogin'));
    ui.loginModalOpen = true;
    return;
  }
  if (togglingFollow.value) return;
  togglingFollow.value = true;
  echoSystem.haptic('medium');
  const next = !isFollowed.value;
  isFollowed.value = next;
  try {
    const ok = await kugouApi.setArtistFollow(artistId.value, next);
    if (ok) ui.showToast(next ? t('artist.followSuccess') : t('artist.unfollowSuccess'));
    else isFollowed.value = !next;
  } catch {
    isFollowed.value = !next;
  } finally {
    togglingFollow.value = false;
  }
}

async function shareArtist() {
  echoSystem.haptic('light');
  const link = show.value.links ? itunesPage.value?.artist?.artistLinkUrl : '';
  await echoSystem.copyToClipboard([displayName.value, link].filter(Boolean).join('\n'));
  ui.showToast(t('common.copied'));
}

async function copyBio() {
  menuOpen.value = false;
  echoSystem.haptic('light');
  await echoSystem.copyToClipboard(`${rawName.value}\n${bioText.value}`);
  ui.showToast(t('common.copied'));
}

function playAllHot() {
  if (!songs.value.length) return;
  echoSystem.haptic('medium');
  void player.playQueue(songs.value, 0);
}

function playSong(song: Song) {
  const idx = songs.value.findIndex((s) => s.id === song.id && s.hash === song.hash);
  void player.playQueue(songs.value, idx >= 0 ? idx : 0);
}

const latestResolving = ref(false);
/**
 * 1.0.37 最新單曲點擊播放根因：卡片只有 iTunes 資訊、無點擊
 * 處理，「+」也只查熱門清單同名曲（SNOWMAN 不在熱門清單就
 * 點了沒反應）。修：卡片可點，先配熱門清單，再以曲名＋歌手
 * 搜尋可播放曲目配對，播了就展開播放頁；配不到明說。
 */
async function resolveLatestSong(): Promise<Song | null> {
  const name = latestTrackTitle(latest.value?.collectionName || '');
  if (!name) return null;
  const artists = [rawName.value, englishName.value, latest.value?.artistName || ''];
  const local = pickLatestPlayable(songs.value, name, artists);
  if (local) return local;
  const queries = [
    `${name} ${rawName.value}`.trim(),
    englishName.value ? `${name} ${englishName.value}`.trim() : '',
    name,
  ].filter(Boolean);
  for (const q of queries) {
    const res = await kugouApi.searchSongs(q, 1, 20).catch(() => null);
    const hit = res ? pickLatestPlayable(res.songs, name, artists) : null;
    if (hit) return hit;
  }
  return null;
}
async function playLatest() {
  if (!latest.value || latestResolving.value) return;
  echoSystem.haptic('medium');
  latestResolving.value = true;
  try {
    const hit = await resolveLatestSong();
    if (!hit) {
      ui.showToast(t('artist.notPlayable'));
      return;
    }
    const idx = songs.value.findIndex((x) => x.id === hit.id && x.hash === hit.hash);
    if (idx >= 0) await player.playQueue(songs.value, idx);
    else await player.playSong(hit);
    ui.openNowPlaying('cover');
  } finally {
    latestResolving.value = false;
  }
}
/** 最新單曲「+」：同一解析路徑，找不到明說。 */
async function addLatest() {
  const hit = await resolveLatestSong();
  if (hit) ui.openAddToPlaylist(hit);
  else ui.showToast(t('artist.notPlayable'));
}

/** 點專輯：酷狗專輯直達；iTunes 專輯先以名稱解析酷狗專輯，解析不到開資訊面板。 */
async function openAlbumItem(item: { id: string; name: string; coverUrl: string }) {
  echoSystem.haptic('light');
  if (!item.id.startsWith('itunes:')) {
    void router.push({
      path: `/album/${encodeURIComponent(item.id)}`,
      query: { name: item.name, cover: item.coverUrl, artist: rawName.value, artistId: artistId.value },
    });
    return;
  }
  const found = await kugouApi
    .searchAlbums(`${item.name} ${rawName.value}`.trim(), 1, 5)
    .catch(() => [] as AlbumSummary[]);
  const hit =
    found.find((a) => normalizeMatchText(a.name) === normalizeMatchText(item.name)) || found[0];
  if (hit) {
    void router.push({
      path: `/album/${encodeURIComponent(hit.id)}`,
      query: { name: hit.name, cover: hit.coverUrl || item.coverUrl, artist: rawName.value, artistId: artistId.value },
    });
  } else {
    infoOpen.value = true;
  }
}

function openMoreWork(work: ItunesAlbum) {
  void openAlbumItem({
    id: `itunes:${work.collectionId}`,
    name: work.collectionName,
    coverUrl: work.artworkUrlHiRes || work.artworkUrl,
  });
}

async function bootstrap() {
  detail.value = null;
  songs.value = [];
  albums.value = [];
  scrollTop.value = 0;
  await Promise.all([loadArtistMeta(), loadSongs(true), loadAlbums()]);
  void loadItunes();
}

onMounted(() => {
  void ensureZhConvertLoaded();
  void bootstrap();
});
watch(artistId, () => void bootstrap());
</script>

<template>
  <div class="h-full flex flex-col relative bg-[var(--bg-canvas)]" data-artist-page>
    <div class="flex-1 am-scroll pb-48 relative" @scroll.passive="onScroll">
      <!-- 全屏歌手照片 hero：底部漸變融合進頁面底色 -->
      <section class="artist-hero" data-artist-hero>
        <img
          v-if="heroPhoto"
          :src="heroPhoto"
          :alt="heroName"
          class="absolute inset-0 w-full h-full object-cover"
          referrerpolicy="no-referrer"
          data-artist-photo
        />
        <div v-else class="absolute inset-0 artist-hero-placeholder" aria-hidden="true">
          <Icon :icon="iconMusic" class="artist-hero-note" />
        </div>
        <div class="artist-hero-gradient" aria-hidden="true" />

        <!-- 返回 + 分享 / 更多 -->
        <div class="artist-hero-top">
          <button
            type="button"
            class="artist-glass-btn"
            :aria-label="t('common.back')"
            @click="router.back()"
          >
            <Icon :icon="iconChevronLeft" class="w-5 h-5" />
          </button>
          <span
            class="flex-1 text-center text-[16px] font-bold text-white truncate pointer-events-none"
            :style="{ opacity: compactTitleOpacity }"
          >
            {{ displayName }}
          </span>
          <div class="artist-glass-pill">
            <button type="button" class="artist-glass-icon" :aria-label="t('artist.share')" @click="shareArtist">
              <Icon :icon="iconShare" class="w-5 h-5" />
            </button>
            <button type="button" class="artist-glass-icon" :aria-label="t('artist.info')" @click="menuOpen = !menuOpen">
              <Icon :icon="iconDots" class="w-5 h-5" />
            </button>
          </div>
        </div>
        <div v-if="menuOpen" class="artist-menu" data-artist-menu>
          <button type="button" @click="infoOpen = true; menuOpen = false">{{ t('artist.info') }}</button>
          <button type="button" @click="copyBio">{{ t('artist.copyBio') }}</button>
          <button type="button" @click="shareArtist(); menuOpen = false">{{ t('artist.share') }}</button>
        </div>

        <!-- 置中歌手名（英文名）+ 類型 + 資訊 / 播放 / 收藏 -->
        <div class="artist-hero-body">
          <h1 class="artist-hero-name">{{ heroName }}</h1>
          <div v-if="show.englishName && englishName" class="artist-hero-english" data-artist-english>
            {{ englishName }}
          </div>
          <div v-if="show.genre && genre" class="artist-hero-genre" data-artist-genre>{{ genre }}</div>
          <div v-if="detail" class="artist-hero-stats">
            <span v-if="detail.songCount > 0">{{ t('artist.songsUnit', { count: formatCompactCount(detail.songCount, effectiveLocale) }) }}</span>
            <span v-if="detail.albumCount > 0">· {{ t('artist.albumsUnit', { count: formatCompactCount(detail.albumCount, effectiveLocale) }) }}</span>
            <span v-if="detail.fansCount > 0">· {{ t('artist.fansUnit', { count: formatCompactCount(detail.fansCount, effectiveLocale) }) }}</span>
          </div>
          <div class="artist-hero-actions">
            <button
              type="button"
              class="artist-round-btn"
              :aria-label="t('artist.info')"
              data-artist-info-btn
              @click="infoOpen = true"
            >
              <Icon :icon="iconInfoCircle" class="w-6 h-6" />
            </button>
            <button
              type="button"
              class="artist-play-btn"
              :disabled="!songs.length"
              :aria-label="t('artist.playHot')"
              data-artist-play-btn
              @click="playAllHot"
            >
              <Icon :icon="iconPlayerPlayFilled" class="w-9 h-9 ml-1" />
            </button>
            <button
              type="button"
              class="artist-round-btn"
              :disabled="togglingFollow"
              :aria-label="isFollowed ? t('artist.followed') : t('artist.follow')"
              data-artist-follow-btn
              @click="toggleFollow"
            >
              <Icon :icon="isFollowed ? iconStarFilled : iconStar" class="w-6 h-6" />
            </button>
          </div>
        </div>
      </section>

      <!-- 最新單曲卡 -->
      <section v-if="show.latestSingle && latest" class="px-5 pt-2" data-artist-latest>
        <div
          class="artist-latest-card cursor-pointer"
          role="button"
          :aria-label="tc(latest.collectionName)"
          data-artist-latest-play
          @click="playLatest"
        >
          <img
            v-if="latest.artworkUrlHiRes || latest.artworkUrl"
            :src="latest.artworkUrlHiRes || latest.artworkUrl"
            :alt="tc(latest.collectionName)"
            class="w-[72px] h-[72px] rounded-[12px] object-cover shrink-0"
            referrerpolicy="no-referrer"
          />
          <div v-else class="w-[72px] h-[72px] rounded-[12px] bg-[var(--bg-subtle)] flex items-center justify-center shrink-0">
            <Icon :icon="iconMusic" class="w-7 h-7 text-[var(--text-tertiary)]" />
          </div>
          <div class="min-w-0 flex-1">
            <div class="text-[12px] text-[var(--text-secondary)] tabular-nums">
              <template v-if="show.releaseDate && latest.releaseDate">{{ latest.releaseDate }} · </template>{{ latestIsSingle ? t('artist.latestSingle') : t('artist.latestAlbum') }}
            </div>
            <div class="text-[17px] font-bold text-[var(--text-primary)] truncate">
              {{ tc(latest.collectionName) }}
              <span v-if="show.explicit && isExplicitItunes(latest)" class="artist-explicit">E</span>
            </div>
            <div v-if="show.trackCount && latest.trackCount" class="text-[12.5px] text-[var(--text-secondary)] tabular-nums">
              {{ t('common.songsCount', { count: latest.trackCount }) }}
            </div>
          </div>
          <span v-if="latestResolving" class="text-[12px] text-[var(--text-secondary)] shrink-0">{{ t('common.loading') }}</span>
          <button
            type="button"
            class="artist-add-btn"
            :aria-label="t('song.addToPlaylist')"
            data-artist-latest-add
            @click.stop="addLatest"
          >
            <Icon :icon="iconPlus" class="w-5 h-5" />
          </button>
        </div>
      </section>

      <!-- 熱門歌曲 -->
      <section v-if="show.hotSongs" class="pt-5" data-artist-hot-songs>
        <h2 class="px-5 text-[20px] font-bold text-[var(--text-primary)] m-0 mb-1">{{ t('artist.hotSongs') }} ›</h2>
        <div v-if="(loadingSongs || loadingMeta) && !songs.length" class="py-10 text-center text-[13.5px] text-[var(--text-secondary)]">
          {{ t('common.loading') }}
        </div>
        <div v-else-if="!songs.length" class="py-10 text-center text-[13.5px] text-[var(--text-secondary)]">
          {{ t('search.noResults') }}
        </div>
        <template v-else>
          <div
            v-for="(song, idx) in songs"
            :key="`${song.hash || song.id}-${idx}`"
            class="artist-song-row"
            @click="playSong(song)"
          >
            <img
              v-if="song.coverThumbUrl || song.coverUrl"
              :src="song.coverThumbUrl || song.coverUrl"
              :alt="tc(song.title)"
              class="w-12 h-12 rounded-[8px] object-cover shrink-0"
              loading="lazy"
              referrerpolicy="no-referrer"
            />
            <div v-else class="w-12 h-12 rounded-[8px] bg-[var(--bg-subtle)] flex items-center justify-center shrink-0">
              <Icon :icon="iconMusic" class="w-5 h-5 text-[var(--text-tertiary)]" />
            </div>
            <div class="min-w-0 flex-1">
              <div class="text-[15px] font-semibold text-[var(--text-primary)] truncate">
                {{ tc(song.title) }}
                <span v-if="show.explicit && songExplicit(song)" class="artist-explicit">E</span>
              </div>
              <div class="text-[12.5px] text-[var(--text-secondary)] truncate">{{ songSub(song) }}</div>
            </div>
            <button
              type="button"
              class="artist-song-more"
              :aria-label="t('artist.info')"
              @click.stop="ui.openSongActions(song)"
            >
              <Icon :icon="iconDots" class="w-5 h-5" />
            </button>
          </div>
          <div v-if="songsHasMore" class="px-5 pt-3">
            <button
              type="button"
              class="w-full h-10 rounded-2xl bg-[var(--bg-subtle)] text-[13px] font-semibold am-accent-text border-0 am-tap"
              :disabled="loadingSongs"
              @click="loadSongs(false)"
            >
              {{ loadingSongs ? t('common.loading') : t('common.loadMore') }}
            </button>
          </div>
        </template>
      </section>

      <!-- 專輯捲動區塊 -->
      <section v-if="show.albums && albumItems.length" class="pt-6" data-artist-albums>
        <div class="px-5 flex items-center justify-between">
          <h2 class="text-[20px] font-bold text-[var(--text-primary)] m-0">{{ t('artist.tabAlbums') }} ›</h2>
          <AlbumDisplayToggle />
        </div>
        <AlbumStackView
          v-if="settings.albumDisplayMode === 'stack'"
          :items="albumItems"
          @select="(item) => openAlbumItem(item)"
        />
        <AlbumShelfView
          v-else-if="settings.albumDisplayMode === 'shelf'"
          :items="albumItems"
          @select="(item) => openAlbumItem(item)"
        />
        <div v-else class="artist-hscroll">
          <button
            v-for="item in albumItems"
            :key="item.id"
            type="button"
            class="artist-work-card"
            @click="openAlbumItem(item)"
          >
            <img v-if="item.coverUrl" :src="item.coverUrl" :alt="tc(item.name)" class="artist-work-cover" loading="lazy" referrerpolicy="no-referrer" />
            <span v-else class="artist-work-cover artist-work-placeholder"><Icon :icon="iconDisc" class="w-8 h-8" /></span>
            <span class="artist-work-name">{{ tc(item.name) }}</span>
            <span v-if="show.releaseDate && item.subtitle" class="artist-work-sub">{{ item.subtitle }}</span>
          </button>
        </div>
      </section>

      <!-- 更多作品（單曲 / EP） -->
      <section v-if="show.moreWorks && moreWorks.length" class="pt-6" data-artist-more-works>
        <h2 class="px-5 text-[20px] font-bold text-[var(--text-primary)] m-0">{{ t('artist.moreWorks') }} ›</h2>
        <div class="artist-hscroll">
          <button
            v-for="work in moreWorks"
            :key="work.collectionId"
            type="button"
            class="artist-work-card"
            @click="openMoreWork(work)"
          >
            <img
              v-if="work.artworkUrlHiRes || work.artworkUrl"
              :src="work.artworkUrlHiRes || work.artworkUrl"
              :alt="tc(work.collectionName)"
              class="artist-work-cover"
              loading="lazy"
              referrerpolicy="no-referrer"
            />
            <span v-else class="artist-work-cover artist-work-placeholder"><Icon :icon="iconDisc" class="w-8 h-8" /></span>
            <span class="artist-work-name">
              {{ tc(work.collectionName) }}
              <span v-if="show.explicit && isExplicitItunes(work)" class="artist-explicit">E</span>
            </span>
            <span v-if="show.releaseDate && work.releaseDate" class="artist-work-sub">{{ work.releaseDate.slice(0, 4) }}</span>
          </button>
        </div>
      </section>

      <!-- 簡介 -->
      <section v-if="show.bio && bioText" class="px-5 pt-6" data-artist-bio>
        <h2 class="text-[20px] font-bold text-[var(--text-primary)] m-0 mb-2">{{ t('artist.bioModalTitle') }}</h2>
        <p class="text-[13.5px] leading-relaxed text-[var(--text-secondary)] m-0 line-clamp-4">{{ bioText }}</p>
        <button type="button" class="mt-1 text-[13px] font-semibold am-accent-text bg-transparent border-0 p-0 am-tap" @click="infoOpen = true">
          {{ t('artist.viewBio') }} ›
        </button>
      </section>
    </div>

    <!-- 資訊面板：簡介全文 + iTunes 全欄位（依勾選） -->
    <Transition name="lg-modal" appear>
      <div v-if="infoOpen" class="fixed inset-0 z-[95] flex flex-col justify-end lg-scrim" @click="infoOpen = false">
        <div class="lg-sheet-slide" @click.stop>
          <div class="lg-sheet-panel rounded-t-[28px] max-h-[84vh] flex flex-col overflow-hidden">
            <div class="pt-2.5 pb-1 flex justify-center shrink-0">
              <div class="w-11 h-1.5 rounded-full bg-[var(--text-tertiary)]/55" />
            </div>
            <div class="px-5 py-2.5 flex items-center justify-between gap-2 am-hairline-b shrink-0">
              <div class="text-[17px] font-bold text-[var(--text-primary)] truncate">{{ displayName }}</div>
              <div class="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  class="px-2.5 h-8 rounded-full bg-[var(--bg-subtle)] border-0 inline-flex items-center gap-1 text-[12px] font-semibold am-accent-text am-tap"
                  @click="copyBio"
                >
                  <Icon :icon="iconCopy" class="w-3.5 h-3.5" />
                  <span>{{ t('artist.copyBio') }}</span>
                </button>
                <button
                  type="button"
                  class="w-8 h-8 rounded-full bg-[var(--bg-subtle)] border-0 flex items-center justify-center text-[var(--text-secondary)] am-tap"
                  @click="infoOpen = false"
                >
                  <Icon :icon="iconX" class="w-4 h-4" />
                </button>
              </div>
            </div>
            <div class="flex-1 am-scroll px-5 py-4 pb-[calc(var(--safe-bottom)+28px)] space-y-4">
              <p v-if="show.bio && bioText" class="text-[13.5px] leading-[1.7] text-[var(--text-primary)] whitespace-pre-wrap break-words m-0">
                {{ bioText }}
              </p>
              <section v-if="infoRows.length" data-artist-info-rows>
                <h3 class="text-[15px] font-bold text-[var(--text-primary)] m-0 mb-2">{{ t('itunes.infoTitle') }}</h3>
                <div v-for="row in infoRows" :key="row.label" class="flex gap-3 py-1.5 text-[13.5px]">
                  <span class="w-24 shrink-0 text-[var(--text-secondary)]">{{ row.label }}</span>
                  <span class="min-w-0 break-all">{{ row.value }}</span>
                </div>
              </section>
              <p v-if="!bioText && !infoRows.length" class="text-[14px] text-center py-10 text-[var(--text-secondary)] m-0">
                {{ t('artist.noBio') }}
              </p>
            </div>
          </div>
        </div>
      </div>
    </Transition>
  </div>
</template>

<style scoped>
/* 1.0.32 歌手頁 hero：照片全幅、底部漸變融進底色，內容置中疊其上。 */
.artist-hero {
  position: relative;
  min-height: min(78dvh, 640px);
  display: flex;
  flex-direction: column;
  overflow: hidden;
}
.artist-hero-placeholder {
  background: linear-gradient(180deg, #8a5a44 0%, #4a2f33 55%, var(--bg-canvas) 100%);
  display: flex;
  align-items: center;
  justify-content: center;
}
.artist-hero-note {
  width: 120px;
  height: 120px;
  color: rgba(255, 255, 255, 0.35);
  transform: translate(70px, -60px);
}
.artist-hero-gradient {
  position: absolute;
  inset: 0;
  background: linear-gradient(
    to bottom,
    rgba(0, 0, 0, 0.28) 0%,
    transparent 30%,
    rgba(0, 0, 0, 0.55) 72%,
    var(--bg-canvas) 100%
  );
}
.artist-hero-top {
  position: relative;
  z-index: 2;
  display: flex;
  align-items: center;
  gap: 10px;
  padding: calc(var(--safe-top) + 10px) 16px 0;
}
.artist-glass-btn,
.artist-glass-pill {
  background: rgba(255, 255, 255, 0.22);
  backdrop-filter: blur(14px);
  -webkit-backdrop-filter: blur(14px);
  border: 1px solid rgba(255, 255, 255, 0.35);
  color: #fff;
}
.artist-glass-btn {
  width: 42px;
  height: 42px;
  border-radius: 50%;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}
.artist-glass-pill {
  border-radius: 999px;
  display: inline-flex;
  align-items: center;
  padding: 4px 10px;
  gap: 14px;
  flex-shrink: 0;
}
.artist-glass-icon {
  background: transparent;
  border: 0;
  color: #fff;
  display: inline-flex;
  padding: 4px;
}
.artist-menu {
  position: absolute;
  z-index: 3;
  top: calc(var(--safe-top) + 62px);
  right: 16px;
  min-width: 168px;
  border-radius: 16px;
  padding: 6px;
  background: var(--bg-card);
  box-shadow: 0 12px 36px rgba(0, 0, 0, 0.35);
  display: flex;
  flex-direction: column;
}
.artist-menu button {
  background: transparent;
  border: 0;
  text-align: left;
  padding: 10px 12px;
  font-size: 14px;
  color: var(--text-primary);
  border-radius: 10px;
}
.artist-hero-body {
  position: relative;
  z-index: 2;
  margin-top: auto;
  text-align: center;
  padding: 0 20px 18px;
  color: #fff;
}
.artist-hero-name {
  font-size: 40px;
  font-weight: 800;
  letter-spacing: 0.02em;
  margin: 0;
  text-shadow: 0 2px 18px rgba(0, 0, 0, 0.5);
}
.artist-hero-english {
  font-size: 17px;
  opacity: 0.92;
  margin-top: 2px;
  text-shadow: 0 1px 10px rgba(0, 0, 0, 0.5);
}
.artist-hero-genre,
.artist-hero-stats {
  font-size: 12.5px;
  opacity: 0.85;
  margin-top: 4px;
  text-shadow: 0 1px 8px rgba(0, 0, 0, 0.5);
}
.artist-hero-actions {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 26px;
  margin-top: 16px;
}
.artist-round-btn {
  width: 52px;
  height: 52px;
  border-radius: 50%;
  border: 1px solid rgba(255, 255, 255, 0.4);
  background: rgba(0, 0, 0, 0.32);
  backdrop-filter: blur(12px);
  -webkit-backdrop-filter: blur(12px);
  color: #fff;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}
.artist-play-btn {
  width: 76px;
  height: 76px;
  border-radius: 50%;
  border: 0;
  background: #fff;
  color: #111;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  box-shadow: 0 10px 30px rgba(0, 0, 0, 0.4);
}
.artist-play-btn:disabled {
  opacity: 0.5;
}
.artist-latest-card {
  display: flex;
  align-items: center;
  gap: 14px;
  padding: 14px;
  border-radius: 20px;
  background: var(--bg-card);
  border: 1px solid var(--hairline);
}
.artist-add-btn {
  width: 42px;
  height: 42px;
  border-radius: 50%;
  border: 0;
  background: var(--bg-subtle);
  color: var(--text-primary);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}
.artist-song-row {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 8px 20px;
  cursor: pointer;
}
.artist-song-more {
  background: transparent;
  border: 0;
  color: var(--text-secondary);
  padding: 6px;
  flex-shrink: 0;
}
.artist-explicit {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 15px;
  height: 15px;
  border-radius: 3px;
  background: var(--text-tertiary);
  color: var(--bg-canvas);
  font-size: 10px;
  font-weight: 800;
  vertical-align: 2px;
}
.artist-hscroll {
  display: flex;
  gap: 14px;
  overflow-x: auto;
  padding: 12px 20px 4px;
  scrollbar-width: none;
}
.artist-hscroll::-webkit-scrollbar {
  display: none;
}
.artist-work-card {
  width: 148px;
  flex-shrink: 0;
  background: transparent;
  border: 0;
  padding: 0;
  text-align: left;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.artist-work-cover {
  width: 148px;
  height: 148px;
  border-radius: 12px;
  object-fit: cover;
  margin-bottom: 6px;
}
.artist-work-placeholder {
  background: var(--bg-subtle);
  color: var(--text-tertiary);
  display: flex;
  align-items: center;
  justify-content: center;
}
.artist-work-name {
  font-size: 13.5px;
  font-weight: 600;
  color: var(--text-primary);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.artist-work-sub {
  font-size: 12px;
  color: var(--text-secondary);
}
</style>
