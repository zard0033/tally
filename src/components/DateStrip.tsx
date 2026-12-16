/* 日期標題＋月曆（v2.197；週列搬去 WeekCard）。原因與被推翻的舊決定見 DESIGN.md「日期切換」。

   這一層包住標題列、children（大數字與週列）與月曆，Esc 由它接：焦點在柱子上時按 Esc 也收得掉月曆。
   月曆從「一～日」那排往下展開，絕對定位蓋在餐點上（定位基準是今日頁的 .sky），不推動下面；格子跟上面的星期同欄，不再寫一次星期。
   開關由今日頁管（它要在月曆開著時把餐點卡設 inert、接「點外面」）。收起：點外面、Esc、再點標題或目前這天、回今天；
   焦點接回標題。點別天不收（使用者 2026-10-28）；日期從外面變（點柱子、左右滑）月曆跟著翻到那個月。

   選中態用 aria-pressed、不用 aria-current（DESIGN v2.30：aria-current 只留給底部分頁列）。上界跟 `maxPlanDate()`（＝明天）。
   不在這裡抓資料：小點要哪幾個月由 onViewMonth 回報，App 去撈。 */
import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import Flip from '@/components/Flip'
import { DUR } from '@/lib/durations'
import { addMonths, dayLabel, isMonthBeyond, localDate, maxPlanDate, monthGrid, monthKeyOf, monthTitle, weekDates, weekdayDate, type MonthKey } from '@/lib/dates'

/** 月曆格子進場的方式：展開時整張往下拉開；換月時往對應方向滑（app.css）。 */
type MonthAnim = 'open' | 'next' | 'prev'

interface DateStripProps {
  /** 目前選中的日期 yyyy-mm-dd */
  date: string
  /** 有紀錄的日子（綠點）。只含已載入的月份，沒載到的月份沒有點，不是「沒紀錄」。 */
  marked: ReadonlySet<string>
  /** 月曆開著沒。 */
  open: boolean
  onOpenChange: (open: boolean) => void
  /** 選了某天。上界與非法值由呼叫端擋，這裡只在 UI 上把超過明天的日子停用。 */
  onSelect: (iso: string) => void
  /** 目前畫面（這一週涵蓋的月份或月曆翻到的月份）需要哪個月的小點資料。 */
  onViewMonth: (key: MonthKey) => void
  /** 標題與月曆之間的東西（大數字、週列）。 */
  children: ReactNode
}

/** 標題列上的月份：今年只寫「11 月」，別年才帶年。 */
const shortMonth = (key: MonthKey, today: string) => (key.slice(0, 4) === today.slice(0, 4) ? `${Number(key.slice(5))} 月` : key.replace('-', '/'))

