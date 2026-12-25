<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue';
import { usePlayerStore } from '@/stores/player';
import { useSettingsStore, type LyricRenderMode } from '@/stores/settings';
import { useI18n } from '@/i18n';
import { echoSystem } from '@/native/echoSystem';
import { advanceMonotonicLyricTime, findActiveLyricIndex } from '@/utils/lyricClock';
import {
  LYRIC_GRADIENT_TRANSITION_MS,
  lyricPaletteFromCover,
  pickRandomLyricHueOffset,
  smoothLyricHueOffset,
} from '@/utils/lyricPalette';
import {
  computeDesiredScrollY,
  hitTestLyricLine,
  layoutLyricLines,
  renderLyricCanvas,
  stepLineAlphas,
  type CanvasLyricDocumentLayout,
} from '@/utils/lyricCanvasEngine';
import { alignedPrefixCount, formatAlignTimestamp } from '@/services/playback/lyricAutoAlign';

const props = withDefaults(
  defineProps<{
    active: boolean;
    /** 未指定時吃設定「歌詞置中對齊」；舞台明確指定時以舞台為準。 */
    centered?: boolean;
    compact?: boolean;
    theme?: 'dark' | 'light';
    /** 字級覆寫（px）；未指定時吃設定滑桿值。 */
    fontSizePx?: number;
  }>(),
  {
    centered: undefined,
    compact: false,
    theme: 'dark',
    fontSizePx: undefined,
  },
);

const emit = defineEmits<{
  userScroll: [];
  tapBlank: [];
  lineSeek: [];
}>();

const player = usePlayerStore();
const settings = useSettingsStore();
const { t } = useI18n();

const effectiveRenderMode = computed<LyricRenderMode>(() =>
  settings.lyricRenderMode === 'line' ? 'line' : 'karaoke',
);
const effectiveCentered = computed(() => props.centered ?? settings.lyricCentered);
const effectiveFontSizePx = computed(() => props.fontSizePx ?? settings.lyricFontSizePx);

const currentTrackOffsetKey = computed(() => {
  const s = player.currentSong;
  return s ? (s.hash ? s.hash.toLowerCase() : s.id) : '';
});
const lyricOffsetMs = computed(() => settings.getLyricOffset(currentTrackOffsetKey.value));

// 1.0.41 靜態歌詞自動對時 UI 狀態（照效果圖）：對時中逐行列表＋
// 波形掃描＋進度＋取消；完成後徽章「已自動對時・行級」、點行
// 跳句（canvas 既有）、長按重新對時。
const alignStatus = computed(() => player.autoAlignStatus);
const alignTotal = computed(() => player.lyrics.lines.length);
const alignDoneCount = computed(() =>
  alignStatus.value === 'done'
    ? alignTotal.value
    : alignedPrefixCount(player.autoAlignStartsMs, player.currentTimeMs),
);
const alignCurrentIndex = computed(() =>
  Math.max(0, Math.min(alignTotal.value - 1, alignDoneCount.value - 1)),
);
const alignProgressPct = computed(() =>
  alignTotal.value > 0 ? Math.round((alignDoneCount.value / alignTotal.value) * 100) : 0,
);
const alignScanPct = computed(() => {
  const dur = player.durationMs || (player.currentSong?.duration || 0) * 1000;
  return dur > 0 ? Math.max(0, Math.min(100, (player.currentTimeMs / dur) * 100)) : 0;
});
const alignRowEls = new Map<number, HTMLElement>();
function setAlignRowEl(index: number, el: unknown) {
  if (el instanceof HTMLElement) alignRowEls.set(index, el);
  else alignRowEls.delete(index);
}
watch(alignCurrentIndex, (idx) => {
  if (alignStatus.value !== 'aligning' || !props.active) return;
  alignRowEls.get(idx)?.scrollIntoView({ block: 'center', behavior: 'smooth' });
});

// 長按重新對時（僅已自動對時狀態）：650ms 不移動觸發，觸發後
// 抑制隨後的點按跳句，避免長按完又跳走。
let longPressTimer: ReturnType<typeof setTimeout> | null = null;
let longPressFiredAt = 0;
function clearLongPress() {
  if (longPressTimer) {
    clearTimeout(longPressTimer);
    longPressTimer = null;
  }
}
function onAlignPointerDown() {
  if (alignStatus.value !== 'done') return;
  clearLongPress();
  longPressTimer = setTimeout(() => {
    longPressTimer = null;
    longPressFiredAt = Date.now();
    echoSystem.haptic('selection');
    player.restartAutoAlign();
  }, 650);
}

function getRawShiftedTimeMs(): number {
  return Math.max(0, player.getInterpolatedTimeMs() + lyricOffsetMs.value);
}

const viewportRef = ref<HTMLElement | null>(null);
const canvasRef = ref<HTMLCanvasElement | null>(null);

// Zero-DOM-diff Canvas Engine State
let ctx2d: CanvasRenderingContext2D | null = null;
let edgeMaskGradient: CanvasGradient | null = null;
let viewportW = 0;
let viewportH = 0;
let dpr = 1;
let docLayout: CanvasLyricDocumentLayout | null = null;
let lineAlphas = new Float32Array(0);

let activeIndex = -1;
let hoverIndex = -1;
let lastTouchEndAt = 0;

