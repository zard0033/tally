/* 改店（spec「食品庫地基重做 段 3」3a）：寫法收集、改名、併店、店類、擋下。資料庫那半（rename_store）對線上驗。 */
import { describe, expect, it } from 'vitest'
import { foldKey } from './logFind'
import { ALIAS_LEN_MAX, nameProblem, planRename, STORE_ALIAS_MAX, STORE_NAME_MAX, storeSpellings, type EditStore, type RawStoreData } from './storeEdit'
import type { StoreRow } from './storeKind'

const ROWS: StoreRow[] = [
  { name: '7-ELEVEN', kind: '便利商店', aliases: ['7-11'] },
  { name: '全家', kind: '便利商店' },
]
const RAW: RawStoreData = {
  foods: [
    { vendor: '7-ELEVEN', aliases: [] },
    { vendor: '7-11', aliases: ['7-11 茶葉蛋'] },
    { vendor: '７－ELEVEN' },
    { vendor: null, aliases: ['全家 乳清', '乳清蛋白'] },
    { vendor: '全家' },
    { vendor: '大和' },
    { vendor: '八方雲集' },
    { vendor: '立京燒臘' },
  ],
  records: [{ vendor: ' 7-ELEVEN ' }, { vendor: '全家' }, { vendor: null }],
  rows: ROWS,
}
const store = (name: string, row: StoreRow | null, kind: string | null, items: number, records: number): EditStore => ({ key: foldKey(name), name, kind, row, items, records })
const S7 = store('7-ELEVEN', ROWS[0], '便利商店', 3, 1)
const SF = store('全家', ROWS[1], '便利商店', 2, 1)
const SD = store('大和', null, null, 1, 0)
const SB = store('八方雲集', null, null, 1, 0)
const SL = store('立京燒臘', null, '燒臘', 1, 0)
const ALL = [S7, SF, SD, SB, SL]

describe('storeSpellings', () => {
  it('同一家所有原樣寫法：店家列與舊名字、食物店家、叫法的店家段、紀錄（全半形大小寫照摺疊算同一家，原樣照送）', () => {
    expect(storeSpellings(S7.key, RAW)).toEqual(['7-ELEVEN', '7-11', '７－ELEVEN', ' 7-ELEVEN '])
    expect(storeSpellings(SF.key, RAW)).toEqual(['全家'])
  })
})

