/* 今日頁（v2.197 杯貼樣式，樣張 `_design-sample/today-sticker.html`）：天空（日期、大數字、週列）＋一張餐點卡（三大營養素、一餐一列）。
   收合時四餐一屏看完；點一列在原地展開那一餐的品項，同時只開一餐。
   左滑刪除自 v2.1 用 motion drag 手刻（取代 react-swipeable-list——那個套件拖曳中
   每一幀改 trailing actions 的 width，等於每幀觸發版面重排，真機體感與 iOS 有明顯落差；
   motion 這條是純 transform，走合成層）。計算全部交給 src/lib/。 */
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { AnimatePresence, animate, motion, useIsPresent, useMotionValue, type PanInfo } from 'motion/react'
import type { IntakeDetailPatch, IntakeRow } from '@/lib/api'
import { CategoryStack } from '@/components/CategoryIcon'
import DateStrip from '@/components/DateStrip'
import { useCountUp } from '@/components/useCountUp'
import { Skel, SkelBlock } from '@/components/Skeleton'
import { useSkyEdge } from '@/components/useSkyEdge'
import { DeleteIcon } from '@/components/DeleteIcon'
import { iconStack, rowCategory } from '@/lib/categories'
import { isPlannable, localDate, weekdayDate } from '@/lib/dates'
import { errMsg, friendlyError } from '@/lib/errors'
import { DUR, EASE, sec, SETTLE_SPRING } from '@/lib/durations'
import { CLICK_GRACE_MS, clampReleaseVelocity, shouldOpenSwipe } from '@/lib/swipePhysics'
import { macroGap, num, pct, sumIntake } from '@/lib/formulas'
import { byKcal } from '@/lib/mealRow'
import { MEALS, type Meal, type MealKey } from '@/lib/meals'
import { suffixOf, type CustomCtx, type Macros, type ModTarget } from '@/lib/portionMods'
import { suggestLabel, suggestOver, type RepeatSuggestion, type SuggestSource } from '@/lib/mealSuggest'
import { rowVendor } from '@/lib/mealVendor'
import { askSkip, isMainMeal, msToNextAskBoundary, unresolvedMeals, type MainMeal } from '@/lib/weekBudget'
import ItemEditor from './ItemEditor'
import TodayScene from './TodayScene'
import WeekCard from './WeekCard'
import type { TodayProps } from './types'

const reduceMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches
const MACRO_LABEL: Record<'protein' | 'fat' | 'carb', string> = { protein: '蛋白質', fat: '脂肪', carb: '碳水' }

/* 左滑的距離（放手是否開啟的判定在 lib/swipePhysics）。REVEAL＝44px 刪除鈕＋兩側留白，就是「開啟」時停下來的位置；
   FULL_AT＝拖過列寬這個比例放手，直接刪除（iOS 提醒事項的滑到底行為，配 undo 才安全）。 */
const REVEAL = 56
const FULL_AT = 0.45

/* v2.20：編輯份量從「長按開全屏 sheet」改成「點按就地展開」，長按整套（500ms 計時器、
   位移備援門檻、與 drag 手勢的互相取消、開合／退場動畫的 token 讀取）連同 sheet 一起移除。
   拆掉的理由不只是版面——長按與 drag="x" 共用同一次 pointerdown，兩套手勢的仲裁是這個
   元件翻船最多次的地方（誤閃 reveal 修了兩輪仍在真機上重現）。點按走的是原生 click，
   沒有仲裁問題。左滑刪除那組手勢（REVEAL/OPEN_AT/FULL_AT）完全不動。 */

