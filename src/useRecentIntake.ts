import { useEffect, useState } from 'react'
import { listRecentIntake, RECENT_INTAKE_DAYS, type RecentIntakeRow } from '@/lib/api'
import { shiftDate } from '@/lib/dates'

/** 今日頁晚餐建議（幫我想「最剛好」第一名，v2.173）要的近 60 天紀錄：跟記一筆打開時撈的是同一個查詢，兩邊的第一名才會是同一組。
 *  只在要出晚餐建議時撈（enabled）。快取認「帳號＋檢視日＋gen」：gen 是 App 每次寫入紀錄（新增、刪除、改、復原，任何一天）就加一，
 *  所以在別天刪掉推過的那組再切回來會重撈（review M1）。登出就丟掉快取（登出再登入同帳號不沿用上一次的，同 useRepeatHistory 的 reset）。
 *  讀不到＝沒有晚餐建議（同餐建議的回看查詢，不打全域 Notice）；失敗不快取，下次 enabled 由假變真或換日再試。 */
export function useRecentIntake(userId: string | null, enabled: boolean, date: string, gen: number): RecentIntakeRow[] | null {
  const key = `${userId}|${date}|${gen}`
  const on = enabled && userId !== null
  const [got, setGot] = useState<{ key: string; rows: RecentIntakeRow[] } | null>(null)
  // 登出：丟掉（React「依 props 調整 state」的寫法）
  if (userId === null && got !== null) setGot(null)
  const have = got?.key === key

  useEffect(() => {
    if (!on || have) return
    let live = true
    listRecentIntake(shiftDate(date, -RECENT_INTAKE_DAYS), date)
      .then((rows) => live && setGot({ key, rows }))
      // 失敗不記：沒有晚餐建議，等下次 enabled 由假變真或 key 變了再試
      .catch(() => undefined)
    return () => {
      live = false
    }
  }, [on, have, key, date])

  return on && have ? got.rows : null
}
