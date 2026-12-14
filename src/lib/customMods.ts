/* 自己加的選項（spec「食品庫地基重做 段 3」3b，plan .omc/plans/stage3-library-b.md 3b）：mod_groups／mod_options 兩張表 → 每一樣按得到的組。
   算法（倍數、加減、挑料、12 個代碼）在 portionMods；這裡管：表的形狀、套到哪（只有這一樣／這種店／這個類型）、同名只留最貼近的、
   範圍預覽、組名與選項的檢查、卡數換倍數、卡上「微調」那一段寫什麼。純邏輯，不沾 DOM。 */
import { categoryOf } from './categories'
import { foldKey } from './logFind'
import {
  applyMods,
  GROUP_LABEL,
  groupsFor,
  optionsOf,
  pickItemsOf,
  type CustomCtx,
  type CustomGroup,
  type CustomOption,
  type Group,
  type Macros,
  type ModTarget,
} from './portionMods'

export type ModScope = 'food' | 'store_kind' | 'category' | 'pick'

/** mod_groups 一列（schema.sql 段 3b）。 */
export interface ModGroupRow {
  id: number
  name: string
  choose: 'one' | 'many' | 'stack'
  base_label: string | null
  scope: ModScope
  food_id: number | null
  scope_value: string | null
  deleted_at: string | null
  created_at: string
}
/** mod_options 一列。factor 與 kcal 只有一個不是 null（表的 check）。 */
export interface ModOptionRow {
  id: number
  group_id: number
  label: string
  factor: number | null
  kcal: number | null
  protein: number | null
  fat: number | null
  carb: number | null
  verified: boolean
  sort: number
  deleted_at: string | null
  created_at: string
}
/** 兩張表讀到的全部（含已刪：舊代碼要解得出名字）。 */
export interface ModLib {
  groups: readonly ModGroupRow[]
  options: readonly ModOptionRow[]
}

/** 要寫進 mod_groups 的一組。 */
export interface NewModGroup {
  name: string
  choose: 'one' | 'many' | 'stack'
  base_label: string | null
  scope: ModScope
  food_id: number | null
  scope_value: string | null
}
/** 要寫進 mod_options 的一個選項（倍數或卡數擇一；三大沒填是 null）。 */
export interface NewModOption {
  label: string
  factor: number | null
  kcal: number | null
  protein: number | null
  fat: number | null
  carb: number | null
  verified: boolean
  sort: number
}
/** 改一組（卡上）：名字、第一格、改了的選項、新加的、拿掉的（只標刪除）。 */
export interface ModGroupSave {
  patch: { name?: string; base_label?: string | null }
  changed: { id: number; patch: Partial<Omit<NewModOption, 'sort'>> }[]
  added: NewModOption[]
  removed: number[]
}
/** 畫面改選項表的動作（App 接 api、寫回 ModLib）。 */
export interface ModEdits {
  addGroup: (g: NewModGroup, options: NewModOption[]) => Promise<ModGroupRow>
  addOptions: (groupId: number, options: NewModOption[]) => Promise<void>
  /** 補一樣料進共用的料單（料單那一組沒有就先建）。 */
  addPick: (o: NewModOption) => Promise<void>
  saveGroup: (groupId: number, s: ModGroupSave) => Promise<void>
  deleteGroup: (groupId: number) => Promise<void>
}

/** 組名、選項名最多幾個字（表的 check，假設）。 */
export const MOD_NAME_MAX = 10
/** 一組最多幾個選項（假設，一排放得下）。 */
export const MAX_OPTIONS = 12
/** 倍數的上限（表的 check：0 < factor ≤ 5，假設）。 */
export const FACTOR_MAX = 5

/** 一樣東西：判斷套不套要看的欄位（id 給「只有這一樣」、vendor 給「這種店的東西」，不分店的 vendor 是 null）。 */
export interface ModFood {
  id?: number | null
  name: string
  category: string | null
  vendor?: string | null
}
/** 店名 → 店類（storeKind.storeKindOf 綁好店家列）；店家列讀不到是 null＝「這種店的東西」一律不套。 */
export type KindOf = ((vendor: string) => string | null) | null

const LEVEL: Record<Exclude<ModScope, 'pick'>, number> = { food: 0, store_kind: 1, category: 2 }
const newer = (a: ModGroupRow, b: ModGroupRow) => (a.created_at === b.created_at ? a.id > b.id : a.created_at > b.created_at)

