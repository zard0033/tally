import { describe, expect, it } from 'vitest'
import {
  BASELINE_NEEDS,
  DEADBAND_MIN_KCAL,
  MAX_GAP_DAYS,
  WEEKLY_STEP_MAX_KCAL,
  WINDOW_DAYS,
  WINDOW_WEEKS,
  baselineWindow,
  dailyKcalFromRows,
  estimateBelowBmr,
  estimateMaintenance,
  expectedWeeklyChangeKg,
  needsWeeklyCheck,
  restoreTdeePatch,
  segmentedFit,
  weeklyCheck,
  weeklyCheckPatch,
  type BaselineResult,
  type DailyKcal,
  type WeeklyCheckInput,
  type WeightPoint,
} from './baseline'
import { mondayOf, shiftDate } from './dates'

/* 全部用合成資料、固定日期，不依賴系統時鐘。本週一 MON＝2026-12-14，窗尾 END＝上週日 2026-12-13，
   窗口＝END 往前 112 天（含 END），本週一以後不在裡面。體重都是示意值。 */
const MON = '2026-12-14'
const END = '2026-12-13'
const W = WINDOW_DAYS
const dayAt = (i: number) => shiftDate(END, -i) // i=0 是窗尾，i=W−1 是窗首

const log = (days: number, kcal: number): DailyKcal[] =>
  Array.from({ length: days }, (_, i) => ({ date: dayAt(i), kcal, complete: true }))

/** offset from..to（含，from > to）每天都完整 */
const run = (from: number, to: number, kcal = 1800): DailyKcal[] =>
  Array.from({ length: from - to + 1 }, (_, i) => ({ date: dayAt(from - i), kcal, complete: true }))

/** 窗首到窗尾每 everyDays 天一筆，體重以 slopePerWeek（kg/週）線性變化 */
const weightsAt = (start: number, slopePerWeek: number, everyDays = 3, noise: number[] = []): WeightPoint[] => {
  const out: WeightPoint[] = []
  for (let i = W - 1, n = 0; i >= 0; i -= everyDays, n++) {
    out.push({ date: dayAt(i), kg: start + (slopePerWeek / 7) * (W - 1 - i) + (noise[n % Math.max(noise.length, 1)] ?? 0) })
  }
  return out
}

const at = (offsets: readonly number[], kg: number): WeightPoint[] => offsets.map((i) => ({ date: dayAt(i), kg }))

describe('窗口與門檻常數', () => {
  it('窗口 16 週、空超過 7 天切串、門檻就是 spec 寫的那幾個數（改門檻要連 spec 一起改）', () => {
    expect(WINDOW_DAYS).toBe(112)
    expect(WINDOW_WEEKS).toBe(16)
    expect(MAX_GAP_DAYS).toBe(7)
    expect(BASELINE_NEEDS).toEqual({ loggedDays: 42, weighIns: 4, weightSpanDays: 35, recentDays: 4 })
    expect(DEADBAND_MIN_KCAL).toBe(50)
    expect(WEEKLY_STEP_MAX_KCAL).toBe(100)
  })
})

describe('baselineWindow：錨在上週日', () => {
  it('窗尾是本週一的前一天、窗首往前 111 天（共 112 天，含窗尾）', () => {
    expect(baselineWindow(MON)).toEqual({ from: '2026-08-24', end: END })
  })
  it('跨週邊界：週中第一次開 App 也照本週一算；週日還屬於上一週', () => {
    expect(baselineWindow(mondayOf('2026-12-16'))).toEqual(baselineWindow(MON))
    expect(baselineWindow(mondayOf('2026-12-20'))).toEqual(baselineWindow(MON))
    expect(baselineWindow(mondayOf(END)).end).toBe('2026-12-06')
  })
  it('跨年', () => {
    expect(baselineWindow('2027-01-04')).toEqual({ from: '2026-09-14', end: '2027-01-03' })
  })
})

