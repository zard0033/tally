/* 今日頁的杯貼版面（v2.197，spec「今日頁換杯貼樣式」驗收）：一屏放得下、月曆蓋在餐點上、觸控區、長品名、復原條讓位、
   存失敗寫在哪、減少動態、三種天空。數字與週列在 week-card.spec，建議在 meal-suggest.spec，就地編輯在 inline-edit.spec。
   日期釘在 2026-11-26（週四），每日目標自訂 1850；同週的週一 11/23、週日 11/29，下週三 12/2 那一週跨月。 */
import { test, expect, type Locator, type Page } from '@playwright/test'
import { FIX } from './fixtures'
import { currentIso, deleteViaTap, gotoDate, grabPoint, leg, mealItems, mealMain, mealRow, openAppAt, openEditMore, openMeal, openRow, settled, slowDrag, type Meal } from './harness'

test.describe.configure({ mode: 'parallel' })

const THU = '2026-11-26'
const k = (eaten_on: string, meal: string, kcal: number) => ({ eaten_on, qty: 1, kcal, meal })
const full = (d: string, kcal: number) => [k(d, 'breakfast', Math.round(kcal * 0.25)), k(d, 'lunch', Math.round(kcal * 0.35)), k(d, 'dinner', kcal - Math.round(kcal * 0.25) - Math.round(kcal * 0.35))]
const item = (id: number, meal: Meal, name: string, kcal: number, qty = 1) => ({ id, meal, qty, kcal, protein: 10, fat: 5, carb: 20, name: null, foods: { name, vendor: null } })
const fixWith = (over: Record<string, unknown> = {}) =>
  ({
    ...FIX,
    profile: [{ ...FIX.profile[0], use_custom_targets: true, custom_kcal: 1850, custom_protein_g: 120, custom_fat_g: 60, custom_carb_g: 200 }],
    ...over,
  }) as unknown as typeof FIX

const LONG = '招牌雙拼燒臘便當加飯加滷蛋配三樣菜附例湯'
/** 四餐都有、每餐兩樣以上，長品名排最前面 */
const FULL_DAY = [
  item(301, 'breakfast', LONG, 600, 2),
  item(302, 'breakfast', '無糖豆漿', 90),
  item(303, 'lunch', '雞胸餐盒', 420),
  item(304, 'lunch', '溫泉蛋', 80),
  item(305, 'dinner', '牛肉麵', 600),
  item(306, 'dinner', '燙青菜', 90),
  item(307, 'snack', '香蕉', 105),
  item(308, 'snack', '拿鐵', 150),
]

const scrolls = (page: Page) => page.locator('.timeline').evaluate((el) => el.scrollHeight - el.clientHeight)
const bottomOf = (page: Page, sel: string) => page.locator(sel).evaluate((el) => el.getBoundingClientRect().bottom)
const topOf = (page: Page, sel: string) => page.locator(sel).evaluate((el) => el.getBoundingClientRect().top)
const month = (page: Page) => page.locator('.datectl-month')
const title = (page: Page) => page.locator('.datectl-title')
const failNext = (page: Page, method: string) =>
  page.evaluate((m) => {
    ;(window as unknown as { __failNext: { table: string; method: string } }).__failNext = { table: 'intake', method: m }
  }, method)
const writeDelay = (page: Page, ms: number) =>
  page.evaluate((v) => {
    ;(window as unknown as { __writeDelayMs: number }).__writeDelayMs = v
  }, ms)

async function openMonth(page: Page) {
  await title(page).click()
  await expect(month(page)).toBeVisible()
  await settled(month(page))
}

test('四餐都沒記：一屏看完不用捲，最後一餐在底列之上', async ({ page }) => {
  await openAppAt(page, THU, {}, fixWith({ intake: [] }))
  expect(await scrolls(page)).toBe(0)
  expect(await bottomOf(page, '.meal[data-meal="snack"]')).toBeLessThanOrEqual(await topOf(page, '.bottom-bar'))
})

