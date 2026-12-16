/* App 殼：auth 開機、資料狀態機、分頁殼。screens/ 底下三個畫面純呈現＋互動，
   所有資料讀取與 mutation 都收在這裡呼叫 src/lib/api.ts——理由與契約見 screens/types.ts。

   E2E seam：本檔完全不碰 window.fetch／XHR／WebSocket，所有 IO 都經 supabase-js
   （內部走 fetch）。只要外部把 window.fetch 換掉並在 localStorage 種好
   `sb-<ref>-auth-token`，這裡從開機判斷到 CRUD 全部離線可跑，不需要真網路。 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import type { Session } from '@supabase/supabase-js'
import {
  AUTH_STORAGE_KEY,
  BackendUnreachableError,
  createIntake as apiCreateIntake,
  deleteIntake as apiDeleteIntake,
  deleteIntakes,
  getLatestWeight,
  getProfile,
  getSession,
  addModGroup,
  addModOptions,
  deleteModGroup,
  deleteModOptions,
  ensurePickGroup,
  listFoods,
  listIntake,
  listModLib,
  listStores,
  updateModGroup,
  updateModOption,
  onAuthStateChange,
  signOut as apiSignOut,
  updateIntakeDetail as apiUpdateIntakeDetail,
  updateIntakeMeal as apiUpdateIntakeMeal,
  updateIntakeQty as apiUpdateIntakeQty,
  updateProfile as apiUpdateProfile,
  upsertWeight as apiUpsertWeight,
  type IntakeDetailPatch,
  type IntakeRow,
  type NewFood,
  type NewIntake,
  type NewWeight,
  type ProfileRow,
  type Weight,
} from '@/lib/api'
import { withCategories, type FoodCategory } from '@/lib/categories'
import { DUR, EASE, sec } from '@/lib/durations'
import { computeTargets, formulaBmr, num } from '@/lib/formulas'
import { isPlannable, localDate, maxPlanDate, mondayOf, shiftDate } from '@/lib/dates'
import { needsWeeklyCheck, weeklyCheck, weeklyCheckPatch } from '@/lib/baseline'
import { snapshotPatch, weekBasis, weekSnapshot, type WeekBasis } from '@/lib/weightTrend'
import { errMsg, friendlyError } from '@/lib/errors'
import { bestDinner, dinnerByBest, repeatToIntake, suggestMeals, type RepeatByMeal, type RepeatSuggestion } from '@/lib/mealSuggest'
import { askMeal, defaultMeal, mealLabel, MEALS, type MealKey } from '@/lib/meals'
import { mealMacroRatio } from '@/lib/estimate'
import { needsPick } from '@/lib/logMeal'
import { canonFood, canonRecords, canonStoreRows, storeCanon, storeKindOf, type StoreRow } from '@/lib/storeKind'
import { customCtxOf, namesCtxOf, type KindOf, type ModEdits, type ModFood, type ModLib } from '@/lib/customMods'
import { parseStoredSession } from '@/lib/session'
import Gate from '@/components/Gate'
import Login from '@/screens/Login'
import Today from '@/screens/Today'
import LogSheet from '@/screens/LogSheet'
import type { SheetPreload } from '@/screens/types'
import Settings from '@/screens/Settings'
import BootScreen, { type BootStatus } from '@/screens/BootScreen'
import TabBar, { type Tab } from '@/screens/TabBar'
import { useMonthMarks } from '@/useMonthMarks'
import { useWeekData } from '@/useWeekData'
import { useRepeatHistory } from '@/useRepeatHistory'
import { useRecentIntake } from '@/useRecentIntake'
import { useFoodCategories } from '@/useFoodCategories'
import { useViewportInsets } from '@/useViewportInsets'
import { useFoods } from '@/useFoods'
import { useMaintenanceEstimate, type MaintenanceEstimate } from '@/useMaintenanceEstimate'

interface Notice {
  headline: string
  detail?: string
  actionLabel: string
  onAction: () => void
}

/** 刪除的可復原窗。5 秒：夠看到「已刪除」並反悔，又不會久到讓人以為沒刪成功 */
const UNDO_MS = 5000
/** 一鍵加入的復原窗從 POST 成功起算，重撈慢的話開條時已經過了一段；至少留這麼久才按得到。
 *  取 UNDO_MS 的一半是假設值，沒有實測依據。 */
const REPEAT_UNDO_MIN_MS = UNDO_MS / 2
/** 進行中的一鍵操作是復原時的鍵。不是「日期|餐別」，所以沒有哪張卡片會顯示「加入中…」，但全部都鎖住。 */
const REPEAT_UNDO_KEY = 'undo'

/** 開機等這麼久還沒有 session 結果，就把「載入中…」換成說明。getSession 正常只讀 localStorage、
 *  最多多一趟 refresh，到不了這裡；到了幾乎一定是 token 過期而後端沒回（supabase-js 會退避重試
 *  近 30 秒才放棄），那段時間畫面不該只是一句一動不動的「載入中…」。 */
const BOOT_SLOW_MS = 5000

/** 本機已有 session（認得你是誰），但 getSession 超過這麼久還沒回——token 過期、refresh 卡在
 *  supabase-js 的退避裡（後端連不上時約 26 秒，探針 1 實測）——就先拿本機那份進外殼，不再等
 *  （spec.md 階段 1 甲 AC 2）。比 BOOT_SLOW_MS 短，所以有本機 session 時不會走到「連線比平常慢」。 */
const FAST_BOOT_MS = 2000

const prefersReducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches

/** 把「待刪那一筆」從 rows 濾掉——這是把 rows 放進畫面的唯一合法方式，不論 rows 是
 *  剛 fetch 回來的、還是從快取取出的。快取本身永遠存**原始**（未濾除）的 rows，
 *  濾除只在「放進畫面」這一刻做，理由是 pendingDelete 會隨時間改變（送出、復原），
 *  存濾過的版本進快取只會讓快取跟著過期。
 *  undoing＝復原一鍵加入已送出的那批 id，同一個理由：DELETE 回來之前快取和重撈都還有它們。 */
function filterPendingRow(
  rows: IntakeRow[],
  date: string,
  pending: { row: IntakeRow; date: string } | null,
  undoing: ReadonlySet<number>,
): IntakeRow[] {
  return rows.filter((row) => !undoing.has(row.id) && !(pending?.date === date && row.id === pending.row.id))
}