describe('estimateMaintenance — 算出來的數字', () => {
  it('體重持平：維持熱量＝平均攝取', () => {
    const r = estimateMaintenance(log(W, 1800), weightsAt(75, 0), END)
    expect(r.status).toBe('ok')
    if (r.status === 'ok') expect(r.maintenance).toBeCloseTo(1800, 0)
  })

  it('體重每週掉 0.3 kg：吃的比燒的少 330 卡/天，維持熱量＝攝取＋330', () => {
    const r = estimateMaintenance(log(W, 1700), weightsAt(77, -0.3), END)
    expect(r.status).toBe('ok')
    if (r.status === 'ok') expect(r.maintenance).toBeCloseTo(1700 + 330, 0)
  })

  it('體重每週漲 0.3 kg：維持熱量＝攝取－330', () => {
    const r = estimateMaintenance(log(W, 2200), weightsAt(75, 0.3), END)
    expect(r.status).toBe('ok')
    if (r.status === 'ok') expect(r.maintenance).toBeCloseTo(2200 - 330, 0)
  })

  it('無雜訊時區間收斂到點；有雜訊時區間包住估計值', () => {
    const clean = estimateMaintenance(log(W, 1800), weightsAt(75, -0.2), END)
    const noisy = estimateMaintenance(log(W, 1800), weightsAt(75, -0.2, 3, [0.4, -0.5, 0.3, -0.2, 0.6]), END)
    expect(clean.status).toBe('ok')
    expect(noisy.status).toBe('ok')
    if (clean.status === 'ok') {
      expect(clean.low).toBeCloseTo(clean.maintenance, 0)
      expect(clean.high).toBeCloseTo(clean.maintenance, 0)
    }
    if (noisy.status === 'ok') {
      expect(noisy.low).toBeLessThan(noisy.maintenance)
      expect(noisy.high).toBeGreaterThan(noisy.maintenance)
    }
  })

  it('起點不早於窗口裡第一個完整日：from 是第一個完整日、end 是上週日', () => {
    const r = estimateMaintenance(run(80, 0), at([80, 60, 40, 20, 0], 75), END)
    expect(r.status).toBe('ok')
    if (r.status === 'ok') {
      expect(r.from).toBe(dayAt(80))
      expect(r.end).toBe(END)
      expect(r.loggedDays).toBe(81)
      expect(r.runs).toBe(1)
    }
  })
})

describe('estimateMaintenance — 資料不足（合計口徑）', () => {
  it('整窗完整日 41 < 42', () => {
    const r = estimateMaintenance(log(41, 1800), weightsAt(75, 0), END)
    expect(r.status).toBe('insufficient')
    if (r.status === 'insufficient') expect(r.loggedDays).toBe(41)
  })

  it('體重只有 3 筆 < 4', () => {
    const r = estimateMaintenance(log(W, 1800), at([70, 35, 0], 75), END)
    expect(r.status).toBe('insufficient')
    if (r.status === 'insufficient') expect(r.weighIns).toBe(3)
  })

  it('體重 4 筆但只橫跨 34 天 < 35', () => {
    const r = estimateMaintenance(log(W, 1800), at([0, 12, 24, 34], 75), END)
    expect(r.status).toBe('insufficient')
    if (r.status === 'insufficient') {
      expect(r.weighIns).toBe(4)
      expect(r.weightSpanDays).toBe(34)
    }
  })

  it('一週量一次、跨滿 35 天（6 筆）就算得出來', () => {
    expect(estimateMaintenance(log(W, 1800), at([35, 28, 21, 14, 7, 0], 75), END).status).toBe('ok')
  })

  it('最近 7 天（從上週日往回數）只有 3 天完整：資料不夠；剛好 4 天就照算', () => {
    const r = estimateMaintenance(run(111, 4), weightsAt(75, 0), END)
    expect(r.status).toBe('insufficient')
    if (r.status === 'insufficient') expect(r.recentDays).toBe(3)
    expect(estimateMaintenance(run(111, 3), weightsAt(75, 0), END).status).toBe('ok')
  })
})

describe('estimateMaintenance — 什麼算「有記」、什麼在窗口外', () => {
  it('午、晚餐沒記齊的日子不完整：不進平均，也不算有記天數（就算合計很高）', () => {
    const logs = [...log(60, 1800), ...Array.from({ length: 14 }, (_, i) => ({ date: dayAt(60 + i), kcal: 1500, complete: false }))]
    const r = estimateMaintenance(logs, weightsAt(75, 0), END)
    expect(r.status).toBe('ok')
    if (r.status === 'ok') {
      expect(r.loggedDays).toBe(60)
      expect(r.maintenance).toBeCloseTo(1800, 0)
    }
  })

  it('跨週邊界：本週一以後（週檢查那天之後補記、量的）與窗首前一天的攝取、體重完全不影響結果', () => {
    const base = estimateMaintenance(log(W, 1800), weightsAt(75, 0), END)
    const polluted = estimateMaintenance(
      [...log(W, 1800), { date: MON, kcal: 5000, complete: true }, { date: shiftDate(MON, 2), kcal: 5000, complete: true }, { date: dayAt(W), kcal: 5000, complete: true }],
      [...weightsAt(75, 0), { date: MON, kg: 99 }, { date: shiftDate(MON, 1), kg: 99 }, { date: dayAt(W), kg: 50 }],
      END,
    )
    expect(polluted).toEqual(base)
  })
})

