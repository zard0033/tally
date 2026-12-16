/* 熱量看這一週（spec「熱量看這一週」v2.165；v2.197「今日頁換杯貼樣式」把這週卡換成週列）：七根柱子站在一週額度條上，
   空著的正餐寫「沒記」、右邊「沒吃」，列本身＝補記。
   規則（沒記完補到目標、今天佔位、額度條三段、紅色只看已經吃的）由 src/lib/weekBudget.test.ts 守；這裡驗畫面與寫入。
   日期釘住（openAppAt，早上 9 點）：週的切法跟星期幾有關。每日目標用自訂 1850（不受公式影響）。 */
import { test, expect, type Page } from '@playwright/test'
import { FIX } from './fixtures'
import { commitBtn, currentIso, gotoDate, mealMain, mealRow, openAppAt, addFood } from './harness'

const k = (eaten_on: string, meal: string, kcal: number) => ({ eaten_on, qty: 1, kcal, meal })
const full = (d: string, kcal: number) => [k(d, 'breakfast', Math.round(kcal * 0.25)), k(d, 'lunch', Math.round(kcal * 0.35)), k(d, 'dinner', kcal - Math.round(kcal * 0.25) - Math.round(kcal * 0.35))]
const item = (id: number, meal: string, kcal: number) => ({ id, meal, qty: 1, kcal, protein: 10, fat: 5, carb: 20, name: null, foods: { name: `測試${id}`, vendor: null } })

/** 每日目標固定 1850（自訂），其餘同 FIX。 */
const fixWith = (over: Partial<typeof FIX> & Record<string, unknown>) =>
  ({
    ...FIX,
    profile: [{ ...FIX.profile[0], use_custom_targets: true, custom_kcal: 1850, custom_protein_g: 120, custom_fat_g: 60, custom_carb_g: 200 }],
    weight: [{ weight_kg: 65, measured_on: '2026-11-20', body_fat_pct: null }],
    ...over,
  }) as unknown as typeof FIX

/** 額度條：讀屏念的那句＝整週的總帳。 */
const said = (page: Page) => page.locator('.wr-ground')
const col = (page: Page, d: string) => page.locator(`.wr-day[data-date="${d}"]`)
/** 額度條三段的位置，單位是「幾天份」（0–7）：深綠到哪、淺綠到哪、黑段從哪到哪、短直線在哪。 */
const segs = async (page: Page) => {
  // 當天的品項比這週的資料晚到，大數字畫出來之後還要再一次重畫才進總帳（useWeekData 的 effect）：
  // 等今天那根柱子長出來（跟額度條同一次重畫、同一份數字），今天剩多少才是真的。用到這支的測試今天都有吃
  await expect(page.locator('.wr-day.is-today .wr-fill')).not.toHaveCSS('height', '0px')
  return page.locator('.wr-ground').evaluate((el) => {
    const W = el.getBoundingClientRect()
    const at = (sel: string) => {
      const n = el.querySelector(sel)
      if (!n) return null
      const r = n.getBoundingClientRect()
      const d = (x: number) => Math.round(((x - W.left) / W.width) * 7 * 100) / 100
      return [d(r.left), d(r.right)]
    }
    return { ate: at('.is-ate'), room: at('.is-room'), over: at('.is-over'), line: at('b') }
  })
}

// 2026-11-26 是週四：週一 11/23 … 週日 11/29
const THU = '2026-11-26'
const TODAY_1200 = [item(301, 'breakfast', 480), item(302, 'lunch', 720)]

test('這週多：柱上「+N」、額度條深綠到線前、淺綠一小段、黑段超過線；大數字照舊是今天', async ({ page }) => {
  await openAppAt(page, THU, {}, fixWith({
    intake: TODAY_1200,
    kcalWindow: [...full('2026-11-23', 1650), ...full('2026-11-24', 1780), ...full('2026-11-25', 2650)],
  }))
  await expect(said(page)).toHaveAccessibleName('這週多吃 530 卡')
  await expect(col(page, '2026-11-25').locator('em')).toHaveText('+800')
  await expect(page.locator('.wr-day em')).toHaveCount(1)
  // E＝4 天、C＝7930、今天剩 650：深綠 7280、淺綠到 7400（線）、黑到 7930
  const g = await segs(page)
  expect(g.ate![1]).toBeCloseTo(7280 / 1850, 1)
  expect(g.room![1]).toBeCloseTo(4, 1)
  expect(g.over![0]).toBeCloseTo(4, 1)
  expect(g.over![1]).toBeCloseTo(7930 / 1850, 1)
  // 只有整週真的超過才有紅字
  await expect(page.locator('.wr-red')).toHaveCount(0)
  // 大數字不動：今天還能吃 1850 − 1200
  await expect(page.locator('.gauge-lead')).toHaveText('還能吃')
  await expect(page.locator('.gauge-num')).toHaveText('650')
  // 狀態不只靠顏色：讀屏念得到多 800、選中的那天
  await expect(col(page, '2026-11-25')).toHaveAccessibleName(/多 800 卡/)
  await expect(col(page, THU)).toHaveAttribute('aria-pressed', 'true')
})

