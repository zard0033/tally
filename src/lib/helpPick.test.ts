/* 幫我想（spec「記一筆重做：兩個情境」情境二，第二段）：三組的排序、理由、這週的額度。 */
import { describe, expect, it } from 'vitest'
import type { Food } from './api'
import type { IntakeRow } from './api'
import {
  avoidOtherMealShops,
  bestNeed,
  comboLabel,
  helpCandidates,
  mealCombos,
  mealProteinTarget,
  nextPick,
  NO_CHOICE,
  otherMealAnchors,
  pageOf,
  rankBest,
  rankTreat,
  rankVariety,
  resolvePicks,
  sameVendorOnly,
  turnTo,
  weekExtra,
  weekSlack,
  withoutFoods,
  type Combo,
} from './helpPick'
import type { LogRecord } from './logFind'
import type { WeekDay } from './weekBudget'

const food = (id: number, name: string, kcal: number, protein: number): Food => ({
  id, name, vendor: null, kcal, protein, fat: 1, carb: 2, category: '便當', aliases: [], category_manual: false, verified: true,
})
const ALL = [food(1, '雞胸餐盒', 400, 40), food(2, '茶葉蛋', 70, 7), food(3, '炸雞排', 900, 30), food(4, '珍奶', 500, 3), food(5, '牛肉麵', 700, 35)]
const foodOf = (id: number) => ALL.find((f) => f.id === id)
const rec = (eaten_on: string, meal: string, food_id: number | null, qty = 1): LogRecord => ({ eaten_on, meal, food_id, qty, mods: [], name: null, vendor: null })

/** 直接造一組（排序的測試不需要走 mealCombos）。 */
const combo = (key: string, kcal: number, protein: number, count = 1, date = '2026-11-20'): Combo => ({ key, date, count, rows: [], kcal, protein, fat: 0, carb: 0 })

describe('吃過的整餐', () => {
  // 由新到舊（listRecentIntake 的順序）
  const records = [
    rec('2026-11-29', 'dinner', 2),
    rec('2026-11-29', 'dinner', 1),
    rec('2026-11-29', 'lunch', 5),
    rec('2026-11-27', 'dinner', 2, 2),
    rec('2026-11-27', 'dinner', 1),
    rec('2026-11-20', 'dinner', 3),
    rec('2026-11-20', 'dinner', 99), // 食物不在食品庫（刪了）：略過那一樣
    rec('2026-11-20', 'dinner', null), // 不指食物的紀錄（段 2 乙）：略過那一樣
    rec('2026-11-18', 'dinner', null), // 整天都不指食物：不算那天
    rec('2026-11-30', 'dinner', 4), // 檢視日當天：不算
  ]
  it('一天這一餐一組；同一組（food_id 集合）只留最近那次的品項與份量，數幾次；新的在前；檢視日不算', () => {
    const cs = mealCombos(records, 'dinner', '2026-11-30', foodOf)
    expect(cs.map((c) => [c.key, c.date, c.count])).toEqual([
      ['1,2', '2026-11-29', 2],
      ['3', '2026-11-20', 1],
    ])
    // 最近那次：雞胸餐盒＋茶葉蛋 1 顆，照當天記的順序
    expect(cs[0].rows.map((r) => [r.food.id, r.qty])).toEqual([[1, 1], [2, 1]])
    expect(cs[0].kcal).toBe(470)
    expect(comboLabel(cs[0])).toBe('雞胸餐盒、茶葉蛋')
  })
  it('份量乘進去；名字寫「×N」', () => {
    const cs = mealCombos([rec('2026-11-27', 'dinner', 1), rec('2026-11-27', 'dinner', 2, 2)].reverse(), 'dinner', '2026-11-30', foodOf)
    expect(cs[0].kcal).toBe(540)
    expect(comboLabel(cs[0])).toBe('雞胸餐盒、茶葉蛋 ×2')
  })
  it('同一天記了兩次的同一樣：併成一列、份量相加（不會變成「茶葉蛋、茶葉蛋」）', () => {
    const cs = mealCombos([rec('2026-11-27', 'dinner', 2), rec('2026-11-27', 'dinner', 1), rec('2026-11-27', 'dinner', 2)], 'dinner', '2026-11-30', foodOf)
    expect(cs[0].rows.map((r) => [r.food.id, r.qty])).toEqual([[2, 2], [1, 1]])
    expect(comboLabel(cs[0])).toBe('茶葉蛋 ×2、雞胸餐盒')
    expect(cs[0].kcal).toBe(540)
  })
  it('拿掉這一餐已經有的食物：數字照剩下的重算；全部都有的組拿掉', () => {
    const cs = mealCombos(records, 'dinner', '2026-11-30', foodOf)
    const left = withoutFoods(cs, new Set([1]))
    expect(left.map((c) => [c.key, c.kcal, c.protein])).toEqual([['1,2', 70, 7], ['3', 900, 30]])
    expect(comboLabel(left[0])).toBe('茶葉蛋')
    expect(withoutFoods(cs, new Set([1, 2, 3]))).toEqual([])
  })
  it('整組的食物都不在食品庫：那天不算', () => {
    expect(mealCombos([rec('2026-11-20', 'dinner', 99)], 'dinner', '2026-11-30', foodOf)).toEqual([])
  })
})

