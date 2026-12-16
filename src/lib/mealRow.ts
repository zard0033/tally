/* 今日頁收合的一餐一列（v2.197）：最主要的那一樣＝這餐熱量最高的。純函式、不碰 DOM。 */

/** 照這一筆的總熱量（單份 × 份數）由高到低；一樣高的照原本順序。第一個就是「最主要那一樣」。 */
export function byKcal<T extends { kcal: number | string; qty: number | string }>(rows: readonly T[]): T[] {
  const total = (r: T) => Number(r.kcal) * Number(r.qty)
  return [...rows].sort((a, b) => total(b) - total(a))
}