/** 一列選項 → 算法用的形狀（加減的三大沒填算 0）。 */
function toOption(o: ModOptionRow): CustomOption {
  const m: Macros | null = o.kcal === null ? null : { kcal: o.kcal, protein: o.protein ?? 0, fat: o.fat ?? 0, carb: o.carb ?? 0 }
  return { id: o.id, label: o.label, factor: o.factor, m, verified: o.verified }
}
const liveOptions = (lib: ModLib, groupId: number): ModOptionRow[] =>
  lib.options.filter((o) => o.group_id === groupId && o.deleted_at === null).sort((a, b) => a.sort - b.sort || a.id - b.id)

/** 這組套不套這一樣（不看同名）。 */
function applies(g: ModGroupRow, f: ModFood, kindOf: KindOf): boolean {
  if (g.deleted_at !== null || g.scope === 'pick') return false
  if (g.scope === 'food') return f.id != null && g.food_id === f.id
  const want = foldKey(g.scope_value ?? '')
  if (!want) return false
  if (g.scope === 'store_kind') {
    // 看那一樣掛的店；不分店的不算（spec 3b）
    const kind = f.vendor && kindOf ? kindOf(f.vendor) : null
    return kind !== null && foldKey(kind) === want
  }
  return foldKey(categoryOf(f.category) ?? '') === want
}

/** 這一樣按得到的組：還有選項的、套這一樣的；同名（照摺疊比）只留最貼近的（只有這一樣＞店類＞類型，同一層取新加的）；照建立順序。 */
export function groupsForFood(f: ModFood, lib: ModLib, kindOf: KindOf): ModGroupRow[] {
  const best = new Map<string, ModGroupRow>()
  for (const g of lib.groups) {
    if (!applies(g, f, kindOf) || liveOptions(lib, g.id).length === 0) continue
    const k = foldKey(g.name)
    const cur = best.get(k)
    if (!cur) best.set(k, g)
    else {
      const lv = LEVEL[g.scope as keyof typeof LEVEL] - LEVEL[cur.scope as keyof typeof LEVEL]
      if (lv < 0 || (lv === 0 && newer(g, cur))) best.set(k, g)
    }
  }
  return [...best.values()].sort((a, b) => (a.created_at === b.created_at ? a.id - b.id : a.created_at < b.created_at ? -1 : 1))
}

/** 料單那一組（每人一組；第一次補料時建，刪了也算、不重建）。 */
export const pickGroupOf = (lib: ModLib): ModGroupRow | null => lib.groups.find((g) => g.scope === 'pick') ?? null

const namesCache = new WeakMap<ModLib, CustomCtx['names']>()
/** 全部選項的名字（含已刪）：同一份表只算一次。 */
function namesOf(lib: ModLib): CustomCtx['names'] {
  const hit = namesCache.get(lib)
  if (hit) return hit
  const kindOfGroup = new Map(lib.groups.map((g) => [g.id, g.choose === 'stack' ? ('pick' as const) : g.choose]))
  const out = new Map<number, { label: string; kind: 'one' | 'many' | 'pick' }>()
  for (const o of lib.options) out.set(o.id, { label: o.label, kind: kindOfGroup.get(o.group_id) ?? 'one' })
  namesCache.set(lib, out)
  return out
}

/** 這一樣的自訂選項（給 ModTarget.custom）。表讀不到（lib＝null）是 null：自訂代碼一律照留不算（同 3a）。 */
export function customCtxOf(f: ModFood, lib: ModLib | null, kindOf: KindOf): CustomCtx | null {
  if (!lib) return null
  const groups: CustomGroup[] = groupsForFood(f, lib, kindOf).map((g) => ({
    id: g.id,
    name: g.name,
    choose: g.choose === 'many' ? 'many' : 'one',
    baseLabel: g.base_label,
    scope: g.scope as CustomGroup['scope'],
    scopeValue: g.scope_value,
    options: liveOptions(lib, g.id).map(toOption),
  }))
  const pg = pickGroupOf(lib)
  const picks = pg && pg.deleted_at === null ? liveOptions(lib, pg.id).filter((o) => o.kcal !== null).map(toOption) : []
  return { groups, picks, names: namesOf(lib) }
}

/** 只有名字的那份：食物刪掉的紀錄沒有食物可套組（照留不算），但代碼的名字是全域的，今日頁後綴照樣寫得出「（大）」。 */
export const namesCtxOf = (lib: ModLib | null): CustomCtx | null => (lib ? { groups: [], picks: [], names: namesOf(lib) } : null)

/** ModTarget 的建構（withCustomMods）：一樣東西接上它的自訂選項。記一筆、今日頁、食品庫的卡都從這裡拿，算法才看得到同一組選項。 */
export function withCustomMods<F extends ModFood>(f: F, lib: ModLib | null, kindOf: KindOf): F & { custom: CustomCtx | null } {
  return { ...f, custom: customCtxOf(f, lib, kindOf) }
}

