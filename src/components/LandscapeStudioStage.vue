<script setup lang="ts">
import { computed, defineAsyncComponent, onMounted, onUnmounted, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { Icon } from '@iconify/vue';
import iconDisc from '@iconify/icons-tabler/disc';
import iconPhoto from '@iconify/icons-tabler/photo';
import iconCarouselHorizontal from '@iconify/icons-tabler/carousel-horizontal';
import iconLayoutColumns from '@iconify/icons-tabler/layout-columns';
import iconLayoutGrid from '@iconify/icons-tabler/layout-grid';
import iconArrowsMinimize from '@iconify/icons-tabler/arrows-minimize';
import iconHeartFilled from '@iconify/icons-tabler/heart-filled';
import iconDots from '@iconify/icons-tabler/dots';
import iconStar from '@iconify/icons-tabler/star';
import iconStarFilled from '@iconify/icons-tabler/star-filled';
import iconDownload from '@iconify/icons-tabler/download';
import iconShare from '@iconify/icons-tabler/share';
import iconPlaylistAdd from '@iconify/icons-tabler/playlist-add';
import iconUser from '@iconify/icons-tabler/user';
import iconPlayerPlayFilled from '@iconify/icons-tabler/player-play-filled';
import iconPlayerPauseFilled from '@iconify/icons-tabler/player-pause-filled';
import iconPlayerTrackNextFilled from '@iconify/icons-tabler/player-track-next-filled';
import iconPlayerTrackPrevFilled from '@iconify/icons-tabler/player-track-prev-filled';
import iconPlaylist from '@iconify/icons-tabler/playlist';
import iconLanguage from '@iconify/icons-tabler/language';
import iconMusic from '@iconify/icons-tabler/music';
import iconRepeat from '@iconify/icons-tabler/repeat';
import iconRepeatOnce from '@iconify/icons-tabler/repeat-once';
import iconArrowsShuffle from '@iconify/icons-tabler/arrows-shuffle';
import iconTrash from '@iconify/icons-tabler/trash';
import iconX from '@iconify/icons-tabler/x';
import type { SongClimaxRange } from '@/types/music';
import { openAlbumFromSong, openArtistProfileFromSong } from '@/services/playback/artistNavigation';
import { computeQueueWindow, stepCriticallyDampedSpring } from '@/utils/heroMorph';
import { usePlayerStore } from '@/stores/player';
import { usePluginsStore } from '@/stores/plugins';
import { useSettingsStore } from '@/stores/settings';
import { useUiStore } from '@/stores/ui';
import { useI18n } from '@/i18n';
import { echoSystem } from '@/native/echoSystem';
import { useResponsiveViewport } from '@/composables/useResponsiveViewport';
import KrcLyricsView from './KrcLyricsView.vue';
import SpectrumBars from './SpectrumBars.vue';
import MotionCover from './MotionCover.vue';
import { MOTION_COVER_PRIORITY } from '@/utils/motionCover';
import AudioBadges from './AudioBadges.vue';
import DolbyAtmosBadge from './DolbyAtmosBadge.vue';
import AppleDigitalMasterMark from './AppleDigitalMasterMark.vue';
import MarqueeTitle from './MarqueeTitle.vue';
import TitleMarkerBadges from './TitleMarkerBadges.vue';
import {
  atmosBadgeLabel,
  formatSpecLabel,
  hasAppleDigitalMasterEvidence,
  purchaseBadgeLabel,
} from '@/services/playback/hiResBadge';
import { isLocalSong } from '@/services/playback/localOfflineGuard';
import {
  availableLandscapeModes,
  clampLandscapeMode,
  coloredVinylColors,
  LANDSCAPE_MODE_LABELS,
  nextLandscapeMode,
  type LandscapeModeId,
} from '@/utils/landscapeModes';
import {
  animatedArtworkVersion,
  ensureAnimatedArtworkLoaded,
  motionCoverPairForSong,
  pickMotionCoverSrc,
} from '@/services/animatedArtwork/animatedArtwork';
const CoverFlowStage = defineAsyncComponent(() => import('./CoverFlowStage.vue'));
const FoliaCanvasMosaicStage = defineAsyncComponent(() => import('./FoliaCanvasMosaicStage.vue'));

const props = defineProps<{
  active: boolean;
  displayedCoverUrl: string;
  climaxRange: SongClimaxRange | null;
}>();

const emit = defineEmits<{
  (e: 'mode-change', mode: LandscapeModeId): void;
  (e: 'opaque-change', opaque: boolean): void;
  (e: 'spec-tap'): void;
}>();

const router = useRouter();
const player = usePlayerStore();
const plugins = usePluginsStore();
const settings = useSettingsStore();
const ui = useUiStore();
const { t } = useI18n();
const { width: viewportWidth } = useResponsiveViewport();
/** Duo 歌詞字級平板自適應：寬屏適度放大，手機吃使用者設定值。 */
const duoLyricFontPx = computed(() =>
  viewportWidth.value >= 1100
    ? Math.max(settings.lyricFontSizePx, 30)
    : viewportWidth.value >= 900
      ? Math.max(settings.lyricFontSizePx, 27)
      : settings.lyricFontSizePx,
);

type LandscapeMode = LandscapeModeId;

const registeredStages = computed(() => plugins.effectiveLandscapeStages);
const activePluginStudioStage = computed(() =>
  registeredStages.value.find((s) => s.id === 'studio' || s.engine === 'landscape-studio') || null,
);
const activePluginMosaicStage = computed(() =>
  registeredStages.value.find((s) => s.id === 'mosaic' || s.engine === 'folia-canvas-mosaic') || null,
);
const activePluginCoverFlowStage = computed(() =>
  registeredStages.value.find((s) => s.id === 'coverflow' || s.engine === 'coverflow-3d') || null,
);

const availableModes = computed<Array<{ id: LandscapeMode; icon: any; label: string; opaque: boolean }>>(() => {
  // 1.0.44 全部實際形式都出來：studio/mosaic/coverflow 依插件
  // 註冊（停用不出現、不做假入口），vinyl 彩膠為本版內建形式。
  const registeredIds: string[] = [];
  for (const stage of registeredStages.value) {
    if (stage.id === 'studio' || stage.engine === 'landscape-studio') registeredIds.push('studio');
    else if (stage.id === 'mosaic' || stage.engine === 'folia-canvas-mosaic') registeredIds.push('mosaic');
    else if (stage.id === 'coverflow' || stage.engine === 'coverflow-3d') registeredIds.push('coverflow');
  }
  const icons: Record<LandscapeMode, any> = {
    studio: iconLayoutColumns,
    mosaic: iconLayoutGrid,
    coverflow: iconCarouselHorizontal,
    vinyl: iconDisc,
  };
  return availableLandscapeModes(registeredIds).map((id) => {
    const stage = registeredStages.value.find(
      (st) =>
        st.id === id ||
        (id === 'studio' && st.engine === 'landscape-studio') ||
        (id === 'mosaic' && st.engine === 'folia-canvas-mosaic') ||
        (id === 'coverflow' && st.engine === 'coverflow-3d'),
    );
    return {
      id,
      icon: icons[id],
      label: LANDSCAPE_MODE_LABELS[id],
      opaque: id === 'mosaic' ? stage?.opaque !== false : Boolean(stage?.opaque),
    };
  });
});

function clampAvailableMode(candidate: unknown): LandscapeMode {
  return clampLandscapeMode(
    candidate,
    availableModes.value.map((item) => item.id),
  );
}

function resolvePreferredMode(): LandscapeMode {
  return clampAvailableMode(ui.requestedLandscapeStage || settings.landscapeDefaultMode);
}

let userOverrodeModeInSession = false;
const mode = ref<LandscapeMode>(resolvePreferredMode());
const artStyle = ref<'cover' | 'vinyl'>('cover');
const rightPane = ref<'lyrics' | 'queue'>('lyrics');
const showOffsetBar = ref(false);
const hudVisible = ref(true);
const heartBurst = ref(false);

function syncRequestedOrDefaultStage() {
  const req = ui.requestedLandscapeStage;
  if (req && availableModes.value.some((item) => item.id === req)) {
    mode.value = req;
    userOverrodeModeInSession = true;
    ui.requestedLandscapeStage = null;
    revealHud(req === 'studio' || req === 'vinyl');
    return;
  }
  if (!userOverrodeModeInSession) {
    const preferred = clampAvailableMode(settings.landscapeDefaultMode);
    if (preferred !== mode.value) {
      mode.value = preferred;
      revealHud(preferred === 'studio' || preferred === 'vinyl');
    }
  }
}

watch(
  [mode, availableModes],
  ([nextMode]) => {
    const safeMode = clampAvailableMode(nextMode);
    if (safeMode !== mode.value) {
      mode.value = safeMode;
      return;
    }
    const meta = availableModes.value.find((item) => item.id === safeMode);
    emit('mode-change', safeMode);
    emit('opaque-change', Boolean(meta?.opaque));
  },
  { immediate: true },
);

watch(
  [() => ui.requestedLandscapeStage, availableModes],
  () => {
    syncRequestedOrDefaultStage();
  },
  { immediate: true },
);

watch(
  () => settings.landscapeDefaultMode,
  (pref) => {
    userOverrodeModeInSession = false;
    const safe = clampAvailableMode(pref);
    if (safe !== mode.value) {
      mode.value = safe;
    }
  },
);

let hudHideTimer: ReturnType<typeof setTimeout> | null = null;
let heartBurstTimer: ReturnType<typeof setTimeout> | null = null;
// scrubbing 必須在 scheduleHudAutoHide 之前宣告：舞台以 active=true
// 掛載時 immediate watcher 會同步呼叫 revealHud，晚宣告會 TDZ 崩潰
// 整個橫屏舞台（旋轉後空白/錯亂根因）。
const scrubbing = ref(false);

function clearHudTimer() {
  if (hudHideTimer) {
    clearTimeout(hudHideTimer);
    hudHideTimer = null;
  }
}

function scheduleHudAutoHide() {
  clearHudTimer();
  // 1.0.9 橫屏右上按鈕列一律自動隱藏，3 秒隱藏，點按喚出。
  // 根因：舊版以 props.active／queue／offset 為守衛，active
  // 依賴 orientationPhase==='idle'，階段未回 idle 時計時器
  // 永遠不排，按鈕列常駐不隱藏。本元件只在橫屏渲染，
  // 不需 active 守衛；只在拖進度時暫緩。
  if (scrubbing.value) return;
  hudHideTimer = setTimeout(() => {
    // 1.0.13 選單開著／待播清單時不隱藏，關閉後重新計時
    if (lsMenuOpen.value || rightPane.value === 'queue') { scheduleHudAutoHide(); return; }
    if (!scrubbing.value) {
      hudVisible.value = false;
      showOffsetBar.value = false;
    }
  }, 2500);
}

function revealHud(autoHide = true) {
  hudVisible.value = true;
  if (autoHide) scheduleHudAutoHide();
  else clearHudTimer();
}

// 1.0.15 根層點按只負責喚出：舊版根層 @click 無條件 revealHud，
 // 歌詞 tap-blank 的 toggleHud 隱藏後事件冒泡到根層立刻又喚出，
 // 左上/右上/浮條永遠隱藏不了。
// 1.0.18 右上隱藏根因：歌詞 tap-blank 先 toggleHud 隱藏，同一 click
// 冒泡到根層 onRootTap 看到已隱藏又立刻喚出，右上永遠隱藏不了。
// toggle 後短時間內根層點按不喚出，擋掉同一次 click。
let lastHudToggleAt = 0;
function onRootTap() {
  if (Date.now() - lastHudToggleAt < 400) return;
  if (!hudVisible.value) revealHud(true);
}

function toggleHud() {
  lastHudToggleAt = Date.now();
  if (hudVisible.value) {
    clearHudTimer();
    hudVisible.value = false;
    showOffsetBar.value = false;
  } else {
    revealHud(true);
  }
}

const nextModeMeta = computed(() => {
  const list = availableModes.value;
  const nextId = nextLandscapeMode(
    mode.value,
    list.map((item) => item.id),
  );
  const next = list.find((item) => item.id === nextId) || list[0];
  return { next: next.id, icon: next.icon, label: next.label };
});

function toggleMode() {
  selectMode(nextModeMeta.value.next);
}

/**
 * 1.0.44 橫屏內互相切換全部形式：只改 mode，不重載歌曲、
 * 不跳進度（player 狀態完全不動）；浮條在 Duo/彩膠共用
 * 版面內，矩陣/3D 用各自控制列，入口膠囊恆在 HUD 最上層。
 */
function selectMode(next: LandscapeMode) {
  if (!availableModes.value.some((item) => item.id === next)) return;
  echoSystem.haptic('selection');
  userOverrodeModeInSession = true;
  mode.value = next;
  showOffsetBar.value = false;
  lsMenuOpen.value = false;
  revealHud(next === 'studio' || next === 'vinyl');
}

function toggleArtStyle() {
  echoSystem.haptic('selection');
  artStyle.value = artStyle.value === 'cover' ? 'vinyl' : 'cover';
  revealHud(true);
}

function exitLandscape() {
  const wasExplicit = ui.nowPlayingLandscape;
  // 退出即抑制自動 Duo：視窗轉回直向之前不被旋轉邏輯拉回橫屏。
  ui.autoLandscapeSuppressed = true;
  ui.setNowPlayingLandscape(false);
  if (!wasExplicit) {
    // 物理旋轉自動 Duo 沒有編排 watcher 接手，直接請原生轉回直向；
    // 平板/網頁轉不回去時退到分欄/直屏舞台，抑制旗標防立即跳回。
    void echoSystem.setScreenOrientation('portrait', { useCurtain: true, autoDismissMs: 320 });
  }
}

watch(
  () => props.active,
  (isAct) => {
    if (!isAct) {
      // 1.0.12 轉向不重建：轉回直向只停 HUD 計時，保留舞台模式、
      // 右欄分頁與封面樣式，再轉回橫屏原樣接續，不重置錯位。
      clearHudTimer();
      return;
    }
    syncRequestedOrDefaultStage();
    revealHud(true);
  },
  { immediate: true },
);

// ---- Direct-DOM Zero-Rebound Artwork Gesture (Tap Play / Double-Tap Heart / Horizontal Flick) ----

const artworkHolderRef = ref<HTMLElement | null>(null);
let touchStartX = 0;
let touchStartY = 0;
let lastTouchX = 0;
let lastTouchTime = 0;
let swipeVel = 0;
let dragX = 0;
let gestureAxis: 'none' | 'x' | 'y' = 'none';
let artRaf = 0;
let artRafLast = 0;
let artTarget = 0;
let artCommitDir: 'next' | 'prev' | null = null;
let lastTapAt = 0;

function stopArtAnim() {
  if (artRaf) {
    cancelAnimationFrame(artRaf);
    artRaf = 0;
  }
  artRafLast = 0;
}

function applyArtTransformDirect(tx: number) {
  const el = artworkHolderRef.value;
  if (!el) return;
  const ratio = Math.min(1, Math.abs(tx) / 180);
  const scale = 1 - ratio * 0.1;
  const opacity = Math.max(0.2, 1 - ratio * 0.72);
  el.style.transform = `translate3d(${tx.toFixed(2)}px, 0, 0) scale3d(${scale.toFixed(4)}, ${scale.toFixed(4)}, 1)`;
  el.style.opacity = String(opacity.toFixed(3));
}

function stepArtSpring(now: number) {
  const dt = artRafLast > 0 ? (now - artRafLast) / 1000 : 1 / 120;
  artRafLast = now;
  const step = stepCriticallyDampedSpring(dragX, artTarget, swipeVel, dt, 18, 0.8, 12);
  dragX = step.position;
  swipeVel = step.velocity;
  applyArtTransformDirect(dragX);

  if (!step.settled) {
    artRaf = requestAnimationFrame(stepArtSpring);
    return;
  }

  stopArtAnim();
  if (artCommitDir) {
    const dir = artCommitDir;
    artCommitDir = null;
    dragX = dir === 'next' ? 140 : -140;
    artTarget = 0;
    swipeVel = dir === 'next' ? -420 : 420;
    applyArtTransformDirect(dragX);
    artRafLast = typeof performance !== 'undefined' ? performance.now() : 0;
    artRaf = requestAnimationFrame(stepArtSpring);
  } else {
    const el = artworkHolderRef.value;
    if (el) {
      el.style.transform = '';
      el.style.opacity = '';
    }
  }
}

function onArtTouchStart(e: TouchEvent) {
  const t0 = e.touches[0];
  if (!t0) return;
  stopArtAnim();
  artCommitDir = null;
  touchStartX = t0.clientX;
  touchStartY = t0.clientY;
  lastTouchX = t0.clientX;
  lastTouchTime = typeof performance !== 'undefined' ? performance.now() : Date.now();
  swipeVel = 0;
  dragX = 0;
  gestureAxis = 'none';
}

function onArtTouchMove(e: TouchEvent) {
  const t0 = e.touches[0];
  if (!t0) return;
  const dx = t0.clientX - touchStartX;
  const dy = t0.clientY - touchStartY;
  if (gestureAxis === 'none' && (Math.abs(dx) > 8 || Math.abs(dy) > 8)) {
    gestureAxis = Math.abs(dx) >= Math.abs(dy) ? 'x' : 'y';
  }
  if (gestureAxis !== 'x') return;

  const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const dt = Math.max(4, now - lastTouchTime);
  swipeVel = ((t0.clientX - lastTouchX) / dt) * 1000;
  lastTouchX = t0.clientX;
  lastTouchTime = now;
  dragX = player.queue.length > 1 ? dx * 0.9 : dx * 0.25;
  applyArtTransformDirect(dragX);
}

function onArtTouchEnd(e: TouchEvent) {
  const t0 = e.changedTouches[0];
  const dx = (t0?.clientX ?? touchStartX) - touchStartX;
  const dy = (t0?.clientY ?? touchStartY) - touchStartY;

  if (gestureAxis === 'x') {
    const hasSiblings = player.queue.length > 1;
    const commitNext = hasSiblings && (dx < -54 || (swipeVel < -380 && dx < -18));
    const commitPrev = hasSiblings && (dx > 54 || (swipeVel > 380 && dx > 18));
    if (commitNext || commitPrev) {
      artCommitDir = commitNext ? 'next' : 'prev';
      artTarget = commitNext ? -185 : 185;
      if (commitNext) void player.next();
      else void player.previous(true);
    } else {
      artCommitDir = null;
      artTarget = 0;
    }
    artRafLast = typeof performance !== 'undefined' ? performance.now() : 0;
    artRaf = requestAnimationFrame(stepArtSpring);
  } else if (Math.abs(dx) < 12 && Math.abs(dy) < 12) {
    const now = Date.now();
    if (now - lastTapAt < 280 && player.currentSong) {
      lastTapAt = 0;
      void player.toggleFavorite(player.currentSong);
      heartBurst.value = true;
      if (heartBurstTimer) clearTimeout(heartBurstTimer);
      heartBurstTimer = setTimeout(() => {
        heartBurst.value = false;
      }, 620);
    } else {
      lastTapAt = now;
      void player.togglePlay();
      revealHud(true);
    }
  }
  gestureAxis = 'none';
}

// ---- Scrubber & Helpers ----

const scrubRatio = ref(0);
let scrubPointerId: number | null = null;

const progressRatio = computed(() => {
  if (scrubbing.value) return scrubRatio.value;
  if (!player.durationMs) return 0;
  return Math.max(0, Math.min(1, player.currentTimeMs / player.durationMs));
});

const displayElapsedMs = computed(() =>
  scrubbing.value ? Math.round(scrubRatio.value * player.durationMs) : player.currentTimeMs,
);
const displayRemainingMs = computed(() => Math.max(0, player.durationMs - displayElapsedMs.value));

const climaxBarStyle = computed(() => {
  const clx = props.climaxRange;
  const dur = player.durationMs;
  if (!clx || dur <= 0) return null;
  const startPct = Math.max(0, Math.min(98, (clx.startMs / dur) * 100));
  const endPct = Math.max(startPct + 2, Math.min(100, (clx.endMs / dur) * 100));
  return { left: `${startPct.toFixed(2)}%`, width: `${(endPct - startPct).toFixed(2)}%` };
});

// 1.0.26 浮條規格膠囊旁加「跳轉副歌」同款漸變玻璃膠囊（與直屏同邏輯）
const showChorusJump = computed(() => {
  const clx = props.climaxRange;
  const dur = player.durationMs || (player.currentSong?.duration ? player.currentSong.duration * 1000 : 0);
  if (!clx || !dur) return false;
  return player.currentTimeMs < clx.startMs - 2000;
});
function jumpToChorus() { player.jumpToClimax(); }

function fmtTime(ms: number): string {
  const sec = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

function updateScrub(el: HTMLElement, clientX: number) {
  const rect = el.getBoundingClientRect();
  scrubRatio.value = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)));
}

