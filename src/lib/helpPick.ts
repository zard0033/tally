/* 吃過的整餐怎麼挑（「決定吃什麼」與今日頁晚餐建議共用；v2.187 起取代記一筆的「幫我想」三組）。
   候選一律是自己吃過的整餐（某天這一餐的全部品項）；同一組（food_id 集合，不看份量）只留最近那次的品項與份量，數字照食品庫現在那筆重算
   （同 v2.167 主畫面的整組：不指食物的紀錄略過）。純函式、不碰 DOM。 */
import type { IntakeRow } from './api'
import { categoryOf, isMealType, rowCategory } from './categories'
import { foldKey, type LogRecord } from './logFind'
import { perServing, rowOf, type MealFood, type RecordRow } from './logMeal'
import { rowVendor } from './mealVendor'

/** 每餐蛋白質目標的上下限（g/kg，Schoenfeld & Aragon 2018；spec 情境二第 1 條）。 */
export const PROTEIN_PER_MEAL_MIN = 0.4
export const PROTEIN_PER_MEAL_MAX = 0.55

export interface Combo {
  /** 同一組的身分：food_id 排序後接起來。 */
  key: string
  /** 最近一次吃的日期。 */
  date: string
  /** 吃過幾次（不同天）。 */
  count: number
  /** 最近那次的品項，照當天記的順序。 */
  rows: RecordRow[]
  kcal: number
  protein: number
  fat: number
  carb: number
}

/**
 * 這一餐吃過的整餐（檢視日之前；records 由新到舊、已經只有回看窗內的）。
 * 一天一組；任一品項不指食物（food_id 空）或食物不在食品庫就略過那一樣，整組都沒了就不算那天。同一天記了兩次的同一樣併成一列、份量相加。新的在前。
 */
export function mealCombos(records: readonly LogRecord[], meal: string, viewDate: string, foodOf: (id: number) => MealFood | undefined): Combo[] {
  const byDate = new Map<string, LogRecord[]>()
  for (const r of records) {
    if (r.meal !== meal || !r.eaten_on || r.eaten_on >= viewDate) continue
    byDate.set(r.eaten_on, [...(byDate.get(r.eaten_on) ?? []), r])
  }
  const out = new Map<string, Combo>()
  const dates = [...byDate.keys()].sort((a, b) => (a < b ? 1 : a > b ? -1 : 0))
  for (const date of dates) {
    const byKey = new Map<string, RecordRow>()
    // 紀錄是新的在前；一組照當天記的順序
    for (const r of [...(byDate.get(date) ?? [])].reverse()) {
      const f = r.food_id === null ? undefined : foodOf(r.food_id)
      if (!f) continue
      const row = rowOf(r, f)
      const hit = byKey.get(row.key)
      byKey.set(row.key, hit ? { ...hit, qty: hit.qty + row.qty } : row)
    }
    const rows = [...byKey.values()]
    if (rows.length === 0) continue
    const key = [...new Set(rows.map((x) => x.food.id))].sort((a, b) => a - b).join(',')
    const hit = out.get(key)
    if (hit) {
      hit.count++
      continue
    }
    out.set(key, { key, date, count: 1, rows, ...totalsOf(rows) })
  }
  return [...out.values()]
}

function totalsOf(rows: readonly RecordRow[]) {
  return rows.reduce(
    (a, x) => {
      const u = perServing(x.food, x.mods, x.snap)
      return { kcal: a.kcal + u.kcal * x.qty, protein: a.protein + u.protein * x.qty, fat: a.fat + u.fat * x.qty, carb: a.carb + u.carb * x.qty }
    },
    { kcal: 0, protein: 0, fat: 0, carb: 0 },
  )
}

/**
 * 只留這一餐還沒有的那幾樣（同一個食物就算有，不看記成什麼品名、店家），數字照剩下的重算：排序、理由、「就吃這個」都只看真的會加進去的。
 * 全部都已經在這一餐的組拿掉。
 */
export function withoutFoods(combos: readonly Combo[], have: ReadonlySet<number>): Combo[] {
  if (have.size === 0) return [...combos]
  return combos.flatMap((c) => {
    const rows = c.rows.filter((r) => !have.has(r.food.id))
    if (rows.length === 0) return []
    return rows.length === c.rows.length ? [c] : [{ ...c, rows, ...totalsOf(rows) }]
  })
}

