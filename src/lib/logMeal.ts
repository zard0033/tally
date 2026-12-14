/* 記一筆的「這一餐」（spec「記一筆重做：兩個情境」，v2.167）：每一樣是一列，三種來源——
   食品庫的（常吃、整組、搜尋、食品庫頁、搭配卡）、AI 估的、只記熱量的。
   這裡管：同一樣的身分（key）、勾了要記成什麼（叫法、店家）、加入時寫什麼、估好的存進食品庫怎麼存，
   以及常吃、整組（上次這一餐）、搭配卡的候選。純邏輯，不沾 DOM。 */
import type { Food, NewFood, NewIntake } from './api'
import { categoryOf, isMealType, type FoodCategory } from './categories'
import { isWeekend } from './dates'
import { draftName, draftToFood, isManualDraft, MOD_CATEGORIES, type EstimateDraft } from './estimate'
import { pickBest } from './foodMatch'
import { num } from './formulas'
import { foldKey, hasHalfQty, learnableAlias, relationOf, stripQty, type BoxQuery, type LogRecord } from './logFind'
import { clampVendor } from './mealVendor'
import type { MealKey } from './meals'
import { applyMods, hasUnknownMods, isPickBase, modsInText, normalizeMods, picksOf, withPickOil, type CustomCtx, type Group, type Macros } from './portionMods'
import { normalizeQty } from './quantity'

/** 這一餐用到的食物欄位（Food 的子集，測試不用造整筆）。 */
/** custom＝它按得到的自己加的選項（customMods.withCustomMods 接上的；沒接＝自訂代碼一律照留不算）。 */
export type MealFood = Pick<Food, 'id' | 'name' | 'vendor' | 'kcal' | 'protein' | 'fat' | 'carb' | 'category' | 'aliases'> & { custom?: CustomCtx | null }

/** 食品庫的一樣。 */
export interface LibItem {
  id: string
  kind: 'lib'
  /** 同一樣的身分（pickKey）：找東西的列看它決定 ＋ 還是 ✓。 */
  key: string
  foodId: number
  qty: number
  /** 份量框正在打的字（打到一半的「1.」不馬上正規化）。 */
  qtyDraft: string
  mods: string[]
  /** 紀錄的品名：null＝沿用食物的。只有照搬舊紀錄的列（常吃、整組、搭配卡、幫我想）會帶——以前「代替」記的；搜尋、AI 估的一律 null（v2.179）。 */
  name: string | null
  /** 紀錄的店家：null＝沿用食物的。 */
  vendor: string | null
  /** 你的叫法：加入成功後加成這筆食物的別名（畫面上不出現）。 */
  alias: string | null
  /** 照搬的那筆紀錄存的單份值：只在帶著解不出來的自訂選項時留（段 3a），合計與寫進 intake 都照它。 */
  snap?: Macros | null
  /** 照上次原樣記、沒套上的打的條件字（上次有自訂選項，段 3a）：列上與卡上寫一行 skippedNote。空陣列＝打的字只清了某一組（無糖、大杯）。 */
  skipped?: string[]
}

/** 打的條件字沒套時那一行（段 3a）。 */
export const skippedNote = (labels: readonly string[]): string =>
  `上次有自訂選項，這次打的${labels.length ? `「${labels.join('」「')}」` : '條件字'}沒套`

/** AI 估好的、或只記熱量的一樣。 */
export interface DraftItem {
  id: string
  kind: 'draft'
  draft: EstimateDraft
  qty: number
  qtyDraft: string
  /** 框裡打的店名：只記在紀錄上。 */
  vendor: string | null
  /** 送去估的品名（不含店名）；AI 一次回好幾樣時是 null——一句話不是其中任何一樣的叫法。 */
  typed: string | null
  /** 已經存好的食品庫那一筆（加入失敗等重試時不再存第二次）；它的別名要等加入成功才加。mods＝紀錄要記的條件（savePlan 定的）。 */
  saved: { foodId: number; alias: string | null; mods: string[] } | null
}

