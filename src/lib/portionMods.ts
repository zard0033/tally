/* 份量微調（spec「份量微調＋類型壓縮…」，使用者 2026-11-23 核可）：記一餐時依類型按幾顆鈕，從食品庫那一筆的基準值推算。
   純邏輯、不碰 DOM。數字出處見 spec 那一節的表格；標「假設」的四個（一分糖 15%、少飯 1/3、麵少／加麵、去皮 80 卡）使用者同意先用。
   紀錄（intake）存調整後的單份快照＋mods 代碼；食品庫那一筆不動。 */

export interface Macros {
  kcal: number
  protein: number
  fat: number
  carb: number
}

/** 判斷哪些鈕適用要看的食物欄位。 */
export interface ModTarget {
  name: string
  category: string | null
}

export type Group = 'cup' | 'sweet' | 'top' | 'rice' | 'noodle' | 'main' | 'skin'

interface ModDef {
  code: string
  group: Group
  label: string
}

/** 甜度：基準無糖；比例 × 大杯全糖 45 g。 */
const SWEET: { code: string; label: string; ratio: number }[] = [
  { code: 'sweet:one', label: '一分糖', ratio: 0.15 },
  { code: 'sweet:slight', label: '微糖', ratio: 0.35 },
  { code: 'sweet:half', label: '半糖', ratio: 0.55 },
  { code: 'sweet:less', label: '少糖', ratio: 0.8 },
  { code: 'sweet:full', label: '全糖', ratio: 1 },
]
/** 大杯全糖的糖克數。 */
export const FULL_SUGAR_G = 45
/** 中杯＝大杯的倍數。 */
export const MEDIUM_CUP = 0.7

/** 加配料一份（不隨杯型縮）。 */
const TOPPINGS: { code: string; label: string; m: Macros }[] = [
  { code: 'top:pearl', label: '珍珠', m: { kcal: 165, protein: 0, fat: 0, carb: 41 } },
  { code: 'top:jelly', label: '寒天', m: { kcal: 60, protein: 0, fat: 0, carb: 15 } },
  { code: 'top:jade', label: '白玉', m: { kcal: 190, protein: 0, fat: 0, carb: 48 } },
  { code: 'top:coconut', label: '椰果', m: { kcal: 90, protein: 0, fat: 0, carb: 22 } },
  { code: 'top:grass', label: '仙草', m: { kcal: 65, protein: 0.3, fat: 0, carb: 16 } },
  { code: 'top:aiyu', label: '愛玉', m: { kcal: 30, protein: 0, fat: 0, carb: 7.5 } },
]

/** 白飯：食藥署 A0550601 每 100 g；一個便當最多 250 g。 */
const RICE_PER_100: Macros = { kcal: 183, protein: 3.1, fat: 0.3, carb: 41 }
export const RICE_MAX_G = 250
/** 健康餐盒的飯最多 150 g（假設，使用者 2026-12-03 要飯量鈕）：餐盒的碳水有一部分是地瓜、玉米、南瓜，照便當 250 g 會扣太多。
    唯一對照是波奇波奇同一盒「糙米+萵苣」555／91.1 g 碳水 對「全萵苣」276／30.2 g，差 61 g 碳水≈150 g 飯。 */
export const HEALTH_BOX_RICE_MAX_G = 150
const riceMaxOf = (f: ModTarget): number => (f.category === '健康餐盒' ? HEALTH_BOX_RICE_MAX_G : RICE_MAX_G)
const RICE: { code: string; label: string; frac: number }[] = [
  { code: 'rice:less', label: '少飯', frac: 1 / 3 },
  { code: 'rice:half', label: '半飯', frac: 1 / 2 },
  { code: 'rice:none', label: '不要飯', frac: 1 },
]

