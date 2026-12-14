/* 額度預警提示（DESIGN.md v2.10）的迴歸鎖。用 qty stepper 把單一食物的份量推高，
   不依賴 fixture 剛好帶超標資料——這樣才驗得到「份量疊加後才超標」這個判定路徑，
   不是只驗「這筆本身就超標」。 */
import { test, expect, type Page } from '@playwright/test'
import { addFood, closeOpts, openApp, optSheet, pickRow, resultNames, openStepper, pickQty } from './harness'
import { FIX, TODAY, USER_ID } from './fixtures'
import { seedFetchStub } from './stub'

test('超標只在收據講一次——份量推過線後，第二行變紅寫會超 N；三大營養素不另寫一行、不變色；列上的熱量不轉紅', async ({ page }) => {
  await openApp(page)
  // 會超多少＝5 份雞胸餐盒（健康盒 420 卡，fixture）減掉今天還能吃的。還能吃讀今日頁大數字：
  // 共用 fixture 走公式模式，目標隨年齡每年跳，寫死會過期
  const room = parseFloat((await page.locator('.gauge .gauge-num').textContent()) ?? '')
  await expect(page.locator('.gauge .gauge-lead')).toHaveText('還能吃')
  const overBy = Math.round(5 * 420 - room)
  await page.click('button.cta')
  await page.waitForSelector('.sheet', { timeout: 3000 })
  // 餐別釘午餐：雞胸餐盒在午餐常吃
  await page.getByLabel('換餐別').selectOption('lunch')

  // 起點乾淨：還沒加任何東西（不預選，v2.195），列上都不該被標超標
  const sheet = page.locator('[data-screen="log-sheet"]')
  await expect(sheet.locator('.meal-rows > li')).toHaveCount(0)
  await expect(page.locator('.fr-kc.over')).toHaveCount(0)

  await addFood(sheet, '雞胸餐盒', '健康盒')
  // 份數在那一樣的選項小 sheet 裡（v2.195）
  await sheet.locator('.meal-rows .mr-head').first().click()
  const opts = optSheet(sheet)
  await openStepper(opts)
  await opts.locator('.qty-value').fill('5')
  await opts.locator('.qty-value').blur()
  // 小 sheet 底下那行同一個答案，讀屏念得到
  await expect(opts.locator('.os-answer[role="group"]')).toHaveAttribute('aria-label', `超出 ${overBy} 大卡`)
  await closeOpts(sheet)

  // 底部收據：超標時第二行換成「記下後會超 N 卡」（紅），不再寫還能吃
  const pickLine = page.locator('.pick-line')
  await expect(pickLine.locator('.over-delta')).toBeVisible()
  await expect(pickLine.locator('.over-delta .pl-l')).toHaveText('記下後會超')
  await expect(pickLine.locator('.over-delta .pl-v')).toHaveText(`${overBy.toLocaleString('en-US')}卡`)
  await expect(pickLine.locator('.remain')).toHaveCount(0)
  // 收據只有兩行（v2.195）：沒有蛋白／脂／碳那一行，也就沒有東西會因為脂肪過線變色
  await expect(page.locator('.macro-line')).toHaveCount(0)
  await expect(page.locator('.pick-bar .over')).toHaveCount(0)

  // 超標只在總數講一次（PRODUCT.md Brand Commitments）：已經超了，還沒加的那樣列上熱量照樣不轉紅、讀屏不補「會超過」，也沒有 delta 小字
  await page.getByLabel('找食物').fill('溫泉蛋')
  await expect(pickRow(sheet, '溫泉蛋').locator('.fr-kc')).not.toHaveClass(/over/)
  await expect(pickRow(sheet, '溫泉蛋')).toHaveAttribute('aria-label', /大卡$/)
  await expect(sheet.locator('.fr-kc.over')).toHaveCount(0)
  await expect(page.locator('.kc-delta')).toHaveCount(0)
})

/* 軟性排序（DESIGN.md v2.15）的迴歸鎖。固定 fixture 的 eaten 離目標太遠，沒有任何食物
   加下去會超標，驗不到排序。這裡複製一份 fixture、只覆寫 intake 讓 eaten 貼近額度上緣，
   其餘欄位（foods／history）不動——刻意不改共用 e2e/fixtures.ts，免得動到其他測試的
   基準值。

   2026-08-03「每日目標」公式重新設計後，公式估算模式的目標會隨 `computeTargets` 內部
   用 `new Date()` 算的年齡每年 1/1 跳一次（precommit-review 抓到：舊校準的餘裕只剩
   5.2 卡，2027 年就會紅）。這裡改用 **自訂目標模式**（`use_custom_targets: true`）
   把目標數字直接釘死，繞過公式與年齡計算，測試的目標值不再受執行日期影響。
   目標 kcal=1800／fat=50／carb=200，eaten=1705/100/30/150：加「無糖豆漿」（+90/+4/+5）、
   「溫泉蛋」（+80/+5/+1）都還在額度內；加其餘六筆（雞胸餐盒·減醣廚房、乳清、地瓜、
   香蕉、拿鐵）熱量都會被推過線。 */