test('四餐都記了、整週超過出紅字：照樣一屏；列高跟沒記時一樣', async ({ page }) => {
  await openAppAt(page, THU, {}, fixWith({ intake: FULL_DAY, kcalWindow: [...full('2026-11-23', 5000), ...full('2026-11-24', 5000), ...full('2026-11-25', 4000)] }))
  await expect(page.locator('.wr-red')).toBeVisible()
  expect(await scrolls(page)).toBe(0)
  expect(await bottomOf(page, '.meal[data-meal="snack"]')).toBeLessThanOrEqual(await topOf(page, '.bottom-bar'))
  const heights = await page.locator('.meal-line').evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().height)))
  expect(new Set(heights).size, `列高不一樣：${heights}`).toBe(1)
})

test('長品名只截斷名字：「×N」「+N」和熱量都看得到，點開的品項列也是', async ({ page }) => {
  await openAppAt(page, THU, {}, fixWith({ intake: FULL_DAY }))
  const row = mealRow(page, 'breakfast')
  const cut = (el: Locator) => el.evaluate((n) => n.scrollWidth > n.clientWidth)
  expect(await cut(row.locator('.meal-top')), '前提：品名長到被截斷').toBe(true)
  await expect(row.locator('.meal-n')).toHaveText(['×2', '+1'])
  const inView = async (el: Locator) => {
    const r = (await el.boundingBox())!
    return r.width > 0 && r.x >= 0 && r.x + r.width <= 393
  }
  for (const el of [...(await row.locator('.meal-n').all()), row.locator('.meal-kc')]) expect(await inView(el)).toBe(true)
  await expect(row.locator('.meal-kc')).toHaveText('1290')

  await openMeal(page, 'breakfast')
  const first = page.locator('.item').first()
  expect(await cut(first.locator('.nm'))).toBe(true)
  for (const q of ['.qty', '.kc']) expect(await inView(first.locator(q)), q).toBe(true)
})

/** 中心往上下左右都要點得到自己（量命中，不量外框：見 wiki lesson-audit-measures-box）：外框已經 ≥44 的量到 21px
 *  （剛好 44 時再往外是邊線，小數點位置下會差半格），靠外補命中區的量滿 21.5px。 */
async function hits44(page: Page, scope: string) {
  return page.evaluate((s) => {
    const bad: string[] = []
    for (const el of document.querySelectorAll<HTMLElement>(s)) {
      if ((el as HTMLButtonElement).disabled || el.closest('[aria-hidden="true"], [inert]') || el.tabIndex < 0) continue
      el.scrollIntoView({ block: 'center' })
      const r = el.getBoundingClientRect()
      const [x, y] = [r.left + r.width / 2, r.top + r.height / 2]
      const on = (px: number, py: number) => el.contains(document.elementFromPoint(px, py))
      const d = r.width >= 43.9 && r.height >= 43.9 ? 21 : 21.5
      if (!on(x, y - d) || !on(x, y + d) || !on(x - d, y) || !on(x + d, y)) {
        bad.push(`${el.className}「${(el.getAttribute('aria-label') ?? el.textContent ?? '').slice(0, 12)}」${Math.round(r.width)}×${Math.round(r.height)}`)
      }
    }
    return bad
  }, scope)
}

test('觸控區都 ≥44×44：收著、展開編輯、沒吃與加入、月曆、回今天與換月、復原條', async ({ page }) => {
  const rep = [{ id: 401, eaten_on: '2026-11-24', meal: 'dinner', food_id: 18, qty: 1, kcal: 150, protein: 8, fat: 6, carb: 15, name: null, created_at: '2026-11-24T10:00:00Z', foods: { name: '拿鐵', vendor: '全家' } }]
  // 下午四點：早午餐空著要問「沒吃」，晚餐有「加入」
  await openAppAt(page, THU, {}, fixWith({ intake: [item(307, 'snack', '香蕉', 105), item(308, 'snack', '拿鐵', 150)], repeatWindow: rep }), '16:00:00')
  await expect(page.locator('.meal-skip')).toHaveCount(2)
  await expect(page.locator('.meal-add')).toHaveCount(1)
  expect(await hits44(page, '.main[data-screen="today"] button')).toEqual([])
  await openRow(page, 'snack', 308)
  await openEditMore(page, '.item[data-row="308"]')
  // 份數膠囊、餐別分段是記一筆同一套元件（高度它們自己的 spec 守）；這裡看今日頁自己的
  expect(await hits44(page, '.meal button:not(.item-editor :is(.seg, .qty-chips) button)')).toEqual([])
  await gotoDate(page, '2026-11-25')
  await openMonth(page)
  expect(await hits44(page, '.datectl button')).toEqual([])
  await page.locator('.date-today-btn').click()
  await deleteViaTap(page, 'snack')
  await expect(page.locator('.undo-bar')).toHaveCSS('opacity', '1')
  expect(await hits44(page, '.undo-bar button')).toEqual([])
})

