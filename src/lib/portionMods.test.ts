import { describe, expect, it } from 'vitest'
import { addPick, aiMarked, applyMods, dropPick, hasUnknownMods, isModOnly, isPickBase, MAX_MODS, modsInText, PICK_GROUPS, PICK_MAX_QTY, pickCount, pickLimit, PICKS, picksOf, stripModWords, calcLineOf, groupsFor, invertMods, invertModsClamped, MOD_CODES, modTokens, pickInGroup, sameInGroup, normalizeMods, noodleGramsOf, sameKnownMods, riceGramsOf, HEALTH_BOX_RICE_MAX_G, suffixOf, summaryOf, toggleMod, withPickOil, type Macros, type ModTarget } from './portionMods'

const drink = { name: '手搖飲（無糖純茶＋珍珠，大杯）', category: '飲料' }
const pearlTea = { kcal: 165, protein: 0, fat: 0, carb: 41 }
const bento = { name: '排骨便當（滷）', category: '便當' }
const bentoM = { kcal: 858, protein: 33.8, fat: 25.8, carb: 119.5 }

describe('groupsFor', () => {
  it('飲料＝杯型、甜度、配料；便當與丼飯類＝飯量；品名有麵的麵食＝麵量；雞腿雞排鴨鵝＝去皮', () => {
    expect(groupsFor(drink)).toEqual(['cup', 'sweet', 'top'])
    expect(groupsFor(bento)).toEqual(['rice'])
    expect(groupsFor({ name: '滷肉飯', category: '丼飯類' })).toEqual(['rice'])
    expect(groupsFor({ name: '牛肉烏龍麵', category: '麵食' })).toEqual(['noodle'])
    expect(groupsFor({ name: '水餃（10顆）', category: '麵食' })).toEqual([])
    expect(groupsFor({ name: '滷雞腿便當', category: '便當' })).toEqual(['rice', 'skin'])
    expect(groupsFor({ name: '燒鴨腿便當', category: '便當' })).toEqual(['rice', 'skin'])
    // 健康餐盒整類出飯量（2026-12-03）與加主菜；品名含雞腿的同時出去皮
    expect(groupsFor({ name: '雞胸餐盒', category: '健康餐盒' })).toEqual(['rice', 'main'])
    expect(groupsFor({ name: '雞腿餐盒', category: '健康餐盒' })).toEqual(['rice', 'main', 'skin'])
    // review：鴨血不是帶皮的部位；壽司歸丼飯類但沒有可減的白飯
    expect(groupsFor({ name: '麻辣鴨血臭豆腐', category: '小吃' })).toEqual([])
    expect(groupsFor({ name: '鴨肉飯', category: '丼飯類' })).toEqual(['rice', 'skin'])
    expect(groupsFor({ name: '壽司', category: '丼飯類' })).toEqual([])
    expect(groupsFor({ name: '乳清', category: null })).toEqual([])
  })
})

describe('normalizeMods／toggleMod', () => {
  it('清掉不認得與不適用的、單選組只留最後一個、照固定順序', () => {
    expect(normalizeMods(['sweet:half', 'x', 'rice:half', 'cup:m', 'sweet:slight', 'top:pearl', 'top:pearl'], drink)).toEqual(['cup:m', 'sweet:slight', 'top:pearl'])
    expect(normalizeMods([1, null, 'rice:none'], bento)).toEqual(['rice:none'])
  })
  it('單選組按同一顆取消、按別顆換；配料可複選', () => {
    expect(toggleMod(['sweet:half'], 'sweet:half', drink)).toEqual([])
    expect(toggleMod(['sweet:half'], 'sweet:slight', drink)).toEqual(['sweet:slight'])
    expect(toggleMod(['top:pearl'], 'top:jelly', drink)).toEqual(['top:pearl', 'top:jelly'])
  })
})

describe('applyMods', () => {
  it('AC1：珍珠純茶 中杯＋微糖＝165×0.7＋微糖 11.025 g', () => {
    const { result } = applyMods(pearlTea, ['cup:m', 'sweet:slight'], drink)
    expect(result).toEqual({ kcal: 159.6, protein: 0, fat: 0, carb: 39.7 })
  })
  it('AC2：配料不隨中杯縮', () => {
    const { result } = applyMods({ kcal: 0, protein: 0, fat: 0, carb: 0 }, ['cup:m', 'top:pearl'], { name: '無糖純茶', category: '飲料' })
    expect(result.kcal).toBe(165)
  })
  it('大杯全糖＝加 45 g 糖', () => {
    expect(applyMods(pearlTea, ['sweet:full'], drink).result).toMatchObject({ kcal: 345, carb: 86 })
  })
  it('AC3：排骨便當半飯扣 125 g 白飯（228.75 卡）', () => {
    expect(riceGramsOf(bentoM)).toBe(250)
    const { result } = applyMods(bentoM, ['rice:half'], bento)
    expect(result.kcal).toBe(629.3)
    expect(result.carb).toBe(68.3)
  })
  it('AC3：丼飯類碳水 70 g 的滷肉飯，白飯＝70÷0.41 克，半飯扣一半', () => {
    const lu = { kcal: 500, protein: 15, fat: 17, carb: 70 }
    expect(riceGramsOf(lu)).toBeCloseTo(170.73, 2)
    expect(applyMods(lu, ['rice:half'], { name: '滷肉飯', category: '丼飯類' }).result.carb).toBe(35)
  })
  it('不要飯不會減到負數', () => {
    expect(applyMods({ kcal: 100, protein: 1, fat: 1, carb: 80 }, ['rice:none'], bento).result).toEqual({ kcal: 0, protein: 0, fat: 0.4, carb: 0 })
  })
  it('麵少扣 1/3、加麵加 1/2；熟麵最多 300 g', () => {
    const beef = { kcal: 600, protein: 30, fat: 20, carb: 80 }
    const f = { name: '牛肉麵', category: '麵食' }
    expect(noodleGramsOf(beef)).toBe(300)
    expect(applyMods(beef, ['noodle:less'], f).result.kcal).toBe(483)
    expect(applyMods(beef, ['noodle:more'], f).result.kcal).toBe(775.5)
  })
  it('去皮 −80 卡、−1.5 蛋白質、−8 脂肪', () => {
    expect(applyMods({ kcal: 848, protein: 39.8, fat: 25.8, carb: 111.5 }, ['skin:off'], { name: '滷雞腿便當', category: '便當' }).result).toEqual({ kcal: 768, protein: 38.3, fat: 17.8, carb: 111.5 })
  })
  it('沒按任何鈕＝原值', () => {
    expect(applyMods(bentoM, [], bento).result).toEqual(bentoM)
  })
})

