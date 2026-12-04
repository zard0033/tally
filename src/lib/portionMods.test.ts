import { describe, expect, it } from 'vitest'
import { aiMarked, applyMods, isModOnly, modsInText, stripModWords, calcLineOf, groupsFor, invertMods, invertModsClamped, MOD_CODES, modTokens, pickInGroup, sameInGroup, normalizeMods, noodleGramsOf, riceGramsOf, HEALTH_BOX_RICE_MAX_G, suffixOf, summaryOf, toggleMod, type Macros, type ModTarget } from './portionMods'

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
    expect(groupsFor({ name: '麻辣鴨血臭豆腐', category: '其他正餐' })).toEqual([])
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
