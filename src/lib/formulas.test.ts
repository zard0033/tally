import { describe, expect, it } from 'vitest'
import {
  kcalText,
  computeTargets,
  formulaBmr,
  num,
  numOrNull,
  pct,
  pickBarRight,
  rateMonthlyToWeekly,
  rateWeeklyToMonthly,
  rowOverage,
  sumIntake,
  type Profile,
  type Targets,
} from './formulas'

const baseProfile: Profile = {
  sex: 'male',
  birth_year: 1993,
  height_cm: 175,
  activity_factor: 1.375,
  goal: 'cut',
  rate_kg_per_week: 0.5,
  protein_g_per_kg: 2.0,
  use_custom_targets: false,
  custom_kcal: null,
  custom_protein_g: null,
  custom_fat_g: null,
  custom_carb_g: null,
}
const REF = '2026-01-05' // 本週一（週快照的參考日）：年齡＝2026－1993＝33，固定注入不受測試執行日期影響

describe('computeTargets：Mifflin-St Jeor（沒有體脂率）', () => {
  const t = computeTargets(baseProfile, 75.95, null, REF)

  it('年齡 = 今年－出生年', () => {
    expect(t.age).toBe(33)
  })
  it('BMR = Mifflin-St Jeor', () => {
    expect(t.bmr).toBeCloseTo(10 * 75.95 + 6.25 * 175 - 5 * 33 + 5, 2)
  })
  it('TDEE = BMR × activity_factor', () => {
    expect(t.tdee).toBeCloseTo((t.bmr as number) * 1.375, 2)
  })
  it('減重：TDEE 減每日熱量差額（0.5 kg/週 × 7700 ÷ 7）', () => {
    const delta = (0.5 * 7700) / 7
    expect(t.kcal).toBeCloseTo((t.tdee as number) - delta, 2)
  })
  it('蛋白質 = 體重 × g/kg', () => {
    expect(t.protein).toBeCloseTo(75.95 * 2.0, 2)
  })
  it('脂肪＝體重 × 0.85 g/kg（固定）；碳水吃剩餘熱量，未捨入熱量總和 = kcal', () => {
    expect(t.fat).toBeCloseTo(75.95 * 0.85, 2)
    expect(t.carb).toBeCloseTo((t.kcal - t.protein * 4 - t.fat * 9) / 4, 2)
    expect(t.protein * 4 + t.fat * 9 + t.carb * 4).toBeCloseTo(t.kcal, 2)
  })
})

describe('computeTargets：Katch-McArdle（有體脂率）', () => {
  it('BMR 用去脂體重算，且與 Mifflin-St Jeor 不同值', () => {
    const withFat = computeTargets(baseProfile, 75.95, 22, REF)
    const withoutFat = computeTargets(baseProfile, 75.95, null, REF)
    const leanMass = 75.95 * (1 - 22 / 100)
    expect(withFat.bmr).toBeCloseTo(370 + 21.6 * leanMass, 2)
    expect(withFat.bmr).not.toBeCloseTo(withoutFat.bmr as number, 0)
  })
})

describe('computeTargets：體脂先轉數字、年齡看參考日（v2.196）', () => {
  it('體脂是字串（PostgREST 的 numeric）也走 Katch-McArdle，不靜默落到 Mifflin', () => {
    const fromString = computeTargets(baseProfile, 75.95, '22.0', REF)
    expect(fromString.bmr).toBeCloseTo(370 + 21.6 * 75.95 * (1 - 22 / 100), 6)
  })
  it('體脂 null、undefined、讀不懂的字串、0 都當沒有，走 Mifflin', () => {
    const mifflin = computeTargets(baseProfile, 75.95, null, REF).bmr
    for (const v of [undefined, 'abc', 0]) expect(computeTargets(baseProfile, 75.95, v, REF).bmr).toBe(mifflin)
  })
  it('年齡以參考日（本週一）的年份為準：跨年那週的週一還在舊年，年齡照舊年算', () => {
    expect(computeTargets(baseProfile, 75.95, null, '2025-12-29').age).toBe(32)
    expect(computeTargets(baseProfile, 75.95, null, '2026-01-05').age).toBe(33)
  })
  it('formulaBmr 吃同一套：字串體脂、參考日', () => {
    expect(formulaBmr(baseProfile, 70, '20', REF)).toBeCloseTo(370 + 21.6 * 70 * 0.8, 6)
    expect(formulaBmr(baseProfile, 70, null, REF)).toBeCloseTo(10 * 70 + 6.25 * 175 - 5 * 33 + 5, 6)
  })
})

