/* 實測維持熱量與每週檢查（spec.md「上游重做：每日目標照紀錄走、一週一個數」）：用「上週日往前 16 週吃了多少」加上「體重怎麼變」
   反推這個人實際每天燒多少；每週一檢查一次，全自動往它調（weeklyCheck），不出確認卡。

     維持熱量 ＝ 平均攝取 − 體重斜率(kg/天) × 7700

   體重持平 ⇒ 吃多少就燒多少；每週掉 0.3 kg ⇒ 吃的比燒的少 330 卡/天，所以燒的比吃的多 330。
   斜率用窗口內的體重做線性迴歸，不用首尾兩點——首尾兩點會把單次量測的水分波動全部算進去。
   區間是斜率 ±1 個標準誤差換算過來的，**不是信賴區間的嚴格宣稱**，只是讓使用者看到「這個數字大約有多不確定」。

   口徑就是記錄口徑：漏記的油與飲料會讓結果偏低。一天「完整」＝午餐、晚餐都有記。
   **v2.196 窗口 56 → 112 天、整窗多串**：一週量一次、8/1–12/15 逐日重跑只有 7 天算得出來，卡在「最長一串 ≥ 42 天、漏 > 2 天就斷串」
   （一次空 4 天整串歸零）。改成空超過 7 天才切串、窗口裡所有串都用（每串自己的截距、共用斜率），門檻照合計口徑。
   沒記的日子多半吃得多，仍不能讓它推高斜率——所以只用落在串內的體重。
   lib 內禁止碰 window／document。 */
import { dayIndex, shiftDate } from './dates'
import { KCAL_PER_KG, numOrNull } from './formulas'

export interface DailyKcal {
  /** yyyy-mm-dd */
  date: string
  /** 當天合計（單份快照 kcal × qty 加總） */
  kcal: number
  /** 這天記完整了沒：午餐、晚餐都有記。不完整的日子不進平均、不算有記天數。 */
  complete: boolean
}

export interface WeightPoint {
  /** yyyy-mm-dd */
  date: string
  kg: number
  /** 斷點（v2.138）：斷點前後各自一段，迴歸共用斜率、各段自己的截距。目前呼叫端不帶（量法斷點只切體脂，v2.146），
   *  留給將來「換秤」那種體重也平移的斷點。切串不經過它——串號另外算（estimateMaintenance）。 */
  brk?: boolean
}

/**
 * 共用斜率、每段各自截距的迴歸（v2.138）：每段先減掉自己的平均，再合起來算斜率——換電池讓讀數整段平移時，
 * 平移不會被當成變胖或變瘦。只有一段時就是普通的最小平方法。seg 是段號（由舊到新遞增）。
 * 回 slope（每單位 x）、sxx、sse 與段數 k；sxx 為 0（每段都只有一點）時 slope 是 NaN。
 */
export function segmentedFit(pts: readonly { x: number; y: number; seg: number }[]): { slope: number; sxx: number; sse: number; k: number } {
  const groups = new Map<number, { x: number; y: number }[]>()
  for (const p of pts) groups.set(p.seg, [...(groups.get(p.seg) ?? []), p])
  let sxx = 0
  let sxy = 0
  const means: { mx: number; my: number; g: { x: number; y: number }[] }[] = []
  for (const g of groups.values()) {
    const mx = g.reduce((s, p) => s + p.x, 0) / g.length
    const my = g.reduce((s, p) => s + p.y, 0) / g.length
    for (const p of g) {
      sxx += (p.x - mx) ** 2
      sxy += (p.x - mx) * (p.y - my)
    }
    means.push({ mx, my, g })
  }
  const slope = sxy / sxx
  let sse = 0
  for (const { mx, my, g } of means) for (const p of g) sse += (p.y - (my + slope * (p.x - mx))) ** 2
  return { slope, sxx, sse, k: groups.size }
}

/**
 * 一串體重（任意順序）的可用筆數與跨度（v2.138 review）：每多一段就多一個截距要估，等於用掉一筆；
 * 跨度是**各段自己的跨度加總**——切段之後斜率只靠每段內部的分散，兩小段各量兩三天、中間隔很久，首尾相差照樣過關。
 * 沒有斷點時就是筆數與首尾相差的天數。
 */
