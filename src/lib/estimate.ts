/* 「估一筆」的純邏輯（spec.md「A. 用一句話記一餐」2026-11-13 版；v2.167 起是記一筆搜尋結果最下面的「用 AI 估」，spec「記一筆重做」）：
   AI 估回來的品項、三個檔位、自己打的數字，一律先變成「草稿」，在「這一餐」裡跟食品庫的一起按「加入」才寫入。
   寫入分兩步：AI 估的先存 foods 再寫 intake；只記熱量的、半份的不建食物，直接寫 food_id 空的 intake（段 2 乙，見 logMeal.savePlan）。
   這一層禁沾 DOM（未來要原樣帶去 React Native）。 */
import { listedCategory, type FoodCategory } from './categories'
import { MACRO_MAX } from './foodForm'
import { exactMatch, nearMatch, normalizeKey, type MatchFood } from './foodMatch'
import { vendorAliases, type VendorAlias } from './listRows'
import { mealLabel, type MealKey } from './meals'
import { applyMods, invertMods, invertModsClamped, MOD_CODES, normalizeMods, summaryOf, type CustomCtx, type Macros, type ModTarget } from './portionMods'

/** read-label 估算模式回來的一樣（形狀同 handler.ts 的 parseEstimate）。 */
export interface EstimateItem {
  name: string | null
  kcal: number
  kcal_low: number
  kcal_high: number
  protein_g: number
  fat_g: number
  carb_g: number
  assumption: string | null
  /** 類型（第三段）：清單外、沒給是 null。修正模式不回，也是 null。 */
  category: FoodCategory | null
  /** AI 估熱量時假設的條件（份量微調代碼，第三段）；沒給是 []。 */
  mods: string[]
  /** 份數（「兩杯」＝2）：上面的熱量與營養素是**一份**的。四捨五入成整數、夾在 1–ESTIMATE_QTY_MAX；不是數字、沒給是 1（舊版函式與修正模式不回）。 */
  qty: number
}

/** 份數上限，同 handler.ts 的 MAX_QTY。 */
export const ESTIMATE_QTY_MAX = 20

/** 檔位：給「描述不出來」的時候用（忘了吃什麼、AI 估不出來、懶得打字），所以按「那一餐大概是哪一種」分、不按份量。
 *  700＝國健署成人一餐建議量；1000≈國健署 2012 稿的傳統便當 900／炸豬排便當 1000；**400 是設計決定，沒有出處**。
 *  例子文字照 spec「記一筆重做」我定的那條（v2.167）。 */
export const TIERS = [
  { key: 'light', label: '吃得簡單', examples: '麵包、飯糰', kcal: 400 },
  { key: 'normal', label: '一般正餐', examples: '便當、麵', kcal: 700 },
  { key: 'big', label: '吃很多', examples: '聚餐、吃到飽', kcal: 1000 },
] as const
export type TierKey = (typeof TIERS)[number]['key']

