import { describe, expect, it } from 'vitest'
import type { Food, IntakeRow } from './api'
import { isWeekend } from './dates'
import { macroGap } from './formulas'
import { bestNeed, mealCombos, rankBest } from './helpPick'
import type { LogRecord } from './logFind'
import {
  bestDinner,
  dinnerByBest,
  recentMeals,
  repeatToIntake,
  suggestLabel,
  suggestMeals,
  suggestOver,
  suggestRepeat,
  type RepeatSourceRow,
  type RepeatSuggestion,
} from './mealSuggest'

const WHEY = { name: '乳清（1匙）', vendor: null, category: null }
const SOY = { name: '無糖豆漿', vendor: '全家', category: null }

let nextId = 1
function row(eaten_on: string, over: Partial<RepeatSourceRow> = {}): RepeatSourceRow {
  return {
    id: nextId++,
    eaten_on,
    meal: 'breakfast',
    food_id: 13,
    qty: 1,
    kcal: 120,
    protein: 24,
    fat: 1.5,
    carb: 2,
    name: null,
    created_at: `${eaten_on}T08:00:00+00:00`,
    foods: WHEY,
    ...over,
  }
}

const sourceOf = (rows: RepeatSourceRow[], view: string, meal: RepeatSourceRow['meal'] = 'breakfast') =>
  suggestRepeat(rows, view, meal)?.sourceDate ?? null

describe('suggestRepeat 來源日（2026-11-04 是週三）', () => {
  it.each([
    ['平日基本', '2026-11-04', ['2026-11-03'], '2026-11-03'],
    ['週一邊界＋跨月', '2026-11-02', ['2026-11-01', '2026-10-31', '2026-10-30'], '2026-10-30'],
    ['週日邊界', '2026-11-01', ['2026-10-31', '2026-10-30'], '2026-10-31'],
    ['週六跳平日', '2026-11-07', ['2026-11-06', '2026-11-01'], '2026-11-01'],
    ['假日跨月', '2026-10-31', ['2026-10-30', '2026-10-25'], '2026-10-25'],
    ['28 天平日：D-28 算', '2026-11-04', ['2026-10-07'], '2026-10-07'],
    ['28 天平日：D-29 不算', '2026-11-04', ['2026-10-06'], null],
    ['28 天假日：D-28 算', '2026-11-08', ['2026-10-11'], '2026-10-11'],
    ['28 天假日：D-29 不算', '2026-11-08', ['2026-10-10'], null],
    ['來源早於檢視日：跳過當天與未來', '2026-11-03', ['2026-11-04', '2026-11-03', '2026-11-02'], '2026-11-02'],
    ['來源早於檢視日：只有當天與未來', '2026-11-03', ['2026-11-04', '2026-11-03'], null],
    ['明天', '2026-11-05', ['2026-11-04'], '2026-11-04'],
    ['跨年', '2027-01-01', ['2026-12-31'], '2026-12-31'],
  ])('%s', (_name, view, dates, want) => {
    expect(sourceOf(dates.map((d) => row(d)), view)).toBe(want)
  })

  it('跳過沒有該餐紀錄的日子', () => {
    const rows = [row('2026-11-03', { meal: 'lunch' }), row('2026-11-02')]
    expect(sourceOf(rows, '2026-11-04', 'breakfast')).toBe('2026-11-02')
  })

  it('那天的品項全被刪：那天不算，往前一天找（第二版；線上 food_id 是 on delete restrict 走不到）', () => {
    const rows = [row('2026-11-03', { foods: null }), row('2026-11-03', { foods: null }), row('2026-11-02')]
    expect(sourceOf(rows, '2026-11-04')).toBe('2026-11-02')
    expect(suggestRepeat([row('2026-11-03', { foods: null })], '2026-11-04', 'breakfast')).toBeNull()
  })
})

