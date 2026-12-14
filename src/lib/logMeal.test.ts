/* 記一筆的「這一餐」（spec「記一筆重做：兩個情境」，v2.167）。 */
import { describe, expect, it } from 'vitest'
import type { Food } from './api'
import { applyFix, draftFromTier, draftsFromItems, settleKcal, withDraftMods, withKcalInput } from './estimate'
import { hasHalfQty, parseBox, searchFoods, type LogRecord } from './logFind'
import { adoptMods, aiLibItem, aliasUpdates, lastRecords, draftIntake, foundItem, frequentRows, itemTotals, lastCombo, libIntake, fillMods, libItem, needsPick, onceIntake, pairCandidates, perServing, pickKey, pickUnpriced, rowOf, savePlan, typedMods, unsettled, waitWord, countLine, wantsPair, type DraftItem, type MealItem, type SavePlan } from './logMeal'
import { mealCombos } from './helpPick'
import { modsInText } from './portionMods'

/** 紀錄要記的條件：不建食物的（once）不記。 */
const modsOf = (p: SavePlan): string[] => (p.kind === 'once' ? [] : p.mods)

const food = (id: number, name: string, kcal: number, category: string | null, vendor: string | null = null, aliases: string[] = []): Food => ({
  id, name, vendor, kcal, protein: kcal / 20, fat: 1, carb: 2, category, aliases, category_manual: false, verified: true,
})
const WINTER = food(1, '冬瓜檸檬', 170, '飲料', '清心')
const WTEA = food(2, '冬瓜茶', 130, '飲料')
const EGG = food(5, '茶葉蛋', 70, '配菜')
const LATTE = food(6, '拿鐵', 150, '飲料', '全家')
const BOX = food(11, '雞胸餐盒', 380, '健康餐盒', '減醣廚房')
const MILK = food(15, '無糖豆漿', 90, '飲料', '全家')
const BANANA = food(17, '香蕉', 105, '點心')
const TEA = food(7, '手搖飲', 60, '飲料', null, ['麻古 紅萱波波'])
const ALL = [WINTER, WTEA, EGG, LATTE, BOX, MILK, BANANA, TEA]
const foodOf = (id: number) => ALL.find((f) => f.id === id)
const stores = ['全家', '7-11', '春陽', '麻古']
const q = (text: string) => parseBox(text, stores)

