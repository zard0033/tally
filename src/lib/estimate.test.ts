import { describe, expect, it } from 'vitest'
import {
  applyFix,
  canFix,
  fixRequestItem,
  fixTag,
  fixTextOk,
  mealMacroRatio,
  draftFromKcal,
  draftFromTier,
  draftName,
  draftToFood,
  draftsFromItems,
  parseEstimateResponse,
  parseKcal,
  asAiGave,
  settleKcal,
  TIERS,
  withDraftMods,
  withKcalInput,
  type EstimateItem,
} from './estimate'

const item = (over: Partial<EstimateItem> = {}): EstimateItem => ({
  name: '螺獅粉', kcal: 620, kcal_low: 520, kcal_high: 760, protein_g: 22, fat_g: 25, carb_g: 80, assumption: '米粉一碗約 250 克', category: null, mods: [], qty: 1, ...over,
})

describe('draftsFromItems', () => {
  it('一樣一列、品名就是 AI 給的（不加「（估算）」）、範圍與假設帶過來', () => {
    const [d] = draftsFromItems([item()])
    expect(draftName(d, 'dinner')).toBe('螺獅粉')
    expect(d).toMatchObject({ kcal: 620, kcalDraft: '620', low: 520, high: 760, assumption: '米粉一碗約 250 克', kcalOnly: false })
  })
  it('品名讀不到時用餐別頂替，空白假設當 null', () => {
    const [d] = draftsFromItems([item({ name: '  ', assumption: ' ' })])
    expect(draftName(d, 'lunch')).toBe('午餐')
    expect(d.assumption).toBeNull()
  })
  it('熱量四捨五入成整數，營養素留一位小數', () => {
    const [d] = draftsFromItems([item({ kcal: 620.6, kcal_low: 500.4, kcal_high: 760.5, protein_g: 22.26 })])
    expect(d).toMatchObject({ kcal: 621, low: 500, high: 761, protein: 22.3 })
  })
  it('每列的 key 都不同（刪一列時其他列不重掛）', () => {
    const ds = draftsFromItems([item(), item(), item()])
    expect(new Set(ds.map((d) => d.key)).size).toBe(3)
  })
})

describe('檔位與自己打的數字', () => {
  it('三個檔位：吃得簡單 400、一般正餐 700、吃很多 1000', () => {
    expect(TIERS.map((t) => [t.label, t.kcal])).toEqual([['吃得簡單', 400], ['一般正餐', 700], ['吃很多', 1000]])
  })
  it('檔位草稿：品名預設＝餐別＋（檔位名）、營養素 0、標只估了熱量；改了名就用改的', () => {
    const d = draftFromTier('normal')
    expect(draftName(d, 'dinner')).toBe('晚餐（一般正餐）')
    // 餐別在寫入那一刻才決定（回清單換了餐別再加入，品名跟著那一餐）
    expect(draftName(d, 'lunch')).toBe('午餐（一般正餐）')
    expect(draftName({ ...d, name: ' 媽媽煮的 ' }, 'lunch')).toBe('媽媽煮的')
    expect(d).toMatchObject({ kcal: 700, protein: 0, fat: 0, carb: 0, kcalOnly: true, low: null, high: null })
  })
  it('自己打的數字：品名預設＝餐別，只估了熱量', () => {
    const d = draftFromKcal(523.4)
    expect(draftName(d, 'snack')).toBe('點心')
    expect(d).toMatchObject({ kcal: 523, kcalOnly: true })
  })
})

describe('parseKcal', () => {
  it.each([['620', 620], [' 99.5 ', 100], ['0', 0], ['9999.99', 10000]])('%s → %s', (raw, n) => expect(parseKcal(raw)).toBe(n))
  it.each(['', ' ', 'abc', '-1', '10000', 'NaN', 'Infinity'])('%s → null', (raw) => expect(parseKcal(raw)).toBeNull())
})

