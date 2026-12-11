/* 記一筆「這一餐」展開後的一句話（樣張 `_design-sample/ai-row.html` 乙，使用者 2026-11-30 選；嫌原本點開 9 塊太雜）：
   每一組微調一顆可點的字（大杯　全糖　＋配料），最後一顆「N 份」；點一顆在句子下面出那一組的一排選項，一次只開一排，
   再點同一顆收起。單選的組選了就收起、焦點回那顆字；可複選的（配料、加主菜）留著讓你再點。份數那顆打開是原本的步進器。
   AI 的列：現在選的跟 AI 假設的一樣的那顆字帶小太陽點（「AI 估計」，圖例在呼叫端的底部那一行）。
   挑料（v2.191）：一顆「料 N 樣」，打開是料格（PickGrid，跟今日頁的 PortionMods 同一份），可複選、不收；
   空的底還沒挑料時一掛上就打開料格（spec：加進來直接打開料格），但不搶焦點（頂端卡跟著打字換，焦點要留在框裡）。
   今日頁就地編輯照舊用 PortionMods，不用這個。狀態（選了什麼）留在呼叫端；這裡只記哪一排開著。 */
import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import PickGrid from '@/components/PickGrid'
import QtyPicker from '@/components/QtyPicker'
import { qtyChoices } from '@/lib/quantity'
import { aiMarked, GROUP_DEFAULT, GROUP_LABEL, modTokens, optionsOf, pickInGroup, picksOf, toggleMod, type ModTarget } from '@/lib/portionMods'

interface ModTokensProps {
  /** 那一列的 id：選項那一排的 id 用它組（aria-controls）。 */
  rowId: string
  target: ModTarget
  /** 挑料的空的底（品名出挑料、食品庫那一筆 0 卡）：料格出調味那一排；還沒挑料時料格一開始就打開。 */
  pickBase?: boolean
  mods: readonly string[]
  /** 出不出微調的字（AI 的列要有反推基準、食品庫的列要有適用的組）；不出時只剩份數那顆。 */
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
}

const QTY = 'qty'
const PICK = 'pick'

