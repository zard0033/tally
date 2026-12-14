/* 一張卡（spec「食品庫地基重做 段 3」3a，樣張 _design-sample/library-v3.html 乙④）：點一樣東西開一張近全高的卡，往下捲就是全部。
   取代 v2.147 起的「點列＝就地展開編輯」。欄位沿用 FoodFormFields（品名、店家、一份的數字、來源與叫法——「來源、別名」一打開就展開）；
   下面接店家那一行（店類是店的，只顯示；點了回那家；不分店寫在哪幾家記過）、類型（點了出 16 格圖示）、以此為範本新增、刪除（有 N 筆紀錄）。
   欄位順序跟 spec 的「品名 → 叫法 → 店家 → 類型 → 一份的數字 → 來源」不同：表單元件自己的版面（品名＋店家一排、數字、來源與叫法收在最後）先照舊，
   卡上只多了店家那一行與類型。查重、刪除與 5 秒復原照舊，存檔與刪除由呼叫端做（換店家要先補紀錄的店家）。
   「微調」一段（3b，樣張乙④）：這一樣按得到的每一組，寫套到哪；內建的只能看，自己加的點了在卡裡換頁改、刪（AddModGroup），最下面「加一組選項」。 */
import { useEffect, useRef, useState } from 'react'
import AddModGroup, { type AddModMode } from '@/components/AddModGroup'
import CategoryIcon from '@/components/CategoryIcon'
import FoodFormFields from '@/components/FoodFormFields'
import SpringSheet, { SheetGrabZone } from '@/components/SpringSheet'
import type { Food, NewFood } from '@/lib/api'
import { MEAL_TYPE_CATEGORIES, SIDE_CATEGORIES, type FoodCategory } from '@/lib/categories'
import { errMsg, friendlyError } from '@/lib/errors'
import { foodToForm, validateFoodForm, type FoodForm } from '@/lib/foodForm'
import { duplicateCheck, foodLabel } from '@/lib/foodMatch'
import { cardModGroups, withCustomMods, type KindOf, type ModEdits, type ModLib } from '@/lib/customMods'
import { num } from '@/lib/formulas'
import { STORE_ICON } from './StoreMenu'

/** 卡上店家那一行要的：這一樣掛的店（屬於的那家，或不分店時記過的那幾家）。 */
export interface CardStore {
  key: string
  name: string
  kind: string | null
}

interface Props {
  /** 開著的那一樣；null＝收起。 */
  food: Food | null
  onClose: () => void
  /** 查重用的食品庫（已換成正式店名）。 */
  foods: readonly Food[]
  vendorOptions: string[]
  /** 屬於的那家（不分店是 null）。 */
  store: CardStore | null
  /** 不分店的：在哪幾家記過（或叫法掛在哪幾家）。 */
  seenAt: readonly CardStore[]
  onGoStore: (key: string) => void
  /** 畫的類型（存檔中是剛選的那個）。 */
  category: FoodCategory | null
  onCategory: (c: FoodCategory) => void
  /** 有幾筆紀錄；還沒讀到或讀不到是 null（不寫）。 */
  records: number | null
  /** 打的店家換成正式店名（舊名字 7-11 → 7-ELEVEN）：查重跟存檔看同一個名字。 */
  canon: (name: string) => string
  /** 併店等著送：不給存、不給刪（存了或刪了會蓋掉併店的復原）。 */
  locked: boolean
  onSave: (food: Food, patch: NewFood) => Promise<void>
  onTemplate: (draft: Food) => void
  onDelete: (food: Food) => void
  /** 自己加的選項；讀不到是 null（微調一段只列內建的、不給加）。 */
  modLib: ModLib | null
  modEdits: ModEdits
  /** 店名 → 店類（「這種店的東西」）；店家讀不到是 null。 */
  kindOf: KindOf
}