describe('健康餐盒加主菜', () => {
  const box = { name: '雞胸餐盒', category: '健康餐盒' }
  const boxM = { kcal: 610, protein: 45, fat: 14, carb: 78 }
  it('AC1：壯壯雞胸餐盒＋雞胸＝727／68.3／15.9／78.6，後綴（＋雞胸）', () => {
    expect(applyMods(boxM, ['main:chicken'], box).result).toEqual({ kcal: 727, protein: 68.3, fat: 15.9, carb: 78.6 })
    expect(suffixOf(['main:chicken'], box)).toBe('（＋雞胸）')
  })
  it('AC2：可複選，牛肉＋鯛魚兩份都加；同一顆不重複', () => {
    expect(normalizeMods(['main:fish', 'main:beef', 'main:beef'], box)).toEqual(['main:beef', 'main:fish'])
    expect(applyMods(boxM, ['main:beef', 'main:fish'], box).result).toEqual({ kcal: 879, protein: 88.2, fat: 23.3, carb: 79.3 })
    expect(toggleMod(['main:beef'], 'main:fish', box)).toEqual(['main:beef', 'main:fish'])
    expect(toggleMod(['main:beef', 'main:fish'], 'main:beef', box)).toEqual(['main:fish'])
  })
  it('AC3：非健康餐盒不出、存了也清掉', () => {
    expect(normalizeMods(['main:chicken'], bento)).toEqual([])
    expect(normalizeMods(['main:egg'], drink)).toEqual([])
  })
  it('雞腿 150 g、鮭魚 120 g、蛋一顆、豬用小里肌', () => {
    const z = { kcal: 0, protein: 0, fat: 0, carb: 0 }
    expect(applyMods(z, ['main:thigh'], box).result).toEqual({ kcal: 247.5, protein: 29.7, fat: 13.4, carb: 0 })
    expect(applyMods(z, ['main:salmon'], box).result).toEqual({ kcal: 208.8, protein: 24.8, fat: 11.4, carb: 0 })
    expect(applyMods(z, ['main:egg'], box).result).toEqual({ kcal: 79, protein: 7.7, fat: 5.1, carb: 0.9 })
    expect(applyMods(z, ['main:pork'], box).result).toEqual({ kcal: 139, protein: 21.1, fat: 5.4, carb: 0 })
  })
  it('摘要與算式；跟去皮並存', () => {
    expect(summaryOf([], box)).toBe('正常飯量・沒加主菜')
    expect(summaryOf(['main:chicken', 'main:egg'], box)).toBe('正常飯量・＋雞胸・＋蛋')
    expect(calcLineOf(boxM, ['main:chicken'], box)).toBe('610 ＋ 雞胸 117 ＝ 727 卡')
    const thighBox = { name: '雞腿餐盒', category: '健康餐盒' }
    expect(summaryOf(['skin:off'], thighBox)).toBe('正常飯量・沒加主菜・去皮')
    expect(suffixOf(['main:beef', 'skin:off'], thighBox)).toBe('（＋牛肉・去皮）')
  })
})

describe('健康餐盒飯量（2026-12-03，白飯上限 150 g）', () => {
  const box = { name: '雞胸餐盒', category: '健康餐盒' }
  const poki = { name: '雞胸餐盒（糙米+萵苣）', category: '健康餐盒' }
  const pokiM = { kcal: 555, protein: 25.5, fat: 9.9, carb: 91.1 }
  it('白飯照碳水回推、最多 150 g（便當照舊 250 g）', () => {
    expect(riceGramsOf(pokiM, HEALTH_BOX_RICE_MAX_G)).toBe(150)
    expect(riceGramsOf({ kcal: 300, protein: 30, fat: 10, carb: 41 }, HEALTH_BOX_RICE_MAX_G)).toBeCloseTo(100, 6)
    expect(riceGramsOf(bentoM)).toBe(250)
  })
  it('波奇「糙米+萵苣」不要飯＝扣 150 g 飯，跟同店「全萵苣」276／30.2 g 碳水對得上', () => {
    const r = applyMods(pokiM, ['rice:none'], poki).result
    expect(r.kcal).toBe(280.5)
    expect(r.carb).toBe(29.6)
  })
  it('半飯扣 75 g、少飯扣 50 g；摘要、後綴、算式', () => {
    const boxM = { kcal: 610, protein: 45, fat: 14, carb: 78 }
    expect(applyMods(boxM, ['rice:half'], box).result.kcal).toBe(472.8) // 610 − 1.83 × 75
    expect(applyMods(boxM, ['rice:less'], box).result.kcal).toBe(518.5) // 610 − 1.83 × 50
    expect(summaryOf(['rice:half', 'main:egg'], box)).toBe('半飯・＋蛋')
    expect(suffixOf(['main:egg', 'rice:half'], box)).toBe('（半飯・＋蛋）')
    expect(calcLineOf(boxM, ['rice:half', 'main:egg'], box)).toBe('610 − 半飯 137 ＋ 蛋 79 ＝ 552 卡')
  })
  it('沒有飯的餐盒不出飯量：全萵苣、沙拉、無飯（「糙米+萵苣」有飯照出）', () => {
    expect(groupsFor({ name: '雞胸餐盒（全萵苣）', category: '健康餐盒' })).toEqual(['main'])
    expect(groupsFor({ name: '舒肥雞沙拉', category: '健康餐盒' })).toEqual(['main'])
    expect(groupsFor({ name: '無飯雞胸餐盒', category: '健康餐盒' })).toEqual(['main'])
    expect(groupsFor(poki)).toEqual(['rice', 'main'])
  })
  it('AI 原本的數字算不回去（說加雞胸、蛋白質卻比雞胸還少）：負的那欄夾 0，飯照 150 g 上限算', () => {
    // 碳水 60 ＝ 基準 − 半飯（上限 150 g 的一半 75 g × 0.41 ＝ 30.75）＋ 雞胸 0.6 → 基準碳水 90.15（照 250 g 上限會是 110.65）
    const c = invertModsClamped({ kcal: 500, protein: 10, fat: 10, carb: 60 }, ['rice:half', 'main:chicken'], box)
    expect(c).not.toBeNull()
    expect(c!.exact).toBe(false)
    expect(c!.base.protein).toBe(0)
    expect(Math.abs(c!.base.carb - 90.15)).toBeLessThanOrEqual(0.06)
  })
  it('反推：不要飯當成拿掉一整份 150 g；跟加主菜一起也算得回去', () => {
    const base = invertMods({ kcal: 300, protein: 30, fat: 10, carb: 10 }, ['rice:none'], box)
    expect(base).toEqual({ kcal: 574.5, protein: 34.7, fat: 10.5, carb: 71.5 })
    const r = { kcal: 650, protein: 50, fat: 15, carb: 70 }
    for (const c of ['rice:less', 'rice:half', 'rice:none']) {
      const b = invertMods(r, [c, 'main:chicken'], box)
      expect(b, c).not.toBeNull()
      const back = applyMods(b!, [c, 'main:chicken'], box).result
      expect(Math.abs(back.kcal - r.kcal), c).toBeLessThanOrEqual(1)
      for (const k of ['protein', 'fat', 'carb'] as const) expect(Math.abs(back[k] - r[k]), `${c} ${k}`).toBeLessThanOrEqual(0.5)
    }
  })
})