describe('withKcalInput：改熱量，營養素照比例縮放', () => {
  const base = draftsFromItems([item({ kcal: 600, kcal_low: 500, kcal_high: 700, protein_g: 30, fat_g: 20, carb_g: 60 })])[0]
  it('600 改 300 ⇒ 營養素減半', () => {
    expect(withKcalInput(base, '300')).toMatchObject({ kcal: 300, kcalDraft: '300', protein: 15, fat: 10, carb: 30 })
  })
  it('打到一半不合法：只動 kcalDraft，數字維持上一個合法值', () => {
    expect(withKcalInput(base, '')).toMatchObject({ kcal: 600, kcalDraft: '', protein: 30 })
  })
  it('原本 0 卡沒有比例可用：只改熱量，營養素維持原本那組', () => {
    const z = draftFromKcal(0)
    expect(withKcalInput({ ...z, origin: { ...z.origin, protein: 5 } }, '200')).toMatchObject({ kcal: 200, protein: 5 })
  })
  it('一個字一個字改（620 → 62 → 6 → 65 → 650）：營養素照原本比例，不會一路疊誤差（review B1）', () => {
    const d0 = draftsFromItems([item()])[0] // 620 / P22 / F25 / C80
    const d = ['62', '6', '65', '650'].reduce(withKcalInput, d0)
    expect(d).toMatchObject({ kcal: 650, protein: 23.1, fat: 26.2, carb: 83.9 })
  })
  it('中間打出 0 也不會把營養素永久歸零', () => {
    const d0 = draftsFromItems([item()])[0]
    const d = ['0', '', '620'].reduce(withKcalInput, d0)
    expect(d).toMatchObject({ kcal: 620, protein: 22, fat: 25, carb: 80 })
  })
  it('範圍下限是負的就當 0', () => {
    expect(draftsFromItems([item({ kcal_low: -50 })])[0].low).toBe(0)
  })
  it('settleKcal 把框裡的字收回合法數字', () => {
    expect(settleKcal(withKcalInput(base, 'abc')).kcalDraft).toBe('600')
  })
})

describe('建 foods', () => {
  it('draftToFood：品名、店家空、來源一律粗估', () => {
    expect(draftToFood(draftsFromItems([item()])[0], 'dinner')).toEqual({ name: '螺獅粉', vendor: null, kcal: 620, protein: 22, fat: 25, carb: 80, verified: false })
  })
})

describe('parseEstimateResponse：回應是外部資料', () => {
  it('合法的整組收下，缺的 name／assumption 當 null', () => {
    const r = parseEstimateResponse({ items: [{ ...item(), name: undefined, assumption: 3 }] })
    expect(r).toEqual([{ ...item(), name: null, assumption: null }])
  })
  it.each([
    ['不是物件', null],
    ['沒有 items', {}],
    ['空陣列', { items: [] }],
    ['21 樣', { items: Array.from({ length: 21 }, () => item()) }],
    ['low > kcal', { items: [item({ kcal_low: 700 })] }],
    ['kcal > high', { items: [item({ kcal_high: 600 })] }],
    ['kcal 不是有限數', { items: [item({ kcal: Number.NaN })] }],
    ['kcal 超過 3000', { items: [item({ kcal: 3001, kcal_high: 3100 })] }],
    ['營養素負數', { items: [item({ fat_g: -1 })] }],
    ['營養素超過 300', { items: [item({ carb_g: 301 })] }],
    ['其中一樣壞掉整組丟掉', { items: [item(), item({ protein_g: Number.POSITIVE_INFINITY })] }],
  ])('%s ⇒ null', (_, data) => expect(parseEstimateResponse(data)).toBeNull())
  it('類型與條件（第三段）：清單裡的照收；清單外、缺、型別不對是 null／[]，不讓整組作廢', () => {
    const one = (o: Record<string, unknown>) => parseEstimateResponse({ items: [{ ...item(), ...o }] })?.[0]
    expect(one({ category: '飲料', mods: ['sweet:full', 'cup:m'] })).toMatchObject({ category: '飲料', mods: ['sweet:full', 'cup:m'] })
    expect(one({ category: '滷味/鹽水雞' })?.category).toBe('滷味／鹽水雞')
    expect(one({ category: '手搖飲', mods: ['sugar:lots', 7, 'sweet:half', 'sweet:half'] })).toMatchObject({ category: null, mods: ['sweet:half'] })
    expect(one({ category: undefined, mods: undefined })).toMatchObject({ category: null, mods: [] })
    expect(one({ category: 3, mods: 'sweet:full' })).toMatchObject({ category: null, mods: [] })
  })
  it('份數 qty：四捨五入成整數、夾在 1–20；缺、不是數字當 1，不讓整組作廢；數字是一份的、照原樣（同 handler）', () => {
    const one = (qty: unknown) => parseEstimateResponse({ items: [{ ...item(), qty }] })?.[0]
    expect(one(2)).toMatchObject({ qty: 2, kcal: 620 })
    for (const [given, want] of [[20, 20], [1.5, 2], [2.4, 2], [0.4, 1], [21, 20], [99, 20]] as const) expect(one(given)?.qty, String(given)).toBe(want)
    for (const bad of [undefined, null, 0, -1, '2', [2], Number.NaN]) expect(one(bad)?.qty, String(bad)).toBe(1)
  })
  it('送去修正的估算份數一律 1（數字是一份的，份數留在那一列）', () => {
    expect(fixRequestItem(draftsFromItems([item({ qty: 3 })])[0]).qty).toBe(1)
  })
})