test('月曆開著時餐點卡不能點也不能 Tab 進去；點下方餐點區只收月曆，不會打開餐列或記一筆', async ({ page }) => {
  await openAppAt(page, THU, {}, fixWith({ intake: FULL_DAY }))
  const snack = (await mealRow(page, 'snack').boundingBox())!
  await openMonth(page)
  await expect(page.locator('.meals')).toHaveAttribute('inert', '')
  // 點心那一列還露在月曆下面：點它的位置
  const monthBottom = await bottomOf(page, '.datectl-month')
  const y = Math.max(monthBottom + 8, snack.y + snack.height / 2)
  await page.mouse.click(snack.x + snack.width / 2, y)
  await expect(month(page)).toHaveCount(0)
  await expect(title(page)).toBeFocused()
  await expect(mealMain(page, 'snack')).toHaveAttribute('aria-expanded', 'false')
  await expect(page.locator('[data-screen="log-sheet"]')).toHaveCount(0)
  await expect(page.locator('.meals')).not.toHaveAttribute('inert')
  // 收起之後同一個位置就點得到餐列
  await page.mouse.click(snack.x + snack.width / 2, snack.y + snack.height / 2)
  await expect(mealMain(page, 'snack')).toHaveAttribute('aria-expanded', 'true')
})

test('月曆開著時日期從外面變：點柱子、左右滑跨月，月曆跟著翻月、不收；焦點在柱子上按 Esc 也收', async ({ page }) => {
  // 12/2（三）那一週：11/30 … 12/6
  await openAppAt(page, '2026-12-02', {}, fixWith({ intake: [] }))
  await openMonth(page)
  await expect(month(page)).toHaveAttribute('data-month', '2026-12')
  const monday = page.locator('.wr-day[data-date="2026-11-30"]')
  await monday.click()
  await expect.poll(() => currentIso(page)).toBe('2026-11-30')
  await expect(month(page)).toHaveAttribute('data-month', '2026-11')
  await expect(month(page).locator('[data-date="2026-11-30"]')).toHaveAttribute('aria-pressed', 'true')

  // 往左滑換到下一週：11/30＋7 超過明天，夾在 12/3 → 跟現在同一週不動；改往右滑回前一週 11/23
  const box = (await page.locator('.wr').boundingBox())!
  const from = { x: box.x + box.width * 0.2, y: box.y + box.height / 2 }
  await slowDrag(page, from, leg(from, { x: box.x + box.width * 0.8, y: from.y }, 8))
  await expect.poll(() => currentIso(page)).toBe('2026-11-23')
  await expect(month(page), '滑動換週不收月曆').toBeVisible()
  await expect(month(page)).toHaveAttribute('data-month', '2026-11')

  await page.locator('.wr-day[data-date="2026-11-24"]').focus()
  await page.keyboard.press('Enter')
  await expect(month(page)).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(month(page)).toHaveCount(0)
  await expect(title(page)).toBeFocused()
})

test('點柱子目前那天：月曆開著就收；回今天也收，焦點都在標題', async ({ page }) => {
  await openAppAt(page, THU, {}, fixWith({ intake: [] }))
  await openMonth(page)
  await page.locator(`.wr-day[data-date="${THU}"]`).click()
  await expect(month(page)).toHaveCount(0)
  await page.locator('.wr-day[data-date="2026-11-24"]').click()
  await openMonth(page)
  await page.locator('.date-today-btn').click()
  await expect(month(page)).toHaveCount(0)
  expect(await currentIso(page)).toBe(THU)
  await expect(title(page)).toBeFocused()
})

