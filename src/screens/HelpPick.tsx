/* 記一筆的「幫我想」頁（spec「記一筆重做：兩個情境」情境二，第二段；樣張 `_design-sample/logsheet-c5.html` 二甲，使用者 2026-11-25 選三組）。
   頂端一句「{餐別}還能吃 N 卡」，下面三組各一個推薦（最剛好、換換口味、開心一下）：右上翻頁 ‹ n/N ›（v2.173，樣張 `help-pick-paging.html`）、
   底下熱量＋蛋白質＋一行理由、「就吃這個」＝整組加進這一餐並回到記一筆。排序、理由、三組不重複、翻頁全在 lib/helpPick.ts，這裡只接線。
   v2.174（樣張 `help-pick-pager2.html` 丙）：箭頭加圓底，翻得動的卡整張可以左右滑（判定在 lib/swipePhysics.pageSwipe）。 */
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { flushSync } from 'react-dom'
import { animate, motion, useDragControls, useMotionValue, useReducedMotion } from 'motion/react'
import { SheetGrabZone } from '@/components/SpringSheet'
import { SETTLE_SPRING } from '@/lib/durations'
import { CLICK_GRACE_MS, clampReleaseVelocity, PAGE_EDGE_PX, PAGE_END_ELASTIC, PAGE_IDLE_MS, pageSwipe } from '@/lib/swipePhysics'
import { comboLabel, GROUP_TITLES, nextPick, NO_CHOICE, pageOf, resolvePicks, turnTo, type Chosen, type Combo, type GroupKey, type HelpPick as Pick } from '@/lib/helpPick'

interface Props {
  /** sheet 的關閉鈕（跟主畫面同一顆）。 */
  close: ReactNode
  mealLabel: string
  /** 今天還能吃的（目標 − 已吃 − 這一餐已經加的），已取整；可以是負的。 */
  room: number
  /** 三組各自排好的候選（沒候選的組是空陣列，那一組不出）。 */
  lists: Record<GroupKey, readonly Pick[]>
  /** 推不出來時整頁只有這一句（紀錄還在讀、讀不到、沒有吃過的整餐、都已經在這一餐）；推得出來是 null。 */
  emptyText: string | null
  onPick: (combo: Combo) => void
  onBack: () => void
}

const GROUPS: readonly GroupKey[] = ['best', 'variety', 'treat']

/**
 * 翻得動的卡（v2.174）：整張左右滑，往左＝下一個、往右＝上一個；只在還有的那一邊露出下一張的邊。
 * 手勢全用 motion 的 drag：drag="x"＋dragDirectionLock（一開始以垂直為主就交給捲動；sheet 下拉只從標題列起手，碰不到這裡）、
 * dragConstraints 釘在 0＋dragElastic（翻得到的那邊 1＝跟手，到頭那邊 1/4）＝放手自己彈回。
 * 起手用 dragControls（dragListener=false）：畫面左緣 20px 內起手不開始拖（iOS 返回手勢）——motion 沒有「要不要開始」的判斷可掛，這是它提供的做法；
 * 也因此 touch-action（pan-y＋pinch-zoom：雙指縮放照留，WCAG 1.4.4）與長按選單（-webkit-touch-callout）要自己寫（motion 只在 dragListener 開著時代寫）。
 * 鎖成橫向之後的那一下 click 吃掉（從「就吃這個」起手拖不算按）；還沒鎖定的小漂移（拇指點按時漂幾 px）照樣是按（review）。
 * 放手速度：motion 只用 pointermove 的歷史，甩了又停住再放手仍是甩的速度——停住超過 PAGE_IDLE_MS 就當 0（pageSwipe 的 idleMs）。
 * 減少動態（motion 的 useReducedMotion）：dragElastic 0，卡片不動、放手過門檻直接換。
 */
