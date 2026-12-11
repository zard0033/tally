/* 一家店（spec「食品庫地基重做 段 3」3a，樣張 _design-sample/library-v3.html 乙③⑤）：同一個畫面兩種用法。
   - choose（從吃什麼的搜尋結果進來）：店頭寫店名、幾樣（店類是整理用的資訊，這裡不出）；每列跟吃什麼同一支（FitRow），照「最剛好」排，點了帶進記一筆這一餐。
   - maintain（從食品庫進來）：店頭多「記過 N 次」、舊名字「也叫 X ×」與「改店」；每列點了開那一樣的卡；最下面「在 X 加一樣」。
     改店在店頭原地展開：店名＋店類一排，下面寫改了會怎樣（storeEdit.planRename），併店寫兩家數字與「拆不回來」。
   頂列（返回、關閉）由呼叫端給：食品庫是子頁頂列，記一筆是 sheet 頭。 */
import { useState, type ReactNode } from 'react'
import FitRow from '@/components/FitRow'
import type { Food } from '@/lib/api'
import type { DecideRow } from '@/lib/decideMeal'
import type { Combo } from '@/lib/helpPick'
import { byCategory, type StoreEntry } from '@/lib/storeDirectory'
import type { RenamePlan } from '@/lib/storeEdit'
import { errMsg, friendlyError } from '@/lib/errors'

export const STORE_ICON = (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <path d="M4 9.5L5.6 5h12.8L20 9.5" />
    <path d="M4 9.5a2.67 2.67 0 0 0 5.33 0 2.67 2.67 0 0 0 5.34 0 2.67 2.67 0 0 0 5.33 0" />
    <path d="M5.5 12v7.5h13V12" />
    <path d="M10 19.5v-4.5h4v4.5" />
  </svg>
)
export const PLATE_ICON = (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <circle cx="12" cy="12" r="8" />
    <circle cx="12" cy="12" r="4.5" />
  </svg>
)

interface ChooseProps {
  mode: 'choose'
  top: ReactNode
  name: string
  /** 這家幾樣（含這一餐已經有的）。 */
  items: number
  /** 照最剛好排好的列（storeDirectory.storeChoices；這一餐已經有的已拿掉）。 */
  rows: readonly DecideRow[]
  onPick: (c: Combo) => void
}

interface MaintainProps {
  mode: 'maintain'
  top: ReactNode
  entry: StoreEntry<Food>
  /** 店類 chip 的選項（storeKinds）。 */
  kinds: readonly string[]
  /** 一列食物（呼叫端畫 LibFoodRow，類型存檔狀態在呼叫端）；count＝在這家記過幾次。 */
  row: (f: Food, count: number) => ReactNode
  /** 打的店名、選的店類 → 預覽；名字沒變是 null。 */
  plan: (name: string, kind: string | null) => RenamePlan | null
  /** 儲存（改名或併店走 plan；只改店類 plan 是 null）。丟錯就在編輯區寫原因。 */
  onSave: (name: string, kind: string | null, plan: RenamePlan | null) => Promise<void>
  onRemoveAlias: (alias: string) => Promise<void>
  /** 移除這家（沒東西也沒紀錄、有 stores 列才給）。 */
  onRemove: (() => Promise<void>) | null
  onAdd: () => void
  /** 併店的 5 秒復原窗還開著：先不能再改。 */
  locked: boolean
  /** 清單最底下（食藥署出處）。 */
  foot?: ReactNode
}

export default function StoreMenu(props: ChooseProps | MaintainProps) {
  if (props.mode === 'choose') return <Choose {...props} />
  return <Maintain {...props} />
}

