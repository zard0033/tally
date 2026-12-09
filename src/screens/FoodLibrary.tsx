/* 食品庫管理頁：搜尋／店家分組／就地編輯／以現有食物為範本新增／刪除＋復原／FAB 新增。
   v2.147（子頁換皮 B，使用者 2026-11-20 核可）：列內三顆圖示鈕收掉——
   **點列＝展開就地編輯**，「以此為範本新增」「刪除」放進展開區的操作列；列尾放熱量（找食物時要看的數字）。
   列首是類型圖示（v2.120 的類型標籤改畫成圖示），透明的原生 select 疊在上面，點了從固定清單改；改過的 AI 不再覆蓋。

   刪除（段 2 乙，v2.185；取代封存）照抄 App.tsx 的 intake 刪除那套：畫面樂觀藏起那一列，真正的 DELETE 延後 5 秒才送——
   刪除不可逆，要留一個「還沒真的發生」的窗口，復原只是把那一列放回來、不打網路。5 秒到、刪下一筆、
   切走 App（pagehide／visibilitychange）或離開這頁時才結清。指著它的紀錄由資料庫 trigger 抄好名字，不跟著刪。
   ponytail: 跟 App.tsx 一樣送的是普通 fetch，關分頁時可能被中止——那筆食物就沒刪成，下次進來它還在，再刪一次就好
   （刻意選的失敗方向：反過來先刪、復原時重建，復原失敗就丟了資料，而且重建的 id 跟紀錄接不回去）。 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { RESTORE_ICON } from '@/components/archiveIcons'
import CategoryIcon from '@/components/CategoryIcon'
import EmptyNote from '@/components/EmptyNote'
import FoodFormFields from '@/components/FoodFormFields'
import { Skel, SkelBlock } from '@/components/Skeleton'
import SpringSheet, { SheetGrabZone } from '@/components/SpringSheet'
import SubPageTop from '@/components/SubPageTop'
import { listIntakeFoodIds, listIntakeFoodKcal, scanLabel, type Food, type NewFood } from '@/lib/api'
import { FALLBACK_CATEGORY, MEAL_TYPE_CATEGORIES, SIDE_CATEGORIES, categoryOf, normalizeCategory, type FoodCategory } from '@/lib/categories'
import { localDate, shiftDate } from '@/lib/dates'
import { errMsg, friendlyError } from '@/lib/errors'
import { BLANK_FOOD_FORM, foodMatches, foodToForm, groupByVendor, validateFoodForm, vendorOptionsOf, type FoodForm } from '@/lib/foodForm'
import { countByFood, kcalByFood, rankUnverified, sourceTag } from '@/lib/foodSource'
import { duplicateCheck, foodLabel, type DuplicateCheck } from '@/lib/foodMatch'

export interface FoodLibraryProps {
  /** 食品庫（App 既有 state）。 */
  foods: Food[]
  onCreateFood: (food: NewFood) => Promise<Food>
  onUpdateFood: (id: number, patch: Partial<NewFood>) => Promise<void>
  /** 真的 DELETE；成功後 App 的 foods 拿掉它。identity 要穩定（結清 effect 依賴它）。 */
  onDeleteFood: (id: number) => Promise<void>
  onSetCategory: (id: number, category: FoodCategory) => Promise<void>
  onBack: () => void
}

/** 刪除的復原窗（同今日頁刪品項的 UNDO_MS）。 */
const DELETE_UNDO_MS = 5000

const CHEV = <svg className="lib-chev" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6l6 6-6 6" /></svg>

