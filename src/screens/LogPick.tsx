/* 記一筆「找東西的列」（v2.195，樣張 `_design-sample/ui-directions-bc.html` B①②）：照上次、常吃、搜尋結果、食品庫頁共用這一種列。
   點一列＝加進這一餐，再點一次＝拿掉（aria-pressed）；左邊一格選取記號，加了＝實心墨白勾（全 sheet 同一種選中樣子）。
   品名＋店家灰字一行、右邊一律熱量（挑料的底寫「挑料」）；列上的數字不轉紅，會不會超只在底部那一行講一次。 */
import { NameRuns } from './NameRuns'
import { kcalText } from '@/lib/formulas'

interface RowProps {
  rowKey: string
  name: string
  hits?: readonly number[]
  /** 品名下面一行小字（整組列的品項、食品庫頁的蛋白質）。 */
  sub?: string
  vendor?: string | null
  /** 只靠叫法對到：「也叫 X」。 */
  aka?: string | null
  kcal: number
  /** 挑料的底、沒有數字（logMeal.pickUnpriced）：熱量那格寫「挑料」不寫 0。 */
  pick?: boolean
  added: boolean
  /** 整組的列（照上次、常吃組合）：點了整組加進來、那一列收掉，不是開關——不給 aria-pressed，讀屏名字結尾「加整組」。 */
  combo?: boolean
  disabled?: boolean
  onToggle: () => void
}

export function PickRow({ rowKey, name, hits, sub, vendor, aka, kcal, pick = false, added, combo = false, disabled = false, onToggle }: RowProps) {
  const k = Math.round(kcal)
  const small = [sub, aka ? `也叫 ${aka}` : ''].filter(Boolean).join(' · ')
  return (
    <li>
      <button
        className="find-row pick-row"
        type="button"
        data-key={rowKey}
        aria-pressed={combo ? undefined : added}
        disabled={disabled}
        aria-label={`${name}${vendor ? `，${vendor}` : ''}${small ? `，${small}` : ''}，${pick ? '挑料' : `${k} 大卡`}${combo ? '，加整組' : ''}`}
        onClick={onToggle}
      >
        <span className="pr-mark" aria-hidden="true" />
        <span className="fr-tx" aria-hidden="true">
          <span className="fr-nm">
            <span className="fr-name">
              <NameRuns name={name} hits={hits} />
            </span>
            {vendor && <span className="fr-vd">{vendor}</span>}
          </span>
          {small && <span className="fr-sub">{small}</span>}
        </span>
        <span className="fr-kc-wrap" aria-hidden="true">
          {pick ? <span className="fr-kc">挑料</span> : <span className="fr-kc num">{kcalText(k)}</span>}
        </span>
      </button>
    </li>
  )
}
