/* 資料層：用 supabase-js。
   session 存取／refresh／逾期偵測交給 supabase-js 內建的 autoRefreshToken／persistSession。
   lib 內禁止碰 window／document：組 redirectTo 這種事留給呼叫端（UI／入口層）做，
   這裡只接受組好的字串。 */
import {
  createClient,
  isAuthRetryableFetchError,
  type Session,
  type AuthChangeEvent,
} from '@supabase/supabase-js'
import { SUPABASE_URL, SUPABASE_ANON_KEY } from './config'
import { authStorageKey } from './session'
import type { Profile } from './formulas'
/* 型別匯入不會產生循環：meals.ts 是純常數與純函式，不反向依賴 api.ts。
   收斂成 MealKey 而不是裸 string，讓非法餐別在 TS 邊界就擋掉，不必等 DB 約束
   （precommit review 的 code 與 security 兩個維度各提了一次）。 */
import type { MealKey } from './meals'
import type { LabelReading } from './foodForm'
import type { RepeatSourceRow } from './mealSuggest'
import { normalizeCategory, type FoodCategory } from './categories'
import { fillMods } from './logMeal'
import { parseEstimateResponse, type EstimateItem } from './estimate'
import type { MainMeal } from './weekBudget'
import type { StoreRow } from './storeKind'
import type { ModGroupRow, ModLib, ModOptionRow, NewModGroup, NewModOption } from './customMods'
import type { CustomCtx } from './portionMods'

/* 明確傳 storageKey：離線開機要自己讀本機 session（session.ts），讀的 key 必須與 supabase-js
   寫的是同一個。值等於它的預設，所以既有登入不受影響。 */
export const AUTH_STORAGE_KEY = authStorageKey(SUPABASE_URL)
export const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
  auth: { storageKey: AUTH_STORAGE_KEY },
})
/* 讀取一次失敗就拋，不讓 postgrest-js 退避重試（v2.128，使用者 2026-11-11 裁決）。它預設對 GET 的網路錯誤
   重試 1＋2＋4 秒，離線冷啟動要等約 7 秒才亮「讀不到你的資料」；代價是慢網路一次失敗也會閃錯誤、
   503／520 的暫時錯誤不再自動重試（使用者接受）。supabase-js 2.111 的 `db` 選項不把 retry 轉給
   PostgrestClient，只好直接設它的欄位（`from()` 每次都讀）；升版改了這個欄位名時，
   service-worker.spec 的冷啟動門檻（3 秒）會先紅。 */
{
  // 欄位不見了（supabase-js 升版改名）不讓整個 App 在載入時炸掉：退回原本會重試的行為，由 e2e 的 3 秒門檻抓
  const rest = (supabase as unknown as { rest?: { retry: boolean } }).rest
  if (rest) rest.retry = false // 寫入後重撈例外，見 listIntake 的 retry
}

/* 逾時是必要件不是保險：連上了但不回的失敗形態，fetch 對它永遠不 reject。
   只掛在資料 CRUD 上，auth 呼叫（signInWithOAuth/getSession）不掛。
   AbortSignal.timeout 逾時產生 DOMException{name:'TimeoutError'}，postgrest-js 組出的
   error.message 形如 'TimeoutError: signal timed out'（不是 AbortError），unwrap() 原樣拋出，
   lib/errors 的 friendlyError 靠這個字串辨識。 */
const DB_TIMEOUT = 8000
const dbSignal = () => AbortSignal.timeout(DB_TIMEOUT)

/** {data,error} 一律在這裡拆開丟出，呼叫端只管 try/catch。 */
function unwrap<T>(result: { data: T | null; error: { message: string } | null }): T {
  if (result.error) throw new Error(result.error.message)
  if (result.data === null) throw new Error('Supabase 回傳空資料')
  return result.data
}

/* ═══════════ Auth ═══════════ */

/** redirectTo 由呼叫端組（location.origin + import.meta.env.BASE_URL）。 */
export async function signInWithGoogle(redirectTo: string): Promise<void> {
  const { error } = await supabase.auth.signInWithOAuth({ provider: 'google', options: { redirectTo } })
  if (error) throw new Error(error.message)
}

export async function signOut(): Promise<void> {
  const { error } = await supabase.auth.signOut()
  if (error) throw new Error(error.message)
}

/* 後端連不上（斷網、DNS 被撤、免費專案被閒置暫停）。token 過期時 getSession 會對 refresh
   指數退避重試近 30 秒才放棄，結果是 session:null＋AuthRetryableFetchError——跟「真的沒登入」
   長得一樣，所以要在這裡分開。不分的話 App 會把人丟到登入頁、還秀 Safari 的原文 'Load failed'。
   注意：supabase-js 對同一顆 refresh token 的失敗有 60 秒冷卻，期間再呼叫 getSession 會
   立刻拿到同一個失敗——「重試」要重新載入頁面（清掉記憶體裡的冷卻），不是再叫一次。 */
export class BackendUnreachableError extends Error {}

export async function getSession(): Promise<Session | null> {
  const { data, error } = await supabase.auth.getSession()
  if (error) {
    if (isAuthRetryableFetchError(error)) throw new BackendUnreachableError(error.message)
    throw new Error(error.message)
  }
  return data.session
}

export function onAuthStateChange(
  callback: (event: AuthChangeEvent, session: Session | null) => void,
) {
  return supabase.auth.onAuthStateChange(callback)
}

/* ═══════════ foods ═══════════ */

export interface Food {
  id: number
  name: string
  vendor: string | null
  kcal: number
  protein: number
  fat: number
  carb: number
  /** 類型（固定清單，見 categories.ts）。null＝還沒分類；資料庫沒有約束，讀到清單外的值用 categoryOf 收斂。 */
  category: string | null
  /** 使用者在食品庫手動改過類型：AI 補判跳過它。 */
  category_manual: boolean
  /** 來源（使用者 2026-11-23 定兩種）：true＝官方標示（照產品標示或官方資料打的）、false＝粗估（估一筆存的、舊資料沒標的）。 */
  verified: boolean
  /** 別的叫法，記一筆搜尋與估一筆比對用。 */
  aliases: string[]
}

