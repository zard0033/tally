/* 記一筆的「這一餐」（spec「記一筆重做：兩個情境」，v2.167，樣張 `_design-sample/logsheet-c3.html` 1-4／1-5、`logsheet-c4.html` 三）：
   食品庫的、AI 估的、只記熱量的全是同一種列——名字＋店家灰字；一行小字「來源 · 蛋白 Ng」；右邊份數＋熱量＋ ›。
   點了原地展開（一次只開一列，樣張 `_design-sample/ai-row.html` 乙，使用者 2026-11-30 選）：一句話（ModTokens）——每組微調一顆字＋「N 份」，
   點了在下面出那一組（食品庫的照它的類型，同 v2.156；AI 的照 AI 說的類型、跟 AI 假設一樣的字帶小太陽點，第三段）；
   底部一行：圖例「AI 估計」、「不對？跟 AI 說」、「⋯」（一份幾卡、AI 的假設、拿掉）。範圍在列頭小字。
   還在估的列繞光、寫在等什麼；估不出來寫原因＋重試。動效只動 transform／opacity，減少動態時繞光停、浮現改淡入（CSS）。 */
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import ModTokens from '@/components/ModTokens'
import type { Food } from '@/lib/api'
import { asAiGave, canFix, draftName, fixTag, fixTextOk, isManualDraft, modTargetOf } from '@/lib/estimate'
import { foodLabel } from '@/lib/foodMatch'
import { adoptMods, countLine, itemTotals, needsPick, perServing, skippedNote, unsettled, type DraftItem, type EstItem, type LibItem, type MealItem } from '@/lib/logMeal'
import type { MealKey } from '@/lib/meals'
import { num } from '@/lib/formulas'
import { aiMarked, hasMods, hasUnknownMods, isPickBase, modTokens } from '@/lib/portionMods'

export type FixStatus = 'idle' | 'busy' | 'error'

/** 一列的修正（spec A2 階段 1，v2.151；v2.167 起叫「不對？跟 AI 說」）：框開著沒有、打到一半的字、送出狀態。 */
export interface FixState {
  open: boolean
  text: string
  status: FixStatus
}

interface Props {
  meal: MealKey
  /** 標題（「晚餐已加」；還沒選餐別時「這一餐」）。 */
  title: string
  items: MealItem[]
  foodOf: (id: number) => Food | undefined
  /** 展開的那一列（一次只開一列）。 */
  openId: string | null
  onToggleOpen: (id: string) => void
  /** 剛估好回來的列：播浮現。 */
  fresh: ReadonlySet<string>
  /** 寫入中：什麼都不能改。 */
  locked: boolean
  fixes: Record<string, FixState>
  /** 有一列正在修正：其他列的修正停用（一次只修一列）。 */
  fixBusy: boolean
  onQtySet: (id: string, qty: number) => void
  onQtyInput: (id: string, raw: string) => void
  onQtyBlur: (id: string, raw: string) => void
  onMods: (id: string, mods: string[]) => void
  /** AI 的列改條件（第三段）：從反推的基準重算，不叫 AI。 */
  onDraftMods: (id: string, mods: string[]) => void
  onKcalInput: (id: string, raw: string) => void
  onKcalBlur: (id: string) => void
  onFixToggle: (id: string) => void
  onFixText: (id: string, v: string) => void
  onFixSubmit: (id: string) => void
  onRemove: (id: string) => void
  onRetry: (id: string) => void
  /** AI 的列「食品庫有『X』N 卡　改用」。 */
  onAdopt: (id: string, foodId: number) => void
  /** 食品庫的列「＋ 加選項」、打開的自訂組最後的「＋」、料格的「＋」（段 3b，換頁到加選項）；沒給＝選項表讀不到，不出這幾顆。AI 的列沒有。 */
  onAddMod?: (id: string, f: Food, mode: AddModKind) => void
  /** 加完回來：那一列哪一組打開、寫哪一行。 */
  reopen?: { row: string; key: string; note: string } | null
}

/** 加選項從哪一顆進來：加一組、在那一組加一個、補一樣料。 */
export type AddModKind = { kind: 'group' } | { kind: 'option'; groupId: number } | { kind: 'pick' }

/** 等的時候換三次說法。秒數界線是設計決定（實測 p50 約 7 秒），只是讓人知道還在跑。 */
function waitText(sec: number): string {
  return sec < 2 ? '在看你吃了什麼…' : sec < 4 ? '估份量中…' : '算熱量中…'
}