describe('computeTargets：目標調整', () => {
  it('goal=bulk：TDEE 加每日熱量差額', () => {
    const t = computeTargets({ ...baseProfile, goal: 'bulk' }, 75.95, null, REF)
    const delta = (0.5 * 7700) / 7
    expect(t.kcal).toBeCloseTo((t.tdee as number) + delta, 2)
  })
  it('goal=maintain：不調整，rate 欄位不使用', () => {
    const t = computeTargets({ ...baseProfile, goal: 'maintain', rate_kg_per_week: null }, 75.95, null, REF)
    expect(t.kcal).toBeCloseTo(t.tdee as number, 2)
  })
  it('脂肪不受目標影響，三種目標的脂肪目標相同（都是體重 × 0.85）', () => {
    const cut = computeTargets({ ...baseProfile, goal: 'cut' }, 75.95, null, REF)
    const maintain = computeTargets({ ...baseProfile, goal: 'maintain', rate_kg_per_week: null }, 75.95, null, REF)
    const bulk = computeTargets({ ...baseProfile, goal: 'bulk' }, 75.95, null, REF)
    expect(cut.fat).toBeCloseTo(75.95 * 0.85, 2)
    expect(maintain.fat).toBeCloseTo(75.95 * 0.85, 2)
    expect(bulk.fat).toBeCloseTo(75.95 * 0.85, 2)
    expect(cut.carb).toBeLessThan(maintain.carb) // 目標熱量的增減全部反映在碳水
    expect(maintain.carb).toBeLessThan(bulk.carb)
  })
})

describe('computeTargets：自訂目標', () => {
  it('use_custom_targets=true 時直接回傳四個自訂值，不跑公式', () => {
    const t = computeTargets({
      ...baseProfile,
      use_custom_targets: true,
      custom_kcal: 1800,
      custom_protein_g: 150,
      custom_fat_g: 60,
      custom_carb_g: 180,
    }, 75.95, 22, REF)
    expect(t).toMatchObject({ bmr: null, tdee: null, kcal: 1800, protein: 150, fat: 60, carb: 180 })
  })
})

describe('computeTargets：邊界情況（precommit-review 抓到的兩個真實案例）', () => {
  it('碳水夾住 0——蛋白質＋脂肪熱量吃光目標熱量時，碳水不會變負數', () => {
    // 55kg／輕度活動／減重 1.0 kg 週／2.0 g/kg：TDEE≈1483.75，kcal≈680.5，
    // 蛋白質 110g=440卡＋脂肪 46.75g=420.75卡，未夾住的話碳水會是負的
    const t = computeTargets(
      { ...baseProfile, activity_factor: 1.2, rate_kg_per_week: 1.0, protein_g_per_kg: 2.0 },
      55,
      null,
      REF,
    )
    expect(t.fat).toBeCloseTo(55 * 0.85, 2) // 脂肪固定，不參與夾住
    expect(t.carb).toBe(0)
  })

  it('goal≠maintain 但 rate 是 null（例如 migration 忘記回填）：kcal 變 NaN，不靜默當成維持態', () => {
    const t = computeTargets({ ...baseProfile, goal: 'cut', rate_kg_per_week: null }, 75.95, null, REF)
    expect(Number.isFinite(t.kcal)).toBe(false)
  })
})

