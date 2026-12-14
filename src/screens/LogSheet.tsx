/* 記一筆 sheet（spec「記一筆重做：兩個情境」第一段「主畫面重排」，v2.167，樣張 `_design-sample/logsheet-c3/c4/c5.html`、`learn-stories.html`）。
   由上而下：餐別膠囊＋✕ → 框「找食物：打品名或店家」（只是搜尋）→ 工具列（食品庫／只記熱量）→ 這一餐＋搭配卡 →
   框空著＝{餐別}常吃（第一列整組「上次{餐別}」）；框裡有字＝搜尋結果（一張清單，最下面永遠有「用 AI 估」）→ 底部確認列。
   另兩個 view：食品庫頁（LogLibrary）、新增食物表單。整張只有兩種列：這一餐的列（MealSection）與找東西的列（FindRow）。
   計算全在 src/lib（logFind、logMeal、estimate、portionMods），這裡只接線。 */
import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState, type ChangeEvent, type CompositionEvent } from 'react'
import FoodFormFields from '@/components/FoodFormFields'
import ModTokens from '@/components/ModTokens'
import SpringSheet, { SheetGrabZone } from '@/components/SpringSheet'
import { addStore, estimateFix, estimateMeal, listRecentIntake, listStores, RECENT_INTAKE_DAYS, scanLabel, type Food, type NewIntake, type RecentIntakeRow } from '@/lib/api'
import { isPlannable, shiftDate, weekdayDate } from '@/lib/dates'
import {
  applyFix,
  draftFromKcal,
  draftFromTier,
  draftName,
  ESTIMATE_TEXT_MAX,
  fixRequestItem,
  fixTag,
  fixTextOk,
  canFix,
  parseKcal,
  resolveAfterAi,
  settleKcal,
  TIERS,
  withDraftMods,
  withKcalInput,
  type TierKey,
} from '@/lib/estimate'
import { errMsg, friendlyError } from '@/lib/errors'
import { BLANK_FOOD_FORM, byFoodName, validateFoodForm, vendorOptionsOf, type FoodForm } from '@/lib/foodForm'
import { duplicateCheck, foodLabel, recencyRank } from '@/lib/foodMatch'
import { byQuotaFit, overQuotaAmounts } from '@/lib/foodPicks'
import { formatOverAria, formatOverDelta, macroExceeds, num, pickBarRight, roundTo1, rowOverage, sumIntake, type IntakeTotals } from '@/lib/formulas'
import { aiText, foldKey, hasHalfQty, knownStores, parseBox, recordNames, type BoxQuery } from '@/lib/logFind'
import {
  adoptMods,
  aiLibItem,
  aliasUpdates,
  countLine,
  draftIntake,
  foundItem,
  frequentRows,
  itemTotals,
  lastCombo,
  lastRecords,
  libIntake,
  onceIntake,
  libItem,
  newItemId,
  pairCandidates,
  needsPick,
  pickUnpriced,
  perServing,
  pickKey,
  savePlan,
  skippedNote,
  typedMods,
  unsettled,
  waitWord,
  wantsPair,
  type DraftItem,
  type EstItem,
  type LibItem,
  type MealFood,
  type MealItem,
  type RecordRow,
} from '@/lib/logMeal'
import type { FoodCategory } from '@/lib/categories'
import { allMealCombos, comboKind, eatenAtMeal, searchCombos } from '@/lib/decideMeal'
import { storeChoices, storeEntries } from '@/lib/storeDirectory'
import { bestNeed, daysBetween, helpCandidates, mealCombos, otherMealAnchors, type Combo, type MealAnchor } from '@/lib/helpPick'
import { effectivePick, LAST_COMBO, OFTEN_COMBO, oftenCombo, preselect, vendorKeys } from '@/lib/logPick'
import { MEALS, mealLabel, type MealKey } from '@/lib/meals'
import { hasUnknownMods, isPickBase, modLabel, normalizeMods, pickInGroup, sameKnownMods } from '@/lib/portionMods'
import { customCtxOf, withCustomMods, type KindOf } from '@/lib/customMods'
import { normalizeQty, parseTypedQty } from '@/lib/quantity'
import { boxHits, canonFood, canonStoreRows, foodStores, learnStoreKinds, storeCanon, storeKindOf, storeKinds, type StoreRow } from '@/lib/storeKind'
import AddModGroup, { type AddModMode, type ModSubject } from '@/components/AddModGroup'
import DecideMeal, { type DecidePage, type OffWhy } from './DecideMeal'
import LogLibrary from './LogLibrary'
import { PickCard, PickRow } from './LogPick'
import MealSection, { type AddModKind, type FixState } from './MealSection'
import StoreMenu from './StoreMenu'
import type { LogSheetProps } from './types'

type View = 'main' | 'library' | 'food-form' | 'decide' | 'addmod'

const FIX_IDLE: FixState = { open: false, text: '', status: 'idle' }

const BOX_LABEL = '找食物'

