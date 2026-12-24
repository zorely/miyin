import fs from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Song } from '@/types/music';

vi.mock('@/native/echoPlayer', () => ({
  echoPlayer: { isTrackCached: vi.fn().mockResolvedValue(false) },
}));
const mockPriv = vi.fn();
const mockUrl = vi.fn();
const mockUrlNew = vi.fn();
vi.mock('@/services/kugou/kugouEngine', () => ({
  kugouApi: {
    getSongPrivilegeLite: (...a: any[]) => mockPriv(...a),
    getSongUrl: (...a: any[]) => mockUrl(...a),
    getSongUrlNew: (...a: any[]) => mockUrlNew(...a),
    getCloudSongUrl: vi.fn().mockResolvedValue(''),
  },
}));
const mockFallback = vi.fn();
const mockPinned = vi.fn();
vi.mock('@/services/plugins/pluginRuntime', () => ({
  pluginRuntime: {
    hasAudioResolvers: () => true,
    hasAudioResolver: (id?: string) => Boolean(id),
    listAudioSourcePlugins: () => [
      { pluginId: 'qq-p', label: 'QQ音樂' },
      { pluginId: 'ncm-p', label: '網易雲' },
    ],
    getPinnedAudio: (...a: any[]) => mockPinned(...a),
    resolveFallbackAudio: (...a: any[]) => mockFallback(...a),
  },
}));

import {
  clearCachedResolvedStream,
  qualityCapReasonFor,
  resolvePlayableStream,
  verifyPluginStreamQuality,
} from '@/services/playback/urlResolver';

const read = (rel: string) => fs.readFileSync(path.resolve(__dirname, '..', rel), 'utf8');

const SONG: Song = {
  id: 'qqm_1',
  hash: '11111111111111111111111111111111',
  hash320: '22222222222222222222222222222222',
  hashFlac: '33333333333333333333333333333333',
  title: '罪過',
  artist: '陳慧琳',
  album: '罪過 - Single',
  coverUrl: '',
  duration: 240,
  sourcePluginId: 'qq-p',
};

function privBody(withHigh = false) {
  const goods: any[] = [
    { level: 2, quality: '128', hash: SONG.hash, info: { extname: 'mp3', bitrate: 128, filesize: 3840000 } },
    { level: 4, quality: '320', hash: SONG.hash320, info: { extname: 'mp3', bitrate: 320, filesize: 9600000 } },
    { level: 5, quality: 'flac', hash: SONG.hashFlac, info: { extname: 'flac', bitrate: 950, filesize: 28500000 } },
  ];
  if (withHigh) {
    goods.push({ level: 6, quality: 'high', hash: '44444444444444444444444444444444', info: { extname: 'flac', bitrate: 1700, filesize: 51000000 } });
  }
  return { body: { data: [{ relate_goods: goods }] } };
}

/** 官方最高到 maxTier；fail=true 時官方完全解析不到。 */
function mockOfficial(maxTier: '128' | '320' | 'flac' | 'high', fail = false) {
  mockPriv.mockResolvedValue(privBody(maxTier === 'high'));
  const rank = { '128': 1, '320': 2, flac: 3, high: 4 } as const;
  mockUrl.mockImplementation(async (_hash: string, quality: string) => {
    if (fail) return { body: {} };
    const q = (quality || '128') as keyof typeof rank;
    if (rank[q] > rank[maxTier]) return { body: {} };
    if (q === 'flac' || q === 'high') {
      return { body: { url: ['https://cdn.example.com/a.flac'], bitRate: q === 'high' ? 1700 : 950, extName: 'flac' } };
    }
    return { body: { url: ['https://cdn.example.com/a.mp3'], bitRate: q === '320' ? 320 : 128, extName: 'mp3' } };
  });
  mockUrlNew.mockImplementation(async (_hash: string, quality: string) => {
    if (fail) return { body: {} };
    const q = (quality || '128') as keyof typeof rank;
    if (rank[q] > rank[maxTier]) return { body: {} };
    const urls = [
      'https://cdn.example.com/a128.mp3',
      'https://cdn.example.com/a320.mp3',
      'https://cdn.example.com/a.flac',
      'https://cdn.example.com/a-high.flac',
    ];
    return {
      body: {
        url: urls,
        bitRate: q === 'high' ? 1700 : q === 'flac' ? 950 : q === '320' ? 320 : 128,
        extName: q === 'flac' || q === 'high' ? 'flac' : 'mp3',
      },
    };
  });
}

const QQ_ALAC = { url: 'https://qq.example.com/song.m4a', quality: 'high' as const, sourceTag: 'QQ音樂' };
const QQ_HIGH = { url: 'https://qq.example.com/song.flac', quality: 'high' as const, sourceTag: 'QQ音樂', bitrateKbps: 1700, extName: 'flac' };

