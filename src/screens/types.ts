/* 三個畫面（Today／LogSheet／Settings）的 props 契約。
   原則：資料讀取與 mutation 全部下沉到 App.tsx（呼叫 src/lib/api.ts），
   screens 純呈現＋互動——改資料流只動這個檔案與 App.tsx，screens 本身不必跟著改。

   本檔只定義「跨畫面共用」的形狀；畫面自己內部才需要的本地 UI state
   （例如 LogSheet 的搜尋字、已選清單、qty 輸入草稿）不在這裡，那是各 screen 自己的事。 */

import type { Food, IntakeDetailPatch, IntakeRow, NewFood, NewIntake, NewWeight, ProfileRow, Weight } from '@/lib/api'
import type { FoodCategory } from '@/lib/categories'
import type { Targets } from '@/lib/formulas'
import type { WeekBasis } from '@/lib/weightTrend'
import type { MonthKey } from '@/lib/dates'
import type { MealKey } from '@/lib/meals'
import type { ModEdits, ModLib } from '@/lib/customMods'
import type { CustomCtx } from '@/lib/portionMods'
import type { MacroRatio } from '@/lib/estimate'
import type { RepeatByMeal, RepeatSuggestion } from '@/lib/mealSuggest'
import type { MaintenanceEstimate } from '@/useMaintenanceEstimate'
import type { WeekData } from '@/useWeekData'
import type { MainMeal } from '@/lib/weekBudget'

/**
 * 目前檢視日期的 intake 快照。
 * rows 為 null＝「還沒讀到」（載入中，畫面該顯示「載入中…」而不是空清單或 0）；
 * []＝「讀到了，但這天什麼都沒記」。這個三態區分是 DESIGN.md「載入態」那條規則的核心，
 * 不能用 rows.length === 0 去合併判斷。
 */
interface DayData {
  date: string
  rows: IntakeRow[] | null
}

export interface TodayProps {
  dayData: DayData
  targets: Targets
  currentDate: string
  /** 選了某天（週列／月曆）；App 內部已擋看超過明天與非法日期，Today 只管呼叫。 */
  onGoToDate: (iso: string) => void
  /** 有飲食紀錄的日子，給週列／月曆的小點用。只含已載入的月份，沒載到的月份沒有小點。 */
  markedDates: ReadonlySet<string>
  /** 日期元件目前需要哪個月的小點資料（週列涵蓋的月份、月曆翻到的月份）。 */
  onViewMonth: (key: MonthKey) => void
  /** 開記一筆 sheet 並預選該餐別；底部 CTA 在 App 層，由 App 帶 lib/meals 的 defaultMeal()。 */
  onOpenSheet: (meal: MealKey) => void
  /** 刪除單筆 intake；App 先樂觀移除並開復原提示，送出失敗才還原那一列、轉成全域 Notice 畫面。 */
  onDeleteIntake: (id: number) => void
  /** 剛加入成功的 intake id，用來做「短暫高亮後淡出」；App 會在約 1.3s 後自動清空這個集合。 */
  justAddedIds: ReadonlySet<number>
  /** 最後一次加入的那幾筆（記完一餐的提示用；不會被閃爍計時清掉，網路慢、重撈晚到也接得上）。 */
  lastAddedIds: ReadonlySet<number>
  /** 改單筆份量（點按品項展開的就地編輯區用）。失敗 rejects，Today 自己接住顯示「存不進去：」，
   *  跟 LogSheet 的 onCreateIntake／onCreateFood 是同一套失敗處理慣例。 */
  onUpdateIntakeQty: (id: number, qty: number) => Promise<void>
  /** 改單筆餐別，同一個編輯區的第二排。失敗處理同 onUpdateIntakeQty。 */
  onUpdateIntakeMeal: (id: number, meal: MealKey) => Promise<void>
  /** 改這一筆自己的品名／營養值（去皮、少醬那種當天調整），不動食品庫。
   *  一次一欄，失敗處理同 onUpdateIntakeQty。 */
  onUpdateIntakeDetail: (id: number, patch: IntakeDetailPatch) => Promise<void>
  /** 食品庫裡的那一筆（份量微調重算的基準）；不指食物的紀錄、食物已刪的查不到。custom＝它按得到的自己加的選項（App 用 withCustomMods 接上）。 */
  foodById: (id: number) => (Food & { custom?: CustomCtx | null }) | undefined
  /** 自己加的選項的名字（不指食物的紀錄寫後綴用：食物刪了，代碼照樣解得出「（大）」）；表讀不到是 null。 */
  modNames: CustomCtx | null
  /** 這一天各餐的建議（該餐已有紀錄就沒有那一格）。沒資料或查詢失敗就是空物件。 */
  repeatByMeal: RepeatByMeal
  /** 進行中的一鍵操作：加入是「日期|餐別」，復原是別的值；非 null 時所有建議都不能按。 */
  repeatBusyKey: string | null
  /** 一鍵加入的失敗，key 同上。存在 App：切分頁、切日再回來都要還在。 */
  repeatErr: { key: string; msg: string } | null
  /** 一鍵加入建議的全部品項。進行中與失敗都由 App 記著，從上面兩個 prop 下發；復原提示也是 App 開。 */
  onAddRepeat: (date: string, s: RepeatSuggestion) => void
  /** 晚餐建議（吃什麼排序的第一名，v2.173）的燈泡：打開記一筆、直接在這一餐的吃什麼（v2.187）。 */
  onDecide: (meal: MealKey) => void
  /** 「這週」卡的資料（正在看的那天所在的週；spec「熱量看這一週」）。 */
  week: WeekData
  /** 打平的下限：公式 BMR（自訂目標時也照公式算），用本週的快照。 */
  weekBmr: number
  /** 這週讀不到時的重試。 */
  onWeekRetry: () => void
  /** 某天按過「沒吃」的餐（只有早、午、晚餐）。 */
  skipsOf: (date: string) => ReadonlySet<MainMeal>
  /** 按「沒吃」或取消；失敗 rejects，Today 在那一餐底下顯示「存不進去：」。 */
  onSetSkip: (date: string, meal: MainMeal, on: boolean) => Promise<void>
}

