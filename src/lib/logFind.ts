/* 記一筆的「找」（spec「記一筆」搜尋，v2.167；地基重做段 1 一樣東西一列，v2.179）：框只是搜尋。
   - 比對：完全符合＞整串連續出現＞字照順序出現＞打的字裡有連續兩個字出現；忽略空白、全半形、大小寫與「-」「・」「.」。
   - 店名：框裡有空白時第一段當店名；整串剛好是記過的店名也算打店名（那家的東西都列）。
   - 一樣東西一列：品名、叫法、舊紀錄的品名、店家怎麼對到都併成食物本身那一列；打店名時那家的東西排最前。
   純邏輯，不沾 DOM。 */
import { aliasProblem, vendorAliases } from './listRows'
import { categoryOf } from './categories'
import { splitAlias } from './foodMatch'
import { clampVendor } from './mealVendor'
import { isModOnly } from './portionMods'

/* ── 比對 ── */

/** 比對時跳過的字（NFKC 之後）：空白、各種橫線、中點、句點。 */
const SKIP = /[\s\-‐‑‒–—―・·.]/u

/** 摺疊的快取：同一批品名、別名、店家每打一個字就要再比一次，摺疊結果不會變。上限到了整個清掉（食品庫約百來筆，很少碰到）。 */
const FOLD_CACHE = new Map<string, { chars: string[]; pos: number[] }>()
const FOLD_CACHE_MAX = 5000

/** 摺疊後的字與每個字在原字串（以碼位計）的位置，標粗體要對回原字。 */
function fold(s: string): { chars: string[]; pos: number[] } {
  const hit = FOLD_CACHE.get(s)
  if (hit) return hit
  if (FOLD_CACHE.size >= FOLD_CACHE_MAX) FOLD_CACHE.clear()
  const out = foldRaw(s)
  FOLD_CACHE.set(s, out)
  return out
}

function foldRaw(s: string): { chars: string[]; pos: number[] } {
  const chars: string[] = []
  const pos: number[] = []
  ;[...s].forEach((c, i) => {
    for (const n of c.normalize('NFKC').toLowerCase()) {
      if (SKIP.test(n)) continue
      chars.push(n)
      pos.push(i)
    }
  })
  return { chars, pos }
}

/** 比對鍵：「7-11」「711」「７－１１」是同一個。 */
export const foldKey = (s: string): string => fold(s).chars.join('')

/** exact＝整串一樣；contains＝打的整串連續出現；order＝打的字照順序出現；pair＝打的字裡有連續兩個字出現。 */
export type MatchKind = 'exact' | 'contains' | 'order' | 'pair'

export interface TextMatch {
  kind: MatchKind
  /** 對到的字在原字串的位置（碼位），由小到大、不重複。 */
  hits: number[]
}

const indexOfSeq = (hay: string[], needle: string[], from = 0): number => {
  outer: for (let i = from; i + needle.length <= hay.length; i++) {
    for (let j = 0; j < needle.length; j++) if (hay[i + j] !== needle[j]) continue outer
    return i
  }
  return -1
}

/** 打的字對不對得到這段文字；對不到回 null。「冬檸」對「冬瓜檸檬」是 order，「排骨飯」對「炸排骨便當」是 pair。 */
export function matchText(query: string, text: string): TextMatch | null {
  const q = fold(query).chars
  const t = fold(text)
  if (!q.length || !t.chars.length) return null
  const at = (idx: number[]) => [...new Set(idx.map((i) => t.pos[i]))].sort((a, b) => a - b)
  if (q.join('') === t.chars.join('')) return { kind: 'exact', hits: at(t.chars.map((_, i) => i)) }
  const c = indexOfSeq(t.chars, q)
  if (c >= 0) return { kind: 'contains', hits: at(q.map((_, j) => c + j)) }
  if (q.length >= 2) {
    const seq: number[] = []
    let k = 0
    for (let i = 0; i < t.chars.length && k < q.length; i++) {
      if (t.chars[i] !== q[k]) continue
      seq.push(i)
      k++
    }
    if (k === q.length) return { kind: 'order', hits: at(seq) }
    const pairs: number[] = []
    for (let j = 0; j + 1 < q.length; j++) {
      const p = [q[j], q[j + 1]]
      for (let i = indexOfSeq(t.chars, p); i >= 0; i = indexOfSeq(t.chars, p, i + 1)) pairs.push(i, i + 1)
    }
    if (pairs.length) return { kind: 'pair', hits: at(pairs) }
  }
  return null
}