describe('勾了要記成什麼', () => {
  it('故事一：打「冬檸」勾冬瓜檸檬＝記你的叫法（加入成功後才加），品名不寫', () => {
    const it1 = foundItem(WINTER, {}, q('冬檸'))
    expect(it1.alias).toBe('冬檸')
    expect(it1.name).toBeNull()
  })
  it('有「店家 品名」別名的通用食物（蒜泥白肉便當＋親子園食堂、池上）：一列、叫法照食物本身判斷，沒打店名不記店家（v2.179）', () => {
    const PORK = food(154, '蒜泥白肉便當', 942, '便當', null, ['親子園食堂 蒜泥白肉便當', '池上 蒜泥白肉便當', '白肉飯'])
    // 搜尋結果真的拿去勾（不手造列）：只有一列
    const pick = (typed: string) => {
      const rows = searchFoods([PORK], typed)
      expect(rows).toHaveLength(1)
      const it0 = foundItem(PORK, rows[0], q(typed))
      return [it0.name, it0.alias, it0.vendor]
    }
    // 名字的一段、已經記住的叫法：本來就找得到，什麼都不記
    expect(pick('蒜泥白肉')).toEqual([null, null, null])
    expect(pick('白肉飯')).toEqual([null, null, null])
    // 字照順序、不連續：學成叫法
    expect(pick('蒜白便')).toEqual([null, '蒜白便', null])
    // 只打店家對到：不學
    expect(pick('親子園')).toEqual([null, null, null])
  })
  it('打「拿鐵」勾拿鐵：本來就完全符合，不記叫法', () => {
    expect(foundItem(LATTE, {}, q('拿鐵')).alias).toBeNull()
  })
  it('只靠店家對到的（「八方」勾八方的鍋貼、「全」勾全家的豆漿、「麻古紅」勾麻古別名的手搖飲）、店家＋品名連著打（「全家豆漿」）：不學叫法', () => {
    const GUOTIE = food(30, '鍋貼', 300, '水餃鍋貼', '八方')
    const g = foundItem(GUOTIE, { via: 'store' }, q('八方'))
    expect([g.name, g.alias]).toEqual([null, null])
    const m = foundItem(MILK, { via: 'store' }, q('全'))
    expect([m.name, m.alias, m.vendor]).toEqual([null, null, null])
    const t = foundItem(TEA, { via: 'store' }, q('麻古紅'))
    expect([t.name, t.vendor, t.alias]).toEqual([null, null, null])
    const d = foundItem(MILK, { via: 'name' }, q('全家豆漿'))
    expect([d.name, d.alias]).toEqual([null, null])
  })
  it('打「冬瓜」勾冬瓜茶、打「雞胸」勾雞胸餐盒：整串是它名字的一段、本來就找得到，不記叫法', () => {
    for (const [typed, f] of [['冬瓜', WTEA], ['雞胸', BOX]] as const) {
      const it0 = foundItem(f, {}, q(typed))
      expect([it0.alias, it0.name]).toEqual([null, null])
    }
  })
  it('故事二：打「全家 茶葉蛋」勾茶葉蛋＝紀錄店家記全家（食物本身沒店家也照記），食品庫不動、不記叫法', () => {
    const it2 = foundItem(EGG, {}, q('全家 茶葉蛋'))
    expect([it2.vendor, it2.name, it2.alias]).toEqual(['全家', null, null])
  })
  it('改 v2.161：食物本身有店家（7-11 的）時，框裡打的店家照樣記在紀錄上', () => {
    const seven = { ...EGG, vendor: '7-11' }
    expect(foundItem(seven, {}, q('全家 茶葉蛋')).vendor).toBe('全家')
    // 跟食物本身一樣的店家不重複寫
    expect(foundItem(seven, {}, q('711 茶葉蛋')).vendor).toBeNull()
  })
  it('故事三改 v2.179：打「春陽 冬瓜檸檬」勾冬瓜茶＝不再代替，打的字收成冬瓜茶的叫法、紀錄不寫品名、店家記春陽', () => {
    const it3 = foundItem(WTEA, {}, q('春陽 冬瓜檸檬'))
    expect([it3.name, it3.vendor, it3.alias]).toEqual([null, '春陽', '冬瓜檸檬'])
    const row = libIntake(it3, WTEA, 'dinner', '2026-11-25')
    expect([row.name, row.vendor, row.kcal, row.food_id]).toEqual([null, '春陽', 130, 2])
    // 叫法的規則照收：滿 50 個、含頓號的不收
    expect(foundItem({ ...WTEA, aliases: Array.from({ length: 50 }, (_, i) => `a${i}`) }, {}, q('冬瓜檸檬')).alias).toBeNull()
    expect(foundItem(WTEA, {}, q('冬瓜、檸檬')).alias).toBeNull()
  })
  it('打的字含空白不學（review）：按掉「在 大杯 買」勾拿鐵、「全家 大杯 拿鐵」勾拿鐵——學了「大杯」會變成記過的店家', () => {
    expect(foundItem(LATTE, {}, parseBox('大杯 拿鐵', stores, '大杯')).alias).toBeNull()
    const it0 = foundItem(LATTE, {}, q('全家 大杯 拿鐵'))
    expect([it0.vendor, it0.alias]).toEqual([null, null])
    expect(aiLibItem(LATTE, null, null, '大杯 拿鐵').alias).toBeNull()
  })
  it('收的那段（拿掉份量字）本來就找得到不學（review）：「白飯兩碗」勾白飯一碗不收「白飯」', () => {
    const RICE = food(40, '白飯一碗', 280, '其他')
    expect(foundItem(RICE, {}, q('白飯兩碗')).alias).toBeNull()
    expect(aiLibItem(RICE, null, null, '白飯兩碗').alias).toBeNull()
  })
  it('打的字有條件字（使用者 2026-12-04）：「去皮雞腿便當」勾雞腿便當＝直接選好去皮、不學叫法；「冬瓜檸檬半糖」勾冬瓜茶＝半糖、只學「冬瓜檸檬」', () => {
    const LEG = food(41, '雞腿便當', 850, '便當')
    const it0 = foundItem(LEG, {}, q('去皮雞腿便當'))
    expect([it0.mods, it0.alias]).toEqual([['skin:off'], null])
    expect(aiLibItem(LEG, null, null, '去皮雞腿便當').alias).toBeNull()
    // 少飯也是條件字；兩個一起打兩個都選
    expect(foundItem(LEG, {}, q('雞腿便當少飯去皮')).mods).toEqual(['rice:less', 'skin:off'])
    const it1 = foundItem(WTEA, {}, q('冬瓜檸檬半糖'))
    expect([it1.mods, it1.alias]).toEqual([['sweet:half'], '冬瓜檸檬'])
    // 這樣食物不適用的條件字不選，但字照樣拿掉、不收成叫法（雞胸餐盒沒有皮可去，review 第三輪）
    expect(modsInText('去皮雞胸', BOX)).toEqual({ mods: [], clear: [], rest: '雞胸' })
    const it2 = foundItem(BOX, {}, q('去皮雞胸便當'))
    expect([it2.mods, it2.alias]).toEqual([[], '雞胸便當'])
  })
  it('框裡「紅茶 半糖」：半糖是條件字不是品名、紅茶不是店名（review）', () => {
    const BLACK = food(42, '紅茶', 100, '飲料')
    const it0 = foundItem(BLACK, {}, q('紅茶 半糖'))
    expect([it0.mods, it0.vendor, it0.alias]).toEqual([['sweet:half'], null, null])
  })
  it('條件字放前面、品名是無糖的（review 第二輪）：「去皮 雞腿便當」選好去皮、店家空；無糖豆漿打「豆漿半糖」＝半糖、不學叫法', () => {
    const LEG2 = food(44, '雞腿便當', 800, '便當')
    const a = foundItem(LEG2, {}, q('去皮 雞腿便當'))
    expect([a.mods, a.vendor, a.alias]).toEqual([['skin:off'], null, null])
    const b = foundItem(MILK, {}, q('豆漿半糖'))
    expect([b.mods, b.alias]).toEqual([['sweet:half'], null])
  })
  it('打了無糖、大杯（沒調的字）：不學叫法、不選代碼，交給畫面把那一組的照上次拿掉（review）', () => {
    const GREEN = food(43, '綠茶', 30, '飲料')
    const it0 = foundItem(GREEN, {}, q('綠茶無糖'))
    expect([it0.mods, it0.alias]).toEqual([[], null])
    expect(typedMods(GREEN, {}, q('大杯綠茶半糖'))).toEqual({ mods: ['sweet:half'], clear: ['cup'] })
    // 只靠店家對到、整串只是店名：打的字不算
    expect(typedMods(GREEN, { via: 'store' }, q('無糖'))).toEqual({ mods: [], clear: [] })
  })
  it('只打店名（整串是店名）：店家照記，不學叫法', () => {
    const it4 = foundItem(MILK, {}, q('全家'))
    expect([it4.name, it4.alias, it4.vendor]).toEqual([null, null, null])
    const it5 = foundItem(EGG, {}, q('全家'))
    expect(it5.vendor).toBe('全家')
  })
  it('靠「店家 品名」別名的品名段對到：本來就找得到，不學、不寫品名；沒打店名不記別名的店家（v2.179）', () => {
    const [row] = searchFoods([TEA], '紅萱')
    const it6 = foundItem(TEA, row, q('紅萱'))
    expect([it6.name, it6.vendor, it6.alias]).toEqual([null, null, null])
  })
  it('身分：同一樣東西同一個 key（品名、店家跟食物一樣的當沒寫）', () => {
    expect(pickKey(LATTE, '拿鐵', '全家')).toBe(pickKey(LATTE, null, null))
    expect(pickKey(EGG, null, '全家')).not.toBe(pickKey(EGG, null, null))
    expect(libItem(EGG, { vendor: ' 全家 ' }).key).toBe(pickKey(EGG, null, '全家'))
  })
})