/** 這一餐已經有的一樣：類型與店家（紀錄記的店家優先，沒記用食物本身的）。 */
export interface MealAnchor {
  category: string | null
  vendor: string | null
}

const shopKey = (v: string | null | undefined): string | null => (v?.trim() ? foldKey(v.trim()) : null)

/**
 * 這一餐已經有正餐時只推同一家（spec「今日頁建議與幫我想合成一套…」，v2.173）：這一餐有餐點類（MEAL_TYPE_CATEGORIES）而且有店家時，
 * 候選裡的餐點類只能是同一家或沒寫店家的，有別家餐點類的那組整組不推；搭配類（SIDE_CATEGORIES）與還沒分類的哪一家都可以。
 * 這一餐的餐點類都沒寫店家（或還是空的）就不限。過濾完沒有候選就是沒有，不退回別家。
 */
export function sameVendorOnly(combos: readonly Combo[], have: readonly MealAnchor[]): Combo[] {
  const shops = new Set(have.flatMap((h) => (isMealType(categoryOf(h.category)) ? [shopKey(h.vendor)] : [])).filter((v): v is string => v !== null))
  if (shops.size === 0) return [...combos]
  return combos.filter((c) =>
    c.rows.every((r) => {
      if (!isMealType(categoryOf(r.food.category))) return true
      const v = shopKey(r.vendor ?? r.food.vendor)
      return v === null || shops.has(v)
    }),
  )
}

/** 當天別餐（不含這一餐）每一筆的類型與店家（rowVendor：紀錄記的店家優先）。dayRows＝檢視日的紀錄；不指食物的照紀錄自己的類型（rowCategory）。 */
export function otherMealAnchors(dayRows: readonly IntakeRow[], meal: string): MealAnchor[] {
  return dayRows.filter((r) => r.meal !== meal).map((r) => ({ category: rowCategory(r), vendor: rowVendor(r) }))
}

/**
 * 避開當天別餐吃過的店（spec 同一節，使用者 2026-12-01 選；C 節第三版「當天別餐的店家整組拿掉」搬過來）：候選裡有餐點類、
 * 而它的店家是當天別一餐某個餐點類的店家 → 整組不推。搭配類不限；沒寫店家的不算同店。
 * 這一餐已經有餐點類時不套（已經決定在哪吃了，交給 sameVendorOnly，免得兩條相乘變成空的）。
 */
export function avoidOtherMealShops(combos: readonly Combo[], others: readonly MealAnchor[], have: readonly MealAnchor[]): Combo[] {
  if (have.some((h) => isMealType(categoryOf(h.category)))) return [...combos]
  const shops = new Set(others.flatMap((o) => (isMealType(categoryOf(o.category)) ? [shopKey(o.vendor)] : [])).filter((v): v is string => v !== null))
  if (shops.size === 0) return [...combos]
  return combos.filter((c) =>
    c.rows.every((r) => {
      if (!isMealType(categoryOf(r.food.category))) return true
      const v = shopKey(r.vendor ?? r.food.vendor)
      return v === null || !shops.has(v)
    }),
  )
}

/** 候選每一步的結果（吃什麼要分得出是哪一步推不出來）。 */
export interface HelpCandidates {
  /** 拿掉這一餐已經有的食物之後。 */
  notInMeal: Combo[]
  /** 再套「只推同一家」之後。 */
  sameShop: Combo[]
  /** 再套「避開當天別餐吃過的店」之後：真正的候選。 */
  combos: Combo[]
}

/**
 * 吃過的整餐裡能推的（吃什麼與今日頁晚餐建議共用，兩邊才會是同一組）：這一餐吃過的整餐 → 拿掉這一餐已經有的食物（withoutFoods）
 * → 只推同一家（sameVendorOnly）→ 避開當天別餐吃過的店（avoidOtherMealShops）。have＝這一餐已經有的，others＝當天別餐（otherMealAnchors）。
 */
export function helpCandidates(past: readonly Combo[], haveFoods: ReadonlySet<number>, have: readonly MealAnchor[], others: readonly MealAnchor[]): HelpCandidates {
  const notInMeal = withoutFoods(past, haveFoods)
  const sameShop = sameVendorOnly(notInMeal, have)
  return { notInMeal, sameShop, combos: avoidOtherMealShops(sameShop, others, have) }
}

