/* 週檢查與週快照在畫面上的樣子（spec.md「上游重做：每日目標照紀錄走、一週一個數」第 2、5–8、15 條，v2.196）。
   跟星期幾有關，全部用 openAppAt 釘日期——它會裝 page.clock、接管整頁計時器，所以獨立成檔（CLAUDE.md）。
   算法本身（窗口、切串、不動帶、上限、BMR 底）在 baseline.test.ts；這裡只驗 App 什麼時候跑、寫什麼、畫面怎麼說、還原寫什麼。

   跨天的情境（週一調、週三再開；還原後下週一）拆成兩條：後一條的 profile 就是前一條斷言過的寫入結果，
   不在同一頁撥時鐘——撥過一天 session 就過期了，量到的會是重新登入那條路，不是週檢查。
   只有「App 開著跨過週一」在同一頁撥：週日 23:50 開、撥到週一 00:10（stub 的 session 一小時，用同一個時鐘算，撥 20 分鐘還沒過期），
   用 setFixedTime 不用 fastForward（CLAUDE.md）。

   夾具（示意值，不是真實身體數字）：男、175 cm、1993 年生（12/21 那週 33 歲）、活動 1.375、蛋白質 1.8 g/kg、減重每週 0.5 kg（每天少 550）。
   體重全程 75 kg、每週五量一次；窗口裡每天吃 2000、午晚餐都記 ⇒ 照紀錄算＝2000。
   公式：BMR（Mifflin）＝ 10×75 ＋ 6.25×175 − 5×33 ＋ 5 ＝ 1683.75；× 1.375 ＝ 2315.2 → 現用 2315。 */
import { test, expect, type Page } from '@playwright/test'
import { FIX } from './fixtures'
import { openAppAt, shiftIso } from './harness'

const MON = '2026-12-21'
const LAST_SUN = '2026-12-20'
const WED = '2026-12-23'
const NEXT_MON = '2026-12-28'
/** 窗口：上週日往前 112 天（第 2 條）。12/21 那週是 8/31–12/20。 */
const WINDOW_DAYS = 112
const FORMULA = 2315
const PROTEIN_MIN = 135 // 1.8 × 75

const fullDay = (eaten_on: string, kcal: number) => [
  { eaten_on, qty: 1, kcal: kcal / 2, meal: 'lunch' },
  { eaten_on, qty: 1, kcal: kcal / 2, meal: 'dinner' },
]
const days = (from: string, to: string) => {
  const out: string[] = []
  for (let d = from; d <= to; d = shiftIso(d, 1)) out.push(d)
  return out
}
/** 8/31 到 12/27 每天吃 2000（12/27 之前的下一個窗口也夠用），**上週日 12/20 沒記**——留給「週三補記上週日」。 */
const KCAL = days(shiftIso(LAST_SUN, -(WINDOW_DAYS - 1)), shiftIso(NEXT_MON, -1))
  .filter((d) => d !== LAST_SUN)
  .flatMap((d) => fullDay(d, 2000))
/** 每週五 75 kg：12/25 往回 17 筆（9/4 起）。 */
const WEIGHTS = Array.from({ length: 17 }, (_, k) => ({ weight_kg: 75, measured_on: shiftIso('2026-12-25', -7 * k), body_fat_pct: null }))
/** 12/21 那週開 App 時看得到的體重（12/25 還沒量）。 */
const WEIGHTS_MON = WEIGHTS.filter((w) => w.measured_on <= MON)

type Over = Record<string, unknown>
const fixOf = (profile: Over, extra: Over = {}) =>
  ({ ...FIX, profile: [{ ...FIX.profile[0], ...profile }], kcalWindow: KCAL, weight: WEIGHTS_MON, ...extra }) as unknown as typeof FIX
/** 本週還沒檢查過、從沒照紀錄算過（冷啟動）。 */
const COLD = { plan_week: null, plan_weight_kg: null, plan_body_fat_pct: null, tdee_catching_up: false, measured_tdee: null, measured_tdee_prev: null, measured_tdee_on: null }
/** 每週檢查都寫的快照（第 8 條）。 */
const snapshot = (monday: string) => ({ plan_week: monday, plan_weight_kg: 75, plan_body_fat_pct: null })

const profilePatches = (page: Page) =>
  page.evaluate(() =>
    (window as unknown as { __writes: { table: string; method: string; body: Record<string, unknown> }[] }).__writes
      .filter((w) => w.table === 'profile' && w.method === 'PATCH')
      .map((w) => w.body),
  )
