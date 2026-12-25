import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  alignLinesToOnsets,
  alignedPrefixCount,
  countLyricUnits,
  detectPhraseOnsets,
  expectedLineStartsMs,
  formatAlignTimestamp,
  lyricTextHash,
  parseAutoAlignCache,
  serializeAutoAlignCache,
  vocalBandEnergy,
  waveformBars,
  type AlignFrame,
} from '@/services/playback/lyricAutoAlign';
import { parseLrcText, parsePlainLyricsText } from '@/services/playback/krcParser';
import { parseTtmlLyrics } from '@/services/playback/ttmlParser';

const read = (path: string) => readFileSync(path, 'utf8');

const LINES = [
  '夜色落在窗邊',
  '風把故事吹遠',
  '我們沿著光走',
  '把心事唱成歌',
  '明天還會相見',
  '星光陪你入眠',
];

/** 合成音訊幀：樂句在指定時間進來，句間人聲能量掉到低谷。 */
function syntheticFrames(phraseStartsMs: number[], durationMs: number): AlignFrame[] {
  const frames: AlignFrame[] = [];
  for (let t = 0; t <= durationMs; t += 66) {
    let vocal = 0.06;
    for (const start of phraseStartsMs) {
      const dt = t - start;
      if (dt >= 0 && dt < 4200) vocal = Math.max(vocal, dt < 300 ? 0.25 + dt / 500 : 0.78);
    }
    frames.push({ tMs: t, vocal, energy: vocal * 0.9 });
  }
  return frames;
}

describe('1.0.41 靜態歌詞標記（有時間軸照原樣、無時間軸標 static）', () => {
  it('純文字歌詞標 static，翻譯／發音同行數按順序配到主行下', () => {
    const parsed = parsePlainLyricsText('第一行\n第二行', 120, 'embedded', {
      translation: 'first line\nsecond line',
      romanization: 'di yi hang\ndi er hang',
    });
    expect(parsed.timingKind).toBe('static');
    expect(parsed.lines).toHaveLength(2);
    expect(parsed.lines[0].translation).toBe('first line');
    expect(parsed.lines[1].romanization).toBe('di er hang');
    expect(parsed.hasTranslation).toBe(true);
  });

  it('翻譯行數不同就不配，寧缺勿錯位', () => {
    const parsed = parsePlainLyricsText('第一行\n第二行\n第三行', 120, 'embedded', {
      translation: 'only one',
    });
    expect(parsed.lines.every((l) => !l.translation)).toBe(true);
  });

  it('LRC 自帶逐行時間標 timed，不進自動對時', () => {
    const parsed = parseLrcText('[00:12.00]夜色落在窗邊\n[00:18.00]風把故事吹遠');
    expect(parsed.timingKind).toBe('timed');
    expect(parsed.lines[0].startMs).toBe(12000);
  });

  it('TTML 無時間（timing=None 類）標 static；有 begin 標 timed', () => {
    const untimed = parseTtmlLyrics(
      '<tt><body><div><p>夜色落在窗邊</p><p>風把故事吹遠</p></div></body></tt>',
      { durationSec: 180 },
    );
    expect(untimed.timingKind).toBe('static');
    const timed = parseTtmlLyrics(
      '<tt><body><div><p begin="00:12.000" end="00:18.000">夜色落在窗邊</p></div></body></tt>',
      { durationSec: 180 },
    );
    expect(timed.timingKind).toBe('timed');
  });
});

describe('1.0.41 人聲能量與字數先驗', () => {
  it('人聲頻段能量高於純低頻鼓聲', () => {
    const bassOnly = Array.from({ length: 32 }, (_, i) => (i < 4 ? 0.95 : 0.05));
    const vocal = Array.from({ length: 32 }, (_, i) =>
      i >= 12 && i <= 20 ? 0.9 : 0.05,
    );
    expect(vocalBandEnergy(vocal)).toBeGreaterThan(vocalBandEnergy(bassOnly) + 0.25);
    expect(vocalBandEnergy([])).toBe(0);
  });

  it('CJK 逐字、拉丁以音節估單位', () => {
    expect(countLyricUnits('夜色落在窗邊')).toBe(6);
    expect(countLyricUnits('we walk into the light')).toBeGreaterThanOrEqual(5);
    expect(countLyricUnits('')).toBe(2);
  });

  it('先驗起始單調遞增且落在全長內，長行佔時較多', () => {
    const starts = expectedLineStartsMs(['短', '這是一行比較長的歌詞喔', '短'], 60000);
    expect(starts[0]).toBeGreaterThanOrEqual(0);
    expect(starts[1]).toBeGreaterThan(starts[0]);
    expect(starts[2]).toBeGreaterThan(starts[1]);
    expect(starts[2] - starts[1]).toBeGreaterThan(starts[1] - starts[0]);
    expect(starts[2]).toBeLessThan(60000);
  });
});