export function segmentSpread(ws: readonly { date: string; brk?: boolean }[]): { usable: number; span: number } {
  const sorted = [...ws].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
  const segs = segmentIds(sorted)
  const bySeg = new Map<number, string[]>()
  sorted.forEach((w, i) => bySeg.set(segs[i], [...(bySeg.get(segs[i]) ?? []), w.date]))
  const span = [...bySeg.values()].reduce((s, dates) => s + spanDays(dates), 0)
  return { usable: sorted.length - Math.max(0, bySeg.size - 1), span }
}

/** 由舊到新排好的日期與斷點旗標 → 每一筆的段號。斷點標在第一筆上不算切段（前面沒有東西可比）。 */
export function segmentIds(points: readonly { brk?: boolean }[]): number[] {
  let seg = 0
  return points.map((p, i) => (p.brk && i > 0 ? ++seg : seg))
}

/** 窗口長度：16 週（假設；照本節規則重播真資料，三種窗口裡 10/19 以後唯一沒有算不出來的）。 */
export const WINDOW_DAYS = 112

/** 畫面上講窗口用週數（「近 16 週」）。WINDOW_DAYS 必須是 7 的倍數，不然會印出小數。 */
export const WINDOW_WEEKS = WINDOW_DAYS / 7

/** 兩個完整日之間空超過這麼多天才切串（假設：一週量一次，比量測間隔短的洞切不出新的體重差）。 */
export const MAX_GAP_DAYS = 7

/** 資料夠不夠的門檻（合計口徑），改數字要連 spec.md 一起改。loggedDays＝整窗完整日（假設）；weighIns 使用者 2026-10-12 定；
 *  weightSpanDays 35 是假設（各串跨度加總）；recentDays：最近 RECENT_DAYS 天裡至少幾天完整，不到就沿用（MacroFactor 的做法）。 */
export const BASELINE_NEEDS = { loggedDays: 42, weighIns: 4, weightSpanDays: 35, recentDays: 4 } as const

/** 「最近一週」的長度（含窗尾＝上週日）。 */
export const RECENT_DAYS = 7

/* 生理上不可能的結果不給數字（review M1）：一筆打錯的體重（57.5 打成 75.5 的反向、多打一個 0）
   放在窗口兩端或後段，會讓斜率變成每週好幾公斤，算出「−2160 卡」「5760 卡」這種結果。
   **這道守門只抓不可能的，不抓所有打錯的**：離群值放在中間時槓桿小，只會推到「看起來合理但錯」
   的地方，這個方法本身抓不到。界取得寬：每週 1.5 kg 對一個 75 kg 的人已是極端，維持熱量
   800–5000 涵蓋所有真實的人。 */
const MAX_PLAUSIBLE_KG_PER_WEEK = 1.5

/** 每天體重的隨機波動 σ（kg），算理論標準誤差用。Cheuvront 2004 晨起 0.51±0.20 kg；本 spec 2026-10-12 的 Monte Carlo 用 0.4。
 *  筆數少時殘差估本身不可靠（4 筆時自由度只剩 2），所以取兩者較大。 */
export const WEIGHT_SD_KG = 0.4

/** 維持熱量的合理範圍，也是資料庫 check（measured_tdee between 800 and 5000）。 */
export const PLAUSIBLE_MAINTENANCE = { min: 800, max: 5000 } as const

