/* 店家目錄與一家店（spec「食品庫地基重做 段 3」3a，樣張 _design-sample/library-v3.html 乙）。
   店名一律先經 storeKind.storeCanon 換成正式店名（呼叫端傳進來的食物、紀錄、店家列都已換過），再照 foldKey 併成一家。
   一家店的東西＝屬於那家的＋「店家 品名」叫法掛在那家的不分店東西＋在那家記過的不分店東西。純邏輯，不沾 DOM。 */
import { categoryOf, FOOD_CATEGORIES, type FoodCategory } from './categories'
import { shiftDate } from './dates'
import { fitRow, type DecideRow } from './decideMeal'
import { rankBest, type Combo } from './helpPick'
import { foldKey, type FoodHit, type LogRecord } from './logFind'
import { perServing, rowOf, type MealFood } from './logMeal'
import { vendorAliases } from './listRows'
import { storeKindOf, storeKinds, type StoreRow } from './storeKind'

/** 目錄的次數看近幾天（段內常去的在前）。 */
export const RECENT_DAYS = 90

/** 店家這一層用到的食物欄位。 */
export interface DirFood {
  id: number
  name: string
  vendor: string | null
  aliases?: readonly string[]
  category?: string | null
}

/** 算次數用的紀錄：指哪樣、記在哪家（沒記看食物的）、哪天。 */
export interface StoreRecord {
  food_id: number | null
  vendor: string | null
  eaten_on?: string | null
}

export interface StoreEntry<F extends DirFood> {
  /** foldKey(店名)；不分店是空字串。 */
  key: string
  /** 店名；不分店是 null。有 stores 列照列，沒有照出現最多次的寫法。 */
  name: string | null
  /** 店類（列上的，或店名看得出的）；還沒定是 null。 */
  kind: string | null
  /** stores 那一列（改店類、舊名字、移除用）；沒有列是 null。 */
  row: StoreRow | null
  /** 這家的東西：在這家記過多的在前，再照筆畫。 */
  foods: F[]
  /** 每樣在這家記過幾次（不分店：那一樣全部的次數）。 */
  counts: Map<number, number>
  /** 在這家記過幾次（全部）。 */
  count: number
  /** 近 RECENT_DAYS 天記過幾次（目錄排序）。 */
  recent: number
  /** 最常吃的那樣（只有一樣就是那樣；都沒記過是 null）。 */
  top: F | null
}

export interface DirSection<F extends DirFood> {
  /** 店類；null＝還沒定。 */
  kind: string | null
  stores: StoreEntry<F>[]
}

const byStroke = (a: string, b: string) => a.localeCompare(b, 'zh-Hant-u-co-stroke')

/** 一筆紀錄記在哪家：紀錄記的店家優先，沒記看食物本身的（同 mealVendor.rowVendor）。 */
const recordStore = (r: StoreRecord, food: DirFood | undefined): string | null => r.vendor?.trim() || food?.vendor?.trim() || null

/**
 * 全部的店（含不分店那一家，key 空字串、永遠有）。店名來源：stores 列、食物的店家、不分店食物「店家 品名」叫法的店家、紀錄的店家。
 * today＝今天（近 90 天的起點）。
 */
export function storeEntries<F extends DirFood>(foods: readonly F[], records: readonly StoreRecord[], rows: readonly StoreRow[], today: string): StoreEntry<F>[] {
  const byId = new Map(foods.map((f) => [f.id, f]))
  const from = shiftDate(today, -RECENT_DAYS)
  type Acc = { spell: Map<string, number>; row: StoreRow | null; foods: Set<number>; counts: Map<number, number>; count: number; recent: number }
  const acc = new Map<string, Acc>()
  const get = (name: string): Acc => {
    const key = foldKey(name)
    let a = acc.get(key)
    if (!a) {
      a = { spell: new Map(), row: null, foods: new Set(), counts: new Map(), count: 0, recent: 0 }
      acc.set(key, a)
    }
    a.spell.set(name, (a.spell.get(name) ?? 0) + 1)
    return a
  }
  const loose: Acc = { spell: new Map(), row: null, foods: new Set(), counts: new Map(), count: 0, recent: 0 }

  for (const r of rows) if (foldKey(r.name)) get(r.name.trim()).row ??= r
  for (const f of foods) {
    const v = f.vendor?.trim()
    if (v && foldKey(v)) get(v).foods.add(f.id)
    else {
      loose.foods.add(f.id)
      for (const a of vendorAliases(f)) if (foldKey(a.vendor)) get(a.vendor).foods.add(f.id)
    }
  }
  for (const r of records) {
    const f = r.food_id === null ? undefined : byId.get(r.food_id)
    const at = recordStore(r, f)
    const recent = !!r.eaten_on && r.eaten_on >= from ? 1 : 0
    if (f && !f.vendor?.trim()) {
      loose.counts.set(f.id, (loose.counts.get(f.id) ?? 0) + 1)
      loose.count++
      loose.recent += recent
    }
    if (!at || !foldKey(at)) continue
    const a = get(at)
    a.count++
    a.recent += recent
    if (!f) continue
    // 不分店的東西在這家記過＝這家的東西；屬於別家的東西記在這家不算（spec：屬於那家的＋在那家記過的不分店東西）
    if (!f.vendor?.trim()) a.foods.add(f.id)
    if (a.foods.has(f.id)) a.counts.set(f.id, (a.counts.get(f.id) ?? 0) + 1)
  }

  const finish = (key: string, a: Acc, name: string | null): StoreEntry<F> => {
    const list = [...a.foods].flatMap((id) => (byId.has(id) ? [byId.get(id)!] : []))
    list.sort((x, y) => (a.counts.get(y.id) ?? 0) - (a.counts.get(x.id) ?? 0) || byStroke(x.name, y.name))
    const top = list.length === 1 ? list[0] : list.length && (a.counts.get(list[0].id) ?? 0) > 0 ? list[0] : null
    return { key, name, kind: name === null ? null : storeKindOf(name, rows), row: a.row, foods: list, counts: a.counts, count: a.count, recent: a.recent, top }
  }
  const out = [finish('', loose, null)]
  for (const [key, a] of acc) {
    // 有列照列；沒有照出現最多次的寫法（同次數照先出現的）
    const name = a.row?.name.trim() ?? [...a.spell].sort((x, y) => y[1] - x[1])[0][0]
    out.push(finish(key, a, name))
  }
  return out
}

