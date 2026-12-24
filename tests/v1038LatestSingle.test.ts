import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  buildItunesArtistWorksSearchUrl,
  buildItunesLookupUrl,
  buildItunesSongSearchUrl,
  fetchItunesArtistPage,
  ITUNES_CACHE_PREFIX,
  ItunesRateLimiter,
  mergeArtistWorks,
  pickPreselectCandidate,
  rankItunesCandidates,
  scoreItunesCandidate,
  sortAlbumsByReleaseDateDesc,
  splitArtistWorks,
  type ItunesAlbum,
  type ItunesTrack,
} from '@/services/itunes/itunesClient';
import { ensureZhConvertLoaded } from '@/utils/zhConvert';

const read = (f: string) => readFileSync(join(process.cwd(), f), 'utf8');

const mkAlbum = (id: number, name: string, date: string, count = 10, artistId = 22): ItunesAlbum => ({
  collectionId: id, collectionName: name, artistId, artistName: '陳慧琳',
  artworkUrl: '', artworkUrlHiRes: '', releaseDate: date, genre: 'Cantopop',
  trackCount: count, country: 'TW',
});
const mkTrack = (id: number, name: string, date: string, collectionId: number, artistId = 22, artistName = '陳慧琳'): ItunesTrack => ({
  trackId: id, trackName: name, artistId, artistName, collectionId,
  collectionName: `${name} - Single`, artworkUrl: '', artworkUrlHiRes: '',
  releaseDate: date, genre: 'Cantopop', durationSec: 240, trackCount: 1, country: 'TW',
});