/** 送去 AI 估、還沒回來或估不出來的一樣。 */
export interface EstItem {
  id: string
  kind: 'est'
  /** 送去估的品名（不含店名）。 */
  text: string
  /** 框裡打的店名。 */
  store: string | null
  status: 'busy' | 'error'
  startedAt: number | null
}

export type MealItem = LibItem | DraftItem | EstItem

let seq = 0
export const newItemId = (): string => `mi-${++seq}`

/** 同一樣的身分：食物＋紀錄的品名＋紀錄的店家（跟食物本身一樣的當沒寫）。 */
export function pickKey(food: Pick<MealFood, 'id' | 'name' | 'vendor'>, name: string | null, vendor: string | null): string {
  const n = name && foldKey(name) !== foldKey(food.name) ? foldKey(name) : ''
  const v = vendor && foldKey(vendor) !== foldKey(food.vendor ?? '') ? foldKey(vendor) : ''
  return `${food.id}|${n}|${v}`
}

/** 品名、店家跟食物本身一樣的收成 null（寫進 intake 才不會多一份重複的快照）。 */
function own(food: Pick<MealFood, 'name' | 'vendor'>, name: string | null, vendor: string | null) {
  const n = name?.trim() || null
  const v = vendor?.trim() ? clampVendor(vendor) : null
  return {
    name: n && foldKey(n) !== foldKey(food.name) ? n : null,
    vendor: v && foldKey(v) !== foldKey(food.vendor ?? '') ? v : null,
  }
}

/** 食品庫的一樣。份量預設 1；微調清掉這樣食物不適用的。 */
export function libItem(
  food: MealFood,
  opts: { name?: string | null; vendor?: string | null; qty?: number; mods?: readonly string[]; alias?: string | null; snap?: Macros | null } = {},
): LibItem {
  const { name, vendor } = own(food, opts.name ?? null, opts.vendor ?? null)
  const qty = normalizeQty(opts.qty ?? 1)
  const snap = opts.snap && hasUnknownMods(opts.mods, food) ? opts.snap : null
  return {
    id: newItemId(),
    kind: 'lib',
    key: pickKey(food, name, vendor),
    foodId: food.id,
    qty,
    qtyDraft: String(qty),
    // 空的底有料沒調味（底還不是 0 時記的）帶上預設「一般」：畫面按著一般、數字也算（withPickOil）
    mods: withPickOil(opts.mods ?? [], food, isPickBase(food, num(food.kcal))),
    name,
    vendor,
    alias: opts.alias ?? null,
    ...(snap ? { snap } : {}),
  }
}

/**
 * 從搜尋結果勾一樣（spec「記一筆」背景學習，判定見 logFind.relationOf；地基重做段 1，v2.179）：
 * - 品名一律不寫：一樣東西一列，紀錄沿用食物的名字；
 * - 本來就找得到（完全符合、整串是它名字的一段、店家＋品名連著打）、只靠店家對到（row.via＝store）、整串只是店名 → 不學；
 * - 其餘（字照順序出現、只對到一部分、對不上）→ 加入成功後把打的字收成這筆的叫法（以前只對到一部分的記成紀錄品名「代替」）；
 *   打的是半份（「白飯半碗」勾白飯一碗）不收：半份不是它的另一個名字；
 * - 店家：框裡有店名就記店名，沒有就不寫（顯示時退回食物本身的）。
 */
export function foundItem(food: MealFood, row: { via?: 'name' | 'alias' | 'store' }, query: BoxQuery | null): LibItem {
  const typed = typedOf(row, query)
  // 只打店類（「手搖飲」）不收進叫法：店類不是那樣東西的名字（段 2 甲，v2.184）
  const learn = typed !== '' && !hasHalfQty(typed) && !query?.kindOnly
  // 打的字裡有這樣食物的條件字（「去皮雞腿便當」）就直接選好（使用者 2026-12-04）
  return libItem(food, { vendor: query?.store ?? null, alias: learn ? newAlias(food, typed) : null, mods: typedMods(food, row, query).mods })
}

/** 勾這一列時算「打的字」的那段：整串只是店名、只靠店家對到的不算。只打店類時靠店類接上的列也算（「手搖飲 半糖」勾了照樣選好半糖）。 */
const typedOf = (row: { via?: 'name' | 'alias' | 'store' }, query: BoxQuery | null): string => (query && !query.storeOnly && (row.via !== 'store' || query.kindOnly) ? query.item : '')