describe('AI 回的品名完全對到食品庫（照舊換成那一筆）', () => {
  it('打的品名跟它不同：記成叫法；店家照框裡的店名', () => {
    const it1 = aiLibItem(WINTER, null, '春陽', '冬檸')
    expect([it1.foodId, it1.alias, it1.vendor, it1.name]).toEqual([1, '冬檸', '春陽', null])
  })
  it('打的就是它、是它名字的一段、或 AI 一次回好幾樣（typed 是 null）：不記叫法', () => {
    expect(aiLibItem(WINTER, null, null, '冬瓜檸檬').alias).toBeNull()
    expect(aiLibItem(WINTER, null, null, '冬瓜').alias).toBeNull()
    expect(aiLibItem(WINTER, null, null, null).alias).toBeNull()
  })
  it('靠「店家 品名」別名對上的：照別名記店家（框裡的店名優先），品名不寫（v2.179）', () => {
    const a = aiLibItem(TEA, { item: '紅萱波波', vendor: '麻古' }, null, '紅萱')
    expect([a.name, a.vendor, a.alias]).toEqual([null, '麻古', null])
    expect(aiLibItem(TEA, { item: '紅萱波波', vendor: '麻古' }, '青山', null).vendor).toBe('青山')
  })
  it('改用相近那一筆時帶過去的條件：那一筆的類型有給 AI 微調才帶，照它正規化', () => {
    const d = { mods: ['sweet:slight', 'top:pearl'] }
    expect(adoptMods(d, WINTER)).toEqual(['sweet:slight', 'top:pearl'])
    expect(adoptMods(d, BOX)).toEqual([])
    expect(adoptMods(d, EGG)).toEqual([])
    expect(adoptMods({ mods: ['skin:off'] }, food(30, '雞腿堡', 500, '速食'))).toEqual([])
    expect(adoptMods(d, { ...WINTER, category: null })).toEqual([])
    // 自己加的選項：AI 那一列按的、換到這一筆套不上的丟掉（留著會變成解不出來的代碼，整個微調收起）；套得上的照帶
    const size = { id: 1, name: '大小', choose: 'one' as const, baseLabel: '中', scope: 'food' as const, scopeValue: null, options: [{ id: 11, label: '大', factor: 1.2, m: null, verified: false }] }
    const names = new Map([[11, { label: '大', kind: 'one' as const }]])
    expect(adoptMods({ mods: ['sweet:slight', 'x:11'] }, WINTER)).toEqual(['sweet:slight'])
    expect(adoptMods({ mods: ['sweet:slight', 'x:11'] }, { ...WINTER, custom: { groups: [size], picks: [], names } })).toEqual(['sweet:slight', 'x:11'])
  })
  it('份數照 AI 回的（「兩杯」）：紀錄的單份快照照食品庫那一筆套條件、份數 2', () => {
    const two = aiLibItem(WTEA, null, null, null, ['sweet:half'], 2)
    expect([two.qty, two.qtyDraft, two.mods]).toEqual([2, '2', ['sweet:half']])
    expect(libIntake(two, WTEA, 'dinner', '2026-11-25')).toMatchObject({ qty: 2, kcal: 130 + 99, mods: ['sweet:half'] })
    expect(itemTotals(two, foodOf)?.kcal).toBe((130 + 99) * 2)
    expect(aiLibItem(TEA, { item: '紅萱波波', vendor: '麻古' }, null, null, [], 3).qty).toBe(3)
  })
  it('帶上 AI 的條件（第三段）：照那一筆正規化，不適用的丟掉；別名列也帶', () => {
    expect(aiLibItem(WTEA, null, null, null, ['sweet:half', 'rice:half']).mods).toEqual(['sweet:half'])
    expect(aiLibItem(TEA, { item: '紅萱波波', vendor: '麻古' }, null, null, ['cup:m']).mods).toEqual(['cup:m'])
    expect(aiLibItem(EGG, null, null, null, ['sweet:half']).mods).toEqual([])
  })
})

describe('寫入', () => {
  it('食品庫的一樣：單份快照套過微調、份數、微調代碼；沒調不帶 mods', () => {
    const cup = libItem({ ...WTEA, kcal: 165, protein: 0, fat: 0, carb: 41 }, { mods: ['cup:m'], qty: 2 })
    const row = libIntake(cup, { ...WTEA, kcal: 165, protein: 0, fat: 0, carb: 41 }, 'lunch', '2026-11-25')
    expect(row.qty).toBe(2)
    expect(row.kcal).toBeCloseTo(165 * 0.7, 0)
    expect(row.mods).toEqual(['cup:m'])
    expect('mods' in libIntake(libItem(EGG), EGG, 'lunch', '2026-11-25')).toBe(false)
  })
  it('合計＝份數 × 單份；還在估的沒有數字，擋加入', () => {
    const items: MealItem[] = [libItem(EGG, { qty: 2 }), { id: 'x', kind: 'est', text: '冬瓜檸檬', store: null, status: 'busy', startedAt: 0 }]
    expect(itemTotals(items[0], foodOf)?.kcal).toBe(140)
    expect(itemTotals(items[1], foodOf)).toBeNull()
    expect(unsettled(items)).toBe(1)
  })
  it('幾樣幾卡（F18）：還在估的算進樣數、不算進卡數；全部都在估不寫卡；有估不出來的叫「沒估好」', () => {
    const busy: MealItem = { id: 'b', kind: 'est', text: '冬瓜檸檬', store: null, status: 'busy', startedAt: 0 }
    const failed: MealItem = { id: 'f', kind: 'est', text: '雞排', store: null, status: 'error', startedAt: null }
    const egg = libItem(EGG, { qty: 2 })
    expect(countLine(1, 140, [egg], ' · ')).toBe('1 樣 · 140 卡')
    expect(countLine(0, 0, [busy], ' · ')).toBe('1 樣估算中')
    expect(countLine(1, 140.4, [egg, busy], ' · ')).toBe('2 樣 · 估好的 140 卡（1 樣估算中）')
    expect(countLine(1, 140, [egg, busy, failed], ' ')).toBe('3 樣 估好的 140 卡（2 樣沒估好）')
    // aria-label 寫「大卡」（DESIGN「熱量單位」）
    expect(countLine(1, 140, [egg], '，', '大卡')).toBe('1 樣，140 大卡')
    expect(countLine(1, 140, [egg, busy], '，', '大卡')).toBe('2 樣，估好的 140 大卡（1 樣估算中）')
    expect(waitWord([egg, busy])).toBe('估算中')
    expect(waitWord([busy, failed])).toBe('沒估好')
  })
})

