import { describe, expect, it } from 'vitest'
import {
  adjustAfterSet,
  beginner1rm,
  firstTimeSuggestion,
  floorToStep,
  median,
  personalRatio,
  startSuggestion,
  type Body,
} from './startWeight'
import { emptyTrainingDb, presetExerciseId, type Row, type TrainingDb, type TrainingTable } from './training'

const db = (p: Partial<Record<TrainingTable, readonly Row[]>> = {}): TrainingDb => ({ ...emptyTrainingDb(), ...p })
const U = 'u1'
const preset = (key: string, name: string, muscle_group: string): Row => ({ id: presetExerciseId(U, key), user_id: U, name, muscle_group })
const workout = (id: string, performed_on: string, routine_id: string | null = null): Row =>
  ({ id, performed_on, started_at: `${performed_on}T10:00:00Z`, routine_id })
const entry = (id: string, workout_id: string, exercise_id: string): Row => ({ id, workout_id, exercise_id, position: 0 })
const set = (id: string, we: string, weight_kg: number, reps: number, rpe: number | null = null, set_no = 1): Row =>
  ({ id, workout_exercise_id: we, weight_kg, reps, rpe, done: true, set_no })

const M70: Body = { sex: 'male', weightKg: 70 }
const chestPress = preset('chest-press', '坐姿胸推', 'chest')
const pecFly = preset('pec-fly', '蝴蝶機夾胸', 'chest')
const smithBench = preset('smith-bench-press', '史密斯臥推', 'chest')
const bench = preset('barbell-bench-press', '槓鈴臥推', 'chest')
const pulldown = preset('lat-pulldown', '滑輪下拉', 'back')
const curl = preset('dumbbell-curl', '啞鈴二頭彎舉', 'arms')
const pushup = preset('pushup', '伏地挺身', 'chest')
const custom: Row = { id: 'custom-1', user_id: U, name: '器械側平舉', muscle_group: 'shoulder' }
const exercises = [chestPress, pecFly, smithBench, bench, pulldown, curl, pushup, custom]
const CUR = 'cur'

/** 現在這次訓練在 2026-12-07；history＝[[動作列, 日期, 重量, 次數]]，每筆一次訓練、一組 */
function withHistory(history: [Row, string, number, number][]): TrainingDb {
  return db({
    exercises,
    workouts: [workout(CUR, '2026-12-07'), ...history.map(([, d], i) => workout(`h${i}`, d))],
    workout_exercises: history.map(([ex], i) => entry(`he${i}`, `h${i}`, ex.id)),
    workout_sets: history.map(([, , w, r], i) => set(`hs${i}`, `he${i}`, w, r)),
  })
}

// 預期值全部手算（表值抄自 strengthStandards.ts 對應列），不呼叫被測函式
describe('beginner1rm（表內內插）', () => {
  it('男 72.5 kg 槓鈴臥推：70→47、75→51 的中點＝49', () => {
    expect(beginner1rm('barbell-bench-press', { sex: 'male', weightKg: 72.5 })).toBe(49)
  })
  it('正好在列上直接取值：男 70 kg 坐姿胸推＝33', () => {
    expect(beginner1rm('chest-press', M70)).toBe(33)
  })
  it('女 62.5 kg 槓鈴臥推：60→19、65→21 → 20', () => {
    expect(beginner1rm('barbell-bench-press', { sex: 'female', weightKg: 62.5 })).toBe(20)
  })
  it('超出表的範圍取最近一端：男 40 kg→50 那列 27；男 150 kg→140 那列 104', () => {
    expect(beginner1rm('barbell-bench-press', { sex: 'male', weightKg: 40 })).toBe(27)
    expect(beginner1rm('barbell-bench-press', { sex: 'male', weightKg: 150 })).toBe(104)
  })
  it('沒對照的動作（腿推舉兩台混記）、體重 0 → null', () => {
    expect(beginner1rm('leg-press', M70)).toBeNull()
    expect(beginner1rm('chest-press', { sex: 'male', weightKg: 0 })).toBeNull()
  })
})