/** 熟麵：國健署代換表每 100 g 約 117／3.3／0／25；一碗最多 300 g。 */
const NOODLE_PER_100: Macros = { kcal: 117, protein: 3.3, fat: 0, carb: 25 }
export const NOODLE_MAX_G = 300
const NOODLE: { code: string; label: string; frac: number }[] = [
  { code: 'noodle:less', label: '麵少', frac: -1 / 3 },
  { code: 'noodle:more', label: '加麵', frac: 1 / 2 },
]

/** 健康餐盒加主菜一份（spec「健康餐盒加主菜」，使用者 2026-11-23 核可）：食藥署每 100 g × 一份克數。
    份量照源食健康餐盒公開的生重（雞胸 100、雞腿 150、牛 100、豬 100、鮭 120）；鯛魚 100 g 熟重與蛋一顆是假設。 */
const MAINS: { code: string; label: string; m: Macros }[] = [
  { code: 'main:chicken', label: '雞胸', m: { kcal: 117, protein: 23.3, fat: 1.9, carb: 0.6 } }, // I0402402 生 100 g
  { code: 'main:thigh', label: '雞腿', m: { kcal: 247.5, protein: 29.7, fat: 13.35, carb: 0 } }, // I0404501 生 150 g
  { code: 'main:beef', label: '牛肉', m: { kcal: 139, protein: 19.8, fat: 6, carb: 0 } }, // 牛腱 I0108301 生 100 g
  { code: 'main:pork', label: '豬肉', m: { kcal: 139, protein: 21.1, fat: 5.4, carb: 0 } }, // 小里肌 I0306101 生 100 g
  { code: 'main:salmon', label: '鮭魚', m: { kcal: 208.8, protein: 24.84, fat: 11.4, carb: 0 } }, // J0402402 生 120 g
  { code: 'main:fish', label: '鯛魚', m: { kcal: 130, protein: 23.4, fat: 3.3, carb: 1.3 } }, // J0412101 水煮 100 g
  { code: 'main:egg', label: '蛋', m: { kcal: 79, protein: 7.7, fat: 5.1, carb: 0.9 } }, // 水煮蛋 K0111101 一顆 55 g
]

/** 去皮：雞腿帶皮與去皮的差（推算，假設）。 */
const SKIN_OFF: Macros = { kcal: -80, protein: -1.5, fat: -8, carb: 0 }

const DEFS: ModDef[] = [
  { code: 'cup:m', group: 'cup', label: '中杯' },
  ...SWEET.map((s) => ({ code: s.code, group: 'sweet' as const, label: s.label })),
  ...TOPPINGS.map((t) => ({ code: t.code, group: 'top' as const, label: t.label })),
  ...RICE.map((r) => ({ code: r.code, group: 'rice' as const, label: r.label })),
  ...NOODLE.map((n) => ({ code: n.code, group: 'noodle' as const, label: n.label })),
  ...MAINS.map((m) => ({ code: m.code, group: 'main' as const, label: m.label })),
  { code: 'skin:off', group: 'skin', label: '去皮' },
]
const DEF = new Map(DEFS.map((d) => [d.code, d]))
/** 全部代碼（照固定順序）。supabase/functions/read-label/handler.ts 有一份同樣的清單（Edge Function 不能 import src），
    兩份由 handler.test.ts 比對，改這裡要一起改那裡。 */
export const MOD_CODES: readonly string[] = DEFS.map((d) => d.code)

/** 飯量適用的類型（壓縮後的名字）。健康餐盒 2026-12-03 加（白飯上限另計，見 HEALTH_BOX_RICE_MAX_G）。 */
const RICE_CATEGORIES = ['便當', '丼飯類', '健康餐盒']
/* 只認帶皮的部位（v2.156 review：原本 /鴨/ 會讓「麻辣鴨血臭豆腐」出去皮鈕） */
const SKIN_RE = /雞腿|雞排|鴨腿|鴨肉|烤鴨|燒鴨|鵝肉|鵝腿/
/** 歸在飯類卻沒有可減的白飯：壽司、飯糰（v2.156 review）；沒有飯的餐盒：全萵苣、沙拉、無飯（v2.178 review，食品庫有「雞胸餐盒（全萵苣）」；
    不寫「萵苣」——「糙米+萵苣」是有飯的） */
