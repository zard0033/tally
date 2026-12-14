/* 記一筆選項小 sheet 的內容（v2.195，樣張 `_design-sample/ui-directions-bc.html` B③／B④）：杯型、甜度、配料、份數…每一組一行標籤、
   選項全部攤開，同一種長相（1px 墨框小方塊、選中＝實心墨白字小勾）。單選的組點了就換、不收起；可複選的（配料、加主菜）標「可以選好幾個」。
   挑料是料格（PickGrid，跟今日頁的 PortionMods 同一份）。自己加的組接在內建的後面；給了 onAddOption 那一組最後一格是加號（在這一組多一個）。
   AI 的列：AI 假設的那一格帶小太陽點，上面一行圖例「AI 估計」。狀態（選了什麼）留在呼叫端；這裡只畫、只回報。
   「加選項」（加一整組）不在這裡，在小 sheet 右上的 ⋯。今日頁就地編輯照舊用 PortionMods。 */
import PickGrid from '@/components/PickGrid'
import QtyPicker from '@/components/QtyPicker'
import { qtyChoices } from '@/lib/quantity'
import { MAX_OPTIONS } from '@/lib/customMods'
import { addBlocked, customCode, GROUP_DEFAULT, GROUP_LABEL, groupsFor, modsFull, oneGroupCells, optionsOf, pickInCustom, pickInGroup, toggleMod, type ModTarget } from '@/lib/portionMods'

interface ModOptionsProps {
  target: ModTarget
  /** 挑料的空的底（品名出挑料、食品庫那一筆 0 卡）：料格出調味那一排。 */
  pickBase?: boolean
  mods: readonly string[]
  /** 出不出微調的組（AI 的列要有反推基準、食品庫的列要有適用的組）；不出時只剩份數。 */
  showMods: boolean
  /** AI 假設的條件：給了才標小太陽點（食品庫與只記熱量的列是 null）。 */
  aiMods: readonly string[] | null
  qty: number
  qtyDraft: string
  /** 品名：份數步進器的讀屏名稱要帶。 */
  name: string
  disabled: boolean
  qtyDisabled: boolean
  onMods: (mods: string[]) => void
  onQtySet: (qty: number) => void
  onQtyInput: (raw: string) => void
  onQtyBlur: (raw: string) => void
  /** 自己加的組最後一格：在那組多一個。 */
  onAddOption?: (groupId: number) => void
  /** 料格最後一格：補一樣料進共用的料單。 */
  onAddPick?: () => void
}

const Plus = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <path d="M12 6v12M6 12h12" />
  </svg>
)

export default function ModOptions(p: ModOptionsProps) {
  const groups = p.showMods ? groupsFor(p.target).filter((g) => g !== 'oil') : []
  const own = p.showMods ? (p.target.custom?.groups ?? []) : []
  /** 12 個代碼滿了：組內加一個停用（選了也存不進去） */
  const full = modsFull(p.mods, p.target)
  const { unit } = qtyChoices(p.target.name)
  /** 這一格是不是 AI 假設的：單選組沒有代碼＝AI 假設的是「沒調」那一格 */
  const aiOn = (codes: readonly string[], code: string | null) => p.aiMods !== null && (code === null ? !p.aiMods.some((c) => codes.includes(c)) : p.aiMods.includes(code))
  const hasDot = p.aiMods !== null && groups.length > 0

  const opt = (key: string, label: string, on: boolean, disabled: boolean, onClick: () => void, dot = false) => (
    // 讀屏名稱直接寫在鈕上：用藏起來的 span 補「，AI 估計」時，WebKit 會在中間多算一個空白
    <button key={key} className="os-opt" type="button" aria-pressed={on} aria-label={dot ? `${label}，AI 估計` : undefined} disabled={disabled} onClick={onClick}>
      {dot && <span className="mt-dot" aria-hidden="true" />}
      {label}
    </button>
  )

  return (
    <div className="os-groups">
      {hasDot && (
        <p className="os-legend">
          <span className="mt-dot" aria-hidden="true" />
          AI 估計
        </p>
      )}
      {groups.map((g) => {
        if (g === 'pick') {
          return (
            <div key={g} className="os-grp" role="group" aria-label={GROUP_LABEL.pick}>
              <p className="os-lb" aria-hidden="true">{GROUP_LABEL.pick}</p>
              <PickGrid target={p.target} mods={p.mods} pickBase={!!p.pickBase} disabled={p.disabled} onMods={p.onMods} onAdd={p.onAddPick} />
            </div>
          )
        }
        const opts = optionsOf(g)
        const codes = opts.map((o) => o.code)
        const many = g === 'top' || g === 'main'
        const cells = many ? opts : [{ code: null as string | null, label: GROUP_DEFAULT[g]! }, ...opts]
        return (
          <div key={g} className="os-grp" role="group" aria-label={GROUP_LABEL[g]}>
            <p className="os-lb" aria-hidden="true">
              {GROUP_LABEL[g]}
              {many && <span className="os-lb-note"> · 可以選好幾個</span>}
            </p>
            <div className="os-opts">
              {cells.map((c) => {
                const on = c.code === null ? !p.mods.some((m) => codes.includes(m)) : p.mods.includes(c.code)
                const click = () => {
                  if (many && c.code) p.onMods(toggleMod(p.mods, c.code, p.target))
                  else if (!on) p.onMods(pickInGroup(p.mods, g, c.code, p.target))
                }
                return opt(c.code ?? 'none', c.label, on, p.disabled || addBlocked(p.mods, c.code, p.target), click, aiOn(codes, c.code))
              })}
            </div>
          </div>
        )
      })}
      {own.map((g) => {
        const optCodes = g.options.map((o) => customCode(o.id))
        return (
          <div key={`x${g.id}`} className="os-grp" role="group" aria-label={g.name}>
            <p className="os-lb" aria-hidden="true">
              {g.name}
              {g.choose !== 'one' && <span className="os-lb-note"> · 可以選好幾個</span>}
            </p>
            <div className="os-opts">
              {g.choose === 'one'
                ? oneGroupCells(g).map((c) => {
                    const on = c.code === null ? !p.mods.some((m) => optCodes.includes(m)) : p.mods.includes(c.code)
                    return opt(c.code ?? 'none', c.label, on, p.disabled || addBlocked(p.mods, c.code, p.target), () => !on && p.onMods(pickInCustom(p.mods, g.id, c.code, p.target)))
                  })
                : g.options.map((o) => {
                    const code = customCode(o.id)
                    return opt(code, o.label, p.mods.includes(code), p.disabled || addBlocked(p.mods, code, p.target), () => p.onMods(toggleMod(p.mods, code, p.target)))
                  })}
              {p.onAddOption && (
                <button
                  className="os-opt os-add"
                  type="button"
                  aria-label={`在${g.name}裡加一個`}
                  disabled={p.disabled || full || g.options.length >= MAX_OPTIONS}
                  onClick={() => p.onAddOption?.(g.id)}
                >
                  <Plus />
                </button>
              )}
            </div>
          </div>
        )
      })}
      <div className="os-grp">
        <p className="os-lb" aria-hidden="true">{unit}數</p>
        <QtyPicker
          qty={p.qty}
          draft={p.qtyDraft}
          food={p.target.name}
          name={p.name}
          disabled={p.qtyDisabled}
          onSet={(n) => !p.qtyDisabled && p.onQtySet(n)}
          onInput={(raw) => !p.qtyDisabled && p.onQtyInput(raw)}
          onBlur={(raw) => !p.qtyDisabled && p.onQtyBlur(raw)}
        />
      </div>
    </div>
  )
}
