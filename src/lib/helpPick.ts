/* 幫我想（spec「記一筆重做：兩個情境」情境二，第二段）：三組各一個推薦——最剛好、換換口味、開心一下。
   候選一律是自己吃過的整餐（某天這一餐的全部品項）；同一組（food_id 集合，不看份量）只留最近那次的品項與份量，數字照食品庫現在那筆重算
   （同 v2.167 主畫面的整組：不指食物的紀錄略過）。純函式、不碰 DOM。 */
import type { IntakeRow } from './api'
import { categoryOf, isMealType, rowCategory } from './categories'
import { foldKey, type LogRecord } from './logFind'
import { perServing, rowOf, type MealFood, type RecordRow } from './logMeal'
import { rowVendor } from './mealVendor'
import type { WeekDay } from './weekBudget'

/** 每餐蛋白質目標的上下限（g/kg，Schoenfeld & Aragon 2018；spec 情境二第 1 條）。 */
export const PROTEIN_PER_MEAL_MIN = 0.4
export const PROTEIN_PER_MEAL_MAX = 0.55
/** 換換口味：至少吃過幾次、至少幾天沒吃（spec；14 天是「我定的」）。 */
export const VARIETY_MIN_COUNT = 2
export const VARIETY_MIN_DAYS = 14
/** 開心一下：至少吃過幾次（spec）。 */
export const TREAT_MIN_COUNT = 2
/** 記一筆工具列下那一行「這週還能多吃 N 卡」的門檻（spec「我定的」）。 */
export const TREAT_PROMPT_MIN = 300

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
      const u = perServing(x.food, x.mods)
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

/** 幫我想三組的候選，每一步的結果（記一筆要分得出是哪一步推不出來）。 */
export interface HelpCandidates {
  /** 拿掉這一餐已經有的食物之後。 */
  notInMeal: Combo[]
  /** 再套「只推同一家」之後。 */
  sameShop: Combo[]
  /** 再套「避開當天別餐吃過的店」之後：真正的候選。 */
  combos: Combo[]
}

/**
 * 幫我想的候選（記一筆的幫我想與今日頁晚餐建議共用，兩邊才會是同一組）：這一餐吃過的整餐 → 拿掉這一餐已經有的食物（withoutFoods）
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

/** 記一筆的幫我想與今日頁的晚餐建議（v2.173）共用：兩邊算出來的第一名才會是同一組。eaten＝今天已記的（不含這一餐），added＝這一餐已經加的。 */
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
 * 最剛好（spec 情境二第 1 條）：蛋白質達到這一餐的目標、熱量不超過今天剩的，兩個都做到的挑熱量最接近剩下的；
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
function daysBetween(a: string, b: string): number {
  const t = (s: string) => Date.UTC(Number(s.slice(0, 4)), Number(s.slice(5, 7)) - 1, Number(s.slice(8, 10)))
  return Math.round((t(b) - t(a)) / 86_400_000)
}

/** 換換口味（spec 情境二第 2 條）：吃過 ≥ 2 次、≥ 14 天沒吃的整餐，照多久沒吃排；超過今天剩的照列、寫「超 N 卡」。 */
export function rankVariety(combos: readonly Combo[], viewDate: string, room: number): HelpPick[] {
  return combos
    .map((c) => ({ c, days: daysBetween(c.date, viewDate) }))
    .filter((x) => x.c.count >= VARIETY_MIN_COUNT && x.days >= VARIETY_MIN_DAYS)
    .sort((a, b) => b.days - a.days || b.c.count - a.c.count)
    .map(({ c, days }) => {
      const over = Math.round(c.kcal - room)
      const ago = `${Math.floor(days / 7)} 週沒吃`
      return { combo: c, reason: over > 0 ? `${ago}、超 ${over} 卡` : ago, good: false }
    })
}

/**
 * 這週除了今天以外還多出來的額度：已經算進總帳的日子（過去、預先記了的未來）每天「目標 − 計入的」加總，
 * 打平的日子不算（那是之後要少吃的地方）。可以是負的（前幾天吃多了）。days 是 weekBudget 的 days。
 */
export function weekSlack(days: readonly WeekDay[], today: string, target: number): number {
  return days.reduce((s, d) => (d.date === today || (d.kind === 'future' && !d.prelogged) ? s : s + target - d.counted), 0)
}

/** 這週的帳：slack 見 weekSlack；daysAfter＝這週今天之後還有幾天（週日是 0）。 */
export interface WeekRoom {
  slack: number
  daysAfter: number
}

/** 記一筆工具列下那一行的 N：這週還能多吃的（今天已經超過目標的部分先扣掉）。 */
export function weekExtra(week: WeekRoom, room: number): number {
  return Math.round(week.slack + Math.min(0, room))
}

/**
 * 開心一下（spec 情境二第 3 條）：吃過 ≥ 2 次、超過今天剩的整餐，照吃過次數排。
 * 理由只給結論：這週的額度蓋得過＝「這週吃得下 ✓」；蓋不過＝「之後 N 天每天少吃 M 卡」（週日寫「這週會多 M 卡」）。
 * 不是看今天（week 是 null）時只寫「超 N 卡」：之後幾天怎麼攤要有這週的帳。
 */
