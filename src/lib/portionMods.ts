/* 份量微調（spec「份量微調＋類型壓縮…」，使用者 2026-11-23 核可）：記一餐時依類型按幾顆鈕，從食品庫那一筆的基準值推算。
   純邏輯、不碰 DOM。數字出處見 spec 那一節的表格；標「假設」的四個（一分糖 15%、少飯 1/3、麵少／加麵、去皮 80 卡）使用者同意先用。
   紀錄（intake）存調整後的單份快照＋mods 代碼；食品庫那一筆不動。 */

export interface Macros {
  kcal: number
  protein: number
  fat: number
  carb: number
}

/** 判斷哪些鈕適用要看的食物欄位。custom＝自己加的選項（段 3b，customMods.withCustomMods 建）：沒給（表讀不到、呼叫端沒接）時
 *  自訂代碼一律當解不出來（照留、不算、微調收起，同 3a）。 */
export interface ModTarget {
  name: string
  category: string | null
  custom?: CustomCtx | null
}

/** 自己加的一個選項（mod_options 一列，customMods 從表轉來）。factor 與 m 只有一個：乘倍數（四欄同比例）或加減一份。 */
export interface CustomOption {
  id: number
  label: string
  factor: number | null
  m: Macros | null
  verified: boolean
}
/** 這一樣按得到的一組自己加的（同名只留最貼近的那組，customMods.groupsForFood）。 */
export interface CustomGroup {
  id: number
  name: string
  choose: 'one' | 'many'
  /** 選一個的組：第一格（現在的樣子）叫什麼；可以選好幾個的是 null。 */
  baseLabel: string | null
  scope: 'food' | 'store_kind' | 'category'
  scopeValue: string | null
  /** 還在的選項（照 sort）。 */
  options: readonly CustomOption[]
}
export interface CustomCtx {
  /** 這一樣按得到的組（照建立順序：倍數也照這個順序乘）。 */
  groups: readonly CustomGroup[]
  /** 料單補的料（共用的那一組，品名出挑料的才用得到）。 */
  picks: readonly CustomOption[]
  /** 全部選項的名字（含已刪、已經不套這一樣的）：紀錄的後綴照樣寫得出「（大）」。 */
  names: ReadonlyMap<number, { label: string; kind: 'one' | 'many' | 'pick' }>
}

export type Group = 'cup' | 'sweet' | 'top' | 'rice' | 'noodle' | 'main' | 'skin' | 'pick' | 'oil'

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

/** 挑料（spec「挑料：滷味、鹽水雞、麻辣燙」，使用者 2026-12-11 核可）：一份＝點一下；數字照 spec 料單那張表抄（食藥署 InfoId 20 或包裝標示，
 *  每份克數與出處、哪幾個是假設都寫在那張表）。代碼 `pick:<id>:<份數>`，id 是穩定的英文代號，不要改名（舊紀錄存的是它）。 */
