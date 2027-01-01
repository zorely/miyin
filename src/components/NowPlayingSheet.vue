<script setup lang="ts">
import { computed, defineAsyncComponent, nextTick, onMounted, onUnmounted, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { Capacitor } from '@capacitor/core';
import { Icon } from '@iconify/vue';
import iconPlayerPlayFilled from '@iconify/icons-tabler/player-play-filled';
import iconPlayerPauseFilled from '@iconify/icons-tabler/player-pause-filled';
import iconPlayerTrackNextFilled from '@iconify/icons-tabler/player-track-next-filled';
import iconPlayerTrackPrevFilled from '@iconify/icons-tabler/player-track-prev-filled';
import iconHeart from '@iconify/icons-tabler/heart';
import iconHeartFilled from '@iconify/icons-tabler/heart-filled';
import iconDots from '@iconify/icons-tabler/dots';
import iconMessageQuote from '@iconify/icons-tabler/blockquote';
import iconMessageCircle from '@iconify/icons-tabler/message-circle';
import iconPlaylist from '@iconify/icons-tabler/playlist';
import iconArrowsShuffle from '@iconify/icons-tabler/arrows-shuffle';
import iconRepeat from '@iconify/icons-tabler/repeat';
import iconRepeatOnce from '@iconify/icons-tabler/repeat-once';
import iconSparkles from '@iconify/icons-tabler/sparkles';
import iconX from '@iconify/icons-tabler/x';
import iconMusic from '@iconify/icons-tabler/music';
import iconLanguage from '@iconify/icons-tabler/language';
import iconMoon from '@iconify/icons-tabler/moon';
import iconPhoto from '@iconify/icons-tabler/photo';
import iconPlayerTrackNext from '@iconify/icons-tabler/player-track-next';
import iconTrash from '@iconify/icons-tabler/trash';
import iconAdjustments from '@iconify/icons-tabler/adjustments';
import iconMicrophone2 from '@iconify/icons-tabler/microphone-2';
import iconWand from '@iconify/icons-tabler/wand';
import iconDeviceMobileRotated from '@iconify/icons-tabler/device-mobile-rotated';
import iconLayoutGrid from '@iconify/icons-tabler/layout-grid';
import iconGripVertical from '@iconify/icons-tabler/grip-vertical';
import iconRefresh from '@iconify/icons-tabler/refresh';
import iconDevices from '@iconify/icons-tabler/devices';
import iconArrowsMaximize from '@iconify/icons-tabler/arrows-maximize';
import iconArrowsMinimize from '@iconify/icons-tabler/arrows-minimize';
import type { PlayMode, SongClimaxRange } from '@/types/music';
import { kugouApi } from '@/services/kugou/kugouEngine';
import { openArtistProfileFromSong } from '@/services/playback/artistNavigation';
import {
  clampSquareAboveLimit,
  computeCoverCarouselLayout,
  computeInscribedSquareRect,
  computeQueueWindow,
  computeSharedArtworkTransform,
  getRingSlotAssignment,
  rotateRingCenter,
  stepCriticallyDampedSpring,
  type BoxRect,
  type RingSlotId,
} from '@/utils/heroMorph';
import {
  computeOrientationStageClass,
  doesViewportMatchOrientation,
  GPU_SETTLE_DELAY_MS,
  normalizeFluidCurtainColors,
  ROTATION_WAIT_CEILING_MS,
  type OrientationTransitionPhase,
} from '@/utils/orientationTransition';
import { shouldKeepNowPlayingScreenOn } from '@/utils/keepScreenOnPolicy';
import { preloadAndDecodeImage, useDecodedCover } from '@/composables/useDecodedCover';
import { shouldAutoLandscape, useResponsiveViewport } from '@/composables/useResponsiveViewport';
import { usePlayerStore } from '@/stores/player';
import { usePluginsStore } from '@/stores/plugins';
import { useSettingsStore } from '@/stores/settings';
import {
  getLocalFileUri,
  isLocalSong,
  coverSourceLabel,
  visibleCoverUrlFor,
} from '@/services/playback/localOfflineGuard';
import { resolveSongCoverUrl } from '@/services/itunes/itunesMeta';
import { resolveArtwork } from '@/services/cover/artwork';
import AudioBadges from './AudioBadges.vue';
import AudioAnalysisPanel from './AudioAnalysisPanel.vue';
import HrBadge from './HrBadge.vue';
import AppleDigitalMasterMark from './AppleDigitalMasterMark.vue';
import DolbyAtmosBadge from './DolbyAtmosBadge.vue';
import MarqueeTitle from './MarqueeTitle.vue';
import TitleMarkerBadges from './TitleMarkerBadges.vue';
import {
  atmosBadgeLabel,
  formatSpecLabel,
  hasAppleDigitalMasterEvidence,
  purchaseBadgeLabel,
  titleBadgeKind,
} from '@/services/playback/hiResBadge';
import { resolveFluidTheme, shouldHideStatusBar } from '@/utils/playerUi';
import { lyricPaletteFromCover } from '@/utils/lyricPalette';
import { motionCoverNative } from '@/native/echoSystem';
import MotionCover from './MotionCover.vue';
import { isSameMotionSrc, seamlessExpandKeyframes } from '@/utils/seamlessCover';
import { immersiveCoverFrameHeight } from '@/utils/immersiveCoverFrame';
import {
  coverFrameRect,
  coverLayerVisibility,
  isReadyForCurrentSrc,
  type CoverFrameVariant,
} from '@/utils/coverFrameGeometry';
import SpectrumBars from './SpectrumBars.vue';
import { SPECTRUM_BARS_HEIGHT_PX } from '@/utils/spectrumBars';
import MotionCoverDiagnostics from './MotionCoverDiagnostics.vue';
import SelfieSingOverlay from './SelfieSingOverlay.vue';
import iconCamera from '@iconify/icons-tabler/camera';
import {
  isMotionBackdropHeartbeatStale,
  MOTION_COVER_PRIORITY,
} from '@/utils/motionCover';
import {
  animatedArtworkVersion,
  ensureAnimatedArtworkLoaded,
  fetchAndCacheAnimatedArtwork,
  animatedArtworkLookupForms,
  motionCoverPairForSong,
  pickMotionCoverSrc,
  type MotionCoverPair,
} from '@/services/animatedArtwork/animatedArtwork';
import AlbumMetaLine from './AlbumMetaLine.vue';
import { useUiStore } from '@/stores/ui';
import { useNetworkStore } from '@/stores/network';
import { useConnectStore } from '@/services/sync/meluneConnectService';
import { useI18n } from '@/i18n';
import { echoSystem } from '@/native/echoSystem';
import FluidCoverBackground from './FluidCoverBackground.vue';
import { coverFusionColors, coverScrimCssForFrame } from '@/utils/coverFusion';
import KrcLyricsView from './KrcLyricsView.vue';
import QueueRulesPanel from './QueueRulesPanel.vue';
const LandscapeStudioStage = defineAsyncComponent(() => import('./LandscapeStudioStage.vue'));

const router = useRouter();
const player = usePlayerStore();
const plugins = usePluginsStore();
const settings = useSettingsStore();
const ui = useUiStore();
const network = useNetworkStore();
const connect = useConnectStore();
const { t } = useI18n();

const weakNetworkPill = computed<{ text: string; canRetry: boolean } | null>(() => {
  if (!network.isOnline && (player.isResolving || player.isBuffering || player.playbackStalledReason === 'offline')) {
    return { text: t('player.offlineRetry'), canRetry: true };
  }
  if (player.playbackStalledReason === 'timeout') {
    return { text: t('player.timeoutRetry'), canRetry: true };
  }
  if (player.playbackStalledReason === 'error') {
    return { text: t('player.connectionLostRetry'), canRetry: true };
  }
  if (player.isResolvingSlow || player.isBufferingSlow) {
    return { text: t('player.bufferingSlow'), canRetry: false };
  }
  return null;
});

// 靜態封面第一優先（1.0.0 封面管線簡化，照 Apple 原則）：
// 共用退回鏈（本地封面檔→本地縮圖→已下載補圖），本地離線擋
// 遠端時退回本地，絕不整張消失。播放中仍無封面（重裝後快取
// 未回填）即時原生提取內嵌圖，靜態必顯。
const extractedCoverUrl = ref('');
const extractedCoverForId = ref('');
function visibleCoverUrl(song: typeof player.currentSong): string {
  if (!song) return '';
  const resolved = resolveSongCoverUrl(song);
  const withOverride =
    resolved && resolved !== song.coverUrl ? { ...song, coverUrl: resolved } : song;
  const url = visibleCoverUrlFor(withOverride, settings.localOfflineModeEnabled, 420);
  if (url) return url;
  if (extractedCoverForId.value === song.id && extractedCoverUrl.value) {
    return extractedCoverUrl.value;
  }
  return '';
}
watch(
  () => player.currentSong?.id,
  async () => {
    const song = player.currentSong;
    extractedCoverUrl.value = '';
    extractedCoverForId.value = '';
    if (!song || !isLocalSong(song)) return;
    if (visibleCoverUrl(song)) return;
    const uri = getLocalFileUri(song);
    if (!uri) return;
    const url = await echoSystem.extractLocalCoverUrl(uri);
    if (url && player.currentSong?.id === song.id) {
      extractedCoverUrl.value = url;
      extractedCoverForId.value = song.id;
    }
  },
  { immediate: true },
);

// Hi-Res / purchase badges use the actual file spec first (scanner/probe
// metadata on the song); the decoded-stream spec only fills gaps, since
// its bit depth is decoder output depth (often 16-bit for a 24-bit file).
const currentBadgeSpec = computed(() => player.displayAudioSpec);
// HR badge (v2.6.1): one per now-playing screen, right after the song
// title (user screenshot: not inside the bottom spec pill). Cover-corner
// and meta-row AudioBadges get hide-hi-res so the same screen never
// stacks two high-res badges; the Dolby Atmos badge likewise shows
// once, in the meta row (cover hides it), with no "E-AC-3 JOC" text
// beside it. Spec text appears once per screen: the progress-row pill.
// Title-slot badge (v2.8.1): ADM > HR > HiFi > AAC, right after the title.
const currentTitleBadge = computed(() =>
  titleBadgeKind(currentBadgeSpec.value, player.currentSong),
);
// 規格標籤一屏一處：沉浸直屏在進度列中央小標籤只顯示規格本身
// （如「ALAC 24 Bit 48 kHz」，不加保真壓縮圖標／文字），其他模式
// 在歌手下方 meta 行顯示。
const currentSpecLabel = computed(() => formatSpecLabel(currentBadgeSpec.value));

// 音質標籤點擊：線上來源開檔位選單切換（切換後續播同位置，
// 走 player.selectQualityForCurrentTrack 既有即時重載）；
// 本地曲目顯示規格資訊，不切換。
const qualityMenuOpen = ref(false);
const analysisOpen = ref(false);
const QUALITY_OPTIONS = [
  { id: '128', label: '標準', spec: '128 kbps' },
  { id: '320', label: '高品質', spec: '320 kbps' },
  { id: 'flac', label: '無損', spec: 'FLAC' },
  { id: 'high', label: '母帶', spec: 'Hi-Res' },
] as const;
const qualityMenuOptions = computed(() => {
  const avail = player.availableQualities;
  return QUALITY_OPTIONS.map((opt) => ({
    ...opt,
    available: !avail.length || avail.includes(opt.id),
    // 1.0.38：已選檔位與實播檔位分開標示（選母帶實播 ALAC 時
    // 母帶=已選、無損=實播），不再混為一談。
    selected: settings.quality === opt.id,
    active: (player.activeStreamQuality || settings.quality) === opt.id,
  }));
});
function onSpecLabelTap() {
  echoSystem.haptic('light');
  const song = player.currentSong;
  if (!song) return;
  if (isLocalSong(song)) {
    // 本地曲目點規格標籤開音質分析（規格資訊在面板內）。
    analysisOpen.value = true;
    return;
  }
  qualityMenuOpen.value = !qualityMenuOpen.value;
}
function selectQualityOption(id: (typeof QUALITY_OPTIONS)[number]['id']) {
  qualityMenuOpen.value = false;
  echoSystem.haptic('selection');
  player.selectQualityForCurrentTrack(id);
}
// Fluid theme (v2.8.1): light / dark / follow interface + dynamic toggle.
const fluidTheme = computed(() => resolveFluidTheme(settings.fluidThemeMode, settings.isDark));
// Dolby Atmos badge (v2.6.3, user screenshot): transparent mark + text
// right after the title, same slot as HR/HiFi — no longer in the meta
// row below the artist. When a track is both Atmos and HR/HiFi the
// badges sit side by side, Atmos first (spatial format before tier).
const currentIsAtmos = computed(() =>
  Boolean(atmosBadgeLabel(player.currentSong, currentBadgeSpec.value)),
);
// Meta-row badges (plain iTunes purchase text only; ADM lives in the
// title slot) render only when present, so no empty row is left behind.
const metaBadgesVisible = computed(() =>
  Boolean(purchaseBadgeLabel(player.currentSong, currentBadgeSpec.value)),
);
// 1.0.36: [M] 母帶圖標放規格膠囊左邊接規格，歌名後不放 M。
const currentIsMaster = computed(() =>
  hasAppleDigitalMasterEvidence(player.currentSong),
);

// Hide-status-bar setting (v2.8.1): applies while the player is open;
// closing the player or turning the setting off restores the bar.
// Landscape system-bar hiding is handled natively with priority.
watch(
  () => [ui.nowPlayingOpen, settings.hideStatusBarInPlayer] as const,
  ([open, enabled]) => {
    void echoSystem.setStatusBarHidden(
      shouldHideStatusBar({ enabled, nowPlayingOpen: open }),
    );
  },
  { immediate: true },
);
onUnmounted(() => {
  void echoSystem.setStatusBarHidden(false);
});

// Local motion cover: only for the current local track, only when the
// setting is on. Remote URLs are rejected inside resolveMotionCoverSrc
// (local zero-network); load failure falls back to the static cover.
// v2.8.1 第 19 條：專輯資料夾本地影片優先；沒有本地影片時用使用者
// 主動抓取快取的 Apple Music 動態封面（方形／直式雙版本，皆為本地
// mp4，播放不連網）。方形框用方形、直屏沉浸 backdrop 用直式 tall。
void ensureAnimatedArtworkLoaded();
function motionCoverPairFor(song: typeof player.currentSong): MotionCoverPair {
  void animatedArtworkVersion.value;
  if (!settings.motionCoverEnabled || !song || !isLocalSong(song)) {
    return { square: '', tall: '', fromCache: false };
  }
  return motionCoverPairForSong(song, settings.animatedArtworkEnabled);
}
const motionCoverPair = computed(() => motionCoverPairFor(player.currentSong));
// 1.0.16 封面來源：依實際顯示匹配，本地標「本地靜態封面」或
// 「本地動態封面」，不再固定寫舊標籤／本地封面檔。
const coverSource = computed(() =>
  coverSourceLabel(
    player.currentSong,
    settings.localOfflineModeEnabled,
    extractedCoverForId.value === player.currentSong?.id ? extractedCoverUrl.value : '',
    {
      hasMotion: Boolean(motionCoverPair.value.square || motionCoverPair.value.tall),
      fromCache: motionCoverPair.value.fromCache,
    },
  ),
);
// 1.0.15 動態封面沒有就自動抓取、無需授權：切歌後本地無 tall/square、
// 快取也沒有時，背景靜默抓一次（同專輯本 session 只試一次，失敗退
// 靜態不打擾）；設定關閉動態封面/抓取時不抓。抓到後 pair 自動接上。
const autoFetchTried = new Map<string, number>();
watch(
  () => player.currentSong,
  (song) => {
    if (!song || !settings.motionCoverEnabled || !settings.animatedArtworkEnabled) return;
    if (!isLocalSong(song)) return;
    const artist = String(song.artist || '').trim();
    const album = String(song.album || '').trim();
    if (!artist || !album) return;
    const key = `${artist}|${album}`.toLowerCase();
    // 1.0.27 檢測修：失敗不再整段 session 放棄，5 分鐘後可再試；
    // 查詢形式含英文名/iTunes 補齊名，標籤名查不到換形式查。
    const last = autoFetchTried.get(key) || 0;
    if (Date.now() - last < 5 * 60 * 1000) return;
    void ensureAnimatedArtworkLoaded().then(async () => {
      const pair = motionCoverPairFor(player.currentSong);
      if (pair.square || pair.tall) return;
      autoFetchTried.set(key, Date.now());
      const forms = animatedArtworkLookupForms(song);
      for (const a of forms.artists) {
        for (const b of forms.albums) {
          try { await fetchAndCacheAnimatedArtwork(a, b); return; } catch { /* 換形式再查 */ }
        }
      }
    });
  },
  { immediate: true },
);
const motionCoverSrc = computed(() => pickMotionCoverSrc(motionCoverPair.value, 'square'));
const motionCoverTallSrc = computed(() => pickMotionCoverSrc(motionCoverPair.value, 'tall'));
const motionCoverActive = computed(
  // Lyrics page keeps the cover moving too (mini header / morphed
  // slot); only the queue page pauses it (v2.8.1).
  () => ui.nowPlayingOpen && ui.nowPlayingMode !== 'queue' && player.isPlaying,
);

// Immersive fullscreen cover (Apple-Music-style, v2.4 default): the ring
// artwork slot fills the whole viewport and meta/controls sit on a
// blurred dark gradient scrim over its lower half. Square-card layout
// stays available via the cover-style toggle; choice persists locally.
const NP_IMMERSIVE_COVER_KEY = 'melune.np.immersiveCover';
const immersiveCover = ref(
  (() => {
    try {
      return localStorage.getItem(NP_IMMERSIVE_COVER_KEY) !== '0';
    } catch {
      return true;
    }
  })(),
);

// Immersive chrome (v2.5): no drag pill, no top return bar, no volume
// row. Corner buttons auto-hide after a few seconds and reappear on a
// cover tap; drag-down on the cover still dismisses the sheet, so the
// user is never trapped without a way back.
const chromeVisible = ref(true);
let chromeHideTimer: ReturnType<typeof setTimeout> | null = null;

function clearChromeHideTimer() {
  if (chromeHideTimer) {
    clearTimeout(chromeHideTimer);
    chromeHideTimer = null;
  }
}

function scheduleChromeAutoHide() {
  clearChromeHideTimer();
  if (!immersiveCover.value || ui.nowPlayingMode !== 'cover' || !player.isPlaying) return;
  chromeHideTimer = setTimeout(() => {
    chromeHideTimer = null;
    if (immersiveCover.value && ui.nowPlayingMode === 'cover' && player.isPlaying) {
      chromeVisible.value = false;
    }
  }, 3500);
}

function revealChrome() {
  chromeVisible.value = true;
  scheduleChromeAutoHide();
}

const immersiveChromeHidden = computed(
  () => immersiveCover.value && ui.nowPlayingMode === 'cover' && !chromeVisible.value,
);

// Salt-Player-style long-press-play immersive mode (v2.5): long-pressing
// the play button hides meta + controls entirely (pure cover/video);
// any cover tap brings them back. Short press still toggles playback.
const immersiveHudHidden = ref(false);
let playLongPressTimer: ReturnType<typeof setTimeout> | null = null;
let playLongPressFired = false;

function onPlayPointerDown() {
  playLongPressFired = false;
  if (playLongPressTimer) clearTimeout(playLongPressTimer);
  playLongPressTimer = setTimeout(() => {
    playLongPressTimer = null;
    playLongPressFired = true;
    immersiveHudHidden.value = !immersiveHudHidden.value;
    chromeVisible.value = !immersiveHudHidden.value;
    echoSystem.haptic('medium');
  }, 550);
}

function onPlayPointerUp() {
  if (playLongPressTimer) {
    clearTimeout(playLongPressTimer);
    playLongPressTimer = null;
  }
}

function onPlayClick() {
  if (playLongPressFired) {
    playLongPressFired = false;
    return;
  }
  player.togglePlay();
}

// Fullscreen motion backdrop (v2.5): native video behind the WebView.
// Ready only after the native first frame, so the static cover + fluid
// background stay up as the poster until video is really showing.
const motionBackdropReady = ref(false);
// 1.0.44 就緒旗標綁來源：切歌舊影片層先撤（readySrc 清空、
// 靜幀先上），新影片首幀來源對得上目前歌曲才換層，舊層
// 不得在新靜幀之上殘留形成雙層。
const motionBackdropReadySrc = ref('');
// 平板分欄：原生影片在 WebView 之後，靜態封面不退場就會一直
// 蓋住影片（封面不會動）。首幀就緒後靜幀淡出，錯誤/切歌退回。
const tabletMotionReady = ref(false);
watch(motionCoverSrc, () => { tabletMotionReady.value = false; });
// 1.0.44 切歌先撤舊層後上新層：歌曲一換立即撤影片就緒
// （靜幀先上蓋住原生舊幀），新影片首幀到才換層；同來源
// 重用（同專輯連播）也先撤，避免舊幀殘留與新靜幀雙層。
watch(
  () => player.currentSong?.id,
  () => {
    motionBackdropReady.value = false;
    motionBackdropReadySrc.value = '';
    motionCenterReady.value = false;
    motionBackdropHeartbeatAt = 0;
  },
);
const motionCenterReady = ref(false);
const motionBackdropWantedRaw = computed(
  () =>
    immersiveCover.value &&
    ui.nowPlayingMode === 'cover' &&
    Boolean(motionCoverSrc.value) &&
    !isLandscape.value &&
    !isTabletLandscapeSplit.value,
);
// 1.0.37 無縫展開：專輯頁同一支影片展開/收起期間，影片維持
// overlay-above 模式逐幀跟隨 FLIP 矩形（anchor 量測），轉場
// 結束才切 backdrop-behind（原生保留 SurfaceTexture 不黑幀）。
const seamlessTransitioning = ref(false);
// 1.0.40 融合色票：與專輯頁同一推導（coverFusionColors），
// overlay 底色／scrim／框底淡出／原生 backdrop 漸層同源，
// 專輯與播放同底色、展開不跳色、不疊黑。
const npFusion = computed(() =>
  coverFusionColors(player.palette.dominant || player.palette.fluidColors[0]),
);
const npDominantRgb = computed(() => npFusion.value.baseRgb);
const npDeepRgb = computed(() => npFusion.value.deepRgb);
const seamlessMatch = computed(
  () =>
    Boolean(ui.seamlessCover?.src) &&
    (isSameMotionSrc(ui.seamlessCover?.src, motionCoverTallSrc.value) ||
      isSameMotionSrc(ui.seamlessCover?.src, motionCoverSrc.value)),
);
const motionBackdropWanted = computed(
  () => motionBackdropWantedRaw.value && !seamlessTransitioning.value,
);

// 直屏沉浸（backdrop）優先直式 tall（全寬 3:4 貼頂、完整不裁，
// 下半部模糊漸層由 UI 層融進深色），方形框用 square；
// 缺 tall 時退回 square 完整顯示＋模糊延伸（原生 aspect-fit，
// 靜態封面模糊層保留）。本地影片只有一支，長寬比由原生判斷
// 鋪滿或完整顯示。
const motionCoverCenterSrc = computed(() =>
  motionBackdropWanted.value ? motionCoverTallSrc.value : motionCoverSrc.value,
);
const motionBackdropVariant = computed<'tall' | 'square' | 'local'>(() => {
  const pair = motionCoverPair.value;
  if (!pair.fromCache) return 'local';
  return pair.tall && pair.tall !== pair.square ? 'tall' : 'square';
});
// 1.0.44 variant 只看原始需求，不看轉場中的 wanted：無縫展開
// 期間 wanted 被關掉，舊版三層在不同時刻翻 variant 幾何
// 不同步（雙層錯位根因）。轉場只切 backdrop/overlay 模式，
// 封面框矩形全程不變，結束強制同框。
const motionBackdropSquare = computed(
  () => motionBackdropWantedRaw.value && motionBackdropVariant.value === 'square',
);
// 方形版完整顯示時上下留白比例：模糊延伸層只露在留白區，
// 中間方形影片區透出原生影片，不被模糊靜態封面蓋住。
const motionBackdropSquareStyle = computed(() => {
  void isLandscape.value;
  if (!motionBackdropSquare.value || typeof window === 'undefined') return undefined;
  const w = window.innerWidth;
  const h = window.innerHeight;
  if (!w || !h || h <= w) return undefined;
  const topPct = Math.max(0, ((h - w) / 2 / h) * 100);
  return { '--np-motion-square-top': `${topPct.toFixed(2)}%` } as Record<string, string>;
});
// 頻譜 bars 開啟時，控制區上方多一條頻譜帶；封面／歌詞／佇列區
// 同步多預留同等高度，版面往上讓位而不是被 bars 蓋住。
const spectrumReserveStyle = computed(() => {
  if (!settings.spectrumBarsEnabled) return undefined;
  const reserve = SPECTRUM_BARS_HEIGHT_PX[settings.spectrumBarsHeight] + 10;
  return { '--np-spectrum-reserve': `${reserve}px` } as Record<string, string>;
});
// 真直式版（抓取快取 tall）才用全寬 3:4 貼頂框；本地影片／方形退回
// 維持全框 aspect-fit＋模糊延伸，不裁主體。
const motionCoverIsTall = computed(
  () =>
    motionBackdropWantedRaw.value &&
    motionCoverPair.value.fromCache &&
    Boolean(motionCoverPair.value.tall) &&
    motionCoverCenterSrc.value === motionCoverPair.value.tall,
);
// 1.0.44 單一封面框：靜幀／槽位圖／原生影片共用同一矩形
// （coverFrameGeometry），經 CSS 變數注入 overlay，原生
// payload 送同一矩形，不再三層各算各的。
const coverFrameVariant = computed<CoverFrameVariant>(() =>
  motionCoverIsTall.value ? 'tall' : motionBackdropSquare.value ? 'square' : 'full',
);
const coverFrame = computed(() =>
  coverFrameRect({
    viewportWidth: viewportWidth.value,
    viewportHeight: viewportHeight.value,
    frameHeight: immersiveFrameHeightPx.value,
    variant: coverFrameVariant.value,
  }),
);
// 1.0.45 scrim 以封面框底為錨：框底前 140px alpha 拉到接近 1，
// 框底落在螢幕任何高度都不留橫向硬邊（舊固定百分比停點在
// 框底 47% 時 alpha 只有約 0.18）。
const npFusionScrimCss = computed(() => {
  const vh = viewportHeight.value || (typeof window !== 'undefined' ? window.innerHeight : 0);
  if (!vh) return npFusion.value.scrimCss;
  return coverScrimCssForFrame(
    npFusion.value.deepRgb,
    (coverFrame.value.top + coverFrame.value.height) / vh,
    vh,
  );
});
const motionBackdropReadyVisible = computed(
  () =>
    motionBackdropReady.value &&
    isReadyForCurrentSrc(
      motionBackdropReadySrc.value,
      motionCoverCenterSrc.value,
      isSameMotionSrc,
    ),
);
const coverLayers = computed(() =>
  coverLayerVisibility({
    immersive: immersiveCover.value && ui.nowPlayingMode === 'cover',
    hasPoster: Boolean(posterCoverUrl.value && !posterExhausted.value),
    videoReadyForCurrent: motionBackdropReadyVisible.value,
  }),
);

let motionBackdropHeartbeatAt = 0;

watch([motionCoverCenterSrc, motionBackdropWantedRaw, () => ui.nowPlayingOpen], () => {
  // 1.0.37：無縫展開同一支影片已在專輯頁畫出首幀，靜幀門控
  // 不重設，避免展開瞬間靜態封面閃現蓋住影片。
  if (!(ui.nowPlayingOpen && seamlessMatch.value && ui.seamlessCover?.ready)) {
    motionBackdropReady.value = false;
    motionBackdropReadySrc.value = '';
    motionCenterReady.value = false;
    motionBackdropHeartbeatAt = 0;
  } else {
    motionBackdropReady.value = true;
    motionBackdropReadySrc.value = motionCoverCenterSrc.value;
    motionCenterReady.value = true;
    motionBackdropHeartbeatAt = Date.now();
  }
  if (!ui.nowPlayingOpen) motionDiagOpen.value = false;
});

// 靜態封面墊底門控（v2.8.3 封面迴歸修正）：沉浸 tall／方形 backdrop
// 無論影片是否就緒，靜態封面＋模糊延伸＋流體背景先墊底顯示；只有
// 原生首幀心跳持續到達（影片真的畫在 WebView 之後）才退場露出影片。
// 心跳逾時（surface 重建、owner 被搶、暫停後新 surface 沒畫出幀）或
// 播放錯誤時立即退回墊底——舊版就緒旗標一設就不再退回，影片消失後
// 只剩調色盤漸層的棕色空白，靜態與動態封面同時不見。
let motionBackdropWatchdog: ReturnType<typeof setInterval> | null = null;

function onMotionBackdropReady(src?: string) {
  // 轉場期間影片走 overlay anchor 同框顯示，就緒照樣登記；
  // 來源不是目前歌曲的（切歌舊層遲到首幀）直接忽略。
  if (src && !isSameMotionSrc(src, motionCoverCenterSrc.value)) return;
  if (!motionBackdropWantedRaw.value) return;
  motionBackdropHeartbeatAt = Date.now();
  motionBackdropReady.value = true;
  motionBackdropReadySrc.value = motionCoverCenterSrc.value;
}

function onMotionBackdropError() {
  motionBackdropHeartbeatAt = 0;
  motionBackdropReady.value = false;
  motionBackdropReadySrc.value = '';
}

// 方形框影片就緒後靜態層退場：影片長寬比與方形框不同時，
// 兩側只剩背景色，不再露出靜態封面形成重複邊柱（同框同尺寸）。
function onMotionCenterReady(src?: string) {
  if (src && !isSameMotionSrc(src, motionCoverCenterSrc.value)) return;
  motionCenterReady.value = true;
  onMotionBackdropReady(src);
}
function onMotionCenterError() {
  motionCenterReady.value = false;
  onMotionBackdropError();
}

function stopMotionBackdropWatchdog() {
  if (motionBackdropWatchdog) {
    clearInterval(motionBackdropWatchdog);
    motionBackdropWatchdog = null;
  }
}

watch(motionBackdropWantedRaw, (wanted) => {
  stopMotionBackdropWatchdog();
  // WebView <video> 路徑（桌面）沒有原生心跳，ready 一次即定版；
  // 看門狗只管原生 backdrop。
  if (!wanted || !motionCoverNative.isSupported()) return;
  motionBackdropWatchdog = setInterval(() => {
    if (
      motionBackdropReady.value &&
      isMotionBackdropHeartbeatStale(motionBackdropHeartbeatAt, Date.now())
    ) {
      motionBackdropReady.value = false;
      motionBackdropReadySrc.value = '';
    }
  }, 350);
});

onUnmounted(stopMotionBackdropWatchdog);

// 迷你→全屏展開轉場（v2.8.2 定版）：單一容器自迷你播放器矩形展開、
// 頂角圓角 16、曲線 cubic-bezier(0.2, 0.06, 0, 1)；overlay 不重建、
// 靜幀墊底，封面連續不跳、不黑屏。無矩形（其他入口）退回上拉。
function npExpandKeyframes(el: HTMLElement, reverse: boolean): Keyframe[] | null {
  // 1.0.37：無縫展開/收起以專輯 header 矩形為起訖（收起時重測
  // 目前 header 位置，捲動後仍對齊）；無登記才退回迷你矩形。
  if (seamlessMatch.value && typeof window !== 'undefined') {
    let rect = ui.seamlessCover?.rect || null;
    if (reverse) {
      const header = document.querySelector('[data-album-motion-header]');
      const hr = header?.getBoundingClientRect();
      if (hr && hr.width > 40) {
        rect = { left: hr.left, top: hr.top, width: hr.width, height: hr.height };
      }
    }
    const frames = seamlessExpandKeyframes(
      rect,
      { width: window.innerWidth, height: window.innerHeight },
      reverse,
    );
    if (frames) return frames;
  }
  const rect = ui.miniPlayerRect;
  if (!rect || typeof window === 'undefined' || !window.innerWidth || !window.innerHeight) {
    return null;
  }
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return null;
  const sx = Math.max(0.05, rect.width / window.innerWidth);
  const sy = Math.max(0.05, rect.height / window.innerHeight);
  const from: Keyframe = {
    transform: `translate3d(${rect.left}px, ${rect.top}px, 0) scale3d(${sx}, ${sy}, 1)`,
    borderRadius: '16px',
    opacity: 1,
  };
  const to: Keyframe = {
    transform: 'translate3d(0, 0, 0) scale3d(1, 1, 1)',
    borderRadius: '0px',
    opacity: 1,
  };
  void el;
  return reverse ? [to, from] : [from, to];
}
// 1.0.44 轉場收尾保證：finish／cancel／逾時三路都結算，
// seamlessTransitioning 不得卡死——卡死時 backdrop 永遠不切回、
// 影片停在 overlay 圓角矩形與靜幀雙層錯位（根因之一）。
let npTransitionToken = 0;
function settleNpTransition(token: number, finish: () => void) {
  if (token !== npTransitionToken) return;
  npTransitionToken += 1;
  seamlessTransitioning.value = false;
  finish();
  // 轉場結束強制同框：重測封面框，三層回到同一矩形
  scheduleMeasureArtworkSlots();
}
function armNpTransitionSettle(token: number, finish: () => void, ms: number) {
  setTimeout(() => settleNpTransition(token, finish), ms);
}
function onNpEnter(el: Element, done: () => void) {
  const node = el as HTMLElement;
  const token = ++npTransitionToken;
  if (seamlessMatch.value) seamlessTransitioning.value = true;
  const frames = npExpandKeyframes(node, false);
  node.style.transformOrigin = '0 0';
  const anim = node.animate(
    frames ?? [
      { transform: 'translate3d(0, 100%, 0)', opacity: 0.96 },
      { transform: 'translate3d(0, 0, 0)', opacity: 1 },
    ],
    { duration: 460, easing: 'cubic-bezier(0.2, 0.06, 0, 1)', fill: 'both' },
  );
  const finish = () => {
    anim.cancel();
    node.style.transformOrigin = '';
    done();
  };
  anim.onfinish = () => settleNpTransition(token, finish);
  anim.oncancel = () => settleNpTransition(token, finish);
  armNpTransitionSettle(token, finish, 720);
}
function onNpLeave(el: Element, done: () => void) {
  const node = el as HTMLElement;
  const token = ++npTransitionToken;
  if (seamlessMatch.value) seamlessTransitioning.value = true;
  const frames = npExpandKeyframes(node, true);
  node.style.transformOrigin = '0 0';
  const anim = node.animate(
    frames ?? [
      { transform: 'translate3d(0, 0, 0)', opacity: 1 },
      { transform: 'translate3d(0, 100%, 0)', opacity: 0.96 },
    ],
    { duration: 380, easing: 'cubic-bezier(0.2, 0.06, 0, 1)', fill: 'both' },
  );
  const finish = () => done();
  anim.onfinish = () => settleNpTransition(token, finish);
  anim.oncancel = () => settleNpTransition(token, finish);
  armNpTransitionSettle(token, finish, 640);
}

watch(motionBackdropReadyVisible, (ready) => {
  if (typeof document !== 'undefined') {
    document.documentElement.classList.toggle('np-motion-backdrop', ready);
  }
});

// 點專輯圖顯示動態封面資訊（來源檔名／尺寸／狀態，複用
// MotionCoverDiagnostics 資料）；長按同樣開啟。與滑動切歌、
// 下拉關閉、雙擊愛心共存：單點等雙擊窗過了才開資訊，
// 雙擊愛心取消單點；移動超過手勢門檻取消長按。
const motionDiagOpen = ref(false);
let coverLongPressTimer: ReturnType<typeof setTimeout> | null = null;
let coverLongPressFiredAt = 0;
let coverTapInfoTimer: ReturnType<typeof setTimeout> | null = null;
function clearCoverLongPress() {
  if (coverLongPressTimer) {
    clearTimeout(coverLongPressTimer);
    coverLongPressTimer = null;
  }
}
function clearCoverTapInfo() {
  if (coverTapInfoTimer) {
    clearTimeout(coverTapInfoTimer);
    coverTapInfoTimer = null;
  }
}
function scheduleCoverTapInfo() {
  clearCoverTapInfo();
  coverTapInfoTimer = setTimeout(() => {
    coverTapInfoTimer = null;
    if (karaokeSliderOpen.value) return; // 1.0.22 人聲滑桿開啟時不彈診斷
    motionDiagOpen.value = !motionDiagOpen.value;
    if (motionDiagOpen.value) echoSystem.haptic('light');
  }, 320);
}
function armCoverLongPress() {
  clearCoverLongPress();
  coverLongPressTimer = setTimeout(() => {
    coverLongPressTimer = null;
    if (karaokeSliderOpen.value) return; // 1.0.22 同上
    coverLongPressFiredAt = Date.now();
    clearCoverTapInfo();
    motionDiagOpen.value = true;
    echoSystem.haptic('medium');
  }, 650);
}

onMounted(() => {
  if (typeof window !== 'undefined') {
    window.addEventListener('resize', handleViewportResize);
    window.addEventListener('orientationchange', handleViewportResize);
  }
});

// Track active landscape sub-mode / opacity so opaque plugin stages pause hidden FluidCoverBackground (saves GPU!)
const activeLandscapeMode = ref<'studio' | 'mosaic' | 'coverflow' | 'vinyl'>('studio');
const activeLandscapeOpaque = ref(false);

// Shared Chorus Climax marker unified from player store (KuGou climax -> native acoustic -> lyric/golden fallback)
const climaxRange = computed(() => player.climaxRange);

// Adjacent queue songs for 3-slot ring cover carousel
const prevQueueSong = computed(() => {
  const len = player.queue.length;
  if (len <= 1 || player.currentIndex < 0) return null;
  return player.queue[(player.currentIndex - 1 + len) % len] || null;
});

const nextQueueSong = computed(() => {
  if (player.upcomingNextSong) return player.upcomingNextSong;
  const len = player.queue.length;
  if (len <= 1 || player.currentIndex < 0) return null;
  return player.queue[(player.currentIndex + 1) % len] || null;
});

// Preload adjacent tracks' motion covers (v2.5 loading optimisation):
// the native side prepares the next cover in a paused second player.
watch(
  () => [
    ui.nowPlayingOpen,
    settings.motionCoverEnabled,
    settings.animatedArtworkEnabled,
    animatedArtworkVersion.value,
    prevQueueSong.value?.motionCover,
    prevQueueSong.value?.artist,
    prevQueueSong.value?.album,
    nextQueueSong.value?.motionCover,
    nextQueueSong.value?.artist,
    nextQueueSong.value?.album,
  ],
  ([open, enabled]) => {
    if (!open || !enabled) return;
    const nextSrc = pickMotionCoverSrc(motionCoverPairFor(nextQueueSong.value), 'square');
    const prevSrc = pickMotionCoverSrc(motionCoverPairFor(prevQueueSong.value), 'square');
    if (nextSrc) motionCoverNative.preload(nextSrc);
    else if (prevSrc) motionCoverNative.preload(prevSrc);
  },
);

// Cover-adaptive lyric ink for DOM lyric surfaces (canvas uses the same).
const lyricPalette = computed(() => lyricPaletteFromCover(player.palette));
const lyricPaletteStyle = computed(() => ({
  '--np-lyric-active': lyricPalette.value.activeCss,
  '--np-lyric-highlight': lyricPalette.value.highlightCss,
  '--np-lyric-upcoming': lyricPalette.value.upcomingCss,
  '--np-lyric-sub': lyricPalette.value.subCss,
}));

function toggleImmersiveCover() {
  immersiveCover.value = !immersiveCover.value;
  try {
    localStorage.setItem(NP_IMMERSIVE_COVER_KEY, immersiveCover.value ? '1' : '0');
  } catch {
    // Private mode / storage unavailable: keep the in-memory choice.
  }
  echoSystem.haptic('selection');
  void nextTick(() => scheduleMeasureArtworkSlots());
}

// Double-buffered pre-decoded cover URL: zero empty gray flash on track switch!
const { displayedCoverUrl } = useDecodedCover(() => visibleCoverUrl(player.currentSong));

// 封面模型（靜幀與影片同模型、variant 自帶 fallback）：沉浸墊底
// 依候選鏈逐一退回，載入失敗換下一張、全部失敗顯示品牌佔位，
// 永不整片調色盤空白。線上串流遠端封面與本地封面同一模型。
const posterArtwork = computed(() =>
  resolveArtwork(player.currentSong, {
    scene: 'immersive',
    isLocal: isLocalSong(player.currentSong),
    localOfflineModeEnabled: settings.localOfflineModeEnabled,
    displayCssPx: 420,
    extractedCoverUrl:
      extractedCoverForId.value === player.currentSong?.id ? extractedCoverUrl.value : '',
    overrideCoverUrl: player.currentSong ? resolveSongCoverUrl(player.currentSong) : '',
  }),
);
const posterCandidateIndex = ref(0);
watch(
  () => posterArtwork.value.containerKey,
  () => {
    posterCandidateIndex.value = 0;
  },
);
const posterCoverUrl = computed(
  () =>
    posterArtwork.value.candidates[posterCandidateIndex.value] ||
    displayedCoverUrl.value ||
    '',
);
const posterExhausted = computed(
  () =>
    posterArtwork.value.candidates.length > 0 &&
    posterCandidateIndex.value >= posterArtwork.value.candidates.length,
);
function onPosterCoverError() {
  // 失敗退回是模型的一部分：換下一候選，用盡顯示品牌佔位。
  posterCandidateIndex.value += 1;
}

// Tablet & unfolded foldable horizontal dual-column NowPlaying (Apple Music iPadOS layout)
const { isTabletLandscapeSplit, isLandscapeViewport, width: viewportWidth, height: viewportHeight } = useResponsiveViewport();
const tabletRightTab = ref<'lyrics' | 'queue'>('lyrics');

function onTabletCoverTap() {
  const now = Date.now();
  if (now - lastCoverTapAt < 290 && player.currentSong) {
    lastCoverTapAt = 0;
    void player.toggleFavorite(player.currentSong);
    heartBurst.value = true;
    if (heartBurstTimer) clearTimeout(heartBurstTimer);
    heartBurstTimer = setTimeout(() => {
      heartBurst.value = false;
    }, 650);
  } else {
    lastCoverTapAt = now;
  }
}

// Native fluid curtain + bidirectional render-ready orientation handshake:
// Native DecorView curtain (110ms fade-in + VSync) -> OS Crossfade rotation -> viewport flip ->
// single-shot mount + 2x rAF + GPU texture settle -> native curtain unveil (220ms). Zero half-screen white flash!
const renderedLandscape = ref(false);
const orientationPhase = ref<OrientationTransitionPhase>('idle');
const orientationStageClass = computed(() => computeOrientationStageClass(orientationPhase.value));
/**
 * 1.0.12 旋轉不錯亂：實際橫屏舞台 = 明確進橫屏（編排提交）或
 * 物理旋轉後視窗已橫向（自動 Duo，手機/平板一致）。
 * 舊版只認編排提交：視窗已橫向但 renderedLandscape 還沒提交時，
 * 直屏舞台被塞進橫向視窗（封面裁切、歌詞壓封面、控制列疊滿屏）；
 * 平板旋轉則落入分欄而非 Duo。自動 Duo 讓舞台跟視窗方向同步，
 * 不等編排計時器。使用者按退出後 autoLandscapeSuppressed 抑制
 * 自動跳回，直到視窗轉回直向才清除。
 */
const autoLandscape = computed(() =>
  shouldAutoLandscape({
    nowPlayingOpen: ui.nowPlayingOpen,
    viewportLandscape: isLandscapeViewport.value,
    suppressed: ui.autoLandscapeSuppressed,
    hasLandscapeCapability: plugins.hasLandscapeCapability,
  }),
);
const effectiveLandscape = computed(() => renderedLandscape.value || autoLandscape.value);
const isLandscape = computed(() => effectiveLandscape.value);
/** 平板分欄只作無橫屏能力/已退出橫屏時的退路；有 Duo 時旋轉直接進 Duo。 */
const showTabletSplit = computed(() => isTabletLandscapeSplit.value && !effectiveLandscape.value);
/**
 * 轉向不重建：橫屏舞台與平板分欄首次顯示後保持掛載（v-show 切換），
 * 歌詞 canvas、右欄分頁、封面/黑膠樣式與 HUD 狀態跨旋轉保留，
 * 不再每次轉向重建造成閃爍與量測錯位。直屏舞台同理保持掛載。
 */
const landscapeStageMounted = ref(false);
const tabletSplitMounted = ref(false);
watch(
  effectiveLandscape,
  (value) => {
    if (value) landscapeStageMounted.value = true;
    ui.nowPlayingLandscapeEffective = value && ui.nowPlayingOpen;
  },
  { immediate: true },
);
watch(
  showTabletSplit,
  (value) => {
    if (value) tabletSplitMounted.value = true;
  },
  { immediate: true },
);
watch(isLandscapeViewport, (landscapeViewport) => {
  if (!landscapeViewport) ui.autoLandscapeSuppressed = false;
});

let orientationSeq = 0;
let orientationFadeTimer: ReturnType<typeof setTimeout> | null = null;
let orientationWaitTimer: ReturnType<typeof setTimeout> | null = null;
let orientationSettleTimer: ReturnType<typeof setTimeout> | null = null;
let orientationResizeHandler: (() => void) | null = null;
let orientationRaf = 0;

function clearOrientationTransitionTimers() {
  if (orientationFadeTimer) {
    clearTimeout(orientationFadeTimer);
    orientationFadeTimer = null;
  }
  if (orientationWaitTimer) {
    clearTimeout(orientationWaitTimer);
    orientationWaitTimer = null;
  }
  if (orientationSettleTimer) {
    clearTimeout(orientationSettleTimer);
    orientationSettleTimer = null;
  }
  if (orientationResizeHandler && typeof window !== 'undefined') {
    window.removeEventListener('resize', orientationResizeHandler);
    window.removeEventListener('orientationchange', orientationResizeHandler);
    orientationResizeHandler = null;
  }
  if (orientationRaf) {
    cancelAnimationFrame(orientationRaf);
    orientationRaf = 0;
  }
}

function setDocumentDarkBackdrop(active: boolean) {
  if (typeof document === 'undefined') return;
  document.documentElement.classList.toggle('np-dark-backdrop', active);
}

watch(
  () => ui.nowPlayingOpen,
  (open) => {
    setDocumentDarkBackdrop(open);
  },
  { immediate: true },
);

async function runOrientationChoreography(targetLandscape: boolean) {
  const seq = ++orientationSeq;
  clearOrientationTransitionTimers();

  const curtainColors = normalizeFluidCurtainColors(player.palette.fluidColors);

  if (!ui.nowPlayingOpen) {
    renderedLandscape.value = false;
    orientationPhase.value = 'idle';
    void echoSystem.setScreenOrientation('portrait', {
      fluidColors: curtainColors,
      useCurtain: true,
      autoDismissMs: 320,
    });
    return;
  }

  if (renderedLandscape.value === targetLandscape && orientationPhase.value === 'idle') {
    return;
  }

  // Native Android path: synchronous DecorView FluidTransitionCurtainView covers WebView across the entire rotation
  if (Capacitor.isNativePlatform()) {
    const res = await echoSystem.setScreenOrientation(targetLandscape ? 'landscape' : 'portrait', {
      fluidColors: curtainColors,
      useCurtain: true,
      autoDismissMs: 1100,
    });
    if (seq !== orientationSeq) return;

    const transitionId = res.transitionId;
    const commitNativeRotatedStage = () => {
      if (seq !== orientationSeq) return;
      clearOrientationTransitionTimers();
      // Mount target stage ONCE behind the 100%-opaque native fluid curtain
      renderedLandscape.value = targetLandscape;
      orientationPhase.value = 'idle';
      void nextTick(() => {
        if (seq !== orientationSeq) return;
        orientationRaf = requestAnimationFrame(() => {
          if (seq !== orientationSeq) return;
          orientationRaf = requestAnimationFrame(() => {
            if (seq !== orientationSeq) return;
            orientationRaf = 0;
            // Allow Chromium Viz/GPU thread to swap the new full-width texture before native curtain fades out
            orientationSettleTimer = setTimeout(() => {
              orientationSettleTimer = null;
              if (seq !== orientationSeq) return;
              void echoSystem.completeOrientationTransition(transitionId);
            }, GPU_SETTLE_DELAY_MS);
          });
        });
      });
    };

    if (
      typeof window === 'undefined' ||
      !res.rotated ||
      doesViewportMatchOrientation(window.innerWidth, window.innerHeight, targetLandscape)
    ) {
      commitNativeRotatedStage();
      return;
    }

    const checkNativeSettled = () => {
      if (seq !== orientationSeq) return;
      if (doesViewportMatchOrientation(window.innerWidth, window.innerHeight, targetLandscape)) {
        commitNativeRotatedStage();
      }
    };

    orientationResizeHandler = checkNativeSettled;
    window.addEventListener('resize', checkNativeSettled);
    window.addEventListener('orientationchange', checkNativeSettled);
    orientationWaitTimer = setTimeout(() => {
      if (seq === orientationSeq) commitNativeRotatedStage();
    }, ROTATION_WAIT_CEILING_MS);
    return;
  }

  // Non-native / Web fallback: pure-GPU stage dissolve & spring reveal
  orientationPhase.value = 'fading-out';

  const commitWebRotatedStage = () => {
    if (seq !== orientationSeq) return;
    clearOrientationTransitionTimers();
    renderedLandscape.value = targetLandscape;
    orientationPhase.value = 'revealing';
    orientationRaf = requestAnimationFrame(() => {
      if (seq !== orientationSeq) return;
      orientationRaf = requestAnimationFrame(() => {
        if (seq !== orientationSeq) return;
        orientationPhase.value = 'idle';
      });
    });
  };

  orientationFadeTimer = setTimeout(() => {
    if (seq !== orientationSeq) return;
    orientationFadeTimer = null;
    orientationPhase.value = 'rotating';

    if (typeof window === 'undefined') {
      commitWebRotatedStage();
      return;
    }

    const checkWebSettled = () => {
      if (seq !== orientationSeq) return;
      if (doesViewportMatchOrientation(window.innerWidth, window.innerHeight, targetLandscape)) {
        clearOrientationTransitionTimers();
        orientationRaf = requestAnimationFrame(() => {
          if (seq === orientationSeq) commitWebRotatedStage();
        });
      }
    };

    orientationResizeHandler = checkWebSettled;
    window.addEventListener('resize', checkWebSettled);
    window.addEventListener('orientationchange', checkWebSettled);

    orientationWaitTimer = setTimeout(() => {
      if (seq === orientationSeq) commitWebRotatedStage();
    }, 260);
  }, 110);
}

watch(
  () => ui.nowPlayingLandscape,
  (target) => {
    runOrientationChoreography(target);
  },
);

function enterLandscapeMode() {
  if (!plugins.hasLandscapeCapability) {
    ui.showToast(t('player.enableCoverStage'));
    return;
  }
  ui.setNowPlayingLandscape(true);
}

watch(
  () => plugins.hasLandscapeCapability,
  (enabled) => {
    if (!enabled && ui.nowPlayingLandscape) {
      ui.setNowPlayingLandscape(false);
    }
  },
);

function handleViewportResize() {
  if (!effectiveLandscape.value && ui.nowPlayingOpen) {
    measureArtworkSlots();
  }
}

watch([effectiveLandscape, showTabletSplit], ([nextLand, nextSplit]) => {
  if (!nextLand && !nextSplit && ui.nowPlayingOpen) {
    artworkReadyForTransition.value = false;
    void nextTick(() => {
      measureArtworkSlots();
      attachSlotObserver();
      readyRaf1 = requestAnimationFrame(() => {
        measureArtworkSlots();
        readyRaf2 = requestAnimationFrame(() => {
          artworkReadyForTransition.value = true;
        });
      });
    });
  } else {
    detachSlotObserver();
  }
});

// Background pre-decode adjacent covers into shared decodedUrlCache so frame 1 of swipe & post-commit handoff are 100% crisp
function preloadCoverImage(url?: string) {
  if (!url) return;
  void preloadAndDecodeImage(url, 3000);
}

watch(
  () => [visibleCoverUrl(prevQueueSong.value), visibleCoverUrl(nextQueueSong.value)],
  ([prevUrl, nextUrl]) => {
    preloadCoverImage(prevUrl);
    preloadCoverImage(nextUrl);
  },
  { immediate: true },
);

// Windowed Up Next Queue (~60 rows max instead of 1,500+ DOM nodes)
const queueBeforeCount = ref(15);
const queueAfterCount = ref(45);

const queueWindow = computed(() =>
  computeQueueWindow(
    player.queue.length,
    player.currentIndex,
    queueBeforeCount.value,
    queueAfterCount.value,
  ),
);

const visibleQueueItems = computed(() => {
  const { start, end } = queueWindow.value;
  return player.queue.slice(start, end).map((item, offset) => ({
    item,
    index: start + offset,
  }));
});

function expandQueuePrev() {
  echoSystem.haptic('selection');
  queueBeforeCount.value += 50;
}

function expandQueueNext() {
  echoSystem.haptic('selection');
  queueAfterCount.value += 50;
}

watch(
  () => [player.currentIndex, player.queue.length],
  () => {
    if (queueBeforeCount.value > 15 || queueAfterCount.value > 45) {
      queueBeforeCount.value = 15;
      queueAfterCount.value = 45;
    }
  },
);

// ---- Direct-DOM Zero-Flicker Drag Reordering for Up Next Queue (Instant ≡ Grip Handle + Touch Long-Press) ----
const queueScrollRef = ref<HTMLElement | null>(null);
const draggingQueueIndex = ref(-1);
const queueCommitting = ref(false);

const queueRowEls = new Map<number, HTMLElement>();
let dragOverQueueIdx = -1;
let dragRowTranslateY = 0;
let queueDragPaintRaf = 0;
let queueCommitRaf1 = 0;
let queueCommitRaf2 = 0;
let queueTouchId: number | null = null;
let queueMouseActive = false;
let queueHoldTimer: ReturnType<typeof setTimeout> | null = null;
let queueDragStartX = 0;
let queueDragStartY = 0;
let queueDragStartScrollTop = 0;
let queueDragCurrentClientY = 0;
let queueRowPitch = 64;
let queueSuppressClickUntil = 0;
let queueAutoScrollRaf = 0;

function setQueueRowEl(rowIndex: number, el: unknown) {
  if (el instanceof HTMLElement) {
    queueRowEls.set(rowIndex, el);
  } else {
    queueRowEls.delete(rowIndex);
  }
}

function clearQueueRowDomTransforms() {
  if (queueDragPaintRaf) {
    cancelAnimationFrame(queueDragPaintRaf);
    queueDragPaintRaf = 0;
  }
  queueRowEls.forEach((el) => {
    el.style.transform = '';
    el.style.transition = '';
    el.style.zIndex = '';
    el.style.position = '';
  });
}

function paintQueueDragFrame() {
  queueDragPaintRaf = 0;
  const from = draggingQueueIndex.value;
  if (from < 0) return;
  const to = dragOverQueueIdx;
  const dy = dragRowTranslateY;

  queueRowEls.forEach((el, rowIndex) => {
    if (rowIndex === from) {
      el.style.position = 'relative';
      el.style.zIndex = '30';
      el.style.transition = 'none';
      el.style.transform = `translate3d(0, ${dy.toFixed(1)}px, 0) scale(1.02)`;
      return;
    }
    let shiftY = 0;
    if (from < to && rowIndex > from && rowIndex <= to) {
      shiftY = -queueRowPitch;
    } else if (from > to && rowIndex >= to && rowIndex < from) {
      shiftY = queueRowPitch;
    }
    el.style.position = '';
    el.style.zIndex = '';
    el.style.transition = 'transform 160ms cubic-bezier(0.22, 1, 0.36, 1)';
    el.style.transform = shiftY !== 0 ? `translate3d(0, ${shiftY}px, 0)` : 'translate3d(0, 0, 0)';
  });
}

function scheduleQueueDragPaint() {
  if (!queueDragPaintRaf) {
    queueDragPaintRaf = requestAnimationFrame(paintQueueDragFrame);
  }
}

function stopQueueAutoScroll() {
  if (queueAutoScrollRaf) {
    cancelAnimationFrame(queueAutoScrollRaf);
    queueAutoScrollRaf = 0;
  }
}

function updateQueueDragTarget(clientY: number) {
  queueDragCurrentClientY = clientY;
  const scrollEl = queueScrollRef.value;
  const scrollDelta = scrollEl ? scrollEl.scrollTop - queueDragStartScrollTop : 0;
  const dy = (clientY - queueDragStartY) + scrollDelta;
  dragRowTranslateY = dy;

  const fromIdx = draggingQueueIndex.value;
  if (fromIdx < 0) return;
  const win = queueWindow.value;
  const minIdx = win.start;
  const maxIdx = Math.max(minIdx, win.end - 1);
  const offsetSlots = Math.round(dy / Math.max(44, queueRowPitch));
  const nextTarget = Math.max(minIdx, Math.min(maxIdx, fromIdx + offsetSlots));
  if (nextTarget !== dragOverQueueIdx) {
    dragOverQueueIdx = nextTarget;
    echoSystem.haptic('selection');
  }
  scheduleQueueDragPaint();
}

function stepQueueAutoScroll() {
  queueAutoScrollRaf = 0;
  if (draggingQueueIndex.value < 0) return;
  const scroller = queueScrollRef.value;
  if (!scroller) return;
  const rect = scroller.getBoundingClientRect();
  const edgeZone = 54;
  let speed = 0;
  if (queueDragCurrentClientY < rect.top + edgeZone) {
    const ratio = (rect.top + edgeZone - queueDragCurrentClientY) / edgeZone;
    speed = -Math.max(2, Math.min(10, ratio * 10));
  } else if (queueDragCurrentClientY > rect.bottom - edgeZone) {
    const ratio = (queueDragCurrentClientY - (rect.bottom - edgeZone)) / edgeZone;
    speed = Math.max(2, Math.min(10, ratio * 10));
  }
  if (speed !== 0) {
    scroller.scrollTop += speed;
    updateQueueDragTarget(queueDragCurrentClientY);
    queueAutoScrollRaf = requestAnimationFrame(stepQueueAutoScroll);
  }
}

function detachQueueWindowListeners() {
  if (typeof window === 'undefined') return;
  window.removeEventListener('touchmove', onQueueWindowTouchMove);
  window.removeEventListener('touchend', onQueueWindowTouchEnd);
  window.removeEventListener('touchcancel', onQueueWindowTouchEnd);
  window.removeEventListener('mousemove', onQueueWindowMouseMove);
  window.removeEventListener('mouseup', onQueueWindowMouseUp);
}

function cancelQueueDrag() {
  if (queueHoldTimer) {
    clearTimeout(queueHoldTimer);
    queueHoldTimer = null;
  }
  stopQueueAutoScroll();
  detachQueueWindowListeners();
  clearQueueRowDomTransforms();
  const scroller = queueScrollRef.value;
  if (scroller) {
    scroller.style.touchAction = '';
  }
  draggingQueueIndex.value = -1;
  dragOverQueueIdx = -1;
  dragRowTranslateY = 0;
  queueTouchId = null;
  queueMouseActive = false;
}

function beginActiveQueueDrag(rowIndex: number) {
  if (queueHoldTimer) {
    clearTimeout(queueHoldTimer);
    queueHoldTimer = null;
  }
  draggingQueueIndex.value = rowIndex;
  dragOverQueueIdx = rowIndex;
  dragRowTranslateY = 0;
  const scroller = queueScrollRef.value;
  if (scroller) {
    // Keep overflowY untouched so Chromium's composited scroll layer never tears down & flashes!
    scroller.style.touchAction = 'none';
  }
  scheduleQueueDragPaint();
  echoSystem.haptic('medium');
}

function commitAndFinishQueueDrag() {
  const fromIdx = draggingQueueIndex.value;
  const toIdx = dragOverQueueIdx;
  if (queueCommitRaf1) cancelAnimationFrame(queueCommitRaf1);
  if (queueCommitRaf2) cancelAnimationFrame(queueCommitRaf2);

  // Suppress CSS transitions across the atomic DOM reorder commit so rows never snap-flash
  queueCommitting.value = true;
  if (fromIdx >= 0) {
    queueSuppressClickUntil = performance.now() + 280;
    if (toIdx >= 0 && toIdx !== fromIdx) {
      player.reorderQueueItem(fromIdx, toIdx);
      echoSystem.haptic('light');
    }
  }
  cancelQueueDrag();
  queueCommitRaf1 = requestAnimationFrame(() => {
    queueCommitRaf1 = 0;
    queueCommitRaf2 = requestAnimationFrame(() => {
      queueCommitRaf2 = 0;
      queueCommitting.value = false;
    });
  });
}

function findTrackedTouch(touches: TouchList): Touch | null {
  if (queueTouchId === null) return touches[0] ?? null;
  for (let i = 0; i < touches.length; i += 1) {
    if (touches[i].identifier === queueTouchId) return touches[i];
  }
  return null;
}

function onQueueWindowTouchMove(e: TouchEvent) {
  const touch = findTrackedTouch(e.touches);
  if (!touch) return;
  const dx = touch.clientX - queueDragStartX;
  const dy = touch.clientY - queueDragStartY;
  if (draggingQueueIndex.value < 0) {
    if (Math.hypot(dx, dy) > 10) {
      cancelQueueDrag();
    }
    return;
  }
  if (e.cancelable) e.preventDefault();
  updateQueueDragTarget(touch.clientY);
  if (!queueAutoScrollRaf) {
    queueAutoScrollRaf = requestAnimationFrame(stepQueueAutoScroll);
  }
}

function onQueueWindowTouchEnd(e: TouchEvent) {
  if (queueTouchId !== null && findTrackedTouch(e.touches)) return;
  commitAndFinishQueueDrag();
}

function onQueueWindowMouseMove(e: MouseEvent) {
  if (!queueMouseActive) return;
  const dx = e.clientX - queueDragStartX;
  const dy = e.clientY - queueDragStartY;
  if (draggingQueueIndex.value < 0) {
    if (Math.hypot(dx, dy) > 8) {
      cancelQueueDrag();
    }
    return;
  }
  e.preventDefault();
  updateQueueDragTarget(e.clientY);
  if (!queueAutoScrollRaf) {
    queueAutoScrollRaf = requestAnimationFrame(stepQueueAutoScroll);
  }
}

function onQueueWindowMouseUp() {
  if (!queueMouseActive) return;
  commitAndFinishQueueDrag();
}

function measureQueueRowPitchFrom(el: HTMLElement | null) {
  const rowEl = el?.closest('.np-queue-row') as HTMLElement | null;
  const measured = rowEl ? rowEl.getBoundingClientRect().height + 4 : 64;
  queueRowPitch = Math.max(48, Math.round(measured));
}

function onQueueGripTouchStart(e: TouchEvent, rowIndex: number) {
  const touch = e.changedTouches[0] || e.touches[0];
  if (!touch) return;
  cancelQueueDrag();
  queueTouchId = touch.identifier;
  queueDragStartX = touch.clientX;
  queueDragStartY = touch.clientY;
  queueDragCurrentClientY = touch.clientY;
  measureQueueRowPitchFrom(e.currentTarget as HTMLElement | null);
  queueDragStartScrollTop = queueScrollRef.value?.scrollTop ?? 0;

  if (typeof window !== 'undefined') {
    window.addEventListener('touchmove', onQueueWindowTouchMove, { passive: false });
    window.addEventListener('touchend', onQueueWindowTouchEnd);
    window.addEventListener('touchcancel', onQueueWindowTouchEnd);
  }
  beginActiveQueueDrag(rowIndex);
}

function onQueueGripMouseDown(e: MouseEvent, rowIndex: number) {
  if (e.button !== 0) return;
  cancelQueueDrag();
  queueMouseActive = true;
  queueDragStartX = e.clientX;
  queueDragStartY = e.clientY;
  queueDragCurrentClientY = e.clientY;
  measureQueueRowPitchFrom(e.currentTarget as HTMLElement | null);
  queueDragStartScrollTop = queueScrollRef.value?.scrollTop ?? 0;

  if (typeof window !== 'undefined') {
    window.addEventListener('mousemove', onQueueWindowMouseMove, { passive: false });
    window.addEventListener('mouseup', onQueueWindowMouseUp);
  }
  beginActiveQueueDrag(rowIndex);
}

function onQueueRowTouchStart(e: TouchEvent, rowIndex: number) {
  if ((e.target as HTMLElement | null)?.closest('button')) return;
  const touch = e.changedTouches[0] || e.touches[0];
  if (!touch) return;
  cancelQueueDrag();
  queueTouchId = touch.identifier;
  queueDragStartX = touch.clientX;
  queueDragStartY = touch.clientY;
  queueDragCurrentClientY = touch.clientY;
  measureQueueRowPitchFrom(e.currentTarget as HTMLElement | null);
  queueDragStartScrollTop = queueScrollRef.value?.scrollTop ?? 0;

  if (typeof window !== 'undefined') {
    window.addEventListener('touchmove', onQueueWindowTouchMove, { passive: false });
    window.addEventListener('touchend', onQueueWindowTouchEnd);
    window.addEventListener('touchcancel', onQueueWindowTouchEnd);
  }

  queueHoldTimer = setTimeout(() => {
    beginActiveQueueDrag(rowIndex);
  }, 260);
}

function handleQueueRowClick(rowIndex: number) {
  if (performance.now() < queueSuppressClickUntil || draggingQueueIndex.value >= 0) return;
  void player.playQueue(player.queue, rowIndex);
}

// ==================== DIRECT-DOM 3-SLOT RING CAROUSEL & HERO MORPH ====================
// Three permanent DOM card slots (0, 1, 2) rotate in-place on swipe commit:
// - Dragging mutates DOM transforms directly inside rAF -> ZERO Vue re-renders per frame!
// - On swipe commit, the incoming card glides to tx=0 and BECOMES centerSlotId in-place ->
//   0.00px teleport delta, mathematically IMPOSSIBLE to bounce back from the opposite direction!
const stageHostRef = ref<HTMLElement | null>(null);
const artworkWrapRef = ref<HTMLElement | null>(null);
const coverSlotRef = ref<HTMLElement | null>(null);
const miniSlotRef = ref<HTMLElement | null>(null);
const controlsRef = ref<HTMLElement | null>(null);
const metaRowRef = ref<HTMLElement | null>(null);

// 1.0.39 沉浸封面框高由下半部實測高決定（見 immersiveCoverFrame）：
// 框底緣永遠在歌名列頂緣上方，銳利封面不再壓歌名／頻譜。
// 只量沉浸封面模式；方形／橫屏／歌詞各走自己的佈局，不套此框。
const immersiveFrameHeightPx = ref(0);
function measureImmersiveFrame() {
  if (typeof window === 'undefined' || !window.innerHeight) return;
  if (!immersiveCover.value || ui.nowPlayingMode !== 'cover') return;
  const controls = controlsRef.value;
  const meta = metaRowRef.value;
  if (!controls || !meta) return;
  const blockHeight = controls.offsetHeight + meta.offsetHeight;
  const next = immersiveCoverFrameHeight({
    viewportHeight: window.innerHeight,
    blockHeight,
  });
  if (next > 0 && Math.abs(next - immersiveFrameHeightPx.value) > 1) {
    immersiveFrameHeightPx.value = next;
  }
}
const immersiveFrameStyle = computed(() => {
  // 1.0.44 單一幾何來源：框矩形變數注入 overlay，靜幀／
  // 槽位圖／影片 anchor 全部吃同一組 left/top/width/height。
  const f = coverFrame.value;
  return {
    '--np-cover-frame-height': `${immersiveFrameHeightPx.value > 0 ? immersiveFrameHeightPx.value : f.height}px`,
    '--np-cover-frame-left': `${f.left.toFixed(2)}px`,
    '--np-cover-frame-top': `${f.top.toFixed(2)}px`,
    '--np-cover-frame-width': `${f.width.toFixed(2)}px`,
    '--np-cover-frame-rect-height': `${f.height.toFixed(2)}px`,
  } as Record<string, string>;
});

const stageRect = ref<BoxRect | null>(null);
const coverSlotRect = ref<BoxRect | null>(null);
const miniSlotRect = ref<BoxRect | null>(null);
const artworkReadyForTransition = ref(false);
let slotResizeObserver: ResizeObserver | null = null;
let readyRaf1 = 0;
let readyRaf2 = 0;
let layoutMeasureRaf = 0;

const RING_SLOT_IDS: readonly RingSlotId[] = [0, 1, 2];
const centerSlotId = ref<RingSlotId>(0);
const slotUrls = ref<[string, string, string]>(['', '', '']);
const slotEls: Array<HTMLElement | null> = [null, null, null];
// Reactive locks preventing Vue :style patches from overwriting active 120Hz direct-DOM transforms
// and preventing recycled off-screen slots from CSS-transitioning across the center!
const ringGestureLocked = ref(false);
const ringPostCommitFreeze = ref(false);
let ringUnfreezeRaf1 = 0;
let ringUnfreezeRaf2 = 0;

function cancelRingUnfreezeRafs() {
  if (ringUnfreezeRaf1) {
    cancelAnimationFrame(ringUnfreezeRaf1);
    ringUnfreezeRaf1 = 0;
  }
  if (ringUnfreezeRaf2) {
    cancelAnimationFrame(ringUnfreezeRaf2);
    ringUnfreezeRaf2 = 0;
  }
}

function setSlotEl(id: RingSlotId, el: unknown) {
  const nextEl = el instanceof HTMLElement ? el : null;
  // Vue 3 invokes inline function refs on EVERY component re-render (e.g. toggling Play/Pause).
  // Ignoring identical DOM references preserves CSS spring transitions (`scale3d(0.84) <-> scale3d(1)`)!
  if (slotEls[id] === nextEl) return;
  slotEls[id] = nextEl;
  if (nextEl && !ringSwipeActive && !ringCommitDir && !ringGestureLocked.value) {
    applyRingIdleTransforms(true);
  }
}

const ringAssignment = computed(() => getRingSlotAssignment(centerSlotId.value));
// Locks the landed center artwork URL until `displayedCoverUrl` finishes decoding the committed song
let pendingCommitCenterUrl = '';
let pendingCommitClearTimer: ReturnType<typeof setTimeout> | null = null;

function clearPendingCommitCenterLock() {
  pendingCommitCenterUrl = '';
  if (pendingCommitClearTimer) {
    clearTimeout(pendingCommitClearTimer);
    pendingCommitClearTimer = null;
  }
}

function syncIdleSlotUrls(preferCurrentSongCover = false) {
  const assign = getRingSlotAssignment(centerSlotId.value);
  const nextUrls: [string, string, string] = [...slotUrls.value];
  const currentCover = visibleCoverUrl(player.currentSong);
  if (pendingCommitCenterUrl && (displayedCoverUrl.value === pendingCommitCenterUrl || currentCover !== pendingCommitCenterUrl)) {
    // Once decoded cache catches up (or user switched track elsewhere), release commit lock
    if (displayedCoverUrl.value === pendingCommitCenterUrl) {
      clearPendingCommitCenterLock();
    }
  }
  if (preferCurrentSongCover) {
    nextUrls[assign.center] = currentCover || pendingCommitCenterUrl || nextUrls[assign.center] || displayedCoverUrl.value || '';
  } else if (pendingCommitCenterUrl) {
    nextUrls[assign.center] = pendingCommitCenterUrl;
  } else {
    nextUrls[assign.center] = displayedCoverUrl.value || currentCover || '';
  }
  nextUrls[assign.prev] = visibleCoverUrl(prevQueueSong.value);
  nextUrls[assign.next] = visibleCoverUrl(nextQueueSong.value);
  slotUrls.value = nextUrls;
}

const dragOffsetY = ref(0);
const isDraggingSheet = ref(false);
const heartBurst = ref(false);

// Non-reactive 120Hz gesture & spring state (ZERO Vue reactivity overhead while swiping!)
let ringSwipeActive = false;
let ringDragX = 0;
let ringTargetX = 0;
let ringVelocity = 0; // px/sec
let ringCommitDir: 'next' | 'prev' | null = null;
let ringRafId = 0;
let ringRafLast = 0;
let sheetTouchY = 0;
let coverTouchStartX = 0;
let coverTouchStartY = 0;
let coverLastTouchX = 0;
let coverLastTouchTime = 0;
let coverGestureAxis: 'none' | 'x' | 'y' = 'none';
let lastCoverTapAt = 0;
let heartBurstTimer: ReturnType<typeof setTimeout> | null = null;

function getPortraitStride(): number {
  return Math.max(220, (coverSlotRect.value?.width || 300) + 34);
}

function stopRingSpring() {
  if (ringRafId) {
    cancelAnimationFrame(ringRafId);
    ringRafId = 0;
  }
  ringRafLast = 0;
}

function clearRingDirectStyles() {
  for (const id of RING_SLOT_IDS) {
    const el = slotEls[id];
    if (!el) continue;
    el.style.removeProperty('display');
    el.style.removeProperty('transition');
    el.style.removeProperty('transform');
    el.style.removeProperty('opacity');
    el.style.removeProperty('z-index');
    el.style.removeProperty('visibility');
  }
}

/**
 * Writes synchronized GPU transforms directly to the 3 inner ring card DOM nodes (0 Vue VDOM diff!).
 * Unused opposite sibling is strictly `display: none` so it has NO compositor layer and can NEVER flash!
 */
function paintRingDirect(tx: number) {
  const assign = getRingSlotAssignment(centerSlotId.value);
  const stride = getPortraitStride();
  // 1.0.8 播放/暫停封面位置不變：rest scale 恆為 1，不縮放跳位
  const baseScale = 1;
  const layout = computeCoverCarouselLayout(tx, stride, baseScale);

  const applyOne = (id: RingSlotId, transform: string, opacity: number, zIndex: number) => {
    const el = slotEls[id];
    if (!el) return;
    const visible = opacity > 0.002;
    el.style.transition = 'none';
    if (!visible) {
      el.style.display = 'none';
      el.style.opacity = '0';
      el.style.visibility = 'hidden';
      el.style.zIndex = '22';
      el.style.pointerEvents = 'none';
      return;
    }
    el.style.display = '';
    el.style.transform = transform;
    el.style.opacity = String(opacity);
    el.style.visibility = 'visible';
    el.style.zIndex = String(zIndex);
    el.style.pointerEvents = id === assign.center ? 'auto' : 'none';
  };

  applyOne(assign.prev, layout.prev.transform, slotUrls.value[assign.prev] ? layout.prev.opacity : 0, 23);
  applyOne(assign.center, layout.current.transform, layout.current.opacity, 24);
  applyOne(assign.next, layout.next.transform, slotUrls.value[assign.next] ? layout.next.opacity : 0, 23);
}

/**
 * Imperatively positions all 3 inner ring cards in their idle state (Cover <-> Mini morph for center,
 * `display: none` invisible parking for prev/next siblings). Never competes with Vue `:style` patching!
 */
function applyRingIdleTransforms(disableTransition = false) {
  const hr = stageRect.value;
  const cr = coverSlotRect.value;
  const mr = miniSlotRect.value;
  if (!hr || !cr || !mr) {
    for (const id of RING_SLOT_IDS) {
      const el = slotEls[id];
      if (!el) continue;
      el.style.transition = 'none';
      el.style.display = 'none';
      el.style.opacity = '0';
      el.style.visibility = 'hidden';
      el.style.pointerEvents = 'none';
    }
    return;
  }

  const assign = getRingSlotAssignment(centerSlotId.value);
  const stride = getPortraitStride();
  const centerTf = computeSharedArtworkTransform(cr, mr, {
    mode: ui.nowPlayingMode,
    // 1.0.8 同上：封面 rest scale 恆 1（isPlaying 只決定該 scale）
    isPlaying: true,
    swipeX: 0,
  });
  const freezeNow = disableTransition || !artworkReadyForTransition.value || ringPostCommitFreeze.value;

  for (const id of RING_SLOT_IDS) {
    const el = slotEls[id];
    if (!el) continue;
    if (id === assign.center) {
      el.style.display = '';
      el.style.transition = freezeNow ? 'none' : '';
      if (immersiveCover.value && ui.nowPlayingMode !== 'cover') {
        // Fullscreen slot cannot hero-morph into the square mini slot
        // without squashing; shrink toward it while fading out (the mini
        // header shows its own small cover in immersive mode).
        const dx = mr.left + mr.width / 2 - (cr.left + cr.width / 2);
        const dy = mr.top + mr.height / 2 - (cr.top + cr.height / 2);
        const sx = mr.width / Math.max(1, cr.width);
        const sy = mr.height / Math.max(1, cr.height);
        el.style.transform = `translate3d(${dx.toFixed(2)}px, ${dy.toFixed(2)}px, 0) scale3d(${sx.toFixed(4)}, ${sy.toFixed(4)}, 1)`;
        el.style.opacity = '0';
        el.style.pointerEvents = 'none';
      } else {
        el.style.transform = centerTf.transform;
        el.style.opacity = '1';
        el.style.pointerEvents = 'auto';
      }
      el.style.visibility = 'visible';
      el.style.zIndex = '24';
    } else {
      const offX = id === assign.prev ? -stride : stride;
      el.style.transition = 'none';
      el.style.display = 'none';
      el.style.transform = `perspective(1000px) translate3d(${offX.toFixed(2)}px, 0, 0) scale3d(0.84, 0.84, 1)`;
      el.style.opacity = '0';
      el.style.visibility = 'hidden';
      el.style.zIndex = '22';
      el.style.pointerEvents = 'none';
    }
  }
}

function finishRingSpring() {
  stopRingSpring();
  cancelRingUnfreezeRafs();
  const committed = ringCommitDir;
  const oldAssign = getRingSlotAssignment(centerSlotId.value);
  ringCommitDir = null;
  ringDragX = 0;
  ringTargetX = 0;
  ringVelocity = 0;

  // Keep CSS transitions hard-disabled across all 3 slots during atomic ring rotation
  ringPostCommitFreeze.value = true;

  if (committed) {
    // 1. Immediately hide BOTH outgoing slots (old center + old opposite sibling) via display:none BEFORE track commit
    const landedId = committed === 'next' ? oldAssign.next : oldAssign.prev;
    for (const id of RING_SLOT_IDS) {
      if (id === landedId) continue;
      const outEl = slotEls[id];
      if (outEl) {
        outEl.style.transition = 'none';
        outEl.style.display = 'none';
        outEl.style.opacity = '0';
        outEl.style.visibility = 'hidden';
        outEl.style.zIndex = '22';
      }
    }
    // 2. Lock landed artwork URL so `displayedCoverUrl` decoding can never revert the landed slot back to the outgoing cover
    const landedUrl = slotUrls.value[landedId] || '';
    clearPendingCommitCenterLock();
    if (landedUrl) {
      pendingCommitCenterUrl = landedUrl;
      pendingCommitClearTimer = setTimeout(() => {
        clearPendingCommitCenterLock();
      }, 1400);
    }
    // 3. Rotate ring center in-place: the incoming card already sitting at tx=0 stays at tx=0 with ZERO flash!
    centerSlotId.value = rotateRingCenter(centerSlotId.value, committed);
    // 4. Defer track switch UNTIL the incoming card has physically landed -> ±2 covers mathematically CANNOT appear mid-slide!
    if (committed === 'next') void player.next();
    else void player.previous(true);
  }

  ringSwipeActive = false;
  ringGestureLocked.value = false;

  // Synchronously park center at tx=0 and BOTH off-screen siblings as display:none BEFORE updating hidden sibling URLs!
  applyRingIdleTransforms(true);

  void nextTick(() => {
    for (const id of RING_SLOT_IDS) {
      const el = slotEls[id];
      if (el && id === centerSlotId.value) {
        void el.offsetWidth;
      }
    }
    ringUnfreezeRaf1 = requestAnimationFrame(() => {
      ringUnfreezeRaf1 = 0;
      // Populate hidden off-screen sibling URLs ONLY after both siblings are committed as display:none!
      if (!ringSwipeActive && !ringCommitDir) {
        syncIdleSlotUrls(Boolean(committed));
      }
      ringUnfreezeRaf2 = requestAnimationFrame(() => {
        ringUnfreezeRaf2 = 0;
        ringPostCommitFreeze.value = false;
        if (!ringSwipeActive && !ringCommitDir && !ringGestureLocked.value) {
          applyRingIdleTransforms(false);
        }
      });
    });
  });
}

function stepRingSpring(now: number) {
  const dt = ringRafLast > 0 ? (now - ringRafLast) / 1000 : 1 / 120;
  ringRafLast = now;

  // Crisp 150-190ms critically damped settle so deferred audio commit feels instantaneous
  const step = stepCriticallyDampedSpring(ringDragX, ringTargetX, ringVelocity, dt, 20.5, 0.75, 14);
  ringDragX = step.position;
  ringVelocity = step.velocity;
  paintRingDirect(ringDragX);

  if (step.settled) {
    finishRingSpring();
    return;
  }
  ringRafId = requestAnimationFrame(stepRingSpring);
}

watch(
  () => [displayedCoverUrl.value, prevQueueSong.value?.coverUrl, nextQueueSong.value?.coverUrl],
  () => {
    if (!ringSwipeActive && !ringCommitDir && !ringPostCommitFreeze.value) {
      syncIdleSlotUrls();
    }
  },
  { immediate: true },
);

function isBoxRectClose(a: BoxRect | null, b: BoxRect): boolean {
  if (!a) return false;
  return (
    Math.abs(a.left - b.left) < 0.25 &&
    Math.abs(a.top - b.top) < 0.25 &&
    Math.abs(a.width - b.width) < 0.25 &&
    Math.abs(a.height - b.height) < 0.25
  );
}

// 1.0.17 迷你展開封面縮小根因：展開動畫（460ms scale sy≈0.07）
// 進行中就量測，getBoundingClientRect 回傳縮放後尺寸，封面框被
// 算成 120px 小圖；動畫結束 transform 移除不觸發 ResizeObserver，
// 永遠不重測。改用 offset 佈局座標（不受 transform 影響）量測，
// 座標系以舞台 host 左上為原點。
function layoutRectInHost(el: HTMLElement, host: HTMLElement): BoxRect {
  if (el === host) {
    return { left: 0, top: 0, width: el.offsetWidth, height: el.offsetHeight };
  }
  let left = 0;
  let top = 0;
  let node: HTMLElement | null = el;
  while (node && node !== host) {
    left += node.offsetLeft;
    top += node.offsetTop;
    node = node.offsetParent as HTMLElement | null;
  }
  if (node === host) {
    return { left, top, width: el.offsetWidth, height: el.offsetHeight };
  }
  // offset 鏈未達 host（fixed 等）：退回視覺矩形差並除以縮放比
  const hr = host.getBoundingClientRect();
  const r = el.getBoundingClientRect();
  const sx = host.offsetWidth > 0 ? hr.width / host.offsetWidth : 1;
  const sy = host.offsetHeight > 0 ? hr.height / host.offsetHeight : 1;
  return {
    left: sx > 0 ? (r.left - hr.left) / sx : r.left - hr.left,
    top: sy > 0 ? (r.top - hr.top) / sy : r.top - hr.top,
    width: sx > 0 ? r.width / sx : r.width,
    height: sy > 0 ? r.height / sy : r.height,
  };
}

function measureArtworkSlots() {
  measureImmersiveFrame();
  const host = stageHostRef.value;
  const wrap = artworkWrapRef.value;
  const cover = coverSlotRef.value;
  const mini = miniSlotRef.value;
  if (!host || (!wrap && !cover) || !mini) return;

  const hr = layoutRectInHost(host, host);
  const mr = layoutRectInHost(mini, host);
  if (hr.width < 10 || mr.width < 10) return;

  const nextStage: BoxRect = { left: hr.left, top: hr.top, width: hr.width, height: hr.height };
  let nextCover: BoxRect;
  if (immersiveCover.value && typeof window !== 'undefined' && window.innerWidth > 0) {
    // Immersive: artwork slot is the full viewport (under the handle /
    // safe area too); the stage host lets it overflow upward. The
    // MotionCover anchor inside the slot therefore tracks the fullscreen
    // rect. Native overlay note: the scrim + controls over the lower
    // half trip MotionCover's obscured check, so the native video hides
    // and the static cover shows until the native clip notch grows to
    // cover the controls region; the WebView <video> path plays under
    // the scrim as-is.
    // 1.0.44 槽位框以 overlay 為原點：舞台 host 本身在把手列
    // 下方，舊版 top:0 是 host 座標，槽位圖／影片 anchor 整體
    // 下移 host 偏移，與貼頂靜幀錯位。扣掉 host 在 overlay 內
    // 的 offset（offset 鏈不受展開 transform 影響）。
    let hostLeft = 0;
    let hostTop = 0;
    let node: HTMLElement | null = host;
    const overlayEl = host.closest('.np-overlay') as HTMLElement | null;
    while (node && node !== overlayEl) {
      hostLeft += node.offsetLeft;
      hostTop += node.offsetTop;
      node = node.offsetParent as HTMLElement | null;
    }
    nextCover = {
      left: -hostLeft,
      top: -hostTop,
      width: window.innerWidth,
      height: window.innerHeight,
    };
  } else {
    const boundsEl = wrap || cover!;
    const br = layoutRectInHost(boundsEl, host);
    const vwCap = typeof window !== 'undefined' && window.innerWidth > 0 ? Math.min(520, window.innerWidth - 32) : 336;
    // 1.0.12 方形歌詞不被壓半行：量測邊界用 wrap 內容盒（扣底部
    // padding），方形置中在內容區而非 padding 區；塌陷退路的邊長
    // 同時受舞台高度限制（預留歌詞＋歌名區），不再只按寬度推算
    // 而溢出壓住歌詞；最後以歌詞預覽實際頂緣做硬夾限。
    const wrapPadBottom = wrap
      ? Number.parseFloat(getComputedStyle(wrap).paddingBottom) || 0
      : 0;
    const contentBounds: BoxRect = {
      left: br.left,
      top: br.top,
      width: br.width,
      height: Math.max(0, br.height - wrapPadBottom),
    };
    // 真機：切模式/沉浸切換瞬間量到塌陷的 wrap（邊長只剩 mini 尺寸），
    // 封面縮成小圖置頂整頁空白。邊長不合理（<120 或 < 視窗寬 40%）時
    // 不採用，改以視窗寬推算方形框置中，量測恢復後 ResizeObserver 會校正。
    const measuredSide = Math.min(contentBounds.width, contentBounds.height, vwCap);
    if (measuredSide < 120 || (typeof window !== 'undefined' && measuredSide < window.innerWidth * 0.4)) {
      const heightCap = Math.max(120, hr.height - 196);
      const side = Math.min(Math.max(120, vwCap - 24), heightCap);
      const vw = typeof window !== 'undefined' && window.innerWidth > 0 ? window.innerWidth : side + 56;
      nextCover = {
        left: Math.max(0, (vw - side) / 2),
        top: hr.top + Math.max(4, (hr.height - 196 - side) / 2),
        width: side,
        height: side,
      };
    } else {
      nextCover = computeInscribedSquareRect(contentBounds, vwCap);
    }
    const lyricsEl = host.querySelector<HTMLElement>('[data-np-cover-lyrics]');
    if (lyricsEl && ui.nowPlayingMode === 'cover') {
      const lr = layoutRectInHost(lyricsEl, host);
      if (lr.height > 0 && lr.top > hr.top + 40) {
        nextCover = clampSquareAboveLimit(nextCover, lr.top - 14, hr.top + 4);
      }
    }
  }
  const nextMini: BoxRect = { left: mr.left, top: mr.top, width: mr.width, height: mr.height };
  if (nextCover.width < 10 || nextCover.height < 10) return;

  if (!isBoxRectClose(stageRect.value, nextStage)) stageRect.value = nextStage;
  if (!isBoxRectClose(coverSlotRect.value, nextCover)) coverSlotRect.value = nextCover;
  if (!isBoxRectClose(miniSlotRect.value, nextMini)) miniSlotRect.value = nextMini;
}

function scheduleMeasureArtworkSlots() {
  if (isLandscape.value || !ui.nowPlayingOpen) return;
  measureArtworkSlots();
  if (layoutMeasureRaf) {
    cancelAnimationFrame(layoutMeasureRaf);
    layoutMeasureRaf = 0;
  }
  layoutMeasureRaf = requestAnimationFrame(() => {
    layoutMeasureRaf = 0;
    if (!isLandscape.value && ui.nowPlayingOpen) {
      measureArtworkSlots();
    }
  });
}

function attachSlotObserver() {
  detachSlotObserver();
  if (typeof ResizeObserver !== 'undefined' && stageHostRef.value) {
    slotResizeObserver = new ResizeObserver(() => measureArtworkSlots());
    slotResizeObserver.observe(stageHostRef.value);
    if (artworkWrapRef.value) slotResizeObserver.observe(artworkWrapRef.value);
    if (coverSlotRef.value) slotResizeObserver.observe(coverSlotRef.value);
    // 下半部高度變化（頻譜開關、歌詞行數、規格列）即時重算封面框高
    if (controlsRef.value) slotResizeObserver.observe(controlsRef.value);
    if (metaRowRef.value) slotResizeObserver.observe(metaRowRef.value);
  }
}

function detachSlotObserver() {
  if (slotResizeObserver) {
    slotResizeObserver.disconnect();
    slotResizeObserver = null;
  }
  if (readyRaf1) {
    cancelAnimationFrame(readyRaf1);
    readyRaf1 = 0;
  }
  if (readyRaf2) {
    cancelAnimationFrame(readyRaf2);
    readyRaf2 = 0;
  }
  if (layoutMeasureRaf) {
    cancelAnimationFrame(layoutMeasureRaf);
    layoutMeasureRaf = 0;
  }
}

/** Static layout box for each ring slot — ONLY left/top/width/height so Vue NEVER wipes GPU transforms! */
function getSlotBoxStyle() {
  const hr = stageRect.value;
  const cr = coverSlotRect.value;
  const mr = miniSlotRect.value;
  if (!hr || !cr || !mr) {
    return { display: 'none' };
  }
  return {
    left: `${(cr.left - hr.left).toFixed(2)}px`,
    top: `${(cr.top - hr.top).toFixed(2)}px`,
    width: `${cr.width.toFixed(2)}px`,
    height: `${cr.height.toFixed(2)}px`,
  };
}

watch(
  () => [
    player.currentSong?.id,
    Boolean(weakNetworkPill.value),
    settings.showCoverLyricsPreview,
    settings.coverLyricsFontSize,
    Boolean(player.sleepTimerBadge),
    ui.nowPlayingMode,
    immersiveCover.value,
  ],
  () => {
    scheduleMeasureArtworkSlots();
  },
  { flush: 'post' },
);

watch(
  () => [
    stageRect.value,
    coverSlotRect.value,
    miniSlotRect.value,
    centerSlotId.value,
    ui.nowPlayingMode,
    player.isPlaying,
    artworkReadyForTransition.value,
    ringPostCommitFreeze.value,
  ],
  () => {
    if (!ringSwipeActive && !ringCommitDir && !ringGestureLocked.value) {
      applyRingIdleTransforms();
    }
  },
  { flush: 'post' },
);

// ---- Track Extras & Climax ----

const currentTrackOffsetKey = computed(() => {
  const s = player.currentSong;
  return s ? (s.hash ? s.hash.toLowerCase() : s.id) : '';
});

const currentLyricOffsetMs = computed(() => settings.getLyricOffset(currentTrackOffsetKey.value));

const climaxBarStyle = computed(() => {
  const clx = climaxRange.value;
  const dur = player.durationMs || (player.currentSong?.duration ? player.currentSong.duration * 1000 : 0);
  if (!clx || dur <= 0) return null;
  const startPct = Math.max(0, Math.min(98, (clx.startMs / dur) * 100));
  const endPct = Math.max(startPct + 2, Math.min(100, (clx.endMs / dur) * 100));
  return {
    left: `${startPct.toFixed(2)}%`,
    width: `${(endPct - startPct).toFixed(2)}%`,
  };
});

// 1.0.17 K歌話筒圓鈕；1.0.27 與伴奏合併：共用 player.karaokeVocalPct，
// 滑到底=伴奏、滑到頂=原唱、中間漸變人聲音量（沿用既有伴奏程式）。
const karaokeSliderOpen = ref(false);
const lyricMenuOpen = ref(false); // 1.0.29 歌詞菜單
const selfieSingOpen = ref(false);
const karaokeVocalPct = computed(() => player.karaokeVocalPct);
function setKaraokeVocal(vocal: number, immediate = false) {
  player.setKaraokeVocalPct(vocal, immediate);
}
function onKaraokeVocalInput(event: Event) {
  setKaraokeVocal(Number((event.target as HTMLInputElement).value));
}
function onKaraokeSliderPointer(event: PointerEvent) {
  if (event.type === 'pointermove' && event.buttons === 0) return;
  const pop = event.currentTarget as HTMLElement;
  const track = pop.querySelector('.np-karaoke-vslider') as HTMLElement | null;
  if (!track) return;
  const rect = track.getBoundingClientRect();
  if (rect.height <= 0) return;
  const ratio = (rect.bottom - event.clientY) / rect.height;
  setKaraokeVocal(ratio * 100, event.type === 'pointerup');
  if (event.type === 'pointerdown') {
    try { pop.setPointerCapture(event.pointerId); } catch { /* noop */ }
  }
}
const showChorusJump = computed(() => {
  const clx = climaxRange.value;
  const dur = player.durationMs || (player.currentSong?.duration ? player.currentSong.duration * 1000 : 0);
  if (!clx || !dur) return false;
  return player.currentTimeMs < clx.startMs - 2000;
});

function jumpToChorus() {
  player.jumpToClimax();
}

async function openCurrentArtist() {
  const s = player.currentSong;
  if (!s) return;
  echoSystem.haptic('light');
  await openArtistProfileFromSong(s, router, ui, {
    resolving: t('artist.resolving'),
    notFound: t('artist.notFound'),
  });
}

// Pointer-captured Scrubber state
const scrubbing = ref(false);
const scrubRatio = ref(0);
let activeScrubPointerId: number | null = null;

// Lyrics 3s Auto-Immersive HUD state
const lyricsHudVisible = ref(true);
let lyricsHideTimer: ReturnType<typeof setTimeout> | null = null;

const overlayDragStyle = computed(() => {
  if (dragOffsetY.value <= 0) return undefined;
  return {
    transform: `translate3d(0, ${dragOffsetY.value}px, 0)`,
    transition: isDraggingSheet.value ? 'none' : undefined,
  };
});

function clearLyricsHideTimer() {
  if (lyricsHideTimer) {
    clearTimeout(lyricsHideTimer);
    lyricsHideTimer = null;
  }
}

function scheduleLyricsAutoHide() {
  clearLyricsHideTimer();
  if (isLandscape.value || ui.nowPlayingMode !== 'lyrics' || !ui.nowPlayingOpen) return;
  if (!player.isPlaying || scrubbing.value) return;
  lyricsHideTimer = setTimeout(() => {
    if (!isLandscape.value && ui.nowPlayingMode === 'lyrics' && player.isPlaying && !scrubbing.value) {
      lyricsHudVisible.value = false;
    }
  }, 3000);
}

function revealLyricsHud(autoHide = true) {
  lyricsHudVisible.value = true;
  if (autoHide) scheduleLyricsAutoHide();
  else clearLyricsHideTimer();
}

function onLyricsUserScroll() {
  if (!isLandscape.value && ui.nowPlayingMode === 'lyrics') {
    revealLyricsHud(true);
  }
}

// 1.0.22 歌詞標題列切換顯示：歌詞模式點標題列隱藏標題列＋HUD
// （沉浸滿屏），點歌詞空白處再顯示（onLyricsTapBlank）；封面膠囊仍可回封面。
function onLyricsTitleBarTap() {
  if (ui.nowPlayingMode === 'lyrics' && !isLandscape.value) {
    clearLyricsHideTimer();
    lyricsHudVisible.value = false;
    echoSystem.haptic('selection');
    return;
  }
  returnToCover();
}

function onLyricsTapBlank() {
  if (isLandscape.value || ui.nowPlayingMode !== 'lyrics') return;
  if (lyricsHudVisible.value) {
    clearLyricsHideTimer();
    lyricsHudVisible.value = false;
  } else {
    revealLyricsHud(true);
  }
}

const isLyricsImmersive = computed(() => !isLandscape.value && ui.nowPlayingMode === 'lyrics' && !lyricsHudVisible.value);

const coverLyricsPreview = computed(() => {
  if (!settings.showCoverLyricsPreview) return null;
  const lines = player.lyrics.lines;
  if (!lines.length) return null;
  const tMs = Math.max(0, player.currentTimeMs + currentLyricOffsetMs.value + 120);
  let lo = 0;
  let hi = lines.length - 1;
  let idx = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (lines[mid].startMs <= tMs) {
      idx = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  if (idx < 0) {
    return {
      current: lines[0]?.text || '',
      next: lines[1]?.text || '',
      isIntro: true,
    };
  }
  return {
    current: lines[idx]?.text || '',
    next: lines[idx + 1]?.text || '',
    isIntro: false,
  };
});

// 即時單行歌詞在播放控制下方（僅沉浸封面模式；歌詞模式有完整歌詞頁，
// 方形模式保留兩行封面預覽）。音量滑桿已移除，空間還給歌詞區。
// Text comes from player.lyrics, so TTML / LRC / embedded sources and
// the Traditional-Chinese conversion all apply unchanged. Word timing
// (TTML/KRC) highlights sung words when the words reassemble into the
// line text; otherwise the plain line renders.
const liveLyricLine = computed(() => {
  if (!immersiveCover.value || ui.nowPlayingMode !== 'cover') return null;
  const lines = player.lyrics.lines;
  if (!lines.length) return null;
  const tMs = Math.max(0, player.currentTimeMs + currentLyricOffsetMs.value + 120);
  let lo = 0;
  let hi = lines.length - 1;
  let idx = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (lines[mid].startMs <= tMs) {
      idx = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  if (idx < 0) return null;
  const line = lines[idx];
  if (!line.text) return null;
  const words = line.words?.length ? line.words : null;
  const wordsMatch =
    words !== null &&
    words.map((w) => w.text).join('').replace(/\s+/g, '') === line.text.replace(/\s+/g, '');
  return {
    prev: lines[idx - 1]?.text || '',
    next: lines[idx + 1]?.text || '',
    text: line.text,
    words: wordsMatch
      ? words.map((w) => ({ text: w.text, sung: tMs >= w.startMs }))
      : null,
    // v2.5: pronunciation / translation sub-lines ride along when the
    // TTML track carries them (same toggles as the lyrics page).
    romanization:
      settings.showRomanization && line.romanization?.trim() ? line.romanization.trim() : '',
    translation:
      settings.showTranslation && line.translation?.trim() ? line.translation.trim() : '',
  };
});

watch(
  () => [ui.nowPlayingOpen, Boolean(player.currentSong)],
  async ([open, hasSong]) => {
    settings.applyThemeClass(Boolean(open));
    if (open && hasSong) {
      artworkReadyForTransition.value = false;
      syncIdleSlotUrls();
      await nextTick();
      if (!isLandscape.value) {
        measureArtworkSlots();
        attachSlotObserver();
        readyRaf1 = requestAnimationFrame(() => {
          measureArtworkSlots();
          readyRaf2 = requestAnimationFrame(() => {
            artworkReadyForTransition.value = true;
          });
        });
      }
      if (ui.nowPlayingMode === 'lyrics') {
        revealLyricsHud(true);
      }
    } else {
      if (ui.nowPlayingLandscape) {
        ui.setNowPlayingLandscape(false);
      }
      clearOrientationTransitionTimers();
      renderedLandscape.value = false;
      orientationPhase.value = 'idle';
      detachSlotObserver();
      stopRingSpring();
      cancelRingUnfreezeRafs();
      clearPendingCommitCenterLock();
      ringGestureLocked.value = false;
      ringPostCommitFreeze.value = false;
      clearRingDirectStyles();
      ringSwipeActive = false;
      ringCommitDir = null;
      ringDragX = 0;
      artworkReadyForTransition.value = false;
      isDraggingSheet.value = false;
      dragOffsetY.value = 0;
      clearLyricsHideTimer();
      lyricsHudVisible.value = true;
    }
  },
  { immediate: true },
);

watch(
  () => ui.nowPlayingMode,
  (mode) => {
    revealChrome();
    if (mode === 'lyrics') {
      revealLyricsHud(true);
    } else {
      clearLyricsHideTimer();
      lyricsHudVisible.value = true;
    }
  },
);

watch(
  () => player.isPlaying,
  (playing) => {
    if (!playing) {
      chromeVisible.value = true;
      clearChromeHideTimer();
    } else {
      scheduleChromeAutoHide();
    }
    if (ui.nowPlayingMode !== 'lyrics') return;
    if (!playing) {
      revealLyricsHud(false);
    } else {
      scheduleLyricsAutoHide();
    }
  },
);

const effectiveKeepScreenOn = computed(() =>
  shouldKeepNowPlayingScreenOn({
    mode: settings.keepScreenOnMode,
    nowPlayingOpen: ui.nowPlayingOpen,
    isPlaying: player.isPlaying,
    nowPlayingMode: ui.nowPlayingMode,
    isLandscape: isLandscape.value,
    isTabletLandscapeSplit: isTabletLandscapeSplit.value,
    tabletRightTab: tabletRightTab.value,
  }),
);

watch(
  effectiveKeepScreenOn,
  (enabled) => {
    void echoSystem.setKeepScreenOn(enabled);
  },
  { immediate: true },
);

onUnmounted(() => {
  void echoSystem.setKeepScreenOn(false);
  setDocumentDarkBackdrop(false);
  if (typeof window !== 'undefined') {
    window.removeEventListener('resize', handleViewportResize);
    window.removeEventListener('orientationchange', handleViewportResize);
  }
  detachSlotObserver();
  clearOrientationTransitionTimers();
  stopRingSpring();
  cancelRingUnfreezeRafs();
  clearPendingCommitCenterLock();
  clearLyricsHideTimer();
  clearChromeHideTimer();
  if (typeof document !== 'undefined') {
    document.documentElement.classList.remove('np-motion-backdrop');
  }
  cancelQueueDrag();
  if (heartBurstTimer) clearTimeout(heartBurstTimer);
});

// ---- Progress Computation ----

const progressRatio = computed(() => {
  if (scrubbing.value) return scrubRatio.value;
  if (!player.durationMs) return 0;
  return Math.max(0, Math.min(1, player.currentTimeMs / player.durationMs));
});

const displayElapsedMs = computed(() =>
  scrubbing.value ? Math.round(scrubRatio.value * player.durationMs) : player.currentTimeMs,
);

const displayRemainingMs = computed(() => Math.max(0, player.durationMs - displayElapsedMs.value));

function fmtTime(ms: number): string {
  const sec = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

// ---- Pointer-Captured Scrubber ----

function updateScrubFromClientX(el: HTMLElement, clientX: number) {
  const rect = el.getBoundingClientRect();
  scrubRatio.value = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)));
}

function onScrubPointerDown(e: PointerEvent) {
  e.stopPropagation();
  const el = e.currentTarget as HTMLElement;
  activeScrubPointerId = e.pointerId;
  try {
    el.setPointerCapture(e.pointerId);
  } catch {
    // non-fatal
  }
  scrubbing.value = true;
  clearLyricsHideTimer();
  echoSystem.haptic('selection');
  updateScrubFromClientX(el, e.clientX);
}

function onScrubPointerMove(e: PointerEvent) {
  if (!scrubbing.value || e.pointerId !== activeScrubPointerId) return;
  e.stopPropagation();
  const el = e.currentTarget as HTMLElement;
  updateScrubFromClientX(el, e.clientX);
}

function finishScrub(e: PointerEvent, commit: boolean) {
  if (!scrubbing.value || e.pointerId !== activeScrubPointerId) return;
  e.stopPropagation();
  const el = e.currentTarget as HTMLElement;
  try {
    if (el.hasPointerCapture?.(e.pointerId)) {
      el.releasePointerCapture(e.pointerId);
    }
  } catch {
    // ignore
  }
  activeScrubPointerId = null;
  scrubbing.value = false;
  if (commit && player.durationMs > 0) {
    echoSystem.haptic('light');
    void player.seek(Math.round(scrubRatio.value * player.durationMs));
  }
  scheduleLyricsAutoHide();
}

// ---- Top Handle Drag-to-Dismiss ----

function onHandleTouchStart(e: TouchEvent) {
  sheetTouchY = e.touches[0]?.clientY ?? 0;
  isDraggingSheet.value = true;
}
function onHandleTouchMove(e: TouchEvent) {
  const dy = (e.touches[0]?.clientY ?? 0) - sheetTouchY;
  dragOffsetY.value = Math.max(0, dy);
}
function onHandleTouchEnd() {
  isDraggingSheet.value = false;
  if (dragOffsetY.value > 95) {
    echoSystem.haptic('light');
    ui.nowPlayingOpen = false;
  }
  dragOffsetY.value = 0;
}

// ---- Cover Gestures: 120Hz Direct-DOM 3-Slot Ring Swipe / Drag Down Dismiss / Double-Tap Heart ----

// 1.0.22 話筒滑桿不被封面診斷擋：封面手勢掛在整個 pane 上，
// 點話筒／拖人聲滑桿的 touch 會冒泡觸發封面單點（scheduleCoverTapInfo）
// 與長按，診斷面板就彈出蓋住話筒。互動元素一律不進封面手勢。
let coverGestureIgnored = false;
function isCoverGestureIgnoredTarget(e: TouchEvent) {
  const t = e.target as HTMLElement | null;
  return Boolean(
    t?.closest(
      '[data-np-karaoke-mic-btn],[data-np-karaoke-slider],[data-np-motion-diag-sheet],button,input,a,select,textarea,[role="slider"]',
    ),
  );
}
function onCoverTouchStart(e: TouchEvent) {
  coverGestureIgnored = isCoverGestureIgnoredTarget(e);
  if (coverGestureIgnored) {
    clearCoverLongPress();
    clearCoverTapInfo();
    return;
  }
  if (isLandscape.value || ui.nowPlayingMode !== 'cover') return;
  cancelRingUnfreezeRafs();
  // If a prior commit spring was still settling, finalize it immediately so rapid flicks commit cleanly!
  if (ringCommitDir) {
    finishRingSpring();
  } else {
    stopRingSpring();
    if (ringGestureLocked.value) {
      finishRingSpring();
    }
  }
  // Ensure fresh [prev, current, next] URLs are strictly latched BEFORE locking horizontal swipe
  ringPostCommitFreeze.value = false;
  syncIdleSlotUrls();
  const touch = e.touches[0];
  if (!touch) return;
  coverTouchStartX = touch.clientX;
  coverTouchStartY = touch.clientY;
  coverLastTouchX = touch.clientX;
  coverLastTouchTime = typeof performance !== 'undefined' ? performance.now() : Date.now();
  ringDragX = 0;
  ringVelocity = 0;
  coverGestureAxis = 'none';
  armCoverLongPress();
}

function onCoverTouchCancel() {
  if (coverGestureIgnored) { coverGestureIgnored = false; return; }
  clearCoverLongPress();
  isDraggingSheet.value = false;
  dragOffsetY.value = 0;
  if (coverGestureAxis === 'x' || ringSwipeActive) {
    ringCommitDir = null;
    ringTargetX = 0;
    ringRafLast = typeof performance !== 'undefined' ? performance.now() : 0;
    ringRafId = requestAnimationFrame(stepRingSpring);
  }
  coverGestureAxis = 'none';
}

function onCoverTouchMove(e: TouchEvent) {
  if (coverGestureIgnored) return;
  if (isLandscape.value || ui.nowPlayingMode !== 'cover') return;
  const touch = e.touches[0];
  if (!touch) return;
  const dx = touch.clientX - coverTouchStartX;
  const dy = touch.clientY - coverTouchStartY;

  if (coverGestureAxis === 'none') {
    if (Math.abs(dx) > 9 || Math.abs(dy) > 9) {
      clearCoverLongPress();
      clearCoverTapInfo();
      coverGestureAxis = Math.abs(dx) >= Math.abs(dy) ? 'x' : 'y';
      if (coverGestureAxis === 'x') {
        ringSwipeActive = true;
        ringGestureLocked.value = true;
      } else if (coverGestureAxis === 'y' && dy > 0) {
        isDraggingSheet.value = true;
      }
    }
  }

  if (coverGestureAxis === 'x') {
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const dt = Math.max(4, now - coverLastTouchTime);
    ringVelocity = ((touch.clientX - coverLastTouchX) / dt) * 1000;
    coverLastTouchX = touch.clientX;
    coverLastTouchTime = now;

    const hasSiblings = player.queue.length > 1;
    ringDragX = hasSiblings ? dx * 0.96 : dx * 0.24;
    paintRingDirect(ringDragX);
  } else if (coverGestureAxis === 'y' && dy > 0) {
    isDraggingSheet.value = true;
    dragOffsetY.value = dy * 0.85;
  }
}

function onCoverTouchEnd(e: TouchEvent) {
  if (coverGestureIgnored) { coverGestureIgnored = false; return; }
  clearCoverLongPress();
  if (isLandscape.value || ui.nowPlayingMode !== 'cover') return;
  const touch = e.changedTouches[0];
  const dx = (touch?.clientX ?? coverTouchStartX) - coverTouchStartX;
  const dy = (touch?.clientY ?? coverTouchStartY) - coverTouchStartY;

  isDraggingSheet.value = false;

  if (coverGestureAxis === 'x') {
    const stride = getPortraitStride();
    const hasSiblings = player.queue.length > 1;
    const commitDist = Math.min(stride * 0.22, 72);
    const commitNext = hasSiblings && (dx < -commitDist || (ringVelocity < -420 && dx < -18));
    const commitPrev = hasSiblings && (dx > commitDist || (ringVelocity > 420 && dx > 18));

    if (commitNext || commitPrev) {
      ringCommitDir = commitNext ? 'next' : 'prev';
      ringTargetX = commitNext ? -stride : stride;
      // Do NOT call player.next()/previous() yet — wait until finishRingSpring() lands at tx=0
      // so prevQueueSong/nextQueueSong never advance to ±2 while the incoming ±1 card is still sliding!
    } else {
      ringCommitDir = null;
      ringTargetX = 0;
    }

    ringRafLast = typeof performance !== 'undefined' ? performance.now() : 0;
    ringRafId = requestAnimationFrame(stepRingSpring);
  } else if (coverGestureAxis === 'y') {
    if (dragOffsetY.value > 95) {
      echoSystem.haptic('light');
      ui.nowPlayingOpen = false;
    }
    dragOffsetY.value = 0;
  } else if (
    Math.abs(dx) < 12 &&
    Math.abs(dy) < 12 &&
    Date.now() - coverLongPressFiredAt > 800
  ) {
    immersiveHudHidden.value = false;
    revealChrome();
    const now = Date.now();
    if (now - lastCoverTapAt < 290 && player.currentSong) {
      lastCoverTapAt = 0;
      clearCoverTapInfo();
      void player.toggleFavorite(player.currentSong);
      heartBurst.value = true;
      if (heartBurstTimer) clearTimeout(heartBurstTimer);
      heartBurstTimer = setTimeout(() => {
        heartBurst.value = false;
      }, 650);
    } else {
      lastCoverTapAt = now;
      // 單點專輯圖：雙擊窗後顯示動態封面資訊（再點一次關閉）。
      scheduleCoverTapInfo();
    }
  }
  coverGestureAxis = 'none';
}

function onSharedArtworkClick(slotId: RingSlotId) {
  if (slotId !== centerSlotId.value) return;
  if (!isLandscape.value && ui.nowPlayingMode !== 'cover') {
    returnToCover();
  }
}

function toggleMode(target: 'lyrics' | 'queue') {
  echoSystem.haptic('selection');
  measureArtworkSlots();
  ui.nowPlayingMode = ui.nowPlayingMode === target ? 'cover' : target;
}

function returnToCover() {
  echoSystem.haptic('selection');
  measureArtworkSlots();
  ui.nowPlayingMode = 'cover';
}

const playModeIcon = computed(() => {
  if (player.playMode === 'shuffle') return iconArrowsShuffle;
  if (player.playMode === 'repeat-one') return iconRepeatOnce;
  return iconRepeat;
});

const playModeLabel = computed(() => {
  if (player.playMode === 'shuffle') return t('np.mode.shuffle');
  if (player.playMode === 'repeat-one') return t('np.mode.repeatOne');
  if (player.playMode === 'fm') return t('np.mode.fm');
  return t('np.mode.sequence');
});

function handlePortraitCyclePlayMode() {
  player.cyclePlayMode();
  ui.showToast(t('np.modeSwitched', { mode: playModeLabel.value }));
}

// Apple-Music-style transport flanks (shuffle left, repeat right) over the
// single PlayMode enum: each flank toggles its mode on/off, reaching the
// target through the existing cyclePlayMode() (sequence -> shuffle ->
// repeat-one) so player-store semantics stay untouched.
function cyclePlayModeTo(target: PlayMode) {
  for (let i = 0; i < 3 && player.playMode !== target; i += 1) {
    player.cyclePlayMode();
  }
  ui.showToast(t('np.modeSwitched', { mode: playModeLabel.value }));
}

function toggleShuffleMode() {
  cyclePlayModeTo(player.playMode === 'shuffle' ? 'sequence' : 'shuffle');
}

function toggleRepeatMode() {
  cyclePlayModeTo(player.playMode === 'repeat-one' ? 'sequence' : 'repeat-one');
}

function handleClearQueue() {
  player.clearQueue();
  ui.nowPlayingOpen = false;
  ui.showToast(t('np.queueCleared'));
}

const fluidBgActive = computed(
  () =>
    ui.nowPlayingOpen &&
    // v2.5 flowing cover background also runs in landscape studio and
    // on the lyrics page (opaque mosaic/coverflow stages pause it via
    // activeLandscapeOpaque at the template).
    !ui.portraitCoverWallOpen &&
    !ui.audioEffectSheetOpen &&
    !ui.commentsSheetSong &&
    !ui.actionSheetSong &&
    !(ui.addToPlaylistSongs && ui.addToPlaylistSongs.length > 0) &&
    !ui.lyricPosterSong &&
    !ui.unblockModalSong &&
    !ui.accountSheetOpen &&
    !ui.loginModalOpen &&
    !ui.artistPickerCandidates,
);

function openAudioEffectSheet() {
  echoSystem.haptic('light');
  ui.audioEffectSheetOpen = true;
}

function pluginFooterIconFor(iconName: string) {
  switch (iconName) {
    case 'microphone':
      return iconMicrophone2;
    case 'wand':
      return iconWand;
    case 'music':
      return iconMusic;
    case 'sliders':
      return iconAdjustments;
    case 'sparkles':
    default:
      return iconSparkles;
  }
}

function onTapPluginFooterAction(act: (typeof plugins.playerFooterActions)[number]) {
  echoSystem.haptic('light');
  void plugins.triggerPlayerFooterAction(act);
}

const heartPopAnim = ref(false);
let heartPopTimer: ReturnType<typeof setTimeout> | null = null;

function handleFavoriteButtonClick() {
  if (!player.currentSong) return;
  void player.toggleFavorite(player.currentSong);
  heartPopAnim.value = false;
  if (heartPopTimer) {
    clearTimeout(heartPopTimer);
    heartPopTimer = null;
  }
  requestAnimationFrame(() => {
    heartPopAnim.value = true;
    heartPopTimer = setTimeout(() => {
      heartPopAnim.value = false;
      heartPopTimer = null;
    }, 390);
  });
}

onUnmounted(() => {
  if (heartPopTimer) {
    clearTimeout(heartPopTimer);
    heartPopTimer = null;
  }
});
</script>

<template>
  <Transition name="np-expand" @enter="onNpEnter" @leave="onNpLeave">
    <div
      v-if="ui.nowPlayingOpen && player.currentSong"
      class="np-overlay"
      :class="{ 'is-dragging': isDraggingSheet, 'is-landscape': isLandscape, 'is-motion-backdrop': motionBackdropReadyVisible, 'is-seamless-transition': seamlessTransitioning }"
      :style="[overlayDragStyle, lyricPaletteStyle, immersiveFrameStyle, { '--np-cover-dominant-rgb': npDominantRgb, '--np-cover-deep-rgb': npDeepRgb, '--np-fusion-bg': npFusion.backgroundCss, '--np-fusion-scrim': npFusionScrimCss, '--np-fusion-ink': npFusion.ink, '--np-fusion-ink-secondary': npFusion.inkSecondary }]"
    >
      <!-- 靜態封面獨立墊底層（v2.8.4）：不依賴環形槽位量測／
           slotUrls，沉浸模式影片未就緒時一定顯示本地封面
           （全寬 3:4 貼頂完整不裁＋模糊延伸填滿下半部），
           永不棕色空白；首幀心跳就緒才淡出露出原生影片。 -->
      <div
        v-if="immersiveCover && ui.nowPlayingMode === 'cover' && !effectiveLandscape && !showTabletSplit"
        class="np-static-poster"
        :class="{ 'is-video-ready': motionBackdropReadyVisible, 'is-square-variant': motionBackdropSquare, 'is-tall-variant': motionCoverIsTall }" :data-cover-frame-variant="coverFrameVariant" :data-cover-layer="coverLayers.video ? 'video' : coverLayers.poster ? 'poster' : 'ring'"
        data-np-static-poster
        aria-hidden="true"
      >
        <template v-if="posterCoverUrl && !posterExhausted">
          <!-- 封面延伸鋪滿全屏：同封面放大模糊墊滿整個畫面，
               銳利封面下緣漸層融進延伸層，無硬邊無色塊 -->
          <img
            :src="posterCoverUrl"
            alt=""
            class="np-static-poster-ext"
            decoding="async"
            loading="eager"
            referrerpolicy="no-referrer"
            aria-hidden="true"
          />
          <img
            :src="posterCoverUrl"
            alt=""
            class="np-static-poster-art"
            decoding="sync"
            fetchpriority="high"
            loading="eager"
            referrerpolicy="no-referrer"
            @error="onPosterCoverError"
          />
        </template>
        <!-- 無任何封面來源：品牌漸層佔位，永不棕色空白、無硬邊 -->
        <div v-else class="np-static-poster-placeholder" data-np-static-poster-placeholder>
          <Icon :icon="iconMusic" class="w-24 h-24" />
        </div>
      </div>
      <!-- 1.0.43 唯一全屏 scrim：與底色漸變同一色票、同一座標系
           （overlay 全屏），封面下緣羽化＋scrim 長漸變融進 deep，
           不再另疊框底淡出條（橫向色帶／硬邊根因）。 -->
      <div
        v-if="immersiveCover && ui.nowPlayingMode === 'cover' && !effectiveLandscape && !showTabletSplit"
        class="np-immersive-scrim"
        data-np-immersive-scrim
        aria-hidden="true"
      />
      <FluidCoverBackground
        v-if="settings.lyricBackgroundMode !== 'off' && !motionBackdropReadyVisible && !(immersiveCover && ui.nowPlayingMode === 'cover' && posterCoverUrl)"
        :active="fluidBgActive && !(effectiveLandscape && activeLandscapeOpaque)"
        :colors="player.palette.fluidColors"
        :static-mode="effectiveLandscape && activeLandscapeMode !== 'studio' && activeLandscapeMode !== 'vinyl'"
        :theme="fluidTheme"
        :animated="settings.fluidDynamicEnabled && settings.lyricBackgroundMode === 'flow'"
        data-np-fluid-bg
      />
      <!-- 音質檔位選單（點規格標籤開啟，線上來源切換續播同位置） -->
      <div
        v-if="qualityMenuOpen"
        class="absolute inset-0 z-[40]"
        data-np-quality-menu
        @click="qualityMenuOpen = false"
      >
        <div
          class="absolute left-1/2 -translate-x-1/2 bottom-[calc(var(--safe-bottom)+190px)] w-[240px] rounded-[20px] bg-[var(--bg-card)] shadow-xl border border-[var(--hairline)] p-2 space-y-0.5"
          @click.stop
        >
          <div class="px-3 pt-1.5 pb-1 text-[11px] font-semibold text-[var(--text-secondary)]">
            切換音質
          </div>
          <div
            v-if="player.qualityCapReason"
            class="px-3 pb-1.5 text-[11px] leading-snug text-[var(--text-secondary)]"
            data-np-quality-cap
          >
            {{ player.qualityCapReason }}
          </div>
          <button
            v-for="opt in qualityMenuOptions"
            :key="opt.id"
            type="button"
            class="w-full h-10 px-3 rounded-[12px] border-0 flex items-center justify-between text-[13.5px] font-medium am-tap"
            :class="
              opt.active
                ? 'am-accent-bg text-[var(--accent-fg)]'
                : opt.available
                  ? 'bg-transparent text-[var(--text-primary)]'
                  : 'bg-transparent text-[var(--text-tertiary)]'
            "
            :title="!opt.available ? '目前來源未列此檔位，仍可選取並跨源重試' : undefined"
            @click="selectQualityOption(opt.id)"
          >
            <span>{{ opt.label }}<template v-if="opt.selected"> · 已選</template><template v-if="opt.active && !opt.selected"> · 實播</template></span>
            <span class="text-[11.5px] tabular-nums opacity-75">{{ opt.spec }}</span>
          </button>
          <button
            type="button"
            class="w-full h-10 px-3 rounded-[12px] border-0 flex items-center justify-between text-[13.5px] font-medium bg-[var(--bg-subtle)] text-[var(--text-primary)] am-tap"
            data-np-open-audio-analysis
            @click="qualityMenuOpen = false; analysisOpen = true"
          >
            <span>音質分析</span>
            <span class="text-[11.5px] opacity-75">頻譜 · LUFS</span>
          </button>
        </div>
      </div>
      <AudioAnalysisPanel v-if="analysisOpen" @close="analysisOpen = false" />

      <!-- Choreographed Rotation Stage (smooth dissolve -> Crossfade rotate -> single-shot mount & spring reveal) -->
      <div
        class="np-rot-stage"
        :class="orientationStageClass"
        :data-landscape-mode="effectiveLandscape ? activeLandscapeMode : undefined"
        data-orientation-stage
      >
        <!-- ==================== LANDSCAPE STUDIO + EXTENSIBLE PLUGIN STAGES ====================
             1.0.12 轉向不重建：首次進橫屏後保持掛載，v-show 切換；
             直屏舞台同樣保持掛載，旋轉只切顯示、不重建 canvas/量測。 -->
        <LandscapeStudioStage
          v-if="landscapeStageMounted && plugins.hasLandscapeCapability"
          v-show="effectiveLandscape"
          :active="ui.nowPlayingOpen && effectiveLandscape"
          :displayed-cover-url="displayedCoverUrl"
          :climax-range="climaxRange"
          @mode-change="(m) => { activeLandscapeMode = m; }"
          @opaque-change="(oq) => { activeLandscapeOpaque = oq; }"
          @spec-tap="onSpecLabelTap"
        />

        <!-- ==================== PORTRAIT STAGE (Direct-DOM 3-Slot Ring + Hero Morph) ==================== -->
        <div
          v-show="!effectiveLandscape && !showTabletSplit"
          class="np-content"
          :class="{
            'is-immersive': immersiveCover,
            'is-lyrics-mode': ui.nowPlayingMode === 'lyrics',
            'is-lyrics-hud-visible': ui.nowPlayingMode === 'lyrics' && !isLyricsImmersive,
            'is-motion-backdrop': motionBackdropReadyVisible,
            'is-motion-backdrop-square': motionBackdropSquare,
            'is-motion-backdrop-tall': motionBackdropReadyVisible && motionCoverIsTall,
            'is-hud-hidden': immersiveHudHidden,
            'has-spectrum': settings.spectrumBarsEnabled,
            'has-static-poster': immersiveCover && ui.nowPlayingMode === 'cover' && !!posterCoverUrl && !posterExhausted,
          }"
          :style="[motionBackdropSquareStyle, spectrumReserveStyle]"
          :data-motion-backdrop-variant="motionBackdropWanted ? motionBackdropVariant : undefined"
        >
        <div
          class="np-handle-area"
          :class="{ 'is-chrome-hidden': immersiveChromeHidden, 'is-immersive-cover': immersiveCover && ui.nowPlayingMode === 'cover' }"
          data-np-handle-area
          @click="ui.nowPlayingOpen = false"
          @touchstart.passive="onHandleTouchStart"
          @touchmove.passive="onHandleTouchMove"
          @touchend.passive="onHandleTouchEnd"
        >
          <button
            v-if="ui.nowPlayingMode === 'cover' && plugins.hasPortraitCoverWall && plugins.isPlayerShortcutVisible('melune-folia')"
            type="button"
            class="np-portrait-wall-trigger np-glass-chip am-tap"
            :aria-label="t('player.portraitCover')"
            data-open-portrait-wall-btn
            @click.stop="ui.openPortraitCoverWall('queue')"
          >
            <Icon :icon="iconLayoutGrid" class="w-4 h-4 text-white/92" />
          </button>
          <button
            v-if="player.sleepTimerBadge && ui.nowPlayingMode === 'cover'"
            type="button"
            data-np-sleep-pill
            class="np-handle-sleep-pill np-glass-chip px-3 py-1 rounded-full text-[11px] font-semibold text-white/92 inline-flex items-center gap-1 am-tap"
            @click.stop="ui.openSongActions(player.currentSong)"
          >
            <Icon :icon="iconMoon" class="w-3.5 h-3.5" />
            <span class="tabular-nums">{{ player.sleepTimerBadge }}</span>
          </button>
          <!-- 頂部不放拖曳把手小橫條；下拉封面／點頂部區仍可關閉。 -->
          <button
            v-if="ui.nowPlayingMode === 'cover' && plugins.hasLandscapeCapability && plugins.isPlayerShortcutVisible('melune-folia')"
            type="button"
            class="np-landscape-trigger np-glass-chip am-tap"
            :aria-label="t('np.enterLandscape')"
            data-enter-landscape-btn
            @click.stop="enterLandscapeMode"
          >
            <Icon :icon="iconDeviceMobileRotated" class="w-4 h-4 text-white/92" />
          </button>
          <button
            v-if="ui.nowPlayingMode === 'cover'"
            type="button"
            class="np-cover-style-toggle np-glass-chip am-tap"
            :class="{ 'is-chrome-hidden': immersiveChromeHidden }"
            :aria-label="t('np.landscapeArtCover')"
            :aria-pressed="immersiveCover"
            data-np-cover-style-toggle
            @click.stop="toggleImmersiveCover"
          >
            <Icon :icon="immersiveCover ? iconArrowsMinimize : iconArrowsMaximize" class="w-4 h-4 text-white/92" />
          </button>
        </div>

        <div ref="stageHostRef" class="np-stage-host" data-ring-carousel>
          <!-- 3 PERMANENT RING ARTWORK SLOTS (0, 1, 2): 2-layer decoupled (outer static box + inner pure direct-DOM GPU card) -->
          <div
            v-for="slotId in RING_SLOT_IDS"
            :key="slotId"
            class="np-ring-slot-box"
            :style="getSlotBoxStyle()"
          >
            <div
              :ref="(el) => setSlotEl(slotId, el)"
              class="np-shared-artwork"
              :class="{
                'is-center-slot': slotId === centerSlotId,
                'is-ring-locked': ringGestureLocked || ringPostCommitFreeze,
                'is-paused-depth': slotId === centerSlotId && !player.isPlaying,
                'is-motion-ready': slotId === centerSlotId && motionCenterReady,
              }"
              @click="onSharedArtworkClick(slotId)"
              @touchstart.passive="onCoverTouchStart"
              @touchmove.passive="onCoverTouchMove"
              @touchend.passive="onCoverTouchEnd"
              @touchcancel.passive="onCoverTouchCancel"
            >
              <!-- v2.6.3 aspect-fit: the whole artwork is always visible
                   (never cropped); the area around it is filled by a
                   blurred, darkened extension of the same cover instead
                   of blank/white space. -->
              <img
                v-if="slotUrls[slotId]"
                :src="slotUrls[slotId]"
                decoding="async"
                :alt="slotId === centerSlotId ? player.currentDisplayTitle : ''"
                class="art-layer w-full h-full object-contain"
              />
              <div
                v-else
                class="art-layer w-full h-full flex items-center justify-center bg-white/10 text-white/40"
              >
                <Icon :icon="iconMusic" class="w-20 h-20" />
              </div>
              <MotionCover
                v-if="slotId === centerSlotId && motionCoverCenterSrc"
                :src="motionCoverCenterSrc"
                :active="motionCoverActive"
                :priority="MOTION_COVER_PRIORITY.nowPlaying"
                label="np-cover"
                :backdrop="motionBackdropWanted"
                :backdrop-height="immersiveFrameHeightPx"
                :backdrop-rect="coverFrame"
                :cover-frame="immersiveCover"
                :backdrop-colors="[npFusion.base, npFusion.mid, npFusion.deep, npFusion.deep]"
                :tall-frame="motionCoverIsTall"
                :start-time="seamlessMatch ? ui.seamlessCover?.videoTime || 0 : 0"
                @ready="onMotionCenterReady"
                @error="onMotionCenterError"
              />

              <div
                v-if="slotId === centerSlotId"
                class="np-cover-badges"
                data-np-cover-badges
              >
                <AudioBadges :spec="currentBadgeSpec" :song="player.currentSong" size="md" hide-hi-res hide-atmos hide-markers hide-purchase />
              </div>

              <Transition name="heart-pop">
                <div v-if="heartBurst && slotId === centerSlotId" class="heart-burst-overlay">
                  <Icon :icon="iconHeartFilled" class="w-20 h-20 text-[#ff375f] drop-shadow-2xl" />
                </div>
              </Transition>
            </div>
          </div>


          <!-- 長按封面：動態封面診斷 sheet（下半部，不遮住封面主體） -->
          <div
            v-if="motionDiagOpen"
            class="np-motion-diag-sheet"
            data-np-motion-diag-sheet
            @touchstart.stop
            @touchmove.stop
            @touchend.stop
            @click.stop
          >
            <div class="np-motion-diag-head">
              <div class="np-static-cover-diag" data-np-static-cover-diag>
                封面來源：{{ coverSource }}
              </div>
              <button
                type="button"
                class="np-motion-diag-close am-tap"
                :aria-label="t('common.close')"
                data-np-motion-diag-close
                @click.stop="motionDiagOpen = false"
              >
                {{ t('common.close') }}
              </button>
            </div>
            <MotionCoverDiagnostics :active="motionDiagOpen" />
          </div>

          <!-- Persistent Mini Header (absolute top inside stage host -> ZERO layout reflow!) -->
          <div
            class="np-mini-header"
            :class="{ 'is-visible': ui.nowPlayingMode !== 'cover', 'is-hud-hidden': isLyricsImmersive }"
            data-np-mini-header
          >
            <button
              type="button"
              class="flex items-center gap-3 flex-1 min-w-0 text-left bg-transparent border-0 p-0"
              data-np-lyrics-title-bar
              :aria-label="ui.nowPlayingMode === 'lyrics' ? '切換標題列顯示' : undefined"
              @click="onLyricsTitleBarTap"
            >
              <div ref="miniSlotRef" class="np-mini-slot" aria-hidden="true">
                <img
                  v-if="immersiveCover && ui.nowPlayingMode !== 'cover' && displayedCoverUrl"
                  :src="displayedCoverUrl"
                  alt=""
                  class="np-mini-cover-img"
                />
                <MotionCover
                  v-if="immersiveCover && ui.nowPlayingMode !== 'cover' && motionCoverSrc"
                  :src="motionCoverSrc"
                  :active="motionCoverActive"
                  label="np-mini"
                  :priority="MOTION_COVER_PRIORITY.nowPlaying"
                  data-np-mini-motion-cover
                />
              </div>
              <div class="np-mini-meta min-w-0 flex-1">
                <div class="title-badge-row text-white" data-title-badge-row="mini">
                  <MarqueeTitle
                    :text="player.currentDisplayTitle"
                    class="title-badge-row__title text-[16px] font-semibold text-white"
                    data-np-mini-title
                  />
                  <DolbyAtmosBadge v-if="currentIsAtmos" class="shrink-0" data-np-mini-atmos-badge />
                  <HrBadge
                    v-if="currentTitleBadge"
                    class="shrink-0"
                    :kind="currentTitleBadge"
                    data-np-mini-quality-badge
                  />
                  <TitleMarkerBadges :song="player.currentSong" />
                </div>
                <div class="text-[13px] text-white/65 truncate flex items-center gap-1.5">
                  <MarqueeTitle :text="player.currentDisplayArtist" class="flex-1 min-w-0" data-np-mini-artist />
                  <span
                    v-if="player.sleepTimerBadge"
                    class="px-1.5 py-0.5 rounded-full bg-white/15 text-[10px] font-semibold text-white/90 tabular-nums shrink-0 inline-flex items-center gap-0.5"
                  >
                    <Icon :icon="iconMoon" class="w-2.5 h-2.5" />
                    {{ player.sleepTimerBadge }}
                  </span>
                </div>
                <!-- 1.0.31 歌詞頁規格不要膠囊：無背景文字，歌手下左對齊 -->
                <div v-if="currentSpecLabel" class="flex justify-start items-center gap-1.5 mt-0.5">
                  <AppleDigitalMasterMark v-if="currentIsMaster" />
                  <span class="text-[11px] font-medium text-white/55 tabular-nums shrink-0" data-np-mini-spec>{{ currentSpecLabel }}</span>
                </div>
              </div>
            </button>

            <div class="np-mini-actions flex items-center gap-1.5 shrink-0">
              <!-- 滿屏歌詞沉浸式：右上只留 ⋯，音/繁/封面在底部膠囊 -->
              <button
                type="button"
                class="np-circle-btn np-glass-chip am-tap"
                aria-label="More options"
                data-np-lyrics-more-btn
                @click="ui.openSongActions(player.currentSong)"
              >
                <Icon :icon="iconDots" class="w-5 h-5" />
              </button>
            </div>
          </div>

          <!-- PERSISTENT LAYER 1: COVER STAGE -->
          <div
            class="np-pane np-pane-cover np-cover-stage"
            :class="{ 'is-active': ui.nowPlayingMode === 'cover' }"
            @touchstart.passive="onCoverTouchStart"
            @touchmove.passive="onCoverTouchMove"
            @touchend.passive="onCoverTouchEnd"
            @touchcancel.passive="onCoverTouchCancel"
          >
            <div ref="artworkWrapRef" class="np-artwork-wrap">
              <div ref="coverSlotRef" class="np-artwork-slot" aria-hidden="true" />
            </div>

            <button
              v-if="weakNetworkPill"
              type="button"
              data-nowplaying-network-pill
              class="mx-auto mt-1 mb-0.5 px-3 h-7 rounded-full np-glass-chip text-[11.5px] font-semibold text-white/92 inline-flex items-center gap-1.5 border-0 am-tap shrink-0"
              @click.stop="weakNetworkPill.canRetry ? player.retryCurrentPlayback() : undefined"
            >
              <Icon
                :icon="iconRefresh"
                class="w-3.5 h-3.5 shrink-0"
                :class="{ 'animate-spin': !weakNetworkPill.canRetry }"
              />
              <span>{{ weakNetworkPill.text }}</span>
            </button>

            <button
              v-if="settings.showCoverLyricsPreview"
              type="button"
              class="np-cover-lyrics am-tap"
              :class="[
                `is-size-${settings.coverLyricsFontSize}`,
                { 'is-empty': !coverLyricsPreview },
              ]"
              :disabled="!coverLyricsPreview"
              data-np-cover-lyrics
              @click.stop="coverLyricsPreview && toggleMode('lyrics')"
            >
              <div
                class="np-cover-lyrics-line leading-snug truncate transition-colors duration-300"
                :class="[
                  settings.coverLyricsFontSize === 'xlarge'
                    ? 'text-[19.5px]'
                    : settings.coverLyricsFontSize === 'standard'
                      ? 'text-[15.5px]'
                      : 'text-[17.5px]',
                  coverLyricsPreview?.isIntro ? 'is-intro font-medium' : 'font-semibold',
                ]"
              >
                {{ coverLyricsPreview?.current || '\u00A0' }}
              </div>
              <div
                class="np-cover-lyrics-sub leading-snug truncate mt-0.5"
                :class="
                  settings.coverLyricsFontSize === 'xlarge'
                    ? 'text-[15.5px]'
                    : settings.coverLyricsFontSize === 'standard'
                      ? 'text-[13px]'
                      : 'text-[14px]'
                "
              >
                {{ coverLyricsPreview?.next || '\u00A0' }}
              </div>
            </button>

            <!-- Apple-Music-style meta row: title/artist left, favorite + more
                 circular translucent buttons right (play mode lives on the
                 transport flanks below). -->
            <div ref="metaRowRef" class="np-meta-row">
              <div class="min-w-0 flex-1 pr-3">
                <div class="title-badge-row text-white" data-title-badge-row="cover">
                  <h1 class="title-badge-row__title text-[20px] font-bold text-white tracking-tight leading-snug m-0">
                    <MarqueeTitle :text="player.currentDisplayTitle" data-np-title-marquee />
                  </h1>
                  <DolbyAtmosBadge v-if="currentIsAtmos" class="shrink-0" data-np-title-atmos-badge />
                  <HrBadge
                    v-if="currentTitleBadge"
                    class="shrink-0"
                    :kind="currentTitleBadge"
                    :data-np-title-hr-badge="currentTitleBadge === 'hr' ? '' : undefined"
                    :data-np-title-hifi-badge="currentTitleBadge === 'hifi' ? '' : undefined"
                    data-np-title-quality-badge
                  />
                  <TitleMarkerBadges :song="player.currentSong" />
                </div>
                <div class="mt-0.5 flex items-center gap-2 max-w-full">
                  <button
                    type="button"
                    class="min-w-0 inline-flex items-center gap-0.5 bg-transparent border-0 p-0 text-[17px] text-white/85 active:text-white transition-colors text-left"
                    @click.stop="openCurrentArtist"
                  >
                    <span class="truncate">{{ player.currentDisplayArtist }}</span>
                  </button>
                  <!-- 1.0.43 iTunes 購買併入歌手列同行（只在 AAC 證據時
                       顯示、不顯示購買人／日期），切歌不再多一行造成
                       版面跳動；同屏只此一處。 -->
                  <span v-if="metaBadgesVisible" class="shrink-0 text-white/90" data-np-meta-badges>
                    <AudioBadges :spec="currentBadgeSpec" :song="player.currentSong" hide-hi-res hide-atmos hide-markers />
                  </span>
                </div>
              </div>
              <div class="flex items-center gap-2 shrink-0 pt-1">
                <!-- 1.0.18 相機移到愛心位、愛心換話筒、三點與話筒同大小縮小 -->
                <button
                  type="button"
                  class="np-circle-btn np-meta-circle-btn np-glass-chip am-tap"
                  data-np-selfie-sing-btn
                  aria-label="自拍即唱"
                  @click.stop="selfieSingOpen = true"
                >
                  <Icon :icon="iconCamera" class="w-5 h-5 text-white/95" />
                </button>
                <span class="np-karaoke-mic-wrap" @touchstart.stop @touchmove.stop @touchend.stop @touchcancel.stop>
                  <button
                    type="button"
                    class="np-circle-btn np-meta-circle-btn np-glass-chip am-tap"
                    :class="{ 'is-on': karaokeSliderOpen || plugins.karaokeState?.enabled }"
                    data-np-karaoke-mic-btn
                    aria-label="K歌人聲"
                    :aria-expanded="karaokeSliderOpen"
                    @click.stop="karaokeSliderOpen = !karaokeSliderOpen; if (karaokeSliderOpen) motionDiagOpen = false"
                  >
                    <Icon :icon="iconMicrophone2" class="w-5 h-5 text-white/95" />
                  </button>
                  <span v-if="karaokeSliderOpen" class="np-karaoke-slider-pop np-karaoke-slider-pop--down" data-np-karaoke-slider @click.stop @touchstart.stop @touchmove.stop @touchend.stop @touchcancel.stop @pointerdown.stop="onKaraokeSliderPointer" @pointermove.stop="onKaraokeSliderPointer" @pointerup.stop="onKaraokeSliderPointer">
                    <span class="np-karaoke-slider-label">人聲</span>
                    <input
                      type="range"
                      min="0"
                      max="100"
                      step="1"
                      :value="karaokeVocalPct"
                      class="np-karaoke-vslider"
                      aria-label="人聲大小"
                      @input="onKaraokeVocalInput"
                    />
                    <span class="np-karaoke-slider-val tabular-nums">{{ karaokeVocalPct }}%</span>
                  </span>
                </span>
                <button
                  type="button"
                  class="np-circle-btn np-meta-circle-btn np-glass-chip am-tap"
                  :aria-label="t('player.moreOptions')"
                  @click="ui.openSongActions(player.currentSong)"
                >
                  <Icon :icon="iconDots" class="w-5 h-5 text-white/95" />
                </button>
              </div>
            </div>
          </div>

          <!-- PERSISTENT LAYER 2: 120HZ CANVAS ZERO-FLICKER LYRICS (constant height, zero reflow!) -->
          <div
            class="np-pane np-pane-detail np-pane-lyrics"
            :class="{ 'is-active': ui.nowPlayingMode === 'lyrics' }"
          >
            <KrcLyricsView
              :active="ui.nowPlayingOpen && !isLandscape && ui.nowPlayingMode === 'lyrics'"
              @user-scroll="onLyricsUserScroll"
              @tap-blank="onLyricsTapBlank"
              @line-seek="scheduleLyricsAutoHide"
            />
          </div>

          <!-- PERSISTENT LAYER 3: WINDOWED UP NEXT QUEUE -->
          <div
            class="np-pane np-pane-detail np-pane-queue flex flex-col px-6 pt-[72px]"
            :class="{ 'is-active': ui.nowPlayingMode === 'queue' }"
          >
            <div class="flex items-center justify-between gap-2 mb-3 shrink-0">
              <div class="min-w-0">
                <h2 class="text-[17px] font-bold text-white">{{ t('np.upNext') }}</h2>
                <p class="text-[12px] text-white/55 truncate">
                  {{ t('np.queueMeta', { count: player.queue.length, mode: playModeLabel }) }}
                </p>
              </div>
              <div class="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  class="np-glass-chip px-3 py-1.5 rounded-full text-white text-[12px] font-medium flex items-center gap-1.5 am-tap"
                  @click="player.cyclePlayMode()"
                >
                  <Icon :icon="playModeIcon" class="w-4 h-4" />
                  <span>{{ playModeLabel }}</span>
                </button>
                <button
                  type="button"
                  class="np-glass-chip w-8 h-8 rounded-full text-white/80 flex items-center justify-center am-tap"
                  :aria-label="t('np.clearQueue')"
                  @click="handleClearQueue"
                >
                  <Icon :icon="iconTrash" class="w-4 h-4" />
                </button>
              </div>
            </div>

            <QueueRulesPanel class="mb-3 shrink-0 text-white" />

            <div
              ref="queueScrollRef"
              class="flex-1 am-scroll -mx-2 px-2 space-y-1"
              :class="{ 'is-queue-committing': queueCommitting }"
            >
              <button
                v-if="queueWindow.hasPrev"
                type="button"
                class="w-full py-2 mb-1 rounded-xl bg-white/10 text-white/80 text-[12px] font-semibold border-0 am-tap"
                @click="expandQueuePrev"
              >
                ↑ {{ t('common.loadMore') }} ({{ queueWindow.prevCount }})
              </button>

              <div
                v-for="row in visibleQueueItems"
                :key="row.item.id || `${row.item.hash}-${row.index}`"
                :ref="(el) => setQueueRowEl(row.index, el)"
                class="np-queue-row flex items-center p-2 rounded-xl select-none"
                :class="[
                  row.index === player.currentIndex ? 'bg-white/18' : 'active:bg-white/10',
                  row.index === draggingQueueIndex ? 'is-dragging bg-white/24 shadow-lg' : '',
                ]"
                @touchstart.passive="onQueueRowTouchStart($event, row.index)"
                @contextmenu.prevent
                @click="handleQueueRowClick(row.index)"
              >
                <div class="w-11 h-11 rounded-[9px] overflow-hidden shrink-0 bg-white/10">
                  <img
                    v-if="visibleCoverUrl(row.item)"
                    :src="visibleCoverUrl(row.item)"
                    loading="lazy"
                    decoding="async"
                    class="w-full h-full object-cover pointer-events-none"
                    alt=""
                  />
                </div>
                <div class="min-w-0 flex-1 ml-2.5 mr-1">
                  <div
                    class="text-[15px] font-medium truncate"
                    :class="row.index === player.currentIndex ? 'text-white' : 'text-white/90'"
                  >
                    {{ player.displayTextOf(row.item.title) }}
                  </div>
                  <div class="text-[13px] text-white/55 truncate">
                    {{ player.displayArtistOf(row.item) }}
                    <span
                      v-if="row.item.queueInsert"
                      class="ml-1 px-1.5 py-px rounded-full bg-white/16 text-white/85 text-[10px] font-semibold align-middle"
                    >{{ t('np.insertBadge') }}</span>
                  </div>
                </div>
                <button
                  v-if="row.index !== player.currentIndex && row.index !== player.currentIndex + 1"
                  type="button"
                  class="w-8 h-8 rounded-full flex items-center justify-center text-white/65 bg-transparent border-0 am-tap shrink-0"
                  :aria-label="t('np.pinNext')"
                  @click.stop="player.moveQueueItemNext(row.index)"
                >
                  <Icon :icon="iconPlayerTrackNext" class="w-4 h-4" />
                </button>
                <button
                  type="button"
                  class="w-8 h-8 rounded-full flex items-center justify-center text-white/50 bg-transparent border-0 am-tap shrink-0"
                  aria-label="Remove"
                  @click.stop="player.removeFromQueue(row.index)"
                >
                  <Icon :icon="iconX" class="w-4 h-4" />
                </button>
                <button
                  type="button"
                  class="np-drag-handle w-9 h-10 -mr-1 rounded-xl flex items-center justify-center text-white/55 bg-transparent border-0 shrink-0"
                  :aria-label="t('player.dragReorder')"
                  data-queue-drag-handle
                  @touchstart.stop.prevent="onQueueGripTouchStart($event, row.index)"
                  @mousedown.stop.prevent="onQueueGripMouseDown($event, row.index)"
                  @click.stop.prevent
                >
                  <Icon :icon="iconGripVertical" class="w-4.5 h-4.5 pointer-events-none" />
                </button>
              </div>

              <button
                v-if="queueWindow.hasNext"
                type="button"
                class="w-full py-2 mt-1 rounded-xl bg-white/10 text-white/80 text-[12px] font-semibold border-0 am-tap"
                @click="expandQueueNext"
              >
                ↓ {{ t('common.loadMore') }} ({{ queueWindow.nextCount }})
              </button>
            </div>
          </div>
        </div>

        <!-- Pure-GPU Floating Overlay Scrubber & Transport Controls (ZERO layout reflow!) -->
        <div
          ref="controlsRef"
          class="np-controls"
          :class="{
            'is-immersive-hidden': isLyricsImmersive || immersiveHudHidden,
            'is-lyrics-backdrop': ui.nowPlayingMode === 'lyrics',
          }"
          data-np-controls
        >
          <div
            v-if="ui.nowPlayingMode === 'lyrics'"
            class="flex items-center justify-center gap-2 mb-2.5"
            data-np-lyrics-bottom-capsules
          >
            <button type="button" class="np-capsule am-tap" data-np-lyric-menu-btn aria-label="歌詞菜單" @click.stop="lyricMenuOpen = !lyricMenuOpen; clearLyricsHideTimer()">菜單</button>
            <button
              v-if="player.lyrics.hasRomanization"
              type="button"
              class="np-capsule am-tap"
              :class="{ '!bg-white/35': settings.showRomanization }"
              :aria-label="t('player.toggleRomanization')"
              data-np-romanization-btn
              @click="settings.showRomanization = !settings.showRomanization; echoSystem.haptic('selection'); scheduleLyricsAutoHide()"
            >音</button>
            <!-- 1.0.22 拍照加發音旁：自拍即唱 -->
            <button
              type="button"
              class="np-capsule am-tap inline-flex items-center justify-center"
              data-np-lyrics-camera-btn
              aria-label="自拍即唱"
              @click.stop="selfieSingOpen = true; scheduleLyricsAutoHide()"
            >
              <Icon :icon="iconCamera" class="w-4 h-4" />
            </button>
            <button
              v-if="player.lyrics.hasTranslation"
              type="button"
              class="np-capsule am-tap"
              :class="{ '!bg-white/35': settings.showTranslation }"
              aria-label="Toggle translation"
              data-np-translation-btn
              @click="settings.showTranslation = !settings.showTranslation; echoSystem.haptic('selection'); scheduleLyricsAutoHide()"
            >譯</button>
            <button
              type="button"
              class="np-capsule am-tap"
              :class="{ '!bg-white/35': settings.lyricsToTraditional }"
              :aria-label="t('np.lyricsToTraditional')"
              :aria-pressed="settings.lyricsToTraditional"
              data-np-traditional-btn
              @click="settings.lyricsToTraditional = !settings.lyricsToTraditional; echoSystem.haptic('selection'); scheduleLyricsAutoHide()"
            >繁</button>
            <button
              type="button"
              class="np-capsule am-tap"
              data-np-lyrics-cover-btn
              @click="returnToCover"
            >封面</button>
            <button
              type="button"
              class="np-capsule am-tap"
              :aria-label="t('song.poster')"
              data-np-lyrics-poster-btn
              @click="ui.lyricPosterSong = player.currentSong"
            >海報</button>
            <!-- 1.0.22 話筒加海報旁：K歌人聲滑桿向上展開 -->
            <span
              class="np-karaoke-mic-wrap"
              @touchstart.stop
              @touchmove.stop
              @touchend.stop
              @touchcancel.stop
            >
              <button
                type="button"
                class="np-capsule am-tap inline-flex items-center justify-center"
                :class="{ '!bg-white/35': karaokeSliderOpen || plugins.karaokeState?.enabled }"
                data-np-lyrics-mic-btn
                aria-label="K歌人聲"
                :aria-expanded="karaokeSliderOpen"
                @click.stop="karaokeSliderOpen = !karaokeSliderOpen; if (karaokeSliderOpen) { motionDiagOpen = false; clearLyricsHideTimer(); } else scheduleLyricsAutoHide()"
              >
                <Icon :icon="iconMicrophone2" class="w-4 h-4" />
              </button>
              <span
                v-if="karaokeSliderOpen"
                class="np-karaoke-slider-pop np-karaoke-slider-pop--down"
                data-np-lyrics-karaoke-slider
                @click.stop
                @touchstart.stop
                @touchmove.stop
                @touchend.stop
                @touchcancel.stop
                @pointerdown.stop="onKaraokeSliderPointer"
                @pointermove.stop="onKaraokeSliderPointer"
                @pointerup.stop="onKaraokeSliderPointer"
              >
                <span class="np-karaoke-slider-label">人聲</span>
                <input
                  type="range"
                  min="0"
                  max="100"
                  step="1"
                  :value="karaokeVocalPct"
                  class="np-karaoke-vslider"
                  aria-label="人聲大小"
                  @input="onKaraokeVocalInput"
                />
                <span class="np-karaoke-slider-val tabular-nums">{{ karaokeVocalPct }}%</span>
              </span>
            </span>
          </div>
          <!-- 1.0.29 歌詞菜單：翻譯/發音/字號/字重/字體/來源/背景，不含 TTML 下載入口 -->
          <div v-if="lyricMenuOpen && ui.nowPlayingMode === 'lyrics'" class="np-lyric-menu" data-np-lyric-menu @click.stop @touchstart.stop @touchmove.stop>
            <label>翻譯 <input type="checkbox" :checked="settings.showTranslation" data-np-menu-translation @change="settings.showTranslation = ($event.target as HTMLInputElement).checked" /></label>
            <label>發音 <input type="checkbox" :checked="settings.showRomanization" data-np-menu-romanization @change="settings.showRomanization = ($event.target as HTMLInputElement).checked" /></label>
            <label>字號 {{ settings.lyricFontSizePx }} <input type="range" min="16" max="36" step="1" :value="settings.lyricFontSizePx" data-np-menu-fontsize @input="settings.setLyricFontSizePx(Number(($event.target as HTMLInputElement).value))" /></label>
            <label>字重 <select :value="settings.lyricFontWeight" data-np-menu-weight @change="settings.lyricFontWeight = Number(($event.target as HTMLSelectElement).value)"><option :value="400">細</option><option :value="600">中</option><option :value="800">粗</option></select></label>
            <label>字體 <select :value="settings.lyricFontFamily" data-np-menu-family @change="settings.lyricFontFamily = ($event.target as HTMLSelectElement).value as typeof settings.lyricFontFamily"><option value="system">系統</option><option value="serif">宋體</option><option value="rounded">圓體</option></select></label>
            <div>歌詞來源：{{ player.currentSong && isLocalSong(player.currentSong) ? '本地檔案' : '線上' }}</div>
            <label>背景 <select :value="settings.lyricBackgroundMode" data-np-menu-bg @change="settings.lyricBackgroundMode = ($event.target as HTMLSelectElement).value as typeof settings.lyricBackgroundMode"><option value="flow">流動</option><option value="blur">模糊</option><option value="off">關閉</option></select></label>
          </div>
          <SpectrumBars
            v-if="settings.spectrumBarsEnabled"
            class="mb-2.5"
            :max-height-px="72"
            :active="ui.nowPlayingOpen && !isLyricsImmersive && !immersiveHudHidden"
          />
          <div class="px-1">
            <div
              class="scrub-hit"
              @pointerdown="onScrubPointerDown"
              @pointermove="onScrubPointerMove"
              @pointerup="finishScrub($event, true)"
              @pointercancel="finishScrub($event, false)"
            >
              <div class="scrub-track" :class="{ 'is-scrubbing': scrubbing }">
                <div v-if="climaxBarStyle" class="scrub-climax" :style="climaxBarStyle" />
                <div class="scrub-fill" :style="{ width: `${progressRatio * 100}%`, background: `linear-gradient(90deg, ${player.palette.fluidColors[0]}, ${player.palette.fluidColors[1]}, ${player.palette.fluidColors[2]})` }" data-np-waveform-cover-color />
              </div>
            </div>
            <div
              class="flex items-center justify-between text-[12px] font-medium tabular-nums mt-2.5 transition-colors gap-2"
              :class="scrubbing ? 'text-white' : 'text-white/85'"
            >
              <span>{{ fmtTime(displayElapsedMs) }}</span>
              <div class="flex items-center justify-center gap-1.5 min-w-0">
                <button
                  v-if="player.specialSourceTag"
                  type="button"
                  class="px-2.5 py-0.5 rounded-[7px] bg-white/15 text-white/92 text-[10.5px] font-semibold tracking-wide border-0 inline-flex items-center gap-1 truncate am-tap"
                  data-np-special-tag-pill
                  @click.stop="openAudioEffectSheet"
                >
                  <Icon :icon="iconAdjustments" class="w-3 h-3 shrink-0 opacity-85" />
                  <span class="truncate">{{ player.specialSourceTag }}</span>
                </button>
                <span
                  v-if="
                    player.activeSongEffectId !== 'off' ||
                    player.songEffectSwitching ||
                    (plugins.hasKaraokeCapability && (plugins.karaokeState?.enabled || plugins.karaokeState?.switching))
                  "
                  class="px-2 py-0.5 rounded-[6px] bg-white/22 text-white text-[10px] font-semibold tracking-wide inline-flex items-center gap-0.5 shrink-0 pointer-events-none select-none"
                  data-karaoke-status-pill
                >
                  <Icon :icon="iconMicrophone2" class="w-2.5 h-2.5 shrink-0" />
                  <span>
                    {{
                      player.songEffectSwitching || plugins.karaokeState?.switching
                        ? t('karaoke.switching')
                        : player.activeSongEffectLabel ||
                          plugins.karaokeState?.effectLabel ||
                          plugins.karaokeState?.modeLabel ||
                          t('karaoke.modeInstrumental')
                    }}
                  </span>
                </span>
                <button
                  v-if="currentSpecLabel && !player.specialSourceTag && ui.nowPlayingMode !== 'lyrics'"
                  type="button"
                  class="np-capsule np-capsule--gradient-glass am-tap shrink-0"
                  data-np-spec-pill
                  data-np-spec-label
                  aria-label="切換音質"
                  @click.stop="onSpecLabelTap"
                >
                  <AppleDigitalMasterMark v-if="currentIsMaster" />
                  <span class="tabular-nums">{{ currentSpecLabel }}</span>
                </button>
                <button
                  v-if="showChorusJump"
                  type="button"
                  class="np-capsule np-capsule--gradient-glass am-tap shrink-0"
                  data-np-chorus-pill
                  @click.stop="jumpToChorus"
                >
                  <span>{{ t('np.chorusJump') }}</span>
                </button>
              </div>
              <span>-{{ fmtTime(displayRemainingMs) }}</span>
            </div>
          </div>

          <!-- Apple-Music-style transport: shuffle / previous / play / next / repeat -->
          <div class="np-transport">
            <button
              type="button"
              class="np-mode-btn np-transport-btn am-tap"
              :class="{ 'is-on': player.playMode === 'shuffle' }"
              :aria-label="t('np.mode.shuffle')"
              :aria-pressed="player.playMode === 'shuffle'"
              data-np-shuffle-btn
              @click="toggleShuffleMode"
            >
              <Icon :icon="iconArrowsShuffle" class="w-[22px] h-[22px]" />
            </button>
            <button
              type="button"
              class="np-skip-btn np-transport-btn np-skip-prev"
              :aria-label="t('player.previous')"
              @click="player.previous(); scheduleLyricsAutoHide()"
            >
              <Icon :icon="iconPlayerTrackPrevFilled" class="w-9 h-9" />
            </button>
            <button
              type="button"
              class="np-play-btn np-transport-btn"
              :aria-label="player.isPlaying ? t('player.pause') : t('common.play')"
              data-np-play-btn
              @pointerdown="onPlayPointerDown"
              @pointerup="onPlayPointerUp"
              @pointercancel="onPlayPointerUp"
              @pointerleave="onPlayPointerUp"
              @click="onPlayClick"
            >
              <Transition name="np-play-swap" mode="out-in">
                <Icon
                  :key="player.isPlaying ? 'pause' : 'play'"
                  :icon="player.isPlaying ? iconPlayerPauseFilled : iconPlayerPlayFilled"
                  class="w-[38px] h-[38px]"
                />
              </Transition>
            </button>
            <button
              type="button"
              class="np-skip-btn np-transport-btn np-skip-next"
              :aria-label="t('player.next')"
              @click="player.next(); scheduleLyricsAutoHide()"
            >
              <Icon :icon="iconPlayerTrackNextFilled" class="w-9 h-9" />
            </button>
            <button
              type="button"
              class="np-mode-btn np-transport-btn am-tap"
              :class="{ 'is-on': player.playMode === 'repeat-one' }"
              :aria-label="t('np.mode.repeatOne')"
              :aria-pressed="player.playMode === 'repeat-one'"
              data-np-repeat-btn
              @click="toggleRepeatMode"
            >
              <Icon
                :icon="player.playMode === 'repeat-one' ? iconRepeatOnce : iconRepeat"
                class="w-[22px] h-[22px]"
              />
            </button>
          </div>

          <!-- Realtime single-line lyric (immersive cover only; fixed
               height so meta/controls never jump when lyrics load) -->
          <button
            v-if="immersiveCover && ui.nowPlayingMode === 'cover'"
            type="button"
            class="np-live-lyric am-tap"
            :disabled="!liveLyricLine"
            :aria-label="t('np.lyrics')"
            data-np-live-lyric
            @click="toggleMode('lyrics')"
          >
            <span v-if="liveLyricLine?.prev" class="np-live-lyric-neighbor" data-np-live-lyric-prev>{{ liveLyricLine.prev }}</span>
            <span v-if="liveLyricLine?.words" class="np-live-lyric-text">
              <span
                v-for="(word, wi) in liveLyricLine.words"
                :key="wi"
                :class="word.sung ? 'is-sung' : 'is-upcoming'"
              >{{ word.text }}</span>
            </span>
            <span v-else-if="liveLyricLine" class="np-live-lyric-text is-sung">{{ liveLyricLine.text }}</span>
            <!-- 1.0.28 翻譯/發音緊跟當前主歌詞下面，不被下一句隔開 -->
            <span
              v-if="liveLyricLine?.romanization"
              class="np-live-lyric-sub"
              data-np-live-lyric-romanization
            >{{ liveLyricLine.romanization }}</span>
            <span
              v-if="liveLyricLine?.translation"
              class="np-live-lyric-sub"
              data-np-live-lyric-translation
            >{{ liveLyricLine.translation }}</span>
            <span v-if="liveLyricLine?.next" class="np-live-lyric-neighbor" data-np-live-lyric-next>{{ liveLyricLine.next }}</span>
          </button>

          <!-- Clean Monochrome Footer Tools + Plugin Footer Actions (max 2) -->
          <div class="np-footer-bar">
            <button
              type="button"
              class="np-tool-btn am-tap"
              :class="{ 'is-on': ui.nowPlayingMode === 'lyrics' }"
              aria-label="Lyrics"
              @click="toggleMode('lyrics')"
            >
              <Icon :icon="iconMessageQuote" class="w-6 h-6" />
            </button>

            <button
              type="button"
              class="np-tool-btn am-tap"
              :aria-label="t('np.comments')"
              @click="ui.openSongComments(player.currentSong, 'comments')"
            >
              <Icon :icon="iconMessageCircle" class="w-6 h-6" />
            </button>

            <button
              v-if="plugins.hasDeviceConnectCapability"
              type="button"
              class="np-tool-btn relative am-tap"
              :class="{ 'is-on': ui.connectSheetOpen, 'text-white': connect.hasLivePeers && !ui.connectSheetOpen }"
              :aria-label="t('player.relay')"
              data-np-connect-btn
              @click="ui.openConnectSheet()"
            >
              <Icon :icon="iconDevices" class="w-6 h-6" />
              <span
                v-if="connect.hasLivePeers"
                class="absolute top-1.5 right-1.5 w-2 h-2 rounded-full bg-[#34c759] ring-1 ring-black/35"
              />
            </button>

            <button
              v-for="act in plugins.playerFooterActions"
              :key="`${act.pluginId}:${act.id}`"
              type="button"
              class="np-tool-btn relative am-tap"
              :aria-label="act.label"
              data-plugin-footer-action
              :data-plugin-id="act.pluginId"
              :data-unblock-quick-btn="act.pluginId === 'melune-smart-unblock' ? '' : undefined"
              @click="onTapPluginFooterAction(act)"
            >
              <Icon :icon="pluginFooterIconFor(act.icon)" class="w-6 h-6" />
              <span
                v-if="act.active"
                class="absolute bottom-0.5 w-1 h-1 rounded-full bg-white"
              />
            </button>

            <button
              type="button"
              class="np-tool-btn am-tap"
              :class="{ 'is-on': ui.nowPlayingMode === 'queue' }"
              aria-label="Up Next"
              @click="toggleMode('queue')"
            >
              <Icon :icon="iconPlaylist" class="w-6 h-6" />
            </button>
          </div>
        </div>
        </div>

        <!-- ==================== TABLET LANDSCAPE APPLE MUSIC DUAL-COLUMN STAGE ==================== -->
        <div
          v-if="tabletSplitMounted"
          v-show="showTabletSplit"
          class="np-tablet-split"
          data-tablet-split-stage
        >
          <!-- Top Dismiss Handle & Optional Folia Shortcuts -->
          <div
            class="np-handle-area"
            @click="ui.nowPlayingOpen = false"
            @touchstart.passive="onHandleTouchStart"
            @touchmove.passive="onHandleTouchMove"
            @touchend.passive="onHandleTouchEnd"
          >
            <button
              v-if="plugins.hasPortraitCoverWall && plugins.isPlayerShortcutVisible('melune-folia')"
              type="button"
              class="np-portrait-wall-trigger np-glass-chip am-tap"
              :aria-label="t('player.portraitCover')"
              @click.stop="ui.openPortraitCoverWall('queue')"
            >
              <Icon :icon="iconLayoutGrid" class="w-4 h-4 text-white/92" />
            </button>
            <button
              v-if="plugins.hasLandscapeCapability && plugins.isPlayerShortcutVisible('melune-folia')"
              type="button"
              class="np-landscape-trigger np-glass-chip am-tap"
              :aria-label="t('np.enterLandscape')"
              data-enter-landscape-btn
              @click.stop="enterLandscapeMode"
            >
              <Icon :icon="iconDeviceMobileRotated" class="w-4 h-4 text-white/92" />
            </button>
          </div>

          <div class="np-tablet-body">
            <!-- LEFT COLUMN: Artwork + Track Meta + Scrubber + Transport + Actions -->
            <div class="np-tablet-left">
              <!-- Intrinsic 1:1 Cover Artwork (Chromium 80+ safe padding-top square, zero aspect-ratio) -->
              <div class="np-tablet-art-shell" @click="onTabletCoverTap">
                <div class="np-tablet-art-box">
                  <img
                    v-if="displayedCoverUrl"
                    :src="displayedCoverUrl"
                    decoding="async"
                    :alt="player.currentDisplayTitle"
                    class="art-layer w-full h-full object-contain np-tablet-poster"
                    :class="{ 'is-video-ready': tabletMotionReady }"
                    data-tablet-poster
                  />
                  <div
                    v-else
                    class="art-layer w-full h-full flex items-center justify-center bg-white/10 text-white/40"
                  >
                    <Icon :icon="iconMusic" class="w-16 h-16" />
                  </div>
                  <MotionCover
                    v-if="motionCoverSrc"
                    :src="motionCoverSrc"
                    :active="ui.nowPlayingOpen && showTabletSplit && player.isPlaying"
                    label="np-tablet"
                    :priority="MOTION_COVER_PRIORITY.nowPlaying"
                    data-tablet-motion-cover
                    @ready="tabletMotionReady = true"
                    @error="tabletMotionReady = false"
                  />
                  <Transition name="heart-pop">
                    <div v-if="heartBurst" class="heart-burst-overlay">
                      <Icon :icon="iconHeartFilled" class="w-16 h-16 text-[#ff375f] drop-shadow-2xl" />
                    </div>
                  </Transition>
                </div>
              </div>

              <!-- Optional Weak-Network Pill -->
              <button
                v-if="weakNetworkPill"
                type="button"
                class="mx-auto px-3 h-7 rounded-full np-glass-chip text-[11.5px] font-semibold text-white/92 inline-flex items-center gap-1.5 border-0 am-tap"
                @click.stop="weakNetworkPill.canRetry ? player.retryCurrentPlayback() : undefined"
              >
                <Icon
                  :icon="iconRefresh"
                  class="w-3.5 h-3.5 shrink-0"
                  :class="{ 'animate-spin': !weakNetworkPill.canRetry }"
                />
                <span>{{ weakNetworkPill.text }}</span>
              </button>

              <!-- Title / Artist / Quick Buttons -->
              <div class="flex items-center justify-between gap-2">
                <div class="min-w-0 flex-1">
                  <div class="title-badge-row text-white" data-title-badge-row="tablet">
                    <h1 class="title-badge-row__title text-[20px] font-bold text-white tracking-tight leading-snug m-0">
                      <MarqueeTitle :text="player.currentDisplayTitle" data-np-tablet-title-marquee />
                    </h1>
                    <DolbyAtmosBadge v-if="currentIsAtmos" class="shrink-0" data-np-title-atmos-badge />
                    <HrBadge
                      v-if="currentTitleBadge"
                      class="shrink-0"
                      :kind="currentTitleBadge"
                      :data-np-title-hr-badge="currentTitleBadge === 'hr' ? '' : undefined"
                      :data-np-title-hifi-badge="currentTitleBadge === 'hifi' ? '' : undefined"
                      data-np-title-quality-badge
                    />
                    <TitleMarkerBadges :song="player.currentSong" />
                  </div>
                  <button
                    type="button"
                    class="mt-0.5 max-w-full inline-flex items-center gap-0.5 bg-transparent border-0 p-0 text-[15px] text-white/70 active:text-white transition-colors text-left"
                    @click.stop="openCurrentArtist"
                  >
                    <span class="truncate">{{ player.currentDisplayArtist }}</span>
                  </button>
                </div>
                <div class="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    class="np-circle-btn np-glass-chip am-tap"
                    :class="player.playMode !== 'sequence' ? 'am-accent-text' : 'text-white/90'"
                    :aria-label="playModeLabel"
                    @click.stop="handlePortraitCyclePlayMode"
                  >
                    <Icon :icon="playModeIcon" class="w-[18px] h-[18px]" />
                  </button>
                  <!-- 1.0.18 相機移到愛心位、愛心換話筒、三點與話筒同大小縮小 -->
                  <button
                    type="button"
                    class="np-circle-btn np-meta-circle-btn np-glass-chip am-tap"
                    data-np-selfie-sing-btn
                    aria-label="自拍即唱"
                    @click.stop="selfieSingOpen = true"
                  >
                    <Icon :icon="iconCamera" class="w-5 h-5 text-white/95" />
                  </button>
                  <span class="np-karaoke-mic-wrap" @touchstart.stop @touchmove.stop @touchend.stop @touchcancel.stop>
                    <button
                      type="button"
                      class="np-circle-btn np-meta-circle-btn np-glass-chip am-tap"
                      :class="{ 'is-on': karaokeSliderOpen || plugins.karaokeState?.enabled }"
                      data-np-karaoke-mic-btn
                      aria-label="K歌人聲"
                      :aria-expanded="karaokeSliderOpen"
                      @click.stop="karaokeSliderOpen = !karaokeSliderOpen; if (karaokeSliderOpen) motionDiagOpen = false"
                    >
                      <Icon :icon="iconMicrophone2" class="w-5 h-5 text-white/95" />
                    </button>
                    <span v-if="karaokeSliderOpen" class="np-karaoke-slider-pop np-karaoke-slider-pop--down" data-np-karaoke-slider @click.stop @touchstart.stop @touchmove.stop @touchend.stop @touchcancel.stop @pointerdown.stop="onKaraokeSliderPointer" @pointermove.stop="onKaraokeSliderPointer" @pointerup.stop="onKaraokeSliderPointer">
                      <span class="np-karaoke-slider-label">人聲</span>
                      <input
                        type="range"
                        min="0"
                        max="100"
                        step="1"
                        :value="karaokeVocalPct"
                        class="np-karaoke-vslider"
                        aria-label="人聲大小"
                        @input="onKaraokeVocalInput"
                      />
                      <span class="np-karaoke-slider-val tabular-nums">{{ karaokeVocalPct }}%</span>
                    </span>
                  </span>
                  <button
                    type="button"
                    class="np-circle-btn np-meta-circle-btn np-glass-chip am-tap"
                    :aria-label="t('player.moreOptions')"
                    @click="ui.openSongActions(player.currentSong)"
                  >
                    <Icon :icon="iconDots" class="w-5 h-5 text-white/95" />
                  </button>
                </div>
              </div>

              <div class="text-white/90 h-[18px] flex items-center" :class="{ invisible: !metaBadgesVisible }" data-np-tablet-badges>
                <AudioBadges :spec="currentBadgeSpec" :song="player.currentSong" hide-hi-res hide-atmos hide-markers />
              </div>
              <!-- 1.0.26 上面規格不顯示：規格只在下方進度列膠囊 -->

              <SpectrumBars
                v-if="settings.spectrumBarsEnabled"
                :active="ui.nowPlayingOpen"
                :max-height-px="56"
              />

              <!-- Scrubber -->
              <div class="w-full">
                <div
                  class="scrub-hit"
                  @pointerdown="onScrubPointerDown"
                  @pointermove="onScrubPointerMove"
                  @pointerup="finishScrub($event, true)"
                  @pointercancel="finishScrub($event, false)"
                >
                  <div class="scrub-track" :class="{ 'is-scrubbing': scrubbing }">
                    <div v-if="climaxBarStyle" class="scrub-climax" :style="climaxBarStyle" />
                    <div class="scrub-fill" :style="{ width: `${progressRatio * 100}%`, background: `linear-gradient(90deg, ${player.palette.fluidColors[0]}, ${player.palette.fluidColors[1]}, ${player.palette.fluidColors[2]})` }" data-np-waveform-cover-color />
                  </div>
                </div>
                <div
                  class="flex items-center justify-between text-[11px] font-medium tabular-nums mt-0.5 gap-2"
                  :class="scrubbing ? 'text-white' : 'text-white/85'"
                >
                  <span>{{ fmtTime(displayElapsedMs) }}</span>
                  <div class="flex items-center justify-center gap-1.5 min-w-0">
                    <button
                      v-if="player.specialSourceTag"
                      type="button"
                      class="px-2 py-0.5 rounded-[6px] bg-white/14 text-white/90 text-[10px] font-semibold tracking-wide border-0 inline-flex items-center gap-1 truncate am-tap"
                      data-np-tablet-special-tag-pill
                      @click.stop="openAudioEffectSheet"
                    >
                      <span class="truncate">{{ player.specialSourceTag }}</span>
                    </button>
                    <button
                      v-if="currentSpecLabel && !player.specialSourceTag"
                      type="button"
                      class="np-capsule np-capsule--gradient-glass am-tap shrink-0"
                      data-np-tablet-spec-pill
                      aria-label="切換音質"
                      @click.stop="onSpecLabelTap"
                    >
                      <AppleDigitalMasterMark v-if="currentIsMaster" />
                      <span class="tabular-nums">{{ currentSpecLabel }}</span>
                    </button>
                    <button
                      v-if="showChorusJump"
                      type="button"
                      class="np-capsule np-capsule--gradient-glass am-tap shrink-0" data-np-chorus-pill
                      @click.stop="jumpToChorus"
                    >
                      <span>{{ t('np.chorusJump') }}</span>
                    </button>
                  </div>
                  <span>-{{ fmtTime(displayRemainingMs) }}</span>
                </div>
              </div>

              <!-- Transport Controls -->
              <div class="np-transport">
                <button type="button" class="np-skip-btn np-transport-btn np-skip-prev" :aria-label="t('player.previous')" @click="player.previous()">
                  <Icon :icon="iconPlayerTrackPrevFilled" class="w-8 h-8" />
                </button>
                <button
                  type="button"
                  class="np-play-btn np-transport-btn"
                  :aria-label="player.isPlaying ? t('player.pause') : t('common.play')"
                  @click="player.togglePlay()"
                >
                  <Transition name="np-play-swap" mode="out-in">
                    <Icon
                      :key="player.isPlaying ? 'pause' : 'play'"
                      :icon="player.isPlaying ? iconPlayerPauseFilled : iconPlayerPlayFilled"
                      class="w-11 h-11"
                    />
                  </Transition>
                </button>
                <button type="button" class="np-skip-btn np-transport-btn np-skip-next" :aria-label="t('player.next')" @click="player.next()">
                  <Icon :icon="iconPlayerTrackNextFilled" class="w-8 h-8" />
                </button>
              </div>

              <!-- Tablet Footer Tools (Right column owns Lyrics/Queue switcher — zero duplicate buttons!) -->
              <div class="np-footer-bar">
                <button
                  type="button"
                  class="np-tool-btn am-tap"
                  :aria-label="t('np.comments')"
                  @click="ui.openSongComments(player.currentSong, 'comments')"
                >
                  <Icon :icon="iconMessageCircle" class="w-5.5 h-5.5" />
                </button>
                <button
                  type="button"
                  class="np-tool-btn relative am-tap"
                  :aria-label="t('audio.sheetTitle')"
                  @click="openAudioEffectSheet"
                >
                  <Icon :icon="iconAdjustments" class="w-5.5 h-5.5" />
                </button>
                <button
                  v-if="plugins.hasDeviceConnectCapability"
                  type="button"
                  class="np-tool-btn relative am-tap"
                  :class="{ 'is-on': ui.connectSheetOpen, 'text-white': connect.hasLivePeers && !ui.connectSheetOpen }"
                  :aria-label="t('player.relay')"
                  @click="ui.openConnectSheet()"
                >
                  <Icon :icon="iconDevices" class="w-5.5 h-5.5" />
                  <span
                    v-if="connect.hasLivePeers"
                    class="absolute top-1.5 right-1.5 w-2 h-2 rounded-full bg-[#34c759] ring-1 ring-black/35"
                  />
                </button>
                <button
                  v-for="act in plugins.playerFooterActions"
                  :key="`tab-${act.pluginId}:${act.id}`"
                  type="button"
                  class="np-tool-btn relative am-tap"
                  :aria-label="act.label"
                  @click="onTapPluginFooterAction(act)"
                >
                  <Icon :icon="pluginFooterIconFor(act.icon)" class="w-5.5 h-5.5" />
                  <span v-if="act.active" class="absolute bottom-0.5 w-1 h-1 rounded-full bg-white" />
                </button>
              </div>
            </div>

            <!-- RIGHT COLUMN: Persistent Live 120Hz Lyrics / Up Next Queue Stage -->
            <div class="np-tablet-right">
              <div class="flex items-center justify-between gap-3 px-4 pt-3 pb-2 shrink-0">
                <div class="inline-flex items-center gap-1 p-1 rounded-full bg-white/12 border border-white/14">
                  <button
                    type="button"
                    class="h-7.5 px-3.5 rounded-full text-[12.5px] font-semibold border-0 transition-colors am-tap"
                    :class="tabletRightTab === 'lyrics' ? 'bg-white text-[#101420] shadow-xs' : 'bg-transparent text-white/75'"
                    @click="echoSystem.haptic('selection'); tabletRightTab = 'lyrics'"
                  >
                    {{ t('np.lyrics') }}
                  </button>
                  <button
                    type="button"
                    class="h-7.5 px-3.5 rounded-full text-[12.5px] font-semibold border-0 transition-colors am-tap"
                    :class="tabletRightTab === 'queue' ? 'bg-white text-[#101420] shadow-xs' : 'bg-transparent text-white/75'"
                    @click="echoSystem.haptic('selection'); tabletRightTab = 'queue'"
                  >
                    {{ t('np.upNext') }} ({{ player.queue.length }})
                  </button>
                </div>

                <div class="flex items-center gap-1.5 shrink-0">
                  <button
                    v-if="player.sleepTimerBadge"
                    type="button"
                    class="h-7.5 px-2.5 rounded-full np-glass-chip text-[11px] font-semibold text-white/92 inline-flex items-center gap-1 am-tap"
                    @click="ui.openSongActions(player.currentSong)"
                  >
                    <Icon :icon="iconMoon" class="w-3.5 h-3.5" />
                    <span class="tabular-nums">{{ player.sleepTimerBadge }}</span>
                  </button>
                  <template v-if="tabletRightTab === 'lyrics'">
                    <button
                      type="button"
                      class="np-circle-btn np-glass-chip am-tap"
                      :aria-label="t('song.poster')"
                      @click="ui.lyricPosterSong = player.currentSong"
                    >
                      <Icon :icon="iconPhoto" class="w-4.5 h-4.5" />
                    </button>
                    <button
                      v-if="player.lyrics.hasRomanization"
                      type="button"
                      class="np-circle-btn np-glass-chip am-tap text-[12px] font-bold"
                      :class="{ '!bg-white/30 !text-white': settings.showRomanization }"
                      :aria-label="t('player.toggleRomanization')"
                      @click="settings.showRomanization = !settings.showRomanization; echoSystem.haptic('selection')"
                    >
                      音
                    </button>
                    <button
                      v-if="player.lyrics.hasTranslation"
                      type="button"
                      class="np-circle-btn np-glass-chip am-tap"
                      :class="{ '!bg-white/30 !text-white': settings.showTranslation }"
                      aria-label="Toggle translation"
                      @click="settings.showTranslation = !settings.showTranslation; echoSystem.haptic('selection')"
                    >
                      <Icon :icon="iconLanguage" class="w-4.5 h-4.5" />
                    </button>
                    <button
                      type="button"
                      class="np-circle-btn np-glass-chip am-tap text-[12px] font-bold"
                      :class="{ '!bg-white/30 !text-white': settings.lyricsToTraditional }"
                      :aria-label="t('np.lyricsToTraditional')"
                      :aria-pressed="settings.lyricsToTraditional"
                      data-np-traditional-btn
                      @click="settings.lyricsToTraditional = !settings.lyricsToTraditional; echoSystem.haptic('selection')"
                    >
                      繁
                    </button>
                  </template>
                  <template v-else>
                    <button
                      type="button"
                      class="np-glass-chip px-3 py-1.5 rounded-full text-white text-[12px] font-medium flex items-center gap-1.5 am-tap"
                      @click="player.cyclePlayMode()"
                    >
                      <Icon :icon="playModeIcon" class="w-4 h-4" />
                      <span>{{ playModeLabel }}</span>
                    </button>
                    <button
                      type="button"
                      class="np-glass-chip w-8 h-8 rounded-full text-white/80 flex items-center justify-center am-tap"
                      :aria-label="t('np.clearQueue')"
                      @click="handleClearQueue"
                    >
                      <Icon :icon="iconTrash" class="w-4 h-4" />
                    </button>
                  </template>
                </div>
              </div>

              <div class="flex-1 min-h-0 relative overflow-hidden">
                <KrcLyricsView
                  v-if="tabletRightTab === 'lyrics'"
                  :active="ui.nowPlayingOpen && showTabletSplit && tabletRightTab === 'lyrics'"
                />

                <div v-else class="h-full am-scroll px-4 pb-4 space-y-1">
                  <button
                    v-if="queueWindow.hasPrev"
                    type="button"
                    class="w-full py-2 mb-1 rounded-xl bg-white/10 text-white/80 text-[12px] font-semibold border-0 am-tap"
                    @click="expandQueuePrev"
                  >
                    ↑ {{ t('common.loadMore') }} ({{ queueWindow.prevCount }})
                  </button>

                  <div
                    v-for="row in visibleQueueItems"
                    :key="`tab-q-${row.item.id || row.item.hash}-${row.index}`"
                    class="np-queue-row flex items-center p-2 rounded-xl select-none cursor-pointer"
                    :class="row.index === player.currentIndex ? 'bg-white/18' : 'active:bg-white/10'"
                    @click="handleQueueRowClick(row.index)"
                  >
                    <div class="w-11 h-11 rounded-[9px] overflow-hidden shrink-0 bg-white/10">
                      <img
                        v-if="visibleCoverUrl(row.item)"
                        :src="visibleCoverUrl(row.item)"
                        loading="lazy"
                        decoding="async"
                        class="w-full h-full object-cover pointer-events-none"
                        alt=""
                      />
                    </div>
                    <div class="min-w-0 flex-1 ml-2.5 mr-1">
                      <div
                        class="text-[15px] font-medium truncate"
                        :class="row.index === player.currentIndex ? 'text-white' : 'text-white/90'"
                      >
                        {{ player.displayTextOf(row.item.title) }}
                      </div>
                      <div class="text-[13px] text-white/55 truncate">
                    {{ player.displayArtistOf(row.item) }}
                    <span
                      v-if="row.item.queueInsert"
                      class="ml-1 px-1.5 py-px rounded-full bg-white/16 text-white/85 text-[10px] font-semibold align-middle"
                    >{{ t('np.insertBadge') }}</span>
                  </div>
                    </div>
                    <button
                      v-if="row.index !== player.currentIndex && row.index !== player.currentIndex + 1"
                      type="button"
                      class="w-8 h-8 rounded-full flex items-center justify-center text-white/65 bg-transparent border-0 am-tap shrink-0"
                      :aria-label="t('np.pinNext')"
                      @click.stop="player.moveQueueItemNext(row.index)"
                    >
                      <Icon :icon="iconPlayerTrackNext" class="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      class="w-8 h-8 rounded-full flex items-center justify-center text-white/50 bg-transparent border-0 am-tap shrink-0"
                      aria-label="Remove"
                      @click.stop="player.removeFromQueue(row.index)"
                    >
                      <Icon :icon="iconX" class="w-4 h-4" />
                    </button>
                  </div>

                  <button
                    v-if="queueWindow.hasNext"
                    type="button"
                    class="w-full py-2 mt-1 rounded-xl bg-white/10 text-white/80 text-[12px] font-semibold border-0 am-tap"
                    @click="expandQueueNext"
                  >
                    ↓ {{ t('common.loadMore') }} ({{ queueWindow.nextCount }})
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  </Transition>
  <SelfieSingOverlay :open="selfieSingOpen" @close="selfieSingOpen = false" />
