/* 記一筆的「幫我想」頁（spec「記一筆重做：兩個情境」情境二，第二段；樣張 `_design-sample/logsheet-c5.html` 二甲，使用者 2026-11-25 選三組）。
   頂端一句「{餐別}還能吃 N 卡」，下面三組各一個推薦（最剛好、換換口味、開心一下）：右上翻頁 ‹ n/N ›（v2.173，樣張 `help-pick-paging.html`）、
   底下熱量＋蛋白質＋一行理由、「就吃這個」＝整組加進這一餐並回到記一筆。排序、理由、三組不重複、翻頁全在 lib/helpPick.ts，這裡只接線。 */
import { useState, type ReactNode } from 'react'
import { SheetGrabZone } from '@/components/SpringSheet'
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
            return (
              <section key={g} className={`help-card${g === 'treat' ? ' is-treat' : ''}`} aria-labelledby={titleId} data-group={g}>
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
              </section>
            )
          })
        )}
      </div>
    </>
  )
}