export default function Today(props: TodayProps) {
  const {
    dayData,
    targets,
    currentDate,
    markedDates,
    onGoToDate,
    onViewMonth,
    sheetOpen,
    onOpenSheet,
    onDeleteIntake,
    justAddedIds,
    lastAddedIds,
    onUpdateIntakeQty,
    onUpdateIntakeMeal,
    onUpdateIntakeDetail,
    foodById,
    modNames,
    repeatByMeal,
    repeatBusyKey,
    repeatErr,
    onAddRepeat,
    week,
    weekBmr,
    onWeekRetry,
    skipsOf,
    onSetSkip,
  } = props

  /* 份量微調的基準：食品庫現在那一筆（spec「份量微調」：之後再改用現在的數字重算）。不指食物的紀錄、食物刪了的查不到就不出微調。 */
  const modBaseOf = (r: IntakeRow): { target: ModTarget; base: Macros } | null => {
    const f = r.food_id === null ? undefined : foodById(r.food_id)
    if (!f) return null
    return { target: { name: f.name, category: f.category, custom: f.custom ?? null }, base: { kcal: num(f.kcal), protein: num(f.protein), fat: num(f.fat), carb: num(f.carb) } }
  }

  const rows = dayData.rows
  /* v2.47：主數字的語意分岔點從「是不是今天」改成**「是不是過去」**。
     回頭看過去問的是「那天吃了多少」（顯示攝取量）；今天與明天問的都是「還剩多少／超了多少」
     ——明天那頁存在的理由就是這個數字，它跟今天是同一個問題，只是還沒發生。
     **判斷用 dates.ts 的共用函式**：記一筆 sheet 的確認列問的是同一件事，第一版兩處各算
     一份、只改了這裡，結果明天的確認列退化成「共 N」（deep review 抓到）。 */
  const isPast = !isPlannable(currentDate)

  /* 展開的那一餐：同時只開一餐，換日期就收起來。 */
  const [openMeal, setOpenMeal] = useState<MealKey | null>(null)
  /* 品項列同時只有一列是「活躍」的，而活躍有兩種樣子：左滑露出刪除鈕（swipe）、
     點按展開就地編輯（edit）。v2.0 曾拆成 raisedId／openingId／manualOpenId 三個並行
     id，v2.1 收斂成單一 openId；v2.20 加入編輯區後仍維持單值——把 mode 併進同一顆
     state（而不是再開一個 editingId），「開一列自動關他列」「同一列不會同時滑開又展開」
     這兩件事就都是單值 state 的自然結果，不必寫任何互斥邏輯。 */
  const [active, setActive] = useState<{ id: number; mode: 'swipe' | 'edit' } | null>(null)
  const [calOpen, setCalOpen] = useState(false)
  // 按底列開記一筆或吃什麼就收起月曆（月曆開著時只有底列按得到）：記完回來要看得到剛加的那一列
  if (sheetOpen && calOpen) setCalOpen(false)
  const [seenDate, setSeenDate] = useState(currentDate)
  if (seenDate !== currentDate) {
    setSeenDate(currentDate)
    setOpenMeal(null)
    setActive(null)
  }
  /* 存檔是 async：回來時人可能已經換到別天、或點開別餐，回呼要看「現在」的值，不是送出當下的。 */
  const now = useRef({ date: currentDate, openMeal })
  useLayoutEffect(() => {
    now.current = { date: currentDate, openMeal }
  }, [currentDate, openMeal])

  /* 就地編輯的失敗訊息存在**這一層**，不存在 ItemEditor 裡：收合／左滑／點另一列時 ItemEditor 會卸載，
     錯誤若只活在它的 local state，畫面會靜靜退回舊值，使用者以為存好了（impeccable critique 抓到）。 */
  const [editErr, setEditErr] = useState<{ id: number; msg: string } | null>(null)
  const clearErr = (ids: readonly number[]) => setEditErr((prev) => (prev && ids.includes(prev.id) ? null : prev))

  /* 點餐列：展開／收起那一餐。只有一樣的餐直接打開編輯（不用點兩次）；上次存失敗的那一樣也直接打開，錯誤寫在裡面。 */
  const closeMeal = (meal: MealKey) => {
    /* 品項列跟著卸載，焦點先搬到餐列，不然會掉回 body */
    const el = document.querySelector<HTMLElement>(`[data-screen="today"] .meal[data-meal="${meal}"]`)
    if (el?.querySelector('.meal-fold')?.contains(document.activeElement)) el.querySelector<HTMLElement>('.meal-main')?.focus({ preventScroll: true })
    clearErr(rows?.filter((x) => x.meal === meal).map((x) => x.id) ?? [])
    setOpenMeal(null)
    setActive(null)
  }
  const toggleMeal = (meal: MealKey) => {
    if (openMeal === meal) return closeMeal(meal)
    const items = rows?.filter((x) => x.meal === meal) ?? []
    const first = items.find((x) => x.id === editErr?.id) ?? (items.length === 1 ? items[0] : undefined)
    setOpenMeal(meal)
    setActive(first ? { id: first.id, mode: 'edit' } : null)
  }
  /* 點品項：已展開就收合；正滑開著則先收回滑動（iOS 的慣例是列滑開時點它等於取消），
     不直接跳進編輯——那一下點擊使用者多半是想關掉刪除鈕。只有一樣的餐沒有「收回清單」這一層，收合＝收起整餐。 */
  const collapseItem = (r: IntakeRow) => {
    if (rows?.filter((x) => x.meal === r.meal).length === 1) return closeMeal(r.meal)
    clearErr([r.id])
    setActive(null)
  }
  const tapItem = (r: IntakeRow) => {
    if (active?.id !== r.id) {
      clearErr([r.id])
      setActive({ id: r.id, mode: 'edit' })
    } else if (active.mode === 'edit') collapseItem(r)
    else setActive(null)
  }
  const setSwipe = (id: number, open: boolean) => {
    setActive((prev) => (open ? { id, mode: 'swipe' } : prev?.id === id ? null : prev))
  }

  /* 沒有 deletingIds 這種「刪除中」旗標了：刪除已改成樂觀移除，按下去那一列當場離開
     清單，不存在「按了沒反應所以再按一次」的窗口。連點同一列的守衛改放在 App.tsx
     的 handleDeleteIntake（比對待刪 id），那裡才是資料的真相。
     v2.1 第一版留了這個旗標，結果是**復原後該列永遠 disabled、再也刪不掉**——
     旗標只加不減，而復原會把那一列放回來（verifier 實測抓到）。 */
  const handleDelete = useCallback(
    (id: number) => {
      setActive((prev) => (prev?.id === id ? null : prev))
      onDeleteIntake(id)
    },
    [onDeleteIntake],
  )

  /* 存失敗：沒有別餐開著就重新打開那一餐、那一樣（訊息才有地方顯示）；有別餐開著就不搶，寫在那一餐收合列的副標。
     同一餐裡也**不能蓋掉使用者這期間已經點開的別列**（送出 A 之後、reject 之前點開了 B）。 */
  const runEdit = async (row: IntakeRow, send: () => Promise<void>) => {
    const { id, meal } = row
    const date = currentDate
    try {
      await send()
      clearErr([id])
    } catch (e) {
      setEditErr({ id, msg: friendlyError(errMsg(e)) })
      if (now.current.date === date && (now.current.openMeal === null || now.current.openMeal === meal)) {
        setOpenMeal(meal)
        setActive((prev) => (prev && prev.id !== id ? prev : { id, mode: 'edit' }))
      }
      throw e // 讓 ItemEditor 回滾自己的樂觀值
    }
  }

  /* 改餐別成功：打開目的餐、捲到那一樣、焦點放上去——那一筆換了一個 <ul>，React 只能卸載舊實例＋掛載新實例，
     不帶的話使用者看到的是它「消失」。捲動等展開動畫跑完（trayOpened）：高度還在長的時候算出來的位置是錯的。
     存檔途中已經換日期或點開別餐的，不把人拉走。 */
  const scrollTo = useRef<number | null>(null)
  const handleChangeMeal = async (row: IntakeRow, meal: MealKey) => {
    const date = currentDate
    await runEdit(row, () => onUpdateIntakeMeal(row.id, meal))
    if (now.current.date !== date || now.current.openMeal !== row.meal) return
    scrollTo.current = row.id
    setOpenMeal(meal)
    // 目的餐原本是空的，這一樣就是唯一的一樣：照「只有一樣就直接編輯」
    setActive(rows?.some((x) => x.meal === meal) ? null : { id: row.id, mode: 'edit' })
    /* 等 React 把它掛到新的餐別區段之後才找得到節點。一定要限定在目的餐裡找：來源餐的清單正在收合，
       裡面還有同一個 data-row 的舊節點，抓到它的話動畫一結束焦點就掉回 body */
    requestAnimationFrame(() => {
      document.querySelector<HTMLElement>(`[data-meal="${meal}"] [data-row="${row.id}"] .item-content`)?.focus({ preventScroll: true })
    })
  }
  const trayOpened = (mealEl: HTMLElement) => {
    const id = scrollTo.current
    scrollTo.current = null
    const el = (id !== null && mealEl.querySelector<HTMLElement>(`[data-row="${id}"]`)) || mealEl
    el.scrollIntoView({ block: 'nearest', behavior: reduceMotion() ? 'auto' : 'smooth' })
  }

  const eaten = rows ? sumIntake(rows) : null
  const eatenKcal = eaten ? Math.round(eaten.kcal) : null
  const targetKcal = Math.round(targets.kcal)
  const over = eatenKcal !== null && targetKcal - eatenKcal < 0

  const edge = useSkyEdge()

  /* 過去某天三餐都交代了才寫「攝取」；有空的、或還不知道有沒有按過沒吃（這週沒讀到），寫「已記」——不是全部吃的。 */
  const skips = skipsOf(currentDate)
  const skipsReady = week.state === 'done'
  const settled =
    rows !== null && unresolvedMeals({ kcal: 0, logged: new Set(rows.map((x) => x.meal)), skipped: skipsReady ? skips : new Set() }).length === 0
  const lead = !isPast ? (over ? '超出' : '還能吃') : rows === null || settled ? '攝取' : '已記'

  /* 「沒記／沒吃」與週列看現在幾點、今天是哪天：在下一個 11 點、15 點或午夜重畫一次（review N4），
     一直開著也會在時段過了的當下冒出來，不必等使用者切日期。同時只有一個計時器，卸載就清掉。 */
  const [clockTick, setClockTick] = useState(0)
  useEffect(() => {
    const t = window.setTimeout(() => setClockTick((n) => n + 1), msToNextAskBoundary(new Date()) + 50)
    return () => window.clearTimeout(t)
  }, [clockTick])
  const nowDay = localDate()
  const nowHour = new Date().getHours()

  /* 記完一餐的那句話（訓練分頁改版 D2-b，使用者 2026-11-23 選）：某一餐從「沒記」變成「記了」的那一下（只看剛加入的那幾筆，
     載入、換日期、編輯都不算），頂端浮出「晚餐記好了 · 還能吃 420 卡」約 2 秒；今天的早、午、晚三餐因此都記了（點心不算必要），
     改成「三餐都記了 · 這個月記了 N 天」。慶祝的是「有記」：超出時只說記好了，不講吃了多少；沒有綠色、不提連續天數（斷了會變壓力）。
     放頂端不放底部：底部是刪除與一鍵加入的復原條，兩條會疊在一起。 */
  const [toast, setToast] = useState<{ seq: number; text: string } | null>(null)
  // 加入的 id 先到、重撈的 rows 後到：等 rows 裡真的有這幾筆才判斷，同一批只判一次。
  // 「上一批」記在 state（React 的「記住上一次的值」寫法），render 被重跑也不會吞掉提示
  const [seenAdded, setSeenAdded] = useState(lastAddedIds)
  if (lastAddedIds !== seenAdded && lastAddedIds.size > 0 && rows?.some((r) => lastAddedIds.has(r.id))) {
    setSeenAdded(lastAddedIds)
    const newly = MEALS.filter((m) => {
      const rs = rows.filter((r) => r.meal === m.key)
      return rs.length > 0 && rs.every((r) => lastAddedIds.has(r.id))
    })
    if (newly.length > 0) {
      const logged = new Set(rows.map((r) => r.meal))
      const today = localDate()
      const mains: MealKey[] = ['breakfast', 'lunch', 'dinner']
      const dayDone = currentDate === today && mains.every((k) => logged.has(k)) && newly.some((m) => mains.includes(m.key))
      let text: string
      if (dayDone) {
        const month = today.slice(0, 7)
        const days = new Set([...markedDates].filter((d) => d.startsWith(month) && d <= today))
        days.add(today)
        text = `三餐都記了 · 這個月記了 ${days.size} 天`
      } else {
        const left = eatenKcal === null || isPast || over ? null : targetKcal - eatenKcal
        text = `${newly[newly.length - 1].label}記好了${left !== null ? ` · 還能吃 ${left} 卡` : ''}`
      }
      setToast({ seq: (toast?.seq ?? 0) + 1, text })
    }
  }
  useEffect(() => {
    if (!toast) return
    const t = window.setTimeout(() => setToast(null), LOG_TOAST_MS)
    return () => window.clearTimeout(t)
  }, [toast])

  // 點目前這天（柱子或月曆）：月曆開著就收起來
  const pickDay = (iso: string) => (iso === currentDate ? setCalOpen(false) : onGoToDate(iso))

  return (
    <div className="main" data-screen="today">
      <div className="log-toast-wrap" role="status" aria-live="polite">
        {toast && (
          <div key={toast.seq} className="log-toast" data-testid="log-toast" style={{ '--log-toast-ms': `${LOG_TOAST_MS}ms` } as CSSProperties}>
            {toast.text}
          </div>
        )}
      </div>
      {/* 整頁唯一的捲動區。月曆開著時餐點卡是 inert：點在上面的那一下會落到這一層，只收月曆、不會點到餐列。
          捲動照常——矮螢幕的月曆比一屏長，要能捲到最後一列日期。 */}
      <div
        className="timeline"
        ref={edge.ref}
        onScroll={edge.sync}
        onClick={calOpen ? (e) => !(e.target as Element).closest('.sky') && setCalOpen(false) : undefined}
      >
        <TodayScene date={currentDate}>
          <DateStrip date={currentDate} marked={markedDates} open={calOpen} onOpenChange={setCalOpen} onSelect={onGoToDate} onViewMonth={onViewMonth}>
            <section className={`gauge${!isPast && over ? ' is-over' : ''}`} aria-label={`${weekdayDate(currentDate)} 熱量`}>
              <span className="gauge-lead">{lead}</span>
              <span className="gauge-num" aria-live="polite">
                {eatenKcal === null ? '—' : isPast ? eatenKcal : Math.abs(targetKcal - eatenKcal)}
              </span>
              {eatenKcal !== null && <span className="gauge-side sr-only">{`卡。已攝取 ${eatenKcal} 大卡，目標 ${targetKcal} 大卡`}</span>}
            </section>
            <WeekCard
              data={week}
              date={currentDate}
              today={nowDay}
              target={targets.kcal}
              bmr={weekBmr}
              marked={markedDates}
              onRetry={onWeekRetry}
              onSelect={pickDay}
            />
          </DateStrip>
        </TodayScene>

        <div className="meals" inert={calOpen}>
          <section className="macros" aria-label="三大營養素">
            {(['protein', 'fat', 'carb'] as const).map((key) => {
              const cur = eaten ? eaten[key] : null
              const target = targets[key]
              /* 判定只看熱量和蛋白質（v2.196，使用者 2026-12-15）：三條都沒有超過狀態、不轉紅。
                 蛋白質是下限：今天與明天只說還差多少，到了就是「夠了」；過去的日子沒有「還能補多少」，寫吃了多少。 */
              const isProtein = key === 'protein'
              const gap = isPast || cur === null ? null : macroGap(cur, target)
              const said = cur === null ? undefined : `${MACRO_LABEL[key]} ${cur.toFixed(1)} 克，${isProtein ? '至少' : '目標'} ${Math.round(target)} 克${gap === null ? '' : `，還差 ${gap} 克`}`
              return (
                <div className={`macro${isProtein ? ' is-protein' : ''}`} key={key} role="group" aria-label={said}>
                  <p aria-hidden={cur !== null}>
                    <span className="lbl">{MACRO_LABEL[key]}</span>
                    <span className="val">
                      {cur === null ? (
                        '—'
                      ) : isProtein && !isPast ? (
                        gap === null ? '夠了' : `差 ${gap} g`
                      ) : (
                        <>
                          {Math.round(cur)}
                          <small>/{Math.round(target)}</small>
                        </>
                      )}
                    </span>
                  </p>
                  <div className="track" aria-hidden="true">
                    <div className="fill" style={{ width: `${cur === null ? 0 : pct(cur, target)}%` }} />
                  </div>
                </div>
              )
            })}
          </section>

          {rows === null ? (
            /* 四列骨架，列高同餐列。讀屏與 e2e 讀隱藏的「載入中…」 */
            <SkelBlock>
              {['5em', '7em', '4em', '6em'].map((w, i) => (
                <div key={i} className="meal-skel"><Skel h="44px" round /><Skel w={w} h="16px" /></div>
              ))}
            </SkelBlock>
          ) : (
            MEALS.map((meal) => (
              /* key 併上日期：換日期強制重掛，收合退場（lingering）、「剛記」這些單日的狀態才不會帶到別天 */
              <MealRow
                key={`${meal.key}-${currentDate}`}
                meal={meal}
                items={rows.filter((x) => x.meal === meal.key)}
                isOpen={openMeal === meal.key}
                onToggle={() => toggleMeal(meal.key)}
                onOpened={trayOpened}
                onClosed={() => setOpenMeal((prev) => (prev === meal.key ? null : prev))}
                onOpenSheet={() => onOpenSheet(meal.key)}
                asking={skipsReady && isMainMeal(meal.key) && askSkip(meal.key, currentDate, nowDay, nowHour)}
                skipped={skips.has(meal.key as MainMeal)}
                onSetSkip={(on) => onSetSkip(currentDate, meal.key as MainMeal, on)}
                suggestion={repeatByMeal[meal.key]}
                overOf={(x) => (isPast || !eaten ? 0 : suggestOver(eaten.kcal, x, targetKcal))}
                past={isPast}
                adding={{ busy: repeatBusyKey === `${currentDate}|${meal.key}`, locked: repeatBusyKey !== null }}
                addErr={repeatErr?.key === `${currentDate}|${meal.key}` ? repeatErr.msg : null}
                onAdd={(x) => onAddRepeat(currentDate, x)}
                h={{
                  active,
                  justAddedIds,
                  editErr,
                  modBaseOf,
                  modNames,
                  onTap: tapItem,
                  onSwipe: setSwipe,
                  onCollapse: collapseItem,
                  onDelete: handleDelete,
                  onQty: (x, qty) => runEdit(x, () => onUpdateIntakeQty(x.id, qty)),
                  onMeal: handleChangeMeal,
                  onDetail: (x, patch) => runEdit(x, () => onUpdateIntakeDetail(x.id, patch)),
                }}
              />
            ))
          )}
        </div>
      </div>
    </div>
  )
}