</template>

<style scoped>
.np-overlay {
  box-shadow: 0 -4px 24px rgba(0, 0, 0, 0.35);
  position: fixed;
  top: 0;
  right: 0;
  bottom: 0;
  left: 0;
  z-index: 60;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  color: #ffffff;
  transition: transform 380ms var(--spring-ease);
  will-change: transform;
}

.np-overlay.is-dragging {
  transition: none;
}

.np-rot-stage {
  position: relative;
  z-index: 1;
  width: 100%;
  height: 100%;
  opacity: 1;
  transform-origin: center center;
  transition:
    opacity 240ms ease-out,
    transform 290ms var(--spring-ease);
}

.np-rot-stage.is-rot-fading-out {
  opacity: 0;
  transform: scale3d(0.972, 0.972, 1);
  transition:
    opacity 110ms ease-out,
    transform 120ms ease-out;
  pointer-events: none;
}

.np-rot-stage.is-rot-hidden,
.np-rot-stage.is-rot-revealing {
  opacity: 0;
  transform: scale3d(0.962, 0.962, 1);
  transition: none;
  pointer-events: none;
}

.np-content {
  position: relative;
  z-index: 1;
  display: flex;
  flex-direction: column;
  height: 100%;
  padding-top: calc(var(--safe-top) + 6px);
}

