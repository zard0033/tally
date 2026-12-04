/* 記一筆的「找」（spec「記一筆重做：兩個情境」，v2.167）。 */
import { describe, expect, it } from 'vitest'
import { dropStrayPairs, foldKey, highlightRuns, knownStores, learnableAlias, matchText, parseBox, recordNames, relationOf, searchFoods, storeFoodIds, compareText, storePrefix, stripQty, type LogRecord, type MatchKind } from './logFind'
import { stripModWords } from './portionMods'

const f = (id: number, name: string, vendor: string | null = null, aliases: string[] = [], category: string | null = null) => ({ id, name, vendor, aliases, archived: false, category })
const WINTER = f(1, '冬瓜檸檬', '清心', [], '飲料')
const WTEA = f(2, '冬瓜茶', null, [], '飲料')
const LEMON = f(3, '檸檬綠茶', '清心', [], '飲料')
const RIB = f(4, '炸排骨便當', null, [], '便當')
const EGG = f(5, '茶葉蛋', '7-11', [], '配菜')
const LATTE = f(6, '拿鐵', '全家', [], '飲料')
const TEA = f(7, '手搖飲（無糖純茶＋寒天，大杯）', null, ['麻古 紅萱波波'], '飲料')

describe('比對（AC 3）', () => {
  it('忽略空白、全半形、大小寫與「-」「・」「.」：711＝7-11＝７－１１', () => {
    expect(foldKey('7-11')).toBe('711')
    expect(foldKey('７－１１')).toBe('711')
    expect(foldKey('Mr. 布朗・咖啡')).toBe('mr布朗咖啡')
    expect(matchText('711', '7-11')?.kind).toBe('exact')
  })
  it('字照順序出現：「冬檸」對到「冬瓜檸檬」，標「冬」「檸」', () => {
    const m = matchText('冬檸', '冬瓜檸檬')
    expect(m?.kind).toBe('order')
    expect(m?.hits).toEqual([0, 2])
    expect(highlightRuns('冬瓜檸檬', m?.hits ?? [])).toEqual([
      { text: '冬', hit: true }, { text: '瓜', hit: false }, { text: '檸', hit: true }, { text: '檬', hit: false },
    ])
  })
  it('連續兩個字出現：「排骨飯」對到「炸排骨便當」，標「排骨」', () => {
    const m = matchText('排骨飯', '炸排骨便當')
    expect(m?.kind).toBe('pair')
    expect(m?.hits).toEqual([1, 2])
  })
  it('整串連續出現＝contains；整串一樣＝exact（標整串）；一個字都對不到＝null', () => {
    expect(matchText('檸檬', '冬瓜檸檬')).toEqual({ kind: 'contains', hits: [2, 3] })
    expect(matchText('冬瓜檸檬', '冬瓜 檸檬')).toEqual({ kind: 'exact', hits: [0, 1, 3, 4] })
    expect(matchText('冬檸', '冬瓜茶')).toBeNull()
    expect(matchText('', '冬瓜茶')).toBeNull()
  })
  it('一個字只算 contains（不拆成順序或兩個字）', () => {
    expect(matchText('茶', '冬瓜茶')?.kind).toBe('contains')
    expect(matchText('飯', '冬瓜茶')).toBeNull()
  })
})