/* spec 第 3 條：兩個完整日之間空超過 7 天才切串；窗口裡所有串都用，每串自己的截距、共用斜率，只用落在串內的體重。 */
describe('切串：空超過 7 天才切、整窗多串', () => {
  it('空 4 天（像 11/5–11/8 那種）不會切，也不會讓回推歸零', () => {
    const logs = [...run(111, 60), ...run(55, 0)] // 59..56 空 4 天
    const r = estimateMaintenance(logs, weightsAt(75, -0.3, 7), END)
    expect(r.status).toBe('ok')
    if (r.status === 'ok') {
      expect(r.runs).toBe(1)
      expect(r.loggedDays).toBe(52 + 56)
    }
  })

  it('空 7 天還是同一串；空 8 天切成兩串，兩串都算進去', () => {
    // A 串 111..60 體重 75 持平、B 串 51..0 體重 77 持平——中間那段沒記、體重跳了 2 kg
    const weights = [...at([110, 90, 70], 75), ...at([50, 30, 10], 77)]
    const split = estimateMaintenance([...run(111, 60), ...run(51, 0)], weights, END) // 59..52 空 8 天
    const joined = estimateMaintenance([...run(111, 59), ...run(51, 0)], weights, END) // 58..52 空 7 天
    expect(split.status).toBe('ok')
    expect(joined.status).toBe('ok')
    if (split.status === 'ok') {
      expect(split.runs).toBe(2)
      expect(split.loggedDays).toBe(52 + 52)
      // 各串自己的截距：串與串之間的跳動不當成變胖
      expect(split.maintenance).toBeCloseTo(1800, 6)
      expect(split.weightSpanDays).toBe(40 + 40)
    }
    if (joined.status === 'ok') {
      expect(joined.runs).toBe(1)
      expect(joined.maintenance).toBeLessThan(1800 - 100)
    }
  })

  it('只用落在串內的體重：沒記的那段中間量的體重不參與', () => {
    const logs = [...run(111, 60), ...run(51, 0)]
    const weights = [...at([110, 90, 70], 75), ...at([50, 30, 10], 77)]
    const base = estimateMaintenance(logs, weights, END)
    const withGap = estimateMaintenance(logs, [...weights, { date: dayAt(55), kg: 90 }], END)
    expect(withGap).toEqual(base)
  })

  it('兩串各 2 筆：4 筆但每多一串扣一筆，只剩 3 筆可用，資料不夠；跨度是各串加總', () => {
    const r = estimateMaintenance([...run(111, 60), ...run(51, 0)], [...at([110, 70], 75), ...at([50, 10], 77)], END)
    expect(r.status).toBe('insufficient')
    if (r.status === 'insufficient') {
      expect(r.weighIns).toBe(3)
      expect(r.weightSpanDays).toBe(80)
    }
  })

  it('兩串各 3 筆就夠：可用 5 筆', () => {
    const r = estimateMaintenance([...run(111, 60), ...run(51, 0)], [...at([110, 90, 70], 75), ...at([50, 30, 10], 77)], END)
    expect(r.status).toBe('ok')
    if (r.status === 'ok') expect(r.weighIns).toBe(6)
  })

  it('有一串沒有體重：不扣筆數，攝取照樣算進平均', () => {
    const logs = [...run(111, 60, 2000), ...run(51, 0, 1600)]
    const r = estimateMaintenance(logs, at([50, 40, 30, 20, 10, 0], 75), END)
    expect(r.status).toBe('ok')
    if (r.status === 'ok') {
      expect(r.weighIns).toBe(6)
      expect(r.meanIntake).toBeCloseTo((52 * 2000 + 52 * 1600) / 104, 6)
    }
  })

  it('邊界：沒體重的那串不扣——另一串剛好 4 筆就夠，3 筆就不夠（可用 3，不是 2）', () => {
    const logs = [...run(111, 60), ...run(51, 0)]
    expect(estimateMaintenance(logs, at([50, 36, 22, 10], 75), END).status).toBe('ok')
    const three = estimateMaintenance(logs, at([50, 30, 10], 75), END)
    expect(three.status).toBe('insufficient')
    if (three.status === 'insufficient') expect(three.weighIns).toBe(3)
  })

  it('跨度看各串自己的跨度加總：兩串各量三天、中間隔很久，不算跨 35 天', () => {
    const w: WeightPoint[] = [...at([111, 110, 109], 75), ...at([2, 1, 0], 76)]
    const r = estimateMaintenance([...run(111, 60), ...run(51, 0)], w, END)
    expect(r.status).toBe('insufficient')
    if (r.status === 'insufficient') expect(r.weightSpanDays).toBe(2 + 2)
  })
})

