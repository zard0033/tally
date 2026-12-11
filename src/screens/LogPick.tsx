/* 記一筆「先選好一個」（spec「記一筆：先選好一個」，樣張 log-find-v3 A）：頂端卡放選好的那一樣（或整組），下面的列點了換上卡。
   列不是開關：選中的那一樣已經在卡上，清單裡只剩「換成這個」；已經在這一餐的寫「已加」、不能點（改份數、拿掉在上面已加那幾列）。 */
import type { ReactNode } from 'react'
import { NameRuns } from './FindRow'

interface CardProps {
  /** 一行理由：粗體那段（最可能／你選的／照上次晚餐）＋後面那段。 */
  why: string
  whyRest?: string | null
  name: string
  hits?: readonly number[]
  vendor?: string | null
  /** 只靠叫法對到：「也叫 X」。 */
  aka?: string | null
  kcal: number
  /** 跟照上次（或預設）差多少卡；0 不標。 */
  delta?: number
  over?: boolean
  /** 微調那一句（ModTokens）；整組不給。 */
  children?: ReactNode
}

export function PickCard({ why, whyRest, name, hits, vendor, aka, kcal, delta = 0, over = false, children }: CardProps) {
  const k = Math.round(kcal)
  const d = Math.round(delta)
  return (
    <section
      className="pick-card"
      tabIndex={-1}
      aria-label={`${why}${whyRest ? `，${whyRest}` : ''}：${name}${vendor ? `，${vendor}` : ''}，${k} 大卡${d !== 0 ? `，比平常${d > 0 ? '多' : '少'} ${Math.abs(d)} 卡` : ''}${over ? '，會超過' : ''}`}
    >
      <p className="pc-why" aria-hidden="true">
        <b>{why}</b>
        {whyRest && ` · ${whyRest}`}
      </p>
      <div className="pc-main" aria-hidden="true">
        <span className="pc-nm">
          <span className="fr-nm">
            <NameRuns name={name} hits={hits} />
          </span>
          {vendor && <span className="fr-vd">{vendor}</span>}
          {aka && <span className="pc-aka">也叫 {aka}</span>}
        </span>
        <span className={over ? 'pc-kc num over' : 'pc-kc num'}>
          {d !== 0 && <span className="pc-d">{d > 0 ? `+${d}` : `−${-d}`}</span>}
          <b>{k}</b>
          <small>大卡</small>
        </span>
      </div>
      {children}
    </section>
  )
}

interface RowProps {
  rowKey: string
  name: string
  hits?: readonly number[]
  /** 名字前的小標（「整組」）。 */
  lead?: string
  sub?: string
  /** 給了就放店家、不放熱量（同名兩家以上）。 */
  vendor?: string | null
  aka?: string | null
  kcal: number
  /** 挑料的底、沒有數字（logMeal.pickUnpriced）：熱量那格寫「挑料」不寫 0。 */
  pick?: boolean
  over?: boolean
  added: boolean
  disabled?: boolean
  onPick: () => void
}

export function PickRow({ rowKey, name, hits, lead, sub, vendor, aka, kcal, pick = false, over = false, added, disabled = false, onPick }: RowProps) {
  const k = Math.round(kcal)
  const small = [sub, aka ? `也叫 ${aka}` : ''].filter(Boolean).join(' · ')
  return (
    <li>
      <button
        className="find-row pick-row"
        type="button"
        data-key={rowKey}
        disabled={added || disabled}
        aria-label={`${lead ? `${lead}，` : ''}${name}${vendor ? `，${vendor}` : ''}${small ? `，${small}` : ''}，${added ? '已加' : `${pick ? '挑料' : `${k} 大卡`}${over ? '，會超過' : ''}，選這個`}`}
        onClick={onPick}
      >
        <span className="pr-radio" aria-hidden="true" />
        <span className="fr-tx" aria-hidden="true">
          <span className="fr-nm">
            {lead && <span className="fr-lead">{lead}</span>}
            <span className="fr-name">
              <NameRuns name={name} hits={hits} />
            </span>
          </span>
          {small && <span className="fr-sub">{small}</span>}
        </span>
        <span className="fr-kc-wrap" aria-hidden="true">
          {added ? <span className="pr-added">已加</span> : vendor ? <span className={over ? 'fr-kc over' : 'fr-kc'}>{vendor}</span> : pick ? <span className="fr-kc">挑料</span> : <span className={over ? 'fr-kc num over' : 'fr-kc num'}>{k}</span>}
        </span>
      </button>
    </li>
  )
}
