/* 份量微調（spec「份量微調＋類型壓縮…」，樣張 _design-sample/portion-mods.html B）；v2.167 起記一筆的微調在「這一餐」那一列點開裡。
   規則與數字由 src/lib/portionMods.test.ts 釘；這裡驗畫面接線：摘要行、展開控件、照上次、寫進 intake 的快照與 mods、
   今日頁就地編輯重算、食品庫不被動到。各條都自己 openApp、不共用狀態。 */
import { test, expect, type Page } from '@playwright/test'
import { addFood, closeOpts, commitBtn, openApp, openEditMore, optBtn, optSheet, pickHit, pickQty } from './harness'
import { FIX } from './fixtures'

test.describe.configure({ mode: 'parallel' })

const TEA = { id: 40, name: '手搖飲（無糖純茶＋珍珠，大杯）', vendor: null, kcal: 165, protein: 0, fat: 0, carb: 41, category: '飲料', category_manual: false, verified: true, aliases: ['紅萱波波', '麻古 紅萱波波'] }
const BENTO = { id: 41, name: '排骨便當（滷）', vendor: null, kcal: 858, protein: 33.8, fat: 25.8, carb: 119.5, category: '便當', category_manual: false, verified: false, aliases: [] }

const MODS_FIX = {
  ...FIX,
  foods: [...FIX.foods, TEA, BENTO],
  // 排骨便當上一次是半飯 → 記一筆勾它時預設帶半飯、標「照上次」
  history: [{ meal: 'dinner', food_id: 41, qty: 1, mods: ['rice:half'] }, ...FIX.history],
  intake: [
    ...FIX.intake,
    { id: 301, meal: 'dinner', qty: 1, kcal: 629.3, protein: 29.9, fat: 25.4, carb: 68.3, name: null, mods: ['rice:half'], food_id: 41, foods: { name: '排骨便當（滷）', vendor: null, category: '便當' } },
  ],
} as unknown as typeof FIX

interface W {
  __writes: { table: string; method: string; body: unknown }[]
}
const writes = (page: Page, table: string, method: string) =>
  page.evaluate(({ t, m }) => (window as unknown as W).__writes.filter((w) => w.table === t && w.method === m).map((w) => w.body), { t: table, m: method })
const intakeRows = async (page: Page) => (await writes(page, 'intake', 'POST')).flat() as Record<string, unknown>[]

async function openDinner(page: Page) {
  await page.click('button.cta')
  await page.waitForSelector('.sheet', { timeout: 3000 })
  await page.getByLabel('換餐別').selectOption('dinner')
}
async function search(page: Page, q: string) {
  await page.fill('input[aria-label="找食物"]', q)
}
/* 選項小 sheet（v2.195，樣張 B③）：點這一餐的貼紙打開，杯型、甜度、配料、飯量……每組一行標籤、選項全攤開 */
type Row = ReturnType<Page['locator']>
const sheet = (page: Page) => page.locator('[data-screen="log-sheet"]')
const opts = (page: Page) => optSheet(sheet(page))
const choice = (page: Page, group: string, label: string) => optBtn(opts(page), group, label)
const pressed = (page: Page, group: string) => opts(page).locator(`.os-grp[aria-label="${group}"] .os-opt[aria-pressed="true"]`)
/** 貼紙上那一排短碼（選了什麼＋份數） */
const codes = (row: Row) => row.locator('.mr-code')
/** 從搜尋結果點一列加進這一餐，點那張貼紙打開選項小 sheet。 */
async function addAndOpen(page: Page, name: string | RegExp, vendor?: string) {
  await addFood(sheet(page), name, vendor)
  const row = page.locator('.meal-rows > li', { has: page.locator('.mr-name', { hasText: name }) })
  await row.locator('.mr-head').click()
  await expect(opts(page)).toBeVisible()
  return row
}

test('記一筆：沒有店家段的別名、「店家 品名」別名都搜得到那筆食物，只有它一列、小字也叫（v2.179）', async ({ page }) => {
  await openApp(page, {}, MODS_FIX)
  await openDinner(page)
  await search(page, '紅萱')
  const row = pickHit(sheet(page), TEA.name)
  await expect(row).toHaveCount(1)
  await expect(pickHit(sheet(page), '紅萱波波')).toHaveCount(0)
  // 只有它一列，小字也叫
  await expect(row.locator('.fr-sub')).toContainText('也叫 紅萱波波')
  await expect(row.locator('b.hl')).toHaveCount(0)
})

