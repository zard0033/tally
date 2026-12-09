import { describe, expect, it } from 'vitest'
import { countByFood, kcalByFood, rankUnverified, sourceTag, SOURCE_CHOICES } from './foodSource'

describe('sourceTag', () => {
  it('兩邊都標：粗估／官方', () => {
    expect(sourceTag(false)).toBe('粗估')
    expect(sourceTag(true)).toBe('官方')
  })
  it('表單只有兩格：官方標示、粗估', () => {
    expect(SOURCE_CHOICES.map((c) => c.label)).toEqual(['官方標示', '粗估'])
  })
})

describe('kcalByFood', () => {
  it('快照熱量 × 份量，同一樣加總；numeric 欄回字串也照算', () => {
    const m = kcalByFood([
      { food_id: 1, kcal: 100, qty: 2 },
      { food_id: 1, kcal: 100, qty: 0.5 },
      { food_id: 2, kcal: '80' as unknown as number, qty: '1' as unknown as number },
    ])
    expect(m.get(1)).toBe(250)
    expect(m.get(2)).toBe(80)
    expect(m.has(3)).toBe(false)
  })
  it('不指食物的紀錄（food_id 空）略過', () => {
    expect([...kcalByFood([{ food_id: null, kcal: 300, qty: 1 }, { food_id: 4, kcal: 50, qty: 1 }])]).toEqual([[4, 50]])
  })
})

describe('countByFood（食品庫「有 N 筆紀錄」，段 2 乙）', () => {
  it('一筆紀錄算一筆、不看份量；不指食物的略過', () => {
    const m = countByFood([{ food_id: 1 }, { food_id: 1 }, { food_id: 2 }, { food_id: null }, { food_id: 1 }])
    expect([...m]).toEqual([[1, 3], [2, 1]])
  })
})

describe('rankUnverified', () => {
  const f = (id: number, name: string, verified: boolean) => ({ id, name, verified })
  const foods = [f(1, '乙', false), f(2, '甲', false), f(3, '丙', true), f(4, '丁', false), f(5, '戊', true), f(6, '己', true), f(7, '庚', false)]
  it('只留粗估，吃最多的在前，沒吃過的排最後、照品名', () => {
    const eaten = new Map([[1, 300], [4, 900], [3, 5000], [5, 9999]])
    expect(rankUnverified(foods, eaten).map((x) => x.id)).toEqual([4, 1, 2, 7])
  })
  it('一樣都沒吃過 → 全照品名', () => {
    expect(rankUnverified(foods, new Map()).map((x) => x.name)).toEqual(['乙', '甲', '丁', '庚'].sort((a, b) => a.localeCompare(b, 'zh-Hant')))
  })
  it('不改動傳進來的陣列', () => {
    const copy = [...foods]
    rankUnverified(foods, new Map([[7, 1]]))
    expect(foods).toEqual(copy)
  })
})