test('這週少：深綠、淺綠都在線前，沒有黑段；線在今天那格的右緣', async ({ page }) => {
  await openAppAt(page, THU, {}, fixWith({
    intake: TODAY_1200,
    kcalWindow: [...full('2026-11-23', 1500), ...full('2026-11-24', 1500), ...full('2026-11-25', 1500)],
  }))
  await expect(said(page)).toHaveAccessibleName('這週少吃 1050 卡')
  const g = await segs(page)
  expect(g.ate![1]).toBeCloseTo(5700 / 1850, 1)
  expect(g.room![1]).toBeCloseTo(6350 / 1850, 1)
  expect(g.over).toBeNull()
  expect((g.line![0] + g.line![1]) / 2).toBeCloseTo(4, 1)
  await expect(page.locator('.wr-day em')).toHaveCount(0)
})

test('剛好附近：每天都吃到目標、今天還有空間：念「這週剛好」，淺綠剛好到線', async ({ page }) => {
  await openAppAt(page, THU, {}, fixWith({
    intake: TODAY_1200,
    kcalWindow: [...full('2026-11-23', 1850), ...full('2026-11-24', 1850), ...full('2026-11-25', 1850)],
  }))
  await expect(said(page)).toHaveAccessibleName('這週剛好')
  const g = await segs(page)
  expect(g.ate![1]).toBeCloseTo(6750 / 1850, 1)
  expect(g.room![1]).toBeCloseTo(4, 1)
  expect(g.over).toBeNull()
})

test('前面吃很多、整週還沒超過：只念多吃，不念「會多」、不出紅字', async ({ page }) => {
  await openAppAt(page, THU, {}, fixWith({
    intake: TODAY_1200,
    kcalWindow: [...full('2026-11-23', 3850), ...full('2026-11-24', 1780), ...full('2026-11-25', 2650)],
  }))
  await expect(said(page)).toHaveAccessibleName('這週多吃 2730 卡')
  await expect(page.locator('.wr-red')).toHaveCount(0)
  await expect(page.getByText(/會多|之後每天約/)).toHaveCount(0)
})

test('整週真的超過：大數字下面出紅字「這週超過 N」，不佔版面；黑段夾在七格裡', async ({ page }) => {
  await openAppAt(page, THU, {}, fixWith({
    intake: TODAY_1200,
    kcalWindow: [...full('2026-11-23', 5000), ...full('2026-11-24', 5000), ...full('2026-11-25', 4000)],
  }))
  // 5000＋5000＋4000＋今天實吃 1200 − 12950
  await expect(page.locator('.wr-red')).toHaveText('這週超過 2250')
  await expect(page.locator('.wr-red')).toHaveCSS('color', 'rgb(162, 62, 44)')
  await expect(said(page)).toHaveAccessibleName('這週超過 2250 卡')
  expect((await segs(page)).over![1]).toBeCloseTo(7, 1)
  // 紅字在大數字與柱子之間，不壓到柱上的「+N」
  const red = (await page.locator('.wr-red').boundingBox())!
  const tag = (await col(page, '2026-11-23').locator('em').boundingBox())!
  expect(red.y + red.height).toBeLessThanOrEqual(tag.y + 1)
  // 四餐照樣一屏：捲動區不用捲
  expect(await page.locator('.timeline').evaluate((el) => el.scrollHeight - el.clientHeight)).toBe(0)
})

/* 週三看：昨天＝週二（stub 的 intakeYday）。週二只記了早、午餐。 */
const WED = '2026-11-25'
const TUE = '2026-11-24'
const tueFix = (extra: Record<string, unknown> = {}) =>
  fixWith({
    intake: [],
    intakeYday: [item(201, 'breakfast', 400), item(202, 'lunch', 600)],
    kcalWindow: [...full('2026-11-23', 1850), k(TUE, 'breakfast', 400), k(TUE, 'lunch', 600)],
    ...extra,
  })

