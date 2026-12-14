import { describe, expect, it } from 'vitest'
import {
  cardModGroups,
  customCtxOf,
  factorFromKcal,
  groupNameProblem,
  groupsForFood,
  namesCtxOf,
  optionLabelProblem,
  overridesSame,
  sameNameGroup,
  scopeChoices,
  scopeLine,
  withCustomMods,
  type ModGroupRow,
  type ModLib,
  type ModOptionRow,
} from './customMods'
import {
  addBlocked,
  addPick,
  applyMods,
  calcLineOf,
  customTokens,
  hasUnknownMods,
  invertMods,
  MAX_MODS,
  modsFull,
  normalizeMods,
  oneGroupCells,
  pickLimit,
  picksOf,
  suffixOf,
  summaryOf,
  toggleMod,
  type CustomCtx,
  type Macros,
} from './portionMods'

const group = (id: number, p: Partial<ModGroupRow>): ModGroupRow => ({
  id,
  name: '組',
  choose: 'many',
  base_label: null,
  scope: 'category',
  food_id: null,
  scope_value: '速食',
  deleted_at: null,
  created_at: `2026-12-0${id % 10}T00:00:00Z`,
  ...p,
})
const opt = (id: number, group_id: number, label: string, p: Partial<ModOptionRow>): ModOptionRow => ({
  id,
  group_id,
  label,
  factor: null,
  kcal: null,
  protein: null,
  fat: null,
  carb: null,
  verified: false,
  sort: 0,
  deleted_at: null,
  created_at: '2026-12-01T00:00:00Z',
  ...p,
})

const DEL = '2026-12-10T00:00:00Z'
const lib: ModLib = {
  groups: [
    group(1, { name: '大小', choose: 'one', base_label: '中', scope: 'food', food_id: 10, scope_value: null }),
    group(2, { name: '加料', scope: 'store_kind', scope_value: '速食店' }),
    group(3, { name: '大小', choose: 'one', base_label: '中' }),
    group(4, { name: '辣度', deleted_at: DEL }),
    group(5, { name: '空組' }),
    group(6, { name: '自己加的料', choose: 'stack', scope: 'pick', scope_value: null }),
    group(7, { name: '加料', created_at: '2026-12-05T00:00:00Z' }),
    group(8, { name: '醬', created_at: '2026-12-04T00:00:00Z' }),
    group(9, { name: '醬', created_at: '2026-12-06T00:00:00Z' }),
  ],
  options: [
    opt(11, 1, '大', { factor: 1.4515, sort: 0 }),
    opt(12, 1, '小', { factor: 0.7, sort: 1 }),
    opt(13, 1, '特大', { factor: 2, sort: 2, deleted_at: DEL }),
    opt(21, 2, '起司', { kcal: 50, protein: 2, fat: 4, carb: 1 }),
    opt(31, 3, '大', { factor: 1.3 }),
    opt(41, 4, '小辣', { kcal: 0 }),
    opt(51, 5, '沒了', { kcal: 5, deleted_at: DEL }),
    opt(61, 6, '貢丸', { kcal: 60, protein: 4, fat: 4, carb: 2 }),
    opt(62, 6, '魚丸', { kcal: 40, deleted_at: DEL }),
    opt(71, 7, '洋蔥', { kcal: 20 }),
    opt(81, 8, '番茄醬', { kcal: 10 }),
    opt(91, 9, '芥末', { kcal: 15 }),
  ],
}

const KIND: Record<string, string> = { 麥當勞: '速食店', 肯德基: '速食店', 摩斯: '速食店' }
const kindOf = (v: string) => KIND[v] ?? null

const fries = { id: 10, name: '薯條', category: '速食', vendor: '麥當勞' }
const kfcFries = { id: 11, name: '薯條', category: '速食', vendor: '肯德基' }
const looseFries = { id: 12, name: '薯條', category: '速食', vendor: null }
const thighBento = { id: 13, name: '滷雞腿便當', category: '便當', vendor: '池上' }
const onion = { id: 14, name: '洋蔥圈', category: '速食', vendor: '摩斯' }
const friesM: Macros = { kcal: 330, protein: 4, fat: 16, carb: 42 }