export interface NewFood {
  name: string
  vendor: string | null
  kcal: number
  protein: number
  fat: number
  carb: number
  /** 不帶＝資料庫預設 false（粗估）。 */
  verified?: boolean
  aliases?: string[]
  /** 不帶＝還沒分類（null，背景補判）。AI 估存的帶 AI 說的類型（第三段），就不再送分類。 */
  category?: string | null
}

/* 不讀 foods.archived（段 2 乙，v2.185）：封存拿掉了，那一欄只等舊資料搬完就刪。 */
const FOOD_COLS = 'id,name,vendor,kcal,protein,fat,carb,category,category_manual,verified,aliases'

/** 讀進來的 foods 列在這裡補齊欄位：e2e fixture 沒有這兩欄時當粗估（同 DB 預設）／沒別名。
 *  只在讀取邊界收斂一次，畫面與 lib 不必各自防 undefined。 */
export function normalizeFood(row: Food): Food {
  const r = row as Omit<Food, 'verified' | 'aliases'> & { verified?: unknown; aliases?: unknown }
  return {
    ...r,
    verified: r.verified === true,
    // 去重：DB 不擋重複，重複的別名在表單 chip 會撞 key、按 ✕ 一次拿掉兩個
    aliases: Array.isArray(r.aliases) ? [...new Set(r.aliases.filter((a): a is string => typeof a === 'string'))] : [],
  }
}

/** 整個食品庫：食物只存還會再選的（一次性的紀錄不建食物，spec「食品庫地基重做」段 2 乙）。 */
export async function listFoods(): Promise<Food[]> {
  return unwrap<Food[]>(await supabase.from('foods').select(FOOD_COLS).abortSignal(dbSignal())).map(normalizeFood)
}

export async function createFood(food: NewFood): Promise<Food> {
  const rows = unwrap<Food[]>(await supabase.from('foods').insert(food).select(FOOD_COLS).abortSignal(dbSignal()))
  const row = rows[0]
  /* 沒拿到新列就不能往下選取。食物其實已經建立了，講清楚讓呼叫端能引導使用者重開清單找到它 */
  if (!row) throw new Error('食物已建立，但沒拿到回傳資料')
  return normalizeFood(row)
}

export async function updateFood(
  id: number,
  patch: Partial<NewFood & Pick<Food, 'category' | 'category_manual'>>,
): Promise<void> {
  const { error } = await supabase.from('foods').update(patch).eq('id', id).abortSignal(dbSignal())
  if (error) throw new Error(error.message)
}

/** 真的刪掉一筆食物（食品庫頁的「刪除」，5 秒復原窗過了才呼叫）。指著它的紀錄不會跟著刪：
 *  外鍵 on delete set null，資料庫的 BEFORE DELETE trigger 先把品名、類型、店家抄進紀錄（同一個交易，schema.sql）。 */
export async function deleteFood(id: number): Promise<void> {
  const { error } = await supabase.from('foods').delete().eq('id', id).abortSignal(dbSignal())
  if (error) throw new Error(error.message)
}

/** 還沒分類、也沒被手動改過的食物（歷史紀錄的建議會用到它們的類型）。 */
export async function listUncategorizedFoods(): Promise<Pick<Food, 'id' | 'name' | 'vendor'>[]> {
  return unwrap(await supabase
    .from('foods')
    .select('id,name,vendor')
    .is('category', null)
    .eq('category_manual', false)
    .abortSignal(dbSignal()))
}

/** AI 補判的寫入：同一類型的一批一次寫。條件與 listUncategorizedFoods 相同——
 *  送出之前使用者手動改了（或別台補完了）的那幾筆不會被蓋掉。回傳真的寫到的 id。 */
export async function setFoodsCategory(ids: number[], category: FoodCategory): Promise<number[]> {
  const rows = unwrap<{ id: number }[]>(await supabase
    .from('foods')
    .update({ category })
    .in('id', ids)
    .is('category', null)
    .eq('category_manual', false)
    .select('id')
    .abortSignal(dbSignal()))
  return rows.map((r) => r.id)
}

/* ═══════════ intake ═══════════ */

export interface IntakeRow {
  id: number
  meal: MealKey
  qty: number
  kcal: number
  protein: number
  fat: number
  carb: number
  /** 這一筆自己的品名快照。null＝沿用 foods 的品名（絕大多數紀錄都是 null，加這欄時
   *  刻意不回填）。有值代表使用者為這一筆改過名（「雞排便當（去皮）」），
   *  之後食品庫再改品名也不會回頭改寫它——與 kcal/protein/fat/carb 同一套快照語意。 */
  name: string | null
  /** 份量微調代碼（spec「份量微調」）；kcal 等快照已是調整後的值。沒調是空陣列。 */
  mods: string[]
  /** 這一餐在哪買（spec「每一餐記店家」；v2.167 起框裡打的店名照記，就算食物本身有店家）；沒記是 null。顯示與餐建議用 rowVendor（這一筆記的優先，沒有才看 foods.vendor）。 */
  vendor: string | null
  /** 餐建議避開重複用（同一天同店家、同品項）。null＝這一筆不指食物（只記熱量、半份，或食物刪了；段 2 乙）：
   *  名字與類型在紀錄自己的 name、category，foods 也是 null。 */
  food_id: number | null
  /** 紀錄自己的類型：food_id 空的才有（估一筆寫的、刪食物時 trigger 抄的）；有食物的照 foods.category（rowCategory）。 */
  category: string | null
  /** custom＝那一樣按得到的自己加的選項（App 用 customMods 接上；讀進來時沒有）：後綴寫得出自訂選項的名字。 */
  foods: { name: string; vendor: string | null; category: string | null; custom?: CustomCtx | null } | null
}

/** 讀進來的 intake 列補 mods、vendor、category：e2e fixture 沒有這幾欄當沒調、沒記店家、沒有類型（同 DB 預設）。 */
const withMods = <R extends object>(r: R): R & { mods: string[]; vendor: string | null; category: string | null } => {
  const m = (r as { mods?: unknown }).mods
  const v = (r as { vendor?: unknown }).vendor
  const c = (r as { category?: unknown }).category
  return {
    ...r,
    mods: Array.isArray(m) ? m.filter((x): x is string => typeof x === 'string') : [],
    vendor: typeof v === 'string' && v.trim() ? v : null,
    category: typeof c === 'string' && c.trim() ? c : null,
  }
}