test('矮螢幕：月曆捲得到最後一列日期，不被底列蓋住；捲動不會把它收起來', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 560 })
  await openAppAt(page, THU, {}, fixWith({ intake: [] }))
  await openMonth(page)
  const last = month(page).locator('[data-date="2026-11-30"]')
  await page.locator('.timeline').evaluate((el) => (el.scrollTop = el.scrollHeight))
  await expect(month(page)).toBeVisible()
  const r = (await last.boundingBox())!
  expect(r.y + r.height, '最後一列日期被底列蓋住').toBeLessThanOrEqual((await topOf(page, '.bottom-bar')) + 0.5)
  expect(r.y).toBeGreaterThanOrEqual(0)
})

test('復原條：寫刪了什麼；開著時捲到底最後一餐在它上面；時間到自己收，焦點還給那一餐', async ({ page }) => {
  await page.setViewportSize({ width: 393, height: 640 }) // 矮一點，四餐本來就要捲
  await openAppAt(page, THU, {}, fixWith({ intake: FULL_DAY }))
  await deleteViaTap(page, 'snack', '香蕉')
  const bar = page.locator('.undo-bar button')
  await expect(bar).toHaveText('已刪除 香蕉復原')
  await expect(bar, '刪掉的那一列帶著焦點離開，要接到復原').toBeFocused()
  await settled(page.locator('.undo-bar'))
  await page.locator('.timeline').evaluate((el) => (el.scrollTop = el.scrollHeight))
  await settled(mealRow(page, 'snack'))
  expect(await bottomOf(page, '.meal[data-meal="snack"]'), '最後一列被復原條蓋住').toBeLessThanOrEqual((await topOf(page, '.undo-bar button')) + 0.5)
  await expect(page.locator('.undo-bar')).toHaveCount(0, { timeout: 8000 })
  await expect(mealMain(page, 'snack'), '復原條收掉，焦點不能掉回 body').toBeFocused()
})

test('5 秒內連刪兩筆：第二次焦點照樣接到復原條，條上換成第二筆', async ({ page }) => {
  await openAppAt(page, THU, {}, fixWith({ intake: FULL_DAY }))
  await openMeal(page, 'lunch')
  const undo = page.locator('.undo-bar button')
  for (const [id, name] of [[303, '雞胸餐盒'], [304, '溫泉蛋']] as const) {
    const row = page.locator(`.item[data-row="${id}"]`)
    await row.locator('.item-content').focus()
    await page.keyboard.press('Enter')
    await row.locator('.ed-del').focus()
    await page.keyboard.press('Enter')
    await expect(undo).toHaveText(`已刪除 ${name}復原`)
    await expect(undo, `刪掉 ${name} 之後焦點沒接到復原`).toBeFocused()
  }
})

test('月曆開著時復原條到期：餐點區接不了焦點，還給日期標題', async ({ page }) => {
  await openAppAt(page, THU, {}, fixWith({ intake: FULL_DAY }))
  await deleteViaTap(page, 'snack', '香蕉')
  const undo = page.locator('.undo-bar button')
  await expect(undo).toBeFocused()
  await openMonth(page)
  await undo.focus()
  await expect(page.locator('.undo-bar')).toHaveCount(0, { timeout: 8000 })
  await expect(title(page)).toBeFocused()
  await expect(month(page), '只還焦點，不收月曆').toBeVisible()
})

test('月曆開著時開記一筆或吃什麼：月曆一併收起，關掉 sheet 焦點回剛按的那顆', async ({ page }) => {
  await openAppAt(page, THU, {}, fixWith({ intake: FULL_DAY }))
  const sheet = page.locator('[data-screen="log-sheet"]')
  for (const sel of ['.bottom-bar .cta', '.bottom-bar .dm-ask']) {
    await openMonth(page)
    await page.locator(sel).click()
    await expect(sheet).toBeVisible()
    await expect(month(page), sel).toHaveCount(0)
    await expect(page.locator('.meals')).not.toHaveAttribute('inert')
    await expect.poll(() => sheet.evaluate((el) => el.contains(document.activeElement)), { message: '焦點被日期標題搶走' }).toBe(true)
    await sheet.getByRole('button', { name: '關閉' }).click()
    await expect(sheet).toHaveCount(0)
    await expect(page.locator(sel)).toBeFocused()
  }
})

