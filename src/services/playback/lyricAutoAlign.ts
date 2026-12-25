/**
 * 靜態歌詞自動對時（1.0.41，行級，裝置端原創實現）。
 *
 * 做法借「強制對齊」的概念——已知歌詞文字、只求時間，單調路徑
 * 不回頭——但訊號不是聲學模型（WhisperX／wav2vec2 CTC 那類需要
 * 數百 MB 的逐語言模型與人聲分離，塞不進本 App，也不能把本地
 * 音訊上傳）。這裡用播放中既有的原生頻譜 tap（32 頻段，前景
 * 約 15 Hz）取人聲頻段能量，偵測樂句起點（能量低谷後陡升），
 * 再以每行字數推估的預期時長為先驗，用動態規劃把每一行單調
 * 對到起點候選或插值位置。結果是行級時間，逐字做不到——沒有
 * 逐字證據就不標逐字，徽章只寫「已自動對時・行級」。
 *
 * 全程裝置端：不聯網、不上傳音訊或歌詞；本地播放零聯網規則不變。
 * 背景播放時原生頻譜 tap 不送樣本，缺口區間的行以字數先驗插值，
 * 信心較低（onsetBacked=false），長按可重新對時。
 */

export interface AlignFrame {
  tMs: number;
  /** 人聲頻段能量 0..1 */
  vocal: number;
  /** 全頻能量 0..1 */
  energy: number;
}

export interface PhraseOnset {
  tMs: number;
  /** 起點強度（低谷到高峰的落差）0..1 */
  strength: number;
}

export interface AlignResult {
  startsMs: number[];
  endsMs: number[];
  /** 該行時間是否落在偵測到的樂句起點上（false＝字數先驗插值） */
  onsetBacked: boolean[];
  /** 0..1，起點支撐且貼近先驗者高 */
  confidence: number[];
}

/**
 * 由頻譜頻段算人聲能量。原生 tap 為 30 Hz–16 kHz 對數等距 32 段；
 * 桌面／舊橋接可能只有 16 段，同樣以對數等距假設。人聲基頻與
 * 共振峰主要落在約 300–3400 Hz，以 log 頻率高斯權重（中心約
 * 900 Hz）加權，低頻鼓聲與高頻鑔聲權重低，不易誤觸樂句起點。
 */
export function vocalBandEnergy(spectrum: readonly number[]): number {
  const bands = (spectrum || []).map((v) => Math.max(0, Math.min(1, Number(v) || 0)));
  if (!bands.length) return 0;
  if (bands.length < 8) return bands.reduce((a, b) => a + b, 0) / bands.length;
  const lowHz = 30;
  const highHz = 16000;
  const centerLog = Math.log(900);
  const sigma = 1.05;
  let weighted = 0;
  let weightSum = 0;
  for (let i = 0; i < bands.length; i += 1) {
    const hz = lowHz * Math.pow(highHz / lowHz, (i + 0.5) / bands.length);
    const d = (Math.log(hz) - centerLog) / sigma;
    const w = Math.exp(-0.5 * d * d);
    weighted += bands[i] * w;
    weightSum += w;
  }
  return weightSum > 0 ? Math.max(0, Math.min(1, weighted / weightSum)) : 0;
}

/**
 * 一行歌詞的演唱單位數（預期時長先驗）：CJK／假名／諺文一字一
 * 單位；拉丁字以母音群估音節；數字逐位。標點與空白不計。
 */
export function countLyricUnits(text: string): number {
  const s = String(text || '');
  let units = 0;
  let latinWord = '';
  const flushLatin = () => {
    if (!latinWord) return;
    const groups = latinWord.toLowerCase().match(/[aeiouy]+/g);
    units += Math.max(1, groups ? groups.length : 1);
    latinWord = '';
  };
  for (const ch of s) {
    const code = ch.codePointAt(0) || 0;
    const isCjk =
      (code >= 0x4e00 && code <= 0x9fff) ||
      (code >= 0x3400 && code <= 0x4dbf) ||
      (code >= 0x3040 && code <= 0x30ff) ||
      (code >= 0xac00 && code <= 0xd7af) ||
      (code >= 0xf900 && code <= 0xfaff);
    if (isCjk) {
      flushLatin();
      units += 1;
    } else if (/[A-Za-zÀ-ÖØ-öø-ÿ]/.test(ch)) {
      latinWord += ch;
    } else if (/[0-9]/.test(ch)) {
      flushLatin();
      units += 1;
    } else {
      flushLatin();
    }
  }
  flushLatin();
  return Math.max(2, units);
}

/**
 * 字數先驗的預期起始時間：權重＝單位數＋換氣常數，攤在推估的
 * 人聲區間（全長 3%–97%，前奏上限 10 秒）內。只是先驗，起點
 * 證據會把行拉到真實樂句開頭。
 */