function onScrubDown(e: PointerEvent) {
  e.stopPropagation();
  const el = e.currentTarget as HTMLElement;
  scrubPointerId = e.pointerId;
  try {
    el.setPointerCapture(e.pointerId);
  } catch {
    // ignore
  }
  scrubbing.value = true;
  clearHudTimer();
  echoSystem.haptic('selection');
  updateScrub(el, e.clientX);
}

function onScrubMove(e: PointerEvent) {
  if (!scrubbing.value || e.pointerId !== scrubPointerId) return;
  e.stopPropagation();
  updateScrub(e.currentTarget as HTMLElement, e.clientX);
}

function finishScrub(e: PointerEvent, commit: boolean) {
  if (!scrubbing.value || e.pointerId !== scrubPointerId) return;
  e.stopPropagation();
  const el = e.currentTarget as HTMLElement;
  try {
    if (el.hasPointerCapture?.(e.pointerId)) el.releasePointerCapture(e.pointerId);
  } catch {
    // ignore
  }
  scrubPointerId = null;
  scrubbing.value = false;
  if (commit && player.durationMs > 0) {
    echoSystem.haptic('light');
    void player.seek(Math.round(scrubRatio.value * player.durationMs));
  }
  scheduleHudAutoHide();
}

const currentTrackOffsetKey = computed(() => {
  const s = player.currentSong;
  return s ? (s.hash ? s.hash.toLowerCase() : s.id) : '';
});
const currentLyricOffsetMs = computed(() => settings.getLyricOffset(currentTrackOffsetKey.value));
const lyricOffsetLabel = computed(() => {
  const sec = currentLyricOffsetMs.value / 1000;
  if (sec === 0) return '0.0s';
  return `${sec > 0 ? '+' : ''}${sec.toFixed(1)}s`;
});

function nudgeOffset(deltaMs: number) {
  const key = currentTrackOffsetKey.value;
  if (!key) return;
  echoSystem.haptic('selection');
  revealHud(true); // 1.0.18 詞軸調整後也要自動隱藏，舊版不排自動隱藏計時器永不隱藏
  settings.adjustLyricOffset(key, deltaMs);
}

function resetOffset() {
  const key = currentTrackOffsetKey.value;
  if (!key) return;
  echoSystem.haptic('light');
  revealHud(true);
  settings.resetLyricOffset(key);
  ui.showToast(t('np.lyricOffsetReset'));
}

// v2.6.2: no clock badge in landscape playback (user asked to hide the
// top-left time; system bars are already hidden natively on entering
// the landscape stage via WindowInsetsController).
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

// Duo landscape: motion cover on the left card; spec shown once as the
// line under the artist (v2.6.1 — no spec pill beside the title, HR
// badge right after the title, no volume row like immersive portrait).
void ensureAnimatedArtworkLoaded();
const motionCoverSrc = computed(() => {
  // 1.0.13 橫屏動態封面要動：快取非同步載入完成後必須重算，
  // 舊版沒訂閱 animatedArtworkVersion，進橫屏時快取未載完就
  // 永遠算出空來源、封面靜止（直屏有訂閱所以會動）。
  void animatedArtworkVersion.value;
  const song = player.currentSong;
  if (!settings.motionCoverEnabled || !song || !isLocalSong(song)) return '';
  // 橫屏方形框用 square；本地影片優先，沒有才用抓取快取
  // （舊版只看本地影片，抓了快取在橫屏仍靜態）。
  return pickMotionCoverSrc(
    motionCoverPairForSong(song, settings.animatedArtworkEnabled),
    'square',
  );
});
// 1.0.16 浮條不要 HR 圖標：歌名後不再顯示 HR/HiFi/AAC 徽章。
// Spec label (v2.8.1): format first, one place — under the artist.
// 1.0.17 右邊融合：同一張專輯圖模糊放大鋪底＋主色漸層壓暗，
// 右欄顏色直接來自封面本身，不再靠猜主色染成一塊色。
const lsCoverFusionStyle = computed(() => {
  const url = (props.displayedCoverUrl || '').trim();
  if (!url) return undefined;
  return { '--ls-cover-url': `url("${url.replace(/"/g, '%22')}")` } as Record<string, string>;
});
// 1.0.44 彩膠：顏色由封面主色生成（同色系漸變／紋路），
// 封面放中心標籤，播放轉動、暫停停，唱針落針／抬起。
const vinylStyle = computed(() => {
  const c = coloredVinylColors(player.palette.dominant || player.palette.fluidColors[0]);
  return {
    '--ls-vinyl-base': c.base,
    '--ls-vinyl-deep': c.deep,
    '--ls-vinyl-light': c.light,
    '--ls-vinyl-label': c.label,
  } as Record<string, string>;
});
const currentSpecLabel = computed(() => formatSpecLabel(player.displayAudioSpec));
// 1.0.17 規格膠囊兩行：上「24Bit 48kHz」下「ALAC」（使用者定版），
// 數字與單位不留空格；AAC 等同理（256kbps 44.1kHz / AAC）。
const currentSpecLines = computed(() => {
  const label = currentSpecLabel.value.trim();
  const m = label.match(/^([A-Za-z][A-Za-z0-9-]*)(?:\s+(.*))?$/);
  if (!m) return [label];
  const format = m[1];
  const rest = (m[2] || '')
    .replace(/(\d+(?:\.\d+)?)\s+(Bit|kHz|kbps|MHz|Hz)/gi, '$1$2')
    .trim();
  return rest ? [rest, format] : [format];
});
// v2.6.3: Atmos badge in the title slot (Atmos first, HR/HiFi beside
// it), not in the row under the artist where it pressed onto the
// scrubber in the compact deck. The under-artist row keeps only the
// purchase badge.
const currentIsAtmos = computed(() =>
  Boolean(atmosBadgeLabel(player.currentSong, player.displayAudioSpec)),
);
const hasPurchaseBadge = computed(() =>
  Boolean(purchaseBadgeLabel(player.currentSong, player.displayAudioSpec)),
);
const currentIsMaster = computed(() =>
  hasAppleDigitalMasterEvidence(player.currentSong),
);
// v2.6.2: badges only, no spec text on playback surfaces. Special
// source tags (song effects, trial clips…) still show beside the
// title; generic quality/spec tags never do. (The old check ran
// isGenericQualityTag on the already-formatted spec label, whose
// E-AC-3 form was missing from the regex, so Atmos tracks kept a
// spec pill beside the title — root cause of the v2.6.1 leftover.)

