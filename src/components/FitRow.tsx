/* 吃了剛不剛好的一列（吃什麼的列、一家店「挑」的列共用；段 3a 從 DecideMeal 抽出來）：品名、吃過幾次、
   「蛋白 N g 夠／差 N g」「吃完剩 N 卡／超 N 卡」、熱量、＋。點了＝選這一組。挑料的底（0 卡的滷味，沒有紀錄的快照）熱量寫「挑料」、不寫剩幾卡與蛋白。 */
import type { DecideRow } from '@/lib/decideMeal'
import { comboLabel } from '@/lib/helpPick'
import { pickUnpriced } from '@/lib/logMeal'

const PLUS = (
  <span className="fr-add" aria-hidden="true">
    <svg viewBox="0 0 24 24">
      <path d="M12 7v10M7 12h10" />
    </svg>
  </span>
)

export default function FitRow({ row: x, onPick }: { row: DecideRow; onPick: () => void }) {
  const c = x.combo
  const label = comboLabel(c)
  const kc = Math.round(c.kcal)
  const p = Math.round(c.protein)
  const pick = c.rows.some(pickUnpriced)
  return (
    <button
      className="dm-row"
      type="button"
      aria-label={pick ? `${label}，挑料，選這個` : `${label}，${kc} 卡，${x.over > 0 ? `超 ${x.over} 卡` : `吃完剩 ${x.rem} 卡`}，蛋白質 ${p} 克，選這個`}
      onClick={onPick}
    >
      <span className="dm-tx">
        <span className="dm-nm">{label}</span>
        {/* 沒吃過的（count 0）不寫：分段標題已經說了 */}
        {c.count > 0 && (
          <span className="dm-vd">
            吃過 {c.count} 次 · {x.daysAgo} 天前
          </span>
        )}
        {!pick && (
          <span className="dm-ln">
            {x.short === 0 ? <span className="ok">蛋白 {p} g 夠</span> : <span>蛋白 {p} g，差 {x.short} g</span>}
            {x.over > 0 ? (
              <span className="ov">超 {x.over} 卡</span>
            ) : (
              <span>
                吃完剩 <b>{x.rem}</b> 卡
              </span>
            )}
          </span>
        )}
      </span>
      <span className="dm-kc">{pick ? '挑料' : <><b>{kc}</b>卡</>}</span>
      {PLUS}
    </button>
  )
}
