// 音質分析（參考 Poweramp Audio Analysis 功能結構獨立實作）：
// 資料全部來自真實播放遙測——原生頻譜 tap、BS.1770 響度遙測、
// 解碼規格；峰值／動態範圍由頻譜與響度推估並誠實標示為估計，
// 不做假動畫、沒資料就顯示待檢測。

export interface AudioAnalysisInput {
  /** 原生頻譜 tap 的即時頻段能量（0..1） */
  spectrum: number[];
  measuredLufs: number;
  integratedLufs: number;
  targetLufs: number;
  appliedGainDb: number;
  levelingEnabled: boolean;
}

export interface AudioAnalysisResult {
  /** 即時峰值估計（dBFS，由頻譜最大頻段推估） */
  peakDbfs: number | null;
  /** 動態範圍估計（峰值 − 整合響度，dB） */
  dynamicRangeDb: number | null;
  /** 頻譜重心位置 0..1（低頻→高頻），無訊號為 null */
  spectralCentroid: number | null;
  hasSignal: boolean;
}

export function analyzeAudio(input: AudioAnalysisInput): AudioAnalysisResult {
  const bins = (input.spectrum || []).map((v) =>
    Math.max(0, Math.min(1, Number(v) || 0)),
  );
  const peak = bins.length ? Math.max(...bins) : 0;
  const hasSignal = peak > 0.001;
  const peakDbfs = hasSignal ? 20 * Math.log10(peak) : null;
  const integrated = Number(input.integratedLufs);
  const dynamicRangeDb =
    peakDbfs !== null && Number.isFinite(integrated) && integrated > -70
      ? Math.max(0, peakDbfs - integrated)
      : null;
  let centroid: number | null = null;
  if (hasSignal && bins.length > 1) {
    let weighted = 0;
    let total = 0;
    bins.forEach((v, i) => {
      weighted += v * (i / (bins.length - 1));
      total += v;
    });
    centroid = total > 0 ? weighted / total : null;
  }
  return { peakDbfs, dynamicRangeDb, spectralCentroid: centroid, hasSignal };
}

export function formatDb(value: number | null, digits = 1): string {
  if (value === null || !Number.isFinite(value)) return '待檢測';
  return `${value.toFixed(digits)} dB`;
}

export function formatLufs(value: number): string {
  if (!Number.isFinite(value) || value <= -70) return '待檢測';
  return `${value.toFixed(1)} LUFS`;
}

/**
 * 邊播邊算的累積響度（整合響度／動態範圍）：原生唯讀 tap
 * 播放中持續累積，顯示目前累積值＋已分析進度，不用播完、
 * 不寫待檢測。動態範圍＝累積峰值 − 整合響度（peak-to-loudness）。
 * analyzedMs 缺失（桌面舊橋接）時以播放位置估進度。
 */
export interface CumulativeLoudness {
  integratedLufs: number | null;
  peakDbfs: number | null;
  dynamicRangeDb: number | null;
  analyzedMs: number;
  /** 已分析比例 0..1（分母為歌曲長度，未知時 0）。 */
  progress: number;
}

export function cumulativeLoudness(input: {
  integratedLufs: number;
  peakDbfs?: number;
  analyzedMs?: number;
  durationMs: number;
  positionMs?: number;
}): CumulativeLoudness {
  const analyzedMs = Math.max(
    0,
    Number.isFinite(input.analyzedMs)
      ? Number(input.analyzedMs)
      : Math.max(0, Number(input.positionMs) || 0),
  );
  const integrated = Number(input.integratedLufs);
  const integratedLufs =
    analyzedMs > 0 && Number.isFinite(integrated) && integrated > -70
      ? integrated
      : null;
  const peak = Number(input.peakDbfs);
  const peakDbfs =
    analyzedMs > 0 && Number.isFinite(peak) && peak > -70 ? peak : null;
  const dynamicRangeDb =
    integratedLufs !== null && peakDbfs !== null
      ? Math.max(0, peakDbfs - integratedLufs)
      : null;
  const durationMs = Math.max(0, Number(input.durationMs) || 0);
  const progress =
    durationMs > 0 ? Math.min(1, analyzedMs / durationMs) : 0;
  return { integratedLufs, peakDbfs, dynamicRangeDb, analyzedMs, progress };
}