/** 區間內每筆的 eaten_on／qty／kcal（單份快照），實測維持熱量用。只撈三欄、不 join foods。
 *  **分頁抓到完**：PostgREST 單次最多 1000 列，超過會被**靜默截斷**——窗口拉到 146 天之後（56 天＋往回 90 天）
 *  不能再靠「每天不到幾筆」估。排序鍵含 id，翻頁才不會漏列或重複。 */
export async function listIntakeKcal(
  from: string,
  to: string,
): Promise<{ eaten_on: string; qty: number; kcal: number; meal: string }[]> {
  const PAGE = 1000
  const MAX_PAGES = 20 // 兩萬列還沒抓完就是哪裡錯了，寧可失敗也不回一份殘缺的
  const out: { eaten_on: string; qty: number; kcal: number; meal: string }[] = []
  for (let page = 0; page < MAX_PAGES; page++) {
    const rows = unwrap(await supabase
      .from('intake')
      // meal：回推要知道哪幾天午、晚餐都有記（記完整的定義，v2.137）
      .select<'eaten_on,qty,kcal,meal', { eaten_on: string; qty: number; kcal: number; meal: string }>('eaten_on,qty,kcal,meal')
      .gte('eaten_on', from)
      .lte('eaten_on', to)
      .order('eaten_on', { ascending: true })
      .order('id', { ascending: true })
      .range(out.length, out.length + PAGE - 1)
      .abortSignal(dbSignal()))
    /* **停在空頁，不停在「不滿一頁」**（review M3）：伺服器的 max_rows 若低於 PAGE，
       第一頁就會不滿 PAGE，那時用「不滿一頁」判結束會把最新的幾天靜默砍掉——
       而升冪排序丟掉的正是最新的那幾天。offset 跟著實際拿到的列數走，對任何上限都對；
       代價是每次多一趟請求（最後那頁一定是空的）。 */
    if (rows.length === 0) return out
    out.push(...rows)
  }
  throw new Error('intake 區間查詢超過分頁上限')
}

/** 食品庫「沒查證過」排序用：from（含）之後每一列吃了哪樣、多少（spec「食品庫改版」）。
 *  分頁同 listIntakeKcal（停在空頁）。 */
export async function listIntakeFoodKcal(from: string): Promise<{ food_id: number | null; kcal: number; qty: number }[]> {
  const PAGE = 1000
  const MAX_PAGES = 20
  const out: { food_id: number | null; kcal: number; qty: number }[] = []
  for (let page = 0; page < MAX_PAGES; page++) {
    const rows = unwrap(await supabase
      .from('intake')
      .select<'food_id,kcal,qty', { food_id: number | null; kcal: number; qty: number }>('food_id,kcal,qty')
      .gte('eaten_on', from)
      .order('id', { ascending: true })
      .range(out.length, out.length + PAGE - 1)
      .abortSignal(dbSignal()))
    if (rows.length === 0) return out
    out.push(...rows)
  }
  throw new Error('intake 區間查詢超過分頁上限')
}

/** 食品庫頁用（段 3a，v2.192；取代段 2 乙只撈 food_id 的那支）：全部紀錄各指哪一樣、記在哪家、哪天，不分日期。
 *  「刪除」旁的「有 N 筆紀錄」、目錄每家記過幾次、近 90 天的排序、只剩紀錄的店都從這份算。進食品庫頁讀一次，分頁同 listIntakeKcal（停在空頁）。 */
export async function listIntakeStores(): Promise<{ food_id: number | null; vendor: string | null; eaten_on: string }[]> {
  const PAGE = 1000
  const MAX_PAGES = 20
  const out: { food_id: number | null; vendor: string | null; eaten_on: string }[] = []
  for (let page = 0; page < MAX_PAGES; page++) {
    const rows = unwrap(await supabase
      .from('intake')
      .select<'food_id,vendor,eaten_on', { food_id: number | null; vendor: string | null; eaten_on: string }>('food_id,vendor,eaten_on')
      .order('id', { ascending: true })
      .range(out.length, out.length + PAGE - 1)
      .abortSignal(dbSignal()))
    if (rows.length === 0) return out
    out.push(...rows)
  }
  throw new Error('intake 查詢超過分頁上限')
}

/** 區間內「有記錄的日子」，給週列／月曆的小點用（v2.53）。直接重用 listIntakeKcal 的分頁抓取
 *  （一個月不到幾百列，多拿的 qty／kcal 兩欄可以忽略），不另開第二支幾乎一樣的查詢。 */
export async function listIntakeDates(from: string, to: string): Promise<Set<string>> {
  return new Set((await listIntakeKcal(from, to)).map((r) => r.eaten_on))
}

/** 營養值取 intake 自己的快照欄，不取 foods——改食物庫的營養值不該改寫過去的紀錄。 */
/** retry＝這次照 postgrest-js 原本的退避重試（1＋2＋4 秒）。全站預設關掉（見檔頭 `rest.retry`），
 *  只有「寫入成功後的重撈」打開：資料已經存了，一次網路抖動就整頁「讀不到」，看起來像沒存到、會被再加一次（v2.128 review）。 */
export async function listIntake(date: string, { retry = false }: { retry?: boolean } = {}): Promise<IntakeRow[]> {
  /* foods 是多對一（每筆 intake 對一個 food），但沒有 Database schema 時 postgrest-js
     推不出關聯基數，型別預設當作陣列——實際回傳仍是單一物件，用明確泛型覆寫成真實形狀 */
  return unwrap(await supabase
    .from('intake')
    .select<'id,meal,qty,kcal,protein,fat,carb,name,mods,vendor,category,food_id,foods(name,vendor,category)', IntakeRow>(
      'id,meal,qty,kcal,protein,fat,carb,name,mods,vendor,category,food_id,foods(name,vendor,category)',
    )
    .eq('eaten_on', date)
    .order('created_at', { ascending: true })
    .order('id', { ascending: true }) // 同批寫入的 created_at 相同，時間軸順序才穩
    .retry(retry)
    .abortSignal(dbSignal())).map(withMods)
}

