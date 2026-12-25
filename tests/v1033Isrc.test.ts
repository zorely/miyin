import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import {
  isStrictIsrcMatch,
  normalizeIsrc,
  pickStrictIsrc,
  resolveIsrc,
  type IsrcCandidate,
  type IsrcStorage,
} from '@/services/isrc/isrcLookup';
import {
  atmosBadgeLabel,
  backfillSongSpecFromDecoded,
  formatSpecLabel,
  hasAtmosEvidence,
  ra360BadgeLabel,
  specCodecDisplayName,
} from '@/services/playback/hiResBadge';
import { albumIsDolbyAtmos } from '@/utils/albumBadges';

const read = (path: string) => readFileSync(path, 'utf8');

const song = {
  title: '怎麼了',
  artist: '周興哲',
  album: '如果雨之後',
  duration: 263,
};
const cand = (over: Partial<IsrcCandidate> = {}): IsrcCandidate => ({
  isrc: 'TWK972300001',
  title: '怎麼了',
  artist: '周興哲',
  album: '如果雨之後',
  durationSec: 264,
  ...over,
});

describe('1.0.33 ISRC 嚴格配對', () => {
  it('版號 1.0.33 / versionCode 35', () => {
    expect(JSON.parse(read('package.json')).version).toBe('1.0.41');
    const gradle = read('android/app/build.gradle');
    expect(gradle).toContain('versionName "1.0.41"');
    expect(gradle).toContain('versionCode 42');
    expect(read('.github/workflows/zh-tw-build.yml')).toContain('ARM64-v1.0.41');
  });

  it('ISRC 正規化：去連字號大寫、格式不符留空', () => {
    expect(normalizeIsrc('tw-k97-23-00001')).toBe('TWK972300001');
    expect(normalizeIsrc('不是ISRC')).toBe('');
    expect(normalizeIsrc('')).toBe('');
  });

  it('時長差 >2 秒拒、≤2 秒收', () => {
    expect(isStrictIsrcMatch(song, cand({ durationSec: 265 }))).toBe(true);
    expect(isStrictIsrcMatch(song, cand({ durationSec: 266 }))).toBe(false);
    expect(isStrictIsrcMatch(song, cand({ durationSec: 260 }))).toBe(false);
    expect(pickStrictIsrc(song, [cand({ durationSec: 270 })])).toBeNull();
  });

  it('專輯不符拒；版本括號相容、單曲不與專輯互通', () => {
    expect(isStrictIsrcMatch(song, cand({ album: '另一張專輯' }))).toBe(false);
    expect(isStrictIsrcMatch(song, cand({ album: '如果雨之後 (Deluxe Edition)' }))).toBe(true);
    expect(isStrictIsrcMatch(song, cand({ album: '怎麼了 - Single' }))).toBe(false);
  });

  it('歌名/歌手不符拒（含 Live 版本不混）', () => {
    expect(isStrictIsrcMatch(song, cand({ title: '怎麼了 (Live)' }))).toBe(false);
    expect(isStrictIsrcMatch(song, cand({ artist: '別人' }))).toBe(false);
  });

  it('多候選不同 ISRC 歧義留空；同 ISRC 重複可收', () => {
    expect(
      pickStrictIsrc(song, [cand(), cand({ isrc: 'TWK972300002', durationSec: 262 })]),
    ).toBeNull();
    expect(pickStrictIsrc(song, [cand(), cand({ durationSec: 262 })])).toBe('TWK972300001');
  });

  it('本地 tag 優先不聯網', async () => {
    const fetchJson = vi.fn(async () => {
      throw new Error('should not fetch');
    });
    const result = await resolveIsrc(
      { ...song, isrc: 'tw-k97-23-00001' },
      { fetchJson, storage: null },
    );
    expect(result).toEqual({ isrc: 'TWK972300001', source: 'local' });
    expect(fetchJson).not.toHaveBeenCalled();
  });

  it('Deezer 優先：嚴格配對命中就不查 MusicBrainz，並快取來源', async () => {
    const store = new Map<string, string>();
    const storage: IsrcStorage = {
      getItem: (k) => store.get(k) ?? null,
      setItem: (k, v) => void store.set(k, v),
    };
    const fetchJson = vi.fn(async (url: string) => {
      expect(url).toContain('api.deezer.com/search');
      return {
        data: [
          {
            id: 1,
            title: '怎麼了',
            duration: 264,
            isrc: 'TWK972300001',
            artist: { name: '周興哲' },
            album: { title: '如果雨之後' },
          },
        ],
      };
    });
    const result = await resolveIsrc(song, { fetchJson, storage });
    expect(result).toEqual({ isrc: 'TWK972300001', source: 'deezer' });
    expect(fetchJson).toHaveBeenCalledTimes(1);
    // 快取命中不再聯網
    const again = await resolveIsrc(song, { fetchJson, storage });
    expect(again).toEqual(result);
    expect(fetchJson).toHaveBeenCalledTimes(1);
  });

  it('Deezer 查不到 → MusicBrainz 備援（帶 UA、節流）', async () => {
    const urls: string[] = [];
    const throttle = vi.fn(async () => {});
    const fetchJson = vi.fn(async (url: string, headers?: Record<string, string>) => {
      urls.push(url);
      if (url.includes('api.deezer.com')) return { data: [] };
      expect(url).toContain('musicbrainz.org/ws/2/recording/');
      expect(url).toContain('inc=isrcs');
      expect(headers?.['User-Agent']).toContain('Mein/');
      return {
        recordings: [
          {
            title: '怎麼了',
            length: 263000,
            isrcs: ['TWK972300001'],
            'artist-credit': [{ name: '周興哲' }],
            releases: [{ title: '如果雨之後' }],
          },
        ],
      };
    });
    const result = await resolveIsrc(song, { fetchJson, storage: null, throttle });
    expect(result).toEqual({ isrc: 'TWK972300001', source: 'musicbrainz' });
    expect(throttle).toHaveBeenCalledTimes(1);
    expect(urls).toHaveLength(2);
  });

  it('兩來源都配不到留空不編造', async () => {
    const fetchJson = vi.fn(async (url: string) =>
      url.includes('deezer') ? { data: [] } : { recordings: [] },
    );
    expect(
      await resolveIsrc(song, { fetchJson, storage: null, throttle: async () => {} }),
    ).toBeNull();
  });

  it('原生 tag 鏈：Vorbis ISRC / ID3 TSRC / MP4 ©isrc+freeform / 快取 v5', () => {
    const parser = read(
      'android/app/src/main/java/com/xhd2005/puretone/plugins/LocalAudioTagParser.kt',
    );
    expect(parser).toContain('"ISRC" -> if (isrc.isEmpty()) isrc = value');
    expect(parser).toContain('"TSRC", "TRC" -> "ISRC"');
    expect(parser).toContain('\\u00A9isrc');
    expect(parser).toContain('freeformName.equals("ISRC"');
    const plugin = read(
      'android/app/src/main/java/com/xhd2005/puretone/plugins/EchoSystemPlugin.kt',
    );
    expect(plugin).toContain('trackObj.put("isrc", tags.isrc)');
    expect(plugin).toContain('trackObj.put("isrc", probe.isrc)');
    expect(plugin).toContain('version = "v5"');
    // 資訊頁開啟才查：SongActionSheet watch 觸發，掃描/播放路徑無 resolveIsrc
    expect(read('src/components/SongActionSheet.vue')).toContain('resolveIsrc(next)');
    expect(read('src/stores/player.ts')).not.toContain('resolveIsrc');
  });
});