describe('文字', () => {
  it('摘要永遠寫現在狀態', () => {
    expect(summaryOf([], drink)).toBe('大杯・無糖')
    expect(summaryOf(['cup:m', 'sweet:slight', 'top:jelly'], drink)).toBe('中杯・微糖・＋寒天')
    expect(summaryOf([], bento)).toBe('正常飯量')
    expect(summaryOf(['rice:half'], bento)).toBe('半飯')
    expect(summaryOf(['skin:off'], { name: '滷雞腿便當', category: '便當' })).toBe('正常飯量・去皮')
    expect(summaryOf([], { name: '牛肉麵', category: '麵食' })).toBe('正常麵量')
  })
  it('品名後綴只寫有調的', () => {
    expect(suffixOf([], drink)).toBe('')
    expect(suffixOf(['cup:m', 'sweet:slight', 'top:pearl'], drink)).toBe('（中杯・微糖・＋珍珠）')
  })
  it('算式', () => {
    expect(calcLineOf(pearlTea, ['cup:m', 'sweet:slight'], drink)).toBe('165 × 0.7 ＋ 微糖 11 g ＝ 160 卡')
    expect(calcLineOf(bentoM, ['rice:half'], bento)).toBe('858 − 半飯 229 ＝ 629 卡')
    expect(calcLineOf(bentoM, [], bento)).toBe(null)
  })
})

describe('invertMods（第三段：從 AI 照假設估的數字反推基準）', () => {
  /** 反推再套回去：熱量差 1 卡內、營養素差 0.5 g 內 */
  function roundTrip(result: Macros, codes: string[], f: ModTarget) {
    const base = invertMods(result, codes, f)
    expect(base, JSON.stringify(codes)).not.toBeNull()
    const back = applyMods(base!, codes, f).result
    expect(Math.abs(back.kcal - result.kcal), JSON.stringify(codes)).toBeLessThanOrEqual(1)
    for (const k of ['protein', 'fat', 'carb'] as const) expect(Math.abs(back[k] - result[k]), `${codes} ${k}`).toBeLessThanOrEqual(0.5)
    return base!
  }
  const lemon = { name: '冬瓜檸檬', category: '飲料' }

  it('MOD_CODES 是全部代碼、照固定順序（normalizeMods 排出來的順序）', () => {
    expect(MOD_CODES).toHaveLength(25)
    expect(normalizeMods([...MOD_CODES].reverse(), { name: '雞腿便當', category: '便當' })).toEqual(['rice:less', 'skin:off'])
    expect(new Set(MOD_CODES).size).toBe(MOD_CODES.length)
  })

  it('沒有條件（或條件都不適用）＝原樣', () => {
    const r = { kcal: 330, protein: 1, fat: 0, carb: 80 }
    expect(invertMods(r, [], lemon)).toEqual(r)
    expect(invertMods(r, ['rice:half'], lemon)).toEqual(r)
  })

  it('全糖：冬瓜檸檬 330 卡 → 基準 150 卡（大杯無糖），扣掉 45 g 糖', () => {
    const base = roundTrip({ kcal: 330, protein: 0, fat: 0, carb: 82 }, ['sweet:full'], lemon)
    expect(base).toEqual({ kcal: 150, protein: 0, fat: 0, carb: 37 })
    expect(applyMods(base, ['sweet:slight'], lemon).result.kcal).toBe(213)
  })

  it('每一組都算得回去：杯型、甜度、配料、飯量、麵量、加主菜、去皮', () => {
    for (const c of ['cup:m', 'sweet:one', 'sweet:half', 'sweet:less', 'top:pearl', 'top:aiyu']) roundTrip({ kcal: 420, protein: 2, fat: 6, carb: 85 }, [c], lemon)
    const bento = { name: '滷雞腿便當', category: '便當' }
    for (const c of ['rice:less', 'rice:half', 'rice:none', 'skin:off']) roundTrip({ kcal: 760, protein: 32, fat: 24, carb: 100 }, [c], bento)
    // 碳水超過一整份飯（250 g 封頂）也算得回去
    roundTrip({ kcal: 900, protein: 30, fat: 25, carb: 140 }, ['rice:half'], bento)
    const noodle = { name: '牛肉麵', category: '麵食' }
    for (const c of ['noodle:less', 'noodle:more']) roundTrip({ kcal: 650, protein: 30, fat: 20, carb: 70 }, [c], noodle)
    roundTrip({ kcal: 900, protein: 35, fat: 22, carb: 130 }, ['noodle:more'], noodle)
    const box = { name: '雞腿餐盒', category: '健康餐盒' }
    for (const c of ['main:chicken', 'main:thigh', 'main:salmon', 'main:egg']) roundTrip({ kcal: 700, protein: 60, fat: 25, carb: 50 }, [c], box)
  })

  it('組合：中杯＋半糖＋珍珠、雞腿便當半飯＋去皮、餐盒加兩份主菜＋去皮', () => {
    roundTrip({ kcal: 360, protein: 1, fat: 3, carb: 82 }, ['cup:m', 'sweet:half', 'top:pearl'], lemon)
    roundTrip({ kcal: 600, protein: 30, fat: 16, carb: 60 }, ['rice:half', 'skin:off'], { name: '滷雞腿便當', category: '便當' })
    roundTrip({ kcal: 520, protein: 28, fat: 15, carb: 10 }, ['rice:none', 'skin:off'], { name: '滷雞腿便當', category: '便當' })
    roundTrip({ kcal: 900, protein: 90, fat: 30, carb: 50 }, ['main:chicken', 'main:egg', 'skin:off'], { name: '雞腿餐盒', category: '健康餐盒' })
  })

  it('不要飯：拿掉的飯算成一整份 250 g（從結果看不出原本有多少）', () => {
    const r = { kcal: 400, protein: 25, fat: 20, carb: 20 }
    const base = roundTrip(r, ['rice:none'], { name: '排骨便當', category: '便當' })
    expect(base).toEqual({ kcal: 857.5, protein: 32.8, fat: 20.8, carb: 122.5 })
  })

  it('不可能的基準 → null：說全糖、熱量卻比糖本身還少；說加雞腿、蛋白質比雞腿本身還少', () => {
    expect(invertMods({ kcal: 100, protein: 0, fat: 0, carb: 25 }, ['sweet:full'], lemon)).toBeNull()
    expect(invertMods({ kcal: 300, protein: 10, fat: 20, carb: 30 }, ['main:thigh'], { name: '雞胸餐盒', category: '健康餐盒' })).toBeNull()
  })
})