describe('suggestRepeat 常吃與上次（2026-11-04 週三）', () => {
  const OATS = { food_id: 31, foods: { name: '燕麥', vendor: null, category: null } }
  const RICE = { food_id: 32, foods: { name: '飯糰', vendor: '7-11', category: null } }

  it('出現 ≥ 2 次的組合勝過最近一次，取那組最近一次的日期與份量', () => {
    const rows = [
      row('2026-11-03', RICE),
      row('2026-11-02', { ...OATS, qty: 2 }),
      row('2026-10-29', OATS),
      row('2026-10-28', OATS),
    ]
    const s = suggestRepeat(rows, '2026-11-04', 'breakfast')!
    expect(s).toMatchObject({ source: 'frequent', sourceDate: '2026-11-02' })
    expect(s.items[0]).toMatchObject({ food_id: 31, qty: 2 })
  })

  it('每組都只出現一次：退回上次', () => {
    const rows = [row('2026-11-03', RICE), row('2026-11-02', OATS)]
    expect(suggestRepeat(rows, '2026-11-04', 'breakfast')).toMatchObject({ source: 'last', sourceDate: '2026-11-03' })
  })

  it('次數一樣：取最近一次比較近的那組', () => {
    const rows = [row('2026-10-30', OATS), row('2026-10-29', RICE), row('2026-10-28', OATS), row('2026-10-27', RICE)]
    expect(suggestRepeat(rows, '2026-11-04', 'breakfast')).toMatchObject({ source: 'frequent', sourceDate: '2026-10-30' })
  })

  it('同一組只看食物、不看份量；多樣品項看集合不看順序', () => {
    const rows = [
      row('2026-11-03', { ...OATS, qty: 1, created_at: 't1' }),
      row('2026-11-03', { food_id: 15, foods: SOY, created_at: 't2' }),
      row('2026-11-02', { food_id: 15, foods: SOY, created_at: 't1' }),
      row('2026-11-02', { ...OATS, qty: 3, created_at: 't2' }),
      row('2026-11-01', RICE),
    ]
    expect(suggestRepeat(rows, '2026-11-04', 'breakfast')).toMatchObject({ source: 'frequent', sourceDate: '2026-11-03' })
  })

  it('假日的次數不算進平日', () => {
    const rows = [row('2026-11-03', RICE), row('2026-11-01', OATS), row('2026-10-31', OATS)]
    expect(suggestRepeat(rows, '2026-11-04', 'breakfast')).toMatchObject({ source: 'last', sourceDate: '2026-11-03' })
  })
})

/* 晚餐依缺口（v2.173 起）：幫我想「最剛好」的第一名。輸入跟記一筆的幫我想一樣（近 60 天紀錄、食品庫現在的數字、bestNeed）。
   目標 1850／120、體重 65 kg（每餐蛋白質 26～35.75）；今天早午餐 480＋720＝1200、蛋白質 20 → 晚餐還能吃 650、要補 35.75 g。 */