test('記一筆：飲料按中杯＋微糖，寫入調整後的單份快照與 mods；貼紙上那一排跟著變', async ({ page }) => {
  await openApp(page, {}, MODS_FIX)
  await openDinner(page)
  await search(page, '手搖飲')
  const row = await addAndOpen(page, TEA.name)
  await expect(codes(row)).toHaveText(['大杯', '無糖', '1 份'])
  await expect(opts(page).locator('.os-lb')).toHaveText(['杯型', '甜度', '配料 · 可以選好幾個', '份數'])
  await choice(page, '杯型', '中杯').click()
  await choice(page, '甜度', '微糖').click()
  // 165 × 0.7 ＋ 微糖 11 g；小 sheet、貼紙與收據行的小計用調整後的值
  await expect(opts(page).locator('.os-kc-v')).toHaveText('160卡')
  await closeOpts(sheet(page))
  await expect(codes(row)).toHaveText(['中杯', '微糖', '1 份'])
  await expect(row.locator('.mr-kc')).toHaveText('160卡')
  await expect(page.locator('.pick-line .sub')).toContainText('160卡') // 收據行數字與「卡」分兩個 span（v2.195）
  await commitBtn(sheet(page)).click()
  await expect.poll(async () => (await intakeRows(page)).length).toBe(1)
  expect((await intakeRows(page))[0]).toMatchObject({ food_id: 40, kcal: 159.6, protein: 0, fat: 0, carb: 39.7, mods: ['cup:m', 'sweet:slight'], name: null })
  // 食品庫不動：「手搖飲」是它名字的一段、本來就找得到，不學叫法
  expect(await writes(page, 'foods', 'PATCH'), '食品庫被動到了').toHaveLength(0)
})

test('記一筆：配料可複選、不隨中杯縮；按回「大杯」「無糖」就是沒調', async ({ page }) => {
  await openApp(page, {}, MODS_FIX)
  await openDinner(page)
  await search(page, '手搖飲')
  const row = await addAndOpen(page, TEA.name)
  await choice(page, '配料', '寒天').click()
  await choice(page, '配料', '椰果').click()
  await expect(pressed(page, '配料')).toHaveText(['寒天', '椰果'])
  await choice(page, '杯型', '中杯').click()
  // 165 × 0.7 ＋ 寒天 60 ＋ 椰果 90
  await expect(opts(page).locator('.os-kc-v')).toHaveText('266卡')
  await closeOpts(sheet(page))
  await expect(codes(row)).toHaveText(['中杯', '無糖', '寒天', '椰果', '1 份'])
  await expect(row.locator('.mr-kc')).toHaveText('266卡')
  await row.locator('.mr-head').click()
  await choice(page, '杯型', '大杯').click()
  await choice(page, '配料', '寒天').click()
  await choice(page, '配料', '椰果').click()
  await expect(pressed(page, '配料')).toHaveCount(0)
  await expect(opts(page).locator('.os-kc-v')).toHaveText('165卡')
  await closeOpts(sheet(page))
  await expect(codes(row)).toHaveText(['大杯', '無糖', '1 份'])
  await commitBtn(sheet(page)).click()
  await expect.poll(async () => (await intakeRows(page)).length).toBe(1)
  expect((await intakeRows(page))[0]).toMatchObject({ kcal: 165 })
  expect((await intakeRows(page))[0], '沒調不帶 mods（DB 預設空陣列，跟其他寫入路徑同形狀）').not.toHaveProperty('mods')
})