describe('invertModsClamped（AI 原本的數字：算不回去就把負的夾成 0）', () => {
  const lemon = { name: '冬瓜檸檬', category: '飲料' }
  it('算得回去：跟 invertMods 一樣、exact', () => {
    const r = { kcal: 330, protein: 0, fat: 0, carb: 82 }
    expect(invertModsClamped(r, ['sweet:full'], lemon)).toEqual({ base: invertMods(r, ['sweet:full'], lemon), exact: true })
    expect(invertModsClamped(r, [], lemon)).toEqual({ base: r, exact: true })
  })
  it('四季春加寒天 少糖 180 卡：程式的糖 144 ＋ 寒天 60 ＝ 204 → 基準熱量 −24 夾成 0，套回去是 204', () => {
    const tea = { name: '四季春加寒天', category: '飲料' }
    const got = invertModsClamped({ kcal: 180, protein: 0, fat: 0, carb: 45 }, ['sweet:less', 'top:jelly'], tea)
    expect(got).toEqual({ base: { kcal: 0, protein: 0, fat: 0, carb: 0 }, exact: false })
    expect(applyMods(got!.base, ['sweet:less', 'top:jelly'], tea).result).toEqual({ kcal: 204, protein: 0, fat: 0, carb: 51 })
  })
  it('厚乳拿鐵全糖 230 卡、碳水 28：只有碳水是負的（−17）夾成 0，其他欄照算；熱量套回去還是 230', () => {
    const latte = { name: '厚乳拿鐵', category: '飲料' }
    const got = invertModsClamped({ kcal: 230, protein: 8, fat: 10, carb: 28 }, ['sweet:full'], latte)
    expect(got).toEqual({ base: { kcal: 50, protein: 8, fat: 10, carb: 0 }, exact: false })
    expect(applyMods(got!.base, ['sweet:full'], latte).result).toEqual({ kcal: 230, protein: 8, fat: 10, carb: 45 })
  })
})

describe('一句話的字（記一筆展開，樣張 ai-row.html 乙）', () => {
  const lemon = { name: '冬瓜檸檬', category: '飲料' }
  const bento = { name: '滷雞腿便當', category: '便當' }
  const box = { name: '雞胸餐盒', category: '健康餐盒' }
  it('每組一顆，照 groupsFor 的順序；單選組沒選寫預設、可複選的沒選是 ghost', () => {
    expect(modTokens([], lemon).map((t) => [t.group, t.label, t.ghost])).toEqual([['cup', '大杯', false], ['sweet', '無糖', false], ['top', '＋配料', true]])
    expect(modTokens(['cup:m', 'sweet:full', 'top:pearl', 'top:jelly'], lemon).map((t) => t.label)).toEqual(['中杯', '全糖', '＋珍珠＋寒天'])
    expect(modTokens(['skin:off'], bento).map((t) => t.label)).toEqual(['正常飯量', '去皮'])
    expect(modTokens(['rice:half'], bento).map((t) => t.label)).toEqual(['半飯', '帶皮'])
    expect(modTokens([], box).map((t) => [t.label, t.ghost])).toEqual([['正常飯量', false], ['＋主菜', true]])
    expect(modTokens(['main:chicken', 'main:egg'], box)[1]).toMatchObject({ label: '＋雞胸＋蛋', ghost: false, codes: ['main:chicken', 'main:egg'] })
    expect(modTokens(['noodle:more'], { name: '牛肉麵', category: '麵食' }).map((t) => t.label)).toEqual(['加麵'])
    expect(modTokens([], { name: '乳清', category: '蛋白質補充' })).toEqual([])
  })
  it('AI 估計的點：這一組現在選的跟 AI 假設的一樣才標；沒選的「＋配料」不標', () => {
    const [cup, sweet, top] = modTokens(['sweet:slight'], lemon)
    const ai = ['sweet:full']
    expect([aiMarked(cup, ['sweet:slight'], ai), aiMarked(sweet, ['sweet:slight'], ai), aiMarked(top, ['sweet:slight'], ai)]).toEqual([true, false, false])
    expect(sameInGroup(['top:jelly', 'top:pearl'], ['top:pearl', 'top:jelly'], 'top')).toBe(true)
    const [, , picked] = modTokens(['top:pearl'], lemon)
    expect(aiMarked(picked, ['top:pearl'], ['top:pearl'])).toBe(true)
  })
  it('單選組選一格：同組換掉、其他組不動；null 是「沒調」', () => {
    expect(pickInGroup(['cup:m', 'sweet:full', 'top:pearl'], 'sweet', 'sweet:slight', lemon)).toEqual(['cup:m', 'sweet:slight', 'top:pearl'])
    expect(pickInGroup(['cup:m', 'sweet:full'], 'sweet', null, lemon)).toEqual(['cup:m'])
    expect(pickInGroup(['skin:off'], 'rice', 'rice:half', bento)).toEqual(['rice:half', 'skin:off'])
  })
})