export function expectedLineStartsMs(
  texts: readonly string[],
  durationMs: number,
): number[] {
  const n = texts.length;
  if (!n) return [];
  const dur = Math.max(1000, durationMs || n * 4000);
  const begin = Math.min(10000, dur * 0.03);
  const end = Math.max(begin + n * 500, dur * 0.97);
  const weights = texts.map((t) => countLyricUnits(t) + 2.2);
  const total = weights.reduce((a, b) => a + b, 0) || 1;
  const starts: number[] = [];
  let acc = 0;
  for (let i = 0; i < n; i += 1) {
    starts.push(Math.round(begin + ((end - begin) * acc) / total));
    acc += weights[i];
  }
  return starts;
}

function percentile(sorted: readonly number[], q: number): number {
  if (!sorted.length) return 0;
  const idx = Math.max(0, Math.min(sorted.length - 1, Math.floor(q * sorted.length)));
  return sorted[idx];
}

/**
 * 樂句起點偵測：人聲能量平滑後，看「近 1.2 秒低谷 → 現在」的
 * 爬升量（novelty），取夠強的局部高峰、最小間隔 1.4 秒，起點
 * 時間落在低谷（人聲進來之前的那一瞬）。連唱不斷氣的段落沒有
 * 低谷，就沒有起點——那些行交給字數先驗插值，不硬編證據。
 */
export function detectPhraseOnsets(frames: readonly AlignFrame[]): PhraseOnset[] {
  const sorted = [...frames]
    .filter((f) => Number.isFinite(f.tMs) && f.tMs >= 0)
    .sort((a, b) => a.tMs - b.tMs);
  // 50ms 桶去重（同桶取最大人聲能量），seek 回放重疊時不重複計
  const bucketed: AlignFrame[] = [];
  for (const f of sorted) {
    const last = bucketed[bucketed.length - 1];
    if (last && f.tMs - last.tMs < 50) {
      if (f.vocal > last.vocal) bucketed[bucketed.length - 1] = f;
    } else {
      bucketed.push(f);
    }
  }
  if (bucketed.length < 8) return [];

  const raw = bucketed.map((f) => Math.max(0, Math.min(1, f.vocal)));
  const smooth = raw.map((v, i) => {
    const a = raw[Math.max(0, i - 1)];
    const b = raw[Math.min(raw.length - 1, i + 1)];
    return (a + v * 2 + b) / 4;
  });

  const novelty: number[] = new Array(bucketed.length).fill(0);
  const troughIdx: number[] = new Array(bucketed.length).fill(0);
  for (let i = 0; i < bucketed.length; i += 1) {
    let minV = smooth[i];
    let minI = i;
    for (let j = i - 1; j >= 0 && bucketed[i].tMs - bucketed[j].tMs <= 1200; j -= 1) {
      if (smooth[j] < minV) {
        minV = smooth[j];
        minI = j;
      }
    }
    novelty[i] = Math.max(0, smooth[i] - minV);
    troughIdx[i] = minI;
  }

  const sortedNovelty = [...novelty].sort((a, b) => a - b);
  const threshold = Math.max(0.14, percentile(sortedNovelty, 0.9) * 0.45);
  const vocalP70 = percentile([...smooth].sort((a, b) => a - b), 0.7);

  const candidates: PhraseOnset[] = [];
  for (let i = 1; i < bucketed.length; i += 1) {
    if (novelty[i] < threshold) continue;
    if (smooth[i] < vocalP70 * 0.5) continue;
    const prev = novelty[i - 1];
    const next = i + 1 < novelty.length ? novelty[i + 1] : 0;
    if (novelty[i] < prev || novelty[i] < next) continue;
    candidates.push({
      tMs: bucketed[troughIdx[i]].tMs,
      strength: Math.min(1, novelty[i]),
    });
  }

  // 最小間隔 1.4 秒：相鄰候選留強的
  const kept: PhraseOnset[] = [];
  for (const c of candidates.sort((a, b) => a.tMs - b.tMs)) {
    const last = kept[kept.length - 1];
    if (last && c.tMs - last.tMs < 1400) {
      if (c.strength > last.strength) kept[kept.length - 1] = c;
    } else {
      kept.push(c);
    }
  }
  return kept;
}

interface Candidate {
  tMs: number;
  onsetBacked: boolean;
  strength: number;
}

/**
 * 單調 DP 對齊：每行候選＝先驗附近的樂句起點＋先驗插值點；
 * 成本＝偏離先驗位置＋行距偏離先驗行距（log 比）− 起點強度
 * 獎勵；行距下限 650ms 硬性保證單調。frozenStarts 為已播過
 * 凍結的前綴（對時中不讓已亮的行跳動），其餘行接在其後對齊。
 */