export default function DateStrip({ date, marked, open, onOpenChange, onSelect, onViewMonth, children }: DateStripProps) {
  const today = localDate()
  const max = maxPlanDate()
  const panelId = useId()
  const [viewMonth, setViewMonth] = useState<MonthKey>(() => monthKeyOf(date))
  // 換月時整張格子重掛（key）才會重播滑動；序號每次 +1，連按兩次同方向也要各播一次
  const [monthAnim, setMonthAnim] = useState<MonthAnim>('open')
  const [monthSeq, setMonthSeq] = useState(0)
  const rootRef = useRef<HTMLDivElement>(null)
  const titleRef = useRef<HTMLButtonElement>(null)

  const turnTo = (key: MonthKey) => {
    if (key === viewMonth) return
    setViewMonth(key)
    setMonthAnim(key > viewMonth ? 'next' : 'prev')
    setMonthSeq((n) => n + 1)
  }

  // 日期從外面變：月曆跟著翻到那個月（「記住上一次的值」寫法，不多畫一次舊的月份）
  const [seenDate, setSeenDate] = useState(date)
  if (seenDate !== date) {
    setSeenDate(date)
    turnTo(monthKeyOf(date))
  }

  const week = weekDates(date)
  const months = open ? [viewMonth] : [...new Set([monthKeyOf(week[0]), monthKeyOf(week[6])])]
  const monthsKey = months.join()
  /* date 也放進依賴：上次抓失敗的月份，換個日期時會再要一次（App 那邊有去重，已載入的不會重打），
     不然失敗後要翻到別的月份再翻回來才會重試（review 抓到）。 */
  useEffect(() => {
    for (const k of monthsKey.split(',')) onViewMonth(k)
  }, [monthsKey, date, onViewMonth])

  /* 收起後焦點回標題：月曆的格子與換月鈕卸載了，不接的話焦點掉回 body，鍵盤使用者失去位置。
     焦點已經在別的地方（例如剛點了底列的鈕）就不搶。 */
  const wasOpen = useRef(open)
  useLayoutEffect(() => {
    const closed = wasOpen.current && !open
    wasOpen.current = open
    const at = document.activeElement
    if (closed && (at === null || at === document.body || rootRef.current?.contains(at))) titleRef.current?.focus({ preventScroll: true })
  }, [open])

  const toggleMonth = () => {
    if (!open) {
      setViewMonth(monthKeyOf(date))
      setMonthAnim('open')
    }
    onOpenChange(!open)
  }

  const goToday = () => {
    onOpenChange(false)
    onSelect(today)
    // 這顆鈕自己會被卸載（今天時不放東西），焦點在同一個 handler 裡搶先移到標題
    titleRef.current?.focus({ preventScroll: true })
  }

  const [weekday, monthDay] = weekdayDate(date).split(' ')

  return (
    <div
      className="datectl"
      ref={rootRef}
      /* iOS／WebKit 點按鈕不會讓按鈕取得焦點，沒有東西接的話焦點留在 body，打開月曆後按 Esc 就傳不到這一層 */
      tabIndex={-1}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && open) onOpenChange(false)
      }}
    >
      <header className="datectl-head">
        <h1 className="date-title">
          <button
            ref={titleRef}
            type="button"
            className="datectl-title"
            aria-expanded={open}
            aria-controls={open ? panelId : undefined}
            onClick={toggleMonth}
          >
            {weekday} <span className="n">{monthDay}</span>
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M6 9l6 6 6-6" />
            </svg>
          </button>
        </h1>
        {date !== today && (
          <button type="button" className="date-today-btn" onClick={goToday}>
            <span>回今天</span>
          </button>
        )}
        {open && (
          <div className="datectl-nav">
            <button type="button" className="datectl-mnav" aria-label="上個月" onClick={() => turnTo(addMonths(viewMonth, -1))}>
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d="M15 6l-6 6 6 6" />
              </svg>
            </button>
            <span className="datectl-mt">
              <Flip text={shortMonth(viewMonth, today)} ms={DUR.base} />
            </span>
            <button
              type="button"
              className="datectl-mnav"
              aria-label="下個月"
              disabled={isMonthBeyond(addMonths(viewMonth, 1), max)}
              onClick={() => turnTo(addMonths(viewMonth, 1))}
            >
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d="M9 6l6 6-6 6" />
              </svg>
            </button>
          </div>
        )}
      </header>

      {children}

      {open && (
        <div className="datectl-month" id={panelId} data-month={viewMonth} role="group" aria-label={monthTitle(viewMonth)}>
          <div className={`datectl-grid anim-${monthAnim}`} key={`${viewMonth}:${monthSeq}`} data-anim={monthAnim}>
            {monthGrid(viewMonth).map((iso, i) =>
              iso === null ? (
                <span key={`b${i}`} />
              ) : (
                <button
                  key={iso}
                  type="button"
                  className={`datectl-day${iso === today ? ' is-today' : ''}${marked.has(iso) ? ' is-marked' : ''}`}
                  data-date={iso}
                  aria-pressed={iso === date}
                  aria-label={dayLabel(iso, today, marked.has(iso))}
                  disabled={iso > max}
                  onClick={() => (iso === date ? onOpenChange(false) : onSelect(iso))}
                >
                  <span className="n">{Number(iso.slice(8))}</span>
                </button>
              ),
            )}
          </div>
        </div>
      )}
    </div>
  )
}