.np-handle-area {
  position: relative;
  z-index: 30;
  height: 36px;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  cursor: pointer;
}

.np-handle-sleep-pill {
  height: 28px;
  line-height: 1;
}

.np-landscape-trigger,
.np-portrait-wall-trigger {
  position: absolute;
  top: 50%;
  transform: translateY(-50%);
  width: 34px;
  height: 34px;
  border-radius: 50%;
  display: flex;
  align-items: center;
  justify-content: center;
  color: #ffffff;
}

.np-portrait-wall-trigger {
  left: 22px;
}

.np-landscape-trigger {
  right: 22px;
}

/* 直屏頂部列右端是全屏（沉浸切換）鈕，橫屏鈕往左讓一格，兩鈕同排不重疊 */
.np-content .np-landscape-trigger {
  right: 64px;
}

.np-glass-chip {
  background: var(--lg-fluid-btn-bg);
  -webkit-backdrop-filter: blur(var(--lg-blur, 22px)) saturate(var(--lg-sat, 180%));
  backdrop-filter: blur(var(--lg-blur, 22px)) saturate(var(--lg-sat, 180%));
  box-shadow: var(--lg-fluid-btn-shadow);
  border: 0.5px solid var(--lg-fluid-btn-border);
}

.np-stage-host {
  position: relative;
  flex: 1;
  min-height: 0;
  overflow: hidden;
}