/** 餐建議的回看查詢。不分頁：28 天遠低於單次上限 1000 列（假設，未實測）。
 *  select 要 id 開頭且含 meal：e2e 靠這兩點把它跟 listIntakeKcal 分開（比對 `select=eaten_on`、「無 meal」）。 */
export async function listIntakeForRepeat(from: string, to: string): Promise<RepeatSourceRow[]> {
  return unwrap(await supabase
    .from('intake')
    .select<'id,eaten_on,meal,food_id,qty,kcal,protein,fat,carb,name,mods,vendor,category,created_at,foods(name,vendor,category)', RepeatSourceRow>(
      'id,eaten_on,meal,food_id,qty,kcal,protein,fat,carb,name,mods,vendor,category,created_at,foods(name,vendor,category)',
    )
    .gte('eaten_on', from)
    .lte('eaten_on', to)
    .order('created_at', { ascending: true })
    .order('id', { ascending: true })
    .abortSignal(dbSignal())).map(withMods)
}

export interface RecentIntakeRow {
  /** 記一筆的整組（上一個同類日）、「上次 幾號」、搭配卡（同一餐一起出現）要日期。 */
  eaten_on: string
  meal: MealKey
  /** null＝不指食物的紀錄（段 2 乙）：常吃、整組、搭配卡、幫我想、搜尋都略過它。 */
  food_id: number | null
  qty: number
  /** 份量微調：記一筆「照上次」用（同一列最近一筆按了什麼）。 */
  mods: string[]
  /** 品名快照與這一餐的店家：接回記一筆的別名列用（listRows.rowKeyOfIntake）。 */
  name: string | null
  vendor: string | null
  /** 單份快照：挑料的底（0 卡）沒挑料的舊紀錄，吃什麼、晚餐建議、常吃、照上次照它算（logMeal.perServing）。 */
  kcal: number
  protein: number
  fat: number
  carb: number
}

/** listRecentIntake 的回看天數（spec：常吃、搭配卡都是「近 60 天」）。今日頁晚餐建議（幫我想最剛好，v2.173）撈同一份。 */
export const RECENT_INTAKE_DAYS = 60

/** 記一筆用（spec「記一筆重做」，v2.167）：from～to（檢視日往前 60 天到檢視日）的紀錄、由新到舊——常吃、整組、在那家記過的、舊紀錄的品名、搭配卡都看這份。
 *  to 要擋：先記的明天、後天不能變成「上次」。limit 只是保險（一天十幾筆，60 天也遠不到）。 */
export async function listRecentIntake(from: string, to: string, limit = 1500): Promise<RecentIntakeRow[]> {
  return unwrap(await supabase
    .from('intake')
    .select<'eaten_on,meal,food_id,qty,mods,name,vendor,kcal,protein,fat,carb', RecentIntakeRow>('eaten_on,meal,food_id,qty,mods,name,vendor,kcal,protein,fat,carb')
    .gte('eaten_on', from)
    .lte('eaten_on', to)
    .order('eaten_on', { ascending: false })
    .order('id', { ascending: false }) // 同日多筆時「最近一次」才有定義（review 抓的）
    .limit(limit)
    .abortSignal(dbSignal())).map(withMods)
}

export interface NewIntake {
  eaten_on: string
  meal: MealKey
  /** null＝一次性的紀錄（只記熱量、半份，段 2 乙）：不建食物，name 必填（資料庫 check：food_id 空時 name 去空白後不可為空）。 */
  food_id: number | null
  qty: number
  kcal: number
  protein: number
  fat: number
  carb: number
  /** 品名快照，語意同 IntakeRow.name；null＝沿用 foods 的品名。food_id 空時必填。 */
  name: string | null
  /** 紀錄自己的類型：只有 food_id 空的才帶（AI 估回的；只記熱量的不帶）。 */
  category?: string
  /** 份量微調代碼；不帶＝沒調（DB 預設空陣列）。 */
  mods?: string[]
  /** 這一餐在哪買；不帶＝沒記（顯示退回食物本身的店家）。v2.167 起框裡打的店名照記，就算食物本身有店家。 */
  vendor?: string
}

/** 存單份營養快照（不乘 qty）：改食物庫的營養值不該改寫過去的紀錄。 */
export async function createIntake(rows: NewIntake[]): Promise<{ id: number }[]> {
  return unwrap(await supabase.from('intake').insert(fillMods(rows)).select('id').abortSignal(dbSignal()))
}

export async function deleteIntake(id: number): Promise<void> {
  const { error } = await supabase.from('intake').delete().eq('id', id).abortSignal(dbSignal())
  if (error) throw new Error(error.message)
}

/** 一次刪多筆（復原一鍵加入）。 */
export async function deleteIntakes(ids: number[]): Promise<void> {
  const { error } = await supabase.from('intake').delete().in('id', ids).abortSignal(dbSignal())
  if (error) throw new Error(error.message)
}

/** 改份量：只更新 qty 這一欄。kcal/protein/fat/carb 是單份快照，qty 不影響它們，
 *  渲染時才用 qty 相乘（Today.tsx），所以不需要一併重算或重寫營養值欄位。 */
export async function updateIntakeQty(id: number, qty: number): Promise<void> {
  const { error } = await supabase.from('intake').update({ qty }).eq('id', id).abortSignal(dbSignal())
  if (error) throw new Error(error.message)
}

/** 改餐別：同樣只動一欄。餐別不影響營養快照，也不影響 eaten_on——
 *  「記錯餐別」與「記錯日期」是兩件事，後者刻意不給編輯入口（刪掉重記更直觀，
 *  且改日期會讓那一筆離開當前畫面，需要另一套「已移到 8/2」的回饋設計）。 */
export async function updateIntakeMeal(id: number, meal: MealKey): Promise<void> {
  const { error } = await supabase.from('intake').update({ meal }).eq('id', id).abortSignal(dbSignal())
  if (error) throw new Error(error.message)
}

/** 這一筆自己的營養值與份量微調（「今天這份雞排便當去了皮」）。**只動 intake 這一列，
 *  絕不碰 foods**——那正是這個功能存在的理由：調整當天實際吃的量，不污染食品庫的標準值。
 *  呼叫端一次只送一欄（編輯區各欄 blur 時各自 commit），與 updateIntakeQty/Meal 同慣例。
 *  品名不在這裡（v2.179 拿掉今日頁改品名）。 */