describe('planRename', () => {
  it('名字沒變是 null（只改店類走 setStoreKind）', () => {
    expect(planRename(S7, ALL, '7-ELEVEN', null, RAW)).toBeNull()
    expect(planRename(S7, ALL, ' 7-ELEVEN ', '便當', RAW)).toBeNull()
  })

  it('改名：送這家所有寫法、店類留這家的；「店家 品名」叫法跟著改；舊名字幾個', () => {
    const p = planRename(S7, ALL, '統一超商', null, RAW)!
    expect(p.oldNames).toEqual(['7-ELEVEN', '7-11', '７－ELEVEN', ' 7-ELEVEN '])
    expect(p.newName).toBe('統一超商')
    expect(p.newKind).toBe('便利商店')
    expect(p.merge).toBeNull()
    expect(p.aliases).toEqual(['統一超商 茶葉蛋'])
    expect(p.aliasCount).toBe(4)
    expect(p.block).toBeNull()
    // 改名時選了店類就照選的
    expect(planRename(S7, ALL, '統一超商', '便當', RAW)!.newKind).toBe('便當')
  })

  it('打別家的舊名字（711＝7-11＝7-ELEVEN）＝併進那家：新名字用那家的、兩家寫法都送、兩家各自的數字；有列的那家店類留著（null）、不問', () => {
    const p = planRename(SF, ALL, '711', null, RAW)!
    expect(p.newName).toBe('7-ELEVEN')
    expect(p.merge).toEqual({ from: { name: '全家', items: 2, records: 1 }, into: { name: '7-ELEVEN', items: 3, records: 1 } })
    expect([...p.oldNames].sort()).toEqual(['7-11', '7-ELEVEN', '７－ELEVEN', ' 7-ELEVEN ', '全家'].sort())
    expect(p.newKind).toBeNull()
    expect(p.needKind).toBe(false)
    expect(p.aliases).toEqual(['7-ELEVEN 茶葉蛋', '7-ELEVEN 乳清'])
    expect(p.block).toBeNull()
  })

  it('打別家的正式店名也是併店（大小寫不同照樣）', () => {
    expect(planRename(SF, ALL, '7-eleven', null, RAW)!.merge?.into.name).toBe('7-ELEVEN')
  })

  it('併進沒有列的店：店類照目標店的（店名看得出的也算）→ 這家的 → 選的；兩家都沒有才要選', () => {
    expect(planRename(SB, ALL, '立京燒臘', null, RAW)!.newKind).toBe('燒臘')
    expect(planRename(SL, ALL, '大和', null, RAW)!.newKind, '目標沒有就用這家的').toBe('燒臘')
    const ask = planRename(SB, ALL, '大和', null, RAW)!
    expect(ask.needKind).toBe(true)
    expect(ask.block).toBe('這家還沒定店類，先選一個')
    const chosen = planRename(SB, ALL, '大和', '麵食', RAW)!
    expect(chosen.newKind).toBe('麵食')
    expect(chosen.needKind).toBe(false)
    expect(chosen.block).toBeNull()
  })

  it('沒有店類的店只改名也要選（店家列的店類不能空）', () => {
    expect(planRename(SD, ALL, '大和麵館', null, RAW)!.block).toBe('這家還沒定店類，先選一個')
    expect(planRename(SD, ALL, '大和麵館', '麵食', RAW)!.block).toBeNull()
  })

  it('改寫後有叫法超過 40 字：擋下、寫出是哪一個', () => {
    const item = '茶'.repeat(30)
    const raw = { ...RAW, foods: [...RAW.foods, { vendor: null, aliases: [`7-11 ${item}`] }] }
    const longName = '統一超商便利商店股份有限公司'
    const p = planRename(S7, ALL, longName, null, raw)!
    expect(p.block).toBe(`改了以後「${longName} ${item}」超過 ${ALIAS_LEN_MAX} 字，先把它改短`)
    expect(planRename(S7, ALL, '統一', null, raw)!.block, '短名字改寫後沒超過').toBeNull()
  })

  it('兩家舊名字合起來超過 50 個：擋下', () => {
    const many = (p: string, n: number) => Array.from({ length: n }, (_, i) => `${p}${i}`)
    const rows: StoreRow[] = [
      { name: '7-ELEVEN', kind: '便利商店', aliases: ['7-11', ...many('a', 29)] },
      { name: '全家', kind: '便利商店', aliases: many('b', 20) },
    ]
    const raw = { ...RAW, rows }
    const s7 = { ...S7, row: rows[0] }
    const sf = { ...SF, row: rows[1] }
    const p = planRename(sf, [s7, sf], '7-ELEVEN', null, raw)!
    // 全家＋全家的 20 個＋7-ELEVEN 的 30 個（7-ELEVEN 自己不算）＋兩個 7-ELEVEN 的舊寫法（全形、前後空白）
    expect(p.aliasCount).toBeGreaterThan(STORE_ALIAS_MAX)
    expect(p.block).toBe(`兩家的舊名字合起來 ${p.aliasCount} 個，超過 ${STORE_ALIAS_MAX} 個`)
  })

  it('叫法的切法跟 splitAlias 同一條：全形空白、前後與連續空白也算「店家 品名」，改寫成「新店名 品名」、重複的只留一個', () => {
    const raw = { ...RAW, foods: [{ vendor: null, aliases: ['7-11\u3000茶葉蛋', ' 7-11  茶葉蛋 ', '7-11\u0085茶葉蛋'] }], records: [] }
    expect(storeSpellings(S7.key, raw)).toEqual(['7-ELEVEN', '7-11'])
    expect(planRename(S7, ALL, '統一超商', null, raw)!.aliases).toEqual(['統一超商 茶葉蛋'])
  })

  it('名字檢查擋在預覽', () => {
    expect(planRename(SF, ALL, '', null, RAW)!.block).toBe('店名不能空白')
  })
})

describe('nameProblem', () => {
  it('1–40 字；真的改了的名字不能有空白（舊名字原本就有空白的照留）', () => {
    expect(nameProblem('  ', [])).toBe('店名不能空白')
    expect(nameProblem('字'.repeat(STORE_NAME_MAX), [])).toBeNull()
    expect(nameProblem('字'.repeat(STORE_NAME_MAX + 1), [])).toBe(`店名最多 ${STORE_NAME_MAX} 字`)
    expect(nameProblem('全家 公館', [])).toBe('店名不能有空白')
    expect(nameProblem('全家 公館', ['全家 公館'])).toBeNull()
  })
})