/* ── 加一組：檢查、換算、預覽 ── */

const chars = (s: string) => [...s.trim()].length

/** 組名的問題（沒問題是 null）：1–10 字、不能跟任何內建的組同名（不只這一樣按得到的；例：便當建「杯型」也擋）。 */
export function groupNameProblem(name: string): string | null {
  const t = name.trim()
  if (!t) return '這一組要有名字'
  if (chars(t) > MOD_NAME_MAX) return `組名最多 ${MOD_NAME_MAX} 個字`
  if ((Object.values(GROUP_LABEL) as string[]).some((l) => foldKey(l) === foldKey(t))) return `「${t}」是內建的組，換一個名字`
  return null
}

/** 這一樣現在按得到的同名組（照摺疊比，同 groupsForFood；exceptId＝正在改的那組不算）。 */
export const sameNameGroup = (name: string, f: Pick<ModTarget, 'custom'>, exceptId?: number): CustomGroup | null =>
  (f.custom?.groups ?? []).find((g) => g.id !== exceptId && foldKey(g.name) === foldKey(name.trim())) ?? null

/** 同名的組可以並存、最貼近的贏（spec 3b）：新的（或改名的）比這一樣現在按得到的同名那組更貼近才給存。
    更寬的在這一樣會被舊的蓋掉、看不到；一樣貼近的反而是新的贏（同一層取新加的），舊那組在它套得到的每一樣都被蓋掉、帶它的紀錄微調收起——兩種都擋。 */
export const overridesSame = (scope: CustomGroup['scope'], same: Pick<CustomGroup, 'scope'>): boolean => LEVEL[scope] < LEVEL[same.scope]

/** 選項名的問題：1–10 字、同一組裡不重複（含第一格）。 */
export function optionLabelProblem(label: string, others: readonly string[]): string | null {
  const t = label.trim()
  if (!t) return '每個選項要有名字'
  if (chars(t) > MOD_NAME_MAX) return `選項名最多 ${MOD_NAME_MAX} 個字`
  if (others.some((o) => foldKey(o) === foldKey(t))) return `「${t}」重複了`
  return null
}

/** 打的卡數換成倍數（選一個的組，spec「直接打卡數，蛋白質、脂肪、碳水跟著同比例」）：存 4 位小數，330 打 479 → 1.4515，乘回去 478.995 → 479。
 *  基準 0 卡（挑料的底）換不出倍數；超出 0–5 倍也是 null。 */
export function factorFromKcal(kcal: number, baseKcal: number): number | null {
  if (!(baseKcal > 0) || !(kcal > 0)) return null
  const k = Math.round((kcal / baseKcal) * 10000) / 10000
  return k > 0 && k <= FACTOR_MAX ? k : null
}

/** 倍數合不合法（0 < k ≤ 5，存 4 位小數）。 */
export const factorOk = (k: number): boolean => Number.isFinite(k) && k > 0 && k <= FACTOR_MAX && Math.round(k * 10000) / 10000 > 0

/** 套到哪的一個選項：會套到幾樣、幾家、舉三個名字（不含這一樣）。 */
export interface ScopeChoice {
  scope: Exclude<ModScope, 'pick'>
  value: string | null
  label: string
  n: number
  stores: number
  examples: string[]
}

/** 這一樣可以選的三種範圍（spec：預設只有這一樣；這種店的東西看這一樣掛的店，不分店的沒有；這個類型的看類型，還沒分類的沒有）。 */
export function scopeChoices(f: ModFood, foods: readonly ModFood[], kindOf: KindOf): ScopeChoice[] {
  const out: ScopeChoice[] = [{ scope: 'food', value: null, label: '只有這一樣', n: 1, stores: f.vendor ? 1 : 0, examples: [] }]
  const tag = (x: ModFood) => (x.vendor ? `${x.vendor} ${x.name}` : x.name)
  // 舉例把這一樣放第一個（review：只舉別的，「1 家 2 樣：麥當勞 雞腿堡」讀起來像一樣）
  const others = (xs: readonly ModFood[]) => [...xs.filter((x) => x.id === f.id), ...xs.filter((x) => x.id !== f.id)].slice(0, 3).map(tag)
  const kind = f.vendor && kindOf ? kindOf(f.vendor) : null
  if (kind && kindOf) {
    const hit = foods.filter((x) => x.vendor && foldKey(kindOf(x.vendor) ?? '') === foldKey(kind))
    out.push({ scope: 'store_kind', value: kind, label: `店類是${kind}的`, n: hit.length, stores: new Set(hit.map((x) => foldKey(x.vendor ?? ''))).size, examples: others(hit) })
  }
  const cat = categoryOf(f.category)
  if (cat) {
    const hit = foods.filter((x) => categoryOf(x.category) === cat)
    out.push({ scope: 'category', value: cat, label: `類型是${cat}的`, n: hit.length, stores: new Set(hit.flatMap((x) => (x.vendor ? [foldKey(x.vendor)] : []))).size, examples: others(hit) })
  }
  return out
}