describe('numOrNull', () => {
  it('null/undefined/非數字字串回 null', () => {
    expect(numOrNull(null)).toBeNull()
    expect(numOrNull(undefined)).toBeNull()
    expect(numOrNull('abc')).toBeNull()
  })
  it('有效數字（含數字字串）原樣回傳', () => {
    expect(numOrNull(1993)).toBe(1993)
    expect(numOrNull('1993')).toBe(1993)
  })
})

describe('rateWeeklyToMonthly／rateMonthlyToWeekly（kg/週 ↔ kg/月，52 週/12 月換算）', () => {
  it('往返一致', () => {
    expect(rateMonthlyToWeekly(rateWeeklyToMonthly(0.3))).toBeCloseTo(0.3, 9)
  })
  it('1 kg/月 ≈ 0.2308 kg/週', () => {
    expect(rateWeeklyToMonthly(0.2307692308)).toBeCloseTo(1, 6)
  })
})

describe('pct', () => {
  it('分母為 0 回 0', () => {
    expect(pct(10, 0)).toBe(0)
  })
  it('NaN 回 0', () => {
    expect(pct(NaN, 100)).toBe(0)
  })
  it('破表夾住 100', () => {
    expect(pct(227.9, 214)).toBe(100)
  })
})

describe('sumIntake', () => {
  it('未捨入加總', () => {
    expect(sumIntake([{ qty: 3, kcal: 10.4, protein: 0, fat: 0, carb: 0 }]).kcal).toBeCloseTo(31.2, 3)
  })
})

describe('num', () => {
  it('null/undefined 回 NaN', () => {
    expect(Number.isNaN(num(null))).toBe(true)
    expect(Number.isNaN(num(undefined))).toBe(true)
  })
  it('其餘交給 Number()', () => {
    expect(num('12.5')).toBe(12.5)
    expect(num(3)).toBe(3)
  })
})

describe('kcalText（DESIGN.md v2.195：記一筆的卡數千分位）', () => {
  it('四捨五入到整數、千分位逗號', () => {
    expect(kcalText(1299.6)).toBe('1,300')
    expect(kcalText(980.4)).toBe('980')
    expect(kcalText(12345)).toBe('12,345')
  })
  it('0 與負數照寫（超過多少由呼叫端取絕對值）', () => {
    expect(kcalText(0)).toBe('0')
    expect(kcalText(-1500)).toBe('-1,500')
  })
})

describe('pickBarRight（DESIGN.md v2.195：收據條「記下後還能吃 N」／「記下後會超 N」）', () => {
  it('今日未超標：還能吃的量、over 為 false', () => {
    const r = pickBarRight(true, 900, 1860, 300)
    expect(r).toEqual({ ariaLabel: '剩 660 大卡', over: false, amount: 660 })
  })
  it('今日超標：會超的量是正數、over 為 true', () => {
    const r = pickBarRight(true, 1500, 1860, 400)
    expect(r).toEqual({ ariaLabel: '超出 40 大卡', over: true, amount: 40 })
  })
  it('剛好打平（== 不算超標）：還能吃 0、不是會超', () => {
    const r = pickBarRight(true, 1000, 1860, 860)
    expect(r).toEqual({ ariaLabel: '剩 0 大卡', over: false, amount: 0 })
  })
  it('非今日（歷史日）：一律當天總數，over 恆 false', () => {
    const r = pickBarRight(false, 1500, 1860, 400)
    expect(r).toEqual({ ariaLabel: '共 1900 大卡', over: false, amount: 1900 })
  })
})

const targets: Targets = { age: 0, bmr: 0, tdee: 0, formulaTdee: 0, kcal: 1860, protein: 126, fat: 56, carb: 214 }

