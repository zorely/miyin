import fs from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Song } from '@/types/music';

vi.mock('@/native/echoPlayer', () => ({
  echoPlayer: { isTrackCached: vi.fn().mockResolvedValue(false) },
}));
const mockPriv = vi.fn();
const mockUrl = vi.fn();
vi.mock('@/services/kugou/kugouEngine', () => ({
  kugouApi: {
    getSongPrivilegeLite: (...a: any[]) => mockPriv(...a),
    getSongUrl: (...a: any[]) => mockUrl(...a),
    getSongUrlNew: vi.fn().mockResolvedValue({ body: {} }),
    getCloudSongUrl: vi.fn().mockResolvedValue(''),
  },
}));
const mockFallback = vi.fn();
const mockHasResolver = vi.fn((id?: string) => Boolean(id));
vi.mock('@/services/plugins/pluginRuntime', () => ({
  pluginRuntime: {
    hasAudioResolvers: () => true,
    hasAudioResolver: (id?: string) => mockHasResolver(id),
    getPinnedAudio: vi.fn().mockResolvedValue(null),
    resolveFallbackAudio: (...a: any[]) => mockFallback(...a),
  },
}));

import {
  clearCachedResolvedStream,
  qualityCapReasonFor,
  resolvePlayableStream,
} from '@/services/playback/urlResolver';
import {
  isSameMotionSrc,
  seamlessExpandKeyframes,
  sourcePrioritySignature,
} from '@/utils/seamlessCover';
import { latestTrackTitle, pickLatestPlayable } from '@/utils/latestSingle';

const read = (rel: string) => fs.readFileSync(path.resolve(__dirname, '..', rel), 'utf8');

const SONG: Song = {
  id: 's1',
  hash: '11111111111111111111111111111111',
  hash320: '22222222222222222222222222222222',
  hashFlac: '33333333333333333333333333333333',
  title: 'SNOWMAN',
  artist: 'Artist',
  album: 'SNOWMAN - Single',
  coverUrl: '',
  duration: 240,
};

function privBody() {
  return {
    body: {
      data: [
        {
          relate_goods: [
            { level: 2, quality: '128', hash: SONG.hash, info: { extname: 'mp3', bitrate: 128, filesize: 3840000 } },
            { level: 4, quality: '320', hash: SONG.hash320, info: { extname: 'mp3', bitrate: 320, filesize: 9600000 } },
            { level: 5, quality: 'flac', hash: SONG.hashFlac, info: { extname: 'flac', bitrate: 950, filesize: 28500000 } },
          ],
        },
      ],
    },
  };
}

describe('1.0.39 seamless expand helpers', () => {
  it('same src detection + FLIP keyframes from album header rect', () => {
    expect(isSameMotionSrc('file:///a/cover.mp4', '/a/cover.mp4')).toBe(true);
    expect(isSameMotionSrc('/a/cover.mp4', '/b/cover.mp4')).toBe(false);
    const frames = seamlessExpandKeyframes(
      { left: 0, top: 0, width: 390, height: 520 },
      { width: 390, height: 844 },
      false,
    );
    expect(frames?.[0].transform).toContain('scale3d(1,');
    expect(frames?.[1].borderRadius).toBe('0px');
    const back = seamlessExpandKeyframes(
      { left: 0, top: 0, width: 390, height: 520 },
      { width: 390, height: 844 },
      true,
    );
    expect(back?.[1].borderRadius).toBe('16px');
    expect(seamlessExpandKeyframes(null, { width: 390, height: 844 }, false)).toBeNull();
  });

  it('album holds claim, NP delays backdrop, native retains surface', () => {
    const album = read('src/views/AlbumDetailView.vue');
    expect(album).toContain('captureSeamlessCover');
    expect(album).toContain(':hold-claim="seamlessHold && ui.nowPlayingOpen"');
    const np = read('src/components/NowPlayingSheet.vue');
    expect(np).toContain('seamlessTransitioning');
    expect(np).toContain('motionBackdropWantedRaw');
    expect(np).toContain('--np-cover-dominant-rgb');
    const kt = read('android/app/src/main/java/com/xhd2005/puretone/plugins/MotionCoverPlugin.kt');
    expect(kt).toContain('retainedSurfaceTexture = surface');
    expect(kt).toContain('return false');
    // 右邊黑邊：1.0.46 方案 C 漸層獨立全屏層 MATCH_PARENT 鋪滿
    expect(kt).toContain('backdropGradientView');
    expect(kt).toContain('MATCH_PARENT');
    expect(np).toContain('width: 100vw');
    // 雙封面錯位：靜幀與影片同框對齊、延伸層強模糊
    expect(np).toContain('is-tall-variant');
    expect(np).toContain('blur(92px)');
    expect(np).not.toContain('color-mix(');
  });

  it('album three buttons centered grid, play primary, download in top bar', () => {
    const album = read('src/views/AlbumDetailView.vue');
    expect(album).toContain('grid-template-columns: 1fr 1.18fr 44px');
    expect(album).toContain('album-pill-btn--primary');
    expect(album).toContain('data-album-add-btn');
    expect(album).toContain('data-album-download-btn');
    expect(album).toContain('--album-cover-dominant');
  });
});