describe('這一餐已經有正餐時只推同一家（v2.173）', () => {
  const shop = (id: number, name: string, vendor: string | null, category: string | null): Food => ({ ...food(id, name, 500, 30), vendor, category })
  const LIB = [
    shop(10, '雞胸餐盒', '壯壯', '健康餐盒'),
    shop(11, '牛肉餐盒', '壯壯', '健康餐盒'),
    shop(12, '咖哩飯', '咖哩店', '丼飯類'),
    shop(13, '豆漿', '全家', '飲料'),
    shop(14, '白飯', null, '主食'),
    shop(15, '滷肉飯', null, '便當'),
    shop(16, '茶葉蛋', '7-11', null),
  ]
  const of = (id: number) => LIB.find((f) => f.id === id)
  const day = (d: string, ...ids: number[]) => ids.map((id) => rec(d, 'dinner', id))
  // 由新到舊：①壯壯牛肉餐盒＋全家豆漿 ②咖哩店咖哩飯＋全家豆漿 ③沒寫店家的滷肉飯＋白飯 ④只有搭配類 ⑤壯壯牛肉餐盒、但這一筆記成別家
  const records = [
    ...day('2026-11-29', 13, 11),
    ...day('2026-11-28', 13, 12),
    ...day('2026-11-27', 14, 15),
    ...day('2026-11-26', 16, 13),
    { ...rec('2026-11-25', 'dinner', 11), vendor: '健身餐' },
  ]
  const cs = withoutFoods(mealCombos(records, 'dinner', '2026-11-30', of), new Set([10]))
  const keys = (x: readonly Combo[]) => x.map((c) => c.key)
  it('已有壯壯的雞胸餐盒：別家正餐那組整組不推，同一家、沒寫店家的正餐、只有搭配類的照推', () => {
    expect(keys(cs)).toEqual(['11,13', '12,13', '14,15', '13,16', '11'])
    expect(keys(sameVendorOnly(cs, [{ category: '健康餐盒', vendor: '壯壯' }]))).toEqual(['11,13', '14,15', '13,16'])
  })
  it('紀錄記的店家優先於食物本身的；店名前後空白不算不同家', () => {
    expect(keys(sameVendorOnly(cs, [{ category: '健康餐盒', vendor: ' 健身餐 ' }]))).toEqual(['14,15', '13,16', '11'])
    expect(keys(sameVendorOnly(cs, [{ category: '丼飯類', vendor: '咖哩店' }]))).toEqual(['12,13', '14,15', '13,16'])
  })
  it('這一餐只有搭配類、正餐沒寫店家、或還是空的：不限', () => {
    expect(keys(sameVendorOnly(cs, [{ category: '飲料', vendor: '全家' }]))).toEqual(keys(cs))
    expect(keys(sameVendorOnly(cs, [{ category: '便當', vendor: null }]))).toEqual(keys(cs))
    expect(keys(sameVendorOnly(cs, [{ category: null, vendor: '壯壯' }]))).toEqual(keys(cs))
    expect(keys(sameVendorOnly(cs, []))).toEqual(keys(cs))
  })
  it('兩家正餐都已經在這一餐：兩家都算同一家；過濾完沒候選就是空的，不退回別家', () => {
    expect(keys(sameVendorOnly(cs, [{ category: '健康餐盒', vendor: '壯壯' }, { category: '丼飯類', vendor: '咖哩店' }]))).toEqual(['11,13', '12,13', '14,15', '13,16'])
    const onlyOther = mealCombos(day('2026-11-28', 13, 12), 'dinner', '2026-11-30', of)
    expect(sameVendorOnly(onlyOther, [{ category: '健康餐盒', vendor: '壯壯' }])).toEqual([])
  })
})

