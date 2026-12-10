import { describe, expect, it } from 'vitest'
import { normalizeQty, parseTypedQty, qtyChoices } from './quantity'

describe('normalizeQty', () => {
  const cases: Array<[unknown, number]> = [
    ['', 1],
    ['0', 1],
    ['-2', 1],
    ['abc', 1],
    ['1.5', 1.5],
    ['2', 2],
  ]
  for (const [input, want] of cases) {
    it(`normalizeQty(${JSON.stringify(input)}) === ${want}`, () => {
      expect(normalizeQty(input)).toBe(want)
    })
  }
})

describe('parseTypedQty', () => {
  const cases: Array<[string, number | null]> = [
    ['', null],
    ['  ', null],
    ['0', null],
    ['-2', null],
    ['abc', null],
    ['1.', 1],
    ['1.5', 1.5],
    [' 2 ', 2],
    ['1.234', 1.234], // 打字途中不捨入，捨入留給 normalizeQty
  ]
  for (const [input, want] of cases) {
    it(`parseTypedQty(${JSON.stringify(input)}) === ${want}`, () => {
      expect(parseTypedQty(input)).toBe(want)
    })
  }
})

describe('qtyChoices', () => {
  it('品名結尾寫「顆」或「1顆」＝按顆算', () => {
    for (const name of ['招牌鍋貼（顆）', '豬肉鍋貼（顆）', '水餃（薄皮 1顆）']) expect(qtyChoices(name).unit).toBe('顆')
  })
  it('一份幾顆、別的單位、沒寫＝按份算', () => {
    for (const name of ['水餃（１０顆）', '水餃（10顆）', '水餃（21顆）', '燕麥片（5匙）', '炸雞腿便當']) expect(qtyChoices(name).unit).toBe('份')
  })
  it('份：半／1／1½／2／3，其他一下 0.1', () => {
    const c = qtyChoices('便當')
    expect(c.presets.map((p) => [p.value, p.label])).toEqual([[0.5, '半'], [1, '1'], [1.5, '1½'], [2, '2'], [3, '3']])
    expect(c.step).toBe(0.1)
  })
})