/** 標粗體用：把字串切成「對到／沒對到」的段。 */
export function highlightRuns(text: string, hits: readonly number[]): { text: string; hit: boolean }[] {
  const set = new Set(hits)
  const out: { text: string; hit: boolean }[] = []
  ;[...text].forEach((c, i) => {
    const hit = set.has(i)
    const last = out[out.length - 1]
    if (last && last.hit === hit) last.text += c
    else out.push({ text: c, hit })
  })
  return out
}

const RANK: Record<MatchKind, number> = { exact: 0, contains: 1, order: 2, pair: 3 }

/* ── 框：店名＋品名 ── */

export interface BoxQuery {
  /** 店名（有空白時的第一段，或整串剛好是記過的店名）；照記過的寫法（打「711」記成「7-11」）。 */
  store: string | null
  /** 拿去找食物、送去 AI 估的那段（不含店名）。 */
  item: string
  /** 整串就是一個店名：只列那家的東西，不學叫法。 */
  storeOnly: boolean
  /** 打的是店類（段 2 甲，v2.184）：整串剛好是店類，或第一段是店類（「燒臘 雞腿」）。店類不是店：store 一律 null。 */
  kind?: string
  /** 整串只是店類（空白後只有份量字或條件字也算，「手搖飲 半糖」）：照字找＋那一類店家的食物，不學叫法。 */
  kindOnly?: boolean
}

/**
 * 框裡的字 → 店名＋品名。knownStores：紀錄與食品庫出現過的店家。
 * notStore：使用者在框下的「在 {店} 買 ✕」按掉的那個店名——這次整串都當品名（「大杯 拿鐵」的大杯不是店）。
 * kinds：認得的店類（storeKind.storeKinds；stores 讀不到時傳空的＝打店類沒有加成）。打的字剛好是店類、或第一段是店類時先判成店類，不走「第一段是店名」。
 * canon：認出的店名換成正式店名（storeKind.storeCanon；舊名字→那家）。
 */
export function parseBox(text: string, knownStores: readonly string[], notStore: string | null = null, kinds: readonly string[] = [], canon: (store: string) => string = (s) => s): BoxQuery | null {
  const t = text.normalize('NFKC').trim().replace(/\s+/g, ' ')
  if (!t) return null
  const kindOf = (s: string) => kinds.find((k) => foldKey(k) === foldKey(s))
  const whole = kindOf(t)
  if (whole) return { store: null, item: t, storeOnly: false, kind: whole, kindOnly: true }
  const head = splitAlias(t)
  const kind = head.vendor ? kindOf(head.vendor) : undefined
  if (kind) {
    const only = isQtyOnly(head.item) || isModOnly(head.item)
    return { store: null, item: only ? t : head.item, storeOnly: false, kind, kindOnly: only }
  }
  // 店的舊名字（段 3a stores.aliases）換成正式店名：打「7-11 茶葉蛋」記在 7-ELEVEN（knownStores 要含舊名字才認得出是店）
  const known = (s: string) => {
    const k = knownStores.find((x) => foldKey(x) === foldKey(s))
    return k === undefined ? null : canon(k)
  }
  // 整串只是份量（「10 顆」）不拆；整串剛好是記過的店名（含「的」的店名「阿嬤的店」）先認店名（review）
  if (isQtyOnly(t)) return { store: null, item: t, storeOnly: false }
  const split = splitAlias(t)
  // 空白後整段只是份量（「麵線糊 半碗」）或點餐條件（「紅茶 半糖少冰」），或空白前只是條件（「去皮 雞腿便當」）（review）；前面是記過的店家照拆（「春水堂 珍珠」，review 第三輪）：不是「店名 品名」，整串是品名（v2.177 review）
  const { vendor, item } = split.vendor && (isQtyOnly(split.item) || (!known(split.vendor) && (isModOnly(split.item) || isModOnly(split.vendor)))) ? { vendor: null, item: t } : split
  // 「春陽的冬瓜檸檬」：「的」前面是記過的店家才拆（「家裡煮的飯」「冰的紅茶」不是店，v2.177）
  if (!vendor && !known(t)) {
    for (let at = t.indexOf('的'); at > 0; at = t.indexOf('的', at + 1)) {
      const store = known(t.slice(0, at))
      const rest = t.slice(at + 1).trim()
      if (store && rest) return notStore !== null && foldKey(store) === foldKey(notStore) ? { store: null, item: t, storeOnly: false } : { store, item: rest, storeOnly: false }
    }
  }
  const q: BoxQuery = vendor
    ? { store: clampVendor(known(vendor) ?? vendor), item, storeOnly: false }
    : known(t)
      ? { store: known(t), item: t, storeOnly: true }
      : { store: null, item: t, storeOnly: false }
  if (q.store && notStore !== null && foldKey(q.store) === foldKey(notStore)) return { store: null, item: t, storeOnly: false }
  return q
}