describe('搜尋：一張清單、完全符合排前面（AC 3）', () => {
  const foods = [RIB, WTEA, LEMON, WINTER, EGG, LATTE]
  const names = (hs: { food: { name: string } }[]) => hs.map((h) => h.food.name)
  it('「冬瓜檸檬」：完全符合的排第一（整串粗），名字有對到的接著', () => {
    const hits = searchFoods(foods, '冬瓜檸檬')
    expect(names(hits)).toEqual(['冬瓜檸檬', '冬瓜茶', '檸檬綠茶'])
    expect(hits[0].kind).toBe('exact')
    expect(hits[0].hits).toEqual([0, 1, 2, 3])
    expect(hits[1].hits).toEqual([0, 1])
  })
  it('「排骨飯」對到炸排骨便當；「冬檸」只有冬瓜檸檬', () => {
    expect(names(searchFoods(foods, '排骨飯'))).toEqual(['炸排骨便當'])
    expect(names(searchFoods(foods, '冬檸'))).toEqual(['冬瓜檸檬'])
  })
  it('「711」對得到 7-11 的東西（比店家），只靠店家對到的不標粗、不算完全符合', () => {
    const [h] = searchFoods(foods, '711')
    expect(h.food.name).toBe('茶葉蛋')
    expect(h.hits).toEqual([])
    expect(h.kind).not.toBe('exact')
  })
  it('叫法（別名）完全符合也排第一；列上是食物本身的名字、不標粗，小字「也叫」那個叫法（v2.179）', () => {
    const learned = { ...WINTER, aliases: ['冬檸'] }
    const hits = searchFoods([WTEA, learned], '冬檸')
    expect([hits[0].food.id, hits[0].kind, hits[0].hits, hits[0].aka]).toEqual([1, 'exact', [], '冬檸'])
    // 品名本身對得最好：標粗、不出「也叫」
    expect(searchFoods([WINTER], '冬瓜').map((h) => [h.hits, h.aka])).toEqual([[[0, 1], null]])
  })
  it('每一列標怎麼對到的：品名、叫法（沒店家段的別名、「店家 品名」別名的品名段）、只靠店家（食物的店家、別名整串）', () => {
    const GUOTIE = f(30, '鍋貼', '八方')
    const MILK = f(31, '無糖豆漿', '全家')
    expect(searchFoods([GUOTIE], '八方').map((h) => h.via)).toEqual(['store'])
    expect(searchFoods([MILK], '全').map((h) => h.via)).toEqual(['store'])
    expect(searchFoods([TEA], '麻古紅').map((h) => [h.food.id, h.via, h.aka])).toEqual([[7, 'store', null]])
    expect(searchFoods([TEA], '紅萱').map((h) => [h.food.id, h.via, h.aka])).toEqual([[7, 'alias', '紅萱波波']])
    expect(searchFoods([WINTER], '冬檸').map((h) => h.via)).toEqual(['name'])
    expect(searchFoods([{ ...WTEA, aliases: ['冬茶'] }], '冬茶').map((h) => h.via)).toEqual(['alias'])
  })
  it('封存的不列；對不到的不列', () => {
    expect(searchFoods([TEA, { ...WTEA, archived: true }], '紅萱').map((h) => h.food.id)).toEqual([7])
    expect(searchFoods([TEA], '冬瓜')).toEqual([])
  })
})