test('晚餐空著沒回答：週二是虛線柱、至少算到目標、大數字寫「已記」；點柱子就到那天', async ({ page }) => {
  await openAppAt(page, WED, {}, tueFix())
  await expect(col(page, TUE)).toHaveClass(/is-miss/)
  await expect(col(page, TUE)).toHaveAccessibleName(/沒記完/)
  await expect(col(page, TUE).locator('.wr-box')).toHaveCSS('border-top-style', 'dashed')
  // 週一 1850＋週二補到 1850＋今天佔位 1850 − 1850×3
  await expect(said(page)).toHaveAccessibleName('這週剛好')
  await col(page, TUE).click()
  expect(await currentIso(page)).toBe(TUE)
  await expect(page.locator('.gauge-lead')).toHaveText('已記')
  await expect(page.locator('.gauge-num')).toHaveText('1000')
})

test('沒記完的日子吃超過目標：照樣寫「+N」', async ({ page }) => {
  await openAppAt(page, WED, {}, tueFix({ kcalWindow: [...full('2026-11-23', 1850), k(TUE, 'breakfast', 900), k(TUE, 'lunch', 1200)] }))
  await expect(col(page, TUE)).toHaveClass(/is-miss/)
  await expect(col(page, TUE).locator('em')).toHaveText('+250')
})

test('按「沒吃」：寫一筆、實柱＋「攝取」；「復原」刪掉回到虛線柱＋「已記」', async ({ page }) => {
  await openAppAt(page, WED, {}, tueFix())
  await gotoDate(page, TUE)
  const dinner = mealRow(page, 'dinner')
  await expect(dinner.locator('.meal-nm')).toHaveText('晚餐沒記')
  // 讀屏名講它是補記；畫面上沒有「這天至少照目標算」那種解說
  await expect(dinner.getByRole('button', { name: '補記晚餐，沒記' })).toHaveCount(1)
  await expect(page.getByText(/照目標算|照實算/)).toHaveCount(0)
  // 點心不問
  await expect(mealRow(page, 'snack').locator('.meal-skip')).toHaveCount(0)

  await dinner.getByRole('button', { name: '晚餐沒吃' }).click()
  await expect(dinner.locator('.meal-sub')).toHaveText('沒吃')
  await expect(mealMain(page, 'dinner')).toHaveAccessibleName('補記晚餐，沒吃')
  const skips = () => page.evaluate(() => (window as unknown as { __mealSkips: () => unknown[] }).__mealSkips())
  expect(await skips()).toEqual([{ eaten_on: TUE, meal: 'dinner' }])
  // 週二照實 1000：週一 1850＋1000＋今天佔位 1850 − 5550 → 少吃 850
  await expect(col(page, TUE)).not.toHaveClass(/is-miss/)
  await expect(said(page)).toHaveAccessibleName('這週少吃 850 卡')
  await expect(page.locator('.gauge-lead')).toHaveText('攝取')

  await dinner.getByRole('button', { name: '復原「晚餐沒吃」' }).click()
  await expect(dinner.getByRole('button', { name: '晚餐沒吃' })).toBeVisible()
  expect(await skips()).toEqual([])
  await expect(col(page, TUE)).toHaveClass(/is-miss/)
  await expect(said(page)).toHaveAccessibleName('這週剛好')
  await expect(page.locator('.gauge-lead')).toHaveText('已記')
})

test('「沒吃」存不進去：錯誤寫在那一餐的副標、列高不變、照樣是沒記完', async ({ page }) => {
  await openAppAt(page, WED, {}, tueFix())
  await gotoDate(page, TUE)
  const h = async () => (await mealRow(page, 'dinner').boundingBox())!.height
  const before = await h()
  await page.evaluate(() => {
    ;(window as unknown as { __failNext: { table: string; method: string } }).__failNext = { table: 'meal_skip', method: 'POST' }
  })
  await page.getByRole('button', { name: '晚餐沒吃' }).click()
  await expect(mealRow(page, 'dinner').locator('.meal-sub.is-err')).toContainText('存不進去')
  await expect(mealRow(page, 'dinner').getByRole('alert')).toContainText('存不進去')
  expect(await h()).toBe(before)
  await expect(page.getByRole('button', { name: '晚餐沒吃' })).toBeVisible()
  await expect(col(page, TUE)).toHaveClass(/is-miss/)
})