/** 送去 AI 估的那段：去掉店名；店類不是店，「燒臘 雞腿」照整串送（「燒臘」是 AI 估份量用得上的字）。 */
export const aiText = (q: BoxQuery): string => (q.kind && !q.kindOnly ? `${q.kind} ${q.item}` : q.item)

/** 記過的店家：紀錄的店家、食物的店家、「店家 品名」別名的店家（去重，照第一次出現的寫法）。 */
export function knownStores(records: readonly { vendor: string | null }[], foods: readonly { vendor: string | null; aliases?: readonly string[] }[]): string[] {
  const out = new Map<string, string>()
  const add = (v: string | null | undefined) => {
    const s = v?.trim()
    if (s && !out.has(foldKey(s))) out.set(foldKey(s), s)
  }
  for (const r of records) add(r.vendor)
  for (const f of foods) {
    add(f.vendor)
    for (const a of vendorAliases(f)) add(a.vendor)
  }
  return [...out.values()]
}

/* ── 搜尋食品庫：一張清單、一樣東西一列 ── */

export interface FindFood {
  id: number
  name: string
  vendor: string | null
  aliases: readonly string[]
  /** 13 類（categories.categoryOf 認得的才算）：只對到兩個字的列要跟整串對到的同類才留。 */
  category?: string | null
}

export interface FoodHit<F extends FindFood> {
  food: F
  /** 這筆食物所有對法裡最好的那一種。 */
  kind: MatchKind
  /** 品名上要標粗的字：只在品名本身對得最好時標（靠叫法、店家對到的不標）；完全符合＝整串。 */
  hits: number[]
  /** 怎麼對到的：name＝品名；alias＝叫法（沒店家段的別名、「店家 品名」別名的品名段、舊紀錄自己的品名）；
   *  store＝只靠店家（食物的店家、「店家 品名」別名整串、整串只是店名時那家的東西）。
   *  只靠店家對到的一律當「本來就找得到」：不學叫法（打「八方」勾八方的鍋貼不是新叫法）。 */
  via: 'name' | 'alias' | 'store'
  /** 靠叫法對到時，對到的那個叫法：列上小字「也叫 X」。 */
  aka: string | null
  /** 打了店名時，是那家的東西（屬於那家、有那家的「店家 品名」別名、在那家記過）；打「店類 品名」時是那一類店家的東西。 */
  atStore: boolean
}

export interface FindOpts {
  /** 舊紀錄自己的品名（recordNames）：當那筆食物的叫法找。 */
  names?: ReadonlyMap<number, readonly string[]>
  /** 框裡打的店名：那家的東西排最前。 */
  store?: string | null
  /** 在那家記過的食物（storeFoodIds）。 */
  storeIds?: ReadonlySet<number>
  /** 整串只是店名：那家的東西沒對到字也列。 */
  storeOnly?: boolean
  /** 打「店類 品名」時那一類店家的食物（storeKind.kindFoodIds）：當成「那家的東西」，在那一類裡找、對不到才照一般搜尋。 */
  kindIds?: ReadonlySet<number>
}

/**
 * 只對到連續兩個字（pair）的，要跟整串對到（exact、contains）的那幾筆同 13 類才留（地基重做段 1，v2.179）：
 * 搜「油雞腿」整串對到燒臘油雞腿便當（便當），只對到「雞腿」的炸雞腿便當留、麥當勞的雞腿堡（速食）不留。
 * 沒有整串對到的照舊全留；沒有類型的不算同類。打了店名時那家的東西（atStore）一律留（review）。
 */
export function dropStrayPairs<T extends { kind: MatchKind; food: { category?: string | null }; atStore?: boolean }>(hits: readonly T[]): T[] {
  const strong = hits.filter((h) => h.kind === 'exact' || h.kind === 'contains')
  if (!strong.length) return [...hits]
  const cats = new Set(strong.map((h) => categoryOf(h.food.category)).filter((c) => c !== null))
  return hits.filter((h) => {
    if (h.kind !== 'pair' || h.atStore) return true
    const c = categoryOf(h.food.category)
    return c !== null && cats.has(c)
  })
}