test('記一筆：照上次——便當上次半飯，從搜尋點了也預設半飯、貼紙上寫半飯；改了照改的寫', async ({ page }) => {
  await openApp(page, {}, MODS_FIX)
  await openDinner(page)
  await search(page, '排骨')
  const row = await addAndOpen(page, BENTO.name)
  await expect(pressed(page, '飯量')).toHaveText('半飯')
  // 858 − 半飯 229
  await expect(opts(page).locator('.os-kc-v')).toHaveText('629卡')
  await expect(opts(page).locator('.os-grp[aria-label="飯量"] .os-opt')).toHaveText(['正常飯量', '少飯', '半飯', '不要飯'])
  await choice(page, '飯量', '少飯').click()
  await expect(pressed(page, '飯量')).toHaveText('少飯')
  await choice(page, '飯量', '半飯').click()
  await closeOpts(sheet(page))
  await expect(codes(row).first()).toHaveText('半飯')
  await expect(row.locator('.mr-kc')).toHaveText('629卡')
  await commitBtn(sheet(page)).click()
  await expect.poll(async () => (await intakeRows(page)).length).toBe(1)
  expect((await intakeRows(page))[0]).toMatchObject({ food_id: 41, kcal: 629.3, carb: 68.3, mods: ['rice:half'] })
})

test('記一筆：健康餐盒加主菜可複選（雞胸＋蛋），寫入加上去的單份與 mods', async ({ page }) => {
  await openApp(page, {}, MODS_FIX)
  await openDinner(page)
  await search(page, '雞胸')
  const row = await addAndOpen(page, '雞胸餐盒', '健康盒')
  await expect(opts(page).locator('.os-lb')).toContainText(['加主菜 · 可以選好幾個'])
  await expect(pressed(page, '加主菜')).toHaveCount(0)
  await expect(opts(page).locator('.os-grp[aria-label="加主菜"] .os-opt')).toHaveText(['雞胸', '雞腿', '牛肉', '豬肉', '鮭魚', '鯛魚', '蛋'])
  await choice(page, '加主菜', '雞胸').click()
  await choice(page, '加主菜', '蛋').click()
  await expect(choice(page, '加主菜', '雞胸')).toHaveAttribute('aria-pressed', 'true')
  await expect(pressed(page, '加主菜')).toHaveText(['雞胸', '蛋'])
  // 420 ＋ 雞胸 117 ＋ 蛋 79
  await expect(opts(page).locator('.os-kc-v')).toHaveText('616卡')
  await closeOpts(sheet(page))
  await expect(codes(row)).toContainText(['雞胸', '蛋'])
  await expect(row.locator('.mr-kc')).toHaveText('616卡')
  await commitBtn(sheet(page)).click()
  await expect.poll(async () => (await intakeRows(page)).length).toBe(1)
  // 420／45／12／30 ＋ 雞胸 117／23.3／1.9／0.6 ＋ 蛋 79／7.7／5.1／0.9
  expect((await intakeRows(page))[0]).toMatchObject({ food_id: 11, kcal: 616, protein: 76, fat: 19, carb: 31.5, mods: ['main:chicken', 'main:egg'], name: null })
  expect(await writes(page, 'foods', 'PATCH'), '食品庫被動到了').toHaveLength(0)
})

test('記一筆：健康餐盒也有飯量（2026-12-03），半飯照碳水回推扣飯、跟加主菜並存', async ({ page }) => {
  await openApp(page, {}, MODS_FIX)
  await openDinner(page)
  await search(page, '雞胸')
  await addAndOpen(page, '雞胸餐盒', '健康盒')
  await expect(pressed(page, '飯量')).toHaveText('正常飯量')
  await choice(page, '飯量', '半飯').click()
  await expect(pressed(page, '飯量')).toHaveText('半飯')
  // 碳水 30 g ÷ 0.41 ＝ 73.2 g 飯（未到餐盒上限 150 g），半飯扣 36.6 g：420 − 67 ＝ 353
  await expect(opts(page).locator('.os-kc-v')).toHaveText('353卡')
  await choice(page, '加主菜', '蛋').click()
  await expect(opts(page).locator('.os-kc-v')).toHaveText('432卡')
  await closeOpts(sheet(page))
  await commitBtn(sheet(page)).click()
  await expect.poll(async () => (await intakeRows(page)).length).toBe(1)
  const r = (await intakeRows(page))[0]
  expect(r).toMatchObject({ food_id: 11, mods: ['rice:half', 'main:egg'], carb: 15.9 })
  // 420 − 66.95 ＋ 79 ＝ 432.05，取一位小數
  expect(Math.abs((r.kcal as number) - 432.05)).toBeLessThanOrEqual(0.06)
})