describe('floorToStep／median', () => {
  it('往下取到一格；不足一格給一格；槓鈴最少空槓', () => {
    expect(floorToStep(29.4, 5)).toBe(25)
    expect(floorToStep(7.5, 2.5)).toBe(7.5) // 剛好一格不能被浮點誤差吃掉
    expect(floorToStep(3, 5)).toBe(5)
    expect(floorToStep(12, 5, 20)).toBe(20)
  })
  it('中位數：奇數取中間、偶數取平均、空 → null', () => {
    expect(median([3, 1, 2])).toBe(2)
    expect(median([4, 1, 3, 2])).toBe(2.5)
    expect(median([])).toBeNull()
  })
})

describe('startSuggestion（沒做過、這次也還沒做）', () => {
  it('器械給範圍：男 70 坐姿胸推 33 → 33×0.5＝16.5→15、33×0.7＝23.1→22.5', () => {
    expect(startSuggestion(withHistory([]), chestPress, 2.5, CUR, M70)).toEqual({
      kind: 'suggest', weight_kg: 15, max_kg: 22.5, reason: '照你的體重估；每台阻力不同，從輕的試',
    })
  })
  it('槓鈴給一個數字：男 70 臥推 47×0.6＝28.2→25', () => {
    expect(startSuggestion(withHistory([]), bench, 5, CUR, M70)).toEqual({ kind: 'suggest', weight_kg: 25, reason: '照你的體重估' })
  })
  it('槓鈴不足空槓：空槓在 ×0.7 以內給 20，否則不給數字；史密斯不套空槓', () => {
    // 男 50 臥推 27：×0.6＝16.2 → 15 不到空槓；×0.7＝18.9 < 20 → 不給
    expect(startSuggestion(withHistory([]), bench, 5, CUR, { sex: 'male', weightKg: 50 })).toBeNull()
    // 男 55 臥推 32：×0.6＝19.2 → 15；×0.7＝22.4 ≥ 20 → 給空槓 20
    expect(startSuggestion(withHistory([]), bench, 5, CUR, { sex: 'male', weightKg: 55 })?.weight_kg).toBe(20)
    // 女 50 臥推 14：×0.7＝9.8 → 不給（原本硬給 20＝推估極限的 143%）
    expect(startSuggestion(withHistory([]), bench, 5, CUR, { sex: 'female', weightKg: 50 })).toBeNull()
    // 史密斯女 50：13×0.6＝7.8 → 5
    expect(startSuggestion(withHistory([]), smithBench, 5, CUR, { sex: 'female', weightKg: 50 })?.weight_kg).toBe(5)
  })
  it('表上是 0（女 40 kg 腕彎舉）→ 不給', () => {
    const wrist = preset('barbell-wrist-curl', '槓鈴腕彎舉', 'arms')
    expect(startSuggestion(db({ exercises: [wrist], workouts: [workout(CUR, '2026-12-07')] }), wrist, 5, CUR, { sex: 'female', weightKg: 40 })).toBeNull()
  })
  it('啞鈴標每手：男 70 啞鈴彎舉 7×0.6＝4.2→2.5', () => {
    expect(startSuggestion(withHistory([]), curl, 2.5, CUR, M70)).toEqual({ kind: 'suggest', weight_kg: 2.5, reason: '照你的體重估', perHand: true })
  })
  it('徒手、自建、沒有體重 → null', () => {
    expect(startSuggestion(withHistory([]), pushup, 2.5, CUR, M70)).toBeNull()
    expect(startSuggestion(withHistory([]), custom, 2.5, CUR, M70)).toBeNull()
    expect(startSuggestion(withHistory([]), chestPress, 2.5, CUR, null)).toBeNull()
  })
  it('一個同肌群動作：蝴蝶機 30×10（e1RM 40）÷ 基準 36 → r＝1.111；胸推 33×r＝36.67 → 18.33→17.5、25.67→25', () => {
    expect(startSuggestion(withHistory([[pecFly, '2026-12-01', 30, 10]]), chestPress, 2.5, CUR, M70)).toEqual({
      kind: 'suggest', weight_kg: 17.5, max_kg: 25, reason: '照你的蝴蝶機夾胸估；每台阻力不同，從輕的試',
    })
  })
  it('兩個同肌群動作取中位數：蝴蝶機 1.111、史密斯 60×10（80）÷45＝1.778 → 1.444；臥推 47×1.444×0.6＝40.7→40', () => {
    const d = withHistory([[pecFly, '2026-12-01', 30, 10], [smithBench, '2026-11-20', 60, 10]])
    expect(startSuggestion(d, bench, 5, CUR, M70)).toEqual({ kind: 'suggest', weight_kg: 40, reason: '照你練過的胸部動作估' })
  })
})

