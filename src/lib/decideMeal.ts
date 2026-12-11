/* 決定吃什麼（spec「決定吃什麼」，使用者 2026-12-09 核可；樣張 `_design-sample/decide-meal.html` 方向 C）。
   第一頁先挑一類（格子），第二頁看那一類吃過的整餐、依店家分組。候選池與排序沿用 helpPick（今日頁晚餐建議同一套）。
   一組的「類型」＝代表那一樣（leadCategory：有餐點類取第一個餐點類，沒有才取搭配類）；都還沒分類的算「其他」。純函式、不碰 DOM。 */
import type { IntakeRow } from './api'
import { categoryOf, FALLBACK_CATEGORY, FOOD_CATEGORIES, isMealType, leadCategory, rowCategory, type FoodCategory } from './categories'
import { daysBetween, mealCombos, rankBest, withoutFoods, type Combo } from './helpPick'
import { foldKey, type LogRecord } from './logFind'
import { perServing, rowOf, type MealFood } from './logMeal'
import { MEALS } from './meals'
import { rowVendor } from './mealVendor'

/** 一組的類型（第一頁的格子、第二頁的篩選都看它）。 */
export function comboKind(c: Combo): FoodCategory {
  return leadCategory(c.rows.map((r) => r.food.category)) ?? FALLBACK_CATEGORY
}

/** 代表那一組的那一樣食物：「其他」格裡改類型改的就是它（第一個餐點類；沒有就第一個有類型的；都沒有就第一樣）。 */
export function leadFood(c: Combo): MealFood {
  const cats = c.rows.map((r) => categoryOf(r.food.category))
  const i = cats.findIndex((x) => isMealType(x))
  const j = i >= 0 ? i : cats.findIndex((x) => x !== null)
  return c.rows[j >= 0 ? j : 0].food
}

/** 一組的店家：代表那一樣的店家（紀錄記的優先、沒記用食物本身的）；沒有就第一個有店家的；都沒寫是 null。 */
export function comboShop(c: Combo): string | null {
  const lead = leadFood(c)
  const shopOf = (r: Combo['rows'][number]) => (r.vendor ?? r.food.vendor)?.trim() || null
  const own = c.rows.find((r) => r.food.id === lead.id)
  return (own && shopOf(own)) ?? c.rows.map(shopOf).find((v) => v !== null) ?? null
}

export interface KindTile {
  kind: FoodCategory
  /** 能推的組數（避開今天別餐吃過的店之後）；0＝這一類全是今天吃過的店，格子畫灰。 */
  n: number
  /** 能推的裡面最近一次是幾天前；n 是 0 時是 null。 */
  daysAgo: number | null
}

/**
 * 第一頁的格子：這一餐吃過的整餐（past，避開店之前）出現過的類型，照 categories.ts 的順序。
 * usable＝真正能推的（helpCandidates 的 combos）；viewDate＝檢視日。
 */
export function kindTiles(past: readonly Combo[], usable: readonly Combo[], viewDate: string): KindTile[] {
  const seen = new Set(past.map(comboKind))
  return FOOD_CATEGORIES.filter((k) => seen.has(k)).map((kind) => {
    const mine = usable.filter((c) => comboKind(c) === kind)
    const daysAgo = mine.length ? Math.min(...mine.map((c) => daysBetween(c.date, viewDate))) : null
    return { kind, n: mine.length, daysAgo }
  })
}

export interface DecideRow {
  combo: Combo
  /** 吃完超今天剩的幾卡（0＝沒超）。 */
  over: number
  /** 吃完還剩幾卡（超了是 0）。 */
  rem: number
  /** 蛋白質還差這一餐目標幾 g（0＝夠）。 */
  short: number
  /** 最近一次是幾天前。 */
  daysAgo: number
}

export interface ShopGroup {
  /** 店家（第一次出現的寫法）；null＝沒寫店家。 */
  shop: string | null
  rows: DecideRow[]
}

/**
 * 第二頁：一類（kind 是 null＝不挑，全部）的候選照最剛好排（rankBest），再依店家分組（店名 foldKey 一樣的算同一家）；
 * 組的順序照組內第一名，組內照排序。room＝今天還能吃的、protein＝這一組要補的蛋白質（bestNeed）。
 */