export default function App() {
  // undefined＝還在問 getSession()；null＝沒有 session；Session＝已登入
  const [session, setSession] = useState<Session | null | undefined>(undefined)
  const [loginError, setLoginError] = useState<string | null>(null)
  const [bootStatus, setBootStatus] = useState<BootStatus>('loading')
  /* 離線開機（AC 2–4）。bootedFromLocalRef＝這次是靠本機 session 進來的、refresh 還沒成功：
     資料請求會被 supabase-js 擋在 refresh 退避裡，所以 load() 先把離線提示亮出來、請求留在背景，
     資料真的回來時才清掉。第一次資料落地就歸零。offlinePendingRef＝那批背景請求還在飛，
     TOKEN_REFRESHED 不要在它們還沒結束時重複再撈一次。 */
  const bootedFromLocalRef = useRef(false)
  const offlinePendingRef = useRef(false)
  /* token 還有效、但資料請求連不上（健身房一小時內再開 App 的常態）：這條不走離線優先，亮的是一般的
     「讀不到你的資料／重試」。旗標讓 online 事件知道「有一個失敗的載入在等人」，網路回來時自己重撈。 */
  const loadFailedRef = useRef(false)
  /* 背景請求還在飛時 refresh 成功了：請求在建構當下就掛了 8 秒的 AbortSignal.timeout，多半在被放行前
     就已逾時作廢，光等它們落地會永遠等不到。記下來，等它們結束後若離線旗標還在就補撈一次。 */
  const refetchAfterPendingRef = useRef(false)
  /* 使用者按了登出。SIGNED_OUT 事件不分主動被動，靠這個旗標分流（AC 13）：主動不顯示「登入已過期」。 */
  const userSignOutRef = useRef(false)
  /** 這次開 App 已經替哪個週一送過週檢查（spec「上游重做」第 2 條）：不管成敗都不重送，失敗就等下次開 App；
   *  記週一不記布林，PWA 常駐跨過週一時新的一週還會再跑一次。 */
  const weekCheckedRef = useRef<string | null>(null)
  /** 還在飛的 profile 寫入幾支（handleSaveProfile）。週檢查等它歸零才算：用的是寫入前的 profile 算出來的那包，
   *  落地比使用者按的「還原」晚，就會把還原蓋掉。用 state 不用 ref：歸零時週檢查要重新判斷一次。 */
  const [profileSaving, setProfileSaving] = useState(0)

  const [currentDate, setCurrentDate] = useState<string>(() => localDate())
  const [profile, setProfile] = useState<ProfileRow | null>(null)
  const [weight, setWeight] = useState<Weight | null>(null)
  const profileRef = useRef(profile)
  useEffect(() => {
    profileRef.current = profile
  }, [profile])
  /* 本週一（spec「上游重做」第 2、8 條）：週檢查、週快照、目標都錨在它，週中第一次開 App 也一樣。開 App 時定，回前景時重新取（見 onVisible）。 */
  const [monday, setMonday] = useState(() => mondayOf(localDate()))
  /* 回推估算與體重清單（useMaintenanceEstimate）：身體參數與最新體重到了才開始抓，不拖慢今日頁第一次載入。 */
  const [weightSaves, setWeightSaves] = useState(0)
  /* iOS 主畫面 PWA 會常駐好幾天：回前景時換日了或上次讀不到，就重抓（review MEDIUM） */
  const [resumes, setResumes] = useState(0)
  const estimate = useMaintenanceEstimate(
    session && profile && weight ? session.user.id : null,
    `${weightSaves}|${weight?.measured_on}|${weight?.weight_kg}|${resumes}`,
    monday,
  )
  const estimateRef = useRef<MaintenanceEstimate>({ state: 'loading' })
  useEffect(() => {
    estimateRef.current = estimate
  }, [estimate])
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState !== 'visible') return
      setMonday(mondayOf(localDate()))
      const e = estimateRef.current
      if (e.state === 'error' || (e.state === 'done' && e.today !== localDate())) setResumes((n) => n + 1)
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [])
  /* 本週算目標用的體重、體脂（spec 第 8、9 條：一週一個數）：profile 存著本週快照就用它；還沒寫就拿體重清單現算；
     兩個都還沒有（清單還在抓或抓不到、快照欄不存在）才退回最新一筆，每日目標頁的「怎麼算的」會標出來。 */
  const estimateWeights = estimate.state === 'done' && estimate.monday === monday ? estimate.weights : null
  const basis = useMemo<WeekBasis | null>(
    () => (profile ? weekBasis(profile, estimateWeights, weight, monday) : null),
    [profile, estimateWeights, weight, monday],
  )
  const basisRef = useRef(basis)
  useEffect(() => {
    basisRef.current = basis
  }, [basis])
  /* 本週的目標：跟著 profile 走，使用者改速度、目標體重、蛋白質、活動係數當場生效（第 8 條）；體重只看本週的 basis。
     算不出有效數字的情況在寫入 profile 的兩個入口（load、handleSaveProfile）先擋下、換成 Notice。 */
  const targets = useMemo(() => (profile && basis ? computeTargets(profile, basis.weightKg, basis.bodyFatPct, basis.monday) : null), [profile, basis])
  const [rows, setRows] = useState<IntakeRow[] | null>(null)
  const {
    foods,
    setFoods,
    handleCreateFood,
    handleUpdateFood,
    handleDeleteFood,
    handleSetFoodCategory,
    applyAiCategories,
  } = useFoods()

  const [tab, setTab] = useState<Tab>('today')
  /** 設定頁的次級頁面（每日目標／食品庫管理／體重趨勢）自己有返回鍵，主 navbar 同時
   *  存在會讓人以為還在設定頁根層——Settings 進出次級頁時回報，這裡據此隱藏底部列。 */
  const [settingsSubView, setSettingsSubView] = useState(false)
  const [notice, setNotice] = useState<Notice | null>(null)
  /* 過場（v2.136）：主區上一次畫的是哪種畫面（開機／等資料＝loading、整頁錯誤＝notice、內容＝null）與當時的分頁；
     從畫換成內容的那一次疊一層 exit，exit 記著是從哪種畫面來的（整頁錯誤是上移過的，過場要從同一個位置起播）。
     初值 loading：#view-app 掛上之前一定是開機畫面 */
  const [gatePrev, setGatePrev] = useState<{ kind: 'loading' | 'notice' | null; tab: Tab }>({ kind: 'loading', tab: 'today' })
  const [gateExit, setGateExit] = useState<'loading' | 'notice' | null>(null)

  const [sheetOpen, setSheetOpen] = useState(false)
  const [sheetMeal, setSheetMeal] = useState<MealKey | null>(null)
  /** 這次打開直接在吃什麼（今日頁底部「吃什麼」，v2.187）。 */
  const [sheetDecide, setSheetDecide] = useState(false)
  /** 這次打開先放進已加的（今日頁一鍵加入的那一組有還沒挑料的滷味，handleAddRepeat）。 */
  const [sheetPreload, setSheetPreload] = useState<readonly SheetPreload[] | null>(null)
  const [justAddedIds, setJustAddedIds] = useState<Set<number>>(new Set())
  // 最後一次加入的那幾筆（不會被閃爍計時清掉）：今日頁「記完一餐」的提示要等重撈回來才判斷，網路慢時 justAddedIds 早就清空了
  const [lastAddedIds, setLastAddedIds] = useState<ReadonlySet<number>>(new Set())
  const flashTimer = useRef<number | undefined>(undefined)

  /* 刪除的 undo 窗（v2.1）：按下刪除後**先不打 DELETE**，只把該列從畫面樂觀移除，
     等 UNDO_MS 過了才真的送出。復原＝把快照的 rows 放回去，不必反向 INSERT——
     反向 INSERT 會拿到新的 id，而且復原本身也可能失敗，那就真的救不回來了。
     代價是這段窗內關掉分頁的話刪除不會生效，所以 pagehide 會先結清（見 useEffect）。
     v2.5 真機第四輪：待刪要**跨日期存活**（換日期不再結清，只有換分頁才結清，見下方
     兩個 useEffect）。因此多記一個 date——復原時要知道那一筆原本屬於哪一天，
     不同天就不能把它插回目前畫面（那正是當初「換日期就結清」要防的事）。 */
  const pendingDelete = useRef<{ row: IntakeRow; index: number; date: string } | null>(null)
  const undoTimer = useRef<number | undefined>(undefined)
  const [undoOpen, setUndoOpen] = useState(false)
  const undoBtnRef = useRef<HTMLButtonElement>(null)

  /* 一鍵加入的 undo 窗：跟 pendingDelete 互斥，共用 undoTimer／undoOpen／.undo-bar。跟刪除相反，列已經寫入了，
     所以窗到期只是收掉提示條、不打網路；復原才送 DELETE。 */
  const pendingRepeat = useRef<{ ids: number[]; date: string } | null>(null)
  /** 復原條上寫什麼、收掉時焦點還給哪一餐。每開一次都是新的物件：5 秒內連刪兩筆時條子沒關過，接焦點的 effect 靠它知道又刪了一筆。 */
  const [undoOf, setUndoOf] = useState<{ text: string; meal: MealKey } | null>(null)
  /* 進行中的一鍵操作，同時只有一個：加入是「日期|餐別」，復原是 REPEAT_UNDO_KEY。放這裡下發，不放 Today：
     Today 切分頁會重掛，sheet 也要知道。ref 是同步鎖（state 要等 render，擋不住同一輪的連按），兩者只由 setRepeatLock 改。 */
  const repeatLockRef = useRef<string | null>(null)
  const [repeatBusyKey, setRepeatBusyKey] = useState<string | null>(null)
  const setRepeatLock = useCallback((key: string | null) => {
    repeatLockRef.current = key
    setRepeatBusyKey(key)
  }, [])
  /* 一鍵加入的失敗，鍵同上。Today 重掛、切日再回來都要還在。 */
  const [repeatErr, setRepeatErr] = useState<{ key: string; msg: string } | null>(null)
  /* 離開每日目標頁之後才失敗的存檔原因；按掉才收。 */
  const [goalSaveLost, setGoalSaveLost] = useState<string | null>(null)
  /* 已送出 DELETE 的 id（復原一鍵加入、結清待刪）。DELETE 失敗才移除，成功不移除（id 不重用）：
     回應前就發出的 loadDay／預取／refreshDay 可能在成功之後才落地，讀到的還有它們。 */
  const undoingIdsRef = useRef<Set<number>>(new Set())
  /* 某天的當日清單寫入成功就 +1（一鍵加入、記一筆的 POST，就地編輯的 PATCH）。GET 發出時記下、落地時比對，對不上就是寫入前的舊資料：
     要補畫面的（load、loadDay、refreshDay）經 listIntakeFresh 重抓，不補畫面的預取丟棄。 */
  const dayGenRef = useRef<Map<string, number>>(new Map())
  const bumpDayGen = useCallback((date: string) => {
    dayGenRef.current.set(date, (dayGenRef.current.get(date) ?? 0) + 1)
  }, [])
  /* 已送出、還沒回來的待刪 DELETE。pendingDelete 這時已經空了，但結果還沒定：要等得到才知道能不能接著寫。 */
  const commitInflightRef = useRef<Promise<boolean> | null>(null)

  /* 已看過的日期快取（v2.6：切日期無感）。存原始（未濾除待刪）rows，見 filterPendingRow。
     沒有上限、不做 LRU——一次 session 看不到幾千天，淘汰只是多一套要維護的東西。
     prefetchingRef 只是「這個日期正在背景撈」的去重旗標，跟 cacheRef 分開存，
     避免同一天被連續按箭頭時觸發兩次重複的預取請求。 */
  const cacheRef = useRef<Map<string, IntakeRow[]>>(new Map())
  const prefetchingRef = useRef<Set<string>>(new Set())

  /* 「現在正在看哪一天」的 ref。用 ref 不用 currentDate 本身，是因為需要它的地方
     （loadDay 的 await 之後、commitDelete 的 catch）都不能把 currentDate 放進 deps：
     那會讓這些 callback 的 identity 每次換日期都變，而 pagehide 那個 effect 依賴
     commitDelete，identity 一變 cleanup 就跑，等於每換一次日期就偷送一次真的 DELETE
     （已經踩過一次的坑，見下方 pagehide effect）。 */
  const currentDateRef = useRef(currentDate)
  useEffect(() => {
    currentDateRef.current = currentDate
  }, [currentDate])

  const showNotice = useCallback(
    (headline: string, detail: string | undefined, actionLabel: string, onAction: () => void) => {
      setNotice({ headline, detail, actionLabel, onAction })
    },
    [],
  )

  /* 背景把某一天的 intake 撈進快取，不碰任何畫面 state。失敗靜默忽略——這是預取，
   *  使用者根本不知道它發生過，彈錯誤畫面或動到當前畫面的 state 都是過度反應。
   *  prefetchingRef 防同一天被連續觸發兩次重複的請求（例如快速連按兩次箭頭）。 */
  const prefetchDate = useCallback((date: string) => {
    if (cacheRef.current.has(date) || prefetchingRef.current.has(date)) return
    prefetchingRef.current.add(date)
    const gen = dayGenRef.current.get(date)
    void listIntake(date)
      .then((r) => {
        if (dayGenRef.current.get(date) !== gen) return
        /* 落地前再檢查一次：這支請求在飛的期間，這一天可能已經被更新的東西寫進快取了
           （commitDelete 成功後濾掉那筆、loadDay 重撈、記一筆後回填）。無條件寫入會把
           較新的內容回捲成舊快照——症狀是「已經真的刪掉的那筆，切走再切回又出現」，
           而且因為走快取不打 API，伺服器不會來糾正它（precommit deep review 抓到）。 */
        if (!cacheRef.current.has(date)) cacheRef.current.set(date, r)
      })
      .catch(() => {})
      .finally(() => {
        prefetchingRef.current.delete(date)
      })
  }, [])

  /* 載入某一天成功之後呼叫：背景預取前一天；只有在目前檢視日不是今天時才連後一天
   *  也預取，且後一天不能超過今天——goToDate 已有「看不了未來」的規則，這裡照樣守。 */
  const prefetchAdjacent = useCallback(
    (date: string) => {
      prefetchDate(shiftDate(date, -1))
      /* v2.47：上界跟著 `maxPlanDate()`（＝明天）。原本這裡還有一層 `date !== localDate()`
         的守衛，是為了「今天不必預取後一天，因為看不了未來」——那個前提本身就是這輪翻掉的
         東西，留著它會讓**最常走的那條路（從今天按 →）**變成唯一沒有預取的一條，
         正好是 DESIGN v2.5「按下箭頭時資料要已經在手上」要避免的情況。 */
      const next = shiftDate(date, 1)
      if (next <= maxPlanDate()) prefetchDate(next)
    },
    [prefetchDate],
  )

  /* 讀當日清單給畫面用。發出之後這天被寫過，這份（不管成敗）就是舊的，重抓；不能只丟棄：
     loadDay 已經把 rows 清空，丟了就卡在載入中，而就地編輯成功後不會有別的 GET 來補。上限 3 次，到上限就用最後一份。 */
  const listIntakeFresh = useCallback(async (date: string, afterWrite = false) => {
    for (let attempt = 1; ; attempt++) {
      const gen = dayGenRef.current.get(date)
      try {
        const r = await listIntake(date, { retry: afterWrite })
        if (dayGenRef.current.get(date) === gen || attempt >= 3) return r
      } catch (e) {
        if (dayGenRef.current.get(date) === gen || attempt >= 3) throw e
      }
    }
  }, [])

  /* 店家（段 3a）：今日頁把舊名字顯示成正式店名要它。讀不到（表或欄還沒建、斷線）當作沒有舊名字，照原樣顯示。 */
  const [storeRows, setStoreRows] = useState<StoreRow[]>([])
  const refreshStores = useCallback(async () => {
    try {
      setStoreRows(await listStores())
    } catch (e) {
      console.warn('[店家] 讀不到 stores，店名照原樣顯示', e)
    }
  }, [])
  /* 自己加的選項（段 3b）：跟店家一起讀。讀不到（表還沒建、斷線）是 null——自訂代碼照 3a 留著不算、不出「＋ 加選項」，其餘照常 */
  const [modLib, setModLib] = useState<ModLib | null>(null)
  const modLibRef = useRef<ModLib | null>(null)
  useEffect(() => {
    modLibRef.current = modLib
  })
  /** 本地改過幾次：讀的途中本地寫進去了（加、改、刪），那份是改之前讀的，丟掉，不蓋掉剛合併的（review） */
  const modGenRef = useRef(0)
  const refreshModLib = useCallback(async () => {
    const gen = modGenRef.current
    try {
      const lib = await listModLib()
      if (gen === modGenRef.current) setModLib(lib)
    } catch (e) {
      console.warn('[選項] 讀不到 mod_groups／mod_options，自己加的選項先不算', e)
    }
  }, [])
  /* 加選項、補料、改、刪：寫進去成功才改本地那份；改一組是好幾步，中途失敗就重讀一次（不留一半的本地狀態）再拋給畫面 */
  const modEdits = useMemo<ModEdits>(() => {
    const edit = (fn: (l: ModLib | null) => ModLib | null) => {
      modGenRef.current++
      setModLib(fn)
    }
    const merge = (groups: ModLib['groups'], options: ModLib['options']) =>
      edit((l) => l && {
        groups: [...l.groups.filter((g) => !groups.some((x) => x.id === g.id)), ...groups],
        options: [...l.options.filter((o) => !options.some((x) => x.id === o.id)), ...options],
      })
    return {
      async addGroup(g, opts) {
        const r = await addModGroup(g, opts)
        merge([r.group], r.options)
        return r.group
      },
      async addOptions(groupId, opts) {
        merge([], await addModOptions(groupId, opts))
      },
      async addPick(o) {
        const g = await ensurePickGroup()
        const sort = (modLibRef.current?.options ?? []).filter((x) => x.group_id === g.id).length
        merge([g], await addModOptions(g.id, [{ ...o, sort }]))
      },
      async saveGroup(id, s) {
        try {
          if (s.patch.name !== undefined || s.patch.base_label !== undefined) await updateModGroup(id, s.patch)
          for (const c of s.changed) await updateModOption(c.id, c.patch)
          const added = s.added.length ? await addModOptions(id, s.added) : []
          const at = s.removed.length ? await deleteModOptions(s.removed) : null
          edit((l) => l && {
            groups: l.groups.map((g) => (g.id === id ? { ...g, ...s.patch } : g)),
            options: [
              ...l.options.map((o) => {
                const c = s.changed.find((x) => x.id === o.id)
                const p = c ? { ...o, ...c.patch } : o
                return at && s.removed.includes(o.id) ? { ...p, deleted_at: at } : p
              }),
              ...added,
            ],
          })
        } catch (e) {
          void refreshModLib()
          throw e
        }
      },
      async deleteGroup(id) {
        const at = await deleteModGroup(id)
        edit((l) => l && { ...l, groups: l.groups.map((g) => (g.id === id ? { ...g, deleted_at: at } : g)) })
      },
    }
  }, [refreshModLib])
  /* profile／最新體重／當日 intake／食品庫並行撈。
   * 食品庫在這裡一起撈，讓 LogSheet 拿到現成的 foods prop，不必自己管一份載入狀態，
   * 代價是開機多打一支 API，量體（23 筆）小到可以忽略。 */
  const load = useCallback(async (date: string) => {
    /* 靠本機 session 進來、refresh 還卡著（見 bootedFromLocalRef）：請求要等 supabase-js 的退避
       走完才會失敗，約 26 秒——所以先亮離線提示，請求留在背景。按鈕是「重新載入」不是「重試」：
       supabase-js 對同一顆 refresh token 的失敗有 60 秒冷卻，再撈一次只會立刻拿到同一個失敗，
       reload 才清得掉記憶體裡的冷卻（跟開機畫面那顆鈕同一個理由）。 */
    const offlineFirst = bootedFromLocalRef.current
    if (offlineFirst) {
      offlinePendingRef.current = true
      /* 兩種原因都要講：離線（健身房）與 Supabase 專案被閒置暫停（2026-10 兩次）從這裡看起來一樣，
         v2.48 的開機畫面曾因此特地寫了「到 dashboard 按 Resume」。順序放網路在前，因為那是更常見
         的那個；navigator.onLine 在伺服器死了仍回「線上」，不能拿來二選一（spec.md 探針 2）。 */
      showNotice(
        '讀不到你的資料',
        '連不上伺服器：先確認 Wi-Fi 或行動網路；網路正常的話，可能是伺服器睡著了（要到 Supabase 網站按 Resume 叫醒）。',
        '重新載入',
        () => location.reload(),
      )
    }
    try {
      loadFailedRef.current = false
      const [p, w, r, f] = await Promise.all([getProfile(), getLatestWeight(), listIntakeFresh(date), listFoods()])
      bootedFromLocalRef.current = false // 資料回來了＝連得上，不再是離線優先狀態
      if (!p || !w) {
        const detail = !p && !w
          ? '這個帳號的身體參數與體重紀錄都是空的。若之前用另一組帳號登入過，資料可能掛在那組帳號下——請確認登入的是同一個 Google 帳號。'
          : !p
            ? '還沒有身高、出生年這些身體參數，算不出目標熱量。'
            : '還沒有任何體重紀錄，算不出目標熱量。'
        showNotice('還沒有身體參數', detail, '重新載入', () => void load(date))
        return
      }
      // 體重清單還沒到：先用存著的本週快照或最新一筆驗——算不算得出來看的是身體參數，跟用哪一份體重無關
      const b = weekBasis(p, null, w, mondayOf(localDate()))
      if (!b || !Number.isFinite(computeTargets(p, b.weightKg, b.bodyFatPct, b.monday).kcal)) {
        showNotice('目標熱量算不出來', '身體參數有缺漏或格式不對，算出來的目標不是有效數字。', '重新載入', () => void load(date))
        return
      }
      setProfile(p)
      setWeight(w)
      // 濾除照樣走 filterPendingRow：目前這條路徑（開機／設定頁存檔）呼叫時待刪一定是
      // null（切到設定分頁就結清了），但「把 rows 放進畫面的唯一合法方式」是個不變式，
      // 留一條例外就等著哪天有人加一個不必切分頁的存檔入口時漏掉它（review 指出）
      setRows(filterPendingRow(r, date, pendingDelete.current, undoingIdsRef.current))
      setFoods(f)
      setNotice(null)
      void refreshStores()
      void refreshModLib()
      cacheRef.current.set(date, r) // 也覆寫快取——這條路徑也會被 handleSaveWeight 呼叫
      // （存體重後重算目標），r 是這一天的最新狀態，讓快取跟著更新
      prefetchAdjacent(date)
    } catch (e) {
      // 離線提示已經在畫面上了；這裡的錯是那批背景請求終於放棄，不要拿較不精準的訊息蓋掉它
      if (!offlineFirst) {
        loadFailedRef.current = true
        showNotice('讀不到你的資料', friendlyError(errMsg(e)), '重試', () => void load(date))
      }
    } finally {
      if (offlineFirst) {
        offlinePendingRef.current = false
        /* 旗標只由 TOKEN_REFRESHED 事件立起，這裡一次就清掉，不會變成重撈迴圈；
           補撈時 token 已是新的，請求不再被擋在 refresh 退避裡。 */
        const refetch = refetchAfterPendingRef.current
        refetchAfterPendingRef.current = false
        if (refetch && bootedFromLocalRef.current) void load(currentDateRef.current)
      }
    }
    // 日期走顯式參數（跟 loadDay 對稱）——closure 抓 currentDate 曾造成
    // 「歷史日存設定後畫面日期與資料錯位」，precommit review 抓到的，別改回去
  }, [showNotice, prefetchAdjacent, setFoods, listIntakeFresh, refreshStores, refreshModLib])

  /* 開機 effect 要呼叫最新的 load，但不能把 load 放進它的依賴——那個 effect 一重跑就會重讀
     localStorage、重呼叫 getSession、重註冊計時器。用 ref 取，effect 只依賴引用穩定的 setter。 */
  const loadRef = useRef(load)
  useEffect(() => {
    loadRef.current = load
  }, [load])

  /* 只換日期時不必重撈 profile／體重／食品庫——目標與食品庫不隨檢視日改變。
   *  這是「快取沒命中」的路徑，goToDate 命中快取時完全繞過這支函式。 */
  /* afterWrite＝寫入成功後的重撈：照 postgrest-js 原本的退避重試（見 api.ts listIntake），一次網路抖動不該讓剛存好的看起來沒存到。 */
  const loadDay = useCallback(
    async (date: string, afterWrite = false) => {
      setRows(null)
      try {
        const r = await listIntakeFresh(date, afterWrite)
        cacheRef.current.set(date, r) // 存原始 rows，濾除留給 filterPendingRow 在放進畫面時做
        /* 回來時人還在這一天嗎？不在就只寫快取、不動畫面。**加了快取之後這條 race 從
           罕見變成常態**：以前每次換日都要往返、延遲差不多，最後按的那天最後落地；
           現在命中快取是同步回填，於是「先發的慢請求」會後到並蓋掉畫面。實測重現
           （verifier）：慢 fetch 到前兩天途中按回今天 → 今天的畫面被前兩天的空清單整包
           蓋掉，頁首寫「7/30」、主數字 1863、品項 0 筆，而且不會自我修復（不再打 API）。 */
        if (date !== currentDateRef.current) return
        /* 待刪跨日期存活（v2.5）：如果它屬於「正在載入的這一天」（最常見的路徑是
           使用者切走又切回來，5 秒還沒到），要把它從剛撈回來的 rows 濾掉，**不要結清**
           （不要真的送出 DELETE）。舊版做法是重撈前先結清，理由是防「畫面看得到、
           伺服器已經沒有」的反向不一致；濾掉同樣防得住這個不一致——只是方向相反
           （畫面藏著、伺服器還在，跟樂觀刪除本來就是同一個方向），而且不會讓使用者
           單純切走再切回來就把一筆還在 undo 窗內的東西弄假成真地刪掉。 */
        setRows(filterPendingRow(r, date, pendingDelete.current, undoingIdsRef.current))
        setNotice(null)
        prefetchAdjacent(date)
      } catch (e) {
        // 同上面成功路徑的日期檢查：人已經不在這一天，別天的失敗不該蓋掉正在看的畫面
        if (date !== currentDateRef.current) return
        showNotice('讀不到這天的紀錄', friendlyError(errMsg(e)), '重試', () => void loadDay(date))
      }
    },
    [showNotice, prefetchAdjacent, listIntakeFresh],
  )

  const goToDate = useCallback(
    (iso: string) => {
      if (iso === currentDate) return
      if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return
      // v2.47：界從「今天」放寬到「明天」。定義只有 maxPlanDate() 一處，理由寫在那支函式。
      if (iso > maxPlanDate()) return
      setCurrentDate(iso)
      const cached = cacheRef.current.get(iso)
      if (cached) {
        /* 快取命中：直接把快取的 rows（經同一套濾除）放進畫面，完全不進載入態——
         *  不 setRows(null)，主數字不掉回 —、四餐不換成骨架。這是這次改動
         *  唯一的目的：使用者按下箭頭時資料已經在手上。 */
        setRows(filterPendingRow(cached, iso, pendingDelete.current, undoingIdsRef.current))
        setNotice(null)
        prefetchAdjacent(iso)
      } else {
        void loadDay(iso)
      }
    },
    [currentDate, loadDay, prefetchAdjacent],
  )


  const { markedDates, loadMonthMarks, resetMonthMarks } = useMonthMarks(rows, currentDate)
  /* 今日頁週列的總帳（v2.165）：正在看的那天所在的週；登入的人才抓。打平下限是公式 BMR（自訂目標時也照公式算），用本週的快照。 */
  const { week, retry: retryWeek, skipsOf, setSkip } = useWeekData(session ? session.user.id : null, currentDate, rows)
  const weekBmr = useMemo(
    () => (profile && basis ? formulaBmr(profile, basis.weightKg, basis.bodyFatPct, basis.monday) : 0),
    [profile, basis],
  )

  /* 要排在 commitDelete 之前：invalidateRepeat 在它的 deps 裡。同一份下發今日頁與 sheet。 */
  const { history: repeatHistory, invalidate: invalidateRepeatDay, reset: resetRepeatHistory } = useRepeatHistory(
    targets !== null,
    currentDate,
  )
  /* 今日頁晚餐建議的近 60 天紀錄（useRecentIntake）跟著一起失效：任何一天的紀錄寫入都加一，在別天刪掉推過的那組、切回來才會重撈（review M1）。
     identity 要穩定（理由同上：它在 commitDelete 的 deps 裡）。 */
  const [recentGen, setRecentGen] = useState(0)
  const invalidateRepeat = useCallback(
    (d: string) => {
      invalidateRepeatDay(d)
      setRecentGen((n) => n + 1)
    },
    [invalidateRepeatDay],
  )
  /* 刪食物：今日頁的常吃／上次建議來自快取的近 28 天紀錄，裡面的 food_id 可能就是剛刪掉的那樣；
     不重撈的話按「加入」會被外鍵擋、而且每次都擋到重開 App（review H1）。identity 穩定理由同上（FoodLibrary 的 pagehide effect 依賴它）。 */
  const deleteFoodAndRefresh = useCallback(
    async (id: number) => {
      await handleDeleteFood(id)
      resetRepeatHistory()
      setRecentGen((n) => n + 1)
    },
    [handleDeleteFood, resetRepeatHistory],
  )
  /* 類型的背景補判（spec C 節第三版）。食品庫到齊＝連得上，才開始補。 */
  const {
    overrides: categoryOverrides,
    classifyNew,
    markManual,
    reset: resetCategories,
  } = useFoodCategories(session ? session.user.id : null, foods !== null, applyAiCategories)
  /* 新增食物與估一筆存的共用。AI 估時已經回了類型的（第三段，存進去就帶 category）classifyNew 會跳過，不再送分類。 */
  const handleCreateFoodAndClassify = useCallback(
    async (food: NewFood) => {
      const created = await handleCreateFood(food)
      classifyNew(created)
      return created
    },
    [handleCreateFood, classifyNew],
  )
  const handleSetCategory = useCallback(
    async (id: number, category: FoodCategory) => {
      await handleSetFoodCategory(id, category)
      markManual(id, category)
    },
    [handleSetFoodCategory, markManual],
  )
  /* 今日頁的類型圖示也看同一份：剛補判或手動改的類型，不必等下次重撈就換圖示。 */
  const rowsWithCategories = useMemo(() => rows && withCategories(rows, categoryOverrides), [rows, categoryOverrides])
  /* 店家換成正式店名（段 3a）：舊版裝置寫的舊名字「7-11」照樣顯示成、算成 7-ELEVEN——今日頁、晚餐建議與它記下去的店家都是。
     沒有舊名字時原樣（不換物件）。 */
  const storeCanonOrNull = useMemo(() => (storeRows.some((s) => s.aliases?.length) ? storeCanon(storeRows) : null), [storeRows])
  /* 自己加的選項（段 3b）接到每一樣（customMods）：今日頁的微調、後綴、建議的名字看得到同一組。「這種店的東西」看正式店名的店類 */
  const modKindOf = useMemo<KindOf>(() => {
    const rows = canonStoreRows(storeRows)
    return (v: string) => storeKindOf(v, rows)
  }, [storeRows])
  const customOf = useCallback(
    (f: ModFood) => customCtxOf(storeCanonOrNull && f.vendor ? { ...f, vendor: storeCanonOrNull(f.vendor) } : f, modLib, modKindOf),
    [modLib, modKindOf, storeCanonOrNull],
  )
  /** 紀錄帶出來的食物接上它的自訂選項（選項表讀不到時原樣：自訂代碼照 3a 留著不寫） */
  const withRowMods = useCallback(
    <R extends { food_id: number | null; foods: IntakeRow['foods'] }>(rs: R[]): R[] =>
      modLib ? rs.map((r) => (r.foods && r.food_id !== null ? { ...r, foods: { ...r.foods, custom: customOf({ id: r.food_id, ...r.foods }) } } : r)) : rs,
    [modLib, customOf],
  )
  const shownRows = useMemo(
    () => rowsWithCategories && withRowMods(storeCanonOrNull ? canonRecords(rowsWithCategories, storeCanonOrNull) : rowsWithCategories),
    [rowsWithCategories, storeCanonOrNull, withRowMods],
  )
  const shownRepeat = useMemo(
    () => repeatHistory && withRowMods(storeCanonOrNull ? canonRecords(repeatHistory, storeCanonOrNull) : repeatHistory),
    [repeatHistory, storeCanonOrNull, withRowMods],
  )
  /* 避開重複看的是類型：當日清單與回看資料是補判前撈的，蓋上這次 session 補上或手動改的類型。
     晚餐在今天或明天、早午餐都記了時不在這裡挑（dinnerByBest），由下面的 bestDinner 接手。 */
  const plannable = isPlannable(currentDate)
  const suggestionsByMeal = useMemo(
    () => suggestMeals(shownRepeat && withCategories(shownRepeat, categoryOverrides), currentDate, shownRows, plannable),
    [shownRepeat, currentDate, shownRows, plannable, categoryOverrides],
  )
  /* 晚餐依缺口（v2.173）：幫我想「最剛好」的第一名，輸入跟記一筆的幫我想一樣（同一個近 60 天查詢、同一份食品庫、同一套門檻）。
     當天別餐看的是 rows（跟 LogSheet 的 dayData.rows 同一份）。今日頁這條永遠是第一名，不跟著幫我想裡的翻頁變。 */
  const wantsBest = rows !== null && dinnerByBest(rows, plannable)
  const recentIntake = useRecentIntake(session ? session.user.id : null, wantsBest, currentDate, recentGen)
  /** 今日頁微調的基準：食品庫那一筆＋它的自訂選項 */
  const modNames = useMemo(() => namesCtxOf(modLib), [modLib])
  const modFoodMap = useMemo(() => new Map((foods ?? []).map((f) => [f.id, { ...f, custom: customOf(f) }])), [foods, customOf])
  // 每餐蛋白質的換算跟目標用同一份本週體重
  const weightKg = basis ? basis.weightKg : null
  const dinnerBest = useMemo(() => {
    if (!wantsBest || !recentIntake || !rows || !targets) return null
    const c = storeCanonOrNull
    const foodOf = (id: number) => {
      const f = modFoodMap.get(id)
      return f && c ? canonFood(f, c) : f
    }
    return bestDinner(c ? canonRecords(recentIntake, c) : recentIntake, currentDate, c ? canonRecords(rows, c) : rows, foodOf, targets, weightKg)
  }, [wantsBest, recentIntake, rows, targets, currentDate, modFoodMap, weightKg, storeCanonOrNull])
  const repeatByMeal = useMemo<RepeatByMeal>(
    () => (dinnerBest ? { ...suggestionsByMeal, dinner: dinnerBest } : suggestionsByMeal),
    [suggestionsByMeal, dinnerBest],
  )
  /* 估一筆的檔位／自己打的熱量用：每一餐自己的三大營養素比例（v2.142）。回看還沒載到是空物件 */
  const macroRatios = useMemo(
    () => (repeatHistory ? Object.fromEntries(MEALS.map((m) => [m.key, mealMacroRatio(repeatHistory, m.key)])) : {}),
    [repeatHistory],
  )
  /* 該餐有列了（例如改從 sheet 加入成功），之前的失敗就過期了：不清的話刪掉那筆、卡片回來時還掛著舊錯誤。 */
  if (repeatErr && rows?.some((r) => `${currentDate}|${r.meal}` === repeatErr.key)) setRepeatErr(null)

  const openSheet = useCallback((meal: MealKey) => {
    setSheetMeal(meal)
    setSheetDecide(false)
    setSheetPreload(null)
    setSheetOpen(true)
  }, [])
  /** 今日頁底部「吃什麼」：打開記一筆、直接在這一餐的吃什麼（✕ 關回今日頁）。 */
  const openDecide = useCallback((meal: MealKey) => {
    setSheetMeal(meal)
    setSheetDecide(true)
    setSheetPreload(null)
    setSheetOpen(true)
  }, [])
  const closeSheet = useCallback(() => setSheetOpen(false), [])
  /** 正在看的這天記過的餐（「吃什麼」鈕看它：今天與明天才出）。 */
  const loggedMeals = useMemo(() => new Set((rows ?? []).map((r) => r.meal)), [rows])

  /* 刪除失敗轉全域 Notice，不是就地錯誤——這是讀寫失敗分流的例外，
   * 因為刪除沒有「已選內容」需要保留，重試就重撈正在看的那天 */
  /* 還原一律是「把那一筆插回**目前**的清單」，不是套用一份刪除當下的整包快照。
     快照做法在連續刪兩筆時會錯：刪 A → 5 秒內刪 B → A 送出失敗 → 畫面被還原成
     「A、B 都在」，但 B 其實仍在待刪且隨後真的會被刪掉，使用者看到的是假的復活
     （verifier 抓到）。插回單筆就沒有這個歧義。 */
  const restore = useCallback((p: { row: IntakeRow; index: number }) => {
    setRows((prev) => {
      if (!prev) return prev
      if (prev.some((r) => r.id === p.row.id)) return prev
      const next = [...prev]
      next.splice(Math.min(p.index, next.length), 0, p.row)
      return next
    })
  }, [])

  /* commitDelete 的 deps 必須全部是穩定的（restore／showNotice／loadDay 的 deps 都不含
     currentDate）：它的 identity 一旦隨換日期改變，下面 pagehide／visibilitychange 那個
     effect 的 cleanup 會在**單純換日期**時被觸發（cleanup 在依賴改變時一樣會跑，不是只有
     真正卸載才跑）——cleanup 最後一行的 flush() 因此在每次換日期都偷跑一次真的 DELETE，
     等於悄悄破了「換日期不再結清」這條規則（真機第四輪這條 e2e 一開始就是被這裡絆倒）。
     所以 loadDay 不可以再把 currentDate 放進 deps（日期一律走參數），要用「正在看哪天」
     就讀 currentDateRef。 */
  const sendPendingDelete = useCallback(async (p: NonNullable<typeof pendingDelete.current>): Promise<boolean> => {
    // 待刪一清空，filterPendingRow 就不濾這筆了；DELETE 回來前落地的 GET 還讀得到它
    undoingIdsRef.current.add(p.row.id)
    try {
      await apiDeleteIntake(p.row.id)
      // 真的刪成功了：快取這一天的原始 rows 裡也要把它拿掉，不然之後切回這天
      // 會命中快取、直接把已經真的刪掉的那一筆又畫回螢幕上
      const cached = cacheRef.current.get(p.date)
      if (cached) cacheRef.current.set(p.date, cached.filter((row) => row.id !== p.row.id))
      if (p.date === currentDateRef.current) setRows((prev) => prev?.filter((row) => row.id !== p.row.id) ?? prev)
      invalidateRepeat(p.date)
      return true
    } catch (e) {
      undoingIdsRef.current.delete(p.row.id)
      /* 送不出去就把那一筆放回去，不留下「看起來刪掉了其實還在」。
         **但只在使用者仍停在那一天時才還原**——待刪會跨日期存活（v2.5），計時器可能在
         使用者已經切到別天之後才觸發，此時無條件 restore 會把 A 日那筆插進 B 日的 rows，
         正是 undoDelete 明講「絕對不可以」的事。目前它剛好被錯誤畫面擋著畫不出來，但
         記一筆的 sheet 不在那道 gate 裡，會把 A 日的熱量算進 B 日的「已吃」
         （precommit deep review 抓到）。不同天時不必補償：那筆從沒真的刪掉，
         下次載入那天自然還在。
         重試重撈的是**正在看的那天**：帶 p.date 的話，人已在別天時 loadDay 會先清空 rows、
         再被日期檢查擋下，notice 沒人清，畫面就卡死在這裡（2026-11-02 盤點抓到）。 */
      if (p.date === currentDateRef.current) restore(p)
      showNotice('刪不掉這一筆', friendlyError(errMsg(e)), '重試', () => void loadDay(currentDateRef.current))
      return false
    }
  }, [restore, showNotice, loadDay, invalidateRepeat])

  /* 回傳有沒有結清：一鍵加入要靠它決定還能不能 POST。待刪是空的不等於結清，計時器可能剛送出 DELETE 還在路上，
     失敗時那筆會放回去，所以要等到結果；前一筆也可能還沒回來，任一筆失敗都算沒結清。 */
  const commitDelete = useCallback((): Promise<boolean> => {
    const p = pendingDelete.current
    if (!p) return commitInflightRef.current ?? Promise.resolve(true)
    pendingDelete.current = null
    window.clearTimeout(undoTimer.current)
    setUndoOpen(false)
    const all = Promise.all([commitInflightRef.current, sendPendingDelete(p)]).then((results) => !results.includes(false))
    commitInflightRef.current = all
    void all.then(() => {
      if (commitInflightRef.current === all) commitInflightRef.current = null
    })
    return all
  }, [sendPendingDelete])

  /* 收掉一鍵加入的 undo 窗，不打網路（列已寫入）。先看是不是加入窗：計時器與提示條是共用的，
     刪除窗開著時呼叫不能把刪除的計時器清掉。 */
  const settleRepeat = useCallback(() => {
    if (!pendingRepeat.current) return
    pendingRepeat.current = null
    window.clearTimeout(undoTimer.current)
    setUndoOpen(false)
  }, [])

  const handleDeleteIntake = useCallback(
    (id: number) => {
      // 同一列連點（樂觀移除到退場動畫跑完之間仍點得到）直接忽略
      if (pendingDelete.current?.row.id === id) return
      // 前一筆還在 undo 窗裡就先結清它——同時只維護一個待刪，省掉一整套佇列。
      // 這條不分日期：換日期後刪第二筆一樣先把前一筆（不論哪天）真的送出去。
      if (pendingDelete.current) void commitDelete()
      settleRepeat() // 提示條轉給這一筆，復原只救它
      // 索引與待刪都在 updater 外面算好：updater 應該是純函式，StrictMode 下 React 會
      // 刻意跑兩次來抓副作用，在裡面寫 ref 只是目前剛好無害（precommit review 指出）
      const index = rows?.findIndex((r) => r.id === id) ?? -1
      if (index < 0) return
      const row = rows![index]
      pendingDelete.current = { row, index, date: currentDate }
      setUndoOf({ text: `已刪除 ${row.name ?? row.foods?.name ?? '一筆'}`, meal: row.meal })
      setRows((prev) => prev?.filter((r) => r.id !== id) ?? prev)
      setUndoOpen(true)
      window.clearTimeout(undoTimer.current)
      undoTimer.current = window.setTimeout(() => void commitDelete(), UNDO_MS)
    },
    [commitDelete, settleRepeat, rows, currentDate],
  )

  /* 切分頁才結清待刪（v2.5：換日期不再結清，待刪要跨日期存活，計時器照跑，
     見上方 pendingDelete 註解與 loadDay）。切分頁維持原樣：復原提示條掛在 <main>
     下、與 Today／Settings 同層，不結清的話它會浮在設定頁上，而它的定位是照今日頁
     的 CTA 高度算的，在設定頁會落在半空（precommit review 抓到）。 */
  const tabRef = useRef(tab)
  useEffect(() => {
    if (tabRef.current !== tab) {
      tabRef.current = tab
      if (pendingDelete.current) void commitDelete()
      settleRepeat()
    }
  }, [tab, commitDelete, settleRepeat])

  const undoDelete = useCallback(() => {
    const p = pendingDelete.current
    if (!p) return
    pendingDelete.current = null
    window.clearTimeout(undoTimer.current)
    setUndoOpen(false)
    /* 待刪跨日期存活（v2.5）：只有在使用者仍停在待刪那一天時，復原才把那一筆插回
       目前畫面。已經切到別天的話，那一筆從來沒有從**別天**的清單被移出過——它只在
       它自己那天的邏輯狀態裡被樂觀移除，切回別天時 loadDay 會把它濾掉（見上方），
       畫面看起來「消失」但其實從沒被插進別天過，所以這裡只需要收掉計時器與提示條，
       不能呼叫 restore(p)。**絕對不可以把 A 日的那筆插進 B 日目前的畫面**——
       這正是當初「換日期就結清」要防的事，只是這次用「不還原」而不是「先結清」來防。 */
    if (p.date === currentDate) restore(p)
  }, [restore, currentDate])

  /* 復原一鍵加入。日期一律比對 p.date 與 currentDateRef（不用 closure）：復原途中可能已切到別天，別天的畫面不能動。 */
  const sendRepeatUndo = useCallback(
    async (p: { ids: number[]; date: string }) => {
      const removing = new Set(p.ids)
      const withoutThem = (list: IntakeRow[]) => list.filter((r) => !removing.has(r.id))
      const snapshot = (cacheRef.current.get(p.date) ?? []).filter((r) => removing.has(r.id))
      for (const id of p.ids) undoingIdsRef.current.add(id)
      if (p.date === currentDateRef.current) setRows((prev) => prev && withoutThem(prev))
      // 卡片這時會回來，但 DELETE 還沒落地：現在加入、接著復原失敗，同餐就兩份
      setRepeatLock(REPEAT_UNDO_KEY)
      try {
        await deleteIntakes(p.ids)
        const cached = cacheRef.current.get(p.date)
        if (cached) cacheRef.current.set(p.date, withoutThem(cached))
        invalidateRepeat(p.date)
        if (p.date === currentDateRef.current) setRows((prev) => prev && withoutThem(prev))
      } catch (e) {
        for (const id of p.ids) undoingIdsRef.current.delete(id)
        // 列還在伺服器上，畫面要跟著放回去
        if (p.date === currentDateRef.current) {
          setRows((prev) => prev && [...prev, ...snapshot.filter((r) => !prev.some((x) => x.id === r.id))])
        }
        showNotice('復原不了，剛加入的還在', friendlyError(errMsg(e)), '重試', () => {
          setNotice(null)
          void sendRepeatUndo(p)
        })
      } finally {
        setRepeatLock(null)
      }
    },
    [invalidateRepeat, showNotice, setRepeatLock],
  )

  const undoRepeat = useCallback(() => {
    const p = pendingRepeat.current
    if (!p) return
    settleRepeat()
    setJustAddedIds(new Set())
    void sendRepeatUndo(p)
  }, [settleRepeat, sendRepeatUndo])

  /* 被刪掉那一列連同它的刪除鈕一起離開 DOM，焦點會掉回 body，鍵盤使用者等於原地迷路、
     而且要在 5 秒內盲摸 Tab 才找得到「復原」。只在焦點真的掉了（activeElement 是 body）
     才把它接到復原鈕上——觸控刪除不會有 focus-visible 外框，看不出差別。
     **一定要等退場動畫跑完才判斷**：刪除是樂觀移除＋AnimatePresence，undoOpen 轉 true 的
     那一刻被刪那列還在 DOM 上、刪除鈕仍持有焦點，當場檢查 activeElement 永遠不是 body，
     這個轉移就等於沒寫（第一版正是這樣寫的，verifier 逐時刻取樣抓到：+80ms 還在按鈕上、
     +200ms 才掉到 body，而 effect 早就跑完了）。
     **也不能只等固定的時間**：退場從下一次重畫才開始算，機器一忙列就晚幾十毫秒才離開（v2.197 實測 310ms），
     只看一次會剛好看早了。焦點還在原本那顆鈕上就再等一下，移到別處去就不搶。 */
  useEffect(() => {
    if (!undoOpen) return
    const from = document.activeElement
    let t: number
    const check = () => {
      const at = document.activeElement
      if (at === document.body) undoBtnRef.current?.focus()
      else if (at === from) t = window.setTimeout(check, 60)
    }
    t = window.setTimeout(check, DUR.mid + 40)
    return () => window.clearTimeout(t)
  }, [undoOpen, undoOf])
  /* 復原條收掉時焦點還在它身上（按了復原、或 5 秒到了）：還給動到的那一餐，不然又掉回 body。
     月曆開著時餐點區是 inert、接不了焦點，改還給日期標題。 */
  const undoMeal = undoOf?.meal
  useEffect(() => {
    if (undoOpen || !undoMeal || document.activeElement !== undoBtnRef.current) return
    const row = document.querySelector<HTMLElement>(`[data-screen="today"] .meal[data-meal="${undoMeal}"] .meal-main`)
    const to = row && !row.closest('[inert]') ? row : document.querySelector<HTMLElement>('[data-screen="today"] .datectl-title')
    to?.focus({ preventScroll: true })
  }, [undoOpen, undoMeal])

  /* 待刪還沒送出就離開頁面／切到背景的話，先把它結清。iOS Safari 不保證跑 beforeunload，
     pagehide 與 visibilitychange 是它比較認的兩個。
     ponytail: 這裡送的是普通 fetch（經 supabase-js），關分頁時可能被中止，那筆就沒刪成
     ——下次開 app 它會再出現。**這是刻意選的失敗方向**：反過來做（先真的 DELETE、
     復原時反向 INSERT）在復原失敗時會直接損失資料，而這邊最壞只是「刪了又回來」，
     使用者再刪一次就好。要根治得繞過 supabase-js 自己組帶 keepalive 的請求（要自帶
     auth header，sendBeacon 設不了 header），為這個機率不高的邊界情況不值得。 */
  useEffect(() => {
    const flush = () => {
      if (pendingDelete.current) void commitDelete()
      settleRepeat()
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
  }, [commitDelete, settleRepeat])

  useViewportInsets()

  const flashAdded = useCallback((ids: number[]) => {
    setJustAddedIds(new Set(ids))
    setLastAddedIds(new Set(ids))
    if (flashTimer.current !== undefined) window.clearTimeout(flashTimer.current)
    flashTimer.current = window.setTimeout(() => setJustAddedIds(new Set()), 1300)
  }, [])

  /* 寫入失敗（記一筆／新增食物／設定編輯／記體重）刻意不接在這裡吞掉——
   * 讓錯誤 reject 到呼叫的 screen 自己接住，就地顯示「存不進去：」＋不清空已選＋
   * 按鈕變重試（跟上面 deleteIntake 的全域 Notice 不同）。 */
  /* 重撈某一天但不進載入態。不可共用 loadDay：它無條件 setRows(null)，今日頁會閃載入中，途中切到別天還會卡住
     （那支在 await 之後發現日期不符就 return，沒人把 rows 放回來）。
     失敗要把快取刪掉：否則切回來會看到寫入前的 rows 和還在的建議卡，再按一次就重複寫入。 */
  const refreshDay = useCallback(
    async (date: string, afterWrite = false) => {
      try {
        const r = await listIntakeFresh(date, afterWrite)
        cacheRef.current.set(date, r)
        if (date === currentDateRef.current) setRows(filterPendingRow(r, date, pendingDelete.current, undoingIdsRef.current))
      } catch (e) {
        cacheRef.current.delete(date)
        if (date === currentDateRef.current) {
          showNotice('讀不到這天的紀錄', friendlyError(errMsg(e)), '重試', () => void loadDay(date))
        }
      }
    },
    [showNotice, loadDay, listIntakeFresh],
  )
  /* 食品庫改店名、併店、換店家之後（段 3a）：食物、店家、紀錄的店家都變了——食品庫、店家重撈，別天的快取作廢、這天重撈，
     今日頁建議用的回看紀錄一起重撈（同刪食物）。 */
  const handleStoresChanged = useCallback(async () => {
    const [f] = await Promise.all([listFoods(), refreshStores()])
    setFoods(f)
    cacheRef.current.clear()
    await refreshDay(currentDateRef.current)
    resetRepeatHistory()
    setRecentGen((n) => n + 1)
  }, [setFoods, refreshStores, refreshDay, resetRepeatHistory])

  /* 今日頁一鍵加入。date 是點擊當下定的（途中可能切日）。進行中與失敗都記在 App，Today 只管畫：
     鎖著時直接忽略，不回傳別餐的結果、也不顯示錯誤（鈕本來就是鎖住的樣子）。 */
  const handleCreateIntake = useCallback(
    async (newRows: NewIntake[]) => {
      // 先結清待刪：底下的重撈會整包換掉 rows，undo 的快照就過期了
      if (pendingDelete.current) await commitDelete()
      settleRepeat()
      const created = await apiCreateIntake(newRows)
      // 要排在重撈之前：它的 GET 是寫入後才發的，不算舊資料
      bumpDayGen(currentDate)
      invalidateRepeat(currentDate)
      setSheetOpen(false)
      /* v2.141：「剛加入」要在新的列掛上**之前**就標好，品項落下、圖示彈一下、小計滾上去才有機會跑；
         而且不走 loadDay——它先 setRows(null)，四餐整個換成骨架再重掛，三個動畫都不會發生（review 抓到） */
      flashAdded(created.map((r) => r.id))
      await refreshDay(currentDate, true)
    },
    [refreshDay, commitDelete, settleRepeat, invalidateRepeat, flashAdded, bumpDayGen, currentDate],
  )

  const handleAddRepeat = useCallback(
    async (date: string, s: RepeatSuggestion) => {
      if (repeatLockRef.current !== null) return
      /* 那一組有還沒挑料的滷味（底改成 0 卡以前記的舊滷味）：不直接寫（會照舊快照寫進去、沒有料），
         開記一筆、整組放進已加、那一列打開料格，要挑了才能記下（spec「挑料」：加進這一餐時那列沒有料、直接打開料格） */
      if (s.items.some((i) => { const f = modFoodMap.get(i.food_id); return !!f && needsPick(f, i.mods) })) {
        setSheetMeal(s.meal)
        setSheetDecide(false)
        setSheetPreload(s.items.map((i) => ({ foodId: i.food_id, qty: i.qty, mods: i.mods, name: i.name, vendor: i.intakeVendor })))
        setSheetOpen(true)
        return
      }
      const key = `${date}|${s.meal}`
      setRepeatLock(key)
      setRepeatErr(null)
      try {
        // 待刪送不掉，那筆會放回去：這時再 POST，同餐就是雙份。錯誤由 commitDelete 的 Notice 呈現
        if (!(await commitDelete())) return
        settleRepeat()
        const created = await apiCreateIntake(repeatToIntake(s, date))
        bumpDayGen(date)
        const postedAt = Date.now()
        const ids = created.map((r) => r.id)
        invalidateRepeat(date)
        // 先標「剛加入」再重撈：列掛上的那一刻就要知道它是剛加入的（v2.141 落下動畫）
        flashAdded(ids)
        await refreshDay(date, true)
        // await 期間可能刪了別筆（提示條是那筆的，不能搶）或切走分頁（提示條定位是照今日頁算的）
        if (pendingDelete.current || tabRef.current !== 'today') return
        pendingRepeat.current = { ids, date }
        setUndoOf({ text: `已加入 ${ids.length} 筆`, meal: s.meal })
        setUndoOpen(true)
        window.clearTimeout(undoTimer.current)
        undoTimer.current = window.setTimeout(settleRepeat, Math.max(UNDO_MS - (Date.now() - postedAt), REPEAT_UNDO_MIN_MS))
      } catch (e) {
        setRepeatErr({ key, msg: friendlyError(errMsg(e)) })
      } finally {
        setRepeatLock(null)
      }
    },
    [commitDelete, settleRepeat, invalidateRepeat, refreshDay, flashAdded, setRepeatLock, bumpDayGen, modFoodMap],
  )

  /* 單筆 intake 的就地編輯（份量、餐別）共用這一條：先送出再更新畫面，跟
   * handleCreateIntake/handleCreateFood 同一套慣例——失敗 reject 給呼叫端就地顯示
   * 「存不進去：」，不走樂觀更新＋回滾。kcal/protein/fat/carb 是單份快照，兩種編輯
   * 都不必重算，只需要 rows 與快取裡對應的那一欄跟著換。
   *
   * 寫入前先確認這個 id 還在「現在畫面看得到的那天」，擋下時靜靜跳過、不當錯誤處理。
   * 這道守門是 v2.14 為長按 sheet 加的：那個 sheet 掛在畫面根節點下，底下那一列卸載了
   * 它照樣開著，於是「送出當下這筆早就不是畫面上那一筆」有真實的觸發路徑（fresh-context
   * verifier 當時連兩輪抓到同一病灶的兩個入口）。
   *
   * **v2.20 之後它降級成深度防禦**：就地編輯區是 .item-row 的子節點，那一列卸載它必然
   * 一起走，UI 上已經構造不出那個狀態（改寫 e2e 時實測到——舊的重現手法現在會停在
   * 「找不到 stepper」）。留著的理由是下一個編輯入口未必還有這個結構，而它的成本是一行。
   * **寫成共用的 patchIntakeRow 而不是複製到每個 mutation**：v2.14 時它只服務改份量，
   * 當時就在 session-state 記下「新增其他就地編輯入口要記得補同樣的檢查」——這輪加改餐別
   * 就是那個新入口，與其再抄一次不如讓它們共用同一道門。 */
  const patchIntakeRow = useCallback(
    async (id: number, patch: Partial<IntakeRow>, send: () => Promise<void>) => {
      if (!rows?.some((r) => r.id === id)) return
      await send()
      bumpDayGen(currentDate)
      const apply = (list: IntakeRow[]) => list.map((r) => (r.id === id ? { ...r, ...patch } : r))
      setRows((prev) => (prev ? apply(prev) : prev))
      const cached = cacheRef.current.get(currentDate)
      if (cached) cacheRef.current.set(currentDate, apply(cached))
      invalidateRepeat(currentDate)
    },
    [currentDate, rows, invalidateRepeat, bumpDayGen],
  )
  const handleUpdateIntakeQty = useCallback(
    (id: number, qty: number) => patchIntakeRow(id, { qty }, () => apiUpdateIntakeQty(id, qty)),
    [patchIntakeRow],
  )
  const handleUpdateIntakeMeal = useCallback(
    (id: number, meal: MealKey) => patchIntakeRow(id, { meal }, () => apiUpdateIntakeMeal(id, meal)),
    [patchIntakeRow],
  )
  /* 營養值、份量微調的就地調整（去皮、少醬）。patch 直接就是要寫進那一列的形狀，
   * 所以本地套用與送出用同一個物件——不像 qty/meal 需要各自組。 */
  const handleUpdateIntakeDetail = useCallback(
    (id: number, patch: IntakeDetailPatch) => patchIntakeRow(id, patch, () => apiUpdateIntakeDetail(id, patch)),
    [patchIntakeRow],
  )

  /* 每日目標改了就存：成功就用送出的值更新目標，不重撈。重撈會多四支 GET，任一支失敗整頁換成 Notice、
     打到一半的欄位不見；排隊的存檔落地時人可能已經換了日期，load 會用舊日期蓋掉畫面。 */
  const handleSaveProfile = useCallback(
    async (patch: Partial<ProfileRow>) => {
      const before = profileRef.current
      if (!before) throw new Error('身體參數還沒載入')
      setProfileSaving((n) => n + 1)
      try {
        await apiUpdateProfile(before.user_id, patch)
      } finally {
        setProfileSaving((n) => n - 1)
      }
      const cur = profileRef.current
      if (!cur) return // 回來時已經登出
      const next = { ...cur, ...patch }
      profileRef.current = next
      setProfile(next)
      // 本週的體重不因改 profile 而變（快照欄是週檢查自己寫的，寫的就是 basis 那一份）
      const b = basisRef.current
      if (!b) return
      if (!Number.isFinite(computeTargets(next, b.weightKg, b.bodyFatPct, b.monday).kcal)) showNotice('目標熱量算不出來', '身體參數有缺漏或格式不對，算出來的目標不是有效數字。', '重新載入', () => void load(currentDateRef.current))
    },
    [load, showNotice],
  )

  /* 改完立刻離開每日目標頁，存檔才失敗：頁面已經不在，沒有地方顯示，不說就是靜默遺失。
     用浮在底部的提示條，不用 Notice：Notice 換掉整頁，人已經在別處打到一半的欄位會不見。 */
  const handleSaveLost = useCallback((message: string) => setGoalSaveLost(message), [])

  const handleSaveWeight = useCallback(
    async (w: Omit<NewWeight, 'user_id'>) => {
      if (!profile) throw new Error('身體參數還沒載入')
      await apiUpsertWeight({ ...w, user_id: profile.user_id })
      await load(currentDate) // 最新一筆可能換了（設定頁顯示用）；本週的目標照快照，不跟著變
      setWeightSaves((n) => n + 1) // 補登舊日期不會改變「最新一筆」，體重清單要另外重抓
    },
    [profile, load, currentDate],
  )

  /* 週檢查（spec「上游重做」第 2、5、6、8 條）：本週第一次開 App、體重清單與本週窗口的回推都到了才跑。
     不論調不調都寫快照（plan_week、plan_weight_kg、plan_body_fat_pct），要調再加維持熱量那幾欄，一包送出。
     同一個週一只送一次；失敗不打擾（不是使用者按的，錯誤沒地方說），plan_week 沒寫進去，下次開 App 會再跑一次。
     別的 profile 寫入（使用者按還原、改速度）還在飛時先不算：等它落地、profile 換成新的再用新的算。 */
  useEffect(() => {
    if (!profile || profileSaving > 0 || estimate.state !== 'done' || estimate.refreshing || estimate.monday !== monday) return
    if (weekCheckedRef.current === monday || !needsWeeklyCheck(profile.plan_week, monday)) return
    const snap = weekSnapshot(estimate.weights, monday)
    if (snap === null) return
    weekCheckedRef.current = monday
    // 冷啟動的現用值與往下調的底：用本週的快照算公式（自己填目標時也照算，週檢查照跑、只是不調）
    const bmr = formulaBmr(profile, snap.weightKg, snap.bodyFatPct, monday)
    const check = weeklyCheck({
      measuredTdee: profile.measured_tdee,
      catchingUp: profile.tdee_catching_up === true,
      formulaTdee: bmr * num(profile.activity_factor),
      bmr,
      useCustomTargets: profile.use_custom_targets,
      result: estimate.result,
    })
    handleSaveProfile({ ...snapshotPatch(snap, monday), ...weeklyCheckPatch(check, monday) }).catch(() => undefined)
  }, [profile, profileSaving, estimate, monday, handleSaveProfile])

  const handleSignOut = useCallback(() => {
    userSignOutRef.current = true
    // 失敗（例如離線時伺服器端登出打不到）就把旗標放掉，免得之後一次真的被動掉線被當成主動
    apiSignOut().catch(() => {
      userSignOutRef.current = false
    })
  }, [])

  /* 開機：問一次目前 session，並訂閱後續變化（token 自動 refresh、登出、跨分頁同步
   * 都由 supabase-js 處理，這裡只反應結果）。
   *
   * 離線開機（AC 2）：本機若已有一份欄位齊全的 session，getSession 超過 FAST_BOOT_MS 還沒回
   * （或明確回報後端連不上），就先拿本機那份進外殼，不再等 refresh。getSession 仍在背景跑：
   * 成功就換成新的 session，確定登入已失效就由 SIGNED_OUT／null 把人帶去登入頁。
   * 本機沒有 session 時完全照舊（含 OAuth 回跳那段會真的打網路的路徑）。 */
  useEffect(() => {
    let cancelled = false
    let decided = false // getSession 或本機快速路徑已經替 session 定案
    const slowTimer = setTimeout(() => {
      if (!cancelled) setBootStatus((s) => (s === 'loading' ? 'slow' : s))
    }, BOOT_SLOW_MS)
    let raw: string | null = null
    try {
      raw = localStorage.getItem(AUTH_STORAGE_KEY)
    } catch {
      // Safari 封鎖全部網站資料時存取 localStorage 會丟 SecurityError：當作沒有，交給 getSession 判斷
    }
    const local = parseStoredSession(raw)
    const enterWithLocal = () => {
      if (cancelled || decided || !local) return
      decided = true
      clearTimeout(slowTimer) // 已經進外殼了，開機畫面的慢態不會再出現
      bootedFromLocalRef.current = true
      setSession(local)
    }
    const fastTimer = local ? setTimeout(enterWithLocal, FAST_BOOT_MS) : undefined
    void getSession()
      .then((s) => {
        if (cancelled) return
        decided = true
        setSession(s)
      })
      .catch((e: unknown) => {
        if (cancelled) return
        if (e instanceof BackendUnreachableError) {
          if (local) {
            enterWithLocal()
            return
          }
          // session 維持 undefined：連不上後端不等於沒登入，丟去登入頁只會多一個假問題。
          // 網路回來時 supabase-js 的 auto-refresh 會發 TOKEN_REFRESHED，下面那支訂閱自己接手。
          setBootStatus('unreachable')
          return
        }
        setSession(null)
        setLoginError(errMsg(e))
      })
      .finally(() => {
        clearTimeout(slowTimer)
        clearTimeout(fastTimer)
      })

    const { data: sub } = onAuthStateChange((event, s) => {
      if (event === 'SIGNED_OUT') {
        const byUser = userSignOutRef.current
        userSignOutRef.current = false
        bootedFromLocalRef.current = false
        offlinePendingRef.current = false
        setSession(null)
        // 「登入已過期」是給被動掉線的人看的；自己按的登出不該被告知過期
        setLoginError(byUser ? null : '登入已過期，請重新登入')
        // 清掉上一個帳號的殘留狀態，避免下次登入短暫看到舊資料
        setProfile(null)
        setWeight(null)
        setRows(null)
        setFoods(null)
        setNotice(null)
        setGateExit(null)
        setSheetOpen(false)
        setTab('today')
        resetMonthMarks()
        resetRepeatHistory()
        resetCategories()
        settleRepeat()
        setRepeatLock(null)
        setRepeatErr(null)
        setGoalSaveLost(null)
        weekCheckedRef.current = null
        undoingIdsRef.current.clear()
        cacheRef.current.clear() // 換帳號後別讓上一個帳號的快取資料在切日期時冒出來
        prefetchingRef.current.clear()
      } else if (s) {
        setSession(s)
        // 靠本機 session 進來、提示還亮著：refresh 終於成功，重新撈一次接手。
        // 請求還在飛時不當場重撈（會重複），只記下旗標，等它們結束再補撈（見 load 的 finally）。
        if (event === 'TOKEN_REFRESHED' && bootedFromLocalRef.current) {
          if (offlinePendingRef.current) refetchAfterPendingRef.current = true
          else void loadRef.current(currentDateRef.current)
        }
      }
    })
    return () => {
      cancelled = true
      clearTimeout(slowTimer)
      clearTimeout(fastTimer)
      sub.subscription.unsubscribe()
    }
  }, [setFoods, resetMonthMarks, resetRepeatHistory, resetCategories, settleRepeat, setRepeatLock])

  /* 網路回來（AC 4）。online 事件只當「值得再試一次」的提示，不拿來判斷有沒有網路
   * （伺服器死了它仍回「線上」，見 spec.md 探針 2）。兩種情形：
   * - 離線提示亮著（靠本機 session 進來、refresh 還沒成功）：重新載入頁面。不叫 supabase-js 再試一次——
   *   它對同一顆 refresh token 的失敗有 60 秒冷卻，reload 才清得掉。
   * - 一般的「讀不到你的資料」亮著（token 有效、只是資料請求失敗）：沒有冷卻問題，原地重撈。 */
  useEffect(() => {
    const onOnline = () => {
      if (bootedFromLocalRef.current) location.reload()
      else if (loadFailedRef.current) void loadRef.current(currentDateRef.current)
    }
    window.addEventListener('online', onOnline)
    return () => window.removeEventListener('online', onOnline)
  }, [])

  /* 登入成功後載入一次資料。用 ref 而非把 session 物件放進依賴陣列，
   * 避免 token 自動 refresh（session 物件參照會變）誤觸重新載入。 */
  const loadedForSession = useRef(false)
  useEffect(() => {
    if (session && !loadedForSession.current) {
      loadedForSession.current = true
      void load(currentDate)
    } else if (!session) {
      loadedForSession.current = false
    }
  }, [session, load, currentDate])

  if (session === undefined) {
    return <BootScreen bootStatus={bootStatus} />
  }

  if (!session) return <Login error={loginError} />

  const ready = profile !== null && targets !== null && basis !== null && weight !== null && foods !== null
  const gateKind = notice !== null ? 'notice' : !ready ? 'loading' : null
  if (gateKind !== gatePrev.kind || tab !== gatePrev.tab) {
    /* 只在今日頁、而且沒換分頁的那一次播：換分頁本身就是換畫面（錯誤畫面還在時切到設定頁不算「資料到了」）；
       設定頁頂端是 96px 矮橫幅、下面是紙，天空接不起來，淡出會是一片天空色蓋在字上 */
    if (gatePrev.kind !== null && gateKind === null && tab === gatePrev.tab && tab === 'today') setGateExit(gatePrev.kind)
    setGatePrev({ kind: gateKind, tab })
  }
  // 飲食分頁的底部列浮在捲動區上面（實底，v2.197）：錯誤畫面的插圖鋪到最底，底部列疊在它上面
  const barShown = !settingsSubView
  const floatingBar = barShown && tab === 'today'

  return (
    <div className="screen" id="view-app">
      {/* Safari 26 從這條取狀態列的顏色（見 app.css .edge-top）；要是真的元素，::before 不會被取樣 */}
      <div className="edge-top" aria-hidden="true" />
      <main className={`main${floatingBar ? ' has-floating-bar' : ''}`}>
        {notice ? (
          /* 整頁錯誤與開機、登入同一幅畫（v2.135）；.notice 是給 e2e 與其他地方認「整頁換成錯誤」的 */
          <Gate motion="still" shifted className="notice">
            <div className="gate-foot" role="alert">
              <div className="gate-msg">
                <p className="headline">{notice.headline}</p>
                {notice.detail && <p>{notice.detail}</p>}
              </div>
              <button className="action-btn" type="button" onClick={notice.onAction}>
                {notice.actionLabel}
              </button>
            </div>
          </Gate>
        ) : !ready ? (
          /* 開機之後、資料還沒到：接著開機畫面的同一幅畫，石頭繼續輪流亮 */
          <Gate motion="loading">
            <p className="sr-only gate-status" role="status">載入中…</p>
          </Gate>
        ) : tab === 'today' ? (
          <Today
            dayData={{ date: currentDate, rows: shownRows }}
            targets={targets}
            currentDate={currentDate}
            markedDates={markedDates}
            onGoToDate={goToDate}
            onViewMonth={loadMonthMarks}
            sheetOpen={sheetOpen}
            onOpenSheet={openSheet}
            onDeleteIntake={handleDeleteIntake}
            justAddedIds={justAddedIds}
            lastAddedIds={lastAddedIds}
            onUpdateIntakeQty={handleUpdateIntakeQty}
            onUpdateIntakeMeal={handleUpdateIntakeMeal}
            onUpdateIntakeDetail={handleUpdateIntakeDetail}
            foodById={(id) => modFoodMap.get(id)}
            modNames={modNames}
            repeatByMeal={repeatByMeal}
            repeatBusyKey={repeatBusyKey}
            repeatErr={repeatErr}
            onAddRepeat={handleAddRepeat}
            week={week}
            weekBmr={weekBmr}
            onWeekRetry={retryWeek}
            skipsOf={skipsOf}
            onSetSkip={setSkip}
          />
        ) : (
          <Settings
            profile={profile}
            targets={targets}
            latestWeight={weight}
            basis={basis}
            estimate={estimate}
            foods={foods}
            onSaveProfile={handleSaveProfile}
            onSaveLost={handleSaveLost}
            onSaveWeight={handleSaveWeight}
            onCreateFood={handleCreateFoodAndClassify}
            onUpdateFood={handleUpdateFood}
            onSetFoodCategory={handleSetCategory}
            onDeleteFood={deleteFoodAndRefresh}
            onStoresChanged={handleStoresChanged}
            modLib={modLib}
            modEdits={modEdits}
            onSignOut={handleSignOut}
            onSubViewChange={setSettingsSubView}
          />
        )}
        {/* 刪除的可復原提示。role=status＋aria-live=polite：讀屏會播報，但不搶焦點——
            它是可忽略的提示，不是必須回應的對話框。時間到自己消失，不擋任何操作。
            放在 main 內用絕對定位浮在捲動區底部：走版面流的話它一出現就把餐點擠短
            62px、消失再彈回來，每次刪除都抖一下（verifier 實測）。v2.3：置中浮在底部列
            上方，不進底部列——它是 5 秒就消失的暫時物件，進常駐列會讓那一列的構成
            每次刪除都改變。 */}
        <AnimatePresence>
          {undoOpen && (
            <motion.div
              className="undo-bar"
              role="status"
              aria-live="polite"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 8 }}
              transition={prefersReducedMotion() ? { duration: 0 } : { duration: sec(DUR.mid), ease: EASE }}
            >
              <button
                type="button"
                ref={undoBtnRef}
                onClick={() => (pendingRepeat.current ? undoRepeat() : undoDelete())}
              >
                <span className="undo-what">{undoOf?.text}</span>
                <b>復原</b>
              </button>
            </motion.div>
          )}
        </AnimatePresence>
        {/* 每日目標沒存到：借復原條的位置與樣子，不換掉頁面。不會自己消失（是失敗，要看到）；
            復原條開著時先讓位，兩條疊在同一處會互相蓋住。 */}
        <AnimatePresence>
          {goalSaveLost !== null && !undoOpen && (
            <motion.div
              className="undo-bar"
              role="alert"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 8 }}
              transition={prefersReducedMotion() ? { duration: 0 } : { duration: sec(DUR.mid), ease: EASE }}
            >
              <button
                type="button"
                aria-label={`每日目標沒有存到：${goalSaveLost}。目標還是原本的。知道了`}
                onClick={() => setGoalSaveLost(null)}
              >
                每日目標沒有存到・知道了
              </button>
            </motion.div>
          )}
        </AnimatePresence>
        {/* 從畫換成內容的那一次：畫疊在今日頁上（浮起的底部列仍在它上面）播「鏡頭往上抬」——地面掉出畫面、只剩天空再淡掉（v2.136）。
            不擋點擊、讀屏看不到 */}
        {gateExit && <Gate motion="exit" shifted={gateExit === 'notice'} onDone={() => setGateExit(null)} />}
      </main>

      {/* 底部列：分頁靠左、「吃什麼」與主 CTA 靠右，實底、上緣虛線（v2.197，樣張 today-sticker.html）。
          右邊兩顆只在今日頁渲染，設定頁右端留空——同一條、同一個高度，切換時不會跳。 */}
      {/* 底部列本身是純版面容器（div），<nav> 只包分頁——CTA 是「開記一筆表單」的動作，
          不是導覽項；把它放進 aria-label="主要導覽" 的 landmark 裡，讀屏使用者跳到導覽時
          會撿到一個不切換頁面的東西（review 抓到的語意錯置）。 */}
      {barShown && (
      <div className={`bottom-bar${floatingBar ? ' is-floating' : ''}`}>
        <TabBar tab={tab} onChange={setTab} />
        {/* !notice 不可少：ready 只看 profile/targets/weight/foods，初次載入成功之後才發生的失敗
            （loadDay 掛掉、刪除送不出去）不會讓 ready 轉 false。CTA 搬出 Today 之前是跟著
            Today 一起被錯誤畫面換掉的，搬到底部列之後就沒人管它了——會在「讀不到這天的
            紀錄」的畫面上留一顆綠色加號，按下去用過期的 rows 開表單（review 抓到）。 */}
        {tab === 'today' && ready && !notice && (
          <div className="dock">
            {plannable && (
              <DecideAsk
                logged={loggedMeals}
                tomorrow={currentDate !== localDate()}
                dinnerBest={repeatByMeal.dinner?.source === 'best'}
                locked={repeatBusyKey !== null}
                onOpen={openDecide}
              />
            )}
            <button className="cta" type="button" onClick={() => openSheet(defaultMeal())}>
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d="M12 5v14M5 12h14" />
              </svg>
              記一筆
            </button>
          </div>
        )}
      </div>
      )}


      {ready && (
        <LogSheet
          open={sheetOpen}
          meal={sheetMeal}
          decide={sheetDecide}
          preload={sheetPreload}
          foods={foods}
          dayData={{ date: currentDate, rows }}
          targets={targets}
          macroRatios={macroRatios}
          weightKg={weightKg}
          onClose={closeSheet}
          onCreateIntake={handleCreateIntake}
          onCreateFood={handleCreateFoodAndClassify}
          onCreateEstimateFood={handleCreateFoodAndClassify}
          onUpdateFood={handleUpdateFood}
          onSetCategory={handleSetCategory}
          modLib={modLib}
          modEdits={modEdits}
        />
      )}
    </div>
  )
}