describe('AI 依類型給微調（第三段）', () => {
  // 冬瓜檸檬大杯全糖 330 卡：反推基準＝大杯無糖 150 卡
  const lemon = (o: Partial<EstimateItem> = {}) =>
    draftsFromItems([item({ name: '冬瓜檸檬', kcal: 330, kcal_low: 280, kcal_high: 380, protein_g: 0, fat_g: 0, carb_g: 82, assumption: '大杯全糖', category: '飲料', mods: ['sweet:full'], ...o })], '冬瓜檸檬')[0]

  it('AI 的假設已選好；反推出基準', () => {
    const d = lemon()
    expect(d).toMatchObject({ category: '飲料', aiMods: ['sweet:full'], mods: ['sweet:full'], kcal: 330, modsLive: true })
    expect(d.base).toEqual({ kcal: 150, protein: 0, fat: 0, carb: 37 })
  })
  it('條件照這一樣正規化：不適用的、重複的單選組丟掉', () => {
    expect(lemon({ mods: ['rice:half', 'sweet:half', 'sweet:full'] }).aiMods).toEqual(['sweet:full'])
  })
  it('改條件：從基準重算、不叫 AI；origin 跟著換，之後手改熱量從新的數字換算', () => {
    const d = withDraftMods(lemon(), ['sweet:slight'])
    expect(d).toMatchObject({ mods: ['sweet:slight'], aiMods: ['sweet:full'], kcal: 213, kcalDraft: '213', carb: 52.8 })
    expect(d.origin).toEqual({ kcal: 213, protein: 0, fat: 0, carb: 52.8 })
    expect(withDraftMods(d, ['cup:m', 'sweet:slight', 'top:pearl'])).toMatchObject({ kcal: Math.round(150 * 0.7 + 45 * 0.35 * 0.7 * 4 + 165) })
    // 選回 AI 的假設：回到 AI 的數字
    expect(withDraftMods(d, ['sweet:full']).kcal).toBe(330)
  })
  it('基準算出負的（說全糖、熱量卻比糖本身少）：負的夾成 0 當基準，顯示程式算的數字、微調照常；假設照 AI 的、範圍撐開到包住顯示的熱量', () => {
    const d = lemon({ kcal: 100, kcal_low: 80, kcal_high: 120, carb_g: 25 })
    expect(d).toMatchObject({ base: { kcal: 0, protein: 0, fat: 0, carb: 0 }, aiMods: ['sweet:full'], mods: ['sweet:full'], modsLive: true })
    expect(d).toMatchObject({ kcal: 180, kcalDraft: '180', carb: 45, low: 80, high: 180, assumption: '大杯全糖' })
    expect(d.origin).toEqual({ kcal: 180, protein: 0, fat: 0, carb: 45 })
    expect(withDraftMods(d, ['sweet:half']).kcal).toBe(99)
  })
  it('四季春加寒天 少糖：AI 180 卡比程式的糖＋寒天（204）少 → 顯示 204；厚乳拿鐵全糖 230 卡、碳水 28 → 碳水夾到 0、熱量照樣 230', () => {
    const tea = draftsFromItems([item({ name: '四季春加寒天', kcal: 180, kcal_low: 150, kcal_high: 220, protein_g: 0, fat_g: 0, carb_g: 45, category: '飲料', mods: ['sweet:less', 'top:jelly'] })])[0]
    expect(tea).toMatchObject({ kcal: 204, carb: 51, base: { kcal: 0, carb: 0 }, aiMods: ['sweet:less', 'top:jelly'], low: 150, high: 220 })
    const latte = draftsFromItems([item({ name: '厚乳拿鐵', kcal: 230, kcal_low: 200, kcal_high: 260, protein_g: 8, fat_g: 10, carb_g: 28, category: '飲料', mods: ['sweet:full'] })])[0]
    expect(latte).toMatchObject({ kcal: 230, protein: 8, fat: 10, carb: 45, base: { kcal: 50, protein: 8, fat: 10, carb: 0 } })
  })
  it('算得回去的照舊：數字就是 AI 給的', () => {
    expect(lemon()).toMatchObject({ kcal: 330, carb: 82, base: { kcal: 150, carb: 37 } })
  })
  it('手改熱量算不回去不夾：失焦後照舊收起微調（只有 AI 原本的數字才夾）', () => {
    const d = settleKcal(withKcalInput(lemon(), '100'))
    expect(d).toMatchObject({ kcal: 100, base: null, modsLive: true })
  })
  it('沒有類型（舊版函式、AI 沒給）：不出微調，就算品名有雞腿', () => {
    const d = draftsFromItems([item({ name: '雞腿便當', category: null, mods: ['skin:off'] })])[0]
    expect(d).toMatchObject({ base: null, aiMods: [], mods: [], modsLive: false })
  })
  it('手改熱量：打字時基準與條件不動（微調組不會一下收起一下出現）；失焦才照現在的條件重新反推，之後改條件從新的基準算', () => {
    const d = withDraftMods(lemon(), ['sweet:slight'])
    for (const raw of ['4', '42', '426']) expect(withKcalInput(d, raw)).toMatchObject({ base: d.base, mods: ['sweet:slight'] })
    const up = settleKcal(withKcalInput(d, '426'))
    expect(up).toMatchObject({ kcal: 426, kcalDraft: '426', mods: ['sweet:slight'] })
    expect(up.base!.kcal).toBeCloseTo(426 - 63, 0)
    // 失焦後改條件：從新的基準算
    expect(withDraftMods(up, ['sweet:full']).kcal).toBe(Math.round(up.base!.kcal + 180))
    // 失焦時反推不出來（微糖卻只有 4 卡）：微調收起；再改一次熱量、失焦又回來
    const low = settleKcal(withKcalInput(d, '4'))
    expect(low.base).toBeNull()
    expect(low.mods).toEqual(['sweet:slight'])
    expect(settleKcal(withKcalInput(low, '426')).base).toEqual(up.base)
  })
  it('沒改熱量就失焦：不重新反推（反推再取位數會飄）', () => {
    const d = withDraftMods(lemon(), ['cup:m', 'sweet:slight', 'top:pearl'])
    expect(settleKcal(d).base).toBe(d.base)
  })
  it('只有提示詞定了條件的類型給微調：速食的雞腿堡（品名會出去皮）、配菜不給', () => {
    for (const category of ['速食', '配菜', '其他正餐'] as const) {
      const d = draftsFromItems([item({ name: '雞腿堡', category, mods: ['skin:off'] })])[0]
      expect(d, category).toMatchObject({ base: null, aiMods: [], mods: [], modsLive: false })
    }
    const bento = draftsFromItems([item({ name: '雞腿便當', category: '便當', mods: ['skin:off'] })])[0]
    expect(bento).toMatchObject({ aiMods: ['skin:off'], modsLive: true })
  })
  it('飲料沒回任何條件（包裝飲料、無糖）：不給微調、照 AI 的數字；便當沒回條件＝正常飯量，照樣給', () => {
    expect(draftsFromItems([item({ name: '可口可樂', category: '飲料', mods: [] })])[0]).toMatchObject({ base: null, aiMods: [], modsLive: false })
    expect(draftsFromItems([item({ name: '排骨便當', category: '便當', mods: [] })])[0]).toMatchObject({ base: { kcal: 620 }, aiMods: [], modsLive: true })
  })
  it('修正過：不再給微調（修正提示詞沒測過回報條件），類型照原本的', () => {
    const fixed = applyFix(lemon(), item({ name: '冬瓜檸檬', kcal: 200, kcal_low: 180, kcal_high: 220, category: null, mods: [] }), '微糖')
    expect(fixed).toMatchObject({ category: '飲料', aiMods: [], mods: [], base: null, modsLive: false })
    // 修正後手改熱量也不會長回微調
    expect(settleKcal(withKcalInput(fixed, '250')).base).toBeNull()
  })
  it('還是 AI 給的樣子（小字寫範圍）：熱量沒手改、條件跟 AI 假設的一樣；改回去又算；修正後照修正回來的；手動的列不算', () => {
    const d = lemon()
    expect(asAiGave(d)).toBe(true)
    expect(asAiGave(withDraftMods(d, ['sweet:slight']))).toBe(false)
    expect(asAiGave(withDraftMods(withDraftMods(d, ['sweet:slight']), ['sweet:full']))).toBe(true)
    expect(asAiGave(settleKcal(withKcalInput(d, '300')))).toBe(false)
    expect(asAiGave(withKcalInput(d, '330'))).toBe(true)
    // 夾過 0 的：顯示的熱量就是 AI 給的那一份
    expect(asAiGave(lemon({ kcal: 100, kcal_low: 80, kcal_high: 120, carb_g: 25 }))).toBe(true)
    const fixed = applyFix(d, item({ name: '冬瓜檸檬', kcal: 200, kcal_low: 180, kcal_high: 220, category: null, mods: [] }), '微糖')
    expect([fixed.aiKcal, asAiGave(fixed)]).toEqual([200, true])
    expect(asAiGave(draftFromTier('normal'))).toBe(false)
  })
  it('檔位與自己打的：沒有類型、沒有條件', () => {
    for (const d of [draftFromTier('normal'), draftFromKcal(500)]) expect(d).toMatchObject({ category: null, aiMods: [], mods: [], base: null, modsLive: false })
  })
  it('送去修正的估算帶類型與條件（函式那端不轉給修正提示詞）', () => {
    expect(fixRequestItem(withDraftMods(lemon(), ['sweet:slight']))).toMatchObject({ kcal: 213, category: '飲料', mods: ['sweet:slight'] })
  })
  it('改過條件：假設接上現在的狀態（模型才知道數字已經是微糖的）；沒改過照原樣', () => {
    expect(fixRequestItem(lemon()).assumption).toBe('大杯全糖')
    expect(fixRequestItem(withDraftMods(lemon(), ['sweet:slight'])).assumption).toBe('大杯全糖；使用者改成：大杯・微糖')
    // 改回 AI 的假設＝沒改
    expect(fixRequestItem(withDraftMods(withDraftMods(lemon(), ['sweet:slight']), ['sweet:full'])).assumption).toBe('大杯全糖')
    expect(fixRequestItem(withDraftMods(lemon({ assumption: null }), ['cup:m', 'sweet:full'])).assumption).toBe('使用者改成：中杯・全糖')
  })
  it('假設太長：截掉原本那段，接上去的留得住，總長不超過 200 碼位', () => {
    const a = fixRequestItem(withDraftMods(lemon({ assumption: '𠮷'.repeat(200) }), ['sweet:slight'])).assumption!
    expect([...a]).toHaveLength(200)
    expect(a.endsWith('；使用者改成：大杯・微糖')).toBe(true)
  })
})

