/* 份量微調（spec「份量微調」，樣張 _design-sample/portion-mods.html B，使用者 2026-11-23 選）：
   列下面一行主色字寫「現在的狀態」（沒調過也寫：大杯・無糖／正常飯量），點了在下面展開控件；
   展開後最下面一行算式。今日頁就地編輯用這一份；記一筆「這一餐」的列 2026-11-30 起改用 ModTokens（一句話）。
   挑料（v2.191）：料格與調味是 PickGrid，跟記一筆的 ModTokens 同一份；改了照食品庫現在的底重算（舊滷味從 0 挑起）。
   自己加的組（段 3b）接在內建的後面，一律膠囊；這裡不出「＋」（加選項只在記一筆當場加、與食品庫的卡上）。
   狀態（按了哪些、開著沒）留在呼叫端；這裡只畫、只回報。 */
import { useId } from 'react'
import PickGrid from '@/components/PickGrid'
import SegmentedControl from '@/components/SegmentedControl'
import { addBlocked, calcLineOf, customCode, groupsFor, isPickBase, oneGroupCells, optionsOf, pickInCustom, summaryOf, toggleMod, type Macros, type ModTarget } from '@/lib/portionMods'

interface PortionModsProps {
  target: ModTarget
  /** 食品庫那一筆的單份基準值 */
  base: Macros
  mods: readonly string[]
  open: boolean
  onToggleOpen: () => void
  onChange: (mods: string[]) => void
  /** 預設帶的是「這樣食物上一筆按的」 */
  fromLast?: boolean
  disabled?: boolean
  /** 展開後算式上面的一句說明（今日頁：用食品庫現在的數字重算） */
  note?: string
  /** 料格至少留一樣（今日頁：那一筆點開時就有料，料全拿掉沒有數字可回，PickGrid keepOne） */
  keepOnePick?: boolean
  /** 不出算式：要記的不是這個算式的結果時（記一筆從建議段勾、還沒改的那一列記的是來源快照），由 note 說明 */
  hideCalc?: boolean
}

/** 單選組的「沒按」那一格：用一個不在代碼表裡的 key，SegmentedControl 才有東西可以按下。 */
const NONE = 'none'

const SINGLE_DEFAULT: Record<string, string> = { cup: '大杯', sweet: '無糖', rice: '正常', noodle: '正常', skin: '帶皮' }
const GROUP_LABEL: Record<string, string> = { cup: '杯型', sweet: '甜度', top: '加配料', rice: '飯量', noodle: '麵量', main: '加主菜', skin: '雞皮', pick: '料' }
/** 甜度六格放得下：選項字縮成一個字（「微糖」→「微」）。 */
const short = (group: string, label: string) => (group === 'sweet' ? label.replace('糖', '') : label)

/* 店家不在這裡（v2.162 起）：通用食物的店家跟著勾的那一列記（「紅萱波波 · 麻古」，spec「記店家改版」），不再另外問。 */
export default function PortionMods({ target, base, mods, open, onToggleOpen, onChange, fromLast, disabled, note, hideCalc, keepOnePick }: PortionModsProps) {
  const panelId = useId()
  const groups = groupsFor(target)
  /** 自己加的組（段 3b）：一律用膠囊（選項數不定，分段鈕放不下 12 格）；選一個的第一格是現在的樣子 */
  const own = target.custom?.groups ?? []
  if (!groups.length && !own.length) return null
  const summary = summaryOf(mods, target)
  const calc = hideCalc ? null : calcLineOf(base, mods, target)
  return (
    <div className="pmods">
      <button
        className="pmods-sum"
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        aria-label={`${target.name}，份量微調：${summary}${fromLast ? '，照上次' : ''}`}
        disabled={disabled}
        onClick={onToggleOpen}
      >
        <span>{summary}</span>
        {fromLast && <span className="pmods-last">· 照上次</span>}
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M9 6l6 6-6 6" />
        </svg>
      </button>
      {open && (
        <div className="pmods-panel" id={panelId}>
          {groups.map((g) => {
            // 調味在料格裡（PickGrid 最下面那一排）
            if (g === 'oil') return null
            if (g === 'pick') {
              return (
                <div key={g} className="pmods-grp">
                  <PickGrid target={target} mods={mods} pickBase={isPickBase(target, base.kcal)} keepOne={keepOnePick} disabled={!!disabled} onMods={onChange} />
                </div>
              )
            }
            const opts = optionsOf(g)
            // 可複選的組（配料、加主菜）用膠囊；其餘單選用分段鈕
            if (g === 'top' || g === 'main') {
              return (
                <div key={g} className="pmods-grp">
                  <p className="pmods-lbl" aria-hidden="true">{GROUP_LABEL[g]}</p>
                  <div className="pmods-chips" role="group" aria-label={`${GROUP_LABEL[g]}，${target.name}`}>
                    {opts.map((o) => (
                      <button
                        key={o.code}
                        className="pmods-chip"
                        type="button"
                        aria-pressed={mods.includes(o.code)}
                        disabled={disabled || addBlocked(mods, o.code, target)}
                        onClick={() => onChange(toggleMod(mods, o.code, target))}
                      >
                        {o.label}
                      </button>
                    ))}
                  </div>
                </div>
              )
            }
            const picked = opts.find((o) => mods.includes(o.code))?.code ?? NONE
            const items = [{ key: NONE, label: SINGLE_DEFAULT[g] }, ...opts.map((o) => ({ key: o.code, label: short(g, o.label), disabled: addBlocked(mods, o.code, target) }))]
            return (
              <div key={g} className="pmods-grp">
                <p className="pmods-lbl" aria-hidden="true">{GROUP_LABEL[g]}</p>
                <SegmentedControl
                  label={`${GROUP_LABEL[g]}，${target.name}`}
                  items={items}
                  value={picked}
                  onPick={(k) => {
                    if (disabled || k === picked) return
                    onChange(k === NONE ? mods.filter((c) => !opts.some((o) => o.code === c)) : toggleMod(mods, k, target))
                  }}
                />
              </div>
            )
          })}
          {own.map((g) => (
            <div key={`x${g.id}`} className="pmods-grp">
              <p className="pmods-lbl" aria-hidden="true">{g.name}</p>
              <div className="pmods-chips" role="group" aria-label={`${g.name}，${target.name}`}>
                {g.choose === 'one'
                  ? oneGroupCells(g).map((c) => {
                      const on = c.code === null ? !g.options.some((o) => mods.includes(customCode(o.id))) : mods.includes(c.code)
                      return (
                        <button
                          key={c.code ?? 'none'}
                          className="pmods-chip"
                          type="button"
                          aria-pressed={on}
                          disabled={disabled || addBlocked(mods, c.code, target)}
                          onClick={() => !on && onChange(pickInCustom(mods, g.id, c.code, target))}
                        >
                          {c.label}
                        </button>
                      )
                    })
                  : g.options.map((o) => (
                      <button
                        key={o.id}
                        className="pmods-chip"
                        type="button"
                        aria-pressed={mods.includes(customCode(o.id))}
                        disabled={disabled || addBlocked(mods, customCode(o.id), target)}
                        onClick={() => onChange(toggleMod(mods, customCode(o.id), target))}
                      >
                        {o.label}
                      </button>
                    ))}
              </div>
            </div>
          ))}
          {note && <p className="pmods-calc">{note}</p>}
          {calc && <p className="pmods-calc">{calc}</p>}
        </div>
      )}
    </div>
  )
}