/** 打的條件字（同 foundItem 的規則）：mods＝直接選好的；clear＝打了「無糖」「大杯」的組，照上次的那一組不帶（使用者 2026-12-04） */
export function typedMods(food: MealFood, row: { via?: 'name' | 'alias' | 'store' }, query: BoxQuery | null): { mods: string[]; clear: Group[] } {
  const typed = typedOf(row, query)
  if (!typed) return { mods: [], clear: [] }
  const { mods, clear } = modsInText(typed, food)
  return { mods, clear }
}

/** 打的字要收成哪個叫法：先拿掉這樣食物適用的條件字（「去皮雞腿便當」是雞腿便當＋去皮，不是另一個名字，使用者 2026-12-04）；
 *  打的本來就找得到不學；收的那段（拿掉份量字）本來就找得到也不學——
 *  「白飯兩碗」勾白飯一碗收成「白飯」，那是它名字的一段（v2.179 review）。其餘照 learnableAlias 的規則。 */
function newAlias(food: Pick<MealFood, 'name' | 'aliases' | 'category'> & { vendor?: string | null }, typed: string): string | null {
  const t = modsInText(typed, food).rest
  if (!t || relationOf(t, food) === 'findable') return null
  const a = learnableAlias(food.aliases, t)
  return a && relationOf(a, food) !== 'findable' ? a : null
}

/**
 * AI 回的品名完全對到食品庫、照舊換成那一筆（spec「AI 估」）：店家照框裡的店名；
 * 打的品名跟它不同、又不是它名字或別名的一段（找不到）就記成叫法（spec「估好一律存」：同名已有時別名加到那一筆）。
 * aliasRow：靠「店家 品名」別名對上的（v2.162）：店家照別名的（框裡的店名優先）、不另學叫法；品名不寫（v2.179）。
 * typed：AI 一次回好幾樣時是 null。
 * mods：AI 假設的條件（第三段，estimate.LibLink.mods）：食品庫那一筆當基準，照它正規化後記（不適用的丟掉）。
 * qty：AI 回的份數（「兩杯」＝2）：食品庫那一筆是一份，份數照 AI 的。
 */
export function aiLibItem(food: MealFood, aliasRow: { item: string; vendor: string } | null, store: string | null, typed: string | null, mods: readonly string[] = [], qty = 1): LibItem {
  if (aliasRow) return libItem(food, { vendor: store ?? aliasRow.vendor, mods, qty })
  return libItem(food, { vendor: store, alias: typed ? newAlias(food, typed) : null, mods, qty })
}

/** AI 的列按「改用」換成食品庫那一筆時帶過去的條件：那一筆的類型有給 AI 微調（estimate.MOD_CATEGORIES）才帶，照它正規化。
 *  相近提示的「N 卡」也照這個算（perServing），跟改用之後列上的一樣。 */
export function adoptMods(d: Pick<EstimateDraft, 'mods'>, food: MealFood): string[] {
  const c = categoryOf(food.category)
  if (c === null || !MOD_CATEGORIES.includes(c)) return []
  // 自己加的選項（段 3b）：AI 那一列按的、換到這一筆套不上的丟掉——留著會變成解不出來的代碼，那一列整個微調收起（review）
  return normalizeMods(d.mods.filter((m) => !hasUnknownMods([m], food)), food)
}

/** 挑料的底（品名出挑料、食品庫現值 0 卡）而且還沒挑料：記不下（「還沒挑料」）、加進來直接打開料格。
 *  帶著解不出來的自訂選項（3b 自己補的料）不算沒挑：數字照那筆紀錄的。 */
export const needsPick = (food: MealFood, mods: readonly string[]): boolean => isPickBase(food, num(food.kcal)) && picksOf(mods, food).length === 0 && !hasUnknownMods(mods, food)

/** 列上沒有數字可寫（要挑料才有）：挑料的底、沒挑料、也沒有紀錄的快照（沒記過、食品庫那一筆）——列上寫「挑料」不寫「0 卡」。 */
export const pickUnpriced = (r: { food: MealFood; mods: readonly string[]; snap?: Macros | null }): boolean => !r.snap && needsPick(r.food, r.mods)