const ids = (f: typeof fries | typeof looseFries | typeof thighBento) => groupsForFood(f, lib, kindOf).map((g) => g.id)

describe('groupsForFood：套到哪', () => {
  it('只有這一樣看 id；這種店的東西看食物自己掛的店的店類；這個類型的看類型', () => {
    expect(ids(fries)).toEqual([1, 2, 9])
    // 肯德基薯條沒有「只有麥當勞薯條」那組大小：換成類型那組
    expect(ids(kfcFries)).toEqual([2, 3, 9])
  })

  it('不分店的東西不套「這種店的東西」；店家讀不到（kindOf＝null）也不套', () => {
    expect(ids(looseFries)).toEqual([3, 7, 9])
    expect(groupsForFood(fries, lib, null).map((g) => g.id)).toEqual([1, 7, 9])
  })

  it('同名只留最貼近的：只有這一樣＞這種店＞這個類型，同一層取新加的', () => {
    const names = (f: typeof fries) => groupsForFood(f, lib, kindOf).map((g) => `${g.name}:${g.scope}`)
    expect(names(fries)).toEqual(['大小:food', '加料:store_kind', '醬:category'])
    expect(groupsForFood(fries, lib, kindOf).find((g) => g.name === '醬')?.id).toBe(9)
  })

  it('刪掉的組、沒有還在的選項的組、料單都不出；類型不對的不出', () => {
    expect(ids(fries)).not.toContain(4)
    expect(ids(fries)).not.toContain(5)
    expect(ids(fries)).not.toContain(6)
    expect(ids(thighBento)).toEqual([])
  })
})

describe('customCtxOf', () => {
  it('表讀不到是 null；料單只收還在的、有卡數的', () => {
    expect(customCtxOf(fries, null, kindOf)).toBe(null)
    const ctx = customCtxOf(looseFries, lib, kindOf)!
    expect(ctx.picks.map((p) => p.label)).toEqual(['貢丸'])
    // 已刪的選項照樣解得出名字（後綴要寫）
    expect(ctx.names.get(13)).toEqual({ label: '特大', kind: 'one' })
    expect(ctx.names.get(62)).toEqual({ label: '魚丸', kind: 'pick' })
  })
})

describe('檢查與換算', () => {
  it('組名：1–10 字、不能跟任何內建的組同名（不只這一樣按得到的）', () => {
    expect(groupNameProblem('大小')).toBe(null)
    expect(groupNameProblem('  ')).toBe('這一組要有名字')
    expect(groupNameProblem('一二三四五六七八九十一')).toBe('組名最多 10 個字')
    expect(groupNameProblem('飯量')).toBe('「飯量」是內建的組，換一個名字')
    // 便當按不到杯型，照樣擋
    expect(groupNameProblem('杯型')).toBe('「杯型」是內建的組，換一個名字')
  })

  it('同名的組：照摺疊比找這一樣現在按得到的；套得比它窄才蓋得過（一樣窄或更寬會被它蓋掉）', () => {
    const f = withCustomMods(fries, lib, kindOf)
    expect(sameNameGroup(' 加料 ', f)?.id).toBe(2)
    expect(sameNameGroup('大小', f)?.id).toBe(1)
    expect(sameNameGroup('大小', f, 1)).toBeNull()
    expect(sameNameGroup('辣度', f)).toBeNull()
    expect(overridesSame('food', { scope: 'store_kind' })).toBe(true)
    expect(overridesSame('store_kind', { scope: 'category' })).toBe(true)
    expect(overridesSame('store_kind', { scope: 'store_kind' })).toBe(false)
    expect(overridesSame('category', { scope: 'store_kind' })).toBe(false)
    expect(overridesSame('food', { scope: 'food' })).toBe(false)
  })

  it('選項名：要有、不重複（照摺疊比）', () => {
    expect(optionLabelProblem('大', ['中', '小'])).toBe(null)
    expect(optionLabelProblem(' 大 ', ['中', '大'])).toBe('「大」重複了')
    expect(optionLabelProblem('', [])).toBe('每個選項要有名字')
  })

  it('打卡數換倍數存 4 位小數：330 打 479 → 1.4515，算回來 479', () => {
    expect(factorFromKcal(479, 330)).toBe(1.4515)
    const f = withCustomMods(fries, lib, kindOf)
    expect(applyMods(friesM, ['x:11'], f).result.kcal).toBe(479)
    expect(Math.round(330 * 1.4515)).toBe(479)
  })

  it('換不出倍數：基準 0 卡、打 0、超過 5 倍', () => {
    expect(factorFromKcal(479, 0)).toBe(null)
    expect(factorFromKcal(0, 330)).toBe(null)
    expect(factorFromKcal(1700, 330)).toBe(null)
  })
})

