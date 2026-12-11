/* 店家與店類（spec「食品庫地基重做」段 2 甲，v2.184）。 */
import { describe, expect, it } from 'vitest'
import { aiText, parseBox, searchFoods } from './logFind'
import { foundItem, typedMods } from './logMeal'
import { canonFood, canonRecords, canonStoreRows, foodStores, kindFoodIds, learnStoreKinds, searchKind, STORE_KINDS, storeCanon, storeKindOf, storeKinds, type StoreRow } from './storeKind'

const f = (id: number, name: string, vendor: string | null, category: string | null, aliases: string[] = []) => ({
  id, name, vendor, aliases, category, kcal: 100, protein: 1, fat: 1, carb: 1, category_manual: false, verified: false,
})
const rec = (food_id: number | null, vendor: string | null = null) => ({ food_id, vendor })

const ROWS: StoreRow[] = [
  { name: '可不可', kind: '手搖飲' },
  { name: '十八燒', kind: '燒臘' },
  { name: '大和麵食館', kind: '飯類' },
  { name: '7-11', kind: '便利商店' },
]
const KINDS = storeKinds(ROWS)
const LATTE = f(1, '無糖拿鐵', '可不可', '飲料')
const FAMILY_LATTE = f(2, '拿鐵', '全家', '飲料')
const LEG = f(3, '燒臘油雞腿便當', null, '便當', ['十八燒 油雞腿飯'])
const ROAST = f(4, '叉燒飯', null, '便當')
const FRIED = f(5, '炸雞腿便當', null, '便當')
const EGG = f(6, '茶葉蛋', null, '配菜')
const RICE = f(7, '白飯', null, '主食')
const TEA = f(8, '冬瓜茶', null, '飲料')
const SHAKE = f(9, '手搖飲料杯', null, '飲料')
const FOODS = [LATTE, FAMILY_LATTE, LEG, ROAST, FRIED, EGG, RICE, TEA, SHAKE]
/* 叉燒飯只在立京燒臘記過（沒有 stores 列，店名含「燒臘」）；茶葉蛋在 7-11 記過 */
const RECORDS = [rec(4, '立京燒臘'), rec(6, '7-11'), rec(5)]
const STORES_OF = foodStores(FOODS, RECORDS)

describe('一家店的店類', () => {
  it('stores 有列照列；店名比對同搜尋（忽略空白、全半形、大小寫）', () => {
    expect(storeKindOf('可不可', ROWS)).toBe('手搖飲')
    expect(storeKindOf('711', ROWS)).toBe('便利商店')
    expect(storeKindOf('７－１１', ROWS)).toBe('便利商店')
  })
  it('沒有列但店名含某個店類字就算那一類；有列照列（大和麵食館＝飯類，不是麵食）', () => {
    expect(storeKindOf('立京燒臘', ROWS)).toBe('燒臘')
    expect(storeKindOf('大華便當專賣', [])).toBe('便當')
    expect(storeKindOf('大和麵食館', ROWS)).toBe('飯類')
    expect(storeKindOf('阿華', ROWS)).toBeNull()
    expect(storeKindOf('', ROWS)).toBeNull()
  })
  it('認得的店類＝起始 13 個＋表裡另有的', () => {
    expect(STORE_KINDS).toHaveLength(13)
    expect(storeKinds([{ name: '某店', kind: '咖啡' }])).toEqual([...STORE_KINDS, '咖啡'])
    expect(storeKinds(ROWS)).toEqual([...STORE_KINDS])
  })
})