describe('1.0.41 樂句起點偵測＋單調 DP 行級對齊', () => {
  const phraseStarts = [12000, 18000, 24000, 30000, 36000, 42000];
  const frames = syntheticFrames(phraseStarts, 50000);

  it('偵測到每個樂句起點（低谷後陡升），誤差在 1 秒內', () => {
    const onsets = detectPhraseOnsets(frames);
    expect(onsets.length).toBeGreaterThanOrEqual(5);
    for (const expected of phraseStarts) {
      const hit = onsets.some((o) => Math.abs(o.tMs - expected) <= 1000);
      expect(hit).toBe(true);
    }
  });

  it('對齊結果貼近真實樂句起點、單調、起點支撐信心高', () => {
    const onsets = detectPhraseOnsets(frames);
    const result = alignLinesToOnsets(LINES, onsets, 50000);
    expect(result.startsMs).toHaveLength(LINES.length);
    result.startsMs.forEach((t, i) => {
      expect(Math.abs(t - phraseStarts[i])).toBeLessThanOrEqual(1200);
      if (i > 0) expect(t).toBeGreaterThan(result.startsMs[i - 1]);
      expect(result.endsMs[i]).toBeGreaterThan(t);
    });
    expect(result.onsetBacked.filter(Boolean).length).toBeGreaterThanOrEqual(5);
    expect(Math.min(...result.confidence)).toBeGreaterThan(0.4);
  });

  it('句間雜訊起點（鼓點誤觸、強度低）不搶行', () => {
    const onsets = [
      ...detectPhraseOnsets(frames),
      { tMs: 15000, strength: 0.18 },
      { tMs: 27000, strength: 0.2 },
      { tMs: 39000, strength: 0.16 },
    ].sort((a, b) => a.tMs - b.tMs);
    const result = alignLinesToOnsets(LINES, onsets, 50000);
    result.startsMs.forEach((t, i) => {
      expect(Math.abs(t - phraseStarts[i])).toBeLessThanOrEqual(1200);
    });
  });

  it('沒有起點證據時退回字數先驗插值，信心誠實偏低、不冒充逐字', () => {
    const result = alignLinesToOnsets(LINES, [], 180000);
    expect(result.onsetBacked.every((v) => !v)).toBe(true);
    expect(Math.max(...result.confidence)).toBeLessThan(0.5);
    for (let i = 1; i < result.startsMs.length; i += 1) {
      expect(result.startsMs[i]).toBeGreaterThan(result.startsMs[i - 1]);
    }
  });

  it('凍結前綴不被後續重算改動（已亮的行不跳）', () => {
    const onsets = detectPhraseOnsets(frames);
    const frozen = [12500, 18300];
    const result = alignLinesToOnsets(LINES, onsets, 50000, { frozenStartsMs: frozen });
    expect(result.startsMs[0]).toBe(12500);
    expect(result.startsMs[1]).toBe(18300);
    expect(result.startsMs[2]).toBeGreaterThan(18300);
  });

  it('已對齊行數、波形桶、時間格式', () => {
    expect(alignedPrefixCount([12000, 18000, 24000], 20000)).toBe(2);
    expect(alignedPrefixCount([12000], 0)).toBe(0);
    const bars = waveformBars(frames, 50000, 48);
    expect(bars).toHaveLength(48);
    expect(Math.max(...bars)).toBeGreaterThan(0.5);
    expect(formatAlignTimestamp(24000)).toBe('0:24');
    expect(formatAlignTimestamp(185000)).toBe('3:05');
  });
});

describe('1.0.41 對齊快取（歌詞換版／全長不符自動失效）', () => {
  it('序列化往返與驗證', () => {
    const entry = {
      v: 1 as const,
      durationMs: 180000,
      startsMs: [12000, 18000, 24000],
      onsetBacked: [true, true, false],
    };
    const parsed = parseAutoAlignCache(serializeAutoAlignCache(entry), 3, 181000);
    expect(parsed?.startsMs).toEqual([12000, 18000, 24000]);
    expect(parseAutoAlignCache(serializeAutoAlignCache(entry), 4, 180000)).toBeNull();
    expect(parseAutoAlignCache(serializeAutoAlignCache(entry), 3, 200000)).toBeNull();
    expect(parseAutoAlignCache('not json', 3, 180000)).toBeNull();
    expect(
      parseAutoAlignCache(
        serializeAutoAlignCache({ ...entry, startsMs: [18000, 12000, 24000] }),
        3,
        180000,
      ),
    ).toBeNull();
  });

  it('歌詞指紋隨文字改變', () => {
    expect(lyricTextHash(LINES)).toBe(lyricTextHash([...LINES]));
    expect(lyricTextHash(LINES)).not.toBe(lyricTextHash([...LINES, '多一行']));
  });
});

describe('1.0.41 介面整合與版本（照效果圖）', () => {
  it('對時中面板、完成徽章、長按重新對時文案齊全', () => {
    const view = read('src/components/KrcLyricsView.vue');
    expect(view).toContain('靜態歌詞・尚未對時');
    expect(view).toContain('正在自動對時… 已對齊');
    expect(view).toContain('依人聲起點逐行對齊，播到哪亮到哪');
    expect(view).toContain('裝置端對時，不聯網');
    expect(view).toContain('取消對時');
    expect(view).toContain('已自動對時・行級');
    expect(view).toContain('點任一行跳到該句・長按重新對時');
    expect(view).toContain('restartAutoAlign');
    expect(view).toContain('lineProgress');
  });

  it('對齊引擎裝置端零聯網（無 fetch／http）', () => {
    const engine = read('src/services/playback/lyricAutoAlign.ts');
    expect(engine).not.toMatch(/fetch\(|https?:\/\//);
    const store = read('src/stores/player.ts');
    expect(store).toContain('beginAutoAlign');
    expect(store).toContain("timingKind !== 'static'");
  });

  it('version 1.0.41 / versionCode 42 everywhere', () => {
    expect(JSON.parse(read('package.json')).version).toBe('1.0.41');
    const gradle = read('android/app/build.gradle');
    expect(gradle).toContain('versionName "1.0.41"');
    expect(gradle).toContain('versionCode 42');
    expect(gradle).toContain('applicationId "com.meinmusic"');
    expect(read('.github/workflows/zh-tw-build.yml')).toContain('ARM64-v1.0.41');
    expect(read('src/services/update/updateService.ts')).toContain("'1.0.41'");
  });
});