/** 打開記一筆時先放進已加的一樣（照來源那筆的品名、店家、份數、微調）。 */
export interface SheetPreload {
  foodId: number
  qty: number
  mods: readonly string[]
  name: string | null
  vendor: string | null
}

export interface LogSheetProps {
  open: boolean
  /** 目前選中的餐別 chip；null 代表尚未決定（理論上 open=false 時才會是 null）。 */
  meal: MealKey | null
  /** 打開時直接在吃什麼（今日頁底部「吃什麼」、晚餐建議的燈泡，v2.187）；false＝記一筆主畫面。 */
  decide: boolean
  /** 打開時先放進「已加」的（今日頁一鍵加入的那一組裡有還沒挑料的滷味：不直接寫，開記一筆讓那一列挑料，spec「挑料」）；null＝空的。 */
  preload?: readonly SheetPreload[] | null
  /** 食品庫。App 開機時與 profile／weight 一起撈，`ready` 把它算進去，所以 sheet 掛載時一定有值（理由見 App.tsx 內註記）。 */
  foods: Food[]
  dayData: DayData
  targets: Targets
  /** 每一餐自己的三大營養素比例（近 28 天，餐建議那份回看算的；v2.142）。估一筆的檔位與自己打的熱量用它粗估三大；
   *  那一餐紀錄太少是 null，回看還沒載到時整份是空物件——都退回只估熱量。 */
  macroRatios: Partial<Record<MealKey, MacroRatio | null>>
  /** 本週快照的體重（kg，v2.196 起同每日目標；讀不到快照才是最新一筆）：吃什麼排序的每餐蛋白質目標（0.4～0.55 g/kg）。沒有是 null。 */
  weightKg: number | null
  onClose: () => void
  /**
   * 送出「加入」——rows 已經是組好的完整 NewIntake（含 eaten_on／meal／營養快照)，
   * LogSheet 自己從 foods 查表組出來，App 只管持久化＋重新載入當天＋標記剛加入的 id。
   * 失敗時 rejects，由 LogSheet 自己接住顯示「存不進去：」＋不清空已選＋按鈕變重試
   * （這類寫入失敗不是全域 Notice）。
   */
  onCreateIntake: (rows: NewIntake[]) => Promise<void>
  /** 新增食物到食品庫；成功回傳新列（含 id），LogSheet 自己決定要不要把它選起來。 */
  onCreateFood: (food: NewFood) => Promise<Food>
  /** AI 估好的一列先建成 foods（只記熱量的、半份的不建，段 2 乙），回傳新列給 LogSheet 記下 id 再寫 intake。 */
  onCreateEstimateFood: (food: NewFood) => Promise<Food>
  /** 改食品庫那一筆：加入成功後把學到的叫法加成別名（spec「記一筆重做」系統學兩件事，背景、不出現在畫面上）。 */
  onUpdateFood: (id: number, patch: Partial<NewFood>) => Promise<void>
  /** 吃什麼「其他」那一格改類型（同食品庫那支：寫 category＋category_manual）。失敗 rejects，畫面自己接住。 */
  onSetCategory: (id: number, category: FoodCategory) => Promise<void>
  /** 自己加的選項（段 3b mod_groups／mod_options）：null＝還在讀或讀不到——自訂代碼照 3a 留著不算、不出「＋ 加選項」。 */
  modLib: ModLib | null
  /** 加選項、補料（App 接 api、寫回 modLib）。 */
  modEdits: ModEdits
}