const NO_RICE_RE = /壽司|飯糰|全萵苣|沙拉|無飯/

/** 這樣食物有哪幾組微調（照顯示順序）。 */
export function groupsFor(f: ModTarget): Group[] {
  const out: Group[] = []
  if (f.category === '飲料') out.push('cup', 'sweet', 'top')
  if (f.category !== null && RICE_CATEGORIES.includes(f.category) && !NO_RICE_RE.test(f.name)) out.push('rice')
  // 麵量只給品名有「麵」的：麵食裡沒有麵的（舊資料還掛麵食的水餃等）不出麵量
  if (f.category === '麵食' && f.name.includes('麵')) out.push('noodle')
  // 加主菜整類都出、不看品名（使用者 2026-11-23：加的主菜不固定，會混搭）
  if (f.category === '健康餐盒') out.push('main')
  if (SKIN_RE.test(f.name)) out.push('skin')
  return out
}

export const hasMods = (f: ModTarget): boolean => groupsFor(f).length > 0

/* 打的字裡的條件字（使用者 2026-12-04：打「去皮雞腿便當」是雞腿便當＋去皮，不是它的另一個名字）。
   只認杯型、甜度、飯量、麵量、去皮；配料與加主菜的名字本身是食材（「雞腿便當」含「雞腿」），不從字認。長的先比（「一分糖」先於「半糖」之類）。
   code＝null 是「沒調」的字（無糖、大杯）：沒有代碼，打了＝那一組不照上次。
   麵少、加麵會出現在別的詞裡（review）：「牛肉麵少辣」「牛肉麵少鹹」的麵少是品名的麵＋少什麼，只有後面沒接東西（或接一點、些）才算；
   「牛肉麵麵少」「牛肉麵 麵少」不會混，後面接什麼都算。拿掉時品名的那個麵留著（「拉麵少」→「拉麵」），獨立的「麵少」整個拿掉。
   「加麵筋」「加麵線」「少麵線」是別的東西。 */
interface TextWord {
  group: Group
  code: string | null
  label: string
  re: RegExp
  /** 拿掉時換成的字 */
  keep: string | ((m: string, sp?: string) => string)
}
const plainRe = (label: string) => new RegExp(label, 'g')
const TEXT_WORDS: TextWord[] = [
  ...DEFS.filter((d) => ['cup', 'sweet', 'rice', 'noodle', 'skin'].includes(d.group)).map((d): TextWord =>
    d.code === 'noodle:less'
      ? {
          group: d.group, code: d.code, label: d.label,
          // 麵麵少｜（開頭或空白）麵少｜品名的麵＋少、後面沒接東西；後面的一點、些一起拿（review 第三輪）
          re: /麵麵少(?:一?點|一?些)?|(^|\s)麵少(?:一?點|一?些)?|麵少(?:一?點|一?些)?(?=$|[\s,，、。.!！()（）])/g,
          keep: (m, sp) => (m.startsWith('麵麵') ? '麵' : sp !== undefined ? sp : '麵'),
        }
      : d.code === 'noodle:more'
        ? { group: d.group, code: d.code, label: d.label, re: /加麵條?(?![筋線包茶])/g, keep: '' }
        : { group: d.group, code: d.code, label: d.label, re: plainRe(d.label), keep: '' },
  ),
  ...([
    { group: 'noodle', code: 'noodle:less', label: '少麵', re: /少麵(?:一?點|一?些)?(?![筋線包茶])/g, keep: '' },
    { group: 'sweet', code: null, label: '無糖', re: plainRe('無糖'), keep: '' },
    { group: 'cup', code: null, label: '大杯', re: plainRe('大杯'), keep: '' },
  ] satisfies TextWord[]),
].sort((a, b) => b.label.length - a.label.length)
/** 冰量、溫度：沒有對應的微調，但也不是品名——找的時候、收叫法時都拿掉（「紅茶 半糖少冰」找紅茶，review） */
const ICE_RE = /完全去冰|去冰|少冰|微冰|半冰|正常冰|常溫|溫熱/g
/** 只用來判斷「整段都是點餐條件」：單字的冰、熱、溫，加配料（「紅茶 半糖 加珍珠」） */
const ORDER_ONLY_RE = new RegExp(`[冰熱溫]|加?(?:${DEFS.filter((d) => d.group === 'top').map((d) => d.label).join('|')})`, 'g')
const tidy = (s: string) => s.replace(/\s+/g, ' ').trim()
const strip = (s: string, w: TextWord) => (typeof w.keep === 'string' ? s.replace(w.re, w.keep) : s.replace(w.re, (m, sp?: string) => (w.keep as (m: string, sp?: string) => string)(m, sp)))
// search 不看 lastIndex（g 旗標的 test 會記上次的位置）
const has = (s: string, w: TextWord) => s.search(w.re) !== -1