test('記一筆：沒有適用微調的食物（蛋白質補充）打開只有份數；「⋯」裡有拿掉', async ({ page }) => {
  await openApp(page, {}, MODS_FIX)
  await openDinner(page)
  await search(page, '乳清')
  const row = await addAndOpen(page, '乳清（1匙）')
  await expect(codes(row)).toHaveText(['1 份'])
  await expect(opts(page).locator('.os-lb')).toHaveText(['份數'])
  await expect(opts(page).locator('.qty-chips')).toHaveCount(1)
  await opts(page).getByRole('button', { name: '更多', exact: true }).click()
  await expect(opts(page).getByRole('button', { name: '拿掉乳清（1匙）' })).toBeVisible()
})

test('今日頁：調過的紀錄品名後接「（半飯）」；就地編輯改回正常飯量，用食品庫現在的數字重算、一次送 mods 與四個值', async ({ page }) => {
  await openApp(page, {}, MODS_FIX)
  const ROW = '.item[data-row="301"]'
  await expect(page.locator(`${ROW} .nm`)).toContainText('排骨便當（滷）（半飯）')
  await page.locator(`${ROW} .item-content`).click()
  const ed = page.locator(`${ROW} .item-editor`)
  await expect(ed).toBeVisible()
  // 就地編輯沒有品名欄（v2.179），「改餐別、營養」裡第一欄是熱量
  await openEditMore(page, ROW)
  await expect(ed.getByLabel('品名')).toHaveCount(0)
  await expect(ed.locator('.ed-detail input').first()).toHaveValue('629.3')
  await ed.locator('.pmods-sum').click()
  await expect(ed.locator('.pmods-calc').first()).toHaveText('用食品庫現在的數字重算')
  await ed.locator('.seg[aria-label^="飯量"] button', { hasText: '正常' }).click()
  await expect.poll(async () => (await writes(page, 'intake', 'PATCH')).length).toBe(1)
  expect((await writes(page, 'intake', 'PATCH'))[0]).toEqual({ mods: [], kcal: 858, protein: 33.8, fat: 25.8, carb: 119.5 })
  await expect(page.locator(`${ROW} .nm`)).not.toContainText('（半飯）')
  expect(await writes(page, 'foods', 'PATCH'), '食品庫被動到了').toHaveLength(0)
})

/* 段 2 乙：食物刪掉後的紀錄（food_id 空，DB 把品名、類別、店家抄進紀錄）與「只記熱量」「半份」寫的紀錄同一種長相。
   今日頁照樣顯示、後綴看紀錄自己的品名與類別；份數照改；查不到食品庫那一筆，所以不出微調、也不重算。 */
test('今日頁：不指食物的紀錄照樣顯示（品名、店家、「（半飯）」），改份數只送 qty、不出微調', async ({ page }) => {
  const GONE = {
    id: 302, meal: 'dinner', qty: 1, kcal: 500, protein: 20, fat: 15, carb: 70,
    name: '舊款便當', vendor: '大華便當專賣', category: '便當', mods: ['rice:half'], food_id: null, foods: null,
  }
  await openApp(page, {}, { ...MODS_FIX, intake: [...MODS_FIX.intake, GONE] } as unknown as typeof FIX)
  const ROW = '.item[data-row="302"]'
  await expect(page.locator(`${ROW} .nm`)).toContainText('舊款便當（半飯）')
  await expect(page.locator(`${ROW} .vendor`)).toHaveText('大華便當專賣')
  await page.locator(`${ROW} .item-content`).click()
  const ed = page.locator(`${ROW} .item-editor`)
  await expect(ed).toBeVisible()
  await expect(ed.locator('.pmods-sum')).toHaveCount(0)
  await pickQty(ed, '2')
  await expect(ed.locator('.qty-chip[aria-pressed="true"]')).toHaveText('2')
  await expect.poll(async () => (await writes(page, 'intake', 'PATCH')).length).toBe(1)
  expect((await writes(page, 'intake', 'PATCH'))[0]).toEqual({ qty: 2 })
  await expect(page.locator(`${ROW} .kc`)).toHaveText('1000')
  await expect(page.locator(`${ROW} .nm`)).toContainText('舊款便當（半飯）')
})
