/* read-label 的安全外殼：先確認呼叫者是誰，通過了才把圖片轉給 OpenRouter 讀營養標示。
   第二個模式（2026-11-10，spec.md C 節「第三版」）：body 帶 `foods` 時改成純文字分類，替食物挑類型。
   第三個模式（2026-11-11，v2.128）：body 帶 `credits: true` 時代查 OpenRouter 額度給設定頁，只回數字。
   第四個模式（2026-11-13，spec.md A 節「用一句話記一餐」）：body 帶 `mode: 'estimate'` ＋ `text` 時估一句話裡每樣的熱量。
   所有模式的模型都由同一份 `AI_MODELS`（主模型＋備援）決定，見下方。
   存在的理由是 spec.md「安全（不可妥協）」——repo 是 public，辨識用的 API key 不能進前端 bundle，
   所以必須有一層「先確認呼叫者是誰、再動作」的後端代理。金鑰只活在這一層，
   而且**永遠不出現在任何回應裡**：上游的錯誤原文一律不轉發，只回固定字串。

   handler 與 index.ts 分開的唯一理由是可測試性：index.ts 碰 Deno 專屬 API（Deno.serve／Deno.env），
   本機沒有 Deno 也沒有 Docker 跑 `supabase functions serve`，把純邏輯留在這裡才驗得動
   （測試在同目錄 handler.test.ts，跟著專案既有的 `npx vitest run` 跑）。
   **本檔不得出現任何 Deno 專屬 API**，環境變數由 index.ts 讀好了傳進來。

   jose 用裸 specifier 匯入：Deno 那邊靠同目錄 deno.json 的 import map 對到 npm:jose，
   Node/vitest 那邊直接解析 node_modules——同一份原始碼兩個 runtime 都吃得下，不必為測試另開一份。
   選 jose 而不自己拆 JWT：簽章驗證、alg 混淆、exp 判讀這些密碼學細節有成熟實作就不手刻。 */
import { createLocalJWKSet, jwtVerify, type JSONWebKeySet } from 'jose'

/** 成功回傳的固定形狀（spec.md AC4）。值由模型輸出填，逐欄驗過才組出來。 */
export interface LabelReading {
  /** 包裝上的正式完整品名。**讀不到是 null，不是失敗**——理由見 parseReading。 */
  name: string | null
  basis: 'per_serving' | 'per_100g'
  serving_g: number | null
  kcal: number
  protein_g: number
  fat_g: number
  carb_g: number
}

/* CORS 白名單：正式站與本機 dev server（5500 綁死 OAuth 白名單，不可換）。
   **不用 `*`**——這支函式會拿使用者的 token 做事，放任何 origin 帶著 credential 打進來沒有正當用途。
   回應裡填的是這個陣列裡的常數，不是請求帶來的 Origin 字串。 */
const ALLOWED_ORIGINS = ['https://zard0033.github.io', 'http://localhost:5500']

/* OpenRouter 的 OpenAI 相容端點。提示詞照抄 dev-flow 校準階段在 qwen 上實測通過的那份（deepseek 只過合成標示，見 VISION_MODELS），
   兩條不可省的規則寫在提示詞裡：兩欄並列時一律讀「每份」、serving_g 沒印就填 null 不回推。 */
const OPENROUTER_URL = 'https://openrouter.ai/api/v1/chat/completions' // 等於 `${OPENROUTER_API}/chat/completions`
const OPENROUTER_API = 'https://openrouter.ai/api/v1'
/* **全站 AI 的唯一設定**（使用者 2026-11-11：全站統一成一份，主模型＋備援；v2.128）。順序＝主模型、備援
   （OpenRouter `models` 陣列：上一個回錯誤——含 429 限流——才換下一個，逾時不換）。v2.130 起前端不能選主模型
   （使用者 2026-11-12：不讓 qwen 當主模型，只剩一個選項就拿掉選單），請求帶 `model` 一律忽略。
   前端那份鏡像在 src/lib/aiModels.ts（設定頁顯示用；Edge Function 不能 import src），兩份由 handler.test.ts 比對。
   deepseek 在前（2026-11-11 線上 log）：qwen 只有阿里巴巴一家在供，分類第一天全被 429 擋光；qwen 一批 15 樣
   31–42 秒（會先想兩千多 token）、兩批超過函式的 45 秒逾時，deepseek 同樣 15 樣 2–14 秒、有三十幾家在供。
   分類準度：真實資料 82 樣兩個模型分錯的各有一兩樣，沒看出哪邊明顯差（使用者 2026-11-11 抽看）。 */
export const AI_MODELS = ['deepseek/deepseek-v4.1-flash', 'qwen/qwen3.7-flash'] as const
/* 讀得了營養標示的模型（主模型＋備援裡只留這些）。qwen 是 2026-08 三輪真實照片校準過的；deepseek 是使用者 2026-11-11
   決定換的——**只過了合成標示的冒煙測試**（雙欄、每份 320g，兩次六欄全中、1.5–3.7 秒；同一輪 qwen 一次全中一次 429），
   沒有真實照片校準（當初的照片不在 repo）。讀數一律是草稿、使用者送出前看得到，所以先換、真機遇到讀錯再回來。
   **加模型前先確認它吃圖**（OpenRouter `/models` 的 `input_modalities`）：2026-08 時 DeepSeek 全系列都不吃。 */
export const VISION_MODELS: readonly string[] = ['deepseek/deepseek-v4.1-flash', 'qwen/qwen3.7-flash']

/** 辨識用的那一串：主模型＋備援裡只留讀得了圖的。 */
const VISION_CHAIN: string[] = AI_MODELS.filter((m) => VISION_MODELS.includes(m))
const PROMPT = `這是一張台灣包裝食品的營養標示照片。只回一個 JSON 物件，不要任何其他文字：
{"name":"字串或null","basis":"per_serving 或 per_100g","serving_g":數字或null,"kcal":數字,"protein_g":數字,"fat_g":數字,"carb_g":數字}
name 填包裝上的**正式完整品名**（通常標在成分欄前面的「品名:」後面，例如「伯朗奶茶-減糖香濃原味(三合一)」），
不要只填商標大字。同一品牌常有多種口味，只填品牌名會讓不同營養的品項變成同名。找不到就填 null。
標示同時有「每份」與「每100公克」兩欄時，一律讀「每份」那欄，basis 填 per_serving。
serving_g 只填標示上明寫的每份公克數，沒印就填 null，不要用兩欄比值回推。
看不清楚的欄位填 null，不要猜。`