const todayTarget = (page: Page) => page.locator('.gauge-side .tgt')
const proteinMin = (page: Page) => page.locator('.macros .macro').first().locator('.lbl .min')
const heroNum = (page: Page) => page.locator('.goal-hero .gauge-num')
const card = (page: Page) => page.locator('[data-card="maintenance"]')
const undoLine = (page: Page) => card(page).locator('.goal-undo')
async function openGoal(page: Page) {
  await page.locator('.tab').nth(1).click()
  await page.locator('.entry-row', { hasText: '每日目標' }).click()
  await expect(page.locator('[data-screen="daily-goal"]')).toBeVisible()
  const more = page.locator('.goal-more')
  if ((await more.getAttribute('open')) === null) await more.locator('> summary').click()
  await expect(more).toHaveAttribute('open', '')
}

test('週一第一次開 App：寫本週快照，從公式往紀錄走一步（最多 100），今日頁跟著變；不問、沒有小點；調整紀錄寫「從公式改成照紀錄」', async ({ page }) => {
  await openAppAt(page, MON, {}, fixOf(COLD))

  // 不進設定頁也會跑（第 2 條）；差 2000 − 2315 ＝ −315，追上階段直接走、上限 100（第 6 條）
  await expect.poll(async () => (await profilePatches(page)).length).toBe(1)
  expect((await profilePatches(page))[0]).toEqual({
    ...snapshot(MON),
    measured_tdee: FORMULA - 100,
    measured_tdee_prev: null,
    measured_tdee_on: MON,
    tdee_catching_up: true,
  })
  await expect(todayTarget(page)).toHaveText(String(FORMULA - 100 - 550))
  await expect(proteinMin(page)).toHaveText(`至少 ${PROTEIN_MIN} g`)
  await expect(page.locator('.gate-status'), '週檢查不能讓今日頁回到載入中').toHaveCount(0)
  // 第 15 條：沒有要問的事了
  await expect(page.locator('.tab').nth(1)).toHaveAttribute('aria-label', '設定')
  await expect(page.locator('.tab-dot')).toHaveCount(0)

  /* 查詢的窗口：上週日往前 112 天（stub 不看 filter，窗口寫錯在別的斷言裡看不見）。月份小點也打同形狀，取跨度最大的那支 */
  const req = await page.evaluate(() => {
    const span = (u: string) => {
      const from = /eaten_on=gte\.([\d-]+)/.exec(u)?.[1]
      const to = /eaten_on=lte\.([\d-]+)/.exec(u)?.[1]
      return from && to ? Date.parse(to) - Date.parse(from) : 0
    }
    return (window as unknown as { __allFetches: string[] }).__allFetches
      .map((u) => decodeURIComponent(u))
      .filter((u) => u.includes('/rest/v1/intake') && /select=eaten_on,qty,kcal,meal(&|$)/.test(u))
      .sort((a, b) => span(b) - span(a))[0]
  })
  expect(req).toContain('eaten_on=gte.2026-08-31')
  expect(req).toContain(`eaten_on=lte.${LAST_SUN}`)

  await openGoal(page)
  await expect(heroNum(page)).toHaveText(String(FORMULA - 100 - 550))
  await expect(page.locator('.goal-hero-src')).toContainText('照你的紀錄算的')
  await expect(card(page).locator('.goal-est-lb')).toHaveText('照你的紀錄算')
  await expect(card(page).locator('.goal-est'), '畫面上同時只有一個維持熱量').toHaveCount(1)
  await expect(page.locator('.goal-confirm')).toHaveCount(0)
  await expect(undoLine(page)).toContainText('12/21 從公式改成照紀錄 −100 卡')
  await expect(undoLine(page).getByRole('button', { name: `還原成公式的 ${FORMULA} 卡` })).toBeVisible()
  await expect(page.locator('.goal-calc-fine').first()).toHaveText('這週用上週日的平均體重 75.00 kg，下週一才更新。')
  expect(await profilePatches(page), '同一次開 App 不重送').toHaveLength(1)
})

/* 接上一條：12/21 寫進去的就是下面這份 profile。週三補記了上週日（那天的飲食 3000 卡、體重 70）、週二又量了 72——
   都不動這週的數字（第 8 條：週中量體重、補記都等下週一）。 */