describe('1.0.39 最新單曲依 releaseDate（罪過情境）', () => {
  it('lookup 子集只有舊專輯、搜尋作品補入罪過後，最新為罪過', () => {
    const lookupAlbums = [
      mkAlbum(1, '戀愛情色 新曲+精選', '1999-08-04', 12),
      mkAlbum(2, 'Kelly Stylish Index', '2004-01-01', 14),
      mkAlbum(3, '誰願放手', '1996-12-01', 10),
    ];
    const searchedAlbums = [mkAlbum(33, '罪過 - Single', '2026-12-21', 1)];
    const topSongs = [mkTrack(101, '都是你的錯', '1999-08-04', 1)];
    const works = mergeArtistWorks(
      [...lookupAlbums, ...searchedAlbums],
      [...topSongs, mkTrack(11, '罪過', '2026-12-21', 33)],
      22,
    );
    const { latest, albums, moreWorks } = splitArtistWorks(works);
    expect(latest?.collectionName).toBe('罪過 - Single');
    expect(latest?.releaseDate).toBe('2026-12-21');
    expect(albums.map((a) => a.collectionId)).toEqual([2, 1, 3]);
    expect(moreWorks).toEqual([]);
  });

  it('罪過只在歌曲結果出現時，以曲目 collection 補入最新單曲', () => {
    const works = mergeArtistWorks(
      [mkAlbum(2, 'Kelly Stylish Index', '2004-01-01', 14)],
      [mkTrack(11, '罪過', '2026-12-21', 33)],
      22,
    );
    expect(works[0].collectionId).toBe(33);
    expect(works[0].collectionName).toBe('罪過 - Single');
    expect(works[0].trackCount).toBe(1);
  });

  it('同名歌手 / 同名異曲不混入：artistId 不同者排除', () => {
    const works = mergeArtistWorks(
      [mkAlbum(2, '舊專輯', '2004-01-01', 14)],
      [mkTrack(99, '罪過', '2026-12-25', 99, 777, '別人')],
      22,
    );
    expect(works.map((a) => a.collectionId)).toEqual([2]);
  });

  it('排序依 releaseDate 新到舊，無日期墊底，不受輸入順序影響', () => {
    const sorted = sortAlbumsByReleaseDateDesc([
      mkAlbum(1, 'A', ''), mkAlbum(2, 'B', '2020-01-01'), mkAlbum(3, 'C', '2026-12-21', 1),
    ]);
    expect(sorted.map((a) => a.collectionId)).toEqual([3, 2, 1]);
  });

  it('lookup / 作品搜尋 limit=200、artistTerm、快取鍵升 v2', () => {
    expect(buildItunesLookupUrl(22, 'album', 'TW')).toContain('limit=200');
    expect(buildItunesLookupUrl(22, 'song', 'TW')).toContain('limit=200');
    const url = buildItunesArtistWorksSearchUrl('陳慧琳', 'TW');
    expect(url).toContain('attribute=artistTerm');
    expect(url).toContain('entity=song%2Calbum');
    expect(url).toContain('limit=200');
    expect(url).toContain('country=TW');
    expect(ITUNES_CACHE_PREFIX).toContain('v2');
  });

  it('fetchItunesArtistPage：lookup 舊歌 + 搜尋罪過，最新單曲置頂資料正確', async () => {
    const artist = { wrapperType: 'artist', artistId: 38201, artistName: '陳慧琳', primaryGenreName: 'Cantopop' };
    const oldAlbum = {
      wrapperType: 'collection', collectionId: 38002, collectionName: 'Kelly Stylish Index',
      artistId: 38201, artistName: '陳慧琳', releaseDate: '2004-01-01T08:00:00Z', trackCount: 14,
    };
    const oldSong = {
      wrapperType: 'track', kind: 'song', trackId: 38101, trackName: '都是你的錯',
      artistId: 38201, artistName: '陳慧琳', collectionId: 38001,
      collectionName: '戀愛情色 新曲+精選', releaseDate: '1999-08-04T08:00:00Z',
      previewUrl: 'https://example.invalid/preview.m4a',
    };
    const newSong = {
      wrapperType: 'track', kind: 'song', trackId: 38011, trackName: '罪過',
      artistId: 38201, artistName: '陳慧琳', collectionId: 38033,
      collectionName: '罪過 - Single', releaseDate: '2026-12-21T08:00:00Z', trackCount: 1,
      previewUrl: 'https://example.invalid/preview.m4a',
    };
    const newAlbum = {
      wrapperType: 'collection', collectionId: 38033, collectionName: '罪過 - Single',
      artistId: 38201, artistName: '陳慧琳', releaseDate: '2026-12-21T08:00:00Z', trackCount: 1,
    };
    const fetchImpl = async (url: string) => {
      const u = new URL(url);
      let results: unknown[] = [];
      if (u.pathname === '/search' && u.searchParams.get('attribute') === 'artistTerm') {
        results = [newSong, newAlbum];
      } else if (u.pathname === '/search') {
        results = [artist];
      } else if (u.searchParams.get('entity') === 'album') {
        results = [artist, oldAlbum];
      } else if (u.searchParams.get('entity') === 'song') {
        results = [artist, oldSong];
      } else {
        results = [{ ...artist, artistName: 'Kelly Chen' }];
      }
      return { ok: true, status: 200, json: async () => ({ resultCount: results.length, results }) } as Response;
    };
    const page = await fetchItunesArtistPage('陳慧琳', {
      country: 'TW',
      fetchImpl,
      limiter: new ItunesRateLimiter(100, 1000),
    });
    expect(page.latest?.collectionName).toBe('罪過 - Single');
    expect(page.latest?.releaseDate).toBe('2026-12-21');
    expect(page.topSongs.map((s) => s.trackName)).toEqual(['都是你的錯']);
    expect(page.englishName).toBe('Kelly Chen');
    expect(JSON.stringify(page)).not.toContain('preview');
  });

  it('iTunes 面板歌手頁：最新單曲卡在熱門歌曲之前、可點播放、勾選控制', () => {
    const panel = read('src/components/ItunesSearchPanel.vue');
    expect(panel).toContain('data-itunes-latest');
    expect(panel.indexOf('data-itunes-latest')).toBeLessThan(panel.indexOf("t('itunes.artistTopSongs')"));
    expect(panel).toContain('show.latestSingle');
    expect(panel).toContain('show.hotSongs');
    expect(panel).toContain('show.moreWorks');
    expect(panel).toContain('pickLatestPlayable');
    expect(panel).toContain("ui.openNowPlaying('cover')");
    expect(panel).toContain("t('artist.notPlayable')");
    expect(panel).toContain('searchItunesArtistWorks');
    expect(panel).toContain('mergeArtistWorks');
  });
});