/* 3 Permanent Ring Artwork Slots: outer static rect box + inner direct-DOM GPU card */
.np-ring-slot-box {
  position: absolute;
  pointer-events: none;
}

.np-cover-badges {
  position: absolute;
  right: 10px;
  bottom: 10px;
  z-index: 3;
  display: flex;
  justify-content: flex-end;
  pointer-events: none;
}
.np-shared-artwork {
  position: relative;
  width: 100%;
  height: 100%;
  /* 方形封面定版：圓角 8、陰影 elevation 15（暫停 8） */
  border-radius: 8px;
  overflow: hidden;
  background: rgba(255, 255, 255, 0.08);
  transform-origin: center center;
  box-shadow: 0 15px 32px rgba(0, 0, 0, 0.42), 0 4px 12px rgba(0, 0, 0, 0.24);
  transition: none;
  will-change: transform, opacity;
  backface-visibility: hidden;
  cursor: pointer;
}

.np-shared-artwork.is-center-slot:not(.is-ring-locked) {
  transition:
    transform 390ms var(--spring-ease),
    opacity 220ms ease,
    border-radius 360ms var(--spring-ease),
    box-shadow 360ms var(--spring-ease);
}

.np-shared-artwork.is-ring-locked,
.np-shared-artwork:not(.is-center-slot) {
  transition: none !important;
}

