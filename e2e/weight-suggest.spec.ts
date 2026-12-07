/* 重量建議（訓練分析 B；spec.md「階段 4 甲」口徑 3、AC 8）：組編輯 sheet 重量欄上方一行「建議 X kg · 理由」＋「套用」。
   運算本身由 src/lib/strength.test.ts（規則）與 exerciseCatalog.test.ts（加重幅度歸類）守，這裡驗使用者看得到的：
   不同器材的加重幅度、理由字樣、套用、徒手不出現、資料不足的說明、課表目標次數、離線照常顯示。
   預期值全部從固定資料手算。fixture 是「進行中的訓練」＋每個動作兩次歷史訓練。 */
import { test, expect, type Page } from '@playwright/test'
import { FIX, TODAY, USER_ID } from './fixtures'
import { openApp, shiftIso } from './harness'
import { SEEDED_FIX } from './seeded'

const CUSTOM = 'cccccccc-0000-4000-8000-000000000001'

/** 名稱 → 動作列（取預設目錄裡的整列，id 才對得上 catalogKey）。 */
const byName = (name: string) => {
  const row = SEEDED_FIX.exercises.find((e) => e.name === name)
  if (!row) throw new Error(`目錄裡沒有「${name}」`)
  return row as Record<string, unknown> & { id: string }
}

type Hist = [number, number, number?][] // 一次訓練裡的各組 [重量, 次數, RPE（選填）]，全部已打勾
interface Plan { name: string; sessions: [Hist, Hist] }

/** 每個動作兩次歷史訓練（-10、-3 天）＋進行中的訓練 w-live（各動作一組、沒打勾，位置依 plans 順序）。 */
function build(plans: Plan[], opts: { routine?: { id: string; reps: number | null } } = {}): typeof FIX {
  const exercises = [...SEEDED_FIX.exercises, { id: CUSTOM, user_id: USER_ID, name: '我的動作', muscle_group: 'chest', tips: null, archived: false }]
  const idOf = (name: string) => (name === '我的動作' ? CUSTOM : byName(name).id)
  const workouts: Record<string, unknown>[] = []
  const entries: Record<string, unknown>[] = []
  const sets: Record<string, unknown>[] = []
  const day = (off: number) => shiftIso(TODAY, off)

  plans.forEach((p, pi) => {
    p.sessions.forEach((hist, si) => {
      const wid = `h-${pi}-${si}`
      const d = day(si === 0 ? -10 : -3)
      workouts.push({ id: wid, performed_on: d, started_at: `${d}T08:00:00.000Z`, ended_at: `${d}T09:00:00.000Z`, routine_id: null })
      entries.push({ id: `${wid}-e`, workout_id: wid, exercise_id: idOf(p.name), position: 0 })
      hist.forEach(([w, r, rpe], i) =>
        sets.push({ id: `${wid}-s${i}`, workout_exercise_id: `${wid}-e`, set_no: i + 1, weight_kg: w, reps: r, rpe: rpe ?? null, done: true }),
      )
    })
    entries.push({ id: `live-e${pi}`, workout_id: 'w-live', exercise_id: idOf(p.name), position: pi })
    sets.push({ id: `live-s${pi}`, workout_exercise_id: `live-e${pi}`, set_no: 1, weight_kg: 0, reps: 0, done: false })
  })
  workouts.push({
    id: 'w-live', performed_on: TODAY, started_at: `${TODAY}T09:00:00.000Z`, ended_at: null, routine_id: opts.routine?.id ?? null,
  })

  return {
    ...FIX,
    exercises: exercises as typeof FIX.exercises,
    workouts,
    workout_exercises: entries,
    workout_sets: sets,
    routines: opts.routine ? [{ id: opts.routine.id, name: '課表', archived: false, created_at: '2026-10-01T00:00:00.000Z' }] : [],
    routine_exercises: opts.routine
      ? plans.map((p, i) => ({
          id: `re-${i}`, routine_id: opts.routine!.id, exercise_id: idOf(p.name), position: i, target_sets: 3, target_reps: opts.routine!.reps,
        }))
      : [],
  }
}

