/* 記店家（v2.162，spec「記店家改版」，樣張 _design-sample/vendor-directions.html 甲、vendor-and-edit.html 問題二 D）。
   v2.167（spec「記一筆重做」）起新的店家記在紀錄上（框裡打店名，見 log-sheet.spec.ts 故事二、三）。
   v2.179（地基重做段 1）起「店家 品名」別名不再自己一列：搜尋併進食物那一列（小字「也叫」）、勾了不寫品名，
   打了店名才記店家；最近記過的舊紀錄（帶品名店家）常吃照舊接回那一樣；今日頁點開只露常用的。各條都自己 openApp、不共用狀態。 */
import { test, expect, type Page } from '@playwright/test'
import { addFood, closeOpts, commitBtn, openApp, optSheet, pickHit, pickRow } from './harness'
import { FIX } from './fixtures'

test.describe.configure({ mode: 'parallel' })

const TEA = { id: 40, name: '手搖飲（無糖純茶＋珍珠，大杯）', vendor: null, kcal: 165, protein: 0, fat: 0, carb: 41, category: '飲料', category_manual: false, verified: true, aliases: ['麻古 紅萱波波', '50嵐 四季春青茶（珍珠）'] }
const BENTO = { id: 41, name: '滷雞腿便當', vendor: null, kcal: 885, protein: 40, fat: 30, carb: 110, category: '便當', category_manual: false, verified: false, aliases: ['日光食堂 滷雞腿飯'] }

const VFIX = {
  ...FIX,
  foods: [...FIX.foods, TEA, BENTO],
  // 最近記過：晚餐在日光食堂吃過兩次滷雞腿飯（別名列）——常吃要接回那個別名列，不是通用便當本身
  history: [
    { meal: 'dinner', food_id: 41, qty: 1, mods: ['rice:half'], name: '滷雞腿飯', vendor: '日光食堂' },
    { meal: 'dinner', food_id: 41, qty: 1, mods: [], name: '滷雞腿飯', vendor: '日光食堂' },
    // 通用便當本身（沒記品名店家）上次沒調：照上次只該帶在日光食堂那一列
    { meal: 'lunch', food_id: 41, qty: 1, mods: [], name: null, vendor: null },
    ...FIX.history,
  ],
  intake: [
    ...FIX.intake,
    { id: 401, meal: 'dinner', qty: 1, kcal: 885, protein: 40, fat: 30, carb: 110, name: '滷雞腿飯', mods: [], vendor: '日光食堂', food_id: 41, foods: { name: '滷雞腿便當', vendor: null, category: '便當' } },
    { id: 402, meal: 'dinner', qty: 1, kcal: 165, protein: 0, fat: 0, carb: 41, name: null, mods: [], vendor: null, food_id: 40, foods: { name: TEA.name, vendor: null, category: '飲料' } },
  ],
} as unknown as typeof FIX

interface W {
  __writes: { table: string; method: string; body: unknown }[]
}
const writes = (page: Page, table: string, method: string) =>
  page.evaluate(({ t, m }) => (window as unknown as W).__writes.filter((w) => w.table === t && w.method === m).map((w) => w.body), { t: table, m: method })
const intakeRows = async (page: Page) => (await writes(page, 'intake', 'POST')).flat() as Record<string, unknown>[]

const MEAL_KEY: Record<string, string> = { 早餐: 'breakfast', 午餐: 'lunch', 晚餐: 'dinner', 點心: 'snack' }
async function openMeal(page: Page, meal = '晚餐') {
  await page.click('button.cta')
  await page.waitForSelector('.sheet', { timeout: 3000 })
  // 記過的餐在選單上寫「晚餐（記過了）」：照 value 選
  await page.getByLabel('換餐別').selectOption(MEAL_KEY[meal])
}
const search = (page: Page, q: string) => page.fill('input[aria-label="找食物"]', q)
const sheet = (page: Page) => page.locator('[data-screen="log-sheet"]')
/** 選項小 sheet（v2.195）：點貼紙打開，看某一組按下的那格 */
const opts = (page: Page) => optSheet(sheet(page))
const pressed = (page: Page, group: string) => opts(page).locator(`.os-grp[aria-label="${group}"] .os-opt[aria-pressed="true"]`)
const openRow = async (row: ReturnType<Page['locator']>) => {
  await row.locator('.mr-head').click()
  await expect(row.page().locator('.opt-sheet')).toBeVisible()
}