describe('expectedWeeklyChangeKg', () => {
  it('上限低於維持熱量 → 負值（會瘦）：1780 vs 1637 約 −0.13 kg/週', () => {
    expect(expectedWeeklyChangeKg(1780, 1637)).toBeCloseTo(-0.13, 2)
  })
  it('上限高於維持熱量 → 正值（會胖）', () => {
    expect(expectedWeeklyChangeKg(1700, 1900)).toBeGreaterThan(0)
  })
  it('上限等於維持熱量 → 0', () => {
    expect(expectedWeeklyChangeKg(1800, 1800)).toBe(0)
  })
})

describe('dailyKcalFromRows', () => {
  it('同一天多筆：單份 kcal × qty 加總；午、晚餐都有記才算完整', () => {
    const rows = [
      { eaten_on: '2026-10-10', qty: 1, kcal: 500, meal: 'lunch' },
      { eaten_on: '2026-10-10', qty: 2, kcal: 150, meal: 'dinner' },
    ]
    expect(dailyKcalFromRows(rows)).toEqual([{ date: '2026-10-10', kcal: 800, complete: true }])
  })

  it('只記早餐、午餐、點心（沒有晚餐）不完整', () => {
    const rows = [
      { eaten_on: '2026-10-10', qty: 1, kcal: 500, meal: 'breakfast' },
      { eaten_on: '2026-10-10', qty: 1, kcal: 900, meal: 'lunch' },
      { eaten_on: '2026-10-10', qty: 1, kcal: 300, meal: 'snack' },
    ]
    expect(dailyKcalFromRows(rows)[0].complete).toBe(false)
  })

  it('不同天分開；qty 可以是小數', () => {
    const rows = [
      { eaten_on: '2026-10-10', qty: 0.5, kcal: 400, meal: 'lunch' },
      { eaten_on: '2026-10-11', qty: 1, kcal: 300, meal: 'lunch' },
    ]
    const got = dailyKcalFromRows(rows)
    expect(got).toHaveLength(2)
    expect(got.find((d) => d.date === '2026-10-10')?.kcal).toBe(200)
    expect(got.find((d) => d.date === '2026-10-11')?.kcal).toBe(300)
  })

  it('數字欄位以字串回來也要算（numeric 欄位在 PostgREST 可能是字串）', () => {
    expect(dailyKcalFromRows([{ eaten_on: '2026-10-10', qty: '1.5', kcal: '200', meal: 'dinner' }])).toEqual([
      { date: '2026-10-10', kcal: 300, complete: false },
    ])
  })

  it('沒有資料回空陣列', () => {
    expect(dailyKcalFromRows([])).toEqual([])
  })
})

/* 守門只抓「生理上不可能」的結果（每週變化超過 1.5 kg、維持熱量落在 800–5000 之外、算出非有限數），
   **不宣稱抓得到所有打錯的體重**：一筆離群值放在窗口中間時槓桿小，只會把結果推到「看起來合理但錯」的地方。 */
describe('estimateMaintenance — 離譜的結果寧可說資料有誤', () => {
  const xs = [40, 32, 24, 16, 8, 0] // 6 筆，橫跨 40 天
  const six = (kgs: number[]): WeightPoint[] => xs.map((x, i) => ({ date: dayAt(x), kg: kgs[i] }))
  const flat = [70, 70, 70, 70, 70, 70]
  const withAt = (idx: number, kg: number) => flat.map((k, i) => (i === idx ? kg : k))

  it('最後一筆打錯（少 18 kg）：斜率每週 −2.25 kg，不給數字，原因標 slope', () => {
    const r = estimateMaintenance(log(W, 1800), six(withAt(5, 52)), END)
    expect(r.status).toBe('implausible')
    if (r.status === 'implausible') {
      expect(r.reason).toBe('slope')
      // 手算：x 偏差 ±20、±12、±4，Σ(x−x̄)² ＝ 1120；只有最後一筆差 −18 ⇒ 斜率 ＝ 20 × (−18) ÷ 1120 kg/天 ＝ −2.25 kg/週
      expect(r.slopeKgPerWeek).toBeCloseTo(-2.25, 6)
    }
  })

  it('第一筆打錯：會算出負的維持熱量，不給數字', () => {
    expect(estimateMaintenance(log(W, 1800), six(withAt(0, 52)), END).status).toBe('implausible')
  })

  it('體重是 NaN：不讓 "約 NaN 卡" 上畫面，原因標 non-finite', () => {
    const r = estimateMaintenance(log(W, 1800), six(withAt(2, NaN)), END)
    expect(r.status).toBe('implausible')
    if (r.status === 'implausible') expect(r.reason).toBe('non-finite')
  })

  it('界在每週 1.5 kg：1.4 還算合理、1.6 就不算', () => {
    expect(estimateMaintenance(log(W, 2500), weightsAt(77, -1.4), END).status).toBe('ok')
    expect(estimateMaintenance(log(W, 2500), weightsAt(77, -1.6), END).status).toBe('implausible')
  })

  it('維持熱量低於 800：斜率合理（每週 +1.0 kg）但攝取少得離譜，原因標 range', () => {
    const r = estimateMaintenance(log(W, 1100), weightsAt(75, 1.0), END)
    expect(r.status).toBe('implausible')
    if (r.status === 'implausible') expect(r.reason).toBe('range')
  })

  it('飲食記錄打錯（平均 5500 卡、體重持平）：原因是 range，不是體重', () => {
    const r = estimateMaintenance(log(W, 5500), weightsAt(75, 0), END)
    expect(r.status).toBe('implausible')
    if (r.status === 'implausible') {
      expect(r.reason).toBe('range')
      expect(r.slopeKgPerWeek).toBeCloseTo(0, 5)
    }
  })

  it('不可能的結果先於「最近一週不夠」：資料有誤照樣報出來', () => {
    const r = estimateMaintenance(run(111, 10), six(withAt(5, 52)).map((w, i) => ({ ...w, date: dayAt(xs[i] + 10) })), END)
    expect(r.status).toBe('implausible')
  })
})