.np-shared-artwork.is-paused-depth {
  box-shadow: 0 8px 20px rgba(0, 0, 0, 0.32), 0 2px 8px rgba(0, 0, 0, 0.18);
}

.np-mini-header {
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  height: 76px;
  z-index: 20;
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 8px 20px 8px 32px;
  opacity: 0;
  visibility: hidden;
  pointer-events: none;
  transition:
    opacity 200ms ease,
    visibility 0s linear 220ms;
  will-change: opacity;
}

.np-mini-header.is-visible {
  opacity: 1;
  visibility: visible;
  pointer-events: auto;
  transition:
    opacity 240ms ease 40ms,
    visibility 0s linear 0s;
}

.np-mini-slot {
  position: relative;
  width: 60px;
  height: 60px;
  flex-shrink: 0;
  pointer-events: none;
  border-radius: 9px;
  overflow: hidden;
}

.np-mini-meta {
  transform: translate3d(0, 10px, 0);
  transition: transform 340ms var(--spring-ease);
  will-change: transform;
}

.np-mini-header.is-visible .np-mini-meta {
  transform: translate3d(0, 0, 0);
}

.np-mini-actions {
  transform: translate3d(10px, 0, 0);
  opacity: 0;
  transition:
    transform 320ms var(--spring-ease),
    opacity 220ms ease;
  will-change: transform, opacity;
}

