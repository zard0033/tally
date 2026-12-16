/* 今日頁的週列（v2.197，取代原本的週列＋「這週」卡；樣張 `_design-sample/today-sticker.html`）：
   七根柱子對一條目標虛線、底下只寫星期，點一根就到那天，左右滑換週；柱子站的地面就是一週額度條，
   跟「一～日」同寬對齊，一格＝一天的目標，今天那格右邊一條短直線（怎麼分段在 lib/weekBudget.groundBar）。
   整週真的超過時，大數字下面才出紅字「這週超過 N」。數字的規則全在 lib/weekBudget.ts。
   狀態不只靠顏色：選中＝整根加粗＋黑底星期、今天＝墨框、沒記完＝虛線框、還沒到＝小點，讀屏另外念。
   class 一律 wr-（wk- 是體重趨勢頁的，見 app.css）。 */
import { useLayoutEffect, useMemo, useRef } from 'react'
import { dayLabel, maxPlanDate, weekSwipeTarget } from '@/lib/dates'
import { CLICK_GRACE_MS } from '@/lib/swipePhysics'
import { groundBar, headerText, overOf, weekBudget, weekColumns, weekSaid, type WeekDay } from '@/lib/weekBudget'
import type { WeekData } from '@/useWeekData'

const WEEKDAY = ['一', '二', '三', '四', '五', '六', '日']
/** 目標線離地面多高（px）；柱高照這個比例。上限留給「+N」標籤的位置（柱區高 72）。 */
const TARGET_H = 40
const MAX_H = 56
/** 水平位移超過它、且明顯大於垂直位移，才算「換週」 */
const SWIPE_MIN = 48

const barH = (kcal: number, target: number) => (kcal <= 0 ? 0 : Math.max(3, Math.min(MAX_H, (kcal / target) * TARGET_H)))
const pct = (days: number) => `${(days / 7) * 100}%`

interface WeekCardProps {
  data: WeekData
  /** 正在看的那天。 */
  date: string
  /** 今天（yyyy-mm-dd）。由今日頁傳下來：它在午夜會重畫一次，這裡跟著換。 */
  today: string
  target: number
  bmr: number
  /** 有紀錄的日子，只給讀屏念「有紀錄」。 */
  marked: ReadonlySet<string>
  onRetry: () => void
  onSelect: (iso: string) => void
}

export default function WeekCard({ data, date, today, target, bmr, marked, onRetry, onSelect }: WeekCardProps) {
  const max = maxPlanDate(today)
  const w = useMemo(
    () => (data.state === 'done' ? weekBudget(data.dates, today, target, bmr, data.byDate) : null),
    [data, today, target, bmr],
  )
  // 整週都還沒開始（週日看明天）：沒有總帳，柱子照畫
  const cols = useMemo(
    () => (data.state === 'done' ? (w?.days ?? weekColumns(data.dates, today, target, data.byDate)) : null),
    [data, w, today, target],
  )
  const rootRef = useRef<HTMLDivElement>(null)
  const swipeStart = useRef<{ x: number; y: number } | null>(null)
  const swipedAt = useRef(0)
  /* 滑動換週之後焦點要跟到新的那一天：七顆鈕照日期當 key，換週整排換新，不接的話焦點掉回 body */
  const refocus = useRef(false)
  useLayoutEffect(() => {
    if (!refocus.current) return
    refocus.current = false
    rootRef.current?.querySelector<HTMLElement>('[aria-pressed="true"]')?.focus({ preventScroll: true })
  }, [date])

  const g = w && groundBar(w)

  return (
    <div
      className="wr"
      ref={rootRef}
      role="group"
      aria-label="這一週"
      onPointerDown={(e) => {
        swipeStart.current = { x: e.clientX, y: e.clientY }
      }}
      onPointerCancel={() => {
        swipeStart.current = null
      }}
      onPointerUp={(e) => {
        const s = swipeStart.current
        swipeStart.current = null
        if (!s) return
        const dx = e.clientX - s.x
        const dy = e.clientY - s.y
        if (Math.abs(dx) < SWIPE_MIN || Math.abs(dx) < Math.abs(dy) * 1.5) return
        swipedAt.current = Date.now()
        // 往左滑＝下一週；夾上界與「夾完同週不動」的規則在 weekSwipeTarget
        const to = weekSwipeTarget(date, dx < 0 ? 1 : -1, max)
        if (to === null) return
        refocus.current = true
        onSelect(to)
      }}
    >
      {w?.red && (
        <p className="wr-red" aria-hidden="true">
          {headerText(w.header)}
        </p>
      )}
      {cols && <span className="wr-goal" aria-hidden="true" style={{ bottom: `calc(100% - 72px + ${TARGET_H}px)` }} />}
      {w && g && (
        <div className="wr-ground" role="img" aria-label={weekSaid(w)}>
          <i className="is-ate" style={{ width: pct(g.ate) }} />
          <i className="is-room" style={{ left: pct(g.ate), width: pct(g.room - g.ate) }} />
          {g.over > g.edge && <i className="is-over" style={{ left: pct(g.edge), width: pct(g.over - g.edge) }} />}
          <b style={{ left: pct(g.edge) }} />
        </div>
      )}
      {data.dates.map((iso, i) => {
        const d = cols?.[i]
        const over = d ? overOf(d, target) : 0
        const label = [dayLabel(iso, today, marked.has(iso)), d?.unlogged ? '沒記完' : '', over > 0 ? `多 ${over} 卡` : ''].filter(Boolean).join('，')
        return (
          <button
            key={iso}
            className={`wr-day ${d ? kindClass(d) : 'is-blank'}${iso === today ? ' is-today' : ''}`}
            type="button"
            data-date={iso}
            aria-pressed={iso === date}
            aria-label={label}
            disabled={iso > max}
            onClick={() => {
              if (Date.now() - swipedAt.current < CLICK_GRACE_MS) return
              onSelect(iso)
            }}
          >
            <span className="wr-col" aria-hidden="true">
              {over > 0 && <em>+{over}</em>}
              {d && (d.kind === 'today' || d.unlogged) && <span className="wr-box" />}
              {d && <span className="wr-fill" style={d.kind === 'future' && !d.prelogged ? undefined : { height: barH(d.eaten, target) }} />}
            </span>
            <span className="wr-dow">{WEEKDAY[i]}</span>
          </button>
        )
      })}
      {data.state === 'loading' && <span className="sr-only">載入中…</span>}
      {data.state === 'error' && (
        <p className="wr-err">
          讀不到這週的紀錄
          <button type="button" onClick={onRetry}>
            重試
          </button>
        </p>
      )}
    </div>
  )
}

function kindClass(d: WeekDay): string {
  if (d.kind === 'future') return d.prelogged ? 'is-pre' : 'is-ahead'
  return d.unlogged ? 'is-miss' : ''
}