function Choose({ top, name, items, rows, onPick }: ChooseProps) {
  return (
    <>
      {top}
      <div className="sd-mhead" data-mode="choose">
        <small>{items} 樣</small>
      </div>
      <div className="food-scroll" key="store-choose">
        {rows.length === 0 ? (
          <p className="find-empty">{name}的東西都已經在這一餐了</p>
        ) : (
          <ul className="dm-list sd-choose" aria-label={`${name}的`}>
            {rows.map((x) => (
              <li key={x.combo.key}>
                <FitRow row={x} onPick={() => onPick(x.combo)} />
              </li>
            ))}
          </ul>
        )}
      </div>
    </>
  )
}

function Maintain(props: MaintainProps) {
  const { top, entry, kinds, row, plan, onSave, onRemoveAlias, onRemove, onAdd, locked, foot } = props
  const loose = entry.name === null
  const name = entry.name ?? '不分店'
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(name)
  const [kind, setKind] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [aliasBusy, setAliasBusy] = useState<string | null>(null)

  function openEdit() {
    setDraft(name)
    setKind(null)
    setErr(null)
    setEditing(true)
  }
  const p = editing ? plan(draft, kind) : null
  const shownKind = kind ?? entry.kind
  const kindChanged = kind !== null && kind !== entry.kind
  const nothing = !p && !kindChanged
  async function save() {
    if (busy || nothing || p?.block) return
    setBusy(true)
    setErr(null)
    try {
      await onSave(draft, kind, p)
      setEditing(false)
    } catch (e) {
      setErr(friendlyError(errMsg(e)))
    } finally {
      setBusy(false)
    }
  }
  async function dropAlias(a: string) {
    setAliasBusy(a)
    setErr(null)
    try {
      await onRemoveAlias(a)
    } catch (e) {
      setErr(`「${a}」沒有拿掉：${friendlyError(errMsg(e))}`)
    } finally {
      setAliasBusy(null)
    }
  }

  const own = entry.foods.filter((f) => f.vendor !== null)
  const more = entry.foods.filter((f) => f.vendor === null)
  const aliases = entry.row?.aliases ?? []

  return (
    <>
      {top}
      <div className="sd-mhead" data-mode="maintain">
        {!loose && (
          <span className="sd-kind">
            {STORE_ICON}
            {entry.kind ?? '還沒定店類'}
          </span>
        )}
        <small>
          {entry.foods.length} 樣 · 記過 {entry.count} 次
        </small>
        {!loose && !editing && (
          <button className="sd-txt-btn" type="button" disabled={locked} onClick={openEdit}>
            改店
          </button>
        )}
      </div>
      {!loose && aliases.length > 0 && (
        <ul className="sd-also" aria-label={`${name}的舊名字`}>
          {aliases.map((a) => (
            <li key={a}>
              也叫 {a}
              <button type="button" aria-label={`不再把 ${a} 算成 ${name}`} disabled={locked || aliasBusy !== null} onClick={() => void dropAlias(a)}>
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  <path d="M7 7l10 10M17 7L7 17" />
                </svg>
              </button>
            </li>
          ))}
        </ul>
      )}
      {editing && (
        <div className="sd-sedit" role="group" aria-label={`改 ${name}`}>
          <div className="field-float">
            <input id="sd-name" type="text" placeholder=" " value={draft} maxLength={60} onChange={(e) => setDraft(e.target.value)} />
            <label htmlFor="sd-name">店名</label>
          </div>
          {/* 併進別家：店類留那一家的，不出店類（兩家都沒有才要選） */}
          {!p || !p.merge || p.needKind ? (
            <>
              <p className="sd-lbl">
                店類 <span>· 整家店的，不是某一樣的類型</span>
              </p>
              <div className="sd-kinds" role="group" aria-label="店類">
                {kinds.map((k) => (
                  <button key={k} className="chip" type="button" aria-pressed={shownKind === k} onClick={() => setKind(k)}>
                    {k}
                  </button>
                ))}
              </div>
            </>
          ) : null}
          <EditHint name={name} entry={entry} plan={p} kind={kindChanged ? kind : null} />
          {p?.block && (
            <p className="sd-block" role="alert">
              {p.block}
            </p>
          )}
          {err && (
            <p className="sheet-error" role="alert">
              {err}
            </p>
          )}
          <div className="lib-edit-actions">
            <button className="cancel-btn" type="button" onClick={() => setEditing(false)}>
              取消
            </button>
            <button
              className="pick-bar-btn"
              type="button"
              disabled={busy || nothing || !!p?.block}
              onClick={(e) => {
                e.currentTarget.blur()
                void save()
              }}
            >
              {busy ? '儲存中…' : p?.merge ? '併成一家' : '儲存'}
            </button>
          </div>
        </div>
      )}
      {!editing && err && (
        <p className="sheet-error sd-err" role="alert">
          {err}
        </p>
      )}
      <div className="settings sd-mlist">
        {loose ? (
          byCategory(entry.foods).map((g) => (
            <div className="lib-group" key={g.category ?? '未分類'}>
              <div className="lib-group-title">{g.category ?? '還沒分類'}</div>
              <ul className="lib-card">{g.foods.map((f) => row(f, entry.counts.get(f.id) ?? 0))}</ul>
            </div>
          ))
        ) : (
          <>
            {own.length > 0 && (
              <div className="lib-group">
                <div className="lib-group-title">{name}的</div>
                <ul className="lib-card">{own.map((f) => row(f, entry.counts.get(f.id) ?? 0))}</ul>
              </div>
            )}
            {more.length > 0 && (
              <div className="lib-group">
                <div className="lib-group-title">在{name}記過、不分店的</div>
                <ul className="lib-card">{more.map((f) => row(f, entry.counts.get(f.id) ?? 0))}</ul>
              </div>
            )}
            {entry.foods.length === 0 && <p className="muted sd-only-records">食品庫裡沒有{name}的東西{entry.count > 0 ? `，只有 ${entry.count} 筆紀錄` : ''}</p>}
          </>
        )}
        <button className="sd-addrow" type="button" onClick={onAdd}>
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M12 5v14M5 12h14" />
          </svg>
          {loose ? '加一樣不分店的' : `在${name}加一樣`}
        </button>
        {onRemove && (
          <button className="sd-remove" type="button" disabled={locked} onClick={() => void onRemove().catch((e: unknown) => setErr(friendlyError(errMsg(e))))}>
            移除這家
          </button>
        )}
        {foot}
      </div>
    </>
  )
}