/** 展開後的品項列要用到的。 */
interface ItemHelpers {
  active: { id: number; mode: 'swipe' | 'edit' } | null
  justAddedIds: ReadonlySet<number>
  editErr: { id: number; msg: string } | null
  modBaseOf: (r: IntakeRow) => { target: ModTarget; base: Macros } | null
  /** 自己加的選項的名字（食物刪了的紀錄寫後綴用） */
  modNames: CustomCtx | null
  onTap: (r: IntakeRow) => void
  onSwipe: (id: number, open: boolean) => void
  onCollapse: (r: IntakeRow) => void
  onDelete: (id: number) => void
  onQty: (r: IntakeRow, qty: number) => Promise<void>
  onMeal: (r: IntakeRow, meal: MealKey) => Promise<void>
  onDetail: (r: IntakeRow, patch: IntakeDetailPatch) => Promise<void>
}

/* 一列品項。位移層是 motion.div（純 transform，不動 layout），刪除鈕壓在它底下，
   滑開才露出來——這是「覆蓋式」的反面做法：實際上是內容讓開，不是鈕蓋上去，
   但視覺結果一樣而且不必在鈕上做位移動畫。開合狀態由父層的 active 單一決定，
   `animate` 負責放手後吸附到位，拖曳中則由 drag 手勢直接接管 x。

   **v2.20：品名列與刪除鈕包進 `.item-main`，展開的編輯區是它的兄弟**。刪除鈕靠
   `position:absolute` ＋ `top:0;bottom:0;margin:auto 0` 垂直置中，定位基準若還是整個
   `.item-row`，編輯區一展開它就會掉到「品名列＋編輯區」的正中間去（實際上會落在
   分段控制器那一行）。多包這一層，刪除鈕永遠只以品名列為基準。
   **v2.197：打開編輯的那一列（白卡）不能左滑**，刪除用編輯區裡的垃圾桶——編輯區不跟著位移，滑起來會上下錯開。 */