export default function FoodCard(props: Props) {
  const { food, onClose, foods, vendorOptions, store, seenAt, onGoStore, category, onCategory, records, canon, locked, onSave, onTemplate, onDelete, modLib, modEdits, kindOf } = props
  const sheetRef = useRef<HTMLDivElement | null>(null)
  const [form, setForm] = useState<FoodForm | null>(null)
  const [openFor, setOpenFor] = useState<number | null>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [typeOpen, setTypeOpen] = useState(false)
  /** 收起中照樣畫著最後那一樣（退場動畫期間卡不能變空白）。 */
  const [shown, setShown] = useState<Food | null>(food)
  /** 卡裡換到加選項、改一組那一頁；null＝卡本身。 */
  const [modPage, setModPage] = useState<AddModMode | null>(null)
  /** 加完、改完、刪完那一行（微調一段下面）。 */
  const [modNote, setModNote] = useState<string | null>(null)
  /** 換頁後焦點接到哪（下一輪畫完才接）。 */
  const focusRef = useRef<string | null>(null)
  useEffect(() => {
    const sel = focusRef.current
    if (!sel) return
    focusRef.current = null
    sheetRef.current?.querySelector<HTMLElement>(sel)?.focus({ preventScroll: true })
  })
  // 換了一樣（或重開）就從那一樣重新填表
  if (food && food.id !== openFor) {
    setOpenFor(food.id)
    setShown(food)
    setForm(foodToForm(food))
    setErr(null)
    setBusy(false)
    setTypeOpen(false)
    setModPage(null)
    setModNote(null)
  }
  if (!food && openFor !== null) setOpenFor(null)

  const f = food ?? shown
  const draft = form ?? (f ? foodToForm(f) : null)
  /* 微調一段、加選項頁的「一份幾卡 ↔ 倍數」：表上的數字合法就照表上的（改了還沒存也跟著），不合法照存好的（review） */
  const modTarget = f ? withCustomMods(f, modLib, kindOf) : null
  const typed = draft ? validateFoodForm(draft) : null
  const modBase =
    typed && 'food' in typed
      ? { kcal: typed.food.kcal, protein: typed.food.protein, fat: typed.food.fat, carb: typed.food.carb }
      : f ? { kcal: num(f.kcal), protein: num(f.protein), fat: num(f.fat), carb: num(f.carb) } : null
  const modGroups = modTarget && modBase ? cardModGroups(modTarget, modBase) : []
  const openModPage = (m: AddModMode) => {
    setModNote(null)
    setModPage(m)
    focusRef.current = '.libp-head .back-btn'
  }
  const closeModPage = (note: string | null, key: string | null) => {
    setModPage(null)
    setModNote(note)
    focusRef.current = key ? `.fc-mods [data-key="${key}"]` : '.fc-mods-add'
  }
  /** 只在改了品名、店家或別名時查重（同就地編輯：改數字不查，舊資料裡本來就重複的兩筆才改得了數字）。 */
  const dup = (() => {
    if (!f || !draft) return { block: null, note: null }
    const vendor = draft.vendor.trim() ? canon(draft.vendor) : null
    const renamed = draft.name.trim() !== f.name || vendor !== f.vendor || draft.aliases.join('、') !== f.aliases.join('、')
    return renamed ? duplicateCheck({ name: draft.name, vendor, aliases: draft.aliases }, foods, f.id) : { block: null, note: null }
  })()

  async function save() {
    if (!f || !draft || busy || locked || dup.block) return
    const validated = validateFoodForm(draft)
    if ('error' in validated) return setErr(validated.error)
    setBusy(true)
    setErr(null)
    try {
      await onSave(f, validated.food)
      onClose()
    } catch (e) {
      setErr(friendlyError(errMsg(e)))
    } finally {
      setBusy(false)
    }
  }

  const title = '改這一樣'
  const closeBtn = (
    <button className="icon-btn" type="button" aria-label="關閉" onClick={onClose}>
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M6 6l12 12M18 6L6 18" />
      </svg>
    </button>
  )
  return (
    <SpringSheet open={food !== null} onClose={onClose} label={modPage ? '加選項' : title} screen="food-card" initialFocus={sheetRef} popupRef={sheetRef}>
      {!modPage && (
        <SheetGrabZone className="sheet-head">
          <span className="sheet-title">{title}</span>
          {closeBtn}
        </SheetGrabZone>
      )}
      {f && draft && modPage && modTarget && modBase && (
        <AddModGroup
          mode={modPage}
          food={{ ...modTarget, base: modBase }}
          foods={foods}
          kindOf={kindOf}
          edits={modEdits}
          backLabel="這一樣"
          close={closeBtn}
          onBack={() => closeModPage(null, modPage.kind === 'edit' ? `x${modPage.group.id}` : null)}
          onDone={(r) => closeModPage(r.note, r.key || null)}
        />
      )}
      {f && draft && !modPage && (
        <>
          <div className="form-wrap fc-body">
            {/* key：換一樣就重掛，「來源、別名」回到展開 */}
            <FoodFormFields key={f.id} form={draft} onChange={setForm} idPrefix="le-" vendorOptions={vendorOptions} portalContainer={sheetRef} moreOpenInitially />
            <p className="fc-lbl">店家</p>
            <div className="fc-shop">
              {store ? (
                <button className="fc-shop-now" type="button" aria-label={`看 ${store.name} 全部`} onClick={() => onGoStore(store.key)}>
                  <span className="sd-tile is-sm">{STORE_ICON}</span>
                  <span className="tx">
                    <b>{store.name}</b>
                    <span>{store.kind ? `店類 ${store.kind}` : '還沒定店類'}</span>
                  </span>
                  <svg className="fc-go" viewBox="0 0 24 24" aria-hidden="true">
                    <path d="M9 6l6 6-6 6" />
                  </svg>
                </button>
              ) : (
                <div className="fc-shop-loose">
                  <span>不分店{seenAt.length ? ' · 在這幾家記過：' : ''}</span>
                  {seenAt.map((s) => (
                    <button key={s.key} className="fc-st" type="button" onClick={() => onGoStore(s.key)}>
                      {s.name}
                      {s.kind && <small>{s.kind}</small>}
                    </button>
                  ))}
                </div>
              )}
              <p className="fc-note">要換店家改上面「店家」那一欄；店類是整家店的，到那家改。</p>
            </div>
            <p className="fc-lbl">類型</p>
            <button className="fc-type" type="button" aria-expanded={typeOpen} aria-label={`類型：${category ?? '未分類'}，改類型`} onClick={() => setTypeOpen((o) => !o)}>
              <CategoryIcon category={category} size={32} decorative />
              <b>{category ?? '未分類'}</b>
              <span className="h">{typeOpen ? '收起' : '點了換一個'}</span>
            </button>
            {typeOpen && (
              <div className="fc-tgrid" role="group" aria-label="選類型">
                {[...MEAL_TYPE_CATEGORIES, ...SIDE_CATEGORIES].map((c) => (
                  <button
                    key={c}
                    className="fc-tc"
                    type="button"
                    aria-pressed={category === c}
                    onClick={() => {
                      onCategory(c)
                      setTypeOpen(false)
                    }}
                  >
                    <CategoryIcon category={c} size={32} decorative />
                    {c}
                  </button>
                ))}
              </div>
            )}
            <p className="fc-lbl">
              微調<span className="fc-lbl-note"> · 記的時候按得到</span>
            </p>
            <ul className="fc-mods" aria-label="微調">
              {modGroups.map((g) => {
                const body = (
                  <>
                    <span className="fc-mg-t">
                      {g.name}
                      <span className={g.groupId === null ? 'fc-tag' : 'fc-tag is-mine'}>{g.tag}</span>
                    </span>
                    <span className="fc-mg-o">
                      {g.options.map((o, i) => (
                        <span key={o.label}>
                          {i > 0 && ' · '}
                          {o.label}
                          {o.delta && <b className="num"> {o.delta}</b>}
                        </span>
                      ))}
                    </span>
                  </>
                )
                const own = g.groupId !== null ? modTarget?.custom?.groups.find((x) => x.id === g.groupId) : undefined
                return (
                  <li key={g.key}>
                    {own ? (
                      <button className="fc-mg" type="button" data-key={g.key} aria-label={`改「${g.name}」`} onClick={() => openModPage({ kind: 'edit', group: own })}>
                        {body}
                        <svg className="fc-go" viewBox="0 0 24 24" aria-hidden="true">
                          <path d="M9 6l6 6-6 6" />
                        </svg>
                      </button>
                    ) : (
                      <div className="fc-mg">{body}</div>
                    )}
                  </li>
                )
              })}
              {modLib && (
                <li>
                  <button className="fc-mods-add" type="button" onClick={() => openModPage({ kind: 'group' })}>
                    <svg viewBox="0 0 24 24" aria-hidden="true">
                      <path d="M12 6v12M6 12h12" />
                    </svg>
                    加一組選項
                  </button>
                </li>
              )}
              {!modLib && !modGroups.length && <li className="fc-mg fc-mg-none">沒有微調</li>}
            </ul>
            {modNote && (
              <p className="mt-saved" role="status">
                {modNote}
              </p>
            )}
            <div className="lib-edit-more fc-more">
              {/* 用卡上正在編的值當範本；草稿不合法就用存好的 */}
              <button
                className="row-pill"
                type="button"
                aria-label={`以 ${f.name} 為範本新增`}
                onClick={() => {
                  const v = validateFoodForm(draft)
                  onTemplate('error' in v ? f : { ...f, ...v.food })
                }}
              >
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  <rect x="8" y="8" width="12" height="12" rx="2" />
                  <path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2" />
                </svg>
                以此為範本新增
              </button>
              {/* 刪除不跳確認：有 5 秒復原。旁邊寫有幾筆紀錄——刪了紀錄還在（名字抄進紀錄），但以後不會再出現在常吃、搜尋 */}
              <button className="row-pill" type="button" aria-label={`刪除 ${f.name}`} disabled={locked} onClick={() => onDelete(f)}>
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  <path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1l1-12M9 7V4h6v3" />
                </svg>
                刪除
              </button>
              {records !== null && <span className="lib-del-note">{records ? `有 ${records} 筆紀錄` : '沒有紀錄'}</span>}
            </div>
          </div>
          <div className="confirm-wrap fc-bar">
            {dup.block ? (
              <div className="dup-block" role="alert">
                <span>食品庫已有「{foodLabel(dup.block)}」</span>
              </div>
            ) : dup.note ? (
              <p className="dup-note">
                食品庫已有{dup.note.vendor ? ` ${dup.note.vendor} 的` : ''}「{dup.note.name}」，不同店家照樣可以存
              </p>
            ) : null}
            {err && (
              <p className="sheet-error" role="alert">
                {err}
              </p>
            )}
            {locked && <p className="dup-note">併店送出後才能存</p>}
            <div className="lib-edit-actions">
              <button className="cancel-btn" type="button" onClick={onClose}>
                取消
              </button>
              {/* 手機上按下就立刻 disabled 的按鈕 :active 會卡住（使用者 2026-08-04 真機回報）：點下當下先 blur */}
              <button
                className="pick-bar-btn"
                type="button"
                disabled={busy || locked || dup.block !== null}
                onClick={(e) => {
                  e.currentTarget.blur()
                  void save()
                }}
              >
                {busy ? '儲存中…' : '儲存'}
              </button>
            </div>
          </div>
        </>
      )}
    </SpringSheet>
  )
}