export function shopGroups(usable: readonly Combo[], kind: FoodCategory | null, room: number, protein: number, viewDate: string): ShopGroup[] {
  const ranked = rankBest(kind === null ? usable : usable.filter((c) => comboKind(c) === kind), room, protein)
  const groups = new Map<string, ShopGroup>()
  for (const { combo } of ranked) {
    const shop = comboShop(combo)
    const key = shop === null ? '' : foldKey(shop)
    const g = groups.get(key) ?? { shop, rows: [] }
    g.rows.push(fitRow(combo, room, protein, viewDate))
    groups.set(key, g)
  }
  return [...groups.values()]
}

/** 一組吃了剛不剛好（吃什麼的列、一家店「挑」的列共用）：超幾卡、剩幾卡、蛋白差幾 g、幾天前。 */
export function fitRow(combo: Combo, room: number, protein: number, viewDate: string): DecideRow {
  // 差幾 g 用畫面上的整數算（頂端「要 N g」、列上「蛋白 N g」都是取整後的），不然會出現 35−30＝差 6
  const need = Math.round(protein)
  return {
    combo,
    over: Math.max(0, Math.round(combo.kcal - room)),
    rem: Math.max(0, Math.round(room - combo.kcal)),
    short: Math.max(0, need - Math.round(combo.protein)),
    daysAgo: combo.date ? daysBetween(combo.date, viewDate) : 0,
  }
}

/** 搜尋用的整餐池：不分餐別（近 60 天、檢視日之前）。同一組在兩個餐別都吃過算一組：次數相加、品項照最近那次。 */
export function allMealCombos(records: readonly LogRecord[], viewDate: string, foodOf: (id: number) => MealFood | undefined): Combo[] {
  const out = new Map<string, Combo>()
  for (const c of MEALS.flatMap((m) => mealCombos(records, m.key, viewDate, foodOf))) {
    const hit = out.get(c.key)
    if (!hit) out.set(c.key, c)
    else out.set(c.key, { ...(c.date > hit.date ? c : hit), count: hit.count + c.count })
  }
  return [...out.values()]
}

/**
 * 吃什麼的搜尋結果（hits＝框裡的字對到的食物，照對到的好壞排）：eaten＝含任一個對到食物的整餐；
 * rest＝對到、卻不在任何一組裡的食物，各自一組（count 0、date 空字串）。
 * 這一餐已經有的（inMeal）不列；不避開別餐吃過的店——是自己指名要找的。
 */
export function searchCombos(all: readonly Combo[], hits: readonly MealFood[], inMeal: ReadonlySet<number>): { eaten: Combo[]; rest: Combo[] } {
  const ids = new Set(hits.map((f) => f.id))
  const eaten = withoutFoods(all, inMeal).filter((c) => c.rows.some((r) => ids.has(r.food.id)))
  const covered = new Set(eaten.flatMap((c) => c.rows.map((r) => r.food.id)))
  const rest = hits
    .filter((f) => !covered.has(f.id) && !inMeal.has(f.id))
    .map((f): Combo => {
      const row = rowOf({ meal: '', food_id: f.id, qty: 1, mods: [], name: null, vendor: null }, f)
      return { key: String(f.id), date: '', count: 0, rows: [row], ...perServing(f, []) }
    })
  return { eaten, rest }
}

/**
 * 一類的候選全被「今天別餐吃過的店」排掉時，是哪一餐吃過（空狀態「便當今天午餐吃過了」）。
 * kindCombos＝那一類避開店之前的組；dayRows＝檢視日的紀錄。找不到是 null。
 */
export function eatenAtMeal(kindCombos: readonly Combo[], dayRows: readonly IntakeRow[], meal: string): string | null {
  const shops = new Set(kindCombos.flatMap((c) => {
    const s = comboShop(c)
    return s === null ? [] : [foldKey(s)]
  }))
  const hit = dayRows.find((r) => {
    if (r.meal === meal || !isMealType(categoryOf(rowCategory(r)))) return false
    const v = rowVendor(r)
    return v !== null && shops.has(foldKey(v))
  })
  return hit?.meal ?? null
}
