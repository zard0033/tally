/* 餐別常數與預設餐別判斷。純函式、不碰 DOM。
   Today／LogSheet 等畫面都要用到同一份
   餐別清單與標籤，集中在這裡，避免各自重複一份會走鐘的常數。 */

export type MealKey = 'breakfast' | 'lunch' | 'dinner' | 'snack'

export interface Meal {
  key: MealKey
  label: string
}

export const MEALS: Meal[] = [
  { key: 'breakfast', label: '早餐' },
  { key: 'lunch', label: '午餐' },
  { key: 'dinner', label: '晚餐' },
  { key: 'snack', label: '點心' },
]

export const mealLabel = (key: MealKey): string => MEALS.find((m) => m.key === key)?.label ?? ''

/** 主 CTA 沒指定餐別時，依時間預選一個 chip：早餐 <10、午餐 <15、晚餐 <21、其餘點心。 */
export function defaultMeal(now: Date = new Date()): MealKey {
  const h = now.getHours()
  return h < 10 ? 'breakfast' : h < 15 ? 'lunch' : h < 21 ? 'dinner' : 'snack'
}

/** 餐前時段（spec「決定吃什麼」，使用者 2026-12-09 同意）：[開始, 結束)，單位是當天第幾分鐘。點心沒有時段。 */
export const MEAL_WINDOWS: Partial<Record<MealKey, readonly [number, number]>> = {
  breakfast: [6 * 60, 9 * 60 + 30],
  lunch: [10 * 60 + 30, 13 * 60],
  dinner: [16 * 60 + 30, 20 * 60],
}

const minuteOf = (d: Date): number => d.getHours() * 60 + d.getMinutes()

/** 現在落在哪一餐的時段、而那一餐還沒記：今日頁的「吃什麼」變成「{餐}吃什麼」。不在任何時段、或那餐記過了是 null。 */
export function preMeal(logged: ReadonlySet<MealKey>, now: Date = new Date()): MealKey | null {
  const m = minuteOf(now)
  const hit = MEALS.find(({ key }) => {
    const w = MEAL_WINDOWS[key]
    return w !== undefined && m >= w[0] && m < w[1]
  })
  return hit && !logged.has(hit.key) ? hit.key : null
}

/** 「吃什麼」打開時預選的餐：時段那一餐；不在時段＝時段還沒過、還沒記的第一個正餐；都沒有（三餐都記了、或晚餐時段過了）＝點心。 */
export function decideDefaultMeal(logged: ReadonlySet<MealKey>, now: Date = new Date()): MealKey {
  const pre = preMeal(logged, now)
  if (pre) return pre
  const m = minuteOf(now)
  const next = MEALS.find(({ key }) => {
    const w = MEAL_WINDOWS[key]
    return w !== undefined && m < w[1] && !logged.has(key)
  })
  return next?.key ?? 'snack'
}

/**
 * 今日頁底部「吃什麼」預選哪一餐、鈕上要不要寫餐名（v2.197）。
 * 明天：第一個沒記的正餐。今天：晚餐已經有「最剛好」的建議就是晚餐，其餘照 decideDefaultMeal。
 * 今天寫不寫餐名只看時段，不看有沒有建議：建議讀到才出現，字跟著變的話底列會跳一下。
 */
export function askMeal(
  logged: ReadonlySet<MealKey>,
  day: { tomorrow: boolean; dinnerBest: boolean },
  now: Date = new Date(),
): { meal: MealKey; named: boolean } {
  if (day.tomorrow) {
    const next = MEALS.find(({ key }) => key !== 'snack' && !logged.has(key))
    return next ? { meal: next.key, named: true } : { meal: 'snack', named: false }
  }
  const meal = day.dinnerBest && !logged.has('dinner') ? 'dinner' : decideDefaultMeal(logged, now)
  return { meal, named: preMeal(logged, now) !== null }
}
