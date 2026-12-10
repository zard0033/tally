/* 決定吃什麼（spec「決定吃什麼」）：格子、一組的類型與店家、依店家分組。 */
import { describe, expect, it } from 'vitest'
import type { Food, IntakeRow } from './api'
import { allMealCombos, comboKind, comboShop, eatenAtMeal, kindTiles, leadFood, searchCombos, shopGroups } from './decideMeal'
import { mealCombos, type Combo } from './helpPick'
import type { LogRecord } from './logFind'

const food = (id: number, name: string, kcal: number, protein: number, category: string | null, vendor: string | null = null): Food => ({
  id, name, vendor, kcal, protein, fat: 1, carb: 2, category, aliases: [], category_manual: false, verified: true,
})
const ALL = [
  food(1, '雞腿便當', 800, 40, '便當', '大華'),
  food(2, '無糖豆漿', 80, 7, '飲料'),
  food(3, '牛肉麵', 700, 32, '麵食', '大和'),
  food(4, '乾拌麵', 490, 15, '麵食', '大和'),
  food(5, '水餃', 500, 20, '水餃鍋貼', '八方'),
  food(6, '珍奶', 500, 3, '飲料', '麻古'),
  food(7, '神秘套餐', 600, 25, '其他'),
  food(8, '還沒分類的', 300, 10, null),
  food(9, '燒鴨飯', 780, 35, '便當', '阿福'),
  food(10, '大亨堡', 400, 15, '速食', '7-11'),
]
const foodOf = (id: number) => ALL.find((f) => f.id === id)
const rec = (eaten_on: string, food_id: number, vendor: string | null = null): LogRecord => ({ eaten_on, meal: 'dinner', food_id, qty: 1, mods: [], name: null, vendor })
const VIEW = '2026-12-09'
const combosOf = (records: LogRecord[]) => mealCombos(records, 'dinner', VIEW, foodOf)
const byKey = (cs: Combo[], key: string) => cs.find((c) => c.key === key) as Combo

describe('一組的類型、代表那一樣、店家', () => {
  const cs = combosOf([
    rec('2026-12-08', 1), rec('2026-12-08', 2), // 由新到舊：先記豆漿、後記便當：類型仍是便當（餐點類優先）
    rec('2026-12-07', 6), // 只有飲料：類型是飲料
    rec('2026-12-06', 8), // 還沒分類：算其他
    rec('2026-12-05', 2), rec('2026-12-05', 3, '大和 中山店'), // 紀錄記的店家優先
  ])
  it('類型：有餐點類取第一個餐點類，沒有才取搭配類，都沒分類算「其他」', () => {
    expect(comboKind(byKey(cs, '1,2'))).toBe('便當')
    expect(comboKind(byKey(cs, '6'))).toBe('飲料')
    expect(comboKind(byKey(cs, '8'))).toBe('其他')
  })
  it('代表那一樣＝第一個餐點類（「其他」格改類型改的是它）', () => {
    expect(leadFood(byKey(cs, '1,2')).id).toBe(1)
    expect(leadFood(byKey(cs, '6')).id).toBe(6)
    expect(leadFood(byKey(cs, '8')).id).toBe(8)
    // 沒有餐點類：跳過還沒分類的，取第一個有類型的
    expect(leadFood(combosOf([rec('2026-12-04', 6), rec('2026-12-04', 8)])[0]).id).toBe(6)
  })
  it('店家：代表那一樣的店家，紀錄記的優先；它沒店家就取別樣的；都沒有是 null', () => {
    expect(comboShop(byKey(cs, '1,2'))).toBe('大華')
    expect(comboShop(byKey(cs, '2,3'))).toBe('大和 中山店')
    expect(comboShop(byKey(cs, '8'))).toBeNull()
  })
})

describe('第一頁的格子', () => {
  const past = combosOf([
    rec('2026-12-08', 9), // 便當：阿福（今天午餐吃過，被避開）
    rec('2026-12-06', 3), // 麵食
    rec('2026-12-03', 4), // 麵食
    rec('2026-12-01', 5), // 水餃鍋貼
    rec('2026-11-30', 7), // 其他
  ])
  const usable = past.filter((c) => c.key !== '9')
  it('只畫這一餐出現過的類型，照 categories.ts 的順序；能推的組數與最近幾天前', () => {
    expect(kindTiles(past, usable, VIEW)).toEqual([
      { kind: '便當', n: 0, daysAgo: null },
      { kind: '麵食', n: 2, daysAgo: 3 },
      { kind: '水餃鍋貼', n: 1, daysAgo: 8 },
      { kind: '其他', n: 1, daysAgo: 9 },
    ])
  })
  it('格子照類型順序，不照吃的先後', () => {
    const late = combosOf([rec('2026-12-08', 5), rec('2026-12-06', 3), rec('2026-12-05', 9)])
    expect(kindTiles(late, late, VIEW).map((t) => t.kind)).toEqual(['便當', '麵食', '水餃鍋貼'])
  })
  it('沒有吃過的整餐：沒有格子', () => {
    expect(kindTiles([], [], VIEW)).toEqual([])
  })
})

