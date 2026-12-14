/* 認不得的微調代碼（段 3a，spec「食品庫地基重做 段 3」：為 3b 自己加的選項先鋪路）。
   x:<n>、pick:u<n>:<1-9> 是之後自訂選項的代碼；這一版認不得它們的內容，但不能丟掉：
   帶著它們的紀錄照常顯示（後綴只寫認得的）、微調收起（不讓人用內建選項重算蓋掉）、數字用紀錄自己的快照，
   照上次記一筆時代碼原樣寫回去。規則由 portionMods.test.ts、logMeal.test.ts 釘；這裡驗畫面接線。 */
import { test, expect, type Page } from '@playwright/test'
import { addFood, closeOpts, commitBtn, openApp, optSheet, pickQty } from './harness'
import { FIX } from './fixtures'

test.describe.configure({ mode: 'parallel' })

const BENTO = { id: 41, name: '排骨便當（滷）', vendor: null, kcal: 858, protein: 33.8, fat: 25.8, carb: 119.5, category: '便當', category_manual: false, verified: false, aliases: [] }
const ODD = ['x:999', 'rice:half']
const UNK_FIX = {
  ...FIX,
  foods: [...FIX.foods, BENTO],
  // 上一次：自訂選項＋半飯，快照 700 卡
  history: [{ meal: 'dinner', food_id: 41, qty: 1, mods: ODD, kcal: 700, protein: 30, fat: 24, carb: 80 }, ...FIX.history],
  intake: [
    ...FIX.intake,
    { id: 311, meal: 'dinner', qty: 1, kcal: 700, protein: 30, fat: 24, carb: 80, name: null, mods: ODD, food_id: 41, foods: { name: '排骨便當（滷）', vendor: null, category: '便當' } },
  ],
} as unknown as typeof FIX

interface W {
  __writes: { table: string; method: string; body: unknown }[]
}
const writes = (page: Page, table: string, method: string) =>
  page.evaluate(({ t, m }) => (window as unknown as W).__writes.filter((w) => w.table === t && w.method === m).map((w) => w.body), { t: table, m: method })

test('今日頁：帶認不得代碼的紀錄照常顯示（後綴只寫認得的），微調收起；改份數只送 qty、照紀錄的快照算', async ({ page }) => {
  await openApp(page, {}, UNK_FIX)
  const ROW = '.item[data-row="311"]'
  await expect(page.locator(`${ROW} .nm`)).toContainText('排骨便當（滷）（半飯）')
  await expect(page.locator(`${ROW} .kc`)).toHaveText('700')
  await page.locator(`${ROW} .item-content`).click()
  const ed = page.locator(`${ROW} .item-editor`)
  await expect(ed).toBeVisible()
  await expect(ed.locator('.pmods-sum'), '認不得的代碼還出微調，用內建選項一重算就把自訂的蓋掉了').toHaveCount(0)
  await pickQty(ed, '2')
  await expect.poll(async () => (await writes(page, 'intake', 'PATCH')).length).toBe(1)
  expect((await writes(page, 'intake', 'PATCH'))[0], '改份數不該動到 mods 與快照').toEqual({ qty: 2 })
  await expect(page.locator(`${ROW} .kc`)).toHaveText('1400')
})

test('記一筆照上次：認不得的代碼原樣寫回、數字用上次的快照，這一餐那一列不出微調', async ({ page }) => {
  await openApp(page, {}, UNK_FIX)
  await page.click('button.cta')
  await page.waitForSelector('.sheet', { timeout: 3000 })
  await page.getByLabel('換餐別').selectOption('dinner')
  const sheet = page.locator('[data-screen="log-sheet"]')
  await page.fill('input[aria-label="找食物"]', '排骨便當')
  await addFood(sheet, '排骨便當（滷）')
  const row = sheet.locator('.meal-rows > li', { has: page.locator('.mr-nm', { hasText: '排骨便當' }) })
  // 貼紙上只寫份數（同沒有微調組的食物）；選項小 sheet 只有份數，飯量等內建組不出
  await expect(row.locator('.mr-code'), '認不得的代碼還出微調').toHaveText(['1 份'])
  await row.locator('.mr-head').click()
  const opts = optSheet(sheet)
  await expect(opts.locator('.os-lb')).toHaveText(['份數'])
  await expect(opts.locator('.os-grp[aria-label="飯量"]')).toHaveCount(0)
  await closeOpts(sheet)
  await commitBtn(sheet).click()
  await expect(sheet).toHaveCount(0)
  const posted = (await writes(page, 'intake', 'POST')).flat() as Record<string, unknown>[]
  expect(posted).toHaveLength(1)
  // 代碼照 normalizeMods 的順序（內建在前、認不得的接在後面），一個都沒少
  expect(posted[0]).toMatchObject({ food_id: 41, mods: ['rice:half', 'x:999'], kcal: 700, protein: 30, fat: 24, carb: 80 })
})

/** 記一筆打字找、加進來（打開那一樣的選項小 sheet 看「沒套」那行）、記下，回送出的那一筆。 */
async function logTyped(page: Page, typed: string, skipped: string | null) {
  await openApp(page, {}, UNK_FIX)
  await page.click('button.cta')
  await page.waitForSelector('.sheet', { timeout: 3000 })
  await page.getByLabel('換餐別').selectOption('dinner')
  const sheet = page.locator('[data-screen="log-sheet"]')
  await page.fill('input[aria-label="找食物"]', typed)
  await addFood(sheet, '排骨便當（滷）')
  const row = sheet.locator('.meal-rows > li', { has: page.locator('.mr-nm', { hasText: '排骨便當' }) })
  await row.locator('.mr-head').click()
  // 「沒套」那行在那一樣的選項小 sheet 裡（v2.195）
  const opts = optSheet(sheet)
  await expect(opts).toBeVisible()
  if (skipped === null) await expect(opts.locator('.mods-skipped')).toHaveCount(0)
  else await expect(opts.locator('.mods-skipped')).toHaveText(skipped)
  await closeOpts(sheet)
  await commitBtn(sheet).click()
  await expect(sheet).toHaveCount(0)
  const posted = (await writes(page, 'intake', 'POST')).flat() as Record<string, unknown>[]
  expect(posted).toHaveLength(1)
  return posted[0]
}

test('記一筆照上次、框裡打了改到認得那半的條件字（不要飯）：照上次原樣記、寫一行沒套，不配舊數字記成新代碼', async ({ page }) => {
  const posted = await logTyped(page, '排骨便當 不要飯', '上次有自訂選項，這次打的「不要飯」沒套')
  expect(posted).toMatchObject({ food_id: 41, mods: ['rice:half', 'x:999'], kcal: 700 })
})

test('記一筆照上次、框裡打的條件字跟上次一樣（半飯）：照上次記、數字照快照', async ({ page }) => {
  const posted = await logTyped(page, '排骨便當 半飯', null)
  expect(posted).toMatchObject({ food_id: 41, mods: ['rice:half', 'x:999'], kcal: 700 })
})
