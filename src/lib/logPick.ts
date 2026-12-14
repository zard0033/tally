/* 記一筆清單上的整組列（照上次、常吃組合）：常吃組合挑哪一組。純邏輯，不沾 DOM。v2.195 起不預選（猜的不算進總數），預選與「列上放店家還是熱量」拿掉。 */
import type { Combo } from './helpPick'

/** 整組那兩列的 key：上次這一餐、這一餐常吃的另一組。列的 key 是 pickKey，不會撞到這兩個。 */
export const LAST_COMBO = 'combo:last'
export const OFTEN_COMBO = 'combo:often'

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