describe('打的字裡的條件字（使用者 2026-12-04）', () => {
  it('stripModWords：拿掉杯型、甜度、飯量、麵量、去皮；配料與主菜名不拿；拿完是空的回原字', () => {
    expect(stripModWords('去皮雞腿便當')).toBe('雞腿便當')
    expect(stripModWords('紅茶半糖')).toBe('紅茶')
    expect(stripModWords('一分糖綠茶')).toBe('綠茶')
    expect(stripModWords('珍珠奶茶')).toBe('珍珠奶茶')
    expect(stripModWords('雞腿便當')).toBe('雞腿便當')
    expect(stripModWords('半糖')).toBe('半糖')
  })
  it('modsInText：只選這樣食物適用、它品名本身沒有的', () => {
    const leg: ModTarget = { name: '雞腿便當', category: '便當' }
    expect(modsInText('去皮雞腿便當', leg)).toEqual({ mods: ['skin:off'], clear: [], rest: '雞腿便當' })
    expect(modsInText('去皮雞腿便當', { name: '去皮雞腿便當', category: '便當' })).toEqual({ mods: [], clear: [], rest: '雞腿便當' })
    expect(modsInText('去皮雞胸', { name: '雞胸', category: '便當' })).toEqual({ mods: [], clear: [], rest: '雞胸' })
    expect(modsInText('紅茶 半糖', { name: '紅茶', category: '飲料' })).toEqual({ mods: ['sweet:half'], clear: [], rest: '紅茶' })
  })
  it('麵少、加麵只認單獨的：「牛肉麵少辣」「拉麵少蔥」「加麵筋」不算；拿掉麵少留「麵」（review）', () => {
    const beef: ModTarget = { name: '牛肉麵', category: '麵食' }
    expect(modsInText('牛肉麵少辣', beef).mods).toEqual([])
    expect(modsInText('牛肉麵少辣', beef).rest).toBe('牛肉麵少辣')
    expect(modsInText('拉麵少蔥', { name: '拉麵', category: '麵食' }).mods).toEqual([])
    expect(modsInText('牛肉麵少', beef)).toEqual({ mods: ['noodle:less'], clear: [], rest: '牛肉麵' })
    expect(modsInText('牛肉麵麵少', beef)).toEqual({ mods: ['noodle:less'], clear: [], rest: '牛肉麵' })
    expect(modsInText('牛肉麵加麵', beef).mods).toEqual(['noodle:more'])
    expect(modsInText('牛肉麵加麵筋', beef).mods).toEqual([])
    expect(stripModWords('拉麵少辣')).toBe('拉麵少辣')
    expect(stripModWords('拉麵少')).toBe('拉麵')
    expect(stripModWords('滷味加麵筋')).toBe('滷味加麵筋')
  })
  it('麵少：獨立的（開頭、空白後、麵麵少）整個拿掉、後面接什麼都算；品名的麵＋少只有後面沒接東西才算（review 第二輪）', () => {
    const beef: ModTarget = { name: '牛肉麵', category: '麵食' }
    expect(stripModWords('牛肉麵 麵少')).toBe('牛肉麵')
    expect(stripModWords('牛肉麵 麵少 少辣')).toBe('牛肉麵 少辣')
    expect(modsInText('牛肉麵 麵少', beef)).toEqual({ mods: ['noodle:less'], clear: [], rest: '牛肉麵' })
    expect(modsInText('牛肉麵麵少菜多', beef).mods).toEqual(['noodle:less'])
    expect(modsInText('牛肉麵 麵少辣', beef).mods).toEqual(['noodle:less'])
    expect(modsInText('拉麵少一點', { name: '拉麵', category: '麵食' }).mods).toEqual(['noodle:less'])
    for (const t of ['牛肉麵少鹹', '麻辣麵少麻', '乾麵少汁', '陽春麵少許蔥']) expect(modsInText(t, beef), t).toEqual({ mods: [], clear: [], rest: t })
    // 少麵＝麵少；少麵線不是
    expect(modsInText('牛肉麵少麵', beef)).toEqual({ mods: ['noodle:less'], clear: [], rest: '牛肉麵' })
    expect(modsInText('大腸少麵線', beef).mods).toEqual([])
    expect(modsInText('牛肉麵加麵條', beef)).toEqual({ mods: ['noodle:more'], clear: [], rest: '牛肉麵' })
    // 後面的一點、些一起拿（review 第三輪）
    for (const t of ['牛肉麵麵少一點', '牛肉麵 少麵一點', '牛肉麵少些', '牛肉麵 麵少一些']) expect(modsInText(t, beef), t).toEqual({ mods: ['noodle:less'], clear: [], rest: '牛肉麵' })
    expect(stripModWords('意麵少些')).toBe('意麵')
    // 品名括號裡寫了麵少：那組不認（不會再少一次）
    expect(modsInText('牛肉麵麵少', { name: '牛肉麵(麵少)', category: '麵食' }).mods).toEqual([])
  })
  it('冰量、溫度不是品名：找的字、收叫法都拿掉（review 第二輪）', () => {
    expect(stripModWords('紅茶 半糖少冰')).toBe('紅茶')
    expect(stripModWords('綠茶去冰')).toBe('綠茶')
    expect(stripModWords('紅茶半糖完全去冰')).toBe('紅茶')
    expect(stripModWords('紅茶半糖半冰')).toBe('紅茶')
    expect(modsInText('紅茶半糖去冰', { name: '紅茶', category: '飲料' })).toEqual({ mods: ['sweet:half'], clear: [], rest: '紅茶' })
  })
  it('無糖、大杯是沒調的字：認成 clear（那一組不照上次），也從找的字、剩下的字拿掉（review）', () => {
    const green: ModTarget = { name: '綠茶', category: '飲料' }
    expect(modsInText('綠茶無糖', green)).toEqual({ mods: [], clear: ['sweet'], rest: '綠茶' })
    expect(modsInText('大杯綠茶半糖', green)).toEqual({ mods: ['sweet:half'], clear: ['cup'], rest: '綠茶' })
    expect(stripModWords('綠茶無糖')).toBe('綠茶')
    expect(stripModWords('大杯紅茶')).toBe('紅茶')
    // 不適用的組不選（便當沒有甜度），字照樣拿掉
    expect(modsInText('無糖便當', { name: '雞腿便當', category: '便當' })).toEqual({ mods: [], clear: [], rest: '便當' })
  })
  it('品名本身寫了某一組的調整（綠茶半糖），那組不從打的字認、字照樣拿掉不收成叫法；品名裡的無糖、大杯是基準，照常認（review）', () => {
    expect(modsInText('綠茶微糖', { name: '綠茶半糖', category: '飲料' })).toEqual({ mods: [], clear: [], rest: '綠茶' })
    expect(modsInText('豆漿半糖', { name: '無糖豆漿', category: '飲料' })).toEqual({ mods: ['sweet:half'], clear: [], rest: '豆漿' })
    expect(modsInText('純茶半糖', drink)).toEqual({ mods: ['sweet:half'], clear: [], rest: '純茶' })
    expect(modsInText('大杯拿鐵中杯', { name: '大杯拿鐵', category: '飲料' }).mods).toEqual(['cup:m'])
    // 別組照認
    expect(modsInText('綠茶半糖中杯', { name: '綠茶半糖', category: '飲料' }).mods).toEqual(['cup:m'])
  })
  it('拿掉的字不留空白：「冬瓜半糖檸檬」→「冬瓜檸檬」（review）', () => {
    expect(modsInText('冬瓜半糖檸檬', { name: '冬瓜茶', category: '飲料' }).rest).toBe('冬瓜檸檬')
    expect(stripModWords('冬瓜半糖檸檬')).toBe('冬瓜檸檬')
  })
  it('isModOnly：整串只有條件字（含無糖、大杯、麵少）', () => {
    expect(isModOnly('半糖')).toBe(true)
    expect(isModOnly('去皮 少飯')).toBe(true)
    expect(isModOnly('無糖')).toBe(true)
    expect(isModOnly('麵少')).toBe(true)
    expect(isModOnly('紅茶')).toBe(false)
    expect(isModOnly('拉麵少')).toBe(false)
    // 冰量、溫度、加配料也算點餐條件（review 第二輪）
    for (const t of ['半糖少冰', '半糖 去冰', '無糖 熱', '半糖 加珍珠', '去皮']) expect(isModOnly(t), t).toBe(true)
    for (const t of ['熱狗', '冰淇淋', '珍珠奶茶']) expect(isModOnly(t), t).toBe(false)
    expect(isModOnly('')).toBe(false)
  })
})