export type IntakeDetailPatch = Partial<Pick<IntakeRow, 'kcal' | 'protein' | 'fat' | 'carb' | 'mods'>>

export async function updateIntakeDetail(id: number, patch: IntakeDetailPatch): Promise<void> {
  const { error } = await supabase.from('intake').update(patch).eq('id', id).abortSignal(dbSignal())
  if (error) throw new Error(error.message)
}

/* ═══════════ meal_skip（這一餐沒吃，spec「熱量看這一週」） ═══════════ */

export interface MealSkip {
  eaten_on: string
  meal: MainMeal
}

/** 區間內按過「沒吃」的餐。一週最多 21 列，不分頁。 */
export async function listMealSkips(from: string, to: string): Promise<MealSkip[]> {
  return unwrap(await supabase
    .from('meal_skip')
    .select<'eaten_on,meal', MealSkip>('eaten_on,meal')
    .gte('eaten_on', from)
    .lte('eaten_on', to)
    .abortSignal(dbSignal()))
}

/** 按「沒吃」：已經有就略過（同一餐按兩次不報錯）。 */
export async function addMealSkip(date: string, meal: MainMeal): Promise<void> {
  const { error } = await supabase
    .from('meal_skip')
    .upsert({ eaten_on: date, meal }, { onConflict: 'user_id,eaten_on,meal', ignoreDuplicates: true })
    .abortSignal(dbSignal())
  if (error) throw new Error(error.message)
}

/** 取消「沒吃」。 */
export async function removeMealSkip(date: string, meal: MainMeal): Promise<void> {
  const { error } = await supabase.from('meal_skip').delete().eq('eaten_on', date).eq('meal', meal).abortSignal(dbSignal())
  if (error) throw new Error(error.message)
}

/* ═══════════ stores（店家與店類，spec「食品庫地基重做」段 2 甲，v2.184） ═══════════ */

/** 有店類的店家（不知道店類的不建列）。讀不到（表還沒建、斷線）照常拋，呼叫端當作沒有：打店類沒有加成，搜尋照舊。
 *  店名或店類不是字串、店類空白的列略過（kind 是自由字串，DB 有擋，這裡只防讀進來的形狀不對）。
 *  段 3a 起帶舊名字（aliases）；那一欄還沒建（DDL 沒跑）或讀不到就退回只讀店名、店類＝沒有舊名字，其他照常。 */
export async function listStores(): Promise<StoreRow[]> {
  type Raw = { name: unknown; kind: unknown; aliases?: unknown }
  let rows: Raw[]
  try {
    rows = unwrap<Raw[]>(await supabase.from('stores').select<'name,kind,aliases', Raw>('name,kind,aliases').abortSignal(dbSignal()))
  } catch (e) {
    console.warn('[店家] 讀不到舊名字（aliases），先當沒有', e)
    rows = unwrap<Raw[]>(await supabase.from('stores').select<'name,kind', Raw>('name,kind').abortSignal(dbSignal()))
  }
  return rows.flatMap((r) => {
    if (typeof r.name !== 'string' || typeof r.kind !== 'string' || r.name.trim() === '' || r.kind.trim() === '') return []
    const aliases = Array.isArray(r.aliases) ? r.aliases.filter((a): a is string => typeof a === 'string' && a.trim() !== '') : []
    return [{ name: r.name, kind: r.kind, aliases }]
  })
}

/** 食品庫改店類（段 3a）：你改的蓋掉系統猜的（upsert 覆蓋店類；舊名字不動）。 */
export async function setStoreKind(name: string, kind: string): Promise<void> {
  const { error } = await supabase.from('stores').upsert({ name, kind }, { onConflict: 'user_id,name' }).abortSignal(dbSignal())
  if (error) throw new Error(error.message)
}

/** 改店名／併店（段 3a）：資料庫函式 rename_store 一次改食物、紀錄、叫法與店家列（schema.sql）。
 *  oldNames＝同一家的所有原樣寫法（storeEdit.storeSpellings）；newKind 併進已有的店時是 null。併店的 5 秒復原窗在呼叫端。 */
export async function renameStore(oldNames: readonly string[], newName: string, newKind: string | null): Promise<void> {
  const { error } = await supabase.rpc('rename_store', { old_names: [...oldNames], new_name: newName, new_kind: newKind }).abortSignal(dbSignal())
  if (error) throw new Error(error.message)
}

/** 拿掉一家的某個舊名字（店頭「也叫 X ×」）：那一列的 aliases 整個換掉。 */
export async function setStoreAliases(name: string, aliases: readonly string[]): Promise<void> {
  const { error } = await supabase.from('stores').update({ aliases: [...aliases] }).eq('name', name).abortSignal(dbSignal())
  if (error) throw new Error(error.message)
}

/** 移除一家（只給沒東西也沒紀錄的店）：刪 stores 那列。 */
export async function deleteStore(name: string): Promise<void> {
  const { error } = await supabase.from('stores').delete().eq('name', name).abortSignal(dbSignal())
  if (error) throw new Error(error.message)
}

/** 卡上換店家前先跑（段 3a）：這一樣沒記店家的舊紀錄補上原本那家，換了以後舊紀錄照舊顯示原本那家。可以重跑。 */
export async function fillIntakeVendor(foodId: number, vendor: string): Promise<void> {
  const { error } = await supabase.from('intake').update({ vendor }).eq('food_id', foodId).is('vendor', null).abortSignal(dbSignal())
  if (error) throw new Error(error.message)
}

/** 記一筆學到的店類：已有同名的列不覆蓋（on conflict do nothing）。 */
export async function addStore(name: string, kind: string): Promise<void> {
  const { error } = await supabase
    .from('stores')
    .upsert({ name, kind }, { onConflict: 'user_id,name', ignoreDuplicates: true })
    .abortSignal(dbSignal())
  if (error) throw new Error(error.message)
}

/* ═══════════ mod_groups／mod_options（自己加的選項，spec「食品庫地基重做 段 3」3b） ═══════════ */

const MOD_GROUP_COLS = 'id,name,choose,base_label,scope,food_id,scope_value,deleted_at,created_at'
const MOD_OPTION_COLS = 'id,group_id,label,factor,kcal,protein,fat,carb,verified,sort,deleted_at,created_at'