export function rankTreat(combos: readonly Combo[], room: number, week: WeekRoom | null): HelpPick[] {
  return combos
    .filter((c) => c.count >= TREAT_MIN_COUNT && Math.round(c.kcal - room) > 0)
    .sort((a, b) => b.count - a.count || byRecent(a, b))
    .map((c) => {
      if (!week) return { combo: c, reason: `超 ${Math.round(c.kcal - room)} 卡`, good: false }
      const excess = Math.round(c.kcal - room - week.slack)
      if (excess <= 0) return { combo: c, reason: '這週吃得下 ✓', good: true }
      if (week.daysAfter === 0) return { combo: c, reason: `這週會多 ${excess} 卡`, good: false }
      // 每天少吃取整到 10 往上（跟這週卡的打平值同一個顆粒；往上才攤得完）
      const perDay = Math.ceil(excess / week.daysAfter / 10) * 10
      return { combo: c, reason: `之後 ${week.daysAfter} 天每天少吃 ${perDay} 卡`, good: false }
    })
}

export type GroupKey = 'best' | 'variety' | 'treat'

export const GROUP_TITLES: Record<GroupKey, string> = { best: '最剛好', variety: '換換口味', treat: '開心一下' }

/** 每組選中的那一組（Combo.key）；null＝還沒選過，照 resolvePicks 的預設。 */
export type Chosen = Record<GroupKey, string | null>

export const NO_CHOICE: Chosen = { best: null, variety: null, treat: null }

/**
 * 三組現在各顯示自己清單的第幾個（spec：三組不重複同一組）。沒有可顯示的是 null（那一組不出）。
 * 最剛好先挑（它是主推，不讓別組搶走第一名）；**換換口味與開心一下候選少的先挑**（一樣多照畫面順序）：同一組吃過的整餐常同時符合兩者，照畫面順序挑會讓換換口味
 * 拿走開心一下唯一的候選、那張卡不見（使用者 2026-11-30 真機：晚餐只看到兩張）。畫面上的排列順序不變，只是誰先挑。
 * 換過的（chosen）還在清單上、又沒被先挑的組佔走就照舊，否則取第一個沒被佔走的。
 * 記 key 不記位置：清單在這一頁開著時可能重排或變短（今天的紀錄重新載入、剩的熱量變了），位置會指錯或超出範圍。
 */
export function resolvePicks(lists: Record<GroupKey, readonly HelpPick[]>, chosen: Chosen = NO_CHOICE): Record<GroupKey, number | null> {
  const shown = new Set<string>()
  const out = {} as Record<GroupKey, number | null>
  const pick = (g: GroupKey) => {
    const want = chosen[g]
    const kept = want === null || shown.has(want) ? -1 : lists[g].findIndex((p) => p.combo.key === want)
    const i = kept >= 0 ? kept : lists[g].findIndex((p) => !shown.has(p.combo.key))
    out[g] = i >= 0 ? i : null
    if (i >= 0) shown.add(lists[g][i].combo.key)
  }
  pick('best')
  // 候選多寡算的是最剛好挑完之後還剩的（review：最剛好挑走的常也是開心一下的候選，用清單原本的長度比會比錯）
  const left = (g: GroupKey) => lists[g].filter((p) => !shown.has(p.combo.key)).length
  for (const g of (['variety', 'treat'] as const).slice().sort((a, b) => left(a) - left(b))) pick(g)
  return out
}

/**
 * 一張卡翻到 key（v2.173）：另外兩張正在顯示的一起記下來。只改這張的話，誰先挑（resolvePicks 看最剛好挑完後各剩幾個）會跟著變，
 * 別張卡正在看的那組會被換掉（spec：這張正在顯示的那組不會被換掉）。at＝resolvePicks 現在的結果。
 */
export function turnTo(lists: Record<GroupKey, readonly HelpPick[]>, at: Record<GroupKey, number | null>, g: GroupKey, key: string): Chosen {
  const shown = (x: GroupKey) => {
    const i = at[x]
    return i === null ? null : lists[x][i].combo.key
  }
  return { best: shown('best'), variety: shown('variety'), treat: shown('treat'), [g]: key }
}

/** 翻頁（v2.173）：從現在的位置往 dir（1＝下一個、-1＝上一個）找第一個不是別組正在顯示的；不繞回，到頭／到底就留在原地。 */
export function nextPick(list: readonly HelpPick[], current: number, taken: ReadonlySet<string>, dir: 1 | -1 = 1): number {
  for (let i = current + dir; i >= 0 && i < list.length; i += dir) {
    if (!taken.has(list[i].combo.key)) return i
  }
  return current
}

/** 翻頁的「第 n 個，共 N 個」：只算這張卡翻得到的——別組正在顯示的不算進 N、也不佔號，號碼永遠連續。 */
export function pageOf(list: readonly HelpPick[], current: number, taken: ReadonlySet<string>): { n: number; total: number } {
  let n = 0
  let total = 0
  list.forEach((p, i) => {
    if (taken.has(p.combo.key)) return
    total++
    if (i <= current) n++
  })
  return { n, total }
}

/** 「雞胸餐盒、茶葉蛋 ×2」：份量不是 1 才加 ×N。 */
export function comboLabel(c: Combo): string {
  return c.rows.map((r) => `${r.name ?? r.food.name}${r.qty === 1 ? '' : ` ×${r.qty}`}`).join('、')
}