/** 找東西時拿掉條件字與冰量（「去皮雞腿便當」找雞腿便當、「綠茶無糖」找綠茶）；拿完是空的回原字。 */
export function stripModWords(text: string): string {
  const rest = tidy(TEXT_WORDS.reduce(strip, text).replace(ICE_RE, ''))
  return rest || text
}

/** 整段只有點餐條件（「半糖」「去皮 少飯」「半糖少冰」「半糖 加珍珠」）：框裡「紅茶 半糖」的半糖不是品名、紅茶也不是店名；
 *  「去皮 雞腿便當」的去皮也不是店名。 */
export function isModOnly(text: string): boolean {
  return !!text.trim() && !TEXT_WORDS.reduce((s, w) => s.replace(w.re, ''), text).replace(ICE_RE, '').replace(ORDER_ONLY_RE, '').replace(/\s+/g, '')
}

/** 打的字裡、這樣食物適用的條件字 → 勾它時直接選好的條件；clear＝打了「無糖」「大杯」的組（不照上次）；
 *  rest＝拿掉條件字、冰量後剩下的（收叫法用，可能是空字串）。
 *  品名本身寫了某一組的調整（「綠茶半糖」的半糖）那一組不從打的字認、但字照樣拿掉（不收成叫法）；
 *  品名裡的「無糖」「大杯」就是沒調的基準，照常認（「無糖豆漿」打「豆漿半糖」＝半糖，review）。 */
export function modsInText(text: string, f: ModTarget): { mods: string[]; clear: Group[]; rest: string } {
  const groups = groupsFor(f).filter((g) => !TEXT_WORDS.some((w) => w.group === g && w.code && has(f.name, w)))
  let rest = text
  const codes: string[] = []
  const clear: Group[] = []
  for (const w of TEXT_WORDS) {
    if (!has(rest, w)) continue
    // 不適用的組（雞胸沒有皮可去）不選，但字照樣拿掉：條件字一律不收成叫法（review 第三輪）
    if (groups.includes(w.group)) {
      if (w.code) codes.push(w.code)
      else if (!clear.includes(w.group)) clear.push(w.group)
    }
    rest = strip(rest, w)
  }
  return { mods: normalizeMods(codes, f), clear, rest: tidy(rest.replace(ICE_RE, '')) }
}

/** 各組的選項（給畫面排鈕）。 */
export function optionsOf(group: Group): { code: string; label: string }[] {
  return DEFS.filter((d) => d.group === group).map(({ code, label }) => ({ code, label }))
}

/** 單選的組：同組只留最後一個。配料與加主菜可複選；去皮是開關。 */
const SINGLE: Group[] = ['cup', 'sweet', 'rice', 'noodle', 'skin']