function SwipeRow({
  row,
  name,
  suffix,
  vendor,
  qty,
  open,
  editing,
  justAdded,
  onTap,
  onSwipeTo,
  onCollapse,
  onDelete,
  onQty,
  onMeal,
  onDetail,
  err,
  modBase,
}: {
  row: IntakeRow
  name: string
  /** 份量微調的後綴（中杯・微糖）；只接在顯示上，不進就地編輯的品名欄（否則沒改就關會把後綴存成品名）。 */
  suffix: string
  vendor: string | null
  qty: number
  open: boolean
  editing: boolean
  justAdded: boolean
  onTap: () => void
  onSwipeTo: (next: boolean) => void
  onCollapse: () => void
  onDelete: () => void
  onQty: (qty: number) => Promise<void>
  onMeal: (meal: MealKey) => Promise<void>
  onDetail: (patch: IntakeDetailPatch) => Promise<void>
  err: string | null
  modBase: { target: ModTarget; base: Macros } | null
}) {
  const rowRef = useRef<HTMLDivElement>(null)
  const contentRef = useRef<HTMLButtonElement>(null)
  const editorRef = useRef<HTMLDivElement>(null)
  /* 「這次指標互動是不是拖曳」的旗標，dragStart 立起、dragEnd 之後延遲清掉。三個版本的血淚：
     v1 用純旗標、唯一歸零點是 click——拖曳後瀏覽器不保證補 click，漏一次旗標就永遠停在 true，
       之後每次真正的點擊都被靜默吃掉（precommit review 抓到）。
     v2 改成在 dragEnd 記時間戳擋 click——**擋不到**，因為 click 比 dragEnd 先到（實測：
       拖 100px 放手，click 先把列切開、dragEnd 再切一次，兩次抵銷成關閉，所以「拖了卻打不開」）。
     v3（現在）記一個「在此之前的 click 都不算」的時刻：dragStart 設 Infinity（拖曳中一律擋，
       不管 click 在 dragEnd 前後），dragEnd 改成現在 + CLICK_GRACE_MS 讓它自然到期。
       一個數字，不必管計時器生命週期。 */
  const blockClickUntil = useRef(0)
  const [armed, setArmed] = useState(false)
  const quick = reduceMotion()

  /* 門檻一律讀「這一列實際位移了多少」，不讀指標的原始位移 info.offset.x。
     dragDirectionLock 判定成縱向捲動時列根本不會動，但 offset.x 照樣累積——
     直向捲動只要帶一點左偏就會湊到刪除門檻，畫面毫無變化卻靜默刪掉一筆
     （verifier 實測重現：先下拉 20-90px 再左移 300px，transform 全程 none，品項少一筆）。
     x 這個 motion value 是位移的唯一真相，鎖在 Y 軸時它就是 0。 */
  const x = useMotionValue(0)
  /* 上限鎖在 dragConstraints 之內：寬版面上 45% 會超過 280px 的拖曳邊界，門檻就只剩
     彈性區搆得到，同一個手勢在手機與桌機的手感會不一樣 */
  const fullSwipeAt = () => Math.min((rowRef.current?.offsetWidth ?? 320) * FULL_AT, 200)

  /* 放手瞬間的橫向速度，交棒給吸附用的 spring（v2.38）。**motion 不會自己交棒**——
     實測（e2e 探針，慢拖 vs 快甩同樣放手在 -90）兩者過衝都是 0，spring 一律從靜止起跑。
     `dragMomentum={false}` 關掉的是 motion 自己那套慣性滑行，連帶也沒有把速度傳下去，
     所以要自己記一份餵給 transition 的 `velocity`。
     **夾上限**：對照 demo 實測不夾的話用力一甩會衝出去兩三百 px 再彈回來，那不是 iOS
     手感是失控；1500 px/s 已經比真人甩得動的還快。 */
  const releaseVel = useRef(0)

  function handleDragEnd(_e: unknown, info: PanInfo) {
    setArmed(false)
    blockClickUntil.current = Date.now() + CLICK_GRACE_MS
    releaseVel.current = clampReleaseVelocity(info.velocity.x)
    const moved = x.get()
    // 拖過列寬 45% 放手＝直接刪除（有 undo 兜底，見 App.tsx 的 pendingDelete）
    if (moved < -fullSwipeAt()) {
      onDelete()
      return
    }
    const next = shouldOpenSwipe(moved, info.velocity.x)
    onSwipeTo(next)
    /* `animate` prop 只在 `open` 真的變了才會重跑：列開著又往左多拉，沒有東西把它吸回去，
       就停在拖到的位置（SwipeDelete 修過同一個真機 bug，那邊有完整說明）。 */
    if (next === open) {
      const target = next ? -REVEAL : 0
      if (quick) x.jump(target)
      else animate(x, target, { ...SETTLE_SPRING, velocity: 0 })
    }
  }

  const editorId = `item-editor-${row.id}`

  return (
    /* Escape 掛在 .item-row 這一層，不掛在編輯區上：展開後焦點停在 .item-content，
       它是編輯區的**兄弟**不是祖先，事件只往上冒泡不會橫向傳——掛在編輯區時「展開後
       直接按 Esc」完全沒反應，得先 Tab 進 stepper 才有效（impeccable 抓到，實測確認）。 */
    <div
      className={`item-row${open ? ' is-open' : ''}${editing ? ' is-edit' : ''}${armed ? ' is-armed' : ''}`}
      onKeyDown={(e) => {
        if (editing && e.key === 'Escape') {
          e.stopPropagation()
          onCollapse()
        }
      }}
    >
      <div className="item-main" ref={rowRef}>
        <button
          className="item-delete"
          type="button"
          tabIndex={open ? 0 : -1}
          aria-hidden={!open}
          aria-label={`刪除 ${name} 這一筆`}
          onClick={onDelete}
        >
          <DeleteIcon />
        </button>
        <motion.div
          className="item-slide"
          style={{ x }}
          drag={editing ? false : 'x'}
          dragDirectionLock
          dragMomentum={false}
          dragConstraints={{ left: -280, right: 0 }}
          dragElastic={{ left: 0.4, right: 0 }}
          animate={{ x: open ? -REVEAL : 0 }}
          /* v2.38：吸附改 spring 並手動交棒放手速度（見上方 releaseVel 與 durations.ts）。
             **速度只在「往左開啟」那個方向交棒，收合一律從靜止起跑**（`open ? ... : 0`）。
             收合那半刻意不吃 velocity，是因為 `onAnimationComplete` 靠不住：**動畫被打斷時
             motion 不會呼叫它**（`JSAnimation.stop()` 只發 onStop），而 transition 物件是
             render 當下就把 ref 的值烘進去的。於是「用力甩開 A 列 → 開啟動畫還沒跑完就去點
             B 列」會讓 A 的**被動收合**帶著 A 剛才那一甩的殘留速度，往開的方向先衝約 16px
             再關回去——方向與動作相反（precommit review 抓到，已對 motion 原始碼證實）。
             歸零仍留著當第二道保險，但正確性不靠它。
             代價：手勢往右甩關閉不再承接速度。可接受——`dragConstraints.right` 與
             `dragElastic.right` 都是 0，那個方向本來就沒有多少動態可承接。 */
          transition={quick ? { duration: 0 } : { ...SETTLE_SPRING, velocity: open ? releaseVel.current : 0 }}
          onAnimationComplete={() => { releaseVel.current = 0 }}
          onDragStart={() => {
            blockClickUntil.current = Infinity
          }}
          onDrag={() => setArmed(x.get() < -fullSwipeAt())}
          onDragEnd={handleDragEnd}
        >
          <button
            ref={contentRef}
            className={`item-content${justAdded ? ' just-added' : ''}`}
            type="button"
            aria-expanded={editing}
            aria-controls={editing ? editorId : undefined}
            onClick={() => {
              // 拖曳期間／剛結束時瀏覽器補的那個 click 吃掉，免得滑開的同時又展開編輯區
              if (Date.now() < blockClickUntil.current) return
              onTap()
            }}
          >
            {/* ×N 必須在會 ellipsis 的 .nm **外面**：它原本是 .nm 的最後一個子節點，
                長品名（真實資料常態是「雞胸餐盒 大心」這種帶店家的）一截斷，第一個被吃掉
                的就是份量標記——正好是這輪核心功能唯一的畫面回饋。照 .kc 的做法給
                flex-shrink:0 保護（hallmark 抓到；v2.19 才剛為了同一個抱怨把 .qty 改成
                --ink 加粗，長品名上等於原封不動地回來）。 */}
            {/* 店家只在點開的那一樣寫（使用者 2026-12-15：清單最乾淨，要查再點開）；讀屏一律念隱藏的那份，看得到的那份跟著編輯區長出來 */}
            <span className="nm-col">
              <span className="nm-wrap">
                <span className="nm">
                  {name}
                  {suffix}
                </span>
                {qty !== 1 && <span className="qty">×{qty}</span>}
              </span>
              {vendor && (
                <>
                  <span className="sr-only">{vendor}</span>
                  <span className="vendor" aria-hidden="true">
                    <span>{vendor}</span>
                  </span>
                </>
              )}
            </span>
            <span className="item-dots" aria-hidden="true" />
            <span className="kc">{Math.round(num(row.kcal) * qty)}</span>
          </button>
        </motion.div>
      </div>
      {/* height auto 是這裡唯一動 layout 屬性的地方（DESIGN.md 的「只動 transform／
          opacity」是為了列表重排的效能，展開一列不是重排）。overflow:hidden 掛在
          motion.div 自己身上，不靠 .item-row 的 overflow:clip——後者是為了裁掉左滑
          時的水平溢位，兩件事不該互相牽制。 */}
      <AnimatePresence initial={false}>
        {editing && (
          <motion.div
            key="editor"
            ref={editorRef}
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={quick ? { duration: 0 } : { duration: sec(DUR.mid), ease: EASE }}
            style={{ overflow: 'hidden' }}
            /* 展開最後一列時整塊會被底部列擋住。等動畫跑完才滾——展開途中高度還在
               0→auto 的路上，那時算出來的可見範圍是錯的。`height === 'auto'` 用來
               區分展開與收合兩個方向（收合時 definition 是 exit 那組，不該滾）。 */
            onAnimationComplete={(def) => {
              if ((def as { height?: unknown })?.height !== 'auto') return
              editorRef.current?.scrollIntoView({ block: 'nearest', behavior: quick ? 'auto' : 'smooth' })
            }}
          >
            <ItemEditor
              id={editorId}
              row={row}
              name={name}
              qty={qty}
              openerRef={contentRef}
              onQty={onQty}
              onMeal={onMeal}
              onDetail={onDetail}
              onDelete={onDelete}
              err={err}
              modBase={modBase}
            />
          </motion.div>
        )}
      </AnimatePresence>
      {/* 存失敗時使用者已經在編輯同一餐的別樣：不搶走他的編輯區，錯誤寫在這一列底下 */}
      {err && !editing && (
        <p className="sheet-error" role="alert">
          存不進去：{err}
        </p>
      )}
    </div>
  )
}