describe('personalRatio', () => {
  it('窗口 90 天含當天：09-09 算、09-08 不算', () => {
    expect(personalRatio(withHistory([[pecFly, '2026-09-09', 30, 10]]), chestPress, M70, CUR).from).toEqual(['蝴蝶機夾胸'])
    expect(personalRatio(withHistory([[pecFly, '2026-09-08', 30, 10]]), chestPress, M70, CUR)).toEqual({ r: 1, from: [] })
  })
  it('夾在 2.0：蝴蝶機 100×10（133.3）÷36＝3.7 → 2；臥推 47×2×0.6＝56.4→55', () => {
    const d = withHistory([[pecFly, '2026-12-01', 100, 10]])
    expect(personalRatio(d, bench, M70, CUR).r).toBe(2)
    expect(startSuggestion(d, bench, 5, CUR, M70)?.weight_kg).toBe(55)
  })
  it('夾在 0.5：蝴蝶機 5×10（6.7）÷36＝0.19 → 0.5', () => {
    expect(personalRatio(withHistory([[pecFly, '2026-12-01', 5, 10]]), chestPress, M70, CUR).r).toBe(0.5)
  })
  it('不同肌群不算；之後的訓練不算（補記舊訓練）', () => {
    expect(personalRatio(withHistory([[pulldown, '2026-12-01', 40, 10]]), chestPress, M70, CUR)).toEqual({ r: 1, from: [] })
    expect(personalRatio(withHistory([[pecFly, '2026-12-08', 30, 10]]), chestPress, M70, CUR)).toEqual({ r: 1, from: [] })
  })
  it('這次訓練做的不算', () => {
    const d = db({
      exercises,
      workouts: [workout(CUR, '2026-12-07')],
      workout_exercises: [entry('ce', CUR, pecFly.id)],
      workout_sets: [set('cs', 'ce', 30, 10)],
    })
    expect(personalRatio(d, chestPress, M70, CUR)).toEqual({ r: 1, from: [] })
  })
})

describe('adjustAfterSet（當場修正四檔）', () => {
  const s = (rpe: number | null, reps = 12, w = 20) => set('x', 'e', w, reps, rpe)
  it('剩 4 下以上（RPE ≤ 6，畫面「剩 4+」）→ 加兩格；剩 3 → 加一格；1–2 下 → 維持', () => {
    expect(adjustAfterSet(s(6), 2.5, 12)).toEqual({ kind: 'suggest', weight_kg: 25, reason: '剛做完那組還能多做 4 下以上，可以加重' })
    expect(adjustAfterSet(s(5), 2.5, 12)?.weight_kg).toBe(25) // DDL 允許的舊值 5
    expect(adjustAfterSet(s(7), 2.5, 12)).toEqual({ kind: 'suggest', weight_kg: 22.5, reason: '剛做完那組還能多做 3 下，可以加重' })
    expect(adjustAfterSet(s(8), 2.5, 12)).toEqual({ kind: 'suggest', weight_kg: 20, reason: '剛做完那組還能多做 2 下，先維持' })
    expect(adjustAfterSet(s(9), 2.5, 12)?.weight_kg).toBe(20)
  })
  it('做到沒力：比目標少 ≥2 下減一格，少 1 下維持', () => {
    expect(adjustAfterSet(s(10, 10), 2.5, 12)).toEqual({ kind: 'suggest', weight_kg: 17.5, reason: '剛做完那組只做到 10 下就沒力，減一點' })
    expect(adjustAfterSet(s(10, 11), 2.5, 12)).toEqual({ kind: 'suggest', weight_kg: 20, reason: '剛做完那組已經做到沒力，先維持' })
  })
  it('減了會變 0 就不減；沒填 → null', () => {
    expect(adjustAfterSet(s(10, 5, 2.5), 2.5, 12)?.weight_kg).toBe(2.5)
    expect(adjustAfterSet(s(null), 2.5, 12)).toBeNull()
  })
})