test('週一調過、週三補記上週日：再開 App 不重跑週檢查，目標、蛋白質、這週的體重都不變', async ({ page }) => {
  const written = { ...snapshot(MON), measured_tdee: FORMULA - 100, measured_tdee_prev: null, measured_tdee_on: MON, tdee_catching_up: true }
  const weight = [{ weight_kg: 72, measured_on: '2026-12-22', body_fat_pct: null }, { weight_kg: 70, measured_on: LAST_SUN, body_fat_pct: null }, ...WEIGHTS_MON]
  await openAppAt(page, WED, {}, fixOf(written, { weight, kcalWindow: [...KCAL, ...fullDay(LAST_SUN, 3000)] }))

  await expect(todayTarget(page)).toHaveText(String(FORMULA - 100 - 550))
  await expect(proteinMin(page)).toHaveText(`至少 ${PROTEIN_MIN} g`)
  await openGoal(page)
  // 等估算與體重清單都回來（「怎麼算的」寫出這週紀錄那行）再斷言沒寫：還在讀的時候本來就不會寫
  await page.locator('.goal-how summary').click()
  await expect(page.locator('.goal-calc')).toContainText('這週的紀錄：平均吃')
  await expect(page.locator('.goal-calc-fine').first(), '這週的體重照週一的快照，不是補記後重算的趨勢').toHaveText('這週用上週日的平均體重 75.00 kg，下週一才更新。')
  await expect(page.locator('.goal-plan-now')).toHaveText('現在 75.0 kg')
  await expect(heroNum(page)).toHaveText(String(FORMULA - 100 - 550))
  await expect(undoLine(page)).toContainText('12/21 從公式改成照紀錄 −100 卡')
  await page.waitForTimeout(300)
  expect(await profilePatches(page), '本週已經檢查過（plan_week＝本週一），週中不重跑').toHaveLength(0)
})

test('第一次從公式換過去後按還原：清回公式（measured_tdee 回到 null），不用確認、調整紀錄那行消失', async ({ page }) => {
  await openAppAt(page, MON, {}, fixOf(COLD))
  await expect.poll(async () => (await profilePatches(page)).length).toBe(1)
  await openGoal(page)
  await undoLine(page).getByRole('button', { name: `還原成公式的 ${FORMULA} 卡` }).click()

  await expect.poll(async () => (await profilePatches(page)).length).toBe(2)
  expect((await profilePatches(page))[1]).toEqual({ measured_tdee: null, measured_tdee_prev: null, measured_tdee_on: null, tdee_catching_up: false })
  await expect(heroNum(page)).toHaveText(String(FORMULA - 550))
  await expect(card(page).locator('.goal-est-lb')).toHaveText('用公式算')
  await expect(page.locator('#g-activity'), '回到公式，活動係數又會影響目標').toBeVisible()
  await expect(undoLine(page)).toHaveCount(0)
  await expect(card(page).locator('.goal-row', { hasText: '照紀錄算' }).locator('.val')).toHaveText('下週一改用')
  await page.getByRole('button', { name: '返回設定' }).click()
  await page.locator('.tab').first().click()
  await expect(todayTarget(page)).toHaveText(String(FORMULA - 550))
  expect(await profilePatches(page), '還原後同一週不會被調回去').toHaveLength(2)
})

/* 接上一條：還原後 profile 是快照＋冷啟動那幾欄。下週一照規則再算（不另外凍結），重新進入追上階段。 */
test('還原後的下週一：重新從公式往紀錄走一步、回到追上階段', async ({ page }) => {
  const restored = { ...COLD, ...snapshot(MON) }
  await openAppAt(page, NEXT_MON, {}, fixOf(restored, { weight: WEIGHTS }))

  await expect.poll(async () => (await profilePatches(page)).length).toBe(1)
  expect((await profilePatches(page))[0]).toEqual({
    ...snapshot(NEXT_MON),
    measured_tdee: FORMULA - 100,
    measured_tdee_prev: null,
    measured_tdee_on: NEXT_MON,
    tdee_catching_up: true,
  })
  await expect(todayTarget(page)).toHaveText(String(FORMULA - 100 - 550))
  await openGoal(page)
  await expect(undoLine(page)).toContainText('12/28 從公式改成照紀錄 −100 卡')
})

