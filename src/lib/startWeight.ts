/* 沒做過的動作給起點（spec.md「重量建議：沒做過的動作給起點」，2026-12-07 使用者核可方向）。
   只在 suggestWeight 回 insufficient（這次之前沒有紀錄）時才用；有紀錄照舊走 suggestWeight。純函式、不沾 DOM。

   沒做過的動作
   ├─ 這次訓練已做過一組（不含正在看的這組）→ 當場修正：照最後做完那組的「還能再做幾下」調下一組
   └─ 還沒做 → 起點：Strength Level 初學者 1RM（性別、最新體重內插）× 個人倍數 r
        ├─ 自由重量（槓鈴、啞鈴、壺鈴、史密斯）→ × 0.6 一個數字
        └─ 器械、滑輪 → × 0.5 ～ × 0.7 範圍
   0.6、0.5–0.7、r 的 90 天／中位數／0.5–2.0、當場修正四檔都是設計決定（spec 標假設），不是文獻給的界線。 */
import { dayIndex } from './dates'
import { catalogKey, equipmentOf, muscleGroupLabel, type Equipment } from './exerciseCatalog'
import { DEFAULT_SUGGEST_REPS, routineTargetReps, strengthHistory, type WeightSuggestion } from './strength'
import { BEGINNER_1RM, FEMALE_BODYWEIGHTS, MALE_BODYWEIGHTS } from './strengthStandards'
import type { Row, TrainingDb } from './training'

export interface Body {
  readonly sex: 'male' | 'female'
  /** 最新一筆體重 */
  readonly weightKg: number
}

/** 個人倍數只看近幾天練過的（含訓練當天）。 */
export const RATIO_WINDOW_DAYS = 90
export const RATIO_MIN = 0.5
export const RATIO_MAX = 2.0
const FREE_FACTOR = 0.6
const MACHINE_LOW = 0.5
const MACHINE_HIGH = 0.7
/** 槓鈴（非史密斯）最少就是一根空槓。 */
const EMPTY_BAR_KG = 20

const round2 = (n: number): number => Math.round(n * 100) / 100

/** 初學者 1RM：體重落在表的兩列之間線性內插，超出表的範圍取最近一端。沒有這個動作的對照 → null。 */
export function beginner1rm(key: string, body: Body): number | null {
  const std = BEGINNER_1RM[key]
  if (!std || !Number.isFinite(body.weightKg) || body.weightKg <= 0) return null
  const xs = body.sex === 'male' ? MALE_BODYWEIGHTS : FEMALE_BODYWEIGHTS
  const ys = body.sex === 'male' ? std.male : std.female
  const bw = Math.min(Math.max(body.weightKg, xs[0]), xs[xs.length - 1])
  const i = Math.min(xs.findIndex((x) => x >= bw), xs.length - 1)
  if (i === 0 || xs[i] === bw) return ys[i]
  const t = (bw - xs[i - 1]) / (xs[i] - xs[i - 1])
  return ys[i - 1] + t * (ys[i] - ys[i - 1])
}

/** 往下取到一格；不足一格（或槓鈴不足一根空槓）就給最低那個。 */
export function floorToStep(kg: number, step: number, min: number = step): number {
  return round2(Math.max(min, Math.floor(kg / step + 1e-9) * step))
}

/** 中位數；空陣列 → null。 */
export function median(xs: readonly number[]): number | null {
  if (xs.length === 0) return null
  const s = [...xs].sort((a, b) => a - b)
  const m = Math.floor(s.length / 2)
  return s.length % 2 === 1 ? s[m] : (s[m - 1] + s[m]) / 2
}

export interface PersonalRatio {
  readonly r: number
  /** 用到的動作（名稱）；空＝沒有可比的、r = 1 */
  readonly from: readonly string[]
}