test('刪掉一餐唯一的一樣：清單收合途中讀屏名只有餐名，收完變回「記」；焦點接到「復原」', async ({ page }) => {
  await openAppAt(page, THU, {}, fixWith({ intake: [item(301, 'dinner', '牛肉麵', 600)] }))
  await expect(mealMain(page, 'dinner')).toHaveAccessibleName('晚餐，牛肉麵，600 卡')
  await page.evaluate(() => {
    const el = document.querySelector('.meal[data-meal="dinner"] .meal-main')!
    const seen: string[] = []
    ;(window as unknown as { __names: string[] }).__names = seen
    new MutationObserver(() => seen.push(el.getAttribute('aria-label')!)).observe(el, { attributes: true, attributeFilter: ['aria-label'] })
  })
  await deleteViaTap(page, 'dinner')
  await expect(mealMain(page, 'dinner')).toHaveAccessibleName('記晚餐')
  expect(await page.evaluate(() => (window as unknown as { __names: string[] }).__names)).toEqual(['晚餐', '記晚餐'])
  // 這一條路的焦點不還給餐列（MealFold 註解），要由 App 接到「復原」
  await expect(page.locator('.undo-bar button')).toBeFocused()
})

test('展開最後一餐的編輯、復原條開著：編輯區捲得到底，不被底列或復原條蓋住', async ({ page }) => {
  await openAppAt(page, THU, {}, fixWith({ intake: FULL_DAY }))
  await deleteViaTap(page, 'snack', '拿鐵')
  await expect(page.locator('.undo-bar')).toHaveCSS('opacity', '1')
  const row = await openRow(page, 'snack', 307)
  await openEditMore(page, '.item[data-row="307"]')
  await page.locator('.timeline').evaluate((el) => (el.scrollTop = el.scrollHeight))
  await settled(row)
  const editor = await row.locator('.item-editor').evaluate((el) => el.getBoundingClientRect().bottom)
  expect(editor).toBeLessThanOrEqual((await topOf(page, '.undo-bar button')) + 0.5)
})

test('存檔失敗、那一餐已經收起來：沒別餐開著就重新打開它寫錯誤；有別餐開著就寫在它收合列的副標，再點開看得到', async ({ page }) => {
  await openAppAt(page, THU, {}, fixWith({ intake: FULL_DAY }))
  const edit2 = async () => {
    await openRow(page, 'lunch', 303)
    await writeDelay(page, 900)
    await failNext(page, 'PATCH')
    await page.locator('.item[data-row="303"] .qty-chip', { hasText: /^2$/ }).click()
  }
  // ① 送出後收起整餐
  await edit2()
  await mealMain(page, 'lunch').click()
  await expect(mealMain(page, 'lunch')).toHaveAttribute('aria-expanded', 'false')
  await expect(mealMain(page, 'lunch'), '失敗後要自己打開').toHaveAttribute('aria-expanded', 'true', { timeout: 4000 })
  await expect(page.locator('.item[data-row="303"] .ed-error')).toContainText('存不進去')
  await expect(page.locator('.item[data-row="303"] .kc')).toHaveText('420')

  // ② 送出後打開別餐
  await mealMain(page, 'lunch').click()
  const before = (await mealRow(page, 'lunch').locator('.meal-line').boundingBox())!.height
  await edit2()
  await mealMain(page, 'dinner').click()
  await expect(mealRow(page, 'lunch').locator('.meal-sub.is-err')).toHaveText(/^存不進去：/, { timeout: 4000 })
  await expect(mealRow(page, 'lunch').locator('[role="alert"]')).toContainText('存不進去')
  await expect(mealMain(page, 'dinner'), '正在看的那餐不能被搶走').toHaveAttribute('aria-expanded', 'true')
  expect((await mealRow(page, 'lunch').locator('.meal-line').boundingBox())!.height, '錯誤不能把列撐高').toBeCloseTo(before, 0)
  // 點開：直接是出錯的那一樣
  await mealMain(page, 'lunch').click()
  await expect(page.locator('.item[data-row="303"] .ed-error')).toContainText('存不進去')
})