export interface SettingsProps {
  profile: ProfileRow
  targets: Targets
  latestWeight: Weight
  /** 本週算目標用的體重、體脂（週快照，v2.196）：每日目標頁的「現在」、幾月到、每格的每天吃都用它。 */
  basis: WeekBasis
  /** 本週窗口的回推估算與體重清單（App 層開 App 就抓）：每日目標頁的「怎麼算的」讀它。 */
  estimate: MaintenanceEstimate
  /** 食品庫，與 LogSheet 共用同一份 App state——食品庫管理頁直接拿這份，不必自己重撈一次。 */
  foods: Food[]
  /** 儲存身體參數編輯（含自訂目標覆寫）。失敗 rejects，Settings 自己接住顯示錯誤。 */
  onSaveProfile: (patch: Partial<ProfileRow>) => Promise<void>
  /** 每日目標頁已經關了才存檔失敗，由 App 告訴使用者。 */
  onSaveLost: (message: string) => void
  /**
   * 記體重／體脂率（「更新身體數據」入口）。user_id 由 App 補上，
   * 同一天再記是覆蓋，語意交給 lib/api.ts 的 upsertWeight（on_conflict 已處理）。
   */
  onSaveWeight: (weight: Omit<NewWeight, 'user_id'>) => Promise<void>
  /** 新增食物到食品庫（食品庫管理頁的 FAB／範本新增共用，跟 LogSheet 同一支）。 */
  onCreateFood: (food: NewFood) => Promise<Food>
  /** 就地編輯食物的品名／店家／營養值。 */
  onUpdateFood: (id: number, patch: Partial<NewFood>) => Promise<void>
  /** 真的刪掉一筆食物（食品庫頁的 5 秒復原窗過了、或切走 App 時才呼叫），成功後 App 的食品庫拿掉它。 */
  onDeleteFood: (id: number) => Promise<void>
  /** 食品庫手動改類型（標成手動，AI 補判不再覆蓋）。 */
  onSetFoodCategory: (id: number, category: FoodCategory) => Promise<void>
  /** 食品庫改店名、併店、換店家之後（段 3a）：App 重撈食品庫、店家與紀錄。 */
  onStoresChanged: () => Promise<void>
  /** 自己加的選項（同 LogSheetProps.modLib）：卡上「微調」那一段看它。 */
  modLib: ModLib | null
  modEdits: ModEdits
  onSignOut: () => void
  /** 進入／離開次級頁面（每日目標／食品庫管理／體重趨勢）時回報，App 據此隱藏底部
   *  navbar——這幾頁自己有返回鍵，主導覽同時存在會讓使用者以為還在設定頁根層。 */
  onSubViewChange: (isSubView: boolean) => void
}