/** 改了會怎樣（儲存旁那一段）：改店類寫打店類找得到幾樣；改名寫幾樣、幾筆紀錄、叫法一起換；併店寫兩家數字與「拆不回來」。 */
function EditHint({ name, entry, plan, kind }: { name: string; entry: StoreEntry<Food>; plan: RenamePlan | null; kind: string | null }) {
  if (plan?.merge) {
    const { from, into } = plan.merge
    return (
      <p className="sd-hint sd-merge" role="status">
        <b>{from.name}</b>（{from.items} 樣、{from.records} 筆紀錄）會併進 <b>{into.name}</b>（{into.items} 樣、{into.records} 筆紀錄），變成一家，<b>拆不回來</b>。
        {from.name}留下來當 {into.name} 的另一個名字。按了 5 秒內可以復原。
      </p>
    )
  }
  if (plan) {
    return (
      <p className="sd-hint" role="status">
        {entry.foods.length} 樣與 {entry.count} 筆紀錄的店家一起改成 <b>{plan.newName}</b>
        {plan.aliases.length > 0 && <>，叫法改成「{plan.aliases.slice(0, 3).join('」「')}」{plan.aliases.length > 3 ? ` 等 ${plan.aliases.length} 個` : ''}</>}。
        {name}留下來當另一個名字，打它照樣算這家。
      </p>
    )
  }
  if (kind) {
    return (
      <p className="sd-hint" role="status">
        選了之後打「{kind}」也找得到{name}的 {entry.foods.length} 樣。
      </p>
    )
  }
  return null
}
