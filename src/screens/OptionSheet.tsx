/* 記一筆的選項小 sheet（v2.195，樣張 `_design-sample/ui-directions-bc.html` B③／B④）：點這一餐的一張貼紙打開。
   頂上品名＋店家、熱量靠右、⋯；中間每一組一行標籤、選項全部攤開（ModOptions）；底下照樣有那一行答案（記下後還能吃／會超）＋「好了」。
   ⋯ 收著不常用的：加選項（食品庫的列）、一份幾卡、AI 的假設、不對？跟 AI 說（AI 的列）、拿掉。
   疊在記一筆上面、下面那層 inert（呼叫端），Esc 只收這一層、焦點回那張貼紙；動效只動 transform／opacity，減少動態時不動（CSS）。 */
import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import ModOptions from '@/components/ModOptions'
import type { Food } from '@/lib/api'
import { canFix, draftName, fixTag, fixTextOk, isManualDraft, modTargetOf } from '@/lib/estimate'
import { kcalText, num } from '@/lib/formulas'
import { itemTotals, needsPick, skippedNote, type DraftItem, type LibItem } from '@/lib/logMeal'
import type { MealKey } from '@/lib/meals'
import { hasMods, hasUnknownMods, isPickBase, modsFull } from '@/lib/portionMods'
import type { AddModKind, FixState } from './logSheetTypes'

interface Props {
  item: LibItem | DraftItem
  meal: MealKey
  foodOf: (id: number) => Food | undefined
  locked: boolean
  fix: FixState | undefined
  /** 有一列正在修正：其他列的修正停用（一次只修一列）。 */
  fixBusy: boolean
  /** 底下那一行答案（記下後還能吃／會超）；還有在估的時候是 null（數字還算不準，不寫）。 */
  answer: ReactNode
  /** 那一行給讀屏的說法（畫面那行是 aria-hidden）。 */
  answerLabel: string
  /** 加完選項回來那一行（「大小」存好了…）。 */
  note: string | null
  onClose: () => void
  onQtySet: (qty: number) => void
  onQtyInput: (raw: string) => void
  onQtyBlur: (raw: string) => void
  onMods: (mods: string[]) => void
  /** AI 的列改條件（第三段）：從反推的基準重算，不叫 AI。 */
  onDraftMods: (mods: string[]) => void
  onKcalInput: (raw: string) => void
  onKcalBlur: () => void
  onFixToggle: () => void
  onFixText: (v: string) => void
  onFixSubmit: () => void
  onRemove: () => void
  /** 食品庫的列：加選項（換頁到 AddModGroup）；沒給＝選項表讀不到，不出。 */
  onAddMod?: (f: Food, kind: AddModKind) => void
}

const Dots = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <path d="M6 12h.01M12 12h.01M18 12h.01" />
  </svg>
)