describe('一樣東西一列（地基重做段 1，v2.179）', () => {
  const PORK = f(154, '蒜泥白肉便當', null, ['親子園食堂 蒜泥白肉便當', '池上 蒜泥白肉便當', '白肉飯'], '便當')
  const OIL = f(155, '燒臘油雞腿便當', null, ['十八燒 油雞腿飯'], '便當')
  const BRAISED = f(145, '滷雞腿便當', null, ['日光食堂 滷雞腿飯', '楓之味食堂 滷雞腿飯'], '便當')
  const FRIED = f(146, '炸雞腿便當', null, ['本便當 炸雞腿飯'], '便當')
  const BURGER = f(200, '炭燒醬烤雞腿堡', '麥當勞', [], '速食')
  const BRUNCH = f(201, '嫩煎雞腿排早午餐拼盤', 'AOZA', [], '早餐店')
  const LIB = [BURGER, BRUNCH, BRAISED, FRIED, OIL]
  it('品名、「店家 品名」別名、叫法怎麼對到都只有食物那一列', () => {
    expect(searchFoods([PORK], '蒜泥白肉').map((h) => [h.food.id, h.via])).toEqual([[154, 'name']])
    expect(searchFoods([PORK], '白肉飯').map((h) => [h.kind, h.via, h.aka])).toEqual([['exact', 'alias', '白肉飯']])
    expect(searchFoods([PORK], '親子園').map((h) => [h.food.id, h.via])).toEqual([[154, 'store']])
    expect(searchFoods([OIL], '雞腿')).toHaveLength(1)
    expect(searchFoods([OIL], '油雞腿飯').map((h) => [h.kind, h.via, h.aka, h.hits])).toEqual([['exact', 'alias', '油雞腿飯', []]])
  })
  it('舊紀錄自己的品名（以前代替記的）當叫法：併進食物那一列、小字也叫', () => {
    const plain = { ...OIL, aliases: [] }
    const hits = searchFoods([FRIED, plain], '油雞腿飯', { names: new Map([[155, ['油雞腿飯']]]) })
    expect(hits.map((h) => [h.food.id, h.kind, h.aka])).toEqual([[155, 'exact', '油雞腿飯'], [146, 'pair', null]])
    // 紀錄指著的封存食物照樣找得到
    expect(searchFoods([{ ...plain, archived: true }], '油雞腿飯', { names: new Map([[155, ['油雞腿飯']]]) })).toHaveLength(1)
  })
  it('封存的只靠舊紀錄的品名找得到：它自己的品名、叫法、店家對到不列；在那家記過的照常比（review）', () => {
    const gone = { ...OIL, vendor: '燒臘店', archived: true }
    const names = new Map([[155, ['油雞腿飯']]])
    expect(searchFoods([gone], '油雞腿飯', { names })).toHaveLength(1)
    expect(searchFoods([gone], '燒臘', { names })).toEqual([])
    expect(searchFoods([gone], '十八燒', { names })).toEqual([])
    expect(searchFoods([gone], '燒臘店', { names })).toEqual([])
    expect(searchFoods([gone], '燒臘店', { names, store: '燒臘店', storeOnly: true })).toEqual([])
    expect(searchFoods([gone], '燒臘', { names, store: '燒臘店', storeIds: new Set([155]) }).map((h) => [h.food.id, h.atStore])).toEqual([[155, true]])
  })
  it('真機截圖：搜「油雞腿」→ 燒臘油雞腿便當一列在前，滷／炸雞腿便當各一列在後，麥當勞、AOZA 不出現', () => {
    expect(searchFoods(LIB, '油雞腿').map((h) => h.food.id)).toEqual([155, 145, 146])
  })
  it('搜「滷雞腿飯」→ 滷雞腿便當一列排第一、小字也叫滷雞腿飯；只對到「雞腿」的速食、早餐店不出現', () => {
    const hits = searchFoods(LIB, '滷雞腿飯')
    expect(hits.map((h) => h.food.id)).toEqual([145, 146, 155])
    expect([hits[0].kind, hits[0].aka]).toEqual(['exact', '滷雞腿飯'])
  })
})

describe('只對到兩個字的要跟整串對到的同類（地基重做段 1，v2.179）', () => {
  const h = (kind: MatchKind, category: string | null) => ({ kind, food: { category } })
  it('有整串對到的：pair 只留同 13 類的；order 不受影響；順序不變', () => {
    const rows = [h('contains', '便當'), h('pair', '速食'), h('order', '速食'), h('pair', '便當')]
    expect(dropStrayPairs(rows)).toEqual([rows[0], rows[2], rows[3]])
  })
  it('沒有整串對到的：pair 全留', () => {
    const rows = [h('order', '便當'), h('pair', '速食')]
    expect(dropStrayPairs(rows)).toEqual(rows)
  })
  it('沒有類型的不算同類（整串對到的沒類型，也不讓沒類型的 pair 留下）', () => {
    expect(dropStrayPairs([h('exact', null), h('pair', null), h('pair', '飲料')])).toEqual([h('exact', null)])
    expect(dropStrayPairs([h('exact', '飲料'), h('pair', null)])).toEqual([h('exact', '飲料')])
  })
  it('打了店名時那家的東西（atStore）只對到兩個字也留，不看類型（review）', () => {
    const own = { kind: 'pair' as MatchKind, food: { category: null }, atStore: true }
    const ownOther = { kind: 'pair' as MatchKind, food: { category: '速食' }, atStore: true }
    const stray = { kind: 'pair' as MatchKind, food: { category: '速食' }, atStore: false }
    const strong = { kind: 'contains' as MatchKind, food: { category: '便當' }, atStore: false }
    expect(dropStrayPairs([own, ownOther, strong, stray])).toEqual([own, ownOther, strong])
  })
})

