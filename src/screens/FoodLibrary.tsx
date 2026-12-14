/* 食品庫管理頁（段 3a，v2.192；spec「食品庫地基重做 段 3」乙，樣張 _design-sample/library-v3.html 乙①②③⑤）：
   首頁是店家目錄（推翻 DESIGN「已否決：食品庫用店家分兩層」）——搜尋框 → 不分店 → 各店類一段 → 還沒定；
   搜尋跟記一筆同一套（店名、店類、條件字都認），一樣東西一列、照店分段，段頭點了進那家；「其他」「粗估」兩個開關照舊。
   點一家＝那家（StoreMenu 的「整理」）；點一樣＝一張卡（FoodCard，取代 v2.147 的「點列＝展開就地編輯」）。
   店名一律先換成正式店名（stores.aliases，storeKind.storeCanon）；改店名、併店送的是資料庫裡的原樣寫法（storeEdit.storeSpellings）。

   刪除（段 2 乙，v2.185）與併店（段 3a）照抄 App.tsx 的 intake 刪除那套：真正的寫入延後 5 秒才送——不可逆的事留一個
   「還沒真的發生」的窗口，復原只是不送、不打網路。5 秒到、再刪／併下一筆、切走 App（pagehide／visibilitychange）或離開這頁時才結清。
   ponytail: 跟 App.tsx 一樣送的是普通 fetch，關分頁時可能被中止——那筆就沒刪成（併成），下次進來它還在，再做一次就好。 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { RESTORE_ICON } from '@/components/archiveIcons'
import EmptyNote from '@/components/EmptyNote'
import FoodFormFields from '@/components/FoodFormFields'
import LibFoodRow from '@/components/LibFoodRow'
import { Skel, SkelBlock } from '@/components/Skeleton'
import SpringSheet, { SheetGrabZone } from '@/components/SpringSheet'
import SubPageTop from '@/components/SubPageTop'
import {
  deleteStore,
  fillIntakeVendor,
  listIntakeFoodKcal,
  listIntakeStores,
  listStores,
  renameStore,
  scanLabel,
  setStoreAliases,
  setStoreKind,
  type Food,
  type NewFood,
} from '@/lib/api'
import { FALLBACK_CATEGORY, categoryOf, type FoodCategory } from '@/lib/categories'
import { localDate, shiftDate } from '@/lib/dates'
import { errMsg, friendlyError } from '@/lib/errors'
import { BLANK_FOOD_FORM, byFoodName, foodToForm, validateFoodForm, vendorOptionsOf, type FoodForm } from '@/lib/foodForm'
import { countByFood, kcalByFood, rankUnverified } from '@/lib/foodSource'
import { duplicateCheck, foodLabel, type DuplicateCheck } from '@/lib/foodMatch'
import { foldKey, parseBox } from '@/lib/logFind'
import { hitGroups, storeDirectory, storeEntries, type StoreEntry, type StoreRecord } from '@/lib/storeDirectory'
import { planRename, type EditStore, type RenamePlan } from '@/lib/storeEdit'
import { boxHits, canonFood, canonStoreRows, foodStores, storeCanon, storeKindOf, storeKinds, type StoreRow } from '@/lib/storeKind'
import type { KindOf, ModEdits, ModLib } from '@/lib/customMods'
import FoodCard, { type CardStore } from './FoodCard'
import StoreMenu, { PLATE_ICON, STORE_ICON } from './StoreMenu'

export interface FoodLibraryProps {
  /** 食品庫（App 既有 state，原樣、沒換正式店名）。 */
  foods: Food[]
  onCreateFood: (food: NewFood) => Promise<Food>
  onUpdateFood: (id: number, patch: Partial<NewFood>) => Promise<void>
  /** 真的 DELETE；成功後 App 的 foods 拿掉它。identity 要穩定（結清 effect 依賴它）。 */
  onDeleteFood: (id: number) => Promise<void>
  onSetCategory: (id: number, category: FoodCategory) => Promise<void>
  /** 改店名、併店、換店家之後：App 重撈食品庫、店家、紀錄。 */
  onStoresChanged: () => Promise<void>
  /** 自己加的選項（卡上「微調」一段）。 */
  modLib: ModLib | null
  modEdits: ModEdits
  onBack: () => void
}