/**
 * 單份的數字：食品庫那一筆套上微調。
 * snap＝那筆紀錄當時存的單份值（從紀錄來的列才有）：挑料的底而那筆沒有挑料代碼（底改成 0 卡以前記的舊滷味）→ 照 snap，
 * 吃什麼、晚餐建議、常吃、照上次的數字才跟以前一樣（spec「挑料」舊紀錄那條）。要記下時不帶 snap：那一列從 0 挑起。
 * 帶著解不出來的自訂選項（段 3a）也照 snap：食品庫現值算不出那個選項。
 */
export function perServing(food: MealFood, mods: readonly string[], snap: Macros | null = null): Macros {
  if (snap && (needsPick(food, mods) || hasUnknownMods(mods, food))) return snap
  const base = { kcal: num(food.kcal), protein: num(food.protein), fat: num(food.fat), carb: num(food.carb) }
  return mods.length ? applyMods(base, mods, food).result : base
}

/** 一列的合計（份數 × 單份）；還在估的是 null。 */
export function itemTotals(item: MealItem, foodOf: (id: number) => MealFood | undefined): Macros | null {
  if (item.kind === 'est') return null
  const unit = item.kind === 'draft' ? item.draft : (() => {
    const f = foodOf(item.foodId)
    return f ? perServing(f, item.mods, item.snap ?? null) : null
  })()
  if (!unit) return null
  const q = item.qty
  return { kcal: unit.kcal * q, protein: unit.protein * q, fat: unit.fat * q, carb: unit.carb * q }
}

/** 還沒估好的（估算中、估不出來）：有這種列時不能加入。 */
export const unsettled = (items: readonly MealItem[]): number => items.filter((i) => i.kind === 'est').length

/** 還沒估好的那幾列怎麼叫：都還在估＝「估算中」，有估不出來的＝「沒估好」。標題、底部那行、停用原因用同一個詞（F18）。 */
export const waitWord = (items: readonly MealItem[]): string => (items.every((i) => i.kind !== 'est' || i.status === 'busy') ? '估算中' : '沒估好')

/**
 * 「N 樣 K 卡」（F18）：還沒估好的算進樣數、不算進卡數。settled／kcal＝有數字的那幾樣與它們的卡數，items 看有幾樣還沒估好。
 * 有還沒估好的：卡數寫成「估好的 K 卡」、後面括號寫幾樣還在估；全部都還沒估好就不寫卡（寫 0 卡會讀成這一餐 0 卡）。
 * unit：畫面寫「卡」，aria-label 寫「大卡」（DESIGN「熱量單位」）。
 */
export function countLine(settled: number, kcal: number, items: readonly MealItem[], sep: string, unit = '卡'): string {
  const k = Math.round(kcal)
  const waiting = unsettled(items)
  if (waiting === 0) return `${settled} 樣${sep}${k} ${unit}`
  const n = settled + waiting
  if (settled === 0) return `${n} 樣${waitWord(items)}`
  return `${n} 樣${sep}估好的 ${k} ${unit}（${waiting} 樣${waitWord(items)}）`
}

/** 食品庫那一樣寫進 intake：單份快照（套過微調）、份數、紀錄的品名與店家。 */
export function libIntake(item: LibItem, food: MealFood, meal: MealKey, date: string): NewIntake {
  const u = perServing(food, item.mods, item.snap ?? null)
  return {
    eaten_on: date,
    meal,
    food_id: item.foodId,
    qty: item.qty,
    kcal: u.kcal,
    protein: u.protein,
    fat: u.fat,
    carb: u.carb,
    name: item.name,
    ...(item.mods.length ? { mods: item.mods } : {}),
    ...(item.vendor ? { vendor: item.vendor } : {}),
  }
}

/** 估好的一樣寫進 intake（食品庫那一筆要先存好）：數字照畫面上現在的（套過條件的）、店家照框裡的店名、條件照 savePlan 定的。
 *  不建食物的（savePlan 的 once）見 onceIntake。 */