describe('1.0.33 360RA 徽章/規格與 Atmos 互斥', () => {
  it('360RA 檔徽章只有 360RA、無 Atmos（即使帶舊 Atmos 旗標）', () => {
    const ra = { codec: '360RA', is360Ra: true, isDolbyAtmos: true, dolbyAtmosSpec: 'E-AC-3 JOC · 5.1' };
    expect(ra360BadgeLabel(ra, ra)).toBe('360RA');
    expect(atmosBadgeLabel(ra, ra)).toBeNull();
    expect(hasAtmosEvidence(ra, { codec: 'EAC3-JOC', isDolbyAtmos: true })).toBe(false);
    expect(albumIsDolbyAtmos([ra, ra])).toBe(false);
  });

  it('真 Atmos 證據（E-AC-3 JOC）才顯示 Atmos', () => {
    expect(atmosBadgeLabel({ isDolbyAtmos: true }, null)).toBe('Dolby Atmos');
    expect(atmosBadgeLabel(null, { codec: 'EAC3-JOC' })).toBe('Dolby Atmos');
    expect(atmosBadgeLabel({ codec: 'E-AC-3' }, { codec: 'EAC3' })).toBeNull();
    expect(atmosBadgeLabel({ codec: 'AAC' }, { codec: 'AAC' })).toBeNull();
  });

  it('規格膠囊顯示實際格式 MPEG-H＋位元率＋取樣率，不寫 360RA', () => {
    const label = formatSpecLabel({ codec: '360RA', is360Ra: true, bitrateKbps: 512, sampleRate: 48000 });
    expect(label).toBe('MPEG-H 512 kbps 48 kHz');
    expect(label).not.toContain('360RA');
    expect(specCodecDisplayName('mha1')).toBe('MPEG-H');
    expect(specCodecDisplayName('mhm1')).toBe('MPEG-H');
    expect(specCodecDisplayName('ALAC')).toBe('ALAC');
  });

  it('backfill 清除 360RA 上的舊 Atmos 旗標、不再寫入', () => {
    const song: { codec?: string; is360Ra?: boolean; isDolbyAtmos?: boolean; dolbyAtmosSpec?: string } = {
      codec: '360RA',
      is360Ra: true,
      isDolbyAtmos: true,
      dolbyAtmosSpec: 'E-AC-3 JOC',
    };
    backfillSongSpecFromDecoded(song, { codec: '360RA', is360Ra: true, isDolbyAtmos: true });
    expect(song.isDolbyAtmos).toBeUndefined();
    expect(song.dolbyAtmosSpec).toBeUndefined();
  });

  it('原生合併：360RA 清 Atmos、dec3 只認 ec-3', () => {
    const parser = read(
      'android/app/src/main/java/com/xhd2005/puretone/plugins/LocalAudioTagParser.kt',
    );
    expect(parser).toContain('!(a.is360Ra || b.is360Ra)');
    expect(parser).toContain('"dec3" -> if (type == "ec-3")');
  });
});
