/* 餐建議第二版：候選一律是自己吃過的整餐（某一天某一餐的全部品項），差別只在怎麼挑——
   晚餐在今天或明天、早午餐都記了時用幫我想的「最剛好」第一名（best，v2.173 起取代依缺口挑），其他時候挑同類日最常吃的（frequent），
   沒有重複過才退回上一次（last）。同類日＝平日對平日、假日對假日。純函式、不碰 DOM。規則與 AC 見 spec.md「C. 餐建議」的「第二版」。
   第三版（午餐、晚餐）：跟「檢視日已記的其他餐＋前一天」重複的組往後排，當天其他餐出現過的店家整組拿掉。 */
import type { IntakeRow, NewIntake } from './api'
import { categoryOf, isMealType, rowCategory, type FoodCategory } from './categories'
import { isWeekend, shiftDate } from './dates'
import { num, sumIntake } from './formulas'
import { bestNeed, helpCandidates, mealCombos, otherMealAnchors, rankBest, type HelpPick } from './helpPick'
import type { LogRecord } from './logFind'
import { perServing, type MealFood } from './logMeal'
import { MEALS, type MealKey } from './meals'
import { suffixOf, type CustomCtx } from './portionMods'
import { rowVendor } from './mealVendor'

/** 回看天數，含第 28 天（D-28 是同一個星期幾）。 */
export const REPEAT_LOOKBACK_DAYS = 28

/** 回看查詢的一列。營養值是單份快照；foods 是 null＝不指食物（food_id 空，段 2 乙）。 */
export interface RepeatSourceRow {
  id: number
  eaten_on: string
  meal: MealKey
  food_id: number | null
  qty: number
  kcal: number
  protein: number
  fat: number
  carb: number
  name: string | null
  /** 份量微調（v2.156）；舊 fixture 沒有這欄當沒調。快照數字已是調過的。 */
  mods?: string[]
  /** 這一餐在哪買（只有食物本身沒店家時有值）；舊 fixture 沒有這欄當沒記。 */
  vendor?: string | null
  created_at?: string
  /** 紀錄自己的類型（food_id 空的才有）；舊 fixture 沒有這欄當沒有。 */
  category?: string | null
  /** custom 同 IntakeRow.foods。 */
  foods: { name: string; vendor: string | null; category: string | null; custom?: CustomCtx | null } | null
}

export interface RepeatItem {
  food_id: number
  qty: number
  kcal: number
  protein: number
  fat: number
  carb: number
  /** 寫入用的快照，來源是 null 就寫 null，不可把 foods.name 寫進去。 */
  name: string | null
  /** 顯示用：row.name ?? foods.name，有份量微調就接「（中杯・微糖）」。 */
  label: string
  /** 來源那一筆的份量微調：照搬時原樣寫回（數字已是調過的，不重算），之後再改微調才不會從錯的基準算。 */
  mods: string[]
  /** 顯示與排除同店家用：foods.vendor ?? 來源那筆記的店家（rowVendor）。 */
  vendor: string | null
  /** 寫入用：來源那筆自己記的店家（intake.vendor），照搬；沒記是 null（v2.167 起食物本身有店家的紀錄也可能記了別家）。 */
  intakeVendor: string | null
  /** null＝還沒分類，不參與類型的重複判斷。 */
  category: FoodCategory | null
}

/** best＝幫我想「最剛好」的第一名（標「建議」，v2.173）；frequent＝同類日出現 ≥ 2 次中最多次的（「常吃」）；last＝最近一個同類日（「上次」）。 */
export type SuggestSource = 'best' | 'frequent' | 'last'

export interface RepeatSuggestion {
  sourceDate: string
  meal: MealKey
  items: RepeatItem[]
  /** Σ kcal×qty，不捨入。 */
  kcal: number
  source: SuggestSource
}

/** 今日頁吃的：每餐顯示的那一組。 */
export type RepeatByMeal = Partial<Record<MealKey, RepeatSuggestion>>