describe('框：打店類先判成店類', () => {
  it('整串剛好是店類：只打店類、不是店名（不出「在 X 買」）', () => {
    expect(parseBox('手搖飲', ['可不可'], null, KINDS)).toEqual({ store: null, item: '手搖飲', storeOnly: false, kind: '手搖飲', kindOnly: true })
  })
  it('第一段是店類：在那一類裡找，不走「第一段是店名」；空白後只有條件字或份量字仍是只打店類', () => {
    expect(parseBox('燒臘 雞腿', [], null, KINDS)).toEqual({ store: null, item: '雞腿', storeOnly: false, kind: '燒臘', kindOnly: false })
    expect(parseBox('手搖飲 半糖', [], null, KINDS)).toEqual({ store: null, item: '手搖飲 半糖', storeOnly: false, kind: '手搖飲', kindOnly: true })
    expect(parseBox('便當 兩個', [], null, KINDS)).toEqual({ store: null, item: '便當 兩個', storeOnly: false, kind: '便當', kindOnly: true })
  })
  it('記過的店家名剛好也是店類（「早餐店」）：先判成店類', () => {
    expect(parseBox('早餐店', ['早餐店'], null, KINDS)?.kind).toBe('早餐店')
  })
  it('打店名照舊（「十八燒」「十八燒 油雞腿」）；stores 讀不到（kinds 空）時打店類就是一般的字', () => {
    expect(parseBox('十八燒', ['十八燒'], null, KINDS)).toEqual({ store: '十八燒', item: '十八燒', storeOnly: true })
    expect(parseBox('十八燒 油雞腿', ['十八燒'], null, KINDS)).toEqual({ store: '十八燒', item: '油雞腿', storeOnly: false })
    expect(parseBox('手搖飲', [])).toEqual({ store: null, item: '手搖飲', storeOnly: false })
    expect(parseBox('燒臘 雞腿', [])).toEqual({ store: '燒臘', item: '雞腿', storeOnly: false })
  })
  it('送去 AI 估的：店類＋品名整串送（店類不是店名）；只打店類送原字', () => {
    expect(aiText(parseBox('燒臘 雞腿', [], null, KINDS)!)).toBe('燒臘 雞腿')
    expect(aiText(parseBox('手搖飲 半糖', [], null, KINDS)!)).toBe('手搖飲 半糖')
    expect(aiText(parseBox('十八燒 油雞腿', ['十八燒'], null, KINDS)!)).toBe('油雞腿')
  })
})

describe('那一類店家的食物（從食物掛的店推）', () => {
  it('食物的店家、「店家 品名」別名、在哪家記過都算；同一家只算一次', () => {
    expect(STORES_OF.get(1)).toEqual(['可不可'])
    expect(STORES_OF.get(3)).toEqual(['十八燒'])
    expect(STORES_OF.get(4)).toEqual(['立京燒臘'])
    expect(foodStores([LATTE], [rec(1), rec(1, '可 不可')]).get(1)).toEqual(['可不可'])
  })
  it('不指食物的紀錄（food_id 空，段 2 乙）不掛到任何食物', () => {
    expect([...foodStores([{ ...LATTE, vendor: null, aliases: [] }], [rec(null, '大華便當專賣')])]).toEqual([])
  })
  it('燒臘＝十八燒（有列）＋立京燒臘（店名含燒臘）；手搖飲只有可不可的；配菜在 7-11 記過也算 7-11 那一類', () => {
    expect([...kindFoodIds('燒臘', STORES_OF, ROWS)].sort()).toEqual([3, 4])
    expect([...kindFoodIds('手搖飲', STORES_OF, ROWS)]).toEqual([1])
    expect([...kindFoodIds('便利商店', STORES_OF, ROWS)]).toEqual([6])
    expect([...kindFoodIds('燒臘', STORES_OF, [])].sort()).toEqual([4])
  })
})

describe('打店類的搜尋', () => {
  it('只打店類：照字找到的在前，再接那一類店家的食物（品名沒有那幾個字也列）；一樣東西一列、接上的不學叫法', () => {
    const ids = kindFoodIds('手搖飲', STORES_OF, ROWS)
    const hits = searchKind(FOODS, '手搖飲', ids, { kindOnly: true })
    expect(hits.map((h) => h.food.id)).toEqual([9, 1])
    expect(hits[1]).toMatchObject({ via: 'store', hits: [], aka: null, atStore: false })
    // 已經照字找到的不再接一次（全家的拿鐵是照字找到的，同是飲料）
    expect(searchKind(FOODS, '無糖拿鐵', ids, { kindOnly: true }).map((h) => h.food.id)).toEqual([1, 2])
  })
  it('只打店類：接上的不受「只對到兩個字」的過濾，照傳進來的順序（吃得下的在前）', () => {
    const ids = new Set([3, 4, 5])
    expect(searchKind([FRIED, ROAST, LEG], '燒臘', ids, { kindOnly: true }).map((h) => h.food.id)).toEqual([3, 5, 4])
    expect(searchKind([ROAST, FRIED, LEG], '燒臘', ids, { kindOnly: true }).map((h) => h.food.id)).toEqual([3, 4, 5])
  })
  it('「燒臘 雞腿」：在那一類裡找，別類的雞腿便當不出；那一類對不到就照一般搜尋', () => {
    const ids = kindFoodIds('燒臘', STORES_OF, ROWS)
    expect(searchKind(FOODS, '雞腿', ids, { kindOnly: false }).map((h) => h.food.id)).toEqual([3])
    expect(searchKind(FOODS, '冬瓜茶', ids, { kindOnly: false }).map((h) => h.food.id)).toEqual([8])
    // 對照：不認店類時兩樣雞腿便當都出
    expect(searchFoods(FOODS, '雞腿').map((h) => h.food.id).sort()).toEqual([3, 5])
  })
})