export function alignLinesToOnsets(
  texts: readonly string[],
  onsets: readonly PhraseOnset[],
  durationMs: number,
  options?: { frozenStartsMs?: readonly number[] },
): AlignResult {
  const n = texts.length;
  const dur = Math.max(1000, durationMs || n * 4000);
  if (!n) return { startsMs: [], endsMs: [], onsetBacked: [], confidence: [] };
  const expected = expectedLineStartsMs(texts, dur);
  const frozen = (options?.frozenStartsMs || []).slice(0, n);
  const frozenCount = frozen.length;

  // 候選窗要夠寬容納長前奏／長間奏（先驗不知道人聲何時進來），
  // 順序與行距成本負責擋掉不合理的起點配對。
  const windowMs = Math.max(12000, dur * 0.22);
  const candidates: Candidate[][] = texts.map((_, i) => {
    if (i < frozenCount) {
      return [{ tMs: frozen[i], onsetBacked: true, strength: 1 }];
    }
    const list: Candidate[] = onsets
      .filter((o) => Math.abs(o.tMs - expected[i]) <= windowMs)
      .map((o) => ({ tMs: o.tMs, onsetBacked: true, strength: o.strength }));
    list.push({ tMs: expected[i], onsetBacked: false, strength: 0 });
    list.sort((a, b) => a.tMs - b.tMs);
    return list;
  });

  const MIN_GAP = 650;
  const scale = Math.max(3000, dur * 0.08);
  const INF = Number.POSITIVE_INFINITY;
  const dp: number[][] = candidates.map((c) => new Array(c.length).fill(INF));
  const parent: number[][] = candidates.map((c) => new Array(c.length).fill(-1));

  const positionCost = (i: number, cand: Candidate): number => {
    if (i < frozenCount) return 0;
    // 先驗只是弱先驗：前奏長短未知，位置偏離成本封頂＋少量線性項，
    // 不能壓過樂句起點證據（否則 DP 寧選假攤分也不對真起點）。
    const dev = Math.abs(cand.tMs - expected[i]) / scale;
    const devCost = Math.min(dev * dev, 1.2) * 0.15 + dev * 0.02;
    return devCost - (cand.onsetBacked ? 1.4 + cand.strength * 1.2 : 0);
  };

  for (let j = 0; j < candidates[0].length; j += 1) {
    dp[0][j] = positionCost(0, candidates[0][j]);
  }
  for (let i = 1; i < n; i += 1) {
    const expectedGap = Math.max(MIN_GAP, expected[i] - expected[i - 1]);
    for (let j = 0; j < candidates[i].length; j += 1) {
      const cand = candidates[i][j];
      let best = INF;
      let bestK = -1;
      for (let k = 0; k < candidates[i - 1].length; k += 1) {
        if (!Number.isFinite(dp[i - 1][k])) continue;
        const gap = cand.tMs - candidates[i - 1][k].tMs;
        if (gap < MIN_GAP) continue;
        const ratio = Math.log(gap / expectedGap);
        const cost = dp[i - 1][k] + ratio * ratio * 1.6;
        if (cost < best) {
          best = cost;
          bestK = k;
        }
      }
      if (bestK >= 0) {
        dp[i][j] = best + positionCost(i, cand);
        parent[i][j] = bestK;
      }
    }
  }

  // 末行挑總成本最低；若整條路徑因凍結前綴與候選衝突斷掉，
  // 退回先驗攤分（仍單調），不回傳壞時間。
  let lastJ = -1;
  let lastCost = INF;
  for (let j = 0; j < candidates[n - 1].length; j += 1) {
    if (dp[n - 1][j] < lastCost) {
      lastCost = dp[n - 1][j];
      lastJ = j;
    }
  }
  const chosen: Candidate[] = new Array(n);
  if (lastJ < 0 || !Number.isFinite(lastCost)) {
    for (let i = 0; i < n; i += 1) {
      chosen[i] =
        i < frozenCount
          ? { tMs: frozen[i], onsetBacked: true, strength: 1 }
          : { tMs: expected[i], onsetBacked: false, strength: 0 };
    }
  } else {
    let j = lastJ;
    for (let i = n - 1; i >= 0; i -= 1) {
      chosen[i] = candidates[i][j];
      j = parent[i][j];
      if (j < 0 && i > 0) {
        // 路徑中斷（理論上不應發生）：前面行退回先驗
        for (let m = i - 1; m >= 0; m -= 1) {
          chosen[m] =
            m < frozenCount
              ? { tMs: frozen[m], onsetBacked: true, strength: 1 }
              : { tMs: expected[m], onsetBacked: false, strength: 0 };
        }
        break;
      }
    }
  }

  const startsMs: number[] = [];
  for (let i = 0; i < n; i += 1) {
    let t = Math.round(Math.max(0, Math.min(dur - 400, chosen[i].tMs)));
    if (i > 0) t = Math.max(t, startsMs[i - 1] + MIN_GAP);
    startsMs.push(Math.min(t, Math.max(0, dur - 400)));
  }
  const endsMs = startsMs.map((t, i) =>
    i + 1 < n ? startsMs[i + 1] : Math.max(t + 800, dur),
  );
  const onsetBacked = chosen.map((c, i) => c.onsetBacked && Math.abs(c.tMs - startsMs[i]) <= MIN_GAP);
  const confidence = chosen.map((c, i) => {
    const dev = Math.abs(startsMs[i] - expected[i]) / scale;
    const base = c.onsetBacked ? 0.62 + c.strength * 0.3 : 0.34;
    return Math.max(0.08, Math.min(0.97, base - dev * 0.12));
  });
  return { startsMs, endsMs, onsetBacked, confidence };
}