/** 一樣東西畫在收合列上要的三個字：名字、份數、還有幾樣。長品名只截斷名字，「×N」「+N」一定看得到。 */
function Lead({ name, qty, rest }: { name: string; qty: number; rest: number }) {
  return (
    <>
      <span className="meal-top">{name}</span>
      {qty !== 1 && <span className="meal-n">×{qty}</span>}
      {rest > 0 && <span className="meal-n">+{rest}</span>}
    </>
  )
}

/* 一餐一列（v2.197，取代時間軸的線與節點、待記錄列、建議列）。
   左邊那一大塊（.meal-main）永遠是同一顆鈕、在同一個位置：記了＝展開收起，沒記＝開這一餐的記一筆。
   沒記↔記了、11 點／15 點一到冒出「沒記」時只換裡面的字，正在上面的焦點不會掉到 body。
   右邊的「加入」「沒吃」「復原」是它的兄弟（button 裡不能再放 button）。
   空著的正餐預設＝有吃、只是沒記（使用者 2026-12-15）：圓圈照樣是「＋」，「沒吃」是例外才按的。
   寫入失敗寫在副標那一行（截斷；讀屏念全文），列高不變。 */
function MealRow({
  meal,
  items,
  isOpen,
  onToggle,
  onOpened,
  onClosed,
  onOpenSheet,
  asking,
  skipped: skippedByUser,
  onSetSkip,
  suggestion,
  overOf,
  past,
  adding,
  addErr,
  onAdd,
  h,
}: {
  meal: Meal
  items: IntakeRow[]
  isOpen: boolean
  onToggle: () => void
  /** 展開動畫跑完，給這一餐的節點（今日頁決定捲到哪）。 */
  onOpened: (mealEl: HTMLElement) => void
  /** 清單收合的動畫跑完（自己收起來、或刪掉最後一樣）：這一餐不再是展開的，之後再記不會自己打開。 */
  onClosed: () => void
  onOpenSheet: () => void
  /** 過了時段（lib askSkip）：空著就寫「沒記」、出「沒吃」。這週還沒讀到是 false——還不知道伺服器上有沒有按過沒吃（review S2）。 */
  asking: boolean
  skipped: boolean
  onSetSkip: (on: boolean) => Promise<void>
  suggestion: RepeatSuggestion | undefined
  overOf: (s: RepeatSuggestion) => number
  past: boolean
  /** 一鍵加入：busy＝這一餐正在加；locked＝任何一餐在途（都不能按）。 */
  adding: { busy: boolean; locked: boolean }
  addErr: string | null
  onAdd: (s: RepeatSuggestion) => void
  h: ItemHelpers
}) {
  const trayId = useId()
  const ref = useRef<HTMLDivElement>(null)
  const hasItems = items.length > 0
  const open = isOpen && hasItems
  /* 展開著把最後一樣刪掉：列先維持「記了」的樣子，等清單收合的動畫跑完（onExitComplete）才翻回「＋」，
     不然標題先變、清單還在收，兩段會打架。收著的時候（復原一鍵加入）沒有東西要收，直接翻。 */
  const [prev, setPrev] = useState({ hasItems, isOpen })
  const [lingering, setLingering] = useState(false)
  /* 這一餐剛從「沒記」變成「記了」（同一天裡，換日期會重掛、不算）：圖示彈一下、品名落下（v2.141「加進來」） */
  const [justDone, setJustDone] = useState(false)
  if (hasItems !== prev.hasItems || isOpen !== prev.isOpen) {
    setPrev({ hasItems, isOpen })
    if (prev.hasItems && !hasItems && prev.isOpen) setLingering(true)
    if (!prev.hasItems && hasItems) {
      setJustDone(!lingering)
      setLingering(false)
    }
  }
  const done = hasItems || lingering
  /* 打開那一刻照熱量排好，開著的時候順序不動（改份數不會讓手指底下的列跳走）；新加的接在最後 */
  const [order, setOrder] = useState<number[] | null>(null)
  if (open && order === null) setOrder(byKcal(items).map((x) => x.id))
  if (!isOpen && order !== null) setOrder(null)
  const rank = (x: IntakeRow) => {
    const i = order?.indexOf(x.id) ?? -1
    return i < 0 ? Infinity : i
  }
  const listed = order && open ? [...items].sort((a, b) => (rank(a) === rank(b) ? 0 : rank(a) - rank(b))) : byKcal(items)

  // 小計「滾上去」（v2.141「加進來」）：變大時從舊值滾到新值（480ms、先快後慢）；變小、第一次、減少動態直接到位
  const kcal = useCountUp(Math.round(sumIntake(items).kcal))
  const itemErr = !open && items.some((x) => x.id === h.editErr?.id) ? h.editErr!.msg : null

  const skipped = !done && asking && skippedByUser
  const ask = !done && asking && !skipped
  const sg = done || skipped ? undefined : suggestion
  const skip = useSkip(meal.label, onSetSkip)
  // 這餐記了，之前「沒吃」的失敗就過期了：不清的話刪掉那筆、列翻回來時還掛著舊錯誤
  if (hasItems && skip.err) skip.clear()
  const err = done ? itemErr : (skip.err ?? (sg ? addErr : null))

  // 刪掉最後一樣、清單還在收的那一下沒有品項可念，只念餐名
  const label = lingering
    ? meal.label
    : done
      ? `${meal.label}，${listed.map((x) => `${baseName(x)}${num(x.qty) === 1 ? '' : ` ${num(x.qty)} 份`}`).join('、')}，${Math.round(sumIntake(items).kcal)} 卡`
      : asking
        ? `補記${meal.label}${skipped ? '，沒吃' : '，沒記'}`
        : `記${meal.label}`

  const sgItems = sg && byKcal(sg.items)
  const sgKcal = sg ? Math.round(sg.kcal) : 0
  const sgOver = sg ? overOf(sg) : 0

  return (
    <div
      ref={ref}
      role="group"
      className={['meal', done ? 'is-done' : skipped ? 'is-skipped' : 'is-todo', ask && 'is-asking', sg && !past && 'is-next', open && 'is-open', justDone && 'just-done'].filter(Boolean).join(' ')}
      data-meal={meal.key}
      aria-label={meal.label}
      onAnimationEnd={(e) => e.animationName === 'meal-pop' && setJustDone(false)}
    >
      <div className="meal-line">
        <button
          className="meal-main"
          type="button"
          aria-label={err ? `${label}，存不進去：${err}` : label}
          aria-expanded={done ? open : undefined}
          aria-controls={open ? trayId : undefined}
          onClick={done ? onToggle : onOpenSheet}
        >
          <span className="meal-ic" aria-hidden="true">
            {done ? (
              <CategoryStack categories={iconStack(listed.map(rowCategory), 2)} />
            ) : sgItems && !ask ? (
              <CategoryStack categories={iconStack(sgItems.map((x) => x.category), 2)} />
            ) : (
              <span className="meal-slot">
                <svg viewBox="0 0 24 24">
                  <path d={skipped ? 'M6 12h12' : 'M12 5v14M5 12h14'} />
                </svg>
              </span>
            )}
          </span>
          <span className="meal-tx">
            <span className="meal-nm">
              {meal.label}
              {ask && <small>沒記</small>}
            </span>
            {err ? (
              <span className="meal-sub is-err">存不進去：{err}</span>
            ) : done ? (
              !open && listed.length > 0 && (
                <span className="meal-sub">
                  <Lead name={baseName(listed[0]) + suffixOfRow(listed[0], h.modNames)} qty={num(listed[0].qty)} rest={listed.length - 1} />
                </span>
              )
            ) : skipped ? (
              <span className="meal-sub">沒吃</span>
            ) : (
              sgItems && (
                <span className="meal-sub">
                  <Lead name={sgItems[0].label} qty={sgItems[0].qty} rest={sgItems.length - 1} />
                  {ask && <span className="meal-n is-joined">・{sgKcal}</span>}
                  {sgOver > 0 && <span className="meal-over">超 {sgOver}</span>}
                </span>
              )
            )}
          </span>
          {done && <span className="meal-kc">{kcal}</span>}
          {sg && !ask && <span className="meal-kc">{sgKcal}</span>}
        </button>
        {/* 鎖住用 aria-disabled，不用 disabled：按下去那顆鈕馬上就鎖，disabled 會讓焦點掉回 body，失敗轉「重試」時鍵盤使用者就迷路了 */}
        {sg && (
          <button
            className="meal-btn meal-add"
            type="button"
            aria-disabled={adding.locked || undefined}
            aria-label={
              adding.busy
                ? '正在加入…'
                : `${addErr ? '重試加入' : '加入'}${SOURCE_LABEL[sg.source]}的${meal.label}：${suggestLabel(sg)}，${sgKcal} 卡${sgOver > 0 ? `，超 ${sgOver} 卡` : ''}`
            }
            onClick={
              adding.locked
                ? undefined
                : () => {
                    skip.clear() // 上一次「沒吃」的失敗讓位，不然加入也失敗時還停在舊的那句
                    onAdd(sg)
                  }
            }
          >
            {adding.busy ? '加入中…' : addErr ? '重試' : '加入'}
          </button>
        )}
        {/* 「沒吃」與「復原」是同一顆鈕換字，焦點留在原地；結果另外用一句話唸出來（review N3） */}
        {!done && asking && (
          <button
            className={`meal-btn meal-skip${skipped ? '' : ' is-quiet'}`}
            type="button"
            aria-disabled={skip.busy || undefined}
            aria-label={skipped ? `復原「${meal.label}沒吃」` : `${meal.label}沒吃`}
            onClick={() => void skip.set(!skipped)}
          >
            {skipped ? '復原' : '沒吃'}
          </button>
        )}
      </div>
      {err && (
        <p className="sr-only" role="alert">
          存不進去：{err}
        </p>
      )}
      <span className="sr-only" role="status" aria-live="polite">
        {skip.said}
      </span>

      <AnimatePresence
        initial={false}
        onExitComplete={() => {
          setLingering(false)
          onClosed()
        }}
      >
        {open && (
          <MealFold key="tray" id={trayId} onOpened={() => ref.current && onOpened(ref.current)}>
            <div className="meal-tray">
              <Items items={listed} h={h} />
              <button className="meal-more" type="button" onClick={onOpenSheet}>
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  <path d="M12 5v14M5 12h14" />
                </svg>
                再記一樣
              </button>
            </div>
          </MealFold>
        )}
      </AnimatePresence>
    </div>
  )
}