export type BaselineResult =
  | {
      /** 資料不夠：沿用上次的值、不問、不顯示還差幾天（spec 第 5 條）。數字只給測試與除錯看，畫面不用。 */
      status: 'insufficient'
      /** 整窗完整的天數 */
      loggedDays: number
      /** 可用體重（各串內的體重合計，每多一段扣一筆） */
      weighIns: number
      /** 各串第一筆到最後一筆體重的天數加總 */
      weightSpanDays: number
      /** 最近 RECENT_DAYS 天裡完整的天數 */
      recentDays: number
    }
  | {
      /** 算得出來但不可能是真的（見 MAX_PLAUSIBLE_KG_PER_WEEK 那段）——帶著數字是為了讓畫面說得出原因 */
      status: 'implausible'
      maintenance: number
      /** kg/週，可能是 NaN／±Infinity（有非有限的體重時） */
      slopeKgPerWeek: number
      /** slope＝體重走勢離譜（查體重紀錄）、range＝維持熱量落在界外而斜率正常（多半是飲食記錄打錯）、non-finite＝算不出來。 */
      reason: 'slope' | 'range' | 'non-finite'
    }
  | {
      status: 'ok'
      /** 實測維持熱量（卡/天） */
      maintenance: number
      /** ±1 標準誤差（殘差估） */
      low: number
      high: number
      /** 判斷要不要調整用的 1 個標準誤差（卡/天）：殘差估與理論估取大 */
      se: number
      meanIntake: number
      /** 體重斜率，kg/週（負＝在掉） */
      slopeKgPerWeek: number
      /** 整窗完整的天數 */
      loggedDays: number
      /** 落在串內、拿來迴歸的體重筆數 */
      weighIns: number
      weightSpanDays: number
      /** 切出來的串數（有完整日的） */
      runs: number
      /** 第一個完整日（窗口起點不早於它）與窗尾（上週日），含 */
      from: string
      end: string
    }

/**
 * 把 intake 的原始列加總成每日合計。營養值是**單份快照**，要乘 qty（Today.tsx 渲染時也是
 * 這樣算）。數字欄位以字串回來也吃（PostgREST 的 numeric 可能是字串）。
 * 不做窗口過濾——那是 estimateMaintenance 的事，界只在一處。
 */
export function dailyKcalFromRows(
  rows: readonly { eaten_on: string; qty: number | string; kcal: number | string; meal: string }[],
): DailyKcal[] {
  const byDate = new Map<string, { kcal: number; meals: Set<string> }>()
  for (const r of rows) {
    const d = byDate.get(r.eaten_on) ?? { kcal: 0, meals: new Set<string>() }
    d.kcal += Number(r.kcal) * Number(r.qty)
    d.meals.add(r.meal)
    byDate.set(r.eaten_on, d)
  }
  return [...byDate].map(([date, d]) => ({ date, kcal: d.kcal, complete: d.meals.has('lunch') && d.meals.has('dinner') }))
}

/**
 * 本週的窗口：窗尾是**上週日**（monday 是本週一），窗首往前 WINDOW_DAYS − 1 天。週中第一次開 App 也照本週一算。
 * 抓資料的範圍與 estimateMaintenance 的過濾共用這一處定義，不各自推一份。
 */
export function baselineWindow(monday: string): { from: string; end: string } {
  const end = shiftDate(monday, -1)
  return { from: shiftDate(end, -(WINDOW_DAYS - 1)), end }
}

/** 兩個 yyyy-mm-dd 相差幾天（見 dayIndex：UTC 日界，不經本地時區的夏令時間）。 */
function daysBetween(from: string, to: string): number {
  return dayIndex(to) - dayIndex(from)
}

/** 一串日期裡最早與最晚相差幾天；不足 2 個為 0 */
function spanDays(dates: readonly string[]): number {
  if (dates.length < 2) return 0
  const xs = dates.map(dayIndex)
  return Math.max(...xs) - Math.min(...xs)
}

const byDateAsc = <T extends { date: string }>(a: T, b: T) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0)

/** 由舊到新的完整日 → 串（[第一天, 最後一天]，含）：兩個完整日之間空超過 MAX_GAP_DAYS 天才切。 */
function loggedRuns(days: readonly string[]): { from: string; end: string }[] {
  const runs: { from: string; end: string }[] = []
  for (const day of days) {
    const cur = runs[runs.length - 1]
    // daysBetween 連續兩天是 1，所以中間空的天數 ＝ daysBetween − 1
    if (cur !== undefined && daysBetween(cur.end, day) - 1 <= MAX_GAP_DAYS) cur.end = day
    else runs.push({ from: day, end: day })
  }
  return runs
}

/**
 * 本週窗口的估計。endDate 是窗尾（含）——呼叫端傳 baselineWindow(本週一).end，也就是上週日。
 * 窗口外的資料（含 endDate 之後）完全不參與。
 *
 * 窗口裡所有串都用：攝取平均整窗的完整日；體重只用落在串內的，每串（與串內的斷點段）自己的截距、共用斜率。
 * 門檻照合計口徑（spec 第 4 條）；最近 RECENT_DAYS 天完整不到 recentDays 就是資料不夠。
 */