/* 圖片上限。**必須有界**——理由不是省流量，是不替人把任意大的東西轉發給上游。

   數字的由來要講清楚，因為第一版錯得很典型：原本設 700_000，是拿**本機 Pillow 壓同一張照片**
   得到的 244,667 字元推的。上線第一天就撞牆——真機的 **iOS Safari canvas 吐出 752,775 字元**
   （同樣 1200px、同樣 q0.85、同樣是合法 JPEG），瀏覽器的編碼器沒有 Pillow 的 optimize，
   同樣的像素大三倍。**教訓是方法不是數字：拿 A 工具的量測去設 B 工具的門檻。**

   重設的時候沒有再拿某張照片來推——那正是上一版錯的形狀。改成量**這個格式的上界**：
   前端一律先壓到最長邊 1200px、q0.85 才送，所以合法的裝載不可能超過「1200×1200 的 q0.85 JPEG
   最大能有多大」。用專案既有的 WebKit（跟 iOS Safari 同一家引擎，不是 Pillow）實跑 toDataURL：

     1200×1200 純亂數（JPEG 壓不動雜訊＝理論最壞）  1,368,887
     1200×1200 密集小字（營養標示的內容型態）          554,907
     真機那張照片（對照組）                            752,775

   亂數那條是任何真實照片都到不了的天花板。取 2_000_000（約 1.5MB）＝上界再 1.46 倍——
   餘裕留給「我這台的 WebKit 終究不是 iPhone 上那份編碼器」，不是留給沒想清楚。
   **加大不影響辨識成本**：token 由像素數決定，位元組數完全不進 token 公式（spec AC2 那段）。 */
const MAX_IMAGE_CHARS = 2_000_000
/** 只收 data: 開頭的 base64 影像——**絕不接受 http(s) URL**，否則這支函式就成了替人打任意網址的代理。 */
const IMAGE_DATA_URI = /^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/

/* 錯誤訊息一律是這幾句固定字串：不回 stack trace、不回環境變數內容、不回上游原始錯誤（AC4）。
   三種驗證失敗（沒帶 header／亂寫／過期）刻意回同一句——對呼叫端而言「為什麼不過」沒有正當用途，
   要區分是測試的事（同一把 key、只換 token 做差分），不是回應的事。 */
const UNAUTHORIZED = '未授權'
const MISCONFIGURED = '服務設定不完整'
const METHOD_NOT_ALLOWED = '只接受 POST'
const BAD_REQUEST = '請求格式不正確'
/** 上游壞掉、逾時、回的東西讀不出讀數，全部收斂成這一句：前端只需要知道「失敗了，改手打」。 */
const READ_FAILED = '辨識失敗'

/**
 * 取這次請求該回的 CORS header。origin 不在白名單就不給 `Access-Control-Allow-Origin`
 * （瀏覽器那端等同拒絕），但仍帶 `Vary: Origin` 免得中間層把某個 origin 的回應快取給另一個。
 */
function corsHeaders(req: Request): Record<string, string> {
  const origin = req.headers.get('Origin')
  const allowed = ALLOWED_ORIGINS.find((o) => o === origin)
  return allowed ? { Vary: 'Origin', 'Access-Control-Allow-Origin': allowed } : { Vary: 'Origin' }
}

/* 診斷 log。**只寫進 Supabase 的函式 log（後台才看得到），永遠不進回應**——當初 spec
   砍掉的是「回傳給呼叫端的錯誤細節」，不是「伺服器自己留線索」。第一次上線除錯時發現
   沒有這個等於把眼睛蒙起來：前端把所有失敗收斂成同一句，而 Supabase 預設的 log 只有
   boot/shutdown，看不出函式回了什麼。**永遠不要把 openrouterKey 或完整 token 放進來。** */
/** catch 到的錯誤訊息進 log 前把 key 遮掉：Deno 的 fetch 錯誤目前不帶 header，但別的 runtime 可能帶（security review L2）。 */
function redact(e: unknown, key: string): string {
  return (e instanceof Error ? e.message : String(e)).replaceAll(key, '[redacted]').slice(0, 200)
}

function diag(tag: string, extra?: Record<string, unknown>): void {
  console.error(`[read-label] ${tag}`, extra ? JSON.stringify(extra) : '')
}

function json(body: unknown, status: number, extra: Record<string, string>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...extra },
  })
}

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)

/**
 * 把模型回的文字解成讀數。**半殘的物件一律當失敗**（AC4）——寧可讓使用者手打，
 * 不要把缺一半的數字交給前端，那比沒有更糟（提示詞本身也會叫模型讀不到就填 null）。
 */
function parseReading(content: string): LabelReading | null {
  // 模型有時會用 ```json 把 JSON 包起來（校準階段實測），剝掉再解。
  const text = content.trim().replace(/^```(?:json)?/, '').replace(/```$/, '').trim()
  let got: Record<string, unknown>
  try {
    const parsed: unknown = JSON.parse(text)
    if (typeof parsed !== 'object' || parsed === null) return null
    got = parsed as Record<string, unknown>
  } catch {
    return null
  }

  const { name, basis, serving_g, kcal, protein_g, fat_g, carb_g } = got
  if (basis !== 'per_serving' && basis !== 'per_100g') return null
  if (!(serving_g === null || isNum(serving_g))) return null
  if (!isNum(kcal) || !isNum(protein_g) || !isNum(fat_g) || !isNum(carb_g)) return null
  /* name 讀不到只是留白，**不讓整次辨識失敗**：數字才是難的部分（小字、反光、兩欄並列），
     品名使用者自己打很快。為了一個空欄位丟掉六個正確的數字是本末倒置。
     型別不對（模型回了數字或物件）也一律當沒讀到，而不是 return null 整組作廢。 */
  const trimmed = typeof name === 'string' ? name.trim() : ''
  // 逐欄重建，不把模型回的物件原樣往前端送——多出來的欄位沒有理由跟著出去。
  return { name: trimmed || null, basis, serving_g, kcal, protein_g, fat_g, carb_g }
}

/* ── 分類模式 ── */

/* 固定清單：與 src/lib/categories.ts 同一份（Edge Function 不能 import src，handler.test.ts 比對兩份）。 */
const MEAL_TYPES = ['便當', '丼飯類', '健康餐盒', '麵食', '水餃鍋貼', '速食', '早餐店', '小吃', '鍋物', '熱炒燒烤', '其他']
const SIDES = ['飲料', '蛋白質補充', '配菜', '主食', '點心']
export const CATEGORIES = [...MEAL_TYPES, ...SIDES]
const FALLBACK = '其他'

/** 一次最多幾樣。前端一批送 15（見 useFoodCategories），這裡留一點餘裕；有界是為了不替人轉發任意長的提示詞。 */
const MAX_CLASSIFY = 50
/** 品名、店家各自的上限。食品庫裡最長的品名不到 30 字（假設，未實測），100 是寬鬆的界。 */
const MAX_TEXT = 100

