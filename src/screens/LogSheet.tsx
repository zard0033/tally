/* 記一筆 sheet（v2.195，樣張 `_design-sample/ui-directions-bc.html` B，方向約定 `.impeccable/surfaces/src-screens-logsheet-tsx.md`）。
   由上而下：標題「記一筆 · 午餐」（點了換餐）＋✕ → 框「找食物：打品名或店家」→ 這餐加了（一疊小貼紙，現在這一樣是杯貼）＋搭配卡 →
   框空著＝照上次／常吃組合／{餐別}常吃；框裡有字＝搜尋結果 → 清單最後的安靜備案「沒有？」（用 AI 估、只記熱量、去食品庫找）→ 底部收據條兩行＋「記下{餐}」。
   點一列＝加進這一餐、再點一次＝拿掉；不預選，猜的不算進總數。點貼紙打開那一樣的選項小 sheet（OptionSheet）。
   另幾個 view：食品庫頁（LogLibrary）、新增食物表單、加選項、吃什麼。計算全在 src/lib（logFind、logMeal、estimate、portionMods），這裡只接線。 */
import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState, type ChangeEvent, type CompositionEvent } from 'react'
import FoodFormFields from '@/components/FoodFormFields'
import SpringSheet, { SheetGrabZone } from '@/components/SpringSheet'
import { addStore, estimateFix, estimateMeal, listRecentIntake, listStores, RECENT_INTAKE_DAYS, scanLabel, type Food, type NewIntake, type RecentIntakeRow } from '@/lib/api'
import { isPlannable, shiftDate } from '@/lib/dates'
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
import { kcalText, num, pickBarRight, sumIntake } from '@/lib/formulas'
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
  typedMods,
  unsettled,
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
import { bestNeed, helpCandidates, mealCombos, otherMealAnchors, type Combo, type MealAnchor } from '@/lib/helpPick'
import { LAST_COMBO, OFTEN_COMBO, oftenCombo } from '@/lib/logPick'
import { MEALS, mealLabel, type MealKey } from '@/lib/meals'
import { hasUnknownMods, modLabel, normalizeMods, pickInGroup, sameKnownMods } from '@/lib/portionMods'
import { customCtxOf, withCustomMods, type KindOf } from '@/lib/customMods'
import { normalizeQty, parseTypedQty } from '@/lib/quantity'
import { boxHits, canonFood, canonStoreRows, foodStores, learnStoreKinds, storeCanon, storeKindOf, storeKinds, type StoreRow } from '@/lib/storeKind'
import AddModGroup, { type AddModMode, type ModSubject } from '@/components/AddModGroup'
import DecideMeal, { type DecidePage, type OffWhy } from './DecideMeal'
import LogLibrary from './LogLibrary'
import { PickRow } from './LogPick'
import MealSection from './MealSection'
import type { AddModKind, FixState } from './logSheetTypes'
import OptionSheet from './OptionSheet'
import StoreMenu from './StoreMenu'
import type { LogSheetProps } from './types'

type View = 'main' | 'library' | 'food-form' | 'decide' | 'addmod'

const FIX_IDLE: FixState = { open: false, text: '', status: 'idle' }

const BOX_LABEL = '找食物'
/** 兩組選項代碼一樣（不看順序）。 */
const sameMods = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((m) => b.includes(m))