/** 對打的字最好的一段（同級取前面的）；對不到 null。 */
function bestOf(item: string, texts: readonly string[]): TextMatch | null {
  return bestText(item, texts)?.m ?? null
}

function bestText(item: string, texts: readonly string[]): { text: string; m: TextMatch } | null {
  let best: { text: string; m: TextMatch } | null = null
  for (const t of texts) {
    const m = matchText(item, t)
    if (m && (!best || RANK[m.kind] < RANK[best.m.kind])) best = { text: t, m }
  }
  return best
}

/**
 * 搜尋（地基重做段 1，v2.179）：一樣東西一列，列上是食物本身的名字。
 * - 品名、叫法（別名、「店家 品名」別名、舊紀錄的品名）、店家都比；排名取這筆所有對法裡最好的。
 * - 同級時品名先於叫法、叫法先於店家；只靠店家對到的不算完全符合（打「全家」不是在找叫全家的東西）。
 * - 打了店名：只列那家的東西；那家一樣都對不到、或只對到兩個字，那家的排前面、再照一般搜尋。排序照對到的程度、再照傳進來的順序（呼叫端先排好吃得下的在前）。
 * - 最後照 dropStrayPairs 拿掉只對到兩個字、又跟整串對到的不同類的。
 * 不指食物的紀錄（food_id 空，段 2 乙）不進搜尋：它們沒有食物可列，舊紀錄的品名也只接在指著食物的紀錄上（recordNames）。
 */
export function searchFoods<F extends FindFood>(foods: readonly F[], item: string, opts: FindOpts = {}): FoodHit<F>[] {
  if (!foldKey(item)) return []
  const store = opts.store ? foldKey(opts.store) : null
  const out: (FoodHit<F> & { order: number })[] = []
  foods.forEach((f, order) => {
    const old = opts.names?.get(f.id) ?? []
    const vas = vendorAliases(f)
    const atStore = (store !== null && (foldKey(f.vendor ?? '') === store || vas.some((a) => foldKey(a.vendor) === store) || !!opts.storeIds?.has(f.id))) || !!opts.kindIds?.has(f.id)
    const named = matchText(item, f.name)
    const aka = bestText(item, [...f.aliases.filter((a) => !splitAlias(a).vendor), ...vas.map((a) => a.item), ...old])
    const byStore = bestOf(item, [...(f.vendor ? [f.vendor] : []), ...vas.map((a) => a.alias)])
    // 同級時前面的贏：品名、叫法、店家
    const ways = [
      { via: 'name' as const, m: named },
      { via: 'alias' as const, m: aka?.m ?? null },
      { via: 'store' as const, m: byStore },
    ].filter((w): w is { via: 'name' | 'alias' | 'store'; m: TextMatch } => w.m !== null)
    const best = ways.reduce<(typeof ways)[number] | null>((a, w) => (!a || RANK[w.m.kind] < RANK[a.m.kind] ? w : a), null)
    if (!best) {
      if (opts.storeOnly && atStore) out.push({ food: f, kind: 'contains', hits: [], via: 'store', aka: null, atStore, order })
      return
    }
    const kind = best.via === 'store' && best.m.kind === 'exact' ? 'contains' : best.m.kind
    const hits = best.via !== 'name' ? [] : best.m.kind === 'exact' ? [...f.name].map((_, i) => i) : best.m.hits
    out.push({ food: f, kind, hits, via: best.via, aka: best.via === 'alias' ? (aka?.text ?? null) : null, atStore, order })
  })
  const sorted = out
    .sort((a, b) => Number(b.atStore) - Number(a.atStore) || RANK[a.kind] - RANK[b.kind] || a.order - b.order)
    .map(({ order: _order, ...h }) => h)
  // 打了店名就只列那家的東西（使用者 2026-12-04）；那家一樣都對不到（第一次去、還沒記過這個）才照一般搜尋，挑一樣記成那家。
  // 那家的只對到兩個字（打「全家 雞腿便當」、全家只有烤雞腿）不算對到：那家的排前面、別家的照常列（review）
  const own = sorted.filter((h) => h.atStore)
  // 只打店名、但那家一樣都沒對到（記過的食物刪了）：照一般搜尋，不要空清單（review）
  if (own.length && (opts.storeOnly || own.some((h) => h.kind !== 'pair'))) return own
  return [...own, ...dropStrayPairs(sorted.filter((h) => !h.atStore))]
}