describe('bestDinner', () => {
  const VIEW = '2026-11-26'
  const TARGETS = { kcal: 1850, protein: 120 }
  const f = (id: number, name: string, kcal: number, protein: number, extra: Partial<Food> = {}): Food => ({
    id, name, vendor: null, kcal, protein, fat: 5, carb: 30, category: null, aliases: [], category_manual: false, verified: true, ...extra,
  })
  const LIB = [f(11, '雞胸餐盒', 380, 40, { vendor: '壯壯', category: '健康餐盒' }), f(25, '茶葉蛋', 70, 7), f(24, '炸排骨便當', 820, 30), f(31, '鹹酥雞', 900, 40), f(40, '拿鐵', 150, 8, { category: '飲料' })]
  const foodOf = (id: number) => LIB.find((x) => x.id === id)
  const rec = (eaten_on: string, food_id: number, over: Partial<LogRecord> = {}): LogRecord => ({ eaten_on, meal: 'dinner', food_id, qty: 1, mods: [], name: null, vendor: null, ...over })
  // 由新到舊（listRecentIntake 的順序）：雞胸餐盒＋茶葉蛋 ×2 吃過兩次、炸排骨便當一次、鹹酥雞一次
  const HIST = [rec('2026-11-25', 25, { qty: 2 }), rec('2026-11-25', 11), rec('2026-11-24', 25), rec('2026-11-24', 11), rec('2026-11-22', 24), rec('2026-11-20', 31)]
  const day = (kcal: number[], protein = 10): IntakeRow[] =>
    kcal.map((k, i) => ({ id: i + 1, meal: i === 0 ? 'breakfast' : 'lunch', qty: 1, kcal: k, protein, fat: 5, carb: 20, name: null, mods: [], vendor: null, category: null, food_id: 900 + i, foods: null }))

  it('＝幫我想最剛好的第一名：同一份紀錄、同一個門檻算出來的同一組', () => {
    const rows = day([480, 720])
    const s = bestDinner(HIST, VIEW, rows, foodOf, TARGETS, 65)!
    const need = bestNeed(TARGETS, { kcal: 1200, protein: 20 }, { kcal: 0, protein: 0 }, 65)
    const top = rankBest(mealCombos(HIST, 'dinner', VIEW, foodOf), need.room, need.protein)[0]
    expect(need).toEqual({ room: 650, protein: 35.75 })
    expect(s.items.map((i) => i.food_id)).toEqual(top.combo.rows.map((r) => r.food.id))
    expect(s).toMatchObject({ source: 'best', meal: 'dinner', sourceDate: '2026-11-25', kcal: 520 })
    expect(suggestLabel(s)).toBe('雞胸餐盒・茶葉蛋 ×2')
  })

  it('寫入照食品庫現在的數字（同「就吃這個」）：份量、微調、紀錄記的品名與店家照最近那次', () => {
    const hist = [rec('2026-11-25', 11, { qty: 2, mods: ['main:egg'], name: '雞胸餐盒加蛋', vendor: '健身餐' })]
    const s = bestDinner(hist, VIEW, day([480, 300]), foodOf, TARGETS, 65)!
    // 食品庫 380／40／5／30 加一顆蛋 79／7.7／5.1／0.9
    expect(repeatToIntake(s, VIEW)).toEqual([
      { eaten_on: VIEW, meal: 'dinner', food_id: 11, qty: 2, kcal: 459, protein: 47.7, fat: 10.1, carb: 30.9, name: '雞胸餐盒加蛋', mods: ['main:egg'], vendor: '健身餐' },
    ])
    expect(s.items[0]).toMatchObject({ vendor: '健身餐', category: '健康餐盒' })
    expect(suggestLabel(s)).toBe('雞胸餐盒加蛋（＋蛋） ×2')
  })

  it('超過今天剩的照樣出，超多少由 suggestOver 算', () => {
    // 早午餐 1600：還能吃 250。雞胸餐盒組 520 超 270
    const s = bestDinner(HIST, VIEW, day([800, 800]), foodOf, TARGETS, 65)!
    expect(suggestOver(1600, s, TARGETS.kcal)).toBe(270)
  })

  it('跟幫我想同一套候選：午餐在壯壯吃了正餐，晚餐不推壯壯的雞胸餐盒組（避開當天別餐吃過的店）', () => {
    const rows = day([480, 720])
    rows[1] = { ...rows[1], foods: { name: '牛肉餐盒', vendor: '壯壯', category: '健康餐盒' } }
    expect(bestDinner(HIST, VIEW, rows, foodOf, TARGETS, 65)!.items.map((i) => i.food_id)).not.toContain(11)
    // 對照：午餐記成別家就照推
    rows[1] = { ...rows[1], vendor: '別家' }
    expect(bestDinner(HIST, VIEW, rows, foodOf, TARGETS, 65)!.items.map((i) => i.food_id)).toEqual([11, 25])
  })

  it('還能吃的照 bestNeed 取整（同幫我想頂端那個數）：取整後是 0 就不出', () => {
    // 目標 1849.6、已吃 1849.4：round(目標) − 已吃 ＝ 0.6，但還能吃 round(0.2) ＝ 0
    expect(bestDinner(HIST, VIEW, day([900, 949.4]), foodOf, { kcal: 1849.6, protein: 120 }, 65)).toBeNull()
    expect(bestDinner(HIST, VIEW, day([900, 948.9]), foodOf, { kcal: 1849.6, protein: 120 }, 65)).not.toBeNull()
  })

  it('熱量缺口 ≤ 0、沒有吃過的整餐：不出', () => {
    expect(bestDinner(HIST, VIEW, day([925, 925]), foodOf, TARGETS, 65)).toBeNull()
    expect(bestDinner(HIST, VIEW, day([925, 924]), foodOf, TARGETS, 65)).not.toBeNull()
    expect(bestDinner([], VIEW, day([480, 720]), foodOf, TARGETS, 65)).toBeNull()
  })
})