/* 一餐展開的那一塊。收合途中設 inert，Tab 走不進正在收掉的鈕；焦點在那之前就離開了
   （收合＝closeMeal 還給餐列，改餐別＝跟著那一樣走）。刪掉最後一樣時刻意不還給餐列：掉回 body，App 才會把它接到「復原」。 */
function MealFold({ id, onOpened, children }: { id: string; onOpened: () => void; children: ReactNode }) {
  const present = useIsPresent()
  return (
    <motion.div
      className="meal-fold"
      id={id}
      inert={!present}
      initial={{ height: 0, opacity: 0 }}
      animate={{ height: 'auto', opacity: 1 }}
      exit={{ height: 0, opacity: 0 }}
      transition={reduceMotion() ? { duration: 0 } : { duration: sec(DUR.mid), ease: EASE }}
      onAnimationComplete={(def) => {
        if ((def as { height?: unknown })?.height === 'auto') onOpened()
      }}
    >
      {children}
    </motion.div>
  )
}

/* intake 自己的品名快照優先於 foods 的：改過名的那筆從此與食品庫脫鉤，
   食品庫日後改品名不回頭改寫它（與 kcal/protein/fat/carb 同一套語意）。 */
const baseName = (r: IntakeRow): string => r.name ?? r.foods?.name ?? '（食物已刪除）'