/* ── 紀錄：在那家記過的、舊紀錄的品名 ── */

/** 紀錄（listRecentIntake 的一列）。eaten_on 舊資料可能沒有（e2e 的舊 fixture），用到日期的地方要擋。
 *  food_id 空＝不指食物（段 2 乙）：常吃、整組、搭配卡、幫我想、搜尋都略過它。 */
export interface LogRecord {
  eaten_on?: string
  meal: string
  food_id: number | null
  qty: number
  mods: string[]
  name: string | null
  vendor: string | null
  /** 那筆存的單份快照（挑料的底沒挑料的舊紀錄照它算，logMeal.perServing）；舊的測試資料沒有。 */
  kcal?: number
  protein?: number
  fat?: number
  carb?: number
}

/** 在那家記過的食物：紀錄記的店家，沒記就看食物本身的店家。食物已不在食品庫的略過。 */
export function storeFoodIds(records: readonly Pick<LogRecord, 'food_id' | 'vendor'>[], store: string, foodOf: (id: number) => { vendor: string | null } | undefined): Set<number> {
  const want = foldKey(store)
  const out = new Set<number>()
  for (const r of records) {
    if (r.food_id === null) continue
    const f = foodOf(r.food_id)
    if (!f) continue
    const v = r.vendor?.trim() || f.vendor
    if (v && foldKey(v) === want) out.add(r.food_id)
  }
  return out
}

/**
 * 舊紀錄自己的品名（以前「代替」記的「油雞腿飯」，數字照燒臘油雞腿便當）：搜尋時當那筆食物的叫法（地基重做段 1，v2.179），
 * 不再自己一列。同一筆食物同一個品名只留一次；跟食物品名一樣的、食物已不在食品庫的略過。
 */
export function recordNames(records: readonly LogRecord[], foodOf: (id: number) => { name: string } | undefined): Map<number, string[]> {
  const out = new Map<number, string[]>()
  for (const r of records) {
    const name = r.name?.trim()
    if (r.food_id === null) continue
    const f = foodOf(r.food_id)
    if (!name || !f || foldKey(name) === foldKey(f.name)) continue
    const cur = out.get(r.food_id) ?? []
    if (!cur.some((n) => foldKey(n) === foldKey(name))) out.set(r.food_id, [...cur, name])
  }
  return out
}

/* ── 份量字與「X的」店家（spec「估一筆：半份與份量字」B，v2.177） ── */

/** 一段份量：數字或國字（含半、幾）＋量詞，可再接「半」（一碗半）。結尾可以連著好幾段（「一杯一份」），或是「一半」。 */
/** 量詞。 */
const UNITS = /(?:顆|個|碗|杯|份|片|塊|串|條|盒|包|盤|粒|隻|支|根|瓶|罐|籠|球|捲|張|碟)/u.source
const QTY_UNIT = /(?:\d+(?:\.\d+)?\s*|[一二兩三四五六七八九十幾半]+)/u.source + UNITS + '半?'
const QTY_TAIL = new RegExp(`(?:${QTY_UNIT}\\s*)+$|一半$`, 'u')
const QTY_ONLY = new RegExp(`^(?:${QTY_UNIT}\\s*)+$|^一半$`, 'u')

/** 打的那段拿掉結尾的份量字（「麵線糊半碗」→「麵線糊」）：比對、判斷叫法、收別名都用拿掉後的；送去 AI 的照原字（AI 要靠它知道份量）。拿掉後是空的就回原字。 */
export function stripQty(item: string): string {
  const t = item.normalize('NFKC').trim().replace(/\s+/g, ' ')
  return t.replace(QTY_TAIL, '').trim() || t
}

/** 句子裡任何位置的半份：「半」＋量詞（半碗、一碗半、半碗麵線糊）、「一半」、0.5 或 1/2＋量詞。「半糖」「半熟」「半筋半肉」沒有量詞、「大杯半糖」的半接著糖，不算（review）。 */
const HALF = new RegExp(`半${UNITS}|${UNITS}半(?![糖冰])|一半|(?:0?\\.5|1\\/2)\\s*${UNITS}`, 'u')

/** 結尾的份量有「半」（半碗、一碗半、一半）：AI 對半份只回得出半份的數字（prereg-v5 沒過），這種估好的不存進食品庫（v2.177，使用者 2026-12-02 選）。 */
export function hasHalfQty(item: string): boolean {
  return HALF.test(item.normalize('NFKC'))
}