describe('避開當天別餐吃過的店（使用者 2026-12-01）', () => {
  const shop = (id: number, name: string, vendor: string | null, category: string | null): Food => ({ ...food(id, name, 500, 30), vendor, category })
  const LIB = [
    shop(20, '燒臘便當', '燒臘店', '便當'),
    shop(21, '雞腿便當', '便當店', '便當'),
    shop(22, '凍檸茶', '燒臘店', '飲料'),
    shop(23, '滷肉飯', null, '便當'),
    shop(24, '叉燒飯', '燒臘店', '丼飯類'),
  ]
  const of = (id: number) => LIB.find((f) => f.id === id)
  const day = (d: string, ...ids: number[]) => ids.map((id) => rec(d, 'dinner', id))
  // 由新到舊：①燒臘便當 ②雞腿便當＋燒臘店的凍檸茶 ③沒寫店家的滷肉飯 ④叉燒飯（食物是燒臘店的）、但這一筆記成別家
  const cs = mealCombos(
    [...day('2026-11-29', 20), ...day('2026-11-28', 22, 21), ...day('2026-11-27', 23), { ...rec('2026-11-26', 'dinner', 24), vendor: '另一家燒臘' }],
    'dinner',
    '2026-11-30',
    of,
  )
  const keys = (x: readonly Combo[]) => x.map((c) => c.key)
  const lunch = [{ category: '丼飯類', vendor: '燒臘店' }]
  it('午餐吃了燒臘店：晚餐燒臘店的正餐那組不推；燒臘店的飲料照推；沒寫店家的、記成別家的照推', () => {
    expect(keys(cs)).toEqual(['20', '21,22', '23', '24'])
    expect(keys(avoidOtherMealShops(cs, lunch, []))).toEqual(['21,22', '23', '24'])
  })
  it('別餐只有搭配類、或別餐的正餐沒寫店家：不擋；店名前後空白不算不同家', () => {
    expect(keys(avoidOtherMealShops(cs, [{ category: '飲料', vendor: '燒臘店' }], []))).toEqual(keys(cs))
    expect(keys(avoidOtherMealShops(cs, [{ category: '丼飯類', vendor: null }], []))).toEqual(keys(cs))
    expect(keys(avoidOtherMealShops(cs, [{ category: '丼飯類', vendor: ' 燒臘店 ' }], []))).toEqual(['21,22', '23', '24'])
  })
  it('這一餐已經有餐點類（不管有沒有店家）：不套，交給只推同一家；只有搭配類時照套', () => {
    expect(keys(avoidOtherMealShops(cs, lunch, [{ category: '便當', vendor: null }]))).toEqual(keys(cs))
    expect(keys(avoidOtherMealShops(cs, lunch, [{ category: '飲料', vendor: '全家' }]))).toEqual(['21,22', '23', '24'])
  })
  it('套完沒候選就是空的，不退回同店', () => {
    expect(avoidOtherMealShops(mealCombos(day('2026-11-29', 20), 'dinner', '2026-11-30', of), lunch, [])).toEqual([])
  })
  it('當天別餐：不含這一餐本身，店家照紀錄記的優先', () => {
    const r = (meal: IntakeRow['meal'], vendor: string | null, foodVendor: string | null, category: string | null): IntakeRow => ({
      id: 1, meal, qty: 1, kcal: 1, protein: 1, fat: 1, carb: 1, name: null, mods: [], vendor, category: null, food_id: 1, foods: { name: 'x', vendor: foodVendor, category },
    })
    expect(otherMealAnchors([r('lunch', null, '燒臘店', '丼飯類'), r('breakfast', '7-11', null, '早餐店'), r('dinner', null, '便當店', '便當')], 'dinner')).toEqual([
      { category: '丼飯類', vendor: '燒臘店' },
      { category: '早餐店', vendor: '7-11' },
    ])
    // 不指食物的紀錄（food_id 空，段 2 乙）：類型照紀錄自己的
    const once: IntakeRow = { ...r('lunch', '大華便當專賣', null, null), food_id: null, foods: null, name: '雞腿便當', category: '便當' }
    expect(otherMealAnchors([once], 'dinner')).toEqual([{ category: '便當', vendor: '大華便當專賣' }])
  })
  it('候選的順序：拿掉這一餐有的 → 只推同一家 → 避開當天別餐的店，每一步的結果都留著', () => {
    const c = helpCandidates(cs, new Set([23]), [{ category: '飲料', vendor: null }], lunch)
    expect(keys(c.notInMeal)).toEqual(['20', '21,22', '24'])
    expect(keys(c.sameShop)).toEqual(keys(c.notInMeal))
    expect(keys(c.combos)).toEqual(['21,22', '24'])
  })
})