export const PICK_GROUPS = ['豆製品', '肉與內臟', '蛋', '蔬菜菇類', '主食'] as const
/** 料單最後一段：自己補的料（段 3b，id `u<選項 id>`）。 */
export const OWN_PICK_GROUP = '自己加的'
export interface PickItem {
  id: string
  label: string
  group: (typeof PICK_GROUPS)[number] | typeof OWN_PICK_GROUP
  m: Macros
}
export const PICKS: readonly PickItem[] = [
  { id: 'tofu-skin', label: '豆皮', group: '豆製品', m: { kcal: 78, protein: 3.8, fat: 6.5, carb: 1.0 } }, // 炸過的，日式炸豆皮 R4700501 20 g
  { id: 'tofu-pouch', label: '豆包', group: '豆製品', m: { kcal: 69, protein: 8.3, fat: 3.6, carb: 0.8 } }, // 沒炸過的，豆腐皮 R4700401 33 g
  { id: 'tofu-sq', label: '豆干', group: '豆製品', m: { kcal: 64, protein: 7.0, fat: 3.4, carb: 1.4 } }, // 小方豆干 R4700203 40 g
  { id: 'frozen-tofu', label: '凍豆腐', group: '豆製品', m: { kcal: 52, protein: 5.2, fat: 2.8, carb: 1.6 } }, // 冷凍豆腐 R4701001 40 g
  { id: 'stinky-tofu', label: '臭豆腐', group: '豆製品', m: { kcal: 75, protein: 7.8, fat: 3.9, carb: 2.1 } }, // 沒炸的，包裝標示 70 g
  { id: 'chicken-breast', label: '雞胸肉', group: '肉與內臟', m: { kcal: 166, protein: 33.1, fat: 2.7, carb: 0.9 } }, // I0402402 142 g
  { id: 'gizzard', label: '雞胗', group: '肉與內臟', m: { kcal: 45, protein: 8.3, fat: 1.0, carb: 0.2 } }, // I0420401 50 g
  { id: 'chicken-heart', label: '雞心', group: '肉與內臟', m: { kcal: 48, protein: 3.3, fat: 3.7, carb: 0 } }, // I0420101 25 g
  { id: 'cockscomb', label: '雞冠', group: '肉與內臟', m: { kcal: 42, protein: 4.1, fat: 2.7, carb: 0.2 } }, // 估計值：雞腳 I0420801 20 g
  { id: 'pork-slice', label: '豬肉片', group: '肉與內臟', m: { kcal: 104, protein: 9.5, fat: 7.0, carb: 0 } }, // 豬上肩肉 I0300301 50 g
  { id: 'beef-slice', label: '牛肉片', group: '肉與內臟', m: { kcal: 125, protein: 9.6, fat: 9.4, carb: 0 } }, // 牛肉火鍋片 I01101 50 g
  { id: 'duck-blood', label: '麻辣鴨血', group: '肉與內臟', m: { kcal: 22, protein: 4.5, fat: 0.2, carb: 0 } }, // 鴨血 I0520101 75 g
  { id: 'braised-egg', label: '滷蛋', group: '蛋', m: { kcal: 80, protein: 7.1, fat: 4.8, carb: 2.0 } }, // K01201 一顆 43.3 g
  { id: 'quail-egg', label: '鳥蛋', group: '蛋', m: { kcal: 83, protein: 5.7, fat: 5.0, carb: 3.9 } }, // 鵪鶉滷蛋 K0320101 5 顆 35 g
  { id: 'broccoli', label: '綠花椰', group: '蔬菜菇類', m: { kcal: 42, protein: 3.7, fat: 0.4, carb: 7.2 } }, // 青花菜 E5800402 110 g
  { id: 'cabbage', label: '高麗菜', group: '蔬菜菇類', m: { kcal: 16, protein: 0.9, fat: 0.1, carb: 3.4 } }, // 甘藍 E30001 70 g
  { id: 'cucumber', label: '小黃瓜', group: '蔬菜菇類', m: { kcal: 15, protein: 0.8, fat: 0.1, carb: 3.1 } }, // 花胡瓜 E6400201 100 g
  { id: 'enoki', label: '金針菇', group: '蔬菜菇類', m: { kcal: 15, protein: 1.0, fat: 0.1, carb: 2.9 } }, // G1600101 40 g
  { id: 'king-oyster', label: '杏鮑菇', group: '蔬菜菇類', m: { kcal: 21, protein: 1.4, fat: 0.1, carb: 4.2 } }, // G13002 50 g
  { id: 'instant-noodle', label: '王子麵', group: '主食', m: { kcal: 249, protein: 4.2, fat: 11.3, carb: 32.6 } }, // 包裝標示一包 50 g
  { id: 'glass-noodle', label: '冬粉', group: '主食', m: { kcal: 140, protein: 0, fat: 0, carb: 35.0 } }, // 冬粉（乾）R4600201 40 g
]
const PICK_BY_ID = new Map(PICKS.map((p) => [p.id, p]))
/** 同一樣料最多幾份（假設，擋手滑）。 */
export const PICK_MAX_QTY = 9
/** intake.mods 最多幾個代碼（schema 的 check：cardinality(mods) <= 12）。 */
export const MAX_MODS = 12
const PICK_CODE_RE = /^pick:([a-z-]+):([1-9])$/
/** 自己補的料的代碼（段 3b）：`pick:u<選項 id>:<份數>`。 */
const OWN_PICK_RE = /^pick:u(\d+):([1-9])$/
/** 自己加的選項的代碼：`x:<選項 id>`（選項的 id，不是組的）。 */
const X_RE = /^x:(\d+)$/
/** 料單上自己補的那幾樣（只給品名出挑料的；沒有 custom 是空的）。 */
function ownPicks(f: ModTarget | null | undefined): PickItem[] {
  return (f?.custom?.picks ?? []).flatMap((o) => (o.m ? [{ id: `u${o.id}`, label: o.label, group: OWN_PICK_GROUP, m: o.m }] : []))
}
/** 這一樣的料單：內建的＋自己補的（排最後一段）。 */
export const pickItemsOf = (f: ModTarget | null | undefined): PickItem[] => [...PICKS, ...ownPicks(f)]
/** 挑料的代碼 → 料與份數；不認得的料、份數不在 1–9 的是 null。自己補的料要給 f（解得出來才算）。 */
export function parsePick(code: string, f?: ModTarget | null): { item: PickItem; n: number } | null {
  const m = PICK_CODE_RE.exec(code)
  if (m) {
    const item = PICK_BY_ID.get(m[1])
    return item ? { item, n: Number(m[2]) } : null
  }
  const u = OWN_PICK_RE.exec(code)
  const own = u ? ownPicks(f).find((p) => p.id === `u${u[1]}`) : undefined
  return own && u ? { item: own, n: Number(u[2]) } : null
}
const pickCode = (id: string, n: number) => `pick:${id}:${n}`
/** 自己加的選項的代碼（`x:<選項 id>`）。 */
export const customCode = (optionId: number): string => `x:${optionId}`
/** 自己加的選項的代碼（段 3b 的兩種格式：`x:<選項 id>`、`pick:u<料 id>:<份數>`）。解不出來的（表讀不到、選項已刪、組已經不套這一樣）
    照留不丟、不算數字、微調那句收起，改份數用那筆紀錄自己的單份值（spec 3b「選項不會被弄丟」，3a 先上）。 */
