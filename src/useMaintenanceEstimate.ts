/* 本週的回推估算與體重清單（spec.md「上游重做：每日目標照紀錄走、一週一個數」）。掛在 App 這層：開 App 就抓，
   週檢查、週快照與每日目標頁讀同一份。窗口錨在本週一（上週日往前 16 週），週中第一次開 App 也照本週一算。
   體重更新（refreshKey 變）或換週（monday 變）才重抓，重抓期間沿用上一份、標 refreshing。
   scope 是登入的使用者：null＝還沒載完身體參數，不抓；換帳號時上一個帳號的結果當成 loading，不拿來跑週檢查。 */
import { useEffect, useMemo, useState } from 'react'
import { listIntakeKcal, listWeights, type Weight } from '@/lib/api'
import { WINDOW_DAYS, baselineWindow, dailyKcalFromRows, estimateMaintenance, type BaselineResult, type DailyKcal } from '@/lib/baseline'
import { localDate } from '@/lib/dates'

export type MaintenanceEstimate =
  | { state: 'loading' }
  | { state: 'error' }
  | {
      state: 'done'
      /** 本週窗口（上週日往前 16 週）的回推結果 */
      result: BaselineResult
      /** 抓的時候的本週一：跟 App 現在的本週一不同＝換週了、這份是上週的 */
      monday: string
      /** 抓的那天（回前景換日了要重抓） */
      today: string
      /** 體重清單（由舊到新，含體脂與量法斷點）：週快照拿它算上週日的趨勢 */
      weights: Weight[]
      refreshing: boolean
    }

/** 抓體重的筆數：窗口 16 週加本週，每天頂多一筆（weight 表同一天只有一列），再留約 80 天給趨勢起算——
 *  指數平滑 0.9，80 天前的起點只佔 0.9^80 ≈ 0.02%，跟抓全部歷史算出來的趨勢一樣。 */
const WEIGHT_FETCH = WINDOW_DAYS + 7 + 80

type Fetched = { scope: string; key: string; monday: string } & ({ daily: DailyKcal[]; weights: Weight[]; today: string } | { error: true })

export function useMaintenanceEstimate(scope: string | null, refreshKey: string, monday: string): MaintenanceEstimate {
  const [data, setData] = useState<Fetched | null>(null)
  // 登出就丟掉：同一個人再登入時不沿用登出前那份（review LOW）
  if (scope === null && data !== null) setData(null)

  useEffect(() => {
    if (scope === null) return
    let cancelled = false
    const today = localDate()
    const { from, end } = baselineWindow(monday)
    void Promise.all([listIntakeKcal(from, end), listWeights(WEIGHT_FETCH)])
      .then(([rows, weights]) => {
        if (!cancelled) setData({ scope, key: refreshKey, monday, daily: dailyKcalFromRows(rows), weights, today })
      })
      .catch(() => {
        if (!cancelled) setData({ scope, key: refreshKey, monday, error: true })
      })
    return () => {
      cancelled = true
    }
  }, [scope, refreshKey, monday])

  return useMemo<MaintenanceEstimate>(() => {
    if (data === null || data.scope !== scope) return { state: 'loading' }
    if ('error' in data) return { state: 'error' }
    // 量法斷點只切體脂（v2.146）：體重看不出平移，回推照常連續；baseline 的分段迴歸留給「換了秤」那天
    const points = data.weights.map((w) => ({ date: w.measured_on, kg: Number(w.weight_kg) }))
    return {
      state: 'done',
      result: estimateMaintenance(data.daily, points, baselineWindow(data.monday).end),
      monday: data.monday,
      today: data.today,
      weights: data.weights,
      refreshing: data.key !== refreshKey || data.monday !== monday,
    }
  }, [data, scope, refreshKey, monday])
}