describe('最剛好的兩個門檻（記一筆與今日頁共用）', () => {
  it('room＝目標 − 已吃 − 這一餐已經加的（取整）；protein＝這一餐的目標 − 這一餐已經加的', () => {
    // 目標 1850／120、已吃 1200.4／80、這一餐加了 380／40、70 kg（28～38.5）：還差 40 → 38.5，減掉 40
    expect(bestNeed({ kcal: 1850, protein: 120 }, { kcal: 1200.4, protein: 80 }, { kcal: 380, protein: 40 }, 70)).toEqual({ room: 270, protein: -1.5 })
    expect(bestNeed({ kcal: 1850, protein: 120.4 }, { kcal: 1200, protein: 80 }, { kcal: 0, protein: 0 }, null)).toEqual({ room: 650, protein: 40 })
  })
})

describe('這一餐的蛋白質目標', () => {
  it('今天還差的，夾在 0.4～0.55 g/kg（70 kg＝28～38.5 g）', () => {
    expect(mealProteinTarget(30, 70)).toBe(30)
    expect(mealProteinTarget(10, 70)).toBeCloseTo(28)
    expect(mealProteinTarget(80, 70)).toBeCloseTo(38.5)
  })
  it('體重不知道就照還差的，不小於 0', () => {
    expect(mealProteinTarget(30, null)).toBe(30)
    expect(mealProteinTarget(-5, null)).toBe(0)
  })
})

describe('最剛好', () => {
  it('① 蛋白質達標＋熱量不超的裡挑熱量最接近剩下的（不是挑最少的）', () => {
    const r = rankBest([combo('a', 300, 35), combo('b', 650, 40), combo('c', 800, 50)], 700, 30)
    expect(r[0].combo.key).toBe('b')
    expect(r[0].reason).toBe('蛋白質夠，吃完還剩 50 卡')
    expect(r[0].good).toBe(true)
    expect(r[1].combo.key).toBe('a')
  })
  it('② 都做不到：先保蛋白質（超最少的在前），再來才是蛋白質不夠的', () => {
    const r = rankBest([combo('low', 500, 10), combo('big', 1200, 60), combo('mid', 900, 40)], 700, 30)
    expect(r.map((p) => p.combo.key)).toEqual(['mid', 'big', 'low'])
    expect(r[0].reason).toBe('超 200 卡')
    expect(r[2].reason).toBe('蛋白質差 20 g')
  })
  it('③ 蛋白質不夠的裡：先保蛋白質（差得少的在前），再看熱量超多少；兩個都差時兩個都寫', () => {
    const r = rankBest([combo('x', 900, 10), combo('y', 600, 20), combo('z', 600, 5), combo('w', 800, 20)], 700, 30)
    expect(r.map((p) => p.combo.key)).toEqual(['y', 'w', 'x', 'z'])
    expect(r[2].reason).toBe('超 200 卡、蛋白質差 20 g')
  })
  it('④ 永遠不空：今天已經吃超過（剩的是負的）也照樣排出一組', () => {
    const r = rankBest([combo('a', 400, 40)], -100, 30)
    expect(r).toHaveLength(1)
    expect(r[0].reason).toBe('超 500 卡')
  })
  it('同分：吃過次數多的在前、再來是最近的', () => {
    const r = rankBest([combo('old', 500, 40, 1, '2026-11-01'), combo('often', 500, 40, 3, '2026-11-02'), combo('new', 500, 40, 1, '2026-11-10')], 700, 30)
    expect(r.map((p) => p.combo.key)).toEqual(['often', 'new', 'old'])
  })
})