/* 界線照使用者確認的：2026-11-10 早餐店一整類；2026-11-23 依「吃起來是不是同一種」——便當（含燒臘）、丼飯類、健康餐盒三者分開，
   飯糰與握便當歸主食；2026-12-09 為「決定吃什麼」的格子拆出水餃鍋貼、小吃（含滷味／鹽水雞）、鍋物、熱炒燒烤、其他，炸物歸速食。
   其餘幾條（搭配類各指什麼）是我補的說明，讓模型少猜。 */
const CLASSIFY_PROMPT = `你是台灣飲食紀錄 App 的食物分類器。把下面每一樣食物分到一個類型，只能從清單挑，清單外的字一律不要用。
餐點類型：${MEAL_TYPES.join('、')}
搭配類：${SIDES.join('、')}
界線：
- 便當＝飯、主菜、附菜分開放的一份（雞腿便當、排骨便當、滷肉便當），燒臘店的飯（叉燒飯、三寶飯、燒鴨便當）也歸便當。
- 丼飯類＝一碗、料蓋在飯上或跟飯拌在一起（丼飯、咖哩飯、燴飯、炒飯、滷肉飯、鴨肉飯、煲仔飯、壽司）。跟便當分開，不要混。
- 健康餐盒＝標榜低脂、減醣、舒肥雞胸的餐盒，獨立一類，不歸便當。
- 麵食包含拉麵；水餃、鍋貼歸水餃鍋貼。
- 小吃＝滷味、鹽水雞、關東煮、臭豆腐（炸的也算）、肉圓這類夜市與路邊小吃。
- 鍋物＝火鍋、麻辣鍋、小火鍋；熱炒燒烤＝熱炒、鐵板燒、燒烤、烤魚、乾鍋。
- 飯糰、握便當這類超商飯團歸主食。
- 早餐店是一整類：蛋餅、吐司、早餐店的漢堡、蘿蔔糕、鐵板麵都歸早餐店，不分細項。
- 速食＝早餐店以外的漢堡、披薩、薯條，以及炸雞、鹽酥雞、雞排這類炸物。店家欄可以幫你分早餐店與速食。
- 蛋白質補充＝乳清、蛋白飲、蛋白棒；主食＝單獨吃的白飯、地瓜、麵包這類澱粉；配菜＝單點的蛋、青菜、小菜；點心＝餅乾、甜點、水果。
- 都不像就填「${FALLBACK}」。
店家欄可能是 null。
只回一個 JSON 物件，不要任何其他文字：{"results":[{"id":數字,"category":"清單裡的字"}]}，每一樣都要回。
食物：
`

type ClassifyInput = { id: number; name: string; vendor: string | null }

/** 只收 {id 整數, name 非空字串, vendor 字串或 null} 的陣列，1 到 MAX_CLASSIFY 樣；任何一樣不對整批 400。 */
function parseClassifyInput(foods: unknown): ClassifyInput[] | null {
  if (!Array.isArray(foods) || foods.length === 0 || foods.length > MAX_CLASSIFY) return null
  const out: ClassifyInput[] = []
  for (const f of foods) {
    if (typeof f !== 'object' || f === null) return null
    const { id, name, vendor } = f as Record<string, unknown>
    if (typeof id !== 'number' || !Number.isInteger(id)) return null
    if (typeof name !== 'string' || name.trim() === '' || name.length > MAX_TEXT) return null
    if (!(vendor === null || (typeof vendor === 'string' && vendor.length <= MAX_TEXT))) return null
    out.push({ id, name, vendor })
  }
  return out
}

/** 清單外（含非字串）一律「其他」。與 categories.ts 的 normalizeCategory 同規則。 */
function toCategory(v: unknown): string {
  if (typeof v !== 'string') return FALLBACK
  const t = v.trim()
  return CATEGORIES.includes(t) ? t : FALLBACK
}

/**
 * 把模型回的文字解成 {id, category}。只留這批問過的 id、每個 id 第一次出現的那筆；
 * 模型漏回的就不在結果裡（前端維持 null，下次開 app 再補）。整段解不開回 null（＝失敗）。
 * 物件包 results 或直接一個陣列都收：模型偶爾省掉外層。
 */
function parseCategories(content: string, asked: Set<number>): { id: number; category: string }[] | null {
  const text = content.trim().replace(/^```(?:json)?/, '').replace(/```$/, '').trim()
  let list: unknown
  try {
    const parsed: unknown = JSON.parse(text)
    list = Array.isArray(parsed) ? parsed : (parsed as { results?: unknown } | null)?.results
  } catch {
    return null
  }
  if (!Array.isArray(list)) return null
  const out = new Map<number, string>()
  for (const r of list) {
    const id = (r as { id?: unknown } | null)?.id
    if (typeof id !== 'number' || !asked.has(id) || out.has(id)) continue
    out.set(id, toCategory((r as { category?: unknown }).category))
  }
  return [...out].map(([id, category]) => ({ id, category }))
}

/** 分類模式：已通過驗證才會走到這裡（與辨識共用 1–5 步）。失敗一律 READ_FAILED，前端留 null 等下次。 */
async function classify(foods: unknown, openrouterKey: string, cors: Record<string, string>): Promise<Response> {
  const input = parseClassifyInput(foods)
  if (!input) {
    diag('400 bad-foods', { isArray: Array.isArray(foods), len: Array.isArray(foods) ? foods.length : null })
    return json({ error: BAD_REQUEST }, 400, cors)
  }
  const t0 = Date.now()
  const reply = await askModel([{ type: 'text', text: CLASSIFY_PROMPT + JSON.stringify(input) }], openrouterKey, AI_MODELS)
  if (!reply) return json({ error: READ_FAILED }, 502, cors)
  const results = parseCategories(reply.content, new Set(input.map((f) => f.id)))
  if (!results) {
    // 不記原文：解析失敗的回覆可能整段回顯品名（使用者的資料）；只記形狀與哪個模型壞了格式
    diag('502 classify-unparseable', { model: reply.model, len: reply.content.length, head: reply.content.trimStart().slice(0, 1) })
    return json({ error: READ_FAILED }, 502, cors)
  }
  // 不記品名與結果（使用者的資料）；記數量看模型漏回多少
  diag('200 classify ok', { ms: Date.now() - t0, model: reply.model, usage: reply.usage, asked: input.length, got: results.length })
  return json({ results }, 200, cors)
}

/* ── 估算模式（估一筆） ── */

/* **逐字等於 spec.md A 節「上線用的提示詞」**（AC 12，handler.test.ts 讀 spec.md 比對）：準度測試量的就是這一份，
   上線的與測過的不能是兩份——改一個字都要先重測、再同步改 spec。使用者的句子直接接在最後一行後面，不加分隔。
   第三段（AI 依類型給微調）多回 category 與 mods：2026-11-30 照 prereg-v2 實測，A 組（effort none）M1–M6 全過；
   開思考的 B 組沒過，所以 ESTIMATE_REQUEST 維持不思考。
   份數（「兩杯」）：同日照 prereg-v4 實測過——熱量與三大營養素給一份的、份數寫在 qty；規則 6 杯型那句（只有 "cup:m" 一個代碼）
   是同一輪加的，修掉了沒講杯型也亂回杯型代碼的毛病。
   健康餐盒也回飯量（2026-12-03 使用者要健康餐盒的飯量鈕）：照 prereg-v6 實測，不退步全過；M15 6/7（「加一份雞胸」被拆成第二樣，
   線上舊提示詞也會拆，不是這次改出來的），使用者同日看結果同意上線。 */