export interface EstimateDraft {
  /** 畫面用的穩定鍵（刪掉一列時其他列不重掛）。 */
  key: string
  /** 使用者可改的品名（AI 的列預填 AI 給的名字，不加「（估算）」——使用者 2026-11-13）。
   *  空字串＝用「餐別＋tag」頂替，**寫入那一刻**才決定是哪一餐（回清單換了餐別，品名跟著寫進去的那一餐）。 */
  name: string
  /** 品名空著時接在餐別後面的說明：檔位是「（一般正餐）」這類，其他是空字串。 */
  tag: string
  kcal: number
  /** 熱量框正在打的字（打到一半的 "6" 不馬上正規化）。 */
  kcalDraft: string
  protein: number
  fat: number
  carb: number
  /** AI 回的範圍；檔位與自己打的沒有。 */
  low: number | null
  high: number | null
  assumption: string | null
  /** 檔位或自己打的、而且那一餐歷史太少算不出比例：三大營養素是 0，畫面要標「只估了熱量」。 */
  kcalOnly: boolean
  /** 檔位或自己打的、三大營養素照這一餐自己的歷史比例粗估（v2.142）：畫面標「粗估」。AI 的列是 false。 */
  macrosGuessed: boolean
  /** 縮放的基準：AI（或檔位）原本給的那組數字。改熱量一律從這組換算——每打一個字就拿「目前」的數字再縮放，
   *  四捨五入會一路疊加，中間打出 0 還會把營養素永久歸零（review B1）。 */
  origin: { kcal: number; protein: number; fat: number; carb: number }
  /** 送去估的那一段（不含店名，v2.167；修正時一起送，v2.151）。檔位與自己打的是 null——不能拿 null 判斷「是不是 AI 的列」，看 lib。 */
  sentence: string | null
  /** AI 給的品名：使用者改過品名（name ≠ aiName）就保留他的，修正只換數字與假設。 */
  aiName: string
  /** 最近一次修正的字（畫面小標「已照『…』修正」）；沒修正過是 null。 */
  fixedBy: string | null
  /** 修正過幾次：畫面用來判斷「剛修正完」要播熱量滾動。 */
  fixCount: number
  /** AI 回的品名完全對到食品庫的那一筆（resolveAfterAi）：畫面上換成食品庫的那一樣（logMeal.aiLibItem）。其餘是 null。 */
  lib: LibLink | null
  /** AI 的列：食品庫有相近的那一筆（按「改用」才換）；沒有或已經不要食品庫了是 null。 */
  near: NearFood | null
  /** AI 說的類型（第三段）；檔位、自己打的、AI 沒給的是 null。存食品庫時一起存，就不必再送 AI 分類。 */
  category: FoodCategory | null
  /** AI 估熱量時假設的條件（畫面「AI 當成：…」那一行），照這一樣（modTargetOf）正規化過。 */
  aiMods: string[]
  /** 現在選的條件：預設＝aiMods，使用者在微調組改的就是這個。 */
  mods: string[]
  /** 反推的基準（portionMods.invertMods）：改條件時從這組重算。null＝反推不出來、修正過、或手動的列——不出微調，照數字記。 */
  base: Macros | null
  /** 這一列能不能用微調：AI 估的、類型在 MOD_CATEGORIES、反推得出基準、沒修正過才是 true。手改熱量失焦時照它決定要不要重新反推
   *  （反推不出來只是 base 為 null、微調先收起，再改一次熱量又可能回來；修正過的永遠不回來）。 */
  modsLive: boolean
  /** AI 給的那一份熱量（基準夾過 0 的是畫面上顯示的那個；修正後是修正回來的）。手動的列是 null。
   *  拿來判斷這一列還是不是 AI 給的樣子（asAiGave）：改過熱量或條件，範圍就不再對得上。 */
  aiKcal: number | null
  /** 這一列按得到的自己加的選項（段 3b，看 AI 說的類型與框裡的店；記一筆接上，customMods.customCtxOf）。沒有＝只有內建的。 */
  custom?: CustomCtx | null
}

export interface LibLink {
  food: { id: number }
  /** 靠通用食物的「店家 品名」別名對上的（v2.162）：記別名的品名與店家，跟勾別名列同一個結果。 */
  alias: VendorAlias | null
  /** AI 假設的條件（第三段，還沒照那一筆正規化，logMeal.libItem 會做）：食品庫那一筆當基準，照 AI 的條件記。類型不在 MOD_CATEGORIES 的是 []。 */
  mods: string[]
}

export interface NearFood {
  id: number
  name: string
  vendor: string | null
  kcal: number
}

let seq = 0
const nextKey = () => `est-${++seq}`

const round1 = (n: number) => Math.round(n * 10) / 10

/** AI 估的列給微調的類型（第三段）：提示詞只替這幾類定了條件代碼。其他類型（例如速食的雞腿堡，品名會讓去皮組出現）不給微調、照 AI 的數字記。 */
export const MOD_CATEGORIES: readonly FoodCategory[] = ['飲料', '便當', '丼飯類', '麵食', '健康餐盒']
const modCovered = (c: FoodCategory | null): boolean => c !== null && MOD_CATEGORIES.includes(c)

/** 這一列還是 AI 給的樣子：熱量沒手改、條件跟 AI 假設的一樣（AI 的範圍只在這時候寫，樣張乙的小字）。手動的列是 false。 */
export const asAiGave = (d: Pick<EstimateDraft, 'aiKcal' | 'kcal' | 'mods' | 'aiMods'>): boolean =>
  d.aiKcal !== null && d.kcal === d.aiKcal && d.mods.join() === d.aiMods.join()