describe('suggestRepeat 品項', () => {
  const VIEW = '2026-11-04'
  const DAY = '2026-11-03'

  it('依 created_at、id 排序，不改動輸入', () => {
    const rows = [
      row(DAY, { id: 5, created_at: 't2' }),
      row(DAY, { id: 7, created_at: 't1', food_id: 71 }),
      row(DAY, { id: 6, created_at: 't1', food_id: 61 }),
    ]
    const s = suggestRepeat(rows, VIEW, 'breakfast')!
    expect(s.items.map((i) => i.food_id)).toEqual([61, 71, 13])
    expect(rows.map((r) => r.id)).toEqual([5, 7, 6])
  })

  it('沒有 created_at 的列也排得出來，靠 id', () => {
    const rows = [row(DAY, { id: 9, created_at: undefined }), row(DAY, { id: 8, created_at: undefined, food_id: 81 })]
    expect(suggestRepeat(rows, VIEW, 'breakfast')!.items.map((i) => i.food_id)).toEqual([81, 13])
  })

  it('熱量乘份量；只有份量不是 1 才加 ×N', () => {
    const rows = [
      row(DAY, { qty: 2, kcal: 120, foods: WHEY }),
      row(DAY, { qty: 1, kcal: 90, food_id: 15, foods: SOY }),
    ]
    const s = suggestRepeat(rows, VIEW, 'breakfast')!
    expect(s.kcal).toBe(330)
    expect(suggestLabel(s)).toBe('乳清（1匙） ×2・無糖豆漿')
  })

  it('PostgREST 回字串的 numeric 欄位過 num()', () => {
    const rows = [row(DAY, { qty: '1.5' as unknown as number, kcal: '100' as unknown as number })]
    const s = suggestRepeat(rows, VIEW, 'breakfast')!
    expect(s.items[0].qty).toBe(1.5)
    expect(s.kcal).toBe(150)
  })

  it('部分被刪：只留剩下的，熱量不算被刪的', () => {
    const rows = [
      row(DAY, { qty: 1, kcal: 120 }),
      row(DAY, { qty: 1, kcal: 90, foods: null }),
      row(DAY, { qty: 2, kcal: 80, food_id: 16 }),
    ]
    const s = suggestRepeat(rows, VIEW, 'breakfast')!
    expect(s.items).toHaveLength(2)
    expect(s.kcal).toBe(280)
  })

  it('label 有值取 name、null 取 foods.name；寫入的 name 維持 null', () => {
    const rows = [
      row(DAY, { food_id: 1, name: '自訂品名', foods: { name: '原名', vendor: 'V', category: null } }),
      row(DAY, { food_id: 2, name: null, foods: { name: '原名二', vendor: null, category: null } }),
    ]
    const [a, b] = suggestRepeat(rows, VIEW, 'breakfast')!.items
    expect(a).toMatchObject({ label: '自訂品名', name: '自訂品名', vendor: 'V', category: null })
    expect(b).toMatchObject({ label: '原名二', name: null, vendor: null, category: null })
  })

  it('不指食物的紀錄（food_id 空，段 2 乙）不進整組：自帶品名的那一樣略過，整天都是就不算那天', () => {
    const rows = [
      row('2026-10-27', { kcal: 120 }),
      row('2026-10-27', { food_id: null, foods: null, name: '早餐 約 300 卡', category: null, kcal: 300 }),
      row(DAY, { food_id: null, foods: null, name: '麵線糊', category: '麵食', kcal: 200 }),
    ]
    const s = suggestRepeat(rows, VIEW, 'breakfast')!
    expect(s.sourceDate).toBe('2026-10-27')
    expect(s.items.map((i) => i.food_id)).toEqual([13])
    expect(s.kcal).toBe(120)
  })
})

describe('repeatToIntake', () => {
  it('eaten_on 取檢視日、沒有 id、快照與 name 取自來源', () => {
    const rows = [
      row('2026-10-30', { id: 42, qty: 2, name: '自訂品名' }),
      row('2026-10-30', { id: 43, food_id: 15, kcal: 90, protein: 8, fat: 4, carb: 5, foods: SOY }),
    ]
    const s = suggestRepeat(rows, '2026-11-04', 'breakfast')!
    expect(repeatToIntake(s, '2026-11-04')).toEqual([
      { eaten_on: '2026-11-04', meal: 'breakfast', food_id: 13, qty: 2, kcal: 120, protein: 24, fat: 1.5, carb: 2, name: '自訂品名' },
      { eaten_on: '2026-11-04', meal: 'breakfast', food_id: 15, qty: 1, kcal: 90, protein: 8, fat: 4, carb: 5, name: null },
    ])
  })
})

describe('suggestLabel', () => {
  it('單項份量 1 不加 ×N', () => {
    const s: RepeatSuggestion = suggestRepeat([row('2026-11-03')], '2026-11-04', 'breakfast')!
    expect(suggestLabel(s)).toBe('乳清（1匙）')
  })
})