describe('檔位與自己打的熱量照這一餐的歷史比例粗估三大（v2.142）', () => {
  /* 晚餐每筆 500 卡：蛋白質 25 g（100 卡＝20%）、脂肪 20 g（180 卡＝36%）、碳水 55 g（220 卡＝44%） */
  const row = (eaten_on: string, meal: string, qty = 1) => ({ eaten_on, meal, qty, kcal: 500, protein: 25, fat: 20, carb: 55 })
  const dinners = [row('2026-11-10', 'dinner'), row('2026-11-11', 'dinner', 2), row('2026-11-12', 'dinner')]

  it('比例＝這一餐的三大熱量佔比（乘 qty 加總）；別餐的紀錄不算', () => {
    const r = mealMacroRatio([...dinners, { eaten_on: '2026-11-12', meal: 'lunch', qty: 1, kcal: 500, protein: 60, fat: 5, carb: 10 }], 'dinner')
    expect(r?.protein).toBeCloseTo(0.2, 10)
    expect(r?.fat).toBeCloseTo(0.36, 10)
    expect(r?.carb).toBeCloseTo(0.44, 10)
  })

  it('這一餐記不到 3 天、或總熱量 0 → null（退回只估熱量）', () => {
    expect(mealMacroRatio(dinners.slice(0, 2), 'dinner')).toBeNull()
    expect(mealMacroRatio([row('2026-11-10', 'dinner'), row('2026-11-10', 'dinner'), row('2026-11-10', 'dinner')], 'dinner')).toBeNull()
    expect(mealMacroRatio(dinners.map((d) => ({ ...d, kcal: 0 })), 'dinner')).toBeNull()
  })

  it('檔位 700 照比例：蛋白質 35、脂肪 28、碳水 77，標粗估不標只估熱量', () => {
    const d = draftFromTier('normal', { protein: 0.2, fat: 0.36, carb: 0.44 })
    expect(d).toMatchObject({ kcal: 700, protein: 35, fat: 28, carb: 77, kcalOnly: false, macrosGuessed: true })
    expect(d.origin).toEqual({ kcal: 700, protein: 35, fat: 28, carb: 77 })
  })

  it('自己打 500 卡照比例：25／20／55；改成 250 卡三大跟著減半', () => {
    const d = draftFromKcal(500, { protein: 0.2, fat: 0.36, carb: 0.44 })
    expect(d).toMatchObject({ protein: 25, fat: 20, carb: 55, macrosGuessed: true })
    expect(withKcalInput(d, '250')).toMatchObject({ kcal: 250, protein: 12.5, fat: 10, carb: 27.5 })
  })

  it('沒有比例：照舊三大記 0、標只估了熱量', () => {
    expect(draftFromTier('light', null)).toMatchObject({ kcal: 400, protein: 0, kcalOnly: true, macrosGuessed: false })
  })
})