/** 個人倍數 r：近 90 天（訓練當天往回）練過的「同肌群、有對照表」動作，各取窗口內最大推估極限 ÷ 該動作初學者 1RM，取中位數，夾在 0.5–2.0。
 *  正在進行的這次訓練不算；只看這次訓練日當天以前的（補記舊訓練時，之後的訓練不算）。 */
export function personalRatio(db: TrainingDb, exercise: Row, body: Body, workoutId: string): PersonalRatio {
  const cur = db.workouts.find((w) => w.id === workoutId)
  if (!cur) return { r: 1, from: [] }
  const curDay = dayIndex(String(cur.performed_on))
  const ratios: number[] = []
  const from: string[] = []
  for (const ex of db.exercises) {
    if (ex.id === exercise.id || ex.muscle_group !== exercise.muscle_group) continue
    const key = catalogKey(ex)
    const base = key === null ? null : beginner1rm(key, body)
    if (base === null || base <= 0) continue
    const inWindow = strengthHistory(db, ex.id).filter((p) => {
      const d = dayIndex(p.date)
      return p.workoutId !== workoutId && d <= curDay && d > curDay - RATIO_WINDOW_DAYS
    })
    if (inWindow.length === 0) continue
    ratios.push(Math.max(...inWindow.map((p) => p.e1rm)) / base)
    from.push(String(ex.name))
  }
  const m = median(ratios)
  return m === null ? { r: 1, from: [] } : { r: Math.min(Math.max(m, RATIO_MIN), RATIO_MAX), from }
}

function basisText(ratio: PersonalRatio, exercise: Row): string {
  if (ratio.from.length === 0) return '照你的體重估'
  if (ratio.from.length === 1) return `照你的${ratio.from[0]}估`
  return `照你練過的${muscleGroupLabel(exercise.muscle_group)}動作估`
}

/** 起點：還沒做過、這次也還沒做任何一組時的重量。沒有對照表、沒有體重、徒手與有氧 → null。 */
export function startSuggestion(
  db: TrainingDb,
  exercise: Row,
  step: number,
  workoutId: string,
  body: Body | null,
): Extract<WeightSuggestion, { kind: 'suggest' }> | null {
  const key = catalogKey(exercise)
  const equipment: Equipment | null = equipmentOf(key)
  if (body === null || key === null || equipment === null || equipment === 'bodyweight' || equipment === 'cardio') return null
  const base = beginner1rm(key, body)
  if (base === null) return null
  const ratio = personalRatio(db, exercise, body, workoutId)
  const est = base * ratio.r
  // 表上是 0（女性輕體重的腕彎舉等）：初學者連最輕的都推不動，不編數字
  if (!(est > 0)) return null
  const perHand = BEGINNER_1RM[key].perHand
  const basis = basisText(ratio, exercise)
  if (equipment === 'machine') {
    const lo = floorToStep(est * MACHINE_LOW, step)
    const hi = floorToStep(est * MACHINE_HIGH, step)
    return {
      kind: 'suggest',
      weight_kg: lo,
      ...(hi > lo ? { max_kg: hi } : {}),
      reason: `${basis}；每台阻力不同，從輕的試`,
    }
  }
  let kg = floorToStep(est * FREE_FACTOR, step)
  /* 槓鈴（非史密斯）最少一根空槓。估出來不到空槓時：空槓仍在 ×0.7 以內就給空槓，否則不給數字（v2.181 review：
     腕彎舉、EZ 槓三頭、反握彎舉的初學者 1RM 不到 20，硬給 20 會比推估極限還重）。 */
  if (equipment === 'barbell' && !key.startsWith('smith-') && kg < EMPTY_BAR_KG) {
    if (EMPTY_BAR_KG > est * MACHINE_HIGH) return null
    kg = EMPTY_BAR_KG
  }
  return { kind: 'suggest', weight_kg: kg, reason: basis, ...(perHand ? { perHand } : {}) }
}