.np-mini-header.is-visible .np-mini-actions {
  transform: translate3d(0, 0, 0);
  opacity: 1;
  transition-delay: 60ms;
}

.np-pane {
  position: absolute;
  top: 0;
  right: 0;
  bottom: 0;
  left: 0;
  opacity: 0;
  visibility: hidden;
  pointer-events: none;
  backface-visibility: hidden;
  transition:
    opacity 220ms ease,
    transform 360ms var(--spring-ease),
    visibility 0s linear 360ms;
}

.np-pane-cover {
  transform: none;
}

.np-pane-cover .np-cover-lyrics,
.np-pane-cover .np-meta-row {
  opacity: 0;
  transform: translate3d(0, 10px, 0);
  transition:
    opacity 220ms ease,
    transform 360ms var(--spring-ease);
}

.np-pane-cover.is-active .np-cover-lyrics,
.np-pane-cover.is-active .np-meta-row {
  opacity: 1;
  transform: translate3d(0, 0, 0);
  transition-delay: 40ms;
}

.np-pane-detail {
  padding-top: 80px;
  transform: translate3d(0, 14px, 0);
}

.np-pane-lyrics {
  /* v2.8.1:歌詞區在控制列上方結束，底部不再被進度/控制/圖標擠住 */
  padding-bottom: calc(var(--safe-bottom) + 188px);
}

.np-pane-queue {
  padding-bottom: calc(var(--safe-bottom) + 208px);
}

/* 頻譜 bars 預留：各區底部多讓出頻譜帶高度，不遮封面與歌詞。 */
.np-content.has-spectrum .np-cover-stage {
  padding-bottom: calc(var(--safe-bottom) + 210px + var(--np-spectrum-reserve, 0px));
}
.np-content.is-immersive.has-spectrum .np-cover-stage {
  padding-bottom: calc(var(--safe-bottom) + 238px + var(--np-spectrum-reserve, 0px));
}
.np-content.has-spectrum .np-pane-lyrics {
  padding-bottom: calc(var(--safe-bottom) + 188px + var(--np-spectrum-reserve, 0px));
}
.np-content.has-spectrum .np-pane-queue {
  padding-bottom: calc(var(--safe-bottom) + 208px + var(--np-spectrum-reserve, 0px));
}

.np-pane.is-active {
  z-index: 6;
  opacity: 1;
  visibility: visible;
  pointer-events: auto;
  transform: translate3d(0, 0, 0);
  transition:
    opacity 220ms ease 20ms,
    transform 360ms var(--spring-ease),
    visibility 0s linear 0s;
}

.np-cover-stage {
  display: flex;
  flex-direction: column;
  justify-content: center;
  gap: 16px;
  padding: 8px 28px calc(var(--safe-bottom) + 210px);
}

.np-artwork-wrap {
  flex: 1 1 0;
  min-height: 0;
  width: 100%;
  max-height: min(calc(100vw - 32px), 520px);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 0;
  overflow: hidden;
}

.np-artwork-slot {
  width: min(calc(100vw - 32px), 520px);
  height: min(calc(100vw - 32px), 520px);
  max-height: 100%;
  max-width: 100%;
  aspect-ratio: 1;
  pointer-events: none;
}

.art-layer {
  position: absolute;
  top: 0;
  right: 0;
  bottom: 0;
  left: 0;
}

/* Blurred cover extension behind the aspect-fit artwork (v2.6.3):
   fills the letterbox area with the cover's own colours. */
/* 模糊延伸層已移除：底層不得比上層寬、不露封面內容，
   留白只顯示背景色（真機邊柱根治）。 */
.np-shared-artwork.is-motion-ready .art-layer {
  opacity: 0;
}

/* 方形模式直式封面：框跟圖同尺寸完整顯示，無左右邊柱。
   框本身透明無陰影，圖片按自身比例置中（高滿框、寬自適應），
   圓角陰影落在圖片本體；動態影片原生 aspect-fit 同框置中對齊。 */
.np-content:not(.is-immersive) .np-shared-artwork {
  background: transparent;
  box-shadow: none;
  overflow: visible;
}
.np-content:not(.is-immersive) .np-shared-artwork img.art-layer {
  left: 50%;
  right: auto;
  width: auto;
  height: 100%;
  max-width: 100%;
  transform: translateX(-50%);
  border-radius: 8px;
  box-shadow: 0 15px 32px rgba(0, 0, 0, 0.42), 0 4px 12px rgba(0, 0, 0, 0.24);
}

.np-cover-lyrics {
  display: flex;
  flex-direction: column;
  justify-content: center;
  width: 100%;
  min-height: 48px;
  text-align: center;
  background: transparent;
  border: 0;
  padding: 2px 8px 0;
  margin-top: 0;
  flex-shrink: 0;
  transition:
    opacity 220ms ease,
    transform 360ms var(--spring-ease);
}

.np-cover-lyrics-line {
  text-align: center;
  color: var(--np-lyric-highlight, rgba(255, 255, 255, 0.96));
}
.np-cover-lyrics-line.is-intro {
  color: var(--np-lyric-upcoming, rgba(255, 255, 255, 0.58));
}
.np-cover-lyrics .np-cover-lyrics-sub {
  text-align: center;
  color: var(--np-lyric-sub, rgba(255, 255, 255, 0.62));
}

.np-cover-lyrics.is-size-standard {
  min-height: 44px;
}

.np-cover-lyrics.is-size-large {
  min-height: 48px;
}

.np-cover-lyrics.is-size-xlarge {
  min-height: 54px;
}

.np-pane-cover.is-active .np-cover-lyrics.is-empty,
.np-cover-lyrics.is-empty {
  opacity: 0;
  pointer-events: none;
}

.np-queue-row {
  contain: layout style;
}

.heart-burst-overlay {
  position: absolute;
  top: 0;
  right: 0;
  bottom: 0;
  left: 0;
  z-index: 5;
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgba(0, 0, 0, 0.16);
  pointer-events: none;
}

.heart-pop-enter-active {
  animation: heart-pop-kf 560ms var(--spring-bounce);
}
.heart-pop-leave-active {
  transition: opacity 180ms ease;
}
.heart-pop-leave-to {
  opacity: 0;
}
@keyframes heart-pop-kf {
  0% { opacity: 0; transform: scale(0.45); }
  45% { opacity: 1; transform: scale(1.14); }
  100% { opacity: 0.96; transform: scale(1); }
}

.np-meta-row {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  margin-top: 10px;
}

.np-circle-btn {
  width: 38px;
  height: 38px;
  border-radius: 50%;
  color: rgba(255, 255, 255, 0.92);
  display: flex;
  align-items: center;
  justify-content: center;
}

@keyframes np-controls-fade {
  from { opacity: 0; }
  to { opacity: 1; }
}
.np-controls {
  animation: np-controls-fade 500ms ease;
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  z-index: 25;
  padding: 8px 28px calc(var(--safe-bottom) + 4px);
  opacity: 1;
  transform: translate3d(0, 0, 0);
  transition:
    opacity 260ms ease,
    transform 360ms var(--spring-ease),
    background 260ms ease;
}

/* 1.0.30 控制區整體下移填底部空白：方形模式原 padding-bottom
   safe+52px 把波形/進度/膠囊/播放鍵整塊頂上去、底部一大片空白。 */
.np-content:not(.is-immersive) .np-controls {
  padding-bottom: calc(var(--safe-bottom) + 10px);
}

.np-controls.is-lyrics-backdrop {
  padding-top: 24px;
  background: linear-gradient(
    180deg,
    rgba(10, 12, 20, 0) 0%,
    rgba(10, 12, 20, 0.48) 32%,
    rgba(10, 12, 20, 0.78) 100%
  );
}

.np-controls.is-immersive-hidden {
  opacity: 0;
  transform: translate3d(0, 100%, 0);
  pointer-events: none;
}

.scrub-hit {
  position: relative;
  z-index: 30;
  /* 頻譜 bars 與進度條間距適中：bars 下緣留白 + 此處 12px，不擠不散 */
  margin-top: 12px;
  padding: 10px 0 6px;
  cursor: pointer;
  touch-action: none;
  user-select: none;
}