const CUSTOM_CODE_RE = /^(?:x:\d+|pick:u\d+:[1-9])$/
/** 解得出來的自訂選項：那一組與那個選項（這一樣按得到的才算）。 */
function customOf(code: string, f: ModTarget): { g: CustomGroup; o: CustomOption } | null {
  const m = X_RE.exec(code)
  if (!m) return null
  const id = Number(m[1])
  for (const g of f.custom?.groups ?? []) {
    const o = g.options.find((x) => x.id === id)
    if (o) return { g, o }
  }
  return null
}
/** 自訂代碼這一樣解得出來（按得到的組的選項、或料單補的料而這一樣有挑料）。 */
const customKnown = (code: string, f: ModTarget): boolean => customOf(code, f) !== null || (groupsFor(f).includes('pick') && parsePick(code, f) !== null)
/** 這組代碼裡有沒有這一樣解不出來的自訂選項（有就收起微調、用紀錄自己的單份值）。 */
export const hasUnknownMods = (codes: readonly unknown[] | null | undefined, f: ModTarget): boolean =>
  (codes ?? []).some((c) => typeof c === 'string' && CUSTOM_CODE_RE.test(c) && !customKnown(c, f))
/** 內建代碼的字（「不要飯」「去皮」）；認不得的是 null。 */
export const modLabel = (code: string): string | null => DEF.get(code)?.label ?? null
/** 兩組代碼認得的那半一樣（解不出來的自訂選項不算、不看順序）：帶這種選項的紀錄，它的單份值只在認得的那半沒變時用得上。 */
export function sameKnownMods(a: readonly string[], b: readonly string[], f: ModTarget): boolean {
  const known = (m: readonly string[]) => [...new Set(m.filter((c) => !CUSTOM_CODE_RE.test(c) || customKnown(c, f)))].sort().join(',')
  return known(a) === known(b)
}
/** 自訂代碼寫在後綴的名字（含已刪、已不套這一樣的；表讀不到是 null）：選一個的「大」、好幾個的「＋滷蛋」、料「豆干×2」。 */
function customName(code: string, f: ModTarget): string | null {
  const x = X_RE.exec(code)
  const u = x ? null : OWN_PICK_RE.exec(code)
  const id = Number((x ?? u)?.[1])
  const nm = Number.isFinite(id) ? f.custom?.names.get(id) : undefined
  if (!nm) return null
  if (u) return Number(u[2]) > 1 ? `${nm.label}×${u[2]}` : nm.label
  return nm.kind === 'many' ? `＋${nm.label}` : nm.label
}
/** 一般調味＝＋1 小匙油 5 g（spec 標「假設」）；少油＝0。只淋在挑的料上：沒挑料時不算。 */
const OIL_NORMAL: Macros = { kcal: 45, protein: 0, fat: 5, carb: 0 }
/* 挑料出現的品名（看品名、不看類型：臭豆腐、肉圓也是小吃） */
const PICK_RE = /滷味|鹽水雞|麻辣燙/

const DEFS: ModDef[] = [
  { code: 'cup:m', group: 'cup', label: '中杯' },
  ...SWEET.map((s) => ({ code: s.code, group: 'sweet' as const, label: s.label })),
  ...TOPPINGS.map((t) => ({ code: t.code, group: 'top' as const, label: t.label })),
  ...RICE.map((r) => ({ code: r.code, group: 'rice' as const, label: r.label })),
  ...NOODLE.map((n) => ({ code: n.code, group: 'noodle' as const, label: n.label })),
  ...MAINS.map((m) => ({ code: m.code, group: 'main' as const, label: m.label })),
  { code: 'skin:off', group: 'skin', label: '去皮' },
]
/** 調味（單選）：不給 AI（不在 MOD_CODES），只跟著挑料出。 */
const OIL_DEFS: ModDef[] = [
  { code: 'oil:less', group: 'oil', label: '少油' },
  { code: 'oil:normal', group: 'oil', label: '一般' },
]
const DEF = new Map([...DEFS, ...OIL_DEFS].map((d) => [d.code, d]))
/** 全部代碼（照固定順序）。supabase/functions/read-label/handler.ts 有一份同樣的清單（Edge Function 不能 import src），
    兩份由 handler.test.ts 比對，改這裡要一起改那裡。挑料與調味不在裡面：AI 不假設挑了什麼料。 */