export function formatAnalyzedMs(ms: number): string {
  const totalSec = Math.floor(Math.max(0, ms) / 1000);
  const min = Math.floor(totalSec / 60);
  const sec = totalSec % 60;
  return `${min}:${String(sec).padStart(2, '0')}`;
}

/** 累積值＋進度標籤；尚無累積時明說累積中，永不寫待檢測。 */
export function formatCumulativeLoudness(c: CumulativeLoudness): string {
  const pct = Math.round(c.progress * 100);
  if (c.integratedLufs === null) {
    return c.analyzedMs > 0
      ? `累積中 · 已分析 ${formatAnalyzedMs(c.analyzedMs)}（${pct}%）`
      : '累積中 · 0%（播放後即時計算）';
  }
  return `${c.integratedLufs.toFixed(1)} LUFS · 已分析 ${formatAnalyzedMs(c.analyzedMs)}（${pct}%）`;
}

export function formatCumulativeDynamicRange(c: CumulativeLoudness): string {
  const pct = Math.round(c.progress * 100);
  if (c.dynamicRangeDb === null) {
    return c.analyzedMs > 0
      ? `累積中 · 已分析 ${formatAnalyzedMs(c.analyzedMs)}（${pct}%）`
      : '累積中 · 0%（播放後即時計算）';
  }
  return `${c.dynamicRangeDb.toFixed(1)} dB · 累積 ${pct}%`;
}

/**
 * 頻譜顯示上限按歌曲真實取樣率的 Nyquist，不截斷在 20kHz：
 * 48kHz 取樣顯示到 24kHz、96kHz 到 48kHz、192kHz 到 96kHz。
 */
export function spectrumMaxHz(sampleRate: number): number {
  const sr = Number(sampleRate) || 0;
  return sr > 0 ? sr / 2 : 24000;
}

/** 對數軸刻度：20Hz 起，每十倍一刻度，最後一刻度為 Nyquist 上限。 */
export function spectrumAxisTicks(sampleRate: number): Array<{ hz: number; label: string; position: number }> {
  const maxHz = spectrumMaxHz(sampleRate);
  const minHz = 20;
  const candidates = [20, 50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000, 40000, 80000];
  const ticks = candidates
    .filter((hz) => hz < maxHz)
    .map((hz) => ({
      hz,
      label: hz >= 1000 ? `${hz / 1000}k` : `${hz}`,
      position: Math.log(hz / minHz) / Math.log(maxHz / minHz),
    }));
  ticks.push({
    hz: maxHz,
    label: maxHz >= 1000 ? `${Math.round(maxHz / 100) / 10}k` : `${maxHz}`,
    position: 1,
  });
  return ticks;
}

/**
 * 顯示數值平滑（1.0.12）：遙測每 320ms 更新一次，即時 LUFS／峰值
 * 直接顯示會跳。顯示層用 EMA 平滑，原始遙測不改（增益控制仍用真值）。
 * prev 為 null（首筆／切歌重置）時直接採用新值，不從舊歌拖尾。
 * alpha 越小越平滑；峰值用快攻慢放（attack > release），
 * 新峰值很快跟上、回落慢慢放，不會忽高忽低跳。
 */
export function emaSmoothDb(
  prev: number | null,
  next: number,
  alpha = 0.25,
): number | null {
  if (!Number.isFinite(next) || next <= -70) return prev;
  if (prev === null || !Number.isFinite(prev)) return next;
  const a = Math.max(0.01, Math.min(1, alpha));
  return prev + (next - prev) * a;
}

export function emaSmoothPeakDb(
  prev: number | null,
  next: number,
  attack = 0.5,
  release = 0.15,
): number | null {
  if (!Number.isFinite(next) || next <= -70) return prev;
  if (prev === null || !Number.isFinite(prev)) return next;
  return emaSmoothDb(prev, next, next > prev ? attack : release);
}