describe('挑料（spec「挑料：滷味、鹽水雞、麻辣燙」）', () => {
  const luwei = { name: '滷味', category: '小吃' }
  const zero: Macros = { kcal: 0, protein: 0, fat: 0, carb: 0 }
  const SET: Macros = { kcal: 450, protein: 40, fat: 15, carb: 30 } // 鹽水雞套餐：固定組合，本來的數字已含調味
  const set = { name: '鹽水雞套餐', category: '小吃' }

  it('看品名出（滷味、鹽水雞、麻辣燙），不看類型；調味跟著挑料出', () => {
    expect(groupsFor(luwei)).toEqual(['pick', 'oil'])
    expect(groupsFor({ name: '麻辣燙', category: null })).toEqual(['pick', 'oil'])
    expect(groupsFor(set)).toEqual(['pick', 'oil'])
    expect(groupsFor({ name: '臭豆腐', category: '小吃' })).toEqual([])
    expect(groupsFor({ name: '麻辣鴨血臭豆腐', category: '小吃' })).toEqual([])
  })

  it('空的底＝品名出挑料而且食品庫那一筆是 0 卡；套餐、還沒改成 0 的舊滷味不是', () => {
    expect(isPickBase(luwei, 0)).toBe(true)
    expect(isPickBase(luwei, 384)).toBe(false)
    expect(isPickBase({ name: '乳清', category: null }, 0)).toBe(false)
  })

  it('代碼：份數寫在代碼裡、同一樣料只留最後一個、照料單順序排在調味前；份數 1–9、不認得的料、不適用的食物都清掉', () => {
    expect(normalizeMods(['oil:normal', 'pick:instant-noodle:1', 'pick:tofu-sq:3', 'pick:tofu-sq:2'], luwei)).toEqual(['pick:tofu-sq:2', 'pick:instant-noodle:1', 'oil:normal'])
    expect(normalizeMods(['pick:tofu-sq:0', 'pick:tofu-sq:10', 'pick:tofu:1', 'pick:TOFU-SQ:1', 'oil:less', 'oil:normal'], luwei)).toEqual(['oil:normal'])
    expect(normalizeMods(['pick:tofu-sq:1', 'oil:normal'], { name: '雞腿便當', category: '便當' })).toEqual([])
    // 別的組照舊排前面（品名有雞腿的鹽水雞出去皮）
    expect(normalizeMods(['pick:broccoli:1', 'skin:off'], { name: '鹽水雞腿', category: '小吃' })).toEqual(['skin:off', 'pick:broccoli:1'])
  })

  it('不給 AI：挑料與調味不在 MOD_CODES', () => {
    expect(MOD_CODES.some((c) => c.startsWith('pick:') || c.startsWith('oil:'))).toBe(false)
  })

  it('點一下加一份、再點再加，最多 9 份；「−」拿掉一份，到 0 整樣拿掉', () => {
    let m = addPick([], 'tofu-sq', luwei, true)
    expect(m).toEqual(['pick:tofu-sq:1', 'oil:normal'])
    m = addPick(m, 'tofu-sq', luwei, true)
    expect(pickCount(m, 'tofu-sq')).toBe(2)
    for (let i = 0; i < 10; i++) m = addPick(m, 'tofu-sq', luwei, true)
    expect(pickCount(m, 'tofu-sq')).toBe(PICK_MAX_QTY)
    m = dropPick(['pick:tofu-sq:2', 'oil:less'], 'tofu-sq', luwei)
    expect(m).toEqual(['pick:tofu-sq:1', 'oil:less'])
    // 料全拿掉時調味一起拿掉（沒挑料調味不算，不留一個沒意義的代碼）
    expect(dropPick(m, 'tofu-sq', luwei)).toEqual([])
    expect(dropPick(['skin:off', 'pick:broccoli:1', 'oil:normal'], 'broccoli', { name: '鹽水雞腿', category: '小吃' })).toEqual(['skin:off'])
  })

  it('有料沒調味的（底還不是 0 時記的）帶上預設一般（withPickOil）：只有空的底、有料、還沒調味、12 個代碼沒滿才加', () => {
    expect(withPickOil(['pick:tofu-sq:1'], luwei, true)).toEqual(['pick:tofu-sq:1', 'oil:normal'])
    expect(withPickOil(['pick:tofu-sq:1', 'oil:less'], luwei, true)).toEqual(['pick:tofu-sq:1', 'oil:less'])
    expect(withPickOil([], luwei, true)).toEqual([])
    expect(withPickOil(['pick:broccoli:1'], set, false)).toEqual(['pick:broccoli:1'])
    // 12 樣料、沒有調味（底還是 384 時挑滿的）：加了會擠掉一樣料，不加
    const twelve = PICKS.slice(0, 12).map((p) => `pick:${p.id}:1`)
    expect(withPickOil(twelve, luwei, true)).toEqual(twelve)
    // 這時再加份數也不擠掉料（調味加不進去就不加）
    const more = addPick(twelve, PICKS[0].id, luwei, true)
    expect(picksOf(more)).toHaveLength(12)
    expect(pickCount(more, PICKS[0].id)).toBe(2)
    expect(more).not.toContain('oil:normal')
  })

  it('調味預設一般：空的底第一次挑才帶上「一般」；已經選了少油不換；底不是 0 的（套餐）不帶', () => {
    expect(addPick(['oil:less'], 'tofu-sq', luwei, true)).toEqual(['pick:tofu-sq:1', 'oil:less'])
    expect(addPick([], 'broccoli', set, false)).toEqual(['pick:broccoli:1'])
  })

  it('驗收算例：豆干×3＋王子麵＋一般＝486 卡；改成豆干×2＝422 卡', () => {
    const mods = ['pick:tofu-sq:3', 'pick:instant-noodle:1', 'oil:normal']
    expect(applyMods(zero, mods, luwei).result).toEqual({ kcal: 486, protein: 25.2, fat: 26.5, carb: 36.8 })
    expect(applyMods(zero, dropPick(mods, 'tofu-sq', luwei), luwei).result.kcal).toBe(422)
    expect(applyMods(zero, ['pick:tofu-sq:3', 'pick:instant-noodle:1', 'oil:less'], luwei).result.kcal).toBe(441)
  })

  it('調味只淋在料上：沒挑料時一般也是 0；套餐加一份綠花椰只加花椰（不多 45 卡）', () => {
    expect(applyMods(zero, ['oil:normal'], luwei).result.kcal).toBe(0)
    expect(applyMods(SET, addPick([], 'broccoli', set, false), set).result).toEqual({ kcal: 492, protein: 43.7, fat: 15.4, carb: 37.2 })
  })

  it('料單 21 樣、五組；數字照 spec 那張表', () => {
    expect(PICKS).toHaveLength(21)
    expect(PICK_GROUPS.map((g) => PICKS.filter((p) => p.group === g).length)).toEqual([5, 7, 2, 5, 2])
    expect(new Set(PICKS.map((p) => p.id)).size).toBe(21)
    expect(PICKS.find((p) => p.id === 'chicken-breast')!.m).toEqual({ kcal: 166, protein: 33.1, fat: 2.7, carb: 0.9 })
  })

  it('一次最多 12 個代碼：空的底扣掉調味那一格＝最多挑 11 樣，挑滿了再點沒挑的不動；套餐沒有調味＝12 樣', () => {
    const ids = PICKS.map((p) => p.id)
    let m: string[] = []
    for (const id of ids.slice(0, 13)) m = addPick(m, id, luwei, true)
    expect(m).toHaveLength(MAX_MODS)
    expect(picksOf(m)).toHaveLength(11)
    expect(pickLimit(m, luwei, true)).toBe(11)
    // 已挑的照樣能加份數
    expect(pickCount(addPick(m, ids[0], luwei, true), ids[0])).toBe(2)
    expect(pickLimit([], set, false)).toBe(12)
    // 還沒選調味：挑第一樣會帶上一般，先扣那一格（不然挑到第 12 樣時一般擠掉一樣料）
    expect(pickLimit([], luwei, true)).toBe(11)
    expect(pickLimit(['pick:tofu-sq:1'], luwei, true)).toBe(11)
    // 存進 DB 前也擋：超過 12 個代碼從料單後面拿掉
    expect(normalizeMods([...ids.map((id) => `pick:${id}:1`), 'oil:less'], luwei)).toHaveLength(MAX_MODS)
  })

  it('後綴「（豆干×3・王子麵・少油）」：一份不寫 ×1、一般不寫；摘要寫一般、沒挑料寫「沒挑料」', () => {
    expect(suffixOf(['pick:tofu-sq:3', 'pick:instant-noodle:1', 'oil:less'], luwei)).toBe('（豆干×3・王子麵・少油）')
    expect(suffixOf(['pick:tofu-sq:3', 'pick:instant-noodle:1', 'oil:normal'], luwei)).toBe('（豆干×3・王子麵）')
    expect(suffixOf(['oil:less'], luwei)).toBe('')
    expect(suffixOf(['skin:off', 'pick:broccoli:1'], { name: '鹽水雞腿', category: '小吃' })).toBe('（去皮・綠花椰）')
    expect(summaryOf(['pick:tofu-sq:3', 'pick:instant-noodle:1', 'oil:normal'], luwei)).toBe('豆干×3・王子麵・一般')
    expect(summaryOf([], luwei)).toBe('沒挑料')
  })

  it('一句話：一顆「料 N 樣」（沒挑是 ghost「＋料」），調味不另出一顆', () => {
    expect(modTokens(['pick:tofu-sq:3', 'pick:instant-noodle:1', 'oil:normal'], luwei).map((t) => [t.group, t.label, t.ghost])).toEqual([['pick', '料 2 樣', false]])
    expect(modTokens([], luwei).map((t) => [t.label, t.ghost])).toEqual([['＋料', true]])
  })

  it('算式：0 ＋ 豆干×3 192 ＋ 王子麵 249 ＋ 調味一般 45 ＝ 486 卡', () => {
    expect(calcLineOf(zero, ['pick:tofu-sq:3', 'pick:instant-noodle:1', 'oil:normal'], luwei)).toBe('0 ＋ 豆干×3 192 ＋ 王子麵 249 ＋ 調味一般 45 ＝ 486 卡')
  })

  it('倒推：有挑料代碼也算得回基準（料與調味都是加常數）', () => {
    const mods = ['pick:tofu-sq:3', 'pick:instant-noodle:1', 'oil:normal']
    const back = invertMods({ kcal: 486, protein: 25.2, fat: 26.5, carb: 36.8 }, mods, luwei)!
    expect(back).toEqual(zero)
    expect(invertMods(applyMods(SET, ['pick:broccoli:2'], set).result, ['pick:broccoli:2'], set)).toEqual(SET)
  })
})

