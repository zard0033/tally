/* fetch stub + session seed，裝在 page.addInitScript——保證在任何 navigation／互動之前
   window.fetch 已經被換掉、localStorage 已經種好 session，不會有真實請求打中正式 Supabase。

   安全紅線（委派指示明講的那條)：這環境的 page.route() 完全不攔截，唯一可靠的擋法是
   在 init script 裡自己換 window.fetch。任何打到 supabase.co 但不是 /rest/v1/ 的請求
   （尤其 /auth/v1/token 這類）一律擋下記錄，不放行——零真實網路請求的斷言就是靠
   __blocked 這個陣列撐起來的，不是「沒看到報錯就當作沒發生」。

   storageKey 格式 sb-<project-ref>-auth-token 是 supabase-js 的預設值（ref 從
   SUPABASE_URL 的子網域取出），抄自 src/lib/config.ts；那邊的 URL 一旦換專案，
   下面的 SUPABASE_REF 常數要跟著改。 */
import type { Page } from '@playwright/test'
import type { FIX as FixType } from './fixtures'

const SUPABASE_REF = 'bpnucfejoiazmsnsuzdb' // 同步自 src/lib/config.ts 的 SUPABASE_URL
const STORAGE_KEY = `sb-${SUPABASE_REF}-auth-token`

export interface StubOptions {
  /** intake 查詢（listIntake）的人工延遲，只用來量「無感切日期」的實際毫秒數；
   *  不設就是 0——其餘測試不需要真的等這段時間。 */
  intakeDelayMs?: number
  /** 認證端點（/auth/v1/）的行為。**設了就會種一個已過期的 session**——讓 supabase-js 非打
   *  refresh 不可，不然根本走不到這條路徑。測試中途可改 `window.__authMode` 模擬後端恢復。
   *   - down：TypeError('Load failed')——Safari 的原文，跟 DNS 被撤時 fetch 的反應一致
   *   - hang：連上了但永不回應（fetch 不 reject，getSession 不 settle）
   *   - ok：回一個新的合法 session
   *   - revoked：400 refresh_token_not_found（refresh token 已被撤銷）
   *  全部都記進 __blocked——這些仍是「沒有放行到真實網路」。rest/v1 不受影響。 */
  authMode?: AuthMode
  /** 種一份**缺 user 欄位**的 session——App 的 parseStoredSession 認不得它，會退回原本的
   *  getSession() 開機流程（由 supabase-js 自己判斷；它只要求 access_token／refresh_token／
   *  expires_at 三欄）。用來守那條退路：本機 session 一般會走離線快速路徑（v2.51），
   *  開機畫面的慢態／連不上後端只剩這條走得到。要搭配 authMode（過期才會觸發 refresh）。 */
  unparseableSession?: boolean
  /** 資料請求（/rest/v1/）全部連不上、認證端點照常——模擬「token 有效但沒網路」（一小時內再開 App）。
   *  跟 authMode 不同：不種過期 session，所以不會走離線優先那條。測試中途改 `window.__dataDown` 模擬網路回來。 */
  dataDown?: boolean
  /** 餐建議的回看查詢回 500。要從開機就失敗才需要這個選項；測試中途改 `window.__repeatFail` 模擬恢復。 */
  repeatFail?: boolean
  /** 回推估算的區間查詢（eaten_on,kcal,meal,qty 四欄）回 500。v2.143 起開 App 就查，要從開機就失敗才需要這個選項；
   *  測試中途改 `window.__kcalFail` 只影響之後的查詢（例如存體重後重算）。月份小點走同一形狀，一起失敗。 */
  kcalFail?: boolean
  /** 體重「清單」查詢（limit≠1）從開機就回 500（同 `window.__weightListFail`）：開 App 就抓清單（v2.196），開完再設來不及。 */
  weightListFail?: boolean
  /** profile 的寫入從開機就回 500（`__rejectWrite.profile`，不落地）：週檢查開 App 就送，開完再設來不及（v2.196）。 */
  profileWriteFail?: boolean
  /** 區間查詢（同 kcalFail 那一支）從開機就停住，等 `window.__kcalRelease()` 才回：造「這週還在讀」（v2.165）。 */
  kcalHold?: boolean
  /** intake 寫入真的落地（預設不落地）：由 fix.intake／intakeYday／repeatWindow 起頭，POST 與 DELETE 改得到
   *  之後的 GET，驗「寫入後重撈」「復原」「切走切回不復活」用。PATCH 不落地。 */
  intakePersist?: boolean
  /** 開機就要停住的日期（見 __holdIntake）：開機時的預取測試來不及從外面設。 */
  holdIntake?: string[]
  /** 類型分類（read-label 的分類模式）的回應，見 __classify。不設＝每次都回 502：背景補判失敗是無聲的、
   *  也不寫任何東西，既有測試（新增食物會觸發補判）的寫入計數因此不受影響。 */
  classify?: ClassifyStub
  /** 店家店類（stores，段 2 甲）的讀取回 404「表不存在」（還沒跑 DDL 的樣子）。不設＝回 fix.stores（沒有就空）。 */
  storesFail?: boolean
  /** 店家的舊名字欄（stores.aliases，段 3a）還沒建：select 帶 aliases 就回 400「欄位不存在」（DDL 沒跑的樣子），只讀 name,kind 照常。 */
  storesAliasFail?: boolean
  /** 改店（rpc rename_store，段 3a）照資料庫那支落地：店家列、舊名字、食物與紀錄的店家都改，之後重讀讀得到改過的。不設＝只記 __writes。 */
  renamePersist?: boolean
  /** 改店（rpc rename_store）送成功之後，foods 的讀取回 400（不用 5xx：postgrest-js 會退避重試好幾秒）：「改好了但畫面重讀失敗」那條路。 */
  refreshFailAfterRename?: boolean
  /** 記一筆的近 60 天紀錄（listRecentIntake）回 500。 */
  recentFail?: boolean
  /** 自己加的選項（mod_groups／mod_options，段 3b）的讀取回 404「表不存在」：表讀不到時 App 照 3a（不出「＋ 加選項」、自訂代碼照留）。
   *  不設＝讀 fix.modGroups／fix.modOptions（沒有就空），寫入落地、之後重讀讀得到。 */
  modFail?: boolean
  /** 料單兩台同時建：第一次讀料單（scope=eq.pick）回空、同一刻另一台建好了一組（id 499），接著這一台的 POST 撞唯一索引 409／23505，重讀拿到那一組。 */
  pickRace?: boolean
}