/** 範圍那一行小字：「3 家 21 樣：麥當勞 雞塊、肯德基 薯條…」；只有這一樣寫品名。 */
export function scopeLine(c: ScopeChoice, f: ModFood): string {
  if (c.scope === 'food') return f.vendor ? `${f.name} · ${f.vendor}` : f.name
  const head = c.scope === 'store_kind' ? `${c.stores} 家 ${c.n} 樣` : `${c.n} 樣`
  return c.examples.length ? `${head}：${c.examples.join('、')}${c.n > c.examples.length ? '…' : ''}` : head
}

/** 卡上一組寫套到哪（spec：「便當都有」「只有這一樣」）。 */
export function scopeTag(g: Pick<CustomGroup, 'scope' | 'scopeValue'>): string {
  if (g.scope === 'food') return '只有這一樣'
  if (g.scope === 'store_kind') return `店類${g.scopeValue ?? ''}都有`
  return `${g.scopeValue ?? ''}都有`
}

/* ── 卡上「微調」一段 ── */

/** 卡上的一組：內建的只能看（editable＝false），自己加的可以改、刪（groupId）。 */
export interface CardModGroup {
  key: string
  name: string
  tag: string
  /** 每個選項＋對這一份的影響（「大 +149」「少飯 −153」）。 */
  options: { label: string; delta: string | null }[]
  groupId: number | null
}

const SKIN_WORD = /雞腿|雞排|鴨腿|鴨肉|烤鴨|燒鴨|鵝肉|鵝腿/
const PICK_WORD = /滷味|鹽水雞|麻辣燙/

/** 內建組套到哪的那句（看 portionMods.groupsFor 的規則寫）。 */
function builtinTag(g: Group, f: ModTarget): string {
  if (g === 'cup' || g === 'sweet' || g === 'top') return '飲料都有'
  if (g === 'rice' || g === 'main') return `${f.category ?? ''}都有`
  if (g === 'noodle') return '名字有麵的麵食都有'
  if (g === 'skin') return `名字有${SKIN_WORD.exec(f.name)?.[0] ?? '雞腿'}的都有`
  return `名字有${PICK_WORD.exec(f.name)?.[0] ?? '滷味'}的都有`
}

const signed = (n: number) => (n === 0 ? '±0' : n > 0 ? `+${n}` : `−${Math.abs(n)}`)

/** 卡上「微調」那一段：這一樣按得到的每一組（內建的照 groupsFor 的順序，調味併在料裡；再接自己加的）。base＝這一樣一份的數字。 */
export function cardModGroups(f: ModTarget, base: Macros): CardModGroup[] {
  const delta = (codes: string[]) => signed(Math.round(applyMods(base, codes, f).result.kcal - base.kcal))
  const out: CardModGroup[] = []
  for (const g of groupsFor(f)) {
    if (g === 'oil') continue
    if (g === 'pick') {
      const own = pickItemsOf(f).length - pickItemsOf(null).length
      out.push({ key: g, name: GROUP_LABEL[g], tag: builtinTag(g, f), options: [{ label: `${pickItemsOf(f).length} 樣料${own ? `（自己加的 ${own} 樣）` : ''}`, delta: null }], groupId: null })
      continue
    }
    // 甜度、配料的數字看杯型與類型，寫名字就好；飯量、麵量、主菜、去皮寫對這一份的影響
    const withDelta = g !== 'sweet' && g !== 'cup'
    out.push({ key: g, name: GROUP_LABEL[g], tag: builtinTag(g, f), options: optionsOf(g).map((o) => ({ label: o.label, delta: withDelta ? delta([o.code]) : null })), groupId: null })
  }
  for (const g of f.custom?.groups ?? []) {
    out.push({
      key: `x${g.id}`,
      name: g.name,
      tag: scopeTag(g),
      options: g.options.map((o) => ({ label: o.label, delta: delta([`x:${o.id}`]) })),
      groupId: g.id,
    })
  }
  return out
}