describe('1.0.39 補齊候選匹配（0% 不預選）', () => {
  const local = {
    title: '罪過', artist: '陳慧琳', artistEnglishName: 'Kelly Chen',
    album: '罪過', durationSec: 240,
  };

  it('全錯候選 0%：不夠格、不預選', () => {
    const wrong = [
      mkTrack(201, '都是你的錯', '1999-08-04', 1, 22),
      mkTrack(202, 'Love Paradise', '2004-01-01', 2, 22),
    ];
    // 歌手相同但歌名全錯：分數只有歌手分，仍不夠格。
    const ranked = rankItunesCandidates(local, wrong);
    expect(ranked.every((c) => !c.eligible)).toBe(true);
    expect(pickPreselectCandidate(local, wrong)).toBeNull();
    const zero = mkTrack(203, '完全不同的歌', '2020-01-01', 3, 999, '別人');
    zero.collectionName = '別的專輯';
    zero.durationSec = 100;
    expect(scoreItunesCandidate(local, zero)).toBe(0);
    expect(pickPreselectCandidate(local, [zero])).toBeNull();
  });

  it('正確候選排第一並可預選，錯候選在後', () => {
    const good = mkTrack(11, '罪過', '2026-12-21', 33);
    const wrong = mkTrack(201, '都是你的錯', '1999-08-04', 1);
    const ranked = rankItunesCandidates(local, [wrong, good]);
    expect(ranked[0].track.trackId).toBe(11);
    expect(ranked[0].eligible).toBe(true);
    expect(ranked[0].score).toBe(100);
    expect(pickPreselectCandidate(local, [wrong, good])?.track.trackId).toBe(11);
  });

  it('英文名別名對上：本地陳慧琳 / Kelly Chen ↔ 候選 Kelly Chen', () => {
    const cand = mkTrack(11, '罪過', '2026-12-21', 33, 22, 'Kelly Chen');
    expect(scoreItunesCandidate(local, cand)).toBe(100);
    // 本地只有英文名、候選中文名：靠歌名+專輯+時長雙佐證夠格。
    const candZh = mkTrack(12, '罪過', '2026-12-21', 33, 22, '陳慧琳');
    const ranked = rankItunesCandidates(
      { title: '罪過', artist: 'Kelly Chen', album: '罪過', durationSec: 240 },
      [candZh],
    );
    expect(ranked[0].eligible).toBe(true);
  });

  it('同名異曲（歌名同、歌手不同、無佐證）不預選', () => {
    const other = mkTrack(301, '罪過', '2026-12-21', 301, 999, '別人');
    other.collectionName = '別的專輯';
    other.durationSec = 100;
    expect(pickPreselectCandidate(local, [other])).toBeNull();
  });

  it('繁簡對上：罪过 / 陈慧琳 ↔ 罪過 / 陳慧琳', async () => {
    await ensureZhConvertLoaded();
    const cand = mkTrack(11, '罪過', '2026-12-21', 33, 22, '陳慧琳');
    const score = scoreItunesCandidate(
      { title: '罪过', artist: '陈慧琳', album: '罪过', durationSec: 240 },
      cand,
    );
    expect(score).toBe(100);
  });

  it('候選搜尋只查歌曲 entity=song limit=50', () => {
    const url = buildItunesSongSearchUrl('罪過 陳慧琳', 'TW');
    expect(url).toContain('entity=song');
    expect(url).not.toContain('album');
    expect(url).toContain('limit=50');
  });

  it('補齊 sheet：只預選 eligible、無夠格明說、繁簡字典先載入', () => {
    const sheet = read('src/components/ItunesMetaSheet.vue');
    expect(sheet).toContain('ranked[0]?.eligible');
    expect(sheet).not.toContain('selectCandidate(scored[0].track)');
    expect(sheet).toContain('data-itunes-no-qualified');
    expect(sheet).toContain("t('itunes.noQualifiedCandidates')");
    expect(sheet).toContain('ensureZhConvertLoaded');
    expect(sheet).toContain('searchItunesSongs');
    expect(sheet).toContain('artistEnglishName: song.artistEnglishName');
  });

  it('版本 1.0.39 / versionCode 40', () => {
    expect(JSON.parse(read('package.json')).version).toBe('1.0.39');
    const gradle = read('android/app/build.gradle');
    expect(gradle).toContain('versionCode 40');
    expect(gradle).toContain('versionName "1.0.39"');
    expect(read('.github/workflows/zh-tw-build.yml')).toContain('ARM64-v1.0.39');
  });
});