export const MOD_CODES: readonly string[] = DEFS.map((d) => d.code)
/** 一個代碼屬於哪一組（挑料的代碼帶份數，不在 DEF 表裡；自己補的料要 f 才認得）。自訂選項（`x:`）不屬於內建的組，是 undefined。 */
const groupOf = (code: string, f?: ModTarget | null): Group | undefined => DEF.get(code)?.group ?? (parsePick(code, f) ? 'pick' : undefined)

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
  if (PICK_RE.test(f.name)) out.push('pick', 'oil')
  return out
}

/** 挑料的底（spec「基準」）：品名出挑料、食品庫那一筆是 0 卡（空的底，料從 0 加起）。底不是 0 的（鹽水雞套餐、還沒改成 0 的舊滷味）料加在它自己的數字上。 */
export const isPickBase = (f: ModTarget, baseKcal: number): boolean => baseKcal === 0 && groupsFor(f).includes('pick')
/** 挑了的料（照料單順序：內建的在前、自己補的在後）。f＝這一樣（自己補的料要它才認得；沒給只認內建的）。 */
export function picksOf(codes: readonly string[], f?: ModTarget | null): { item: PickItem; n: number }[] {
  const byId = new Map<string, number>()
  for (const c of codes) {
    const p = parsePick(c, f)
    if (p) byId.set(p.item.id, p.n)
  }
  return pickItemsOf(f).flatMap((item) => (byId.has(item.id) ? [{ item, n: byId.get(item.id)! }] : []))
}
/** 這一樣料現在幾份（沒挑＝0）。 */
export const pickCount = (codes: readonly string[], id: string, f?: ModTarget | null): number => picksOf(codes, f).find((p) => p.item.id === id)?.n ?? 0
/** 一次最多挑幾樣：12 個代碼扣掉別的組佔的；空的底還沒選調味時，挑第一樣會帶上「一般」，也先扣掉那一格。 */
export function pickLimit(codes: readonly string[], f: ModTarget, pickBase: boolean): number {
  const mods = normalizeMods(codes, f)
  const others = mods.filter((c) => groupOf(c, f) !== 'pick').length
  const oilToCome = pickBase && !mods.some((c) => groupOf(c) === 'oil') ? 1 : 0
  return MAX_MODS - others - oilToCome
}
/** 點一下加一份：已挑的再加一份（最多 9 份）；沒挑的挑上 1 份（滿了不動）。空的底還沒選調味時帶上「一般」（spec「預設一般」，withPickOil）。 */
export function addPick(codes: readonly string[], id: string, f: ModTarget, pickBase: boolean): string[] {
  const mods = normalizeMods(codes, f)
  if (!pickItemsOf(f).some((p) => p.id === id) || !groupsFor(f).includes('pick')) return mods
  const n = pickCount(mods, id, f)
  if (n >= PICK_MAX_QTY) return mods
  if (n === 0 && picksOf(mods, f).length >= pickLimit(mods, f, pickBase)) return mods
  const rest = mods.filter((c) => parsePick(c, f)?.item.id !== id)
  return withPickOil([...rest, pickCode(id, n + 1)], f, pickBase)
}
/** 「−」拿掉一份；到 0 就整樣拿掉。料全拿掉時調味一起拿掉（沒挑料調味不算，留著只是存一個沒意義的代碼）。 */
export function dropPick(codes: readonly string[], id: string, f: ModTarget): string[] {
  const mods = normalizeMods(codes, f)
  const n = pickCount(mods, id, f)
  if (n === 0) return mods
  const rest = mods.filter((c) => parsePick(c, f)?.item.id !== id)
  const next = normalizeMods(n > 1 ? [...rest, pickCode(id, n - 1)] : rest, f)
  return picksOf(next, f).length ? next : next.filter((c) => groupOf(c) !== 'oil')
}
/** 空的底有挑料、還沒有調味代碼 → 帶上「一般」（預設）：挑第一樣時，與底還不是 0 時記的有料紀錄（照上次、常吃帶進來）都走這裡，
 *  畫面上「一般」按著、數字也算 45，兩邊才對得上。12 個代碼已滿就不加（加了會擠掉一樣料）；這時調味那一排兩顆都不按著，照實不算。 */