describe('suggestMeals', () => {
  const rows = [row('2026-11-03'), row('2026-11-03', { meal: 'dinner', kcal: 400, protein: 40, fat: 5, carb: 20 })]
  const dayRow = (meal: IntakeRow['meal'], kcal = 120): IntakeRow => ({ id: nextId++, meal, qty: 1, kcal, protein: 24, fat: 1.5, carb: 2, name: null, mods: [], vendor: null, category: null, food_id: 13, foods: null })

  it('該餐已有紀錄就不給，其他餐照給', () => {
    const byMeal = suggestMeals(rows, '2026-11-04', [dayRow('breakfast')], true)
    expect(byMeal.breakfast).toBeUndefined()
    expect(byMeal.dinner).toMatchObject({ sourceDate: '2026-11-03', source: 'last' })
    expect(byMeal.lunch).toBeUndefined()
  })

  it('晚餐交給最剛好（v2.173）要三個條件：今天或明天、早餐與午餐都有紀錄；這時晚餐不出常吃／上次', () => {
    const both = [dayRow('breakfast'), dayRow('lunch')]
    expect(suggestMeals(rows, '2026-11-04', both, true).dinner).toBeUndefined()
    expect(suggestMeals(rows, '2026-11-04', both, false).dinner?.source).toBe('last')
    expect(suggestMeals(rows, '2026-11-04', [dayRow('breakfast')], true).dinner?.source).toBe('last')
    expect(suggestMeals(rows, '2026-11-04', [dayRow('lunch')], true).dinner?.source).toBe('last')
    // 點心不算條件，有了也不影響
    expect(dinnerByBest([...both, dayRow('snack')], true)).toBe(true)
    expect(dinnerByBest([...both, dayRow('dinner')], true)).toBe(false)
    expect(dinnerByBest(both, false)).toBe(false)
  })

  it('任一資料還沒到回空物件', () => {
    expect(suggestMeals(null, '2026-11-04', [], true)).toEqual({})
    expect(suggestMeals(rows, '2026-11-04', null, true)).toEqual({})
  })
})

describe('isWeekend', () => {
  it.each([
    ['2026-11-01', true],
    ['2026-10-31', true],
    ['2026-11-02', false],
    ['2026-10-30', false],
  ])('%s → %s', (iso, want) => {
    expect(isWeekend(iso)).toBe(want)
  })
})

describe('macroGap', () => {
  it.each([
    [0, 137, 137],
    [97, 137, 40],
    [136.5, 137, 1],
    [136.6, 137, null],
    [137, 137, null],
    [150, 137, null],
    [100.4, 136.6, 37],
    [NaN, 137, null],
  ])('(%s, %s) → %s', (cur, target, want) => {
    expect(macroGap(cur, target)).toBe(want)
  })
})

/* 第三版：避開重複（spec.md C 節「第三版」AC 1–4）。2026-11-04 是週三，前一天 11-03（週二）。
   食物都是通用名；類型與店家照真實資料的形狀：外食有店家、自己準備的沒有。預期值手算。 */