describe('估好一律存進食品庫（AC 5）', () => {
  const [ai] = draftsFromItems([{ name: '冬瓜檸檬', kcal: 210, kcal_low: 180, kcal_high: 260, protein_g: 0, fat_g: 0, carb_g: 52, assumption: null, category: null, mods: [], qty: 1 }], '冬瓜檸檬')
  const draft = (typed: string | null, d = ai): DraftItem => ({ id: 'd', kind: 'draft', draft: d, qty: 1, qtyDraft: '1', vendor: '春陽', typed, saved: null })
  it('食品庫沒有同名：建一筆（粗估）；打的跟 AI 名字一樣不加別名', () => {
    const p = savePlan(draft('冬瓜檸檬'), 'dinner', [WTEA], new Map())
    expect(p).toEqual({ kind: 'create', food: { name: '冬瓜檸檬', vendor: null, kcal: 210, protein: 0, fat: 0, carb: 52, verified: false }, mods: [] })
  })
  it('打的是 AI 名字的一段（「冬瓜」→冬瓜檸檬）：本來就找得到，不加別名', () => {
    const p = savePlan(draft('冬瓜'), 'dinner', [WTEA], new Map())
    expect(p.kind === 'create' && p.food.aliases).toBeUndefined()
  })
  it('打的品名跟 AI 名字不同：打的記成新那筆的別名；店名不進名字也不進別名', () => {
    const p = savePlan(draft('冬檸'), 'dinner', [WTEA], new Map())
    expect(p.kind === 'create' && p.food.aliases).toEqual(['冬檸'])
    expect(p.kind === 'create' && p.food.name).toBe('冬瓜檸檬')
  })
  it('食品庫已有同名：不另建，別名加到那一筆；紀錄照 AI 數字、店家照店名', () => {
    const p = savePlan(draft('冬檸'), 'dinner', [WINTER], new Map())
    expect(p).toEqual({ kind: 'existing', foodId: 1, alias: '冬檸', mods: [] })
    const row = draftIntake(draft('冬檸'), 1, 'dinner', '2026-11-25')
    expect([row.food_id, row.kcal, row.vendor, row.name]).toEqual([1, 210, '春陽', null])
  })
  it('打的字帶份量、或是「X的＋品名」：不收別名（v2.177，「麵線糊半碗」「克莉絲塔的蛋塔一顆」曾被原樣收進別名）', () => {
    const [noodle] = draftsFromItems([{ name: '麵線糊', kcal: 130, kcal_low: 100, kcal_high: 160, protein_g: 4, fat_g: 3, carb_g: 21, assumption: null, category: null, mods: [], qty: 1 }], '麵線糊半碗')
    // 半份不建食物，也就沒有別名可收
    expect(savePlan(draft('麵線糊半碗', noodle), 'dinner', [], new Map())).toMatchObject({ kind: 'once' })
    const [tart] = draftsFromItems([{ name: '蛋塔', kcal: 180, kcal_low: 150, kcal_high: 210, protein_g: 3, fat_g: 10, carb_g: 20, assumption: null, category: null, mods: [], qty: 1 }], '克莉絲塔的蛋塔一顆')
    const t = savePlan(draft('克莉絲塔的蛋塔一顆', tart), 'dinner', [], new Map())
    expect(t.kind === 'create' && t.food.aliases).toBeUndefined()
  })
  it('打的是半份（「麵線糊半碗」「麵線糊一碗半」「麵線糊一半」）：不建食物、只記這一次（段 2 乙），類型照 AI 估回的，也不收別名（v2.177）', () => {
    const [noodle] = draftsFromItems([{ name: '麵線糊', kcal: 130, kcal_low: 100, kcal_high: 160, protein_g: 4, fat_g: 3, carb_g: 21, assumption: null, category: '麵食', mods: [], qty: 1 }], '麵線糊半碗')
    for (const typed of ['麵線糊半碗', '麵線糊一碗半', '麵線糊一半']) {
      expect(savePlan(draft(typed, noodle), 'dinner', [], new Map()), typed).toEqual({ kind: 'once', name: '麵線糊', category: '麵食' })
    }
    // AI 沒給名字：品名用打的字拿掉份量
    expect(savePlan(draft('麵線糊半碗', { ...noodle, name: '' }), 'dinner', [], new Map())).toMatchObject({ kind: 'once', name: '麵線糊' })
    // 食品庫已有同名（一碗 260）：掛到那一筆、記 AI 的半碗數字，不另建
    const RICE_NOODLE = food(166, '麵線糊', 260, null)
    expect(savePlan(draft('麵線糊半碗', noodle), 'dinner', [RICE_NOODLE], new Map())).toEqual({ kind: 'existing', foodId: 166, alias: null, mods: [] })
    // 一碗、半熟蛋：不算半份，照常存
    expect(savePlan(draft('麵線糊一碗', noodle), 'dinner', [], new Map())).toMatchObject({ kind: 'create', food: { name: '麵線糊', kcal: 130 } })
    expect(hasHalfQty('半熟蛋')).toBe(false)
    // 不在結尾、數字寫法也認（review）；甜度冰塊的「半」不算
    for (const t of ['半碗麵線糊', '半個便當', '麵線糊0.5碗', '麵線糊 1/2 碗', '滷肉飯一碗半', '珍奶喝一半']) expect(hasHalfQty(t), t).toBe(true)
    for (const t of ['珍奶大杯半糖', '紅茶一杯半冰', '半筋半肉牛肉麵', '半糖綠茶', '麵線糊一碗']) expect(hasHalfQty(t), t).toBe(false)
  })
  it('「X的＋品名」：X 是記過的店家才記店家，不認得的不記店家、也不學別名；份量字不進叫法，半份不學（v2.177、v2.179）', () => {
    const TART = food(40, '蛋塔', 180, '點心')
    const pick = foundItem(TART, {}, q('克莉絲塔的蛋塔一顆'))
    expect([pick.name, pick.vendor, pick.alias]).toEqual([null, null, null])
    const ai = aiLibItem(TART, null, null, '克莉絲塔的蛋塔一顆')
    expect([ai.vendor, ai.alias]).toEqual([null, null])
    // 記過的店家：照「店名 品名」那套記
    expect(foundItem(TART, {}, q('春陽的蛋塔')).vendor).toBe('春陽')
    expect(foundItem(TART, {}, q('全家 克莉絲塔的蛋塔')).vendor).toBe('全家')
    // 對不上收成叫法：不含份量字、不寫品名
    const sub = foundItem(WTEA, {}, q('冬瓜鮮奶兩杯'))
    expect([sub.name, sub.alias]).toEqual([null, '冬瓜鮮奶'])
    // 半份不是它的另一個名字：「白飯半碗」勾白飯一碗不學（否則「白飯」會變成一碗那筆的叫法）
    const RICE = food(129, '白飯一碗', 280, '配菜')
    const half = foundItem(RICE, {}, q('白飯半碗'))
    expect([half.name, half.alias]).toEqual([null, null])
  })
  it('同一次加入兩樣同名的：第一樣建好後放進比對清單，第二樣照同名已有、不另建', () => {
    const first = savePlan(draft(null), 'dinner', [WTEA], new Map())
    expect(first.kind).toBe('create')
    const created = { ...WINTER, id: 999, vendor: null }
    expect(savePlan(draft(null), 'dinner', [WTEA, created], new Map())).toEqual({ kind: 'existing', foodId: 999, alias: null, mods: [] })
  })
  it('只記熱量的不建食物（段 2 乙）：品名照預設名規則、類型留空', () => {
    const p = savePlan(draft(null, draftFromTier('normal')), 'dinner', [], new Map())
    expect(p).toEqual({ kind: 'once', name: '晚餐（一般正餐）', category: null })
    // 自己打了品名就用打的
    expect(savePlan(draft(null, { ...draftFromTier('normal'), name: ' 喜酒 ' }), 'dinner', [], new Map())).toEqual({ kind: 'once', name: '喜酒', category: null })
  })
  it('不建食物的寫進紀錄：food_id 空、自帶品名與類型、數字照畫面上的、店家照框裡的；沒有類型就不帶這欄、不記條件', () => {
    const [noodle] = draftsFromItems([{ name: '麵線糊', kcal: 130, kcal_low: 100, kcal_high: 160, protein_g: 4, fat_g: 3, carb_g: 21, assumption: null, category: '麵食', mods: [], qty: 1 }], '麵線糊半碗')
    const half: DraftItem = { ...draft('麵線糊半碗', noodle), vendor: '大和麵食館', qty: 2, qtyDraft: '2' }
    expect(onceIntake(half, { name: '麵線糊', category: '麵食' }, 'lunch', '2026-12-09')).toEqual({
      eaten_on: '2026-12-09', meal: 'lunch', food_id: null, qty: 2, kcal: 130, protein: 4, fat: 3, carb: 21, name: '麵線糊', category: '麵食', vendor: '大和麵食館',
    })
    const kcalOnly: DraftItem = { ...draft(null, draftFromTier('normal')), vendor: null }
    const row = onceIntake(kcalOnly, { name: '晚餐（一般正餐）', category: null }, 'dinner', '2026-12-09')
    expect([row.food_id, row.name, 'category' in row, 'vendor' in row, 'mods' in row]).toEqual([null, '晚餐（一般正餐）', false, false, false])
  })
  it('別名依序加到同一筆；滿了、重複的跳過', () => {
    const full = { ...WINTER, aliases: Array.from({ length: 49 }, (_, i) => `x${i}`) }
    const m = aliasUpdates([{ foodId: 1, alias: '冬檸' }, { foodId: 1, alias: '冬檸' }, { foodId: 1, alias: '再一個' }], () => full)
    expect(m.get(1)).toEqual([...full.aliases, '冬檸'])
  })
})

