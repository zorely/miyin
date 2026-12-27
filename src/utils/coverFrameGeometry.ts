/**
 * 1.0.44 直屏封面單一幾何來源（原創實現）。
 *
 * 根因證據（真機雙層錯位）：靜幀墊底（np-static-poster-art）、
 * 環形槽位圖（art-layer）與原生影片（MotionCover backdrop／
 * overlay anchor）三層各自用不同公式算框——靜幀依 variant
 * class 置中收窄、槽位圖全寬貼頂、原生 backdrop 容器全寬×
 * 框高再 aspect-fit 置中；variant 又吃 motionBackdropWanted，
 * 無縫展開轉場期間 wanted 被關掉，三層在不同時刻翻 variant，
 * 於是上層影片圓角框偏位縮小、下層靜幀底部露出、左上黑塊。
 *
 * 修法：三層共用本模組算出的同一矩形（CSS 變數注入 overlay，
 * 原生 payload 直接送同一矩形）；variant 只看原始需求
 * （沉浸＋封面模式＋有影片），轉場期間不翻。任一時刻只一層
 * 銳利封面可見：影片就緒（且來源與目前歌曲一致）才撤靜幀，
 * 切歌先撤舊影片就緒旗標、靜幀先上，新影片首幀到才換層。
 */

export type CoverFrameVariant = 'tall' | 'square' | 'full';

export interface CoverFrameRect {
  left: number;
  top: number;
  width: number;
  height: number;
  variant: CoverFrameVariant;
}

export interface CoverFrameInput {
  viewportWidth: number;
  viewportHeight: number;
  /** 量測到的沉浸封面框高（歌名列頂緣上方）；0 = 未量到。 */
  frameHeight: number;
  variant: CoverFrameVariant;
}

/**
 * 唯一封面框矩形（CSS px，overlay 座標系，貼頂）：
 * - tall（直式 3:4 影片）：高 = min(4/3 寬, 框高)，寬隨比例
 *   收窄置中，完整不裁。
 * - square（方形影片）：邊長 = min(寬, 框高)，置中貼頂，
 *   與原生 aspect-fit 在同矩形內完全重合（不再垂直置中錯位）。
 * - full（本地／橫式影片或無影片）：全寬 × 框高，內容
 *   aspect-fit 置中，靜幀與影片同框同 object-position。
 */
export function coverFrameRect(input: CoverFrameInput): CoverFrameRect {
  const vw = Math.max(0, Number(input.viewportWidth) || 0);
  const vh = Math.max(0, Number(input.viewportHeight) || 0);
  const frameH = Number(input.frameHeight) > 0 ? Number(input.frameHeight) : vh;
  const capH = Math.max(0, Math.min(frameH, vh || frameH));
  if (input.variant === 'tall') {
    const height = Math.min((vw * 4) / 3, capH || (vw * 4) / 3);
    const width = Math.min(vw, (height * 3) / 4);
    return { left: (vw - width) / 2, top: 0, width, height, variant: 'tall' };
  }
  if (input.variant === 'square') {
    const side = Math.min(vw, capH || vw);
    return { left: (vw - side) / 2, top: 0, width: side, height: side, variant: 'square' };
  }
  return { left: 0, top: 0, width: vw, height: capH, variant: 'full' };
}

/** 影片就緒旗標是否屬於目前這首的影片來源（切歌舊層先撤）。 */
export function isReadyForCurrentSrc(
  readySrc: string | null | undefined,
  currentSrc: string | null | undefined,
  sameSrc: (a?: string | null, b?: string | null) => boolean,
): boolean {
  const cur = String(currentSrc || '').trim();
  if (!cur) return false;
  return sameSrc(readySrc, cur);
}

export interface CoverLayerVisibility {
  /** 靜幀墊底層可見。 */
  poster: boolean;
  /** 環形槽位圖可見（沉浸有靜幀時永遠退場，避免雙層）。 */
  ringArt: boolean;
  /** 影片層可視為已上畫面（靜幀可撤）。 */
  video: boolean;
}

/**
 * 任一時刻只一層銳利封面：影片就緒且來源對得上目前歌曲，
 * 靜幀與槽位圖才退場；否則靜幀（或槽位圖，二擇一）墊底。
 * 淡出重合只允許同矩形的靜幀→影片交叉淡入。
 */
export function coverLayerVisibility(input: {
  immersive: boolean;
  hasPoster: boolean;
  videoReadyForCurrent: boolean;
}): CoverLayerVisibility {
  const video = Boolean(input.videoReadyForCurrent);
  if (!input.immersive) {
    return { poster: false, ringArt: !video, video };
  }
  if (input.hasPoster) {
    return { poster: !video, ringArt: false, video };
  }
  return { poster: false, ringArt: !video, video };
}