/** ok＝依品名查 categories 回類型（查不到回「其他」）；fail＝502。delayMs 造「補判還在路上」。 */
export interface ClassifyStub {
  mode: 'ok' | 'fail'
  categories?: Record<string, string>
  delayMs?: number
}

export type AuthMode = 'down' | 'hang' | 'ok' | 'revoked'

/** today 所在那週的週一（本地時區，同 src/lib/dates.ts 的 mondayOf；e2e 不從 src 匯入）。 */
export function mondayOfIso(iso: string): string {
  const d = new Date(`${iso}T12:00:00`)
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7))
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

/** 週快照的預設（spec「上游重做」第 8 條，v2.196）：profile 沒寫 plan_week 這一欄時，當成本週的週檢查已經跑過、
 *  快照＝最新一筆體重與體脂——跟 v2.196 以前「目標照最新一筆」算出同一個數，既有測試的數字與寫入次數不變。
 *  要驗週檢查本身（開 App 就寫快照、調維持熱量）的測試在 profile 明寫 `plan_week: null`（或上一週的週一），就不補。
 *  沒有體重時不補：週檢查本來就跑不了。 */
function withWeekSnapshot(fix: typeof FixType, today: string): typeof FixType {
  const p = fix.profile[0] as Record<string, unknown> | undefined
  if (!p || 'plan_week' in p) return fix
  const latest = [...(fix.weight as { measured_on: string; weight_kg: unknown; body_fat_pct?: unknown }[])].sort((a, b) =>
    b.measured_on.localeCompare(a.measured_on),
  )[0]
  if (!latest) return fix
  const fat = Number(latest.body_fat_pct)
  const snap = {
    plan_week: mondayOfIso(today),
    plan_weight_kg: Number(latest.weight_kg),
    plan_body_fat_pct: latest.body_fat_pct != null && fat > 0 ? fat : null,
    tdee_catching_up: false,
  }
  return { ...fix, profile: [{ ...p, ...snap }, ...fix.profile.slice(1)] } as typeof FixType
}