export const ESTIMATE_PROMPT = `你是台灣的營養估算助手。使用者會用一句話描述他吃了什麼，請估算熱量與三大營養素，並標出每一樣的類型與你假設的條件。

規則：
1. 一句話裡有幾樣食物就拆成幾樣，每樣一筆。加點的主菜、加麵、配料、去皮、飯量、甜度、杯型是那一樣的條件，寫進那一樣的 mods、熱量算在那一樣裡，不另拆一樣。
   講了幾杯、幾個（便當）、幾碗、幾份時，熱量與三大營養素給「一份」的，份數寫在 qty（整數，沒講就是 1）；顆、片、塊、串這類一份裡面的數量照舊算進那一份（「水餃 10 顆」是一份）。
2. 份量照台灣常見的份量估，取常見份量的中間值，不要往大份量或多油的方向假設；使用者有講大小、數量、重量就照他講的。連鎖店、超商、包裝食品如果你知道它的營養標示，優先用標示的數字。
3. 每樣都寫出你的假設（例如「便當白飯約 200 克、主菜炸排骨一塊、用油約 1 湯匙」）。
4. 熱量給一個點估計與一個合理範圍（kcal_low ≤ kcal ≤ kcal_high）：kcal_low 用小份量、少油的情況，kcal_high 用大份量、多油的情況。
5. 每樣給一個類型 category，只能從這 16 個挑：便當、丼飯類、健康餐盒、麵食、水餃鍋貼、速食、早餐店、小吃、鍋物、熱炒燒烤、其他、飲料、蛋白質補充、配菜、主食、點心。
   - 便當＝飯、主菜、附菜分開放的一份（雞腿便當、排骨便當），燒臘店的飯（叉燒飯、三寶飯、燒鴨便當）也是便當。
   - 丼飯類＝一碗、料蓋在飯上或跟飯拌在一起（丼飯、咖哩飯、炒飯、滷肉飯、鴨肉飯）。
   - 健康餐盒＝標榜低脂、減醣、舒肥雞胸的餐盒。麵食包含拉麵；水餃、鍋貼歸水餃鍋貼。
   - 早餐店的東西都歸早餐店；其他的漢堡、披薩、薯條，和炸雞、鹽酥雞、雞排這類炸物歸速食。
   - 小吃＝滷味、鹽水雞、關東煮、臭豆腐（炸的也算）、肉圓這類夜市與路邊小吃；鍋物＝火鍋、麻辣鍋、小火鍋；熱炒燒烤＝熱炒、鐵板燒、燒烤、烤魚、乾鍋；都不像就填「其他」。
   - 蛋白質補充＝乳清、蛋白飲；主食＝單獨吃的白飯、地瓜、麵包、飯糰；配菜＝單點的蛋、青菜、小菜；點心＝餅乾、甜點、水果。
6. 每樣用 mods 列出你估熱量時假設的條件，只能用下面的代碼；熱量要照這些條件估。
   - 現做飲料（手搖飲、咖啡店、早餐店現做）：
     杯型：沒講＝大杯，不回；講中杯回 "cup:m"。杯型只有 "cup:m" 一個代碼，沒講杯型不要回任何杯型代碼。
     甜度：一分糖 "sweet:one"、微糖 "sweet:slight"、半糖 "sweet:half"、少糖 "sweet:less"、全糖 "sweet:full"。沒講甜度＝全糖，回 "sweet:full"；品名或句子有「無糖」就不回甜度。
     配料（品名或句子提到才回，可以多個）：珍珠 "top:pearl"、寒天 "top:jelly"、白玉 "top:jade"、椰果 "top:coconut"、仙草 "top:grass"、愛玉 "top:aiyu"。
   - 包裝飲料（超商瓶裝、罐裝、鋁箔包、沖泡包）：固定商品，不回任何代碼。
   - 便當、丼飯類、健康餐盒：飯量照句子，少飯或飯少 "rice:less"、半飯 "rice:half"、不要飯 "rice:none"，沒講不回。品名有雞腿、雞排、鴨、鵝的，講去皮才回 "skin:off"。
   - 麵食：麵少 "noodle:less"、加麵 "noodle:more"，沒講不回。
   - 健康餐盒：講加主菜才回：雞胸 "main:chicken"、雞腿 "main:thigh"、牛肉 "main:beef"、豬肉 "main:pork"、鮭魚 "main:salmon"、鯛魚 "main:fish"、蛋 "main:egg"。
   - 其他類型不回任何代碼；沒有條件就回空陣列。
7. 只回 JSON，不要任何其他文字，格式：
{"items":[{"name":"品名","category":"類型","mods":[],"qty":1,"kcal":0,"kcal_low":0,"kcal_high":0,"protein_g":0,"fat_g":0,"carb_g":0,"assumption":"假設"}]}

使用者的描述：`

/* 句子的上限（AC 3）。有界的理由同圖片：不替人把任意長的東西轉發給上游。
   **以 Unicode 碼位計**（`[...s].length`），不用 `.length` 的 UTF-16 單位：罕用字與 emoji 是兩個單位，
   用 `.length` 會讓同樣 300 個字因為字不同而時收時不收。前端輸入框若用 `maxLength`（UTF-16 單位）只會比這裡嚴，
   不會出現前端放行、這裡擋下的句子。 */
const MAX_SENTENCE = 300

/* 估一筆不讓模型「思考」、要它一定回合法 JSON（2026-11-15，使用者選）。DeepSeek 預設 effort high：真機一次想了
   3238 token、19 秒，下一次超過 45 秒逾時（OpenRouter 的備援只吃錯誤，逾時不換）。同一份題庫 102 次實測：
   預設 p90 12.5／最慢 22 秒；effort none p90 1.2 秒但 2 次 JSON 寫壞；none＋json_object p90 3.9／最慢 9.9 秒、0 失敗。
   準度大致相當（單品誤差差距在兩次重跑的雜訊內），只有多品總熱量誤差 6%→14%（門檻 20%）。明細在 spec A 節。 */
