/* 店家與店類（spec「食品庫地基重做」段 2 甲，v2.184）：`stores` 表以店名當鍵、存一個店類；食物不另存店類，
   從它掛的店推（食物的店家、「店家 品名」別名、在哪家記過）。打店類＝原本照字找到的，再加那一類店家的食物；
   加入成功後從這次記在那家的餐點、飲料學那家的店類。純邏輯，不沾 DOM。 */
import { categoryOf, isMealType } from './categories'
import { foldKey, searchFoods, storeFoodIds, stripQty, type BoxQuery, type FindFood, type FindOpts, type FoodHit, type LogRecord } from './logFind'
import { stripModWords } from './portionMods'
import { splitAlias } from './foodMatch'
import { vendorAliases } from './listRows'

/** `stores` 的一列：有店類的店才有列（不知道店類的不建）。 */
export interface StoreRow {
  name: string
  kind: string
  /** 這家的舊名字（段 3a，改店名／併店留下的）：打它、紀錄寫它都算這家。表還沒這欄時讀不到＝沒有。 */
  aliases?: readonly string[]
}

/**
 * 店名 → 正式店名（段 3a）：某家的舊名字（照摺疊比）換成那家的店名；舊名字贏過同名的列（舊版 App 背景學店類可能插回「7-11」）。
 * 不認得的店名照原樣（去頭尾空白）。
 */
export function storeCanon(rows: readonly StoreRow[]): (name: string) => string {
  const map = new Map<string, string>()
  for (const r of rows) for (const a of r.aliases ?? []) if (foldKey(a) && !map.has(foldKey(a))) map.set(foldKey(a), r.name)
  for (const r of rows) if (!map.has(foldKey(r.name))) map.set(foldKey(r.name), r.name)
  return (name) => {
    const t = name.trim()
    return map.get(foldKey(t)) ?? t
  }
}

/** 店家列換成正式的：店名是別家舊名字的列併進那家（店類用那家的，舊名字算那家的）。 */
export function canonStoreRows(rows: readonly StoreRow[]): StoreRow[] {
  const canon = storeCanon(rows)
  const out = new Map<string, StoreRow>()
  for (const r of rows) if (canon(r.name) === r.name && !out.has(foldKey(r.name))) out.set(foldKey(r.name), { ...r, aliases: [...(r.aliases ?? [])] })
  for (const r of rows) {
    const owner = out.get(foldKey(canon(r.name)))
    if (!owner || owner.name === r.name) continue
    const have = new Set((owner.aliases ?? []).map(foldKey))
    const more = [r.name, ...(r.aliases ?? [])].filter((a) => !have.has(foldKey(a)) && foldKey(a) !== foldKey(owner.name))
    out.set(foldKey(owner.name), { ...owner, aliases: [...(owner.aliases ?? []), ...more] })
  }
  return [...out.values()]
}

/** 紀錄的店家換成正式店名：紀錄自己記的與帶出來的食物店家都換（舊版裝置寫的「7-11」照樣算 7-ELEVEN）。 */
export function canonRecords<T extends { vendor?: string | null; foods?: { vendor: string | null } | null }>(rows: readonly T[], canon: (name: string) => string): T[] {
  return rows.map((r) => ({
    ...r,
    ...(r.vendor ? { vendor: canon(r.vendor) } : {}),
    ...(r.foods?.vendor ? { foods: { ...r.foods, vendor: canon(r.foods.vendor) } } : {}),
  }))
}

/** 一筆食物的店名換成正式的：店家、「店家 品名」別名的店家那段（改寫後同名的去重留先出現的）。沒變就回原物件。 */
export function canonFood<F extends { vendor: string | null; aliases?: readonly string[] }>(f: F, canon: (name: string) => string): F {
  const vendor = f.vendor === null ? null : canon(f.vendor)
  let changed = vendor !== f.vendor
  const aliases: string[] = []
  for (const a of f.aliases ?? []) {
    const { vendor: v, item } = splitAlias(a)
    const c = v ? canon(v) : null
    const next = v && c !== v ? `${c} ${item}` : a
    if (next !== a) changed = true
    if (!aliases.includes(next)) aliases.push(next)
    else changed = true
  }
  return changed ? { ...f, vendor, ...(f.aliases ? { aliases } : {}) } : f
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
 * 框的解讀 → 對到的食物（記一筆的框、吃什麼的搜尋框、食品庫的搜尋同一套；段 3a 從 LogSheet 搬來）。foods 已照要的順序排好。
 * 找的時候不看結尾的份量字（「麵線糊半碗」找麵線糊，v2.177）；打的剛好是某筆食物的全名（食品庫有「白飯一碗」）就照原字找，它才會排第一（review）。
 * 條件字也不看（「去皮雞腿便當」找雞腿便當；使用者 2026-12-04）；原字就有品名含它的（「義美無糖豆漿」，打「無糖豆漿」）照原字找。
 * 打店名時那家的東西排最前（屬於那家、有那家的「店家 品名」別名、在那家記過的）；打店類照 searchKind。rows 是 null（stores 讀不到）不認店類。
 */
export function boxHits<F extends FindFood>(
  bq: BoxQuery,
  foods: readonly F[],
  ctx: {
    records: readonly Pick<LogRecord, 'food_id' | 'vendor'>[]
    foodOf: (id: number) => { vendor: string | null } | undefined
    names: ReadonlyMap<number, readonly string[]>
    rows: readonly StoreRow[] | null
    storesOf: ReadonlyMap<number, readonly string[]>
  },
): FoodHit<F>[] {
  const full = (s: string) => foods.some((f) => foldKey(f.name) === foldKey(s))
  // 份量字在條件字前後都可能（「紅茶半糖兩杯」「兩杯半糖」）：條件字拿掉前後各拿一次
  const named = (s: string) => foods.some((f) => foldKey(f.name).includes(foldKey(s)))
  const bare = stripQty(bq.item)
  const findText = full(bq.item) ? bq.item : full(bare) || named(bare) ? bare : stripQty(stripModWords(bare))
  const storeIds = bq.store ? storeFoodIds(ctx.records, bq.store, ctx.foodOf) : undefined
  return bq.kind && ctx.rows
    ? searchKind(foods, findText, kindFoodIds(bq.kind, ctx.storesOf, ctx.rows), { names: ctx.names, kindOnly: !!bq.kindOnly })
    : searchFoods(foods, findText, { names: ctx.names, store: bq.store, storeIds, storeOnly: bq.storeOnly })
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