export function estimateMaintenance(
  dailyKcal: readonly DailyKcal[],
  weights: readonly WeightPoint[],
  endDate: string,
): BaselineResult {
  const winStart = shiftDate(endDate, -(WINDOW_DAYS - 1))
  const inWindow = (date: string) => date >= winStart && date <= endDate

  // 同一天若重複，後者覆蓋前者；呼叫端本來就該給每日合計，這裡不替它加總第二次
  const byDate = new Map<string, DailyKcal>()
  for (const d of dailyKcal) if (inWindow(d.date)) byDate.set(d.date, d)
  const complete = [...byDate.values()].filter((d) => d.complete).sort(byDateAsc)
  const recentFrom = shiftDate(endDate, -(RECENT_DAYS - 1))
  const recentDays = complete.filter((d) => d.date >= recentFrom).length
  const runs = loggedRuns(complete.map((d) => d.date))
  // 起點不早於窗口裡第一個完整日（spec 第 2 條）
  const start = complete[0]?.date ?? winStart

  const sortedW = weights.filter((w) => inWindow(w.date)).sort(byDateAsc)
  const groups = runs.map((run) => sortedW.filter((w) => w.date >= run.from && w.date <= run.end)).filter((g) => g.length > 0)

  /* 串號直接給 segmentedFit 的 seg，不經過 brk（brk 留給體重也平移的斷點）：串內若還有 brk，再往下切段。
     可用筆數與跨度照 segmentSpread 的合計口徑——每串各算，再每多一串扣一筆。 */
  const pts: { x: number; y: number; seg: number }[] = []
  let segBase = 0
  let usable = 0
  let span = 0
  for (const g of groups) {
    const ids = segmentIds(g)
    g.forEach((w, i) => pts.push({ x: daysBetween(start, w.date), y: w.kg, seg: segBase + ids[i] }))
    segBase += ids[ids.length - 1] + 1
    const s = segmentSpread(g)
    usable += s.usable
    span += s.span
  }
  usable -= Math.max(0, groups.length - 1)

  const loggedDays = complete.length
  const lacking = { status: 'insufficient', loggedDays, weighIns: usable, weightSpanDays: span, recentDays } as const
  if (loggedDays < BASELINE_NEEDS.loggedDays || usable < BASELINE_NEEDS.weighIns || span < BASELINE_NEEDS.weightSpanDays) return lacking

  const meanIntake = complete.reduce((s, d) => s + d.kcal, 0) / loggedDays
  const n = pts.length
  const { slope, sxx, sse, k } = segmentedFit(pts) // slope：kg/天
  // 自由度＝筆數 − 截距數 − 斜率；只有一段時就是 n − 2。usable ≥ 4 保證它 ≥ 2
  const slopeSe = Math.sqrt(sse / (n - k - 1) / sxx)

  const maintenance = meanIntake - slope * KCAL_PER_KG
  const slopeKgPerWeek = slope * 7
  const nonFinite = !Number.isFinite(maintenance) || !Number.isFinite(slopeKgPerWeek)
  const slopeOut = Math.abs(slopeKgPerWeek) > MAX_PLAUSIBLE_KG_PER_WEEK
  const rangeOut = maintenance < PLAUSIBLE_MAINTENANCE.min || maintenance > PLAUSIBLE_MAINTENANCE.max
  if (nonFinite || slopeOut || rangeOut) {
    // 斜率先判：體重走勢離譜時，維持熱量落界外只是它的後果，要叫人查的是體重
    const reason = nonFinite ? 'non-finite' : slopeOut ? 'slope' : 'range'
    return { status: 'implausible', maintenance, slopeKgPerWeek, reason }
  }
  if (recentDays < BASELINE_NEEDS.recentDays) return lacking

  const half = slopeSe * KCAL_PER_KG
  // 假設每天的波動互相獨立；實際會連續幾天偏高或偏低，真實誤差更大
  const theorySe = (WEIGHT_SD_KG / Math.sqrt(sxx)) * KCAL_PER_KG
  return {
    status: 'ok',
    maintenance,
    low: maintenance - half,
    high: maintenance + half,
    se: Math.max(half, theorySe),
    meanIntake,
    slopeKgPerWeek,
    loggedDays,
    weighIns: n,
    weightSpanDays: span,
    runs: runs.length,
    from: start,
    end: endDate,
  }
}