/* 份量微調接在品名後（中杯・微糖）；判斷適用與否看食品庫那一筆的品名與類型，不指食物的看紀錄自己的（段 2 乙） */
const suffixOfRow = (r: IntakeRow, modNames: CustomCtx | null): string =>
  r.foods ? suffixOf(r.mods, r.foods) : r.name ? suffixOf(r.mods, { name: r.name, category: r.category, custom: modNames }) : ''

function Items({ items, h }: { items: IntakeRow[]; h: ItemHelpers }) {
  /* 剛加入的那幾筆依序落下（間隔 70ms）；只看 justAdded，載入、換日期、編輯都不會動 */
  const addedOrder = items.filter((r) => h.justAddedIds.has(r.id)).map((r) => r.id)
  return (
    <ul className="items">
      {/* 刪除那一列淡出、其餘用 layout 的 FLIP 滑上來——兩者都只動 transform／opacity。
          不寫 initial={false}：它會擋掉所有子項的 initial，剛加入的品項落不下來（v2.141 review）。
          每一列自己決定：只有 justAdded 的列有 initial，其他都停著不動 */}
      <AnimatePresence>
        {items.map((r) => (
          <motion.li
            className="item"
            data-row={r.id}
            key={r.id}
            layout={reduceMotion() ? false : 'position'} // 只補位移：列高會變（打開編輯），補大小會把字壓扁；減少動態時不補，不然會先彈回原位閃一幀
            initial={addedOrder.includes(r.id) && !reduceMotion() ? { opacity: 0, y: -8 } : false}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, x: -32 }}
            transition={
              reduceMotion() ? { duration: 0 } : { duration: sec(DUR.mid), ease: EASE, delay: Math.max(0, addedOrder.indexOf(r.id)) * 0.07 }
            }
          >
            <SwipeRow
              row={r}
              name={baseName(r)}
              suffix={suffixOfRow(r, h.modNames)}
              vendor={rowVendor(r)}
              qty={num(r.qty)}
              open={h.active?.id === r.id && h.active.mode === 'swipe'}
              editing={h.active?.id === r.id && h.active.mode === 'edit'}
              justAdded={h.justAddedIds.has(r.id)}
              onTap={() => h.onTap(r)}
              onSwipeTo={(next) => h.onSwipe(r.id, next)}
              onCollapse={() => h.onCollapse(r)}
              onDelete={() => h.onDelete(r.id)}
              onQty={(q) => h.onQty(r, q)}
              onMeal={(m) => h.onMeal(r, m)}
              onDetail={(p) => h.onDetail(r, p)}
              err={h.editErr?.id === r.id ? h.editErr.msg : null}
              modBase={h.modBaseOf(r)}
            />
          </motion.li>
        ))}
      </AnimatePresence>
    </ul>
  )
}

/** 「沒吃」的寫入：送出中、失敗、成功後念的那句。 */
function useSkip(label: string, onSetSkip: (on: boolean) => Promise<void>) {
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [said, setSaid] = useState('')
  const set = async (on: boolean) => {
    if (busy) return
    setBusy(true)
    setErr(null)
    try {
      await onSetSkip(on)
      setSaid(on ? `已記下${label}沒吃` : `已復原，${label}還沒記`)
    } catch (e) {
      setErr(friendlyError(errMsg(e)))
    } finally {
      setBusy(false)
    }
  }
  return { busy, err, said, set, clear: () => setErr(null) }
}

/** 記完一餐那句話停多久（含進退場）。 */
const LOG_TOAST_MS = 2200

const SOURCE_LABEL: Record<SuggestSource, string> = { best: '建議', frequent: '常吃', last: '上次' }