const visibleQueueItems = computed(() => {
  const win = computeQueueWindow(player.queue.length, player.currentIndex, 12, 40);
  return player.queue.slice(win.start, win.end).map((item, offset) => ({
    item,
    index: win.start + offset,
  }));
});

const lsMenuOpen = ref(false);
async function lsMenuAction(action: 'download' | 'favorite' | 'share' | 'playlist' | 'album' | 'artist') {
  const song = player.currentSong;
  lsMenuOpen.value = false;
  if (!song) return;
  echoSystem.haptic('selection');
  if (action === 'favorite') await player.toggleFavorite(song);
  else if (action === 'playlist') ui.openAddToPlaylist(song);
  else if (action === 'download') {
    if (plugins.hasMediaDownloader) await plugins.enqueueMediaDownload([song]);
    else ui.openSongActions(song);
  } else if (action === 'share') {
    await echoSystem.copyToClipboard(`${song.title} - ${song.artist}`);
    ui.showToast(t('song.copiedMeta'));
  } else if (action === 'album') {
    ui.setNowPlayingLandscape(false);
    await openAlbumFromSong(song, router, ui, t('album.empty'));
  } else await openCurrentArtist();
  revealHud(true);
}

async function openCurrentArtist() {
  const s = player.currentSong;
  if (!s) return;
  echoSystem.haptic('light');
  ui.setNowPlayingLandscape(false);
  await openArtistProfileFromSong(s, router, ui, {
    resolving: t('artist.resolving'),
    notFound: t('artist.notFound'),
  });
}

onUnmounted(() => {
  clearHudTimer();
  stopArtAnim();
  if (heartBurstTimer) clearTimeout(heartBurstTimer);
});
</script>