.scrub-track {
  position: relative;
  height: 6px;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.25);
  overflow: visible;
  transition: height 180ms var(--spring-ease);
}

.scrub-climax {
  position: absolute;
  top: 0;
  bottom: 0;
  background: linear-gradient(90deg, rgba(166, 204, 255, 0.32), rgba(255, 255, 255, 0.56), rgba(166, 204, 255, 0.32));
  border-radius: 999px;
  pointer-events: none;
}

.scrub-track.is-scrubbing {
  height: 9px;
}
.scrub-fill::after {
  content: '';
  position: absolute;
  right: -7px;
  top: 50%;
  width: 14px;
  height: 14px;
  border-radius: 50%;
  background: #ffffff;
  transform: translateY(-50%);
  transition: width 160ms ease, height 160ms ease, right 160ms ease;
}
.scrub-track.is-scrubbing .scrub-fill::after {
  width: 36px;
  height: 36px;
  right: -18px;
}

.scrub-fill {
  position: relative;
  z-index: 1;
  height: 100%;
  background: rgba(255, 255, 255, 0.94);
  border-radius: 999px;
}

.np-transport {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: clamp(18px, 6vw, 36px);
  margin: 14px 0 6px;
}

/* Shuffle / repeat flanks: dim white idle, white pill when active */
.np-mode-btn {
  border: 0;
  background: transparent;
  color: rgba(255, 255, 255, 0.62);
  width: 44px;
  height: 44px;
  border-radius: 999px;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  transition:
    background-color 220ms ease,
    color 220ms ease,
    transform 200ms var(--spring-bounce);
}

.np-mode-btn.is-on {
  background: rgba(255, 255, 255, 0.92);
  color: #111111;
  box-shadow: 0 4px 12px rgba(0, 0, 0, 0.22);
}

.np-mode-btn:active {
  transform: scale(0.88);
}

.np-skip-btn,
.np-play-btn {
  border: 0;
  background: transparent;
  color: #ffffff;
  width: 56px;
  height: 56px;
  border-radius: 50%;
  display: flex;
  align-items: center;
  justify-content: center;
}

.np-transport-btn {
  transition:
    transform 220ms var(--spring-pop),
    opacity 160ms ease;
}

.np-play-btn:active {
  transform: scale(0.86);
  opacity: 0.88;
}

.np-skip-prev:active {
  transform: translate3d(-3px, 0, 0) scale(0.88);
  opacity: 0.85;
}

.np-skip-next:active {
  transform: translate3d(3px, 0, 0) scale(0.88);
  opacity: 0.85;
}

.np-play-swap-enter-active {
  transition: opacity 110ms ease, transform 200ms var(--spring-pop);
}
.np-play-swap-leave-active {
  transition: opacity 75ms ease, transform 75ms ease;
}
.np-play-swap-enter-from,
.np-play-swap-leave-to {
  opacity: 0;
  transform: scale(0.72);
}

.is-heart-pop {
  animation: np-heart-btn-pop 380ms var(--spring-pop);
}

@keyframes np-heart-btn-pop {
  0% {
    transform: scale(0.76);
  }
  48% {
    transform: scale(1.28);
  }
  76% {
    transform: scale(0.95);
  }
  100% {
    transform: scale(1.08);
  }
}

.np-footer-bar {
  display: flex;
  align-items: center;
  justify-content: space-around;
  min-height: 40px;
  padding-top: 0;
}

.np-tool-btn {
  width: 46px;
  height: 38px;
  border-radius: 12px;
  border: 0;
  background: transparent;
  color: rgba(255, 255, 255, 0.68);
  display: flex;
  align-items: center;
  justify-content: center;
  transition:
    background-color 220ms ease,
    color 220ms ease,
    transform 200ms var(--spring-bounce);
}

.np-tool-btn.is-on {
  background: rgba(255, 255, 255, 0.92);
  color: #111111;
  box-shadow: 0 4px 12px rgba(0, 0, 0, 0.22);
}

.np-queue-row {
  -webkit-touch-callout: none;
  -webkit-user-select: none;
  user-select: none;
}

.np-drag-handle {
  touch-action: none;
  -webkit-touch-callout: none;
  -webkit-user-select: none;
  user-select: none;
  cursor: grab;
}

.np-drag-handle:active {
  cursor: grabbing;
}

.np-queue-row.is-dragging {
  box-shadow: 0 14px 32px rgba(0, 0, 0, 0.42);
  outline: 1px solid rgba(255, 255, 255, 0.28);
}

.is-queue-committing .np-queue-row {
  transition: none !important;
}

/* ==================== IMMERSIVE FULLSCREEN COVER (Apple-Music-style) ==================== */
/* Slot rect is the full viewport; let it overflow the stage host upward
   under the handle / safe area (overlay itself clips). */
.np-content.is-immersive .np-stage-host {
  overflow: visible;
}

.np-content.is-immersive .np-shared-artwork {
  border-radius: 0;
  box-shadow: none;
}

/* Paused: fullscreen card shrinks (0.84) with rounded corners over the
   fluid palette background, like the square mode's paused depth. */
.np-content.is-immersive .np-shared-artwork.is-paused-depth {
  border-radius: 28px;
  box-shadow: 0 24px 58px rgba(0, 0, 0, 0.48), 0 8px 20px rgba(0, 0, 0, 0.28);
}

/* Cover-corner badges would sit under the footer in immersive mode;
   the same purchase/Atmos/spec badges already show in the meta row. */
.np-content.is-immersive .np-cover-badges {
  display: none;
}

.np-immersive-scrim {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  /* v2.8.2:控制區塊上移，漸層跟著拉高，封面與控制區銜接不留空白 */
  height: 78%;
  z-index: 25;
  background: linear-gradient(
    180deg,
    rgba(8, 8, 12, 0) 0%,
    rgba(8, 8, 12, 0.04) 18%,
    rgba(8, 8, 12, 0.1) 32%,
    rgba(8, 8, 12, 0.2) 46%,
    rgba(8, 8, 12, 0.36) 60%,
    rgba(8, 8, 12, 0.56) 74%,
    rgba(8, 8, 12, 0.78) 88%,
    rgba(8, 8, 12, 0.94) 100%
  );
  /* 純漸層融合：backdrop-blur＋mask 會在臉部留水平硬邊接縫，禁用。 */
  animation: np-scrim-in 320ms ease-out;
}

@keyframes np-scrim-in {
  from { opacity: 0; }
  to { opacity: 1; }
}

.np-cover-style-toggle {
  position: absolute;
  top: 50%;
  right: 22px;
  transform: translateY(-50%);
  z-index: 30;
  width: 34px;
  height: 34px;
  border-radius: 50%;
  display: flex;
  align-items: center;
  justify-content: center;
  color: #ffffff;
}

/* Meta block sits on the scrim just above the scrubber. The pane itself
   must not block the controls beneath it, so only its interactive
   children take touches; cover gestures land on artwork / scrim. */
.np-content.is-immersive .np-pane-cover.is-active {
  z-index: 26;
  pointer-events: none;
}

.np-content.is-immersive .np-pane-cover .np-meta-row,
.np-content.is-immersive .np-pane-cover .np-cover-lyrics,
.np-content.is-immersive .np-pane-cover [data-nowplaying-network-pill] {
  pointer-events: auto;
}

.np-content.is-immersive .np-cover-stage {
  justify-content: flex-end;
  gap: 10px;
  padding: 8px 28px calc(var(--safe-bottom) + 238px);
}

.np-content.is-immersive .np-artwork-wrap {
  display: none;
}

/* The realtime single-line lyric under the transport replaces the
   two-line cover preview in immersive mode (no duplicated line). */
.np-content.is-immersive .np-cover-lyrics {
  display: none;
}

.np-live-lyric {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 100%;
  height: 26px;
  margin: 0 0 2px;
  padding: 0 8px;
  background: transparent;
  border: 0;
  overflow: hidden;
}

.np-live-lyric:disabled {
  cursor: default;
}

.np-live-lyric-text {
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 15px;
  font-weight: 600;
  line-height: 1.35;
  text-align: center;
}

.np-live-lyric-text .is-sung,
.np-live-lyric-text.is-sung {
  color: rgba(255, 255, 255, 0.96);
}

.np-live-lyric-text .is-upcoming {
  color: rgba(255, 255, 255, 0.42);
}

.np-live-lyric-text span {
  transition: color 180ms ease;
}

.np-content.is-immersive .np-meta-row {
  position: relative;
  z-index: 30;
  margin-top: 2px;
  text-shadow: 0 1px 12px rgba(0, 0, 0, 0.45);
}

.np-content.is-immersive .np-controls {
  text-shadow: 0 1px 10px rgba(0, 0, 0, 0.4);
  /* v2.8.1:底部圖標貼近底緣，進度/控制列因歌詞區加高而整體上移 */
  padding-bottom: calc(var(--safe-bottom) + 14px);
}

/* 沉浸版面微調：歌詞區加高吸收移除的音量列空間、上邊距收緊使歌詞
   上移貼近控制列，下邊距放大留呼吸空間；淨效果進度／時間／規格／
   播放控制整體下移一點，歌詞框上移一點。 */
.np-content.is-immersive .np-live-lyric {
  margin: clamp(0px, 0.4dvh, 4px) 0 clamp(24px, 3.6dvh, 34px);
  min-height: clamp(94px, 15dvh, 142px);
  justify-content: center;
  align-items: center;
  text-align: center;
  gap: 4px;
}
.np-content.is-immersive .np-live-lyric-text {
  font-size: 19px;
  line-height: 1.45;
  white-space: normal;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
}

.np-mini-cover-img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  border-radius: 9px;
  display: block;
}

/* Apple 直屏比例：上一首／播放／下一首大按鈕置中、間距寬；
   進度列中央規格小標籤只顯示規格（如 ALAC 24 Bit 48 kHz）。 */
.np-content.is-immersive .np-transport {
  justify-content: center;
  gap: clamp(18px, 6vw, 36px);
}
.np-footer-bar {
  padding-left: 16px;
  padding-right: 16px;
}
.np-footer-bar .np-tool-btn svg {
  width: 28px;
  height: 28px;
}
.np-content.is-immersive .np-play-btn {
  width: 64px;
  height: 64px;
}
.np-content.is-immersive .np-skip-btn {
  width: 56px;
  height: 56px;
}
.np-spec-pill {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 3px 9px;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.14);
  color: rgba(255, 255, 255, 0.92);
  font-size: 10.5px;
  font-weight: 600;
  line-height: 1.2;
  white-space: nowrap;
  pointer-events: none;
  user-select: none;
}

/* ==================== TABLET LANDSCAPE APPLE MUSIC DUAL-COLUMN STAGE ==================== */
.np-tablet-split {
  position: relative;
  z-index: 1;
  display: flex;
  flex-direction: column;
  height: 100%;
  padding-top: calc(var(--safe-top) + 6px);
  padding-left: var(--safe-left);
  padding-right: var(--safe-right);
}

.np-tablet-body {
  flex: 1;
  min-height: 0;
  display: flex;
  align-items: stretch;
  justify-content: center;
  gap: 32px;
  padding: 8px 36px calc(var(--safe-bottom) + 22px);
  max-width: 1280px;
  width: 100%;
  margin: 0 auto;
}

.np-tablet-left {
  width: 42%;
  max-width: 410px;
  min-width: 290px;
  display: flex;
  flex-direction: column;
  justify-content: center;
  gap: 12px;
  flex-shrink: 0;
}

.np-tablet-art-shell {
  width: min(100%, 40vh);
  margin: 0 auto;
  cursor: pointer;
}

.np-tablet-art-box {
  position: relative;
  width: 100%;
  padding-top: 100%;
  border-radius: 22px;
  overflow: hidden;
  background: rgba(255, 255, 255, 0.08);
  box-shadow: 0 22px 54px rgba(0, 0, 0, 0.44), 0 6px 16px rgba(0, 0, 0, 0.26);
}

.np-tablet-poster { transition: opacity 0.35s ease; }
.np-tablet-poster.is-video-ready { opacity: 0; }
.np-tablet-right {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  border-radius: 26px;
  /* 平板分欄右欄改深色毛玻璃：背景只剩封面主色漸層，
     不再透出整張封面與左欄重複。 */
  background: rgba(16, 16, 22, 0.52);
  border: 0.5px solid rgba(255, 255, 255, 0.12);
  backdrop-filter: blur(24px) saturate(1.4);
  -webkit-backdrop-filter: blur(24px) saturate(1.4);
}

/* ==================== v2.5 IMMERSIVE CHROME / BACKDROP / DUO ==================== */
/* Blurred cover colours bleed across the landscape screen (Duo). */

/* Corner chrome auto-hide: fade + slide, taps pass through while hidden
   (the cover tap that reveals them lands on the artwork). */
.np-handle-area,
.np-cover-style-toggle {
  transition:
    opacity 320ms ease,
    transform 320ms var(--spring-ease);
}
.np-handle-area.is-chrome-hidden,
.np-cover-style-toggle.is-chrome-hidden {
  opacity: 0;
  pointer-events: none;
  transform: translate3d(0, -10px, 0);
}
.np-cover-style-toggle.is-chrome-hidden {
  transform: translate3d(10px, calc(-50% - 10px), 0);
}
/* Immersive cover: the top area is a transparent tap/drag zone only —
   no return bar, no pill (drag-down on cover dismisses). */
.np-handle-area.is-immersive-cover {
  height: 20px;
}

/* Motion backdrop ready: static artwork + fluid layers step aside so
   the behind-WebView video is the fullscreen picture; the scrim
   becomes a pure gradient (no backdrop blur over sharp video). */
.np-content.is-motion-backdrop .np-shared-artwork {
  background: transparent;
  box-shadow: none;
}
.np-content.is-motion-backdrop .np-shared-artwork .art-layer {
  opacity: 0;
}
.np-content.is-motion-backdrop .np-immersive-scrim {
  -webkit-backdrop-filter: none;
  backdrop-filter: none;
  -webkit-mask-image: none;
  mask-image: none;
  background: linear-gradient(
    180deg,
    rgba(8, 8, 12, 0) 0%,
    rgba(8, 8, 12, 0.05) 22%,
    rgba(8, 8, 12, 0.14) 40%,
    rgba(8, 8, 12, 0.3) 58%,
    rgba(8, 8, 12, 0.52) 76%,
    rgba(8, 8, 12, 0.76) 90%,
    rgba(8, 8, 12, 0.92) 100%
  );
}
/* 長按封面診斷 sheet：下半部卡片，可捲動，封面主體仍看得到。
   sheet 在 stage host 內，控制區（.np-controls，z-index 25）是
   stage host 的兄弟節點——不抬高 stage host，進度／播放按鈕會
   直接蓋在診斷列上重疊。診斷開啟時整層抬到控制區之上。 */
.np-stage-host:has(.np-motion-diag-sheet) {
  z-index: 40;
}
.np-motion-diag-sheet {
  display: flex;
  flex-direction: column;
  position: absolute;
  left: 12px;
  right: 12px;
  /* 1.0.22 診斷面板上移不壓話筒：下緣抬到歌名列（相機／話筒／三點）
     與控制區之上，話筒與人聲滑桿永遠露在面板下方可操作。 */
  /* 1.0.29 診斷完整顯示在封面裡：固定高度區間＋上下滑動，
     不再用 bottom:448px 推算（矮舞台 max-height 變負值壓成黑線） */
  top: calc(var(--safe-top, 0px) + 64px);
  bottom: auto;
  z-index: 60;
  height: min(56dvh, 520px);
  min-height: 240px;
  max-height: calc(100% - var(--safe-top, 0px) - 180px);
  overflow-y: auto;
  overscroll-behavior: contain;
  touch-action: pan-y;
  -webkit-overflow-scrolling: touch;
  border-radius: 20px;
  background: var(--bg-card, rgba(24, 24, 28, 0.96));
  border: 1px solid var(--hairline, rgba(255, 255, 255, 0.12));
  box-shadow: 0 18px 48px rgba(0, 0, 0, 0.45);
  color: var(--text-primary);
}
/* 頂列整條 sticky 實底：捲動時診斷標題／重新偵測從底下通過，
   不再與關閉按鈕、舊標籤文字重疊。 */
.np-motion-diag-head {
  position: sticky;
  top: 0;
  z-index: 2;
  flex: none;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 10px 12px 8px 16px;
  background: var(--bg-card, rgba(24, 24, 28, 0.96));
  border-radius: 20px 20px 0 0;
}
.np-motion-diag-head .np-static-cover-diag {
  padding: 0;
  min-width: 0;
}
.np-motion-diag-close {
  flex: none;
  height: 32px;
  padding: 0 14px;
  border: 0;
  border-radius: 999px;
  background: var(--bg-subtle, rgba(255, 255, 255, 0.1));
  color: var(--text-primary);
  font-size: 12.5px;
  font-weight: 600;
}

/* Paused: the slot shrink transform moves the anchor rect, so the
   native video card shrinks with it over the dark window backdrop. */

/* Live lyric: cover-adaptive ink + pronunciation/translation sub-lines. */
.np-live-lyric {
  flex-direction: column;
  height: auto;
  min-height: 26px;
  gap: 1px;
}
.np-live-lyric-text .is-sung,
.np-live-lyric-text.is-sung {
  color: var(--np-lyric-highlight, rgba(255, 255, 255, 0.96));
}
.np-live-lyric-text .is-upcoming {
  color: var(--np-lyric-upcoming, rgba(255, 255, 255, 0.42));
}
.np-live-lyric-sub {
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  text-align: center;
  font-size: 13.5px;
  font-weight: 500;
  line-height: 1.3;
  color: var(--np-lyric-sub, rgba(255, 255, 255, 0.62));
}
/* 歌名區預留：跟著進度列位置走，不與控制列重疊。 */
.np-content.is-immersive .np-cover-stage {
  /* 與底部歌詞區同步：歌名／歌手緊貼進度列上方，間距不變。 */
  padding-bottom: calc(var(--safe-bottom) + 212px + clamp(94px, 15dvh, 142px));
}

.np-content.is-hud-hidden .np-pane-cover .np-meta-row {
  opacity: 0;
  pointer-events: none;
  transition: opacity 320ms ease;
}

/* ==================== v2.8.1 沉浸封面上移 + 底部漸層融入 ==================== */
/* 直式封面定版：全寬 3:4 貼頂（靜幀墊在影片下同尺寸，就緒才露
   影片、不黑屏）；方形靜幀在框內完整顯示、不裁主體。 */
.np-content.is-immersive .np-shared-artwork .art-layer {
  top: 0;
  bottom: auto;
  height: min(calc(100vw * 4 / 3), 100%);
  object-fit: contain;
  object-position: center top;
}
/* 靜態墊底與影片之間的退場／退回都走淡入淡出，不硬切、不閃空白 */
.np-content.is-immersive .np-shared-artwork .art-layer {
  transition: opacity 240ms ease;
}
/* 封面/影片底部漸層融入背景主色（流光層在下，漸層壓暗銜接） */
.np-content.is-immersive .np-shared-artwork::after {
  content: '';
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  height: 46%;
  z-index: 2;
  pointer-events: none;
  background: linear-gradient(
    180deg,
    rgba(8, 8, 12, 0) 0%,
    rgba(8, 8, 12, 0.28) 55%,
    rgba(8, 8, 12, 0.72) 100%
  );
}
/* 切歌詞模式：mini 封面縮小轉場平滑，背景主色由流光雙層交叉淡入 */
.np-mini-cover-img {
  transition:
    transform 380ms var(--spring-ease),
    opacity 260ms ease;
}
.np-mini-header:not(.is-visible) .np-mini-cover-img {
  transform: scale(0.72);
  opacity: 0;
}
.np-content {
  transition: background-color 600ms ease;
}

/* ===== v2.8.4 Craft 參數＋整體設計協調（學參數獨立實作） =====
   封面控制重疊融合 150px、主色漸層 alpha 0.94/0.45/0.18/0.08、
   控制區約佔屏高 34.5%、sheet 圓角 16px。守既定規則：徽章緊跟
   歌名、規格一處格式在前、無音量滑桿、無頂部小橫條、歌詞居中
   加大主色、封面完整不裁、進度條加粗、橫屏無時間。 */
.np-overlay {
  border-radius: 16px 16px 0 0;
  --np-vibrant-alpha-1: 0.94;
  --np-vibrant-alpha-2: 0.45;
  --np-vibrant-alpha-3: 0.18;
  --np-vibrant-alpha-4: 0.08;
  --np-cover-control-overlap: 150px;
  --np-controls-height-percent: 34.5%;
}
.np-static-poster {
  position: absolute;
  inset: 0;
  z-index: 0;
  overflow: hidden;
  pointer-events: none;
  opacity: 1;
  transition: opacity 320ms ease;
}
.np-static-poster.is-video-ready {
  opacity: 0;
}
.np-static-poster-placeholder {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: flex-start;
  justify-content: center;
  padding-top: 22vh;
  color: rgba(255, 255, 255, 0.35);
  background: linear-gradient(180deg, #3b2d5c 0%, #241a3d 45%, #120d22 100%);
}
.np-static-cover-diag {
  padding: 10px 14px 0;
  font-size: 12px;
  color: var(--text-secondary);
}
.np-static-poster-art {
  position: absolute;
  top: 0;
  left: 0;
  width: 100%;
  height: min(calc(100vw * 4 / 3), 100%);
  object-fit: contain;
  object-position: center top;
}
/* 方形影片版：靜幀與影片同為全寬方形置中同框，
   不再直式靜幀壓方形影片造成臉部水平硬邊。 */
.np-static-poster.is-square-variant .np-static-poster-art {
  top: 50%;
  height: 100vw;
  transform: translateY(-50%);
  object-position: center center;
}
/* 沉浸 scrim 四階漸層：頂部近乎透明露出封面，底部深至 0.94
   承托歌名與控制，150px 重疊區完成融合不留硬邊。 */
.np-content.is-motion-backdrop .np-immersive-scrim {
  background: linear-gradient(
    180deg,
    rgba(8, 8, 12, 0) 0%,
    rgba(8, 8, 12, 0.05) 22%,
    rgba(8, 8, 12, 0.14) 40%,
    rgba(8, 8, 12, 0.3) 58%,
    rgba(8, 8, 12, 0.52) 76%,
    rgba(8, 8, 12, 0.76) 90%,
    rgba(8, 8, 12, 0.94) 100%
  );
}
/* 控制區佔屏高約 34.5%：歌名／進度／播放控制成組落在下三分之一，
   與封面 150px 重疊融合，間距呼吸感一致。 */
.np-content.is-immersive .np-pane-cover.is-active {
  min-height: var(--np-controls-height-percent);
}
</style>

<style>
.np-capsule {
  height: 20px;
  padding: 0 8px;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.18);
  color: rgba(255, 255, 255, 0.95);
  font-size: 10px;
  font-weight: 600;
  line-height: 1;
  border: 0;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  white-space: nowrap;
}
/* 1.0.26 規格＋跳轉副歌同款漸變玻璃色：中性半透明漸變玻璃，
   取消黃色/金色（無金底、金邊、金字）；backdrop 透出封面色，
   本身不呈黃/金。上面規格不顯示，只留下方進度列這一處。 */