const numOrNull = (v: unknown): number | null => (v === null || v === undefined ? null : Number.isFinite(Number(v)) ? Number(v) : null)
const strOrNull = (v: unknown): string | null => (typeof v === 'string' ? v : null)

/** 讀進來的一列組：形狀不對（id、名字、怎麼選、範圍不認得）的略過。 */
function parseModGroup(r: Record<string, unknown>): ModGroupRow | null {
  const id = numOrNull(r.id)
  const choose = r.choose
  const scope = r.scope
  if (id === null || typeof r.name !== 'string' || typeof r.created_at !== 'string') return null
  if (choose !== 'one' && choose !== 'many' && choose !== 'stack') return null
  if (scope !== 'food' && scope !== 'store_kind' && scope !== 'category' && scope !== 'pick') return null
  return { id, name: r.name, choose, base_label: strOrNull(r.base_label), scope, food_id: numOrNull(r.food_id), scope_value: strOrNull(r.scope_value), deleted_at: strOrNull(r.deleted_at), created_at: r.created_at }
}
/** 讀進來的一列選項：倍數與卡數要剛好有一個（表的 check），不是的略過。 */
function parseModOption(r: Record<string, unknown>): ModOptionRow | null {
  const id = numOrNull(r.id)
  const group_id = numOrNull(r.group_id)
  const factor = numOrNull(r.factor)
  const kcal = numOrNull(r.kcal)
  if (id === null || group_id === null || typeof r.label !== 'string' || typeof r.created_at !== 'string') return null
  if ((factor === null) === (kcal === null)) return null
  return {
    id, group_id, label: r.label, factor, kcal,
    protein: numOrNull(r.protein), fat: numOrNull(r.fat), carb: numOrNull(r.carb),
    verified: r.verified === true, sort: numOrNull(r.sort) ?? 0, deleted_at: strOrNull(r.deleted_at), created_at: r.created_at,
  }
}

/** 兩張表全讀（含已刪：舊代碼要解得出名字）。讀不到（表還沒建、斷線）照常拋，呼叫端當作沒有：自訂代碼照留不算（同 3a）。 */
export async function listModLib(): Promise<ModLib> {
  const [g, o] = await Promise.all([
    supabase.from('mod_groups').select(MOD_GROUP_COLS).abortSignal(dbSignal()),
    supabase.from('mod_options').select(MOD_OPTION_COLS).abortSignal(dbSignal()),
  ])
  const groups = unwrap<Record<string, unknown>[]>(g).flatMap((r) => parseModGroup(r) ?? [])
  const options = unwrap<Record<string, unknown>[]>(o).flatMap((r) => parseModOption(r) ?? [])
  return { groups, options }
}

/** 加選項（不是建組）：照 group_id 一次插好幾個，回寫進去的列。 */
export async function addModOptions(groupId: number, options: readonly NewModOption[]): Promise<ModOptionRow[]> {
  const rows = unwrap<Record<string, unknown>[]>(
    await supabase.from('mod_options').insert(options.map((o) => ({ ...o, group_id: groupId }))).select(MOD_OPTION_COLS).abortSignal(dbSignal()),
  )
  return rows.flatMap((r) => parseModOption(r) ?? [])
}

/** 加一組＋它的選項。選項寫不進去時把剛建的組標刪除再拋（不留一個空組；空組本來也不出，只是不留垃圾）。 */
export async function addModGroup(group: NewModGroup, options: readonly NewModOption[]): Promise<{ group: ModGroupRow; options: ModOptionRow[] }> {
  const raw = unwrap<Record<string, unknown>>(await supabase.from('mod_groups').insert(group).select(MOD_GROUP_COLS).abortSignal(dbSignal()).single())
  const g = parseModGroup(raw)
  if (!g) throw new Error('建好的組讀回來的格式不對')
  try {
    return { group: g, options: await addModOptions(g.id, options) }
  } catch (e) {
    // 收回建了一半的組；收回也失敗就留一個沒有選項的組（沒有選項的組不出，不影響畫面），記下來、照拋原本的錯
    const { error } = await supabase.from('mod_groups').update({ deleted_at: new Date().toISOString() }).eq('id', g.id).abortSignal(dbSignal())
    if (error) console.warn(`[選項] 選項沒存進去，收回組 ${g.id} 也失敗，留下一個空組`, error)
    throw e
  }
}

/** 料單那一組（每人一組，部分唯一索引擋第二組）：沒有就建；兩台同時建撞到唯一索引（23505）就重讀用那一組。 */
export async function ensurePickGroup(): Promise<ModGroupRow> {
  const read = async () => {
    const rows = unwrap<Record<string, unknown>[]>(await supabase.from('mod_groups').select(MOD_GROUP_COLS).eq('scope', 'pick').limit(1).abortSignal(dbSignal()))
    return rows.length ? parseModGroup(rows[0]) : null
  }
  const have = await read()
  if (have) return have
  const { data, error } = await supabase
    .from('mod_groups')
    .insert({ name: '自己加的料', choose: 'stack', base_label: null, scope: 'pick', food_id: null, scope_value: null })
    .select(MOD_GROUP_COLS)
    .abortSignal(dbSignal())
    .single()
  if (error) {
    if ((error as { code?: string }).code !== '23505') throw new Error(error.message)
    const again = await read()
    if (!again) throw new Error(error.message)
    return again
  }
  const g = parseModGroup(data as Record<string, unknown>)
  if (!g) throw new Error('建好的料單讀回來的格式不對')
  return g
}

/** 改一組的名字、第一格的名字。 */
export async function updateModGroup(id: number, patch: { name?: string; base_label?: string | null }): Promise<void> {
  const { error } = await supabase.from('mod_groups').update(patch).eq('id', id).abortSignal(dbSignal())
  if (error) throw new Error(error.message)
}

/** 改一個選項（名字、倍數或卡數、三大、來源）。之前記的紀錄不動（存的是快照）。 */
export async function updateModOption(id: number, patch: Partial<Omit<NewModOption, 'sort'>>): Promise<void> {
  const { error } = await supabase.from('mod_options').update(patch).eq('id', id).abortSignal(dbSignal())
  if (error) throw new Error(error.message)
}