describe('rowOverage（逐筆超標預警；v2.196 起只看熱量）', () => {
  it('沒超過熱量回 0', () => {
    const base = { kcal: 1000, protein: 60, fat: 20, carb: 100 }
    expect(rowOverage(base, 100, targets)).toEqual({ kcal: 0 })
  })
  it('熱量被推過線：超多少', () => {
    const base = { kcal: 1800, protein: 60, fat: 20, carb: 100 }
    expect(rowOverage(base, 100, targets)).toEqual({ kcal: 40 })
  })
  it('脂肪、碳水已經超過目標也沒有超過狀態（spec「上游重做」第 10 條）', () => {
    const base = { kcal: 1000, protein: 60, fat: 90, carb: 400 }
    expect(rowOverage(base, 0, targets)).toEqual({ kcal: 0 })
  })
  it('已勾選的這一筆（base 已含它）——加 0 不重複疊加', () => {
    const base = { kcal: 1900, protein: 60, fat: 60, carb: 100 }
    expect(rowOverage(base, 0, targets)).toEqual({ kcal: 40 })
  })
  it('== 不算超標，判定用捨入到一位小數的值：1860.04 對 1860 不超、1860.4 超 0.4', () => {
    expect(rowOverage({ kcal: 1860.04, protein: 0, fat: 0, carb: 0 }, 0, targets).kcal).toBe(0)
    expect(rowOverage({ kcal: 1860.4, protein: 0, fat: 0, carb: 0 }, 0, targets).kcal).toBeCloseTo(0.4, 10)
  })
})

describe('computeTargets：measured_tdee（確認過的回推維持熱量）', () => {
  // baseProfile：減重 0.5 kg/週 ⇒ 每天差 0.5 × 7700 ÷ 7 ＝ 550；蛋白 2.0 g/kg
  const measured = { ...baseProfile, measured_tdee: 2000 }
  it('有值就取代 BMR × 活動係數：目標＝2000 − 550', () => {
    const t = computeTargets(measured, 75.95, null, REF)
    expect(t.tdee).toBe(2000)
    expect(t.kcal).toBe(1450)
    // 碳水＝(1450 − 75.95×2×4 − 75.95×0.85×9) ÷ 4 ＝ (1450 − 607.6 − 581.0175) ÷ 4
    expect(t.carb).toBeCloseTo(65.3456, 3)
  })
  it('BMR 與公式值照算：不受回推值影響，蛋白質與脂肪也不變', () => {
    const plain = computeTargets(baseProfile, 75.95, null, REF)
    const t = computeTargets(measured, 75.95, null, REF)
    expect(t.bmr).toBe(plain.bmr)
    expect(t.formulaTdee).toBe(plain.tdee)
    expect(t.protein).toBe(plain.protein)
    expect(t.fat).toBe(plain.fat)
  })
  it('維持與增肌同樣吃回推值', () => {
    expect(computeTargets({ ...measured, goal: 'maintain' }, 75.95, null, REF).kcal).toBe(2000)
    expect(computeTargets({ ...measured, goal: 'bulk' }, 75.95, null, REF).kcal).toBe(2550)
  })
  it('PostgREST 的 numeric 字串也吃；null 與沒有這欄都走公式', () => {
    expect(computeTargets({ ...baseProfile, measured_tdee: '2000.0' }, 75.95, null, REF).tdee).toBe(2000)
    const plain = computeTargets(baseProfile, 75.95, null, REF)
    expect(computeTargets({ ...baseProfile, measured_tdee: null }, 75.95, null, REF).tdee).toBe(plain.tdee)
    expect(plain.tdee).toBe(plain.formulaTdee)
  })
  it('自訂目標優先於回推值', () => {
    const t = computeTargets({ ...measured, use_custom_targets: true, custom_kcal: 1800, custom_protein_g: 130, custom_fat_g: 60, custom_carb_g: 185 }, 75.95, null, REF)
    expect(t.kcal).toBe(1800)
    expect(t.tdee).toBeNull()
    expect(t.formulaTdee).toBeNull()
  })
})