/** 判斷微調組用的那一樣：品名（使用者沒改就是 AI 給的）＋AI 說的類型。 */
export const modTargetOf = (d: Pick<EstimateDraft, 'name' | 'aiName' | 'category' | 'custom'>): ModTarget => ({ name: d.name.trim() || d.aiName, category: d.category, custom: d.custom ?? null })

/** AI 回來的品項 → 草稿列。品名讀不到時留空，顯示與寫入用餐別頂替，不讓一列沒有名字。
 *  sentence＝估這批用的那句話，修正時要一起送回去（v2.151）。 */
export function draftsFromItems(items: readonly EstimateItem[], sentence: string | null = null): EstimateDraft[] {
  return items.map((it) => {
    const ai = { kcal: Math.round(it.kcal), protein: round1(it.protein_g), fat: round1(it.fat_g), carb: round1(it.carb_g) }
    const name = it.name?.trim() ?? ''
    const target = { name, category: it.category }
    const assumed = normalizeMods(it.mods, target)
    /* 微調照 AI 說的類型給，只給 MOD_CATEGORIES：沒有類型（舊版函式、AI 沒給）或別的類型就不出，不然品名有「雞腿」的會只憑品名出去皮。
       飲料沒回任何條件＝包裝飲料或無糖（提示詞規則 6），不是「大杯無糖可以再加糖」：不出微調，免得可樂寫「AI 當成：飲料、大杯、無糖」。
       AI 的糖、配料比程式的常數少、基準算出負的（使用者 2026-11-30）：負的那幾欄夾成 0 當基準，數字改顯示程式照這個基準算的
       （「四季春加寒天 少糖」AI 180 卡、顯示 204），微調照常出，存檔與日後換算才對得起來；範圍與假設的字照 AI 給的。
       迭代本身算不出來才不出微調、照 AI 的數字記 */
    const covered = modCovered(it.category) && !(it.category === '飲料' && assumed.length === 0)
    const inv = covered ? invertModsClamped(ai, assumed, target) : null
    const base = inv?.base ?? null
    const shown = inv && !inv.exact ? applyMods(inv.base, assumed, target).result : null
    const { kcal, protein, fat, carb } = shown ? { ...shown, kcal: Math.round(shown.kcal) } : ai
    return {
      key: nextKey(),
      name: it.name?.trim() ?? '',
      tag: '',
      kcal,
      kcalDraft: String(kcal),
      protein,
      fat,
      carb,
      // 範圍的下限不會是負的（上游沒擋 kcal_low ≥ 0，顯示「-50–600」沒有意義）。
      // 基準夾過 0 的，畫面上的熱量是程式算的、可能落在 AI 的範圍外：範圍撐開到包住它（「180」旁邊不寫「80–120」）
      low: Math.min(Math.max(0, Math.round(it.kcal_low)), kcal),
      high: Math.max(Math.round(it.kcal_high), kcal),
      assumption: it.assumption?.trim() || null,
      kcalOnly: false,
      macrosGuessed: false,
      origin: { kcal, protein, fat, carb },
      sentence: sentence?.trim() || null,
      aiName: it.name?.trim() ?? '',
      fixedBy: null,
      fixCount: 0,
      lib: null,
      near: null,
      category: it.category,
      aiMods: base ? assumed : [],
      mods: base ? assumed : [],
      base,
      modsLive: base !== null,
      aiKcal: kcal,
    }
  })
}

/** 三大營養素各佔熱量的比例（0–1，蛋白質與碳水 4 卡／g、脂肪 9 卡／g）。 */
export interface MacroRatio {
  protein: number
  fat: number
  carb: number
}

/** 算比例至少要這一餐有幾天的紀錄：太少的話一兩餐的特例就決定了比例。3 是設計決定，沒有出處。 */
export const RATIO_MIN_DAYS = 3

/**
 * 這一餐自己的三大營養素比例（v2.142，使用者 2026-11-15：檔位與自己打的熱量，三大照「那一餐自己的歷史比例」粗估）。
 * rows＝近期的 intake（餐建議那份 28 天的回看，快照值、要乘 qty）。這一餐記不到 RATIO_MIN_DAYS 天、或總熱量是 0 → null（維持只估熱量）。
 * **已知偏差**：會用檔位的多半是外食、聚餐，蛋白質通常比平常記的少——照平常比例，蛋白質大概估高（使用者知情）。
 */
