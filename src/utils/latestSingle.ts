import { normalizeMatchText } from '@/services/itunes/itunesClient';
import type { Song } from '@/types/music';

/** iTunes 最新發行名去掉「- Single / - EP」後綴才是曲名。 */
export function latestTrackTitle(collectionName: string): string {
  return String(collectionName || '')
    .replace(/\s*-\s*(single|ep)$/i, '')
    .trim();
}

/**
 * 1.0.37 最新單曲點擊播放配對：先曲名全等＋歌手相符，再曲名
 * 全等唯一候選，最後曲名前綴＋歌手相符。配不到回 null 明說，
 * 不亂播同名異曲。
 */
export function pickLatestPlayable(
  candidates: Song[],
  title: string,
  artistNames: string[],
): Song | null {
  const target = normalizeMatchText(title);
  if (!target || !candidates.length) return null;
  const artists = artistNames.map((a) => normalizeMatchText(a)).filter(Boolean);
  const artistHit = (song: Song) => {
    const a = normalizeMatchText(song.artist || '');
    return Boolean(a && artists.some((x) => a.includes(x) || x.includes(a)));
  };
  const exact = candidates.filter((s) => normalizeMatchText(s.title) === target);
  const exactArtist = exact.find(artistHit);
  if (exactArtist) return exactArtist;
  if (exact.length === 1) return exact[0];
  const prefix = candidates.filter((s) => {
    const t = normalizeMatchText(s.title);
    return t.startsWith(target) || target.startsWith(t);
  });
  return prefix.find(artistHit) || null;
}