test('記一筆：搜「麻古」出通用手搖飲一列、店家灰字「麻古」（v2.179 別名不再自己一列），勾了不寫品名、店家記麻古、沒有店家欄（AC 1）', async ({ page }) => {
  await openApp(page, {}, VFIX)
  await openMeal(page)
  await search(page, '麻古')
  await expect(pickHit(sheet(page), TEA.name)).toHaveCount(1)
  // 店家灰字在名字旁
  await expect(pickHit(sheet(page), TEA.name).locator('.fr-vd')).toHaveText('麻古')
  await expect(pickHit(sheet(page), '紅萱波波')).toHaveCount(0)
  await addFood(sheet(page), TEA.name)
  const picked = page.locator('.meal-rows > li').first()
  await expect(picked.locator('.mr-nm')).toHaveText(`${TEA.name}麻古`)
  await expect(page.getByRole('combobox', { name: '店家' }), '記一筆不該再有店家欄').toHaveCount(0)
  await commitBtn(sheet(page)).click()
  await expect.poll(async () => (await intakeRows(page)).length).toBe(1)
  expect((await intakeRows(page))[0]).toMatchObject({ food_id: 40, name: null, vendor: '麻古' })
})

test('記一筆：同一筆通用食物的兩個「店家 品名」別名，搜哪個都是同一列（小字也叫那個品名段）；點一次就是按下、不重複加，寫一筆不帶品名（v2.179）', async ({ page }) => {
  await openApp(page, {}, VFIX)
  await openMeal(page)
  await search(page, '紅萱')
  await expect(pickHit(sheet(page), TEA.name)).toHaveCount(1)
  await expect(pickHit(sheet(page), TEA.name).locator('.fr-sub')).toContainText('也叫 紅萱波波')
  await addFood(sheet(page), TEA.name)
  await search(page, '四季春')
  // 加過了：同一列是按下的（再點＝拿掉），不重複加
  const row = pickRow(sheet(page), TEA.name)
  await expect(row.locator('.fr-sub')).toContainText('也叫 四季春青茶（珍珠）')
  await expect(row).toHaveAttribute('aria-pressed', 'true')
  await expect(page.locator('.meal-rows > li')).toHaveCount(1)
  await commitBtn(sheet(page)).click()
  await expect.poll(async () => (await intakeRows(page)).length).toBe(1)
  const r = (await intakeRows(page))[0]
  expect(r).toMatchObject({ food_id: 40, name: null })
  expect(r).not.toHaveProperty('vendor')
})

test('記一筆：通用食物自己那列搜品名才出（v2.167 拿掉「通用（說不出哪家）」段），勾了不寫 name、vendor（AC 3）', async ({ page }) => {
  await openApp(page, {}, VFIX)
  await openMeal(page, '早餐')
  await expect(page.getByText('通用（說不出哪家）')).toHaveCount(0)
  await search(page, TEA.name)
  await addFood(sheet(page), TEA.name)
  await commitBtn(sheet(page)).click()
  await expect.poll(async () => (await intakeRows(page)).length).toBe(1)
  const r = (await intakeRows(page))[0]
  expect(r).toMatchObject({ food_id: 40, name: null })
  expect(r).not.toHaveProperty('vendor')
})