describe('打店名：只列那家的東西（地基重做段 1，v2.179；使用者 2026-12-04）', () => {
  const MILK = f(31, '無糖豆漿', '全家', [], '飲料')
  const SOY = f(32, '豆漿', null, [], '飲料')
  const SHAKE = f(33, '手搖飲', null, ['全家 濃豆漿'], '飲料')
  const STORE_EGG = f(34, '茶葉蛋', null, [], '配菜')
  it('店名＋品名：只列屬於那家、有那家的「店家 品名」別名的，完全符合的別家也不列', () => {
    const hits = searchFoods([SOY, MILK, SHAKE], '豆漿', { store: '全家' })
    expect(hits.map((x) => [x.food.id, x.atStore])).toEqual([[31, true], [33, true]])
  })
  it('那家一樣都對不到（第一次去、還沒記過這個）才照一般搜尋，挑一樣記成那家', () => {
    const hits = searchFoods([SOY, MILK], '豆漿', { store: '新開的店' })
    expect(hits.map((x) => [x.food.id, x.atStore])).toEqual([[32, false], [31, false]])
  })
  it('在那家記過的也算那家的；整串只是店名時那家的東西沒對到字也列', () => {
    expect(searchFoods([SOY, STORE_EGG], '茶葉蛋', { store: '全家', storeIds: new Set([34]) }).map((x) => x.atStore)).toEqual([true])
    const only = searchFoods([SOY, MILK, STORE_EGG, SHAKE], '全家', { store: '全家', storeIds: new Set([34]), storeOnly: true })
    expect(only.map((x) => [x.food.id, x.via])).toEqual([[31, 'store'], [34, 'store'], [33, 'store']])
    // 不是只打店名：沒對到字的不列
    expect(searchFoods([STORE_EGG], '全家', { store: '全家', storeIds: new Set([34]) })).toEqual([])
  })
  it('那家的只對到兩個字（全家只有烤雞腿、打「雞腿便當」）不算對到：那家的排前面、別家的照常列（review）', () => {
    const ROAST = f(35, '烤雞腿', '全家', [], '配菜')
    const LEG = f(36, '雞腿便當', null, [], '便當')
    const hits = searchFoods([LEG, ROAST], '雞腿便當', { store: '全家' })
    expect(hits.map((x) => [x.food.id, x.kind, x.atStore])).toEqual([[35, 'pair', true], [36, 'exact', false]])
    // 那家有整串對到的：照樣只列那家的
    expect(searchFoods([LEG, ROAST], '烤雞腿', { store: '全家' }).map((x) => x.food.id)).toEqual([35])
    // 整串只是店名：那家的照樣只列那家的（在那家記過、品名只對到兩個字的也是）
    const MINE = f(38, '陽茶綠', null, [], '飲料')
    const NAMESAKE = f(39, '春陽茶事特調', null, [], '飲料')
    expect(searchFoods([NAMESAKE, MINE], '春陽茶事', { store: '春陽茶事', storeIds: new Set([38]), storeOnly: true }).map((x) => x.food.id)).toEqual([38])
  })
})

describe('框裡空白後只有條件字（review）', () => {
  it('「紅茶 半糖」「綠茶 去皮 少飯」不是「店名 品名」，整串是品名；「全家 紅茶」照樣拆', () => {
    expect(parseBox('紅茶 半糖', [])).toEqual({ store: null, item: '紅茶 半糖', storeOnly: false })
    expect(parseBox('便當 去皮 少飯', [])).toEqual({ store: null, item: '便當 去皮 少飯', storeOnly: false })
    expect(parseBox('全家 紅茶', [])).toEqual({ store: '全家', item: '紅茶', storeOnly: false })
  })
  it('冰量、加配料跟在後面，或條件字放前面，也不是店名（review 第二輪）', () => {
    for (const t of ['紅茶 半糖少冰', '紅茶 半糖 去冰', '綠茶 無糖 熱', '紅茶 半糖 加珍珠', '半糖 紅茶', '大杯 紅茶', '去皮 雞腿便當', '紅茶 半糖 完全去冰', '紅茶 半糖半冰'])
      expect(parseBox(t, ['全家']), t).toEqual({ store: null, item: t, storeOnly: false })
    // 前面是記過的店家照拆（「春水堂 珍珠」「鮮芋仙 仙草」：仙草、珍珠也是一樣東西，review 第三輪）
    expect(parseBox('春水堂 珍珠', ['春水堂'])).toEqual({ store: '春水堂', item: '珍珠', storeOnly: false })
    expect(parseBox('鮮芋仙 仙草', ['鮮芋仙'])).toEqual({ store: '鮮芋仙', item: '仙草', storeOnly: false })
  })
  it('只打店名、那家一樣都沒對到：照一般搜尋，不是空清單（review 第二輪）', () => {
    // 「新店」是記過的店名，但那家的東西都不在了；品名含新店的照樣找得到
    const foods = [f(41, '新店蜂蜜蛋糕', null, [], '點心')]
    expect(searchFoods(foods, '新店', { store: '新店', storeIds: new Set(), storeOnly: true }).map((x) => x.food.id)).toEqual([41])
  })
  it('「拉麵少辣」拿掉條件字後還找得到拉麵（麵少後面接口味不算條件字）', () => {
    expect(searchFoods([f(37, '拉麵', null, [], '麵食')], stripModWords('拉麵少辣')).map((x) => x.food.id)).toEqual([37])
  })
})