export default function FoodLibrary(props: FoodLibraryProps) {
  const { foods, onCreateFood, onUpdateFood, onDeleteFood, onSetCategory, onBack } = props

  const [query, setQuery] = useState('')
  const [hiddenIds, setHiddenIds] = useState<Set<number>>(new Set())
  const [editingId, setEditingId] = useState<number | null>(null)
  const [editForm, setEditForm] = useState<FoodForm>(BLANK_FOOD_FORM)
  const [editBusy, setEditBusy] = useState(false)
  const [editErr, setEditErr] = useState<string | null>(null)

  /* 新增／範本新增走 sheet（v2.29），不再是整頁 view——同 LogSheet 的「新增食物」，
     底下的清單留在原地，關掉就回到剛才捲到的位置。 */
  const [addOpen, setAddOpen] = useState(false)
  /** 辨識中鎖住關閉（關閉鈕 ＋ 下滑）——誤關的代價是那張照片白拍。 */
  const [scanBusy, setScanBusy] = useState(false)
  const addSheetRef = useRef<HTMLDivElement | null>(null)
  const [addForm, setAddForm] = useState<FoodForm>(BLANK_FOOD_FORM)
  const [addSourceName, setAddSourceName] = useState<string | null>(null)
  const [addBusy, setAddBusy] = useState(false)
  const [addErr, setAddErr] = useState<string | null>(null)

  /* 改類型：送出中先顯示選的那個，失敗退回並在那一列下面講原因。 */
  const [catBusy, setCatBusy] = useState<{ id: number; category: FoodCategory } | null>(null)
  const [catErr, setCatErr] = useState<{ id: number; msg: string } | null>(null)

  /* 刪除：pendingRef 是還沒送出的那一筆（同時只有一筆，刪下一筆先結清前一筆）；undo 是提示要不要畫。 */
  const [undo, setUndo] = useState<{ food: Food } | null>(null)
  const pendingRef = useRef<Food | null>(null)
  const undoTimer = useRef<number | undefined>(undefined)
  const [delErr, setDelErr] = useState<string | null>(null)

  /* 「有 N 筆紀錄」：進這頁讀一次所有指著食物的紀錄、前端照 food_id 數（全部才幾百列）。
     讀到之前或讀不到就不寫這行——寫 0 會讓人以為刪了沒影響。 */
  const [records, setRecords] = useState<Map<number, number> | null>(null)
  useEffect(() => {
    void listIntakeFoodIds()
      .then((rows) => setRecords(countByFood(rows)))
      .catch((e) => console.warn('[食品庫] 紀錄筆數讀不到，刪除旁先不寫筆數', e))
  }, [])

  /* 「粗估」篩選（v2.153 起；2026-11-23 起叫「粗估」，原「沒查證過」）：只在使用中分頁、只列粗估的，依近 90 天吃掉的熱量排。
     近 90 天的 intake 第一次打開才撈（約 300 列），不是每次進食品庫都撈。撈失敗就照品名排、講一句。 */
  const [unverified, setUnverified] = useState(false)
  /* 「其他」篩選（v2.186）：只列 AI 判不出、落在「其他」的，給使用者逐筆用類型下拉改；改完那列就離開清單——
     展開編輯中的那列例外，收起才離開（不然草稿跟著整列不見）。 */
  const [otherOnly, setOtherOnly] = useState(false)
  const [eaten, setEaten] = useState<Map<number, number> | 'error' | null>(null)
  const eatenFetchedRef = useRef(false)
  useEffect(() => {
    if (!unverified || eatenFetchedRef.current) return
    eatenFetchedRef.current = true
    void listIntakeFoodKcal(shiftDate(localDate(), -90))
      .then((rows) => setEaten(kcalByFood(rows)))
      .catch(() => {
        // 放掉旗標：關掉再打開「粗估」會再撈一次，不必離開畫面
        eatenFetchedRef.current = false
        setEaten('error')
      })
  }, [unverified])

  function openEdit(f: Food) {
    setEditingId(f.id)
    setEditForm(foodToForm(f))
    setEditErr(null)
  }

  /** 編輯時查重：只在改了品名、店家或別名時查（改數字不查——不然舊資料裡本來就重複的兩筆，哪一筆都改不了數字）。 */
  function editDupOf(f: Food): DuplicateCheck<Food> {
    const vendor = editForm.vendor.trim() || null
    const renamed = editForm.name.trim() !== f.name || vendor !== f.vendor || editForm.aliases.join('、') !== f.aliases.join('、')
    return renamed ? duplicateCheck({ name: editForm.name, vendor, aliases: editForm.aliases }, foods, f.id) : { block: null, note: null }
  }

  async function saveEdit(id: number) {
    const self = foods.find((x) => x.id === id)
    if (editBusy || (self && editDupOf(self).block)) return
    const validated = validateFoodForm(editForm)
    if ('error' in validated) return setEditErr(validated.error)
    setEditBusy(true)
    setEditErr(null)
    try {
      await onUpdateFood(id, validated.food)
      setEditingId(null)
      setEditBusy(false)
    } catch (e) {
      setEditBusy(false)
      setEditErr(friendlyError(errMsg(e)))
    }
  }

  async function setCategory(f: Food, category: FoodCategory) {
    setCatBusy({ id: f.id, category })
    setCatErr(null)
    try {
      await onSetCategory(f.id, category)
    } catch (e) {
      setCatErr({ id: f.id, msg: friendlyError(errMsg(e)) })
    } finally {
      setCatBusy((cur) => (cur?.id === f.id ? null : cur))
    }
  }

  const unhide = useCallback((id: number) => {
    setHiddenIds((prev) => {
      const next = new Set(prev)
      next.delete(id)
      return next
    })
  }, [])

  /* 結清待刪：送出真的 DELETE。成功後 App 已把它濾出 foods，隱藏功成身退（同一輪 render 一起換，不閃）；
     失敗就放回來、講一句。只依賴穩定的東西：identity 一換，下面結清 effect 的 cleanup 就會偷跑一次結清（App.tsx 同一個坑）。 */
  const commitDelete = useCallback(async () => {
    const p = pendingRef.current
    if (!p) return
    pendingRef.current = null
    window.clearTimeout(undoTimer.current)
    setUndo(null)
    try {
      await onDeleteFood(p.id)
      unhide(p.id)
    } catch (e) {
      /* 離開頁面或切走 App 時才送的刪除失敗，setDelErr 落在已卸載的元件上看不到；至少留一筆 log */
      console.warn('[食品庫] 刪除失敗，食物還在', p.id, e)
      unhide(p.id)
      setDelErr(`刪不掉「${p.name}」：${friendlyError(errMsg(e))}`)
    }
  }, [onDeleteFood, unhide])

  function remove(f: Food) {
    // 同一列連點直接忽略；前一筆還在窗裡就先結清它（同時只維護一筆待刪，同今日頁）
    if (pendingRef.current?.id === f.id) return
    if (pendingRef.current) void commitDelete()
    pendingRef.current = f
    setDelErr(null)
    setHiddenIds((prev) => new Set(prev).add(f.id))
    // 收起編輯區：復原後不帶舊草稿復活
    setEditingId((cur) => (cur === f.id ? null : cur))
    setUndo({ food: f })
    window.clearTimeout(undoTimer.current)
    undoTimer.current = window.setTimeout(() => void commitDelete(), DELETE_UNDO_MS)
  }

  /** 復原：還沒送出，放回來就好，不打網路。 */
  function undoDelete() {
    const p = pendingRef.current
    if (!p) return
    pendingRef.current = null
    window.clearTimeout(undoTimer.current)
    setUndo(null)
    unhide(p.id)
  }

  /* 切走 App（iOS Safari 不保證跑 beforeunload，pagehide 與 visibilitychange 是它比較認的兩個）或離開這頁時結清，
     不留一筆「看起來刪了、其實沒送」的。 */
  useEffect(() => {
    const onHidden = () => {
      if (document.visibilityState === 'hidden') void commitDelete()
    }
    const flush = () => void commitDelete()
    window.addEventListener('pagehide', flush)
    document.addEventListener('visibilitychange', onHidden)
    return () => {
      window.removeEventListener('pagehide', flush)
      document.removeEventListener('visibilitychange', onHidden)
      flush()
    }
  }, [commitDelete])

  /* v2.29 之前食品庫的店家是純 text input，沒有自動完成——同一件事從「記一筆」進去能搜、
     從這裡進去不能，是能力差異不是風格差異，一併補上。去重排序的規則走 lib 的共用函式，
     不在這裡再寫一份（precommit-review 抓到過一次）。 */
  const vendorOptions = useMemo(() => vendorOptionsOf(foods), [foods])

  function openAdd(prefill: Food | null) {
    /* 以範本新增是一筆新的食物：來源跟著範本（使用者 2026-11-23），別名不複製
       ——兩筆共用同一個別名，估一筆查食品庫時就對到兩筆（v2.153 review）。 */
    setAddForm(prefill ? { ...foodToForm(prefill), aliases: [] } : BLANK_FOOD_FORM)
    setAddSourceName(prefill ? prefill.name : null)
    setAddErr(null)
    setAddOpen(true)
  }

  /* 新增時查重（spec「食品庫改版」AC 13）：同店家同品名（或別名）擋下；只有品名一樣、店家不同一行提醒、照樣能存。邊打邊算。
     食品庫這裡只講一句、不給「改用那筆」（這裡是在管食品庫，不是在記一餐）。 */
  const addDup = duplicateCheck({ name: addForm.name, vendor: addForm.vendor.trim() || null, aliases: addForm.aliases }, foods)

  async function submitAdd() {
    if (addBusy || addDup.block) return
    const validated = validateFoodForm(addForm)
    if ('error' in validated) return setAddErr(validated.error)
    setAddBusy(true)
    setAddErr(null)
    try {
      await onCreateFood(validated.food)
      setAddOpen(false)
      setAddBusy(false)
    } catch (e) {
      setAddBusy(false)
      setAddErr(friendlyError(errMsg(e)))
    }
  }

  /** 查重的提示：擋下是一個淡藍框，提醒是一行小字。 */
  function renderDup(d: DuplicateCheck<Food>) {
    if (d.block) return <div className="dup-block" role="alert"><span>食品庫已有「{foodLabel(d.block)}」</span></div>
    if (d.note) return <p className="dup-note">食品庫已有{d.note.vendor ? ` ${d.note.vendor} 的` : ''}「{d.note.name}」，不同店家照樣可以存</p>
    return null
  }

  const addTitle = addSourceName ? `以「${addSourceName}」為範本新增` : '新增食物'

  /* 新增／範本新增的 sheet，與 LogSheet 同為 SpringSheet（B1b；原為 vaul）。位置與鍵盤處理沿用
     app.css `.sheet` 那段（`--kb`／`--vvtop`）。

     `locked={scanBusy}`：辨識中鎖住關閉。只擋關閉鈕沒用——下滑、Escape、點 scrim 都會關，
     而誤關的代價是那張照片白拍。函式端 45 秒逾時保證最壞情況不會被關太久。 */
  const addSheet = (
    <SpringSheet open={addOpen} onClose={() => setAddOpen(false)} label={addTitle} screen="food-add-sheet" initialFocus={addSheetRef} popupRef={addSheetRef} locked={scanBusy}>
      <SheetGrabZone className="sheet-head">
        <span className="sheet-title">{addTitle}</span>
        <button className="icon-btn" type="button" aria-label="關閉" disabled={scanBusy} onClick={() => setAddOpen(false)}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
        </button>
      </SheetGrabZone>
      <div className="form-wrap">
        {addSourceName && <p className="note" style={{ marginBottom: 'var(--s-4)' }}>存成一筆新的食物，原先的「{addSourceName}」不會異動。</p>}
        <FoodFormFields
          form={addForm}
          onChange={setAddForm}
          idPrefix="lf-"
          vendorOptions={vendorOptions}
          portalContainer={addSheetRef}
          vendorAutoFocus={!!addSourceName}
          onScan={scanLabel}
          onBusyChange={setScanBusy}
        />
      </div>
      <div className="confirm-wrap">
        {renderDup(addDup)}
        {addErr && <p className="sheet-error" role="alert">{addErr}</p>}
        {/* scanBusy：確認鈕在 fieldset 之外（confirm-wrap 是 form-wrap 的兄弟節點），鎖不到。
            辨識中送出會建立一筆用舊值組出來的食物。 */}
        <button className="pick-bar-btn" type="button" disabled={addBusy || scanBusy || addDup.block !== null} onClick={() => void submitAdd()}>
          {addBusy ? '加入中…' : '加入食品庫'}
        </button>
      </div>
    </SpringSheet>
  )

  // hiddenIds：待刪與 DELETE 送出中的樂觀隱藏集合
  const visible = foods.filter(
    (f) => !hiddenIds.has(f.id) && foodMatches(f, query) && (!otherOnly || f.id === editingId || categoryOf(f.category) === FALLBACK_CATEGORY),
  )
  const unverifiedOn = unverified
  const eatenMap = eaten instanceof Map ? eaten : new Map<number, number>()
  /* 粗估：不分店家，一張卡照「吃最多的在前」排——分組會把排序打散。90 天還在撈時先不出清單（骨架）。 */
  const groups = unverifiedOn
      ? eaten === null
        ? null
        : (() => {
            const ranked = rankUnverified(visible, eatenMap)
            return ranked.length ? [{ vendor: '粗估・近 90 天吃最多的在前', items: ranked }] : []
          })()
      : groupByVendor(visible)
  const editorShown = visible.some((f) => f.id === editingId)

  return (
    <div className="main" data-screen="food-library" style={{ position: 'relative' }}>
      <SubPageTop title="食品庫管理" backLabel="返回設定" onBack={onBack} />

      <div className="search-wrap">
        <div className="search-box">
          <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="6" /><path d="M20 20l-4-4" /></svg>
          <input type="text" placeholder="搜尋品名或店家" aria-label="搜尋食品庫" value={query} onChange={(e) => setQuery(e.target.value)} />
        </div>
      </div>

      {/* 「其他」「粗估」都是開關不是分頁（spec 決定，review B3）：aria-pressed，靠右；兩個可以同時開 */}
      <div className="tabrow" role="group" aria-label="食品庫篩選">
        <button className="chip lib-other" type="button" aria-pressed={otherOnly} onClick={() => setOtherOnly((v) => !v)}>其他</button>
        <button className="chip lib-unverified" type="button" aria-pressed={unverified} onClick={() => setUnverified((v) => !v)}>粗估</button>
      </div>
      {unverifiedOn && eaten === 'error' && <p className="muted lib-unverified-note" role="status">近 90 天的紀錄沒撈到，先照品名排</p>}
      {delErr && <p className="sheet-error lib-del-err" role="alert">{delErr}</p>}

      <div className="settings" style={{ paddingTop: 'var(--s-2)', paddingBottom: 96 }}>
        {groups === null ? (
          /* 一張店家卡、五列，列高同真的食物列（類型圖示＋品名＋類型＋熱量） */
          <SkelBlock className="lib-group">
            <div className="lib-group-title"><Skel w="4em" h="10px" /></div>
            <div className="lib-card">
              {['45%', '60%', '38%', '52%', '44%'].map((w, i) => (
                <div key={i} className="lib-row skel-row lib-skel-row">
                  <Skel h="40px" round />
                  <span className="lib-skel-txt"><Skel w={w} /><Skel w="3em" h="10px" /></span>
                  <Skel w="2.4em" />
                </div>
              ))}
            </div>
          </SkelBlock>
        ) : groups.length === 0 && !query.trim() && otherOnly && unverifiedOn ? (
          <p className="muted">「其他」裡沒有粗估的</p>
        ) : groups.length === 0 && !query.trim() && otherOnly ? (
          <p className="muted">「其他」裡沒有東西，每一樣都有類型了</p>
        ) : groups.length === 0 && !query.trim() && unverifiedOn ? (
          <p className="muted">沒有粗估的了，每一樣都是官方標示</p>
        ) : groups.length === 0 && !query.trim() ? (
          <EmptyNote art="bowl">食品庫還是空的</EmptyNote>
        ) : groups.length === 0 ? (
          <p className="muted">找不到「{query.trim()}」</p>
        ) : (
          groups.map((g) => (
            <div className="lib-group" key={g.vendor}>
              <div className="lib-group-title">{g.vendor}</div>
              <ul className="lib-card">
                {g.items.map((f) => {
                  const cat = catBusy?.id === f.id ? catBusy.category : categoryOf(f.category)
                  return (
                  <li className="lib-row" key={f.id} data-open={editingId === f.id || undefined}>
                    <div className="lib-row-main">
                      {/* 原生 select 透明疊在類型圖示上當命中區（同每日目標的 .goal-pick），iOS 叫出系統滾輪 */}
                      <label className="lib-cat" data-empty={cat === null || undefined}>
                        <CategoryIcon category={cat} size={40} decorative />
                          <select
                            aria-label={`${f.name} 的類型：${cat ?? '未分類'}`}
                            value={cat ?? ''}
                            onChange={(e) => void setCategory(f, normalizeCategory(e.target.value))}
                          >
                            {cat === null && <option value="" disabled>未分類</option>}
                            <optgroup label="餐點類型">
                              {MEAL_TYPE_CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
                            </optgroup>
                            <optgroup label="搭配類">
                              {SIDE_CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
                            </optgroup>
                          </select>
                      </label>
                      {/* 點列＝展開／收起就地編輯（v2.147）。aria-label 沿用「編輯 品名」 */}
                      <button className="lib-row-hit" type="button" aria-label={`編輯 ${f.name}`} aria-expanded={editingId === f.id}
                        onClick={() => (editingId === f.id ? setEditingId(null) : openEdit(f))}>
                        <span className="nm-wrap">
                          <span className="nm">{f.name}</span>
                          <span className="sub">
                            {/* 類型名自己一個 span：副標後面可能接「近 90 天」與粗估小標，測試與讀屏都要能單獨拿到類型 */}
                            <span className="lib-cat-name">{cat ?? '未分類'}</span>
                            {unverifiedOn && eatenMap.has(f.id) && <> · 近 90 天 {Math.round(eatenMap.get(f.id)!).toLocaleString()} 卡</>}
                            <span className={f.verified ? 'src-tag is-official' : 'src-tag'}>
                              {f.verified && <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>}
                              {sourceTag(f.verified)}
                            </span>
                          </span>
                        </span>
                        <span className="lib-kcal">{Math.round(f.kcal)}<small> 卡</small></span>
                        {CHEV}
                      </button>
                    </div>
                    {editingId === f.id && (
                      <div className="lib-edit">
                        {/* 就地編輯不在 sheet 裡，portalContainer 留空走預設的 body 即可。
                            idPrefix 與新增 sheet 分開（le- / lf-）：同一頁可能一邊開著編輯、
                            一邊從別列按範本新增，id 撞在一起 label 的 htmlFor 就指錯欄位。 */}
                        <FoodFormFields
                          form={editForm}
                          onChange={setEditForm}
                          idPrefix="le-"
                          vendorOptions={vendorOptions}
                        />
                        {/* 列上收掉的兩個動作（v2.147）：當範本、刪除 */}
                        <div className="lib-edit-more">
                          {/* 用展開區裡正在編的值當範本（按鈕就在那些欄位下面，review）；草稿不合法就用存好的 */}
                          {/* 2026-11-23 樣張 food-edit-actions.html B：藍字改描邊膠囊，跟取消／儲存分得出輕重 */}
                          <button className="row-pill" type="button" aria-label={`以 ${f.name} 為範本新增`} onClick={() => {
                            const draft = validateFoodForm(editForm)
                            openAdd('error' in draft ? f : { ...f, ...draft.food })
                          }}>
                            <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="8" y="8" width="12" height="12" rx="2" /><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2" /></svg>
                            以此為範本新增
                          </button>
                          {/* 刪除不跳確認：有 5 秒復原。旁邊寫有幾筆紀錄——刪了紀錄還在（名字抄進紀錄），但以後不會再出現在常吃、搜尋 */}
                          <button className="row-pill" type="button" aria-label={`刪除 ${f.name}`} onClick={() => remove(f)}>
                            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1l1-12M9 7V4h6v3" /></svg>
                            刪除
                          </button>
                          {records && <span className="lib-del-note">{records.get(f.id) ? `有 ${records.get(f.id)} 筆紀錄` : '沒有紀錄'}</span>}
                        </div>
                        {renderDup(editDupOf(f))}
                        <div className="lib-edit-actions">
                          <button className="cancel-btn" type="button" onClick={() => setEditingId(null)}>取消</button>
                          {/* 手機上按下就立刻 disabled 的按鈕，觸控結束事件不會正常送達，
                           *  部分行動瀏覽器會讓按下瞬間的 :active 深色視覺卡住，看起來像
                           *  「一直按著」，直到重新整理才恢復——即使資料其實已經存進去
                           *  （使用者 2026-08-04 真機回報）。點下當下先手動 blur 一次，
                           *  跳過對「disabled 元素還能不能收到後續事件」的依賴。 */}
                          <button className="pick-bar-btn" type="button" disabled={editBusy || editDupOf(f).block !== null} onClick={(e) => { e.currentTarget.blur(); void saveEdit(f.id) }}>
                            {editBusy ? '儲存中…' : '儲存'}
                          </button>
                        </div>
                        {editErr && <p className="sheet-error" role="alert">{editErr}</p>}
                      </div>
                    )}
                    {catErr?.id === f.id && <p className="sheet-error lib-cat-err" role="alert">類型沒有存到：{catErr.msg}</p>}
                  </li>
                  )
                })}
              </ul>
            </div>
          ))
        )}
        {/* 食藥署開放資料的出處標示（政府資料開放授權要求）：2026-11-23 來源併成兩種後分不出哪幾筆是匯入的，一律顯示 */}
        {groups !== null && groups.length > 0 && <p className="lib-attrib">官方數字部分取自衛福部食藥署食品營養成分資料庫（政府資料開放授權）</p>}
      </div>

      {/* 編輯中隱藏：FAB 是 fixed 定位，展開的編輯區一長，操作列剛好捲到 FAB 那個
       *  高度時兩者會疊在一起，儲存鈕被蓋住一半（使用者截圖回報）。編輯時本來就用不到
       *  「新增食物」，藏起來比調整捲動位置或搶 z-index 乾淨。看的是編輯區在不在畫面上，
       *  不是 editingId：那一列被搜尋濾掉時連取消鈕都按不到，新增鈕不能跟著消失。 */}
      {/* 復原提示出現時也一起藏（v2.29）：pill 從「封頂半個螢幕」放寬成整行之後，長品名
          會水平覆蓋到右下角的 FAB，而 pill 的 z-index 6 高於 FAB 的 5——那 5 秒內按下去
          會變成誤觸復原。同「編輯中隱藏 FAB」的處理：藏起來比互搶 z-index 或調位置乾淨。 */}
      {!editorShown && !undo && (
        <button className="lib-fab" type="button" aria-label="新增食物" onClick={() => openAdd(null)}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>
        </button>
      )}

      {/* `role="status"` ＋ `aria-live="polite"` 掛在**外層**，不能掛在 button 上——
          顯式 role 會**取代**按鈕的隱含 role，讀屏會把它當成一段通知文字，rotor 的按鈕
          清單裡就找不到它了（v2.28 一度寫錯，v2.29 precommit-review 抓到）。這個結構
          與今日頁的 .undo-bar 一致（App.tsx：外層 div 帶 role=status、button 在裡面）。
          品名包一層 .nm：太長時只截品名，「・復原」不能被切掉，那是唯一的動作。 */}
      {undo && (
        <div className="undo-pill-wrap" role="status" aria-live="polite">
          <button
            className="undo-pill"
            type="button"
            aria-label={`復原剛刪除的「${undo.food.name}」`}
            onClick={undoDelete}
          >
            {RESTORE_ICON}
            已刪除「<span className="nm">{undo.food.name}</span>」・復原
          </button>
        </div>
      )}

      {addSheet}
    </div>
  )
}