async function openLive(page: Page, fix: typeof FIX) {
  await openApp(page, {}, fix)
  await page.locator('.tab[aria-label="訓練"]').click()
  await page.locator('[data-screen="training"] .tr-row[data-workout-id="w-live"]').click()
  await expect(page.locator('[data-screen="training-session"]')).toBeVisible()
}

const setSheet = (page: Page) => page.locator('[data-screen="set-sheet"]')
const suggest = (page: Page) => setSheet(page).locator('[data-section="suggest"]')

/** 開第 n 張動作卡（0 起算）唯一那一組的組編輯 sheet；卡是收合的就先點開。 */
async function openSet(page: Page, exIndex: number) {
  const card = page.locator('.ex').nth(exIndex)
  await expect(card).toBeVisible()
  if ((await card.locator('.set').count()) === 0) await card.locator('.ex-toggle').click()
  await card.locator('.set').first().locator('.w').click()
  await expect(setSheet(page)).toBeVisible()
}
async function closeSheet(page: Page) {
  await setSheet(page).getByRole('button', { name: '完成', exact: true }).click()
  await expect(setSheet(page)).toHaveCount(0)
}

const PLANS: Plan[] = [
  { name: '槓鈴深蹲', sessions: [[[100, 12]], [[100, 12], [100, 12], [100, 12]]] }, // 做到 → +5（槓鈴）
  { name: '啞鈴臥推', sessions: [[[20, 12]], [[20, 12], [20, 12]]] }, // 做到 → +2.5（啞鈴）
  { name: '腿推舉', sessions: [[[60, 12]], [[60, 12], [60, 11], [60, 10]]] }, // 有一組沒做到、沒填 RPE → 維持（沒填一律不降）
  { name: '我的動作', sessions: [[[10, 12]], [[10, 12]]] }, // 自建 → +2.5
]

test('不同器材的加重幅度與理由：槓鈴 +5、啞鈴 +2.5、器械維持、自建 +2.5', async ({ page }) => {
  await openLive(page, build(PLANS))

  await openSet(page, 0)
  await expect(suggest(page)).toContainText('建議 105 kg · 上次三組都做到 12 下') // 100＋5
  await closeSheet(page)

  await openSet(page, 1)
  await expect(suggest(page)).toContainText('建議 22.5 kg · 上次兩組都做到 12 下') // 20＋2.5
  await closeSheet(page)

  await openSet(page, 2)
  await expect(suggest(page)).toContainText('建議 60 kg · 再做到 12 下') // 沒填 RPE 不降重，也沒有加重
  await closeSheet(page)

  await openSet(page, 3)
  await expect(suggest(page)).toContainText('建議 12.5 kg · 上次那組做到 12 下') // 自建動作固定 2.5
})

test('套用：把重量欄填成建議值、鈕變灰「已套用」；之後手動改掉，鈕回到「套用」', async ({ page }) => {
  await openLive(page, build(PLANS))
  await openSet(page, 0)
  const apply = suggest(page).getByRole('button')
  await expect(apply).toHaveText('套用')
  await expect(apply).toHaveAccessibleName('套用建議重量 105 公斤')

  await apply.click()
  await expect(page.locator('.ex .set').first().locator('.w'), '背景頁該列同步更新').toHaveText('105')
  await expect(apply).toHaveText('已套用')
  await expect(apply, '讀屏念的名稱也要跟著變，不能還是「套用建議重量」').toHaveAccessibleName('已套用')
  await expect(apply).toBeDisabled()

  await setSheet(page).getByRole('button', { name: '重量加 2.5 公斤' }).click()
  await expect(apply).toHaveText('套用')
  await expect(apply).toBeEnabled()
})

const GUIDE = '之前沒做過這個動作：先輕輕做一組熱身，再挑做完還能多做 2–3 下的重量'

