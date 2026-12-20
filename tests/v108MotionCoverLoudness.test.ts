import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  animatedArtworkCacheKey,
  animatedArtworkCandidateKeys,
  animatedArtworkFileName,
  isNativeMotionCoverFileForSong,
  motionCoverSourceForSong,
  pairFromCacheFiles,
} from '@/services/animatedArtwork/animatedArtwork';
import { shouldAutoResumeMotionCover } from '@/utils/motionCover';
import {
  cumulativeLoudness,
  formatCumulativeDynamicRange,
  formatCumulativeLoudness,
} from '@/services/playback/audioAnalysis';

const read = (path: string) => readFileSync(path, 'utf8');

describe('動態封面來源判定與快取統一', () => {
  it('有對應 aa 檔就認來源：feat./版次寫法不同也命中', () => {
    // 抓取時用乾淨名存檔，播放標籤帶 feat. 與 - Single
    const squareName = animatedArtworkFileName(
      animatedArtworkCacheKey('Adele', 'Hello'),
      'square',
    );
    const files = [
      { fileName: squareName, path: `/data/animated-artwork/${squareName}`, bytes: 37500000 },
    ];
    const source = motionCoverSourceForSong(
      { artist: 'Adele feat. Someone', album: 'Hello - Single', motionCover: '' },
      true,
      files,
    );
    expect(source.kind).toBe('cache');
    expect(source.fromCacheFile).toBe(true);
    expect(source.fileName).toBe(squareName);
    expect(source.pair.square).toContain(squareName);
  });

  it('無對應檔只靜態：kind=none，不亂載入任意影片', () => {
    const source = motionCoverSourceForSong(
      { artist: 'Adele', album: 'Hello', motionCover: '/music/1080.mp4' },
      true,
      [{ fileName: 'aa-0000000000000000-square.mp4', path: '/x/aa.mp4', bytes: 10 }],
    );
    expect(source.kind).toBe('none');
    expect(source.pair.square).toBe('');
    expect(source.pair.tall).toBe('');
  });

  it('本地明確封面影片優先於快取檔', () => {
    const squareName = animatedArtworkFileName(
      animatedArtworkCacheKey('Adele', 'Hello'),
      'square',
    );
    const source = motionCoverSourceForSong(
      { artist: 'Adele', album: 'Hello', motionCover: '/music/Hello/cover.mp4' },
      true,
      [{ fileName: squareName, path: `/data/${squareName}`, bytes: 10 }],
    );
    expect(source.kind).toBe('local');
    expect(source.fileName).toBe('cover.mp4');
  });

  it('候選鍵涵蓋英文名與專輯核心，pairFromCacheFiles 雙版本', () => {
    const keys = animatedArtworkCandidateKeys('周杰倫', '范特西 (Deluxe)', 'Jay Chou');
    expect(keys).toContain('jay chou|范特西');
    const tallName = animatedArtworkFileName('jay chou|范特西', 'tall');
    const pair = pairFromCacheFiles('周杰倫', '范特西 (Deluxe)', 'Jay Chou', [
      { fileName: tallName, path: `/data/${tallName}`, bytes: 10 },
    ]);
    expect(pair.tall).toContain(tallName);
    expect(pair.fromCache).toBe(true);
  });

  it('原生殘留上一首檔不算目前來源（診斷不再來源無卻有檔）', () => {
    const song = { artist: 'Adele', album: 'Hello', motionCover: '' };
    const source = motionCoverSourceForSong(song, true, []);
    expect(source.kind).toBe('none');
    expect(
      isNativeMotionCoverFileForSong('aa-deadbeefdeadbeef-square.mp4', song, source.pair),
    ).toBe(false);
    const ownName = animatedArtworkFileName(
      animatedArtworkCacheKey('Adele', 'Hello'),
      'square',
    );
    expect(isNativeMotionCoverFileForSong(ownName, song, source.pair)).toBe(true);
  });

  it('診斷與播放共用統一來源，重新偵測同步磁碟清單', () => {
    const diag = read('src/components/MotionCoverDiagnostics.vue');
    expect(diag).toContain('motionCoverSourceForSong');
    expect(diag).toContain('refreshAnimatedArtworkCacheFiles');
    expect(diag).toContain('motionCoverDiagStaleFile');
    expect(diag).toContain('motionCoverDiagSourceCacheFile');
    const bridge = read('src/native/echoSystem.ts');
    expect(bridge).toContain('listArtworkCache');
    const plugin = read(
      'android/app/src/main/java/com/xhd2005/puretone/plugins/MotionCoverPlugin.kt',
    );
    expect(plugin).toContain('fun listArtworkCache');
  });
});