describe('範圍預覽', () => {
  const foods = [fries, kfcFries, looseFries, thighBento, onion]

  it('三種範圍各幾樣、幾家，舉三個（這一樣放第一個）', () => {
    const cs = scopeChoices(fries, foods, kindOf)
    expect(cs.map((c) => [c.scope, c.value, c.label, c.n, c.stores])).toEqual([
      ['food', null, '只有這一樣', 1, 1],
      ['store_kind', '速食店', '店類是速食店的', 3, 3],
      ['category', '速食', '類型是速食的', 4, 3],
    ])
    expect(scopeLine(cs[0], fries)).toBe('薯條 · 麥當勞')
    expect(scopeLine(cs[1], fries)).toBe('3 家 3 樣：麥當勞 薯條、肯德基 薯條、摩斯 洋蔥圈')
    expect(scopeLine(cs[2], fries)).toBe('4 樣：麥當勞 薯條、肯德基 薯條、薯條…')
  })

  it('不分店的沒有「這種店的東西」', () => {
    expect(scopeChoices(looseFries, foods, kindOf).map((c) => c.scope)).toEqual(['food', 'category'])
  })
})

describe('算法接上自己加的選項（portionMods）', () => {
  const f = withCustomMods(fries, lib, kindOf)

  it('代碼照組的建立順序、組內照選項順序；選一個的只留最後一個', () => {
    expect(normalizeMods(['x:21', 'x:12', 'x:11'], f)).toEqual(['x:11', 'x:21'])
    expect(toggleMod(['x:11'], 'x:12', f)).toEqual(['x:12'])
    expect(toggleMod(['x:11'], 'x:11', f)).toEqual([])
  })

  it('一句話、摘要、算式', () => {
    expect(customTokens([], f).map((t) => [t.label, t.ghost])).toEqual([['中', false], ['＋加料', true], ['＋醬', true]])
    expect(customTokens(['x:11', 'x:21'], f).map((t) => t.label)).toEqual(['大', '＋起司', '＋醬'])
    expect(summaryOf(['x:12', 'x:21'], f)).toBe('小・＋起司')
    expect(calcLineOf(friesM, ['x:11'], f)).toBe('330 × 1.45 ＝ 479 卡')
    expect(oneGroupCells(f.custom!.groups[0]).map((c) => c.label)).toEqual(['小', '中', '大'])
  })

  it('倍數接在杯型後、甜度前：加的糖不跟著倍數', () => {
    const drink = { name: '紅茶', category: '飲料', custom: ctxOf({ id: 20, name: '加量', choose: 'one', baseLabel: '一般', scope: 'food', scopeValue: null, options: [{ id: 201, label: '加量', factor: 1.2, m: null, verified: false }] }) }
    const r = applyMods({ kcal: 165, protein: 0, fat: 0, carb: 41 }, ['cup:m', 'sweet:slight', 'x:201'], drink).result
    // 165 × 0.7 × 1.2 ＋ 45 g × 0.35 × 0.7 × 4
    expect(r.kcal).toBe(182.7)
    expect(r.carb).toBe(Math.round((41 * 0.7 * 1.2 + 45 * 0.35 * 0.7) * 10) / 10)
  })

  it('飯量的克數照原本的數字算，不吃自己加的倍數', () => {
    const bento = { name: '排骨便當', category: '便當', custom: ctxOf({ id: 30, name: '份量', choose: 'one', baseLabel: '一般', scope: 'food', scopeValue: null, options: [{ id: 301, label: '大份', factor: 1.5, m: null, verified: false }] }) }
    const base = { kcal: 858, protein: 33.8, fat: 25.8, carb: 119.5 }
    // 飯 250 g（上限）的一半 125 g ＝ 183 × 1.25 ＝ 228.75 卡；858 × 1.5 − 228.75 ＝ 1058.25
    expect(applyMods(base, ['rice:half', 'x:301'], bento).result.kcal).toBe(1058.3)
    // 沒到上限的：碳水 82 g ＝ 飯 200 g，一半 100 g ＝ 183 卡；600 × 1.5 − 183 ＝ 717（照放大後的 123 g 算會變 250 g 上限、扣 228.75）
    expect(applyMods({ kcal: 600, protein: 20, fat: 20, carb: 82 }, ['rice:half', 'x:301'], bento).result.kcal).toBe(717)
  })

  it('加減幾卡的接在內建選項後；三大沒填算 0', () => {
    const r = applyMods(friesM, ['x:12', 'x:21', 'x:91'], f).result
    expect(r.kcal).toBe(Math.round((330 * 0.7 + 50 + 15) * 10) / 10)
    expect(r.protein).toBe(Math.round((4 * 0.7 + 2) * 10) / 10)
  })

  it('反推吃得下自己加的倍數：算回去差 1 卡內', () => {
    const mods = ['x:11', 'x:21']
    const result = applyMods(friesM, mods, f).result
    const back = invertMods(result, mods, f)!
    expect(Math.abs(back.kcal - friesM.kcal)).toBeLessThanOrEqual(1)
    expect(Math.abs(applyMods(back, mods, f).result.kcal - result.kcal)).toBeLessThanOrEqual(1)
  })

  it('自己補的料：pick:u<id>:<n>，跟內建的一樣疊份數、帶調味、算進 12 個', () => {
    const luwei = withCustomMods({ id: 40, name: '滷味', category: '小吃', vendor: null }, lib, kindOf)
    const one = addPick([], 'u61', luwei, true)
    expect(one).toEqual(['pick:u61:1', 'oil:normal'])
    expect(addPick(one, 'u61', luwei, true)).toEqual(['pick:u61:2', 'oil:normal'])
    expect(picksOf(['pick:tofu-sq:1', 'pick:u61:2'], luwei).map((p) => p.item.label)).toEqual(['豆干', '貢丸'])
    expect(applyMods({ kcal: 0, protein: 0, fat: 0, carb: 0 }, ['pick:u61:2', 'oil:normal'], luwei).result.kcal).toBe(60 * 2 + 45)
    expect(pickLimit(Array.from({ length: 10 }, (_, i) => `x:${900 + i}`), luwei, true)).toBe(MAX_MODS - 10 - 1)
    expect(hasUnknownMods(['pick:u61:2'], luwei)).toBe(false)
    expect(suffixOf(['pick:u61:2'], luwei)).toBe('（貢丸×2）')
  })

  it('12 個代碼滿了', () => {
    expect(modsFull(Array.from({ length: MAX_MODS }, (_, i) => `x:${900 + i}`), f)).toBe(true)
    expect(modsFull(Array.from({ length: MAX_MODS - 1 }, (_, i) => `x:${900 + i}`), f)).toBe(false)
  })

  it('滿了以後會多佔一個代碼的那一下要停用（不然 normalizeMods 從後面砍掉別的，數字悄悄變掉）', () => {
    const unknown = (n: number) => Array.from({ length: n }, (_, i) => `x:${900 + i}`)
    const full = [...unknown(MAX_MODS - 1), 'x:11']
    expect(normalizeMods([...full, 'x:21'], f)).not.toContain('x:21')  // 沒擋的話：多的那個被砍掉
    expect(addBlocked(full, 'x:21', f)).toBe(true)   // 可以選好幾個的，新的一個
    expect(addBlocked(full, 'x:12', f)).toBe(false)  // 選一個的組已經選了：換一格不多佔
    expect(addBlocked(full, null, f)).toBe(false)    // 「沒調」那格
    expect(addBlocked(full, 'x:11', f)).toBe(false)  // 已經選了的（按了是拿掉）
    expect(addBlocked([...unknown(MAX_MODS - 2), 'x:11'], 'x:21', f)).toBe(false)  // 還沒滿
    const tea = { name: '紅茶', category: '飲料' }
    const fullTea = [...unknown(MAX_MODS - 1), 'sweet:slight']
    expect(addBlocked(fullTea, 'sweet:half', tea)).toBe(false)  // 內建單選，換一格
    expect(addBlocked(fullTea, 'cup:m', tea)).toBe(true)        // 內建單選，那組還沒選
    expect(addBlocked(fullTea, 'top:pearl', tea)).toBe(true)    // 配料（可複選）
    // 自己加的選一個、那組還沒選
    const g1 = [...unknown(MAX_MODS - 1), 'x:21']
    expect(addBlocked(g1, 'x:11', f)).toBe(true)
  })
})