export function mealMacroRatio(
  rows: readonly { eaten_on: string; meal: string; qty: number | string; kcal: number | string; protein: number | string; fat: number | string; carb: number | string }[],
  meal: MealKey,
): MacroRatio | null {
  const mine = rows.filter((r) => r.meal === meal)
  if (new Set(mine.map((r) => r.eaten_on)).size < RATIO_MIN_DAYS) return null
  let kcal = 0, p = 0, f = 0, c = 0
  for (const r of mine) {
    const q = Number(r.qty)
    kcal += Number(r.kcal) * q
    p += Number(r.protein) * q
    f += Number(r.fat) * q
    c += Number(r.carb) * q
  }
  if (!(kcal > 0) || ![p, f, c].every(Number.isFinite)) return null
  return { protein: (p * 4) / kcal, fat: (f * 9) / kcal, carb: (c * 4) / kcal }
}

/** 只有熱量的一列（檔位、自己打的數字）：品名預設空＝「餐別＋tag」（寫入時才決定是哪一餐），可以改。
 *  有比例就照比例粗估三大營養素（標粗估），沒有就記 0（標只估了熱量）。 */
function kcalOnlyDraft(kcal: number, tag: string, ratioIn: MacroRatio | null): EstimateDraft {
  const k = Math.round(kcal)
  // 0 卡沒有東西可以照比例分，之後改熱量也換算不出來（origin 是 0）——當成只估熱量，不標粗估（v2.142 review）
  const ratio = k > 0 ? ratioIn : null
  const protein = ratio ? round1((k * ratio.protein) / 4) : 0
  const fat = ratio ? round1((k * ratio.fat) / 9) : 0
  const carb = ratio ? round1((k * ratio.carb) / 4) : 0
  return {
    key: nextKey(),
    name: '',
    tag,
    kcal: k,
    kcalDraft: String(k),
    protein,
    fat,
    carb,
    low: null,
    high: null,
    assumption: null,
    kcalOnly: ratio === null,
    macrosGuessed: ratio !== null,
    origin: { kcal: k, protein, fat, carb },
    sentence: null,
    aiName: '',
    fixedBy: null,
    fixCount: 0,
    lib: null,
    near: null,
    category: null,
    aiMods: [],
    mods: [],
    base: null,
    modsLive: false,
    aiKcal: null,
  }
}

/** 檔位或自己打的（不是 AI 估的）：AI 重估時保留、不算進「估好了 N 樣」。只看 kcalOnly 不夠——粗估的列 kcalOnly 是 false（v2.142 review）。 */
export const isManualDraft = (d: Pick<EstimateDraft, 'kcalOnly' | 'macrosGuessed'>): boolean => d.kcalOnly || d.macrosGuessed

export function draftFromTier(tier: TierKey, ratio: MacroRatio | null = null): EstimateDraft {
  const t = TIERS.find((x) => x.key === tier)
  if (!t) throw new Error(`unknown tier: ${tier}`)
  return kcalOnlyDraft(t.kcal, `（${t.label}）`, ratio)
}

export function draftFromKcal(kcal: number, ratio: MacroRatio | null = null): EstimateDraft {
  return kcalOnlyDraft(kcal, '', ratio)
}

/** 熱量框的字：空字串、非數字、負數、超過資料庫上界都不收（回 null）。小數照收、四捨五入到整數。 */
export function parseKcal(raw: string): number | null {
  const t = raw.trim()
  if (t === '') return null
  const n = Number(t)
  if (!Number.isFinite(n) || n < 0 || n > MACRO_MAX) return null
  return Math.round(n)
}

/** 改熱量：三大營養素照 origin 的比例換算（不是照「目前」的數字，見 origin 的註解），熱量和營養素才對得起來。
 *  origin 是 0 卡的列沒有比例可用，營養素維持 origin。打到一半不合法時只更新 kcalDraft，數字維持上一個合法值。
 *  基準與條件打字時不動（每打一個字就反推，3→33→330 之間微調組會一下收起一下出現、熱量框跟著跳）；失焦時 settleKcal 才重新反推。 */