/* json_object 模式在部分供應商要求提示詞裡出現「JSON」這個字（ESTIMATE_PROMPT 規則 7 有）——改提示詞時別拿掉 */
export const ESTIMATE_REQUEST = { reasoning: { effort: 'none' }, response_format: { type: 'json_object' } } as const
/** 一句最多拆幾樣（AC 4，設計決定）：300 字寫不出 20 樣，只是不收無界陣列。 */
const MAX_ITEMS = 20
/** 假設那一行的上限。提示詞的例子約 30 字；只顯示在草稿、不存，200 是寬鬆的界，擋的是模型失控吐長文。 */
const MAX_ASSUMPTION = 200

/** 估算的一樣（AC 4）。熱量範圍與假設只在草稿顯示、不存（spec A 節「資料」）。 */
export interface EstimateItem {
  /** 讀不到是 null、不算失敗：品名使用者在草稿裡自己改很快，數字才是要估的東西。 */
  name: string | null
  kcal: number
  kcal_low: number
  kcal_high: number
  protein_g: number
  fat_g: number
  carb_g: number
  assumption: string | null
  /** 類型（CATEGORIES 之一）；清單外、缺、型別不對是 null——只是不給微調，不讓整組作廢（同品名）。 */
  category: string | null
  /** AI 估熱量時假設的條件（MOD_CODES 裡的代碼）；不認得的丟掉、去重、最多 MAX_MODS 個，不是陣列當 []。 */
  mods: string[]
  /** 份數（「兩杯」＝2）：熱量與三大營養素是一份的。四捨五入成整數、夾在 1–MAX_QTY；不是數字、缺的是 1——只是份數，不讓整組作廢。 */
  qty: number
}

/* 份量微調的代碼：與 src/lib/portionMods.ts 的 MOD_CODES 同一份（Edge Function 不能 import src，handler.test.ts 比對兩份）。 */
export const MOD_CODES = [
  'cup:m',
  'sweet:one', 'sweet:slight', 'sweet:half', 'sweet:less', 'sweet:full',
  'top:pearl', 'top:jelly', 'top:jade', 'top:coconut', 'top:grass', 'top:aiyu',
  'rice:less', 'rice:half', 'rice:none',
  'noodle:less', 'noodle:more',
  'main:chicken', 'main:thigh', 'main:beef', 'main:pork', 'main:salmon', 'main:fish', 'main:egg',
  'skin:off',
]
/** 一樣最多幾個代碼：全部配料加主菜也不到 10 個合理組合，只是不收無界陣列。 */
const MAX_MODS = 10
/** 一樣最多幾份：一句話講到二十杯已經不是一餐，只是不收無界的數字（設計決定）。 */
const MAX_QTY = 20

/**
 * 把模型回的文字解成 `{items}`。**任一樣不合法就整組回 null（＝失敗）**（AC 4）：悄悄丟掉一樣，
 * 使用者在草稿裡不會發現少了一樣，而少記正是這功能要解的問題——寧可整組失敗讓他重試或改用檔位。
 */
export function parseEstimate(content: string): { items: EstimateItem[] } | null {
  // 同 parseReading：先剝 ``` 再解；模型在 JSON 前後多講話（「以下是估算：」）時剝不掉，退一步取第一個 { 到最後一個 }。
  const text = content.trim().replace(/^```(?:json)?/, '').replace(/```$/, '').trim()
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    const from = text.indexOf('{')
    const to = text.lastIndexOf('}')
    if (from < 0 || to <= from) return null
    try {
      parsed = JSON.parse(text.slice(from, to + 1))
    } catch {
      return null
    }
  }
  const list = (parsed as { items?: unknown } | null)?.items
  if (!Array.isArray(list) || list.length === 0 || list.length > MAX_ITEMS) return null

  /* 品名與假設：字串就 trim 後截到上限（以碼位截，不切斷罕用字），其餘（缺、null、型別不對、空白）一律 null。
     理由同 parseReading 的 name：文字欄讀不到只是留白，不讓整組數字作廢。 */
  const str = (v: unknown, max: number): string | null => {
    const t = typeof v === 'string' ? [...v.trim()].slice(0, max).join('') : ''
    return t || null
  }
  const items: EstimateItem[] = []
  for (const it of list) {
    if (typeof it !== 'object' || it === null) return null
    const { name, kcal, kcal_low, kcal_high, protein_g, fat_g, carb_g, assumption, category, mods, qty } = it as Record<string, unknown>
    if (!isNum(kcal) || !isNum(kcal_low) || !isNum(kcal_high)) return null
    if (!isNum(protein_g) || !isNum(fat_g) || !isNum(carb_g)) return null
    if (kcal < 0 || kcal > 3000) return null
    if ([protein_g, fat_g, carb_g].some((g) => g < 0 || g > 300)) return null
    if (!(kcal_low <= kcal && kcal <= kcal_high)) return null
    // 類型與條件讀不到只是不給微調（照數字記），理由同品名：不為了它們讓整組數字作廢
    const cat = typeof category === 'string' ? category.trim() : ''
    const codes = Array.isArray(mods) ? [...new Set(mods.filter((m): m is string => typeof m === 'string' && MOD_CODES.includes(m)))].slice(0, MAX_MODS) : []
    // 逐欄重建，不把模型回的物件原樣往前端送
    items.push({
      name: str(name, MAX_TEXT), kcal, kcal_low, kcal_high, protein_g, fat_g, carb_g,
      assumption: str(assumption, MAX_ASSUMPTION),
      category: CATEGORIES.includes(cat) ? cat : null,
      mods: codes,
      qty: Math.min(MAX_QTY, Math.max(1, isNum(qty) ? Math.round(qty) : 1)),
    })
  }
  return { items }
}

/**
 * 估算模式：已通過驗證才會走到這裡（與辨識共用 1–5 步）。失敗一律 READ_FAILED，前端顯示重試、句子留在框裡（AC 14）。
 * 模型走 `AI_MODELS`（純文字，同分類），不為這個模式另訂模型（spec A 節「明確不做」）。
 */
async function estimate(text: unknown, openrouterKey: string, cors: Record<string, string>): Promise<Response> {
  const sentence = typeof text === 'string' ? text.trim() : ''
  const len = [...sentence].length
  if (len < 1 || len > MAX_SENTENCE) {
    // 不記句子本身（使用者的資料），只記型別與長度
    diag('400 bad-text', { type: typeof text, len: typeof text === 'string' ? len : null })
    return json({ error: BAD_REQUEST }, 400, cors)
  }
  const t0 = Date.now()
  const reply = await askModel([{ type: 'text', text: ESTIMATE_PROMPT + sentence }], openrouterKey, AI_MODELS, ESTIMATE_REQUEST)
  if (!reply) return json({ error: READ_FAILED }, 502, cors)
  const result = parseEstimate(reply.content)
  if (!result) {
    // 不記原文：回覆裡是使用者吃了什麼（同 classify-unparseable）；只記形狀與哪個模型壞了格式
    diag('502 estimate-unparseable', { model: reply.model, len: reply.content.length, head: reply.content.trimStart().slice(0, 1) })
    return json({ error: READ_FAILED }, 502, cors)
  }
  /* 耗時與用量（AC 6）：耗時是對照前端 55 秒逾時的依據（準度測試 p90 18.8 秒，落到 Qwen 備援會慢很多），
     用量是看這個模式一次花多少。不記句子與估算值（使用者的資料）；記樣數看模型拆得多細。 */
  diag('200 estimate ok', { ms: Date.now() - t0, model: reply.model, usage: reply.usage, items: result.items.length })
  return json(result, 200, cors)
}