const HEAVY_FIX = {
  ...FIX,
  profile: [
    {
      ...FIX.profile[0],
      use_custom_targets: true,
      custom_kcal: 1800,
      custom_protein_g: 130,
      custom_fat_g: 50,
      custom_carb_g: 200,
    },
  ],
  intake: [
    { id: 501, meal: 'lunch', qty: 1, kcal: 1705, protein: 100, fat: 30, carb: 150, foods: { name: '測試基準', vendor: null } },
  ],
}

async function openHeavyApp(page: Page, fix: typeof HEAVY_FIX = HEAVY_FIX) {
  await seedFetchStub(page, fix, TODAY, USER_ID)
  await page.goto('/', { waitUntil: 'domcontentloaded' })
  await page.waitForSelector('#view-app:not([hidden])', { timeout: 5000 })
  await page.waitForSelector('.gauge-num', { timeout: 5000 })
}

/* v2.167：「全部食物」搬到食品庫頁，軟性排序留在搜尋結果——完全符合排前面之後，同一級裡吃得下的在前。
   搜「全」：無糖豆漿、拿鐵都只靠店家「全家」對到（同一級）；照品名拿鐵在前，吃得下的無糖豆漿要被排到前面。 */
test('軟性排序——搜尋結果：同一級裡符合今日剩餘額度的排前面，不符合的排後面（列上不轉紅）、仍可加入', async ({ page }) => {
  await openHeavyApp(page)
  await page.click('button.cta')
  await page.waitForSelector('.sheet', { timeout: 3000 })
  await page.getByLabel('換餐別').selectOption('lunch')
  await page.getByLabel('找食物').fill('全')
  const sheet = page.locator('[data-screen="log-sheet"]')
  await expect(resultNames(sheet)).toHaveText(['無糖豆漿', '拿鐵'])
  // 吃不下的只是排後面，列上不轉紅（超標只在收據講）
  await expect(sheet.locator('.fr-kc.over')).toHaveCount(0)
  // 不符合額度不等於不能選：拿鐵一樣可以選上、加進這一餐
  await addFood(sheet, '拿鐵')
  await expect(sheet.locator('.meal-rows > li', { hasText: '拿鐵' })).toHaveCount(1)
})

/* 還沒加東西就已經超過（今天吃了 1,900，目標 1,800）：第二行說「已經超過 100 卡」，不說「記下後會超」——沒有要記的東西 */
test('還沒加東西就已經超過：收據第二行寫「已經超過 ⋯ 100 卡」', async ({ page }) => {
  await openHeavyApp(page, { ...HEAVY_FIX, intake: [{ ...HEAVY_FIX.intake[0], kcal: 1900 }] })
  await page.click('button.cta')
  await page.waitForSelector('.sheet', { timeout: 3000 })
  const pickLine = page.locator('[data-screen="log-sheet"] .pick-line')
  await expect(pickLine.locator('.sub')).toHaveText('還沒加')
  await expect(pickLine.locator('.over-delta .pl-l')).toHaveText('已經超過')
  await expect(pickLine.locator('.over-delta .pl-v')).toHaveText('100卡')
})

/* 凍結要看得出來，結果至少三樣：多一顆全家的茶葉蛋（+70，也吃得下） */
const EGG_FIX = { ...HEAVY_FIX, foods: [...HEAVY_FIX.foods, { id: 19, name: '茶葉蛋', vendor: '全家', kcal: 70, protein: 7, fat: 5, carb: 1, category: '配菜', category_manual: false }] }