describe('店類不是店：不記店家、只打店類不學叫法', () => {
  it('勾了不寫店家；打「手搖飲」勾接上的那樣不學叫法，打「手搖飲 半糖」照樣選好半糖', () => {
    const only = parseBox('手搖飲', [], null, KINDS)
    expect(foundItem(LATTE, { via: 'store' }, only)).toMatchObject({ vendor: null, alias: null })
    expect(foundItem(SHAKE, { via: 'name' }, only).alias).toBeNull()
    const half = parseBox('手搖飲 半糖', [], null, KINDS)
    expect(typedMods(TEA, { via: 'store' }, half).mods).toEqual(['sweet:half'])
  })
  it('「燒臘 油雞」勾燒臘油雞腿便當：不記店家（店類不是店），叫法照一般規則（打的是品名那段）', () => {
    const it0 = foundItem(LEG, { via: 'name' }, parseBox('燒臘 油雞', [], null, KINDS))
    expect(it0.vendor).toBeNull()
  })
})

describe('學店類（加入成功後）', () => {
  it('新店記的餐點，其他已知的店全是同一類 → 寫那一類（「阿華 油雞腿飯」→ 燒臘）', () => {
    expect(learnStoreKinds([{ vendor: '阿華', food: LEG }], STORES_OF, ROWS)).toEqual([{ name: '阿華', kind: '燒臘' }])
    // 燒臘油雞腿便當（十八燒）＋叉燒飯（立京燒臘，店名推的）也算同一類
    expect(learnStoreKinds([{ vendor: '阿華', food: LEG }, { vendor: '阿華', food: ROAST }], STORES_OF, ROWS)).toEqual([{ name: '阿華', kind: '燒臘' }])
  })
  it('不一致、沒有其他店、只有配菜主食 → 不寫', () => {
    expect(learnStoreKinds([{ vendor: '阿華', food: LEG }, { vendor: '阿華', food: LATTE }], STORES_OF, ROWS)).toEqual([])
    expect(learnStoreKinds([{ vendor: '阿華', food: FRIED }], STORES_OF, ROWS)).toEqual([])
    expect(learnStoreKinds([{ vendor: '阿華', food: EGG }, { vendor: '阿華', food: RICE }], STORES_OF, ROWS)).toEqual([])
  })
  it('其他店有一家不知道店類 → 不寫（下次再試）', () => {
    const of = foodStores(FOODS, [rec(3, '阿明')])
    expect(learnStoreKinds([{ vendor: '阿華', food: LEG }], of, ROWS)).toEqual([])
  })
  it('已有店類的店（有列、或店名含店類字）不學；沒記店家的不學；只算其他店（同一家不算）', () => {
    expect(learnStoreKinds([{ vendor: '可不可', food: LEG }], STORES_OF, ROWS)).toEqual([])
    expect(learnStoreKinds([{ vendor: '新燒臘店', food: LATTE }], STORES_OF, ROWS)).toEqual([])
    expect(learnStoreKinds([{ vendor: null, food: LEG }], STORES_OF, ROWS)).toEqual([])
    const own = foodStores([LEG], [rec(3, '阿華')])
    expect(learnStoreKinds([{ vendor: '阿 華', food: LEG }], own, ROWS)).toEqual([{ name: '阿 華', kind: '燒臘' }])
  })
})