/* ── 修正模式（估一筆的「修正」，spec.md A2 階段 1，v2.151） ── */

/* 另一份提示詞，`ESTIMATE_PROMPT` 一個字都不動（它是測過才上線的）。這一份同樣先跑準度檢查才上線（spec A2「準度檢查」），
   測試腳本讀的就是這裡的字串——測過的跟上線的不能是兩份。使用者的資料接在最後（fixInput），不加分隔。 */
export const ESTIMATE_FIX_PROMPT = `你是台灣的營養估算助手。你之前根據使用者的一句話估了其中一樣食物，使用者看了之後給了修正，請照修正重估這一樣。

規則：
1. 只改使用者修正提到的地方；他沒提到的份量、做法、配料照你原本的假設，不要另外改。
2. 修正改到數量時（例如 6 塊改成 5 塊），熱量、範圍與三大營養素照數量等比例調整，除非修正同時改了別的。
3. 假設改寫成修正後的樣子（例如原本「炸臭豆腐 6 塊、泡菜一小碟」，修正「5 塊」，改成「炸臭豆腐 5 塊、泡菜一小碟」）。
4. 熱量給一個點估計與一個合理範圍（kcal_low ≤ kcal ≤ kcal_high）。
5. 假設只寫食物本身的份量、做法與配料，不要寫「使用者修正為」「等比例換算」這類說明。
6. 只回 JSON，不要任何其他文字，格式：
{"items":[{"name":"品名","kcal":0,"kcal_low":0,"kcal_high":0,"protein_g":0,"fat_g":0,"carb_g":0,"assumption":"假設"}]}

`

/** 修正字的上限（碼位計，理由同 MAX_SENTENCE）。「5 塊」「沒加泡菜、半糖」幾個字就夠，100 是寬鬆的界。 */
export const MAX_FIX = 100

/** 接在 ESTIMATE_FIX_PROMPT 後面的使用者資料。原本的估算用 JSON 給，模型才看得到它自己原本的數字與假設。
 *  只給修正提示詞測過的那八欄：類型與條件（第三段）沒跟修正一起測過，不帶進去。 */
export function fixInput(sentence: string, item: EstimateItem, fix: string): string {
  const { name, kcal, kcal_low, kcal_high, protein_g, fat_g, carb_g, assumption } = item
  return `使用者原本的描述：${sentence}
你原本的估算：${JSON.stringify({ name, kcal, kcal_low, kcal_high, protein_g, fat_g, carb_g, assumption })}
使用者的修正：${fix}`
}

/**
 * 修正模式：重估一樣。前端送來的「原本的估算」是外部資料，照 parseEstimate 同一套規則驗過才轉給模型（不合法 400）；
 * 模型回的也照 parseEstimate 驗，而且必須剛好一樣（拆成兩樣代表它沒照規則只改那一樣，當失敗）。
 */
async function estimateFix(body: Record<string, unknown>, openrouterKey: string, cors: Record<string, string>): Promise<Response> {
  const sentence = typeof body.text === 'string' ? body.text.trim() : ''
  const fix = typeof body.fix === 'string' ? body.fix.trim() : ''
  const sLen = [...sentence].length
  const fLen = [...fix].length
  const item = parseEstimate(JSON.stringify({ items: [body.item] }))?.items[0] ?? null
  if (sLen < 1 || sLen > MAX_SENTENCE || fLen < 1 || fLen > MAX_FIX || !item) {
    // 不記句子、修正與估算本身（使用者的資料），只記長度與哪一欄不對
    diag('400 bad-fix', { textLen: sLen, fixLen: fLen, item: item !== null })
    return json({ error: BAD_REQUEST }, 400, cors)
  }
  const t0 = Date.now()
  const reply = await askModel([{ type: 'text', text: ESTIMATE_FIX_PROMPT + fixInput(sentence, item, fix) }], openrouterKey, AI_MODELS, ESTIMATE_REQUEST)
  if (!reply) return json({ error: READ_FAILED }, 502, cors)
  const result = parseEstimate(reply.content)
  if (!result || result.items.length !== 1) {
    diag('502 fix-unparseable', { model: reply.model, len: reply.content.length, items: result?.items.length ?? null })
    return json({ error: READ_FAILED }, 502, cors)
  }
  diag('200 fix ok', { ms: Date.now() - t0, model: reply.model, usage: reply.usage })
  return json(result, 200, cors)
}

/** 額度查詢的回應：只有數字（或 null＝上游沒給／不是數字）。單位是 OpenRouter 的美元。 */
export interface AiCredits {
  total_credits: number | null
  total_usage: number | null
  usage_daily: number | null
  usage_monthly: number | null
  /** key 有設上限時剩多少；沒設上限是 null。 */
  limit_remaining: number | null
}

/**
 * 額度查詢（設定頁的「AI 額度」，v2.128）。已通過驗證才會走到這裡（與另兩個模式共用 1–5 步）。
 * key 只用在對 OpenRouter 的 header；上游回的整包只挑數字欄位、逐欄驗型別，其他（key 的 label 等）一律不轉發。
 */
async function credits(openrouterKey: string, cors: Record<string, string>): Promise<Response> {
  const t0 = Date.now()
  const get = (path: string) =>
    fetch(`${OPENROUTER_API}/${path}`, {
      headers: { Authorization: `Bearer ${openrouterKey}` },
      signal: AbortSignal.timeout(10_000),
    })
  /* 兩個端點各自成敗：一邊壞了（例如 OpenRouter 收緊某個帳號端點的權限）另一邊的數字照給，那幾欄是 null；
     兩邊都壞才 502（v2.128 review）。 */
  const read = async (path: string): Promise<Record<string, unknown> | null> => {
    try {
      const r = await get(path)
      if (!r.ok) {
        diag('credits-part-not-ok', { path, status: r.status })
        return null
      }
      return ((await r.json()) as { data?: Record<string, unknown> } | null)?.data ?? {}
    } catch (e) {
      diag('credits-part-threw', { path, reason: redact(e, openrouterKey) })
      return null
    }
  }
  try {
    const [cd, kd] = await Promise.all([read('credits'), read('key')])
    if (cd === null && kd === null) {
      diag('502 credits-both-failed')
      return json({ error: READ_FAILED }, 502, cors)
    }
    const n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null)
    const out: AiCredits = {
      total_credits: n(cd?.total_credits),
      total_usage: n(cd?.total_usage),
      usage_daily: n(kd?.usage_daily),
      usage_monthly: n(kd?.usage_monthly),
      limit_remaining: n(kd?.limit_remaining),
    }
    diag('200 credits ok', { ms: Date.now() - t0 })
    return json(out, 200, cors)
  } catch (e) {
    diag('502 credits-threw', { reason: redact(e, openrouterKey) })
    return json({ error: READ_FAILED }, 502, cors)
  }
}

