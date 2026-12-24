/**
 * 1.0.39 沉浸封面框高：由下半部（歌名列＋控制區）實際高度決定，
 * 不再固定全寬 3:4（100vw×4/3）。
 *
 * 根因證據：封面框高原本與下半部高度完全脫鉤——tall 框固定
 * 133vw、方形框全寬置中、原生 backdrop 容器全屏；下半部則是
 * 入流控制區（頻譜＋進度＋規格＋播放＋即時歌詞三行＋底部列）
 * 加上貼舞台底部的歌名列，頂緣隨螢幕高與內容浮動。1.0.36
 * 拿掉封面下緣 mask 淡出、1.0.37 靜幀改 tall 全寬 cover 且
 * scrim 中段 alpha 降低後，銳利封面下緣直接壓到歌名／歌手／
 * 頻譜（372×819：封面下緣 496px、歌名頂緣約 408px，重疊
 * 約 88px），看起來像整塊下半部上移壓封面。
 *
 * 修法是結構性的：封面框底緣永遠落在歌名列頂緣上方 gap 處，
 * 框高 = 視窗高 − 下半部實測高 − gap。螢幕變矮、頻譜開啟、
 * 歌詞行數變化時框自動縮短，封面完整顯示不裁切（寬度隨
 * aspect-fit 同步收窄，兩側由主色漸層／模糊延伸承托），
 * 下半部位置維持貼底原位，不靠調間距硬擠。
 */
export interface ImmersiveCoverFrameInput {
  viewportHeight: number;
  /** 歌名列＋控制區實測總高（CSS px）；0 或未知時不夾限。 */
  blockHeight: number;
  /** 封面框底緣與歌名列頂緣之間保留的間距。 */
  gap?: number;
}

/** 封面框最小高：矮螢幕也不塌成一條，寧可與下半部輕微接近。 */
export const IMMERSIVE_COVER_FRAME_MIN_PX = 280;
export const IMMERSIVE_COVER_FRAME_GAP_PX = 12;

export function immersiveCoverFrameHeight(input: ImmersiveCoverFrameInput): number {
  const viewportHeight = Math.floor(Number(input.viewportHeight) || 0);
  if (viewportHeight <= 0) return 0;
  const blockHeight = Math.ceil(Number(input.blockHeight) || 0);
  if (blockHeight <= 0) return viewportHeight;
  const gap = Math.max(0, Number(input.gap ?? IMMERSIVE_COVER_FRAME_GAP_PX) || 0);
  const available = viewportHeight - blockHeight - gap;
  const floor = Math.min(IMMERSIVE_COVER_FRAME_MIN_PX, viewportHeight);
  return Math.max(floor, Math.min(viewportHeight, available));
}