/**
 * 目錄（spec 3a 店家目錄）：不分店最上；再來各店類一段（照 storeKinds 的順序，沒有店的類不出）；還沒定最後。
 * 段內近 90 天記過多的在前，再看全部次數，再照筆畫。
 */
export function storeDirectory<F extends DirFood>(entries: readonly StoreEntry<F>[], rows: readonly StoreRow[]): { loose: StoreEntry<F>; sections: DirSection<F>[] } {
  const loose = entries.find((e) => e.name === null)!
  const named = entries
    .filter((e) => e.name !== null)
    .sort((a, b) => b.recent - a.recent || b.count - a.count || byStroke(a.name!, b.name!))
  const sections: DirSection<F>[] = []
  for (const k of storeKinds(rows)) {
    const stores = named.filter((e) => e.kind !== null && foldKey(e.kind) === foldKey(k))
    if (stores.length) sections.push({ kind: k, stores })
  }
  const known = new Set(sections.flatMap((s) => s.stores.map((e) => e.key)))
  const rest = named.filter((e) => !known.has(e.key))
  if (rest.length) sections.push({ kind: null, stores: rest })
  return { loose, sections }
}

/** 不分店照類型分段（照 categories 的順序；沒分類的算最後一段「還沒分類」，category 是 null）。段內順序照傳進來的。 */
export function byCategory<F extends DirFood>(foods: readonly F[]): { category: FoodCategory | null; foods: F[] }[] {
  const out: { category: FoodCategory | null; foods: F[] }[] = []
  for (const c of [...FOOD_CATEGORIES, null]) {
    const list = foods.filter((f) => categoryOf(f.category ?? null) === c)
    if (list.length) out.push({ category: c, foods: list })
  }
  return out
}

/**
 * 搜尋結果照店分段（spec 3a：一樣東西一列，照店分段，段頭點了進那家）。
 * 框裡有店名（store）而這一列是在那家對到的（atStore）歸那家；其餘歸食物本身的店家；沒有店家歸不分店（name null）。段照第一次出現的順序。
 */
export function hitGroups<F extends DirFood & { aliases: readonly string[] }>(hits: readonly FoodHit<F>[], store: string | null): { key: string; name: string | null; hits: FoodHit<F>[] }[] {
  const out = new Map<string, { key: string; name: string | null; hits: FoodHit<F>[] }>()
  for (const h of hits) {
    const name = store && h.atStore ? store : h.food.vendor?.trim() || null
    const key = name === null ? '' : foldKey(name)
    const g = out.get(key) ?? { key, name, hits: [] }
    g.hits.push(h)
    out.set(key, g)
  }
  return [...out.values()]
}

/**
 * 一家店「挑」的列（spec 3a：從吃什麼進來）：這家的東西各自一組，這一餐已經有的不列，照吃什麼「最剛好」排（rankBest），每列剛不剛好同吃什麼（fitRow）。
 * 份量、微調照在這家最近那次；這家沒記過照那一樣最近那次；都沒有是一份、不調。不分店的東西從這家挑記成在這家買（vendor 設成這家）。
 * records＝記一筆讀的近 60 天紀錄（由新到舊）；room、protein＝bestNeed。
 */
export function storeChoices(
  entry: StoreEntry<MealFood>,
  records: readonly LogRecord[],
  inMeal: ReadonlySet<number>,
  room: number,
  protein: number,
  viewDate: string,
): DecideRow[] {
  const store = entry.name
  const combos = entry.foods
    .filter((f) => !inMeal.has(f.id))
    .map((f): Combo => {
      const mine = records.filter((r) => r.food_id === f.id)
      const here = store === null ? mine : mine.filter((r) => foldKey(recordStore(r, f) ?? '') === entry.key)
      const last = here[0] ?? mine[0]
      const base: LogRecord = last ?? { meal: '', food_id: f.id, qty: 1, mods: [], name: null, vendor: null }
      // 品名照食物的（一樣東西一列）；店家設成這家
      const row = rowOf({ ...base, name: null, vendor: store }, f)
      const u = perServing(f, row.mods, row.snap)
      return {
        key: String(f.id),
        date: here[0]?.eaten_on ?? '',
        count: here.length,
        rows: [row],
        kcal: u.kcal * row.qty,
        protein: u.protein * row.qty,
        fat: u.fat * row.qty,
        carb: u.carb * row.qty,
      }
    })
  return rankBest(combos, room, protein).map((p) => fitRow(p.combo, room, protein, viewDate))
}
