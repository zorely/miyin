import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { emaSmoothDb, emaSmoothPeakDb } from '@/services/playback/audioAnalysis';
import {
  findCurrentLocalIndex,
  groupByAlbum,
  groupByArtist,
} from '@/services/localMusic/localLibrary';
import { buildAnnualReport } from '@/utils/annualReport';
import type { LocalAudioTrackInfo } from '@/native/echoSystem';

const read = (p: string) => readFileSync(p, 'utf8');

function track(partial: Partial<LocalAudioTrackInfo>): LocalAudioTrackInfo {
  return {
    id: '',
    contentUri: '',
    title: '',
    artist: '',
    album: '',
    duration: 0,
    sizeBytes: 0,
    fileName: '',
    folder: '',
    mimeType: 'audio/flac',
    ...partial,
  } as LocalAudioTrackInfo;
}

describe('1.0.12-C 歌手英文名全介面同步', () => {
  it('player 統一入口 displayArtistOf（欄位＋iTunes 覆寫，查不到不編）', () => {
    const player = read('src/stores/player.ts');
    expect(player).toContain('const displayArtistOf =');
    expect(player).toContain('song.artistEnglishName || record?.artistEnglishName');
    expect(player).toContain('void ensureItunesMetaLoaded();');
    expect(player).toContain('currentDisplayArtist = computed(() => displayArtistOf(currentSong.value))');
  });

  it('各顯示面改走 displayArtistOf（主頁 HomeView 不動）', () => {
    const surfaces = [
      'src/components/SongRow.vue',
      'src/components/SongActionSheet.vue',
      'src/components/NowPlayingSheet.vue',
      'src/components/LandscapeStudioStage.vue',
      'src/components/CoverFlowStage.vue',
      'src/components/FoliaCanvasMosaicStage.vue',
      'src/components/FoliaPortraitWallStage.vue',
      'src/components/SongCommentsSheet.vue',
      'src/components/UnblockSourceSheet.vue',
      'src/components/AddToPlaylistSheet.vue',
      'src/components/AnnualReportPanel.vue',
      'src/components/ListeningStatsChart.vue',
      'src/components/MobileConnectPanel.vue',
      'src/components/V27Panels.vue',
      'src/components/V28Panels.vue',
      'src/views/RankingsView.vue',
      'src/views/LocalMusicView.vue',
      'src/App.vue',
    ];
    for (const f of surfaces) {
      expect(read(f), f).toContain('displayArtistOf');
    }
    expect(read('src/views/PersonalFmView.vue')).toContain('player.currentDisplayArtist');
    expect(read('src/views/ArtistDetailView.vue')).toContain(
      'formatArtistDisplayName(player.displayTextOf(rawName.value), detail.value?.englishName)',
    );
    expect(read('src/components/AlbumShelfView.vue')).toContain('artistEnglishName');
    expect(read('src/components/AlbumStackView.vue')).toContain('artistEnglishName');
    // 主頁屬上游，不在本子任務範圍
    expect(read('src/views/HomeView.vue')).not.toContain('displayArtistOf');
  });

  it('本地歌手/專輯分組標題帶英文名，分組鍵不拆組', () => {
    const tracks = [
      track({ id: '1', title: 'A', artist: '林家謙', album: 'X' }),
      track({ id: '2', title: 'B', artist: '林家謙', album: 'X' }),
    ];
    const fmt = () => '林家謙 (Terence Lam)';
    const artists = groupByArtist(tracks, fmt);
    expect(artists).toHaveLength(1);
    expect(artists[0].title).toBe('林家謙 (Terence Lam)');
    const albums = groupByAlbum(tracks, fmt);
    expect(albums[0].subtitle).toBe('林家謙 (Terence Lam) · 2 首');
  });

  it('年度報告傳播 artistEnglishName', () => {
    const report = buildAnnualReport({
      year: 2026,
      monthly: { '2026-01': { seconds: 60, plays: 1 } },
      songs: [
        {
          key: 'k1',
          title: '歌',
          artist: '林家謙',
          artistEnglishName: 'Terence Lam',
          album: '專輯',
          count: 3,
        },
      ],
      artists: { 林家謙: 3 },
    });
    expect(report.topSongs[0].artistEnglishName).toBe('Terence Lam');
    expect(report.topAlbums[0].artistEnglishName).toBe('Terence Lam');
    expect(read('src/stores/stats.ts')).toContain('artistEnglishName');
  });
});