test('之前按過的「沒吃」開 App 就讀得到；「補記」開那一餐的記一筆', async ({ page }) => {
  await openAppAt(page, WED, {}, tueFix({ mealSkip: [{ eaten_on: TUE, meal: 'dinner' }] }))
  await expect(col(page, TUE)).not.toHaveClass(/is-miss/)
  await gotoDate(page, TUE)
  await expect(mealRow(page, 'dinner')).toHaveClass(/is-skipped/)
  // 早餐、午餐有記，不問；補記：先復原再點晚餐那一列
  await expect(page.locator('.meal-skip')).toHaveCount(1)
  await page.getByRole('button', { name: '復原「晚餐沒吃」' }).click()
  await mealMain(page, 'dinner').click()
  await expect(page.locator('[data-screen="log-sheet"] .sheet-title')).toHaveText('記一筆 · 晚餐')
  await expect(page.getByLabel('換餐別')).toHaveValue('dinner')
})

test('今天：早餐過 11 點才問、晚餐當天不問；昨天的晚餐照問（AC 7）', async ({ page }) => {
  // 下午 3 點半開：今天早、午餐空著要問，晚餐當天不問
  await openAppAt(page, WED, {}, tueFix(), '15:30:00')
  await expect(mealRow(page, 'breakfast').locator('.meal-skip')).toHaveCount(1)
  await expect(mealRow(page, 'lunch').locator('.meal-skip')).toHaveCount(1)
  await expect(mealRow(page, 'dinner').locator('.meal-skip')).toHaveCount(0)
  await expect(mealRow(page, 'snack').locator('.meal-skip')).toHaveCount(0)
  await gotoDate(page, TUE)
  await expect(mealRow(page, 'dinner').locator('.meal-skip')).toHaveCount(1)
})

test('早上 9 點：今天三餐都空著也不問（AC 7）', async ({ page }) => {
  await openAppAt(page, WED, {}, tueFix())
  await expect(page.locator('.meal.is-todo')).toHaveCount(4)
  await expect(page.locator('.meal.is-asking, .meal.is-skipped, .meal-skip')).toHaveCount(0)
  await expect(page.locator('.meal-nm').first()).toHaveText('早餐')
})

test('看上週：七根實柱、額度條照那一週；看下週（明天是下週一）：沒有總帳，柱子照畫、明天以後停用', async ({ page }) => {
  // 點進去看的那天（11/18）當日清單要跟區間資料一致：stub 的當日清單只認 intakePersist 的假表
  const rw = (id: number, meal: string, kcal: number) => ({
    id, eaten_on: '2026-11-18', meal, food_id: 14, qty: 1, kcal, protein: 1, fat: 1, carb: 1, name: null, mods: [], vendor: null,
    created_at: '2026-11-18T12:00:00Z', foods: { name: '地瓜', vendor: null, category: '主食' },
  })
  await openAppAt(page, '2026-11-29', { intakePersist: true }, fixWith({
    intake: [],
    repeatWindow: [rw(501, 'breakfast', 450), rw(502, 'lunch', 630), rw(503, 'dinner', 720)],
    kcalWindow: ['2026-11-16', '2026-11-17', '2026-11-18', '2026-11-19', '2026-11-20', '2026-11-21', '2026-11-22'].flatMap((d) => full(d, 1800)),
  }))
  await expect(page.locator('.wr-day')).toHaveCount(7)
  await gotoDate(page, '2026-11-18')
  await expect(page.locator('.wr-day .wr-fill')).toHaveCount(7)
  await expect(page.locator('.wr-day:is(.is-ahead, .is-miss, .is-pre)')).toHaveCount(0)
  await expect(said(page)).toHaveAccessibleName('這週少吃 350 卡')
  // 週日看明天＝下週一：整週都還沒開始
  await gotoDate(page, '2026-11-30')
  await expect(page.locator('.wr-day')).toHaveCount(7)
  await expect(page.locator('.wr-ground')).toHaveCount(0)
  await expect(page.locator('.wr-day:disabled')).toHaveCount(6)
  await expect(page.locator('.gauge-lead')).toHaveText('還能吃')
})

