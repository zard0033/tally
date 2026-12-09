/* 店家與店類（spec「食品庫地基重做」段 2 甲，v2.184）：`stores` 表以店名當鍵、存一個店類；食物不另存店類，
   從它掛的店推（食物的店家、「店家 品名」別名、在哪家記過）。打店類＝原本照字找到的，再加那一類店家的食物；
   加入成功後從這次記在那家的餐點、飲料學那家的店類。純邏輯，不沾 DOM。 */
import { categoryOf, isMealType } from './categories'
import { foldKey, searchFoods, type FindFood, type FindOpts, type FoodHit } from './logFind'
import { vendorAliases } from './listRows'

/** `stores` 的一列：有店類的店才有列（不知道店類的不建）。 */
export interface StoreRow {
  name: string
  kind: string
}

/** 起始店類（使用者 2026-12-09 核可的 13 個）。`stores.kind` 是自由字串，表裡另有的也算店類。 */
export const STORE_KINDS: readonly string[] = ['燒臘', '便當', '健康餐盒', '早餐店', '手搖飲', '速食', '便利商店', '麵食', '飯類', '小吃', '點心', '鍋物', '其他']

/** 認得的店類：起始 13 個＋表裡出現過的（照摺疊去重，照第一次出現的寫法）。 */
export function storeKinds(rows: readonly StoreRow[]): string[] {
  const out = new Map<string, string>()
  for (const k of [...STORE_KINDS, ...rows.map((r) => r.kind.trim())]) if (k && !out.has(foldKey(k))) out.set(foldKey(k), k)
  return [...out.values()]
}

/** 一家店的店類：`stores` 有列照列（店名比對同搜尋）；沒有但店名含某個店類字（「立京燒臘」）就算那一類；都沒有是 null。 */
export function storeKindOf(name: string, rows: readonly StoreRow[]): string | null {
  const key = foldKey(name)
  if (!key) return null
  const row = rows.find((r) => foldKey(r.name) === key)
  if (row) return row.kind.trim() || null
  return storeKinds(rows).find((k) => key.includes(foldKey(k))) ?? null
}

/** 每筆食物掛的店：食物的店家、「店家 品名」別名的店家、在哪家記過（紀錄記的店家，沒記看食物的）。照摺疊去重。 */
export function foodStores(
  foods: readonly { id: number; vendor: string | null; aliases?: readonly string[] }[],
  records: readonly { food_id: number | null; vendor: string | null }[],
): Map<number, string[]> {
  const byId = new Map(foods.map((f) => [f.id, f]))
  const out = new Map<number, string[]>()
  const add = (id: number, v: string | null | undefined) => {
    const s = v?.trim()
    if (!s) return
    const cur = out.get(id) ?? []
    if (!cur.some((x) => foldKey(x) === foldKey(s))) out.set(id, [...cur, s])
  }
  for (const f of foods) {
    add(f.id, f.vendor)
    for (const a of vendorAliases(f)) add(f.id, a.vendor)
  }
  for (const r of records) {
    // 不指食物的紀錄（段 2 乙）沒有食物可掛
    const f = r.food_id === null ? undefined : byId.get(r.food_id)
    if (f) add(f.id, r.vendor?.trim() || f.vendor)
  }
  return out
}

/** 屬於那一類店家的食物（掛的店有一家是那一類）。 */
export function kindFoodIds(kind: string, storesOf: ReadonlyMap<number, readonly string[]>, rows: readonly StoreRow[]): Set<number> {
  const want = foldKey(kind)
  const out = new Set<number>()
  for (const [id, stores] of storesOf) if (stores.some((s) => foldKey(storeKindOf(s, rows) ?? '') === want)) out.add(id)
  return out
}

/**
 * 打店類的搜尋（呼叫端已由 parseBox 判成店類）：
 * - 只打店類（kindOnly）：原本照字找到的，再接那一類店家的食物——排在照字找到的後面、照傳進來的順序（呼叫端先排好吃得下的）、
 *   不受「只對到兩個字」的過濾；一樣東西一列。接上的那幾列只靠店類對到（via＝store）：不學叫法。
 * - 店類＋品名（「燒臘 雞腿」）：在那一類裡找；那一類一樣都對不到（或只對到兩個字）照一般搜尋，同打店名的規則。
 */
export function searchKind<F extends FindFood>(foods: readonly F[], item: string, kindIds: ReadonlySet<number>, opts: Pick<FindOpts, 'names'> & { kindOnly: boolean }): FoodHit<F>[] {
  if (!opts.kindOnly) return searchFoods(foods, item, { names: opts.names, kindIds })
  const hits = searchFoods(foods, item, { names: opts.names })
  const seen = new Set(hits.map((h) => h.food.id))
  const more = foods.filter((f) => kindIds.has(f.id) && !seen.has(f.id))
  return [...hits, ...more.map((food): FoodHit<F> => ({ food, kind: 'pair', hits: [], via: 'store', aka: null, atStore: false }))]
}

/**
 * 加入成功後要學的店類（spec 段 2 甲「學店類」）：框裡打的店名（紀錄的店家）還沒有店類時，看這次記在那家的餐點與飲料，
 * 它們其他已知的店全是同一類 → 寫那一類（「阿華 油雞腿飯」勾的燒臘油雞腿便當也在十八燒＝燒臘）。
 * 不寫：有一家其他店不知道店類或兩類不一致、全都沒有其他店、這次只有白飯、蛋這類配菜主食（只看餐點類與飲料）。
 * 已有店類的店（有列或店名含店類字）不學——已有的列不覆蓋。
 */
export function learnStoreKinds(
  picks: readonly { vendor: string | null; food: { id: number; category: string | null } }[],
  storesOf: ReadonlyMap<number, readonly string[]>,
  rows: readonly StoreRow[],
): StoreRow[] {
  const byStore = new Map<string, { name: string; foods: { id: number; category: string | null }[] }>()
  for (const p of picks) {
    const name = p.vendor?.trim()
    if (!name) continue
    const g = byStore.get(foldKey(name)) ?? { name, foods: [] }
    byStore.set(foldKey(name), { name: g.name, foods: [...g.foods, p.food] })
  }
  const out: StoreRow[] = []
  for (const [key, { name, foods }] of byStore) {
    if (storeKindOf(name, rows) !== null) continue
    const main = foods.filter((f) => {
      const c = categoryOf(f.category)
      return isMealType(c) || c === '飲料'
    })
    const others = main.flatMap((f) => (storesOf.get(f.id) ?? []).filter((s) => foldKey(s) !== key))
    if (!others.length) continue
    const kinds = others.map((s) => storeKindOf(s, rows))
    const first = kinds[0]
    if (first === null || kinds.some((k) => k === null || foldKey(k) !== foldKey(first))) continue
    out.push({ name, kind: first })
  }
  return out
}