test('徒手動作不給建議（整行不出現）；做過一次就給建議；沒做過的照體重給起點（啞鈴標每手）', async ({ page }) => {
  const plans: Plan[] = [
    { name: '引體向上', sessions: [[[0, 8]], [[0, 8]]] },
    { name: '槓鈴臥推', sessions: [[], [[60, 12]]] },
    { name: '啞鈴臥推', sessions: [[], []] },
  ]
  await openLive(page, build(plans))

  await openSet(page, 0)
  await expect(suggest(page), '引體向上有兩次紀錄也不建議（沒有重量可加）').toHaveCount(0)
  await closeSheet(page)

  await openSet(page, 1)
  await expect(suggest(page), 'v2.140：做過一次就給（原本要兩次）').toContainText('建議 65 kg · 上次那組做到 12 下')
  await closeSheet(page)

  /* spec「沒做過的動作給起點」：男 75.95 kg 啞鈴臥推表 75→17、80→19 → 17.38；胸部沒有 10 下以內的紀錄（臥推 12 下不算）→ r＝1；
     ×0.6＝10.43 → 往下取 2.5 → 10，每手 */
  await openSet(page, 2)
  await expect(suggest(page)).toContainText('建議每手 10 kg · 照你的體重估')
  await expect(suggest(page).getByRole('button')).toHaveAccessibleName('套用建議重量 10 公斤')
})

test('進行中的這一次不算歷史：沒做過＋今天這次打勾了，給的是起點、不是「上次」', async ({ page }) => {
  const fix = build([{ name: '槓鈴深蹲', sessions: [[], []] }])
  // 把今天這次的那組打勾：它是進行中的訓練，不能把自己算成「上次」
  fix.workout_sets = fix.workout_sets.map((s) => (s.id === 'live-s0' ? { ...s, weight_kg: 100, reps: 12, done: true } : s))
  await openLive(page, fix)
  // 看的就是打勾的那組本身：不拿它當「剛做完那組」。男 75.95 深蹲表 75→69、80→75 → 70.14 ×0.6＝42.1 → 40
  await openSet(page, 0)
  await expect(suggest(page)).toContainText('建議 40 kg · 照你的體重估')
  await expect(suggest(page)).not.toContainText('上次')
})

test('沒做過的器械給範圍：坐姿胸推 17.5–25 kg、寫「每台阻力不同」，套用只填下限', async ({ page }) => {
  // 男 75.95 胸推表 75→36、80→39 → 36.57；×0.5＝18.3 → 17.5、×0.7＝25.6 → 25
  await openLive(page, build([{ name: '坐姿胸推', sessions: [[], []] }]))
  await openSet(page, 0)
  await expect(suggest(page)).toContainText('建議 17.5–25 kg · 照你的體重估；每台阻力不同，從輕的試')
  const apply = suggest(page).getByRole('button')
  await expect(apply).toHaveAccessibleName('套用建議重量 17.5 公斤')
  await apply.click()
  await expect(page.locator('.ex .set').first().locator('.w')).toHaveText('17.5')
})

/** 第一張卡多一組（第二組、沒打勾），第一組改成已做 */
function withSecondSet(fix: typeof FIX, first: { weight_kg: number; reps: number; rpe: number | null }): typeof FIX {
  return {
    ...fix,
    workout_sets: [
      ...fix.workout_sets.map((s) => (s.id === 'live-s0' ? { ...s, ...first, done: true } : s)),
      { id: 'live-s0b', workout_exercise_id: 'live-e0', set_no: 2, weight_kg: 0, reps: 0, rpe: null, done: false },
    ],
  }
}
async function openSecondSet(page: Page) {
  const card = page.locator('.ex').first()
  if ((await card.locator('.set').count()) === 0) await card.locator('.ex-toggle').click()
  await card.locator('.set').nth(1).locator('.w').click()
  await expect(setSheet(page)).toBeVisible()
}