export function withKcalInput(d: EstimateDraft, raw: string): EstimateDraft {
  const k = parseKcal(raw)
  if (k === null) return { ...d, kcalDraft: raw }
  const o = d.origin
  if (o.kcal === 0) return { ...d, kcal: k, kcalDraft: raw, protein: o.protein, fat: o.fat, carb: o.carb }
  const r = k / o.kcal
  return { ...d, kcal: k, kcalDraft: raw, protein: round1(o.protein * r), fat: round1(o.fat * r), carb: round1(o.carb * r) }
}

/** 改條件（第三段）：從反推的基準照新的條件重算，不再叫 AI。origin 跟著換成新的數字，之後手改熱量從這組換算。
 *  沒有基準（反推不出來、修正過、手動的列）就不動。 */
export function withDraftMods(d: EstimateDraft, mods: readonly string[]): EstimateDraft {
  if (!d.base) return d
  const target = modTargetOf(d)
  const next = normalizeMods(mods, target)
  const r = applyMods(d.base, next, target).result
  const kcal = Math.round(r.kcal)
  return { ...d, mods: next, kcal, kcalDraft: String(kcal), protein: r.protein, fat: r.fat, carb: r.carb, origin: { kcal, protein: r.protein, fat: r.fat, carb: r.carb } }
}

/** 失焦時把熱量框的字收回成合法數字。用微調的列：數字跟「基準＋現在的條件」對不上了（手改過熱量）就照現在的條件重新反推基準，
 *  之後再改條件從新的基準算；反推不出來 base 為 null、微調收起。沒改過就不重算（反推再取位數會一點一點飄）。 */
export function settleKcal(d: EstimateDraft): EstimateDraft {
  const settled = { ...d, kcalDraft: String(d.kcal) }
  if (!d.modsLive) return settled
  const target = modTargetOf(d)
  if (d.base && Math.round(applyMods(d.base, d.mods, target).result.kcal) === d.kcal) return settled
  return { ...settled, base: invertMods({ kcal: d.kcal, protein: d.protein, fat: d.fat, carb: d.carb }, d.mods, target) }
}

/** 品名空著時的預設（也是品名框的 placeholder）。 */
export function defaultDraftName(d: EstimateDraft, meal: MealKey): string {
  return mealLabel(meal) + d.tag
}

export function draftName(d: EstimateDraft, meal: MealKey): string {
  return d.name.trim() || defaultDraftName(d, meal)
}

/** 建 foods 用的那一筆（只記熱量的列；AI 估的另見 logMeal.savePlan）。店家一律空：店名只記在紀錄上。來源一律粗估。 */
export function draftToFood(d: EstimateDraft, meal: MealKey) {
  return { name: draftName(d, meal), vendor: null, kcal: d.kcal, protein: d.protein, fat: d.fat, carb: d.carb, verified: false }
}

/* ── 估完對食品庫（spec「食品庫改版」第二步，樣張 estimate-library.html A） ── */

/** 比對要用的食物：MatchFood 加上熱量（相近提示要寫幾卡）。 */
export type LibCandidate = MatchFood & { kcal: number }

/**
 * 對上的那個字是哪個「店家 品名」別名；對上品名本身、或食物有店家，就不是（null）。
 * 整個別名對上（「麻古 紅萱波波」）就是它；只對上品名段（「紅萱波波」）時：只有一家有這個品名就是那家，
 * 好幾家都有就看句子提到哪家——剛好一家才算，沒提或提了好幾家就不猜（null，退回從句子認店家；v2.161「兩家以上就留空」）。
 * context：原句（AI 估完的列）或那一段（送 AI 前），預設就是 text。
 */
export function matchedAlias(text: string, f: Pick<MatchFood, 'name' | 'vendor' | 'aliases'>, context: string = text): VendorAlias | null {
  const k = normalizeKey(text)
  if (!k || normalizeKey(f.name) === k) return null
  const all = vendorAliases(f)
  const whole = all.find((a) => normalizeKey(a.alias) === k)
  if (whole) return whole
  const byItem = all.filter((a) => normalizeKey(a.item) === k)
  if (byItem.length <= 1) return byItem[0] ?? null
  const said = normalizeKey(context)
  const named = byItem.filter((a) => said.includes(normalizeKey(a.vendor)))
  return named.length === 1 ? named[0] : null
}