export async function seedFetchStub(
  page: Page,
  fix: typeof FixType,
  today: string,
  userId: string,
  opts: StubOptions = {},
): Promise<void> {
  await page.addInitScript(
    ({ fix, today, userId, storageKey, intakeDelayMs, authMode, unparseableSession, dataDown, repeatFail, kcalFail, weightListFail, profileWriteFail, kcalHold, intakePersist, holdIntake, classify, storesFail, storesAliasFail, renamePersist, refreshFailAfterRename, recentFail, modFail, pickRace }) => {
      const stored: Record<string, unknown> = {
        access_token: 'stub-token',
        refresh_token: 'stub-refresh',
        expires_at: Math.floor(Date.now() / 1000) + (authMode ? -3600 : 3600),
        expires_in: 3600,
        token_type: 'bearer',
        user: {
          id: userId,
          aud: 'authenticated',
          email: 'stub@example.com',
          app_metadata: {},
          user_metadata: {},
          created_at: new Date().toISOString(),
        },
      }
      if (unparseableSession) delete stored.user
      localStorage.setItem(storageKey, JSON.stringify(stored))

      const w = window as unknown as {
        __writes: { path: string; table: string; method: string; body: unknown; prefer?: string }[]
        __allFetches: string[]
        __blocked: string[]
        __intakeCalls: string[] // 每次 listIntake(date) 打中的日期，依序累積，量快取/計次用
        /* 一次性寫入失敗注入。測試在畫面上設好狀態後把它設起來，下一個符合的寫入回 500
         * 並自動清空——用來驗「失敗訊息怎麼呈現／有沒有殘留」這類只有失敗路徑才走得到的
         * 分支。page.route() 在這個環境完全不攔截（見檔頭），所以只能從 stub 內部注入。 */
        __failNext: { table: string; method: string } | null
        /* 持久的寫入拒絕：table → HTTP 狀態碼，該表的**每一個**非 GET 請求都回這個碼（不自動清空）。
         * 跟 __failNext 的差別：那個是一次性 500（transient），這個用來造 4xx（409／403＝rejected、
         * 401＝auth）——佇列對 4xx 不會自己好，要持續拒絕才驗得到「卡住了怎麼辦」那條路徑。 */
        __rejectWrite: Record<string, number> | null
        /* 非 GET 請求記錄後延遲這麼久才回應：造「前一筆還在路上」。 */
        __writeDelayMs: number
        /* 拍照辨識（read-label Edge Function）的回應控制。**預設 null＝比照其他非 rest/v1 的
         * 請求擋下來並記進 __blocked**，測試要用才明確打開——不讓「忘了設」變成靜默放行。
         * delayMs 是讓測試有時間在辨識途中操作畫面（例如打字），那正是 stale closure 那類
         * bug 唯一現形的時機。 */
        __scan: { mode: 'ok' | 'fail'; body?: unknown; delayMs?: number } | null
        /* 分類模式的回應控制（見 StubOptions.classify），測試中途可改。__classifyCalls＝每次送來的 foods。 */
        __classify: ClassifyStub
        __classifyCalls: { id: number; name: string; vendor: string | null }[][]
        /* 額度查詢（read-label 的 `credits: true`，設定頁的 AI 額度）。null＝回 502（設定頁顯示「讀不到額度」）；
           測試中途可改。__creditsCalls＝打了幾次。 */
        __credits: Record<string, unknown> | null
        __creditsCalls: number
        /* 估一筆（read-label 的 `mode: 'estimate'`）。null＝回 502；測試中途可改。__estimateCalls＝每次送來的 text。 */
        __estimate: { mode: 'ok' | 'fail'; body?: unknown; delayMs?: number } | null
        __estimateCalls: string[]
        /* 估一筆的修正（read-label 的 `mode: 'estimate-fix'`，v2.151）。null＝回 502；__estimateFixCalls＝每次送來的整個 body。 */
        __estimateFix: { mode: 'ok' | 'fail'; body?: unknown; delayMs?: number } | null
        __estimateFixCalls: Record<string, unknown>[]
        /* 分類與辨識送來的整個 body，依序記下（驗不帶多餘欄位）。 */
        __readLabelBodies: Record<string, unknown>[]
        /* 認證端點行為（見 StubOptions.authMode）。null＝一般測試，/auth/v1/ 走下面那道總擋。 */
        __authMode: AuthMode | null
        /* 設 true＝資料請求連不上（見 StubOptions.dataDown）。 */
        __dataDown: boolean
        /* 設 true＝實測維持熱量卡的區間查詢回 500，驗「讀不到記錄」那條。 */
        __kcalFail: boolean
        /* 設 true＝體重「清單」查詢（limit≠1）回 500；開機讀最新一筆（limit=1）照常。清單查詢不只設定頁那份：
           回推維持熱量（useMaintenanceEstimate）與體重趨勢頁撈的也會一起失敗——用在每日目標頁「讀不到清單退回最近一次」那條。 */
        __weightListFail: boolean
        /* 區間查詢要回的列，蓋掉 fix.kcalWindow：測試中途換帳號用。 */
        __kcalWindow: { eaten_on: string; qty: number; kcal: number; meal: string }[] | null
        /* 有值時區間查詢等它 resolve 才回，用來造「查詢在飛」。要回哪一份在等之前就決定了（查詢送出當下的帳號）。 */
        __kcalHold: Promise<void> | null
        __kcalRelease: () => void
        /* 設 true＝餐建議的回看查詢回 500（見 StubOptions.repeatFail）。 */
        __repeatFail: boolean
        /* 餐建議的回看查詢回應過幾次（要回應前才 +1），斷言「失敗了也沒事」要等到它。 */
        __repeatServed: number
        /* 當日清單查詢的一次性注入（intakePersist 才有），放這個日期進去、用掉就清：
           __holdIntake＝快照在收到當下就定了、停住等 __releaseIntake() 才回，造「舊 GET 在寫入之後才落地」；
           __failIntake＝回 500，造「寫入成功但重撈失敗」（postgrest-js 只重試 503／520，所以 500 只打一次）。 */
        __holdIntake: Set<string>
        __heldIntake: (() => void)[]
        __releaseIntake: () => void
        __failIntake: Set<string>
        /* __dropIntake＝這個日期的下一次當日清單查詢斷一次網（丟 TypeError，跟真的斷線同一種錯），用掉就清：
           造「寫入成功、重撈剛好碰到網路抖一下」。postgrest-js 會重試這種錯，所以只有開了重試的查詢撐得過去（v2.128）。 */
        __dropIntake: Set<string>
      }
      w.__authMode = authMode
      w.__dataDown = dataDown
      w.__repeatFail = repeatFail
      w.__repeatServed = 0
      w.__holdIntake = new Set(holdIntake)
      w.__heldIntake = []
      w.__releaseIntake = () => w.__heldIntake.splice(0).forEach((release) => release())
      w.__failIntake = new Set()
      w.__dropIntake = new Set()
      w.__kcalFail = kcalFail
      w.__weightListFail = weightListFail
      w.__kcalWindow = null
      w.__kcalRelease = () => {}
      w.__kcalHold = kcalHold
        ? new Promise<void>((resolve) => {
            w.__kcalRelease = () => {
              w.__kcalHold = null
              resolve()
            }
          })
        : null
      w.__writes = []
      w.__allFetches = []
      w.__blocked = []
      w.__intakeCalls = []
      w.__failNext = null
      w.__rejectWrite = profileWriteFail ? { profile: 500 } : null
      w.__writeDelayMs = 0
      w.__scan = null
      w.__classify = classify
      w.__classifyCalls = []
      w.__credits = null
      w.__creditsCalls = 0
      w.__estimate = null
      w.__estimateCalls = []
      w.__estimateFix = null
      w.__estimateFixCalls = []
      w.__readLabelBodies = []

      const json = (body: unknown, status = 200) =>
        new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

      // 昨天，只給「undo 跨日期」的 intake 查詢分流用（跟 e2e/fixtures.ts 的 YDAY 算法一致）
      const yday = (() => {
        const [y, mo, d] = today.split('-').map(Number)
        const dt = new Date(y, mo - 1, d - 1)
        const p = (n: number) => String(n).padStart(2, '0')
        return `${dt.getFullYear()}-${p(dt.getMonth() + 1)}-${p(dt.getDate())}`
      })()

      /* intakePersist 的假資料表。fix.intake／intakeYday 沒有 eaten_on，由這裡依日期蓋上。 */
      let intakeStore: Record<string, unknown>[] = intakePersist
        ? [
            ...fix.intake.map((r) => ({ ...r, eaten_on: today })),
            ...fix.intakeYday.map((r) => ({ ...r, eaten_on: yday })),
            ...fix.repeatWindow,
          ]
        : []
      let nextIntakeId = 900
      /* 組 foods 關聯：先查 fix.foods，查不到再查 repeatWindow 同 food_id 的列（不在食品庫、只在回看資料裡的食物）。
         food_id 空的紀錄（段 2 乙：只記熱量、半份、食物刪了）沒有關聯，同 PostgREST 回 null。 */
      const intakeFoodsJoin = (foodId: unknown) => {
        if (foodId == null) return null
        // 先查 foodStore：它一開始就是 fix.foods 的副本，再加上測試中新建的
        const food = foodStore.find((f) => f.id === foodId) ?? (fix.foods as Record<string, unknown>[]).find((f) => f.id === foodId)
        if (food) return { name: food.name, vendor: food.vendor, category: food.category ?? null }
        return fix.repeatWindow.find((r) => r.food_id === foodId)?.foods ?? null
      }
      /* 刪掉的食物（段 2 乙）：之後的 foods GET 不再回它。 */
      const deletedFoodIds = new Set<number>()

      /* foods 的寫入落地處，只給類型補判用：未分類查詢（`category=is.null`）從這裡篩，PATCH 依同樣的條件
         只動符合的列（「手動改過的不被覆蓋」靠它），POST 的新食物也放進來。一般的 foods GET 照舊回 fix.foods，
         既有測試的資料不變。 */
      let foodStore = (fix.foods as Record<string, unknown>[]).map((f) => ({ ...f }))
      /** rename_store 送過了沒（refreshFailAfterRename 看它） */
      let renamedOnce = false
      // 新建食物的 id：第一筆仍是 999（既有測試斷言它），之後遞增——估一筆一次會建好幾筆
      let nextFoodId = 999
      const foodFilter = (qs: URLSearchParams) => {
        const idParam = qs.get('id') ?? ''
        const ids = idParam.startsWith('in.(') ? idParam.slice(4, -1).split(',').map(Number) : idParam ? [Number(idParam.replace(/^eq\./, ''))] : null
        return (f: Record<string, unknown>) =>
          (ids === null || ids.includes(f.id as number)) &&
          (qs.get('category') !== 'is.null' || f.category == null) &&
          (qs.get('category_manual') !== 'eq.false' || !f.category_manual)
      }

      /* 自己加的選項（段 3b）的假資料表：由 fix.modGroups／modOptions 起頭（沒有就空），寫入落地。
         id 從 500 起遞增；created_at 每建一列往後 1 秒（同名取新加的要分得出先後）；料單一人一組（部分唯一索引）照擋 23505。 */
      const mf = fix as { modGroups?: Record<string, unknown>[]; modOptions?: Record<string, unknown>[] }
      let modGroups = (mf.modGroups ?? []).map((r) => ({ ...r }))
      let modOptions = (mf.modOptions ?? []).map((r) => ({ ...r }))
      let nextModId = 500
      let modClock = Date.parse('2026-12-14T00:00:00Z')
      const modStamp = () => new Date((modClock += 1000)).toISOString()
      let raced = false
      ;(window as unknown as { __modLib: () => unknown }).__modLib = () => ({ groups: modGroups, options: modOptions })

      /* meal_skip（這餐沒吃，v2.165）的假資料表：由 fix.mealSkip 起頭（沒有就空），寫入落地。 */
      let skipStore: { eaten_on: string; meal: string }[] = [...(((fix as { mealSkip?: { eaten_on: string; meal: string }[] }).mealSkip) ?? [])]
      ;(window as unknown as { __mealSkips: () => { eaten_on: string; meal: string }[] }).__mealSkips = () => [...skipStore]

      const real = window.fetch.bind(window)
      // @ts-expect-error — 刻意覆寫全域 fetch，型別對不上是預期的
      window.fetch = async (input: RequestInfo | URL, opts: RequestInit = {}) => {
        /* 真的 fetch 收到已 abort 的 signal 會立刻 reject。這支 stub 原本不看 signal，於是 App 的
           `AbortSignal.timeout(8000)` 在測試裡形同虛設——「請求在被放行前就已逾時」這類失敗形態
           （v2.51 離線開機被 review 抓到的卡死）整個走不到。 */
        if (opts.signal?.aborted) throw opts.signal.reason ?? new DOMException('The operation was aborted.', 'AbortError')
        const u = typeof input === 'string' ? input : input instanceof URL ? input.toString() : (input as Request).url
        w.__allFetches.push(u)

        /* 拍照辨識：排在下面那道總擋之前，但**沒設 __scan 就一樣落回去被擋**，
           所以「測試忘了打開」不會靜默變成放行。 */
        /* 分類模式：body 帶 foods。排在拍照辨識之前（同一個網址）。 */
        if (u.includes('/functions/v1/read-label')) {
          let sent: { foods?: { id: number; name: string; vendor: string | null }[]; credits?: boolean; model?: string; image?: string; mode?: string; text?: string } = {}
          try {
            sent = JSON.parse(String(opts.body ?? '{}'))
          } catch {
            sent = {}
          }
          if (sent.credits === true) {
            w.__creditsCalls++
            return w.__credits ? json(w.__credits) : json({ error: '辨識失敗' }, 502)
          }
          if (sent.mode === 'estimate-fix') {
            w.__estimateFixCalls.push(sent as Record<string, unknown>)
            const e = w.__estimateFix
            if (e?.delayMs) await new Promise((r) => setTimeout(r, e.delayMs))
            return e && e.mode === 'ok' ? json(e.body) : json({ error: '辨識失敗' }, 502)
          }
          if (sent.mode === 'estimate') {
            w.__estimateCalls.push(String(sent.text))
            const e = w.__estimate
            if (e?.delayMs) await new Promise((r) => setTimeout(r, e.delayMs))
            return e && e.mode === 'ok' ? json(e.body) : json({ error: '辨識失敗' }, 502)
          }
          if (sent.foods || sent.image) w.__readLabelBodies.push(sent)
          if (sent.foods) {
            w.__classifyCalls.push(sent.foods)
            const c = w.__classify
            if (c.delayMs) await new Promise((r) => setTimeout(r, c.delayMs))
            if (c.mode === 'fail') return json({ error: '辨識失敗' }, 502)
            return json({ results: sent.foods.map((f) => ({ id: f.id, category: c.categories?.[f.name] ?? '其他' })) })
          }
        }

        if (u.includes('/functions/v1/read-label') && w.__scan) {
          const s = w.__scan
          if (s.delayMs) await new Promise((r) => setTimeout(r, s.delayMs))
          return s.mode === 'fail' ? json({ error: '辨識失敗' }, 502) : json(s.body)
        }

        if (w.__authMode && u.includes('/auth/v1/')) {
          w.__blocked.push(u)
          switch (w.__authMode) {
            case 'down':
              throw new TypeError('Load failed')
            case 'hang':
              return new Promise<Response>(() => {})
            case 'revoked':
              return json(
                { code: 400, error_code: 'refresh_token_not_found', msg: 'Invalid Refresh Token: Refresh Token Not Found' },
                400,
              )
            case 'ok':
              return json({
                access_token: 'stub-token-2',
                refresh_token: 'stub-refresh-2',
                expires_in: 3600,
                token_type: 'bearer',
                user: {
                  id: userId,
                  aud: 'authenticated',
                  email: 'stub@example.com',
                  app_metadata: {},
                  user_metadata: {},
                  created_at: new Date().toISOString(),
                },
              })
          }
        }

        /* 'down'＝整條網路斷了（DNS 被撤、飛航模式），不只認證端點：資料 REST 一樣連不上。
           只斷 /auth/v1/ 的話，supabase-js 放棄 refresh 後會拿 anon key 繼續發請求、而這裡的 REST
           照常回資料，「離線」在 stub 裡自己痊癒了——真網路斷時不會（離線提示測試的前提）。 */
        if ((w.__authMode === 'down' || w.__dataDown) && u.includes('/rest/v1/')) throw new TypeError('Load failed')

        if (u.includes('supabase.co') && !u.includes('/rest/v1/')) {
          w.__blocked.push(u)
          return new Response(JSON.stringify({ message: 'blocked by e2e stub: ' + u }), { status: 599 })
        }
        if (!u.includes('/rest/v1/')) return real(input as RequestInfo, opts)

        const path = u.split('/rest/v1/')[1] ?? ''
        const table = path.split('?')[0]
        const method = (opts.method || 'GET').toUpperCase()

        if (method !== 'GET') {
          let body: unknown = null
          try {
            body = opts.body ? JSON.parse(String(opts.body)) : null
          } catch {
            body = opts.body ?? null
          }
          w.__writes.push({ path, table, method, body, prefer: new Headers(opts.headers).get('prefer') ?? '' })

          if (w.__writeDelayMs) {
            // 失敗要在送出當下判定，不然 __failNext 會被延遲中的下一筆搶走
            const failing = w.__failNext?.table === table && w.__failNext.method === method
            if (failing) w.__failNext = null
            await new Promise((r) => setTimeout(r, w.__writeDelayMs))
            if (failing) return json({ message: '模擬的寫入失敗' }, 500)
          }

          // 記錄在前、判失敗在後：要能斷言「確實送出了，但伺服器回錯」
          if (w.__failNext && w.__failNext.table === table && w.__failNext.method === method) {
            w.__failNext = null
            return json({ message: '模擬的寫入失敗' }, 500)
          }

          const rejected = w.__rejectWrite?.[table]
          if (rejected) return json({ code: rejected === 409 ? '23503' : 'PGRST000', message: '模擬的拒絕' }, rejected)

          /* 量法斷點的開關（v2.138，setWeightBreak）：以 measured_on 定位、落地到 fix.weight，之後重撈讀得到 */
          if (table === 'weight' && method === 'PATCH') {
            const on = new URL(u).searchParams.get('measured_on')?.replace(/^eq\./, '') ?? null
            const hit = (fix.weight as Record<string, unknown>[]).filter((row) => row.measured_on === on)
            for (const row of hit) Object.assign(row, body as Record<string, unknown>)
            // setWeightBreak 帶 select 回改到的列，一列都沒有就報錯
            return json(hit.map((row) => ({ measured_on: row.measured_on })))
          }
          // 每日目標存完不重撈，但之後的 load（例如存體重）會讀 profile：不落地就讀回舊值
          if (table === 'profile' && method === 'PATCH') {
            Object.assign(fix.profile[0], body as Record<string, unknown>)
            return new Response(null, { status: 204 })
          }
          if (table === 'foods' && method === 'POST') {
            const rec = Array.isArray(body) ? body[0] : body
            // 資料庫的預設值：還沒分類、沒手動改過；來源未標、沒別名、不知道幾克（2026-11-22 三欄）
            const created = { id: nextFoodId++, category: null, category_manual: false, verified: false, aliases: [], ...(rec as Record<string, unknown>) }
            foodStore.push(created)
            return json([created], 201)
          }
          if (table === 'foods' && method === 'PATCH') {
            const qs = new URL(u).searchParams
            const hit = foodFilter(qs)
            const touched = foodStore.filter(hit).map((f) => f.id)
            foodStore = foodStore.map((f) => (hit(f) ? { ...f, ...(body as Record<string, unknown>) } : f))
            // .select('id') 要拿到真的寫到的列；就地編輯沒有 select，照舊 204
            if (qs.has('select')) return json(touched.map((id) => ({ id })))
            return new Response(null, { status: 204 })
          }
          /* 刪食物（段 2 乙，v2.185）：比照線上的 BEFORE DELETE trigger＋on delete set null——指著它的紀錄（intakePersist 的假資料表）
             抄進品名、類型、店家（已有值的不蓋），food_id 與關聯清成 null。送出與否看 __writes。 */
          if (table === 'foods' && method === 'DELETE') {
            const id = Number(new URL(u).searchParams.get('id')?.replace(/^eq\./, ''))
            const gone = foodStore.find((f) => f.id === id) ?? (fix.foods as Record<string, unknown>[]).find((f) => f.id === id)
            deletedFoodIds.add(id)
            foodStore = foodStore.filter((f) => f.id !== id)
            if (gone) {
              intakeStore = intakeStore.map((r) =>
                r.food_id === id
                  ? { ...r, food_id: null, foods: null, name: r.name ?? gone.name, category: r.category ?? gone.category ?? null, vendor: r.vendor ?? gone.vendor ?? null }
                  : r,
              )
            }
            return new Response(null, { status: 204 })
          }
          /* 自己加的選項（段 3b）：POST 回寫進去的列（.single() 要物件），PATCH 照 id=eq／in 改 */
          if (table === 'mod_groups' || table === 'mod_options') {
            const one = (new Headers(opts.headers).get('accept') ?? '').includes('vnd.pgrst.object')
            const qs = new URL(u).searchParams
            const idq = qs.get('id') ?? ''
            const ids = idq.startsWith('in.(') ? idq.slice(4, -1).split(',').map(Number) : idq ? [Number(idq.replace(/^eq\./, ''))] : []
            if (method === 'POST') {
              const rows = (Array.isArray(body) ? body : [body]) as Record<string, unknown>[]
              if (table === 'mod_groups' && rows.some((r) => r.scope === 'pick') && modGroups.some((g) => g.scope === 'pick')) {
                return json({ code: '23505', message: 'duplicate key value violates unique constraint "mod_groups_one_pick"' }, 409)
              }
              const added = rows.map((r) => ({ deleted_at: null, ...(table === 'mod_options' ? { factor: null, kcal: null, protein: null, fat: null, carb: null, verified: false, sort: 0 } : {}), ...r, id: nextModId++, created_at: modStamp() }))
              if (table === 'mod_groups') modGroups.push(...added)
              else modOptions.push(...added)
              return json(one ? added[0] : added, 201)
            }
            if (method === 'PATCH') {
              const patch = (row: Record<string, unknown>) => (ids.includes(row.id as number) ? { ...row, ...(body as Record<string, unknown>) } : row)
              if (table === 'mod_groups') modGroups = modGroups.map(patch)
              else modOptions = modOptions.map(patch)
              return new Response(null, { status: 204 })
            }
          }
          if (table === 'rpc/rename_store') renamedOnce = true
          /* 改店（段 3a）：renamePersist 時比照 rename_store——舊寫法的店家列刪掉、寫法與舊列的舊名字帶到新列，食物與紀錄的店家換成新名字 */
          if (table === 'rpc/rename_store' && renamePersist) {
            const { old_names, new_name, new_kind } = body as { old_names: string[]; new_name: string; new_kind: string | null }
            const olds = new Set(old_names)
            const fs = fix as { stores?: { name: string; kind: string; aliases?: string[] }[]; foodRecords?: { vendor: string | null }[] }
            const stores = fs.stores ?? []
            const into = stores.find((s) => s.name === new_name)
            const carried = [...new Set([...old_names, ...stores.filter((s) => olds.has(s.name) || s.name === new_name).flatMap((s) => s.aliases ?? [])])].filter((x) => x !== new_name)
            fs.stores = [...stores.filter((s) => !olds.has(s.name) && s.name !== new_name), { name: new_name, kind: new_kind ?? into?.kind ?? '', aliases: carried }]
            foodStore = foodStore.map((f) => (olds.has(f.vendor as string) ? { ...f, vendor: new_name } : f))
            fix.foods = (fix.foods as Record<string, unknown>[]).map((f) => (olds.has(f.vendor as string) ? { ...f, vendor: new_name } : f)) as typeof fix.foods
            if (fs.foodRecords) fs.foodRecords = fs.foodRecords.map((r) => (r.vendor && olds.has(r.vendor) ? { ...r, vendor: new_name } : r))
            return new Response(null, { status: 204 })
          }
          if (table === 'intake' && intakePersist) {
            if (method === 'PATCH') {
              const id = Number(new URL(u).searchParams.get('id')?.replace(/^eq\./, ''))
              intakeStore = intakeStore.map((r) => (r.id === id ? { ...r, ...(body as Record<string, unknown>) } : r))
              return new Response(null, { status: 204 })
            }
            if (method === 'POST') {
              // 同一批的 created_at 相同（比照 DB 的交易時間），時間軸順序要靠 id
              const created_at = new Date().toISOString()
              const rows = (Array.isArray(body) ? body : [body]) as Record<string, unknown>[]
              const added = rows.map((r) => ({ ...r, id: nextIntakeId++, created_at, foods: intakeFoodsJoin(r.food_id) }))
              intakeStore.push(...added)
              return json(added.map(({ id }) => ({ id })), 201)
            }
            if (method === 'DELETE') {
              // new URL 已解碼：.in() 送的是 id=in.%281%2C2%29
              const filter = new URL(u).searchParams.get('id') ?? ''
              const ids = (filter.startsWith('in.(') ? filter.slice(4, -1).split(',') : [filter.replace(/^eq\./, '')]).map(Number)
              intakeStore = intakeStore.filter((r) => !ids.includes(r.id as number))
              return new Response(null, { status: 204 })
            }
          }
          if (table === 'intake' && method === 'POST') {
            const rows = Array.isArray(body) ? body : [body]
            return json(
              rows.map((_, i) => ({ id: 900 + i })),
              201,
            )
          }
          /* 「這餐沒吃」（v2.165）：寫入落地，之後的 GET 讀得到。POST＝upsert（同一餐已有就略過），DELETE 以 eaten_on＋meal 定位。 */
          if (table === 'meal_skip') {
            if (method === 'POST') {
              for (const r of (Array.isArray(body) ? body : [body]) as { eaten_on: string; meal: string }[]) {
                if (!skipStore.some((s) => s.eaten_on === r.eaten_on && s.meal === r.meal)) skipStore.push({ eaten_on: r.eaten_on, meal: r.meal })
              }
              return new Response(null, { status: 201 })
            }
            if (method === 'DELETE') {
              const qs = new URL(u).searchParams
              const on = qs.get('eaten_on')?.replace(/^eq\./, '')
              const meal = qs.get('meal')?.replace(/^eq\./, '')
              skipStore = skipStore.filter((s) => !(s.eaten_on === on && s.meal === meal))
              return new Response(null, { status: 204 })
            }
          }
          return new Response(null, { status: 204 })
        }

        if (table === 'profile') return json(fix.profile)
        // 店家店類（段 2 甲）：fix.stores 起頭（沒有就空），段 3a 起列上可帶 aliases（舊名字）；寫入（學店類、改店、拿掉舊名字）不落地，看 __writes
        if (table === 'stores') {
          if (storesFail) return json({ code: 'PGRST205', message: "Could not find the table 'public.stores' in the schema cache" }, 404)
          if (storesAliasFail && /select=[^&]*aliases/.test(decodeURIComponent(path))) return json({ code: '42703', message: 'column stores.aliases does not exist' }, 400)
          // 照 select 回欄位（同 PostgREST）：退回只讀 name,kind 時不帶 aliases
          const withAliases = /select=[^&]*aliases/.test(decodeURIComponent(path))
          return json(((fix as { stores?: { name: string; kind: string; aliases?: string[] }[] }).stores ?? []).map(({ aliases, ...r }) => (withAliases && aliases ? { ...r, aliases } : r)))
        }
        if (table === 'mod_groups' || table === 'mod_options') {
          if (modFail) return json({ code: 'PGRST205', message: `Could not find the table 'public.${table}' in the schema cache` }, 404)
          if (table === 'mod_options') return json(modOptions)
          const scope = new URL(u).searchParams.get('scope')?.replace(/^eq\./, '')
          if (pickRace && !raced && scope === 'pick') {
            // 這一台讀到空的那一刻，另一台建好了料單
            raced = true
            modGroups.push({ id: 499, name: '自己加的料', choose: 'stack', base_label: null, scope: 'pick', food_id: null, scope_value: null, deleted_at: null, created_at: modStamp() })
            return json([])
          }
          return json(scope ? modGroups.filter((g) => g.scope === scope) : modGroups)
        }
        if (table === 'meal_skip') {
          const range = new URL(u).searchParams.getAll('eaten_on')
          const from = range.find((c) => c.startsWith('gte.'))?.slice(4) ?? ''
          const to = range.find((c) => c.startsWith('lte.'))?.slice(4) ?? '9999'
          return json(skipStore.filter((s) => s.eaten_on >= from && s.eaten_on <= to))
        }
        if (table === 'weight') {
          const limitQs = new URL(u).searchParams.get('limit')
          if (w.__weightListFail && limitQs !== '1') return json({ message: '模擬的讀取失敗' }, 500)
          /* 照資料庫的樣子排序、取筆數（最新一筆 limit=1、清單 limit=N 都是 measured_on 由新到舊）：
             v2.196 起目標用上週日以前的趨勢，夾具的先後順序不能再決定哪一筆算「最新」。 */
          const rows = [...(fix.weight as { measured_on: string }[])].sort((a, b) => b.measured_on.localeCompare(a.measured_on))
          return json(limitQs === null ? rows : rows.slice(0, Number(limitQs)))
        }
        if (table === 'foods') {
          if (refreshFailAfterRename && renamedOnce) return json({ message: '模擬的讀取失敗' }, 400)
          const qs = new URL(u).searchParams
          if (qs.get('category') === 'is.null') return json(foodStore.filter(foodFilter(qs)))
          return json((fix.foods as Record<string, unknown>[]).filter((f) => !deletedFoodIds.has(f.id as number)))
        }
        if (table === 'intake') {
          /* 實測維持熱量卡的區間查詢：認的是「select 欄位剛好是 eaten_on、qty、kcal、meal 這四個」，不認欄位順序
             （順序一換就會悄悄 fall through 到 history，卡片測試會為錯的原因紅）。v2.137 起它也要 meal（記完整＝午、晚餐都有記），
             所以不能再用「不含 meal」跟餐建議的回看查詢分開——那支還有 id、name、foods(...) 等欄位。
             stub 不看 filter，回整份 kcalWindow；測試要驗 filter 就讀 window.__allFetches。 */
          const selectCols = (/select=([^&]*)/.exec(decodeURIComponent(path))?.[1] ?? '').split(',')
          /* 食品庫「粗估」篩選的近 90 天查詢（listIntakeFoodKcal）：select 剛好是 food_id、kcal、qty。回 fix.foodKcal90（沒有就空），
             認 offset／limit（分頁停在空頁）。stub 不看 filter，要驗 eaten_on 讀 window.__allFetches。 */
          if ([...selectCols].sort().join(',') === 'food_id,kcal,qty') {
            const qs = new URL(u).searchParams
            const offset = Number(qs.get('offset') ?? 0)
            const limit = qs.get('limit') === null ? Infinity : Number(qs.get('limit'))
            return json(((fix as { foodKcal90?: unknown[] }).foodKcal90 ?? []).slice(offset, offset + limit))
          }
          /* 食品庫的全部紀錄（listIntakeStores，段 3a；取代段 2 乙只撈 food_id 的那支）：select 剛好是 food_id、vendor、eaten_on，不分日期。
             回 fix.foodRecords（沒有就用 intakePersist 的假資料表、再沒有就 fix.history），沒寫的欄補 null；認 offset／limit（分頁停在空頁）。 */
          if ([...selectCols].sort().join(',') === 'eaten_on,food_id,vendor') {
            const qs = new URL(u).searchParams
            const offset = Number(qs.get('offset') ?? 0)
            const limit = qs.get('limit') === null ? Infinity : Number(qs.get('limit'))
            const src = (fix as { foodRecords?: Record<string, unknown>[] }).foodRecords ?? (intakePersist ? intakeStore : fix.history)
            return json(src.map((r) => ({ food_id: r.food_id ?? null, vendor: r.vendor ?? null, eaten_on: r.eaten_on ?? null })).slice(offset, offset + limit))
          }
          if ([...selectCols].sort().join(',') === 'eaten_on,kcal,meal,qty') {
            if (w.__kcalFail) return json({ message: '模擬的讀取失敗' }, 500)
            // 認 offset／limit（分頁）：listIntakeKcal 會一頁頁翻到空頁才停，stub 若每頁都回整份就停不下來
            const qs = new URL(u).searchParams
            const offset = Number(qs.get('offset') ?? 0)
            const limit = qs.get('limit') === null ? Infinity : Number(qs.get('limit'))
            const kcalWindow = w.__kcalWindow ?? fix.kcalWindow
            if (w.__kcalHold) await w.__kcalHold
            return json(kcalWindow.slice(offset, offset + limit))
          }
          if (recentFail && selectCols.includes('meal') && !selectCols.includes('created_at') && path.includes('eaten_on=gte.')) return json({ message: '模擬的讀取失敗' }, 500)
          /* 餐建議的回看查詢：select 含 meal 與 created_at、且是區間條件。沒有這條會落到最下面回 fix.history，列沒有
             eaten_on，App 算建議時會崩。不記 __intakeCalls：那是給「當日清單打了幾次」計次用的。
             記一筆的近 60 天紀錄（listRecentIntake，v2.167）也是區間條件、也有 meal，但沒有 created_at——它落到最下面回 fix.history。 */
          if (selectCols.includes('meal') && selectCols.includes('created_at') && path.includes('eaten_on=gte.')) {
            w.__repeatServed++
            if (w.__repeatFail) return json({ message: '模擬的讀取失敗' }, 500)
            const range = new URL(u).searchParams.getAll('eaten_on')
            const from = range.find((c) => c.startsWith('gte.'))?.slice(4) ?? ''
            const to = range.find((c) => c.startsWith('lte.'))?.slice(4) ?? '9999'
            const source = intakePersist ? intakeStore : fix.repeatWindow
            return json(source.filter((r) => (r.eaten_on as string) >= from && (r.eaten_on as string) <= to))
          }
          // 有 eaten_on=eq＝當日清單查詢；比對日期。其餘＝listRecentIntake（記一筆的近 60 天紀錄），回 fix.history（stub 不看 filter）
          const m = /eaten_on=eq\.([\d-]+)/.exec(path)
          if (m) {
            w.__intakeCalls.push(m[1])
            if (w.__dropIntake.delete(m[1])) throw new TypeError('Load failed')
            if (intakeDelayMs) await new Promise((r) => setTimeout(r, intakeDelayMs))
            // 延遲期間才斷線：造「慢請求晚到才失敗」，開頭那道檢查攔不到
            if (intakeDelayMs && w.__dataDown) throw new TypeError('Load failed')
            if (intakePersist) {
              if (w.__failIntake.delete(m[1])) return json({ message: '模擬的讀取失敗' }, 500)
              const snapshot = intakeStore.filter((r) => r.eaten_on === m[1])
              if (w.__holdIntake.delete(m[1])) await new Promise<void>((release) => w.__heldIntake.push(release))
              return json(snapshot)
            }
            if (m[1] === today) return json(fix.intake)
            if (m[1] === yday) return json(fix.intakeYday)
            return json([])
          }
          /* intakePersist：記一筆讀得到這次測試裡剛寫進去的紀錄（「打全家出現上次在全家記的」要它），由新到舊 */
          if (intakePersist) {
            const by = (r: Record<string, unknown>) => `${String(r.eaten_on ?? '')}#${String(r.id ?? 0).padStart(9, '0')}`
            return json([...intakeStore].sort((a, b) => (by(a) < by(b) ? 1 : by(a) > by(b) ? -1 : 0)))
          }
          return json(fix.history)
        }
        return json([])
      }
    },
    {
      fix: withWeekSnapshot(fix, today),
      today,
      userId,
      storageKey: STORAGE_KEY,
      intakeDelayMs: opts.intakeDelayMs ?? 0,
      authMode: opts.authMode ?? null,
      unparseableSession: opts.unparseableSession ?? false,
      dataDown: opts.dataDown ?? false,
      repeatFail: opts.repeatFail ?? false,
      kcalFail: opts.kcalFail ?? false,
      weightListFail: opts.weightListFail ?? false,
      profileWriteFail: opts.profileWriteFail ?? false,
      kcalHold: opts.kcalHold ?? false,
      intakePersist: opts.intakePersist ?? false,
      holdIntake: opts.holdIntake ?? [],
      classify: opts.classify ?? { mode: 'fail' },
      storesFail: opts.storesFail ?? false,
      storesAliasFail: opts.storesAliasFail ?? false,
      renamePersist: opts.renamePersist ?? false,
      refreshFailAfterRename: opts.refreshFailAfterRename ?? false,
      recentFail: opts.recentFail ?? false,
      modFail: opts.modFail ?? false,
      pickRace: opts.pickRace ?? false,
    },
  )
}