/* 同批寫入的 created_at 相同，所以要靠 id。created_at 用字串比較，缺值排最前。 */
function bySourceOrder(a: RepeatSourceRow, b: RepeatSourceRow): number {
  const at = a.created_at ?? ''
  const bt = b.created_at ?? ''
  if (at !== bt) return at < bt ? -1 : 1
  return a.id - b.id
}

/** 一天一餐的整組。key＝food_id 集合（不看份量），判斷「同一組」用。 */
interface DayCombo {
  date: string
  key: string
  items: RepeatItem[]
  kcal: number
  protein: number
  fat: number
  carb: number
}

/* 回看窗內、檢視日之前、該餐別的每一天各成一組（新的在前）。不指食物的列（food_id 空）略過，整天都略過就不算那天。 */
function combosOf(rows: RepeatSourceRow[], viewDate: string, meal: MealKey): DayCombo[] {
  const earliest = shiftDate(viewDate, -REPEAT_LOOKBACK_DAYS)
  const weekend = isWeekend(viewDate)
  const byDate = new Map<string, RepeatSourceRow[]>()
  for (const r of rows) {
    if (r.meal !== meal || r.eaten_on < earliest || r.eaten_on >= viewDate) continue
    if (isWeekend(r.eaten_on) !== weekend) continue
    byDate.set(r.eaten_on, [...(byDate.get(r.eaten_on) ?? []), r])
  }
  const combos: DayCombo[] = []
  for (const [date, dayRows] of byDate) {
    const items: RepeatItem[] = []
    for (const r of [...dayRows].sort(bySourceOrder)) {
      if (!r.foods || r.food_id === null) continue
      items.push({
        food_id: r.food_id,
        qty: num(r.qty),
        kcal: num(r.kcal),
        protein: num(r.protein),
        fat: num(r.fat),
        carb: num(r.carb),
        name: r.name,
        label: (r.name ?? r.foods.name) + suffixOf(r.mods ?? [], r.foods),
        mods: r.mods ?? [],
        vendor: rowVendor(r),
        intakeVendor: r.vendor?.trim() || null,
        category: categoryOf(r.foods.category),
      })
    }
    if (items.length === 0) continue
    const t = sumIntake(items)
    const key = [...new Set(items.map((i) => i.food_id))].sort((a, b) => a - b).join(',')
    combos.push({ date, key, items, ...t })
  }
  return combos.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0))
}

/* 同一組只留最近那次（寫入與顯示用它的品項與份量），附上出現次數。輸入已是新的在前。 */
function dedupe(combos: DayCombo[]): { combo: DayCombo; count: number }[] {
  const seen = new Map<string, { combo: DayCombo; count: number }>()
  for (const c of combos) {
    const hit = seen.get(c.key)
    if (hit) hit.count += 1
    else seen.set(c.key, { combo: c, count: 1 })
  }
  return [...seen.values()]
}

function toSuggestion(c: DayCombo, meal: MealKey, source: SuggestSource): RepeatSuggestion {
  return { sourceDate: c.date, meal, items: c.items, kcal: c.kcal, source }
}

/** 第三版的「最近吃過」：只套用午餐與晚餐（早餐固定是使用者要的，點心不套用）。 */
export const AVOID_REPEAT_MEALS: readonly MealKey[] = ['lunch', 'dinner']

/** 避開重複要比對的三個集合。null＝這一餐不套用。 */
export interface RecentMeals {
  /** 檢視日其他餐＋前一天吃過的「餐點類型」（搭配類不收）。 */
  categories: Set<FoodCategory>
  /** 同上範圍裡**有店家**（食物本身的，或通用食物這一筆記的）的 food_id：沒填店家的乳清、白飯、蛋天天吃，收進來幾乎每組都會重複。
   *  不指食物的紀錄（food_id 空）沒有 id 可比，只參與類型與店家。 */
  items: Set<number>
  /** 檢視日其他餐出現過的店家（只看當天）：這一餐的候選有任一品項是這些店就整組拿掉。 */
  vendors: Set<string>
}