test('「加入」失敗：錯誤取代副標（一行截斷、讀屏念全文）、鈕變重試，列高不變', async ({ page }) => {
  const rep = [{ id: 401, eaten_on: '2026-11-24', meal: 'dinner', food_id: 18, qty: 1, kcal: 150, protein: 8, fat: 6, carb: 15, name: null, created_at: '2026-11-24T10:00:00Z', foods: { name: '拿鐵', vendor: '全家' } }]
  await openAppAt(page, THU, {}, fixWith({ intake: [], repeatWindow: rep }))
  const row = mealRow(page, 'dinner')
  const before = (await row.boundingBox())!
  await failNext(page, 'POST')
  await row.locator('.meal-add').click()
  await expect(row.locator('.meal-add')).toHaveText('重試')
  const sub = row.locator('.meal-sub')
  await expect(sub).toHaveText('存不進去：模擬的寫入失敗')
  await expect(sub).toHaveCSS('color', 'rgb(162, 62, 44)')
  await expect(sub).toHaveCSS('text-overflow', 'ellipsis')
  await expect(row.locator('[role="alert"]')).toHaveText('存不進去：模擬的寫入失敗')
  expect(await row.boundingBox(), '列高或位置變了').toEqual(before)
})

test('「沒吃」失敗的錯誤會過期：改按「加入」就讓位、那餐補記了再刪掉也不會冒回來', async ({ page }) => {
  const rep = [{ id: 401, eaten_on: '2026-11-24', meal: 'lunch', food_id: 18, qty: 1, kcal: 150, protein: 8, fat: 6, carb: 15, name: null, created_at: '2026-11-24T04:00:00Z', foods: { name: '拿鐵', vendor: '全家' } }]
  await openAppAt(page, THU, { intakePersist: true }, fixWith({ intake: [], repeatWindow: rep }), '16:00:00')
  const row = mealRow(page, 'lunch')
  const err = row.locator('.meal-sub.is-err')
  const skipFails = async () => {
    await page.evaluate(() => {
      ;(window as unknown as { __failNext: { table: string; method: string } }).__failNext = { table: 'meal_skip', method: 'POST' }
    })
    await row.getByRole('button', { name: '午餐沒吃' }).click()
    await expect(err).toContainText('存不進去')
  }
  // ① 改按「加入」：舊錯誤當場讓位；加入也失敗才寫加入自己的
  await skipFails()
  await writeDelay(page, 900)
  await failNext(page, 'POST')
  await row.locator('.meal-add').click()
  await expect(row.locator('.meal-add')).toHaveText('加入中…')
  await expect(err, '加入在途還掛著「沒吃」的錯誤').toHaveCount(0, { timeout: 500 })
  await expect(row.locator('.meal-add')).toHaveText('重試')
  await expect(err).toHaveCount(1)
  await writeDelay(page, 0)
  await row.locator('.meal-add').click()
  await expect(row).toHaveClass(/is-done/)

  // ② 刪掉 → 「沒吃」又失敗 → 復原（那餐又有紀錄）→ 再刪一次：上次的錯誤不能還在
  await deleteViaTap(page, 'lunch')
  await expect(row).toHaveClass(/is-todo/)
  await expect(err).toHaveCount(0)
  await skipFails()
  await page.locator('.undo-bar button').click()
  await expect(row).toHaveClass(/is-done/)
  await expect(err).toHaveCount(0)
  await deleteViaTap(page, 'lunch')
  await expect(row).toHaveClass(/is-todo/)
  await expect(err, '過期的錯誤又冒出來').toHaveCount(0)
})

test('載入中的骨架跟餐列同高，資料到了不跳', async ({ page }) => {
  await openAppAt(page, THU, { intakeDelayMs: 1200 }, fixWith({ intake: [] }))
  await page.locator('.wr-day[data-date="2026-11-23"]').click()
  const skel = page.locator('.meal-skel')
  await expect(skel).toHaveCount(4)
  const tops = await skel.evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().top)))
  await expect(page.locator('.meal')).toHaveCount(4, { timeout: 5000 })
  expect(await page.locator('.meal').evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().top)))).toEqual(tops)
})