<template>
  <div v-if="player.currentSong" class="ls-root" :class="{ 'is-hud-hidden': !hudVisible }" :style="lsCoverFusionStyle" data-landscape-studio @click="onRootTap">
    <!-- 1.0.18 右邊融合：同一張專輯圖真圖模糊放大鋪底（不用 CSS 變數
         url，data/blob/file 路徑易失效），右欄顏色直接來自封面。 -->
    <div v-if="displayedCoverUrl" class="ls-fusion-bg" data-landscape-fusion-bg aria-hidden="true">
      <img :src="displayedCoverUrl" alt="" decoding="async" />
    </div>
    <!-- Minimal Auto-Hiding Corner Capsule HUD (ZERO center top-bar occlusion!) -->
    <div
      class="ls-corner-hud"
      :class="{ 'is-hidden': !hudVisible }"
      @click.stop
    >
      <template v-if="mode === 'studio' || mode === 'vinyl'">
        <!-- 1.0.16 詞軸：點開後內容就在詞軸下方展開（錨定按鈕），
             不再渲染到右欄頂部被工具列遮擋重疊。 -->
        <div v-if="rightPane === 'lyrics'" class="ls-offset-anchor">
          <button
            type="button"
            class="ls-chip-pill am-tap"
            :class="{ 'is-on': showOffsetBar || currentLyricOffsetMs !== 0 }"
            data-landscape-lyric-offset-btn
            :aria-expanded="showOffsetBar"
            @click="showOffsetBar = !showOffsetBar; revealHud(true); echoSystem.haptic('selection')"
          >
            {{ currentLyricOffsetMs !== 0 ? lyricOffsetLabel : t('np.lyricOffset') }}
          </button>
          <Transition name="ls-pane-fade">
            <div
              v-if="showOffsetBar"
              class="ls-offset-panel"
              data-landscape-lyric-offset-panel
              @click.stop
            >
              <button type="button" class="ls-chip-pill am-tap" @click="nudgeOffset(-1000)">-1s</button>
              <button type="button" class="ls-chip-pill am-tap" @click="nudgeOffset(-500)">-0.5s</button>
              <button type="button" class="ls-chip-pill is-on am-tap" @click="resetOffset">{{ lyricOffsetLabel }}</button>
              <button type="button" class="ls-chip-pill am-tap" @click="nudgeOffset(500)">+0.5s</button>
              <button type="button" class="ls-chip-pill am-tap" @click="nudgeOffset(1000)">+1s</button>
            </div>
          </Transition>
        </div>

        <button
          v-if="rightPane === 'lyrics'"
          type="button"
          class="ls-chip-pill am-tap"
          :class="{ 'is-on': settings.lyricsToTraditional }"
          :aria-label="t('np.lyricsToTraditional')"
          :aria-pressed="settings.lyricsToTraditional"
          data-lyrics-to-traditional-btn
          @click="settings.lyricsToTraditional = !settings.lyricsToTraditional; revealHud(true); echoSystem.haptic('selection')"
        >
          繁
        </button>

        <button
          v-if="rightPane === 'lyrics' && player.lyrics.hasRomanization"
          type="button"
          class="ls-chip-circle am-tap text-[11px] font-bold"
          :class="{ 'is-on': settings.showRomanization }"
          :aria-label="t('player.toggleRomanization')"
          data-landscape-romanization-btn
          @click="settings.showRomanization = !settings.showRomanization; echoSystem.haptic('selection'); revealHud(true)"
        >
          音
        </button>

        <button
          v-if="rightPane === 'lyrics' && player.lyrics.hasTranslation"
          type="button"
          class="ls-chip-circle am-tap"
          :class="{ 'is-on': settings.showTranslation }"
          aria-label="Toggle translation"
          data-landscape-translation-btn
          @click="settings.showTranslation = !settings.showTranslation; echoSystem.haptic('selection'); revealHud(true)"
        >
          <Icon :icon="iconLanguage" class="w-4 h-4" />
        </button>

        <button
          type="button"
          class="ls-chip-circle am-tap"
          :class="{ 'is-solid': rightPane === 'queue' }"
          aria-label="Up Next"
          @click="echoSystem.haptic('selection'); rightPane = rightPane === 'queue' ? 'lyrics' : 'queue'; revealHud(rightPane === 'lyrics')"
        >
          <Icon :icon="iconPlaylist" class="w-4 h-4" />
        </button>
      </template>

      <!-- 1.0.44 橫屏形式入口全部出來：Duo／封面矩陣／3D 封面牆／
           彩膠膠囊可見可點互相切換（1.0.19 移除入口後橫屏內
           切不了 3D 的根因修復）；HUD 自動隱藏時點按舞台喚出。 -->
      <nav
        v-if="availableModes.length > 1"
        class="ls-mode-switch"
        data-landscape-mode-switch
        aria-label="橫屏形式"
      >
        <button
          v-for="item in availableModes"
          :key="item.id"
          type="button"
          class="ls-chip-pill am-tap"
          :class="{ 'is-on': mode === item.id }"
          :aria-pressed="mode === item.id"
          :data-landscape-mode-btn="item.id"
          @click="selectMode(item.id)"
        >
          <Icon :icon="item.icon" class="w-3.5 h-3.5 shrink-0" />
          <span>{{ item.label }}</span>
        </button>
      </nav>

      <button
        type="button"
        class="ls-chip-pill is-exit am-tap"
        :aria-label="t('np.exitLandscape')"
        data-exit-landscape-btn
        @click="exitLandscape"
      >
        <Icon :icon="iconArrowsMinimize" class="w-3.5 h-3.5 shrink-0" />
        <span>{{ t('np.exitLandscape') }}</span>
      </button>
    </div>

    <!-- ==================== NON-BLOCKING STAGE BODY (Instant switch; zero out-in lock!) ==================== -->
    <div v-if="mode === 'vinyl' || (mode === 'studio' && activePluginStudioStage)" class="ls-split-grid ls-stage-layer" :class="{ 'has-spectrum': settings.spectrumBarsEnabled, 'is-vinyl-mode': mode === 'vinyl' }" data-landscape-split>
        <!-- Left Column (42%): Crisp Cover OR Compact Spinning Vinyl + Height-Safe Deck (<= 94px) -->
        <div class="ls-left-col">
          <div
            class="ls-art-stage"
            @touchstart.passive="onArtTouchStart"
            @touchmove.passive="onArtTouchMove"
            @touchend.passive="onArtTouchEnd"
            @click.stop
          >
            <div ref="artworkHolderRef" class="ls-art-holder">
              <Transition name="ls-art-swap" mode="out-in">
                <!-- 1.0.44 彩膠：主色膠片＋中心封面標籤＋唱針 -->
                <div
                  v-if="mode === 'vinyl'"
                  key="art-vinyl-color"
                  class="ls-vinyl-stage"
                  :style="vinylStyle"
                  data-landscape-vinyl
                >
                  <div class="ls-vinyl-disc" :class="{ 'is-paused': !player.isPlaying }" data-vinyl-disc>
                    <div class="ls-vinyl-grooves" />
                    <div class="ls-vinyl-sheen" />
                    <div class="ls-vinyl-label">
                      <img
                        v-if="displayedCoverUrl"
                        :src="displayedCoverUrl"
                        decoding="async"
                        :alt="player.currentDisplayTitle"
                        class="w-full h-full object-cover"
                      />
                      <div v-else class="w-full h-full flex items-center justify-center bg-white/10 text-white/40">
                        <Icon :icon="iconMusic" class="w-8 h-8" />
                      </div>
                      <div class="ls-disc-spindle" />
                    </div>
                  </div>
                  <div
                    class="ls-vinyl-arm"
                    :class="{ 'is-playing': player.isPlaying }"
                    data-vinyl-tonearm
                    aria-hidden="true"
                  >
                    <div class="ls-vinyl-arm-pivot" />
                    <div class="ls-vinyl-arm-rod" />
                    <div class="ls-vinyl-arm-head" />
                  </div>
                </div>

                <!-- Sub-style A: Apple Music / StandBy Crisp Rounded Cover -->
                <div
                  v-else-if="artStyle === 'cover'"
                  key="art-cover"
                  class="ls-cover-card"
                >
                  <img
                    v-if="displayedCoverUrl"
                    :src="displayedCoverUrl"
                    decoding="async"
                    :alt="player.currentDisplayTitle"
                    class="ls-cover-media absolute inset-0 w-full h-full object-contain" data-landscape-cover-media
                  />
                  <div v-else class="w-full h-full flex items-center justify-center bg-white/10 text-white/40">
                    <Icon :icon="iconMusic" class="w-10 h-10" />
                  </div>
                  <MotionCover
                    v-if="motionCoverSrc"
                    :src="motionCoverSrc"
                    :active="active && mode === 'studio' && player.isPlaying"
                    :priority="MOTION_COVER_PRIORITY.nowPlaying"
                    :fade-right="0.42"
                    clip-out-selector="[data-landscape-deck]"
                    data-landscape-motion-cover
                  />
                </div>

                <!-- Sub-style B: Compact Zero-Overflow Spinning Vinyl Disc -->
                <div v-else key="art-vinyl" class="ls-disc-ring">
                  <div class="ls-disc-spin" :class="{ 'is-paused': !player.isPlaying }">
                    <div class="ls-disc-grooves" />
                    <div class="ls-disc-label">
                      <img
                        v-if="displayedCoverUrl"
                        :src="displayedCoverUrl"
                        decoding="async"
                        :alt="player.currentDisplayTitle"
                        class="w-full h-full object-cover"
                      />
                      <div v-else class="w-full h-full flex items-center justify-center bg-white/10 text-white/40">
                        <Icon :icon="iconMusic" class="w-8 h-8" />
                      </div>
                      <div class="ls-disc-spindle" />
                    </div>
                  </div>
                  <div class="ls-disc-sheen" />
                </div>
              </Transition>

              <Transition name="heart-pop">
                <div v-if="heartBurst" class="ls-heart-burst">
                  <Icon :icon="iconHeartFilled" class="w-12 h-12 text-[#ff375f] drop-shadow-2xl" />
                </div>
              </Transition>
            </div>

            <!-- 1.0.44 彩膠改為橫屏形式之一（入口在右上 HUD），
                 不再用左上封面／黑膠小切換。 -->
          </div>

        </div>

        <!-- Right Column (58%): Full-Height 120Hz Canvas Lyrics OR Queue -->
        <div class="ls-right-col">
          <!-- Duo 排版：左大封面＋左欄歌名歌手（只一處），右欄純歌詞；
               右上只留三點選單，不再重複歌名歌手。 -->
          <div class="ls-right-header" :class="{ 'is-hidden': !hudVisible && !lsMenuOpen }" data-landscape-right-header @click.stop>
            <div class="min-w-0 flex-1" />
            <!-- 1.0.20 三點旁星號收藏鈕移除，只留三點；選單內「喜好」保留 -->
            <div class="relative shrink-0">
              <button
                type="button"
                class="ls-header-btn am-tap"
                aria-label="More options"
                :aria-expanded="lsMenuOpen"
                data-landscape-menu-btn
                @click="lsMenuOpen = !lsMenuOpen; revealHud(true)"
              >
                <Icon :icon="iconDots" class="w-5 h-5 text-white/90" />
              </button>
              <Transition name="ls-pane-fade">
                <div v-if="lsMenuOpen" class="ls-menu-card" data-landscape-menu-card>
                  <button type="button" class="ls-menu-item am-tap" data-landscape-menu-download @click="lsMenuAction('download')">
                    <Icon :icon="iconDownload" class="w-4.5 h-4.5" /><span>{{ t('song.download') }}</span>
                  </button>
                  <button type="button" class="ls-menu-item am-tap" data-landscape-menu-favorite @click="lsMenuAction('favorite')">
                    <Icon :icon="player.isCurrentFavorite ? iconStarFilled : iconStar" class="w-4.5 h-4.5" /><span>喜好</span>
                  </button>
                  <button type="button" class="ls-menu-item am-tap" data-landscape-menu-share @click="lsMenuAction('share')">
                    <Icon :icon="iconShare" class="w-4.5 h-4.5" /><span>分享</span>
                  </button>
                  <button type="button" class="ls-menu-item am-tap" data-landscape-menu-playlist @click="lsMenuAction('playlist')">
                    <Icon :icon="iconPlaylistAdd" class="w-4.5 h-4.5" /><span>加入清單</span>
                  </button>
                  <button type="button" class="ls-menu-item am-tap" data-landscape-menu-album @click="lsMenuAction('album')">
                    <Icon :icon="iconDisc" class="w-4.5 h-4.5" /><span>前往專輯</span>
                  </button>
                  <button type="button" class="ls-menu-item am-tap" data-landscape-menu-artist @click="lsMenuAction('artist')">
                    <Icon :icon="iconUser" class="w-4.5 h-4.5" /><span>前往藝人</span>
                  </button>
                </div>
              </Transition>
            </div>
          </div>

          <Transition name="ls-pane-fade" mode="out-in">
            <div v-if="rightPane === 'lyrics'" key="ls-lyrics" class="ls-lyrics-pane flex-1 min-h-0">
              <KrcLyricsView
                :active="active && (mode === 'studio' || mode === 'vinyl') && rightPane === 'lyrics'"
                :centered="true"
                :font-size-px="duoLyricFontPx"
                @user-scroll="revealHud(true)"
                @tap-blank="toggleHud"
              />
            </div>

            <div v-else key="ls-queue" class="ls-queue-pane flex-1 min-h-0 flex flex-col" @click.stop>
              <div class="flex items-center justify-between gap-2 pb-2 shrink-0">
                <div class="text-[13.5px] font-bold text-white">
                  {{ t('np.upNext') }}
                  <span class="text-[11px] font-normal text-white/55 ml-1">{{ player.queue.length }}</span>
                </div>
                <div class="flex items-center gap-1.5">
                  <button
                    type="button"
                    class="ls-chip-pill am-tap"
                    @click="player.cyclePlayMode()"
                  >
                    <Icon :icon="playModeIcon" class="w-3.5 h-3.5" />
                    <span>{{ playModeLabel }}</span>
                  </button>
                  <button
                    type="button"
                    class="ls-chip-circle !w-7 !h-7 am-tap"
                    :aria-label="t('np.clearQueue')"
                    @click="player.clearQueue(); ui.nowPlayingOpen = false"
                  >
                    <Icon :icon="iconTrash" class="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
              <div class="flex-1 am-scroll space-y-1 pr-1">
                <div
                  v-for="row in visibleQueueItems"
                  :key="`ls-q-${row.item.id}-${row.index}`"
                  class="flex items-center gap-2.5 p-1.5 rounded-xl transition-colors"
                  :class="row.index === player.currentIndex ? 'bg-white/18' : 'active:bg-white/10'"
                  @click="player.playQueue(player.queue, row.index)"
                >
                  <div class="w-8 h-8 rounded-[7px] overflow-hidden shrink-0 bg-white/10">
                    <img v-if="row.item.coverUrl" :src="row.item.coverUrl" loading="lazy" decoding="async" class="w-full h-full object-cover" alt="" />
                  </div>
                  <div class="min-w-0 flex-1">
                    <div class="text-[13px] font-medium text-white truncate">{{ player.displayTextOf(row.item.title) }}</div>
                    <div class="text-[11px] text-white/55 truncate">
                      {{ player.displayArtistOf(row.item) }}
                      <span
                        v-if="row.item.queueInsert"
                        class="ml-1 px-1.5 py-px rounded-full bg-white/16 text-white/85 text-[9.5px] font-semibold align-middle"
                      >{{ t('np.insertBadge') }}</span>
                    </div>
                  </div>
                  <button
                    type="button"
                    class="w-7 h-7 rounded-full flex items-center justify-center text-white/50 bg-transparent border-0 am-tap shrink-0"
                    @click.stop="player.removeFromQueue(row.index)"
                  >
                    <Icon :icon="iconX" class="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            </div>
          </Transition>
        </div>
          <!-- 底部浮條：掛在舞台根層（非左欄內），left:50% 以全屏為準置中；
               歌名/歌手左、進度/規格中、傳輸右，手機平板自適應。 -->
          <div class="ls-compact-deck" :class="{ 'is-hidden': !hudVisible }" data-landscape-deck @click.stop="revealHud(true)">
            <div class="ls-deck-title title-badge-row text-white" data-title-badge-row="landscape">
              <MarqueeTitle
                :text="player.currentDisplayTitle"
                class="title-badge-row__title text-[18px] font-bold text-white leading-tight"
                data-landscape-title-marquee
              />
              <DolbyAtmosBadge v-if="currentIsAtmos" class="shrink-0" data-landscape-atmos-badge />
              <TitleMarkerBadges :song="player.currentSong" />
              <!-- 1.0.21 橫屏浮條不放來源膠囊（網易雲帳號源擠壓歌名只剩尾字），直屏保留 -->
            </div>
            <div class="ls-deck-artist flex items-center justify-between gap-2 min-w-0">
              <button
                type="button"
                class="flex-1 min-w-0 bg-transparent border-0 p-0 text-[14px] text-white/65 active:text-white text-left"
                data-landscape-artist
                @click="openCurrentArtist"
              >
                <!-- 歌手名完整顯示：溢出跑馬燈，不截斷成 Tere… -->
                <MarqueeTitle :text="player.currentDisplayArtist" />
              </button>
            </div>
            <div v-if="hasPurchaseBadge" class="text-white/85" data-landscape-badges>
              <AudioBadges :spec="player.displayAudioSpec" :song="player.currentSong" hide-hi-res hide-atmos hide-markers />
            </div>
            <SpectrumBars
              v-if="settings.spectrumBarsEnabled"
              :active="active && (mode === 'studio' || mode === 'vinyl')"
              :max-height-px="32"
            />

            <!-- 進度條與時間同欄寬：條全寬，時間在條下兩端對齊條的左右緣 -->
            <div class="ls-scrub-block" data-landscape-scrub-block>
              <div
                class="ls-scrub-hit"
                @pointerdown="onScrubDown"
                @pointermove="onScrubMove"
                @pointerup="finishScrub($event, true)"
                @pointercancel="finishScrub($event, false)"
              >
                <div class="ls-scrub-track" :class="{ 'is-scrubbing': scrubbing }">
                  <div v-if="climaxBarStyle" class="ls-scrub-climax" :style="climaxBarStyle" />
                  <div class="ls-scrub-fill" :style="{ transform: `scaleX(${progressRatio})` }" />
                </div>
              </div>
              <div class="ls-scrub-times" data-landscape-scrub-times>
                <span class="tabular-nums">{{ fmtTime(displayElapsedMs) }}</span>
                <span class="tabular-nums">-{{ fmtTime(displayRemainingMs) }}</span>
              </div>
            </div>

            <!-- 規格標籤各模式統一：進度條下置中膠囊（與直屏同款），一處顯示 -->
            <div v-if="currentSpecLabel || showChorusJump" class="ls-deck-spec flex justify-center items-center gap-1.5">
              <button
                v-if="currentSpecLabel"
                type="button"
                class="np-capsule np-capsule--frosted np-capsule--gradient-glass am-tap shrink-0"
                data-landscape-spec-label
                aria-label="切換音質"
                @click="emit('spec-tap')"
              >
                <AppleDigitalMasterMark v-if="currentIsMaster" />
                <span v-for="line in currentSpecLines" :key="line" class="ls-spec-row tabular-nums">{{ line }}</span>
              </button>
              <button
                v-if="showChorusJump"
                type="button"
                class="np-capsule np-capsule--gradient-glass ls-chorus-pill am-tap shrink-0"
                data-landscape-chorus-pill
                @click.stop="jumpToChorus"
              >
                <span>{{ t('np.chorusJump') }}</span>
              </button>
            </div>

            <div class="ls-transport-row">
              <button
                type="button"
                class="ls-mini-btn am-tap text-white/75"
                :aria-label="playModeLabel"
                data-landscape-playmode-btn data-landscape-shuffle-btn
                @click="player.cyclePlayMode()"
              >
                <Icon :icon="playModeIcon" class="w-4.5 h-4.5" />
              </button>
              <button type="button" class="ls-mini-btn am-tap text-white" aria-label="Previous" @click="player.previous(true)">
                <Icon :icon="iconPlayerTrackPrevFilled" class="w-7 h-7" />
              </button>
              <button
                type="button"
                class="ls-play-btn am-tap"
                :aria-label="player.isPlaying ? 'Pause' : 'Play'"
                @click="player.togglePlay()"
              >
                <Icon :icon="player.isPlaying ? iconPlayerPauseFilled : iconPlayerPlayFilled" class="w-7 h-7" />
              </button>
              <button type="button" class="ls-mini-btn am-tap text-white" aria-label="Next" @click="player.next()">
                <Icon :icon="iconPlayerTrackNextFilled" class="w-7 h-7" />
              </button>
              <button
                type="button"
                class="ls-mini-btn am-tap"
                :class="rightPane === 'queue' ? 'text-white' : 'text-white/75'"
                aria-label="Up Next"
                data-landscape-queue-btn
                @click="echoSystem.haptic('selection'); rightPane = rightPane === 'queue' ? 'lyrics' : 'queue'; revealHud(rightPane === 'lyrics')"
              >
                <Icon :icon="iconPlaylist" class="w-4.5 h-4.5" />
              </button>
            </div>

          </div>
      </div>

      <!-- ==================== PLUGIN STAGE: FOLIA SINGLE-CANVAS MOSAIC ==================== -->
      <div
        v-else-if="mode === 'mosaic' && activePluginMosaicStage"
        class="w-full h-full ls-stage-layer"
        data-landscape-mosaic
      >
        <FoliaCanvasMosaicStage
          :active="active && mode === 'mosaic'"
          :displayed-cover-url="displayedCoverUrl"
          :stage-options="activePluginMosaicStage.options"
        />
      </div>

      <!-- ==================== MODE 2: 3D COVER FLOW RECORD WALL ==================== -->
      <div
        v-else-if="mode === 'coverflow' && activePluginCoverFlowStage"
        class="w-full h-full ls-stage-layer"
        data-landscape-coverflow
      >
        <CoverFlowStage
          :active="active && mode === 'coverflow'"
          :stage-options="activePluginCoverFlowStage.options"
        />
      </div>
  </div>