describe('份量字與「X的」店家（spec「估一筆：半份與份量字」B，v2.177）', () => {
  it('拿掉結尾的份量字：國字、數字、半、碗半、一半；中間的不動；拿完是空的回原字', () => {
    const cases: [string, string][] = [
      ['麵線糊半碗', '麵線糊'], ['肉圓一顆', '肉圓'], ['冬瓜檸檬兩杯', '冬瓜檸檬'], ['水餃 10 顆', '水餃'], ['滷肉飯一碗半', '滷肉飯'],
      ['雞排一塊', '雞排'], ['蛋餅幾片', '蛋餅'], ['珍奶一半', '珍奶'], ['三杯雞', '三杯雞'], ['九層塔煎蛋', '九層塔煎蛋'], ['一顆', '一顆'], ['半碗', '半碗'],
      ['可樂一瓶', '可樂'], ['小籠包一籠', '小籠包'], ['冬瓜檸檬一杯一份', '冬瓜檸檬'],
    ]
    for (const [typed, want] of cases) expect(stripQty(typed), typed).toBe(want)
  })
  it('「X的＋品名」：回 X（只用來判斷找得到，不當店家）；沒有「的」、品名不在最後、只有「的」都不算', () => {
    expect(storePrefix('克莉絲塔的蛋塔', '蛋塔')).toBe('克莉絲塔')
    expect(storePrefix('冰無糖豆漿', '無糖豆漿')).toBeNull()
    expect(storePrefix('蛋塔的皮', '蛋塔')).toBeNull()
    expect(storePrefix('的蛋塔', '蛋塔')).toBeNull()
  })
  it('判斷關係不看份量字、「X的＋品名」算找得到；叫法收進別名時也拿掉份量字', () => {
    expect(relationOf('肉圓一顆', { name: '肉圓', aliases: [] })).toBe('findable')
    expect(relationOf('麵線糊半碗', { name: '麵線糊', aliases: [] })).toBe('findable')
    expect(relationOf('克莉絲塔的蛋塔一顆', { name: '蛋塔', aliases: [] })).toBe('findable')
    expect(relationOf('冬檸兩杯', { name: '冬瓜檸檬', aliases: [] })).toBe('alias')
    expect(learnableAlias([], '冬檸兩杯')).toBe('冬檸')
    // 名字本身帶份量（「白飯一碗」）：不拿掉份量比，「白飯半碗」不是同一樣（review：半碗勾一碗那筆會被當成找得到）
    expect(relationOf('白飯半碗', { name: '白飯一碗', aliases: [] })).toBe('substitute')
    expect(relationOf('白飯一碗', { name: '白飯一碗', aliases: [] })).toBe('findable')
    expect(relationOf('阿明的白飯一碗', { name: '白飯一碗', aliases: [] })).toBe('findable')
    expect(compareText('白飯半碗', '白飯一碗')).toBe('白飯半碗')
    expect(compareText('麵線糊半碗', '麵線糊')).toBe('麵線糊')
  })
  it('框：「X的Y」只有 X 是記過的店家才拆（使用者 2026-12-02 選）；空白後只是份量不拆店名', () => {
    const known = ['春陽', '全家']
    expect(parseBox('春陽的冬瓜檸檬', known)).toEqual({ store: '春陽', item: '冬瓜檸檬', storeOnly: false })
    expect(parseBox('家裡煮的飯', known)).toEqual({ store: null, item: '家裡煮的飯', storeOnly: false })
    expect(parseBox('冰的紅茶', known)).toEqual({ store: null, item: '冰的紅茶', storeOnly: false })
    expect(parseBox('一顆克莉絲塔的蛋塔', known)?.store).toBeNull()
    expect(parseBox('春陽的冬瓜檸檬', known, '春陽')).toEqual({ store: null, item: '春陽的冬瓜檸檬', storeOnly: false })
    expect(parseBox('麵線糊 半碗', known)).toEqual({ store: null, item: '麵線糊 半碗', storeOnly: false })
    expect(parseBox('水餃 10 顆', known)).toEqual({ store: null, item: '水餃 10 顆', storeOnly: false })
    expect(parseBox('全家 拿鐵', known)).toEqual({ store: '全家', item: '拿鐵', storeOnly: false })
    expect(parseBox('10 顆', known)).toEqual({ store: null, item: '10 顆', storeOnly: false })
    expect(parseBox('阿嬤的店', ['阿嬤', '阿嬤的店'])).toEqual({ store: '阿嬤的店', item: '阿嬤的店', storeOnly: true })
  })
})