/** 已對齊行數：起始時間已被播放位置越過的前綴行數。 */
export function alignedPrefixCount(
  startsMs: readonly number[],
  heardUntilMs: number,
): number {
  let count = 0;
  for (const t of startsMs) {
    if (t <= heardUntilMs) count += 1;
    else break;
  }
  return count;
}

/** 波形條：人聲能量依全長分桶取峰值，給對時畫面掃描線用。 */
export function waveformBars(
  frames: readonly AlignFrame[],
  durationMs: number,
  barCount = 48,
): number[] {
  const bars = new Array(Math.max(8, barCount)).fill(0);
  const dur = Math.max(1000, durationMs || 1);
  for (const f of frames) {
    const idx = Math.max(
      0,
      Math.min(bars.length - 1, Math.floor((f.tMs / dur) * bars.length)),
    );
    bars[idx] = Math.max(bars[idx], Math.max(0, Math.min(1, f.vocal)));
  }
  return bars;
}

/** 歌詞文字指紋（FNV-1a），快取鍵用：歌詞換版就自動失效。 */
export function lyricTextHash(texts: readonly string[]): string {
  let hash = 0x811c9dc5;
  const joined = texts.join('\n');
  for (let i = 0; i < joined.length; i += 1) {
    hash ^= joined.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(36);
}

export interface AutoAlignCacheEntry {
  v: 1;
  durationMs: number;
  startsMs: number[];
  onsetBacked: boolean[];
}

export function serializeAutoAlignCache(entry: AutoAlignCacheEntry): string {
  return JSON.stringify(entry);
}

/** 快取驗證：行數、全長（±3 秒）、單調遞增全過才採用。 */
export function parseAutoAlignCache(
  raw: string | null | undefined,
  lineCount: number,
  durationMs: number,
): AutoAlignCacheEntry | null {
  if (!raw) return null;
  try {
    const data = JSON.parse(raw) as AutoAlignCacheEntry;
    if (data?.v !== 1 || !Array.isArray(data.startsMs)) return null;
    if (data.startsMs.length !== lineCount || lineCount === 0) return null;
    if (durationMs > 0 && Math.abs((data.durationMs || 0) - durationMs) > 3000) return null;
    for (let i = 0; i < data.startsMs.length; i += 1) {
      const t = data.startsMs[i];
      if (!Number.isFinite(t) || t < 0) return null;
      if (i > 0 && t <= data.startsMs[i - 1]) return null;
    }
    return {
      v: 1,
      durationMs: data.durationMs || durationMs,
      startsMs: data.startsMs.map((t) => Math.round(t)),
      onsetBacked: Array.isArray(data.onsetBacked)
        ? data.startsMs.map((_, i) => Boolean(data.onsetBacked[i]))
        : data.startsMs.map(() => false),
    };
  } catch {
    return null;
  }
}

export interface AlignCoverage { ratio: number; enough: boolean; buckets: number; totalBuckets: number }

/**
 * 1.0.42 取樣覆蓋率：以 5 秒桶計實際聽過的區段。
 * 只聽一小段（跳歌／快轉）不宣稱對時完成，避免假時間軸進快取。
 */
export function alignCoverage(frames: readonly AlignFrame[], durationMs: number): AlignCoverage {
  const totalBuckets = Math.max(1, Math.ceil((durationMs || 0) / 5000));
  const seen = new Set<number>();
  for (const f of frames) {
    if (f.tMs >= 0 && (durationMs <= 0 || f.tMs <= durationMs)) seen.add(Math.floor(f.tMs / 5000));
  }
  const ratio = durationMs > 0 ? seen.size / totalBuckets : 0;
  return { ratio, enough: frames.length >= 20 && ratio >= 0.6, buckets: seen.size, totalBuckets };
}

export function formatAlignTimestamp(ms: number): string {
  const sec = Math.max(0, Math.floor((ms || 0) / 1000));
  return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
}