test('軟性排序——凍結：加一樣之後，清單順序不會跟著即時重新洗牌', async ({ page }) => {
  await openHeavyApp(page, EGG_FIX)
  await page.click('button.cta')
  await page.waitForSelector('.sheet', { timeout: 3000 })
  await page.getByLabel('換餐別').selectOption('lunch')
  await page.getByLabel('找食物').fill('全')
  const sheet = page.locator('[data-screen="log-sheet"]')
  const names = resultNames(sheet)
  // 三樣都只靠店家「全家」對到（同一級）：吃得下的兩樣（無糖豆漿、茶葉蛋）在前、拿鐵最後
  await expect(names).toHaveCount(3)
  const [first, second, third] = await names.allTextContents()
  expect(third).toBe('拿鐵')
  const rowKeys = () => sheet.locator('.pick-row').evaluateAll((els) => els.map((e) => e.getAttribute('data-key')))
  const keys = await rowKeys()
  // 排序基準是 eaten，不含這一餐已經加的，所以加了不該讓清單重排：
  // 加了第一名之後剩不到 25 卡，照「含這一餐」重排的話一樣都吃不下、退回照品名（拿鐵排第一）
  await addFood(sheet, first)
  await page.getByLabel('找食物').fill('全')
  // 加了的第一名留在原位（按下）；順序跟加之前一樣
  await expect(sheet.locator('.pick-row .fr-name'), '加了之後清單順序應該跟之前一樣（凍結排序、加的留在原位）').toHaveText([first, second, third])
  await expect(pickRow(sheet, first)).toHaveAttribute('aria-pressed', 'true')
  expect(await rowKeys()).toEqual(keys)
})

test('軟性排序——常吃：不重排，維持原本的常吃順序；會超標的列上也不轉紅', async ({ page }) => {
  await openHeavyApp(page)
  await page.click('button.cta')
  await page.waitForSelector('.sheet', { timeout: 3000 })
  // 主 CTA 依時間預選餐別，早上會直接是早餐；明確點一次早餐 chip 保證測試不受執行時間影響
  await page.getByLabel('換餐別').selectOption('breakfast')

  // 早餐常吃＝乳清、無糖豆漿（fixture history 的既有順序）。
  // eaten=1705/100/30/150：加乳清（+120/+1.5/+2）會把 kcal 推過線（不符合）；
  // 加無糖豆漿（+90/+4/+5）三項都還在額度內（符合）。順序仍應維持乳清在前——「常吃」語意是常吃順序，不能被額度打亂。
  const sheet = page.locator('[data-screen="log-sheet"]')
  await expect(resultNames(sheet)).toHaveText(['乳清（1匙）', '無糖豆漿'])
  // 乳清會把熱量推過線，列上照樣不轉紅（超標只在收據講）
  await expect(pickRow(sheet, '乳清（1匙）')).toHaveAttribute('aria-label', /大卡$/)
  await expect(sheet.locator('.fr-kc.over')).toHaveCount(0)
})

/* 收據第一行「N 樣 ⋯ K 卡」（v2.195 樣張 B②）：K 是這一餐各樣的加總，份數改了跟著變。
   預期值用貼紙上的份數乘 fixture 的單份熱量手算（無糖豆漿 90、溫泉蛋 80），不抄實作的 totals。
   以前每格接「(+這次)」的蛋白／脂／碳那一行拿掉了（v2.195：收據只有兩行）。 */
test('收據第一行：N 樣與卡數是這一餐的加總，份數改了跟著變；沒有營養素那一行', async ({ page }) => {
  await openApp(page)
  await page.click('button.cta')
  await page.waitForSelector('.sheet', { timeout: 3000 })
  // 餐別釘早餐：豆漿在早餐常吃；溫泉蛋用搜尋找
  await page.getByLabel('換餐別').selectOption('breakfast')

  const sheet = page.locator('[data-screen="log-sheet"]')
  await addFood(sheet, '無糖豆漿')
  await page.getByLabel('找食物').fill('溫泉蛋')
  await addFood(sheet, '溫泉蛋')
  const mealRow = (name: string) => page.locator('.meal-rows > li', { hasText: name })
  const qtyOf = async (name: string) => Number(((await mealRow(name).locator('.mr-code').last().textContent()) ?? '').replace(/ 份$/, ''))
  const expected = async () => `2 樣${(Math.round(90 * (await qtyOf('無糖豆漿')) + 80 * (await qtyOf('溫泉蛋')))).toLocaleString('en-US')}卡`
  await expect(page.locator('.pick-line .sub')).toHaveText(await expected())
  await expect(page.locator('.macro-line')).toHaveCount(0)

  // 豆漿改兩份：第一行重算
  await mealRow('無糖豆漿').locator('.mr-head').click()
  await pickQty(optSheet(sheet), '2')
  await closeOpts(sheet)
  await expect(mealRow('無糖豆漿').locator('.mr-code').last()).toHaveText('2 份')
  await expect(page.locator('.pick-line .sub')).toHaveText(await expected())
  await expect(page.locator('.pick-line')).toHaveAttribute('aria-label', /^2 樣，\d+ 大卡，/)
})