type Usage = { prompt?: number; completion?: number; think?: number; cost?: number } | undefined

/**
 * 對 OpenRouter 問一次，回模型的字串與用量；任何失敗都寫 diag 後回 null，由呼叫端收斂成 READ_FAILED。
 * 辨識與分類兩個模式共用：同一把 key、同一套「上游原文不轉發」。models 給兩個以上時走 OpenRouter 的備援，
 * 回傳的 model 是實際回答的那個（上游回應的 `model` 欄位）。
 */
async function askModel(
  content: unknown[],
  openrouterKey: string,
  models: readonly string[],
  extra: Readonly<Record<string, unknown>> = {},
): Promise<{ content: string; model: string | undefined; usage: Usage } | null> {
  try {
    const upstream = await fetch(OPENROUTER_URL, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${openrouterKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        ...(models.length > 1 ? { models } : { model: models[0] }),
        /* **不要加 `provider` 路由參數**（2026-08-13 查證後撤掉）：qwen 在 OpenRouter 上
           只有阿里巴巴一家在供（`/api/v1/models/qwen/qwen3.7-flash/endpoints` 回 1 筆），
           `data_collection: 'deny'` 若那家不符合就沒有 provider 可用；deepseek 有三十幾家，
           照片與品名現在會分到更多家去——所以靠的是下面那個帳號設定，不是每個請求各講一次。
           **「照片不被拿去訓練」這個保證在哪裡**：OpenRouter 帳號的 Privacy 設定（付費／免費各一個
           開關），關掉之後它本來就不會把請求路由給會訓練的 provider。
           **動那個設定要立刻拍一張、分類一次**：qwen 那家被擋掉就只剩備援。 */
        messages: [{ role: 'user', content }],
        ...extra,
      }),
      /* 逾時不是重試：只是不讓一個掛住的上游把這支函式一起拖住。
         **這個數字必須比前端的 `SCAN_TIMEOUT`（55 秒）小，而且要小得夠多**（前端的計時含上傳，
         這裡的不含）——誰先放棄，誰就決定失敗留不留得下
         紀錄：函式先放棄會走下面的 catch 寫一行 diag，前端先放棄則連 `edge_logs` 都不會有那一列
         （那列是回應送出時才寫的）。2026-08-13 追一次真機「辨識失敗」追了大半天，就是因為前端
         15 秒先切，函式這邊從頭到尾安靜。45 秒對實測 13–22 秒是兩倍餘裕。 */
      signal: AbortSignal.timeout(45_000),
    })
    if (!upstream.ok) {
      diag('502 upstream-not-ok', { status: upstream.status, body: (await upstream.text()).slice(0, 300) })
      return null
    }
    const data = (await upstream.json()) as {
      model?: unknown
      choices?: { message?: { content?: unknown } }[]
      /** OpenRouter 的用量回報。只進 log，不進回應——用途見呼叫端 `200 ok` 那行的註解。 */
      usage?: unknown
    }
    /* **挑欄位，不整包透傳**：這個物件的形狀由上游決定（型別是 `unknown` 不是我們定的），
       哪天多塞了請求回顯就會不聲不響地多留一份在 log 裡。
       第一版是「字串化後截斷 200 字」，**那個界正好砍掉 `completion_tokens_details`**——
       要看的 `reasoning_tokens` 就住在裡面，第一筆真實 log 因此白拿。**截斷保不住你要的欄位，
       除非你確定它排在前面；挑欄位才會。** */
    const u = data.usage as
      | { prompt_tokens?: number; completion_tokens?: number; cost?: number;
          completion_tokens_details?: { reasoning_tokens?: number } }
      | undefined
    /* `u` 整個缺（上游沒回 usage）時**不要組一個空物件**——`JSON.stringify` 會把值是 undefined
       的 key 全部省略，印出來的 `"usage":{}` 跟「有回 usage 但欄位都空」一模一樣。留 undefined，
       那個 key 會整個不出現，兩種情況才分得開。 */
    const usage = u && { prompt: u.prompt_tokens, completion: u.completion_tokens,
      think: u.completion_tokens_details?.reasoning_tokens, cost: u.cost }
    const raw = data.choices?.[0]?.message?.content
    if (typeof raw !== 'string') {
      diag('502 no-content', { shape: Object.keys(data) })
      return null
    }
    return { content: raw, model: typeof data.model === 'string' ? data.model.slice(0, 80) : undefined, usage }
  } catch (e) {
    // 連不上、逾時、回的不是 JSON。catch 到的 error 可能夾帶請求內容甚至 header，絕不進回應。
    diag('502 fetch-threw', { reason: redact(e, openrouterKey) })
    return null
  }
}

/**
 * 驗證呼叫者的 Supabase user JWT，通過才把圖片送去辨識。
 *
 * @param jwksJson Edge Function 執行環境預設就帶的 `SUPABASE_JWKS`（公鑰集，非祕密）。
 *                 用它在本機驗、不打 jwks.json 端點、也不碰 service_role——這支函式不需要那把 key，
 *                 多帶一把祕密只是把爆炸半徑做大。
 * @param openrouterKey `OPENROUTER_API_KEY`（祕密）。只用在對 OpenRouter 的 Authorization header，
 *                      不進回應、不進錯誤訊息。
 */