describe('AI 依類型給微調：存基準、記條件（第三段）', () => {
  // 冬瓜檸檬大杯全糖 330 卡：基準＝大杯無糖 150 卡；改微糖＝150 ＋ 45 × 0.35 × 4 ＝ 213 卡
  const [ai] = draftsFromItems([{ name: '冬瓜檸檬', kcal: 330, kcal_low: 280, kcal_high: 380, protein_g: 0, fat_g: 0, carb_g: 82, assumption: '大杯全糖', category: '飲料', mods: ['sweet:full'], qty: 1 }], '冬瓜檸檬')
  const draft = (d = ai, typed: string | null = '冬瓜檸檬'): DraftItem => ({ id: 'd', kind: 'draft', draft: d, qty: 1, qtyDraft: '1', vendor: '春陽', typed, saved: null })
  const slight = withDraftMods(ai, ['sweet:slight'])

  it('新建的那一筆存基準（大杯無糖）與 AI 說的類型；紀錄記現在選的條件、數字照畫面上的', () => {
    const p = savePlan(draft(slight), 'dinner', [WTEA], new Map())
    expect(p).toEqual({ kind: 'create', food: { name: '冬瓜檸檬', vendor: null, kcal: 150, protein: 0, fat: 0, carb: 37, verified: false, category: '飲料' }, mods: ['sweet:slight'] })
    const row = draftIntake(draft(slight), 999, 'dinner', '2026-11-25', modsOf(p))
    expect([row.kcal, row.carb, row.mods]).toEqual([213, 52.8, ['sweet:slight']])
  })
  it('兩杯：食物存一份的基準、紀錄份數 2＋一份的快照（不乘兩次）', () => {
    const two: DraftItem = { ...draft(slight), qty: 2, qtyDraft: '2' }
    const p = savePlan(two, 'dinner', [WTEA], new Map())
    expect(p).toMatchObject({ kind: 'create', mods: ['sweet:slight'], food: { kcal: 150, carb: 37 } })
    expect(draftIntake(two, 999, 'dinner', '2026-11-25', modsOf(p))).toMatchObject({ qty: 2, kcal: 213, mods: ['sweet:slight'] })
    expect(itemTotals(two, foodOf)?.kcal).toBe(426)
  })
  it('沒改條件：照 AI 的假設記（全糖），數字是 AI 給的', () => {
    const p = savePlan(draft(), 'dinner', [WTEA], new Map())
    expect(modsOf(p)).toEqual(['sweet:full'])
    expect(p.kind === 'create' && p.food.kcal).toBe(150)
    expect(draftIntake(draft(), 999, 'dinner', '2026-11-25', modsOf(p))).toMatchObject({ kcal: 330, mods: ['sweet:full'] })
  })
  it('沒有基準（修正過）：照畫面上的數字存、不記條件；類型照存', () => {
    const fixed = applyFix(ai, { name: '冬瓜檸檬', kcal: 200, kcal_low: 180, kcal_high: 220, protein_g: 0, fat_g: 0, carb_g: 50, assumption: '微糖', category: null, mods: [], qty: 1 }, '微糖')
    const p = savePlan(draft(fixed), 'dinner', [WTEA], new Map())
    expect(p).toEqual({ kind: 'create', food: { name: '冬瓜檸檬', vendor: null, kcal: 200, protein: 0, fat: 0, carb: 50, verified: false, category: '飲料' }, mods: [] })
    expect('mods' in draftIntake(draft(fixed), 999, 'dinner', '2026-11-25', modsOf(p))).toBe(false)
  })
  it('食品庫已有同名：不另建、紀錄照畫面上的數字、不記條件（那一筆不是這次的基準，記了重播時會重複算）', () => {
    const p = savePlan(draft(slight), 'dinner', [WINTER], new Map())
    expect(p).toEqual({ kind: 'existing', foodId: 1, alias: null, mods: [] })
    expect(draftIntake(draft(slight), 1, 'dinner', '2026-11-25', modsOf(p))).toMatchObject({ kcal: 213 })
    // 同一次加入剛建的那一筆（存的是基準）也一樣不記
    const created = { ...WINTER, id: 999, vendor: null, kcal: 150, carb: 37 }
    expect(modsOf(savePlan(draft(slight), 'dinner', [created], new Map()))).toEqual([])
  })
  it('手改熱量還沒失焦（基準還沒重新反推）：基準跟畫面上的數字對不上，照畫面上的數字存、不記條件', () => {
    const typed = withKcalInput(ai, '400')
    const p = savePlan(draft(typed), 'dinner', [WTEA], new Map())
    expect(p).toMatchObject({ kind: 'create', mods: [], food: { kcal: 400 } })
    const settled = savePlan(draft(settleKcal(typed)), 'dinner', [WTEA], new Map())
    expect(settled).toMatchObject({ kind: 'create', mods: ['sweet:full'], food: { kcal: 220 } })
  })
  it('存的品名讓條件不適用了（改了品名、不再有「麵」）：退回照畫面上的數字存、不記條件', () => {
    const [noodle] = draftsFromItems([{ name: '牛肉麵', kcal: 800, kcal_low: 700, kcal_high: 900, protein_g: 35, fat_g: 25, carb_g: 105, assumption: '加麵', category: '麵食', mods: ['noodle:more'], qty: 1 }], '牛肉麵')
    const renamed = { ...noodle, name: '牛肉湯' }
    const p = savePlan(draft(renamed, null), 'dinner', [], new Map())
    expect(p).toMatchObject({ kind: 'create', mods: [], food: { name: '牛肉湯', kcal: 800, category: '麵食' } })
  })
})