/** 估不出來的原因：連不上網路，或 AI 沒回應／回得不對（逾時、格式不對都收在 api 那一層，分不出來）。 */
function failText(): string {
  return typeof navigator !== 'undefined' && navigator.onLine === false ? '沒有網路，估不出來' : 'AI 沒回應，估不出來'
}

const Chev = () => (
  <svg className="mr-chev" viewBox="0 0 24 24" aria-hidden="true">
    <path d="M9 6l6 6-6 6" />
  </svg>
)

function EstRow({ item, locked, onRetry, onRemove }: { item: EstItem; locked: boolean; onRetry: () => void; onRemove: () => void }) {
  const busy = item.status === 'busy'
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!busy) return
    setNow(Date.now())
    const id = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(id)
  }, [busy])
  const sec = item.startedAt ? Math.max(0, Math.floor((now - item.startedAt) / 1000)) : 0
  return (
    <li className={busy ? 'meal-row est busy' : 'meal-row est'} data-key={item.id} tabIndex={-1} aria-busy={busy}>
      <div className={busy ? 'ai-ring busy' : 'ai-ring'}>
        <div className="ai-inner mr-est">
          <span className="mr-tx">
            <span className="mr-nm">
              {item.text}
              {item.store && <span className="mr-vd">{item.store}</span>}
            </span>
            {busy ? (
              <span className="mr-sub" aria-hidden="true">
                {waitText(sec)}<span className="num"> {sec} 秒</span>
              </span>
            ) : (
              <span className="mr-sub mr-err" role="alert">{failText()}</span>
            )}
          </span>
          {!busy && (
            <span className="mr-est-acts">
              <button className="row-pill solid" type="button" aria-label={`重試估${item.text}`} disabled={locked} onClick={onRetry}>重試</button>
              <button className="row-pill" type="button" aria-label={`拿掉${item.text}`} disabled={locked} onClick={onRemove}>拿掉</button>
            </span>
          )}
        </div>
      </div>
    </li>
  )
}