const vendorKey = (v: string | null | undefined): string | null => v?.trim() || null

/** dayRows＝檢視日的紀錄；前一天從回看資料取（回看窗是檢視日前 28 天，含前一天；檢視日是明天時前一天就是今天）。 */
export function recentMeals(rows: RepeatSourceRow[], viewDate: string, dayRows: IntakeRow[], meal: MealKey): RecentMeals {
  const prev = shiftDate(viewDate, -1)
  const others = dayRows.filter((r) => r.meal !== meal)
  const recent = [...others, ...rows.filter((r) => r.eaten_on === prev)]
  const categories = new Set<FoodCategory>()
  const items = new Set<number>()
  for (const r of recent) {
    // 不指食物的紀錄照紀錄自己的類型與店家參與（段 2 乙）
    const c = categoryOf(rowCategory(r))
    if (c && isMealType(c)) categories.add(c)
    if (r.food_id !== null && rowVendor(r)) items.add(r.food_id)
  }
  const vendors = new Set(others.map(rowVendor).filter((v): v is string => v !== null))
  return { categories, items, vendors }
}

const sameVendor = (c: DayCombo, recent: RecentMeals) =>
  c.items.some((i) => {
    const v = vendorKey(i.vendor)
    return v !== null && recent.vendors.has(v)
  })

/** 組內任一品項的餐點類型或（有店家的）food_id 在最近吃過裡。只分重複與沒重複。 */
const isRepeat = (c: DayCombo, recent: RecentMeals) =>
  c.items.some((i) => (i.category !== null && recent.categories.has(i.category)) || recent.items.has(i.food_id))

/** 常吃／上次：同類日裡出現 ≥ 2 次的組合挑最多次的（同次數取較近的）；沒有就是最近一天。
 *  有 recent（第三版）時：同店家的組先拿掉；只在沒重複的組裡找，一組都沒有才照第二版（允許重複）。 */
export function suggestRepeat(
  rows: RepeatSourceRow[],
  viewDate: string,
  meal: MealKey,
  recent: RecentMeals | null = null,
): RepeatSuggestion | null {
  let combos = combosOf(rows, viewDate, meal)
  if (recent) combos = combos.filter((c) => !sameVendor(c, recent))
  if (combos.length === 0) return null
  const fresh = recent ? combos.filter((c) => !isRepeat(c, recent)) : combos
  // 重複是一組（food_id 集合）的屬性，所以在沒重複的組裡數次數＝那組的總次數
  const pool = fresh.length > 0 ? fresh : combos
  // dedupe 保留第一次出現（＝最近）的順序，所以 reduce 取「嚴格更多」就是同次數取較近
  const best = dedupe(pool).reduce((a, b) => (b.count > a.count ? b : a))
  return best.count >= 2 ? toSuggestion(best.combo, meal, 'frequent') : toSuggestion(pool[0], meal, 'last')
}

/** 晚餐交給幫我想「最剛好」的條件（v2.173；出現條件同舊的依缺口挑）：今天或明天、早餐與午餐都有記、晚餐還沒記。
 *  這時晚餐不出常吃／上次，挑不到（缺口 ≤ 0、沒有吃過的整餐）就整格不出。 */
export function dinnerByBest(dayRows: readonly { meal: MealKey }[], plannable: boolean): boolean {
  const has = (m: MealKey) => dayRows.some((r) => r.meal === m)
  return plannable && has('breakfast') && has('lunch') && !has('dinner')
}

/**
 * 今日頁晚餐那條（v2.173）：幫我想「最剛好」的第一名，輸入跟記一筆的幫我想一樣——records 是記一筆撈的同一份近 60 天紀錄（listRecentIntake）、
 * foodOf 是食品庫（數字照現在那筆算）、候選照 helpPick.helpCandidates（這一餐還是空的；當天別餐是 dayRows）、門檻是 helpPick.bestNeed。
 * 還能吃的（bestNeed.room）≤ 0 不出。
 */