/** 清掉不認得的、這樣食物不適用的、重複的；單選組只留最後一個；照固定順序排（存進 DB 的順序穩定，比對才準）。 */
export function normalizeMods(codes: readonly unknown[], f: ModTarget): string[] {
  const groups = groupsFor(f)
  const picked = new Map<Group, string[]>()
  for (const c of codes) {
    if (typeof c !== 'string') continue
    const d = DEF.get(c)
    if (!d || !groups.includes(d.group)) continue
    const list = picked.get(d.group) ?? []
    if (SINGLE.includes(d.group)) picked.set(d.group, [c])
    else if (!list.includes(c)) picked.set(d.group, [...list, c])
  }
  const all = [...picked.values()].flat()
  return DEFS.map((d) => d.code).filter((c) => all.includes(c))
}

/** 切換一顆鈕：單選組按同一顆＝取消、按別顆＝換；配料與去皮是開關。 */
export function toggleMod(current: readonly string[], code: string, f: ModTarget): string[] {
  const d = DEF.get(code)
  if (!d) return [...current]
  if (current.includes(code)) return current.filter((c) => c !== code)
  const rest = SINGLE.includes(d.group) ? current.filter((c) => DEF.get(c)?.group !== d.group) : [...current]
  return normalizeMods([...rest, code], f)
}

const round1 = (n: number) => Math.round(n * 10) / 10
const clamp = (m: Macros): Macros => ({
  kcal: round1(Math.max(0, m.kcal)),
  protein: round1(Math.max(0, m.protein)),
  fat: round1(Math.max(0, m.fat)),
  carb: round1(Math.max(0, m.carb)),
})
const add = (a: Macros, b: Macros, k = 1): Macros => ({
  kcal: a.kcal + b.kcal * k,
  protein: a.protein + b.protein * k,
  fat: a.fat + b.fat * k,
  carb: a.carb + b.carb * k,
})

/** 這筆的白飯克數：碳水大多來自飯，用碳水回推，最多 maxG（便當 250 g、健康餐盒 150 g）。 */
export const riceGramsOf = (base: Macros, maxG: number = RICE_MAX_G): number => Math.min(maxG, Math.max(0, base.carb) / (RICE_PER_100.carb / 100))
/** 這碗的熟麵克數：同理，最多 300 g。 */
export const noodleGramsOf = (base: Macros): number => Math.min(NOODLE_MAX_G, Math.max(0, base.carb) / (NOODLE_PER_100.carb / 100))

/** 一步一步的調整（給展開後的算式用）。kcal 是這一步帶來的熱量變化；cup 是倍數那一步。 */
export interface ModStep {
  label: string
  /** 'mul'＝乘上倍數；'add'＝加或減熱量 */
  kind: 'mul' | 'add'
  value: number
  /** 甜度那一步的糖克數（算式寫「微糖 11 g」） */
  sugarG?: number
}

/** 套用微調：順序固定——杯型（整筆乘）→ 甜度（加糖）→ 配料（加，不縮）→ 飯量 → 麵量 → 加主菜 → 去皮。結果不低於 0、取到一位小數。 */
export function applyMods(base: Macros, codes: readonly string[], f: ModTarget): { result: Macros; steps: ModStep[] } {
  const { value, steps } = applyRaw(base, normalizeMods(codes, f), riceMaxOf(f))
  return { result: clamp(value), steps }
}