export default function MealSection(p: Props) {
  const composingRef = useRef(false)
  const fixBtnRefs = useRef<Record<string, HTMLButtonElement | null>>({})
  const moreBtnRefs = useRef<Record<string, HTMLButtonElement | null>>({})
  /** 「⋯」打開的那一列（一份幾卡、假設、拿掉）；換列展開時收起。 */
  const [more, setMore] = useState<string | null>(null)

  function head(item: LibItem | DraftItem, name: string, vendor: string | null, sub: string, open: boolean) {
    const t = itemTotals(item, p.foodOf)
    const kcal = Math.round(t?.kcal ?? 0)
    // 挑料的底還沒挑料：熱量那格寫「挑料」不寫 0（同找東西的列）
    const food = item.kind === 'lib' ? p.foodOf(item.foodId) : undefined
    const pick = item.kind === 'lib' && !!food && needsPick(food, item.mods)
    return (
      <button
        className="mr-head"
        type="button"
        aria-expanded={open}
        aria-controls={open ? `mr-${item.id}` : undefined}
        aria-label={`${name}${vendor ? `，${vendor}` : ''}，${sub}，${item.qty} 份，${pick ? '挑料' : `${kcal} 大卡`}`}
        onClick={() => {
          // 收起整列前，裡面還有焦點的框先失焦（同 blurInside 的理由）
          if (open) blurInside(`mr-${item.id}`)
          setMore(null)
          p.onToggleOpen(item.id)
        }}
      >
        <span className="mr-tx" aria-hidden="true">
          <span className="mr-nm">
            {name}
            {vendor && <span className="mr-vd">{vendor}</span>}
          </span>
          <span className="mr-sub">{sub}</span>
        </span>
        <span className="mr-qty num" aria-hidden="true">×{item.qty}</span>
        {pick ? (
          <span className="mr-kc is-pick" aria-hidden="true">挑料</span>
        ) : (
          <span className="mr-kc num" aria-hidden="true">{kcal}</span>
        )}
        <Chev />
      </button>
    )
  }

  function removeBtn(item: MealItem, name: string, disabled: boolean) {
    return (
      <button className="row-pill mr-del" type="button" aria-label={`拿掉${name}`} disabled={disabled} onClick={() => p.onRemove(item.id)}>
        拿掉
      </button>
    )
  }

  /** 那一塊裡的框還有焦點就先讓它失焦再收：iOS 點別的鈕焦點不會跟著走，框直接被拆掉就收不到 blur（一份幾卡、份數不會收回合法數字）。 */
  function blurInside(id: string) {
    const a = document.activeElement
    if (a instanceof HTMLElement && document.getElementById(id)?.contains(a)) a.blur()
  }
  function closeMore(id: string, refocus: boolean) {
    blurInside(`mr-more-${id}`)
    setMore(null)
    if (refocus) moreBtnRefs.current[id]?.focus({ preventScroll: true })
  }
  /** Esc 在 ⋯ 或它打開的那一塊裡：只收那一塊、焦點回 ⋯，不讓它傳到 sheet 把記一筆關掉（同修正框，v2.164） */
  function onMoreEsc(e: KeyboardEvent, id: string) {
    if (e.key !== 'Escape' || more !== id) return
    e.preventDefault()
    e.stopPropagation()
    closeMore(id, true)
  }

  /** 底部那一行：左邊圖例（有小太陽點才出）、右邊「不對？跟 AI 說」（能修正才出）與「⋯」（或食品庫的列直接一顆「拿掉」）；
   *  ⋯ 打開的那一小塊接在下面，修正框再接在它下面（就在開它的鈕底下）。 */
  function foot(item: LibItem | DraftItem, opts: { dots: boolean; fix: ReactNode; end: ReactNode; more: { label: string; body: ReactNode } | null }) {
    const moreOpen = opts.more !== null && more === item.id
    return (
      <>
        <div className="mr-foot">
          {opts.dots && (
            <span className="mr-legend">
              <span className="mt-dot" aria-hidden="true" />
              AI 估計
            </span>
          )}
          <span className="mr-foot-sp" />
          {opts.fix}
          {opts.end}
          {opts.more && (
            <button
              ref={(el) => {
                moreBtnRefs.current[item.id] = el
              }}
              className="mr-tx-btn mr-more-btn"
              type="button"
              aria-expanded={moreOpen}
              aria-controls={moreOpen ? `mr-more-${item.id}` : undefined}
              aria-label={opts.more.label}
              onClick={() => (moreOpen ? closeMore(item.id, false) : setMore(item.id))}
              onKeyDown={(e) => onMoreEsc(e, item.id)}
            >
              ⋯
            </button>
          )}
        </div>
        {moreOpen && opts.more && (
          <div className="mr-more" id={`mr-more-${item.id}`} onKeyDown={(e) => onMoreEsc(e, item.id)}>
            {opts.more.body}
          </div>
        )}
      </>
    )
  }

  function renderLib(item: LibItem) {
    const f = p.foodOf(item.foodId)
    if (!f) return null
    const open = p.openId === item.id
    const name = item.name ?? f.name
    const vendor = item.vendor ?? f.vendor
    const t = itemTotals(item, p.foodOf)
    const source = item.name ? `照${f.name}算` : '食品庫'
    // 條件寫在展開後那一句話，小字不再重複（DESIGN「記一筆重做」的「來源 · 蛋白 Ng」）
    const sub = `${source} · 蛋白 ${Math.round(t?.protein ?? 0)}g`
    return (
      <li key={item.id} className={open ? 'meal-row open' : 'meal-row'} data-key={item.id}>
        {head(item, name, vendor, sub, open)}
        {open && (
          <div className="mr-body" id={`mr-${item.id}`}>
            <ModTokens
              rowId={item.id}
              target={f}
              pickBase={isPickBase(f, num(f.kcal))}
              mods={item.mods}
              // 帶著解不出來的自訂選項（段 3a）：微調那句收起，改份數照那筆紀錄的單份值
              showMods={!hasUnknownMods(item.mods, f)}
              aiMods={null}
              qty={item.qty}
              qtyDraft={item.qtyDraft}
              name={name}
              disabled={p.locked}
              qtyDisabled={p.locked}
              onMods={(m) => p.onMods(item.id, m)}
              onQtySet={(n) => p.onQtySet(item.id, n)}
              onQtyInput={(raw) => p.onQtyInput(item.id, raw)}
              onQtyBlur={(raw) => p.onQtyBlur(item.id, raw)}
              onAddGroup={p.onAddMod && (() => p.onAddMod?.(item.id, f, { kind: 'group' }))}
              onAddOption={p.onAddMod && ((groupId) => p.onAddMod?.(item.id, f, { kind: 'option', groupId }))}
              onAddPick={p.onAddMod && (() => p.onAddMod?.(item.id, f, { kind: 'pick' }))}
              reopen={p.reopen?.row === item.id ? p.reopen : null}
            />
            {item.skipped && <p className="mods-skipped">{skippedNote(item.skipped)}</p>}
            {foot(item, {
              dots: false,
              fix: null,
              // 只有拿掉一件事，不藏進 ⋯
              end: (
                <button className="mr-tx-btn" type="button" aria-label={`拿掉${name}`} disabled={p.locked} onClick={() => p.onRemove(item.id)}>
                  拿掉
                </button>
              ),
              more: null,
            })}
          </div>
        )}
      </li>
    )
  }

  function renderDraft(item: DraftItem) {
    const d = item.draft
    const open = p.openId === item.id
    const name = draftName(d, p.meal)
    const manual = isManualDraft(d)
    const t = itemTotals(item, p.foodOf)
    /* 已經存好食品庫那一筆（加入失敗、等重試）的列鎖住：再改數字或拿掉，都會跟已存的對不上（v2.151 review N1） */
    const made = item.saved !== null
    const fix = p.fixes[item.id]
    const fixing = fix?.status === 'busy'
    /* 份數不是 1 不給修正：修正提示詞是照「一句話估一份」測的，句子講「兩杯」時可能把數字再乘一次（改回 1 份就出來） */
    const fixable = canFix(d) && !made && item.qty === 1
    const near = !manual && d.near && !made ? d.near : null
    // 相近那一筆照這一列現在的條件算一份（改用之後列上就是這個數字；基準夾過 0 的食物才不會寫「0 卡」）
    const nearFood = near ? p.foodOf(near.id) : undefined
    const nearKcal = near && nearFood ? Math.round(perServing(nearFood, adoptMods(d, nearFood)).kcal) : near?.kcal
    // 相近的是挑料的底（0 卡的滷味）：改用之後要挑料，寫「挑料」不寫 0 卡
    const nearPick = !!nearFood && needsPick(nearFood, adoptMods(d, nearFood))
    // AI 的範圍移到小字（樣張乙）；改過熱量或條件，範圍就對不上了，只寫「AI 估」
    const range = asAiGave(d) && d.low !== null && d.high !== null ? ` ${d.low}–${d.high}` : ''
    const sub = `${manual ? '只記熱量' : `AI 估${range}`} · 蛋白 ${Math.round(t?.protein ?? 0)}g`
    /* 微調（第三段）：有反推基準、AI 說的類型有微調組才出；修正過、反推不出來、類型沒有微調組（臭豆腐）只有份數那顆字 */
    const target = modTargetOf(d)
    // 自己加的組也算（AI 說的類型、框裡的店套得上的；段 3b），但 AI 的列不出「＋ 加選項」
    const showMods = !manual && d.base !== null && hasMods(target)
    const dots = showMods && modTokens(d.mods, target).some((tk) => aiMarked(tk, d.mods, d.aiMods))
    const fixBtn = fixable && (
      <button
        ref={(el) => {
          fixBtnRefs.current[item.id] = el
        }}
        className="mr-tx-btn"
        type="button"
        aria-expanded={!!fix?.open}
        disabled={p.locked || p.fixBusy}
        onClick={() => p.onFixToggle(item.id)}
      >
        不對？跟 AI 說
      </button>
    )
    const moreBody = (
      <>
        <div className="mr-line">
          <label className="mr-lb" htmlFor={`kc-${item.id}`}>一份幾卡</label>
          <span className="mr-kcin">
            <input
              id={`kc-${item.id}`}
              className="num"
              type="text"
              inputMode="decimal"
              value={d.kcalDraft}
              readOnly={p.locked || made || fixing}
              onChange={(e) => p.onKcalInput(item.id, e.target.value)}
              onBlur={() => p.onKcalBlur(item.id)}
            />
            <span aria-hidden="true">卡</span>
          </span>
        </div>
        {/* 改過條件後還寫「大杯全糖」會像是現在的狀態：前面標明這是 AI 估計時的假設 */}
        {!manual && d.assumption && <p className="est-why mr-assume">AI 估計：{d.assumption}</p>}
        <div className="mr-acts">{removeBtn(item, name, p.locked || made || fixing)}</div>
      </>
    )
    return (
      <li key={item.id} className={`meal-row${open ? ' open' : ''}${p.fresh.has(item.id) ? ' fresh' : ''}`} data-key={item.id}>
        {head(item, name, item.vendor, sub, open)}
        {near && (
          <div className="est-near mr-near">
            <p>食品庫有「<b>{foodLabel(near)}</b>」{nearPick ? '，要挑料' : <><span className="num">{nearKcal}</span> 卡</>}</p>
            <button className="row-pill solid" type="button" aria-label={`改用食品庫的${foodLabel(near)}`} disabled={p.locked || fixing} onClick={() => p.onAdopt(item.id, near.id)}>
              改用
            </button>
          </div>
        )}
        {open && (
          <div className="mr-body" id={`mr-${item.id}`}>
            <ModTokens
              rowId={item.id}
              target={target}
              mods={d.mods}
              showMods={showMods}
              aiMods={manual ? null : d.aiMods}
              qty={item.qty}
              qtyDraft={item.qtyDraft}
              name={name}
              disabled={p.locked || made || fixing}
              qtyDisabled={p.locked || made}
              onMods={(m) => p.onDraftMods(item.id, m)}
              onQtySet={(n) => p.onQtySet(item.id, n)}
              onQtyInput={(raw) => p.onQtyInput(item.id, raw)}
              onQtyBlur={(raw) => p.onQtyBlur(item.id, raw)}
            />
            {d.fixedBy && <p className="est-fixed">☀ 已照「{fixTag(d.fixedBy)}」修正</p>}
            {d.kcalOnly && (
              <p className="est-why"><span className="est-only">只估了熱量</span>蛋白質、脂肪、碳水記 0，首頁的蛋白質、脂肪、碳水會少算</p>
            )}
            {d.macrosGuessed && (
              <p className="est-why"><span className="est-only">粗估</span>三大營養素照你平常這一餐的比例</p>
            )}
            {foot(item, {
              dots,
              fix: fixBtn,
              end: null,
              more: { label: !manual && d.assumption ? '更多：一份幾卡、AI 估計、拿掉' : '更多：一份幾卡、拿掉', body: moreBody },
            })}
            {fix?.open && fixable && (
              <div className="est-fix">
                <div className={fixing ? 'ai-ring busy' : 'ai-ring'}>
                  <div className="ai-inner">
                    <input
                      className="est-fix-in"
                      type="text"
                      autoFocus
                      aria-label={`跟 AI 說${name}哪裡不對`}
                      placeholder="例如：5 塊、沒加泡菜、半糖"
                      value={fix.text}
                      readOnly={fixing}
                      aria-busy={fixing}
                      onChange={(e) => p.onFixText(item.id, e.target.value)}
                      onCompositionStart={() => (composingRef.current = true)}
                      onCompositionEnd={() => (composingRef.current = false)}
                      onKeyDown={(e) => {
                        if (e.key === 'Escape' && !fixing) {
                          /* 只收起這個框，sheet 不能跟著關：Esc 會一路傳到 sheet（Base UI Dialog）把整個記一筆關掉（v2.164 實測） */
                          e.preventDefault()
                          e.stopPropagation()
                          p.onFixToggle(item.id)
                          fixBtnRefs.current[item.id]?.focus()
                          return
                        }
                        if (e.key !== 'Enter' || composingRef.current || e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return
                        e.preventDefault()
                        if (fixTextOk(fix.text) && !fixing) p.onFixSubmit(item.id)
                      }}
                    />
                  </div>
                </div>
                <button className="est-go est-fix-go" type="button" disabled={!fixTextOk(fix.text) || p.fixBusy || p.locked} onClick={() => p.onFixSubmit(item.id)}>
                  {fix.status === 'error' ? '重試' : '重估'}
                </button>
              </div>
            )}
            {fix?.open && fixable && fix.status === 'error' && <p className="est-fix-err" role="alert">修正沒成功，原本的估算還在</p>}
          </div>
        )}
      </li>
    )
  }

  if (p.items.length === 0) return null
  return (
    <section className="meal-sect" aria-label="這一餐">
      {/* 記一筆「先選好一個」：標題寫已加幾樣幾卡；還在估的算進樣數、不算進卡數，寫明幾樣還在估（F18，跟底部那行同一支） */}
      <h3 className="sect-lb sect-strong">
        {p.title} <span className="num">· {countLine(p.items.length - unsettled(p.items), p.items.reduce((a, it) => a + (itemTotals(it, p.foodOf)?.kcal ?? 0), 0), p.items, ' ')}</span>
      </h3>
      <ul className="meal-rows">
        {p.items.map((it) =>
          it.kind === 'lib' ? renderLib(it) : it.kind === 'draft' ? renderDraft(it) : (
            <EstRow key={it.id} item={it} locked={p.locked} onRetry={() => p.onRetry(it.id)} onRemove={() => p.onRemove(it.id)} />
          ),
        )}
      </ul>
    </section>
  )
}