/* 段 3a：之後自訂選項的代碼（x:<n>、pick:u<n>:<1-9>）這一版解不出來，但不能丟——帶著它們的紀錄收起微調、用紀錄自己的單份值。 */
describe('認不得的自訂代碼（段 3a）', () => {
  const luwei = { name: '滷味', category: '小吃' }

  it('照留、去重、照原本的相對順序排在已知代碼與挑料後、調味前；不是自訂格式的亂碼照舊拿掉', () => {
    expect(normalizeMods(['x:999', 'rice:half', 'x:999', 'pick:u3:2', 'x', 'pick:u3:0'], bento)).toEqual(['rice:half', 'x:999', 'pick:u3:2'])
    expect(normalizeMods(['oil:less', 'x:7', 'pick:tofu-sq:2'], luwei)).toEqual(['pick:tofu-sq:2', 'x:7', 'oil:less'])
  })

  it('內建代碼不適用照舊拿掉（便當的杯型），自訂的不看適不適用', () => {
    expect(normalizeMods(['cup:m', 'x:1'], bento)).toEqual(['x:1'])
  })

  it('算進 12 個：挑料截斷時扣掉它們（挑料按得回來，它們按不回來）', () => {
    const custom = Array.from({ length: 10 }, (_, i) => `x:${i + 1}`)
    const out = normalizeMods([...custom, 'pick:tofu-skin:1', 'pick:tofu-pouch:1', 'pick:tofu-sq:1', 'oil:normal'], luwei)
    expect(out).toHaveLength(MAX_MODS)
    expect(out.filter((c) => c.startsWith('x:'))).toEqual(custom)
    expect(picksOf(out)).toHaveLength(1)
    expect(out.at(-1)).toBe('oil:normal')
  })

  it('內建代碼不會把它們擠出 12 個：滿了先讓內建的出去（內建的按得回來）', () => {
    const custom = Array.from({ length: MAX_MODS }, (_, i) => `x:${i + 1}`)
    expect(normalizeMods([...custom, 'rice:half'], bento)).toEqual(custom)
    const eleven = custom.slice(0, 11)
    const thigh = { name: '滷雞腿便當', category: '便當' }
    expect(normalizeMods(['rice:half', 'skin:off', ...eleven], thigh).filter((c) => c.startsWith('x:'))).toEqual(eleven)
    expect(normalizeMods(['rice:half', 'skin:off', ...eleven], thigh)).toHaveLength(MAX_MODS)
  })

  it('sameKnownMods：只比認得的那半，不看順序與自訂選項', () => {
    expect(sameKnownMods(['rice:half', 'x:9'], ['x:9', 'rice:half'], bento)).toBe(true)
    expect(sameKnownMods(['rice:half', 'x:9'], ['rice:half'], bento)).toBe(true)
    expect(sameKnownMods(['rice:none', 'x:9'], ['rice:half', 'x:9'], bento)).toBe(false)
    expect(sameKnownMods(['x:9'], ['rice:half', 'x:9'], bento)).toBe(false)
  })

  it('applyMods 不算它們、後綴不寫它們', () => {
    expect(applyMods(bentoM, ['x:999', 'rice:half'], bento).result).toEqual(applyMods(bentoM, ['rice:half'], bento).result)
    expect(applyMods(bentoM, ['x:999'], bento).result).toEqual(bentoM)
    expect(suffixOf(['x:999', 'rice:half'], bento)).toBe(suffixOf(['rice:half'], bento))
  })

  it('hasUnknownMods：有 x:<n> 或 pick:u<n>:<1-9> 才算', () => {
    expect(hasUnknownMods(['rice:half', 'x:12'], bento)).toBe(true)
    expect(hasUnknownMods(['pick:u4:9'], bento)).toBe(true)
    expect(hasUnknownMods(['pick:tofu-sq:1', 'oil:normal', 'x', 'pick:u1:0'], bento)).toBe(false)
    expect(hasUnknownMods(null, bento)).toBe(false)
  })
})