export function bestDinner(
  records: readonly LogRecord[],
  viewDate: string,
  dayRows: IntakeRow[],
  foodOf: (id: number) => MealFood | undefined,
  targets: { kcal: number; protein: number },
  weightKg: number | null,
): RepeatSuggestion | null {
  const need = bestNeed(targets, sumIntake(dayRows), { kcal: 0, protein: 0 }, weightKg)
  if (!(need.room > 0)) return null
  const { combos } = helpCandidates(mealCombos(records, 'dinner', viewDate, foodOf), new Set(), [], otherMealAnchors(dayRows, 'dinner'))
  const top = rankBest(combos, need.room, need.protein)[0]
  return top ? bestSuggestion(top, 'dinner') : null
}

/** 幫我想的一組 → 今日頁那條：數字照食品庫現在那筆（同「就吃這個」加進記一筆再加入寫的），品名、店家、份量、微調照最近那次。 */
function bestSuggestion(p: HelpPick, meal: MealKey): RepeatSuggestion {
  const c = p.combo
  return {
    sourceDate: c.date,
    meal,
    items: c.rows.map((r) => ({
      food_id: r.food.id,
      qty: r.qty,
      ...perServing(r.food, r.mods, r.snap),
      name: r.name,
      label: (r.name ?? r.food.name) + suffixOf(r.mods, r.food),
      mods: r.mods,
      vendor: r.vendor ?? r.food.vendor,
      intakeVendor: r.vendor,
      category: categoryOf(r.food.category),
    })),
    kcal: c.kcal,
    source: 'best',
  }
}

/** 每餐的建議：該餐已有紀錄就不給；資料還沒到（任一 null）回空物件。
 *  晚餐在 dinnerByBest 時不在這裡挑（App 用 bestDinner），也不退回常吃。 */
export function suggestMeals(rows: RepeatSourceRow[] | null, viewDate: string, dayRows: IntakeRow[] | null, plannable: boolean): RepeatByMeal {
  if (rows === null || dayRows === null) return {}
  const has = (m: MealKey) => dayRows.some((r) => r.meal === m)
  const byMeal: RepeatByMeal = {}
  for (const { key } of MEALS) {
    if (has(key) || (key === 'dinner' && dinnerByBest(dayRows, plannable))) continue
    const recent = AVOID_REPEAT_MEALS.includes(key) ? recentMeals(rows, viewDate, dayRows, key) : null
    const suggestion = suggestRepeat(rows, viewDate, key, recent)
    if (suggestion) byMeal[key] = suggestion
  }
  return byMeal
}

/** 要寫入的列：快照一律取自來源，eaten_on 與 meal 取自檢視日與餐別。 */
export function repeatToIntake(s: RepeatSuggestion, date: string): NewIntake[] {
  return s.items.map((i) => ({
    eaten_on: date,
    meal: s.meal,
    food_id: i.food_id,
    qty: i.qty,
    kcal: i.kcal,
    protein: i.protein,
    fat: i.fat,
    carb: i.carb,
    name: i.name,
    // 照搬來源的微調；沒調就不帶（同其他寫入路徑的形狀）
    ...(i.mods.length ? { mods: i.mods } : {}),
    ...(i.intakeVendor ? { vendor: i.intakeVendor } : {}),
  }))
}

/** 加了這組會比每日目標多幾卡（取整後 > 0 才算，沒有是 0）：今日頁品名後面的「超 N」，每一種建議都用同一個算法（v2.197）。 */
export function suggestOver(eatenKcal: number, s: Pick<RepeatSuggestion, 'kcal'>, targetKcal: number): number {
  return Math.max(0, Math.round(eatenKcal + s.kcal - targetKcal))
}

/** 「乳清（1匙） ×2・無糖豆漿」，份量不是 1 才加 ×N。 */
export function suggestLabel(s: RepeatSuggestion): string {
  return s.items.map((i) => (i.qty === 1 ? i.label : `${i.label} ×${i.qty}`)).join('・')
}