test('已經照紀錄算、差超過不動帶：往紀錄移一半（上限 100）；調整紀錄寫「依紀錄調整」，還原寫回前值', async ({ page }) => {
  // 上週調過一次（2400 → 2300）；這週照紀錄算 2000，差 −300 ⇒ 一半 −150 ⇒ 上限 −100 ⇒ 2200
  const lastWeek = { ...snapshot('2026-12-14'), measured_tdee: 2300, measured_tdee_prev: 2400, measured_tdee_on: '2026-12-14', tdee_catching_up: false }
  await openAppAt(page, MON, {}, fixOf(lastWeek))

  await expect.poll(async () => (await profilePatches(page)).length).toBe(1)
  expect((await profilePatches(page))[0]).toEqual({
    ...snapshot(MON),
    measured_tdee: 2200,
    measured_tdee_prev: 2300,
    measured_tdee_on: MON,
    tdee_catching_up: false,
  })
  await expect(todayTarget(page)).toHaveText(String(2200 - 550))

  await openGoal(page)
  await expect(undoLine(page)).toContainText('12/21 依紀錄調整 −100 卡')
  await undoLine(page).getByRole('button', { name: '還原成 2300 卡' }).click()
  await expect.poll(async () => (await profilePatches(page)).length).toBe(2)
  expect((await profilePatches(page))[1]).toEqual({ measured_tdee: 2300, measured_tdee_prev: null, measured_tdee_on: null })
  await expect(heroNum(page)).toHaveText(String(2300 - 550))
  await expect(card(page).locator('.goal-est-lb'), '還原只撤銷這一次，仍是照紀錄算').toHaveText('照你的紀錄算')
  await expect(undoLine(page)).toHaveCount(0)
})

test('上線前那週最近 7 天不到 4 天完整：沿用公式、不調、沒有調整紀錄，但快照照寫', async ({ page }) => {
  // 12/14–12/20 只留 12/18、12/19 兩天（12/20 本來就沒記）
  const kcalWindow = KCAL.filter((r) => r.eaten_on < '2026-12-14' || r.eaten_on > '2026-12-17')
  await openAppAt(page, MON, {}, fixOf(COLD, { kcalWindow }))

  await expect.poll(async () => (await profilePatches(page)).length).toBe(1)
  expect((await profilePatches(page))[0], '只寫快照，不動維持熱量').toEqual(snapshot(MON))
  await expect(todayTarget(page)).toHaveText(String(FORMULA - 550))
  await openGoal(page)
  await expect(card(page).locator('.goal-est-lb')).toHaveText('用公式算')
  await expect(card(page).locator('.goal-row', { hasText: '照紀錄算' }).locator('.val')).toHaveText('資料還不夠')
  await expect(card(page), '不報還差幾天').not.toContainText('還差')
  await expect(undoLine(page)).toHaveCount(0)
})

test('自己填目標期間：週檢查照跑、照寫快照，但不調維持熱量', async ({ page }) => {
  const custom = { ...snapshot('2026-12-14'), measured_tdee: 2300, measured_tdee_prev: null, measured_tdee_on: null, tdee_catching_up: false, use_custom_targets: true, custom_kcal: 1800, custom_protein_g: 150, custom_fat_g: 60, custom_carb_g: 160 }
  await openAppAt(page, MON, {}, fixOf(custom))

  await expect.poll(async () => (await profilePatches(page)).length).toBe(1)
  expect((await profilePatches(page))[0]).toEqual(snapshot(MON))
  await expect(todayTarget(page)).toHaveText('1800')
})

/* 上週調過一次（2400 → 2300）、本週還沒到：週日開著的 App 用上週的快照與 2300。 */
const lastWeekChecked = { ...snapshot('2026-12-14'), measured_tdee: 2300, measured_tdee_prev: 2400, measured_tdee_on: '2026-12-14', tdee_catching_up: false }

test('App 開著跨過週一：回前景時換成新的週一、重抓回推，週檢查跑一次（PWA 常駐好幾天）', async ({ page }) => {
  await openAppAt(page, LAST_SUN, {}, fixOf(lastWeekChecked), '23:50:00')
  await expect(todayTarget(page)).toHaveText(String(2300 - 550))
  await page.waitForTimeout(300)
  expect(await profilePatches(page), '週日還是上週（plan_week＝上週一），不跑').toHaveLength(0)

  await page.clock.setFixedTime(new Date(`${MON}T00:10:00`))
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))

  // 差 2000 − 2300 ＝ −300 ⇒ 一半 −150 ⇒ 上限 −100
  await expect.poll(async () => (await profilePatches(page)).length).toBe(1)
  expect((await profilePatches(page))[0]).toEqual({ ...snapshot(MON), measured_tdee: 2200, measured_tdee_prev: 2300, measured_tdee_on: MON, tdee_catching_up: false })
  await expect(todayTarget(page)).toHaveText(String(2200 - 550))
  // 再回前景一次：同一個週一不重送
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
  await page.waitForTimeout(300)
  expect(await profilePatches(page)).toHaveLength(1)
})