describe('1.0.39 音源選了立即生效（選酷狗不得實播 QQ）', () => {
  beforeEach(() => {
    clearCachedResolvedStream();
    vi.clearAllMocks();
    mockPinned.mockResolvedValue(null);
    mockFallback.mockResolvedValue(QQ_ALAC);
  });

  it('酷狗首選 + origin=QQ：播酷狗，不被 origin 搶先', async () => {
    mockOfficial('flac');
    const res = await resolvePlayableStream(SONG, 'flac', {
      sourcePriority: ['kugou', 'qq-p'],
    });
    expect(res.sourceTag).not.toContain('QQ');
    expect(res.quality).toBe('flac');
  });

  it('預設順序只有 [kugou]（UI 顯示酷狗首選）+ origin=QQ：仍播酷狗', async () => {
    mockOfficial('320');
    const res = await resolvePlayableStream(SONG, '320', {
      sourcePriority: ['kugou'],
    });
    expect(res.sourceTag).not.toContain('QQ');
    expect(res.quality).toBe('320');
  });

  it('酷狗首選 + 舊 pinned=QQ：pinned 不覆寫首選', async () => {
    mockOfficial('320');
    mockPinned.mockResolvedValue({ trackKey: 'x', channel: 'external', sourcePlatform: 'qq' });
    const res = await resolvePlayableStream(SONG, '320', {
      sourcePriority: ['kugou', 'qq-p'],
    });
    expect(res.sourceTag).not.toContain('QQ');
  });

  it('選母帶、酷狗最高 320、QQ 只有 ALAC：不換源，播酷狗並明說', async () => {
    mockOfficial('320');
    const res = await resolvePlayableStream(SONG, 'high', {
      sourcePriority: ['kugou', 'qq-p'],
    });
    expect(res.sourceTag).not.toContain('QQ');
    expect(res.quality).toBe('320');
    expect(res.qualityCapReason).toContain('已選 母帶');
    expect(res.qualityCapReason).toContain('播實際拿到的');
  });

  it('選母帶、酷狗最高 320、QQ 有母帶：改用 QQ 拿母帶並明說首選最高', async () => {
    mockOfficial('320');
    mockFallback.mockResolvedValue(QQ_HIGH);
    const res = await resolvePlayableStream(SONG, 'high', {
      sourcePriority: ['kugou', 'qq-p'],
    });
    expect(res.sourceTag).toContain('QQ');
    expect(res.quality).toBe('high');
    expect(res.qualityCapReason).toContain('首選「酷狗曲庫」最高');
    expect(res.qualityCapReason).toContain('改用來源「QQ音樂」');
  });

  it('酷狗首選完全解析不到：退 QQ 並明說首選暫無可用串流', async () => {
    mockOfficial('320', true);
    const res = await resolvePlayableStream(SONG, 'flac', {
      sourcePriority: ['kugou', 'qq-p'],
    });
    expect(res.sourceTag).toContain('QQ');
    expect(res.qualityCapReason).toContain('首選「酷狗曲庫」暫無可用串流');
    expect(res.qualityCapReason).toContain('改用來源「QQ音樂」');
  });

  it('QQ 首選但只有 ALAC、酷狗有母帶：拿母帶並明說首選最高', async () => {
    mockOfficial('high');
    const res = await resolvePlayableStream(SONG, 'high', {
      sourcePriority: ['qq-p', 'kugou'],
    });
    expect(res.quality).toBe('high');
    expect(res.sourceTag).not.toContain('QQ');
    expect(res.qualityCapReason).toContain('改用酷狗曲庫');
  });

  it('播放器 wiring：換源清手動源/原生預取、重載保持進度、跨歌重預取', () => {
    const player = read('src/stores/player.ts');
    expect(player).toContain('manualSource = null');
    expect(player).toContain('echoPlayer.clearNext()');
    expect(player).toContain('scheduleNextTrackPrefetch(trackSeq, 0)');
    expect(player).toContain('startPositionMs: resumePos');
  });
});

describe('1.0.39 音質選了立即生效（母帶 vs ALAC 誠實）', () => {
  beforeEach(() => {
    clearCachedResolvedStream();
    vi.clearAllMocks();
    mockPinned.mockResolvedValue(null);
  });

  it('ALAC .m4a 宣稱母帶無位元率證據：標無損 ALAC，不冒充母帶、不誤判 128', () => {
    const v = verifyPluginStreamQuality(QQ_ALAC, 240);
    expect(v.quality).toBe('flac');
    expect(v.actualLabel).toBe('無損 ALAC');
    expect(qualityCapReasonFor('high', 'flac', 'QQ音樂', '無損 ALAC')).toBe(
      '已選 母帶 Hi-Res，來源「QQ音樂」最高 無損 ALAC，播實際拿到的 無損 ALAC',
    );
  });

  it('選母帶、資源只有 ALAC（QQ 首選）：播 ALAC 並明說已選母帶來源最高 ALAC', async () => {
    mockOfficial('320');
    mockFallback.mockResolvedValue(QQ_ALAC);
    const res = await resolvePlayableStream(SONG, 'high', {
      sourcePriority: ['qq-p', 'kugou'],
    });
    expect(res.sourceTag).toContain('QQ');
    expect(res.quality).toBe('flac');
    expect(res.qualityCapReason).toContain('已選 母帶');
    expect(res.qualityCapReason).toContain('最高 無損 ALAC');
    expect(res.qualityCapReason).toContain('播實際拿到的');
  });

  it('選母帶、有母帶資源（酷狗 high）：實播母帶', async () => {
    mockOfficial('high');
    mockFallback.mockResolvedValue(QQ_ALAC);
    const res = await resolvePlayableStream(SONG, 'high', {
      sourcePriority: ['kugou', 'qq-p'],
    });
    expect(res.quality).toBe('high');
    expect(res.sourceTag).not.toContain('QQ');
  });

  it('解碼規格覆寫 cap 並明說、播放頁顯示已選/實播與 cap 理由（wiring）', () => {
    const player = read('src/stores/player.ts');
    expect(player).toContain('lastQualityCapNoticeKey');
    expect(player).toContain('inferred.label');
    const np = read('src/components/NowPlayingSheet.vue');
    expect(np).toContain('data-np-quality-cap');
    expect(np).toContain('已選');
    expect(np).toContain('實播');
    expect(np).not.toContain(':disabled="!opt.available"');
  });
});