describe('框：店名＋品名', () => {
  const stores = ['全家', '7-11', '春陽']
  it('框下按掉「在 {店} 買」：這次整串都是品名（「大杯 拿鐵」的大杯不是店）', () => {
    expect(parseBox('大杯 拿鐵', stores, '大杯')).toEqual({ store: null, item: '大杯 拿鐵', storeOnly: false })
    expect(parseBox('全家', stores, '全家')).toEqual({ store: null, item: '全家', storeOnly: false })
    // 按掉的是別的店名：不影響
    expect(parseBox('春陽 冬瓜', stores, '大杯')?.store).toBe('春陽')
  })
  it('有空白：第一段是店名，後面拿去找；店名照記過的寫法', () => {
    expect(parseBox('春陽 冬瓜檸檬', stores)).toEqual({ store: '春陽', item: '冬瓜檸檬', storeOnly: false })
    expect(parseBox('711　茶葉蛋', stores)).toEqual({ store: '7-11', item: '茶葉蛋', storeOnly: false })
    expect(parseBox('新店 雞排', stores)).toEqual({ store: '新店', item: '雞排', storeOnly: false })
  })
  it('整串就是記過的店名：storeOnly；不是店名就只是品名；空的 null', () => {
    expect(parseBox('711', stores)).toEqual({ store: '7-11', item: '711', storeOnly: true })
    expect(parseBox('冬瓜檸檬', stores)).toEqual({ store: null, item: '冬瓜檸檬', storeOnly: false })
    expect(parseBox('  ', stores)).toBeNull()
  })
  it('記過的店家：紀錄、食物、「店家 品名」別名的，照第一次的寫法去重', () => {
    expect(knownStores([{ vendor: '全家' }, { vendor: null }, { vendor: '7-11' }], [EGG, TEA, { ...LATTE, vendor: '全家' }])).toEqual(['全家', '7-11', '麻古'])
  })
})

describe('紀錄：在那家記過的、舊紀錄的品名', () => {
  const foodOf = (id: number) => [EGG, LATTE, WTEA, RIB, f(8, '無糖豆漿', null)].find((x) => x.id === id)
  const rec = (food_id: number, vendor: string | null, name: string | null = null): LogRecord => ({ eaten_on: '2026-11-30', meal: 'dinner', food_id, qty: 1, mods: [], name, vendor })
  it('在那家記過的：紀錄記的店家、沒記看食物本身的店家；食品庫沒有的略過', () => {
    const records = [rec(5, '全家'), rec(2, '春陽', '冬瓜檸檬'), rec(8, '全家'), rec(6, null), rec(99, '全家')]
    expect([...storeFoodIds(records, '全家', foodOf)]).toEqual([5, 8, 6])
    // 同一顆茶葉蛋（食物本身是 7-11 的）：打「711」照食物的店家
    expect([...storeFoodIds([rec(5, null)], '711', foodOf)]).toEqual([5])
  })
  it('舊紀錄的品名：每筆食物去重；跟食物品名一樣的、食品庫沒有的略過', () => {
    const records = [rec(4, null, '排骨飯'), rec(4, '池上', '排骨飯'), rec(4, null, '排骨便當小份'), rec(4, null, '炸排骨便當'), rec(2, null, null), rec(99, null, '排骨飯')]
    expect([...recordNames(records, foodOf)]).toEqual([[4, ['排骨飯', '排骨便當小份']]])
  })
})