test('這週還在讀：不問沒吃；讀到之後伺服器上按過的晚餐照算，本機再按早餐也不會蓋掉（review S2）', async ({ page }) => {
  await openAppAt(page, WED, { kcalHold: true }, tueFix({
    intakeYday: [item(202, 'lunch', 600)],
    kcalWindow: [...full('2026-11-23', 1850), k(TUE, 'lunch', 600)],
    mealSkip: [{ eaten_on: TUE, meal: 'dinner' }],
  }))
  await gotoDate(page, TUE)
  await expect(page.locator('.meal.is-todo')).toHaveCount(3)
  await expect(page.locator('.meal-skip')).toHaveCount(0)
  // 還不知道有沒有按過沒吃：先寫「已記」
  await expect(page.locator('.gauge-lead')).toHaveText('已記')
  await page.evaluate(() => (window as unknown as { __kcalRelease: () => void }).__kcalRelease())
  await expect(mealRow(page, 'dinner')).toHaveClass(/is-skipped/)
  await page.getByRole('button', { name: '早餐沒吃' }).click()
  await expect(mealRow(page, 'breakfast')).toHaveClass(/is-skipped/)
  await expect(mealRow(page, 'dinner')).toHaveClass(/is-skipped/)
  // 兩餐都交代了：週二照實 600，不是沒記完；週一 1850＋600＋今天佔位 1850 − 5550
  await expect(col(page, TUE)).not.toHaveClass(/is-miss/)
  await expect(said(page)).toHaveAccessibleName('這週少吃 1250 卡')
  await expect(page.locator('.gauge-lead')).toHaveText('攝取')
  // 讀屏唸結果（按下去那顆鈕已經換掉）
  await expect(mealRow(page, 'breakfast').getByRole('status')).toHaveText('已記下早餐沒吃')
})

test('開著不動，到 11 點自己冒出早餐的「沒吃／補記」（review N4）', async ({ page }) => {
  await openAppAt(page, WED, {}, tueFix(), '10:59:56')
  await expect(page.locator('.meal.is-todo')).toHaveCount(4)
  await expect(page.locator('.meal-skip')).toHaveCount(0)
  await expect(mealRow(page, 'breakfast').locator('.meal-skip')).toHaveCount(1, { timeout: 10_000 })
})

/* 寫入落地（intakePersist）：當日清單與區間資料各自一份假資料，週二的早、午餐兩邊都放 */
const persistFix = () => {
  const rw = (id: number, d: string, meal: string, kcal: number) => ({
    id, eaten_on: d, meal, food_id: 14, qty: 1, kcal, protein: 1, fat: 1, carb: 1, name: null, mods: [], vendor: null,
    created_at: `${d}T12:00:00Z`, foods: { name: '地瓜', vendor: null, category: '主食' },
  })
  return fixWith({
    intake: [],
    intakeYday: [],
    repeatWindow: [rw(601, TUE, 'breakfast', 400), rw(602, TUE, 'lunch', 600)],
    kcalWindow: [...full('2026-11-23', 1850), k(TUE, 'breakfast', 400), k(TUE, 'lunch', 600)],
  })
}
const addBanana = async (page: Page) => {
  const sheet = page.locator('[data-screen="log-sheet"]')
  await sheet.getByLabel('找食物').fill('香蕉')
  await addFood(sheet, '香蕉')
  await commitBtn(sheet).click()
  await expect(sheet).toHaveCount(0)
}

test('沒吃之後又補記那一餐：照補記的實際算（review S5）', async ({ page }) => {
  await openAppAt(page, WED, { intakePersist: true }, persistFix())
  await gotoDate(page, TUE)
  await page.getByRole('button', { name: '晚餐沒吃' }).click()
  await expect(said(page)).toHaveAccessibleName('這週少吃 850 卡')
  // 晚餐那一列本身還是開記一筆的入口
  await mealMain(page, 'dinner').click()
  await addBanana(page)
  // 週二 400＋600＋香蕉 105：週一 1850＋1105＋今天佔位 1850 − 5550
  await expect(said(page)).toHaveAccessibleName('這週少吃 745 卡')
  await expect(col(page, TUE)).not.toHaveClass(/is-miss/)
})