/** 刪一組／一個選項：只標刪除（舊代碼永遠解得出名字，紀錄照樣寫「（大）」）。 */
export async function deleteModGroup(id: number): Promise<string> {
  const at = new Date().toISOString()
  const { error } = await supabase.from('mod_groups').update({ deleted_at: at }).eq('id', id).abortSignal(dbSignal())
  if (error) throw new Error(error.message)
  return at
}
export async function deleteModOptions(ids: readonly number[]): Promise<string> {
  const at = new Date().toISOString()
  const { error } = await supabase.from('mod_options').update({ deleted_at: at }).in('id', [...ids]).abortSignal(dbSignal())
  if (error) throw new Error(error.message)
  return at
}

/* ═══════════ weight ═══════════ */

export interface Weight {
  weight_kg: number
  measured_on: string
  body_fat_pct: number | null
  /** 量法斷點（v2.138）：換了秤或電池之後的第一筆 */
  method_break: boolean
}

const WEIGHT_COLS = 'weight_kg,measured_on,body_fat_pct,method_break'

/** body_fat_pct 一併撈：目標計算（Katch-McArdle）要用最新一筆的體脂率，
 *  沒有就是沒有，呼叫端不再往回找更舊的值（見 formulas.ts computeTargets 註解）。 */
export async function getLatestWeight(): Promise<Weight | null> {
  const rows = unwrap<Weight[]>(await supabase
    .from('weight')
    .select(WEIGHT_COLS)
    .order('measured_on', { ascending: false })
    .limit(1)
    .abortSignal(dbSignal()))
  return rows[0] ?? null
}

/** 體重趨勢（sparkline＋獨立頁）用：由舊到新排序，量小（記錄頻率頂多一天一筆）不分頁。 */
export async function listWeights(limit = 90): Promise<Weight[]> {
  const rows = unwrap<Weight[]>(await supabase
    .from('weight')
    .select(WEIGHT_COLS)
    .order('measured_on', { ascending: false })
    .limit(limit)
    .abortSignal(dbSignal()))
  return rows.reverse()
}

export interface NewWeight {
  user_id: string
  measured_on: string
  weight_kg: number
  body_fat_pct: number | null
  /** 只在要標斷點時帶 true；不帶就不動既有的標記（upsert 只更新有帶的欄位）——帶 false 會把標好的斷點洗掉 */
  method_break?: true
}

/**
 * 同一天再記一次是覆蓋，不是新增一筆——schema 有 unique(user_id, measured_on)。
 * onConflict 不可省：主鍵是 identity id、body 沒帶 id，預設的衝突目標綁在主鍵上永遠不會命中，
 * 接著就會撞上那條 unique 約束報 23505。
 */
/** 改某一天那筆體重的量法斷點（v2.138，趨勢頁明細表的開關）。RLS 只讓人改自己的列。 */
export async function setWeightBreak(measuredOn: string, on: boolean): Promise<void> {
  // 要回改到的列：一列都沒改到（那筆在別台裝置刪了或改了日期）時 update 不會報錯，畫面卻會以為存好了（v2.138 review）
  const { data, error } = await supabase
    .from('weight')
    .update({ method_break: on })
    .eq('measured_on', measuredOn)
    .select('measured_on')
    .abortSignal(dbSignal())
  if (error) throw new Error(error.message)
  if (!data || data.length === 0) throw new Error('找不到那天的體重紀錄')
}

export async function upsertWeight(weight: NewWeight): Promise<void> {
  const { error } = await supabase
    .from('weight')
    .upsert(weight, { onConflict: 'user_id,measured_on' })
    .abortSignal(dbSignal())
  if (error) throw new Error(error.message)
}

/* ═══════════ profile ═══════════ */

export interface ProfileRow extends Profile {
  user_id: string
}

export async function getProfile(): Promise<ProfileRow | null> {
  const rows = unwrap<ProfileRow[]>(await supabase.from('profile').select('*').limit(1).abortSignal(dbSignal()))
  return rows[0] ?? null
}

/** 只負責寫入，欄位驗證（出生年範圍、自訂目標必填等）交給呼叫端先做。 */
export async function updateProfile(userId: string, patch: Partial<ProfileRow>): Promise<void> {
  const { error } = await supabase.from('profile').update(patch).eq('user_id', userId).abortSignal(dbSignal())
  if (error) throw new Error(error.message)
}

/* ═══════════ 拍照讀營養標示 ═══════════ */

/* **必須大於 Edge Function 對上游的界（45 秒）＋ 上傳時間**，否則前端會切掉一次本來會成功的辨識。
   餘裕留 10 秒不是 5 秒：**兩邊的計時起點不同**——這裡從開始上傳就起跳，函式那邊要等收完 body
   才起跳，而手機在爛訊號下傳 750KB 可能吃掉好幾秒。餘裕太薄的話，上傳一慢就又變成前端先切。
   15 秒那版就是這樣壞的：真實耗時 **13–22 秒**（2026-08-13 桌面實測兩次，同一張圖、同一台
   機器差 1.7 倍，波動全在 OpenRouter 排隊那端），15 秒正好卡在中間，時好時壞。**界照最壞
   情況訂，不照中位數。** 舊註解寫的「2–5 秒」是校準腳本從桌面打小圖量的，不是這條路徑的實測。

   誰先放棄很要緊：**被前端切掉的請求連伺服器都不會留紀錄**（`edge_logs` 是回應送出時才寫的），
   失敗完全無聲——那次真機「辨識失敗」查了大半天，就是因為函式那端一行 log 都沒有。
   仍然要有上界：「連上了但不回」fetch 永遠不會 reject（檔頭那句），沒有界畫面就一直轉。 */
const SCAN_TIMEOUT = 55_000