describe('系統學兩件事（AC 4、4b）', () => {
  it('完全符合（品名、叫法、「店家 品名」的品名段）＝找得到，不學', () => {
    expect(relationOf('拿鐵', LATTE)).toBe('findable')
    expect(relationOf('冬檸', { ...WINTER, aliases: ['冬檸'] })).toBe('findable')
    expect(relationOf('紅萱波波', TEA)).toBe('findable')
  })
  it('整串連續是它名字或叫法的一段＝本來就找得到，不學（使用者核可的例子：打「冬瓜」勾冬瓜茶不記）', () => {
    expect(relationOf('冬瓜', WTEA)).toBe('findable')
    expect(relationOf('雞胸', { name: '雞胸餐盒', aliases: [] })).toBe('findable')
    expect(relationOf('手搖飲', TEA)).toBe('findable')
    expect(relationOf('檸檬', WINTER)).toBe('findable')
    expect(relationOf('寒天', { name: '無糖純茶', aliases: ['寒天綠茶'] })).toBe('findable')
  })
  it('只打店家、或店家＋品名連著打＝找得到，不算代替也不學（「八方」「全」「全家豆漿」「全家無糖」）', () => {
    expect(relationOf('八方', { name: '鍋貼', vendor: '八方', aliases: [] })).toBe('findable')
    expect(relationOf('全家豆漿', { name: '無糖豆漿', vendor: '全家', aliases: [] })).toBe('findable')
    expect(relationOf('全家無糖', { name: '無糖豆漿', vendor: '全家', aliases: [] })).toBe('findable')
    expect(relationOf('豆漿全家', { name: '無糖豆漿', vendor: '全家', aliases: [] })).toBe('findable')
    expect(relationOf('麻古紅', { name: '紅萱波波', vendor: '麻古', aliases: [] })).toBe('findable')
    // 店家的字不算進「照順序」：「全糖」不是無糖豆漿（全家）的叫法
    expect(relationOf('全糖', { name: '無糖豆漿', vendor: '全家', aliases: [] })).toBe('substitute')
  })
  it('字照順序出現但不連續＝你的叫法（alias）', () => {
    expect(relationOf('冬檸', WINTER)).toBe('alias')
    expect(relationOf('炸便當', RIB)).toBe('alias')
  })
  it('只對到一部分（兩個字）或對不上＝代替（故事三：冬瓜檸檬勾冬瓜茶）', () => {
    expect(relationOf('冬瓜檸檬', WTEA)).toBe('substitute')
    expect(relationOf('排骨飯', RIB)).toBe('substitute')
    expect(relationOf('鹽酥雞', WTEA)).toBe('substitute')
  })
  it('別名規則不收的不記：滿 10 個、超過 40 字、含頓號逗號、已經有了', () => {
    expect(learnableAlias([], ' 冬檸 ')).toBe('冬檸')
    expect(learnableAlias(Array.from({ length: 10 }, (_, i) => `a${i}`), '冬檸')).toBeNull()
    expect(learnableAlias([], '冬'.repeat(41))).toBeNull()
    expect(learnableAlias([], '冬、檸')).toBeNull()
    expect(learnableAlias(['冬檸'], '冬檸')).toBeNull()
  })
  it('含空白的不學：會被當成「店家 品名」別名、前一段變成記過的店家（「大杯 拿鐵」，review）', () => {
    expect(learnableAlias([], '大杯 拿鐵')).toBeNull()
    expect(learnableAlias([], '大杯　拿鐵')).toBeNull()
    // 只有結尾份量字前的空白：拿掉份量字後沒有空白，照收
    expect(learnableAlias([], '冬檸 兩杯')).toBe('冬檸')
  })
})
