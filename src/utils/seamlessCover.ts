/**
 * 1.0.37 無縫展開（專輯頁 → 播放頁）：兩頁共用同一個原生
 * MotionCover 播放器／overlay，展開只做位置／尺寸／圓角過渡。
 * 這裡放純函數：來源比對與 FLIP keyframes，方便單元測試。
 */

export interface SeamlessRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface SeamlessCoverState {
  /** 動態封面來源（本地檔／快取 mp4），與播放頁比對用。 */
  src: string;
  /** 專輯頁 header 矩形（CSS px，展開起點／收起終點）。 */
  rect: SeamlessRect | null;
  /** WebView <video> 路徑的目前秒數，展開不重播。 */
  videoTime: number;
  /** 專輯頁影片首幀已就緒，播放頁不重設靜幀門控。 */
  ready: boolean;
}

/** 同一支影片才算無縫（路徑正規化：去空白、file:// 前綴差異）。 */
export function isSameMotionSrc(a?: string | null, b?: string | null): boolean {
  const clean = (v?: string | null) =>
    String(v || '').trim().replace(/^file:\/\//i, '').replace(/\/+$/, '');
  const x = clean(a);
  const y = clean(b);
  return Boolean(x && y && x === y);
}

/**
 * FLIP keyframes：全屏 overlay 以 transform-origin 0 0 從專輯
 * header 矩形縮放展開（圓角 16 → 0）；reverse 為收起。
 * 原生影片 overlay 由 MotionCover rAF 逐幀跟隨 anchor 矩形，
 * 所以影片本身不重載、不跳幀，只跟著矩形變形。
 */
export function seamlessExpandKeyframes(
  rect: SeamlessRect | null | undefined,
  viewport: { width: number; height: number },
  reverse: boolean,
): Keyframe[] | null {
  if (!rect || viewport.width <= 0 || viewport.height <= 0) return null;
  if (rect.width < 40 || rect.height < 40) return null;
  const sx = Math.max(0.05, Math.min(1, rect.width / viewport.width));
  const sy = Math.max(0.05, Math.min(1, rect.height / viewport.height));
  const from: Keyframe = {
    transform: `translate3d(${rect.left}px, ${rect.top}px, 0) scale3d(${sx}, ${sy}, 1)`,
    borderRadius: '16px',
    opacity: 1,
  };
  const to: Keyframe = {
    transform: 'translate3d(0, 0, 0) scale3d(1, 1, 1)',
    borderRadius: '0px',
    opacity: 1,
  };
  return reverse ? [to, from] : [from, to];
}

/** 音源優先序簽名：解析快取必須含順序，換源後舊快取自動失效。 */
export function sourcePrioritySignature(
  order: string[] | undefined,
  originPluginId?: string,
): string {
  const list = (order || []).map((id) => String(id || '').trim()).filter(Boolean);
  return `${list.join('>')}|origin:${String(originPluginId || '').trim()}`;
}
