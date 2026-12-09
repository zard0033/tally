/* 記一筆「先選好一個」（spec「記一筆：先選好一個」，樣張 log-find-v3 A）：預選誰、列上第二個資訊放什麼、常吃組合挑哪一組。純邏輯，不沾 DOM。 */
import type { Combo } from './helpPick'

/** 頂端卡上的整組：上次這一餐、這一餐常吃的另一組。列的 key 是 pickKey，不會撞到這兩個。 */
export const LAST_COMBO = 'combo:last'
export const OFTEN_COMBO = 'combo:often'

export interface PickCandidate {
  key: string
  /** 已經在這一餐：不能選、不預選。 */
  added: boolean
}

/**
 * 預選（spec 預選規則）：
 * - 框有字：第一個還沒加的；
 * - 框空著、這一餐還沒加任何東西：有上次整組就選它，沒有就常吃第一名；
 * - 框空著、這一餐已經加了東西：不預選——按記下會多記一樣沒選的（加過一樣、從吃什麼挑來、估一筆、只記熱量、搭配卡）。
 */
export function preselect(o: { boxEmpty: boolean; cartEmpty: boolean; rows: readonly PickCandidate[]; hasLastCombo: boolean }): string | null {
  if (o.boxEmpty && !o.cartEmpty) return null
  if (o.boxEmpty && o.hasLastCombo) return LAST_COMBO
  return o.rows.find((r) => !r.added)?.key ?? null
}

/** 選的那個：自己點的還在、能選就用它，否則用預選。 */
export function effectivePick(chosen: string | null, auto: string | null, valid: (id: string) => boolean): string | null {
  return chosen !== null && valid(chosen) ? chosen : auto
}

/** 列上第二個資訊（spec）：同名出現兩次以上、而且有店家的那幾列放店家，其餘放熱量。回傳要放店家的列 key。 */
export function vendorKeys(rows: readonly { key: string; name: string; vendor: string | null }[]): Set<string> {
  const n = new Map<string, number>()
  for (const r of rows) n.set(r.name, (n.get(r.name) ?? 0) + 1)
  return new Set(rows.filter((r) => r.vendor && (n.get(r.name) ?? 0) > 1).map((r) => r.key))
}

/**
 * {餐}常吃組合（使用者 2026-12-09 選要）：這一餐吃過 2 次以上、兩樣以上、跟上次整組不是同一組裡最常吃的；同次數取最近的。
 * combos 照 mealCombos 的順序（新的在前）；lastFoods＝上次整組的食物 id。
 */
export function oftenCombo(combos: readonly Combo[], lastFoods: readonly number[] | null): Combo | null {
  const lastKey = lastFoods ? [...new Set(lastFoods)].sort((a, b) => a - b).join(',') : null
  let best: Combo | null = null
  for (const c of combos) {
    // 兩樣以上看食物（key 是 food_id 接起來）：同一樣在兩家各記一次不算兩樣
    if (c.count < 2 || c.key.split(',').length < 2 || c.key === lastKey) continue
    if (!best || c.count > best.count) best = c
  }
  return best
}
