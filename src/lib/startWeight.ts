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
import { completedSessions, type Row, type TrainingDb } from './training'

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
  const min = equipment === 'barbell' && !key.startsWith('smith-') ? EMPTY_BAR_KG : step
  return { kind: 'suggest', weight_kg: floorToStep(est * FREE_FACTOR, step, min), reason: basis, ...(perHand ? { perHand } : {}) }
}

/** 這次訓練裡、這個動作已打勾的組（不含正在看的那組），依做的順序。 */
function doneThisSession(db: TrainingDb, exerciseId: string, workoutId: string, excludeSetId: string | null): Row[] {
  return completedSessions(db, exerciseId)
    .filter((s) => s.workoutId === workoutId)
    .reverse()
    .flatMap((s) => s.rows)
    .filter((s) => s.id !== excludeSetId)
}

/** 當場修正（spec 四檔）：照最後做完那組的剩餘下數 → ≥5 加兩格、3–4 加一格、1–2 維持；做到沒力且比目標少 ≥2 下 → 減一格，否則維持。
 *  回 null＝那組沒填吃力程度（呼叫端提示去填）。 */
export function adjustAfterSet(last: Row, step: number, target: number): Extract<WeightSuggestion, { kind: 'suggest' }> | null {
  const rpe = last.rpe === null || last.rpe === undefined ? NaN : Number(last.rpe)
  if (!Number.isFinite(rpe)) return null
  const w = Number(last.weight_kg)
  const reps = Number(last.reps)
  const left = 10 - rpe
  if (left >= 5) return { kind: 'suggest', weight_kg: round2(w + 2 * step), reason: `剛做完那組還能多做 ${left} 下，可以加重` }
  if (left >= 3) return { kind: 'suggest', weight_kg: round2(w + step), reason: `剛做完那組還能多做 ${left} 下，可以加重` }
  if (left >= 1) return { kind: 'suggest', weight_kg: w, reason: `剛做完那組還能多做 ${left} 下，先維持` }
  if (target - reps >= 2 && w - step > 0) return { kind: 'suggest', weight_kg: round2(w - step), reason: `剛做完那組只做到 ${reps} 下就沒力，減一點` }
  return { kind: 'suggest', weight_kg: w, reason: '剛做完那組已經做到沒力，先維持' }
}

/**
 * 沒做過的動作要顯示什麼（suggestWeight 回 insufficient 才呼叫）：
 * 1. 這次已做過一組 → 有吃力程度就當場修正；沒填 → 起點（有的話）＋提示，沒有起點就回 insufficient＋askRpe。
 * 2. 還沒做 → 起點；沒有起點（自建、沒對照、沒體重）→ insufficient（畫面照舊給指引）。
 * 最後那組 0 kg（徒手記法）→ none。
 */
export function firstTimeSuggestion(
  db: TrainingDb,
  exercise: Row,
  step: number,
  workoutId: string,
  body: Body | null,
  excludeSetId: string | null,
): WeightSuggestion {
  const done = doneThisSession(db, exercise.id, workoutId, excludeSetId)
  const start = startSuggestion(db, exercise, step, workoutId, body)
  if (done.length === 0) return start ?? { kind: 'insufficient' }

  const last = done[done.length - 1]
  if (!(Number(last.weight_kg) > 0)) return { kind: 'none' }
  const target = routineTargetReps(db, workoutId, exercise.id) ?? DEFAULT_SUGGEST_REPS
  const adjusted = adjustAfterSet(last, step, target)
  if (adjusted) return adjusted
  return start ? { ...start, reason: `${start.reason}；剛做完那組填了還能做幾下，就能幫你調` } : { kind: 'insufficient', askRpe: true }
}