/* 段 3a：stores.aliases（舊名字）。改店名、併店之後舊名字留在新那家；打舊名字、舊資料寫舊名字的都算那家。 */
describe('舊名字換正式店名（段 3a）', () => {
  const OLD: StoreRow[] = [
    { name: '7-ELEVEN', kind: '便利商店', aliases: ['7-11', 'seven'] },
    { name: '7-11', kind: '便利商店' }, // 舊版 App 背景學店類插回來的同名列：舊名字贏過它
    { name: 'Seven', kind: '速食', aliases: ['小七'] },
    { name: '全家', kind: '便利商店' },
  ]

  it('storeCanon：舊名字（照摺疊比：711、７－１１ 都算）換成正式店名；舊名字贏過同名的列；不認得的去前後空白照原樣', () => {
    const canon = storeCanon(OLD)
    expect(canon('7-11')).toBe('7-ELEVEN')
    expect(canon('711')).toBe('7-ELEVEN')
    expect(canon('７－１１')).toBe('7-ELEVEN')
    expect(canon('SEVEN')).toBe('7-ELEVEN')
    expect(canon(' 全家 ')).toBe('全家')
    expect(canon('萊爾富 ')).toBe('萊爾富')
  })

  it('canonStoreRows：店名是別家舊名字的列併進舊名字的主人（店類用主人的，它自己的舊名字也歸主人）', () => {
    const rows = canonStoreRows(OLD)
    expect(rows.map((r) => r.name)).toEqual(['7-ELEVEN', '全家'])
    expect(rows[0].kind).toBe('便利商店')
    expect(rows[0].aliases).toEqual(['7-11', 'seven', '小七'])
  })

  it('拿掉舊名字之後不再換', () => {
    const canon = storeCanon([{ name: '7-ELEVEN', kind: '便利商店', aliases: [] }])
    expect(canon('7-11')).toBe('7-11')
  })

  it('canonFood：店家與「店家 品名」叫法的店家段換正式店名，改寫後同名的去重；沒變回原物件', () => {
    const canon = storeCanon(OLD)
    const food = f(9, '茶葉蛋', '7-11', '配菜', ['7-11 滷蛋', '7-ELEVEN 滷蛋', '茶蛋'])
    expect(canonFood(food, canon)).toMatchObject({ vendor: '7-ELEVEN', aliases: ['7-ELEVEN 滷蛋', '茶蛋'] })
    const same = f(10, '拿鐵', '全家', '飲料', ['全家 咖啡'])
    expect(canonFood(same, canon)).toBe(same)
  })

  it('記一筆的搜尋認得舊名字：打「7-11 茶葉蛋」記在 7-ELEVEN', () => {
    const canon = storeCanon(OLD)
    const known = [...OLD.map((r) => r.name), ...OLD.flatMap((r) => r.aliases ?? [])]
    expect(parseBox('7-11 茶葉蛋', known, null, [], canon)).toEqual({ store: '7-ELEVEN', item: '茶葉蛋', storeOnly: false })
    expect(parseBox('711', known, null, [], canon)).toEqual({ store: '7-ELEVEN', item: '711', storeOnly: true })
  })
})

describe('canonRecords（晚餐建議、照上次記的回看紀錄）', () => {
  it('紀錄自己記的店家與帶出來的食物店家都換成正式店名；沒記的照留', () => {
    const canon = storeCanon([{ name: '7-ELEVEN', kind: '便利商店', aliases: ['7-11'] }])
    const rows = [
      { id: 1, vendor: '7-11', foods: { name: '茶葉蛋', vendor: null } },
      { id: 2, vendor: null, foods: { name: '大亨堡', vendor: '7-11' } },
      { id: 3, vendor: null, foods: null },
    ]
    expect(canonRecords(rows, canon)).toEqual([
      { id: 1, vendor: '7-ELEVEN', foods: { name: '茶葉蛋', vendor: null } },
      { id: 2, vendor: null, foods: { name: '大亨堡', vendor: '7-ELEVEN' } },
      { id: 3, vendor: null, foods: null },
    ])
  })
})
