/* 自己加選項（spec「食品庫地基重做 段 3」3b，樣張 `git show ebaf9fc:_design-sample/library-v3.html` B②③）：在 sheet 裡換頁、不另開一層。
   四種用法：加一組（記一筆句子最後「＋ 加選項」、卡上「加一組選項」：名字 → 怎麼選 → 選項 → 來源 → 下一步「套到哪」）、
   在一組裡多一個（打開那組那排最後的「＋」）、補一樣料（料格「＋」：名字、一份的數字、來源）、卡上改一組（含刪）。
   選一個：第一格是現在的樣子（基準），其他打倍數或直接打卡數（換成倍數存，三大同比例）；可以選好幾個：每個加減幾卡，三大可以不填。
   檢查與換算在 customMods；存檔由呼叫端（ModEdits，App 接 api）。 */
import { useState, type ReactNode } from 'react'
import SegmentedControl from '@/components/SegmentedControl'
import { SheetGrabZone } from '@/components/SpringSheet'
import {
  factorFromKcal,
  factorOk,
  groupNameProblem,
  MAX_OPTIONS,
  optionLabelProblem,
  overridesSame,
  sameNameGroup,
  scopeChoices,
  scopeLine,
  scopeTag,
  type KindOf,
  type ModEdits,
  type ModFood,
  type NewModOption,
} from '@/lib/customMods'
import { errMsg, friendlyError } from '@/lib/errors'
import { pickItemsOf, type CustomGroup, type Macros, type ModTarget } from '@/lib/portionMods'

export type AddModMode =
  | { kind: 'group' }
  | { kind: 'option'; group: CustomGroup }
  | { kind: 'pick' }
  | { kind: 'edit'; group: CustomGroup }

/** 要加選項的那一樣：判斷範圍的欄位＋一份的數字＋它現在的自訂選項（同名檢查、料單）。 */
export type ModSubject = ModFood & ModTarget & { base: Macros }

interface Props {
  mode: AddModMode
  food: ModSubject
  /** 範圍預覽要數的食品庫（已換成正式店名）。 */
  foods: readonly ModFood[]
  kindOf: KindOf
  edits: ModEdits
  /** 返回鈕的字（「記一筆」「卡片」）。 */
  backLabel: string
  close: ReactNode
  onBack: () => void
  /** 存好了：回去時要打開的那一組（`x<組 id>`、料是 `pick`）與那一行字。 */
  onDone: (r: { key: string; note: string }) => void
}

interface Row {
  key: string
  id: number | null
  label: string
  /** 選一個的組：打倍數或打卡數 */
  mode: 'factor' | 'kcal'
  value: string
  protein: string
  fat: string
  carb: string
}

let seq = 0
const blankRow = (mode: Row['mode']): Row => ({ key: `am-${++seq}`, id: null, label: '', mode, value: '', protein: '', fat: '', carb: '' })

/** 打的數字（全形、全形負號也認）；空白是 null，不是數字是 NaN。 */
function parseNum(s: string): number | null {
  const t = s.trim().replace(/[０-９．]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0)).replace(/[−－]/g, '-').replace(/＋/g, '+')
  return t ? Number(t) : null
}
const round1 = (n: number) => Math.round(n * 10) / 10
/** numeric(6,1)／(5,1) 放得下的 */
const KCAL_ABS_MAX = 9999.9

/** 一列的倍數（選一個的組）：打倍數照打的，打卡數換成倍數；不合法是 null。 */
function rowFactor(r: Row, baseKcal: number): number | null {
  const n = parseNum(r.value)
  if (n === null || !Number.isFinite(n)) return null
  if (r.mode === 'kcal') return factorFromKcal(n, baseKcal)
  return factorOk(n) ? Math.round(n * 10000) / 10000 : null
}