/** 整段只是份量（「半碗」「10 顆」）。 */
const isQtyOnly = (s: string): boolean => QTY_ONLY.test(s.normalize('NFKC').trim())

/** 拿打的字跟某筆食物比之前要用的那段：食物名字本身帶份量（「白飯一碗」）時照原字，否則拿掉份量。判斷關係與收的叫法用同一段（review）。 */
export function compareText(typed: string, foodName: string): string {
  return stripQty(foodName) === foodName.normalize('NFKC').trim() ? stripQty(typed) : typed.normalize('NFKC').trim().replace(/\s+/g, ' ')
}

/** 打的那段（呼叫端已照 compareText 處理過份量）是「X的＋品名」（「家裡煮的飯」「冰的紅茶」）：回 X；沒有「的」、或品名不在最後回 null。
 *  只拿來判斷「本來就找得到」，**不當店家**——X 是不是店家由 parseBox 看記過的店家決定（v2.177，使用者 2026-12-02 選）。 */
export function storePrefix(item: string, name: string): string | null {
  const t = item.normalize('NFKC').trim()
  const n = name.normalize('NFKC').trim()
  if (!n || !t.endsWith(n)) return null
  const pre = t.slice(0, t.length - n.length).trim()
  return pre.length > 1 && pre.endsWith('的') ? pre.slice(0, -1) : null
}

/* ── 系統學兩件事（背景） ── */

/**
 * 打的品名跟勾的那一筆的關係（spec AC 4、4b；使用者核可的例子「打『冬瓜』勾冬瓜茶 → 不記，本來就找得到」）：
 * - findable＝完全符合，或整串連續出現在它的品名或別名裡（「雞胸」→雞胸餐盒）：本來就找得到，不學；
 * - alias＝字照順序出現、但不連續（「冬檸」→冬瓜檸檬）：你的叫法，加入成功後記成別名；
 * - substitute＝只對到一部分（「冬瓜檸檬」→冬瓜茶、「排骨飯」→炸排骨便當）或對不上：以前記成紀錄品名（代替），
 *   地基重做段 1（v2.179）起跟 alias 一樣收成叫法——實帳的代替全是同一樣東西換個叫法。
 */
export type PickRelation = 'findable' | 'alias' | 'substitute'

export function relationOf(typed: string, food: { name: string; vendor?: string | null; aliases: readonly string[] }): PickRelation {
  // 份量字不算進比對（「肉圓一顆」勾肉圓＝找得到）；「X的＋品名」是店家＋品名，也是找得到（v2.177）
  const item = compareText(typed, food.name)
  if (storePrefix(item, food.name)) return 'findable'
  const names = [food.name, ...food.aliases, ...food.aliases.flatMap((a) => (splitAlias(a).vendor ? [splitAlias(a).item] : []))]
  const vendor = food.vendor?.trim() || null
  // 店家＋品名連著打（「全家無糖」）也是找得到：連續出現在「店家品名」裡
  const m = bestOf(item, vendor ? [...names, ...names.map((n) => vendor + n)] : names)
  if (m && (m.kind === 'exact' || m.kind === 'contains')) return 'findable'
  if (vendor) {
    // 開頭或結尾是店家（「全家豆漿」、「八方」）：拿掉店家，剩下的找得到（或沒剩）就是找得到
    const k = foldKey(item)
    const v = foldKey(vendor)
    const rest = k.startsWith(v) ? k.slice(v.length) : k.endsWith(v) ? k.slice(0, k.length - v.length) : null
    if (rest !== null && (rest === '' || relationOf(rest, { name: food.name, aliases: food.aliases }) === 'findable')) return 'findable'
  }
  // 叫法只看品名與別名本身（店家的字不算進「照順序」）
  return bestOf(item, names)?.kind === 'order' ? 'alias' : 'substitute'
}

/** 要記成別名的叫法：不收的（滿 50 個、超過 40 字、含頓號逗號、已經有了、含空白）回 null，照記、不加。
 *  含空白的不學：存進去會被當成「店家 品名」別名（splitAlias），「大杯 拿鐵」的大杯就成了記過的店家（v2.179 review）；
 *  「店家 品名」別名只走食物表單自己填（aliasProblem），不經這裡。 */
export function learnableAlias(aliases: readonly string[], item: string): string | null {
  // 份量字不收進叫法（「冬檸兩杯」記成「冬檸」，v2.177）
  const t = stripQty(item)
  if (/\s/u.test(t)) return null
  return aliasProblem(aliases, t) === null ? t : null
}
