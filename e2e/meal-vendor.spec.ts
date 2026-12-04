/* 記店家（v2.162，spec「記店家改版」，樣張 _design-sample/vendor-directions.html 甲、vendor-and-edit.html 問題二 D）。
   v2.167（spec「記一筆重做」）起新的店家記在紀錄上（框裡打店名，見 log-sheet.spec.ts 故事二、三）。
   v2.179（地基重做段 1）起「店家 品名」別名不再自己一列：搜尋併進食物那一列（小字「也叫」）、勾了不寫品名，
   打了店名才記店家；最近記過的舊紀錄（帶品名店家）常吃照舊接回那一樣；今日頁點開只露常用的。各條都自己 openApp、不共用狀態。 */
import { test, expect, type Page } from '@playwright/test'
import { openApp } from './harness'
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

async function openMeal(page: Page, meal = '晚餐') {
  await page.click('button.cta')
  await page.waitForSelector('.sheet', { timeout: 3000 })
  await page.locator('.chip', { hasText: meal }).click()
}
const search = (page: Page, q: string) => page.fill('input[aria-label="找食物"]', q)
/** 找東西的列：品名全等（v2.167 起清單只有這一種列） */
const listRow = (page: Page, name: string) =>
  page.locator('.find-row:not([data-key="combo"])', { has: page.locator('.fr-name', { hasText: new RegExp(`^${name.replace(/[()（）+＋]/g, '\\$&')}$`) }) })

test('記一筆：搜「麻古」出通用手搖飲一列、店家灰字「麻古」（v2.179 別名不再自己一列），勾了不寫品名、店家記麻古、沒有店家欄（AC 1）', async ({ page }) => {
  await openApp(page, {}, VFIX)
  await openMeal(page)
  await search(page, '麻古')
  const row = listRow(page, TEA.name)
  await expect(row).toHaveCount(1)
  await expect(row.locator('.fr-vd')).toHaveText('麻古')
  await expect(listRow(page, '紅萱波波')).toHaveCount(0)
  await row.click()
  await expect(row).toHaveAttribute('aria-pressed', 'true')
  const picked = page.locator('.meal-rows > li').first()
  await expect(picked.locator('.mr-nm')).toHaveText(`${TEA.name}麻古`)
  await expect(page.getByRole('combobox', { name: '店家' }), '記一筆不該再有店家欄').toHaveCount(0)
  await page.locator('.pick-bar .pick-bar-btn').click()
  await expect.poll(async () => (await intakeRows(page)).length).toBe(1)
  expect((await intakeRows(page))[0]).toMatchObject({ food_id: 40, name: null, vendor: '麻古' })
})

test('記一筆：同一筆通用食物的兩個「店家 品名」別名，搜哪個都是同一列（小字也叫那個品名段）；勾一次就是 ✓、不重複加，寫一筆不帶品名（v2.179）', async ({ page }) => {
  await openApp(page, {}, VFIX)
  await openMeal(page)
  await search(page, '紅萱')
  const row = listRow(page, TEA.name)
  await expect(row).toHaveCount(1)
  await expect(row.locator('.fr-sub')).toContainText('也叫 紅萱波波')
  await row.click()
  await search(page, '四季春')
  await expect(row.locator('.fr-sub')).toContainText('也叫 四季春青茶（珍珠）')
  await expect(row).toHaveAttribute('aria-pressed', 'true')
  await expect(page.locator('.meal-rows > li')).toHaveCount(1)
  await page.locator('.pick-bar .pick-bar-btn').click()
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
  await listRow(page, TEA.name).click()
  await page.locator('.pick-bar .pick-bar-btn').click()
  await expect.poll(async () => (await intakeRows(page)).length).toBe(1)
  const r = (await intakeRows(page))[0]
  expect(r).toMatchObject({ food_id: 40, name: null })
  expect(r).not.toHaveProperty('vendor')
})