/* SE 的預期值手算：體重每週一筆、6 筆跨 35 天 ⇒ Σ(x − x̄)² ＝ 2 × (17.5² ＋ 10.5² ＋ 3.5²) ＝ 857.5，
   理論 1 SE ＝ 0.4 × 7700 ÷ √857.5 ＝ 105.18 → 比較時捨入成 105。體重持平 ⇒ 殘差 0、維持熱量＝平均攝取。 */
const weekly = (kgs: readonly number[] = [75, 75, 75, 75, 75, 75]): WeightPoint[] =>
  [35, 28, 21, 14, 7, 0].map((i, n) => ({ date: dayAt(i), kg: kgs[n] }))
const okAt = (kcal: number, ws = weekly()) => {
  const r = estimateMaintenance(log(W, kcal), ws, END)
  if (r.status !== 'ok') throw new Error(`前提不成立：${r.status}`)
  return r
}

describe('有效標準誤差＝max(殘差, 理論)', () => {
  it('體重持平：殘差是 0，取理論值 0.4 × 7700 ÷ √857.5', () => {
    const r = okAt(2000)
    expect(r.low).toBe(r.high)
    expect(r.se).toBeCloseTo(3080 / Math.sqrt(857.5), 6)
    expect(r.se).toBeCloseTo(105.18, 2)
  })
  it('每天一筆（112 筆）：Σ(x − x̄)² ＝ 112 × (112² − 1) ÷ 12 ＝ 117068，1 SE ≈ 9', () => {
    const daily: WeightPoint[] = Array.from({ length: W }, (_, i) => ({ date: dayAt(i), kg: 75 }))
    expect(okAt(2000, daily).se).toBeCloseTo(3080 / Math.sqrt(117068), 6)
  })
  it('體重上下抖：殘差比理論大就取殘差', () => {
    // 75、76.5、73.5、75、76.5、73.5：斜率 −21 ÷ 857.5 kg/天，SSE 8.4857，殘差 SE ＝ √(8.4857 ÷ 4 ÷ 857.5) × 7700 ＝ 382.99 > 105.18
    const r = okAt(2000, weekly([75, 76.5, 73.5, 75, 76.5, 73.5]))
    expect(r.maintenance).toBeCloseTo(2000 + (21 / 857.5) * 7700, 6)
    expect(r.se).toBeCloseTo(382.99, 2)
    expect(r.se).toBeCloseTo(r.high - r.maintenance, 6)
  })
})