/** applyMods 還沒夾 0、還沒取位數的那一段（反推要用連續的值，夾過的算不出該往哪調）。mods 已正規化；riceMax＝這類的白飯上限。 */
function applyRaw(base: Macros, mods: readonly string[], riceMax: number): { value: Macros; steps: ModStep[] } {
  let v: Macros = { ...base }
  const steps: ModStep[] = []
  const medium = mods.includes('cup:m')
  if (medium) {
    v = { kcal: v.kcal * MEDIUM_CUP, protein: v.protein * MEDIUM_CUP, fat: v.fat * MEDIUM_CUP, carb: v.carb * MEDIUM_CUP }
    steps.push({ label: '中杯', kind: 'mul', value: MEDIUM_CUP })
  }
  for (const s of SWEET) {
    if (!mods.includes(s.code)) continue
    const g = FULL_SUGAR_G * s.ratio * (medium ? MEDIUM_CUP : 1)
    v = add(v, { kcal: g * 4, protein: 0, fat: 0, carb: g })
    steps.push({ label: s.label, kind: 'add', value: g * 4, sugarG: g })
  }
  for (const t of TOPPINGS) {
    if (!mods.includes(t.code)) continue
    v = add(v, t.m)
    steps.push({ label: t.label, kind: 'add', value: t.m.kcal })
  }
  for (const r of RICE) {
    if (!mods.includes(r.code)) continue
    const g = riceGramsOf(base, riceMax) * r.frac
    v = add(v, RICE_PER_100, -g / 100)
    steps.push({ label: r.label, kind: 'add', value: (-g * RICE_PER_100.kcal) / 100 })
  }
  for (const n of NOODLE) {
    if (!mods.includes(n.code)) continue
    const g = noodleGramsOf(base) * n.frac
    v = add(v, NOODLE_PER_100, g / 100)
    steps.push({ label: n.label, kind: 'add', value: (g * NOODLE_PER_100.kcal) / 100 })
  }
  for (const m of MAINS) {
    if (!mods.includes(m.code)) continue
    v = add(v, m.m)
    steps.push({ label: m.label, kind: 'add', value: m.m.kcal })
  }
  if (mods.includes('skin:off')) {
    v = add(v, SKIN_OFF)
    steps.push({ label: '去皮', kind: 'add', value: SKIN_OFF.kcal })
  }
  return { value: v, steps }
}

const KEYS = ['kcal', 'protein', 'fat', 'carb'] as const
/** 反推的容差（spec 第三段）：重算回來熱量差 1 卡內、營養素差 0.5 g 內才算反推成功。 */
const INVERT_KCAL_TOL = 1
const INVERT_G_TOL = 0.5

/**
 * 反推基準（spec「AI 依類型給微調」）：AI 給的是「照它假設的條件」估出來的數字，要找一個基準，
 * 讓 applyMods(基準, codes) 算回同一組數字——使用者改條件時才能從這個基準重算。
 * 做法：從 result 出發逐步修正（每一欄照它自己的斜率修，斜率用差分量；微調都是乘倍數、加常數、或按碳水比例加減飯麵，
 * 所以幾步就收斂）。不要飯的那份飯從結果看不出有多少，當成拿掉了一整份上限的飯（便當 250 g、健康餐盒 150 g）。
 * 找不到合理的基準（任一欄要小於 −0.5，例如 AI 說全糖、熱量卻比糖本身還少）或不收斂 → null。沒有條件就是 result 本身。
 */
export function invertMods(result: Macros, codes: readonly string[], f: ModTarget): Macros | null {
  const mods = normalizeMods(codes, f)
  if (!mods.length) return { ...result }
  const solved = solveBase(result, mods, riceMaxOf(f))
  if (!solved) return null
  const b = solved.base
  if (KEYS.some((k) => b[k] < -INVERT_G_TOL)) return null
  const base = clamp(b)
  const back = applyMods(base, mods, f).result
  const ok = Math.abs(back.kcal - result.kcal) <= INVERT_KCAL_TOL &&
    (['protein', 'fat', 'carb'] as const).every((k) => Math.abs(back[k] - result[k]) <= INVERT_G_TOL)
  return ok ? base : null
}

/** 反推的迭代本身（不夾 0、不驗算）：每一欄照它自己的斜率修，斜率用差分量。斜率是 0（拿掉的量看不出來）回 null；
 *  converged＝50 步內算回 result（差 1e-6 內）。mods 已正規化、非空。 */