describe('修正（spec A2 階段 1，v2.151）', () => {
  const ai = (o: Partial<Parameters<typeof draftsFromItems>[0][number]> = {}) =>
    draftsFromItems([{ name: '臭豆腐', kcal: 480, kcal_low: 380, kcal_high: 600, protein_g: 22, fat_g: 30, carb_g: 28, assumption: '炸臭豆腐 6 塊', category: null, mods: [], qty: 1, ...o }], '  夜市臭豆腐、珍奶 ')[0]
  const fixed = { name: '臭豆腐', kcal: 400, kcal_low: 320, kcal_high: 500, protein_g: 18, fat_g: 25, carb_g: 23, assumption: '炸臭豆腐 5 塊', category: null, mods: [], qty: 1 }

  it('AI 的列記下那句話（trim）與 AI 給的品名；檔位與自己打的沒有句子、不能修正', () => {
    const d = ai()
    expect(d.sentence).toBe('夜市臭豆腐、珍奶')
    expect(d.aiName).toBe('臭豆腐')
    expect(canFix(d)).toBe(true)
    expect(canFix(draftFromTier('normal'))).toBe(false)
    expect(canFix(draftFromKcal(500))).toBe(false)
    expect(canFix({ ...d, sentence: null })).toBe(false)
    // 手改到函式收不下的數字（熱量 > 3000、營養素 > 300 克）：送去會 400，不給修正
    expect(canFix({ ...d, kcal: 3001 })).toBe(false)
    expect(canFix({ ...d, kcal: 3000 })).toBe(true)
    expect(canFix({ ...d, protein: 301 })).toBe(false)
  })

  it('送出的估算照畫面上的數字；手改熱量到範圍外，範圍夾住它（不然函式那端驗 low ≤ kcal ≤ high 會 400）', () => {
    expect(fixRequestItem(ai())).toEqual({ name: '臭豆腐', kcal: 480, kcal_low: 380, kcal_high: 600, protein_g: 22, fat_g: 30, carb_g: 28, assumption: '炸臭豆腐 6 塊', category: null, mods: [], qty: 1 })
    const up = withKcalInput(ai(), '700')
    expect(fixRequestItem(up)).toMatchObject({ kcal: 700, kcal_low: 380, kcal_high: 700 })
    const down = withKcalInput(ai(), '300')
    expect(fixRequestItem(down)).toMatchObject({ kcal: 300, kcal_low: 300, kcal_high: 600 })
  })

  it('套用：數字、範圍、假設換新，換算基準重設；key、勾選不變；記下修正字與次數', () => {
    const d = ai()
    const n = applyFix(d, fixed, '  5 塊 ')
    expect(n).toMatchObject({ key: d.key, kcal: 400, kcalDraft: '400', low: 320, high: 500, assumption: '炸臭豆腐 5 塊', fixedBy: '5 塊', fixCount: 1, sentence: '夜市臭豆腐、珍奶' })
    expect(n.origin).toEqual({ kcal: 400, protein: 18, fat: 25, carb: 23 })
    // 再修正一次：次數累加，換算基準照新的那組
    expect(applyFix(n, { ...fixed, kcal: 320, kcal_low: 260, kcal_high: 400 }, '4 塊').fixCount).toBe(2)
  })

  it('品名：沒改過就換成新的；使用者改過就保留他的', () => {
    expect(applyFix(ai(), { ...fixed, name: '炸臭豆腐' }, '5 塊').name).toBe('炸臭豆腐')
    expect(applyFix({ ...ai(), name: '阿宗臭豆腐' }, { ...fixed, name: '炸臭豆腐' }, '5 塊').name).toBe('阿宗臭豆腐')
    // 清空成空白＝沒改（用餐別頂替），換成新的
    expect(applyFix({ ...ai(), name: '' }, fixed, '5 塊').name).toBe('臭豆腐')
  })

  it('修正字：trim 後 1–100 碼位；小標超過 12 字截斷加…', () => {
    expect(fixTextOk('')).toBe(false)
    expect(fixTextOk('   ')).toBe(false)
    expect(fixTextOk('5 塊')).toBe(true)
    expect(fixTextOk('𠮷'.repeat(100))).toBe(true)
    expect(fixTextOk('x'.repeat(101))).toBe(false)
    expect(fixTag('5 塊')).toBe('5 塊')
    expect(fixTag('一二三四五六七八九十一二')).toBe('一二三四五六七八九十一二')
    expect(fixTag('一二三四五六七八九十一二三')).toBe('一二三四五六七八九十一二…')
  })
})
