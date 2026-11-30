/* 記一筆的「幫我想」頁（spec「記一筆重做：兩個情境」情境二，第二段；樣張 `_design-sample/logsheet-c5.html` 二甲，使用者 2026-11-25 選三組）。
   頂端一句「{餐別}還能吃 N 卡」，下面三組各一個推薦（最剛好、換換口味、開心一下）：右上「換一組」、底下熱量＋蛋白質＋一行理由、
   「就吃這個」＝整組加進這一餐並回到記一筆。排序、理由、三組不重複全在 lib/helpPick.ts，這裡只接線。 */
import { useState, type ReactNode } from 'react'
import { SheetGrabZone } from '@/components/SpringSheet'
import { comboLabel, GROUP_TITLES, nextPick, NO_CHOICE, resolvePicks, type Chosen, type Combo, type GroupKey, type HelpPick as Pick } from '@/lib/helpPick'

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
            const next = nextPick(list, i, shownKeys(g))
            const titleId = `help-${g}`
            return (
              <section key={g} className={`help-card${g === 'treat' ? ' is-treat' : ''}`} aria-labelledby={titleId} data-group={g}>
                <div className="help-h">
                  <h3 id={titleId}>{GROUP_TITLES[g]}</h3>
                  {/* 只有自己一個（或其他都被別組顯示著）時換不了：不出這顆鈕，免得按了沒反應 */}
                  {next !== i && (
                    <button className="help-next" type="button" aria-label={`換一組：${GROUP_TITLES[g]}`} onClick={() => setChosen({ ...chosen, [g]: list[next].combo.key })}>
                      換一組
                    </button>
                  )}
                </div>
                {/* 換一組時讀屏唸新的那一組（焦點留在「換一組」上，內容換了不會自己唸） */}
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
