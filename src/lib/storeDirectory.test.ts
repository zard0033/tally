/* 店家目錄與一家店（spec「食品庫地基重做 段 3」3a）。 */
import { describe, expect, it } from 'vitest'
import { fitRow } from './decideMeal'
import { rankBest } from './helpPick'
import { foldKey, type FoodHit, type LogRecord } from './logFind'
import type { MealFood } from './logMeal'
import { byCategory, hitGroups, RECENT_DAYS, storeChoices, storeDirectory, storeEntries, type StoreRecord } from './storeDirectory'
import type { StoreRow } from './storeKind'

const TODAY = '2026-12-11'
const f = (id: number, name: string, vendor: string | null, category: string | null = null, aliases: string[] = []): MealFood => ({
  id, name, vendor, category, aliases, kcal: 100, protein: 10, fat: 2, carb: 10,
})
const r = (food_id: number | null, vendor: string | null, eaten_on = '2026-12-01'): StoreRecord => ({ food_id, vendor, eaten_on })

const ROWS: StoreRow[] = [
  { name: '7-ELEVEN', kind: '便利商店' },
  { name: '可不可', kind: '手搖飲' },
  { name: '空的店', kind: '便當' },
]
const EGG = f(1, '茶葉蛋', '7-ELEVEN', '配菜')
const DOG = f(2, '大亨堡', '7-ELEVEN', '速食')
const TEA = f(3, '熟成紅茶', '可不可', '飲料')
const BANANA = f(4, '香蕉', null, '點心')
const WHEY = f(5, '乳清', null, '蛋白質補充', ['全家 乳清'])
const RICE = f(6, '燒臘便當', '立京燒臘', '便當')
const FOODS = [EGG, DOG, TEA, BANANA, WHEY, RICE]

/** 照店名拿那一家（key 是 foldKey：「7-11」「711」同一家）。 */
const byKey = (es: ReturnType<typeof storeEntries<MealFood>>) => {
  const m = new Map(es.map((e) => [e.key, e]))
  return { get: (name: string) => m.get(name === '' ? '' : foldKey(name)) }
}

describe('storeEntries', () => {
  const es = storeEntries(FOODS, [r(1, null), r(1, '7-ELEVEN'), r(2, null, '2026-01-01'), r(4, '7-eleven'), r(4, null), r(null, '全家'), r(3, '7-ELEVEN')], ROWS, TODAY)
  const m = byKey(es)

  it('不分店永遠有、key 空字串；它的東西是沒有店家的那幾樣，次數算那一樣全部的紀錄', () => {
    const loose = m.get('')!
    expect(loose.name).toBeNull()
    expect(loose.foods.map((x) => x.name)).toEqual(['香蕉', '乳清'])
    expect(loose.counts.get(4)).toBe(2)
    expect(loose.count).toBe(2)
  })

  it('屬於那家的＋在那家記過的不分店東西（大小寫、全半形照摺疊算同一家）；屬於別家的記在這家不算這家的', () => {
    const seven = m.get('7-ELEVEN')!
    expect(seven.name).toBe('7-ELEVEN')
    // 茶葉蛋 2 次 > 香蕉 1 次 > 大亨堡 1 次（同次數照筆畫：大 3 畫 < 香 9 畫）
    expect(seven.foods.map((x) => x.name)).toEqual(['茶葉蛋', '大亨堡', '香蕉'])
    expect(seven.counts.get(3), '可不可的紅茶記在 7-ELEVEN 不算 7-ELEVEN 的').toBeUndefined()
    expect(seven.foods.some((x) => x.id === 3)).toBe(false)
    // 紀錄照樣算這家的次數（共 5 筆：蛋 2、熱狗 1、香蕉 1、紅茶 1）
    expect(seven.count).toBe(5)
  })

  it('近 90 天的次數另外算（目錄排序用）', () => {
    expect(RECENT_DAYS).toBe(90)
    // 大亨堡那筆在 1 月，不算近 90 天
    expect(m.get('7-ELEVEN')!.recent).toBe(4)
  })

  it('「店家 品名」叫法掛在那家的不分店東西算進那家；只有紀錄的店也是一家', () => {
    const family = m.get('全家')!
    expect(family.foods.map((x) => x.name)).toEqual(['乳清'])
    expect(family.count).toBe(1)
    expect(family.row).toBeNull()
  })

  it('沒有東西也沒有紀錄、只有店家列的店照樣列出（可以移除）', () => {
    const empty = m.get('空的店')!
    expect(empty.foods).toEqual([])
    expect(empty.count).toBe(0)
    expect(empty.row?.kind).toBe('便當')
  })

  it('店類：有列照列，沒有列看店名（立京燒臘＝燒臘）；店名有列照列，沒有照出現最多次的寫法', () => {
    expect(m.get('可不可')!.kind).toBe('手搖飲')
    expect(m.get('立京燒臘')!.kind).toBe('燒臘')
    const spelled = byKey(storeEntries([f(9, '飯糰', 'familymart')], [r(9, 'FamilyMart'), r(9, 'FamilyMart')], [], TODAY))
    expect(spelled.get('FamilyMart')!.name).toBe('FamilyMart')
  })

  it('最常吃的：只有一樣就是那樣；都沒記過是 null', () => {
    expect(m.get('7-ELEVEN')!.top?.name).toBe('茶葉蛋')
    expect(m.get('立京燒臘')!.top?.name).toBe('燒臘便當')
    const none = byKey(storeEntries([f(1, 'a', 'X'), f(2, 'b', 'X')], [], [], TODAY))
    expect(none.get('X')!.top).toBeNull()
  })
})