test('記一筆：最近記過「滷雞腿飯 · 日光食堂」→ 常吃出的是那一樣、帶上次的半飯；通用便當本身不帶（AC 4）', async ({ page }) => {
  await openApp(page, {}, VFIX)
  await openMeal(page)
  await expect(page.locator('.food-scroll h3.sect-lb', { hasText: '晚餐常吃' })).toHaveCount(1)
  // 常吃那一列是那一樣、店家日光食堂；不預選（v2.195）
  const often = pickRow(sheet(page), '滷雞腿飯', '日光食堂')
  await expect(often).toHaveCount(1)
  await expect(page.locator('.meal-rows > li')).toHaveCount(0)
  await expect(pickHit(sheet(page), BENTO.name)).toHaveCount(0)
  await addFood(sheet(page), '滷雞腿飯', '日光食堂')
  const picked = page.locator('.meal-rows > li').first()
  // 帶上次的半飯：貼紙上就寫
  await expect(picked.locator('.mr-code').first()).toHaveText('半飯')
  await openRow(picked)
  await expect(pressed(page, '飯量')).toHaveText('半飯')
  await closeOpts(sheet(page))
  // 一樣東西一列：這一餐已經有滷雞腿便當（記成日光食堂），搜尋那列是按下的。
  // 它帶著上次的半飯、跟這一列會加的（正常飯量）不一樣＝動過的：再點不直接拿掉，打開它的選項小 sheet（使用者 2026-12-14）；拿掉在 ⋯ 裡
  await search(page, '滷雞腿便當')
  const row = pickRow(sheet(page), BENTO.name)
  await expect(row).toHaveAttribute('aria-pressed', 'true')
  await row.click()
  await expect(opts(page)).toBeVisible()
  await expect(pressed(page, '飯量')).toHaveText('半飯')
  await expect(page.locator('.meal-rows > li')).toHaveCount(1)
  await opts(page).getByRole('button', { name: '更多', exact: true }).click()
  // 貼紙照上次那筆的叫法（滷雞腿飯），拿掉鈕跟著貼紙的名字
  await opts(page).getByRole('button', { name: '拿掉滷雞腿飯' }).click()
  await expect(opts(page)).toHaveCount(0)
  await expect(page.locator('.meal-rows > li')).toHaveCount(0)
  // 拿掉了：通用那一樣不再按下，點了加進來是正常飯量
  await expect(row).toHaveAttribute('aria-pressed', 'false')
  await addFood(sheet(page), BENTO.name)
  const generic = page.locator('.meal-rows > li').first()
  await openRow(generic)
  await expect(pressed(page, '飯量')).toHaveText('正常飯量')
  await closeOpts(sheet(page))
  // 打了店名：按下只看記成那家的那一樣（通用的那一樣在這一餐不算），點了另加一樣記成日光食堂（review）
  await search(page, '日光食堂 滷雞腿便當')
  await expect(pickRow(sheet(page), BENTO.name, '日光食堂')).toHaveAttribute('aria-pressed', 'false')
  await addFood(sheet(page), BENTO.name, '日光食堂')
  await expect(page.locator('.meal-rows > li')).toHaveCount(2)
  await expect(page.locator('.meal-rows > li').nth(1).locator('.mr-nm')).toContainText('日光食堂')
})