describe('常吃、整組、搭配卡', () => {
  const rec = (eaten_on: string | undefined, meal: string, food_id: number | null, extra: Partial<LogRecord> = {}): LogRecord => ({ eaten_on, meal, food_id, qty: 1, mods: [], name: null, vendor: null, ...extra })
  // 2026-11-25 是週三；11/24 週二、11/22 週日
  const records: LogRecord[] = [
    rec('2026-11-24', 'dinner', 11),
    rec('2026-11-24', 'dinner', 15),
    rec('2026-11-22', 'dinner', 5),
    rec('2026-11-22', 'dinner', 17),
    rec('2026-11-20', 'dinner', 11, { qty: 2 }),
    rec('2026-11-20', 'dinner', 15),
    rec('2026-11-19', 'dinner', 11),
    rec('2026-11-19', 'dinner', 17),
    rec('2026-11-18', 'lunch', 11),
    rec('2026-11-18', 'lunch', 6),
  ]
  it('常吃：這一餐出現次數最多的在前，帶最近一次的份量；最多 max 樣', () => {
    const rows = frequentRows(records, 'dinner', foodOf)
    expect(rows.map((r) => [r.food.id, r.qty])).toEqual([[11, 1], [15, 1], [17, 1], [5, 1]])
    expect(frequentRows(records, 'dinner', foodOf, 2)).toHaveLength(2)
  })
  it('每一樣最近一次的紀錄（不分餐別）：搜尋勾的也照上次的微調', () => {
    const last = lastRecords([rec('2026-11-24', 'lunch', 15, { mods: ['cup:m'] }), rec('2026-11-20', 'dinner', 15)], foodOf)
    expect(last.get(pickKey(MILK, null, null))?.mods).toEqual(['cup:m'])
    expect(last.size).toBe(1)
  })
  it('整組：上一個同類日（週三找平日→週二）的這一餐整組；假日找假日（週六找週日那組）', () => {
    // 紀錄由新到舊，同一天後記的在前；整組照當天記的順序（先記的在前）
    expect(lastCombo(records, 'dinner', '2026-11-25', foodOf)?.rows.map((r) => r.food.id)).toEqual([15, 11])
    expect(lastCombo(records, 'dinner', '2026-11-28', foodOf)?.rows.map((r) => r.food.id)).toEqual([17, 5])
  })
  it('整組少於兩樣、沒有日期的舊資料不算', () => {
    expect(lastCombo([rec('2026-11-24', 'dinner', 11)], 'dinner', '2026-11-25', foodOf)).toBeNull()
    expect(lastCombo([rec(undefined, 'dinner', 11), rec(undefined, 'dinner', 15)], 'dinner', '2026-11-25', foodOf)).toBeNull()
  })
  it('搭配卡：這一餐有正餐類、沒飲料才出', () => {
    expect(wantsPair(['健康餐盒'])).toBe(true)
    expect(wantsPair(['健康餐盒', '飲料'])).toBe(false)
    expect(wantsPair(['點心'])).toBe(false)
  })
  it('搭配卡候選：跟這一餐裡的東西同一餐出現過的飲料、點心，照次數；放不進剩下額度的不列；已經有的不列', () => {
    const rows = pairCandidates(records, new Set([11]), foodOf, { exclude: new Set(), room: 500 })
    // 雞胸餐盒跟豆漿一起 2 次、香蕉 1 次、拿鐵 1 次（午餐）
    expect(rows.map((r) => r.food.id)).toEqual([15, 17, 6])
    expect(pairCandidates(records, new Set([11]), foodOf, { exclude: new Set(), room: 100 }).map((r) => r.food.id)).toEqual([15])
    expect(pairCandidates(records, new Set([11]), foodOf, { exclude: new Set([pickKey(MILK, null, null)]), room: 500 }).map((r) => r.food.id)).toEqual([17, 6])
    expect(pairCandidates(records, new Set([11]), foodOf, { exclude: new Set(), room: 500, max: 1 })).toHaveLength(1)
  })
  it('不指食物的紀錄（food_id 空，段 2 乙）：不進常吃、照上次、整組、搭配卡', () => {
    const once = (date: string, extra: Partial<LogRecord> = {}) => rec(date, 'dinner', null, { name: '晚餐 約 600 卡', ...extra })
    const withOnce = [once('2026-11-24'), once('2026-11-24'), once('2026-11-24'), ...records]
    expect(frequentRows(withOnce, 'dinner', foodOf).map((r) => r.food.id)).toEqual([11, 15, 17, 5])
    expect(lastRecords(withOnce, foodOf).size).toBe(lastRecords(records, foodOf).size)
    // 整組：那天剩一樣就不算整組（不會把一次性的那筆算成第二樣）
    expect(lastCombo([rec('2026-11-24', 'dinner', 11), once('2026-11-24')], 'dinner', '2026-11-25', foodOf)).toBeNull()
    expect(lastCombo(withOnce, 'dinner', '2026-11-25', foodOf)?.rows.map((r) => r.food.id)).toEqual([15, 11])
    // 搭配卡：跟雞胸餐盒同一餐的一次性紀錄不算候選，也不讓那一餐算成「有這一餐的東西」
    expect(pairCandidates(withOnce, new Set([11]), foodOf, { exclude: new Set(), room: 500 }).map((r) => r.food.id)).toEqual([15, 17, 6])
    expect(pairCandidates([once('2026-11-23'), rec('2026-11-23', 'dinner', 15)], new Set([11]), foodOf, { exclude: new Set(), room: 500 })).toEqual([])
  })
})