function SwipeCard({
  className,
  labelledBy,
  group,
  hasPrev,
  hasNext,
  prevCard,
  nextCard,
  onTurn,
  children,
}: {
  className: string
  labelledBy: string
  group: GroupKey
  hasPrev: boolean
  hasNext: boolean
  /** 拖動時從兩旁跟著滑進來的上一組／下一組（同一套跳過規則算出來的；讀屏與鍵盤看不到）。到頭那一邊是 null。 */
  prevCard: ReactNode
  nextCard: ReactNode
  onTurn: (dir: 'next' | 'prev') => void
  children: ReactNode
}) {
  const x = useMotionValue(0)
  const controls = useDragControls()
  const ref = useRef<HTMLElement>(null)
  /** 這一次起手的畫面 x 與鎖定的軸。 */
  const gesture = useRef<{ startX: number; axis: 'x' | 'y' | null }>({ startX: 0, axis: null })
  const blockClickUntil = useRef(0)
  /** 最後一次真的在拖（onDrag）的時間：放手前停住多久。 */
  const lastMoveAt = useRef(0)
  /* 拖到一半清單變了、這張卡換成不能滑的那種而卸載時，motion 放手仍會用舊 props 呼叫 onDragEnd：卸載後不翻（review） */
  const alive = useRef(true)
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])
  const quick = useReducedMotion() === true
  /* 鎖成橫向到卡片落定之間：兩旁的上一組／下一組露出來、靜止時那條空白的邊收起（樣張乙③）。減少動態不跟手，也就不露 */
  const [dragging, setDragging] = useState(false)
  const nextRef = useRef<HTMLDivElement>(null)
  const prevRef = useRef<HTMLDivElement>(null)
  /** 放手翻頁、整排正在滑到旁邊那張的位置。 */
  const settling = useRef(false)
  /* 滑完才翻，那時要用最新一次畫面的 onTurn（它記著別張卡正在看哪一組）；用放手那一刻的會把滑動途中別張卡翻過的頁寫回去（review） */
  const onTurnRef = useRef(onTurn)
  useLayoutEffect(() => {
    onTurnRef.current = onTurn
  })
  /* 換成新的那組、收起兩旁、再把卡片放回原位：同一個 callback 裡做完——落定那一幀新的那組已經在中間，
     兩旁換成再下一個（收著），不會有一幀是舊的那組被拉回來或空白（review） */
  const finishTurn = (dir: 'next' | 'prev') => {
    flushSync(() => {
      setDragging(false)
      onTurnRef.current(dir)
    })
    x.jump(0)
    /* jump 寫進畫面要等下一幀、React 也不會重寫 transform：同一個 callback 裡直接把位移清掉，
       不然這一幀是新的那組停在拖走的位置、旁邊已經空了（review） */
    if (ref.current) ref.current.style.transform = 'none'
  }
  const treat = group === 'treat'
  return (
    <div className={`help-deck${dragging ? ' is-dragging' : ''}`}>
      {hasPrev && <span className="help-peek is-l" aria-hidden="true" />}
      {hasNext && <span className="help-peek is-r" aria-hidden="true" />}
      {/* 兩旁的上一組／下一組：跟卡片同一個 x 一起移，只在拖動中掛上（靜止時 DOM 裡沒有，讀屏、測試、版面都只看得到這一張） */}
      {dragging && prevCard && (
        <motion.div ref={prevRef} className={`help-ghost is-prev${treat ? ' is-treat' : ''}`} style={{ x }} aria-hidden="true" inert>
          {prevCard}
        </motion.div>
      )}
      {dragging && nextCard && (
        <motion.div ref={nextRef} className={`help-ghost is-next${treat ? ' is-treat' : ''}`} style={{ x }} aria-hidden="true" inert>
          {nextCard}
        </motion.div>
      )}
      <motion.section
        ref={ref}
        className={className}
        aria-labelledby={labelledBy}
        data-group={group}
        style={{ x, touchAction: 'pan-y pinch-zoom', WebkitTouchCallout: 'none' }}
        drag="x"
        dragListener={false}
        dragControls={controls}
        dragDirectionLock
        dragMomentum={false}
        dragConstraints={{ left: 0, right: 0 }}
        dragElastic={quick ? 0 : { left: hasNext ? 1 : PAGE_END_ELASTIC, right: hasPrev ? 1 : PAGE_END_ELASTIC }}
        onPointerDown={(e) => {
          // 第二指不算：不然會蓋掉第一指的起手點與鎖定的軸，第一指放手永遠不翻（review）；翻頁滑出的那 ~0.3 秒不接新的拖
          if (!e.isPrimary || settling.current) return
          gesture.current = { startX: e.clientX, axis: null }
          lastMoveAt.current = performance.now()
          if (e.clientX >= PAGE_EDGE_PX) controls.start(e)
        }}
        onDirectionLock={(axis) => {
          gesture.current.axis = axis
          // 鎖成橫向才算拖：之後的 click 吃掉。motion 3px 就算開始拖，鎖定要超過 10px，小漂移不能吃掉按鈕
          if (axis === 'x') blockClickUntil.current = Infinity
          if (axis === 'x' && !quick) setDragging(true)
          /* 彈回途中又抓住、這次鎖成縱向：motion 停掉了彈簧、縱向鎖又不管 x，卡片會停在半路——自己送回 0（review） */
          if (axis === 'y' && x.get() !== 0) {
            if (quick) x.set(0)
            else animate(x, 0, SETTLE_SPRING)
          }
        }}
        onDrag={() => {
          lastMoveAt.current = performance.now()
        }}
        onDragEnd={(e, info) => {
          if (!alive.current) return
          if (gesture.current.axis === 'x') blockClickUntil.current = Date.now() + CLICK_GRACE_MS
          // 被系統取消（來電、捲動接手、手勢被搶）不是放手：不翻，照彈回（review）
          if (e.type === 'pointercancel') return
          const idleMs = performance.now() - lastMoveAt.current
          const dir = pageSwipe({
            offset: info.offset.x,
            velocity: info.velocity.x,
            idleMs,
            width: ref.current?.offsetWidth ?? 0,
            startX: gesture.current.startX,
            axis: gesture.current.axis,
            hasPrev,
            hasNext,
          })
          // 不翻：兩旁那張留著，等彈回落定（onDragTransitionEnd）才收，彈回途中旁邊不會空一塊
          if (dir === 'stay') return
          /* 翻：先滑完（v2.175，使用者真機「像瞬移」）——接著放手的速度把整排推到旁邊那張停在中間的位置，
             這一下會停掉 motion 自己往 0 彈回的那段；到位後才換內容、歸零，那一幀旁邊那張跟換上來的新內容在同一個位置 */
          const ghost = dir === 'next' ? nextRef.current : prevRef.current
          const card = ref.current
          if (!ghost || !card) return finishTurn(dir)
          settling.current = true
          // 兩者 offsetLeft 不含 transform（同一個 x）：差值就是要推的距離，下一張在右＝負、上一張在左＝正
          animate(x, card.offsetLeft - ghost.offsetLeft, {
            ...SETTLE_SPRING,
            // 停住再放手的速度當 0（同 pageSwipe）：motion 給的還是停住前那一甩的速度（review）
            velocity: idleMs > PAGE_IDLE_MS ? 0 : clampReleaseVelocity(info.velocity.x),
          }).then(() => {
            settling.current = false
            if (alive.current) finishTurn(dir)
          })
        }}
        onDragTransitionEnd={() => {
          /* 翻頁時 motion 自己往 0 的彈回被滑出那段停掉、這裡不會再呼叫（兩旁由 finishTurn 收）；守 settling 只是保險。
             注意：motion 的動畫被停掉時 promise 不會 resolve——之後若在滑出途中停掉 x，要自己把 settling 清掉（review） */
          if (alive.current && !settling.current) setDragging(false)
        }}
        onClickCapture={(e) => {
          // 翻頁滑出途中按箭頭不算（不然換完又被滑完的那一下再翻一次）
          if (Date.now() >= blockClickUntil.current && !settling.current) return
          e.preventDefault()
          e.stopPropagation()
        }}
      >
        {children}
      </motion.section>
    </div>
  )
}