test('減少動態：展開餐列、打開編輯沒有動畫，直接到位', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await openAppAt(page, THU, {}, fixWith({ intake: FULL_DAY }))
  // 高度由 motion 逐幀寫 inline style：記每次寫入，直接到位就沒有介於 0 與內容高度之間的值
  await page.evaluate(() => {
    const seen: string[] = []
    ;(window as unknown as { __h: string[] }).__h = seen
    new MutationObserver(() => {
      const el = document.querySelector<HTMLElement>('.meal-fold')
      if (el) seen.push(el.style.height)
    }).observe(document.querySelector('.meals')!, { subtree: true, childList: true, attributes: true, attributeFilter: ['style'] })
  })
  await mealMain(page, 'lunch').click()
  await expect(page.locator('.item')).toHaveCount(2)
  await page.locator('.item[data-row="303"] .item-content').click()
  await expect(page.locator('.item[data-row="303"] .item-editor')).toBeVisible()
  const heights = await page.evaluate(() => (window as unknown as { __h: string[] }).__h)
  expect(heights.filter((h) => /px$/.test(h) && parseFloat(h) > 0), '減少動態還在逐幀長高').toEqual([])
})

test('天空分白天、傍晚、晚上三種，狀態列色條跟著；看別天固定是白天', async ({ page }) => {
  // 示意的登入一小時就到期，跳太遠會先被登出：從傍晚開始，只跨過日落
  await openAppAt(page, THU, {}, fixWith({ intake: [] }), '18:00:00')
  const look = () =>
    page.evaluate(() => ({ tone: document.querySelector<HTMLElement>('.sky')!.dataset.tone, edge: getComputedStyle(document.querySelector('.edge-top')!).backgroundColor }))
  const DAY = { tone: 'day', edge: 'rgb(220, 232, 230)' }
  await expect.poll(look).toEqual({ tone: 'eve', edge: 'rgb(207, 221, 228)' })
  /* 回前景會立刻對一次時間（TodayScene 的 visibilitychange），不必等一分鐘那次 */
  await page.clock.setFixedTime(new Date(`${THU}T18:50:00`))
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
  await expect.poll(look).toEqual({ tone: 'night', edge: 'rgb(175, 194, 209)' })
  await page.locator('.wr-day[data-date="2026-11-24"]').click()
  await expect.poll(look).toEqual(DAY)
})

test('全部用鍵盤：展開、刪除、復原都不必靠手勢，焦點不掉回 body', async ({ page }) => {
  await openAppAt(page, THU, {}, fixWith({ intake: FULL_DAY }))
  await mealMain(page, 'lunch').focus()
  await page.keyboard.press('Enter')
  await expect(page.locator('.item')).toHaveCount(2)
  await page.locator('.item[data-row="303"] .item-content').focus()
  await page.keyboard.press('Enter')
  const del = page.locator('.item[data-row="303"] .ed-del')
  await del.focus()
  await page.keyboard.press('Enter')
  const undo = page.locator('.undo-bar button')
  await expect(undo).toBeFocused()
  await page.keyboard.press('Enter')
  await expect.poll(() => mealItems(page, 'lunch')).toEqual(['雞胸餐盒', '溫泉蛋'])
  await expect.poll(() => page.evaluate(() => document.activeElement === document.body), { message: '復原之後焦點掉回 body' }).toBe(false)
})

test('左滑露出刪除、換一列自動收；同一餐刪到剩一樣，清單照樣開著', async ({ page }) => {
  await openAppAt(page, THU, {}, fixWith({ intake: FULL_DAY }))
  await openMeal(page, 'lunch')
  for (const n of [0, 1]) {
    const g = await grabPoint(page, n)
    await slowDrag(page, g, leg(g, { x: g.x - 90, y: g.y }))
    await expect(page.locator('.item-row').nth(n)).toHaveClass(/is-open/)
    await settled(page.locator('.item-slide').nth(n))
  }
  await expect(page.locator('.item-row.is-open')).toHaveCount(1)
  await page.locator('.item-row.is-open .item-delete').click()
  await expect(page.locator('.item')).toHaveCount(1)
  await expect(mealMain(page, 'lunch')).toHaveAttribute('aria-expanded', 'true')
  await expect(page.locator('.item-editor'), '剩一樣不會自己跳進編輯').toHaveCount(0)
})