describe('換換口味', () => {
  it('吃過 ≥ 2 次、≥ 14 天沒吃，照多久沒吃排；超過今天剩的照列、寫「超 N 卡」', () => {
    const r = rankVariety(
      [combo('recent', 500, 30, 5, '2026-11-25'), combo('once', 500, 30, 1, '2026-10-01'), combo('a', 500, 30, 2, '2026-11-10'), combo('b', 900, 30, 3, '2026-10-20')],
      '2026-11-30',
      700,
    )
    expect(r.map((p) => p.combo.key)).toEqual(['b', 'a'])
    expect(r[0].reason).toBe('5 週沒吃、超 200 卡')
    expect(r[1].reason).toBe('2 週沒吃')
  })
  it('剛好 14 天算，13 天不算', () => {
    expect(rankVariety([combo('a', 1, 1, 2, '2026-11-16')], '2026-11-30', 700)).toHaveLength(1)
    expect(rankVariety([combo('a', 1, 1, 2, '2026-11-17')], '2026-11-30', 700)).toHaveLength(0)
  })
})

describe('開心一下', () => {
  it('吃過 ≥ 2 次、超過今天剩的，照次數排；這週蓋得過＝「這週吃得下 ✓」', () => {
    const r = rankTreat([combo('fit', 600, 30, 5), combo('once', 1200, 30, 1), combo('two', 1100, 30, 2), combo('many', 1000, 30, 4)], 700, { slack: 500, daysAfter: 3 })
    expect(r.map((p) => p.combo.key)).toEqual(['many', 'two'])
    expect(r[0].reason).toBe('這週吃得下 ✓')
    expect(r[0].good).toBe(true)
  })
  it('蓋不過＝之後 N 天每天少吃 M 卡（取整到 10 往上）', () => {
    // 超 900，這週多出 500，剩 400 攤 3 天＝133.3 → 140
    const r = rankTreat([combo('x', 1600, 30, 2)], 700, { slack: 500, daysAfter: 3 })
    expect(r[0].reason).toBe('之後 3 天每天少吃 140 卡')
    expect(r[0].good).toBe(false)
  })
  it('週日（之後沒有日子）寫「這週會多 M 卡」', () => {
    expect(rankTreat([combo('x', 1600, 30, 2)], 700, { slack: 500, daysAfter: 0 })[0].reason).toBe('這週會多 400 卡')
  })
  it('前幾天吃多了（slack 是負的）：超出的要加上去', () => {
    expect(rankTreat([combo('x', 800, 30, 2)], 700, { slack: -200, daysAfter: 2 })[0].reason).toBe('之後 2 天每天少吃 150 卡')
  })
  it('不是看今天（沒有這週的帳）：只寫「超 N 卡」', () => {
    expect(rankTreat([combo('x', 1000, 30, 2)], 700, null)[0].reason).toBe('超 300 卡')
  })
})

describe('這週的額度', () => {
  const day = (date: string, kind: WeekDay['kind'], counted: number, prelogged = false): WeekDay => ({ date, kind, eaten: counted, counted, unlogged: false, prelogged, plan: null })
  const days = [
    day('2026-11-23', 'past', 1500),
    day('2026-11-24', 'past', 2100),
    day('2026-11-25', 'today', 1800),
    day('2026-11-26', 'future', 1600, true),
    day('2026-11-27', 'future', 0),
  ]
  it('今天以外、已經算進總帳的日子每天「目標 − 計入的」加總；打平的日子不算', () => {
    // 目標 1800：+300 −300 （今天不算）+200 （打平那天不算）
    expect(weekSlack(days, '2026-11-25', 1800)).toBe(200)
  })
  it('工具列下那一行：這週多出來的，今天已經超過目標的先扣掉', () => {
    expect(weekExtra({ slack: 500, daysAfter: 3 }, 200)).toBe(500)
    expect(weekExtra({ slack: 500, daysAfter: 3 }, -150)).toBe(350)
  })
})