export async function handleRequest(
  req: Request,
  jwksJson: string | undefined,
  openrouterKey: string | undefined,
): Promise<Response> {
  const cors = corsHeaders(req)

  /* 0. preflight 走在驗證之前——瀏覽器送 OPTIONS 時**不會**帶 Authorization，
        擋在這裡等於整個跨網域呼叫都不通。preflight 不做任何事、也不透露任何東西。 */
  if (req.method === 'OPTIONS') {
    return new Response(null, {
      status: 204,
      headers: {
        ...cors,
        'Access-Control-Allow-Methods': 'POST, OPTIONS',
        // Supabase 標準那組：走 supabase-js 的 functions.invoke() 會多送 apikey／x-client-info。
        'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
        'Access-Control-Max-Age': '86400',
      },
    })
  }

  // 1. 只收 POST。圖片在 body 裡，任何其他 method 都沒有正當用途（帶著有效 token 也一樣）。
  if (req.method !== 'POST') {
    return json({ error: METHOD_NOT_ALLOWED }, 405, { ...cors, Allow: 'POST, OPTIONS' })
  }

  /* 2. 設定不全就 fail closed，而且**回 500 不回 401**：401 必須只有一個成因（驗證失敗），
        否則「缺環境變數也碰巧回 401」會讓那三條測試變成假綠。 */
  let keySet: ReturnType<typeof createLocalJWKSet>
  try {
    if (!jwksJson) throw new Error('SUPABASE_JWKS 未設定')
    keySet = createLocalJWKSet(JSON.parse(jwksJson) as JSONWebKeySet)
  } catch {
    return json({ error: MISCONFIGURED }, 500, cors)
  }

  // 3. 取 Bearer token。scheme 名稱依 RFC 7235 大小寫不敏感，token 本身當然敏感。
  const match = /^Bearer\s+(\S+)$/i.exec(req.headers.get('Authorization') ?? '')
  if (!match) {
    diag('401 no-bearer', { hasAuthHeader: req.headers.has('Authorization') })
    return json({ error: UNAUTHORIZED }, 401, cors)
  }
  const token = match[1]

  // 4. 驗簽章與 claim。這一步之前、以及失敗的所有路徑，都沒有任何對外呼叫。
  try {
    const { payload } = await jwtVerify(token, keySet, {
      /* 白名單演算法：JWKS 裡是非對稱公鑰，本來就擋得掉 HS256 那類 alg 混淆，
         明列一次是不倚賴函式庫的隱含行為。Supabase 的 JWT signing key 目前是 ES256／RS256。 */
      algorithms: ['ES256', 'RS256'],
      // Supabase 已登入使用者的 token 固定 aud=authenticated；擋掉非使用者身分的專案 token。
      audience: 'authenticated',
    })
    // sub＝使用者 id。沒有 sub 的 token 不是「某個使用者」，一律不放行。
    if (typeof payload.sub !== 'string' || payload.sub === '') {
      diag('401 no-sub')
      return json({ error: UNAUTHORIZED }, 401, cors)
    }
  } catch (e) {
    diag('401 verify-failed', { reason: e instanceof Error ? e.message : String(e) })
    // 簽章錯、kid 找不到、過期、aud 不符，全部收斂成同一個 401，不往外洩漏是哪一種。
    return json({ error: UNAUTHORIZED }, 401, cors)
  }

  /* 5. 驗過才碰祕密。key 的檢查刻意排在驗證之後：沒通過驗證的人不該從回應分辨出服務有沒有設好，
        401 也才維持只有「驗證失敗」一個成因。 */
  if (!openrouterKey) return json({ error: MISCONFIGURED }, 500, cors)

  /* 6. 讀 body。`credits: true` 是額度查詢（設定頁，見 credits）；`mode: 'estimate'` 是估一筆（純文字，見 estimate）；
        帶 `foods` 的是分類模式（純文字，見 classify）；其餘是辨識模式，只認 image。 */
  let body: Record<string, unknown>
  try {
    const parsed: unknown = await req.json()
    if (typeof parsed !== 'object' || parsed === null) throw new Error('body 不是物件')
    body = parsed as Record<string, unknown>
  } catch (e) {
    // 這條原本沒加診斷，害得第一次上線除錯時「log 是空的」也是一種可能，等於白跑一趟
    diag('400 body-not-json', {
      reason: e instanceof Error ? e.message : String(e),
      contentType: req.headers.get('Content-Type'),
    })
    return json({ error: BAD_REQUEST }, 400, cors)
  }
  if (body.credits === true) return credits(openrouterKey, cors)
  if (body.mode === 'estimate') return estimate(body.text, openrouterKey, cors)
  if (body.mode === 'estimate-fix') return estimateFix(body, openrouterKey, cors)
  if ('foods' in body) return classify(body.foods, openrouterKey, cors)

  // 取圖。只認前端那個形狀的 data URI，其餘一律 400——這是不當轉發任意網址的那道閘。
  const image = body.image
  if (typeof image !== 'string' || image.length > MAX_IMAGE_CHARS || !IMAGE_DATA_URI.test(image)) {
    diag('400 bad-image', {
      type: typeof image,
      len: typeof image === 'string' ? image.length : null,
      head: typeof image === 'string' ? image.slice(0, 40) : null,
    })
    return json({ error: BAD_REQUEST }, 400, cors)
  }

  /* 7. 辨識。不重試、不降級（spec.md「明確不做」有列理由）——失敗的路已經存在且免費：前端讓使用者手打。
        換備援模型不是重試：同一次請求由 OpenRouter 在上游出錯時改問下一個，不多花等待時間（spec 那條 v2.129 已改）。
        v2.128 起跟分類一樣走主模型＋備援（OpenRouter 的 `models`：上一個回錯誤、含 429 才換，逾時不換）：
        qwen 只有一家在供，2026-11-11 冒煙測試兩次就被 429 擋一次。
        上游的任何原文（含 error message、stack）都不轉發，一律收斂成 READ_FAILED。 */
  /* 白名單與讀圖清單哪天沒交集，這串就是空的：送出去會變成沒指定模型（`model: undefined` 被 JSON 省略），
     OpenRouter 用帳號預設模型讀圖——沒驗過準度、可能很貴。寧可整個失敗（security review L1）。 */
  if (VISION_CHAIN.length === 0) {
    diag('500 no-vision-model')
    return json({ error: MISCONFIGURED }, 500, cors)
  }
  const t0 = Date.now()
  const reply = await askModel(
    [
      { type: 'text', text: PROMPT },
      { type: 'image_url', image_url: { url: image } },
    ],
    openrouterKey,
    VISION_CHAIN,
  )
  if (!reply) return json({ error: READ_FAILED }, 502, cors)
  // model＝實際回答的那個（主模型或備援）：真機讀錯時要分得出是誰讀的（v2.129 review）
  const { content, usage, model } = reply

  const reading = parseReading(content)
  if (!reading) {
    diag('502 unparseable', { model, content: content.slice(0, 300) })
    return json({ error: READ_FAILED }, 502, cors)
  }
  /* **成功路徑也要留一行**。原本只有失敗分支寫 log，於是「函式好好跑完、前端已經放棄」
     這種情況長得跟「什麼都沒發生」一模一樣——2026-08-13 那次就是這樣查了大半天。
     記兩件事：**耗時**是訂前後端逾時的唯一依據（要照最壞情況訂，所以需要一段時間的分布）；
     **用量**是為了回答「那十幾秒花在哪」——這是個 reasoning 模型，預設會思考，
     `usage.completion_tokens_details.reasoning_tokens` 直接顯示思考佔了多少，
     決定要不要送 `reasoning: { enabled: false }`（會影響準確度，要有數字才動）。
     **不記讀數內容**，那是使用者的資料，診斷用不到。 */
  diag('200 ok', { ms: Date.now() - t0, model, usage })
  return json(reading, 200, cors)
}