/** AI 的列：附上相近的那一筆（沒有就 null）。對到食品庫的、只記熱量的不附。 */
function withNear(d: EstimateDraft, foods: readonly LibCandidate[], rank: ReadonlyMap<number, number>): EstimateDraft {
  if (d.lib || isManualDraft(d)) return d
  const n = nearMatch(d.name || d.aiName, foods, rank)
  return { ...d, near: n ? { id: n.id, name: n.name, vendor: n.vendor, kcal: Math.round(Number(n.kcal)) } : null }
}

/** AI 回來後：品名完全一樣的標上食品庫那一筆（lib，畫面換成食品庫的那一樣）；其餘照舊是 AI 的、附相近提示。
 *  context＝店名＋送去估的那段（店名不送 AI，但對食品庫時要看）；草稿的 sentence 只留送去估的那段（修正時一起送）。 */
export function resolveAfterAi(
  items: readonly EstimateItem[],
  context: string,
  foods: readonly LibCandidate[],
  rank: ReadonlyMap<number, number>,
  sentence: string = context,
  /** 句子講了半份（logFind.hasHalfQty）：AI 給的是半份的數字，品名對到食品庫也不換過去（換過去會照一份記），降成相近提示（v2.177 review） */
  half = false,
): EstimateDraft[] {
  const said = normalizeKey(context)
  return items.map((it) => {
    const hit = it.name ? exactMatch(it.name, foods, rank) : null
    const [d] = draftsFromItems([it], sentence)
    /* AI 回的品名常把店家拿掉（「星巴克拿鐵」回「拿鐵」），只靠品名會對到別家的那一筆（全家拿鐵）。
       那筆有店家、而使用者沒提到這個店家 → 不自動換，降成相近提示、按了才換（v2.154 review H1）。 */
    // 換成食品庫那一筆時帶上 AI 的條件（第三段）：食品庫的食物本來就當基準（v2.156），今天存的飲料下次再估才不會記成無糖
    if (hit && !half && (!hit.vendor || said.includes(normalizeKey(hit.vendor)))) {
      return { ...d, lib: { food: { id: hit.id }, alias: matchedAlias(it.name ?? '', hit, context), mods: modCovered(it.category) ? [...it.mods] : [] } }
    }
    if (hit) return { ...d, near: { id: hit.id, name: hit.name, vendor: hit.vendor, kcal: Math.round(Number(hit.kcal)) } }
    return withNear(d, foods, rank)
  })
}

/** 一段送去估的上限：1–300 字（以 code point 計，同 handler.ts）。框裡的字超過就截掉。 */
export const ESTIMATE_TEXT_MAX = 300

/** 回應是外部資料：逐欄驗型別。任一樣不合法整組丟掉（同 handler：悄悄少一樣使用者不會發現）。 */
export function parseEstimateResponse(data: unknown): EstimateItem[] | null {
  if (typeof data !== 'object' || data === null) return null
  const items = (data as { items?: unknown }).items
  if (!Array.isArray(items) || items.length === 0 || items.length > 20) return null
  const fin = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
  const out: EstimateItem[] = []
  for (const raw of items) {
    if (typeof raw !== 'object' || raw === null) return null
    const it = raw as Record<string, unknown>
    const nums = [it.kcal, it.kcal_low, it.kcal_high, it.protein_g, it.fat_g, it.carb_g]
    if (!nums.every(fin)) return null
    const [kcal, lo, hi, p, f, c] = nums as number[]
    if (kcal < 0 || kcal > 3000 || !(lo <= kcal && kcal <= hi) || [p, f, c].some((g) => g < 0 || g > 300)) return null
    // 類型與條件（第三段）讀不到只是不給微調，不讓整組作廢；舊版函式與修正模式不回這兩欄
    const mods = Array.isArray(it.mods) ? [...new Set(it.mods.filter((m): m is string => typeof m === 'string' && MOD_CODES.includes(m)))] : []
    out.push({
      name: typeof it.name === 'string' ? it.name : null,
      kcal, kcal_low: lo, kcal_high: hi, protein_g: p, fat_g: f, carb_g: c,
      assumption: typeof it.assumption === 'string' ? it.assumption : null,
      category: listedCategory(it.category),
      mods,
      // 份數讀不到只是當一份，不讓整組作廢（同 handler.ts）
      qty: Math.min(ESTIMATE_QTY_MAX, Math.max(1, fin(it.qty) ? Math.round(it.qty) : 1)),
    })
  }
  return out
}