/** 刪除、併店的復原窗（同今日頁刪品項的 UNDO_MS）。 */
const UNDO_MS = 5000

const CHEV = (
  <svg className="sd-chev" viewBox="0 0 24 24" aria-hidden="true">
    <path d="M9 6l6 6-6 6" />
  </svg>
)

/** 等著送的併店：5 秒窗內按復原就不送。 */
interface PendingMerge {
  plan: RenamePlan
  fromKey: string
  intoKey: string
}

export default function FoodLibrary(props: FoodLibraryProps) {
  const { foods, onCreateFood, onUpdateFood, onDeleteFood, onSetCategory, onStoresChanged, modLib, modEdits, onBack } = props

  const [query, setQuery] = useState('')
  const [hiddenIds, setHiddenIds] = useState<Set<number>>(new Set())
  /** 進了哪一家（foldKey；不分店是空字串）；null＝目錄。 */
  const [at, setAt] = useState<string | null>(null)
  /** 開著卡的那一樣。 */
  const [cardId, setCardId] = useState<number | null>(null)

  /* 新增／範本新增／在 X 加一樣走 sheet（v2.29）：底下的畫面留在原地。 */
  const [addOpen, setAddOpen] = useState(false)
  /** 辨識中鎖住關閉（關閉鈕 ＋ 下滑）——誤關的代價是那張照片白拍。 */
  const [scanBusy, setScanBusy] = useState(false)
  const addSheetRef = useRef<HTMLDivElement | null>(null)
  const [addForm, setAddForm] = useState<FoodForm>(BLANK_FOOD_FORM)
  const [addTitle, setAddTitle] = useState('新增食物')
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

  /* 併店：同刪除，5 秒後才送 rename_store。 */
  const [merging, setMerging] = useState<PendingMerge | null>(null)
  const mergeRef = useRef<PendingMerge | null>(null)
  const mergeTimer = useRef<number | undefined>(undefined)
  const [storeErr, setStoreErr] = useState<string | null>(null)
  /** 改店送成功、之後重讀失敗：不算沒改成，講一句請你重新整理。 */
  const [storeNote, setStoreNote] = useState<string | null>(null)
  /** 改店送出到重讀完之間：下面「那一家不見了就回目錄」先不判（舊資料裡還沒有新名字那家）。 */
  const [storeWriting, setStoreWriting] = useState(false)
  /* App 的 onStoresChanged identity 會跟著它的依賴換；結清 effect 只能依賴穩定的東西，所以走 ref（同 commitDelete 的坑） */
  const storesChangedRef = useRef(onStoresChanged)
  useEffect(() => {
    storesChangedRef.current = onStoresChanged
  })

  /* 店家（stores，含舊名字）與全部紀錄的店：進這頁讀一次，改店之後重讀。
     店家讀不到＝沒有店類、沒有舊名字（店照樣從食物與紀錄列出來）；紀錄讀不到＝不寫次數與「有 N 筆紀錄」、目錄照品名排。 */
  const [rawRows, setRawRows] = useState<StoreRow[] | null>(null)
  const [recs, setRecs] = useState<StoreRecord[] | null>(null)
  const [recState, setRecState] = useState<'loading' | 'done' | 'error'>('loading')
  /** 店家讀不到跟「沒有店家列」分開記：讀不到時不給改店、不給拿掉舊名字（收集不到全部寫法，改了會漏）。 */
  const [storesOk, setStoresOk] = useState(false)
  const reload = useCallback(async () => {
    const [s, r] = await Promise.allSettled([listStores(), listIntakeStores()])
    if (s.status === 'fulfilled') {
      setRawRows(s.value)
      setStoresOk(true)
    } else {
      console.warn('[食品庫] 讀不到 stores，店類與舊名字先不出', s.reason)
      setRawRows([])
      setStoresOk(false)
    }
    if (r.status === 'fulfilled') {
      setRecs(r.value)
      setRecState('done')
    } else {
      console.warn('[食品庫] 紀錄讀不到，次數與「有 N 筆紀錄」先不寫', r.reason)
      setRecs(null)
      setRecState('error')
    }
  }, [])
  useEffect(() => {
    void reload()
  }, [reload])

  /* 「粗估」篩選（v2.153 起）：只列粗估的，依近 90 天吃掉的熱量排。近 90 天的 intake 第一次打開才撈。撈失敗就照品名排、講一句。 */
  const [unverified, setUnverified] = useState(false)
  /* 「其他」篩選（v2.186）：只列 AI 判不出、落在「其他」的，給使用者逐筆用類型下拉改；改完那列就離開清單。 */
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

  /* ── 店名換正式的，目錄與搜尋都看換過的 ── */
  const rows = useMemo(() => rawRows ?? [], [rawRows])
  const canon = useMemo(() => storeCanon(rows), [rows])
  const cRows = useMemo(() => canonStoreRows(rows), [rows])
  const cFoods = useMemo(() => foods.map((f) => canonFood(f, canon)), [foods, canon])
  const cRecs = useMemo(() => (recs ?? []).map((r) => (r.vendor ? { ...r, vendor: canon(r.vendor) } : r)), [recs, canon])
  const visibleFoods = useMemo(() => cFoods.filter((f) => !hiddenIds.has(f.id)), [cFoods, hiddenIds])
  const entries = useMemo(() => storeEntries(visibleFoods, cRecs, cRows, localDate()), [visibleFoods, cRecs, cRows])
  const dir = useMemo(() => storeDirectory(entries, cRows), [entries, cRows])
  const kinds = useMemo(() => storeKinds(cRows), [cRows])
  /** 卡上「這種店的東西」看店類；店家讀不到時那種組不套（同記一筆） */
  const kindOf = useMemo<KindOf>(() => (storesOk ? (v: string) => storeKindOf(v, cRows) : null), [storesOk, cRows])
  const recordCounts = useMemo(() => (recs ? countByFood(recs) : null), [recs])
  const vendorOptions = useMemo(() => vendorOptionsOf(cFoods), [cFoods])
  const byKey = useMemo(() => new Map(entries.map((e) => [e.key, e])), [entries])

  /* ── 搜尋：跟記一筆同一套 ── */
  const q = query.trim()
  const knownNames = useMemo(() => [...entries.flatMap((e) => (e.name ? [e.name] : [])), ...rows.flatMap((r) => r.aliases ?? [])], [entries, rows])
  const storesOf = useMemo(() => foodStores(cFoods, cRecs), [cFoods, cRecs])
  const bq = q ? parseBox(q, knownNames, null, rawRows ? kinds : [], canon) : null
  const hits = useMemo(() => {
    if (!bq) return []
    const sorted = [...visibleFoods].sort(byFoodName)
    const byId = new Map(sorted.map((f) => [f.id, f]))
    return boxHits(bq, sorted, { records: cRecs, foodOf: (id) => byId.get(id), names: new Map(), rows: rawRows ? cRows : null, storesOf })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q, visibleFoods, cRecs, cRows, rawRows, storesOf, knownNames, kinds, canon])

  function openCard(f: Food) {
    setCardId(f.id)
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
  const catOf = (f: Food) => (catBusy?.id === f.id ? catBusy.category : categoryOf(f.category))

  const unhide = useCallback((id: number) => {
    setHiddenIds((prev) => {
      const next = new Set(prev)
      next.delete(id)
      return next
    })
  }, [])

  /* 結清待刪：送出真的 DELETE。成功後 App 已把它濾出 foods，隱藏功成身退；失敗就放回來、講一句。
     只依賴穩定的東西：identity 一換，下面結清 effect 的 cleanup 就會偷跑一次結清（App.tsx 同一個坑）。 */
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
      console.warn('[食品庫] 刪除失敗，食物還在', p.id, e)
      unhide(p.id)
      setDelErr(`刪不掉「${p.name}」：${friendlyError(errMsg(e))}`)
    }
  }, [onDeleteFood, unhide])

  function remove(f: Food) {
    // 併店等著送時不刪：刪除的復原會蓋掉併店的復原
    if (mergeRef.current) return
    if (pendingRef.current?.id === f.id) return
    if (pendingRef.current) void commitDelete()
    pendingRef.current = f
    setDelErr(null)
    setHiddenIds((prev) => new Set(prev).add(f.id))
    setCardId((cur) => (cur === f.id ? null : cur))
    setUndo({ food: f })
    window.clearTimeout(undoTimer.current)
    undoTimer.current = window.setTimeout(() => void commitDelete(), UNDO_MS)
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

  /** 改店送成功之後重讀：讀不到不算沒改成（資料庫已經改了），講一句請你重新整理。 */
  const refreshAfterStoreWrite = useCallback(async () => {
    try {
      await reload()
      await storesChangedRef.current()
    } catch (e) {
      console.warn('[食品庫] 改店已送出，重讀失敗', e)
      setStoreNote('改好了，畫面還沒跟上，重新整理看看')
    }
  }, [reload])

  /* 結清待併：送 rename_store，成功後重讀、在併掉的那家就跳到併進的那家。 */
  const commitMerge = useCallback(async () => {
    const m = mergeRef.current
    if (!m) return
    mergeRef.current = null
    window.clearTimeout(mergeTimer.current)
    setMerging(null)
    setStoreWriting(true)
    try {
      try {
        await renameStore(m.plan.oldNames, m.plan.newName, m.plan.newKind)
      } catch (e) {
        console.warn('[食品庫] 併店失敗，兩家照舊', m.plan, e)
        setStoreErr(`沒有併成：${friendlyError(errMsg(e))}`)
        return
      }
      setAt((cur) => (cur === m.fromKey ? m.intoKey : cur))
      await refreshAfterStoreWrite()
    } finally {
      setStoreWriting(false)
    }
  }, [refreshAfterStoreWrite])

  function undoMerge() {
    if (!mergeRef.current) return
    mergeRef.current = null
    window.clearTimeout(mergeTimer.current)
    setMerging(null)
  }

  /* 切走 App（iOS Safari 不保證跑 beforeunload，pagehide 與 visibilitychange 是它比較認的兩個）或離開這頁時結清，
     不留一筆「看起來刪了（併了）、其實沒送」的。 */
  useEffect(() => {
    const flush = () => {
      void commitDelete()
      void commitMerge()
    }
    const onHidden = () => {
      if (document.visibilityState === 'hidden') flush()
    }
    window.addEventListener('pagehide', flush)
    document.addEventListener('visibilitychange', onHidden)
    return () => {
      window.removeEventListener('pagehide', flush)
      document.removeEventListener('visibilitychange', onHidden)
      flush()
    }
  }, [commitDelete, commitMerge])

  /* ── 改店 ── */
  const editStores = useMemo(
    (): EditStore[] => entries.flatMap((e) => (e.name === null ? [] : [{ key: e.key, name: e.name, kind: e.kind, row: e.row, items: e.foods.length, records: e.count }])),
    [entries],
  )
  const raw = useMemo(() => ({ foods, records: recs ?? [], rows }), [foods, recs, rows])
  function planFor(entry: StoreEntry<Food>, name: string, kind: string | null): RenamePlan | null {
    const me = editStores.find((s) => s.key === entry.key)
    return me ? planRename(me, editStores, name, kind, raw) : null
  }
  async function saveStore(entry: StoreEntry<Food>, kind: string | null, plan: RenamePlan | null) {
    setStoreErr(null)
    setStoreNote(null)
    if (!plan) {
      // 只改店類：你改的蓋掉系統猜的
      if (kind && entry.name) await setStoreKind(entry.row?.name ?? entry.name, kind)
      await reload()
      return
    }
    if (plan.merge) {
      // 併店：等 5 秒復原窗；同時只等一筆，再併下一家先結清前一筆
      if (mergeRef.current) void commitMerge()
      const m: PendingMerge = { plan, fromKey: entry.key, intoKey: foldKey(plan.newName) }
      mergeRef.current = m
      setMerging(m)
      window.clearTimeout(mergeTimer.current)
      mergeTimer.current = window.setTimeout(() => void commitMerge(), UNDO_MS)
      return
    }
    setStoreWriting(true)
    try {
      await renameStore(plan.oldNames, plan.newName, plan.newKind)
      setAt(foldKey(plan.newName))
      await refreshAfterStoreWrite()
    } finally {
      setStoreWriting(false)
    }
  }
  async function removeAlias(entry: StoreEntry<Food>, alias: string) {
    const own = rows.find((r) => r.name === entry.row?.name)
    if (!own) return
    await setStoreAliases(own.name, (own.aliases ?? []).filter((a) => a !== alias))
    await reload()
    await storesChangedRef.current()
  }

  /* ── 卡 ── */
  const cardFood = cardId === null ? null : (cFoods.find((f) => f.id === cardId && !hiddenIds.has(f.id)) ?? null)
  const cardStoreOf = (key: string): CardStore | null => {
    const e = byKey.get(key)
    return e && e.name ? { key: e.key, name: e.name, kind: e.kind } : null
  }
  const cardStore = cardFood?.vendor ? cardStoreOf(foldKey(cardFood.vendor)) : null
  const seenAt = cardFood && !cardFood.vendor ? entries.filter((e) => e.name !== null && e.foods.some((x) => x.id === cardFood.id)).flatMap((e) => cardStoreOf(e.key) ?? []) : []
  /** 存卡：店家先換成正式店名；屬於某家的換到別家或不分店，先把沒記店家的舊紀錄補上原本那家（舊紀錄照舊顯示原本那家），再改食物。 */
  async function saveCard(f: Food, patch: NewFood) {
    const vendor = patch.vendor ? canon(patch.vendor) : null
    const moved = foldKey(vendor ?? '') !== foldKey(f.vendor ?? '')
    if (moved && f.vendor) await fillIntakeVendor(f.id, f.vendor)
    await onUpdateFood(f.id, { ...patch, vendor })
    if (moved) {
      await reload()
      await storesChangedRef.current()
    }
  }

  /* ── 新增 ── */
  function openAdd(prefill: Food | null, vendor: string | null = null, title = '新增食物') {
    /* 以範本新增是一筆新的食物：來源跟著範本（使用者 2026-11-23），別名不複製——兩筆共用同一個別名，估一筆查食品庫時就對到兩筆（v2.153 review）。 */
    setAddForm(prefill ? { ...foodToForm(prefill), aliases: [] } : { ...BLANK_FOOD_FORM, vendor: vendor ?? '' })
    setAddSourceName(prefill ? prefill.name : null)
    setAddTitle(prefill ? `以「${prefill.name}」為範本新增` : title)
    setAddErr(null)
    setAddOpen(true)
  }

  /* 新增時查重（spec「食品庫改版」AC 13）：同店家同品名（或別名）擋下；只有品名一樣、店家不同一行提醒、照樣能存。 */
  const addDup = duplicateCheck({ name: addForm.name, vendor: addForm.vendor.trim() ? canon(addForm.vendor) : null, aliases: addForm.aliases }, cFoods)

  async function submitAdd() {
    if (addBusy || addDup.block) return
    const validated = validateFoodForm(addForm)
    if ('error' in validated) return setAddErr(validated.error)
    setAddBusy(true)
    setAddErr(null)
    try {
      await onCreateFood({ ...validated.food, vendor: validated.food.vendor ? canon(validated.food.vendor) : null })
      setAddOpen(false)
      setAddBusy(false)
    } catch (e) {
      setAddBusy(false)
      setAddErr(friendlyError(errMsg(e)))
    }
  }

  /** 查重的提示：擋下是一個淡藍框，提醒是一行小字。 */
  function renderDup(d: DuplicateCheck<Food>) {
    if (d.block)
      return (
        <div className="dup-block" role="alert">
          <span>食品庫已有「{foodLabel(d.block)}」</span>
        </div>
      )
    if (d.note) return <p className="dup-note">食品庫已有{d.note.vendor ? ` ${d.note.vendor} 的` : ''}「{d.note.name}」，不同店家照樣可以存</p>
    return null
  }

  /* `locked={scanBusy}`：辨識中鎖住關閉。只擋關閉鈕沒用——下滑、Escape、點 scrim 都會關，而誤關的代價是那張照片白拍。 */
  const addSheet = (
    <SpringSheet open={addOpen} onClose={() => setAddOpen(false)} label={addTitle} screen="food-add-sheet" initialFocus={addSheetRef} popupRef={addSheetRef} locked={scanBusy}>
      <SheetGrabZone className="sheet-head">
        <span className="sheet-title">{addTitle}</span>
        <button className="icon-btn" type="button" aria-label="關閉" disabled={scanBusy} onClick={() => setAddOpen(false)}>
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M6 6l12 12M18 6L6 18" />
          </svg>
        </button>
      </SheetGrabZone>
      <div className="form-wrap">
        {addSourceName && (
          <p className="note" style={{ marginBottom: 'var(--s-4)' }}>
            存成一筆新的食物，原先的「{addSourceName}」不會異動。
          </p>
        )}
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
        {addErr && (
          <p className="sheet-error" role="alert">
            {addErr}
          </p>
        )}
        {/* scanBusy：確認鈕在 fieldset 之外，鎖不到。辨識中送出會建立一筆用舊值組出來的食物。 */}
        <button className="pick-bar-btn" type="button" disabled={addBusy || scanBusy || addDup.block !== null} onClick={() => void submitAdd()}>
          {addBusy ? '加入中…' : '加入食品庫'}
        </button>
      </div>
    </SpringSheet>
  )

  const foodRow = (f: Food, extra?: ReactNode) => (
    <LibFoodRow
      key={f.id}
      food={f}
      category={catOf(f)}
      catBusy={catBusy?.id === f.id}
      onCategory={(c) => void setCategory(f, c)}
      onOpen={() => openCard(f)}
      extra={extra}
      catErr={catErr?.id === f.id ? catErr.msg : null}
    />
  )

  const card = (
    <FoodCard
      food={cardFood}
      onClose={() => setCardId(null)}
      foods={cFoods}
      vendorOptions={vendorOptions}
      store={cardStore}
      seenAt={seenAt}
      onGoStore={(key) => {
        setCardId(null)
        setAt(key)
      }}
      category={cardFood ? catOf(cardFood) : null}
      onCategory={(c) => cardFood && void setCategory(cardFood, c)}
      records={cardFood && recordCounts ? (recordCounts.get(cardFood.id) ?? 0) : null}
      canon={canon}
      locked={merging !== null}
      onSave={saveCard}
      onTemplate={(draft) => {
        setCardId(null)
        openAdd(draft)
      }}
      onDelete={remove}
      modLib={modLib}
      modEdits={modEdits}
      kindOf={kindOf}
    />
  )

  const pills = (
    <>
      {/* role=status＋aria-live 掛在外層，不能掛在 button 上（顯式 role 會取代按鈕的隱含 role，v2.29）。品名包一層 .nm：太長時只截品名。 */}
      {undo && (
        <div className="undo-pill-wrap" role="status" aria-live="polite">
          <button className="undo-pill" type="button" aria-label={`復原剛刪除的「${undo.food.name}」`} onClick={undoDelete}>
            {RESTORE_ICON}
            已刪除「<span className="nm">{undo.food.name}</span>」・復原
          </button>
        </div>
      )}
      {merging && !undo && (
        <div className="undo-pill-wrap" role="status" aria-live="polite">
          <button className="undo-pill" type="button" aria-label={`復原：不要把「${merging.plan.merge?.from.name}」併進「${merging.plan.newName}」`} onClick={undoMerge}>
            {RESTORE_ICON}
            <span className="nm">「{merging.plan.merge?.from.name}」併進「{merging.plan.newName}」</span>・復原
          </button>
        </div>
      )}
    </>
  )

  /* 食藥署開放資料的出處標示（政府資料開放授權要求）：目錄與一家店的清單底下一律顯示 */
  const attrib = foods.length > 0 ? <p className="lib-attrib">官方數字部分取自衛福部食藥署食品營養成分資料庫（政府資料開放授權）</p> : null

  /* ── 一家店 ── */
  const entry = at === null ? null : (byKey.get(at) ?? null)
  // 那一家不見了（併掉、移除、最後一樣換走）：回目錄
  useEffect(() => {
    if (at !== null && !storeWriting && recState !== 'loading' && rawRows !== null && !byKey.has(at)) setAt(null)
  }, [at, byKey, recState, rawRows, storeWriting])
  if (entry) {
    const name = entry.name ?? '不分店'
    return (
      <div className="main" data-screen="food-library" data-store={entry.key} style={{ position: 'relative' }}>
        <StoreMenu
          mode="maintain"
          key={entry.key}
          top={<SubPageTop title={name} backLabel="返回食品庫" onBack={() => setAt(null)} />}
          entry={entry}
          kinds={kinds}
          row={(f, n) => foodRow(f, n > 0 ? <> · {entry.name === null ? `記過 ${n} 次` : `在這家記過 ${n} 次`}</> : null)}
          plan={(n, k) => planFor(entry, n, k)}
          onSave={(_n, k, p) => saveStore(entry, k, p)}
          onRemoveAlias={(a) => removeAlias(entry, a)}
          onRemove={
            entry.name !== null && entry.row && entry.foods.length === 0 && entry.count === 0 && recState === 'done'
              ? async () => {
                  await deleteStore(entry.row!.name)
                  setAt(null)
                  await reload()
                }
              : null
          }
          onAdd={() => openAdd(null, entry.name, entry.name ? `在${entry.name}加一樣` : '加一樣不分店的')}
          locked={merging !== null || undo !== null || storeWriting || recState !== 'done' || !storesOk}
          foot={attrib}
        />
        {storeErr && (
          <p className="sheet-error sd-err" role="alert">
            {storeErr}
          </p>
        )}
        {storeNote && (
          <p className="muted sd-note" role="status">
            {storeNote}
          </p>
        )}
        {delErr && (
          <p className="sheet-error lib-del-err" role="alert">
            {delErr}
          </p>
        )}
        {pills}
        {card}
        {addSheet}
      </div>
    )
  }

  /* ── 目錄／搜尋／開關 ── */
  const filtering = otherOnly || unverified
  const eatenMap = eaten instanceof Map ? eaten : new Map<number, number>()
  const flat = (() => {
    if (!filtering) return null
    const base = q ? hits.map((h) => h.food) : [...visibleFoods].sort(byFoodName)
    const list = otherOnly ? base.filter((f) => categoryOf(f.category) === FALLBACK_CATEGORY) : base
    if (!unverified) return list
    return eaten === null ? null : rankUnverified(list, eatenMap)
  })()
  const groups = !filtering && q ? hitGroups(hits, bq?.store ?? null) : null
  const loading = recState === 'loading' || rawRows === null || (unverified && eaten === null)

  let body: ReactNode
  if (loading) {
    /* 一張卡、五列，列高同真的列 */
    body = (
      <SkelBlock className="lib-group">
        <div className="lib-group-title">
          <Skel w="4em" h="10px" />
        </div>
        <div className="lib-card">
          {['45%', '60%', '38%', '52%', '44%'].map((w, i) => (
            <div key={i} className="lib-row skel-row lib-skel-row">
              <Skel h="40px" round />
              <span className="lib-skel-txt">
                <Skel w={w} />
                <Skel w="3em" h="10px" />
              </span>
              <Skel w="2.4em" />
            </div>
          ))}
        </div>
      </SkelBlock>
    )
  } else if (flat) {
    body =
      flat.length === 0 ? (
        <p className="muted">
          {q ? `找不到「${q}」` : otherOnly && unverified ? '「其他」裡沒有粗估的' : otherOnly ? '「其他」裡沒有東西，每一樣都有類型了' : '沒有粗估的了，每一樣都是官方標示'}
        </p>
      ) : (
        <div className="lib-group">
          <div className="lib-group-title">{unverified ? '粗估・近 90 天吃最多的在前' : '其他・AI 判不出類型的'}</div>
          <ul className="lib-card">
            {flat.map((f) => foodRow(f, unverified && eatenMap.has(f.id) ? <> · 近 90 天 {Math.round(eatenMap.get(f.id)!).toLocaleString()} 卡</> : null))}
          </ul>
        </div>
      )
  } else if (groups) {
    body =
      groups.length === 0 ? (
        <p className="muted">找不到「{q}」</p>
      ) : (
        groups.map((g) => {
          const e = byKey.get(g.key)
          return (
            <div className="lib-group" key={g.key}>
              <button className="sd-shead sd-shead-hit" type="button" aria-label={`看 ${g.name ?? '不分店'} 全部`} onClick={() => setAt(g.key)}>
                <span className="sd-tile is-xs">{g.name === null ? PLATE_ICON : STORE_ICON}</span>
                {g.name ?? '不分店'}
                <small>· {g.name === null ? `${g.hits.length} 樣` : (e?.kind ?? '還沒定店類')}</small>
                {CHEV}
              </button>
              <ul className="lib-card">{g.hits.map((h) => foodRow(h.food))}</ul>
            </div>
          )
        })
      )
  } else if (visibleFoods.length === 0 && dir.sections.length === 0) {
    body = <EmptyNote art="bowl">食品庫還是空的</EmptyNote>
  } else {
    const storeRow = (e: StoreEntry<Food>) => {
      const name = e.name ?? '不分店'
      const sub =
        e.foods.length === 0
          ? `記過 ${e.count} 次`
          : e.foods.length === 1
            ? e.foods[0].name
            : e.top
              ? `常吃 ${e.top.name}`
              : `${e.foods
                  .slice(0, 2)
                  .map((f) => f.name)
                  .join('、')}…`
      return (
        <li key={e.key || 'loose'}>
          <button className="sd-srow" type="button" aria-label={`${name}，${e.foods.length} 樣`} onClick={() => setAt(e.key)}>
            <span className="sd-tile">{e.name === null ? PLATE_ICON : STORE_ICON}</span>
            <span className="tx">
              <b>{name}</b>
              <span>{sub}</span>
            </span>
            <span className="n">
              <b>{e.foods.length}</b> 樣
            </span>
            {CHEV}
          </button>
        </li>
      )
    }
    body = (
      <>
        <ul className="lib-card sd-dir">{storeRow(dir.loose)}</ul>
        {dir.sections.map((s) => (
          <section className="sd-sec" key={s.kind ?? '還沒定'} aria-label={s.kind ?? '還沒定'}>
            <h2 className="sd-shead">
              {STORE_ICON}
              {s.kind ?? '還沒定'}
              <small>· {s.stores.length} 家</small>
            </h2>
            <ul className="lib-card sd-dir">{s.stores.map(storeRow)}</ul>
          </section>
        ))}
      </>
    )
  }

  return (
    <div className="main" data-screen="food-library" style={{ position: 'relative' }}>
      <SubPageTop title="食品庫管理" backLabel="返回設定" onBack={onBack} />

      <div className="search-wrap">
        <div className="search-box">
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <circle cx="11" cy="11" r="6" />
            <path d="M20 20l-4-4" />
          </svg>
          <input type="text" placeholder="打店名、品名、叫法或店類" aria-label="搜尋食品庫" value={query} onChange={(e) => setQuery(e.target.value)} />
        </div>
      </div>

      {/* 「其他」「粗估」都是開關不是分頁（spec 決定，review B3）：aria-pressed，靠右；兩個可以同時開 */}
      <div className="tabrow" role="group" aria-label="食品庫篩選">
        <button className="chip lib-other" type="button" aria-pressed={otherOnly} onClick={() => setOtherOnly((v) => !v)}>
          其他
        </button>
        <button className="chip lib-unverified" type="button" aria-pressed={unverified} onClick={() => setUnverified((v) => !v)}>
          粗估
        </button>
      </div>
      {unverified && eaten === 'error' && (
        <p className="muted lib-unverified-note" role="status">
          近 90 天的紀錄沒撈到，先照品名排
        </p>
      )}
      {delErr && (
        <p className="sheet-error lib-del-err" role="alert">
          {delErr}
        </p>
      )}
      {storeErr && (
        <p className="sheet-error sd-err" role="alert">
          {storeErr}
        </p>
      )}
      {storeNote && (
        <p className="muted sd-note" role="status">
          {storeNote}
        </p>
      )}

      <div className="settings lib-fab-room" style={{ paddingTop: 'var(--s-2)' }}>
        {body}
        {!loading && attrib}
      </div>

      {/* 復原提示出現時藏 FAB（v2.29）：pill 會水平覆蓋到右下角的 FAB，誤觸成復原 */}
      {!undo && !merging && (
        <button className="lib-fab" type="button" aria-label="新增食物" onClick={() => openAdd(null)}>
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M12 5v14M5 12h14" />
          </svg>
        </button>
      )}

      {pills}
      {card}
      {addSheet}
    </div>
  )
}