/**
 * 今日頁底部「吃什麼」（今天與明天都有；看過去的日子不出）：預選哪一餐、鈕上寫不寫餐名在 lib/meals 的 askMeal。
 * 時段要跟著時間走：每分鐘、切回 App 時重算（自己一個元件，不讓整個 App 每分鐘重畫）。
 * 一鍵加入送出中鎖住（review L3：開出來的記一筆還沒有那一餐，挑同一組會寫兩次）。
 */
function DecideAsk({ logged, tomorrow, dinnerBest, locked, onOpen }: {
  logged: ReadonlySet<MealKey>
  tomorrow: boolean
  /** 今天晚餐那一列有「最剛好」的建議 */
  dinnerBest: boolean
  locked: boolean
  onOpen: (meal: MealKey) => void
}) {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const tick = () => setNow(new Date())
    const id = setInterval(tick, 60_000)
    const onVis = () => {
      if (document.visibilityState === 'visible') tick()
    }
    document.addEventListener('visibilitychange', onVis)
    return () => {
      clearInterval(id)
      document.removeEventListener('visibilitychange', onVis)
    }
  }, [])
  const ask = askMeal(logged, { tomorrow, dinnerBest }, now)
  return (
    <button
      className="dm-ask"
      type="button"
      aria-disabled={locked || undefined}
      onClick={locked ? undefined : () => onOpen(ask.meal)}
    >
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M9 18h6M10 21h4M12 3a6 6 0 0 0-3.5 10.9c.6.5 1 1.2 1 2.1h5c0-.9.4-1.6 1-2.1A6 6 0 0 0 12 3z" />
      </svg>
      {ask.named ? `${mealLabel(ask.meal)}吃什麼` : '吃什麼'}
    </button>
  )
}