/**
 * 把壓好的照片送給 `read-label` Edge Function 讀營養標示。
 *
 * 走 `functions.invoke` 而不是自己 fetch：它會自動帶上目前 session 的 access token，
 * 而那正是函式那端唯一認的東西（金鑰在函式裡，前端從頭到尾碰不到）。
 *
 * **失敗一律收斂成同一句。** 注意理由不是「分不出來」——函式那端雖然不說原因，HTTP 狀態碼
 * 仍然拿得到，401 與 502 是分得出來的。真正的理由是**分出來也沒有第二種該做的事**：
 * **本地** session 失效時 supabase-js 會發 SIGNED_OUT，App.tsx 直接把人踢回登入頁並顯示
 * 「登入已過期，請重新登入」（比在表單裡多印一行有用得多）。**但那條路只涵蓋本地判定得出來的
 * 失效**：token 在本地看起來有效、函式那端卻回 401（金鑰輪換、aud/sub 不符）時不會發
 * SIGNED_OUT，使用者會一直看到「辨識失敗」而找不到出路。**接受這個缺口**：Supabase 的
 * refresh 會在下一輪換到新金鑰簽的 token，自己會好；為一個會自癒的罕見情況多養一條錯誤分支
 * 不划算。真的頻繁發生再回來補（precommit review 指出這裡原本的理由「前端分不出來」是錯的
 * ——HTTP 狀態碼拿得到，真正的理由是分出來也沒有第二種該做的事）。
 */
export async function scanLabel(imageDataUri: string): Promise<LabelReading> {
  const { data, error } = await supabase.functions.invoke<LabelReading>('read-label', {
    body: { image: imageDataUri },
    signal: AbortSignal.timeout(SCAN_TIMEOUT),
  })
  if (error || !data) throw new Error('辨識失敗')
  return data
}

/* 估一筆跟辨識走同一支函式；函式那端 askModel 逾時 45 秒，這裡照辨識那條訂 55 秒（「誰先放棄」：函式先放棄才留得下 log）。 */
const ESTIMATE_TIMEOUT = SCAN_TIMEOUT

/**
 * 「估一筆」：把一句描述送給 `read-label` 的估算模式（spec A）。回應是外部資料，逐欄驗過才收
 * （`parseEstimateResponse`，任一樣不合法整組當失敗）。失敗一律收斂成同一句，理由同 scanLabel。
 */
export async function estimateMeal(text: string): Promise<EstimateItem[]> {
  const { data, error } = await supabase.functions.invoke<unknown>('read-label', {
    body: { mode: 'estimate', text: text.trim() },
    signal: AbortSignal.timeout(ESTIMATE_TIMEOUT),
  })
  const items = error ? null : parseEstimateResponse(data)
  if (!items) throw new Error('估算失敗')
  return items
}

/**
 * 「修正」（spec A2 階段 1，v2.151）：把原句、那一樣目前的估算、使用者的修正送給 `read-label` 的修正模式，回新的那一樣。
 * 回應照 `parseEstimateResponse` 逐欄驗過，而且必須剛好一樣；失敗一律收斂成同一句（理由同 scanLabel）。
 */
export async function estimateFix(text: string, item: EstimateItem, fix: string): Promise<EstimateItem> {
  const { data, error } = await supabase.functions.invoke<unknown>('read-label', {
    body: { mode: 'estimate-fix', text: text.trim(), item, fix: fix.trim() },
    signal: AbortSignal.timeout(ESTIMATE_TIMEOUT),
  })
  const items = error ? null : parseEstimateResponse(data)
  if (!items || items.length !== 1) throw new Error('修正失敗')
  return items[0]
}

/* 分類跟辨識走同一支函式、同一把 key；文字模型比讀圖快，但上游同一家在排隊，界照辨識那條訂。 */
const CLASSIFY_TIMEOUT = SCAN_TIMEOUT
/** 與 read-label handler 的 MAX_TEXT 同值。 */
const CLASSIFY_TEXT_MAX = 100

export interface CategoryResult {
  id: number
  category: FoodCategory
}

/**
 * 請 `read-label` 的分類模式替一批食物分類（送品名＋店家，不送營養值）。函式那端已經把清單外的值收斂過，
 * 這裡再收斂一次——回應是外部資料，不在這批裡的 id 一律丟掉。模型漏回的食物就不在結果裡（維持 null、下次再補）。
 */
export async function classifyFoods(foods: Pick<Food, 'id' | 'name' | 'vendor'>[]): Promise<CategoryResult[]> {
  const { data, error } = await supabase.functions.invoke<{ results?: unknown }>('read-label', {
    // 函式那端任一樣超過 100 字就整批 400，而品名沒有長度上限（拍標示可能帶進長字串）；分類用不到全文。
    body: { foods: foods.map(({ id, name, vendor }) => ({ id, name: name.slice(0, CLASSIFY_TEXT_MAX), vendor: vendor?.slice(0, CLASSIFY_TEXT_MAX) ?? null })) },
    signal: AbortSignal.timeout(CLASSIFY_TIMEOUT),
  })
  if (error || !data || !Array.isArray(data.results)) throw new Error('分類失敗')
  const asked = new Set(foods.map((f) => f.id))
  const out = new Map<number, FoodCategory>()
  for (const r of data.results as { id?: unknown; category?: unknown }[]) {
    if (typeof r?.id === 'number' && asked.has(r.id) && !out.has(r.id)) out.set(r.id, normalizeCategory(r.category))
  }
  return [...out].map(([id, category]) => ({ id, category }))
}

/** 額度查詢的回應形狀（與 read-label handler 的 AiCredits 同一份）。單位是 OpenRouter 的美元；null＝上游沒給。 */
export interface AiCredits {
  total_credits: number | null
  total_usage: number | null
  usage_daily: number | null
  usage_monthly: number | null
  limit_remaining: number | null
}

const CREDITS_TIMEOUT = 15_000

/** 設定頁的「AI 額度」：read-label 的額度模式代查 OpenRouter，key 不離開伺服器。回應是外部資料，逐欄驗型別。 */
export async function getAiCredits(): Promise<AiCredits> {
  const { data, error } = await supabase.functions.invoke<Record<string, unknown>>('read-label', {
    body: { credits: true },
    signal: AbortSignal.timeout(CREDITS_TIMEOUT),
  })
  if (error || !data || typeof data !== 'object') throw new Error('讀不到額度')
  const n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null)
  return {
    total_credits: n(data.total_credits),
    total_usage: n(data.total_usage),
    usage_daily: n(data.usage_daily),
    usage_monthly: n(data.usage_monthly),
    limit_remaining: n(data.limit_remaining),
  }
}