describe('量法斷點（brk）仍在串內切段：共用斜率、各段自己的截距', () => {
  /** 112 天每 3 天一筆、體重持平 75；offset ≤ shiftAt 的那幾筆整段 +2（讀數平移），brk 那筆標斷點 */
  const shifted = (shiftAt: number, brk: boolean): WeightPoint[] => {
    const out: WeightPoint[] = []
    for (let o = W - 1; o >= 0; o -= 3) out.push({ date: dayAt(o), kg: o <= shiftAt ? 77 : 75, ...(brk && o === shiftAt ? { brk: true } : {}) })
    return out
  }

  it('讀數整段 +2：不標斷點會當成在變胖、回推偏低；標了就回到平均攝取', () => {
    const plain = estimateMaintenance(log(W, 1800), shifted(48, false), END)
    const marked = estimateMaintenance(log(W, 1800), shifted(48, true), END)
    expect(plain.status).toBe('ok')
    expect(marked.status).toBe('ok')
    if (plain.status === 'ok') expect(plain.maintenance).toBeLessThan(1800 - 100)
    if (marked.status === 'ok') expect(marked.maintenance).toBeCloseTo(1800, 6)
  })

  it('斷點標在第一筆上不算切段（前面沒有東西可比）', () => {
    const w = weightsAt(75, 0).map((p, i) => (i === 0 ? { ...p, brk: true } : p))
    const r = estimateMaintenance(log(W, 1800), w, END)
    expect(r.status).toBe('ok')
  })

  it('segmentedFit：只有一段時就是普通最小平方；兩段平移不影響斜率', () => {
    const line = [0, 1, 2, 3].map((x) => ({ x, y: 2 * x + 1, seg: 0 }))
    expect(segmentedFit(line).slope).toBeCloseTo(2, 10)
    const two = [...line, ...[4, 5, 6, 7].map((x) => ({ x, y: 2 * x + 11, seg: 1 }))]
    expect(segmentedFit(two).slope).toBeCloseTo(2, 10)
    expect(segmentedFit(two).k).toBe(2)
  })
})

/* ── 每週檢查（spec 第 6、7 條）。r＝okAt(2000)：回推 2000、SE 105 ⇒ 不動帶 105。 ── */
const r2000 = okAt(2000)
const input = (over: Partial<WeeklyCheckInput> = {}): WeeklyCheckInput => ({
  measuredTdee: 2000, catchingUp: false, formulaTdee: 2400, bmr: 1200, useCustomTargets: false, result: r2000, ...over,
})

describe('weeklyCheck：之後的階段（不動帶、移一半、上限 100）', () => {
  it('|d| 剛好等於不動帶（1 SE）不動，兩邊都是', () => {
    expect(weeklyCheck(input({ measuredTdee: 2105 }))).toEqual({ kind: 'same', bmrFloor: false })
    expect(weeklyCheck(input({ measuredTdee: 1895 }))).toEqual({ kind: 'same', bmrFloor: false })
  })
  it('超過不動帶一卡：往回推值移一半', () => {
    expect(weeklyCheck(input({ measuredTdee: 2106 }))).toEqual({ kind: 'adjust', tdee: 2053, prev: 2106, fromFormula: false, catchingUp: false, bmrFloor: false })
    expect(weeklyCheck(input({ measuredTdee: 1894 }))).toMatchObject({ kind: 'adjust', tdee: 1947 })
  })
  it('一半超過 100 就只移 100，往上往下都是', () => {
    expect(weeklyCheck(input({ measuredTdee: 2400 }))).toMatchObject({ kind: 'adjust', tdee: 2300 })
    expect(weeklyCheck(input({ measuredTdee: 1600 }))).toMatchObject({ kind: 'adjust', tdee: 1700 })
  })
  it('不動帶至少 50：SE 只有 9 時，差 50 不動、差 51 移一半', () => {
    const tight = okAt(2000, Array.from({ length: W }, (_, i) => ({ date: dayAt(i), kg: 75 })))
    expect(Math.round(tight.se)).toBeLessThan(DEADBAND_MIN_KCAL)
    expect(weeklyCheck(input({ result: tight, measuredTdee: 2050 })).kind).toBe('same')
    expect(weeklyCheck(input({ result: tight, measuredTdee: 2051 }))).toMatchObject({ kind: 'adjust', tdee: 2026 })
  })
  it('SE 取殘差時不動帶跟著變寬：差 300 卡仍在 1 SE（383）內，不動', () => {
    const noisy = okAt(2000, weekly([75, 76.5, 73.5, 75, 76.5, 73.5])) // 回推 2189、SE 383
    expect(weeklyCheck(input({ result: noisy, measuredTdee: 1889 })).kind).toBe('same')
    expect(weeklyCheck(input({ result: noisy, measuredTdee: 1805 })).kind).toBe('adjust') // d ＝ 384
  })
  it('比捨入後的整數：回推 1999.6 對現用 2000 是 d ＝ 0；measured_tdee 是字串也吃', () => {
    expect(weeklyCheck(input({ result: { ...r2000, maintenance: 1999.6 } })).kind).toBe('same')
    expect(weeklyCheck(input({ measuredTdee: '2106.0' }))).toMatchObject({ kind: 'adjust', tdee: 2053, prev: 2106 })
  })
})