// Desktop hover timestamp seek badge (never rendered on touch!)
const hoverPreview = ref<{ visible: boolean; topPx: number; timeLabel: string }>({
  visible: false,
  topPx: 0,
  timeLabel: '',
});

function formatHoverMs(ms: number): string {
  const s = Math.max(0, Math.floor((ms || 0) / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
let displayTimeMs = -1;
let userScrolling = false;
let isTouching = false;
let scrollY = 0;

// 120Hz Critically-Damped Spring Scroller + Inertial Momentum
const SPRING_OMEGA = 10.5;
let springActive = false;
let springTargetY = 0;
let springVelocity = 0;
let inertiaVelocity = 0; // px/sec after touch release
let alphasConverging = false;

// 1.0.20 當前歌詞行隨機漸變：換行時隨機挑色相偏移目標（封面主色
// ±42°），1.4 秒 smoothstep 平滑過渡；灰階封面用隨機 fallback 色相。
// 系統「減少動態效果」開啟時不漸變，維持封面主色。
let gradientFromDeg = 0;
let gradientToDeg = 0;
let gradientStartAtMs = 0;
let gradientFallbackHueDeg = Math.random() * 360;
function gradientReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}
function currentGradientOffsetDeg(nowMs: number): number {
  if (gradientFromDeg === gradientToDeg) return gradientToDeg;
  const progress = (nowMs - gradientStartAtMs) / LYRIC_GRADIENT_TRANSITION_MS;
  if (progress >= 1) {
    gradientFromDeg = gradientToDeg;
    return gradientToDeg;
  }
  return smoothLyricHueOffset(gradientFromDeg, gradientToDeg, progress);
}
function gradientTransitioning(nowMs: number): boolean {
  return (
    gradientFromDeg !== gradientToDeg &&
    nowMs - gradientStartAtMs < LYRIC_GRADIENT_TRANSITION_MS
  );
}
function startNextLyricGradient(nowMs: number) {
  if (gradientReducedMotion()) {
    gradientFromDeg = 0;
    gradientToDeg = 0;
    return;
  }
  gradientFromDeg = currentGradientOffsetDeg(nowMs);
  gradientToDeg = pickRandomLyricHueOffset(Math.random, gradientToDeg);
  gradientStartAtMs = nowMs;
  ensureRafRunning();
}

let rafId = 0;
let lastRafNow = 0;
let scrollResumeTimer: ReturnType<typeof setTimeout> | null = null;
let resizeObserver: ResizeObserver | null = null;

// Touch tracking
let touchStartY = 0;
let touchStartX = 0;
let lastTouchY = 0;
let lastTouchTime = 0;
let didScrollGesture = false;

// Measure cache to avoid redundant ctx.measureText calls during relayout
const measureCache = new Map<string, number>();
function measureTextWidth(text: string, font: string): number {
  const key = `${font}|${text}`;
  const cached = measureCache.get(key);
  if (cached !== undefined) return cached;
  if (!ctx2d) return text.length * 14;
  if (ctx2d.font !== font) ctx2d.font = font;
  const w = ctx2d.measureText(text).width;
  if (measureCache.size > 4000) measureCache.clear();
  measureCache.set(key, w);
  return w;
}

function getMaxScrollY(): number {
  if (!docLayout) return 0;
  return Math.max(0, docLayout.totalHeight - viewportH);
}

function clampScrollY(y: number): number {
  return Math.max(0, Math.min(getMaxScrollY(), y));
}

function cancelMotion() {
  springActive = false;
  springVelocity = 0;
  inertiaVelocity = 0;
}

function rebuildEdgeMask() {
  if (!ctx2d || viewportH < 40) {
    edgeMaskGradient = null;
    return;
  }
  const grad = ctx2d.createLinearGradient(0, 0, 0, viewportH);
  grad.addColorStop(0, 'rgba(0, 0, 0, 0)');
  grad.addColorStop(0.04, 'rgba(0, 0, 0, 1)');
  grad.addColorStop(0.94, 'rgba(0, 0, 0, 1)');
  grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
  edgeMaskGradient = grad;
}

function rebuildLayout(snapToActive = false) {
  if (!canvasRef.value || viewportW < 40 || viewportH < 40) {
    docLayout = null;
    return;
  }
  if (!ctx2d) {
    ctx2d = canvasRef.value.getContext('2d', { alpha: true });
  }
  if (!ctx2d) return;

  const lines = player.lyrics.lines;
  docLayout = layoutLyricLines(
    lines,
    {
      viewportWidth: viewportW,
      viewportHeight: viewportH,
      fontSize: effectiveFontSizePx.value,
      showTranslation: settings.showTranslation,
      showRomanization: settings.showRomanization,
      compact: props.compact,
      centered: effectiveCentered.value,
      renderMode: effectiveRenderMode.value,
      fontWeight: settings.lyricFontWeight,
      fontFamily: settings.lyricFontFamily,
    },
    measureTextWidth,
  );

  if (lineAlphas.length !== lines.length) {
    lineAlphas = new Float32Array(lines.length);
  }
  if (lineAlphas.length > 0 && (snapToActive || !player.isPlaying)) {
    stepLineAlphas(
      lineAlphas,
      activeIndex,
      userScrolling,
      0.016,
      true,
    );
  }

  if (snapToActive && !userScrolling) {
    scrollY = computeDesiredScrollY(docLayout, activeIndex, viewportH);
    springTargetY = scrollY;
    cancelMotion();
  } else {
    scrollY = clampScrollY(scrollY);
  }
}

function syncCanvasResolution(forceSnap = false) {
  const host = viewportRef.value;
  const canvas = canvasRef.value;
  if (!host || !canvas) return;

  const rect = host.getBoundingClientRect();
  const nextW = Math.round(rect.width);
  const nextH = Math.round(rect.height);
  if (nextW < 20 || nextH < 20) return;

  const nextDpr = Math.min(typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1, 3);
  const changed = nextW !== viewportW || nextH !== viewportH || nextDpr !== dpr;
  if (!changed && docLayout) return;

  viewportW = nextW;
  viewportH = nextH;
  dpr = nextDpr;

  canvas.width = Math.round(viewportW * dpr);
  canvas.height = Math.round(viewportH * dpr);
  canvas.style.width = `${viewportW}px`;
  canvas.style.height = `${viewportH}px`;

  ctx2d = canvas.getContext('2d', { alpha: true });
  if (ctx2d) {
    ctx2d.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  rebuildEdgeMask();
  rebuildLayout(forceSnap || !userScrolling);
  drawNow();
}

function drawNow() {
  if (!ctx2d || !docLayout || viewportW < 20 || viewportH < 20) return;
  ctx2d.setTransform(dpr, 0, 0, dpr, 0, 0);
  renderLyricCanvas({
    ctx: ctx2d,
    doc: docLayout,
    viewportWidth: viewportW,
    viewportHeight: viewportH,
    scrollY,
    activeIndex,
    hoverIndex,
    theme: props.theme,
    userScrolling,
    nowMs: Math.max(0, displayTimeMs),
    alphas: lineAlphas,
    renderMode: effectiveRenderMode.value,
    edgeMaskGradient,
    // v2.5: cover-adaptive ink + Apple Duo distance blur on dark theme.
    colors:
      props.theme === 'dark'
        ? lyricPaletteFromCover(
            player.palette,
            currentGradientOffsetDeg(
              typeof performance !== 'undefined' ? performance.now() : Date.now(),
            ),
            gradientFallbackHueDeg,
          )
        : null,
    distanceBlur: props.theme === 'dark',
    lineProgress: player.autoAlignStatus === 'done',
  });
}

function scrollToActive(smooth = true) {
  if (userScrolling || !docLayout || viewportH < 20) return;
  const target = computeDesiredScrollY(docLayout, activeIndex, viewportH);
  if (!smooth || !props.active) {
    cancelMotion();
    scrollY = target;
    springTargetY = target;
    drawNow();
    return;
  }
  inertiaVelocity = 0;
  springTargetY = target;
  if (Math.abs(scrollY - target) < 0.6) {
    scrollY = target;
    springActive = false;
    springVelocity = 0;
    drawNow();
    return;
  }
  springActive = true;
  ensureRafRunning();
}

function syncClock(forceSnap = false): boolean {
  const rawMs = getRawShiftedTimeMs();
  displayTimeMs = forceSnap ? rawMs : advanceMonotonicLyricTime(displayTimeMs, rawMs, player.isPlaying);
  const nextIdx = findActiveLyricIndex(player.lyrics.lines, displayTimeMs, 90);
  if (nextIdx !== activeIndex) {
    activeIndex = nextIdx;
    alphasConverging = true;
    // 換行隨機漸變到下一個色相（封面主色 ±42°，平滑過渡不閃爍）
    if (nextIdx >= 0) {
      startNextLyricGradient(
        typeof performance !== 'undefined' ? performance.now() : Date.now(),
      );
    }
    scrollToActive(!forceSnap);
    return true;
  }
  return false;
}

function stepPhysics(dtSec: number) {
  const dt = Math.max(0.001, Math.min(0.05, dtSec));

  if (springActive && !userScrolling && !isTouching) {
    const x = scrollY - springTargetY;
    const f = 1 + 2 * dt * SPRING_OMEGA;
    const oo = SPRING_OMEGA * SPRING_OMEGA;
    const hoo = dt * oo;
    const hhoo = dt * hoo;
    const detInv = 1 / (f + hhoo);
    const nextX = (f * x + dt * springVelocity) * detInv;
    springVelocity = (springVelocity - hoo * x) * detInv;
    scrollY = springTargetY + nextX;
    if (Math.abs(nextX) < 0.45 && Math.abs(springVelocity) < 8) {
      scrollY = springTargetY;
      springActive = false;
      springVelocity = 0;
    }
  } else if (!isTouching && Math.abs(inertiaVelocity) > 12) {
    scrollY += inertiaVelocity * dt;
    const maxY = getMaxScrollY();
    if (scrollY < 0) {
      scrollY = 0;
      inertiaVelocity = 0;
    } else if (scrollY > maxY) {
      scrollY = maxY;
      inertiaVelocity = 0;
    } else {
      inertiaVelocity *= Math.exp(-5.4 * dt);
      if (Math.abs(inertiaVelocity) <= 12) inertiaVelocity = 0;
    }
  }

  if (lineAlphas.length) {
    alphasConverging = stepLineAlphas(
      lineAlphas,
      activeIndex,
      userScrolling,
      dt,
      false,
    );
  } else {
    alphasConverging = false;
  }
}

function needsRaf(): boolean {
  if (!props.active || !player.lyrics.lines.length) return false;
  const activeLineHasWords =
    activeIndex >= 0 && Boolean(player.lyrics.lines[activeIndex]?.words?.length);
  const mode = effectiveRenderMode.value;
  const needsLiveKaraoke = player.isPlaying && mode === 'karaoke' && activeLineHasWords;
  return (
    needsLiveKaraoke ||
    player.isPlaying ||
    springActive ||
    Math.abs(inertiaVelocity) > 12 ||
    alphasConverging ||
    gradientTransitioning(
      typeof performance !== 'undefined' ? performance.now() : Date.now(),
    )
  );
}

function stopRaf() {
  if (rafId) {
    cancelAnimationFrame(rafId);
    rafId = 0;
  }
  lastRafNow = 0;
}

function tick(now: number) {
  if (!needsRaf()) {
    stopRaf();
    return;
  }
  const dtSec = lastRafNow > 0 ? (now - lastRafNow) / 1000 : 1 / 120;
  lastRafNow = now;

  let lineChanged = false;
  if (player.isPlaying) {
    lineChanged = syncClock(false);
  }
  const wasMoving = springActive || Math.abs(inertiaVelocity) > 12 || alphasConverging;
  stepPhysics(dtSec);
  const activeHasWords = activeIndex >= 0 && Boolean(player.lyrics.lines[activeIndex]?.words?.length);
  const curMode = effectiveRenderMode.value;
  const needsLiveKaraoke = player.isPlaying && curMode === 'karaoke' && activeHasWords;
  if (
    needsLiveKaraoke ||
    (player.isPlaying && player.autoAlignStatus === 'done') ||
    lineChanged ||
    wasMoving ||
    springActive ||
    alphasConverging ||
    gradientTransitioning(now)
  ) {
    drawNow();
  }

  if (needsRaf()) {
    rafId = requestAnimationFrame(tick);
  } else {
    stopRaf();
  }
}

function ensureRafRunning() {
  if (rafId || !needsRaf()) return;
  lastRafNow = typeof performance !== 'undefined' ? performance.now() : 0;
  rafId = requestAnimationFrame(tick);
}

function snapToActiveNow() {
  userScrolling = false;
  if (scrollResumeTimer) {
    clearTimeout(scrollResumeTimer);
    scrollResumeTimer = null;
  }
  cancelMotion();
  displayTimeMs = -1;
  syncClock(true);
  void nextTick(() => {
    syncCanvasResolution(true);
    if (lineAlphas.length) {
      stepLineAlphas(lineAlphas, activeIndex, false, 0.016, true);
    }
    scrollToActive(false);
    drawNow();
    ensureRafRunning();
  });
}

function scheduleAutoResume() {
  if (scrollResumeTimer) clearTimeout(scrollResumeTimer);
  scrollResumeTimer = setTimeout(() => {
    scrollResumeTimer = null;
    userScrolling = false;
    alphasConverging = true;
    scrollToActive(true);
    ensureRafRunning();
  }, 3000);
}

// 雙指放大縮小字體（滿屏歌詞）：兩指距離比例即時調整
// lyricFontSizePx（16–36，與設定滑桿同一值、自動保存）。
const pinchFontPx = ref<number | null>(null);
let pinchStartDist = 0;
let pinchStartPx = 24;
let pinching = false;
let pinchIndicatorTimer: ReturnType<typeof setTimeout> | null = null;
function touchDistance(e: TouchEvent): number {
  const a = e.touches[0];
  const b = e.touches[1];
  if (!a || !b) return 0;
  return Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
}
function onTouchStart(e: TouchEvent) {
  if (e.touches.length === 2) {
    pinching = true;
    didScrollGesture = true;
    pinchStartDist = touchDistance(e);
    pinchStartPx = effectiveFontSizePx.value;
    pinchFontPx.value = pinchStartPx;
    return;
  }
  const t0 = e.touches[0];
  if (!t0) return;
  isTouching = true;
  cancelMotion();
  touchStartY = t0.clientY;
  touchStartX = t0.clientX;
  lastTouchY = t0.clientY;
  lastTouchTime = typeof performance !== 'undefined' ? performance.now() : Date.now();
  didScrollGesture = false;
}

function onTouchMove(e: TouchEvent) {
  if (pinching && e.touches.length === 2 && pinchStartDist > 0) {
    const ratio = touchDistance(e) / pinchStartDist;
    const next = Math.max(16, Math.min(36, Math.round(pinchStartPx * ratio)));
    if (next !== settings.lyricFontSizePx) settings.setLyricFontSizePx(next);
    pinchFontPx.value = next;
    return;
  }
  const t0 = e.touches[0];
  if (!t0 || !docLayout) return;
  const dyTotal = t0.clientY - touchStartY;
  const dxTotal = t0.clientX - touchStartX;
  if (!didScrollGesture && Math.abs(dyTotal) > 6 && Math.abs(dyTotal) >= Math.abs(dxTotal) * 0.75) {
    didScrollGesture = true;
    userScrolling = true;
    alphasConverging = true;
    emit('userScroll');
    scheduleAutoResume();
  }
  if (!didScrollGesture) return;

  const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const dtMs = Math.max(4, now - lastTouchTime);
  const deltaY = lastTouchY - t0.clientY;
  lastTouchY = t0.clientY;
  lastTouchTime = now;

  const maxY = getMaxScrollY();
  let nextY = scrollY + deltaY;
  if (nextY < 0) nextY = scrollY + deltaY * 0.28;
  else if (nextY > maxY) nextY = scrollY + deltaY * 0.28;
  scrollY = Math.max(-72, Math.min(maxY + 72, nextY));
  inertiaVelocity = (deltaY / dtMs) * 1000;
  drawNow();
  ensureRafRunning();
}

function onTouchEnd(e: TouchEvent) {
  if (pinching) {
    if (e.touches.length < 2) {
      pinching = false;
      didScrollGesture = false;
      if (pinchIndicatorTimer) clearTimeout(pinchIndicatorTimer);
      pinchIndicatorTimer = setTimeout(() => { pinchFontPx.value = null; }, 900);
    }
    lastTouchEndAt = Date.now();
    return;
  }
  lastTouchEndAt = Date.now();
  isTouching = false;
  const maxY = getMaxScrollY();
  if (scrollY < 0 || scrollY > maxY) {
    inertiaVelocity = 0;
    springTargetY = clampScrollY(scrollY);
    springActive = true;
    userScrolling = false;
    scheduleAutoResume();
    ensureRafRunning();
    return;
  }

  if (didScrollGesture) {
    didScrollGesture = false;
    inertiaVelocity = Math.max(-2400, Math.min(2400, inertiaVelocity));
    scheduleAutoResume();
    ensureRafRunning();
    return;
  }

  // Crisp Tap: hit-test Canvas line for instant seek or tapBlank to toggle HUD
  const t0 = e.changedTouches[0];
  if (!t0 || !canvasRef.value || !docLayout) {
    emit('tapBlank');
    return;
  }
  handlePointTap(t0.clientY);
}

function onTouchCancel() {
  isTouching = false;
  didScrollGesture = false;
  scrollY = clampScrollY(scrollY);
  inertiaVelocity = 0;
  drawNow();
}

function onCanvasClick(e: MouseEvent) {
  // Ignore synthetic click synthesized right after touchEnd; never block mouse clicks on Windows touch laptops!
  if (Date.now() - lastTouchEndAt < 450) return;
  handlePointTap(e.clientY);
}

function onCanvasMouseMove(e: MouseEvent) {
  if (Date.now() - lastTouchEndAt < 600) return;
  const canvas = canvasRef.value;
  if (!canvas || !docLayout) return;
  const rect = canvas.getBoundingClientRect();
  const localY = e.clientY - rect.top;
  const hit = hitTestLyricLine(docLayout, localY + scrollY, 10);
  const nextHover = hit ? hit.index : -1;
  if (hit && player.lyrics.lines[hit.index]) {
    const lineMs = Math.max(0, player.lyrics.lines[hit.index].startMs - lyricOffsetMs.value);
    const centerY = hit.y - scrollY + Math.min(hit.height * 0.5, 20);
    hoverPreview.value = {
      visible: centerY > 24 && centerY < viewportH - 24,
      topPx: Math.round(centerY),
      timeLabel: formatHoverMs(lineMs),
    };
  } else if (hoverPreview.value.visible) {
    hoverPreview.value = { visible: false, topPx: 0, timeLabel: '' };
  }
  if (nextHover !== hoverIndex) {
    hoverIndex = nextHover;
    drawNow();
  }
}

function onCanvasMouseLeave() {
  if (hoverPreview.value.visible) {
    hoverPreview.value = { visible: false, topPx: 0, timeLabel: '' };
  }
  if (hoverIndex !== -1) {
    hoverIndex = -1;
    drawNow();
  }
}

let tapGuardUntilPerf = 0;
let tapPulseTimer: ReturnType<typeof setTimeout> | null = null;

function handlePointTap(clientY: number) {
  if (Date.now() - longPressFiredAt < 800) return;
  const canvas = canvasRef.value;
  if (!canvas || !docLayout) {
    emit('tapBlank');
    return;
  }
  const rect = canvas.getBoundingClientRect();
  const localY = clientY - rect.top;

  const hit = hitTestLyricLine(docLayout, localY + scrollY, 14);
  if (!hit) {
    emit('tapBlank');
    return;
  }
  const line = player.lyrics.lines[hit.index];
  if (!line) {
    emit('tapBlank');
    return;
  }
  echoSystem.haptic('selection');
  userScrolling = false;
  if (scrollResumeTimer) {
    clearTimeout(scrollResumeTimer);
    scrollResumeTimer = null;
  }
  tapGuardUntilPerf = (typeof performance !== 'undefined' ? performance.now() : Date.now()) + 1200;
  displayTimeMs = line.startMs;
  const targetAudioMs = Math.max(0, line.startMs - lyricOffsetMs.value);
  void player.seek(targetAudioMs, { autoResume: true });
  activeIndex = hit.index;
  hoverIndex = hit.index;
  if (tapPulseTimer) clearTimeout(tapPulseTimer);
  tapPulseTimer = setTimeout(() => {
    tapPulseTimer = null;
    if (hoverIndex === hit.index) {
      hoverIndex = -1;
      drawNow();
    }
  }, 220);
  alphasConverging = true;
  scrollToActive(true);
  drawNow();
  ensureRafRunning();
  emit('lineSeek');
}

function onWheel(e: WheelEvent) {
  if (!docLayout) return;
  cancelMotion();
  userScrolling = true;
  alphasConverging = true;
  emit('userScroll');
  scrollY = clampScrollY(scrollY + e.deltaY * 0.85);
  scheduleAutoResume();
  drawNow();
  ensureRafRunning();
}

watch(
  () => [props.active, player.isPlaying],
  ([isActive]) => {
    if (isActive) {
      syncClock(!player.isPlaying);
      void nextTick(() => {
        syncCanvasResolution(false);
        drawNow();
        ensureRafRunning();
      });
    } else {
      cancelMotion();
      stopRaf();
    }
  },
  { immediate: true },
);

watch(
  () => player.currentTimeMs,
  () => {
    if (!props.active) return;
    const nowPerf = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const rawMs = getRawShiftedTimeMs();
    if (nowPerf < tapGuardUntilPerf && Math.abs(rawMs - displayTimeMs) > 1500) {
      return;
    }
    if (!player.isPlaying) {
      syncClock(true);
      drawNow();
      return;
    }
    if (displayTimeMs < 0 || Math.abs(rawMs - displayTimeMs) > 450) {
      syncClock(true);
      drawNow();
    }
  },
);

watch(lyricOffsetMs, () => {
  displayTimeMs = -1;
  syncClock(true);
  if (props.active) {
    userScrolling = false;
    scrollToActive(true);
    drawNow();
    ensureRafRunning();
  }
});

watch(
  () => [
    player.lyrics.lines,
    effectiveFontSizePx.value,
    effectiveCentered.value,
    settings.showTranslation,
    settings.showRomanization,
    effectiveRenderMode.value,
    settings.lyricFontWeight,
    settings.lyricFontFamily,
    props.compact,
    props.theme,
  ],
  () => {
    cancelMotion();
    displayTimeMs = -1;
    void nextTick(() => {
      rebuildLayout(true);
      if (props.active) {
        snapToActiveNow();
        drawNow();
      }
    });
  },
);

watch(
  () => props.active,
  (isActive) => {
    if (isActive) snapToActiveNow();
  },
  { immediate: true },
);

// Cover palette arrives async after a track switch: repaint with the new
// album's lyric ink even while paused (no rAF running then).
watch(
  () => player.palette,
  () => {
    // 換專輯重挑灰階封面用的隨機 fallback 色相
    gradientFallbackHueDeg = Math.random() * 360;
    if (props.active) drawNow();
  },
);

onMounted(() => {
  if (props.active) {
    snapToActiveNow();
  }
  if (typeof ResizeObserver !== 'undefined' && viewportRef.value) {
    resizeObserver = new ResizeObserver(() => {
      if (props.active) {
        syncCanvasResolution(false);
      }
    });
    resizeObserver.observe(viewportRef.value);
  }
});

onUnmounted(() => {
  cancelMotion();
  stopRaf();
  if (scrollResumeTimer) clearTimeout(scrollResumeTimer);
  if (tapPulseTimer) clearTimeout(tapPulseTimer);
  resizeObserver?.disconnect();
  resizeObserver = null;
});
</script>

<template>
  <!-- Hardware 2D Canvas 120Hz Zero-Flicker Lyric Viewport -->
  <div
    ref="viewportRef"
    class="krc-viewport"
    data-canvas-lyrics
    @pointerdown="onAlignPointerDown"
    @pointermove="clearLongPress"
    @pointerup="clearLongPress"
    @pointercancel="clearLongPress"
    @contextmenu.prevent
  >
    <div v-if="player.lyricsLoading" class="krc-empty">
      <div class="krc-dots">
        <span /><span /><span />
      </div>
    </div>

    <div v-else-if="!player.lyrics.lines.length" class="krc-empty" @click="emit('tapBlank')">
      <p
        class="text-[20px] font-bold tracking-tight"
        :class="props.theme === 'light' ? 'text-[var(--text-primary)]/80' : 'text-white/78'"
      >
        {{ t('lyrics.none') }}
      </p>
      <p
        class="text-[13.5px] mt-2"
        :class="props.theme === 'light' ? 'text-[var(--text-secondary)]' : 'text-white/46'"
      >
        {{ t('lyrics.noneSub') }}
      </p>
    </div>

    <canvas
      v-show="!player.lyricsLoading && player.lyrics.lines.length > 0"
      ref="canvasRef"
      class="krc-canvas"
      @touchstart.passive="onTouchStart"
      @touchmove.passive="onTouchMove"
      @touchend.passive="onTouchEnd"
      @touchcancel.passive="onTouchCancel"
      @wheel.passive="onWheel"
      @mousemove="onCanvasMouseMove"
      @mouseleave="onCanvasMouseLeave"
      @click="onCanvasClick"
    />

    <!-- 1.0.41 自動對時：靜態／取消徽章＋手動開始 -->
    <div
      v-if="(alignStatus === 'static' || alignStatus === 'cancelled') && alignTotal > 0"
      class="krc-align-badge-row"
      data-auto-align-static
    >
      <span class="krc-align-badge is-static">靜態歌詞・尚未對時</span>
      <button type="button" class="krc-align-start-btn" @click.stop="player.startAutoAlign()">
        開始自動對時
      </button>
    </div>

    <!-- 1.0.41 自動對時完成徽章＋操作提示（長按重新對時） -->
    <template v-if="alignStatus === 'done' && alignTotal > 0">
      <div class="krc-align-badge-row" data-auto-align-done>
        <span class="krc-align-badge is-done">已自動對時・行級</span>
      </div>
      <div class="krc-align-hint">點任一行跳到該句・長按重新對時</div>
    </template>

    <!-- 1.0.41 對時中面板：逐行時間戳／—、波形掃描、進度、可取消 -->
    <div
      v-if="alignStatus === 'aligning' && alignTotal > 0"
      class="krc-align-panel"
      data-auto-align-panel
      @touchstart.stop
      @touchmove.stop
      @touchend.stop
      @click.stop
    >
      <div class="krc-align-badge-row is-panel">
        <span class="krc-align-badge is-static">靜態歌詞・尚未對時</span>
      </div>
      <div class="krc-align-list">
        <div
          v-for="(line, i) in player.lyrics.lines"
          :key="i"
          :ref="(el) => setAlignRowEl(i, el)"
          class="krc-align-row"
          :class="{
            'is-current': i === alignCurrentIndex && alignDoneCount > 0,
            'is-done': i < alignDoneCount,
          }"
        >
          <span class="krc-align-row-main">
            <span class="krc-align-row-text">{{ line.text }}</span>
            <span
              v-if="settings.showRomanization && line.romanization"
              class="krc-align-row-sub"
            >{{ line.romanization }}</span>
            <span
              v-if="settings.showTranslation && line.translation"
              class="krc-align-row-sub"
            >{{ line.translation }}</span>
          </span>
          <span class="krc-align-row-time tabular-nums">{{
            i < alignDoneCount
              ? formatAlignTimestamp(player.autoAlignStartsMs[i] ?? line.startMs)
              : '—'
          }}</span>
        </div>
      </div>
      <div class="krc-align-wave" aria-hidden="true">
        <span
          v-for="(bar, i) in player.autoAlignWaveform"
          :key="i"
          class="krc-align-wave-bar"
          :class="{ 'is-scanned': ((i + 0.5) / player.autoAlignWaveform.length) * 100 <= alignScanPct }"
          :style="{ height: `${Math.max(10, Math.round(bar * 100))}%` }"
        />
        <span class="krc-align-scan" :style="{ left: `${alignScanPct}%` }" />
      </div>
      <div class="krc-align-progress-pill">
        正在自動對時… 已對齊 {{ alignDoneCount }} / {{ alignTotal }} 行
      </div>
      <div class="krc-align-progress-track">
        <div class="krc-align-progress-fill" :style="{ width: `${alignProgressPct}%` }" />
      </div>
      <p class="krc-align-note">依人聲起點逐行對齊，播到哪亮到哪・裝置端對時，不聯網</p>
      <button type="button" class="krc-align-cancel-btn" @click.stop="player.cancelAutoAlign()">
        取消對時
      </button>
    </div>

    <div v-if="pinchFontPx !== null" class="krc-pinch-indicator" data-lyric-pinch-indicator>
      {{ pinchFontPx }} px
    </div>

    <!-- Desktop Hover Timestamp Seek Indicator Pill (Click anywhere on hovered line to seek) -->
    <div
      v-if="hoverPreview.visible"
      class="krc-hover-seek-pill pointer-events-none"
      :class="props.theme === 'light' ? 'is-light' : 'is-dark'"
      :style="{ top: `${hoverPreview.topPx}px` }"
      data-lyric-hover-seek-pill
    >
      <span class="krc-hover-seek-dot">▶</span>
      <span class="tabular-nums">{{ hoverPreview.timeLabel }}</span>
    </div>
  </div>
</template>

<style scoped>
.krc-viewport {
  position: relative;
  width: 100%;
  height: 100%;
  overflow: hidden;
  user-select: none;
}

.krc-pinch-indicator {
  position: absolute;
  left: 50%;
  top: 18px;
  transform: translateX(-50%);
  padding: 6px 14px;
  border-radius: 999px;
  background: rgba(16, 16, 22, 0.62);
  color: #fff;
  font-size: 13px;
  font-weight: 700;
  pointer-events: none;
  z-index: 5;
}
.krc-canvas {
  display: block;
  width: 100%;
  height: 100%;
  touch-action: none;
  cursor: pointer;
}

.krc-empty {
  height: 100%;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  text-align: center;
  padding: 0 28px;
}

.krc-dots {
  display: flex;
  gap: 8px;
}

.krc-dots span {
  width: 9px;
  height: 9px;
  border-radius: 50%;
  background: rgba(255, 255, 255, 0.6);
  animation: krc-pulse 1.2s ease-in-out infinite;
}

.krc-dots span:nth-child(2) {
  animation-delay: 0.2s;
}

.krc-dots span:nth-child(3) {
  animation-delay: 0.4s;
}

.krc-hover-seek-pill {
  position: absolute;
  right: 12px;
  transform: translateY(-50%);
  height: 24px;
  padding: 0 9px;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 700;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  -webkit-backdrop-filter: blur(12px);
  backdrop-filter: blur(12px);
  transition: top 110ms cubic-bezier(0.22, 1, 0.36, 1), opacity 140ms ease;
  z-index: 4;
}

.krc-hover-seek-pill.is-dark {
  background: rgba(255, 255, 255, 0.16);
  border: 1px solid rgba(255, 255, 255, 0.22);
  color: rgba(255, 255, 255, 0.94);
}

.krc-hover-seek-pill.is-light {
  background: rgba(15, 23, 42, 0.08);
  border: 1px solid rgba(15, 23, 42, 0.12);
  color: var(--text-primary);
}

.krc-hover-seek-dot {
  font-size: 8.5px;
  opacity: 0.85;
}

/* 1.0.41 自動對時（照效果圖：深色融合底上青綠強調） */
.krc-align-badge-row {
  position: absolute;
  top: 14px;
  left: 20px;
  z-index: 6;
  display: flex;
  align-items: center;
  gap: 8px;
  pointer-events: none;
}
.krc-align-badge-row.is-panel {
  position: static;
  padding: 16px 20px 4px;
}
.krc-align-badge {
  padding: 6px 14px;
  border-radius: 999px;
  font-size: 13px;
  font-weight: 700;
  color: rgba(255, 255, 255, 0.92);
  background: rgba(255, 255, 255, 0.16);
  -webkit-backdrop-filter: blur(12px);
  backdrop-filter: blur(12px);
}
.krc-align-badge.is-done {
  background: rgba(13, 148, 136, 0.92);
  color: #fff;
}
.krc-align-start-btn {
  pointer-events: auto;
  padding: 6px 14px;
  border: 0;
  border-radius: 999px;
  font-size: 13px;
  font-weight: 700;
  color: #fff;
  background: rgba(13, 148, 136, 0.92);
  cursor: pointer;
}
.krc-align-hint {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 12px;
  z-index: 6;
  text-align: center;
  font-size: 12.5px;
  color: rgba(255, 255, 255, 0.62);
  pointer-events: none;
}
.krc-align-panel {
  position: absolute;
  inset: 0;
  z-index: 7;
  display: flex;
  flex-direction: column;
  background: rgba(8, 24, 28, 0.55);
  -webkit-backdrop-filter: blur(6px);
  backdrop-filter: blur(6px);
}
.krc-align-list {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 10px 20px;
  touch-action: pan-y;
  scrollbar-width: none;
}
.krc-align-list::-webkit-scrollbar {
  display: none;
}
.krc-align-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 10px 14px;
  border-radius: 14px;
  color: rgba(255, 255, 255, 0.58);
  font-size: 21px;
  font-weight: 600;
  line-height: 1.35;
}
.krc-align-row.is-done {
  color: rgba(255, 255, 255, 0.82);
}
.krc-align-row.is-current {
  color: #fff;
  font-weight: 800;
  background: rgba(255, 255, 255, 0.16);
}
.krc-align-row-main {
  display: flex;
  flex-direction: column;
  min-width: 0;
}
.krc-align-row-sub {
  font-size: 13px;
  font-weight: 500;
  color: rgba(255, 255, 255, 0.55);
  margin-top: 2px;
}
.krc-align-row-time {
  flex-shrink: 0;
  font-size: 14px;
  font-weight: 600;
  color: rgba(153, 246, 228, 0.85);
}
.krc-align-wave {
  position: relative;
  display: flex;
  align-items: center;
  gap: 3px;
  height: 72px;
  margin: 8px 20px 0;
  padding: 10px 16px;
  border-radius: 18px;
  background: rgba(0, 0, 0, 0.38);
  overflow: hidden;
}
.krc-align-wave-bar {
  flex: 1;
  min-height: 6px;
  border-radius: 999px;
  background: rgba(148, 184, 190, 0.55);
}
.krc-align-wave-bar.is-scanned {
  background: #5eead4;
}
.krc-align-scan {
  position: absolute;
  top: 6px;
  bottom: 6px;
  width: 2px;
  background: rgba(255, 255, 255, 0.92);
}
.krc-align-progress-pill {
  align-self: flex-start;
  margin: 16px 20px 0;
  padding: 7px 16px;
  border-radius: 999px;
  background: rgba(13, 148, 136, 0.95);
  color: #fff;
  font-size: 14px;
  font-weight: 700;
}
.krc-align-progress-track {
  height: 6px;
  margin: 14px 20px 0;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.22);
  overflow: hidden;
}
.krc-align-progress-fill {
  height: 100%;
  border-radius: 999px;
  background: #5eead4;
  transition: width 300ms ease;
}
.krc-align-note {
  margin: 14px 20px 0;
  font-size: 13.5px;
  color: rgba(255, 255, 255, 0.72);
}
.krc-align-cancel-btn {
  margin: 16px 20px 22px;
  padding: 15px;
  border: 0;
  border-radius: 16px;
  background: rgba(255, 255, 255, 0.16);
  color: #fff;
  font-size: 16px;
  font-weight: 700;
  cursor: pointer;
}

@keyframes krc-pulse {
  0%, 80%, 100% { opacity: 0.3; transform: scale(0.82); }
  40% { opacity: 1; transform: scale(1.1); }
}
</style>