describe('第三版：避開重複', () => {
  const VIEW = '2026-11-04'
  const food = (food_id: number, name: string, vendor: string | null, category: string | null) => ({
    food_id,
    foods: { name, vendor, category },
  })
  const ROAST_A = food(201, '叉燒飯', '燒臘店甲', '丼飯類')
  const ROAST_B = food(202, '燒臘便當', '燒臘店乙', '丼飯類')
  const CHICKEN = food(203, '雞腿便當', '便當店', '便當')
  const BURGER = food(204, '漢堡套餐', '漢堡店', '速食')
  const NUGGET = food(205, '雞塊', '漢堡店', '速食')
  const TEA = food(206, '無糖綠茶', '飲料店', '飲料')
  const WHEY2 = food(207, '乳清', null, '蛋白質補充')
  const EGG = food(208, '茶葉蛋', null, '配菜')
  const BEEF = food(209, '牛肉麵', '麵店', '麵食')
  const DUMPLING = food(210, '水餃', '麵店', '水餃鍋貼')
  const SOYMILK = food(211, '豆漿', '便利店', '飲料')
  const OMELET = food(212, '蛋餅', '早餐店甲', '早餐店')

  type F = ReturnType<typeof food>
  const n0 = { kcal: 500, protein: 30, fat: 15, carb: 60 }
  /** 某天某餐吃了這幾樣（每樣一列）。 */
  const ate = (date: string, meal: RepeatSourceRow['meal'], fs: F[], n = n0) =>
    fs.map((f, i) => row(date, { meal, ...f, ...n, created_at: `${date}T0${i}:00:00+00:00` }))
  /** 同一組在幾天各吃一次。 */
  const days = (dates: string[], meal: RepeatSourceRow['meal'], fs: F[], n = n0) => dates.flatMap((d) => ate(d, meal, fs, n))
  /** 檢視日的紀錄（listIntake 的形狀）。 */
  const today = (meal: IntakeRow['meal'], f: F, n = n0): IntakeRow => ({
    id: nextId++,
    meal,
    qty: 1,
    ...n,
    name: null,
    mods: [],
    vendor: null,
    category: null,
    food_id: f.food_id,
    foods: { name: f.foods.name, vendor: f.foods.vendor, category: f.foods.category },
  })
  const label = (s: RepeatSuggestion | null | undefined) => s?.items.map((i) => i.label).join('・')

  describe('recentMeals（AC 1）', () => {
    it('類型只收餐點類型、品項只收有店家的、店家只看當天其他餐', () => {
      const dayRows = [today('breakfast', WHEY2), today('lunch', ROAST_A), today('lunch', TEA)]
      const rows = [...ate('2026-11-03', 'dinner', [BEEF, EGG]), ...ate('2026-11-02', 'dinner', [CHICKEN])]
      const r = recentMeals(rows, VIEW, dayRows, 'dinner')
      expect([...r.categories].sort()).toEqual(['丼飯類', '麵食'].sort())
      expect([...r.items].sort()).toEqual([201, 206, 209])
      expect([...r.vendors].sort()).toEqual(['燒臘店甲', '飲料店'].sort())
    })

    it('不含要建議的這一餐本身', () => {
      const r = recentMeals([], VIEW, [today('breakfast', WHEY2), today('lunch', ROAST_A)], 'lunch')
      expect(r).toEqual({ categories: new Set(), items: new Set(), vendors: new Set() })
    })

    it('店家前後空白不算不同家、空白當沒填', () => {
      const spaced = food(220, '雞塊', ' 漢堡店 ', '速食')
      const blank = food(221, '白飯', '  ', '主食')
      const r = recentMeals([], VIEW, [today('lunch', spaced), today('lunch', blank)], 'dinner')
      expect([...r.vendors]).toEqual(['漢堡店'])
      expect([...r.items]).toEqual([220])
    })

    it('通用食物看這一筆記的店家（spec「每一餐記店家」AC 6）', () => {
      const GEN = food(230, '滷雞腿便當', null, '便當')
      const r = recentMeals([], VIEW, [{ ...today('lunch', GEN), vendor: '日光食堂' }], 'dinner')
      expect([...r.vendors]).toEqual(['日光食堂'])
      expect([...r.items]).toEqual([230])
      expect(recentMeals([], VIEW, [today('lunch', GEN)], 'dinner').vendors.size, '對照：沒記店家').toBe(0)
    })

    it('不指食物的紀錄（food_id 空，段 2 乙）：照紀錄自己的類型與店家參與，沒有 id 可比', () => {
      const once: IntakeRow = { ...today('lunch', BEEF), food_id: null, foods: null, name: '牛肉麵', category: '麵食', vendor: '大和麵食館' }
      const r = recentMeals([], VIEW, [once], 'dinner')
      expect([...r.categories]).toEqual(['麵食'])
      expect([...r.vendors]).toEqual(['大和麵食館'])
      expect(r.items.size).toBe(0)
      // 前一天的（回看資料）也照紀錄自己的類型
      const prev: RepeatSourceRow = { ...ate('2026-11-03', 'dinner', [BEEF])[0], food_id: null, foods: null, name: '牛肉麵', category: '麵食' }
      expect([...recentMeals([prev], VIEW, [], 'dinner').categories]).toEqual(['麵食'])
      // 類型重複的那組往後排：前一天吃了麵食，候選先挑沒重複的
      const hist = [...days(['2026-10-28', '2026-10-21'], 'dinner', [BEEF]), ...ate('2026-10-14', 'dinner', [CHICKEN])]
      expect(label(suggestMeals(hist, VIEW, [once], false).dinner)).toBe('雞腿便當')
    })

    it('候選裡通用食物記的店家跟當天別餐同一家：整組拿掉；寫回照搬那一筆的店家', () => {
      const GEN = food(230, '滷雞腿便當', null, '便當')
      const FRIED = food(231, '炸雞', '日光食堂', '速食')
      const at = (v: string | null) => ate('2026-10-30', 'dinner', [GEN]).map((r) => ({ ...r, vendor: v }))
      const lunch = [today('lunch', FRIED)]
      expect(suggestMeals(at('日光食堂'), VIEW, lunch, false).dinner).toBeUndefined()
      const s = suggestMeals(at('楓之味'), VIEW, lunch, false).dinner!
      expect(s.items[0]).toMatchObject({ vendor: '楓之味', intakeVendor: '楓之味' })
      expect(repeatToIntake(s, VIEW)[0].vendor).toBe('楓之味')
    })

    it('食物本身有店家、紀錄記了別家（v2.167：打「全家 茶葉蛋」）：顯示與寫回都照紀錄的；沒記就不帶', () => {
      const s = suggestMeals(ate('2026-10-30', 'dinner', [CHICKEN]).map((r) => ({ ...r, vendor: '全家' })), VIEW, [], false).dinner!
      expect(s.items[0]).toMatchObject({ vendor: '全家', intakeVendor: '全家' })
      expect(repeatToIntake(s, VIEW)[0].vendor).toBe('全家')
      const plain = suggestMeals(ate('2026-10-30', 'dinner', [CHICKEN]), VIEW, [], false).dinner!
      expect(plain.items[0]).toMatchObject({ vendor: '便當店', intakeVendor: null })
      expect(repeatToIntake(plain, VIEW)[0]).not.toHaveProperty('vendor')
    })
  })

  describe('常吃／上次（AC 1、3）', () => {
    it('中午燒臘：最常吃的燒臘便當跟午餐同類型，改出下一個沒重複的雞腿便當', () => {
      const rows = [...days(['2026-10-28', '2026-10-27', '2026-10-26'], 'dinner', [ROAST_B]), ...days(['2026-10-30', '2026-10-29'], 'dinner', [CHICKEN])]
      expect(label(suggestRepeat(rows, VIEW, 'dinner')), '對照：沒有避開時是燒臘便當').toBe('燒臘便當')
      const s = suggestMeals(rows, VIEW, [today('lunch', ROAST_A)], false).dinner!
      expect(s).toMatchObject({ source: 'frequent', sourceDate: '2026-10-30' })
      expect(label(s)).toBe('雞腿便當')
    })

    it('沒重複的組都沒出現 2 次：最近一個沒重複的同類日，標「上次」', () => {
      const rows = [...days(['2026-10-28', '2026-10-27'], 'dinner', [ROAST_B]), ...ate('2026-10-26', 'dinner', [CHICKEN]), ...ate('2026-10-22', 'dinner', [BEEF])]
      const s = suggestMeals(rows, VIEW, [today('lunch', ROAST_A)], false).dinner!
      expect(s).toMatchObject({ source: 'last', sourceDate: '2026-10-26' })
    })

    it('全部都重複：照第二版（允許重複），不會整格空白', () => {
      const rows = [...days(['2026-10-28', '2026-10-27'], 'dinner', [ROAST_B]), ...ate('2026-10-29', 'dinner', [food(213, '燒肉飯', '燒臘店乙', '丼飯類')])]
      const s = suggestMeals(rows, VIEW, [today('lunch', ROAST_A)], false).dinner!
      expect(s).toMatchObject({ source: 'frequent', sourceDate: '2026-10-28' })
      expect(label(s)).toBe('燒臘便當')
    })

    it('當天其他餐出現過的店家：整組拿掉（含混著別家的那組）', () => {
      const rows = [
        ...days(['2026-10-28', '2026-10-27', '2026-10-26'], 'dinner', [NUGGET]),
        ...days(['2026-10-23', '2026-10-22'], 'dinner', [CHICKEN, NUGGET]),
        ...ate('2026-10-30', 'dinner', [BEEF]),
      ]
      const s = suggestMeals(rows, VIEW, [today('lunch', BURGER)], false).dinner!
      expect(s).toMatchObject({ source: 'last', sourceDate: '2026-10-30' })
      expect(label(s)).toBe('牛肉麵')
    })

    it('拿掉同店家後沒有候選：不出建議', () => {
      const rows = days(['2026-10-28', '2026-10-27'], 'dinner', [NUGGET])
      expect(suggestMeals(rows, VIEW, [today('lunch', BURGER)], false).dinner).toBeUndefined()
    })

    it('前一天同店同品項算重複、同店不同品項（不同類型）可以', () => {
      const rows = [
        ...ate('2026-11-03', 'dinner', [BEEF]),
        ...days(['2026-10-28', '2026-10-27', '2026-10-26'], 'dinner', [BEEF]),
        ...days(['2026-10-30', '2026-10-29'], 'dinner', [DUMPLING]),
      ]
      const s = suggestMeals(rows, VIEW, [], false).dinner!
      expect(label(s)).toBe('水餃')
      expect(s.source).toBe('frequent')
    })

    it('搭配類不算類型重複：前一天喝過別家的飲料，含飲料的那組照樣是常吃', () => {
      const rows = [
        ...ate('2026-11-03', 'lunch', [SOYMILK]),
        ...days(['2026-10-28', '2026-10-27', '2026-10-26'], 'dinner', [CHICKEN, TEA]),
        ...days(['2026-10-30', '2026-10-29'], 'dinner', [BEEF]),
      ]
      expect(label(suggestMeals(rows, VIEW, [], false).dinner!)).toBe('雞腿便當・無糖綠茶')
    })

    it('沒填店家的品項同 food_id 不算重複', () => {
      const rows = [
        ...ate('2026-11-03', 'dinner', [WHEY2, EGG]),
        ...days(['2026-10-28', '2026-10-27', '2026-10-26'], 'dinner', [WHEY2, EGG]),
        ...days(['2026-10-30', '2026-10-29'], 'dinner', [CHICKEN]),
      ]
      expect(label(suggestMeals(rows, VIEW, [], false).dinner!)).toBe('乳清・茶葉蛋')
    })

    it('還沒分類（null）的食物不參與類型判斷', () => {
      const plain = food(214, '某便當', '某店', null)
      const rows = [
        ...ate('2026-11-03', 'dinner', [food(215, '另一個便當', '另一家', null)]),
        ...days(['2026-10-28', '2026-10-27'], 'dinner', [plain]),
        ...ate('2026-10-30', 'dinner', [CHICKEN]),
      ]
      expect(label(suggestMeals(rows, VIEW, [], false).dinner!)).toBe('某便當')
    })

    it('早餐與點心不套用：同類型、同店家照樣建議', () => {
      const rows = [
        ...ate('2026-11-03', 'breakfast', [OMELET]),
        ...days(['2026-10-28', '2026-10-27'], 'breakfast', [OMELET]),
        ...days(['2026-10-28', '2026-10-27'], 'snack', [NUGGET]),
      ]
      const byMeal = suggestMeals(rows, VIEW, [today('lunch', BURGER)], false)
      expect(label(byMeal.breakfast!)).toBe('蛋餅')
      expect(label(byMeal.snack!)).toBe('雞塊')
    })

    it('午餐也套用：早餐吃了漢堡店，午餐的漢堡店組拿掉', () => {
      const rows = [...days(['2026-10-28', '2026-10-27'], 'lunch', [NUGGET]), ...ate('2026-10-29', 'lunch', [CHICKEN])]
      expect(label(suggestMeals(rows, VIEW, [today('breakfast', BURGER)], false).lunch!)).toBe('雞腿便當')
    })

    it('明天（AC 4）：前一天就是今天，今天的紀錄在回看資料裡', () => {
      const TOMORROW = '2026-11-05'
      const rows = [
        ...ate('2026-11-04', 'lunch', [ROAST_A]),
        ...days(['2026-10-28', '2026-10-27', '2026-10-26'], 'dinner', [ROAST_B]),
        ...days(['2026-10-30', '2026-10-29'], 'dinner', [CHICKEN]),
      ]
      expect(label(suggestMeals(rows, TOMORROW, [], false).dinner!)).toBe('雞腿便當')
      // 對照：今天那筆拿掉就回到燒臘便當
      expect(label(suggestMeals(rows.slice(1), TOMORROW, [], false).dinner!)).toBe('燒臘便當')
    })
  })
})

describe('suggestOver：品名後面的「超 N」（v2.197）', () => {
  it('已吃＋建議−目標，取整後大於 0 才算', () => {
    expect(suggestOver(1430, { kcal: 420 }, 1850)).toBe(0)
    expect(suggestOver(1430, { kcal: 420.4 }, 1850)).toBe(0)
    expect(suggestOver(1431, { kcal: 420 }, 1850)).toBe(1)
    expect(suggestOver(0, { kcal: 475 }, 1850)).toBe(0)
  })
  it('今天已經吃超：整組都算超', () => {
    expect(suggestOver(2000, { kcal: 420 }, 1850)).toBe(570)
  })
})