.np-capsule--gradient-glass {
  background: linear-gradient(135deg, rgba(255, 255, 255, 0.30), rgba(214, 224, 238, 0.13) 52%, rgba(126, 140, 166, 0.22));
  backdrop-filter: blur(16px) saturate(1.35);
  -webkit-backdrop-filter: blur(16px) saturate(1.35);
  color: #ffffff;
  border: 1px solid rgba(255, 255, 255, 0.34);
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.42), 0 4px 16px rgba(10, 14, 24, 0.22);
  font-weight: 500;
  text-shadow: 0 1px 2px rgba(0, 0, 0, 0.35);
}
/* 1.0.17 K歌話筒圓鈕＋垂直人聲滑桿 */
.np-karaoke-mic-wrap { position: relative; display: inline-flex; flex: none; }
.np-karaoke-mic-btn {
  width: 26px; height: 26px; border-radius: 999px; border: 0;
  background: rgba(255, 255, 255, 0.18); color: #fff;
  display: inline-flex; align-items: center; justify-content: center;
}
.np-karaoke-mic-btn.is-on { background: linear-gradient(135deg, #e9c46a, #d4af37 55%, #b8912f); border: 1px solid #d4af37; }
/* 1.0.18 相機/話筒/三點同大小縮小一點（38px -> 34px） */
.np-meta-circle-btn { width: 34px; height: 34px; flex: none; }
.np-meta-circle-btn.is-on { background: rgba(217, 164, 65, 0.28); border: 1.5px solid #d9a441; }
/* 1.0.21 話筒膠囊向上展開（覆在封面右下），不再向下壓進度條/控制列 */
.np-karaoke-slider-pop--down { bottom: calc(100% + 10px); top: auto; z-index: 70; }
.np-karaoke-slider-pop {
  position: absolute; bottom: calc(100% + 10px); left: 50%; transform: translateX(-50%);
  z-index: 60; display: flex; flex-direction: column; align-items: center; gap: 4px;
  width: 54px; padding: 10px 6px; border-radius: 999px;
  background: rgba(20, 20, 26, 0.55); backdrop-filter: blur(18px) saturate(1.5);
  border: 0.5px solid rgba(255, 255, 255, 0.22);
  box-shadow: 0 14px 36px rgba(0, 0, 0, 0.38);
}
.np-karaoke-slider-label { font-size: 10px; color: rgba(255,255,255,0.85); }
.np-karaoke-slider-val { font-size: 10px; color: #f7dc8f; }
.np-karaoke-vslider {
  writing-mode: vertical-lr; direction: rtl;
  /* 1.0.23 拖動命中區加大＋touch-action none，手指拖動不被
     頁面捲動/下拉手勢吃掉 */
  width: 40px; height: 96px; accent-color: #d4af37;
  touch-action: none; cursor: pointer;
}
.np-karaoke-slider-pop { touch-action: none; width: 60px; }
.np-lyric-menu { display:flex; flex-direction:column; gap:10px; margin:0 16px 12px; padding:14px 16px; border-radius:18px; background:rgba(20,20,26,.72); backdrop-filter:blur(18px); color:#fff; font-size:13px; }
.np-lyric-menu label { display:flex; align-items:center; justify-content:space-between; gap:12px; }
.np-lyric-menu select { background:rgba(255,255,255,.14); color:#fff; border:0; border-radius:8px; padding:4px 8px; }
.np-live-lyric-neighbor {
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  text-align: center;
  font-size: 14px;
  font-weight: 500;
  line-height: 1.35;
  color: rgba(255, 255, 255, 0.45);
}
</style>

<style>
/* 徽章完整可見：不被封面/scrim 壓住半遮（真機截圖修正） */
.np-meta-row .title-badge-row > :not(.title-badge-row__title) {
  position: relative;
  z-index: 2;
  overflow: visible;
}
</style>

<style>
/* 滿屏歌詞沉浸式：HUD 自動隱藏，點按喚出（既有 tap-blank 邏輯） */
.np-mini-header.is-hud-hidden {
  opacity: 0;
  pointer-events: none;
  transition: opacity 260ms ease;
}
/* 沉浸控制區實際高度（頻譜+進度+時間規格+播放+即時歌詞+底部列）
   遠高於舊預留 238px，歌名因此壓到時間/規格。預留改跟控制區
   同步：基礎 348px＋頻譜 reserve，歌名歌手完整在進度條上方。 */
.np-content.is-immersive .np-cover-stage {
  padding-bottom: calc(var(--safe-bottom) + 348px);
}
.np-content.is-immersive.has-spectrum .np-cover-stage {
  padding-bottom: calc(var(--safe-bottom) + 348px + var(--np-spectrum-reserve, 0px));
}
/* 即時歌詞三行適中，不再佔 142px 擠壓控制區 */
.np-content.is-immersive .np-live-lyric {
  min-height: clamp(64px, 10dvh, 88px);
  margin-bottom: clamp(10px, 1.8dvh, 18px);
}
/* 沉浸封面下緣無硬邊：靜幀底邊漸層淡出＋scrim 常駐漸層融合，
   無論影片是否就緒都不留水平接縫。 */
.np-static-poster-art {
  -webkit-mask-image: linear-gradient(180deg, #000 72%, transparent 100%);
  mask-image: linear-gradient(180deg, #000 72%, transparent 100%);
}
.np-content.is-immersive .np-immersive-scrim {
  background: linear-gradient(
    180deg,
    rgba(8, 8, 12, 0) 0%,
    rgba(8, 8, 12, 0.05) 22%,
    rgba(8, 8, 12, 0.14) 40%,
    rgba(8, 8, 12, 0.3) 58%,
    rgba(8, 8, 12, 0.52) 76%,
    rgba(8, 8, 12, 0.76) 90%,
    rgba(8, 8, 12, 0.94) 100%
  );
}
</style>

<style>
/* 方形影片版沉浸：槽位靜幀與原生方形影片同框置中 */
.np-content.is-immersive.is-motion-backdrop-square .np-shared-artwork .art-layer {
  top: 50%;
  height: 100vw;
  transform: translateY(-50%);
  object-position: center center;
}
</style>

<style>
/* ===== 1.0.5 各介面各自佈局（不共用錯誤預留）=====
   根因：控制區 absolute 貼底＋各 pane 用猜測 padding-bottom 預留
   （210/238/348px＋頻譜），控制區實際高度一變（長歌名、頻譜、
   即時歌詞）就重疊或留空白帶。改法：直屏控制區入流（flex-none），
   舞台 flex:1 拿剩餘高度，各 pane 只在舞台內排版，高度由佈局
   本身保證不重疊；HUD 隱藏時控制區改 absolute 退出流，舞台
   擴滿全屏（滿屏歌詞填滿）。橫屏/專輯頁走各自元件，不受影響。 */
.np-content .np-controls {
  position: relative;
  flex: 0 0 auto;
}
.np-content .np-controls.is-immersive-hidden {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
}
/* 沉浸：歌名/歌手在舞台底部、緊貼控制區上方，零猜測預留 */
.np-content.is-immersive .np-cover-stage,
.np-content.is-immersive.has-spectrum .np-cover-stage {
  padding-bottom: 6px;
  justify-content: flex-end;
}
.np-content.is-immersive .np-meta-row {
  margin-top: 0;
}
/* 沉浸封面下緣長漸層融合，消除封面與控制區之間的空白帶硬邊 */
.np-static-poster-art {
  -webkit-mask-image: linear-gradient(180deg, #000 58%, transparent 100%);
  mask-image: linear-gradient(180deg, #000 58%, transparent 100%);
}
/* 方形：封面框 flex 拿剩餘高度居中，歌詞/歌名在流內依序排，
   封面量測框永遠在歌詞上方，不遮擋覆蓋歌詞 */
.np-content:not(.is-immersive) .np-cover-stage,
.np-content:not(.is-immersive).has-spectrum .np-cover-stage {
  padding-bottom: 6px;
  justify-content: flex-start;
}
.np-content:not(.is-immersive) .np-artwork-wrap {
  flex: 1 1 0;
  min-height: 0;
  align-items: center;
  justify-content: center;
}
.np-content:not(.is-immersive) .np-cover-lyrics {
  flex: 0 0 auto;
  position: relative;
  z-index: 7;
}
/* 滿屏歌詞：舞台內填滿，底部零預留（控制區入流已讓位；
   HUD 隱藏時控制區退出流，歌詞擴滿全屏） */
.np-content .np-pane-lyrics,
.np-content.has-spectrum .np-pane-lyrics {
  padding-bottom: 0;
}
.np-content .np-pane-queue,
.np-content.has-spectrum .np-pane-queue {
  padding-bottom: 8px;
}
</style>
<style>
/* 沉浸照 Apple：全寬直式完整顯示（3:4 貼頂 contain 不裁），
   scrim 延伸覆蓋控制區，下半漸層一路融進控制區，無空白帶無硬邊 */
.np-content.is-immersive .np-immersive-scrim {
  height: 160%;
  bottom: -60%;
}
.np-content.is-immersive .np-shared-artwork .art-layer {
  -webkit-mask-image: linear-gradient(180deg, #000 58%, transparent 100%);
  mask-image: linear-gradient(180deg, #000 58%, transparent 100%);
}
</style>
<style>
/* ===== 1.0.5 沉浸獨立佈局（真機截圖修正）=====
   歌名歌手浮在封面中段：meta 列改 absolute 貼舞台底部，
   緊貼控制區上方，不受 flex 預留/量測影響。
   封面下硬邊空白帶：靜幀高度改自然比例（方形=100vw、
   直式 3:4=133vw），mask 淡出對齊圖片實際下緣，
   不再固定 4/3 框 contain 留 letterbox 硬邊。 */
.np-content.is-immersive .np-pane-cover .np-meta-row {
  position: absolute;
  left: 28px;
  right: 28px;
  bottom: 6px;
  margin-top: 0;
}
.np-static-poster-art {
  height: auto;
  max-height: 68dvh;
  object-fit: contain;
  -webkit-mask-image: linear-gradient(180deg, #000 62%, transparent 100%);
  mask-image: linear-gradient(180deg, #000 62%, transparent 100%);
}
.np-static-poster.is-square-variant .np-static-poster-art {
  top: 0;
  height: auto;
  transform: none;
  object-position: center top;
}
</style>

<style>
/* 1.0.5 沉浸封面即時顯示：靜幀墊底層在流體背景之上，
   有封面來源時不渲染藍色流體空白等圖載入。 */
.np-static-poster { z-index: 1; }
</style>

<style>
/* ===== 1.0.7 圖層根治（照 Apple code 結構，獨立實作）=====
   EditorialVideo：靜幀 previewFrame 與影片同框同尺寸、單層；
   單容器 sheet：np-overlay 全屏不透明單容器承載全部介面；
   封面延伸全屏：模糊延伸層鋪滿＋下半漸層融進控制。（真機截圖：全部疊在一起透視）=====
   根因三處：
   1) .np-overlay 無不透明底色，背景靠靜幀/fluid/scrim 拼湊；
      1.0.5 有封面時停渲染 fluid，靜幀 mask 淡出＋scrim 160%/-60%
      讓螢幕底部只剩約 0.35 alpha，資料庫清單/迷你播放器/底欄
      全部透出來。修：overlay 預設全屏不透明深底，只有原生影片
      backdrop 就緒（影片在 WebView 之後）才透明。
   2) 封面兩層錯位硬邊：靜幀墊底層與環形槽位 art-layer 同時
      渲染同一封面、幾何不同。修：沉浸有靜幀時槽位圖退場，
      只留一層（Apple EditorialVideo 靜幀/影片同框單層模型）。
   3) 即時歌詞棕色色塊：fluid 邊緣＋弱 scrim 形成硬邊色塊。
      修：scrim 回到貼底 82% 高、底部 alpha 0.97 長漸層，
      控制/歌詞區融進不透明底，無色塊無硬邊。 */
.np-overlay {
  background: #0d0d10;
  isolation: isolate;
}
.np-overlay.is-motion-backdrop {
  background: transparent;
}
.np-content.is-immersive .np-immersive-scrim {
  height: 82%;
  bottom: 0;
  background: linear-gradient(
    180deg,
    rgba(8, 8, 12, 0) 0%,
    rgba(8, 8, 12, 0.06) 24%,
    rgba(8, 8, 12, 0.18) 42%,
    rgba(8, 8, 12, 0.38) 60%,
    rgba(8, 8, 12, 0.66) 78%,
    rgba(8, 8, 12, 0.88) 90%,
    rgba(8, 8, 12, 0.97) 100%
  );
}
.np-content.is-immersive.has-static-poster .np-shared-artwork {
  background: transparent;
  box-shadow: none;
}
.np-content.is-immersive.has-static-poster .np-shared-artwork .art-layer {
  opacity: 0;
}
.np-content.is-immersive.has-static-poster .np-shared-artwork::after {
  display: none;
}
.np-static-poster {
  background: linear-gradient(180deg, #141017 0%, #0d0d10 62%, #0d0d10 100%);
}
.np-controls,
.np-live-lyric {
  background: transparent;
}
</style>

<style>
/* 1.0.7 封面延伸整個畫面：模糊延伸層全屏鋪滿，銳利封面
   mask 淡出融進延伸，控制區 scrim 再壓暗融合 */
.np-static-poster-ext {
  position: absolute;
  inset: -12%;
  width: 124%;
  height: 124%;
  object-fit: cover;
  object-position: center;
  filter: blur(56px) saturate(150%) brightness(0.72);
  transform: scale(1.08);
}
.np-static-poster-art {
  z-index: 1;
}
</style>
<style>
/* 1.0.7 即時歌詞下移一點：貼近底部圖標列上方，適中不擠底欄 */
.np-content.is-immersive .np-live-lyric {
  margin-top: 8px;
  margin-bottom: clamp(4px, 1dvh, 8px);
}
</style>

<style>
/* ===== 1.0.7 去陰影帶＋整體下移（照 Apple code，獨立實作）=====
   根因：scrim 只到舞台底部、底部 alpha 0.97，在控制區上緣
   硬切成黑色長帶（歌名歌手區陰影）。Apple legibility gradient
   是全屏連續漸層。修：scrim 延伸覆蓋控制區到螢幕底部，
   alpha 平滑遞增無硬邊，封面延伸層自然融合。
   歌名歌手下移到進度條位置：頻譜壓矮、控制區間距收緊，
   舞台變高，meta/進度/控制/歌詞整體下移。 */
.np-content.is-immersive .np-immersive-scrim {
  height: calc(100% + 480px);
  bottom: -480px;
  background: linear-gradient(
    180deg,
    rgba(8, 8, 12, 0) 0%,
    rgba(8, 8, 12, 0.04) 34%,
    rgba(8, 8, 12, 0.14) 48%,
    rgba(8, 8, 12, 0.28) 60%,
    rgba(8, 8, 12, 0.44) 72%,
    rgba(8, 8, 12, 0.6) 84%,
    rgba(8, 8, 12, 0.74) 100%
  );
}
.np-content.is-immersive .np-pane-cover .np-meta-row {
  bottom: 2px;
}
.np-content.is-immersive .np-controls {
  padding-top: 2px;
}
.np-content.is-immersive .spectrum-bars {
  height: 26px !important;
  margin-bottom: 6px;
}
.np-content.is-immersive .np-transport {
  margin: 8px 0 2px;
}
.np-content.is-immersive .np-live-lyric {
  min-height: clamp(56px, 8.5dvh, 76px);
  margin-top: 14px;
  margin-bottom: 2px;
}
.np-content.is-immersive .np-footer-bar {
  min-height: 36px;
}
</style>

<style>
/* ===== 1.0.8 方形封面＋播放/暫停無縫（照 Apple/Duo 結構，獨立實作）=====
   方形封面置中、上移一點點；歌詞在封面下方流內保留 2–3 行完整可見，
   封面量測框不覆蓋歌詞；靜幀與動態影片同框同尺寸同位置
   （absolute inset:0＋contain 置中），播放/暫停不縮放、不改圓角。 */
.np-content:not(.is-immersive) .np-cover-stage {
  gap: 10px;
}
.np-content:not(.is-immersive) .np-artwork-wrap {
  align-items: center;
  justify-content: center;
  /* 上移一點點：底部多留白，封面視覺中心略高於舞台中心 */
  padding-bottom: clamp(12px, 3dvh, 28px);
  box-sizing: border-box;
}
.np-content:not(.is-immersive) .np-artwork-slot {
  width: min(100%, calc(100vw - 56px), 520px);
  height: auto;
  aspect-ratio: 1;
  margin-inline: auto;
}
.np-content:not(.is-immersive) .np-cover-lyrics {
  flex: 0 0 auto;
  /* 2–3 行完整可見：主行最多 2 行＋副行 1 行，不被封面覆蓋 */
  min-height: clamp(64px, 9dvh, 84px);
  overflow: visible;
}
.np-content:not(.is-immersive) .np-cover-lyrics-line {
  white-space: normal;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}
.np-content:not(.is-immersive) .np-shared-artwork img.art-layer,
.np-content:not(.is-immersive) .np-shared-artwork .motion-cover-anchor,
.np-content:not(.is-immersive) .np-shared-artwork .motion-cover-video {
  position: absolute;
  inset: 0;
  left: 0;
  right: 0;
  width: 100%;
  height: 100%;
  max-width: 100%;
  transform: none;
  object-fit: contain;
  object-position: center center;
}
.np-content.is-immersive .np-shared-artwork.is-paused-depth {
  /* 暫停只改陰影深度，框體尺寸/位置/圓角不變 */
  border-radius: 0;
}
</style>

<style>
/* ===== 1.0.9 方形歌詞不被封面壓住 =====
   根因：方形量測框只按寬度算邊長，舞台高度不足時框比容器高，
   絕對定位的環形封面溢出容器下緣，壓住流內的即時歌詞。
   修：封面容器宣告 container-type:size，量測框邊長同時受
   容器寬與高限制（min(100cqw,100cqh)），封面永遠完整落在
   歌詞上方的容器內；歌詞保留完整行高並在封面層之上。 */
.np-content:not(.is-immersive) .np-artwork-wrap {
  container-type: size;
}
.np-content:not(.is-immersive) .np-artwork-slot {
  width: min(100cqw, 100cqh, 520px);
  height: min(100cqw, 100cqh, 520px);
  max-width: 100%;
  max-height: 100%;
}
.np-content:not(.is-immersive) .np-cover-lyrics {
  position: relative;
  z-index: 8;
  flex: 0 0 auto;
}
</style>

<style>
/* 1.0.9 方形封面置中：舞台左右 padding 對稱、量測框 margin auto、
   容器 flex 置中三重保證，封面水平中心與螢幕中心重合。 */
.np-content:not(.is-immersive) .np-cover-stage {
  padding-left: 28px;
  padding-right: 28px;
}
.np-content:not(.is-immersive) .np-artwork-wrap {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 100%;
}
.np-content:not(.is-immersive) .np-artwork-slot {
  margin-left: auto;
  margin-right: auto;
  flex: none;
}
</style>

<style>
/* ===== 1.0.12 方形歌詞不被封面壓半行＋滿屏歌詞填滿 =====
   方形：封面舞台與歌詞預覽間距加大，歌詞列所在 pane 層級高於
   環形封面槽位（陰影不再壓住第一行上半），封面陰影收斂向下擴散。
   滿屏歌詞：控制區與頂部把手改浮層疊在歌詞上，歌詞 pane 取消
   頂部 80px 預留、canvas 填滿整個舞台高度（HUD 顯示時也不再
   只剩半屏）；控制區底部漸層承托，歌詞在漸層下繼續填滿。 */
.np-content:not(.is-immersive) .np-cover-stage {
  gap: 14px;
}
.np-content:not(.is-immersive) .np-pane-cover.is-active {
  z-index: 25;
}
.np-content:not(.is-immersive) .np-shared-artwork img.art-layer {
  box-shadow: 0 10px 24px rgba(0, 0, 0, 0.38), 0 3px 8px rgba(0, 0, 0, 0.22);
}
.np-content.is-lyrics-mode .np-handle-area {
  position: absolute;
  top: calc(var(--safe-top) + 6px);
  left: 0;
  right: 0;
  z-index: 30;
}
.np-content.is-lyrics-mode .np-stage-host {
  flex: 1 1 auto;
  min-height: 0;
}
.np-content.is-lyrics-mode .np-pane-lyrics {
  padding-top: 0;
  padding-bottom: 0;
}
.np-content.is-lyrics-mode .np-controls {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  z-index: 25;
}
.np-content.is-lyrics-mode .np-mini-header {
  top: calc(var(--safe-top) + 6px);
}
.np-content.is-lyrics-mode .np-controls {
  background: linear-gradient(to bottom, transparent 0, rgba(10, 8, 10, 0.55) 34%, rgba(10, 8, 10, 0.88) 100%);
}
</style>

<style>
/* ===== 1.0.15 方形封面放大居中 =====
   根因：舞台左右 padding 28px＋歌詞預留高＋封面容器底部留白，
   量測框邊長被容器高壓小、視覺置頂。修：左右 padding 收至
   20px、間距收斂、容器不留底部白，封面邊長吃滿容器寬高
   較小者（上限 640px），水平垂直居中，歌詞保留完整行。 */
.np-content:not(.is-immersive) .np-cover-stage {
  padding-left: 20px; padding-right: 20px; gap: 8px;
  justify-content: center;
}
.np-content:not(.is-immersive) .np-artwork-wrap {
  flex: 1 1 0; min-height: 0; width: 100%;
  display: flex; align-items: center; justify-content: center;
  padding-bottom: 0; container-type: size;
}
.np-content:not(.is-immersive) .np-artwork-slot {
  width: min(100cqw, 100cqh, 640px);
  height: min(100cqw, 100cqh, 640px);
  max-width: 100%; max-height: 100%;
  margin-inline: auto; flex: none;
}
.np-content:not(.is-immersive) .np-cover-lyrics {
  min-height: clamp(52px, 7.5dvh, 72px);
}
</style>

<style>
/* ===== 1.0.21 全屏歌詞不壓標題 =====
   根因：1.0.12 為滿屏把歌詞 pane padding-top 歸零，標題列
   （小封面+歌名+歌手+規格+三點）是 absolute 浮層，歌詞直接
   透到標題後面重疊。修：HUD 顯示時 pane 頂部預留標題列高
   （safe-top+92px），歌詞從標題下方開始；HUD 自動隱藏
   （is-lyrics-hud-visible 移除）才滿屏沉浸。標題列加頂部漸層
   承托，歌手改跑馬燈完整顯示、不被規格擠成「陳…」。 */
/* 1.0.26 歌詞下移至標題列下方（標題列高 76px+top 6px，歌詞 118px 起），不與標題重疊 */
.np-content.is-lyrics-mode .np-pane-lyrics {
  /* 1.0.29 歌詞永遠下移到標題下面（HUD 隱藏也不跳回壓標題），
     底部留控制區高，歌詞填滿中段不留大空白 */
  padding-top: calc(var(--safe-top, 0px) + 132px);
  padding-bottom: calc(var(--safe-bottom, 0px) + 196px);
}
.np-content.is-lyrics-mode .np-mini-header {
  /* 1.0.24 標題無背景、與背景融為一體：不加深色漸層帶/圓角，
     只靠文字陰影保可讀；top 不再疊 safe-top（舞台已在安全區內），
     切換歌詞時標題直接貼頂顯示、不被推到畫面中段。 */
  background: transparent;
  border-radius: 0;
  top: 6px;
  text-shadow: 0 1px 10px rgba(0, 0, 0, 0.45);
}
</style>

<style>
/* ===== 1.0.36 版面三項 =====
   1) 模糊從專輯封面底部才開始：方形模式流體模糊背景遮罩到封面
      下緣以下才淡入（封面本體與上方保持清晰、無模糊覆蓋）；
      沉浸模式銳利封面不再中段 mask 淡出，整張封面清晰，模糊
      延伸層只在封面下緣以下可見。
   2) 即時歌詞上移一點點（方形封面歌詞 -6px、沉浸即時歌詞收緊）。
   3) 頂部按鈕上移一點點（安全區下留白歸零、把手列收矮）。 */
.np-content {
  padding-top: calc(var(--safe-top) + 0px);
}
.np-handle-area {
  height: 32px;
}
[data-np-fluid-bg] {
  -webkit-mask-image: linear-gradient(
    180deg,
    transparent 0,
    transparent calc(var(--safe-top, 0px) + 40px + min(calc(100vw - 40px), 56dvh)),
    #000 calc(var(--safe-top, 0px) + 96px + min(calc(100vw - 40px), 56dvh))
  );
  mask-image: linear-gradient(
    180deg,
    transparent 0,
    transparent calc(var(--safe-top, 0px) + 40px + min(calc(100vw - 40px), 56dvh)),
    #000 calc(var(--safe-top, 0px) + 96px + min(calc(100vw - 40px), 56dvh))
  );
}
.np-static-poster-art,
.np-content.is-immersive .np-shared-artwork .art-layer {
  -webkit-mask-image: linear-gradient(180deg, #000 0, #000 100%);
  mask-image: linear-gradient(180deg, #000 0, #000 100%);
}
.np-static-poster-ext {
  -webkit-mask-image: linear-gradient(
    180deg,
    transparent 0,
    transparent min(100vw, 68dvh),
    #000 calc(min(100vw, 68dvh) + 56px)
  );
  mask-image: linear-gradient(
    180deg,
    transparent 0,
    transparent min(100vw, 68dvh),
    #000 calc(min(100vw, 68dvh) + 56px)
  );
}
.np-content:not(.is-immersive) .np-cover-lyrics {
  margin-top: -6px;
}
.np-content.is-immersive .np-live-lyric {
  margin-top: 6px;
}
/* 歌詞頁鋪滿紅圈區：標題列下方到控制區上方，不再上下大片空白
   （原 padding-top safe+132 / bottom safe+196 共預留 328px）。 */
.np-content.is-lyrics-mode .np-pane-lyrics {
  padding-top: calc(var(--safe-top, 0px) + 92px);
  padding-bottom: calc(var(--safe-bottom, 0px) + 164px);
}
</style>
<style>
/* ===== 1.0.37 無縫展開＋全寬鋪滿＋主色漸變＋單封面對齊 =====
   右邊黑邊根因：backdrop 容器寬度以 innerWidth×dpr 計、延伸層
   遮罩只在封面下緣以下、overlay 底色純黑，右緣露出黑邊。
   雙封面錯位根因：靜幀方形貼頂（height:auto）與影片幾何不同
   （tall 全寬 3:4 貼頂／square 全寬置中），就緒淡出時兩張
   封面錯位重疊；延伸層模糊不足露出第二張完整封面。
   修：靜幀與影片同尺寸同位置完全重合（依 variant 對齊），
   延伸層強模糊只作主色延伸，scrim 主色 rgba 柔漸變無接縫。
   封面本體完整顯示不裁切不拉伸（tall 靜幀墊底同框 cover，
   影片就緒後由完整影片覆蓋）。 */
.np-overlay { width: 100vw; max-width: 100vw; }
.np-overlay {
  background:
    linear-gradient(rgba(var(--np-cover-dominant-rgb, 26, 43, 34), 0.42), rgba(var(--np-cover-dominant-rgb, 26, 43, 34), 0.42)),
    #06070a;
}
.np-overlay.is-motion-backdrop { background: transparent; }
.np-static-poster { left: 0; right: 0; width: 100vw; transition: opacity 180ms ease; }
.np-static-poster-ext {
  inset: -16% -20%;
  width: 140%;
  height: 132%;
  object-fit: cover;
  filter: blur(92px) saturate(175%) brightness(0.58);
  transform: scale(1.16);
  -webkit-mask-image: none;
  mask-image: none;
}
/* 靜幀與動態封面同框：tall 全寬 3:4 貼頂 */
.np-static-poster.is-tall-variant .np-static-poster-art {
  top: 0;
  left: 0;
  width: 100vw;
  height: min(calc(100vw * 4 / 3), 100%);
  max-height: none;
  object-fit: cover;
  object-position: center top;
  transform: none;
}
/* square 全寬置中，與原生 aspect-fit 置中完全重合 */
.np-static-poster.is-square-variant .np-static-poster-art {
  top: 50%;
  left: 0;
  width: 100vw;
  height: 100vw;
  max-height: none;
  object-fit: contain;
  object-position: center center;
  transform: translateY(-50%);
}
/* 其他（本地影片/無影片）：全屏 contain 置中，單一封面 */
.np-static-poster:not(.is-tall-variant):not(.is-square-variant) .np-static-poster-art {
  top: 0;
  left: 0;
  width: 100vw;
  height: 100%;
  max-height: none;
  object-fit: contain;
  object-position: center 18%;
  transform: none;
}
.np-content.is-immersive .np-immersive-scrim {
  height: calc(100% + 480px);
  bottom: -480px;
  background:
    linear-gradient(
      180deg,
      rgba(var(--np-cover-dominant-rgb, 26, 43, 34), 0) 0%,
      rgba(var(--np-cover-dominant-rgb, 26, 43, 34), 0.05) 30%,
      rgba(var(--np-cover-dominant-rgb, 26, 43, 34), 0.12) 43%,
      rgba(var(--np-cover-dominant-rgb, 26, 43, 34), 0.24) 55%,
      rgba(var(--np-cover-dominant-rgb, 26, 43, 34), 0.4) 66%,
      rgba(var(--np-cover-dominant-rgb, 26, 43, 34), 0.58) 76%,
      rgba(var(--np-cover-dominant-rgb, 26, 43, 34), 0.76) 85%,
      rgba(var(--np-cover-dominant-rgb, 26, 43, 34), 0.9) 93%,
      rgba(var(--np-cover-dominant-rgb, 26, 43, 34), 0.97) 100%
    ),
    linear-gradient(
      180deg,
      rgba(6, 7, 10, 0) 42%,
      rgba(6, 7, 10, 0.16) 62%,
      rgba(6, 7, 10, 0.34) 78%,
      rgba(6, 7, 10, 0.52) 100%
    );
  animation: none;
}
.np-overlay.is-seamless-transition .np-controls,
.np-overlay.is-seamless-transition .np-pane-cover .np-meta-row,
.np-overlay.is-seamless-transition .np-immersive-scrim,
.np-overlay.is-seamless-transition .np-handle-area {
  opacity: 0;
}
.np-overlay .np-controls,
.np-overlay .np-pane-cover .np-meta-row,
.np-overlay .np-immersive-scrim {
  transition: opacity 300ms ease 60ms;
}
</style>

<style>
/* ===== 1.0.39 沉浸封面框高跟下半部實測高走（下半壓封面根治）=====
   根因：tall 框固定 100vw×4/3、方形框全寬置中、原生 backdrop
   全屏，與下半部（歌名列＋入流控制區）實際高度脫鉤；1.0.36
   拿掉下緣 mask 淡出、1.0.37 靜幀 tall 全寬 cover＋scrim 中段
   變淡後，銳利封面下緣壓到歌名／歌手／頻譜（372×819 重疊
   約 88px）。修：--np-cover-frame-height 由量測的下半部頂緣
   決定（immersiveCoverFrameHeight），靜幀／槽位圖／原生影片
   框底緣一律落在歌名列上方；封面完整不裁，寬度隨框高收窄
   時兩側由模糊延伸與主色漸層承托。只管沉浸封面直屏：方形
   （量測框在歌詞上方）、橫屏（獨立舞台）、歌詞（滿屏 pane）
   各自佈局不套此框。 */
.np-static-poster.is-tall-variant .np-static-poster-art {
  top: 0;
  left: 50%;
  width: auto;
  height: min(calc(100vw * 4 / 3), var(--np-cover-frame-height, 100%));
  aspect-ratio: 3 / 4;
  max-width: 100vw;
  object-fit: cover;
  object-position: center top;
  transform: translateX(-50%);
}
.np-static-poster.is-square-variant .np-static-poster-art {
  top: 0;
  left: 50%;
  width: auto;
  height: min(100vw, var(--np-cover-frame-height, 100vw));
  aspect-ratio: 1;
  max-width: 100vw;
  object-fit: contain;
  object-position: center top;
  transform: translateX(-50%);
}
.np-static-poster:not(.is-tall-variant):not(.is-square-variant) .np-static-poster-art {
  top: 0;
  left: 0;
  width: 100vw;
  height: var(--np-cover-frame-height, 100%);
  max-height: none;
  object-fit: contain;
  object-position: center top;
  transform: none;
}
.np-content.is-immersive .np-shared-artwork .art-layer {
  height: min(calc(100vw * 4 / 3), var(--np-cover-frame-height, 100%));
}
.np-content.is-immersive.is-motion-backdrop-square .np-shared-artwork .art-layer {
  top: 0;
  height: min(100vw, var(--np-cover-frame-height, 100vw));
  transform: none;
}
/* 框底緣淡出：覆在靜幀與原生影片之上、歌名列之下，把封面
   下緣融進主色漸層；高度只佔框底一小段，不遮主體。 */
.np-cover-frame-fade {
  position: absolute;
  left: 0;
  right: 0;
  top: calc(var(--np-cover-frame-height, 62dvh) - 72px);
  height: 84px;
  z-index: 2;
  pointer-events: none;
  background: linear-gradient(
    180deg,
    rgba(var(--np-cover-dominant-rgb, 26, 43, 34), 0) 0%,
    rgba(var(--np-cover-dominant-rgb, 26, 43, 34), 0.42) 62%,
    rgba(var(--np-cover-dominant-rgb, 26, 43, 34), 0.88) 100%
  );
}
</style>

<style>
/* ===== 1.0.40 封面主色全屏融合（專輯／播放同底色）=====
   根因：專輯頁底色是主色→深色漸層，播放頁卻是主色 42% 疊
   近黑＋黑色 scrim，展開時底色跳深、底部近黑、兩側黑邊。
   修：overlay 底、scrim、框底淡出、原生 backdrop 漸層全部
   改吃 coverFusionColors 同一組 base/deep（JS 注入 CSS 變數），
   壓深只用同色系 deep、不再疊黑；scrim 停點單調遞增、底部
   全 deep，與專輯頁底部逐像素同色。影片 backdrop 模式
   overlay 保持透明（影片在 WebView 之後），原生漸層改
   base→deep 不乘暗，scrim 在其上同色壓深。 */
.np-overlay {
  background: var(--np-fusion-bg, linear-gradient(180deg, #28469e 0%, #1a2d70 100%));
}
.np-overlay.is-motion-backdrop {
  background: transparent;
}
.np-content.is-immersive .np-immersive-scrim,
.np-content.is-motion-backdrop .np-immersive-scrim {
  background: var(--np-fusion-scrim);
  animation: none;
}
.np-cover-frame-fade {
  background: var(--np-fusion-frame-fade);
}
/* 延伸層只作主色延伸：提亮接近主色，不再壓暗成黑邊 */
.np-static-poster-ext {
  filter: blur(92px) saturate(160%) brightness(0.88);
}
/* 展開轉場：scrim 全程在場，封面下緣不因 scrim 消失跳硬邊；
   只藏控制／歌名／把手，底色與漸變與專輯頁連續。 */
.np-overlay.is-seamless-transition .np-immersive-scrim {
  opacity: 1;
}
</style>

<style>
/* ===== 1.0.43 封面融合根治（真機三截圖）=====
   根因：封面框、框底淡出條、全屏 scrim、底色漸變四層分開算，
   座標系與停點不一致——淡出條下緣硬切成橫向色帶、scrim 高度
   外溢 480px 使停點錯位（下半平坦紅再變灰褐）、tall 封面兩側
   只剩過飽和模糊邊柱、主色未正規化（淺粉壓不深白字看不清、
   深色主色壓成純黑）。
   修：只留一套圖層——L0 正規化主色→deep 全屏底（coverFusion
   對比迭代）、L1 模糊延伸只承托上半與兩側並向下淡出、L2 銳利
   封面完整不裁＋四邊羽化、L3 唯一全屏 scrim（overlay 座標系）
   長漸變融進 deep。歌名／歌手落在 scrim 下緣漸變上左對齊，
   控制區下移填底、即時歌詞預留收斂，版面不跳。 */
.np-overlay {
  background: var(--np-fusion-bg, linear-gradient(180deg, #28469e 0%, #1a2d70 100%));
  color: var(--np-fusion-ink, #ffffff);
}
.np-overlay.is-motion-backdrop {
  background: transparent;
}
.np-static-poster {
  z-index: 0;
  background: var(--np-fusion-bg, linear-gradient(180deg, #28469e 0%, #1a2d70 100%));
}
.np-overlay > .np-immersive-scrim {
  position: absolute;
  inset: 0;
  height: auto;
  bottom: auto;
  z-index: 1;
  pointer-events: none;
  background: var(--np-fusion-scrim);
  animation: none;
}
.np-rot-stage {
  z-index: 2;
}
/* 延伸層只承托封面上半與兩側：降飽和接近封面本色，向下淡出
   交給底色漸變，不再形成粉色邊柱或下半色塊。 */
.np-static-poster-ext {
  filter: blur(92px) saturate(115%) brightness(0.94);
  -webkit-mask-image: linear-gradient(180deg, #000 0%, #000 44%, transparent 76%);
  mask-image: linear-gradient(180deg, #000 0%, #000 44%, transparent 76%);
}
/* 銳利封面完整不裁，四邊羽化融進延伸層／底色：tall 兩側無硬
   邊柱、square／landscape 下緣無橫向硬邊。 */
.np-static-poster-art,
.np-content.is-immersive .np-shared-artwork .art-layer {
  -webkit-mask-image:
    linear-gradient(90deg, transparent 0, #000 28px, #000 calc(100% - 28px), transparent 100%),
    linear-gradient(180deg, #000 0, #000 calc(100% - 140px), transparent 100%);
  -webkit-mask-composite: source-in;
  mask-image:
    linear-gradient(90deg, transparent 0, #000 28px, #000 calc(100% - 28px), transparent 100%),
    linear-gradient(180deg, #000 0, #000 calc(100% - 140px), transparent 100%);
  mask-composite: intersect;
}
/* 玻璃圓鈕（相機／話筒／三點／頂部鈕）：deep 色玻璃＋白邊，
   淺色封面上邊界清楚、不再糊成粉圓或右側陰影色差。 */
.np-overlay .np-glass-chip {
  background: rgba(var(--np-cover-deep-rgb, 26, 43, 34), 0.38);
  border: 0.5px solid rgba(255, 255, 255, 0.38);
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.28), 0 6px 18px rgba(0, 0, 0, 0.22);
  color: #ffffff;
}
/* 歌名列落在 scrim 漸變上：白字＋投影，徽章跟歌名後；HR 金
   提亮到 deep 上可讀。 */
.np-content.is-immersive .np-meta-row {
  text-shadow: 0 1px 14px rgba(0, 0, 0, 0.5);
}
.np-meta-row .hr-badge.is-style-gold {
  color: #f2cd72;
  text-shadow: 0 1px 8px rgba(0, 0, 0, 0.55);
}
/* 進度：軌道與填充在 deep 上高對比，填充保留封面色相。 */
.scrub-track {
  background: rgba(255, 255, 255, 0.32);
}
.scrub-fill {
  background: linear-gradient(
    90deg,
    rgba(255, 255, 255, 0.96),
    rgba(var(--np-cover-dominant-rgb, 40, 70, 158), 1)
  ) !important;
}
/* 規格／副歌膠囊：deep 玻璃底＋白邊白字，淺色封面也可讀。 */
.np-capsule--gradient-glass {
  background: rgba(var(--np-cover-deep-rgb, 26, 43, 34), 0.42);
  border: 1px solid rgba(255, 255, 255, 0.42);
  color: #ffffff;
  text-shadow: 0 1px 4px rgba(0, 0, 0, 0.45);
}
/* 控制區下移填底：收斂即時歌詞預留與各段間距，控制鍵與底部
   圖示之間不再大片留白；高度固定、切歌不跳。 */
.np-content.is-immersive .np-controls {
  padding-top: 0;
  padding-bottom: calc(var(--safe-bottom) + 6px);
}
.np-content.is-immersive .spectrum-bars {
  margin-bottom: 4px;
}
.np-content.is-immersive .scrub-hit {
  margin-top: 4px;
}
.np-content.is-immersive .np-transport {
  margin: 10px 0 2px;
}
.np-content.is-immersive .np-live-lyric {
  min-height: clamp(42px, 6dvh, 56px);
  margin-top: 4px;
  margin-bottom: 2px;
}
.np-content.is-immersive .np-footer-bar {
  min-height: 36px;
}
.np-mode-btn,
.np-tool-btn {
  color: rgba(255, 255, 255, 0.88);
}
.np-mode-btn.is-on,
.np-tool-btn.is-on {
  color: #111111;
}
</style>

<style>
/* ===== 1.0.44 直屏封面單層同框（雙層錯位根治）=====
   靜幀／槽位圖／影片 anchor 三層共用 overlay 注入的同一
   封面框變數（coverFrameGeometry 單一來源）：同 left/top/
   width/height、同 object-position，任一 variant（tall/
   square/full）都不再各算各的。影片就緒撤靜幀只剩同框
   交叉淡出；沉浸有靜幀時槽位圖永遠退場，只一層可見。 */
.np-static-poster-art,
.np-content.is-immersive .np-shared-artwork .art-layer {
  top: var(--np-cover-frame-top, 0px);
  left: var(--np-cover-frame-left, 0px);
  right: auto;
  bottom: auto;
  width: var(--np-cover-frame-width, 100vw);
  height: var(--np-cover-frame-rect-height, 100%);
  max-width: none;
  max-height: none;
  aspect-ratio: auto;
  transform: none;
}
.np-static-poster.is-tall-variant .np-static-poster-art,
.np-content.is-immersive .np-shared-artwork .art-layer {
  object-fit: cover;
  object-position: center top;
}
.np-static-poster.is-square-variant .np-static-poster-art,
.np-static-poster:not(.is-tall-variant):not(.is-square-variant) .np-static-poster-art {
  object-fit: contain;
  object-position: center center;
}
.np-content.is-immersive.has-static-poster .np-shared-artwork .art-layer {
  opacity: 0;
  visibility: hidden;
}
.np-content.is-motion-backdrop .np-shared-artwork .art-layer {
  opacity: 0;
  visibility: hidden;
}
</style>

<style>
/* ===== 1.0.45 承托解耦＋封面不變形（真機右條/橫邊/黑邊根治）=====
   根因：1.0.44 原生 backdrop 容器收窄為封面框，承托漸層跟著
   收窄，框外只剩 scrim 蓋深色底，右緣與下緣成硬邊；靜幀
   tall 用 object-fit:cover 把方形專輯圖裁進 3:4 框，看起來
   變形。修：原生承托容器恢復 decor 全寬全高、只有影片本體
   用框矩形並原生羽化（MotionCoverPlugin）；WebView 靜幀／
   槽位圖一律 contain 完整顯示不裁不拉伸，框外由全屏主色底
   ＋模糊延伸承托；scrim 改以框底為錨（npFusionScrimCss）。 */
.np-static-poster.is-tall-variant .np-static-poster-art,
.np-content.is-immersive .np-shared-artwork .art-layer {
  object-fit: contain;
  object-position: center top;
}
</style>