export function draftIntake(item: DraftItem, foodId: number, meal: MealKey, date: string, mods: readonly string[] = []): NewIntake {
  const d = item.draft
  return {
    eaten_on: date,
    meal,
    food_id: foodId,
    qty: item.qty,
    kcal: d.kcal,
    protein: d.protein,
    fat: d.fat,
    carb: d.carb,
    name: null,
    ...(mods.length ? { mods: [...mods] } : {}),
    ...(item.vendor ? { vendor: item.vendor } : {}),
  }
}

/** 不建食物的那一樣寫進 intake（段 2 乙）：food_id 空、品名與類型記在紀錄自己身上（savePlan 的 once 定的）；數字、份數、店家同 draftIntake，不記條件。 */
export function onceIntake(item: DraftItem, plan: { name: string; category: string | null }, meal: MealKey, date: string): NewIntake {
  const d = item.draft
  return {
    eaten_on: date,
    meal,
    food_id: null,
    qty: item.qty,
    kcal: d.kcal,
    protein: d.protein,
    fat: d.fat,
    carb: d.carb,
    name: plan.name,
    ...(plan.category ? { category: plan.category } : {}),
    ...(item.vendor ? { vendor: item.vendor } : {}),
  }
}

/** mods：紀錄要記的條件（照存進去或沿用的那一筆食物正規化過）。once＝不建食物，紀錄自帶品名與類型（onceIntake）。 */
export type SavePlan =
  | { kind: 'existing'; foodId: number; alias: string | null; mods: string[] }
  | { kind: 'create'; food: NewFood; mods: string[] }
  | { kind: 'once'; name: string; category: string | null }

/**
 * 估好的怎麼存（spec「估好一律存進食品庫」）：
 * - AI 估的：一律存（粗估）。打的品名跟 AI 取的名字不同 → 打的記成別名；打的本來就是它名字的一段（找得到）不記。食品庫已有同名的 → 不另建，別名加到那一筆。
 * - 只記熱量的：不建食物（段 2 乙），紀錄自帶品名（預設名規則 draftName，不會是空的）、類型留空。
 * 第三段（AI 依類型給微調）：有反推基準的，新建的那一筆存**基準**（冬瓜檸檬存成大杯無糖）與 AI 說的類型——下次勾它照類型出微調、
 * 也不必再送 AI 分類；紀錄記現在選的條件、數字照畫面上的（draftIntake）。沒有基準的照畫面上的數字存、不記條件。
 * 同名已有：紀錄照畫面上的數字、**不記條件**——那一筆不是這次的基準，常吃、照上次、今日頁編輯都從食物的數字套條件重算，
 * 記了條件會重複算（同一次加入剛建的那一筆也一樣，一律不記，簡單）。
 */
export function savePlan<F extends Food>(item: DraftItem, meal: MealKey, foods: readonly F[], rank: ReadonlyMap<number, number>): SavePlan {
  const d = item.draft
  if (isManualDraft(d)) return { kind: 'once', name: draftName(d, meal), category: null }
  const name = d.name.trim() || (item.typed && stripQty(item.typed)) || draftToFood(d, meal).name
  const same = pickBest(foods.filter((f) => foldKey(f.name) === foldKey(name)), rank)
  const alias = item.typed ? newAlias({ name, aliases: same?.aliases ?? [], category: same?.category ?? d.category ?? null }, item.typed) : null
  if (same) return { kind: 'existing', foodId: same.id, alias, mods: [] }
  /* 打的是半份（「麵線糊半碗」）：AI 給的是半份的數字，存進食品庫會被當成一份——跟只記熱量一樣不建食物，只記這一次（v2.177；段 2 乙起不建）。
     類型照 AI 估回的。食品庫已有同名的照上一行掛到那一筆、記 AI 的數字（不動那一筆） */
  if (item.typed && hasHalfQty(item.typed)) return { kind: 'once', name: d.name.trim() || stripQty(item.typed) || draftName(d, meal), category: d.category ?? null }
  const target = { name, category: d.category, custom: d.custom ?? null }
  const mods = d.base ? normalizeMods(d.mods, target) : []
  /* 基準跟要記的對不起來就退回照畫面上的數字存、不記條件：存的品名讓某個條件不適用了（改了品名、不再有「麵」），
     或手改熱量還沒失焦、基準還沒重新反推（estimate.settleKcal） */
  const base = d.base && mods.length === d.mods.length && Math.abs(applyMods(d.base, mods, target).result.kcal - d.kcal) <= 1 ? d.base : null
  const n = base ? { kcal: Math.round(base.kcal), protein: base.protein, fat: base.fat, carb: base.carb } : { kcal: d.kcal, protein: d.protein, fat: d.fat, carb: d.carb }
  return {
    kind: 'create',
    food: { name, vendor: null, ...n, verified: false, ...(d.category ? { category: d.category } : {}), ...(alias ? { aliases: [alias] } : {}) },
    mods: base ? mods : [],
  }
}