/** 這次訓練裡、這個動作**排在正在看的那組前面**的已打勾組（動作卡依 position、組依 set_no）。
 *  只看前面的（v2.181 review）：做完三組回頭改第一組時，不能拿第三組的吃力程度去建議第一組。看的組不在清單裡（`null`）→ 全部。 */
function doneBefore(db: TrainingDb, exerciseId: string, workoutId: string, viewSetId: string | null): Row[] {
  const entries = db.workout_exercises
    .filter((we) => we.workout_id === workoutId && we.exercise_id === exerciseId)
    .sort((a, b) => Number(a.position) - Number(b.position))
  const rows = entries.flatMap((we) =>
    db.workout_sets.filter((s) => s.workout_exercise_id === we.id).sort((a, b) => Number(a.set_no) - Number(b.set_no)),
  )
  const at = viewSetId === null ? -1 : rows.findIndex((s) => s.id === viewSetId)
  return (at >= 0 ? rows.slice(0, at) : rows).filter((s) => s.done === true)
}

/** 當場修正（spec 四檔）：照最後做完那組的剩餘下數 → 剩 4 下以上（RPE ≤ 6，畫面的「剩 4+」）加兩格、剩 3 下加一格、1–2 維持；
 *  做到沒力且比目標少 ≥2 下 → 減一格，否則維持。spec 原寫「≥5 加兩格」，但畫面最多只記得到「剩 4+」，那檔永遠到不了（v2.181 review）。
 *  回 null＝那組沒填吃力程度（呼叫端提示去填）。 */
export function adjustAfterSet(last: Row, step: number, target: number): Extract<WeightSuggestion, { kind: 'suggest' }> | null {
  const rpe = last.rpe === null || last.rpe === undefined ? NaN : Number(last.rpe)
  if (!Number.isFinite(rpe)) return null
  const w = Number(last.weight_kg)
  const reps = Number(last.reps)
  const left = 10 - rpe
  if (left >= 4) return { kind: 'suggest', weight_kg: round2(w + 2 * step), reason: '剛做完那組還能多做 4 下以上，可以加重' }
  if (left >= 3) return { kind: 'suggest', weight_kg: round2(w + step), reason: `剛做完那組還能多做 ${left} 下，可以加重` }
  if (left >= 1) return { kind: 'suggest', weight_kg: w, reason: `剛做完那組還能多做 ${left} 下，先維持` }
  if (target - reps >= 2 && w - step > 0) return { kind: 'suggest', weight_kg: round2(w - step), reason: `剛做完那組只做到 ${reps} 下就沒力，減一點` }
  return { kind: 'suggest', weight_kg: w, reason: '剛做完那組已經做到沒力，先維持' }
}

/**
 * 沒做過的動作要顯示什麼（suggestWeight 回 insufficient 才呼叫）：
 * 1. 這組前面已做過一組 → 有吃力程度就當場修正；沒填 → 不給數字、提示去填（spec「沒填 → 不給」；起點可能跟剛舉的重量對不上）。
 * 2. 前面還沒做 → 起點；沒有起點（自建、沒對照、沒體重）→ insufficient（畫面照舊給指引）。
 * 前面那組 0 kg：有起點給起點（打勾時還沒填重量），沒有 → none（徒手記法）。
 */
export function firstTimeSuggestion(
  db: TrainingDb,
  exercise: Row,
  step: number,
  workoutId: string,
  body: Body | null,
  viewSetId: string | null,
): WeightSuggestion {
  const done = doneBefore(db, exercise.id, workoutId, viewSetId)
  if (done.length === 0) return startSuggestion(db, exercise, step, workoutId, body) ?? { kind: 'insufficient' }

  const last = done[done.length - 1]
  if (!(Number(last.weight_kg) > 0)) return startSuggestion(db, exercise, step, workoutId, body) ?? { kind: 'none' }
  const target = routineTargetReps(db, workoutId, exercise.id) ?? DEFAULT_SUGGEST_REPS
  return adjustAfterSet(last, step, target) ?? { kind: 'insufficient', askRpe: true }
}
