/* 左滑露出刪除鈕的放手判定（飲食列與訓練組列共用；禁沾 DOM）。兩邊的手勢規則不該分岔，
   開啟時停的位置（REVEAL）因版面不同才各自定義。CLICK_GRACE_MS 週列的切週手勢也用。 */

/** 放手時位移超過它就吸附開啟，沒超過視為反悔。 */
const OPEN_AT = 24
/** 甩一下就開：速度夠快時不要求拖滿距離，否則短促的手勢會被判成反悔。 */
const FLING_VELOCITY = 320
const MAX_RELEASE_VELOCITY = 1500
/** 拖曳結束後這段時間內的 click 都當成「瀏覽器補的那一下」吃掉。 */
export const CLICK_GRACE_MS = 150

/** 放手速度交棒給吸附 spring 前先夾上限（px/s）。 */
export const clampReleaseVelocity = (velocity: number): number =>
  Math.max(-MAX_RELEASE_VELOCITY, Math.min(MAX_RELEASE_VELOCITY, velocity))

/** moved 是列實際的位移，不是指標的原始位移。速度也要配 moved < 0 把關：縱向甩動時的
 *  velocity 雜訊不該被判成開啟。 */
export const shouldOpenSwipe = (moved: number, velocity: number): boolean =>
  moved < -OPEN_AT || (velocity < -FLING_VELOCITY && moved < 0)

/** 幫我想整張卡左右滑（v2.174）：畫面左緣這麼寬內起手不認（iOS 從左緣右滑是返回；spec 定 20px）。 */
export const PAGE_EDGE_PX = 20
/** 到頭／到底那一邊只拉得動這麼多（motion 的 dragElastic；spec「約 1/4」）。 */
export const PAGE_END_ELASTIC = 0.25
/** 甩得夠快就翻（px/s）：不必拖過半張卡（我定的，可調；跟左滑刪除的 320 同一級，翻整張卡要求高一點）。 */
const PAGE_FLING_VELOCITY = 400
/** 甩的時候至少要動這麼多，免得點一下的抖動被當成甩（同左滑刪除的 OPEN_AT）。 */
const PAGE_FLING_MIN = OPEN_AT
/** 放手前停住超過這麼久（ms），速度當 0：motion 的放手速度只看 pointermove 的歷史，停住不會更新（我定的，約 6 幀）。 */
export const PAGE_IDLE_MS = 100

export interface PageSwipe {
  /** 放手時橫向位移（px，往左是負的）；指標的位移，不是卡片的（到頭時卡片被阻尼、減少動態時卡片不動）。 */
  offset: number
  /** 放手時橫向速度（px/s）。 */
  velocity: number
  /** 放手前停住多久（ms，最後一次移動到放手）；超過 PAGE_IDLE_MS 速度當 0。 */
  idleMs: number
  /** 卡寬（px）。 */
  width: number
  /** 起手的畫面 x（px）。 */
  startX: number
  /** 方向鎖定成哪一軸；縱向（捲動、sheet 下拉）或還沒鎖定都不翻。 */
  axis: 'x' | 'y' | null
  hasPrev: boolean
  hasNext: boolean
}

/**
 * 放手時翻不翻、往哪翻：往左滑＝下一個、往右＝上一個；滑過卡寬一半、或往同方向甩得夠快才翻。
 * 到頭／到底那一邊不翻（卡片只拉得動約 1/4 再彈回）。左緣起手、縱向移動不翻。
 */
export function pageSwipe(s: PageSwipe): 'next' | 'prev' | 'stay' {
  if (s.axis !== 'x' || s.startX < PAGE_EDGE_PX || s.offset === 0) return 'stay'
  const dir = s.offset < 0 ? 'next' : 'prev'
  if (dir === 'next' ? !s.hasNext : !s.hasPrev) return 'stay'
  const sign = s.offset < 0 ? -1 : 1
  // 甩了又停住才放手：那一甩不算數
  const velocity = s.idleMs > PAGE_IDLE_MS ? 0 : s.velocity
  const far = Math.abs(s.offset) > s.width / 2
  const fling = velocity * sign > PAGE_FLING_VELOCITY && Math.abs(s.offset) > PAGE_FLING_MIN
  // 拖過半張又往回甩：當成反悔
  const backFling = velocity * sign < -PAGE_FLING_VELOCITY
  return (far && !backFling) || fling ? dir : 'stay'
}