function solveBase(result: Macros, mods: readonly string[], riceMax: number): { base: Macros; converged: boolean } | null {
  let b: Macros = mods.includes('rice:none') ? add(result, RICE_PER_100, riceMax / 100) : { ...result }
  for (let i = 0; i < 50; i++) {
    const out = applyRaw(b, mods, riceMax).value
    if (KEYS.every((k) => Math.abs(result[k] - out[k]) < 1e-6)) return { base: b, converged: true }
    const next = { ...b }
    for (const k of KEYS) {
      const bumped = applyRaw({ ...b, [k]: b[k] + 1 }, mods, riceMax).value[k]
      const slope = bumped - out[k]
      if (!(Math.abs(slope) > 1e-9)) return null
      next[k] = b[k] + (result[k] - out[k]) / slope
    }
    b = next
  }
  return { base: b, converged: false }
}

/**
 * AI 原本那組數字用的反推（使用者 2026-11-30）：算得回去就跟 invertMods 一樣（exact＝true）；算不回去是因為基準有一欄要是負的——
 * AI 心裡的糖、配料比程式的常數少（prereg-v2 的飲料 45 樣有 9 樣，例如「50嵐 四季春加寒天 少糖」AI 180 卡，程式少糖 144 ＋ 寒天 60 ＝ 204、
 * 基準 −24）——就把負的那幾欄夾成 0 當基準（exact＝false），不再要求算回 AI 的數字；畫面改顯示 applyMods(這個基準) 的數字，
 * 微調照常出，跟食品庫的換算對得起來。迭代本身不收斂或算出非數字 → null。
 * 只給 AI 原本的數字用：使用者手打的熱量不夾，算不回去就照 invertMods 收起微調（estimate.settleKcal）。
 */
export function invertModsClamped(result: Macros, codes: readonly string[], f: ModTarget): { base: Macros; exact: boolean } | null {
  const exact = invertMods(result, codes, f)
  if (exact) return { base: exact, exact: true }
  const solved = solveBase(result, normalizeMods(codes, f), riceMaxOf(f))
  if (!solved || !solved.converged || !KEYS.every((k) => Number.isFinite(solved.base[k]))) return null
  return { base: clamp(solved.base), exact: false }
}

/** 各組的名字（讀屏「甜度：全糖」、選項那一排的組名）。 */
export const GROUP_LABEL: Record<Group, string> = { cup: '杯型', sweet: '甜度', top: '配料', rice: '飯量', noodle: '麵量', main: '加主菜', skin: '雞皮' }
/** 單選組「沒調」那一格的字。 */
export const GROUP_DEFAULT: Partial<Record<Group, string>> = { cup: '大杯', sweet: '無糖', rice: '正常飯量', noodle: '正常麵量', skin: '帶皮' }

/** 記一筆「這一餐」展開後那一句話的一顆字（樣張 `_design-sample/ai-row.html` 乙，使用者 2026-11-30 選）。
 *  ghost＝可複選的組還沒選（「＋配料」「＋主菜」）；codes＝這一組現在選的代碼。 */
export interface ModToken {
  group: Group
  label: string
  ghost: boolean
  codes: string[]
}

/** 一句話：每一組一顆字，照 groupsFor 的順序。單選組寫現在選的（沒選寫「大杯」「無糖」「正常飯量」…），
 *  可複選的組選了寫「＋珍珠＋寒天」、沒選是 ghost「＋配料」「＋主菜」。 */
export function modTokens(codes: readonly string[], f: ModTarget): ModToken[] {
  const mods = normalizeMods(codes, f)
  return groupsFor(f).map((g) => {
    const picked = mods.filter((c) => DEF.get(c)!.group === g)
    if (g === 'top' || g === 'main') {
      return picked.length
        ? { group: g, label: picked.map((c) => `＋${DEF.get(c)!.label}`).join(''), ghost: false, codes: picked }
        : { group: g, label: g === 'top' ? '＋配料' : '＋主菜', ghost: true, codes: [] }
    }
    return { group: g, label: picked.length ? DEF.get(picked[0])!.label : GROUP_DEFAULT[g]!, ghost: false, codes: picked }
  })
}