</template>

<style scoped>
.ls-root {
  position: relative;
  z-index: 2;
  width: 100%;
  height: 100%;
  overflow: hidden;
  user-select: none;
  /* 橫屏重新設計：左右同一背景——封面主色漸層一體鋪滿，
     不再左欄一塊、右欄一塊像兩個 App 拼的。 */
  background:
    radial-gradient(90% 120% at 18% 0%, var(--fluid-1, #3a2418) 0%, transparent 55%),
    linear-gradient(115deg, var(--fluid-2, #2e1c12) 0%, var(--fluid-3, #160f0b) 62%, #0d0a09 100%);
}
.ls-root.is-hud-hidden .ls-right-col {
  padding-top: var(--ls-pad-y, 12px);
}
.ls-right-col {
  transition: padding-top 280ms var(--spring-ease);
}

/* Minimal Top-Right Corner HUD (isolated above all stages so mode switch & exit ALWAYS respond!) */
.ls-stage-layer {
  position: relative;
  z-index: 1;
  isolation: isolate;
}

.ls-corner-hud {
  position: absolute;
  top: max(var(--safe-top), 10px);
  right: max(var(--safe-right), 16px);
  z-index: 50;
  pointer-events: auto;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  transition: opacity 240ms ease, transform 280ms var(--spring-ease);
}

.ls-corner-hud.is-hidden {
  opacity: 0;
  transform: translate3d(0, -8px, 0);
  pointer-events: none;
}

.ls-chip-pill,
.ls-chip-circle {
  height: 30px;
  border-radius: 999px;
  border: 0.5px solid rgba(255, 255, 255, 0.28);
  background: rgba(255, 255, 255, 0.14); backdrop-filter: blur(14px);
  color: rgba(255, 255, 255, 0.96);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  font-size: 11px;
  font-weight: 600;
}

.ls-chip-pill {
  padding: 0 11px;
}

.ls-chip-circle {
  width: 30px;
  padding: 0;
}

.ls-chip-pill.is-on,
.ls-chip-circle.is-on {
  background: rgba(255, 255, 255, 0.26);
  color: #ffffff;
}

.ls-chip-circle.is-solid {
  background: rgba(255, 255, 255, 0.94);
  color: #111116;
}

.ls-chip-pill.is-exit {
  background: rgba(255, 255, 255, 0.16);
}

/* ==================== MODE 1: TRUE-FULLSCREEN SPLIT IMMERSION ==================== */
/* v2.8.2 橫屏重新排版：左欄寬度由高度反推（封面＋控制區剛好塞滿
   高度、不擠不空），封面／歌名／歌手／規格／進度／控制同寬一欄；
   右欄歌詞吃剩餘寬度，頂部預留工具列高度，工具列不壓歌詞。 */
.ls-split-grid {
  --ls-pad-y: clamp(8px, 2.5dvh, 20px);
  --ls-deck-reserve: clamp(188px, 46dvh, 212px);
  --ls-col-w: min(46vw, calc(100dvh - var(--ls-pad-y) * 2 - var(--ls-deck-reserve)), 440px);
  width: 100%;
  height: 100%;
  display: grid;
  grid-template-columns: var(--ls-col-w) minmax(0, 1fr);
  gap: clamp(18px, 3.5vw, 44px);
  /* 1.0.8 橫屏左欄繼續右移（48–72px），傳輸列 space-between 保證左下隨機鍵完整可見不被切 */
  padding: var(--ls-pad-y) max(var(--safe-right), 20px) var(--ls-pad-y) max(var(--safe-left), clamp(48px, 7vw, 72px));
  overflow: hidden;
}

.ls-split-grid.has-spectrum {
  --ls-deck-reserve: clamp(210px, 52dvh, 234px);
}

.ls-left-col {
  display: flex;
  flex-direction: column;
  /* 1.0.7 左欄欄寬置中：封面/歌名/進度/播放鍵同欄寬居中對齊 */
  align-items: center;
  justify-content: center;
  gap: clamp(10px, 2.5dvh, 18px);
  min-height: 0;
  min-width: 0;
  height: 100%;
}

.ls-art-stage {
  position: relative;
  width: min(100%, var(--ls-col-w));
  margin-inline: auto;
  aspect-ratio: 1;
  flex-shrink: 1;
  min-height: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
}

.ls-art-holder {
  position: relative;
  width: 100%;
  height: 100%;
}

.ls-cover-card {
  position: relative;
  width: 100%;
  height: 100%;
  border-radius: 20px;
  overflow: hidden;
  background: rgba(255, 255, 255, 0.08);
  border: 0.75px solid rgba(255, 255, 255, 0.20);
  box-shadow: 0 20px 44px rgba(0, 0, 0, 0.50);
  transition: none;
}

/* 1.0.8 播放/暫停封面同框同尺寸同位置：暫停不縮放、不跳位 */


.ls-art-style-btn {
  position: absolute;
  right: 8px;
  bottom: 8px;
  z-index: 6;
  width: 26px;
  height: 26px;
  border-radius: 50%;
  border: 0.5px solid rgba(255, 255, 255, 0.26);
  background: rgba(14, 18, 30, 0.62);
  color: rgba(255, 255, 255, 0.92);
  display: flex;
  align-items: center;
  justify-content: center;
}

.ls-disc-ring {
  position: relative;
  width: 100%;
  height: 100%;
  border-radius: 50%;
  padding: 5px;
  background: radial-gradient(circle at 30% 30%, rgba(255, 255, 255, 0.22), rgba(14, 16, 22, 0.85) 68%);
  box-shadow: 0 18px 42px rgba(0, 0, 0, 0.54), 0 0 0 1px rgba(255, 255, 255, 0.14);
}

.ls-disc-spin {
  position: relative;
  width: 100%;
  height: 100%;
  border-radius: 50%;
  overflow: hidden;
  display: flex;
  align-items: center;
  justify-content: center;
  animation: melune-vinyl-spin 22s linear infinite;
  will-change: transform;
}

.ls-disc-spin.is-paused {
  animation-play-state: paused;
}

@keyframes melune-vinyl-spin {
  from { transform: rotate(0deg); }
  to { transform: rotate(360deg); }
}

.ls-disc-grooves {
  position: absolute;
  top: 0;
  right: 0;
  bottom: 0;
  left: 0;
  border-radius: 50%;
  background:
    repeating-radial-gradient(
      circle at center,
      #14151a 0px,
      #14151a 2px,
      #20222a 2.5px,
      #101116 4px
    );
}

.ls-disc-label {
  position: relative;
  z-index: 2;
  width: 58%;
  height: 58%;
  border-radius: 50%;
  overflow: hidden;
  border: 2px solid rgba(255, 255, 255, 0.22);
  box-shadow: 0 0 0 4px rgba(0, 0, 0, 0.45);
}

.ls-disc-spindle {
  position: absolute;
  top: 50%;
  left: 50%;
  width: 14px;
  height: 14px;
  margin-left: -7px;
  margin-top: -7px;
  border-radius: 50%;
  background: rgba(16, 18, 24, 0.88);
  border: 2px solid rgba(255, 255, 255, 0.45);
}

.ls-disc-sheen {
  position: absolute;
  top: 5px;
  right: 5px;
  bottom: 5px;
  left: 5px;
  border-radius: 50%;
  pointer-events: none;
  background: linear-gradient(
    132deg,
    rgba(255, 255, 255, 0.20) 0%,
    transparent 34%,
    transparent 64%,
    rgba(255, 255, 255, 0.12) 100%
  );
}

.ls-heart-burst {
  position: absolute;
  top: 0;
  right: 0;
  bottom: 0;
  left: 0;
  z-index: 8;
  display: flex;
  align-items: center;
  justify-content: center;
  pointer-events: none;
}

.ls-compact-deck {
  /* 與封面同寬一欄：歌名／歌手／規格／進度／控制左右緣對齊，欄寬置中 */
  width: min(100%, var(--ls-col-w));
  margin-inline: auto;
  display: flex;
  flex-direction: column;
  gap: clamp(4px, 1.2dvh, 8px);
  flex-shrink: 0;
}

.ls-transport-row {
  display: flex;
  align-items: center;
  /* 播放鍵居中對齊左欄中心 */
  justify-content: center;
  gap: clamp(12px, 3vw, 28px);
  width: 100%;
  /* 與直屏一致：進度列→播放鍵呼吸間距 */
  margin-top: 10px;
}

.ls-mini-btn {
  width: 38px;
  height: 38px;
  flex: none;
  aspect-ratio: 1;
  border-radius: 50%;
  border: 0;
  background: transparent;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}

.ls-play-btn {
  width: 48px;
  height: 48px;
  /* flex 收縮會把圓鈕擠成橢圓（真機），固定不收縮 */
  flex: none;
  aspect-ratio: 1;
  border-radius: 50%;
  border: 0;
  background: rgba(255, 255, 255, 0.94);
  color: #111116;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  box-shadow: 0 4px 14px rgba(0, 0, 0, 0.30);
}

.ls-scrub-hit {
  margin-top: 12px;
  padding: 6px 0;
  cursor: pointer;
  touch-action: none;
}

.ls-scrub-track {
  position: relative;
  height: 6px;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.24);
  overflow: hidden;
  transition: height 160ms var(--spring-ease);
}

.ls-scrub-track.is-scrubbing {
  height: 10px;
}

.ls-scrub-climax {
  position: absolute;
  top: 0;
  bottom: 0;
  background: rgba(176, 214, 255, 0.45);
  pointer-events: none;
}

.ls-scrub-fill {
  position: relative;
  z-index: 1;
  width: 100%;
  height: 100%;
  background: rgba(255, 255, 255, 0.95);
  border-radius: 999px;
  transform-origin: left center;
}

.ls-right-col {
  display: flex;
  flex-direction: column;
  min-height: 0;
  min-width: 0;
  height: 100%;
  overflow: hidden;
  /* 頂部工具列（詞軸／繁／音／封面矩陣／退出）浮在右上，
     歌詞區預留其高度，工具列不壓歌詞。 */
  padding-top: calc(max(var(--safe-top), 10px) + 38px);
}

/* Smooth Pure-GPU Internal Transitions for Landscape Studio */
.ls-stage-fade-enter-active,
.ls-pane-fade-enter-active {
  transition:
    opacity 220ms ease,
    transform 280ms var(--spring-ease);
}
.ls-stage-fade-leave-active,
.ls-pane-fade-leave-active {
  transition:
    opacity 140ms ease,
    transform 160ms ease;
}
.ls-stage-fade-enter-from {
  opacity: 0;
  transform: scale3d(0.97, 0.97, 1);
}
.ls-stage-fade-leave-to {
  opacity: 0;
  transform: scale3d(0.98, 0.98, 1);
}
.ls-pane-fade-enter-from {
  opacity: 0;
  transform: translate3d(0, 10px, 0);
}
.ls-pane-fade-leave-to {
  opacity: 0;
  transform: translate3d(0, -6px, 0);
}

.ls-art-swap-enter-active {
  transition:
    opacity 220ms ease,
    transform 290ms var(--spring-ease);
}
.ls-art-swap-leave-active {
  transition:
    opacity 130ms ease,
    transform 140ms ease;
}
.ls-art-swap-enter-from {
  opacity: 0;
  transform: scale3d(0.88, 0.88, 1);
}
.ls-art-swap-leave-to {
  opacity: 0;
  transform: scale3d(0.92, 0.92, 1);
}

/* 右上歌名歌手＋星號⋯；⋯選單毛玻璃卡 */
.ls-right-header {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  padding-bottom: 10px;
  flex-shrink: 0;
}
.ls-header-btn {
  width: 38px;
  height: 38px;
  flex: none;
  aspect-ratio: 1;
  border-radius: 50%;
  border: 0.5px solid rgba(255, 255, 255, 0.22);
  background: rgba(255, 255, 255, 0.14);
  backdrop-filter: blur(14px);
  display: inline-flex;
  align-items: center;
  justify-content: center;
}
.ls-menu-card {
  position: absolute;
  top: calc(100% + 8px);
  right: 0;
  z-index: 60;
  width: 210px;
  padding: 6px;
  border-radius: 18px;
  background: rgba(28, 28, 34, 0.55);
  backdrop-filter: blur(24px) saturate(1.6);
  border: 0.5px solid rgba(255, 255, 255, 0.22);
  box-shadow: 0 18px 44px rgba(0, 0, 0, 0.45);
}
.ls-menu-item {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 10px 12px;
  border: 0;
  border-radius: 12px;
  background: transparent;
  color: rgba(255, 255, 255, 0.94);
  font-size: 14px;
  font-weight: 550;
  text-align: left;
}
.ls-menu-item:active {
  background: rgba(255, 255, 255, 0.14);
}

/* ===== 1.0.8 橫屏 Duo 佈局（獨立實作）=====
   左欄右移＋封面自適應鋪滿左欄寬、右緣漸層融進右欄背景；
   進度條全欄寬、時間在條下兩端同寬對齊；
   傳輸列 space-between 貼齊欄寬，左下隨機鍵完整可見不被切；
   靜幀與動態影片同框（absolute inset:0＋contain 置中），
   播放/暫停不縮放切換不跳位；封面右下切換鈕保留。 */
.ls-left-col {
  width: 100%;
  justify-content: space-between;
}
.ls-art-stage,
.ls-compact-deck {
  width: 100%;
}
.ls-cover-card::after {
  content: '';
  position: absolute;
  inset: 0;
  z-index: 2;
  pointer-events: none;
  background: linear-gradient(90deg, transparent 76%, color-mix(in srgb, var(--fluid-3, #160f0b) 55%, transparent) 100%);
}
.ls-cover-media,
.ls-cover-card :deep(.motion-cover-anchor),
.ls-cover-card :deep(.motion-cover-video) {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: contain;
  object-position: center center;
}
.ls-scrub-block {
  width: 100%;
}
.ls-scrub-hit {
  width: 100%;
  box-sizing: border-box;
}
.ls-scrub-times {
  display: flex;
  align-items: center;
  justify-content: space-between;
  width: 100%;
  margin-top: 2px;
  font-size: 11.5px;
  font-weight: 500;
  color: rgba(255, 255, 255, 0.58);
}
.ls-transport-row {
  justify-content: space-between;
  gap: clamp(2px, 1.2vw, 28px);
  padding-inline: 2px;
  box-sizing: border-box;
}
.ls-transport-row .ls-mini-btn {
  width: clamp(30px, 9vw, 38px);
  height: auto;
}
.ls-transport-row .ls-play-btn {
  width: clamp(40px, 11vw, 48px);
  height: auto;
}

/* ===== 1.0.9 橫屏 Duo 全改 =====
   左邊全部去掉：左半封面鋪滿全高、右緣與下緣漸層融進右欄；
   右欄純歌詞；歌名/歌手/進度/規格/傳輸全部移到底部浮條。 */
.ls-split-grid { grid-template-columns: 50% 50%; gap: 0; padding: 0; }
.ls-left-col { position: relative; height: 100%; min-height: 0; }
.ls-art-stage { position: absolute; inset: 0; width: 100%; height: 100%; aspect-ratio: auto; margin: 0; }
.ls-art-holder { width: 100%; height: 100%; }
.ls-cover-card { border-radius: 0; border: 0; box-shadow: none; }
.ls-cover-media,
.ls-cover-card :deep(.motion-cover-anchor),
.ls-cover-card :deep(.motion-cover-video) { object-fit: cover; object-position: center center; }
.ls-cover-card::after {
  background:
    linear-gradient(90deg, transparent 58%, color-mix(in srgb, var(--fluid-3, #160f0b) 72%, transparent) 88%, var(--fluid-3, #160f0b) 100%),
    linear-gradient(0deg, color-mix(in srgb, var(--fluid-3, #160f0b) 82%, transparent) 0%, transparent 34%);
}
.ls-disc-ring { width: min(72%, 72dvh); aspect-ratio: 1; margin: auto; }
.ls-right-col { padding: calc(max(var(--safe-top), 10px) + 44px) clamp(20px, 3.5vw, 44px) 124px clamp(8px, 2vw, 28px); }
.ls-root.is-hud-hidden .ls-right-col { padding-top: clamp(14px, 3dvh, 28px); }
.ls-compact-deck {
  position: absolute; left: 50%; bottom: max(var(--safe-bottom), 14px);
  transform: translateX(-50%); z-index: 40;
  width: min(880px, calc(100vw - 32px)); margin: 0;
  display: grid;
  grid-template-columns: minmax(150px, 1fr) minmax(180px, 1.6fr) auto;
  grid-template-rows: auto auto;
  column-gap: clamp(14px, 2.5vw, 30px); row-gap: 2px; align-items: center;
  padding: 12px 20px; border-radius: 26px;
  background: rgba(22, 20, 24, 0.58);
  border: 0.5px solid rgba(255, 255, 255, 0.20);
  backdrop-filter: blur(22px) saturate(160%);
  -webkit-backdrop-filter: blur(22px) saturate(160%);
  box-shadow: 0 18px 44px rgba(0, 0, 0, 0.45);
}
.ls-compact-deck .title-badge-row { grid-column: 1; grid-row: 1; min-width: 0; }
.ls-compact-deck > div:nth-of-type(2) { grid-column: 1; grid-row: 2; min-width: 0; }
.ls-compact-deck .ls-scrub-block { grid-column: 2; grid-row: 1; }
.ls-compact-deck > div:has(> .np-capsule) { grid-column: 2; grid-row: 2; }
.ls-compact-deck .ls-transport-row { grid-column: 3; grid-row: 1 / span 2; width: auto; margin-top: 0; justify-content: flex-end; gap: clamp(4px, 1.2vw, 16px); }
.ls-compact-deck .spectrum-bars { display: none; }

/* ===== 1.0.12 橫屏 Duo 自適應（手機/平板）＋右歌詞填滿 =====
   浮條已移出左欄掛舞台根層，left:50% 以全屏置中（舊版在左欄內
   以左欄 50% 為準、寬度按全屏算，左右被裁切錯位）。
   右欄純歌詞填滿全高：星號/選單與底部浮條都浮在歌詞上，
   不再預留 124px 把歌詞擠成上半屏。平板左封面比例收窄、
   歌詞欄更寬，浮條加寬；手機浮條欄寬收斂不溢出。 */
.ls-split-grid { position: relative; grid-template-columns: 50% 50%; }
.ls-right-col {
  position: relative;
  padding: 0 clamp(20px, 3.5vw, 44px) 0 clamp(8px, 2vw, 28px);
}
.ls-root.is-hud-hidden .ls-right-col { padding-top: 0; }
.ls-right-header {
  position: absolute;
  top: calc(max(var(--safe-top), 10px) + 40px);
  right: clamp(16px, 3vw, 36px);
  z-index: 30;
  padding-bottom: 0;
}
.ls-compact-deck .ls-deck-title { grid-column: 1; grid-row: 1; min-width: 0; }
.ls-compact-deck .ls-deck-artist { grid-column: 1; grid-row: 2; min-width: 0; }
.ls-compact-deck .ls-deck-spec { grid-column: 2; grid-row: 2; }
.ls-compact-deck [data-landscape-badges] { display: none; }
@media (max-width: 899px) {
  .ls-compact-deck {
    width: calc(100vw - 24px);
    grid-template-columns: minmax(104px, 0.85fr) minmax(148px, 1.45fr) auto;
    column-gap: 12px;
    padding: 10px 14px;
    border-radius: 22px;
    bottom: max(var(--safe-bottom), 10px);
  }
  .ls-compact-deck .ls-transport-row { gap: 2px; }
  .ls-compact-deck .ls-mini-btn { width: 32px; height: 32px; }
  .ls-compact-deck .ls-play-btn { width: 42px; height: 42px; }
}
@media (min-width: 900px) {
  .ls-split-grid { grid-template-columns: 46% 54%; }
  .ls-compact-deck {
    width: min(980px, calc(100vw - 64px));
    grid-template-columns: minmax(190px, 1fr) minmax(260px, 1.7fr) auto;
    padding: 14px 24px;
    bottom: max(var(--safe-bottom), 20px);
  }
}
@media (min-width: 1200px) and (min-height: 640px) {
  .ls-split-grid { grid-template-columns: 44% 56%; }
}
.ls-queue-pane { padding-top: calc(max(var(--safe-top), 10px) + 84px); padding-bottom: 112px; }
.ls-root {
  background:
    radial-gradient(70% 110% at 82% 0%, var(--fluid-2, #2e1c12) 0%, transparent 55%),
    linear-gradient(100deg, var(--fluid-3, #160f0b) 0%, var(--fluid-3, #160f0b) 52%, #0d0a09 100%);
}
.ls-art-style-btn {
  left: max(var(--safe-left), 12px);
  right: auto;
  top: calc(max(var(--safe-top), 10px) + 2px);
  bottom: auto;
}
.ls-compact-deck { width: min(880px, calc(100vw - var(--safe-left) - var(--safe-right) - 32px)); }
@media (max-width: 899px) {
  .ls-compact-deck { width: calc(100vw - var(--safe-left) - var(--safe-right) - 24px); }
}
@media (min-width: 900px) {
  .ls-compact-deck { width: min(980px, calc(100vw - var(--safe-left) - var(--safe-right) - 64px)); }
}

/* ===== 1.0.13 橫屏浮條縮小變薄一行＋自動隱藏 =====
   舊版兩列約 110px 高佔下半屏且沒綁 HUD 永不隱藏。
   改單行薄條：歌名/歌手左（歌手小字同行）、進度中（時間條兩端同行）、
   規格小膠囊、傳輸右；高度約 54px。3 秒自動隱藏下滑淡出，
   點按畫面喚出（根層 click revealHud），左上切換鈕與右上星號選單同步。 */
.ls-compact-deck {
  grid-template-columns: minmax(120px, 0.9fr) minmax(170px, 1.7fr) auto auto;
  grid-template-rows: 1fr;
  column-gap: clamp(10px, 2vw, 22px); row-gap: 0;
  padding: 7px 16px; border-radius: 999px;
  transition: opacity 260ms ease, transform 300ms var(--spring-ease, ease);
}
.ls-compact-deck.is-hidden {
  opacity: 0; pointer-events: none;
  transform: translateX(-50%) translateY(calc(100% + 18px));
}
.ls-compact-deck .ls-deck-title { grid-column: 1; grid-row: 1; }
.ls-compact-deck .ls-deck-title .title-badge-row__title { font-size: 14px; }
.ls-compact-deck .ls-deck-title { transform: translateY(-8px); }
.ls-compact-deck .ls-deck-artist { grid-column: 1; grid-row: 1; transform: translateY(13px); }
.ls-compact-deck .ls-deck-artist button { font-size: 11px; line-height: 1.2; }
.ls-compact-deck .ls-scrub-block { grid-column: 2; grid-row: 1; display: flex; align-items: center; gap: 8px; }
.ls-compact-deck .ls-scrub-hit { flex: 1; min-width: 0; }
.ls-compact-deck .ls-scrub-times { display: contents; font-size: 11px; }
.ls-compact-deck .ls-scrub-times span:first-child { order: -1; }
.ls-compact-deck .ls-deck-spec { grid-column: 3; grid-row: 1; }
.ls-compact-deck .ls-deck-spec .np-capsule { padding: 3px 8px; font-size: 10.5px; }
.ls-compact-deck .ls-transport-row { grid-column: 4; grid-row: 1; gap: 2px; }
.ls-compact-deck .ls-mini-btn { width: 34px; height: 34px; }
.ls-compact-deck .ls-play-btn { width: 40px; height: 40px; }
.ls-art-style-btn { transition: opacity 240ms ease, transform 280ms var(--spring-ease, ease); }
.ls-art-style-btn.is-hidden { opacity: 0; pointer-events: none; transform: translateY(-8px); }
.ls-right-header { transition: opacity 240ms ease, transform 280ms var(--spring-ease, ease); }
.ls-right-header.is-hidden { opacity: 0; pointer-events: none; transform: translateY(-8px); }
@media (max-width: 899px) {
  .ls-compact-deck {
    grid-template-columns: minmax(84px, 0.8fr) minmax(120px, 1.5fr) auto;
    padding: 6px 12px;
  }
  .ls-compact-deck .ls-deck-spec { display: none; }
  .ls-compact-deck .ls-transport-row { grid-column: 3; }
  .ls-compact-deck .ls-mini-btn { width: 30px; height: 30px; }
  .ls-compact-deck .ls-play-btn { width: 36px; height: 36px; }
}
@media (min-width: 900px) {
  .ls-compact-deck { padding: 8px 20px; }
}

/* ===== 1.0.15 橫屏浮條像 Apple 縮小（真單行薄條）=====
   根因：舊覆寫層選擇器權重更高（> div:nth-of-type(2)／
   > div:has(> .np-capsule)），1.0.13 單行規則被蓋掉，歌手與
   規格被擠到第二列，再被 translateY 推出浮條外（歌手被切）。
   修：本層用雙 class 提高權重一次定案——浮條固定 58px 單行，
   歌名（列1靠下）／歌手（列2靠上）疊在條內左欄，進度／規格／
   傳輸跨兩列垂直置中同行，無 transform 硬湊。 */
.ls-compact-deck.ls-compact-deck {
  height: 58px; box-sizing: border-box;
  grid-template-columns: minmax(130px, 0.9fr) minmax(180px, 1.7fr) auto auto;
  grid-template-rows: 1fr 1fr;
  column-gap: clamp(12px, 2vw, 24px); row-gap: 0;
  padding: 6px 18px; border-radius: 999px; align-items: center;
}
.ls-compact-deck.ls-compact-deck .ls-deck-title {
  grid-column: 1; grid-row: 1; align-self: end; transform: none; min-width: 0;
}
.ls-compact-deck.ls-compact-deck .ls-deck-title .title-badge-row__title {
  font-size: 14px; line-height: 1.25;
}
.ls-compact-deck.ls-compact-deck > div.ls-deck-artist {
  grid-column: 1; grid-row: 2; align-self: start; transform: none; min-width: 0;
}
.ls-compact-deck.ls-compact-deck .ls-deck-artist button {
  font-size: 11.5px; line-height: 1.3;
}
.ls-compact-deck.ls-compact-deck .ls-scrub-block {
  grid-column: 2; grid-row: 1 / span 2; align-self: center;
  display: flex; align-items: center; gap: 10px; min-width: 0;
}
.ls-compact-deck.ls-compact-deck .ls-scrub-hit { flex: 1; min-width: 0; margin-top: 0; padding: 8px 0; }
.ls-compact-deck.ls-compact-deck .ls-scrub-times { display: contents; font-size: 11px; }
.ls-compact-deck.ls-compact-deck .ls-scrub-times span:first-child { order: -1; }
.ls-compact-deck.ls-compact-deck > div.ls-deck-spec {
  grid-column: 3; grid-row: 1 / span 2; align-self: center;
}
.ls-compact-deck.ls-compact-deck .ls-deck-spec .np-capsule { padding: 3px 9px; font-size: 10.5px; }
.ls-compact-deck.ls-compact-deck .ls-transport-row {
  grid-column: 4; grid-row: 1 / span 2; align-self: center;
  width: auto; margin-top: 0; justify-content: flex-end; gap: 2px;
}
.ls-compact-deck.ls-compact-deck .ls-mini-btn { width: 34px; height: 34px; }
.ls-compact-deck.ls-compact-deck .ls-play-btn { width: 42px; height: 42px; }
.ls-compact-deck.ls-compact-deck [data-landscape-badges],
.ls-compact-deck.ls-compact-deck .spectrum-bars { display: none; }
@media (max-width: 899px) {
  .ls-compact-deck.ls-compact-deck {
    height: 54px; padding: 5px 14px;
    grid-template-columns: minmax(96px, 0.85fr) minmax(130px, 1.5fr) auto;
  }
  .ls-compact-deck.ls-compact-deck > div.ls-deck-spec { display: none; }
  .ls-compact-deck.ls-compact-deck .ls-transport-row { grid-column: 3; }
  .ls-compact-deck.ls-compact-deck .ls-mini-btn { width: 30px; height: 30px; }
  .ls-compact-deck.ls-compact-deck .ls-play-btn { width: 38px; height: 38px; }
}

/* ===== 1.0.15 浮條再縮短變薄＋暫停鍵去圓圈＋右邊主色融合 =====
   真機：浮條寬 880–980px 幾乎全屏太長、58px 加白色圓形暫停鍵
   （42px 白底圓＋陰影）視覺太厚；歌名欄 0.9fr 太窄，Atmos 徽章
   擠壓歌名只剩「怪我只」；右邊背景 linear 硬停點＋封面遮罩實色
   收尾，在封面右緣形成一塊色塊直縫。
   修：浮條收至 min(680px, 78vw) 置中、高 46px；暫停鍵背景圓圈
   與陰影全去，只留白色圖示；歌名欄加寬（1.15fr）、進度欄收窄，
   歌名在徽章左側跑馬燈不被壓；右邊用專輯封面主色（--fluid-*，
   player palette 寫入根層）多層 radial 漸變融合，封面遮罩漸變
   到透明，不再有色塊直縫；HUD 隱藏加 visibility 真正消失。 */
.ls-root {
  background:
    radial-gradient(80% 120% at 84% 8%, color-mix(in srgb, var(--fluid-2, #223) 62%, transparent) 0%, transparent 62%),
    radial-gradient(70% 110% at 58% 96%, color-mix(in srgb, var(--fluid-1, #223) 48%, transparent) 0%, transparent 60%),
    linear-gradient(100deg,
      color-mix(in srgb, var(--fluid-3, #101418) 88%, black) 0%,
      color-mix(in srgb, var(--fluid-3, #101418) 72%, black) 46%,
      color-mix(in srgb, var(--fluid-2, #101418) 58%, black) 78%,
      color-mix(in srgb, var(--fluid-3, #101418) 80%, black) 100%);
}
.ls-cover-card::after {
  background:
    linear-gradient(90deg, transparent 52%, color-mix(in srgb, var(--fluid-3, #101418) 34%, transparent) 82%, color-mix(in srgb, var(--fluid-3, #101418) 58%, transparent) 100%),
    linear-gradient(0deg, color-mix(in srgb, var(--fluid-3, #101418) 52%, transparent) 0%, transparent 32%);
}
.ls-cover-card {
  position: relative; z-index: 0;
  -webkit-mask-image: linear-gradient(90deg, #000 52%, transparent 100%);
  mask-image: linear-gradient(90deg, #000 52%, transparent 100%);
}
/* 動態封面置底層，不遮浮條：封面/影片 z0，浮條 z60 永遠在上 */
.ls-cover-card :deep(.motion-cover-anchor),
.ls-cover-card :deep(.motion-cover-video) { z-index: 0; }
.ls-compact-deck.ls-compact-deck { z-index: 60; }
.ls-right-col { background: transparent; }
.ls-compact-deck.ls-compact-deck {
  width: min(680px, 78vw);
  height: 46px; padding: 3px 14px;
  grid-template-columns: minmax(158px, 1.15fr) minmax(128px, 1.25fr) auto auto;
  column-gap: clamp(10px, 1.6vw, 18px);
  bottom: max(var(--safe-bottom), 12px);
}
.ls-compact-deck.ls-compact-deck .ls-deck-title { gap: 5px; overflow: hidden; }
.ls-compact-deck.ls-compact-deck .ls-deck-title .title-badge-row__title {
  flex: 1 1 auto; min-width: 0; overflow: hidden;
  font-size: 13px; line-height: 1.2;
}
.ls-compact-deck.ls-compact-deck .ls-deck-title > :not(.title-badge-row__title) {
  flex: none; transform: scale(0.88); transform-origin: left center;
}
.ls-compact-deck.ls-compact-deck .ls-deck-artist button { font-size: 10.5px; line-height: 1.2; }
.ls-compact-deck.ls-compact-deck .ls-scrub-block { gap: 7px; }
.ls-compact-deck.ls-compact-deck .ls-scrub-times { font-size: 10px; }
.ls-compact-deck.ls-compact-deck .ls-deck-spec .np-capsule { padding: 2px 7px; font-size: 10px; }
.ls-compact-deck.ls-compact-deck .ls-transport-row { gap: 0; }
.ls-compact-deck.ls-compact-deck .ls-mini-btn { width: 30px; height: 30px; }
.ls-compact-deck.ls-compact-deck .ls-mini-btn svg { width: 21px; height: 21px; }
.ls-compact-deck.ls-compact-deck .ls-play-btn {
  width: 36px; height: 36px;
  background: transparent; box-shadow: none; border-radius: 0; color: #fff;
}
.ls-compact-deck.ls-compact-deck .ls-play-btn svg { width: 26px; height: 26px; }
.ls-corner-hud.is-hidden,
.ls-right-header.is-hidden,
.ls-art-style-btn.is-hidden { visibility: hidden; }
.ls-compact-deck.is-hidden {
  visibility: hidden;
  transition: opacity 260ms ease, transform 300ms var(--spring-ease, ease), visibility 0s 300ms;
}
@media (max-width: 899px) {
  .ls-compact-deck.ls-compact-deck {
    width: min(620px, calc(100vw - 72px));
    height: 44px; padding: 3px 12px;
    grid-template-columns: minmax(132px, 1.15fr) minmax(104px, 1.2fr) auto;
  }
  .ls-compact-deck.ls-compact-deck .ls-mini-btn { width: 28px; height: 28px; }
  .ls-compact-deck.ls-compact-deck .ls-play-btn { width: 34px; height: 34px; }
}

/* ===== 1.0.16 詞軸內容在詞軸下方展開 ===== */
.ls-offset-anchor { position: relative; display: inline-flex; }
.ls-offset-panel {
  position: absolute;
  top: calc(100% + 8px);
  left: 0;
  z-index: 60;
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 6px;
  border-radius: 999px;
  background: rgba(20, 20, 26, 0.42);
  backdrop-filter: blur(18px) saturate(1.5);
  border: 0.5px solid rgba(255, 255, 255, 0.22);
  box-shadow: 0 14px 36px rgba(0, 0, 0, 0.38);
  white-space: nowrap;
}

/* ===== 1.0.16 規格膠囊毛玻璃兩行置中，放歌名歌手旁 =====
   欄位改：歌名歌手 | 規格膠囊 | 進度 | 傳輸，膠囊緊貼歌名歌手右側；
   毛玻璃底＋金色字（承 B 金色），兩行置中對齊。 */
.ls-compact-deck.ls-compact-deck {
  grid-template-columns: minmax(150px, 1.1fr) auto minmax(120px, 1.2fr) auto;
}
.ls-compact-deck.ls-compact-deck > div.ls-deck-spec {
  grid-column: 2; grid-row: 1 / span 2; align-self: center; display: flex;
}
.ls-compact-deck.ls-compact-deck .ls-scrub-block { grid-column: 3; }
.ls-compact-deck.ls-compact-deck .ls-transport-row { grid-column: 4; }
.ls-compact-deck.ls-compact-deck .ls-deck-spec .np-capsule--frosted {
  height: 38px; padding: 4px 10px; border-radius: 14px;
  display: inline-flex; flex-direction: column; align-items: center; justify-content: center; gap: 1px;
  /* 1.0.26 規格膠囊漸變玻璃色（中性半透明、取消黃/金）、不加粗，上「24Bit 48kHz」下「ALAC」 */
  background: linear-gradient(135deg, rgba(255, 255, 255, 0.30), rgba(214, 224, 238, 0.13) 52%, rgba(126, 140, 166, 0.22));
  backdrop-filter: blur(16px) saturate(1.35);
  -webkit-backdrop-filter: blur(16px) saturate(1.35);
  border: 1px solid rgba(255, 255, 255, 0.34);
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.42), 0 4px 16px rgba(10, 14, 24, 0.22);
  color: #ffffff; text-align: center; font-weight: 500; text-shadow: 0 1px 2px rgba(0, 0, 0, 0.35);
}
/* 1.0.26 橫屏規格＋跳轉副歌同款漸變玻璃色（與直屏同款，中性無黃/金） */
.ls-deck-spec .np-capsule--gradient-glass {
  background: linear-gradient(135deg, rgba(255, 255, 255, 0.30), rgba(214, 224, 238, 0.13) 52%, rgba(126, 140, 166, 0.22));
  backdrop-filter: blur(16px) saturate(1.35);
  -webkit-backdrop-filter: blur(16px) saturate(1.35);
  color: #ffffff;
  border: 1px solid rgba(255, 255, 255, 0.34);
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.42), 0 4px 16px rgba(10, 14, 24, 0.22);
}
.ls-deck-spec .ls-chorus-pill { height: 38px; padding: 0 10px; border-radius: 14px; font-size: 11px; font-weight: 500; display: inline-flex; align-items: center; }
.ls-spec-row { display: block; font-size: 10px; line-height: 1.25; font-weight: 500; text-align: center; white-space: nowrap; }
@media (max-width: 899px) {
  .ls-compact-deck.ls-compact-deck {
    grid-template-columns: minmax(104px, 1fr) auto minmax(84px, 1.1fr) auto;
  }
  .ls-compact-deck.ls-compact-deck > div.ls-deck-spec { display: flex; }
  .ls-compact-deck.ls-compact-deck .ls-deck-spec .np-capsule--frosted { height: 36px; padding: 3px 8px; }
  .ls-spec-row { font-size: 9.5px; }
}

/* ===== 1.0.16 歌手名居中、規格字小一點 ===== */
.ls-compact-deck.ls-compact-deck .ls-deck-artist { justify-content: center; }
.ls-compact-deck.ls-compact-deck .ls-deck-artist button {
  flex: 0 1 auto; max-width: 100%; text-align: center; margin-inline: auto;
}
.ls-compact-deck.ls-compact-deck .ls-deck-artist .title-badge-row__title,
.ls-compact-deck.ls-compact-deck .ls-deck-artist [class*="marquee"] { text-align: center; }
.ls-spec-row { font-size: 8.5px; line-height: 1.3; letter-spacing: 0.01em; }
@media (max-width: 899px) { .ls-spec-row { font-size: 8px; } }

/* ===== 1.0.16 浮條再縮短 ===== */
.ls-compact-deck.ls-compact-deck {
  width: min(560px, 68vw);
  grid-template-columns: minmax(124px, 1fr) auto minmax(96px, 1.1fr) auto;
  column-gap: clamp(8px, 1.2vw, 12px); padding: 3px 12px;
}
@media (max-width: 899px) {
  .ls-compact-deck.ls-compact-deck {
    width: min(500px, calc(100vw - 96px));
    grid-template-columns: minmax(92px, 1fr) auto minmax(72px, 1fr) auto;
  }
}

/* ===== 1.0.17 右邊封面融合＋歌名右移 =====
   根因：右欄只有 --fluid 主色漸層，主色又取最鮮豔像素，
   淡粉封面右邊變一整塊深紅、與封面硬邊。修：同一張專輯圖
   模糊放大鋪滿全屏底層（左封面蓋其上、右欄透出模糊延伸），
   再疊主色漸層壓暗保歌詞可讀，左右同源融合無直縫。 */
.ls-root::before {
  content: '';
  position: absolute;
  inset: -60px;
  z-index: 0;
  background-image:
    linear-gradient(100deg, transparent 30%, color-mix(in srgb, var(--fluid-3, #101418) 42%, transparent) 62%, color-mix(in srgb, var(--fluid-3, #101418) 62%, transparent) 100%),
    var(--ls-cover-url, none);
  background-size: cover;
  background-position: center;
  filter: blur(56px) saturate(1.15) brightness(0.72);
  pointer-events: none;
}
.ls-root > * { position: relative; z-index: 1; }
.ls-root > .ls-corner-hud { position: absolute; z-index: 50; }
/* 歌名右移一點點（歌手居中同步右移） */
.ls-compact-deck.ls-compact-deck .ls-deck-title,
.ls-compact-deck.ls-compact-deck > div.ls-deck-artist { margin-left: 8px; }

/* ===== 1.0.20 浮條歌名歌手左對齊＋詞軸面板完整顯示 =====
   歌名歌手：取代 1.0.16「歌手名居中」——歌手改靠左，歌名在上、
   歌手在下，兩行左邊緣同為 margin-left:8px 對齊；規格兩行仍置中
   （.ls-spec-row text-align:center 不動）。
   詞軸面板根因：面板以詞軸按鈕左緣錨定（left:0）往右展開，
   五鈕寬約 300px，但詞軸左緣距畫面右緣只剩工具列其餘按鈕寬，
   +1s 被裁出右緣。修：改以詞軸按鈕右緣錨定（right:0）往左展開，
   面板仍在詞軸下方、右緣不超出按鈕右緣，五鈕完整可見。 */
.ls-compact-deck.ls-compact-deck .ls-deck-artist { justify-content: flex-start; }
.ls-compact-deck.ls-compact-deck .ls-deck-artist button {
  flex: 1 1 auto; max-width: 100%; text-align: left; margin-inline: 0;
}
.ls-compact-deck.ls-compact-deck .ls-deck-artist .title-badge-row__title,
.ls-compact-deck.ls-compact-deck .ls-deck-artist [class*="marquee"] { text-align: left; }
.ls-offset-panel {
  left: auto;
  right: 0;
  max-width: calc(100vw - 32px);
  box-sizing: border-box;
}
.ls-offset-panel .ls-chip-pill { flex: 0 0 auto; padding: 0 10px; }
/* ===== 1.0.21 橫屏浮條歌名完整 =====
   根因：來源膠囊 shrink-0 佔寬＋歌名欄 minmax(124px,1fr) 太窄，
   「別跟我說你沒事」被擠到只剩「沒事」。修：來源膠囊移除（上方
   template）、浮條略加寬、歌名欄加寬為第一優先，進度欄讓位；
   歌名仍溢出時跑馬燈完整捲動，不截斷。 */
.ls-compact-deck.ls-compact-deck {
  width: min(640px, 76vw);
  grid-template-columns: minmax(176px, 1.4fr) auto minmax(88px, 1fr) auto;
}
.ls-compact-deck.ls-compact-deck .ls-deck-title .title-badge-row__title { font-size: 14px; }
@media (max-width: 899px) {
  .ls-compact-deck.ls-compact-deck {
    width: min(560px, calc(100vw - 64px));
    grid-template-columns: minmax(132px, 1.35fr) auto minmax(64px, 0.9fr) auto;
  }
}
/* ===== 1.0.23 規格緊跟歌名右邊 =====
   根因：1.0.21 歌名欄 minmax(176px,1.4fr) 隨浮條拉伸，短歌名
   （畫出彩虹）後留一大段空位，規格欄被推到浮條中段。
   修：歌名欄改 fit-content(220px) 貼合歌名/歌手實際寬（長歌名
   上限 220px 內跑馬燈完整捲動），規格欄 auto 緊跟其右（欄距
   10px），多出寬度全給進度欄。規格金字無框無底兩行不動。 */
.ls-compact-deck.ls-compact-deck {
  grid-template-columns: fit-content(220px) auto minmax(88px, 1fr) auto;
  column-gap: 10px;
}
.ls-compact-deck.ls-compact-deck .ls-deck-title,
.ls-compact-deck.ls-compact-deck > div.ls-deck-artist { max-width: 220px; }
.ls-compact-deck.ls-compact-deck .ls-deck-title .title-badge-row__title { flex: 0 1 auto; }
.ls-compact-deck.ls-compact-deck .ls-deck-artist button { flex: 0 1 auto; }
.ls-compact-deck.ls-compact-deck > div.ls-deck-spec { justify-self: start; justify-content: flex-start; }
@media (max-width: 899px) {
  .ls-compact-deck.ls-compact-deck {
    grid-template-columns: fit-content(150px) auto minmax(64px, 1fr) auto;
  }
  .ls-compact-deck.ls-compact-deck .ls-deck-title,
  .ls-compact-deck.ls-compact-deck > div.ls-deck-artist { max-width: 150px; }
}

</style>

<style>
/* 1.0.18 融合真圖層（見上方說明） */
.ls-root::before { display: none !important; }
.ls-root > .ls-fusion-bg { position: absolute; inset: 0; z-index: 0; overflow: hidden; pointer-events: none; }
.ls-fusion-bg img { width: 100%; height: 100%; object-fit: cover; object-position: center; transform: scale(1.28) scaleX(-1); filter: blur(64px) saturate(1.45) brightness(0.98); opacity: 1; }
.ls-fusion-bg::after { content: ''; position: absolute; inset: 0; background: linear-gradient(90deg, rgba(0,0,0,0.06) 0%, transparent 36%, color-mix(in srgb, var(--fluid-3, #101418) 16%, transparent) 72%, color-mix(in srgb, var(--fluid-3, #101418) 30%, transparent) 100%), linear-gradient(0deg, rgba(0,0,0,0.30) 0%, transparent 34%); }
/* 1.0.26 左右融合無硬邊：左封面右緣寬漸隱（靜態 mask 52%→100%＋
   原生動態封面 fadeRight 42%），右邊同封面模糊延伸＋主色漸變壓暗，
   兩邊同源連續過渡，不再左右硬切一條直線。 */
.ls-fusion-bg img { filter: blur(64px) saturate(1.25) brightness(0.84); }
.ls-fusion-bg::after { background: linear-gradient(90deg, rgba(0,0,0,0.04) 0%, transparent 30%, color-mix(in srgb, var(--fluid-3, #101418) 26%, transparent) 62%, color-mix(in srgb, var(--fluid-3, #101418) 44%, transparent) 100%), linear-gradient(0deg, rgba(0,0,0,0.30) 0%, transparent 36%); }
.ls-cover-card { -webkit-mask-image: linear-gradient(90deg, #000 52%, transparent 100%); mask-image: linear-gradient(90deg, #000 52%, transparent 100%); }
/* 1.0.26 浮條最上不被動態封面擋：原生層對浮條挖洞（clipOutSelector），
   浮條中性漸變玻璃底、無金邊，縮短變薄（46px）暫停鍵無背景圓圈維持。 */
.ls-root .ls-compact-deck { z-index: 80; isolation: isolate; width: min(700px, 80vw); background: linear-gradient(135deg, rgba(34,38,50,0.86), rgba(18,20,28,0.80)); border: 1px solid rgba(255,255,255,0.22); backdrop-filter: blur(22px) saturate(1.35); -webkit-backdrop-filter: blur(22px) saturate(1.35); }
@media (max-width: 899px) { .ls-root .ls-compact-deck { width: min(600px, calc(100vw - 48px)); } }
</style>

<style scoped>
/* ===== 1.0.44 橫屏形式入口＋彩膠 ===== */
.ls-mode-switch {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}
.ls-mode-switch .ls-chip-pill.is-on {
  background: rgba(255, 255, 255, 0.94);
  color: #111116;
}
/* 彩膠舞台：左欄內置中，尺寸跟封面卡同框，不遮浮條／歌詞 */
.ls-vinyl-stage {
  position: relative;
  width: 100%;
  height: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
}
.ls-vinyl-disc {
  position: relative;
  width: min(100%, 92dvh);
  aspect-ratio: 1;
  max-height: 100%;
  border-radius: 50%;
  overflow: hidden;
  display: flex;
  align-items: center;
  justify-content: center;
  background:
    radial-gradient(circle at 32% 28%, var(--ls-vinyl-light) 0%, var(--ls-vinyl-base) 46%, var(--ls-vinyl-deep) 100%);
  box-shadow:
    0 22px 48px rgba(0, 0, 0, 0.52),
    0 0 0 1px rgba(255, 255, 255, 0.18),
    0 0 42px color-mix(in srgb, var(--ls-vinyl-base) 55%, transparent);
  animation: melune-vinyl-spin 14s linear infinite;
  will-change: transform;
}
.ls-vinyl-disc.is-paused {
  animation-play-state: paused;
}
.ls-vinyl-grooves {
  position: absolute;
  inset: 0;
  border-radius: 50%;
  background:
    repeating-radial-gradient(
      circle at center,
      transparent 0px,
      transparent 2px,
      color-mix(in srgb, var(--ls-vinyl-deep) 72%, transparent) 2.5px,
      transparent 4px
    );
}
.ls-vinyl-sheen {
  position: absolute;
  inset: 0;
  border-radius: 50%;
  pointer-events: none;
  background: conic-gradient(
    from 210deg,
    transparent 0deg,
    rgba(255, 255, 255, 0.22) 28deg,
    transparent 72deg,
    transparent 180deg,
    rgba(255, 255, 255, 0.14) 214deg,
    transparent 258deg
  );
}
.ls-vinyl-label {
  position: relative;
  z-index: 2;
  width: 42%;
  height: 42%;
  border-radius: 50%;
  overflow: hidden;
  background: var(--ls-vinyl-label);
  border: 2px solid rgba(255, 255, 255, 0.32);
  box-shadow: 0 0 0 5px color-mix(in srgb, var(--ls-vinyl-deep) 65%, transparent);
}
/* 唱針：右上支點，播放落針、暫停抬起 */
.ls-vinyl-arm {
  position: absolute;
  top: 2%;
  right: 4%;
  width: 46%;
  height: 46%;
  z-index: 5;
  pointer-events: none;
  transform-origin: 88% 12%;
  transform: rotate(-18deg);
  transition: transform 620ms var(--spring-ease, ease);
}
.ls-vinyl-arm.is-playing {
  transform: rotate(0deg);
}
.ls-vinyl-arm-pivot {
  position: absolute;
  top: 0;
  right: 0;
  width: 34px;
  height: 34px;
  border-radius: 50%;
  background: radial-gradient(circle at 35% 30%, #f4f4f6, #9a9aa4 62%, #55555f);
  box-shadow: 0 6px 16px rgba(0, 0, 0, 0.45);
}
.ls-vinyl-arm-rod {
  position: absolute;
  top: 15px;
  right: 15px;
  width: 5px;
  height: 62%;
  border-radius: 999px;
  background: linear-gradient(90deg, #d8d8de, #8b8b96);
  transform-origin: top center;
  transform: rotate(38deg);
  box-shadow: 0 4px 10px rgba(0, 0, 0, 0.35);
}
.ls-vinyl-arm-head {
  position: absolute;
  left: 46%;
  top: 54%;
  width: 26px;
  height: 15px;
  border-radius: 4px;
  background: linear-gradient(135deg, #2c2c33, #111116);
  border: 0.5px solid rgba(255, 255, 255, 0.35);
  transform: rotate(38deg);
}
@media (max-width: 900px) {
  .ls-mode-switch .ls-chip-pill {
    padding: 0 7px;
    font-size: 10px;
  }
}
</style>