/**
 * 照 targetKcal 吃，預期每週體重變化（kg）：負＝會瘦、正＝會胖。
 * 跟 computeTargets 的 dailyDelta 是同一個換算的反方向。
 */
export function expectedWeeklyChangeKg(maintenance: number, targetKcal: number): number {
  return ((targetKcal - maintenance) * 7) / KCAL_PER_KG
}

/* ── 每週檢查（spec 第 6、7 條）：全自動，不出確認卡。 ── */

/** 不動帶的下限（假設：SE 照每天獨立算，偏樂觀）。不動帶＝max(1 SE, 這個)。 */
export const DEADBAND_MIN_KCAL = 50
/** 每週最多調這麼多（假設：MacroFactor 例子裡 500 卡的落差 3 週只調 200–300）。 */
export const WEEKLY_STEP_MAX_KCAL = 100

/** 這週要不要跑週檢查：plan_week（最近一次週檢查的週一）還不是本週一。 */
export function needsWeeklyCheck(planWeek: string | null | undefined, monday: string): boolean {
  return planWeek == null || planWeek < monday
}

export interface WeeklyCheckInput {
  /** profile.measured_tdee（現用的回推值）；null／讀不懂＝冷啟動，還在用公式 */
  measuredTdee: number | string | null | undefined
  /** profile.tdee_catching_up：冷啟動後第一次換過去起、還沒進不動帶 */
  catchingUp: boolean
  /** 本週的公式值（BMR × 活動係數，用本週快照算）：冷啟動時的現用值 */
  formulaTdee: number
  /** 本週的公式 BMR（同一份快照）；往下調時的底。null＝不設底 */
  bmr: number | null
  /** profile.use_custom_targets：自己填目標期間照跑但不調 */
  useCustomTargets: boolean
  /** estimateMaintenance(…, baselineWindow(本週一).end) */
  result: BaselineResult
}

/**
 * 週檢查的結論：
 * - hold：不寫維持熱量那幾欄。custom＝自己填目標；lacking／suspect＝資料不夠或不可能，沿用上次的值、不問。
 * - same：回推在不動帶內（或被 BMR 底擋住動不了），不改值。bmrFloor＝回推比 BMR 還低、被擋在現值。
 * - settle：追上階段的回推已進不動帶，或被 BMR 底／800–5000 擋住走不動——不改值，只把 tdee_catching_up 關掉。
 * - adjust：改 measured_tdee。prev＝改之前的 measured_tdee（從公式換過去那次是 null，「還原」就回到冷啟動）；
 *   fromFormula＝這次是從公式換過去；catchingUp＝寫回 tdee_catching_up 的值；bmrFloor＝往下調碰到 BMR、停在 BMR。
 */
export type WeeklyCheck =
  | { kind: 'hold'; reason: 'custom' | 'lacking' | 'suspect' | 'no-tdee' }
  | { kind: 'same'; bmrFloor: boolean }
  | { kind: 'settle' }
  | { kind: 'adjust'; tdee: number; prev: number | null; fromFormula: boolean; catchingUp: boolean; bmrFloor: boolean }

/**
 * 每週一的檢查（spec 第 6 條）。d＝回推 − 現用，不動帶＝max(1 SE, DEADBAND_MIN_KCAL)。
 * - 追上階段（冷啟動，或 catchingUp）：直接朝回推值走，每週最多 WEEKLY_STEP_MAX_KCAL，直到 |d| 進入不動帶或碰到 BMR 底。公式已知偏高，不移一半。
 *   冷啟動一律寫入（從公式換過去，就算差在不動帶內）：從此用 measured_tdee（第 1 條）。
 * - 之後：|d| 在不動帶內不動；超過就往回推值移一半，每週最多 WEEKLY_STEP_MAX_KCAL。
 * - 往下調不低於 BMR（往上不管）；寫入值夾 800–5000（資料庫 check）。
 * 全部比捨入後的整數：存的是整數，不捨入的話差距剛好等於不動帶這種邊界永遠碰不到。
 */
