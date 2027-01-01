import type { LyricLine} from '@/types/music';
import { convertToTraditionalChars} from '@/utils/zhConvert';

/**
* 1.0.45 歌詞海報選句過濾（原創實現）。
*
* 根因：海報選句列表直接吃全部歌詞行，首行「專輯名-歌手」
* 標題行與作詞／作曲等製作資訊行也被算成歌詞句，可被選、
* 甚至被預設選中；預覽選的是目前播放位置附近三句，列表
* 卻停在頂部，兩邊看起來不一致。
*
* 修法：標題行（歌名-歌手／歌手-歌名／專輯名-歌手）與製作
* 資訊行不進選句列表；比對前先簡轉繁字形正規化，簡體標籤
* （声音的隐喻）與繁體歌詞行（聲音的隱喻-徐佳瑩）也對得上。
*/

const CREDIT_PREFIX =
/^(作詞|作曲|編曲|製作人?|監製|混音|母帶|錄音|和聲|合聲|吉他|貝斯|鼓手?|鍵盤|弦樂|詞|曲|演唱|原唱|翻唱|出品|發行|版權|OP|SP)\s*[:：]/i;

function normalizeForMatch(raw: string): string {
return convertToTraditionalChars(String(raw || ''))
.normalize('NFKC')
.toLowerCase()
.replace(/[\s\-–—·・|/\\:：,，.。!！?？'"“”‘’()（）[\]]/g, '');
}

/** 是否為標題行（歌名/專輯名與歌手名以分隔符拼成的首行）。 */
export function isPosterTitleLine(
text: string,
names: { title?: string; artist?: string; album?: string},
): boolean {
const line = normalizeForMatch(text);
if (!line) return true;
const title = normalizeForMatch(names.title || '');
const artist = normalizeForMatch(names.artist || '');
const album = normalizeForMatch(names.album || '');
const combos = [
title && artist? title + artist: '',
title && artist? artist + title: '',
album && artist? album + artist: '',
album && artist? artist + album: '',
].filter(Boolean);
if (combos.includes(line)) return true;
// 只有歌名本身重複成一行（無歌手）也算標題行。
if (title && line === title) return true;
return false;
}

/** 是否為製作資訊行（作詞：…／編曲：…等），不算歌詞句。 */
export function isPosterCreditLine(text: string): boolean {
const clean = convertToTraditionalChars(String(text || '')).trim();
return CREDIT_PREFIX.test(clean);
}

/** 海報可选歌詞句：去空行、標題行、製作資訊行，順序不變。 */
export function filterPosterLyricLines(
lines: LyricLine[],
names: { title?: string; artist?: string; album?: string},
): LyricLine[] {
return (lines || []).filter((line) => {
const text = String(line?.text || '').trim();
if (!text) return false;
if (isPosterTitleLine(text, names)) return false;
if (isPosterCreditLine(text)) return false;
return true;
});
}
