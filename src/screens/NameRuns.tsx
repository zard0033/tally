/* 品名上對到的字（記一筆的列、吃什麼的搜尋都用）：對到的那幾段粗體。列本身是 LogPick 的 PickRow（v2.195 起記一筆主畫面與食品庫頁同一種列）。 */
import type { ReactNode } from 'react'
import { highlightRuns } from '@/lib/logFind'

export function NameRuns({ name, hits }: { name: string; hits?: readonly number[] }): ReactNode {
  if (!hits?.length) return name
  return highlightRuns(name, hits).map((r, i) => (r.hit ? <b key={i} className="hl">{r.text}</b> : <span key={i}>{r.text}</span>))
}