test('記一筆：最近記過「滷雞腿飯 · 日光食堂」→ 常吃出的是那一樣、帶上次的半飯；通用便當本身不帶（AC 4）', async ({ page }) => {
  await openApp(page, {}, VFIX)
  await openMeal(page)
  await expect(page.locator('.food-scroll h3.sect-lb', { hasText: '晚餐常吃' })).toHaveCount(1)
  const alias = listRow(page, '滷雞腿飯')
  await expect(alias.locator('.fr-vd')).toHaveText('日光食堂')
  await expect(alias.locator('.fr-sub')).toContainText('上次 半飯')
  await expect(listRow(page, BENTO.name)).toHaveCount(0)
  await alias.click()
  const picked = page.locator('.meal-rows > li').first()
  await picked.locator('.mr-head').click()
  await expect(picked.locator('.mt-tok[aria-label^="飯量："]')).toHaveText('半飯')
  // 一樣東西一列：這一餐已經有滷雞腿便當（記成日光食堂），搜尋那列就是已加；再按＝拿掉（使用者 2026-12-04）
  await search(page, '滷雞腿便當')
  await expect(listRow(page, BENTO.name)).toHaveAttribute('aria-pressed', 'true')
  await listRow(page, BENTO.name).click()
  await expect(page.locator('.meal-rows > li')).toHaveCount(0)
  await listRow(page, BENTO.name).click()
  const generic = page.locator('.meal-rows > li').first()
  await generic.locator('.mr-head').click()
  await expect(generic.locator('.mt-tok[aria-label^="飯量："]')).toHaveText('正常飯量')
  // 打了店名：已加只看記成那家的那一樣（通用的那一樣在這一餐不算），按了另加一樣記成日光食堂（review）
  await search(page, '日光食堂 滷雞腿便當')
  await expect(listRow(page, BENTO.name)).toHaveAttribute('aria-pressed', 'false')
  await listRow(page, BENTO.name).click()
  await expect(listRow(page, BENTO.name)).toHaveAttribute('aria-pressed', 'true')
  await expect(page.locator('.meal-rows > li')).toHaveCount(2)
  await expect(page.locator('.meal-rows > li').nth(1).locator('.mr-nm')).toContainText('日光食堂')
})

test('記一筆：打的條件字那一組照打的、其餘照上次，小字分開寫；打「無糖」那一組不照上次（review）', async ({ page }) => {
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
  await expect(listRow(page, BENTO.name).locator('.fr-sub')).toContainText('去皮 · 上次 半飯')
  await listRow(page, BENTO.name).click()
  const bento = page.locator('.meal-rows > li').first()
  await bento.locator('.mr-head').click()
  await expect(bento.locator('.mt-tok[data-group="rice"]')).toHaveText('半飯')
  await expect(bento.locator('.mt-tok[data-group="skin"]')).toHaveText('去皮')
  await search(page, '綠茶無糖')
  await expect(listRow(page, GREEN.name).locator('.fr-sub')).toContainText('無糖 · 上次 中杯')
  await listRow(page, GREEN.name).click()
  const tea = page.locator('.meal-rows > li').nth(1)
  await tea.locator('.mr-head').click()
  await expect(tea.locator('.mt-tok[data-group="cup"]')).toHaveText('中杯')
  await expect(tea.locator('.mt-tok[data-group="sweet"]')).toHaveText('無糖')
})

test('記一筆：有店家的食物照舊——列上灰字是自己的店家，沒打店名就不寫 name、vendor；今日頁補店家第二行（AC 9）', async ({ page }) => {
  await openApp(page, {}, VFIX)
  // fixture 有兩家的雞胸餐盒（健康盒 id 11、減醣廚房 id 12）；今日頁午餐那筆是健康盒的
  await expect(page.locator('.item[data-row="102"] .vendor')).toHaveText('健康盒')
  await openMeal(page)
  await search(page, '雞胸餐盒')
  const row = listRow(page, '雞胸餐盒').filter({ has: page.locator('.fr-vd', { hasText: '減醣廚房' }) })
  await row.click()
  await expect(page.locator('.meal-rows .mr-vd')).toHaveText('減醣廚房')
  await page.locator('.pick-bar .pick-bar-btn').click()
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
  await expect(ed.locator('input')).toHaveCount(1) // 只有份量框
  await expect(ed.getByRole('combobox', { name: '店家' })).toHaveCount(0)
  await more.click()
  await expect(more).toHaveAttribute('aria-expanded', 'true')
  await expect(ed.getByRole('group', { name: '餐別' })).toBeVisible()
  await expect(ed.getByLabel('品名')).toHaveCount(0)
  await expect(ed.getByLabel('熱量（卡）')).toHaveValue('885')
})