export default function OptionSheet(p: Props) {
  const titleId = useId()
  const moreId = useId()
  const [more, setMore] = useState(false)
  const sheetRef = useRef<HTMLDivElement | null>(null)
  const moreBtnRef = useRef<HTMLButtonElement | null>(null)
  const composingRef = useRef(false)
  const it = p.item
  const f = it.kind === 'lib' ? p.foodOf(it.foodId) : undefined
  const d = it.kind === 'draft' ? it.draft : null
  const manual = d ? isManualDraft(d) : false
  const made = it.kind === 'draft' && it.saved !== null
  const fixing = p.fix?.status === 'busy'
  const name = it.kind === 'lib' ? (it.name ?? f?.name ?? '') : draftName(d!, p.meal)
  const vendor = it.kind === 'lib' ? (it.vendor ?? f?.vendor ?? null) : it.vendor
  const t = itemTotals(it, p.foodOf)
  const pick = it.kind === 'lib' && !!f && needsPick(f, it.mods)
  /* 份數不是 1 不給修正：修正提示詞是照「一句話估一份」測的，句子講「兩杯」時可能把數字再乘一次（改回 1 份就出來） */
  const fixable = !!d && canFix(d) && !made && it.qty === 1

  /* 打開時焦點進來：選中的第一格（沒有就第一顆鈕），鍵盤與讀屏不用從頭 tab */
  useEffect(() => {
    const root = sheetRef.current
    const target = root?.querySelector<HTMLElement>('.os-body [aria-pressed="true"]:not(:disabled)') ?? root?.querySelector<HTMLElement>('.os-body button:not(:disabled)') ?? root
    target?.focus({ preventScroll: true })
  }, [])

  /* 修正框收掉（修好了、或 Esc）時焦點還在裡面就會掉到 body：接回「⋯」（「不對？跟 AI 說」收在裡面）。
     WebKit 點按鈕不會把焦點給按鈕，而是給最近可聚焦的外層——就是這張小 sheet 本身（tabIndex -1），所以那也算沒接上 */
  const fixOpen = !!p.fix?.open
  const fixWasOpen = useRef(fixOpen)
  useEffect(() => {
    if (fixWasOpen.current && !fixOpen) {
      const a = document.activeElement
      if (!a || a === document.body || a === sheetRef.current || !sheetRef.current?.contains(a)) moreBtnRef.current?.focus({ preventScroll: true })
    }
    fixWasOpen.current = fixOpen
  }, [fixOpen])

  /** 裡面的框還有焦點就先讓它失焦：iOS 點別的鈕焦點不會跟著走，框直接被拆掉就收不到 blur，一份幾卡、份數打到一半不會正規化。 */
  function blurInside() {
    const a = document.activeElement
    if (a instanceof HTMLElement && sheetRef.current?.contains(a)) a.blur()
  }
  function close() {
    blurInside()
    p.onClose()
  }
  function toggleMore() {
    if (more) blurInside()
    setMore((v) => !v)
  }

  /** Esc：⋯ 開著先收 ⋯，不然收起整張；不讓它傳到記一筆的 sheet（同修正框，v2.164） */
  function onKey(e: KeyboardEvent) {
    if (e.key !== 'Escape') return
    e.preventDefault()
    e.stopPropagation()
    if (more) {
      blurInside()
      setMore(false)
      moreBtnRef.current?.focus({ preventScroll: true })
    } else close()
  }

  let body: ReactNode = null
  let moreBody: ReactNode = null
  const removeBtn = (disabled: boolean) => (
    <button className="os-more-item" type="button" aria-label={`拿掉${name}`} disabled={disabled} onClick={p.onRemove}>
      拿掉
    </button>
  )
  if (it.kind === 'lib' && !f) {
    /* 這一樣在別的分頁被刪了：沒有選項可以改，留一句話＋照樣拿得掉 */
    body = <p className="os-gone">食品庫已經沒有這一樣</p>
    moreBody = removeBtn(p.locked)
  } else if (it.kind === 'lib' && f) {
    const showMods = !hasUnknownMods(it.mods, f)
    body = (
      <>
        <ModOptions
          target={f}
          pickBase={isPickBase(f, num(f.kcal))}
          mods={it.mods}
          // 帶著解不出來的自訂選項（段 3a）：微調收起，改份數照那筆紀錄的單份值
          showMods={showMods}
          aiMods={null}
          qty={it.qty}
          qtyDraft={it.qtyDraft}
          name={name}
          disabled={p.locked}
          qtyDisabled={p.locked}
          onMods={p.onMods}
          onQtySet={p.onQtySet}
          onQtyInput={p.onQtyInput}
          onQtyBlur={p.onQtyBlur}
          onAddOption={p.onAddMod && ((groupId) => p.onAddMod?.(f, { kind: 'option', groupId }))}
          onAddPick={p.onAddMod && (() => p.onAddMod?.(f, { kind: 'pick' }))}
        />
        {it.skipped && <p className="mods-skipped">{skippedNote(it.skipped)}</p>}
      </>
    )
    moreBody = (
      <>
        {p.onAddMod && showMods && (
          <button className="os-more-item" type="button" disabled={p.locked || modsFull(it.mods, f)} onClick={() => p.onAddMod?.(f, { kind: 'group' })}>
            加選項
          </button>
        )}
        {removeBtn(p.locked)}
      </>
    )
  } else if (it.kind === 'draft' && d) {
    const target = modTargetOf(d)
    const showMods = !manual && d.base !== null && hasMods(target)
    body = (
      <>
        {d.fixedBy && (
          <p className="est-fixed">
            <span className="mt-dot" aria-hidden="true" />
            已照「{fixTag(d.fixedBy)}」修正
          </p>
        )}
        {d.kcalOnly && <p className="est-why"><span className="est-only">只估了熱量</span>蛋白質、脂肪、碳水記 0</p>}
        {d.macrosGuessed && <p className="est-why"><span className="est-only">粗估</span>三大營養素照平常比例</p>}
        <ModOptions
          target={target}
          mods={d.mods}
          showMods={showMods}
          aiMods={manual ? null : d.aiMods}
          qty={it.qty}
          qtyDraft={it.qtyDraft}
          name={name}
          disabled={p.locked || made || fixing}
          qtyDisabled={p.locked || made}
          onMods={p.onDraftMods}
          onQtySet={p.onQtySet}
          onQtyInput={p.onQtyInput}
          onQtyBlur={p.onQtyBlur}
        />
        {p.fix?.open && fixable && (
          <div className="est-fix">
            <div className={fixing ? 'ai-ring busy' : 'ai-ring'}>
              <div className="ai-inner">
                <input
                  className="est-fix-in"
                  type="text"
                  autoFocus
                  aria-label={`跟 AI 說${name}哪裡不對`}
                  placeholder="例如：5 塊、沒加泡菜、半糖"
                  value={p.fix.text}
                  readOnly={fixing}
                  aria-busy={fixing}
                  onChange={(e) => p.onFixText(e.target.value)}
                  onCompositionStart={() => (composingRef.current = true)}
                  onCompositionEnd={() => (composingRef.current = false)}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape' && !fixing) {
                      // 只收起這個框，小 sheet 與記一筆都不關
                      e.preventDefault()
                      e.stopPropagation()
                      p.onFixToggle()
                      // 框拆掉後焦點回「⋯」（「不對？跟 AI 說」收在裡面），不掉到 body
                      moreBtnRef.current?.focus({ preventScroll: true })
                      return
                    }
                    if (e.key !== 'Enter' || composingRef.current || e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return
                    e.preventDefault()
                    if (p.fix && fixTextOk(p.fix.text) && !fixing) p.onFixSubmit()
                  }}
                />
              </div>
            </div>
            <button className="est-go est-fix-go" type="button" disabled={!fixTextOk(p.fix.text) || p.fixBusy || p.locked} onClick={p.onFixSubmit}>
              {p.fix.status === 'error' ? '重試' : '重估'}
            </button>
          </div>
        )}
        {p.fix?.open && fixable && p.fix.status === 'error' && <p className="est-fix-err" role="alert">修正沒成功，原本的估算還在</p>}
      </>
    )
    moreBody = (
      <>
        <div className="mr-line os-more-row">
          <label className="mr-lb" htmlFor={`kc-${it.id}`}>一份幾卡</label>
          <span className="mr-kcin">
            <input
              id={`kc-${it.id}`}
              className="num"
              type="text"
              inputMode="decimal"
              value={d.kcalDraft}
              readOnly={p.locked || made || fixing}
              onChange={(e) => p.onKcalInput(e.target.value)}
              onBlur={p.onKcalBlur}
            />
            <span aria-hidden="true">卡</span>
          </span>
        </div>
        {/* 改過條件後還寫「大杯全糖」會像是現在的狀態：前面標明這是 AI 估計時的假設 */}
        {!manual && d.assumption && <p className="est-why mr-assume">AI 估計：{d.assumption}</p>}
        {fixable && (
          <button
            className="os-more-item"
            type="button"
            aria-expanded={!!p.fix?.open}
            disabled={p.locked || p.fixBusy}
            onClick={() => {
              setMore(false)
              p.onFixToggle()
            }}
          >
            不對？跟 AI 說
          </button>
        )}
        {removeBtn(p.locked || made || fixing)}
      </>
    )
  }

  return (
    <div className="opt-layer">
      <div className="opt-scrim" aria-hidden="true" onClick={close} />
      <div className="opt-sheet" ref={sheetRef} role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1} onKeyDown={onKey}>
        <div className="os-head">
          <h2 className="os-nm" id={titleId}>
            {name}
            {vendor && (
              <>
                <span className="sr-only">，</span>
                <span className="os-vd">{vendor}</span>
              </>
            )}
          </h2>
          {/* 畫面寫「480卡」、讀屏念「480 大卡」（DESIGN「熱量單位」）：span 上的 aria-label 讀屏不一定念，改成看得到的字＋只給讀屏的字 */}
          <span className="os-kc num">
            {pick ? (
              <span className="os-kc-v">挑料</span>
            ) : (
              <>
                <span className="os-kc-v" aria-hidden="true">
                  {kcalText(t?.kcal ?? 0)}
                  <small>卡</small>
                </span>
                <span className="sr-only">{Math.round(t?.kcal ?? 0)} 大卡</span>
              </>
            )}
          </span>
          <button
            ref={moreBtnRef}
            className="os-more-btn"
            type="button"
            aria-label="更多"
            aria-expanded={more}
            aria-controls={more ? moreId : undefined}
            onClick={toggleMore}
          >
            <Dots />
          </button>
        </div>
        {more && (
          <div className="os-more" id={moreId} role="group" aria-label="更多">
            {moreBody}
          </div>
        )}
        <div className="os-body">
          {p.note && (
            <p className="mt-saved" role="status">
              {p.note}
            </p>
          )}
          {body}
        </div>
        <div className="os-foot">
          {p.answer && (
            <div role="group" className="os-answer" aria-label={p.answerLabel}>
              {p.answer}
            </div>
          )}
          <button className="pick-bar-btn os-done" type="button" onClick={close}>
            好了
          </button>
        </div>
      </div>
    </div>
  )
}