describe('1.0.39 audio source free switching', () => {
  beforeEach(() => {
    clearCachedResolvedStream();
    vi.clearAllMocks();
    mockHasResolver.mockImplementation((id?: string) => Boolean(id));
    mockPriv.mockResolvedValue(privBody());
    mockUrl.mockResolvedValue({
      body: { url: ['https://cdn.example.com/a.mp3'], bitRate: 128, extName: 'mp3' },
    });
  });

  it('priority signature changes with order', () => {
    expect(sourcePrioritySignature(['kugou', 'p1'])).not.toBe(
      sourcePrioritySignature(['p1', 'kugou']),
    );
  });

  it('user puts plugin first: plugin resolves before official, cache does not serve old source after reorder', async () => {
    mockFallback.mockResolvedValue({
      url: 'https://ext.example.com/song.mp3',
      quality: '128',
      sourceTag: '外部音源',
    });
    const first = await resolvePlayableStream(SONG, '320', {
      sourcePriority: ['kugou', 'plugin-a'],
    });
    expect(first.sourceTag).not.toBe('外部音源');
    // 換序後同曲同檔位不可吃舊快取，必須用新首選源解析
    const second = await resolvePlayableStream(SONG, '320', {
      sourcePriority: ['plugin-a', 'kugou'],
    });
    expect(second.sourceTag).toBe('外部音源');
    expect(mockFallback).toHaveBeenCalledWith(
      expect.anything(),
      '320',
      expect.objectContaining({ onlyPluginId: 'plugin-a' }),
    );
  });

  it('origin plugin does not override customized order', async () => {
    mockFallback.mockImplementation(async (_s: any, _q: any, opts: any) => {
      if (opts?.onlyPluginId === 'origin-p') {
        return { url: 'https://ext.example.com/o.mp3', quality: '128', sourceTag: '來源源' };
      }
      return null;
    });
    const song = { ...SONG, sourcePluginId: 'origin-p' } as Song;
    const res = await resolvePlayableStream(song, '128', {
      sourcePriority: ['kugou', 'origin-p'],
    });
    // 酷狗排第一且官方有 128，應播官方而非 origin
    expect(res.sourceTag).not.toBe('來源源');
  });

  it('reorder reloads current track and manual source survives quality switch (wiring)', () => {
    const player = read('src/stores/player.ts');
    expect(player).toContain('audioSourcePriority.join');
    expect(player).toContain('已切換音源順序');
    expect(player).toContain('manualSource');
    expect(player).toContain('resolveAudioCandidate(manual.candidate, nextQ');
    const card = read('src/components/AudioSourcePriorityCard.vue');
    expect(card).toContain('promoteAudioSourceToTop');
    expect(card).toContain('立即套用到目前歌曲');
  });
});

describe('1.0.39 quality honesty: select high, resource only low -> display low', () => {
  beforeEach(() => {
    clearCachedResolvedStream();
    vi.clearAllMocks();
    mockPriv.mockResolvedValue(privBody());
  });

  it('cap reason wording', () => {
    expect(qualityCapReasonFor('high', '128')).toContain('來源最高 標準 128k');
    expect(qualityCapReasonFor('128', '128')).toBeUndefined();
    expect(qualityCapReasonFor('320', 'flac')).toBeUndefined();
  });

  it('plugin claims high but stream is mp3 128: actual quality is 128 with cap reason', async () => {
    mockFallback.mockResolvedValue({
      url: 'https://ext.example.com/song.mp3',
      quality: 'high',
      sourceTag: '外部音源',
    });
    const res = await resolvePlayableStream(SONG, 'high', {
      sourcePriority: ['plugin-a', 'kugou'],
    });
    expect(res.quality).toBe('128');
    expect(res.qualityCapReason).toContain('來源');
    expect(res.qualityCapReason).toContain('128k');
  });

  it('official only delivers 128 while high selected: quality 128, cap reason says source max', async () => {
    mockFallback.mockResolvedValue(null);
    mockUrl.mockResolvedValue({
      body: { url: ['https://cdn.example.com/a.mp3'], bitRate: 128, extName: 'mp3' },
    });
    const res = await resolvePlayableStream(SONG, 'high', {
      sourcePriority: ['kugou'],
    });
    expect(res.quality).toBe('128');
    expect(res.qualityCapReason).toContain('來源最高');
  });
});

describe('1.0.39 artist latest single click (SNOWMAN path)', () => {
  it('title strip + playable matching', () => {
    expect(latestTrackTitle('SNOWMAN - Single')).toBe('SNOWMAN');
    const cands = [
      { ...SONG, id: 'x', title: 'SNOWMAN (Live)', artist: 'Other' },
      { ...SONG, id: 'y', title: 'SNOWMAN', artist: 'Artist' },
    ] as Song[];
    expect(pickLatestPlayable(cands, 'SNOWMAN', ['Artist'])?.id).toBe('y');
    expect(pickLatestPlayable(cands, 'SNOWMAN', ['Nobody'])?.id).toBe('y');
    expect(pickLatestPlayable([], 'SNOWMAN', ['Artist'])).toBeNull();
  });

  it('card is clickable and resolves via search when not in hot list', () => {
    const artist = read('src/views/ArtistDetailView.vue');
    expect(artist).toContain('data-artist-latest-play');
    expect(artist).toContain('@click="playLatest"');
    expect(artist).toContain('searchSongs');
    expect(artist).toContain('pickLatestPlayable');
    expect(artist).toContain("ui.openNowPlaying('cover')");
  });
});

describe('1.0.39 version', () => {
  it('version 1.0.39 / versionCode 40 everywhere', () => {
    expect(JSON.parse(read('package.json')).version).toBe('1.0.46');
    const gradle = read('android/app/build.gradle');
    expect(gradle).toContain('versionCode 47');
    expect(gradle).toContain('versionName "1.0.46"');
    expect(read('.github/workflows/zh-tw-build.yml')).toContain('ARM64-v1.0.46');
    expect(read('src/services/update/updateService.ts')).toContain(
      "FALLBACK_APP_VERSION = '1.0.46'",
    );
  });
});