/** 兩組條件在這一組是不是一樣（AI 估計的小太陽點：現在選的跟 AI 假設的一樣才標）。 */
export function sameInGroup(a: readonly string[], b: readonly string[], g: Group): boolean {
  const pick = (xs: readonly string[]) => xs.filter((c) => DEF.get(c)?.group === g).sort().join()
  return pick(a) === pick(b)
}

/** 這顆字要不要標「AI 估計」的小太陽點：AI 的列、現在選的跟 AI 假設的一樣；還沒選的「＋配料」不標（沒有東西可標）。 */
export const aiMarked = (t: ModToken, mods: readonly string[], aiMods: readonly string[]): boolean => !t.ghost && sameInGroup(mods, aiMods, t.group)

/** 單選組選一格（null＝「沒調」那一格）：同組換掉，其他組不動。 */
export function pickInGroup(current: readonly string[], g: Group, code: string | null, f: ModTarget): string[] {
  const rest = current.filter((c) => DEF.get(c)?.group !== g)
  return normalizeMods(code ? [...rest, code] : rest, f)
}

/** 摘要那一行：永遠寫現在的狀態（使用者 2026-11-23：沒調過也寫「大杯・無糖」「正常飯量」）。 */
export function summaryOf(codes: readonly string[], f: ModTarget): string {
  const mods = normalizeMods(codes, f)
  const label = (c: string) => DEF.get(c)!.label
  const parts: string[] = []
  for (const g of groupsFor(f)) {
    const inGroup = mods.filter((c) => DEF.get(c)!.group === g)
    if (g === 'cup') parts.push(inGroup.length ? label(inGroup[0]) : '大杯')
    else if (g === 'sweet') parts.push(inGroup.length ? label(inGroup[0]) : '無糖')
    else if (g === 'top') parts.push(...inGroup.map((c) => `＋${label(c)}`))
    else if (g === 'main') parts.push(...(inGroup.length ? inGroup.map((c) => `＋${label(c)}`) : ['沒加主菜']))
    else if (g === 'rice') parts.push(inGroup.length ? label(inGroup[0]) : '正常飯量')
    else if (g === 'noodle') parts.push(inGroup.length ? label(inGroup[0]) : '正常麵量')
    else if (g === 'skin' && inGroup.length) parts.push('去皮')
  }
  return parts.length ? parts.join('・') : '帶皮'
}

/** 紀錄品名後面的括號：只寫有調的；沒調就空字串。 */
export function suffixOf(codes: readonly string[], f: ModTarget): string {
  const mods = normalizeMods(codes, f)
  if (!mods.length) return ''
  const label = (c: string) => DEF.get(c)!.label
  const plus = (c: string) => DEF.get(c)!.group === 'top' || DEF.get(c)!.group === 'main'
  return `（${mods.map((c) => (plus(c) ? `＋${label(c)}` : label(c))).join('・')}）`
}

/** 展開後最下面的算式：「165 × 0.7 ＋ 微糖 11 g ＝ 160 卡」。沒調就 null。 */
export function calcLineOf(base: Macros, codes: readonly string[], f: ModTarget): string | null {
  const { result, steps } = applyMods(base, codes, f)
  if (!steps.length) return null
  const fmt = (n: number) => String(Math.round(n))
  const parts = [fmt(base.kcal)]
  for (const s of steps) {
    if (s.kind === 'mul') parts.push(`× ${s.value}`)
    else if (s.sugarG !== undefined) parts.push(`＋ ${s.label} ${fmt(s.sugarG)} g`)
    else parts.push(`${s.value < 0 ? '−' : '＋'} ${s.label} ${fmt(Math.abs(s.value))}`)
  }
  return `${parts.join(' ')} ＝ ${fmt(result.kcal)} 卡`
}