export function withPickOil(codes: readonly string[], f: ModTarget, pickBase: boolean): string[] {
  const mods = normalizeMods(codes, f)
  const want = pickBase && picksOf(mods, f).length > 0 && !mods.some((c) => groupOf(c) === 'oil') && mods.length < MAX_MODS
  return want ? normalizeMods([...mods, 'oil:normal'], f) : mods
}
/** 12 個代碼滿了（schema 上限）：「＋ 加選項」、組內「＋」、料格「＋」停用（加了也選不上）。 */
export const modsFull = (codes: readonly string[], f: ModTarget): boolean => normalizeMods(codes, f).length >= MAX_MODS
/** 12 個滿了時按這一格會不會多佔一個代碼——會的要停用：normalizeMods 會從後面砍掉別的代碼，數字悄悄變掉（review）。
 *  已經選了的、null（「沒調」那格）不會多；單選的組（內建單選、自己加的選一個）組裡已經有選的，換一格不多。挑料走 PickGrid 自己的上限。 */
export function addBlocked(current: readonly string[], code: string | null, f: ModTarget): boolean {
  if (code === null || current.includes(code) || !modsFull(current, f)) return false
  const x = customOf(code, f)
  if (x) return x.g.choose !== 'one' || !current.some((c) => customOf(c, f)?.g.id === x.g.id)
  const g = DEF.get(code)?.group
  return !g || !SINGLE.includes(g) || !current.some((c) => groupOf(c) === g)
}

export const hasMods = (f: ModTarget): boolean => groupsFor(f).length > 0 || (f.custom?.groups.length ?? 0) > 0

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
  return [...DEFS, ...OIL_DEFS].filter((d) => d.group === group).map(({ code, label }) => ({ code, label }))
}

/** 單選的組：同組只留最後一個。配料與加主菜可複選；去皮是開關；挑料一樣料一個代碼（份數寫在代碼裡）。 */
const SINGLE: Group[] = ['cup', 'sweet', 'rice', 'noodle', 'skin', 'oil']

/** 清掉不認得的、這樣食物不適用的、重複的；單選組只留最後一個；照固定順序排（存進 DB 的順序穩定，比對才準）。
 *  挑料：同一樣料只留最後一個代碼，照料單順序，排在別的組之後、調味之前；整串最多 12 個代碼（schema），超過的料從料單後面拿掉。 */
export function normalizeMods(codes: readonly unknown[], f: ModTarget): string[] {
  const groups = groupsFor(f)
  const picked = new Map<Group, string[]>()
  const pickCodes: string[] = []
  /** 解得出來的自訂選項：組 id → 代碼（選一個的只留最後一個） */
  const own = new Map<number, string[]>()
  const custom: string[] = []
  for (const c of codes) {
    if (typeof c !== 'string') continue
    if (CUSTOM_CODE_RE.test(c)) {
      const x = customOf(c, f)
      if (x) {
        const list = own.get(x.g.id) ?? []
        if (x.g.choose === 'one') own.set(x.g.id, [c])
        else if (!list.includes(c)) own.set(x.g.id, [...list, c])
      } else if (groups.includes('pick') && parsePick(c, f)) pickCodes.push(c)
      else if (!custom.includes(c)) custom.push(c)
      continue
    }
    if (parsePick(c)) {
      if (groups.includes('pick')) pickCodes.push(c)
      continue
    }
    const d = DEF.get(c)
    if (!d || !groups.includes(d.group)) continue
    const list = picked.get(d.group) ?? []
    if (SINGLE.includes(d.group)) picked.set(d.group, [c])
    else if (!list.includes(c)) picked.set(d.group, [...list, c])
  }
  const all = [...picked.values()].flat()
  const head = DEFS.map((d) => d.code).filter((c) => all.includes(c))
  const oil = OIL_DEFS.map((d) => d.code).filter((c) => all.includes(c))
  // 自己加的（解得出來的）照組的建立順序、組內照選項順序，排在內建選項後、挑料前
  const ownCodes = (f.custom?.groups ?? []).flatMap((g) => g.options.map((o) => customCode(o.id)).filter((c) => own.get(g.id)?.includes(c)))
  // 解不出來的自訂選項照原本的相對順序排在已知代碼後、調味前，算進 12 個。12 個先留給它們（它們按不回來；內建選項與挑料按得回來），
  // 剩下的照調味 → 內建選項 → 自己加的 → 挑料的順序分
  const kept = custom.slice(0, MAX_MODS)
  let room = MAX_MODS - kept.length
  const oilK = oil.slice(0, room)
  room -= oilK.length
  const headK = head.slice(0, room)
  room -= headK.length
  const ownK = ownCodes.slice(0, room)
  room -= ownK.length
  const picks = picksOf(pickCodes, f).map((p) => pickCode(p.item.id, p.n)).slice(0, room)
  return [...headK, ...ownK, ...picks, ...kept, ...oilK]
}