/** 這一餐的蛋白質目標：今天還差的（不含這一餐），夾在 0.4～0.55 g/kg 之間。體重不知道就照還差的（不小於 0）。
 *  推薦的組要補的＝這個目標 − 這一餐已經加的。 */
export function mealProteinTarget(proteinLeft: number, weightKg: number | null): number {
  if (weightKg === null || !(weightKg > 0)) return Math.max(0, proteinLeft)
  return Math.min(PROTEIN_PER_MEAL_MAX * weightKg, Math.max(PROTEIN_PER_MEAL_MIN * weightKg, proteinLeft))
}

/** 最剛好（rankBest）的兩個門檻。 */
export interface BestNeed {
  /** 今天還能吃的（目標 − 已吃 − 這一餐已經加的），已取整；可以是負的。 */
  room: number
  /** 這一組要補的蛋白質（mealProteinTarget − 這一餐已經加的）。 */
  protein: number
}

/** 吃什麼與今日頁的晚餐建議（v2.173）共用：兩邊算出來的第一名才會是同一組。eaten＝今天已記的（不含這一餐），added＝這一餐已經加的。 */
export function bestNeed(
  targets: { kcal: number; protein: number },
  eaten: { kcal: number; protein: number },
  added: { kcal: number; protein: number },
  weightKg: number | null,
): BestNeed {
  return {
    room: Math.round(targets.kcal - (eaten.kcal + added.kcal)),
    protein: mealProteinTarget(Math.round(targets.protein) - eaten.protein, weightKg) - added.protein,
  }
}

export interface HelpPick {
  combo: Combo
  /** 理由那一行。 */
  reason: string
  /** 理由是好消息（「蛋白質夠」「這週吃得下 ✓」）：畫成主色。 */
  good: boolean
}

const byRecent = (a: Combo, b: Combo) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0)

/**
 * 最剛好（spec「決定吃什麼」第二頁的排序；原幫我想第一組）：蛋白質達到這一餐的目標、熱量不超過今天剩的，兩個都做到的挑熱量最接近剩下的；
 * 都做不到時先保蛋白質（差得少的在前）、再挑熱量超最少的。永遠不空（有候選就有排序）。
 * room＝今天還能吃的（目標 − 已吃 − 這一餐已經加的，可以是負的）；proteinTarget＝這一組要補的蛋白質（見 mealProteinTarget）。
 */
export function rankBest(combos: readonly Combo[], room: number, proteinTarget: number): HelpPick[] {
  const scored = combos.map((c) => {
    const over = Math.max(0, Math.round(c.kcal - room))
    const short = Math.max(0, Math.round(proteinTarget - c.protein))
    return { c, over, short }
  })
  const tier = (s: (typeof scored)[number]) => (s.over === 0 && s.short === 0 ? 0 : s.short === 0 ? 1 : 2)
  scored.sort(
    (a, b) =>
      tier(a) - tier(b) ||
      // 兩個都做到：熱量最接近剩下的（吃得飽，不是挑最少的）＝熱量大的在前
      (tier(a) === 0 ? b.c.kcal - a.c.kcal : tier(a) === 1 ? a.over - b.over : a.short - b.short || a.over - b.over) ||
      b.c.count - a.c.count ||
      byRecent(a.c, b.c),
  )
  return scored.map(({ c, over, short }) => {
    if (over === 0 && short === 0) return { combo: c, reason: `蛋白質夠，吃完還剩 ${Math.max(0, Math.round(room - c.kcal))} 卡`, good: true }
    const parts = [over > 0 ? `超 ${over} 卡` : '', short > 0 ? `蛋白質差 ${short} g` : ''].filter(Boolean)
    return { combo: c, reason: parts.join('、'), good: false }
  })
}

/** 兩個 yyyy-mm-dd 差幾天（b − a）。 */
export function daysBetween(a: string, b: string): number {
  const t = (s: string) => Date.UTC(Number(s.slice(0, 4)), Number(s.slice(5, 7)) - 1, Number(s.slice(8, 10)))
  return Math.round((t(b) - t(a)) / 86_400_000)
}

/** 「雞胸餐盒、茶葉蛋 ×2」：份量不是 1 才加 ×N。 */
export function comboLabel(c: Combo): string {
  return c.rows.map((r) => `${r.name ?? r.food.name}${r.qty === 1 ? '' : ` ×${r.qty}`}`).join('、')
}