describe('1.0.12-C 本地音樂定位當前播放', () => {
  const tracks = [
    track({ id: 'a', title: '甲', artist: '歌手一', fileName: 'a.flac', contentUri: 'content://media/1', sizeBytes: 10 }),
    track({ id: 'b', title: '乙', artist: '歌手二', fileName: 'b.flac', contentUri: 'content://media/2', sizeBytes: 20 }),
  ];

  it('id 命中', () => {
    expect(findCurrentLocalIndex(tracks, { id: 'b' })).toBe(1);
  });

  it('重掃 id 變了，靠本地路徑命中', () => {
    expect(
      findCurrentLocalIndex(tracks, { id: 'new-id', localFilePath: 'content://media/2' }),
    ).toBe(1);
  });

  it('靠檔名命中；線上同名歌不誤定位', () => {
    expect(findCurrentLocalIndex(tracks, { id: 'x', localFileName: 'a.flac' })).toBe(0);
    expect(findCurrentLocalIndex(tracks, { id: 'online', title: '甲', artist: '歌手一' })).toBe(-1);
    expect(findCurrentLocalIndex(tracks, null)).toBe(-1);
  });

  it('按鈕常駐可見、避開 tabbar＋迷你播放器、找不到給提示', () => {
    const local = read('src/views/LocalMusicView.vue');
    expect(local).toContain('v-if="tracks.length"');
    expect(local).not.toContain('v-if="currentLocalIndex >= 0"');
    expect(local).toContain('var(--tabbar-height) + var(--miniplayer-height)');
    expect(local).toContain('目前播放歌曲不在本地曲庫');
    expect(local).toContain('findCurrentLocalIndex(tracks.value, player.currentSong)');
  });
});

describe('1.0.12-C 音質分析數值平滑', () => {
  it('EMA 首筆直接採用，之後逐步靠近不跳', () => {
    expect(emaSmoothDb(null, -14)).toBe(-14);
    const v1 = emaSmoothDb(-14, -8, 0.25);
    expect(v1).toBeCloseTo(-12.5);
    const v2 = emaSmoothDb(v1, -8, 0.25);
    expect(v2!).toBeGreaterThan(v1!);
    expect(v2!).toBeLessThan(-8);
  });

  it('無訊號（<=-70）不污染平滑值', () => {
    expect(emaSmoothDb(-14, -70)).toBe(-14);
    expect(emaSmoothDb(null, -70)).toBeNull();
  });

  it('峰值快攻慢放', () => {
    const up = emaSmoothPeakDb(-10, -2)!;
    const down = emaSmoothPeakDb(-2, -10)!;
    expect(up).toBeCloseTo(-6); // attack 0.5
    expect(down).toBeCloseTo(-3.2); // release 0.15
    expect(Math.abs(up - -10)).toBeGreaterThan(Math.abs(down - -2));
  });

  it('面板顯示走平滑值、切歌重置', () => {
    const panel = read('src/components/AudioAnalysisPanel.vue');
    expect(panel).toContain('emaSmoothDb(smoothMeasuredLufs.value, tel.measuredLufs, 0.25)');
    expect(panel).toContain('emaSmoothPeakDb(smoothPeakDbfs.value, tel.peakDbfs)');
    expect(panel).toContain('smoothMeasuredLufs.value.toFixed(1)');
    expect(panel).toContain('formatCumulativeLoudness(displayCumulative.value)');
    expect(panel).toContain('smoothPeakDbfs.value = null;');
  });

  it('不改版號', () => {
    expect(JSON.parse(read('package.json')).version).toBe('1.0.25');
  });
});