/** 切換一顆鈕：單選組按同一顆＝取消、按別顆＝換；配料與去皮是開關。挑料不走這裡（addPick／dropPick）。
 *  自己加的選項（`x:`）：選一個的組按同一顆＝取消、按別顆＝換；可以選好幾個的是開關。 */
export function toggleMod(current: readonly string[], code: string, f: ModTarget): string[] {
  const x = customOf(code, f)
  if (x) {
    if (current.includes(code)) return current.filter((c) => c !== code)
    const rest = x.g.choose === 'one' ? current.filter((c) => customOf(c, f)?.g.id !== x.g.id) : [...current]
    return normalizeMods([...rest, code], f)
  }
  const d = DEF.get(code)
  if (!d) return [...current]
  if (current.includes(code)) return current.filter((c) => c !== code)
  const rest = SINGLE.includes(d.group) ? current.filter((c) => groupOf(c) !== d.group) : [...current]
  return normalizeMods([...rest, code], f)
}

/** 自己加的「選一個」的組選一格（null＝第一格，現在的樣子）：同組換掉，其他不動。 */
export function pickInCustom(current: readonly string[], groupId: number, code: string | null, f: ModTarget): string[] {
  const rest = current.filter((c) => customOf(c, f)?.g.id !== groupId)
  return normalizeMods(code ? [...rest, code] : rest, f)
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

/** 套用微調：順序固定——杯型（整筆乘）→ 自己加的倍數（依組建立順序）→ 甜度（加糖）→ 配料（加，不縮）→ 飯量 → 麵量 → 加主菜 → 去皮
 *  → 自己加的加減 → 挑料（內建＋自己補的，每樣×份數）→ 調味。結果不低於 0、取到一位小數。
 *  飯量、麵量的克數照食物原本的數字算，不吃自己加的倍數（假設：「大份」不會讓「少飯」扣更多）。解不出來的自訂代碼不算。 */
export function applyMods(base: Macros, codes: readonly string[], f: ModTarget): { result: Macros; steps: ModStep[] } {
  const { value, steps } = applyRaw(base, normalizeMods(codes, f), f)
  return { result: clamp(value), steps }
}

/** applyMods 還沒夾 0、還沒取位數的那一段（反推要用連續的值，夾過的算不出該往哪調）。mods 已正規化。 */
function applyRaw(base: Macros, mods: readonly string[], f: ModTarget): { value: Macros; steps: ModStep[] } {
  const riceMax = riceMaxOf(f)
  let v: Macros = { ...base }
  const steps: ModStep[] = []
  const medium = mods.includes('cup:m')
  if (medium) {
    v = { kcal: v.kcal * MEDIUM_CUP, protein: v.protein * MEDIUM_CUP, fat: v.fat * MEDIUM_CUP, carb: v.carb * MEDIUM_CUP }
    steps.push({ label: '中杯', kind: 'mul', value: MEDIUM_CUP })
  }
  const chosen = (f.custom?.groups ?? []).flatMap((g) => g.options.filter((o) => mods.includes(customCode(o.id))))
  for (const o of chosen) {
    if (o.factor === null) continue
    const k = o.factor
    v = { kcal: v.kcal * k, protein: v.protein * k, fat: v.fat * k, carb: v.carb * k }
    steps.push({ label: o.label, kind: 'mul', value: k })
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
  for (const o of chosen) {
    if (o.factor !== null || !o.m) continue
    v = add(v, o.m)
    steps.push({ label: o.label, kind: 'add', value: o.m.kcal })
  }
  const picks = picksOf(mods, f)
  for (const { item, n } of picks) {
    v = add(v, item.m, n)
    steps.push({ label: n > 1 ? `${item.label}×${n}` : item.label, kind: 'add', value: item.m.kcal * n })
  }
  // 調味淋在挑的料上：沒挑料時不算（只剩一個調味代碼不會憑空多 45 卡）
  if (picks.length && mods.includes('oil:normal')) {
    v = add(v, OIL_NORMAL)
    steps.push({ label: '調味一般', kind: 'add', value: OIL_NORMAL.kcal })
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
  const solved = solveBase(result, mods, f)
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
function solveBase(result: Macros, mods: readonly string[], f: ModTarget): { base: Macros; converged: boolean } | null {
  let b: Macros = mods.includes('rice:none') ? add(result, RICE_PER_100, riceMaxOf(f) / 100) : { ...result }
  for (let i = 0; i < 50; i++) {
    const out = applyRaw(b, mods, f).value
    if (KEYS.every((k) => Math.abs(result[k] - out[k]) < 1e-6)) return { base: b, converged: true }
    const next = { ...b }
    for (const k of KEYS) {
      const bumped = applyRaw({ ...b, [k]: b[k] + 1 }, mods, f).value[k]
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
  const solved = solveBase(result, normalizeMods(codes, f), f)
  if (!solved || !solved.converged || !KEYS.every((k) => Number.isFinite(solved.base[k]))) return null
  return { base: clamp(solved.base), exact: false }
}

/** 各組的名字（讀屏「甜度：全糖」、選項那一排的組名）。 */
export const GROUP_LABEL: Record<Group, string> = { cup: '杯型', sweet: '甜度', top: '配料', rice: '飯量', noodle: '麵量', main: '加主菜', skin: '雞皮', pick: '料', oil: '調味' }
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
 *  可複選的組選了寫「＋珍珠＋寒天」、沒選是 ghost「＋配料」「＋主菜」。
 *  挑料一顆「料 N 樣」（N＝挑了幾樣，沒挑是 ghost「＋料」）；調味不另出一顆，在料格下面那一排。 */
export function modTokens(codes: readonly string[], f: ModTarget): ModToken[] {
  const mods = normalizeMods(codes, f)
  return groupsFor(f).filter((g) => g !== 'oil').map((g) => {
    const picked = mods.filter((c) => groupOf(c, f) === g)
    if (g === 'pick') {
      return picked.length ? { group: g, label: `料 ${picked.length} 樣`, ghost: false, codes: picked } : { group: g, label: '＋料', ghost: true, codes: [] }
    }
    if (g === 'top' || g === 'main') {
      return picked.length
        ? { group: g, label: picked.map((c) => `＋${DEF.get(c)!.label}`).join(''), ghost: false, codes: picked }
        : { group: g, label: g === 'top' ? '＋配料' : '＋主菜', ghost: true, codes: [] }
    }
    return { group: g, label: picked.length ? DEF.get(picked[0])!.label : GROUP_DEFAULT[g]!, ghost: false, codes: picked }
  })
}

/** 自己加的組那一顆字（段 3b）：接在內建的字後面、「N 份」前面。選一個的寫選了的（沒選寫第一格「中」）；
 *  可以選好幾個的選了寫「＋滷蛋＋豆干」、沒選是 ghost「＋組名」。 */
export interface CustomToken {
  key: string
  group: CustomGroup
  label: string
  ghost: boolean
  codes: string[]
}
export function customTokens(codes: readonly string[], f: ModTarget): CustomToken[] {
  const mods = normalizeMods(codes, f)
  return (f.custom?.groups ?? []).map((g) => {
    const on = g.options.filter((o) => mods.includes(customCode(o.id)))
    const picked = on.map((o) => customCode(o.id))
    const key = `x${g.id}`
    if (g.choose === 'one') return { key, group: g, label: on[0]?.label ?? g.baseLabel ?? g.name, ghost: false, codes: picked }
    return on.length ? { key, group: g, label: on.map((o) => `＋${o.label}`).join(''), ghost: false, codes: picked } : { key, group: g, label: `＋${g.name}`, ghost: true, codes: [] }
  })
}
/** 選一個的組那一排的順序：第一格（倍數 1）與各選項照倍數由小到大（小、中、大）；加減幾卡的排最後。 */
export function oneGroupCells(g: CustomGroup): { code: string | null; label: string }[] {
  const cells = [{ code: null as string | null, label: g.baseLabel ?? g.name, k: 1 }, ...g.options.map((o) => ({ code: customCode(o.id), label: o.label, k: o.factor ?? Infinity }))]
  return [...cells].sort((a, b) => a.k - b.k).map(({ code, label }) => ({ code, label }))
}

/** 兩組條件在這一組是不是一樣（AI 估計的小太陽點：現在選的跟 AI 假設的一樣才標）。 */
export function sameInGroup(a: readonly string[], b: readonly string[], g: Group): boolean {
  const pick = (xs: readonly string[]) => xs.filter((c) => groupOf(c) === g).sort().join()
  return pick(a) === pick(b)
}

/** 這顆字要不要標「AI 估計」的小太陽點：AI 的列、現在選的跟 AI 假設的一樣；還沒選的「＋配料」不標（沒有東西可標）。 */
export const aiMarked = (t: ModToken, mods: readonly string[], aiMods: readonly string[]): boolean => !t.ghost && sameInGroup(mods, aiMods, t.group)

/** 單選組選一格（null＝「沒調」那一格）：同組換掉，其他組不動。 */
export function pickInGroup(current: readonly string[], g: Group, code: string | null, f: ModTarget): string[] {
  const rest = current.filter((c) => groupOf(c, f) !== g)
  return normalizeMods(code ? [...rest, code] : rest, f)
}

/** 挑料那幾段：「豆干×3」「王子麵」（一份不寫 ×1），照料單順序。 */
const pickParts = (mods: readonly string[], f: ModTarget): string[] => picksOf(mods, f).map(({ item, n }) => (n > 1 ? `${item.label}×${n}` : item.label))

/** 摘要那一行：永遠寫現在的狀態（使用者 2026-11-23：沒調過也寫「大杯・無糖」「正常飯量」）。自己加的組接在後面（選一個的沒選寫第一格）。 */
export function summaryOf(codes: readonly string[], f: ModTarget): string {
  const mods = normalizeMods(codes, f)
  const label = (c: string) => DEF.get(c)!.label
  const parts: string[] = []
  const picked = pickParts(mods, f)
  for (const g of groupsFor(f)) {
    const inGroup = mods.filter((c) => groupOf(c, f) === g)
    if (g === 'pick') parts.push(...(picked.length ? picked : ['沒挑料']))
    // 調味只在有挑料時寫（沒挑料時不算）
    else if (g === 'oil') parts.push(...(picked.length && inGroup.length ? [label(inGroup[0])] : []))
    else if (g === 'cup') parts.push(inGroup.length ? label(inGroup[0]) : '大杯')
    else if (g === 'sweet') parts.push(inGroup.length ? label(inGroup[0]) : '無糖')
    else if (g === 'top') parts.push(...inGroup.map((c) => `＋${label(c)}`))
    else if (g === 'main') parts.push(...(inGroup.length ? inGroup.map((c) => `＋${label(c)}`) : ['沒加主菜']))
    else if (g === 'rice') parts.push(inGroup.length ? label(inGroup[0]) : '正常飯量')
    else if (g === 'noodle') parts.push(inGroup.length ? label(inGroup[0]) : '正常麵量')
    else if (g === 'skin' && inGroup.length) parts.push('去皮')
  }
  for (const t of customTokens(mods, f)) if (!t.ghost) parts.push(...(t.group.choose === 'one' ? [t.label] : t.codes.map((c) => `＋${customOf(c, f)!.o.label}`)))
  return parts.length ? parts.join('・') : '帶皮'
}

/** 紀錄品名後面的括號：只寫有調的；沒調就空字串。
 *  挑料寫「豆干×3・王子麵」（一份不寫 ×1）；調味只寫「少油」——「一般」是預設、每碗都有，寫了只是把括號拉長；沒挑料時調味不算、也不寫。 */
export function suffixOf(codes: readonly string[], f: ModTarget): string {
  const mods = normalizeMods(codes, f)
  const hasPick = picksOf(mods, f).length > 0
  // normalizeMods 的順序：內建的條件 → 自己加的 → 料 → 解不出來的自訂選項 → 調味
  const parts = mods.flatMap((c): string[] => {
    const g = groupOf(c, f)
    // 自己加的（含已刪、已不套這一樣的）：選項表讀得到就寫名字（「（大）」），讀不到寫不出來就不寫
    if (g === undefined) {
      const nm = customName(c, f)
      return nm ? [nm] : []
    }
    if (g === 'pick') return pickParts([c], f)
    if (g === 'oil') return hasPick && c === 'oil:less' ? [DEF.get(c)!.label] : []
    return [g === 'top' || g === 'main' ? `＋${DEF.get(c)!.label}` : DEF.get(c)!.label]
  })
  return parts.length ? `（${parts.join('・')}）` : ''
}

/** 展開後最下面的算式：「165 × 0.7 ＋ 微糖 11 g ＝ 160 卡」。沒調就 null。 */
export function calcLineOf(base: Macros, codes: readonly string[], f: ModTarget): string | null {
  const { result, steps } = applyMods(base, codes, f)
  if (!steps.length) return null
  const fmt = (n: number) => String(Math.round(n))
  const parts = [fmt(base.kcal)]
  for (const s of steps) {
    // 自己加的倍數存到 4 位小數（打卡數換的）：算式寫到 2 位（1.4515 → 1.45）
    if (s.kind === 'mul') parts.push(`× ${Number(s.value.toFixed(2))}`)
    else if (s.sugarG !== undefined) parts.push(`＋ ${s.label} ${fmt(s.sugarG)} g`)
    else parts.push(`${s.value < 0 ? '−' : '＋'} ${s.label} ${fmt(Math.abs(s.value))}`)
  }
  return `${parts.join(' ')} ＝ ${fmt(result.kcal)} 卡`
}