describe('三組不重複、翻頁', () => {
  const p = (key: string) => ({ combo: combo(key, 1, 1), reason: '', good: false })
  it('後面的組跳過前面已經顯示的；沒有能顯示的是 null', () => {
    const first = resolvePicks({ best: [p('a'), p('b')], variety: [p('a'), p('c')], treat: [p('a'), p('c')] })
    expect(first).toEqual({ best: 0, variety: 1, treat: null })
  })
  it('候選少的組先挑：小火鍋同時是換換口味與開心一下唯一的候選時，給開心一下，換換口味改推滷味（使用者 2026-11-30 晚餐只看到兩張）', () => {
    const lists = { best: [p('box'), p('home'), p('pot'), p('braise')], variety: [p('pot'), p('braise')], treat: [p('pot')] }
    const at = resolvePicks(lists)
    expect([lists.best[at.best as number].combo.key, lists.variety[at.variety as number].combo.key, lists.treat[at.treat as number].combo.key]).toEqual(['box', 'braise', 'pot'])
  })
  it('最剛好永遠先挑：開心一下的候選再少，也不搶最剛好的第一名', () => {
    const lists = { best: [p('a'), p('b'), p('c'), p('d')], variety: [p('c'), p('e'), p('f')], treat: [p('a'), p('b')] }
    expect(resolvePicks(lists)).toEqual({ best: 0, variety: 0, treat: 1 })
  })
  it('比的是最剛好挑完之後還剩幾個：最剛好拿走的也是開心一下的候選時，開心一下先挑（review）', () => {
    const lists = { best: [p('x'), p('w')], variety: [p('y'), p('z')], treat: [p('x'), p('y')] }
    const at = resolvePicks(lists)
    expect([lists.treat[at.treat as number].combo.key, lists.variety[at.variety as number].combo.key]).toEqual(['y', 'z'])
  })
  it('記的是選中的那一組：清單重排、變短也照舊找得到；不見了或被前面的組佔走就退回預設', () => {
    const lists = { best: [p('a'), p('b'), p('c')], variety: [p('d')], treat: [p('e'), p('f')] }
    const chosen = { ...NO_CHOICE, best: 'c', treat: 'f' }
    expect(resolvePicks(lists, chosen)).toEqual({ best: 2, variety: 0, treat: 1 })
    // 重排：c 換到第一個、f 不見了（例如今天的紀錄重新載入、剩的熱量變了）
    expect(resolvePicks({ best: [p('c'), p('a')], variety: [p('d')], treat: [p('e')] }, chosen)).toEqual({ best: 0, variety: 0, treat: 0 })
    // 選的被前面的組顯示著：換成第一個沒被佔的
    expect(resolvePicks({ best: [p('a')], variety: [p('a'), p('d')], treat: [] }, { ...NO_CHOICE, variety: 'a' })).toEqual({ best: 0, variety: 1, treat: null })
  })
  it('翻頁：往後、往前都跳過別組正在顯示的；不繞回，到頭／到底留在原地', () => {
    const list = [p('a'), p('b'), p('c'), p('d')]
    expect(nextPick(list, 0, new Set(['b']))).toBe(2)
    expect(nextPick(list, 2, new Set(['b']), -1)).toBe(0)
    expect(nextPick(list, 3, new Set())).toBe(3)
    expect(nextPick(list, 0, new Set(), -1)).toBe(0)
    // 後面（前面）剩下的都被別組顯示著：也是到底（到頭）
    expect(nextPick(list, 1, new Set(['c', 'd']))).toBe(1)
    expect(nextPick(list, 2, new Set(['a', 'b']), -1)).toBe(2)
    expect(nextPick([p('a'), p('b')], 0, new Set(['b']))).toBe(0)
  })
  it('翻一張卡：別張卡正在看的不被換掉（只記這張的話，誰先挑會跟著剩幾個變）', () => {
    // 最剛好在 a 時：換換口味剩 pot、e，開心一下剩 pot、b，一樣多照畫面順序 ⇒ 換換口味 pot、開心一下 b
    const lists = { best: [p('a'), p('x')], variety: [p('pot'), p('a'), p('e')], treat: [p('pot'), p('b')] }
    const at = resolvePicks(lists)
    const keys = (r: ReturnType<typeof resolvePicks>) => (['best', 'variety', 'treat'] as const).map((g) => lists[g][r[g] as number].combo.key)
    expect(keys(at)).toEqual(['a', 'pot', 'b'])
    // 最剛好翻到 x：a 讓出來，換換口味剩三個、開心一下兩個；只記最剛好的話開心一下會先挑走 pot
    expect(keys(resolvePicks(lists, { ...NO_CHOICE, best: 'x' }))).toEqual(['x', 'a', 'pot'])
    expect(keys(resolvePicks(lists, turnTo(lists, at, 'best', 'x')))).toEqual(['x', 'pot', 'b'])
  })
  it('第 n 個／共 N 個：只算翻得到的，別組正在顯示的不算進 N、不佔號', () => {
    const list = [p('a'), p('b'), p('c'), p('d'), p('e')]
    expect(pageOf(list, 0, new Set())).toEqual({ n: 1, total: 5 })
    expect(pageOf(list, 2, new Set(['b']))).toEqual({ n: 2, total: 4 })
    expect(pageOf(list, 4, new Set(['b', 'd']))).toEqual({ n: 3, total: 3 })
  })
})