export function weeklyCheck(input: WeeklyCheckInput): WeeklyCheck {
  if (input.useCustomTargets) return { kind: 'hold', reason: 'custom' }
  const { result } = input
  if (result.status === 'insufficient') return { kind: 'hold', reason: 'lacking' }
  if (result.status === 'implausible') return { kind: 'hold', reason: 'suspect' }

  const measured = numOrNull(input.measuredTdee)
  const fromFormula = measured === null
  const inUse = measured ?? input.formulaTdee
  if (!Number.isFinite(inUse)) return { kind: 'hold', reason: 'no-tdee' }
  const cur = Math.round(inUse)
  const est = Math.round(result.maintenance)
  const d = est - cur
  const band = Math.max(Math.round(result.se), DEADBAND_MIN_KCAL)
  const catching = fromFormula || input.catchingUp

  if (!fromFormula && Math.abs(d) <= band) return catching ? { kind: 'settle' } : { kind: 'same', bmrFloor: false }

  const cap = (x: number) => Math.max(-WEEKLY_STEP_MAX_KCAL, Math.min(WEEKLY_STEP_MAX_KCAL, x))
  let next = Math.round(cur + cap(catching ? d : d / 2))
  let bmrFloor = false
  if (next < cur && input.bmr !== null && Number.isFinite(input.bmr)) {
    // 現值已經低於 BMR 時就停在現值：往下調的底不能反過來把它往上推
    const floor = Math.min(cur, Math.ceil(input.bmr))
    if (next < floor) {
      next = floor
      bmrFloor = true
    }
  }
  next = Math.min(PLAUSIBLE_MAINTENANCE.max, Math.max(PLAUSIBLE_MAINTENANCE.min, next))
  /* 追上階段走不動了（被 BMR 底或 800–5000 擋住）也算結束：再等也進不了不動帶，旗標開著只會讓「剛從公式換過來」一直掛著。
     之後的階段同樣受這個底限制，關掉旗標不改變往下的結果。 */
  if (!fromFormula && next === cur) return catching ? { kind: 'settle' } : { kind: 'same', bmrFloor }
  return {
    kind: 'adjust',
    tdee: next,
    prev: measured,
    fromFormula,
    catchingUp: catching && !bmrFloor && Math.abs(est - next) > band,
    bmrFloor,
  }
}

/** 週檢查要寫進 profile 的維持熱量欄位（快照欄另外寫）。measured_tdee_on 蓋成本週一：調整是整週生效的。 */
export interface TdeePatch {
  measured_tdee?: number | null
  measured_tdee_prev?: number | null
  measured_tdee_on?: string | null
  tdee_catching_up?: boolean
}

export function weeklyCheckPatch(check: WeeklyCheck, monday: string): TdeePatch {
  if (check.kind === 'settle') return { tdee_catching_up: false }
  if (check.kind !== 'adjust') return {}
  return { measured_tdee: check.tdee, measured_tdee_prev: check.prev, measured_tdee_on: monday, tdee_catching_up: check.catchingUp }
}

/**
 * 「還原」（spec 第 7 條）：只撤銷最近一次調整，不用確認、不另外凍結，下週一照規則再算。
 * prev 是 null（那次是從公式換過去）＝清回 null、回到冷啟動，下週一重新進入追上階段。
 * measured_tdee_on 一起清掉：調整紀錄那行靠它判斷要不要出（prev 為 null 而 on 有值＝「從公式改成照紀錄」那種）。
 * tdee_catching_up 只在回到冷啟動時清（冷啟動本身就是追上）；其餘照舊——撤銷前的旗標沒有另外存，撤銷的是追上階段最後一步時，
 * 旗標停在關掉，下週一照一般階段移一半（spec「維持熱量每週檢查」寫明的限制）。
 */
export function restoreTdeePatch(prev: number | string | null | undefined): TdeePatch {
  const p = numOrNull(prev)
  return p === null
    ? { measured_tdee: null, measured_tdee_prev: null, measured_tdee_on: null, tdee_catching_up: false }
    : { measured_tdee: p, measured_tdee_prev: null, measured_tdee_on: null }
}

/** 照紀錄算的維持熱量比 BMR 還低（「怎麼算的」那行「可能有漏記」用）：比捨入後的整數。 */
export function estimateBelowBmr(result: BaselineResult, bmr: number | null): boolean {
  return result.status === 'ok' && bmr !== null && Number.isFinite(bmr) && Math.round(result.maintenance) < Math.ceil(bmr)
}