describe('第二頁：照最剛好排、依店家分組', () => {
  const cs = combosOf([
    rec('2026-12-08', 4), // 大和 乾拌麵 490／15
    rec('2026-12-07', 3, ' 大和 '), // 大和 牛肉麵 700／32（店名前後空白算同一家）
    rec('2026-12-06', 5), // 八方 水餃 500／20
    rec('2026-12-05', 1), // 大華 便當 800／40
    rec('2026-12-04', 8), // 沒寫店家
  ])
  it('組的順序照組內第一名、組內照排序；店名 foldKey 一樣算同一家，名字用第一次出現的寫法', () => {
    // 剩 720 卡、蛋白要 30：牛肉麵兩個都做到排第一，大和那組帶著乾拌麵一起排在最前面
    const gs = shopGroups(cs, null, 720, 30, VIEW)
    expect(gs.map((g) => [g.shop, g.rows.map((r) => r.combo.key)])).toEqual([
      ['大和', ['3', '4']],
      ['大華', ['1']],
      ['八方', ['5']],
      [null, ['8']],
    ])
  })
  it('每列：超幾卡／剩幾卡、蛋白質差幾 g、幾天前', () => {
    const rows = shopGroups(cs, null, 720, 30, VIEW).flatMap((g) => g.rows)
    expect(rows.find((r) => r.combo.key === '3')).toMatchObject({ over: 0, rem: 20, short: 0, daysAgo: 2 })
    expect(rows.find((r) => r.combo.key === '1')).toMatchObject({ over: 80, rem: 0, short: 0, daysAgo: 4 })
    expect(rows.find((r) => r.combo.key === '4')).toMatchObject({ over: 0, rem: 230, short: 15, daysAgo: 1 })
  })
  it('店名大小寫、全半形不同也算同一家', () => {
    // 大亨堡的店家是食品庫的「7-11」，豆漿那次記的是「７－１１」
    const two = combosOf([rec('2026-12-08', 10), rec('2026-12-06', 2, '７－１１')])
    expect(two.map(comboShop)).toEqual(['7-11', '７－１１'])
    expect(shopGroups(two, null, 720, 0, VIEW).map((g) => g.rows.map((r) => r.combo.key))).toEqual([['10', '2']])
  })
  it('挑一類只留那一類', () => {
    expect(shopGroups(cs, '麵食', 720, 30, VIEW).map((g) => g.shop)).toEqual(['大和'])
    expect(shopGroups(cs, '鍋物', 720, 30, VIEW)).toEqual([])
  })
})

describe('一類今天別餐吃過了：是哪一餐', () => {
  const cs = combosOf([rec('2026-12-08', 9), rec('2026-12-05', 1)]) // 便當：阿福、大華
  const row = (meal: IntakeRow['meal'], vendor: string | null, category: string | null, foodVendor: string | null = null): IntakeRow => ({
    id: 1, meal, qty: 1, kcal: 700, protein: 30, fat: 1, carb: 1, name: null, mods: [], vendor, food_id: 99, category: null,
    foods: { name: 'x', vendor: foodVendor, category },
  })
  it('別餐的餐點類店家撞到這一類的店：那一餐', () => {
    expect(eatenAtMeal(cs, [row('lunch', ' 阿福 ', '便當')], 'dinner')).toBe('lunch')
    expect(eatenAtMeal(cs, [row('breakfast', null, '便當', '大華')], 'dinner')).toBe('breakfast')
  })
  it('同一餐、搭配類、別家都不算', () => {
    expect(eatenAtMeal(cs, [row('dinner', '阿福', '便當')], 'dinner')).toBeNull()
    expect(eatenAtMeal(cs, [row('lunch', '阿福', '飲料')], 'dinner')).toBeNull()
    expect(eatenAtMeal(cs, [row('lunch', '八方', '水餃鍋貼')], 'dinner')).toBeNull()
  })
})

describe('搜尋：不分餐別的整餐池、對到的分成吃過與沒吃過', () => {
  const at = (eaten_on: string, meal: string, food_id: number): LogRecord => ({ ...rec(eaten_on, food_id), meal })
  const all = allMealCombos(
    [at('2026-12-08', 'dinner', 10), at('2026-12-07', 'lunch', 10), at('2026-12-06', 'lunch', 3), at('2026-12-06', 'lunch', 2)],
    VIEW,
    foodOf,
  )
  it('別的餐吃過的也在；同一組兩個餐別算一組、次數相加、日期取最近', () => {
    expect(all.map((c) => c.key).sort()).toEqual(['10', '2,3'])
    expect(all.find((c) => c.key === '10')).toMatchObject({ count: 2, date: '2026-12-08' })
  })
  it('含對到食物的整餐算吃過；對到卻沒吃過的各自一組（count 0、數字照食品庫）', () => {
    const { eaten, rest } = searchCombos(all, [ALL[1], ALL[4]], new Set())
    expect(eaten.map((c) => c.key)).toEqual(['2,3'])
    expect(rest).toHaveLength(1)
    expect(rest[0]).toMatchObject({ key: '5', count: 0, date: '', kcal: 500, protein: 20 })
  })
  it('這一餐已經有的食物不列', () => {
    const { eaten, rest } = searchCombos(all, [ALL[9], ALL[4]], new Set([10, 5]))
    expect(eaten).toEqual([])
    expect(rest).toEqual([])
  })
})