export default function HelpPick({ close, mealLabel, room, lists, emptyText, onPick, onBack }: Props) {
  /* 每組選中的那一組記 key（清單開著時可能重排、變短，記位置會指錯）；每次畫都照現在的清單解析成位置、互不重複 */
  const [chosen, setChosen] = useState<Chosen>(NO_CHOICE)
  const at = resolvePicks(lists, chosen)
  const shownKeys = (except: GroupKey) =>
    new Set(GROUPS.flatMap((g) => (g === except || at[g] === null ? [] : [lists[g][at[g] as number].combo.key])))
  /* 翻一張卡時別張卡正在顯示的一起記下來（turnTo），別張卡正在看的那組才不會被換掉 */
  const turn = (g: GroupKey, key: string) => setChosen(turnTo(lists, at, g, key))

  return (
    <>
      <SheetGrabZone className="libp-head">
        <button className="back-btn" type="button" onClick={onBack}>
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M15 6l-6 6 6 6" />
          </svg>
          {mealLabel}
        </button>
        <span className="sheet-title">幫我想</span>
        {close}
      </SheetGrabZone>
      <div className="food-scroll" key="help-scroll">
        <p className="help-room">
          {room > 0 ? (
            <>
              {mealLabel}還能吃 <b className="num">{room}</b> 卡
            </>
          ) : (
            <>今天已經吃到目標了</>
          )}
        </p>
        {emptyText ? (
          <p className="find-empty">{emptyText}</p>
        ) : (
          GROUPS.map((g) => {
            const i = at[g]
            if (i === null) return null
            const list = lists[g]
            const p = list[i]
            const taken = shownKeys(g)
            const prev = nextPick(list, i, taken, -1)
            const next = nextPick(list, i, taken, 1)
            const page = pageOf(list, i, taken)
            const title = GROUP_TITLES[g]
            const titleId = `help-${g}`
            /* 到頭／到底那顆變淡、按了沒反應：用 aria-disabled 不用 disabled（焦點留在鈕上，不掉回 body） */
            const arrow = (to: number, name: string, d: string) => (
              <button className="help-pg-b" type="button" aria-label={`${name}：${title}`} aria-disabled={to === i || undefined} onClick={to === i ? undefined : () => turn(g, list[to].combo.key)}>
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  <path d={d} />
                </svg>
              </button>
            )
            const className = `help-card${g === 'treat' ? ' is-treat' : ''}`
            /* 拖動時旁邊那張（上一組／下一組）：同一個版面、不能互動（箭頭與「就吃這個」畫成樣子、不是鈕），號碼是它翻過去之後的號碼；
               箭頭也畫（v2.176，使用者真機：滑進來的那張沒箭頭、到位才冒出來很怪），到頭那顆照樣灰 */
            const ghostArrow = (off: boolean, d: string) => (
              <span className="help-pg-b" aria-disabled={off || undefined}>
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  <path d={d} />
                </svg>
              </span>
            )
            const ghost = (to: number, n: number) =>
              to === i ? null : (
                <>
                  <div className="help-h">
                    <span className="help-ghost-title">{title}</span>
                    <span className="help-pg">
                      {ghostArrow(nextPick(list, to, taken, -1) === to, 'M15 6l-6 6 6 6')}
                      <span className="help-pg-n">
                        <b>{n}</b>/{page.total}
                      </span>
                      {ghostArrow(nextPick(list, to, taken, 1) === to, 'M9 6l6 6-6 6')}
                    </span>
                  </div>
                  <p className="help-items">{comboLabel(list[to].combo)}</p>
                  <div className="help-ft">
                    <div className="help-nums">
                      <span>
                        <b className="num">{Math.round(list[to].combo.kcal)}</b> 卡 · 蛋白 <b className="num">{Math.round(list[to].combo.protein)}</b>g
                      </span>
                      <span className={`help-why${list[to].good ? ' good' : ''}`}>{list[to].reason}</span>
                    </div>
                    <span className="help-go">就吃這個</span>
                  </div>
                </>
              )
            const content = (
              <>
                <div className="help-h">
                  <h3 id={titleId}>{title}</h3>
                  {/* 只有自己一個翻得到（或其他都被別張卡顯示著）：不出翻頁。n／N 只算這張卡翻得到的 */}
                  {page.total > 1 && (
                    <div className="help-pg" role="group" aria-label={`${title}，第 ${page.n} 個，共 ${page.total} 個`}>
                      {arrow(prev, '上一個', 'M15 6l-6 6 6 6')}
                      <span className="help-pg-n" aria-hidden="true">
                        <b>{page.n}</b>/{page.total}
                      </span>
                      {arrow(next, '下一個', 'M9 6l6 6-6 6')}
                    </div>
                  )}
                </div>
                {/* 翻頁時讀屏唸新的那一組（焦點留在箭頭上，內容換了不會自己唸） */}
                <p className="help-items" aria-live="polite">
                  {comboLabel(p.combo)}
                </p>
                <div className="help-ft">
                  <div className="help-nums">
                    <span>
                      <b className="num">{Math.round(p.combo.kcal)}</b> 卡 · 蛋白 <b className="num">{Math.round(p.combo.protein)}</b>g
                    </span>
                    <span className={`help-why${p.good ? ' good' : ''}`}>{p.reason}</span>
                  </div>
                  <button className="help-go" type="button" aria-label={`就吃這個：${comboLabel(p.combo)}`} onClick={() => onPick(p.combo)}>
                    就吃這個
                  </button>
                </div>
              </>
            )
            /* 翻得動的卡整張可滑（同一套號碼與跳過規則：翻到的就是箭頭會翻到的那一個）；翻不動的照舊一張靜止的卡 */
            return page.total > 1 ? (
              <SwipeCard
                key={g}
                className={className}
                labelledBy={titleId}
                group={g}
                hasPrev={prev !== i}
                hasNext={next !== i}
                prevCard={ghost(prev, page.n - 1)}
                nextCard={ghost(next, page.n + 1)}
                onTurn={(dir) => turn(g, list[dir === 'next' ? next : prev].combo.key)}
              >
                {content}
              </SwipeCard>
            ) : (
              <section key={g} className={className} aria-labelledby={titleId} data-group={g}>
                {content}
              </section>
            )
          })
        )}
      </div>
    </>
  )
}