describe('weeklyCheck：冷啟動與追上階段', () => {
  it('冷啟動（measured_tdee 是 null）：從公式直接朝回推值走，最多 100，不移一半；prev 是 null', () => {
    expect(weeklyCheck(input({ measuredTdee: null, formulaTdee: 2300.4 }))).toEqual({
      kind: 'adjust', tdee: 2200, prev: null, fromFormula: true, catchingUp: true, bmrFloor: false,
    })
  })
  it('冷啟動就算差在不動帶內也寫入：從此用 measured_tdee（第 1 條），不在追上階段', () => {
    expect(weeklyCheck(input({ measuredTdee: null, formulaTdee: 2050 }))).toEqual({
      kind: 'adjust', tdee: 2000, prev: null, fromFormula: true, catchingUp: false, bmrFloor: false,
    })
  })
  it('追上階段：差 150 直接移 100（之後的階段只會移 75），移完進不動帶就結束追上', () => {
    expect(weeklyCheck(input({ measuredTdee: 2150, catchingUp: true }))).toMatchObject({ kind: 'adjust', tdee: 2050, catchingUp: false })
    expect(weeklyCheck(input({ measuredTdee: 2150, catchingUp: false }))).toMatchObject({ kind: 'adjust', tdee: 2075 })
  })
  it('追上階段直到進不動帶：公式 2400、回推一直是 2000 ⇒ 2300 → 2200 → 2100（進帶）→ 不動', () => {
    let measured: number | null = null
    let catching = false
    const seen: string[] = []
    for (let week = 0; week < 5; week++) {
      const c = weeklyCheck(input({ measuredTdee: measured, catchingUp: catching }))
      seen.push(c.kind === 'adjust' ? `${c.tdee}${c.catchingUp ? '追' : ''}` : c.kind)
      const patch = weeklyCheckPatch(c, shiftDate(MON, 7 * week))
      if (patch.measured_tdee !== undefined) measured = patch.measured_tdee
      if (patch.tdee_catching_up !== undefined) catching = patch.tdee_catching_up
    }
    expect(seen).toEqual(['2300追', '2200追', '2100', 'same', 'same'])
  })
  it('追上旗標還開著、回推已經在不動帶內：不改值，只關掉旗標', () => {
    const c = weeklyCheck(input({ measuredTdee: 2050, catchingUp: true }))
    expect(c).toEqual({ kind: 'settle' })
    expect(weeklyCheckPatch(c, MON)).toEqual({ tdee_catching_up: false })
  })
})

describe('weeklyCheck：BMR 底、800–5000、自己填目標、資料不夠', () => {
  const r1500 = okAt(1500)
  it('BMR 底：往下調碰到 BMR 就停在 BMR（無條件進位，不低於它）', () => {
    expect(weeklyCheck(input({ result: r1500, measuredTdee: 1700, bmr: 1649.2 }))).toEqual({
      kind: 'adjust', tdee: 1650, prev: 1700, fromFormula: false, catchingUp: false, bmrFloor: true,
    })
  })
  it('BMR 底：現值已經低於 BMR 時停在現值，不會被底往上推', () => {
    expect(weeklyCheck(input({ result: r1500, measuredTdee: 1640, bmr: 1650 }))).toEqual({ kind: 'same', bmrFloor: true })
  })
  it('BMR 底只管往下：往上調時就算還低於 BMR 也照移', () => {
    expect(weeklyCheck(input({ result: r1500, measuredTdee: 1300, bmr: 1650 }))).toMatchObject({ kind: 'adjust', tdee: 1400, bmrFloor: false })
  })
  it('冷啟動往下也有 BMR 底；碰到底就不在追上階段（再往下走不了）', () => {
    expect(weeklyCheck(input({ result: r1500, measuredTdee: null, formulaTdee: 1700, bmr: 1650 }))).toEqual({
      kind: 'adjust', tdee: 1650, prev: null, fromFormula: true, catchingUp: false, bmrFloor: true,
    })
  })
  it('追上階段被 BMR 底擋住：往下一步碰到底就關旗標；已經停在底上的那週也關（settle），不會一直掛著', () => {
    expect(weeklyCheck(input({ result: r1500, measuredTdee: 1700, catchingUp: true, bmr: 1650 }))).toEqual({
      kind: 'adjust', tdee: 1650, prev: 1700, fromFormula: false, catchingUp: false, bmrFloor: true,
    })
    const stuck = weeklyCheck(input({ result: r1500, measuredTdee: 1650, catchingUp: true, bmr: 1650 }))
    expect(stuck).toEqual({ kind: 'settle' })
    expect(weeklyCheckPatch(stuck, MON)).toEqual({ tdee_catching_up: false })
    // 一般階段停在底上照舊是 same（沒有旗標要關）
    expect(weeklyCheck(input({ result: r1500, measuredTdee: 1650, bmr: 1650 }))).toEqual({ kind: 'same', bmrFloor: true })
  })
  it('照紀錄算比 BMR 還低（「怎麼算的」那行）', () => {
    expect(estimateBelowBmr(r1500, 1650)).toBe(true)
    expect(estimateBelowBmr(r1500, 1400)).toBe(false)
    expect(estimateBelowBmr(r1500, null)).toBe(false)
    expect(estimateBelowBmr({ status: 'insufficient', loggedDays: 0, weighIns: 0, weightSpanDays: 0, recentDays: 0 }, 1650)).toBe(false)
  })
  it('寫入值夾在 800–5000（資料庫 check）：公式 9000 往下 100 是 8900，寫 5000', () => {
    expect(weeklyCheck(input({ measuredTdee: null, formulaTdee: 9000 }))).toMatchObject({ kind: 'adjust', tdee: 5000 })
  })
  it('自己填目標：照跑但不調（快照另外照寫）', () => {
    expect(weeklyCheck(input({ measuredTdee: 2400, useCustomTargets: true }))).toEqual({ kind: 'hold', reason: 'custom' })
    expect(weeklyCheck(input({ measuredTdee: null, useCustomTargets: true }))).toEqual({ kind: 'hold', reason: 'custom' })
    expect(weeklyCheckPatch({ kind: 'hold', reason: 'custom' }, MON)).toEqual({})
  })
  it('資料不夠或不可能：沿用上次的值、不問', () => {
    const lacking: BaselineResult = { status: 'insufficient', loggedDays: 20, weighIns: 3, weightSpanDays: 14, recentDays: 7 }
    const suspect: BaselineResult = { status: 'implausible', maintenance: 5760, slopeKgPerWeek: -4, reason: 'slope' }
    expect(weeklyCheck(input({ result: lacking }))).toEqual({ kind: 'hold', reason: 'lacking' })
    expect(weeklyCheck(input({ result: suspect, measuredTdee: null }))).toEqual({ kind: 'hold', reason: 'suspect' })
  })
  it('冷啟動但公式值算不出來（身體參數沒填完）：不寫', () => {
    expect(weeklyCheck(input({ measuredTdee: null, formulaTdee: NaN }))).toEqual({ kind: 'hold', reason: 'no-tdee' })
  })
})