describe('firstTimeSuggestion', () => {
  /** 這次訓練已做的組：[[id, 重量, 次數, rpe]] */
  const inSession = (ex: Row, sets: [string, number, number, number | null][], routine?: { id: string; reps: number }) =>
    db({
      exercises,
      workouts: [workout(CUR, '2026-12-07', routine?.id ?? null)],
      workout_exercises: [entry('ce', CUR, ex.id)],
      workout_sets: sets.map(([id, w, r, rpe], i) => set(id, 'ce', w, r, rpe, i + 1)),
      routine_exercises: routine ? [{ id: 're', routine_id: routine.id, exercise_id: ex.id, target_reps: routine.reps }] : [],
    })

  it('這次還沒做 → 起點', () => {
    expect(firstTimeSuggestion(withHistory([]), chestPress, 2.5, CUR, M70, null)).toMatchObject({ weight_kg: 15, max_kg: 22.5 })
  })
  it('第一組做完填了剩 4+ → 看第二組時加兩格；看的是第一組本身 → 仍給起點', () => {
    const d = inSession(chestPress, [['s1', 15, 15, 6]])
    expect(firstTimeSuggestion(d, chestPress, 2.5, CUR, M70, 's2')).toMatchObject({ weight_kg: 20 })
    expect(firstTimeSuggestion(d, chestPress, 2.5, CUR, M70, 's1')).toMatchObject({ weight_kg: 15, max_kg: 22.5 })
  })
  it('照前面最後做完那組：第一組剩 4+、第二組剩 1 → 第三組維持第二組的重量', () => {
    const d = inSession(chestPress, [['s1', 15, 15, 6], ['s2', 17.5, 15, 9], ['s3', 0, 0, null]])
    expect(firstTimeSuggestion(d, chestPress, 2.5, CUR, M70, 's3')).toMatchObject({ weight_kg: 17.5, reason: '剛做完那組還能多做 1 下，先維持' })
  })
  it('回頭看前面的組只看它前面的：三組都做完、回頭改第二組 → 照第一組；改第一組 → 起點', () => {
    const d = inSession(chestPress, [['s1', 15, 15, 6], ['s2', 20, 15, 9], ['s3', 20, 12, 10]])
    expect(firstTimeSuggestion(d, chestPress, 2.5, CUR, M70, 's2')).toMatchObject({ weight_kg: 20, reason: '剛做完那組還能多做 4 下以上，可以加重' })
    expect(firstTimeSuggestion(d, chestPress, 2.5, CUR, M70, 's1')).toMatchObject({ weight_kg: 15, max_kg: 22.5 })
  })
  it('前面那組沒填吃力程度 → 不給數字、提示去填（有起點也一樣：起點可能跟剛舉的對不上）', () => {
    expect(firstTimeSuggestion(inSession(chestPress, [['s1', 25, 15, null]]), chestPress, 2.5, CUR, M70, 's2')).toEqual({ kind: 'insufficient', askRpe: true })
    expect(firstTimeSuggestion(inSession(custom, [['s1', 10, 15, null]]), custom, 2.5, CUR, M70, 's2')).toEqual({ kind: 'insufficient', askRpe: true })
  })
  it('自建動作有填 → 照樣當場修正（不需要對照表）', () => {
    expect(firstTimeSuggestion(inSession(custom, [['s1', 10, 15, 7]]), custom, 2.5, CUR, M70, 's2')).toMatchObject({ weight_kg: 12.5 })
  })
  it('課表目標次數：目標 15、力竭只做到 13 → 減一格', () => {
    const d = inSession(chestPress, [['s1', 20, 13, 10]], { id: 'r1', reps: 15 })
    expect(firstTimeSuggestion(d, chestPress, 2.5, CUR, M70, 's2')).toMatchObject({ weight_kg: 17.5 })
  })
  it('前面那組 0 kg：有起點給起點（打勾時還沒填重量），自建動作 → none（徒手記法）；沒有起點也沒做 → insufficient', () => {
    expect(firstTimeSuggestion(inSession(chestPress, [['s1', 0, 15, 7]]), chestPress, 2.5, CUR, M70, 's2')).toMatchObject({ weight_kg: 15 })
    expect(firstTimeSuggestion(inSession(custom, [['s1', 0, 15, 7]]), custom, 2.5, CUR, M70, 's2')).toEqual({ kind: 'none' })
    expect(firstTimeSuggestion(withHistory([]), custom, 2.5, CUR, M70, null)).toEqual({ kind: 'insufficient' })
  })
})