export default function AddModGroup({ mode, food, foods, kindOf, edits, backLabel, close, onBack, onDone }: Props) {
  const editing = mode.kind === 'edit' ? mode.group : null
  const inGroup = mode.kind === 'option' ? mode.group : null
  const base = food.base
  const [step, setStep] = useState<'form' | 'scope'>('form')
  const [name, setName] = useState(editing?.name ?? '')
  const [choose, setChoose] = useState<'one' | 'many'>(editing?.choose ?? inGroup?.choose ?? 'one')
  const [baseLabel, setBaseLabel] = useState(editing?.baseLabel ?? '')
  const [rows, setRows] = useState<Row[]>(() =>
    editing
      ? editing.options.map((o) => ({
          key: `am-${++seq}`,
          id: o.id,
          label: o.label,
          mode: o.factor !== null ? 'factor' : 'kcal',
          value: String(o.factor ?? o.m?.kcal ?? ''),
          protein: o.m && o.m.protein ? String(o.m.protein) : '',
          fat: o.m && o.m.fat ? String(o.m.fat) : '',
          carb: o.m && o.m.carb ? String(o.m.carb) : '',
        }))
      : [blankRow(mode.kind === 'pick' || inGroup?.choose === 'many' ? 'kcal' : 'factor')],
  )
  const [verified, setVerified] = useState<boolean>(editing?.options[0]?.verified ?? false)
  const [scope, setScope] = useState<number>(0)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [confirmDel, setConfirmDel] = useState(false)

  const pick = mode.kind === 'pick'
  /** 這一組（或要加進的那組）是「選一個」 */
  const one = !pick && choose === 'one'
  const choices = scopeChoices(food, foods, kindOf)
  const chosen = choices[Math.min(scope, choices.length - 1)]
  const groupName = editing?.name ?? inGroup?.name ?? name.trim()
  /** 加一組時這一樣已經有的同名組：套到哪只能選比它窄的（蓋過它） */
  const shadow = mode.kind === 'group' ? sameNameGroup(name, food) : null
  const kc = (n: number) => Math.round(n)

  const patchRow = (key: string, patch: Partial<Row>) => setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch } : r)))
  /** 換打法時把打好的數字換過去（倍數 ↔ 卡數），不用重打 */
  function flipMode(r: Row) {
    const n = parseNum(r.value)
    const next: Row['mode'] = r.mode === 'factor' ? 'kcal' : 'factor'
    let value = ''
    if (n !== null && Number.isFinite(n)) {
      if (next === 'kcal') value = factorOk(n) ? String(kc(base.kcal * n)) : ''
      else value = String(factorFromKcal(n, base.kcal) ?? '')
    }
    patchRow(r.key, { mode: next, value })
  }

  /** 一列的結果那格：「＝ 479 卡」「一份 64 卡」；打的不合法是空的 */
  function result(r: Row): string {
    const n = parseNum(r.value)
    if (one) {
      const k = rowFactor(r, base.kcal)
      return k === null ? '' : `＝ ${kc(base.kcal * k)} 卡`
    }
    if (n === null || !Number.isFinite(n)) return ''
    return pick ? '' : `＝ ${kc(base.kcal + n)} 卡`
  }

  /** 表單 → 要存的選項；有問題回第一個問題。 */
  function build(): { options: NewModOption[]; ids: (number | null)[] } | { error: string } {
    if (!pick && !inGroup) {
      const p = groupNameProblem(name)
      if (p) return { error: p }
      // 這一樣已經有同名的組（照摺疊比）：同名只出最貼近的一組。套得比它窄＝蓋過它（可以）；更寬＝在這一樣被它蓋掉；一樣窄＝新的贏、舊那組到處被蓋掉（兩種都擋，見 overridesSame）。
      // 加一組時範圍到第二步才選：第一步只擋「它已經是只有這一樣」（沒有更窄的了），第二步存的時候再看選的那個
      const same = sameNameGroup(name, food, editing?.id)
      const at = editing ? editing.scope : step === 'scope' ? chosen.scope : null
      if (same && (same.scope === 'food' || (at !== null && !overridesSame(at, same)))) {
        return { error: `這一樣已經有「${same.name}」（${scopeTag(same)}），換個名字，或到食品庫的卡上改那一組` }
      }
      if (one) {
        const b = optionLabelProblem(baseLabel, [])
        if (b) return { error: `第一格：${b}` }
      }
    }
    const kept = rows.filter((r) => r.label.trim() || r.value.trim())
    if (!kept.length) return { error: editing ? '至少要留一個選項；整組不要了按「刪掉這一組」' : '要打一個選項' }
    const existing = inGroup ? (inGroup.choose === 'one' ? [inGroup.baseLabel ?? '', ...inGroup.options.map((o) => o.label)] : inGroup.options.map((o) => o.label)) : []
    if (existing.length - (inGroup?.choose === 'one' ? 1 : 0) + kept.length > MAX_OPTIONS) return { error: `一組最多 ${MAX_OPTIONS} 個選項` }
    const taken = pick ? pickItemsOf(food).map((p) => p.label) : [...existing, ...(one && !inGroup ? [baseLabel] : [])]
    const out: NewModOption[] = []
    for (const [i, r] of kept.entries()) {
      const others = [...taken, ...kept.filter((x) => x !== r).map((x) => x.label)]
      const lp = optionLabelProblem(r.label, others)
      if (lp) return { error: lp }
      const label = r.label.trim()
      const v = inGroup ? (inGroup.options[0]?.verified ?? false) : verified
      const sort = (inGroup?.options.length ?? 0) + i
      if (one) {
        const k = rowFactor(r, base.kcal)
        if (k === null) {
          return { error: r.mode === 'kcal' ? (base.kcal > 0 ? `「${label}」的卡數要在 0–${kc(base.kcal * 5)} 之間` : `${food.name}現在 0 卡，只能打倍數`) : `「${label}」的倍數要大於 0、最多 5` }
        }
        out.push({ label, factor: k, kcal: null, protein: null, fat: null, carb: null, verified: v, sort })
        continue
      }
      const n = parseNum(r.value)
      if (n === null || !Number.isFinite(n)) return { error: pick ? `「${label}」一份幾卡要填` : `「${label}」加減幾卡要填` }
      if (Math.abs(n) > KCAL_ABS_MAX || (pick && n < 0)) return { error: `「${label}」的卡數不對` }
      const macro = (s: string, what: string): number | null | { error: string } => {
        const m = parseNum(s)
        if (m === null) return null
        if (!Number.isFinite(m) || Math.abs(m) > KCAL_ABS_MAX || (pick && m < 0)) return { error: `「${label}」的${what}不對` }
        return round1(m)
      }
      const p = macro(r.protein, '蛋白質')
      const f = macro(r.fat, '脂肪')
      const c = macro(r.carb, '碳水')
      for (const x of [p, f, c]) if (x !== null && typeof x === 'object') return x
      out.push({ label, factor: null, kcal: round1(n), protein: p as number | null, fat: f as number | null, carb: c as number | null, verified: v, sort })
    }
    return { options: out, ids: kept.map((r) => r.id) }
  }

  async function run(fn: () => Promise<void>) {
    setBusy(true)
    setErr(null)
    try {
      await fn()
    } catch (e) {
      setErr(friendlyError(errMsg(e)))
      setBusy(false)
    }
  }

  function next() {
    if (busy) return
    const b = build()
    if ('error' in b) return setErr(b.error)
    setErr(null)
    if (mode.kind === 'group' && step === 'form') return setStep('scope')
    if (mode.kind === 'group') {
      void run(async () => {
        const g = await edits.addGroup(
          {
            name: name.trim(),
            choose,
            base_label: one ? baseLabel.trim() : null,
            scope: chosen.scope,
            food_id: chosen.scope === 'food' ? (food.id ?? null) : null,
            scope_value: chosen.value,
          },
          b.options,
        )
        onDone({ key: `x${g.id}`, note: `「${name.trim()}」存好了，${chosen.label}` })
      })
    } else if (mode.kind === 'option') {
      const g = mode.group
      void run(async () => {
        await edits.addOptions(g.id, b.options)
        onDone({ key: `x${g.id}`, note: `「${b.options.map((o) => o.label).join('、')}」加進「${g.name}」了` })
      })
    } else if (mode.kind === 'pick') {
      void run(async () => {
        await edits.addPick(b.options[0])
        onDone({ key: 'pick', note: `「${b.options[0].label}」補進料單了，滷味、鹽水雞、麻辣燙都有` })
      })
    } else {
      const g = mode.group
      void run(async () => {
        const keptIds = b.ids.filter((x): x is number => x !== null)
        const changed = b.ids.flatMap((id, i) => {
          if (id === null) return []
          const o = b.options[i]
          const was = g.options.find((x) => x.id === id)
          const same = was && was.label === o.label && was.factor === o.factor && (was.m?.kcal ?? null) === o.kcal &&
            (was.m?.protein || null) === o.protein && (was.m?.fat || null) === o.fat && (was.m?.carb || null) === o.carb && was.verified === o.verified
          return same ? [] : [{ id, patch: { label: o.label, factor: o.factor, kcal: o.kcal, protein: o.protein, fat: o.fat, carb: o.carb, verified: o.verified } }]
        })
        const patch: { name?: string; base_label?: string | null } = {}
        if (name.trim() !== g.name) patch.name = name.trim()
        if (g.choose === 'one' && baseLabel.trim() !== (g.baseLabel ?? '')) patch.base_label = baseLabel.trim()
        await edits.saveGroup(g.id, {
          patch,
          changed,
          added: b.options.filter((_, i) => b.ids[i] === null).map((o, i) => ({ ...o, sort: g.options.length + i })),
          removed: g.options.map((o) => o.id).filter((id) => !keptIds.includes(id)),
        })
        onDone({ key: `x${g.id}`, note: `「${name.trim()}」改好了` })
      })
    }
  }

  function del() {
    if (!editing || busy) return
    if (!confirmDel) return setConfirmDel(true)
    void run(async () => {
      await edits.deleteGroup(editing.id)
      onDone({ key: '', note: `「${editing.name}」刪掉了` })
    })
  }

  const title =
    step === 'scope' ? `「${groupName}」套到哪`
      : mode.kind === 'option' ? `在「${mode.group.name}」加一個`
        : mode.kind === 'pick' ? '補一樣料'
          : mode.kind === 'edit' ? `改「${mode.group.name}」`
            : '加選項'
  const sub = pick ? '滷味、鹽水雞、麻辣燙共用的料單' : `${food.name} · ${food.vendor ?? '不分店'} · 現在一份 ${kc(base.kcal)} 卡`
  const canAddRow = !inGroup && !pick && rows.length < MAX_OPTIONS
  /** 樣張 B③ 最下面那一句：以後記這一樣，句子多一顆什麼、每格幾卡 */
  const preview = (() => {
    const b = build()
    if ('error' in b) return null
    const cells = one
      ? [{ label: baseLabel.trim(), k: 1 }, ...b.options.map((o) => ({ label: o.label, k: o.factor ?? 1 }))].sort((x, y) => x.k - y.k).map((c) => `${c.label} ${kc(base.kcal * c.k)}`)
      : b.options.map((o) => `${o.label} ${(o.kcal ?? 0) >= 0 ? '+' : '−'}${kc(Math.abs(o.kcal ?? 0))}`)
    return { tok: one ? baseLabel.trim() : `＋${name.trim()}`, cells: cells.join(' · ') }
  })()

  return (
    <>
      <SheetGrabZone className="libp-head">
        <button className="back-btn" type="button" disabled={busy} onClick={() => (step === 'scope' ? setStep('form') : onBack())}>
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M15 6l-6 6 6 6" />
          </svg>
          {step === 'scope' ? '上一步' : backLabel}
        </button>
        <span className="sheet-title">{title}</span>
        {close}
      </SheetGrabZone>
      <p className="am-sub">{step === 'scope' ? `${food.name} · ${food.vendor ?? '不分店'}` : sub}</p>
      <div className="food-scroll am-body" data-screen="add-mod">
        {step === 'form' ? (
          <>
            {!pick && !inGroup && (
              <div className="field-float">
                <input id="am-name" type="text" placeholder=" " value={name} disabled={busy} onChange={(e) => setName(e.target.value)} />
                <label htmlFor="am-name">這一組叫</label>
              </div>
            )}
            {mode.kind === 'group' && (
              <>
                <p className="fc-lbl">怎麼選</p>
                <SegmentedControl
                  label="怎麼選"
                  items={[
                    { key: 'one', label: '選一個' },
                    { key: 'many', label: '可以選好幾個' },
                  ]}
                  value={choose}
                  disabled={busy}
                  onPick={(k) => {
                    setChoose(k)
                    setRows((rs) => rs.map((r) => ({ ...r, mode: k === 'one' ? 'factor' : 'kcal', value: '' })))
                  }}
                />
              </>
            )}
            <p className="fc-lbl">
              {pick ? '這樣料' : '選項'}
              <span className="am-lbl-note">
                {pick ? ' · 一份的數字' : one ? (inGroup ? ' · 打倍數或卡數' : ' · 第一個是現在的樣子') : ' · 每一個加在一份上'}
              </span>
            </p>
            <ul className="am-opts">
              {one && !inGroup && (
                <li className="am-opt">
                  <div className="field-float am-lb">
                    <input id="am-base" type="text" placeholder=" " value={baseLabel} disabled={busy} onChange={(e) => setBaseLabel(e.target.value)} />
                    <label htmlFor="am-base">第一格（例：中）</label>
                  </div>
                  <span className="am-base">基準</span>
                  <span className="am-res num">{kc(base.kcal)} 卡</span>
                </li>
              )}
              {rows.map((r, i) => {
                const lid = `am-l-${r.key}`
                const vid = `am-v-${r.key}`
                return (
                  <li key={r.key} className={one ? 'am-opt' : 'am-opt is-add'}>
                    <div className="am-line">
                      <div className="field-float am-lb">
                        <input id={lid} type="text" placeholder=" " value={r.label} disabled={busy} onChange={(e) => patchRow(r.key, { label: e.target.value })} />
                        <label htmlFor={lid}>{pick ? '名字' : `選項 ${i + 1}`}</label>
                      </div>
                      {one && (
                        <button
                          className="am-mode"
                          type="button"
                          aria-label={r.mode === 'factor' ? '現在打倍數，改打卡數' : '現在打卡數，改打倍數'}
                          disabled={busy || (r.mode === 'factor' && !(base.kcal > 0))}
                          onClick={() => flipMode(r)}
                        >
                          {r.mode === 'factor' ? '× 倍數' : '卡數'}
                        </button>
                      )}
                      <div className="field-float am-val">
                        <input id={vid} type="text" inputMode="decimal" className="num" placeholder=" " value={r.value} disabled={busy} onChange={(e) => patchRow(r.key, { value: e.target.value })} />
                        <label htmlFor={vid}>{one ? (r.mode === 'factor' ? '倍數' : '一份幾卡') : pick ? '一份幾卡' : '加減幾卡'}</label>
                      </div>
                      {!pick && <span className="am-res num" aria-live="polite">{result(r)}</span>}
                      {rows.length > 1 && (
                        <button className="icon-btn am-del" type="button" aria-label={`拿掉${r.label.trim() || `選項 ${i + 1}`}`} disabled={busy} onClick={() => setRows((rs) => rs.filter((x) => x.key !== r.key))}>
                          <svg viewBox="0 0 24 24" aria-hidden="true">
                            <path d="M7 7l10 10M17 7L7 17" />
                          </svg>
                        </button>
                      )}
                    </div>
                    {!one && (
                      <div className="am-macros" role="group" aria-label={`${r.label.trim() || `選項 ${i + 1}`}的三大（可以不填）`}>
                        {(['protein', 'fat', 'carb'] as const).map((k) => (
                          <div key={k} className="field-float">
                            <input id={`${vid}-${k}`} type="text" inputMode="decimal" className="num" placeholder=" " value={r[k]} disabled={busy} onChange={(e) => patchRow(r.key, { [k]: e.target.value })} />
                            <label htmlFor={`${vid}-${k}`}>{k === 'protein' ? '蛋白質 g' : k === 'fat' ? '脂肪 g' : '碳水 g'}</label>
                          </div>
                        ))}
                      </div>
                    )}
                  </li>
                )
              })}
              {canAddRow && (
                <li>
                  <button className="am-more" type="button" disabled={busy} onClick={() => setRows((rs) => [...rs, blankRow(one ? 'factor' : 'kcal')])}>
                    <svg viewBox="0 0 24 24" aria-hidden="true">
                      <path d="M12 6v12M6 12h12" />
                    </svg>
                    再加一個
                  </button>
                </li>
              )}
            </ul>
            {!inGroup && (
              <>
                <p className="fc-lbl">數字哪來的</p>
                <SegmentedControl
                  label="來源"
                  items={[
                    { key: 'yes', label: '官方標示' },
                    { key: 'no', label: '粗估' },
                  ]}
                  value={verified ? 'yes' : 'no'}
                  disabled={busy}
                  onPick={(k) => setVerified(k === 'yes')}
                />
              </>
            )}
            {editing && (
              <div className="lib-edit-more fc-more">
                <button className="row-pill" type="button" disabled={busy} onClick={del}>
                  {confirmDel ? `確定刪掉「${editing.name}」` : '刪掉這一組'}
                </button>
                <span className="lib-del-note">記過的照樣寫得出名字、數字不變</span>
              </div>
            )}
          </>
        ) : (
          <>
            <div className="am-scopes" role="radiogroup" aria-label="套到哪">
              {choices.map((c, i) => (
                <button
                  key={c.scope}
                  className="am-scope"
                  type="button"
                  role="radio"
                  aria-checked={chosen === c}
                  disabled={busy || (shadow !== null && !overridesSame(c.scope, shadow))}
                  onClick={() => setScope(i)}
                >
                  <span className="am-rd" aria-hidden="true" />
                  <span className="tx">
                    <b>{c.label}</b>
                    <span>{scopeLine(c, food)}</span>
                  </span>
                </button>
              ))}
            </div>
            {shadow && (
              <p className="fc-note">
                這一樣原本的「{shadow.name}」（{scopeTag(shadow)}）會被這一組蓋過去；同名的只出套得最窄的那一組
              </p>
            )}
            {preview && (
              <p className="am-sum">
                以後記{food.name}，句子裡多一顆「{preview.tok}」：<br />
                <span className="num">{preview.cells}</span> 卡 · {verified ? '官方標示' : '粗估'}
              </p>
            )}
            <p className="fc-note">之後在食品庫那一樣的卡上看得到、改得到（「微調」那一段）。</p>
          </>
        )}
      </div>
      <div className="confirm-wrap">
        {err && (
          <p className="sheet-error" role="alert">
            {err}
          </p>
        )}
        <button
          className="pick-bar-btn"
          type="button"
          disabled={busy}
          onClick={(e) => {
            e.currentTarget.blur()
            next()
          }}
        >
          {busy ? '存檔中…' : mode.kind === 'group' && step === 'form' ? '下一步：套到哪' : '存下來'}
        </button>
      </div>
    </>
  )
}