/** 加入成功後要加的別名：同一筆食物收好幾個就依序加，滿了、重複的照 learnableAlias 的規則跳過。 */
export function aliasUpdates(wants: readonly { foodId: number; alias: string }[], foodOf: (id: number) => Pick<MealFood, 'aliases'> | undefined): Map<number, string[]> {
  const out = new Map<number, string[]>()
  for (const w of wants) {
    const cur = out.get(w.foodId) ?? foodOf(w.foodId)?.aliases
    if (!cur) continue
    const a = learnableAlias(cur, w.alias)
    if (a) out.set(w.foodId, [...cur, a])
  }
  return out
}

/* ── 常吃、整組、搭配卡 ── */

/** 紀錄接成「找東西的列」：同一樣（pickKey）＋最近一次的份量與微調。 */
export interface RecordRow {
  key: string
  food: MealFood
  name: string | null
  vendor: string | null
  qty: number
  mods: string[]
  /** 最近一次的日期（舊資料沒有日期時是 null）。 */
  date: string | null
  /** 那筆紀錄存的單份快照（perServing 的 snap）；紀錄沒帶數字時是 null。 */
  snap: Macros | null
}

/** 一筆紀錄 → 找東西的列（品名、店家跟食物一樣的收成 null；份量、微調正規化）。 */
export function rowOf(r: LogRecord, food: MealFood): RecordRow {
  const { name, vendor } = own(food, r.name, r.vendor)
  const s = { kcal: num(r.kcal), protein: num(r.protein), fat: num(r.fat), carb: num(r.carb) }
  const snap = Object.values(s).every(Number.isFinite) ? s : null
  return { key: pickKey(food, name, vendor), food, name, vendor, qty: normalizeQty(r.qty), mods: withPickOil(r.mods ?? [], food, isPickBase(food, num(food.kcal))), date: r.eaten_on ?? null, snap }
}

/** {餐別}常吃（spec 情境一）：這一餐近 60 天出現次數最多的單品，最多 max 樣，帶最近一次的份量與微調。records 由新到舊。 */
export function frequentRows(records: readonly LogRecord[], meal: MealKey, foodOf: (id: number) => MealFood | undefined, max = 8): RecordRow[] {
  const byKey = new Map<string, { row: RecordRow; n: number }>()
  for (const r of records) {
    if (r.meal !== meal) continue
    const f = r.food_id === null ? undefined : foodOf(r.food_id)
    if (!f) continue
    const row = rowOf(r, f)
    const hit = byKey.get(row.key)
    if (hit) hit.n++
    else byKey.set(row.key, { row, n: 1 })
  }
  return [...byKey.values()].sort((a, b) => b.n - a.n).slice(0, max).map((x) => x.row)
}

/** 每一樣（pickKey）最近一次的紀錄，不分餐別：從搜尋勾的也照上次的微調帶上（v2.156「照上次」；中杯微糖是習慣，跟哪一餐無關）。 */
export function lastRecords(records: readonly LogRecord[], foodOf: (id: number) => MealFood | undefined): Map<string, RecordRow> {
  const out = new Map<string, RecordRow>()
  for (const r of records) {
    const f = r.food_id === null ? undefined : foodOf(r.food_id)
    if (!f) continue
    const row = rowOf(r, f)
    if (!out.has(row.key)) out.set(row.key, row)
  }
  return out
}