test('沒做過的動作當場修正：第一組 17.5×15 剩 4+ → 第二組建議加兩格 22.5 kg', async ({ page }) => {
  await openLive(page, withSecondSet(build([{ name: '坐姿胸推', sessions: [[], []] }]), { weight_kg: 17.5, reps: 15, rpe: 6 }))
  await openSecondSet(page)
  await expect(suggest(page)).toContainText('建議 22.5 kg · 剛做完那組還能多做 4 下以上，可以加重')
})

test('沒做過的自建動作（沒有對照表）：還沒做只給指引，沒有數字可套用', async ({ page }) => {
  await openLive(page, build([{ name: '我的動作', sessions: [[], []] }]))
  await openSet(page, 0)
  await expect(suggest(page)).toHaveText(GUIDE)
  await expect(suggest(page).getByRole('button'), '指引沒有數字可套用').toHaveCount(0)
})

test('沒做過的自建動作做了一組、沒填吃力程度 → 第二組提示「填了就能調」', async ({ page }) => {
  await openLive(page, withSecondSet(build([{ name: '我的動作', sessions: [[], []] }]), { weight_kg: 10, reps: 15, rpe: null }))
  await openSecondSet(page)
  await expect(suggest(page)).toHaveText('剛做完那組填了還能做幾下，就能幫你調下一組')
})

test('用上 RPE（v2.140）：RPE 7 次數沒到也加重、全做到但 RPE 9 維持、少 2 下且 RPE 9 降一格', async ({ page }) => {
  const plans: Plan[] = [
    { name: '槓鈴深蹲', sessions: [[], [[100, 10, 7]]] }, // 剩 3 下以上 → +5
    { name: '啞鈴臥推', sessions: [[], [[20, 12], [20, 12, 9]]] }, // 全做到但吃力 → 維持
    { name: '腿推舉', sessions: [[], [[60, 12], [60, 10, 9]]] }, // 少 2 下、RPE 9 → −2.5
  ]
  await openLive(page, build(plans))

  await openSet(page, 0)
  await expect(suggest(page)).toContainText('建議 105 kg · 上次還能多做 3 下，可以加重')
  await closeSheet(page)

  await openSet(page, 1)
  await expect(suggest(page)).toContainText('建議 20 kg · 上次還能多做 1 下，先維持')
  await closeSheet(page)

  await openSet(page, 2)
  await expect(suggest(page)).toContainText('建議 57.5 kg · 上次只做到 10 下又很吃力，減一點重量')
})

test('門檻取課表的目標次數：目標 8、上次 60×8 兩組 → 建議 +5、理由寫 8 下；沒設目標才用 12', async ({ page }) => {
  const plans: Plan[] = [{ name: '槓鈴深蹲', sessions: [[[60, 8]], [[60, 8], [60, 8]]] }]
  await openLive(page, build(plans, { routine: { id: 'r-1', reps: 8 } }))
  await openSet(page, 0)
  await expect(suggest(page)).toContainText('建議 65 kg · 上次兩組都做到 8 下')
})

test('課表沒設目標次數：同樣的紀錄用 12 判斷 → 沒做到，維持 60、再做到 12 下', async ({ page }) => {
  const plans: Plan[] = [{ name: '槓鈴深蹲', sessions: [[[60, 8]], [[60, 8], [60, 8]]] }]
  await openLive(page, build(plans, { routine: { id: 'r-1', reps: null } }))
  await openSet(page, 0)
  await expect(suggest(page)).toContainText('建議 60 kg · 再做到 12 下')
})

test('離線照常顯示：資料來自本機底，不需要網路', async ({ page }) => {
  await openLive(page, build(PLANS))
  await page.evaluate(() => {
    ;(window as unknown as { __dataDown: boolean }).__dataDown = true
  })
  await openSet(page, 0)
  await expect(suggest(page)).toContainText('建議 105 kg · 上次三組都做到 12 下')
})