export default function LogSheet(props: LogSheetProps) {
  const { open, meal: initialMeal, decide: initialDecide, preload, foods: rawFoods, dayData, targets, weightKg, onClose, onCreateIntake, onCreateFood, onCreateEstimateFood, onUpdateFood, onSetCategory } = props

  const [meal, setMeal] = useState<MealKey | null>(initialMeal)
  const [view, setView] = useState<View>('main')
  /** 框裡的字（受控，一直等於畫面上的）；filterQuery 才拿去找——注音組字中不找，組字結束那一刻才補上。 */
  const [query, setQuery] = useState('')
  const [filterQuery, setFilterQuery] = useState('')
  const composingRef = useRef(false)
  const [items, setItems] = useState<MealItem[]>([])
  /** 這一餐展開的那一列（一次只開一列）。 */
  const [openId, setOpenId] = useState<string | null>(null)
  const [kcalOpen, setKcalOpen] = useState(false)
  const [ownKcal, setOwnKcal] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [foodForm, setFoodForm] = useState<FoodForm>(BLANK_FOOD_FORM)
  /** 辨識中鎖住關閉（關閉鈕＋下滑）——誤關的代價是那張照片白拍。 */
  const [scanBusy, setScanBusy] = useState(false)
  /** 近 60 天的紀錄（由新到舊）：常吃、整組、在那家記過的、舊紀錄的品名、搭配卡、同名挑最近記過的都看它。撈不到就是空的，那幾段不出、搜尋照常。 */
  const [rawHist, setHist] = useState<RecentIntakeRow[]>([])
  /** 紀錄撈到了沒：幫我想要分得出「還在讀／讀不到」跟「真的沒有吃過的整餐」。 */
  const [histState, setHistState] = useState<'loading' | 'done' | 'error'>('loading')
  /** 店家的店類（stores，段 2 甲）：null＝還在讀或讀不到（表還沒建、斷線）——這時不認店類，搜尋照舊、不學店類、不打 Notice。 */
  const [rawStoreRows, setStoreRows] = useState<StoreRow[] | null>(null)
  /* 店名換成正式店名（段 3a stores.aliases）：食物、紀錄、這天的紀錄、店家列都先換——之後的搜尋、比店、學店類、寫進紀錄的店家全看正式店名，
     舊版裝置寫的「7-11」照樣算 7-ELEVEN。stores 還沒讀到時原樣。 */
  const canon = useMemo(() => storeCanon(rawStoreRows ?? []), [rawStoreRows])
  const storeRows = useMemo(() => (rawStoreRows ? canonStoreRows(rawStoreRows) : null), [rawStoreRows])
  /* 自己加的選項（段 3b）：每一樣接上它按得到的組（customMods.withCustomMods），之後的微調、數字、後綴都看它。
     「這種店的東西」看店類：stores 讀不到時那種組不套（同店類沒有加成） */
  const { modLib, modEdits } = props
  const kindOf: KindOf = useMemo(() => (storeRows ? (v: string) => storeKindOf(v, storeRows) : null), [storeRows])
  const foods = useMemo(() => rawFoods.map((f) => withCustomMods(canonFood(f, canon), modLib, kindOf)), [rawFoods, canon, modLib, kindOf])
  const hist = useMemo(() => rawHist.map((r) => (r.vendor ? { ...r, vendor: canon(r.vendor) } : r)), [rawHist, canon])
  const dayRows = useMemo(
    () => (dayData.rows ?? []).map((r) => ({ ...r, vendor: r.vendor ? canon(r.vendor) : r.vendor, foods: r.foods?.vendor ? { ...r.foods, vendor: canon(r.foods.vendor) } : r.foods })),
    [dayData.rows, canon],
  )
  const [fixes, setFixes] = useState<Record<string, FixState>>({})
  const fixBusy = Object.values(fixes).some((f) => f.status === 'busy')
  /** 剛估好回來的列：播浮現，播完清掉。 */
  const [fresh, setFresh] = useState<Set<string>>(new Set())
  /** 「這一餐」的讀屏播報 */
  const [said, setSaid] = useState('')
  /** 這次進食品庫頁加的（回到主畫面時底部鈕寫「加 N 樣」）。 */
  const [libKeys, setLibKeys] = useState<Set<string>>(new Set())
  /** 框下「在 {店} 買 ✕」按掉的店名：這次整串都當品名（「大杯 拿鐵」的大杯不是店）。清框、送去估、重開時歸零。 */
  const [notStore, setNotStore] = useState<string | null>(null)
  /* 店家 Autocomplete 的 Portal 指到 sheet 自己（SpringSheet 交出的 popup 節點）；同時當 initialFocus：開啟時焦點落在 sheet 容器上。 */
  const sheetRef = useRef<HTMLDivElement | null>(null)
  const boxRef = useRef<HTMLInputElement | null>(null)
  const scrollRef = useRef<HTMLDivElement | null>(null)
  /** 捲回頂端：送去估、打開只記熱量時，剛多出來的東西在捲動區最上面（框清空後清單從搜尋結果換回常吃，捲動位置會停在半路） */
  const toTop = () => {
    if (scrollRef.current) scrollRef.current.scrollTop = 0
  }
  /** 每次打開 sheet 遞增，關掉之後才回來的估算一律丟掉。 */
  const estReqRef = useRef(0)
  /** await 回來時看「現在」的這一餐（閉包裡的是送出那一刻的）。 */
  const liveRef = useRef<MealItem[]>([])
  /** 拿掉一列之後焦點接到哪：下一列的 data-key；空字串＝沒有下一列，回框裡。 */
  const focusNextRef = useRef<string | null>(null)
  /** 按下去的那顆鈕跟著卸載（整組收掉、只記熱量面板收起、改用提示消失、換頁）：焦點接到這個選擇器（sheet 裡），下一輪畫完才接 */
  const pendingFocusRef = useRef<string | null>(null)
  const focusLater = (sel: string) => {
    pendingFocusRef.current = sel
  }
  const headOf = (id: string) => `.meal-rows [data-key="${CSS.escape(id)}"] .mr-head`
  const histFetchedRef = useRef(false)
  /** 吃什麼停在哪一頁：記一筆那邊按「換一個」回來時停在同一頁。 */
  const [decidePage, setDecidePage] = useState<DecidePage>({ step: 'kinds' })
  /** 從吃什麼挑來、放進這一餐的那幾列（item id）：記一筆頂端「從吃什麼挑的 · 換一個」看它，換一個時拿掉它們。 */
  const [decidePick, setDecidePick] = useState<string[]>([])
  /** 按「換一個」拿掉的那幾列：在吃什麼按「‹ 記一筆」不換了就放回去；挑了新的一組才丟掉。null＝不是從換一個進來的。 */
  const [swapped, setSwapped] = useState<MealItem[] | null>(null)
  /** 自己點選的（列的 key 或整組），記著是在哪串字下點的：字換了、那一樣加進去了就回預選（spec「記一筆：先選好一個」）。 */
  const [chosen, setChosen] = useState<{ q: string; id: string } | null>(null)
  /** 頂端卡上改過份數、微調的那一樣：同一串字、同一樣才算數。 */
  const [selEdit, setSelEdit] = useState<{ q: string; key: string; qty: number; qtyDraft: string; mods: string[] } | null>(null)
  /** 搜尋結果「還有 N 筆」按開了（記著是哪一串字）。 */
  const [moreFor, setMoreFor] = useState<string | null>(null)
  /** 加選項頁（段 3b）：哪一樣、從哪一列進來。 */
  const [addMod, setAddMod] = useState<{ mode: AddModMode; row: string; food: ModSubject } | null>(null)
  /** 加完回來：那一列哪一組打開、寫哪一行「存好了」（ModTokens 掛上時看一次）。 */
  const [modReopen, setModReopen] = useState<{ row: string; key: string; note: string } | null>(null)
  /* 回到主畫面那一次 render 已經交給 ModTokens（它只在掛上時讀）：讀完就清，之後收起再展開、換頂端卡不會又打開、又寫「存好了」（review） */
  useEffect(() => {
    if (view === 'main' && modReopen) setModReopen(null)
  }, [view, modReopen])

  /* 開啟時重置整個 sheet 的本地狀態：每次打開都是一份新的 */
  useEffect(() => {
    if (!open) return
    setMeal(initialMeal)
    // 今日頁「吃什麼」與晚餐建議的燈泡直接開在吃什麼（v2.187）
    setView(initialDecide ? 'decide' : 'main')
    setDecidePage({ step: 'kinds' })
    setDecidePick([])
    setSwapped(null)
    setChosen(null)
    setSelEdit(null)
    setMoreFor(null)
    setAddMod(null)
    setModReopen(null)
    setQuery('')
    setFilterQuery('')
    // 今日頁一鍵加入的那一組有還沒挑料的滷味：整組先放進已加，那一列展開、料格打開（spec「挑料」：要挑了才能記下）
    const pre = (preload ?? []).flatMap((x) => {
      const f = libById.get(x.foodId)
      return f ? [libItem(f, { name: x.name, vendor: x.vendor, qty: x.qty, mods: x.mods })] : []
    })
    setItems(pre)
    setOpenId(pre.find((i) => needsPick(libById.get(i.foodId)!, i.mods))?.id ?? null)
    setKcalOpen(false)
    setOwnKcal('')
    setBusy(false)
    setErr(null)
    setFoodForm(BLANK_FOOD_FORM)
    setFixes({})
    setFresh(new Set())
    setSaid('')
    setLibKeys(new Set())
    setNotStore(null)
    estReqRef.current++
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  useEffect(() => {
    liveRef.current = items
  })

  /* 每次打開都重撈（同一次開 app 裡午餐剛記的，晚餐再開就要看得到）；收起時放掉旗標。 */
  useEffect(() => {
    if (!open) {
      histFetchedRef.current = false
      return
    }
    if (histFetchedRef.current) return
    histFetchedRef.current = true
    setHistState('loading')
    setStoreRows(null)
    // 讀不到就是打店類沒有加成（spec 段 2 甲）：走背景失敗那條路（console.warn），不打斷記一筆
    listStores().then(setStoreRows, (e) => console.warn('[店類] 讀不到 stores，打店類沒有加成', e))
    void (async () => {
      try {
        setHist(await listRecentIntake(shiftDate(dayData.date, -RECENT_INTAKE_DAYS), dayData.date))
        setHistState('done')
      } catch {
        /* 常吃、整組、搭配卡是捷徑：撈不到那幾段就不出，搜尋、AI 估、食品庫照常能用，不打全域 Notice（幫我想那一頁自己講讀不到） */
        setHist([])
        setHistState('error')
      }
    })()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  /* 拿掉一列（按下去的鈕跟著卸載）：焦點接到下一列，沒有下一列就回框裡。只在焦點真的掉了時 */
  useEffect(() => {
    const key = focusNextRef.current
    if (key === null) return
    focusNextRef.current = null
    if (document.activeElement !== document.body) return
    const li = key ? sheetRef.current?.querySelector<HTMLElement>(`.meal-rows [data-key="${CSS.escape(key)}"]`) : null
    const target = li ? (li.querySelector<HTMLElement>('.mr-head') ?? li) : boxRef.current
    target?.focus({ preventScroll: true })
  }, [items])

  useEffect(() => {
    const sel = pendingFocusRef.current
    if (!sel) return
    pendingFocusRef.current = null
    // WebKit 按鈕點了不取得焦點，焦點常停在 sheet 容器或框上：不看「焦點掉了沒」，只在有人正在別的輸入欄打字時不搶
    const target = sheetRef.current?.querySelector<HTMLElement>(sel)
    const a = document.activeElement
    if (!target || (a !== target && a instanceof HTMLInputElement && a.isConnected && a !== boxRef.current)) return
    target.focus({ preventScroll: true })
    // 換上頂端卡的那一樣：卡可能捲在畫面外（從常吃下面點的）
    if (sel === '.pick-card') target.scrollIntoView({ block: 'nearest' })
  })

  /* 浮現播完就清掉，從食品庫頁回來不重播 */
  useEffect(() => {
    if (fresh.size === 0) return
    const t = setTimeout(() => setFresh(new Set()), 2500)
    return () => clearTimeout(t)
  }, [fresh])

  const libById = useMemo(() => new Map(foods.map((f) => [f.id, f])), [foods])
  const foodOf = (id: number) => libById.get(id)
  const rank = useMemo(() => recencyRank(hist), [hist])
  // 舊名字也要認得出是店名（parseBox 再換成正式店名）
  const stores = useMemo(() => [...knownStores(hist, foods), ...(rawStoreRows ?? []).flatMap((r) => r.aliases ?? [])], [hist, foods, rawStoreRows])
  const vendorOptions = useMemo(() => vendorOptionsOf(foods), [foods])
  const inMeal = new Set(items.flatMap((i) => (i.kind === 'lib' ? [i.key] : [])))
  const inMealFoods = new Set(items.flatMap((i) => (i.kind === 'lib' ? [i.foodId] : [])))

  /* ── 這一餐 ── */

  const patchItem = (id: string, fn: (i: MealItem) => MealItem) => setItems((prev) => prev.map((i) => (i.id === id ? fn(i) : i)))
  const add = (...next: MealItem[]) => {
    setErr(null)
    setItems((prev) => [...prev, ...next])
  }

  /** 剛加進來的裡面有挑料的底還沒挑料（從吃什麼、常吃組合帶來的舊滷味）：那一列直接展開，料格跟著打開（ModTokens），要挑了才能記下 */
  function openUnpicked(added: readonly LibItem[]): string | null {
    const first = added.find((i) => {
      const f = libById.get(i.foodId)
      return !!f && needsPick(f, i.mods)
    })
    if (first) setOpenId(first.id)
    return first?.id ?? null
  }

  function removeItem(id: string) {
    const i = items.findIndex((x) => x.id === id)
    const next = i >= 0 ? items[i + 1] : undefined
    focusNextRef.current = next ? next.id : ''
    setItems((prev) => prev.filter((x) => x.id !== id))
    setOpenId((o) => (o === id ? null : o))
    setFixes(({ [id]: _drop, ...rest }) => rest)
  }

  /* 份數：這一餐的列與頂端卡共用 */
  /* 打字途中不正規化（"1." 被改成 1 游標會跳走），能解析成正數就先更新小計；正規化留到 blur */
  const qtyTyped = <T extends { qty: number; qtyDraft: string }>(i: T, raw: string): T => {
    const n = parseTypedQty(raw)
    return n === null ? { ...i, qtyDraft: raw } : { ...i, qty: n, qtyDraft: raw }
  }
  /* 點膠囊、− ＋、離開欄位：都是定案的值 */
  const qtySettled = <T extends { qty: number; qtyDraft: string }>(i: T, raw: string | number): T => {
    const qty = normalizeQty(raw)
    return { ...i, qty, qtyDraft: String(qty) }
  }
  const typeQty = (id: string, raw: string) => patchItem(id, (i) => (i.kind === 'est' ? i : qtyTyped(i, raw)))
  const settleQty = (id: string, raw: string | number) => patchItem(id, (i) => (i.kind === 'est' ? i : qtySettled(i, raw)))
  function setMods(id: string, mods: string[]) {
    patchItem(id, (i) => {
      if (i.kind !== 'lib') return i
      const f = libById.get(i.foodId)
      return f ? { ...i, mods: normalizeMods(mods, f) } : i
    })
  }
  const patchDraft = (id: string, fn: (d: DraftItem) => DraftItem) => patchItem(id, (i) => (i.kind === 'draft' && i.saved === null ? fn(i) : i))

  /* ── AI 估（按了才叫，spec AC 5） ── */

  /** 送一樣去估：框清空，這一餐多一列估算中的；回來可能好幾樣，在原位換掉，第一樣展開。 */
  async function runEstimate(est: EstItem) {
    const gen = estReqRef.current
    setSaid('在看你吃了什麼…')
    try {
      const res = await estimateMeal(est.text)
      if (gen !== estReqRef.current) return
      // 那一列已經被拿掉了：結果丟掉
      if (!liveRef.current.some((x) => x.id === est.id)) return
      // 對食品庫時把店名一起看：AI 把店家拿掉的品名對到別家的那一筆，不自動換（v2.154 review H1）
      const context = est.store ? `${est.store} ${est.text}` : est.text
      /* 份數照 AI 回的（「兩杯冬瓜檸檬」＝2 份，數字是一份的）。講了份數的那段字（「兩杯冬瓜檸檬」）不是品名的叫法，不拿去學別名 */
      const typed = res.length === 1 && res[0].qty === 1 ? est.text : null
      const next: MealItem[] = resolveAfterAi(res, context, foods, rank, est.text, hasHalfQty(est.text)).map((d, i) => {
        const qty = normalizeQty(res[i].qty)
        const f = d.lib ? libById.get(d.lib.food.id) : undefined
        if (d.lib && f) return aiLibItem(f, d.lib.alias, est.store, typed, d.lib.mods, qty)
        // 自己加的選項照 AI 說的類型、框裡的店套（段 3b）；AI 假設的條件只有內建的，反推的基準不受影響
        const custom = customCtxOf({ name: d.name || d.aiName, category: d.category, vendor: est.store }, modLib, kindOf)
        return { id: newItemId(), kind: 'draft', draft: { ...d, custom }, qty, qtyDraft: String(qty), vendor: est.store, typed, saved: null }
      })
      setItems((prev) => prev.flatMap((x) => (x.id === est.id ? next : [x])))
      setFresh(new Set(next.map((x) => x.id)))
      // 一句話回好幾樣：第一樣展開（spec 我定的）
      if (next.length) setOpenId(next[0].id)
      // 份數不是 1 照列上的寫法唸「×2」與合計
      const times = (q: number) => (q === 1 ? '' : ` ×${q}`)
      setSaid(`估好了：${next.map((x) => (x.kind === 'draft' ? `${draftName(x.draft, meal ?? 'dinner')}${times(x.qty)} ${Math.round(x.draft.kcal * x.qty)} 卡` : x.kind === 'lib' ? `${foodOf(x.foodId)?.name ?? ''}${times(x.qty)}（食品庫）` : '')).join('、')}`)
    } catch {
      if (gen !== estReqRef.current) return
      patchItem(est.id, (x) => (x.kind === 'est' ? { ...x, status: 'error', startedAt: null } : x))
      // 那一列自己的 role=alert 會唸
      setSaid('')
    }
  }

  function estimate(bq: BoxQuery) {
    if (busy) return
    const text = [...aiText(bq)].slice(0, ESTIMATE_TEXT_MAX).join('')
    const est: EstItem = { id: newItemId(), kind: 'est', text, store: bq.storeOnly ? null : bq.store, status: 'busy', startedAt: Date.now() }
    setErr(null)
    setItems((prev) => [...prev, est])
    setQuery('')
    setFilterQuery('')
    setNotStore(null)
    // AI 鈕跟著搜尋結果卸載：焦點回框裡，可以接著打下一樣
    boxRef.current?.focus({ preventScroll: true })
    toTop()
    void runEstimate(est)
  }

  function retryEstimate(id: string) {
    const e = items.find((x) => x.id === id)
    if (e?.kind !== 'est' || busy) return
    const next: EstItem = { ...e, status: 'busy', startedAt: Date.now() }
    patchItem(id, () => next)
    void runEstimate(next)
  }

  /** AI 的列「食品庫有『X』N 卡　改用」：換成食品庫那一筆。店家照框裡打的；不寫品名、不學叫法——送去估的是一句話，不是它的名字（v2.179）。 */
  function adoptNear(id: string, foodId: number) {
    const it = items.find((x) => x.id === id)
    const f = libById.get(foodId)
    if (it?.kind !== 'draft' || !f) return
    // 份數照那一列（AI 回的「兩杯」，或使用者改過的）；條件照那一列現在選的，換成那一筆能用的（logMeal.adoptMods）
    const item = { ...libItem(f, { vendor: it.vendor, qty: it.qty, mods: adoptMods(it.draft, f) }), qtyDraft: it.qtyDraft }
    setItems((prev) => prev.map((x) => (x.id === id ? item : x)))
    // 改用的是挑料的底（0 卡的滷味）：那一列打開、料格跟著開，要挑了才能記下
    setOpenId((o) => (needsPick(f, item.mods) ? item.id : o === id ? null : o))
    focusLater(headOf(item.id))
  }

  const patchFix = (id: string, patch: Partial<FixState>) => setFixes((prev) => ({ ...prev, [id]: { ...(prev[id] ?? FIX_IDLE), ...patch } }))

  /* 不對？跟 AI 說：送估的那一段＋那一列目前的估算＋修正字，只換那一列。回來時那一列不在了就丟掉。失敗那一列維持原樣、修正字留著。 */
  async function submitFix(id: string) {
    const it = items.find((x) => x.id === id)
    const f = fixes[id]
    if (it?.kind !== 'draft' || it.saved !== null || it.qty !== 1 || !f || !canFix(it.draft) || !fixTextOk(f.text) || fixBusy) return
    const text = f.text.trim()
    patchFix(id, { status: 'busy' })
    try {
      const res = await estimateFix(it.draft.sentence as string, fixRequestItem(it.draft), text)
      const next = applyFix(it.draft, res, text)
      patchDraft(id, (x) => ({ ...x, draft: applyFix(x.draft, res, text) }))
      patchFix(id, { open: false, text: '', status: 'idle' })
      setSaid(`已照「${fixTag(text)}」修正，${draftName(next, meal ?? 'dinner')} ${next.kcal} 卡`)
    } catch {
      patchFix(id, { status: 'error' })
    }
  }

  /* ── 只記熱量（工具列那格原地展開） ── */

  const ratio = meal ? (props.macroRatios[meal] ?? null) : null
  function addKcalDraft(tier: TierKey | null) {
    const kcal = parseKcal(ownKcal)
    // 框裡的字還沒反映到清單（typing）：卡上的還是舊的那樣，判斷不了是不是猜的，同記下、再加一樣先不給按
    if ((tier === null && kcal === null) || typing) return
    const d = tier ? draftFromTier(tier, ratio) : draftFromKcal(kcal as number, ratio)
    const id = newItemId()
    add({ id, kind: 'draft', draft: d, qty: 1, qtyDraft: '1', vendor: null, typed: null, saved: null })
    // 頂端卡上是預選猜的（沒點、沒改過）：只記熱量取代它，不跟著記下（F5）。框清空——框空著、這一餐有東西時不預選，卡就收掉。
    // 自己點的、改過的（釘住的）照留；已加的本來就不動
    if (selItems.length > 0 && !(chosen && chosen.q === pickQ && chosen.id === selId)) {
      setQuery('')
      setFilterQuery('')
      setNotStore(null)
      setSaid(`已記約 ${Math.round(d.kcal)} 卡，取代${selItems.map((i) => i.name ?? foodOf(i.foodId)?.name ?? '').join('、')}`)
    }
    setKcalOpen(false)
    setOwnKcal('')
    // 面板收起、按下去的那顆跟著不見：焦點接到剛多的那一列
    focusLater(headOf(id))
  }

  /* ── 加入 ── */

  const addBlocked = unsettled(items) > 0 || fixBusy || !meal
  /* 「加入」：食品庫的照勾的寫；AI 估好的先存進食品庫（同名已有就不另建），只記熱量的、半份的不建食物（段 2 乙），再一起寫 intake。
     中途失敗按重試：已經存好的不再存一次（DraftItem.saved），不會在食品庫留下重複的列。
     加入成功後才把叫法記成別名（背景，畫面上不出現）。 */
  async function submit() {
    if (allItems.length === 0 || busy || !meal || addBlocked || pickMissing) return
    setBusy(true)
    setErr(null)
    try {
      const rows: NewIntake[] = []
      const wants: { foodId: number; alias: string }[] = []
      /* 這次加入剛建的食物：同一次有兩樣同名的估算，第二樣要看得到第一樣、不另建（App 的 foods 這時還沒更新） */
      const created: Food[] = []
      // 已加的＋頂端卡選的那一樣（或整組）一起寫
      for (const it of allItems) {
        if (it.kind === 'lib') {
          const f = libById.get(it.foodId)
          // 食品庫那一筆不見了（別的裝置刪掉）：不能靜靜少記一樣，講出來讓人拿掉
          if (!f) throw new Error(`「${it.name ?? '有一樣'}」已經不在食品庫，拿掉它再記下`)
          rows.push(libIntake(it, f, meal, dayData.date))
          if (it.alias) wants.push({ foodId: it.foodId, alias: it.alias })
        } else if (it.kind === 'draft') {
          let saved = it.saved
          if (!saved) {
            const plan = savePlan(it, meal, [...foods, ...created], rank)
            // 不建食物：紀錄自帶品名與類型，沒有東西要記著（重試時再算一次一樣）
            if (plan.kind === 'once') {
              rows.push(onceIntake(it, plan, meal, dayData.date))
              continue
            }
            if (plan.kind === 'existing') saved = { foodId: plan.foodId, alias: plan.alias, mods: plan.mods }
            else {
              const f = await onCreateEstimateFood(plan.food)
              created.push(f)
              saved = { foodId: f.id, alias: null, mods: plan.mods }
            }
            const s = saved
            patchItem(it.id, (x) => (x.kind === 'draft' ? { ...x, saved: s } : x))
          }
          rows.push(draftIntake(it, saved.foodId, meal, dayData.date, saved.mods))
          if (saved.alias) wants.push({ foodId: saved.foodId, alias: saved.alias })
        }
      }
      await onCreateIntake(rows)
      /* 成功後 App 會把 open 翻成 false，交給 SpringSheet 播退場；不在這裡 setBusy(false)——下次開啟時 reset effect 處理。
         叫法是背景學的（spec「系統學兩件事」）：存不進去就是這次沒學到，下次打一樣的字勾一樣的再學；走背景失敗的那條路（console.warn，
         同類型補判），不打斷使用者 */
      for (const [id, aliases] of aliasUpdates(wants, foodOf)) {
        void onUpdateFood(id, { aliases }).catch((e) => console.warn('[叫法] 別名存不進去，下次再學', e))
      }
      /* 店類也是背景學的（段 2 甲）：框裡打的店名還沒有店類時，從這次記在那家的餐點、飲料推；stores 讀不到就不學。
         近 60 天紀錄沒讀到也不學：「它其他已知的店」少看一家就可能寫錯，而寫了的列不會被覆蓋 */
      if (storeRows && histState === 'done') {
        const picks = allItems.flatMap((it) => {
          const f = it.kind === 'lib' ? libById.get(it.foodId) : undefined
          return it.kind === 'lib' && f ? [{ vendor: it.vendor, food: f }] : []
        })
        for (const s of learnStoreKinds(picks, storesOf, storeRows)) {
          void addStore(s.name, s.kind).catch((e) => console.warn('[店類] 存不進去，下次再學', e))
        }
      }
    } catch (e) {
      setBusy(false)
      setErr(friendlyError(errMsg(e)))
    }
  }

  /* ── 食品庫頁、新增食物 ── */

  /** 食品庫頁：這一樣已經在這一餐（不管是從哪裡、記成什麼品名店家）就是 ✓，再按一次把它拿掉；不重複加。 */
  function libToggle(f: Food) {
    const key = pickKey(f, null, null)
    if (inMealFoods.has(f.id)) {
      setItems((prev) => prev.filter((i) => !(i.kind === 'lib' && i.foodId === f.id)))
      setLibKeys((s) => {
        const n = new Set(s)
        n.delete(key)
        return n
      })
    } else {
      const it = libItem(f)
      add(it)
      // 挑料的底：回記一筆時那一列已經打開、料格開著
      openUnpicked([it])
      setLibKeys((s) => new Set(s).add(key))
    }
  }
  function openLibrary() {
    setLibKeys(new Set())
    setKcalOpen(false)
    setView('library')
    focusLater('.libp-head .back-btn')
  }
  function backToMain() {
    setView('main')
    focusLater('.log-tool[data-tool="library"]')
  }
  /** 「＋ 加選項」、組裡的「＋」、料格的「＋」（段 3b）：在 sheet 裡換頁。row＝從哪一列來（頂端卡是 'pick'），回來時那一列那一組打開。 */
  function openAddMod(row: string, f: MealFood, kind: AddModKind) {
    if (!modLib) return
    let mode: AddModMode
    if (kind.kind === 'option') {
      const group = f.custom?.groups.find((g) => g.id === kind.groupId)
      if (!group) return
      mode = { kind: 'option', group }
    } else mode = kind
    const food: ModSubject = { ...f, base: { kcal: num(f.kcal), protein: num(f.protein), fat: num(f.fat), carb: num(f.carb) } }
    setAddMod({ mode, row, food })
    setModReopen(null)
    // 頂端卡那一樣釘住：回來時預選規則變了也還是它
    if (row === 'pick') pinSel()
    setView('addmod')
    focusLater('.libp-head .back-btn')
  }
  function closeAddMod(done: { key: string; note: string } | null) {
    const row = addMod?.row ?? ''
    setAddMod(null)
    setModReopen(done ? { row, ...done } : null)
    setView('main')
    // 那一列要開著：頂端卡一直開著；這一餐的列加完時可能被收起了
    if (row !== 'pick') setOpenId(row)
    focusLater(done?.key ? `[aria-controls="mt-${CSS.escape(row)}-${done.key}"]` : row === 'pick' ? '.pick-card' : headOf(row))
  }
  /** 吃什麼點一列：整組加進這一餐（份量、微調照最近那次；這一餐已經有的食物不重複加），回到記一筆，焦點接到剛加的第一列。 */
  function pickCombo(c: Combo) {
    const added = c.rows.filter((r) => !inMealFoods.has(r.food.id)).map((r) => libItem(r.food, { name: r.name, vendor: r.vendor, qty: r.qty, mods: r.mods, snap: r.snap }))
    if (added.length) add(...added)
    openUnpicked(added)
    setDecidePick(added.map((a) => a.id))
    setSwapped(null)
    setView('main')
    focusLater(added.length ? headOf(added[0].id) : `input[aria-label="${BOX_LABEL}"]`)
  }
  /** 「換一個」：拿掉剛從吃什麼放進來的那幾列（先收著，不換了還放得回去），回到剛才那一頁。 */
  function backToDecide() {
    const ids = new Set(decidePick)
    setSwapped(items.filter((x) => ids.has(x.id)))
    setItems((prev) => prev.filter((x) => !ids.has(x.id)))
    setOpenId((o) => (o !== null && ids.has(o) ? null : o))
    setFixes((prev) => Object.fromEntries(Object.entries(prev).filter(([id]) => !ids.has(id))))
    setDecidePick([])
    setKcalOpen(false)
    setView('decide')
    focusLater(decidePage.step === 'kinds' ? '.dm-head .chip[aria-pressed="true"]' : '.libp-head .back-btn')
  }
  /** 吃什麼回記一筆（空狀態的「記一筆」、換一個之後的「‹ 記一筆」）：換一個拿掉的放回去。 */
  function decideToLog() {
    if (swapped?.length) {
      setItems((prev) => [...prev, ...swapped])
      setDecidePick(swapped.map((x) => x.id))
    }
    setSwapped(null)
    setView('main')
    focusLater(swapped?.length ? '.dm-from button' : `input[aria-label="${BOX_LABEL}"]`)
  }
  function openFoodForm(prefill: string) {
    setFoodForm({ ...BLANK_FOOD_FORM, name: prefill })
    setErr(null)
    setView('food-form')
  }
  /* 新增時查重（AC 13）：同店家同品名（或別名）擋下、給「改用那筆」；只有品名一樣、店家不同就一行提醒、照樣能存。 */
  const formDup = duplicateCheck({ name: foodForm.name, vendor: foodForm.vendor.trim() || null, aliases: foodForm.aliases }, foods)
  /** 查重擋下時「改用那筆」：不新增，把食品庫那一筆加進這一餐、回主畫面。 */
  function pickExisting(f: Food) {
    const it = libItem(f)
    if (!inMealFoods.has(f.id)) add(it)
    setView('main')
    setErr(null)
    focusLater(inMealFoods.has(f.id) ? `input[aria-label="${BOX_LABEL}"]` : headOf(it.id))
  }
  async function submitFoodForm() {
    if (busy) return
    const validated = validateFoodForm(foodForm)
    if ('error' in validated) return setErr(validated.error)
    if (formDup.block) return setErr(null)
    setBusy(true)
    setErr(null)
    try {
      const created = await onCreateFood(validated.food)
      /* 新增完直接加進這一餐、回主畫面——這顆鈕只承諾「加入食品庫」，真正記進 intake 仍要按「加入」 */
      const it = libItem(created)
      add(it)
      setView('main')
      focusLater(headOf(it.id))
      setBusy(false)
    } catch (e) {
      setBusy(false)
      setErr(friendlyError(errMsg(e)))
    }
  }

  /* ── 框 ── */

  function handleQueryChange(e: ChangeEvent<HTMLInputElement>) {
    const v = e.target.value
    setQuery(v)
    if (!composingRef.current) setFilterQuery(v)
  }
  function handleCompositionEnd(e: CompositionEvent<HTMLInputElement>) {
    composingRef.current = false
    setFilterQuery(e.currentTarget.value)
  }
  function clearBox() {
    setQuery('')
    setFilterQuery('')
    setNotStore(null)
    boxRef.current?.focus({ preventScroll: true })
  }

  /* ── 數字 ── */

  /* v2.47：不是 `=== localDate()`——明天也算「還能改變結果」，確認列要顯示「剩 N」。 */
  const plannable = isPlannable(dayData.date)
  const eaten = sumIntake(dayRows)
  const loggedMeals = new Set(dayRows.map((r) => r.meal))
  const sumItems = (list: readonly MealItem[]) =>
    list.reduce(
      (t, it) => {
        const x = itemTotals(it, foodOf)
        return x ? { n: t.n + 1, kcal: t.kcal + x.kcal, protein: t.protein + x.protein, fat: t.fat + x.fat, carb: t.carb + x.carb } : t
      },
      { n: 0, kcal: 0, protein: 0, fat: 0, carb: 0 },
    )
  /** 已加的（不含頂端卡選的）：吃什麼的「還能吃」、找東西的列的超標基準看它。 */
  const cartTotals = sumItems(items)
  const addOn = (t: IntakeTotals): IntakeTotals => ({ kcal: eaten.kcal + t.kcal, protein: eaten.protein + t.protein, fat: eaten.fat + t.fat, carb: eaten.carb + t.carb })
  const cartCombined = addOn(cartTotals)
  /** 找東西的列：換上它會超標多少（逐筆超標預警，v2.10；基準含這一餐已經加的，不含頂端卡——列是「換成這個」）。 */
  const overOf = (u: { kcal: number; fat: number; carb: number }) => {
    const o = rowOverage(cartCombined, u.kcal, u.fat, u.carb, targets)
    const delta = formatOverDelta(o)
    return o.kcal > 0 || delta ? { delta, aria: formatOverAria(o) } : null
  }
  /** snap＝從紀錄來的列（常吃、整組、照上次）那筆存的單份值：挑料的底沒挑料的舊紀錄照它顯示（logMeal.perServing）；頂端卡上要記下的不帶 */
  const unitOf = (r: { food: MealFood; mods: readonly string[]; qty: number; snap?: RecordRow['snap'] }) => {
    const u = perServing(r.food, r.mods, r.snap)
    return { kcal: u.kcal * r.qty, protein: u.protein * r.qty, fat: u.fat * r.qty, carb: u.carb * r.qty }
  }
  /* 軟性排序（v2.15）：吃得下的排前面，基準是今日已吃（不含這一餐，勾一樣整張不重排）；搜尋結果在完全符合之後才看它 */
  const sortedFoods = useMemo(() => {
    const byName = [...foods].sort(byFoodName)
    return byQuotaFit(byName, overQuotaAmounts(byName, () => 1, eaten, targets))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [foods, eaten.kcal, eaten.fat, eaten.carb, targets])

  /* ── 找東西的列 ── */

  const label = meal ? mealLabel(meal) : ''
  /* 跟框無關的（常吃、整組、每一樣最近一次）：紀錄、食品庫、餐別一變才重算 */
  const freq = useMemo(() => (meal ? frequentRows(hist, meal, (id) => libById.get(id)) : []), [hist, libById, meal])
  const combo = useMemo(() => (meal ? lastCombo(hist, meal, dayData.date, (id) => libById.get(id)) : null), [hist, libById, meal, dayData.date])
  const last = useMemo(() => lastRecords(hist, (id) => libById.get(id)), [hist, libById])
  /* 跟框有關的：打字時清單晚一拍跟上（useDeferredValue），框本身不卡 */
  const deferredQuery = useDeferredValue(filterQuery)
  /* 店類（段 2 甲）：stores 讀到了才認；打店類時那一類店家的食物從每筆食物掛的店推（食物的店家、「店家 品名」別名、近 60 天在哪家記過） */
  const kinds = useMemo(() => (storeRows ? storeKinds(storeRows) : []), [storeRows])
  const storesOf = useMemo(() => foodStores(foods, hist), [foods, hist])
  const bq = useMemo(() => parseBox(deferredQuery, stores, notStore, kinds, canon), [deferredQuery, stores, notStore, kinds, canon])
  /** 舊紀錄自己的品名（以前代替記的「油雞腿飯」）：搜尋時當那筆食物的叫法（v2.179） */
  const oldNames = useMemo(() => recordNames(hist, (id) => libById.get(id)), [hist, libById])
  /** 框的解讀 → 對到的食物（記一筆的框與吃什麼的搜尋框同一套） */
  /* 一樣東西一列（地基重做段 1，v2.179）：品名、叫法、舊紀錄的品名、店家怎麼對到都併成食物那一列；打店名時那家的東西排最前。
     打店類：照字找＋那一類店家的食物，或在那一類裡找；店類不是店，不記店家、不出「在 X 買」。規則在 storeKind.boxHits（食品庫的搜尋同一支） */
  const hitsFor = useCallback(
    (bq: BoxQuery) => boxHits(bq, sortedFoods, { records: hist, foodOf: (id) => libById.get(id), names: oldNames, rows: storeRows, storesOf }),
    [hist, libById, sortedFoods, oldNames, storeRows, storesOf],
  )
  const found = useMemo(() => {
    if (!bq) return null
    return hitsFor(bq).map((h) => {
      // 勾了要記成什麼（叫法、店家、打的條件字）每一列算一次；也照上次的微調（v2.156「照上次」）：這一樣（含框裡的店家）最近一次的，沒有就看食物本身那一樣的。
      // 打了條件字的那一組照打的（同組只留後面的），打了「無糖」「大杯」的那一組不照上次，其餘照上次
      const it = foundItem(h.food, h, bq)
      const { clear } = typedMods(h.food, h, bq)
      const prev = last.get(it.key) ?? last.get(pickKey(h.food, null, null))
      const kept = clear.reduce((acc, g) => pickInGroup(acc, g, null, h.food), prev?.mods ?? [])
      const typed = normalizeMods([...kept, ...it.mods], h.food)
      // 條件不再寫成列上小字（v2.188：列只放品名＋店家或熱量），選上頂端卡後看微調那一句
      // 上次帶著解不出來的自訂選項（段 3a）：數字只能照那筆紀錄的單份值，所以打的條件字改到認得的那半時算不出來——
      // 這一列照上次原樣、不套打的字（套了會記成新的代碼配舊的數字）
      const prevMods = prev && hasUnknownMods(prev.mods, h.food) ? normalizeMods(prev.mods, h.food) : null
      const keep = prevMods !== null && !sameKnownMods(typed, prevMods, h.food) ? prevMods : null
      const mods = keep ?? typed
      // 沒套的打的字寫一行告訴你（不然打了「不要飯」卻照上次記，看不出來）
      const skipped = keep ? it.mods.filter((c) => !keep.includes(c)).flatMap((c) => modLabel(c) ?? []) : null
      return {
        h,
        item: { ...it, mods, ...(prev?.snap && hasUnknownMods(mods, h.food) ? { snap: prev.snap } : {}), ...(skipped ? { skipped } : {}) },
        snap: prev?.snap ?? null,
      }
    })
  }, [bq, hitsFor, last])

  /* 最剛好的兩個門檻：跟今日頁晚餐建議同一支（helpPick.bestNeed），兩邊的第一名才會是同一組 */
  const need = bestNeed(targets, eaten, cartTotals, weightKg)
  const room = need.room

  /* 吃什麼（spec「決定吃什麼」）：候選是這一餐吃過的整餐，拿掉這一餐已經有的食物再算（只看真的會加進去的） */
  const pastCombos = useMemo(() => (meal ? mealCombos(hist, meal, dayData.date, (id) => libById.get(id)) : []), [hist, libById, meal, dayData.date])
  /* 候選跟今日頁晚餐建議同一支（helpPick.helpCandidates）：拿掉這一餐已有的 → 這一餐已經有正餐時只推同一家 → 避開當天別餐吃過的店（v2.173）。
     這一餐每一樣看類型與店家（紀錄記的店家優先）；AI 還在估的那一列還沒有類型，不算 */
  const anchors = items.flatMap((i): MealAnchor[] => {
    if (i.kind === 'draft') return [{ category: i.draft.category, vendor: i.vendor }]
    if (i.kind !== 'lib') return []
    const f = libById.get(i.foodId)
    return f ? [{ category: f.category, vendor: i.vendor ?? f.vendor }] : []
  })
  const { notInMeal, sameShop, combos } = helpCandidates(pastCombos, inMealFoods, anchors, meal ? otherMealAnchors(dayRows, meal) : [])
  const decideLoad = histState === 'loading' ? '讀取你吃過的…' : histState === 'error' ? '讀不到你的紀錄，推不出來；連上網路後重開一次' : null
  /* 一類吃過、卻一組都推不出來的原因（格子的小字與空狀態）：都已經在這一餐 → 這一餐已經有別家的正餐 → 今天別餐吃過那家 */
  const offWhy = (kind: FoodCategory): OffWhy | null => {
    if (!meal) return null
    const has = (cs: readonly Combo[]) => cs.some((c) => comboKind(c) === kind)
    if (!has(pastCombos)) return null
    if (!has(notInMeal)) return { tile: '已經在這一餐', title: `${kind}已經在這一餐了`, desc: '這一類吃過的都已經在這一餐。' }
    if (!has(sameShop)) return { tile: '這餐選了別家', title: `${kind}沒有同一家的`, desc: '這一餐已經有別家的正餐，只推同一家。' }
    const at = eatenAtMeal(pastCombos.filter((c) => comboKind(c) === kind), dayRows, meal)
    return at ? { tile: '今天吃過', title: `${kind}今天${mealLabel(at as MealKey)}吃過了`, desc: `那家先不推，${label}換別的。` } : null
  }
  /* 吃什麼的搜尋：不分餐別的整餐＋食品庫裡其他對到的 */
  // 只在吃什麼那一頁算：回記一筆後框裡的字留著（換一個要回結果），別讓記一筆每打一字都重搜
  const decideFind = view === 'decide' && decidePage.step === 'kinds' ? (decidePage.find ?? '') : ''
  const allCombos = useMemo(() => allMealCombos(hist, dayData.date, (id) => libById.get(id)), [hist, libById, dayData.date])
  const decideQuery = parseBox(decideFind, stores, null, kinds, canon)
  const decideResults = decideQuery ? searchCombos(allCombos, hitsFor(decideQuery).map((h) => h.food), inMealFoods) : null
  /* 吃什麼進一家店（段 3a「挑」）：那家的東西＝屬於那家的＋叫法掛在那家的＋近 60 天在那家記過的不分店東西，照最剛好排、這一餐已有的不列 */
  const decideEntries = useMemo(() => (view === 'decide' ? storeEntries(foods, hist, storeRows ?? [], dayData.date) : []), [view, foods, hist, storeRows, dayData.date])
  const storeAllEntry = decideQuery?.storeOnly && decideQuery.store ? decideEntries.find((e) => e.key === foldKey(decideQuery.store ?? '')) : undefined
  const storePage = decidePage.step === 'store' ? decidePage : null
  const storePageEntry = storePage ? (decideEntries.find((e) => e.key === foldKey(storePage.store)) ?? null) : null
  const storePageRows = storePageEntry ? storeChoices(storePageEntry, hist, inMealFoods, room, need.protein, dayData.date) : []
  const decideMeals = MEALS.filter((m) => !loggedMeals.has(m.key) || m.key === meal).map((m) => m.key)
  /** 記一筆頂端「從吃什麼挑的」：挑來的那幾列還有一列在這一餐才出。 */
  const fromDecide = decidePick.some((id) => items.some((i) => i.id === id))

  /* ── 先選好一個（spec「記一筆：先選好一個」）：清單上面一張卡放選好的那一樣，猜對直接記下；多樣按「再加一樣」 ── */

  const q = deferredQuery
  /** 選擇記在哪個「框的解讀」下：字，加上按掉的店名（「不是店名」不改字、只改解讀，review L2）。 */
  const pickQ = `${deferredQuery}\u0000${notStore ?? ''}`
  const boxEmpty = !bq || !found
  /* 框空著時「已加」比食物不比 key：常吃、整組照舊紀錄帶了品名店家，key 跟從搜尋、食品庫加的同一樣不同，比 key 會重複記（review M1；搜尋沒打店名、吃什麼也比食物） */
  const comboLeft = combo ? combo.rows.filter((r) => !inMealFoods.has(r.food.id)) : []
  const often = useMemo(() => oftenCombo(pastCombos, combo ? combo.rows.map((r) => r.food.id) : null), [pastCombos, combo])
  const oftenLeft = often ? often.rows.filter((r) => !inMealFoods.has(r.food.id)) : []
  /** 卡上與清單的一樣：id 固定（`pick-…`），卡上的微調才不會每畫一次就換一組元素；加進去時才換成新的 id。 */
  const cands = !bq || !found
    ? freq.map((r) => ({
        key: r.key,
        added: inMealFoods.has(r.food.id),
        item: { ...libItem(r.food, { name: r.name, vendor: r.vendor, qty: r.qty, mods: r.mods, snap: r.snap }), id: `pick-${r.key}` },
        food: r.food,
        name: r.name ?? r.food.name,
        vendor: r.vendor ?? r.food.vendor,
        hits: undefined as readonly number[] | undefined,
        aka: null as string | null,
        date: r.date,
        snap: r.snap,
      }))
    : found.map(({ h, item, snap }) => ({
        key: item.key,
        // 已加：沒打店名＝這一餐有這樣就算；打了店名只看記成那家的（spec「搜尋」已加那條）
        added: bq.store ? inMeal.has(item.key) : inMealFoods.has(h.food.id),
        item: { ...item, id: `pick-${item.key}` },
        food: h.food as MealFood,
        name: h.food.name,
        vendor: bq.store ? (h.atStore ? bq.store : null) : h.food.vendor,
        hits: h.hits as readonly number[] | undefined,
        aka: h.aka ?? null,
        date: (last.get(item.key) ?? last.get(pickKey(h.food, null, null)))?.date ?? null,
        snap,
      }))
  /** 整組裡有還沒挑料的滷味（底還不是 0 時記的）：卡上沒有料格，選了就整組放進已加、那一列打開料格（pick）；也不預選它。 */
  const comboUnpicked = (rows: readonly RecordRow[]) => rows.some((r) => needsPick(r.food, r.mods))
  const autoPick = preselect({ boxEmpty, cartEmpty: items.length === 0, rows: cands, hasLastCombo: comboLeft.length > 0 && !comboUnpicked(comboLeft) })
  const pickable = (id: string) =>
    id === LAST_COMBO ? boxEmpty && comboLeft.length > 0 : id === OFTEN_COMBO ? boxEmpty && oftenLeft.length > 0 : cands.some((c) => c.key === id && !c.added)
  const selId = effectivePick(chosen && chosen.q === pickQ ? chosen.id : null, autoPick, pickable)
  const selCand = selId === null ? undefined : cands.find((c) => c.key === selId)
  /* 卡上改過的只疊份數與微調，其餘（叫法、店家、打的條件）照現在的解讀（review L2） */
  const selItem = selCand
    ? selEdit && selEdit.q === pickQ && selEdit.key === selCand.key
      ? { ...selCand.item, qty: selEdit.qty, qtyDraft: selEdit.qtyDraft, mods: selEdit.mods }
      : selCand.item
    : null
  const comboItems = (rows: readonly RecordRow[]) => rows.map((r) => libItem(r.food, { name: r.name, vendor: r.vendor, qty: r.qty, mods: r.mods, snap: r.snap }))
  const selItems: LibItem[] = selItem ? [selItem] : selId === LAST_COMBO ? comboItems(comboLeft) : selId === OFTEN_COMBO ? comboItems(oftenLeft) : []
  /** 框裡的字還沒反映到清單（注音組字中、清單晚一拍）：卡上的還是舊的那樣，這時不能記下、不能再加一樣（review Q1） */
  const typing = query !== deferredQuery
  /** 記下的是這些：已加的＋頂端卡選的。 */
  const allItems: MealItem[] = [...items, ...selItems]
  /** 挑料的底（0 卡的滷味）還沒挑料：記不下（spec「挑料」） */
  const pickMissing = allItems.some((i) => {
    const f = i.kind === 'lib' ? libById.get(i.foodId) : undefined
    return i.kind === 'lib' && !!f && needsPick(f, i.mods)
  })
  const totals = sumItems(allItems)
  const combined = addOn(totals)

  /** 點一列：換上頂端卡（原本卡上那樣回清單原位）；焦點接到卡上，按的那列跟著不見了。
   *  整組裡有還沒挑料的滷味：直接整組放進已加、那一列打開料格，焦點接到那一列（卡上沒有料格，放上卡只會卡在「還沒挑料」）。 */
  function pick(id: string) {
    const rows = id === LAST_COMBO ? comboLeft : id === OFTEN_COMBO ? oftenLeft : null
    if (rows && comboUnpicked(rows)) {
      const moved = comboItems(rows)
      add(...moved)
      const oid = openUnpicked(moved)
      const openRow = moved.find((i) => i.id === oid) ?? moved[0]
      setChosen(null)
      setSelEdit(null)
      const nm = (i: LibItem) => i.name ?? foodOf(i.foodId)?.name ?? ''
      setSaid(`已加${moved.map(nm).join('、')}，${nm(openRow)}要挑料`)
      focusLater(headOf(openRow.id))
      return
    }
    setChosen({ q: pickQ, id })
    focusLater('.pick-card')
  }
  /** 釘住卡上現在那一樣：動過卡（改份數、微調）或加了搭配卡之後，預選規則變了也不換掉它（review H1、M2）。 */
  const pinSel = () => {
    if (selId !== null) setChosen({ q: pickQ, id: selId })
  }
  const editSel = (fn: (i: LibItem) => LibItem) => {
    if (!selItem) return
    const next = fn(selItem)
    setSelEdit({ q: pickQ, key: selItem.key, qty: next.qty, qtyDraft: next.qtyDraft, mods: next.mods })
    pinSel()
  }
  /** 「再加一樣」：選的那樣（或整組）放進已加，框清空、焦點回框，接著找下一樣。 */
  function addMore() {
    if (busy || selItems.length === 0) return
    const moved = selItems.map((i) => ({ ...i, id: newItemId() }))
    add(...moved)
    openUnpicked(moved)
    setChosen(null)
    setSelEdit(null)
    setMoreFor(null)
    setQuery('')
    setFilterQuery('')
    setNotStore(null)
    setSaid(`已加${moved.map((i) => i.name ?? foodOf(i.foodId)?.name ?? '').join('、')}，可以找下一樣`)
    boxRef.current?.focus({ preventScroll: true })
    toTop()
  }

  const ago = (date: string | null) => {
    if (!date) return null
    const d = daysBetween(date, dayData.date)
    return d <= 0 ? '今天吃過' : `上次 ${d} 天前`
  }
  const comboTotal = (rows: readonly RecordRow[]) =>
    rows.reduce((a, r) => {
      const u = unitOf(r)
      return { kcal: a.kcal + u.kcal, protein: a.protein + u.protein, fat: a.fat + u.fat, carb: a.carb + u.carb }
    }, { kcal: 0, protein: 0, fat: 0, carb: 0 })
  const comboNames = (rows: readonly RecordRow[]) => rows.map((r) => r.name ?? r.food.name).join('、')

  let card = null
  if (selCand && selItem) {
    const u = unitOf({ food: selCand.food, mods: selItem.mods, qty: selItem.qty })
    const base = unitOf({ food: selCand.food, mods: selCand.item.mods, qty: selCand.item.qty })
    card = (
      <PickCard
        why={selId === autoPick ? (boxEmpty ? `${label}最常吃` : '最可能') : '你選的'}
        whyRest={ago(selCand.date)}
        name={selCand.name}
        hits={selCand.hits}
        vendor={selCand.vendor}
        aka={selCand.aka}
        kcal={u.kcal}
        delta={u.kcal - base.kcal}
        over={!!overOf(u)}
      >
        <ModTokens
          key={selCand.key}
          rowId="pick"
          target={selCand.food}
          pickBase={isPickBase(selCand.food, num(selCand.food.kcal))}
          mods={selItem.mods}
          // 帶著解不出來的自訂選項（段 3a）：微調那句收起，改份數照那筆紀錄的單份值
          showMods={!hasUnknownMods(selItem.mods, selCand.food)}
          aiMods={null}
          qty={selItem.qty}
          qtyDraft={selItem.qtyDraft}
          name={selCand.name}
          disabled={busy}
          qtyDisabled={busy}
          onMods={(m) => editSel((i) => ({ ...i, mods: normalizeMods(m, selCand.food) }))}
          onQtySet={(n) => editSel((i) => qtySettled(i, n))}
          onQtyInput={(raw) => editSel((i) => qtyTyped(i, raw))}
          onQtyBlur={(raw) => editSel((i) => qtySettled(i, raw))}
          onAddGroup={modLib ? () => openAddMod('pick', selCand.food, { kind: 'group' }) : undefined}
          onAddOption={modLib ? (groupId) => openAddMod('pick', selCand.food, { kind: 'option', groupId }) : undefined}
          onAddPick={modLib ? () => openAddMod('pick', selCand.food, { kind: 'pick' }) : undefined}
          reopen={modReopen?.row === 'pick' ? modReopen : null}
        />
        {selItem.skipped && <p className="mods-skipped">{skippedNote(selItem.skipped)}</p>}
      </PickCard>
    )
  } else if (selId === LAST_COMBO && combo) {
    const t = comboTotal(comboLeft)
    card = <PickCard why={`照上次${label}`} whyRest={weekdayDate(combo.date)} name={comboNames(comboLeft)} kcal={t.kcal} over={!!overOf(t)} />
  } else if (selId === OFTEN_COMBO && often) {
    const t = comboTotal(oftenLeft)
    card = <PickCard why={`${label}常吃組合`} whyRest={`吃過 ${often.count} 次`} name={comboNames(oftenLeft)} kcal={t.kcal} over={!!overOf(t)} />
  }

  const others = cands.filter((c) => c.key !== selId)
  const showVendor = vendorKeys(cands)
  const pickRow = (c: (typeof cands)[number]) => {
    const u = unitOf({ food: c.food, mods: c.item.mods, qty: c.item.qty, snap: c.snap })
    return (
      <PickRow
        key={c.key}
        rowKey={c.key}
        name={c.name}
        hits={c.hits}
        vendor={showVendor.has(c.key) ? c.vendor : null}
        aka={c.aka}
        kcal={u.kcal}
        pick={pickUnpriced({ food: c.food, mods: c.item.mods, snap: c.snap })}
        over={!!overOf(u)}
        added={c.added}
        disabled={busy}
        onPick={() => pick(c.key)}
      />
    )
  }

  let listBody
  if (!bq || !found) {
    const comboRow = (id: string, name: string, sub: string, rows: readonly RecordRow[]) => {
      const t = comboTotal(rows)
      return <PickRow key={id} rowKey={id} lead="整組" name={name} sub={sub} kcal={t.kcal} over={!!overOf(t)} added={false} disabled={busy} onPick={() => pick(id)} />
    }
    const showLast = combo && comboLeft.length > 0 && selId !== LAST_COMBO
    const showOften = often && oftenLeft.length > 0 && selId !== OFTEN_COMBO
    listBody = (
      <>
        {card}
        {(showLast || showOften) && (
          <ul className="find-list">
            {/* 整組只加這一餐還沒有的那幾樣，都有了就不出 */}
            {showLast && comboRow(LAST_COMBO, `上次${label}：${comboNames(comboLeft)}`, weekdayDate(combo.date), comboLeft)}
            {showOften && comboRow(OFTEN_COMBO, `${label}常吃組合：${comboNames(oftenLeft)}`, `吃過 ${often.count} 次`, oftenLeft)}
          </ul>
        )}
        <section aria-label={`${label}常吃`}>
          <h3 className="sect-lb">{label}常吃</h3>
          {freq.length === 0 && !combo ? (
            <p className="find-empty">{foods.length === 0 ? '食品庫還是空的。在上面打品名找、或用「食品庫」新增第一筆。' : `還沒有${label}的紀錄。在上面打品名或店家找。`}</p>
          ) : (
            others.length > 0 && <ul className="find-list">{others.map(pickRow)}</ul>
          )}
        </section>
      </>
    )
  } else {
    const shown = moreFor === pickQ ? others : others.slice(0, 2)
    listBody = (
      <section aria-label="搜尋結果">
        {found.length === 0 && <p className="find-empty">沒有「{q.trim()}」</p>}
        {card}
        {shown.length > 0 && <ul className="find-list">{shown.map(pickRow)}</ul>}
        {shown.length < others.length && (
          <button
            className="pick-more"
            type="button"
            onClick={() => {
              setMoreFor(pickQ)
              // 這顆按了就卸載：焦點接到剛展開的第一筆
              focusLater(`.pick-row[data-key="${CSS.escape(others[shown.length].key)}"]`)
            }}
          >
            還有 {others.length - shown.length} 筆
          </button>
        )}
        {/* 永遠在最下面：送的是去掉店名的那段（spec AC 5）；按了才叫。整串只是店名時不出（「用 AI 估『全家』」沒有意義） */}
        {!bq.storeOnly && (
          <div className="ai-card">
            <p>食品庫沒有你吃的那個？</p>
            <button className="ai-card-btn" type="button" disabled={busy} onClick={() => estimate(bq)}>
              用 AI 估「{aiText(bq)}」
            </button>
          </div>
        )}
      </section>
    )
  }

  /* 搭配卡（spec 情境一）：這一餐（含頂端卡選的那樣）有正餐類、還沒有飲料時，跟這一餐一起吃過、放得進今天剩下額度的飲料點心；點了直接進已加 */
  const libFoods = allItems.flatMap((i) => (i.kind === 'lib' ? [libById.get(i.foodId)] : [])).filter((f) => f !== undefined)
  const pairRoom = bestNeed(targets, eaten, totals, weightKg).room
  const pairs = wantsPair(libFoods.map((f) => f.category))
    ? pairCandidates(hist, new Set(libFoods.map((f) => f.id)), foodOf, { exclude: new Set([...inMeal, ...selItems.map((i) => i.key)]), room: pairRoom })
    : []

  /* ── 底部確認列 ── */

  const waitingN = unsettled(items)
  const reason = waitingN > 0 ? `還有 ${waitingN} 樣${waitWord(items)}` : fixBusy ? '正在跟 AI 說，好了才能記下' : !meal ? '先選是哪一餐' : pickMissing ? '還沒挑料' : null
  function renderPickBar() {
    const t = totals
    const right = pickBarRight(plannable, eaten.kcal, targets.kcal, t.kcal)
    const all = combined
    const fatOver = macroExceeds(all.fat, targets.fat)
    const carbOver = macroExceeds(all.carb, targets.carb)
    return (
      <div className="pick-bar">
        {err && (
          <p className="sheet-error" role="alert">
            存不進去：{err}
          </p>
        )}
        {reason && <p className="pick-hint">{reason}</p>}
        {/* role="group"：generic 的 <div> 禁止用 aria-label 命名，子元素又全部 aria-hidden */}
        {/* 樣數含還在估的、卡數只算估好的（F18）：還在估的幾樣跟「這一餐」標題、停用原因同一個數；這裡的總樣數另外含頂端卡上那樣 */}
        <div role="group" className="pick-line" aria-label={`${countLine(t.n, t.kcal, items, '，', '大卡')}，${right.ariaLabel}`}>
          <span className="sub" aria-hidden="true">
            {countLine(t.n, t.kcal, items, ' · ')}
            {right.deltaText && <span className="over-delta"> {right.deltaText}</span>}
          </span>
          {right.remainText && (
            <span className="remain" aria-hidden="true">
              {right.remainText}
            </span>
          )}
        </div>
        {/* 蛋白/脂/碳的判定跟今日頁三大營養素條同一條：脂肪／碳水各自 >100% 轉破表，蛋白質不判（DESIGN「三大營養素判定」） */}
        <div
          role="group"
          className="macro-line"
          aria-label={`蛋白質 ${roundTo1(all.protein)} 克，目標 ${Math.round(targets.protein)} 克，這次加 ${roundTo1(t.protein)} 克；脂肪 ${roundTo1(all.fat)} 克，${fatOver ? '已超出，目標' : '目標'} ${Math.round(targets.fat)} 克，這次加 ${roundTo1(t.fat)} 克；碳水 ${roundTo1(all.carb)} 克，${carbOver ? '已超出，目標' : '目標'} ${Math.round(targets.carb)} 克，這次加 ${roundTo1(t.carb)} 克`}
        >
          <span aria-hidden="true">
            蛋白 {Math.round(all.protein)}/{Math.round(targets.protein)}
            <span className="add">(+{Math.round(t.protein)})</span>
          </span>
          <span className={fatOver ? 'over' : undefined} aria-hidden="true">
            脂 {Math.round(all.fat)}/{Math.round(targets.fat)}
            <span className="add">(+{Math.round(t.fat)})</span>
          </span>
          <span className={carbOver ? 'over' : undefined} aria-hidden="true">
            碳 {Math.round(all.carb)}/{Math.round(targets.carb)}
            <span className="add">(+{Math.round(t.carb)})</span>
          </span>
        </div>
        <div className="pick-btns">
          {/* 「再加一樣」只在頂端卡有選的時候出：沒選的時候記下的就是已加的那幾樣 */}
          {selItems.length > 0 && (
            <button className="pick-more-btn" type="button" disabled={busy || typing} onClick={addMore}>
              再加一樣
            </button>
          )}
          <button className="pick-bar-btn" type="button" disabled={busy || addBlocked || pickMissing || typing} onClick={() => void submit()}>
            {/* 還有在估的：鈕停用、不寫數字（寫估好的那幾樣會讀成這一餐的總數） */}
            {busy ? '記下中…' : err ? '重試' : waitingN > 0 ? `記下${label}` : (
              <>
                記下{label} · <span className="num">{Math.round(t.kcal)}</span>
              </>
            )}
          </button>
        </div>
      </div>
    )
  }

  const libAdded = [...libKeys].filter((k) => inMeal.has(k)).length
  /* 開啟時焦點落在 sheet 容器上（直接開在吃什麼時也是）：Base UI 開啟後把焦點放到 initialFocus */
  const initialFocus = () => sheetRef.current
  const contentAriaLabel = view === 'main' ? (meal ? mealLabel(meal) : '記一筆') : view === 'library' ? '食品庫' : view === 'decide' ? '吃什麼' : view === 'addmod' ? '加選項' : '新增食物'
  const closeBtn = (
    <button className="icon-btn" type="button" aria-label="關閉" disabled={busy || scanBusy} onClick={onClose}>
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M6 6l12 12M18 6L6 18" />
      </svg>
    </button>
  )

  /* 辨識中、寫入中鎖住關閉（關閉鈕、下滑、Escape、點 scrim）：誤關的代價是那張照片白拍，或關掉再從今日頁加一次變兩份。 */
  return (
    <SpringSheet open={open} onClose={onClose} label={contentAriaLabel} screen="log-sheet" initialFocus={initialFocus} popupRef={sheetRef} locked={scanBusy || busy}>
      {view === 'main' && (
        <>
          <SheetGrabZone className="chip-bar">
            {/* 選中態用 aria-pressed（選的是「這筆記到哪一餐」，不是換頁）；不做半套 tablist。v2.166：這天記過的餐前面一個小勾 */}
            <div className="chiprow" role="group" aria-label="餐別">
              {MEALS.map((m) => (
                <button
                  key={m.key}
                  className="chip"
                  type="button"
                  aria-pressed={meal === m.key}
                  aria-label={loggedMeals.has(m.key) ? `${m.label}，記過了` : undefined}
                  onClick={() => {
                    setMeal(m.key)
                    // 換了餐，「換一個」回吃什麼時從格子開始（剛才那一類是上一餐的）
                    setDecidePage({ step: 'kinds' })
                    // 頂端卡回到這一餐的預選
                    setChosen(null)
                    setSelEdit(null)
                  }}
                >
                  {loggedMeals.has(m.key) && (
                    <svg className="chip-done" viewBox="0 0 14 14" aria-hidden="true">
                      <path d="M3 7.5l2.5 2.5L11 4.5" />
                    </svg>
                  )}
                  {m.label}
                </button>
              ))}
            </div>
            {closeBtn}
          </SheetGrabZone>

          {fromDecide && (
            <div className="dm-from" role="group" aria-label="從吃什麼挑的">
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d="M9 18h6M10 21h4M12 3a6 6 0 0 0-3.5 10.9c.6.5 1 1.2 1 2.1h5c0-.9.4-1.6 1-2.1A6 6 0 0 0 12 3z" />
              </svg>
              <span>從吃什麼挑的</span>
              <button type="button" disabled={busy} onClick={backToDecide}>
                換一個
              </button>
            </div>
          )}

          <div className="search-wrap">
            <div className="search-box">
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <circle cx="11" cy="11" r="6" />
                <path d="M20 20l-4-4" />
              </svg>
              {/* 只是搜尋（v2.167 拿掉頓號、逗號、完成鍵切段）：打品名或「店家 品名」 */}
              <input
                ref={boxRef}
                type="text"
                placeholder="找食物：打品名或店家"
                aria-label={BOX_LABEL}
                enterKeyHint="search"
                readOnly={busy}
                value={query}
                onChange={handleQueryChange}
                onCompositionStart={() => (composingRef.current = true)}
                onCompositionEnd={handleCompositionEnd}
              />
              {query && (
                <button className="search-clear" type="button" aria-label="清掉框裡的字" onClick={clearBox}>
                  <svg viewBox="0 0 24 24" aria-hidden="true">
                    <path d="M7 7l10 10M17 7L7 17" />
                  </svg>
                </button>
              )}
            </div>
            {/* 框裡第一段被當成店名時看得到、按得掉（「大杯 拿鐵」的大杯不是店）：按掉這次整串都當品名、不記店家 */}
            {bq?.store && (
              <div className="store-chip">
                <span>在 {bq.store} 買</span>
                <button type="button" aria-label={`不是店名：${bq.store}`} onClick={() => {
                  setNotStore(bq.store)
                  focusLater(`input[aria-label="${BOX_LABEL}"]`)
                }}>
                  <svg viewBox="0 0 24 24" aria-hidden="true">
                    <path d="M7 7l10 10M17 7L7 17" />
                  </svg>
                </button>
              </div>
            )}
          </div>

          {/* 讀屏播報一直掛著（這一餐空著時也在）——跟內容一起插進去的 live region 很多讀屏不會唸第一句（review N4） */}
          <p className="sr-only" role="status" aria-live="polite">{said}</p>

          {/* 工具列（樣張第四版甲）：食品庫換一頁，只記熱量原地展開（幫我想 v2.187 拿掉，改成今日頁的吃什麼） */}
          <div className="log-tools" role="group" aria-label="其他記法">
            <button className="log-tool" type="button" data-tool="library" onClick={openLibrary}>
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d="M5 7h14M5 12h14M5 17h14" />
              </svg>
              <span>食品庫</span>
            </button>
            <button className="log-tool" type="button" aria-expanded={kcalOpen} aria-controls="kcal-panel" onClick={() => {
                if (!kcalOpen) toTop()
                setKcalOpen((v) => !v)
              }}>
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d="M4 10c2.5-2 5.5-2 8 0s5.5 2 8 0M4 15c2.5-2 5.5-2 8 0s5.5 2 8 0" />
              </svg>
              <span>只記熱量</span>
            </button>
          </div>

          <div className="food-scroll" key="main-scroll" ref={scrollRef}>
            {kcalOpen && (
              <div className="kcal-panel" id="kcal-panel" role="group" aria-label="只記熱量">
                <p className="kcal-panel-lb">這一餐大概吃了多少？</p>
                <div className="est-tiers">
                  {TIERS.map((t) => (
                    <button key={t.key} className="est-tier" type="button" disabled={busy || typing} onClick={() => addKcalDraft(t.key)}>
                      <b>{t.label}</b>
                      <small className="num">約 {t.kcal}</small>
                      <i>{t.examples}</i>
                    </button>
                  ))}
                </div>
                <form
                  className="est-own"
                  onSubmit={(ev) => {
                    ev.preventDefault()
                    addKcalDraft(null)
                  }}
                >
                  <label htmlFor="own-kcal">自己打</label>
                  <input id="own-kcal" className="num" type="text" inputMode="decimal" placeholder="熱量" value={ownKcal} disabled={busy} onChange={(e) => setOwnKcal(e.target.value)} />
                  <span>卡</span>
                  <button type="submit" className="est-own-add" disabled={parseKcal(ownKcal) === null || busy || typing}>
                    記這個
                  </button>
                </form>
              </div>
            )}

            <MealSection
              meal={meal ?? 'dinner'}
              title={meal ? `${label}已加` : '這一餐'}
              items={items}
              foodOf={foodOf}
              openId={openId}
              onToggleOpen={(id) => setOpenId((o) => (o === id ? null : id))}
              fresh={fresh}
              locked={busy}
              fixes={fixes}
              fixBusy={fixBusy}
              onQtySet={settleQty}
              onQtyInput={typeQty}
              onQtyBlur={settleQty}
              onMods={setMods}
              onKcalInput={(id, raw) => patchDraft(id, (x) => ({ ...x, draft: withKcalInput(x.draft, raw) }))}
              onDraftMods={(id, mods) => patchDraft(id, (x) => ({ ...x, draft: withDraftMods(x.draft, mods) }))}
              onKcalBlur={(id) => patchDraft(id, (x) => ({ ...x, draft: settleKcal(x.draft) }))}
              onFixToggle={(id) => patchFix(id, { open: !fixes[id]?.open, status: fixes[id]?.status === 'busy' ? 'busy' : 'idle' })}
              onFixText={(id, v) => patchFix(id, { text: v })}
              onFixSubmit={(id) => void submitFix(id)}
              onRemove={removeItem}
              onRetry={retryEstimate}
              onAdopt={adoptNear}
              onAddMod={modLib ? openAddMod : undefined}
              reopen={modReopen}
            />

            {pairs.length > 0 && (
              <div className="pair-card" role="group" aria-label="要不要來杯飲料、點心？">
                <p className="pair-head">
                  <span>要不要來杯飲料、點心？</span>
                  <span className="pair-room">還剩 {pairRoom} 卡</span>
                </p>
                <div className="pair-chips">
                  {pairs.map((r) => {
                    const name = r.name ?? r.food.name
                    const vendor = r.vendor ?? r.food.vendor
                    const k = Math.round(unitOf(r).kcal)
                    return (
                      <button
                        key={r.key}
                        className="pair-chip"
                        type="button"
                        aria-label={`加${name}${vendor ? `，${vendor}` : ''}，${k} 大卡`}
                        onClick={() => {
                          // 搭配卡是因為卡上那樣才出的：加了飲料（已加不再是空的）卡上那樣不能因此被預選規則換掉（review H1）
                          pinSel()
                          add(libItem(r.food, { name: r.name, vendor: r.vendor, qty: r.qty, mods: r.mods, snap: r.snap }))
                        }}
                      >
                        <span aria-hidden="true">
                          {name}
                          {vendor && ` · ${vendor}`}
                        </span>
                        <span className="num" aria-hidden="true">{k}</span>
                        <svg viewBox="0 0 24 24" aria-hidden="true">
                          <path d="M12 7v10M7 12h10" />
                        </svg>
                      </button>
                    )
                  })}
                </div>
              </div>
            )}

            {listBody}
          </div>

          {allItems.length > 0 && renderPickBar()}
        </>
      )}

      {view === 'library' && (
        <>
          <LogLibrary
            close={closeBtn}
            mealLabel={label || '記一筆'}
            foods={sortedFoods}
            oldNames={oldNames}
            inMealFoods={inMealFoods}
            added={libAdded}
            onToggle={libToggle}
            onNewFood={openFoodForm}
            onBack={backToMain}
          />
        </>
      )}

      {view === 'addmod' && addMod && (
        <AddModGroup
          mode={addMod.mode}
          food={addMod.food}
          foods={foods}
          kindOf={kindOf}
          edits={modEdits}
          backLabel={label || '記一筆'}
          close={closeBtn}
          onBack={() => closeAddMod(null)}
          onDone={closeAddMod}
        />
      )}

      {view === 'decide' && meal && storePage && (
        <StoreMenu
          mode="choose"
          top={
            <>
              <SheetGrabZone className="libp-head">
                <button className="back-btn" type="button" onClick={() => setDecidePage({ step: 'kinds', q: storePage.q, find: storePage.find })}>
                  <svg viewBox="0 0 24 24" aria-hidden="true">
                    <path d="M15 6l-6 6 6 6" />
                  </svg>
                  吃什麼
                </button>
                <span className="sheet-title">{storePageEntry?.name ?? storePage.store}</span>
                {closeBtn}
              </SheetGrabZone>
              <p className="dm-line">
                {label} · {room > 0 ? <>還能吃 <b className="num">{room}</b> 卡</> : '今天已經吃到目標了'} · 蛋白質要 <b className="num">{Math.max(0, Math.round(need.protein))}</b> g
              </p>
            </>
          }
          name={storePageEntry?.name ?? storePage.store}
          items={storePageEntry?.foods.length ?? 0}
          rows={storePageRows}
          onPick={pickCombo}
        />
      )}

      {view === 'decide' && meal && !storePage && (
        <DecideMeal
          close={closeBtn}
          meal={meal}
          meals={decideMeals}
          onMeal={(m) => {
            setMeal(m)
            setDecidePage((p) => (p.step === 'kinds' ? p : { step: 'kinds' }))
          }}
          room={room}
          proteinLeft={Math.round(targets.protein - eaten.protein - cartTotals.protein)}
          proteinNeed={need.protein}
          past={pastCombos}
          usable={combos}
          viewDate={dayData.date}
          loadText={decideLoad}
          page={decidePage}
          onPage={setDecidePage}
          results={decideResults}
          offWhy={offWhy}
          onPick={pickCombo}
          storeAll={storeAllEntry && storeAllEntry.name && storeAllEntry.foods.length > 0 ? { name: storeAllEntry.name, n: storeAllEntry.foods.length } : null}
          onStore={(name) => setDecidePage((p) => ({ step: 'store', store: name, q: p.step === 'kinds' ? p.q : undefined, find: p.step === 'kinds' ? p.find : undefined }))}
          onLog={decideToLog}
          onBack={swapped ? decideToLog : null}
          onSetCategory={onSetCategory}
        />
      )}

      {view === 'food-form' && (
        <>
          <SheetGrabZone className="sheet-head">
            <span className="sheet-title">新增食物</span>
            {closeBtn}
          </SheetGrabZone>
          <div className="back-row">
            {/* scanBusy 也要吃：按下去會把 FoodFormFields 整層卸載，而辨識還在跑 */}
            <button
              className="back-btn"
              type="button"
              disabled={scanBusy}
              onClick={() => {
                setErr(null)
                setView('library')
                focusLater('.libp-head .back-btn')
              }}
            >
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d="M15 6l-6 6 6 6" />
              </svg>
              返回食品庫
            </button>
          </div>

          <div className="form-wrap">
            {/* vendorAutoFocus：品名已經是食品庫頁的搜尋字帶進來的，下一個該落焦的是店家 */}
            <FoodFormFields
              form={foodForm}
              onChange={setFoodForm}
              idPrefix="f-"
              vendorOptions={vendorOptions}
              portalContainer={sheetRef}
              vendorAutoFocus
              onScan={scanLabel}
              onBusyChange={setScanBusy}
            />
          </div>

          <div className="confirm-wrap">
            {formDup.block ? (
              <div className="dup-block" role="alert">
                <span>食品庫已有「{foodLabel(formDup.block)}」</span>
                <button className="row-pill" type="button" onClick={() => formDup.block && pickExisting(formDup.block)}>
                  改用那筆
                </button>
              </div>
            ) : (
              formDup.note && <p className="dup-note">食品庫已有{formDup.note.vendor ? ` ${formDup.note.vendor} 的` : ''}「{formDup.note.name}」，不同店家照樣可以存</p>
            )}
            {err && (
              <p className="sheet-error" role="alert">
                {err}
              </p>
            )}
            <button className="pick-bar-btn" type="button" disabled={busy || scanBusy || formDup.block !== null} onClick={() => void submitFoodForm()}>
              {busy ? '加入中…' : '加入食品庫'}
            </button>
          </div>
        </>
      )}
    </SpringSheet>
  )
}