export interface LastCombo {
  date: string
  rows: RecordRow[]
}

/**
 * 整組「上次{餐別}」：上一個同類日（平日找平日、假日找假日）的這一餐整組。少於兩樣不算整組（那就是常吃的一列）。
 * 食物已不在食品庫的那幾樣略過；沒有日期的舊資料不算。
 */
export function lastCombo(records: readonly LogRecord[], meal: MealKey, viewDate: string, foodOf: (id: number) => MealFood | undefined): LastCombo | null {
  const weekend = isWeekend(viewDate)
  let date: string | null = null
  for (const r of records) {
    if (r.meal !== meal || !r.eaten_on || r.eaten_on >= viewDate || isWeekend(r.eaten_on) !== weekend) continue
    if (date === null || r.eaten_on > date) date = r.eaten_on
  }
  if (date === null) return null
  const rows = new Map<string, RecordRow>()
  // 紀錄是新的在前；整組照當天記的順序排
  for (const r of [...records].reverse()) {
    if (r.meal !== meal || r.eaten_on !== date) continue
    const f = r.food_id === null ? undefined : foodOf(r.food_id)
    if (!f) continue
    const row = rowOf(r, f)
    if (!rows.has(row.key)) rows.set(row.key, row)
  }
  return rows.size >= 2 ? { date, rows: [...rows.values()] } : null
}

const PAIR_CATEGORIES: readonly FoodCategory[] = ['飲料', '點心']

/** 搭配卡要不要出（spec 情境一「搭配卡」）：這一餐有正餐類的東西、還沒有飲料。 */
export function wantsPair(categories: readonly (string | null)[]): boolean {
  return categories.some((c) => isMealType(categoryOf(c))) && !categories.some((c) => categoryOf(c) === '飲料')
}

/**
 * 搭配卡的候選：近 60 天跟這一餐裡的東西同一餐出現過的飲料、點心，照一起出現的次數（同次數取最近的），
 * 這一餐已經有的不列、放不進今天剩下額度（room）的不列，最多 max 個。records 由新到舊。
 */
export function pairCandidates(
  records: readonly LogRecord[],
  mealFoodIds: ReadonlySet<number>,
  foodOf: (id: number) => MealFood | undefined,
  opts: { exclude: ReadonlySet<string>; room: number; max?: number },
): RecordRow[] {
  const groups = new Map<string, LogRecord[]>()
  for (const r of records) {
    if (!r.eaten_on) continue
    const g = `${r.eaten_on}|${r.meal}`
    groups.set(g, [...(groups.get(g) ?? []), r])
  }
  const tally = new Map<string, { row: RecordRow; n: number }>()
  for (const rs of groups.values()) {
    if (!rs.some((r) => r.food_id !== null && mealFoodIds.has(r.food_id))) continue
    for (const r of rs) {
      if (r.food_id === null || mealFoodIds.has(r.food_id)) continue
      const f = foodOf(r.food_id)
      const c = f ? categoryOf(f.category) : null
      if (!f || c === null || !PAIR_CATEGORIES.includes(c)) continue
      const row = rowOf(r, f)
      const hit = tally.get(row.key)
      if (hit) hit.n++
      else tally.set(row.key, { row, n: 1 })
    }
  }
  return [...tally.values()]
    .sort((a, b) => b.n - a.n)
    .map((x) => x.row)
    .filter((r) => !opts.exclude.has(r.key) && perServing(r.food, r.mods, r.snap).kcal * r.qty <= opts.room)
    .slice(0, opts.max ?? 4)
}

/** 一次寫入多列時，intake.mods 是 not null：postgrest-js 的批次 insert 會把所有列的欄位聯集當 columns，
 *  缺的欄位送 null 而不是走預設，所以同一批裡有的列有微調、有的沒有，會整批被 23502 擋掉。
 *  這批有混合時才把沒有的補成空陣列；沒混合就原樣，不改既有的送出內容。 */
export function fillMods(rows: NewIntake[]): NewIntake[] {
  if (!rows.some((r) => r.mods) || rows.every((r) => r.mods)) return rows
  return rows.map((r) => (r.mods ? r : { ...r, mods: [] }))
}