export default function LogSheet(props: LogSheetProps) {
  const { open, meal: initialMeal, decide: initialDecide, preload, foods: rawFoods, dayData, targets, weightKg, onClose, onCreateIntake, onCreateFood, onCreateEstimateFood, onUpdateFood, onSetCategory } = props

  const [meal, setMeal] = useState<MealKey | null>(initialMeal)
  const [view, setView] = useState<View>('main')
  /** 框裡的字（受控，一直等於畫面上的）；filterQuery 才拿去找——注音組字中不找，組字結束那一刻才補上。 */
  const [query, setQuery] = useState('')
  const [filterQuery, setFilterQuery] = useState('')
  const composingRef = useRef(false)
  const [items, setItems] = useState<MealItem[]>([])
  /** 選項小 sheet 開著的那一樣（一次一樣）。 */
  const [optsId, setOptsId] = useState<string | null>(null)
  /** 現在這一樣（杯貼）：剛點的、剛改的；null＝最後加的那一樣。 */
  const [curId, setCurId] = useState<string | null>(null)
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
  /** 搜尋結果「還有 N 筆」按開了（記著是哪一串字）。 */
  const [moreFor, setMoreFor] = useState<string | null>(null)
  /** 加選項頁（段 3b）：哪一樣、從哪一列進來。 */
  const [addMod, setAddMod] = useState<{ mode: AddModMode; row: string; food: ModSubject } | null>(null)
  /** 加完回來：那一樣的選項小 sheet 打開、寫一行「存好了」；關掉小 sheet 就清。 */
  const [modNote, setModNote] = useState<{ row: string; note: string } | null>(null)

  /* 開啟時重置整個 sheet 的本地狀態：每次打開都是一份新的 */
  useEffect(() => {
    if (!open) return
    setMeal(initialMeal)
    // 今日頁「吃什麼」與晚餐建議的燈泡直接開在吃什麼（v2.187）
    setView(initialDecide ? 'decide' : 'main')
    setDecidePage({ step: 'kinds' })
    setDecidePick([])
    setSwapped(null)
    setMoreFor(null)
    setAddMod(null)
    setModNote(null)
    setQuery('')
    setFilterQuery('')
    // 今日頁一鍵加入的那一組有還沒挑料的滷味：整組先放進已加，那一列展開、料格打開（spec「挑料」：要挑了才能記下）
    const pre = (preload ?? []).flatMap((x) => {
      const f = libById.get(x.foodId)
      return f ? [libItem(f, { name: x.name, vendor: x.vendor, qty: x.qty, mods: x.mods })] : []
    })
    setItems(pre)
    setOptsId(pre.find((i) => needsPick(libById.get(i.foodId)!, i.mods))?.id ?? null)
    setCurId(null)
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

  /** 剛加進來的裡面有挑料的底還沒挑料（滷味、從吃什麼與整組帶來的舊滷味）：直接打開那一樣的選項小 sheet 挑料（樣張 B④），要挑了才能記下 */
  function openUnpicked(added: readonly LibItem[]): string | null {
    const first = added.find((i) => {
      const f = libById.get(i.foodId)
      return !!f && needsPick(f, i.mods)
    })
    if (first) {
      setOptsId(first.id)
      setCurId(first.id)
    }
    return first?.id ?? null
  }

  function removeItem(id: string) {
    const i = items.findIndex((x) => x.id === id)
    const next = i >= 0 ? items[i + 1] : undefined
    focusNextRef.current = next ? next.id : ''
    setItems((prev) => prev.filter((x) => x.id !== id))
    setOptsId((o) => (o === id ? null : o))
    setCurId((c) => (c === id ? null : c))
    setFixes(({ [id]: _drop, ...rest }) => rest)
  }

  /* 份數 */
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

  /** 送一樣去估：框清空，這一餐多一張估算中的；回來可能好幾樣，在原位換掉，第一樣是現在這一樣。 */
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
      // 一句話回好幾樣：第一樣是現在這一樣（杯貼）
      if (next.length) setCurId(next[0].id)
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
    // 改用的是挑料的底（0 卡的滷味）：打開它的選項小 sheet 挑料，要挑了才能記下
    setCurId(item.id)
    if (needsPick(f, item.mods)) setOptsId(item.id)
    else focusLater(headOf(item.id))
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

  /* ── 只記熱量（清單最後的備案，原地展開） ── */

  const ratio = meal ? (props.macroRatios[meal] ?? null) : null
  function addKcalDraft(tier: TierKey | null) {
    const kcal = parseKcal(ownKcal)
    if (tier === null && kcal === null) return
    const d = tier ? draftFromTier(tier, ratio) : draftFromKcal(kcal as number, ratio)
    const id = newItemId()
    add({ id, kind: 'draft', draft: d, qty: 1, qtyDraft: '1', vendor: null, typed: null, saved: null })
    setCurId(id)
    setSaid(`已加約 ${Math.round(d.kcal)} 卡`)
    setKcalOpen(false)
    setOwnKcal('')
    // 面板收起、按下去的那顆跟著不見：剛多的那張貼紙在捲動區最上面，焦點接過去
    toTop()
    focusLater(headOf(id))
  }

  /* ── 加入 ── */

  const addBlocked = unsettled(items) > 0 || fixBusy || !meal
  /* 「加入」：食品庫的照勾的寫；AI 估好的先存進食品庫（同名已有就不另建），只記熱量的、半份的不建食物（段 2 乙），再一起寫 intake。
     中途失敗按重試：已經存好的不再存一次（DraftItem.saved），不會在食品庫留下重複的列。
     加入成功後才把叫法記成別名（背景，畫面上不出現）。 */
  async function submit() {
    if (items.length === 0 || busy || !meal || addBlocked || pickMissing) return
    setBusy(true)
    setErr(null)
    try {
      const rows: NewIntake[] = []
      const wants: { foodId: number; alias: string }[] = []
      /* 這次加入剛建的食物：同一次有兩樣同名的估算，第二樣要看得到第一樣、不另建（App 的 foods 這時還沒更新） */
      const created: Food[] = []
      for (const it of items) {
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
        const picks = items.flatMap((it) => {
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
      setCurId(it.id)
      // 挑料的底：回記一筆時它的選項小 sheet 已經打開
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
  /** 選項小 sheet 的「⋯ 加選項」、組裡的加號、料格的加號（段 3b）：在 sheet 裡換頁。row＝從哪一樣來，回來時那一樣的選項小 sheet 打開。 */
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
    setModNote(null)
    setOptsId(null)
    setView('addmod')
    focusLater('.libp-head .back-btn')
  }
  function closeAddMod(done: { key: string; note: string } | null) {
    const row = addMod?.row ?? ''
    setAddMod(null)
    setModNote(done ? { row, note: done.note } : null)
    setView('main')
    // 那一樣的選項小 sheet 開回來（焦點由小 sheet 自己接）
    if (items.some((i) => i.id === row)) setOptsId(row)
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
    setOptsId((o) => (o !== null && ids.has(o) ? null : o))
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
    if (!inMealFoods.has(f.id)) {
      add(it)
      setCurId(it.id)
    }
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
      setCurId(it.id)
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
  /** 這一餐已加的：吃什麼的「還能吃」看它。 */
  const cartTotals = sumItems(items)
  /** snap＝從紀錄來的列（常吃、整組、照上次）那筆存的單份值：挑料的底沒挑料的舊紀錄照它顯示（logMeal.perServing） */
  const unitOf = (r: { food: MealFood; mods: readonly string[]; qty: number; snap?: RecordRow['snap'] }) => {
    const u = perServing(r.food, r.mods, r.snap)
    return { kcal: u.kcal * r.qty, protein: u.protein * r.qty, fat: u.fat * r.qty, carb: u.carb * r.qty }
  }
  /* 軟性排序（v2.15）：吃得下的排前面，基準是今日已吃（不含這一餐，勾一樣整張不重排）；搜尋結果在完全符合之後才看它。
     v2.196 起只看熱量（脂肪、碳水沒有超過狀態，spec「上游重做」第 10 條） */
  const sortedFoods = useMemo(() => {
    const byName = [...foods].sort(byFoodName)
    return byQuotaFit(byName, overQuotaAmounts(byName, () => 1, eaten, targets))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [foods, eaten.kcal, targets])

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
      // 條件不寫在列上（列只放品名、店家、熱量），加進這一餐後在貼紙上那一排看得到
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

  /* ── 清單（樣張 B①②）：點一列＝加進這一餐、再點一次＝拿掉；不預選 ── */

  const q = deferredQuery
  /** 「還有 N 筆」按開記在哪個「框的解讀」下：字，加上按掉的店名。 */
  const pickQ = `${deferredQuery}\u0000${notStore ?? ''}`
  /* 框空著時「已加」比食物不比 key：常吃、整組照舊紀錄帶了品名店家，key 跟從搜尋、食品庫加的同一樣不同，比 key 會重複記（review M1；搜尋沒打店名、吃什麼也比食物） */
  const comboLeft = combo ? combo.rows.filter((r) => !inMealFoods.has(r.food.id)) : []
  const often = useMemo(() => oftenCombo(pastCombos, combo ? combo.rows.map((r) => r.food.id) : null), [pastCombos, combo])
  const oftenLeft = often ? often.rows.filter((r) => !inMealFoods.has(r.food.id)) : []
  const cands = !bq || !found
    ? freq.map((r) => ({
        key: r.key,
        added: inMealFoods.has(r.food.id),
        item: libItem(r.food, { name: r.name, vendor: r.vendor, qty: r.qty, mods: r.mods, snap: r.snap }),
        food: r.food,
        name: r.name ?? r.food.name,
        vendor: r.vendor ?? r.food.vendor,
        hits: undefined as readonly number[] | undefined,
        aka: null as string | null,
        snap: r.snap,
      }))
    : found.map(({ h, item, snap }) => ({
        key: item.key,
        // 已加：沒打店名＝這一餐有這樣就算；打了店名只看記成那家的（spec「搜尋」已加那條）
        added: bq.store ? inMeal.has(item.key) : inMealFoods.has(h.food.id),
        item,
        food: h.food as MealFood,
        name: h.food.name,
        vendor: bq.store ? (h.atStore ? bq.store : null) : h.food.vendor,
        hits: h.hits as readonly number[] | undefined,
        aka: h.aka ?? null,
        snap,
      }))
  /** 記下的是這些（這一餐已加的）。 */
  const totals = sumItems(items)
  /** 挑料的底（0 卡的滷味）還沒挑料：記不下（spec「挑料」） */
  const pickMissing = items.some((i) => {
    const f = i.kind === 'lib' ? libById.get(i.foodId) : undefined
    return i.kind === 'lib' && !!f && needsPick(f, i.mods)
  })
  const nameOf = (i: LibItem) => i.name ?? foodOf(i.foodId)?.name ?? ''

  /** 點一列：沒加＝加進這一餐（挑料的底直接打開選項小 sheet 挑料）；已加＝拿掉。框裡的字留著，接著點下一樣（樣張 B②）。 */
  function toggleRow(c: (typeof cands)[number]) {
    if (busy) return
    if (c.added) {
      const same = items.filter((i): i is LibItem => i.kind === 'lib' && (bq?.store ? i.key === c.key : i.foodId === c.food.id))
      /* 沒動過的（份數、選項都跟這一列會加進去的一樣）：拿掉那一張就好，同一樣的其他張不動。
         動過的不直接丟掉他改的東西（使用者 2026-12-14）：打開那一張的選項小 sheet，要拿掉在 ⋯ 裡 */
      const plain = same.find((i) => i.qty === c.item.qty && sameMods(i.mods, c.item.mods))
      if (plain) {
        setItems((prev) => prev.filter((i) => i.id !== plain.id))
        setOptsId((o) => (o === plain.id ? null : o))
        setCurId((cur) => (cur === plain.id ? null : cur))
        setSaid(`拿掉${c.name}`)
        return
      }
      const last = same[same.length - 1]
      if (last) {
        setOptsId(last.id)
        setCurId(last.id)
      }
      return
    }
    const it = { ...c.item, id: newItemId() }
    add(it)
    setCurId(it.id)
    setSaid(`已加${c.name}`)
    openUnpicked([it])
  }
  /** 點整組（照上次、常吃組合）：這一餐還沒有的那幾樣一起加；那一列跟著不見，焦點接到剛加的第一張貼紙。 */
  function addCombo(rows: readonly RecordRow[]) {
    if (busy || rows.length === 0) return
    const moved = rows.map((r) => libItem(r.food, { name: r.name, vendor: r.vendor, qty: r.qty, mods: r.mods, snap: r.snap }))
    add(...moved)
    setCurId(moved[moved.length - 1].id)
    setSaid(`已加${moved.map(nameOf).join('、')}`)
    if (!openUnpicked(moved)) focusLater(headOf(moved[0].id))
  }

  const comboTotal = (rows: readonly RecordRow[]) =>
    rows.reduce((a, r) => {
      const u = unitOf(r)
      return { kcal: a.kcal + u.kcal, protein: a.protein + u.protein, fat: a.fat + u.fat, carb: a.carb + u.carb }
    }, { kcal: 0, protein: 0, fat: 0, carb: 0 })
  const comboNames = (rows: readonly RecordRow[]) => rows.map((r) => r.name ?? r.food.name).join('、')

  const pickRow = (c: (typeof cands)[number]) => {
    const u = unitOf({ food: c.food, mods: c.item.mods, qty: c.item.qty, snap: c.snap })
    return (
      <PickRow
        key={c.key}
        rowKey={c.key}
        name={c.name}
        hits={c.hits}
        vendor={c.vendor}
        aka={c.aka}
        kcal={u.kcal}
        pick={pickUnpriced({ food: c.food, mods: c.item.mods, snap: c.snap })}
        added={c.added}
        disabled={busy}
        onToggle={() => toggleRow(c)}
      />
    )
  }

  /* 清單最後的安靜備案（樣張 B②「沒有？」）：用 AI 估（框裡有字才有）、只記熱量（原地展開）、去食品庫找 */
  const fallback = (
    <section className="log-fallback" aria-label="沒有？">
      <h3 className="sect-lb">沒有？</h3>
      <div className="log-tools" role="group" aria-label="其他記法">
        {/* 送的是去掉店名的那段（spec AC 5）；按了才叫。整串只是店名時不出（「用 AI 估『全家』」沒有意義） */}
        {bq && found && !bq.storeOnly && (
          <button className="log-tool ai-card-btn" type="button" disabled={busy} onClick={() => estimate(bq)}>
            <span>用 AI 估「{aiText(bq)}」</span>
          </button>
        )}
        <button
          className="log-tool"
          type="button"
          aria-expanded={kcalOpen}
          aria-controls="kcal-panel"
          onClick={() => {
            // 這顆在清單最後：展開的面板常在畫面外，捲到看得到（nearest：已經看得到就不動）
            if (!kcalOpen) requestAnimationFrame(() => document.getElementById('kcal-panel')?.scrollIntoView({ block: 'nearest' }))
            setKcalOpen((v) => !v)
          }}
        >
          <span>只記熱量</span>
          <svg className="lt-go" viewBox="0 0 24 24" aria-hidden="true">
            <path d="M6 9l6 6 6-6" />
          </svg>
        </button>
        {kcalOpen && (
          <div className="kcal-panel" id="kcal-panel" role="group" aria-label="只記熱量">
            <p className="kcal-panel-lb">這一餐大概吃了多少？</p>
            <div className="est-tiers">
              {TIERS.map((t) => (
                <button key={t.key} className="est-tier" type="button" disabled={busy} onClick={() => addKcalDraft(t.key)}>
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
              <button type="submit" className="est-own-add" disabled={parseKcal(ownKcal) === null || busy}>
                記這個
              </button>
            </form>
          </div>
        )}
        <button className="log-tool" type="button" data-tool="library" onClick={openLibrary}>
          <span>去食品庫找</span>
          <svg className="lt-go" viewBox="0 0 24 24" aria-hidden="true">
            <path d="M9 6l6 6-6 6" />
          </svg>
        </button>
      </div>
    </section>
  )

  let listBody
  if (!bq || !found) {
    const comboRow = (id: string, name: string, rows: readonly RecordRow[]) => {
      const t = comboTotal(rows)
      return <PickRow key={id} rowKey={id} name={name} sub={comboNames(rows)} kcal={t.kcal} added={false} combo disabled={busy} onToggle={() => addCombo(rows)} />
    }
    const showLast = combo && comboLeft.length > 0
    const showOften = often && oftenLeft.length > 0
    listBody = (
      <>
        {(showLast || showOften) && (
          <ul className="find-list">
            {/* 整組只加這一餐還沒有的那幾樣，都有了就不出 */}
            {showLast && comboRow(LAST_COMBO, `照上次${label}`, comboLeft)}
            {showOften && comboRow(OFTEN_COMBO, `${label}常吃組合`, oftenLeft)}
          </ul>
        )}
        {freq.length === 0 && !combo ? (
          <p className="find-empty">{foods.length === 0 ? '食品庫還是空的' : `還沒有${label}的紀錄`}</p>
        ) : (
          cands.length > 0 && (
            <section aria-label={`${label}常吃`}>
              <h3 className="sect-lb">{label}常吃</h3>
              <ul className="find-list">{cands.map(pickRow)}</ul>
            </section>
          )
        )}
      </>
    )
  } else {
    const shown = moreFor === pickQ ? cands : cands.slice(0, 3)
    listBody = (
      <section aria-label="搜尋結果">
        {found.length === 0 && <p className="find-empty">沒有「{q.trim()}」</p>}
        {shown.length > 0 && <ul className="find-list">{shown.map(pickRow)}</ul>}
        {shown.length < cands.length && (
          <button
            className="pick-more"
            type="button"
            onClick={() => {
              setMoreFor(pickQ)
              // 這顆按了就卸載：焦點接到剛展開的第一筆
              focusLater(`.pick-row[data-key="${CSS.escape(cands[shown.length].key)}"]`)
            }}
          >
            還有 {cands.length - shown.length} 筆
          </button>
        )}
      </section>
    )
  }

  /* 搭配卡（spec 情境一）：這一餐有正餐類、還沒有飲料時，跟這一餐一起吃過、放得進今天剩下額度的飲料點心；點了直接進這一餐 */
  const libFoods = items.flatMap((i) => (i.kind === 'lib' ? [libById.get(i.foodId)] : [])).filter((f) => f !== undefined)
  const pairRoom = bestNeed(targets, eaten, totals, weightKg).room
  const pairs = wantsPair(libFoods.map((f) => f.category))
    ? pairCandidates(hist, new Set(libFoods.map((f) => f.id)), foodOf, { exclude: inMeal, room: pairRoom })
    : []

  /* ── 底部收據條（樣張 B②⑤）：兩行「N 樣 ⋯ K 卡」「記下後還能吃 ⋯ N 卡」，超過時第二行變紅寫會超 N，只講一次；還在估時只有第一行 ── */

  /* 停用原因：還在估的不另寫一行（第一行已經寫「N 樣估算中」） */
  const reason = fixBusy ? '正在跟 AI 說，好了才能記下' : !meal ? '先選是哪一餐' : pickMissing ? '還沒挑料' : null
  const right = pickBarRight(plannable, eaten.kcal, targets.kcal, totals.kcal)
  /* 還有在估（或沒估好）的：收據只寫第一行，小 sheet 底下也不寫——還能吃多少要等那幾樣有數字才算得準，先寫會讓人當成整餐的答案 */
  const waiting = unsettled(items) > 0
  /** 卡數那段：數字千分位、「卡」小一號；還在估的那段字照 countLine 寫 */
  const kcalV = (v: string) => {
    const m = /^(.*?)(\d+) 卡(.*)$/.exec(v)
    return m ? <>{m[1]}<span className="num">{kcalText(Number(m[2]))}</span><small>卡</small>{m[3]}</> : v
  }
  /** 第二行：還能吃／會超（歷史日寫那天共多少）；還沒加東西時寫還能吃多少 */
  const answerLine = (
    <span className={right.over ? 'over-delta' : 'remain'} aria-hidden="true">
      {/* 還沒加東西就已經超過：說「已經超過」，不說「記下後」（沒有要記的東西） */}
      <span className="pl-l">{!plannable ? '共' : right.over ? (items.length === 0 ? '已經超過' : '記下後會超') : items.length === 0 ? '還能吃' : '記下後還能吃'}</span>
      <i className="pl-dots" />
      <span className="pl-v">
        <span className="num">{kcalText(right.amount)}</span>
        <small>卡</small>
      </span>
    </span>
  )
  function renderPickBar() {
    const t = totals
    const [countL, countV = ''] = items.length === 0 ? ['還沒加'] : countLine(t.n, t.kcal, items, '\n').split('\n')
    return (
      <div className="pick-bar">
        {err && (
          <p className="sheet-error" role="alert">
            存不進去：{err}
          </p>
        )}
        {reason && <p className="pick-hint">{reason}</p>}
        {/* role="group"：generic 的 <div> 禁止用 aria-label 命名，子元素又全部 aria-hidden */}
        {/* 樣數含還在估的、卡數只算估好的（F18）：還在估的幾樣跟停用的原因同一個數 */}
        <div role="group" className="pick-line" aria-label={`${items.length === 0 ? '還沒加' : countLine(t.n, t.kcal, items, '，', '大卡')}${waiting ? '' : `，${right.ariaLabel}`}`}>
          <span className="sub" aria-hidden="true">
            <span className="pl-l">{countL}</span>
            {countV && (
              <>
                <i className="pl-dots" />
                <span className="pl-v">{kcalV(countV)}</span>
              </>
            )}
          </span>
          {!waiting && answerLine}
        </div>
        {/* 唯一的主鈕；不寫數字（數字在上面兩行） */}
        <button className="pick-bar-btn" type="button" disabled={items.length === 0 || busy || addBlocked || pickMissing} onClick={() => void submit()}>
          {busy ? '記下中…' : err ? '重試' : `記下${label}`}
        </button>
      </div>
    )
  }

  /** 選項小 sheet 開著的那一樣（還在估的不開） */
  const optsItem = items.find((i): i is LibItem | DraftItem => i.id === optsId && i.kind !== 'est')
  /** 收起選項小 sheet：焦點回那張貼紙 */
  function closeOpts() {
    const id = optsId
    setOptsId(null)
    setModNote(null)
    if (id) focusLater(headOf(id))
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
          <div className="log-main" inert={optsItem !== undefined}>
            <SheetGrabZone className="sheet-head log-head">
              {/* 標題就是餐別（樣張 B①）：點了換餐，用原生 select（iOS 出滾輪，讀屏念「換餐別」與現在的值）；這天記過的餐在選單裡寫「記過了」 */}
              <div className="log-title">
                <h2 className="sheet-title">
                  記一筆 · {label || '選餐別'}
                </h2>
                <svg className="log-title-go" viewBox="0 0 24 24" aria-hidden="true">
                  <path d="M6 9l6 6 6-6" />
                </svg>
                <select
                  className="meal-select"
                  aria-label="換餐別"
                  value={meal ?? ''}
                  disabled={busy}
                  onChange={(e) => {
                    setMeal(e.target.value as MealKey)
                    // 換了餐，「換一個」回吃什麼時從格子開始（剛才那一類是上一餐的）
                    setDecidePage({ step: 'kinds' })
                  }}
                >
                  {meal === null && (
                    <option value="" disabled>
                      選餐別
                    </option>
                  )}
                  {MEALS.map((m) => (
                    <option key={m.key} value={m.key}>
                      {loggedMeals.has(m.key) ? `${m.label}（記過了）` : m.label}
                    </option>
                  ))}
                </select>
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

          <div className="food-scroll" key="main-scroll" ref={scrollRef}>
            {/* 這餐加了（一疊小貼紙，現在這一樣是杯貼）在最上面：打開就看到這一餐已有什麼 */}
            <MealSection
              meal={meal ?? 'dinner'}
              items={items}
              foodOf={foodOf}
              curId={curId}
              optsId={optsId}
              fresh={fresh}
              locked={busy}
              onOpen={(id) => {
                setOptsId(id)
                setCurId(id)
              }}
              onRemove={removeItem}
              onRetry={retryEstimate}
              onAdopt={adoptNear}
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
                          const it = libItem(r.food, { name: r.name, vendor: r.vendor, qty: r.qty, mods: r.mods, snap: r.snap })
                          add(it)
                          setCurId(it.id)
                          setSaid(`已加${name}`)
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
            {fallback}
          </div>

          {renderPickBar()}
          </div>

          {/* 讀屏播報一直掛著（這一餐空著時也在）——跟內容一起插進去的 live region 很多讀屏不會唸第一句（review N4）。
              放在 .log-main 外面：選項小 sheet 開著時 .log-main 是 inert，裡面的 live region 讀屏不念 */}
          <p className="sr-only" role="status" aria-live="polite">{said}</p>

          {optsItem && (
            <OptionSheet
              key={optsItem.id}
              item={optsItem}
              meal={meal ?? 'dinner'}
              foodOf={foodOf}
              locked={busy}
              fix={fixes[optsItem.id]}
              fixBusy={fixBusy}
              answer={waiting ? null : answerLine}
              answerLabel={right.ariaLabel}
              note={modNote?.row === optsItem.id ? modNote.note : null}
              onClose={closeOpts}
              onQtySet={(n) => settleQty(optsItem.id, n)}
              onQtyInput={(raw) => typeQty(optsItem.id, raw)}
              onQtyBlur={(raw) => settleQty(optsItem.id, raw)}
              onMods={(m) => setMods(optsItem.id, m)}
              onDraftMods={(m) => patchDraft(optsItem.id, (x) => ({ ...x, draft: withDraftMods(x.draft, m) }))}
              onKcalInput={(raw) => patchDraft(optsItem.id, (x) => ({ ...x, draft: withKcalInput(x.draft, raw) }))}
              onKcalBlur={() => patchDraft(optsItem.id, (x) => ({ ...x, draft: settleKcal(x.draft) }))}
              onFixToggle={() => patchFix(optsItem.id, { open: !fixes[optsItem.id]?.open, status: fixes[optsItem.id]?.status === 'busy' ? 'busy' : 'idle' })}
              onFixText={(v) => patchFix(optsItem.id, { text: v })}
              onFixSubmit={() => void submitFix(optsItem.id)}
              onRemove={() => removeItem(optsItem.id)}
              onAddMod={modLib ? (f, kind) => openAddMod(optsItem.id, f, kind) : undefined}
            />
          )}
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
              formDup.note && <p className="dup-note">食品庫已有{formDup.note.vendor ? ` ${formDup.note.vendor} 的` : ''}「{formDup.note.name}」</p>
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