describe('weeklyCheckPatch／restoreTdeePatch／needsWeeklyCheck', () => {
  it('調整：寫維持熱量、前值、本週一、追上旗標', () => {
    const c = weeklyCheck(input({ measuredTdee: 2106 }))
    expect(weeklyCheckPatch(c, MON)).toEqual({ measured_tdee: 2053, measured_tdee_prev: 2106, measured_tdee_on: MON, tdee_catching_up: false })
    expect(weeklyCheckPatch({ kind: 'same', bmrFloor: false }, MON)).toEqual({})
  })
  it('一般還原：寫回前值，前值與日期清掉（調整紀錄那行收起來）', () => {
    expect(restoreTdeePatch('2106.0')).toEqual({ measured_tdee: 2106, measured_tdee_prev: null, measured_tdee_on: null })
  })
  it('還原後下週：從公式換過去那次按還原，measured_tdee 回到 null；下週一重新進入追上階段', () => {
    const first = weeklyCheck(input({ measuredTdee: null, formulaTdee: 2400 }))
    const afterSwitch = weeklyCheckPatch(first, MON)
    expect(afterSwitch).toEqual({ measured_tdee: 2300, measured_tdee_prev: null, measured_tdee_on: MON, tdee_catching_up: true })
    const restored = restoreTdeePatch(afterSwitch.measured_tdee_prev)
    expect(restored).toEqual({ measured_tdee: null, measured_tdee_prev: null, measured_tdee_on: null, tdee_catching_up: false })
    // 下週一：不另外凍結，照規則再算——又是冷啟動
    const next = weeklyCheck(input({ measuredTdee: restored.measured_tdee, catchingUp: restored.tdee_catching_up ?? false, formulaTdee: 2400 }))
    expect(next).toEqual({ kind: 'adjust', tdee: 2300, prev: null, fromFormula: true, catchingUp: true, bmrFloor: false })
  })
  it('這週還沒檢查＝plan_week 不是本週一（null 或更早）', () => {
    expect(needsWeeklyCheck(null, MON)).toBe(true)
    expect(needsWeeklyCheck(undefined, MON)).toBe(true)
    expect(needsWeeklyCheck('2026-12-07', MON)).toBe(true)
    expect(needsWeeklyCheck(MON, MON)).toBe(false)
    // 比本週一還晚（換過時區、時鐘撥回去）也不重跑：只在「還沒到本週」時跑，不是「不等於本週」
    expect(needsWeeklyCheck('2026-12-21', MON)).toBe(false)
  })
})