describe('fillMods：批次 insert 的 mods 是 not null', () => {
  const row = (mods?: string[]) => ({ eaten_on: '2026-12-09', meal: 'lunch' as const, food_id: 1, qty: 1, kcal: 1, protein: 1, fat: 1, carb: 1, name: null, ...(mods ? { mods } : {}) })
  it('有的列有微調、有的沒有：沒有的補成空陣列，有的不動', () => {
    const out = fillMods([row(['sweet:half']), row()])
    expect(out.map((r) => r.mods)).toEqual([['sweet:half'], []])
  })
  it('全都沒有或全都有：原樣回傳同一個陣列，不改既有的送出內容', () => {
    const none = [row(), row()]
    const all = [row(['cup:m']), row(['top:pearl'])]
    expect(fillMods(none)).toBe(none)
    expect(fillMods(all)).toBe(all)
    expect(fillMods(none).every((r) => !('mods' in r))).toBe(true)
  })
})

describe('挑料：舊紀錄照當時存的數字（spec「挑料」舊紀錄那條）', () => {
  // 滷味（id 89）改成 0 卡的空的底之後；以前記的是 384 卡、沒有挑料代碼
  const LUWEI = { ...food(89, '滷味', 0, '小吃'), fat: 0, carb: 0 }
  const LUWEI_OLD = food(89, '滷味', 384, '小吃')
  const OLD = { kcal: 384, protein: 19.2, fat: 1, carb: 2 }
  const rec = (eaten_on: string, extra: Partial<LogRecord> = {}): LogRecord => ({ eaten_on, meal: 'dinner', food_id: 89, qty: 1, mods: [], name: null, vendor: null, ...OLD, ...extra })

  it('0 卡的底、紀錄沒有挑料代碼 → 照那筆的單份快照；有料就照料重算；不帶快照（要記下的那一列）＝0', () => {
    expect(perServing(LUWEI, [], OLD)).toEqual(OLD)
    expect(perServing(LUWEI, ['pick:tofu-sq:3', 'pick:instant-noodle:1', 'oil:normal'], OLD).kcal).toBe(486)
    expect(perServing(LUWEI, []).kcal).toBe(0)
  })

  it('底還不是 0（資料還沒改）、或不是挑料的食物：照食品庫現值，不看快照', () => {
    expect(perServing(LUWEI_OLD, [], { ...OLD, kcal: 300 }).kcal).toBe(384)
    expect(perServing(EGG, [], { ...OLD, kcal: 300 }).kcal).toBe(70)
  })

  it('紀錄 → 列帶著快照；紀錄沒有數字（舊測試資料）是 null', () => {
    expect(rowOf(rec('2026-12-08'), LUWEI).snap).toEqual(OLD)
    expect(rowOf({ meal: 'dinner', food_id: 89, qty: 1, mods: [], name: null, vendor: null }, LUWEI).snap).toBeNull()
  })

  it('吃什麼、晚餐建議的整餐（mealCombos）：沒挑料的舊滷味照 384 算；挑過料的照料算', () => {
    const fo = (id: number) => (id === 89 ? LUWEI : foodOf(id))
    // 蛋的紀錄存 999：不是挑料的食物照食品庫現值 70，快照漏進來就會被抓到
    const combos = mealCombos([rec('2026-12-08', { qty: 2 }), rec('2026-12-08', { meal: 'dinner', food_id: 5, kcal: 999 })], 'dinner', '2026-12-11', fo)
    expect(combos[0].kcal).toBe(384 * 2 + 70)
    const picked = mealCombos([rec('2026-12-09', { mods: ['pick:tofu-sq:3', 'pick:instant-noodle:1', 'oil:normal'], kcal: 486 })], 'dinner', '2026-12-11', fo)
    expect(picked[0].kcal).toBe(486)
  })

  it('還沒挑料（needsPick）：只有 0 卡的底而且沒有挑料代碼', () => {
    expect(needsPick(LUWEI, [])).toBe(true)
    expect(needsPick(LUWEI, ['oil:less'])).toBe(true)
    expect(needsPick(LUWEI, ['pick:tofu-sq:1'])).toBe(false)
    expect(needsPick(LUWEI_OLD, [])).toBe(false)
  })

  it('底還不是 0 時記的有料紀錄（沒有調味代碼）：進列（rowOf）與進這一餐（libItem）都帶上預設一般，畫面按著一般、數字也算 45', () => {
    const win = rec('2026-12-10', { mods: ['pick:tofu-sq:1'], kcal: 448 })
    const row = rowOf(win, LUWEI)
    expect(row.mods).toEqual(['pick:tofu-sq:1', 'oil:normal'])
    expect(perServing(row.food, row.mods, row.snap).kcal).toBe(64 + 45)
    expect(libItem(LUWEI, { mods: ['pick:tofu-sq:1'] }).mods).toEqual(['pick:tofu-sq:1', 'oil:normal'])
    // 底還是 384（資料還沒改）：照舊不加
    expect(rowOf(win, LUWEI_OLD).mods).toEqual(['pick:tofu-sq:1'])
    expect(libItem(LUWEI_OLD, { mods: ['pick:tofu-sq:1'] }).mods).toEqual(['pick:tofu-sq:1'])
  })

  it('列上沒有數字可寫（pickUnpriced）：空的底、沒挑料、沒有紀錄快照；有快照或有料就有數字', () => {
    expect(pickUnpriced({ food: LUWEI, mods: [], snap: null })).toBe(true)
    expect(pickUnpriced({ food: LUWEI, mods: [] })).toBe(true)
    expect(pickUnpriced({ food: LUWEI, mods: [], snap: OLD })).toBe(false)
    expect(pickUnpriced({ food: LUWEI, mods: ['pick:tofu-sq:1'] })).toBe(false)
    expect(pickUnpriced({ food: LUWEI_OLD, mods: [] })).toBe(false)
  })

  it('寫進 intake：單份快照存加完料的值、mods 存料的代碼', () => {
    const it = libItem(LUWEI, { mods: ['pick:tofu-sq:3', 'pick:instant-noodle:1', 'oil:normal'] })
    expect(libIntake(it, LUWEI, 'dinner', '2026-12-11')).toMatchObject({ kcal: 486, protein: 25.2, fat: 26.5, carb: 36.8, mods: ['pick:tofu-sq:3', 'pick:instant-noodle:1', 'oil:normal'] })
  })
})