/* ── 修正（spec.md A2 階段 1，v2.151） ── */

/** 修正字的上限，同函式那端 MAX_FIX（碼位計）。 */
export const FIX_TEXT_MAX = 100
export function fixTextOk(text: string): boolean {
  const n = [...text.trim()].length
  return n >= 1 && n <= FIX_TEXT_MAX
}

/** 函式那端 parseEstimate 收的範圍（熱量 0–3000、三大營養素 0–300 克）：手改超過的列送去會被整個擋掉（400），乾脆不給修正。 */
const FIX_KCAL_MAX = 3000
const FIX_MACRO_MAX = 300

/** 可以修正的列：AI 估的、有那句話、數字在函式收得下的範圍。檔位與自己打的沒有假設可改。已經存好食品庫的由呼叫端擋（logMeal.DraftItem.saved）。 */
export const canFix = (d: EstimateDraft): boolean =>
  !isManualDraft(d) && d.lib === null && d.sentence !== null &&
  d.kcal <= FIX_KCAL_MAX && [d.protein, d.fat, d.carb].every((g) => g <= FIX_MACRO_MAX)

/**
 * 送去修正的「這一樣目前的估算」：照畫面上現在的數字（使用者手改過熱量就是改過的）。
 * 範圍要夾住目前的熱量——手改到範圍外時，函式那端照 parseEstimate 驗 low ≤ kcal ≤ high 會整個擋掉（400）。
 */
export function fixRequestItem(d: EstimateDraft): EstimateItem {
  const low = Math.min(d.low ?? d.kcal, d.kcal)
  const high = Math.max(d.high ?? d.kcal, d.kcal)
  return {
    name: d.name.trim() || d.aiName || null,
    kcal: d.kcal, kcal_low: low, kcal_high: high,
    protein_g: d.protein, fat_g: d.fat, carb_g: d.carb,
    assumption: fixAssumption(d),
    // 函式那端不把這三欄轉給修正提示詞（沒跟修正一起測過），帶著只是形狀一致。數字是一份的，份數留在那一列（修正不動份數）
    category: d.category,
    mods: d.mods,
    qty: 1,
  }
}

/** 函式那端假設那一欄的上限（handler.ts MAX_ASSUMPTION，碼位計）。 */
const ASSUMPTION_MAX = 200

/** 送去修正的假設：使用者改過條件（跟 AI 的假設不同）時接上現在的狀態，模型才知道數字已經是「微糖」的；
 *  原本的假設太長就截掉它，讓接上去的那段留得住（碼位計，不切斷罕用字）。 */
function fixAssumption(d: EstimateDraft): string | null {
  if (d.mods.join() === d.aiMods.join()) return d.assumption
  const now = `使用者改成：${summaryOf(d.mods, modTargetOf(d))}`
  if (!d.assumption) return now
  const room = ASSUMPTION_MAX - [...now].length - 1
  return `${[...d.assumption].slice(0, room).join('')}；${now}`
}

/** 修正回來的結果套回那一列：數字、範圍、假設換新，換算基準（origin）重設；使用者改過品名就保留他的。key 不變。
 *  修正過的不再給微調（第三段）：修正提示詞沒測過回報條件，修正後的數字已經含了條件。類型照原本的。 */
export function applyFix(d: EstimateDraft, it: EstimateItem, fix: string): EstimateDraft {
  const [next] = draftsFromItems([it], d.sentence)
  const userNamed = d.name.trim() !== '' && d.name !== d.aiName
  return {
    ...next,
    key: d.key,
    name: userNamed ? d.name : next.name,
    aiName: next.aiName,
    fixedBy: fix.trim(),
    fixCount: d.fixCount + 1,
    // 相近提示照舊
    near: d.near,
    category: next.category ?? d.category,
    aiMods: [],
    mods: [],
    base: null,
    modsLive: false,
  }
}

/** 小標「已照『…』修正」裡的修正字：超過 12 字截斷加…（碼位計，不切斷罕用字）。 */
export function fixTag(fix: string): string {
  const cs = [...fix.trim()]
  return cs.length > 12 ? `${cs.slice(0, 12).join('')}…` : cs.join('')
}
