/* 餐前時段與「吃什麼」預選的餐（spec「決定吃什麼」入口）。 */
import { describe, expect, it } from 'vitest'
import { askMeal, decideDefaultMeal, preMeal, type MealKey } from './meals'

const at = (hhmm: string) => new Date(`2026-12-09T${hhmm}:00`)
const none = new Set<MealKey>()

describe('餐前時段', () => {
  it.each([
    ['05:59', null],
    ['06:00', 'breakfast'],
    ['09:29', 'breakfast'],
    ['09:30', null],
    ['10:30', 'lunch'],
    ['12:59', 'lunch'],
    ['13:00', null],
    ['16:30', 'dinner'],
    ['19:59', 'dinner'],
    ['20:00', null],
  ] as const)('%s → %s', (t, want) => {
    expect(preMeal(none, at(t))).toBe(want)
  })
  it('那一餐記過了就不算', () => {
    expect(preMeal(new Set<MealKey>(['dinner']), at('18:00'))).toBeNull()
  })
})

describe('吃什麼預選的餐', () => {
  it('時段內＝那一餐', () => {
    expect(decideDefaultMeal(none, at('11:00'))).toBe('lunch')
  })
  it('時段外＝時段還沒過、還沒記的第一個正餐', () => {
    expect(decideDefaultMeal(none, at('14:00'))).toBe('dinner')
    expect(decideDefaultMeal(none, at('05:00'))).toBe('breakfast')
    expect(decideDefaultMeal(new Set<MealKey>(['breakfast']), at('09:45'))).toBe('lunch')
  })
  it('時段內那餐記過了：往後找', () => {
    expect(decideDefaultMeal(new Set<MealKey>(['lunch']), at('11:00'))).toBe('dinner')
  })
  it('晚餐時段過了、或三餐都記了＝點心', () => {
    expect(decideDefaultMeal(none, at('21:00'))).toBe('snack')
    expect(decideDefaultMeal(new Set<MealKey>(['breakfast', 'lunch', 'dinner']), at('07:00'))).toBe('snack')
  })
})

describe('今日頁「吃什麼」鈕（v2.197）', () => {
  const today = { tomorrow: false, dinnerBest: false }
  it('明天：第一個沒記的正餐，不看現在幾點', () => {
    const tomorrow = { tomorrow: true, dinnerBest: false }
    expect(askMeal(none, tomorrow, at('21:00'))).toEqual({ meal: 'breakfast', named: true })
    expect(askMeal(new Set<MealKey>(['breakfast', 'snack']), tomorrow, at('11:00'))).toEqual({ meal: 'lunch', named: true })
    expect(askMeal(new Set<MealKey>(['breakfast', 'lunch', 'dinner']), tomorrow, at('11:00'))).toEqual({ meal: 'snack', named: false })
  })
  it('今天晚餐有最剛好的建議：不管幾點都預選晚餐；寫不寫餐名照樣只看時段', () => {
    const best = { tomorrow: false, dinnerBest: true }
    const two = new Set<MealKey>(['breakfast', 'lunch'])
    expect(askMeal(two, best, at('14:00'))).toEqual({ meal: 'dinner', named: false })
    expect(askMeal(two, best, at('21:00'))).toEqual({ meal: 'dinner', named: false })
    expect(askMeal(two, best, at('18:00'))).toEqual({ meal: 'dinner', named: true })
  })
  it('今天其餘照預選：在時段裡才寫餐名', () => {
    expect(askMeal(none, today, at('11:00'))).toEqual({ meal: 'lunch', named: true })
    expect(askMeal(none, today, at('14:00'))).toEqual({ meal: 'dinner', named: false })
    expect(askMeal(none, today, at('22:00'))).toEqual({ meal: 'snack', named: false })
  })
})