test('今天記一筆：總帳當場跟著變；明天預先記錄：小點換成柱子', async ({ page }) => {
  await openAppAt(page, THU, { intakePersist: true }, fixWith({
    intake: [item(301, 'breakfast', 1800)],
    intakeYday: [],
    kcalWindow: [...full('2026-11-23', 1650), ...full('2026-11-24', 1780), ...full('2026-11-25', 2650)],
  }))
  // 今天 1800 → 佔位 1850：多吃 530。記一根香蕉（105）→ 1905 超過目標，照實算：多吃 585
  await expect(said(page)).toHaveAccessibleName('這週多吃 530 卡')
  await mealMain(page, 'dinner').click()
  await addBanana(page)
  await expect(said(page)).toHaveAccessibleName('這週多吃 585 卡')

  const tomorrow = col(page, '2026-11-27')
  await expect(tomorrow).toHaveClass(/is-ahead/)
  await gotoDate(page, '2026-11-27')
  await mealMain(page, 'breakfast').click()
  await addBanana(page)
  await expect(tomorrow).toHaveClass(/is-pre/)
  // 不看它的時候是淡綠柱，跟已經吃掉的分得開
  await page.locator('.date-today-btn').click()
  await expect(tomorrow.locator('.wr-fill')).toHaveCSS('background-color', 'rgb(226, 236, 230)')
})

test('「沒吃」跟列的大鈕並排、不包在裡面；鍵盤按了換「復原」，焦點留在原地', async ({ page }) => {
  await openAppAt(page, WED, {}, tueFix())
  await gotoDate(page, TUE)
  const node = mealRow(page, 'dinner')
  const row = mealMain(page, 'dinner')
  const skip = node.getByRole('button', { name: '晚餐沒吃' })
  const r = (await row.boundingBox())!
  const b = (await skip.boundingBox())!
  expect(Math.abs(b.y + b.height / 2 - (r.y + r.height / 2))).toBeLessThan(2)
  expect(b.x).toBeGreaterThanOrEqual(r.x + r.width)
  expect(b.width).toBeGreaterThanOrEqual(44)
  expect(b.height).toBeGreaterThanOrEqual(44)
  expect(await skip.evaluate((el) => el.closest('.meal-main')), 'button 裡不能再放 button').toBeNull()
  await expect(node.locator('.meal-slot')).toHaveCSS('border-top-style', 'dashed')

  await skip.focus()
  await page.keyboard.press('Enter')
  await expect(node).toHaveClass(/is-skipped/)
  await expect(node.getByRole('button', { name: '復原「晚餐沒吃」' })).toBeFocused()
  await expect(node.locator('.meal-slot')).toHaveCSS('border-top-style', 'solid')
  await expect(node.getByRole('button', { name: '復原「晚餐沒吃」' })).toHaveText('復原')
  await expect(node.getByRole('status')).toHaveText('已記下晚餐沒吃')
  // 反方向：復原之後焦點也留在原地（換回「沒吃」）
  await page.keyboard.press('Enter')
  await expect(node).not.toHaveClass(/is-skipped/)
  await expect(skip).toBeFocused()
  await expect(node.getByRole('status')).toHaveText('已復原，晚餐還沒記')
})

test('這週讀到的那一下列變成「問」：焦點還在那一列上（不換節點）', async ({ page }) => {
  await openAppAt(page, WED, { kcalHold: true }, tueFix())
  await gotoDate(page, TUE)
  const row = mealMain(page, 'dinner')
  await expect(page.locator('.meal-skip')).toHaveCount(0)
  await row.focus()
  await page.evaluate(() => (window as unknown as { __kcalRelease: () => void }).__kcalRelease())
  await expect(mealRow(page, 'dinner').locator('.meal-skip')).toHaveCount(1)
  await expect(row).toBeFocused()
})

test('這週讀不到：柱區裡寫讀不到＋重試，高度不變、星期照樣能點；重試成功就畫出來', async ({ page }) => {
  await openAppAt(page, WED, { kcalFail: true }, tueFix())
  const h = async () => (await page.locator('.sky').boundingBox())!.height
  const err = page.locator('.wr-err')
  await expect(err).toContainText('讀不到這週的紀錄')
  await expect(page.locator('.wr-ground')).toHaveCount(0)
  const failed = await h()
  // 還不知道有沒有按過沒吃：不問
  await gotoDate(page, TUE)
  await expect(page.locator('.gauge-lead')).toHaveText('已記')
  await expect(page.locator('.meal-skip')).toHaveCount(0)
  await page.evaluate(() => { (window as unknown as { __kcalFail: boolean }).__kcalFail = false })
  await err.getByRole('button', { name: '重試' }).click()
  await expect(said(page)).toHaveAccessibleName('這週剛好')
  await expect(err).toHaveCount(0)
  expect(await h(), '讀不到與讀到了一樣高').toBe(failed)
  await expect(mealRow(page, 'dinner').locator('.meal-skip')).toHaveCount(1)
})