export default function ModTokens(p: ModTokensProps) {
  const tokens = p.showMods ? modTokens(p.mods, p.target) : []
  const [open, setOpen] = useState<string | null>(() => (p.pickBase && tokens.some((t) => t.group === PICK) && picksOf(p.mods).length === 0 ? PICK : null))
  /** 上一次的 open：一掛上就打開的那一排不搶焦點，只有點字換了一排才把焦點送進去（StrictMode 重跑 effect 也一樣） */
  const prevOpen = useRef(open)
  const tokRefs = useRef<Record<string, HTMLButtonElement | null>>({})
  const panelRef = useRef<HTMLDivElement | null>(null)
  const { unit } = qtyChoices(p.target.name)
  const panelId = (key: string) => `mt-${p.rowId}-${key}`

  /* 打開一排時焦點移到那一排：選中的那格（沒有就第一格）；份數那排也是膠囊，不落在數字框（會跳鍵盤）。
     不然鍵盤與讀屏要一路 tab 過句子剩下的字才到得了選項。料格跳第一格料（選中的是最下面的調味） */
  useEffect(() => {
    const was = prevOpen.current
    prevOpen.current = open
    if (open === null || open === was) return
    const panel = panelRef.current
    const target = open === PICK ? panel?.querySelector('.pk-add:not(:disabled)') : (panel?.querySelector('[aria-pressed="true"]') ?? panel?.querySelector('button'))
    if (target instanceof HTMLElement) target.focus({ preventScroll: true })
  }, [open])

  /** 那一排裡的框還有焦點就先讓它失焦：iOS 點別的鈕焦點不會跟著走，框直接被拆掉就收不到 blur，份數打到一半不會正規化。 */
  function blurInside() {
    const a = document.activeElement
    if (a instanceof HTMLElement && panelRef.current?.contains(a)) a.blur()
  }
  function openTo(key: string | null) {
    blurInside()
    setOpen(key)
  }
  /** 收起那一排、焦點回那顆字（選項那一排不見了，焦點不能掉到 body）。 */
  function close(key: string) {
    openTo(null)
    tokRefs.current[key]?.focus({ preventScroll: true })
  }
  /** Esc 只收起這一排：不讓它一路傳到 sheet 把整個記一筆關掉（同修正框，v2.164）。字本身、那一排裡都一樣 */
  function onEsc(e: KeyboardEvent, key: string) {
    if (e.key !== 'Escape' || open !== key) return
    e.preventDefault()
    e.stopPropagation()
    close(key)
  }

  function tok(key: string, label: string, aria: string, opts: { ghost?: boolean; dot?: boolean; disabled: boolean }) {
    const isOpen = open === key
    return (
      <button
        key={key}
        ref={(el) => {
          tokRefs.current[key] = el
        }}
        className={`mt-tok${opts.ghost ? ' is-ghost' : ''}${isOpen ? ' is-open' : ''}`}
        type="button"
        aria-expanded={isOpen}
        aria-controls={isOpen ? panelId(key) : undefined}
        aria-label={aria}
        data-group={key}
        disabled={opts.disabled}
        onClick={() => openTo(isOpen ? null : key)}
        onKeyDown={(e) => onEsc(e, key)}
      >
        <span className="mt-pill">
          {opts.dot && <span className="mt-dot" aria-hidden="true" />}
          {label}
        </span>
      </button>
    )
  }

  const openTok = tokens.find((t) => t.group === open && t.group !== PICK)
  return (
    <>
      <div className="mt-sent">
        {tokens.map((t) => {
          const dot = p.aiMods !== null && aiMarked(t, p.mods, p.aiMods)
          // 還沒選的「＋配料」：讀屏名稱要含看得到的字（WCAG label-in-name）
          const aria = t.ghost ? `${t.label}，沒加` : `${GROUP_LABEL[t.group]}：${t.label}${dot ? '，AI 估計' : ''}`
          return tok(t.group, t.label, aria, { ghost: t.ghost, dot, disabled: p.disabled })
        })}
        {/* 份數那顆跟步進器同一個停用條件（寫入中、已存好食品庫）：修正中照樣能改份數 */}
        {tok(QTY, `${p.qty} ${unit}`, `份量：${p.qty} ${unit}`, { disabled: p.qtyDisabled })}
      </div>
      {openTok && (
        <div className="mt-opts" ref={panelRef} id={panelId(openTok.group)} role="group" aria-label={GROUP_LABEL[openTok.group]} onKeyDown={(e) => onEsc(e, openTok.group)}>
          {openTok.group === 'top' || openTok.group === 'main'
            ? optionsOf(openTok.group).map((o) => (
                <button
                  key={o.code}
                  className="mt-opt"
                  type="button"
                  aria-pressed={p.mods.includes(o.code)}
                  disabled={p.disabled}
                  onClick={() => p.onMods(toggleMod(p.mods, o.code, p.target))}
                >
                  <span className="mt-pill">{o.label}</span>
                </button>
              ))
            : [{ code: null, label: GROUP_DEFAULT[openTok.group]! }, ...optionsOf(openTok.group)].map((o) => {
                const on = o.code === null ? openTok.codes.length === 0 : openTok.codes.includes(o.code)
                return (
                  <button
                    key={o.code ?? 'none'}
                    className="mt-opt"
                    type="button"
                    aria-pressed={on}
                    disabled={p.disabled}
                    onClick={() => {
                      if (!on) p.onMods(pickInGroup(p.mods, openTok.group, o.code, p.target))
                      close(openTok.group)
                    }}
                  >
                    <span className="mt-pill">{o.label}</span>
                  </button>
                )
              })}
        </div>
      )}
      {open === PICK && tokens.some((t) => t.group === PICK) && (
        <div className="mt-pick" ref={panelRef} id={panelId(PICK)} role="group" aria-label={GROUP_LABEL.pick} onKeyDown={(e) => onEsc(e, PICK)}>
          <PickGrid target={p.target} mods={p.mods} pickBase={!!p.pickBase} disabled={p.disabled} onMods={p.onMods} />
        </div>
      )}
      {open === QTY && (
        <div className="mt-opts" ref={panelRef} id={panelId(QTY)} role="group" aria-label="份量" onKeyDown={(e) => onEsc(e, QTY)}>
          <QtyPicker
            qty={p.qty}
            draft={p.qtyDraft}
            food={p.target.name}
            name={p.name}
            disabled={p.qtyDisabled}
            onSet={(n) => !p.qtyDisabled && p.onQtySet(n)}
            onInput={(raw) => !p.qtyDisabled && p.onQtyInput(raw)}
            onBlur={(raw) => !p.qtyDisabled && p.onQtyBlur(raw)}
            onPicked={() => close(QTY)}
          />
        </div>
      )}
    </>
  )
}