describe('播放器就緒顯示、暫停自動恢復', () => {
  const base = {
    desiredVisible: true,
    desiredActive: true,
    firstFrameRendered: true,
    hasSource: true,
    failed: false,
    lifecyclePaused: false,
    isPlaying: false,
    playWhenReady: false,
  };
  it('可見應播卻停住就恢復；無來源/失敗/生命週期暫停不恢復', () => {
    expect(shouldAutoResumeMotionCover(base)).toBe(true);
    expect(shouldAutoResumeMotionCover({ ...base, hasSource: false })).toBe(false);
    expect(shouldAutoResumeMotionCover({ ...base, failed: true })).toBe(false);
    expect(shouldAutoResumeMotionCover({ ...base, lifecyclePaused: true })).toBe(false);
    expect(shouldAutoResumeMotionCover({ ...base, isPlaying: true })).toBe(false);
    // 音樂暫停且首幀已出：不強播；首幀未出先播到首幀
    expect(shouldAutoResumeMotionCover({ ...base, desiredActive: false })).toBe(false);
    expect(
      shouldAutoResumeMotionCover({
        ...base,
        desiredActive: false,
        firstFrameRendered: false,
      }),
    ).toBe(true);
  });

  it('原生 READY 補發心跳、看門狗守自動恢復，Web 路徑 pause 續播', () => {
    const plugin = read(
      'android/app/src/main/java/com/xhd2005/puretone/plugins/MotionCoverPlugin.kt',
    );
    expect(plugin).toContain('Player.STATE_READY');
    expect(plugin).toContain('MotionCover.shouldAutoResume');
    expect(plugin).toContain('自動恢復');
    const cover = read('src/components/MotionCover.vue');
    expect(cover).toContain('@pause="onWebPause"');
  });
});

describe('點專輯圖顯示動態封面資訊', () => {
  it('單點延遲開資訊、雙擊愛心取消，複用診斷資料', () => {
    const np = read('src/components/NowPlayingSheet.vue');
    expect(np).toContain('scheduleCoverTapInfo');
    expect(np).toContain('clearCoverTapInfo');
    expect(np).toContain('<MotionCoverDiagnostics :active="motionDiagOpen" />');
    const diag = read('src/components/MotionCoverDiagnostics.vue');
    // 來源檔名／尺寸／狀態都在診斷列
    expect(diag).toContain('motionCoverDiagSource');
    expect(diag).toContain('sizeBytes');
    expect(diag).toContain('videoWidth');
    expect(diag).toContain('motionCoverDiagState');
  });
});

describe('音質分析響度邊播邊算', () => {
  it('整合響度與動態範圍顯示累積值＋進度，不用播完', () => {
    const c = cumulativeLoudness({
      integratedLufs: -14.2,
      peakDbfs: -0.3,
      analyzedMs: 83000,
      durationMs: 200000,
    });
    expect(c.integratedLufs).toBeCloseTo(-14.2);
    expect(c.dynamicRangeDb).toBeCloseTo(13.9);
    expect(c.progress).toBeCloseTo(0.415);
    expect(formatCumulativeLoudness(c)).toContain('-14.2 LUFS');
    expect(formatCumulativeLoudness(c)).toContain('42%');
    expect(formatCumulativeDynamicRange(c)).toContain('13.9 dB');
  });

  it('尚無累積顯示累積中進度，永不寫待檢測', () => {
    const c = cumulativeLoudness({
      integratedLufs: -70,
      peakDbfs: -70,
      analyzedMs: 0,
      durationMs: 200000,
    });
    expect(formatCumulativeLoudness(c)).toContain('累積中');
    expect(formatCumulativeLoudness(c)).not.toContain('待檢測');
    expect(formatCumulativeDynamicRange(c)).not.toContain('待檢測');
    const panel = read('src/components/AudioAnalysisPanel.vue');
    expect(panel).toContain('整合響度（累積）');
    expect(panel).toContain('動態範圍（累積）');
    expect(panel).toContain('data-audio-analysis-loudness-progress');
    expect(panel).not.toContain('待檢測');
  });

  it('原生唯讀 tap 永遠量測，不綁音量平衡 wet', () => {
    const dsp = read(
      'android/app/src/main/java/com/xhd2005/puretone/player/PureToneDspAudioProcessor.kt',
    );
    expect(dsp).toContain('邊播邊算唯讀 tap');
    expect(dsp).toContain('tapKWeightBanks');
    expect(dsp).toContain('lastAnalyzedMs');
    expect(dsp).toContain('lastPeakDbfs');
    // 整合累積只在 tap 一處，processFrame 不重複累積
    expect(dsp.match(/integratedKPowerSum \+=/g)).toHaveLength(1);
    const service = read(
      'android/app/src/main/java/com/xhd2005/puretone/player/EchoPlaybackService.kt',
    );
    expect(service).toContain('analyzedMs = snap.analyzedMs');
  });
});