test('回推還在讀時按了還原：週檢查等還原落地、用還原後的值算，不會晚到把還原蓋掉', async ({ page }) => {
  await openAppAt(page, MON, { kcalHold: true }, fixOf(lastWeekChecked))
  await openGoal(page)
  await expect(undoLine(page)).toContainText('12/14 依紀錄調整 −100 卡')
  // 還原送出後在路上 500ms；這段時間內回推到了
  await page.evaluate(() => {
    ;(window as unknown as { __writeDelayMs: number }).__writeDelayMs = 500
  })
  await undoLine(page).getByRole('button', { name: '還原成 2400 卡' }).click()
  await expect.poll(async () => (await profilePatches(page)).length).toBe(1)
  await page.evaluate(() => (window as unknown as { __kcalRelease: () => void }).__kcalRelease())

  await expect.poll(async () => (await profilePatches(page)).length).toBe(2)
  const [restore, check] = await profilePatches(page)
  expect(restore).toEqual({ measured_tdee: 2400, measured_tdee_prev: null, measured_tdee_on: null })
  // 從還原後的 2400 算：差 −400 ⇒ 一半 −200 ⇒ 上限 −100。用還原前的 2300 算會寫 2200、前值 2300
  expect(check).toEqual({ ...snapshot(MON), measured_tdee: 2300, measured_tdee_prev: 2400, measured_tdee_on: MON, tdee_catching_up: false })
  await expect(heroNum(page)).toHaveText(String(2300 - 550))
})

test('週檢查寫入失敗：不跳錯、同一次開 App 不重送，目標照現算的快照；下次開 App 再跑', async ({ page }) => {
  // 23:30 開：等一下撥到隔天 00:10（session 一小時內），讓回推重抓一次
  await openAppAt(page, MON, { profileWriteFail: true }, fixOf(COLD), '23:30:00')

  await expect.poll(async () => (await profilePatches(page)).length).toBe(1)
  await page.waitForTimeout(500)
  expect(await profilePatches(page), '失敗了也不在同一次開 App 裡重送').toHaveLength(1)
  await expect(page.locator('.notice'), '不是使用者按的，失敗不打擾').toHaveCount(0)
  await expect(page.locator('[role="alert"]')).toHaveCount(0)
  // 沒寫進去：還是冷啟動（公式），體重照同一套規則現算
  await expect(todayTarget(page)).toHaveText(String(FORMULA - 550))

  // 回前景時換日了：回推重抓（還是同一個週一）。失敗後若放掉「這週送過了」的記號，這裡就會再送一次
  const windowFetches = () =>
    page.evaluate(() => (window as unknown as { __allFetches: string[] }).__allFetches.filter((u) => decodeURIComponent(u).includes(`eaten_on=lte.2026-12-20`)).length)
  const before = await windowFetches()
  await page.clock.setFixedTime(new Date('2026-12-22T00:10:00'))
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
  await expect.poll(windowFetches).toBeGreaterThan(before)
  await page.waitForTimeout(500)
  expect(await profilePatches(page), '同一次開 App、同一個週一，回推重抓也不重送').toHaveLength(1)
  await openGoal(page)
  await expect(page.locator('.goal-calc-fine').first()).toHaveText('這週用上週日的平均體重 75.00 kg，下週一才更新。')

  // 重開 App（plan_week 還是 null）：再跑一次
  await page.reload({ waitUntil: 'domcontentloaded' })
  await page.waitForSelector('.gauge-num', { timeout: 5000 })
  await expect.poll(async () => (await profilePatches(page)).length).toBe(1)
  expect((await profilePatches(page))[0]).toMatchObject({ ...snapshot(MON), measured_tdee: FORMULA - 100 })
})

test('年齡照本週一算：1/1 開 App、本週一還在去年，公式用去年的年齡', async ({ page }) => {
  // 12/28 那週：1993 年生在 2026 年是 33 歲；照今天（2027）算會是 34，BMR 少 5、公式少約 7
  const fix = fixOf({ ...COLD, ...snapshot(NEXT_MON) }, { weight: WEIGHTS })
  await openAppAt(page, '2027-01-01', {}, fix)

  await expect(todayTarget(page)).toHaveText(String(FORMULA - 550))
  await openGoal(page)
  await expect(card(page).locator('.goal-sec-h .out')).toHaveText(`${FORMULA} 卡`)
  await page.locator('.goal-how summary').click()
  await expect(page.locator('.goal-calc')).toContainText('5 × 年齡 33')
  expect(await profilePatches(page), '本週已經檢查過').toHaveLength(0)
})