describe('storeDirectory', () => {
  it('不分店另外拿出來；各店類一段照 storeKinds 的順序、沒店的類不出、還沒定最後；段內近 90 天多的在前', () => {
    const es = storeEntries(FOODS, [r(3, null), r(3, null), r(1, null)], ROWS, TODAY)
    const d = storeDirectory(es, ROWS)
    expect(d.loose.name).toBeNull()
    expect(d.sections.map((s) => s.kind)).toEqual(['燒臘', '便當', '手搖飲', '便利商店', null])
    expect(d.sections.at(-1)!.stores.map((e) => e.name)).toEqual(['全家'])

    const two = storeEntries([f(1, 'a', '甲'), f(2, 'b', '乙'), f(3, 'c', '丙')], [r(2, null), r(2, null), r(3, null, '2026-01-01'), r(3, null, '2026-01-02'), r(3, null, '2026-01-03')], [], TODAY)
    // 乙近 90 天 2 次 > 丙 0 次但全部 3 次 > 甲；同次數照筆畫
    expect(storeDirectory(two, []).sections[0].stores.map((e) => e.name)).toEqual(['乙', '丙', '甲'])
  })
})

describe('byCategory', () => {
  it('不分店照類型分段（照類型順序），沒分類的最後一段', () => {
    const g = byCategory([f(1, '香蕉', null, '點心'), f(2, '白飯', null, '主食'), f(3, '怪東西', null, null)])
    expect(g.map((x) => x.category)).toEqual(['主食', '點心', null])
    expect(g[2].foods.map((x) => x.name)).toEqual(['怪東西'])
  })
})

describe('hitGroups', () => {
  const hit = (food: MealFood, atStore = false): FoodHit<MealFood> => ({ food, hits: [], atStore }) as unknown as FoodHit<MealFood>
  it('一樣一列、照店分段（段照第一次出現的順序），沒有店家歸不分店', () => {
    const g = hitGroups([hit(EGG), hit(BANANA), hit(DOG), hit(TEA)], null)
    expect(g.map((x) => [x.key, x.name, x.hits.length])).toEqual([[foldKey('7-ELEVEN'), '7-ELEVEN', 2], ['', null, 1], [foldKey('可不可'), '可不可', 1]])
  })
  it('框裡有店名：在那家對到的不分店東西歸那家', () => {
    const g = hitGroups([hit(EGG, true), hit(BANANA, true)], '7-ELEVEN')
    expect(g.map((x) => [x.name, x.hits.length])).toEqual([['7-ELEVEN', 2]])
  })
})

describe('storeChoices（一家店「挑」）', () => {
  const rec = (food_id: number, vendor: string | null, qty: number, eaten_on: string, mods: string[] = []): LogRecord => ({ meal: 'lunch', food_id, qty, mods, name: null, vendor, eaten_on })
  const NOODLE = { ...f(10, '牛肉麵', '大和', '麵食'), kcal: 600, protein: 30 }
  const EGG2 = { ...f(11, '茶葉蛋', null, '配菜'), kcal: 70, protein: 7 }
  const TOFU = { ...f(12, '滷豆干', null, '配菜'), kcal: 120, protein: 12 }
  // 由新到舊：茶葉蛋在大和 2 份、在別家 3 份；滷豆干只在別家記過 1.5 份（也算大和的：叫法掛在大和）
  const HIST = [rec(11, '全家', 3, '2026-12-09'), rec(11, '大和', 2, '2026-12-05'), rec(12, '全家', 1.5, '2026-12-04'), rec(10, null, 1, '2026-11-30')]
  const tofu = { ...TOFU, aliases: ['大和 滷豆干'] }
  const entry = byKey(storeEntries([NOODLE, EGG2, tofu], HIST, [], TODAY)).get('大和')!

  it('份量照在這家最近那次；這家沒記過照那一樣最近那次；不分店的東西記成這家', () => {
    const rows = storeChoices(entry, HIST, new Set(), 650, 36, TODAY)
    const of = (id: number) => rows.find((x) => x.combo.rows[0].food.id === id)!.combo
    expect(of(11).rows[0].qty).toBe(2)
    expect(of(11).rows[0].vendor).toBe('大和')
    expect(of(11).count).toBe(1)
    expect(of(12).rows[0].qty).toBe(1.5)
    expect(of(12).rows[0].vendor).toBe('大和')
    expect(of(12).count, '這家沒記過').toBe(0)
    expect(of(10).kcal).toBe(600)
  })

  it('排除這一餐已經有的；照最剛好排，每列剩幾卡與蛋白跟吃什麼同一支', () => {
    const rows = storeChoices(entry, HIST, new Set([10]), 650, 36, TODAY)
    expect(rows.map((x) => x.combo.rows[0].food.id).sort()).toEqual([11, 12])
    const combos = rows.map((x) => x.combo)
    expect(rows.map((x) => x.combo.key)).toEqual(rankBest(combos, 650, 36).map((p) => p.combo.key))
    for (const x of rows) expect(x).toEqual(fitRow(x.combo, 650, 36, TODAY))
    // 茶葉蛋 2 份 140 卡、蛋白 14 → 剩 510、差 22
    const egg = rows.find((x) => x.combo.key === '11')!
    expect([egg.rem, egg.short, egg.daysAgo]).toEqual([510, 22, 6])
  })

  it('從不分店進來：份量照那一樣最近那次，店家留空', () => {
    const loose = storeEntries([NOODLE, EGG2], HIST, [], TODAY)[0]
    const rows = storeChoices(loose, HIST, new Set(), 650, 36, TODAY)
    expect(rows[0].combo.rows[0].qty).toBe(3)
    expect(rows[0].combo.rows[0].vendor).toBeNull()
  })
})