describe('選項不會被弄丟：已刪、不再套這一樣、表讀不到', () => {
  it('已刪的選項：照留、不算數字、微調收起，後綴照樣寫名字', () => {
    const f = withCustomMods(fries, lib, kindOf)
    expect(normalizeMods(['x:13'], f)).toEqual(['x:13'])
    expect(hasUnknownMods(['x:13'], f)).toBe(true)
    expect(applyMods(friesM, ['x:13'], f).result).toEqual(friesM)
    expect(suffixOf(['x:13'], f)).toBe('（特大）')
  })

  it('組不再套這一樣（肯德基薯條帶著麥當勞那組的「大」）：同上', () => {
    const f = withCustomMods(kfcFries, lib, kindOf)
    expect(hasUnknownMods(['x:11'], f)).toBe(true)
    expect(suffixOf(['x:11', 'x:21'], f)).toBe('（＋起司・大）')
  })

  it('已刪的料寫得出名字；表讀不到寫不出來就不寫', () => {
    const luwei = withCustomMods({ id: 40, name: '滷味', category: '小吃', vendor: null }, lib, kindOf)
    expect(hasUnknownMods(['pick:u62:1'], luwei)).toBe(true)
    expect(suffixOf(['pick:u62:1'], luwei)).toBe('（魚丸）')
    const off = withCustomMods(fries, null, kindOf)
    expect(hasUnknownMods(['x:11'], off)).toBe(true)
    expect(suffixOf(['x:11'], off)).toBe('')
  })

  it('食物刪掉的紀錄：只帶名字（namesCtxOf），後綴照樣寫得出，數字照留不算', () => {
    const gone = { name: '薯條', category: '速食', custom: namesCtxOf(lib) }
    expect(suffixOf(['x:11', 'x:21'], gone)).toBe('（大・＋起司）')
    expect(hasUnknownMods(['x:11'], gone)).toBe(true)
    expect(applyMods(friesM, ['x:11'], gone).result).toEqual(friesM)
    expect(suffixOf(['pick:u61:2'], { name: '滷味', category: '小吃', custom: namesCtxOf(lib) })).toBe('（貢丸×2）')
    expect(namesCtxOf(null)).toBeNull()
  })
})

describe('卡上「微調」一段', () => {
  it('內建的照類型寫套到哪；自己加的寫範圍、每個選項對一份的影響', () => {
    const f = withCustomMods(fries, lib, kindOf)
    expect(cardModGroups(f, friesM).map((g) => [g.name, g.tag, g.options.map((o) => `${o.label} ${o.delta}`).join('、'), g.groupId])).toEqual([
      ['大小', '只有這一樣', '大 +149、小 −99', 1],
      ['加料', '店類速食店都有', '起司 +50', 2],
      ['醬', '速食都有', '芥末 +15', 9],
    ])
    const bento = withCustomMods(thighBento, lib, kindOf)
    expect(cardModGroups(bento, { kcal: 858, protein: 33.8, fat: 25.8, carb: 119.5 }).map((g) => [g.name, g.tag, g.groupId])).toEqual([
      ['飯量', '便當都有', null],
      ['雞皮', '名字有雞腿的都有', null],
    ])
  })
})

function ctxOf(g: CustomCtx['groups'][number]): CustomCtx {
  return { groups: [g], picks: [], names: new Map(g.options.map((o) => [o.id, { label: o.label, kind: g.choose }])) }
}