test('記一筆：打的條件字那一組照打的、其餘照上次（點了加進來，貼紙上看得到）；打「無糖」那一組不照上次（review）', async ({ page }) => {
  const GREEN = { id: 42, name: '綠茶', vendor: null, kcal: 0, protein: 0, fat: 0, carb: 0, category: '飲料', category_manual: false, verified: true, aliases: [] }
  const fix = {
    ...VFIX,
    foods: [...VFIX.foods, GREEN],
    history: [
      { meal: 'lunch', food_id: 41, qty: 1, mods: ['rice:half'], name: null, vendor: null },
      { meal: 'lunch', food_id: 42, qty: 1, mods: ['cup:m', 'sweet:half'], name: null, vendor: null },
      ...VFIX.history,
    ],
  } as unknown as typeof FIX
  await openApp(page, {}, fix)
  await openMeal(page)
  await search(page, '去皮滷雞腿便當')
  await addFood(sheet(page), BENTO.name)
  const bento = page.locator('.meal-rows > li').first()
  await expect(bento.locator('.mr-codes')).toContainText('半飯')
  await expect(bento.locator('.mr-codes')).toContainText('去皮')
  await openRow(bento)
  await expect(pressed(page, '飯量')).toHaveText('半飯')
  await expect(pressed(page, '雞皮')).toHaveText('去皮')
  await closeOpts(sheet(page))
  await search(page, '綠茶無糖')
  await addFood(sheet(page), GREEN.name)
  const tea = page.locator('.meal-rows > li').nth(1)
  await expect(tea.locator('.mr-code')).toHaveText(['中杯', '無糖', '1 份'])
  await openRow(tea)
  await expect(pressed(page, '杯型')).toHaveText('中杯')
  await expect(pressed(page, '甜度')).toHaveText('無糖')
})

test('記一筆：有店家的食物照舊——列上灰字是自己的店家，沒打店名就不寫 name、vendor；今日頁補店家第二行（AC 9）', async ({ page }) => {
  await openApp(page, {}, VFIX)
  // fixture 有兩家的雞胸餐盒（健康盒 id 11、減醣廚房 id 12）；今日頁午餐那筆是健康盒的
  await expect(page.locator('.item[data-row="102"] .vendor')).toHaveText('健康盒')
  await openMeal(page)
  await search(page, '雞胸餐盒')
  // 同名兩家：卡上一家、列上另一家，列上放店家分得開
  await addFood(sheet(page), '雞胸餐盒', '減醣廚房')
  await expect(page.locator('.meal-rows .mr-vd')).toHaveText('減醣廚房')
  await commitBtn(sheet(page)).click()
  await expect.poll(async () => (await intakeRows(page)).length).toBe(1)
  const r = (await intakeRows(page))[0]
  expect(r).toMatchObject({ food_id: 12, name: null })
  expect(r).not.toHaveProperty('vendor')
})

test('今日頁：舊紀錄自己的品名照樣顯示＋店家；點開只露份量、刪除、微調與「改餐別、營養」，點了才出欄位、沒有品名欄（AC 5、v2.179）', async ({ page }) => {
  await openApp(page, {}, VFIX)
  const ROW = '.item[data-row="401"]'
  await expect(page.locator(`${ROW} .nm`)).toHaveText('滷雞腿飯')
  await expect(page.locator(`${ROW} .vendor`)).toHaveText('日光食堂')
  await page.locator(`${ROW} .item-content`).click()
  const ed = page.locator(`${ROW} .item-editor`)
  await expect(ed.locator('.ed-del')).toHaveCount(1)
  await expect(ed.locator('.pmods-sum')).toHaveText(/^正常飯量/)
  const more = ed.getByRole('button', { name: /改餐別、營養/ })
  await expect(more).toHaveAttribute('aria-expanded', 'false')
  await expect(more).toContainText('晚餐 · 885 卡')
  await expect(ed.locator('.seg button', { hasText: '早餐' })).toHaveCount(0)
  // v2.190 份數改成一排膠囊（1 份在膠囊上，不出數字框）：收著時一個輸入欄都沒有
  await expect(ed.locator('.qty-chips')).toBeVisible()
  await expect(ed.locator('input')).toHaveCount(0)
  await expect(ed.getByRole('combobox', { name: '店家' })).toHaveCount(0)
  await more.click()
  await expect(more).toHaveAttribute('aria-expanded', 'true')
  await expect(ed.getByRole('group', { name: '餐別' })).toBeVisible()
  await expect(ed.getByLabel('品名')).toHaveCount(0)
  await expect(ed.getByLabel('熱量（卡）')).toHaveValue('885')
})
