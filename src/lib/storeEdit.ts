/* 改店（spec「食品庫地基重做 段 3」3a 改店；資料庫那半在 rename_store，schema.sql）。
   前端這半：收集同一家的所有原樣寫法（old_names）、打的新名字先經舊名字換成正式店名（打別家舊名字＝併進那家）、名字檢查、
   預覽（改寫後的「新店名 品名」叫法、舊名字幾個）、擋下的原因、要不要問店類。純邏輯，不沾 DOM。 */
import { splitAlias } from './foodMatch'
import { foldKey } from './logFind'
import { storeCanon, storeKindOf, type StoreRow } from './storeKind'

/** 店名最長幾個字（stores.name 的 check、mealVendor.clampVendor 同數）。 */
export const STORE_NAME_MAX = 40
/** 一家最多幾個舊名字（stores.aliases 的 check）。 */
export const STORE_ALIAS_MAX = 50
/** 叫法最長幾個字（同 foods 別名）。 */
export const ALIAS_LEN_MAX = 40

const chars = (s: string) => [...s].length

/** 原樣資料（沒換過正式店名）：old_names 要對得到資料庫裡的字串。 */
export interface RawStoreData {
  foods: readonly { vendor: string | null; aliases?: readonly string[] }[]
  records: readonly { vendor: string | null }[]
  rows: readonly StoreRow[]
}

/**
 * 同一家（key＝正式店名的 foldKey）在資料庫裡的所有原樣寫法：食物的店家、每個叫法的店家段（rename_store 改寫全部食物的叫法）、
 * 紀錄的店家、stores 的店名與舊名字。經舊名字換成正式店名後 foldKey 相同的都算。去重照完全相同的字串。
 */
export function storeSpellings(key: string, raw: RawStoreData): string[] {
  const canon = storeCanon(raw.rows)
  const out: string[] = []
  // 照原樣收（舊資料前後帶空白也照送）：update 的 = any() 比的是完全相同的字串
  const add = (v: string | null | undefined) => {
    const s = v?.trim()
    if (v && s && foldKey(canon(s)) === key && !out.includes(v)) out.push(v)
  }
  for (const r of raw.rows) {
    add(r.name)
    for (const a of r.aliases ?? []) add(a)
  }
  for (const f of raw.foods) {
    add(f.vendor)
    for (const a of f.aliases ?? []) add(splitAlias(a).vendor)
  }
  for (const r of raw.records) add(r.vendor)
  return out
}

/** 一家的數字（併店時兩家各寫一次）。 */
export interface StoreCounts {
  name: string
  items: number
  records: number
}

/** 目錄裡的一家（storeDirectory.StoreEntry 的子集）。 */
export interface EditStore {
  key: string
  name: string
  kind: string | null
  row: StoreRow | null
  items: number
  records: number
}

export interface RenamePlan {
  /** 送給 rename_store 的。 */
  oldNames: string[]
  newName: string
  newKind: string | null
  /** 併進另一家：兩家各自的數字；不是併店是 null。 */
  merge: { from: StoreCounts; into: StoreCounts } | null
  /** 兩家都沒有店類、使用者也還沒選：要一起選店類。 */
  needKind: boolean
  /** 改寫後的「新店名 品名」叫法（預覽）。 */
  aliases: string[]
  /** 改完這家有幾個舊名字。 */
  aliasCount: number
  /** 擋下的原因；null＝可以存。 */
  block: string | null
}

/**
 * 按「儲存」之前的預覽與檢查（spec 3a 改店名）。
 * store＝正在改的那家；stores＝目錄裡全部的店（找併進哪家）；typed＝打的新店名；kind＝這次選的店類（沒動是 null）。
 * 名字沒變（完全同一個字串）回 null：只改店類走 setStoreKind。
 */
export function planRename(store: EditStore, stores: readonly EditStore[], typed: string, kind: string | null, raw: RawStoreData): RenamePlan | null {
  const t = typed.trim()
  if (t === store.name) return null
  const canon = storeCanon(raw.rows)
  const target = foldKey(canon(t))
  const into = target !== store.key ? stores.find((s) => s.key === target && s.key !== '') ?? null : null
  // 併進另一家：新名字用那家的店名（有列才撞得到 on conflict），兩家的寫法都要改
  const newName = into ? into.name : t
  const oldNames = [...new Set([...storeSpellings(store.key, raw), ...(into ? storeSpellings(into.key, raw) : [])])]
  const block = nameProblem(newName, oldNames)
  // 店類：併進已有列的店留那一家的（null）；併進沒有列的店照目標店的（店名看得出的也算）→ 這家的 → 使用者選的；
  // 只改名照這次選的 → 這家的
  const newKind = into ? (into.row ? null : (into.kind ?? storeKindOf(into.name, raw.rows) ?? store.kind ?? kind)) : (kind ?? store.kind)
  const needKind = !into?.row && newKind === null
  const aliases: string[] = []
  let tooLong: string | null = null
  for (const f of raw.foods) {
    for (const a of f.aliases ?? []) {
      // 切法跟 rename_store 同一條（splitAlias：前後空白去掉、第一段連續空白切開，全形空白也算）
      const { vendor, item } = splitAlias(a)
      if (!vendor || !oldNames.includes(vendor)) continue
      const next = `${newName} ${item}`
      if (!aliases.includes(next)) aliases.push(next)
      if (tooLong === null && chars(next) > ALIAS_LEN_MAX) tooLong = next
    }
  }
  const carried = new Set<string>(oldNames)
  for (const r of raw.rows) if (oldNames.includes(r.name) || r.name === newName) for (const a of r.aliases ?? []) carried.add(a)
  carried.delete(newName)
  const aliasCount = carried.size
  return {
    oldNames,
    newName,
    newKind,
    merge: into ? { from: { name: store.name, items: store.items, records: store.records }, into: { name: into.name, items: into.items, records: into.records } } : null,
    needKind,
    aliases,
    aliasCount,
    block:
      block ??
      (tooLong !== null
        ? `改了以後「${tooLong}」超過 ${ALIAS_LEN_MAX} 字，先把它改短`
        : aliasCount > STORE_ALIAS_MAX
          ? `兩家的舊名字合起來 ${aliasCount} 個，超過 ${STORE_ALIAS_MAX} 個`
          : needKind
            ? '這家還沒定店類，先選一個'
            : null),
  }
}

/** 新店名的檢查（同 rename_store）：1–40 字；真的改了的名字不能有空白。 */
export function nameProblem(name: string, oldNames: readonly string[]): string | null {
  const n = name.trim()
  if (chars(n) < 1) return '店名不能空白'
  if (chars(n) > STORE_NAME_MAX) return `店名最多 ${STORE_NAME_MAX} 字`
  if (!oldNames.includes(n) && /\s/.test(n)) return '店名不能有空白'
  return null
}