/* 段 3a：帶認不得的自訂代碼（x:<n>、pick:u<n>:<1-9>）的那一樣用紀錄自己的單份值，代碼原樣寫回。 */
describe('認不得的自訂代碼（段 3a）', () => {
  const BENTO = food(41, '排骨便當（滷）', 858, '便當')
  const SNAP = { kcal: 700, protein: 30, fat: 24, carb: 80 }

  it('libItem 只在有認不得的代碼時留快照；perServing 用快照、不套內建微調', () => {
    const odd = libItem(BENTO, { mods: ['rice:half', 'x:999'], snap: SNAP })
    expect(odd.snap).toEqual(SNAP)
    expect(perServing(BENTO, odd.mods, odd.snap)).toEqual(SNAP)
    expect(libItem(BENTO, { mods: ['rice:half'], snap: SNAP }).snap, '都認得就照食品庫現在的數字算').toBeUndefined()
    expect(perServing(BENTO, ['rice:half'], SNAP)).not.toEqual(SNAP)
  })

  it('照份數乘、寫進紀錄的是快照與原樣代碼；不會被當成挑料要挑', () => {
    const item = libItem(BENTO, { qty: 2, mods: ['x:999'], snap: SNAP })
    expect(itemTotals(item, () => BENTO)).toEqual({ kcal: 1400, protein: 60, fat: 48, carb: 160 })
    expect(libIntake(item, BENTO, 'dinner', '2026-12-11')).toMatchObject({ qty: 2, kcal: 700, mods: ['x:999'] })
    const luwei = food(89, '滷味', 0, '小吃')
    expect(needsPick(luwei, ['pick:u2:1'])).toBe(false)
  })
})
