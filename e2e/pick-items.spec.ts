/* 挑料（spec「挑料：滷味、鹽水雞、麻辣燙」，樣張 _design-sample/pick-qty.html 下半段，v2.191）。
   規則與數字（代碼、加總、後綴、上限、倒推、舊紀錄照快照）由 src/lib/portionMods.test.ts、logMeal.test.ts 釘；這裡驗畫面接線：
   記一筆選項小 sheet 的料格與記下停用、照上次帶回料、今日頁就地改份數、舊滷味在常吃與吃什麼照舊數字、加進來直接打開料格、一次最多挑 N 樣；
   review 補的：調味那一排挑了料才出、今日頁料全拿掉回原本的數字、有料沒調味的舊紀錄帶上一般、一鍵加入與整組不直接寫、列上寫「挑料」不寫 0、
   套餐與還沒改成 0 的滷味不受影響。
   「滷味」用資料改好之後的樣子（id 89、0 卡的空的底）。時間釘在 2026-11-25（週三）晚上。各條都自己開 app、不共用狀態。 */
import { test, expect, type Page } from '@playwright/test'
import { addFood, closeOpts, commitBtn, openAppAt, optSheet, pickQty, pickRow } from './harness'
import { FIX } from './fixtures'

test.describe.configure({ mode: 'parallel' })

const DAY = '2026-11-25'

interface StubWindow {
  __writes: { path: string; table: string; method: string; body: unknown }[]
}

const food = (id: number, name: string, vendor: string | null, kcal: number, protein: number, fat: number, carb: number, category: string) => ({
  id, name, vendor, kcal, protein, fat, carb, category, category_manual: false, verified: false, aliases: [],
})
const LUWEI = food(89, '滷味', null, 0, 0, 0, 0, '小吃')
const BOX = food(11, '雞胸餐盒', '減醣廚房', 380, 40, 9, 28, '健康餐盒')
const FOODS = [LUWEI, BOX]
const PICKED = ['pick:tofu-sq:3', 'pick:instant-noodle:1', 'oil:normal']
/* 紀錄：近 60 天的形狀（listRecentIntake 帶單份快照）。沒挑料的舊滷味是以前記的 384 卡 */
const rec = (eaten_on: string, food_id: number, kcal: number, mods: string[] = []) =>
  ({ eaten_on, meal: 'dinner', food_id, qty: 1, mods, name: null, vendor: null, kcal, protein: 20, fat: 15, carb: 40 })
const fixWith = (over: Record<string, unknown>) => ({ ...FIX, foods: FOODS, history: [], ...over }) as unknown as typeof FIX

const sheet = (page: Page) => page.locator('[data-screen="log-sheet"]')
const box = (page: Page) => sheet(page).getByLabel('找食物')
/** 選項小 sheet（v2.195）：挑料的底加進來直接打開；別的點貼紙打開 */
const opts = (page: Page) => optSheet(sheet(page))
const sticker = (page: Page, name: string) => sheet(page).locator('.meal-rows > li').filter({ has: page.locator('.mr-name', { hasText: new RegExp(`^${name}$`) }) })
const openOf = async (page: Page, name: string) => {
  await sticker(page, name).locator('.mr-head').click()
  await expect(opts(page)).toBeVisible()
}
const focusInOpts = (page: Page) => page.evaluate(() => !!document.activeElement?.closest('.opt-sheet'))
const add = (scope: ReturnType<Page['locator']>, id: string) => scope.locator(`.pk-item[data-pick="${id}"] .pk-add`)
const intakeRows = async (page: Page) =>
  (await page.evaluate(() => (window as unknown as StubWindow).__writes.filter((w) => w.table === 'intake' && w.method === 'POST').map((w) => w.body))).flat() as Record<string, unknown>[]
const patches = (page: Page) =>
  page.evaluate(() => (window as unknown as StubWindow).__writes.filter((w) => w.table === 'intake' && w.method === 'PATCH').map((w) => w.body))

async function openDinner(page: Page, fix: typeof FIX) {
  await openAppAt(page, DAY, {}, fix, '19:30:00')
  await page.click('button.cta')
  await expect(sheet(page)).toBeVisible()
  await sheet(page).getByLabel('換餐別').selectOption('dinner')
}

test('記一筆：點 0 卡的滷味＝加進這一餐、選項小 sheet 直接打開到料格（焦點進小 sheet）；沒挑料寫「挑料」、記下停用「還沒挑料」；豆干×3＋王子麵＋一般＝486，「−」拿掉一份', async ({ page }) => {
  await openDinner(page, fixWith({}))
  await box(page).fill('滷味')
  await addFood(sheet(page), '滷味')
  await expect(opts(page).locator('.pk')).toBeVisible()
  expect(await focusInOpts(page)).toBe(true)
  // 調味那一排挑了料才出（沒挑料調味不算）
  await expect(opts(page).locator('.pk-lb')).toHaveText(['豆製品', '肉與內臟', '蛋', '蔬菜菇類', '主食', '自己加的'])
  await expect(opts(page).locator('.pk-item')).toHaveCount(21)
  // 還沒挑料：熱量那格寫「挑料」不寫 0
  await expect(opts(page).locator('.os-kc-v')).toHaveText('挑料')
  await expect(sheet(page).locator('.pick-hint')).toHaveText('還沒挑料')
  await expect(commitBtn(sheet(page))).toBeDisabled()

  // 挑第一樣帶上調味預設一般
  await add(opts(page), 'tofu-sq').click()
  await expect(opts(page).locator('.seg[aria-label="調味"] button[aria-pressed="true"]')).toHaveText('一般')
  for (let i = 0; i < 2; i++) await add(opts(page), 'tofu-sq').click()
  await add(opts(page), 'instant-noodle').click()
  await expect(add(opts(page), 'tofu-sq').locator('b')).toHaveText('豆干 ×3')
  await expect(add(opts(page), 'instant-noodle').locator('b')).toHaveText('王子麵')
  await expect(opts(page).locator('.os-kc-v')).toHaveText('486卡')
  await expect(sheet(page).locator('.pick-hint')).toHaveCount(0)
  await expect(commitBtn(sheet(page))).toHaveText('記下晚餐')

  // 「−」拿掉一份 → 豆干×2＝422
  await opts(page).getByRole('button', { name: '少一份豆干' }).click()
  await expect(opts(page).locator('.os-kc-v')).toHaveText('422卡')
  await add(opts(page), 'tofu-sq').click()
  await expect(opts(page).locator('.os-kc-v')).toHaveText('486卡')
  await closeOpts(sheet(page))
  // 貼紙上那一排寫挑了什麼
  await expect(sticker(page, '滷味').locator('.mr-codes')).toContainText('豆干×3')
  await expect(sticker(page, '滷味').locator('.mr-codes')).toContainText('王子麵')
  await expect(sticker(page, '滷味').locator('.mr-kc')).toHaveText('486卡')

  await commitBtn(sheet(page)).click()
  await expect(sheet(page)).toHaveCount(0)
  expect(await intakeRows(page)).toEqual([
    expect.objectContaining({ food_id: 89, meal: 'dinner', qty: 1, kcal: 486, protein: 25.2, fat: 26.5, carb: 36.8, mods: PICKED, name: null }),
  ])
})

test('一次最多挑 11 樣（12 個代碼扣調味）：挑滿了還沒挑的停用、寫「一次最多挑 11 樣」；已挑的照樣能加份數', async ({ page }) => {
  await openDinner(page, fixWith({}))
  await box(page).fill('滷味')
  await addFood(sheet(page), '滷味')
  await expect(opts(page).locator('.pk')).toBeVisible()
  const ids = await opts(page).locator('.pk-item').evaluateAll((els) => els.map((e) => (e as HTMLElement).dataset.pick!))
  for (const id of ids.slice(0, 11)) await add(opts(page), id).click()
  await expect(opts(page).locator('.pk-note')).toHaveText('一次最多挑 11 樣')
  await expect(add(opts(page), ids[11])).toBeDisabled()
  await expect(add(opts(page), ids[0])).toBeEnabled()
  await add(opts(page), ids[0]).click()
  await expect(opts(page).locator(`.pk-item[data-pick="${ids[0]}"] b`)).toContainText('×2')
})

test('照上次：上次挑的料一起帶上（豆干×3・王子麵、486），選項小 sheet 不自己打開；記下寫同一組代碼', async ({ page }) => {
  await openDinner(page, fixWith({ history: [rec('2026-11-24', 89, 486, PICKED)] }))
  await box(page).fill('滷味')
  await addFood(sheet(page), '滷味')
  await expect(sticker(page, '滷味').locator('.mr-codes')).toContainText('豆干×3')
  await expect(sticker(page, '滷味').locator('.mr-kc')).toHaveText('486卡')
  await expect(opts(page)).toHaveCount(0)
  await openOf(page, '滷味')
  await expect(add(opts(page), 'tofu-sq').locator('b')).toHaveText('豆干 ×3')
  await closeOpts(sheet(page))
  await commitBtn(sheet(page)).click()
  await expect(sheet(page)).toHaveCount(0)
  expect((await intakeRows(page))[0]).toMatchObject({ food_id: 89, kcal: 486, mods: PICKED })
})

/* 晚餐只有單樣的日子（沒有照上次整組）：雞胸餐盒 3 天（常吃第一名）、沒挑料的舊滷味 2 天 */
const OLD_HISTORY = [
  rec('2026-11-24', 11, 380),
  rec('2026-11-23', 89, 384),
  rec('2026-11-20', 11, 380),
  rec('2026-11-19', 89, 384),
  rec('2026-11-18', 11, 380),
]

test('沒挑料的舊滷味：常吃那一列照當時存的 384；點了加進來就從 0 挑起、料格打開', async ({ page }) => {
  await openDinner(page, fixWith({ history: OLD_HISTORY }))
  // 不預選（v2.195）：這一餐還是空的
  await expect(sheet(page).locator('.meal-rows > li')).toHaveCount(0)
  await expect(pickRow(sheet(page), '滷味').locator('.fr-kc')).toHaveText('384')
  await pickRow(sheet(page), '滷味').click()
  await expect(sticker(page, '滷味')).toHaveCount(1)
  await expect(opts(page).locator('.os-kc-v')).toHaveText('挑料')
  await expect(opts(page).locator('.pk')).toBeVisible()
  await expect(commitBtn(sheet(page))).toBeDisabled()
})

test('沒挑料的舊滷味：吃什麼照當時存的 384；選了加進來那一列直接打開料格、要挑了才能記下', async ({ page }) => {
  await openAppAt(page, DAY, {}, fixWith({ history: OLD_HISTORY }), '19:30:00')
  await page.locator('.bottom-bar .dm-ask').click()
  await expect(sheet(page).locator('.sheet-title')).toHaveText('吃什麼')
  await sheet(page).locator('.dm-tile').filter({ has: page.locator('b', { hasText: /^小吃$/ }) }).click()
  const row = sheet(page).locator('.dm-row').filter({ hasText: '滷味' })
  await expect(row.locator('.dm-kc')).toHaveText('384卡')
  await row.click()

  const added = sticker(page, '滷味')
  await expect(added.locator('.mr-head')).toHaveAttribute('aria-expanded', 'true')
  await expect(opts(page).locator('.pk')).toBeVisible()
  // 還沒挑料：熱量那格寫「挑料」不寫 0
  await expect(added.locator('.mr-kc')).toHaveText('挑料')
  await expect(added.locator('.mr-head')).toHaveAttribute('aria-label', /，挑料(，蛋白質 \d+ 克)?，改選項$/)
  await expect(sheet(page).locator('.pick-hint')).toHaveText('還沒挑料')
  await expect(commitBtn(sheet(page))).toBeDisabled()
  await add(opts(page), 'tofu-sq').click()
  // 一份豆干 64＋一般 45
  await expect(added.locator('.mr-kc')).toHaveText('109卡')
  await expect(commitBtn(sheet(page))).toBeEnabled()
})

test('今日頁：挑過料的紀錄品名後接「（豆干×3・王子麵）」；就地編輯「−」改成豆干×2＝422，一次送 mods 與四個值；沒挑料的舊滷味只改份數＝384×份數', async ({ page }) => {
  const intake = [
    { id: 301, meal: 'dinner', qty: 1, kcal: 486, protein: 25.2, fat: 26.5, carb: 36.8, name: null, mods: PICKED, food_id: 89, foods: { name: '滷味', vendor: null, category: '小吃' } },
    { id: 302, meal: 'lunch', qty: 1, kcal: 384, protein: 20, fat: 15, carb: 40, name: null, mods: [], food_id: 89, foods: { name: '滷味', vendor: null, category: '小吃' } },
  ]
  await openAppAt(page, DAY, {}, fixWith({ intake }), '19:30:00')
  const ROW = '.item[data-row="301"]'
  await expect(page.locator(`${ROW} .nm`)).toContainText('滷味（豆干×3・王子麵）')
  await page.locator(`${ROW} .item-content`).click()
  const ed = page.locator(`${ROW} .item-editor`)
  await ed.locator('.pmods-sum').click()
  await expect(ed.locator('.pk-item')).toHaveCount(21)
  await expect(ed.locator('.pmods-calc').last()).toHaveText('0 ＋ 豆干×3 192 ＋ 王子麵 249 ＋ 調味一般 45 ＝ 486 卡')
  await ed.getByRole('button', { name: '少一份豆干' }).click()
  await expect.poll(async () => (await patches(page)).length).toBe(1)
  expect((await patches(page))[0]).toEqual({ mods: ['pick:tofu-sq:2', 'pick:instant-noodle:1', 'oil:normal'], kcal: 422, protein: 18.2, fat: 23.1, carb: 35.4 })
  await expect(page.locator(`${ROW} .nm`)).toContainText('滷味（豆干×2・王子麵）')
  await expect(page.locator(`${ROW} .kc`)).toHaveText('422')

  const OLD = '.item[data-row="302"]'
  await expect(page.locator(`${OLD} .nm`)).toHaveText('滷味')
  await page.locator(`${OLD} .item-content`).click()
  const old = page.locator(`${OLD} .item-editor`)
  await pickQty(old, '2')
  await expect.poll(async () => (await patches(page)).length).toBe(2)
  expect((await patches(page))[1]).toEqual({ qty: 2 })
  await expect(page.locator(`${OLD} .kc`)).toHaveText('768')
})

const LUWEI_ROW = { name: '滷味', vendor: null, category: '小吃' }

test('今日頁：沒挑料的舊滷味（384）打開料格沒有調味那一排；挑一樣豆干＝109，再「−」拿掉回到原本的 384（不寫成 0 卡）', async ({ page }) => {
  const intake = [{ id: 302, meal: 'lunch', qty: 1, kcal: 384, protein: 20, fat: 15, carb: 40, name: null, mods: [], food_id: 89, foods: LUWEI_ROW }]
  await openAppAt(page, DAY, {}, fixWith({ intake }), '19:30:00')
  const ROW = '.item[data-row="302"]'
  await page.locator(`${ROW} .item-content`).click()
  const ed = page.locator(`${ROW} .item-editor`)
  await ed.locator('.pmods-sum').click()
  await expect(ed.locator('.pk-item')).toHaveCount(21)
  await expect(ed.locator('.seg[aria-label="調味"]')).toHaveCount(0)
  await add(ed, 'tofu-sq').click()
  await expect.poll(async () => (await patches(page)).length).toBe(1)
  expect((await patches(page))[0]).toEqual({ mods: ['pick:tofu-sq:1', 'oil:normal'], kcal: 109, protein: 7, fat: 8.4, carb: 1.4 })
  await expect(ed.locator('.seg[aria-label="調味"] button[aria-pressed="true"]')).toHaveText('一般')
  await ed.getByRole('button', { name: '少一份豆干' }).click()
  await expect.poll(async () => (await patches(page)).length).toBe(2)
  expect((await patches(page))[1]).toEqual({ mods: [], kcal: 384, protein: 20, fat: 15, carb: 40 })
  await expect(ed.locator('.seg[aria-label="調味"]')).toHaveCount(0)
  await expect(page.locator(`${ROW} .kc`)).toHaveText('384')
})

test('底還不是 0 時記的有料紀錄（沒有調味代碼）：照上次帶上預設一般，貼紙上 109＝豆干 64＋一般 45、調味按著一般；記下寫同一組', async ({ page }) => {
  await openDinner(page, fixWith({ history: [rec('2026-11-24', 89, 448, ['pick:tofu-sq:1'])] }))
  await box(page).fill('滷味')
  await addFood(sheet(page), '滷味')
  await expect(sticker(page, '滷味').locator('.mr-kc')).toHaveText('109卡')
  await openOf(page, '滷味')
  await expect(opts(page).locator('.seg[aria-label="調味"] button[aria-pressed="true"]')).toHaveText('一般')
  await closeOpts(sheet(page))
  await commitBtn(sheet(page)).click()
  await expect(sheet(page)).toHaveCount(0)
  expect((await intakeRows(page))[0]).toMatchObject({ food_id: 89, kcal: 109, mods: ['pick:tofu-sq:1', 'oil:normal'] })
})

test('今日頁一鍵加入的那一組有沒挑料的舊滷味：不直接寫，開記一筆、整組放進這一餐、滷味的選項小 sheet 打開到料格，要挑了才能記下', async ({ page }) => {
  const src = (id: number, food_id: number, name: string, kcal: number) =>
    ({ id, eaten_on: '2026-11-24', meal: 'dinner', food_id, qty: 1, kcal, protein: 20, fat: 15, carb: 40, name: null, mods: [], created_at: '2026-11-24T11:00:00.000Z', foods: { name, vendor: null, category: '小吃' } })
  await openAppAt(page, DAY, {}, fixWith({ intake: [], intakeYday: [], repeatWindow: [src(501, 89, '滷味', 384), src(502, 11, '雞胸餐盒', 380)] }), '19:30:00')
  const sg = page.locator('.timeline .node').filter({ hasText: '晚餐' }).locator('.sg')
  // 顯示照舊（舊快照 384＋380）
  await expect(sg.locator('.sg-kc')).toHaveText('764')
  await sg.locator('.sg-add').click()
  await expect(sheet(page)).toBeVisible()
  const rows = sheet(page).locator('.meal-rows > li')
  await expect(rows).toHaveCount(2)
  const lu = rows.filter({ hasText: '滷味' })
  await expect(lu.locator('.mr-head')).toHaveAttribute('aria-expanded', 'true')
  await expect(opts(page).locator('.os-nm')).toHaveText('滷味')
  await expect(opts(page).locator('.pk')).toBeVisible()
  // 開記一筆時小 sheet 就開著：焦點要在小 sheet 裡（不是被記一筆的起始焦點搶走），Esc 只收小 sheet、記一筆還在
  await expect.poll(() => focusInOpts(page)).toBe(true)
  await page.keyboard.press('Escape')
  await expect(opts(page)).toHaveCount(0)
  await expect(sheet(page)).toBeVisible()
  await expect(lu.locator('.mr-head')).toBeFocused()
  await expect(sheet(page).locator('.pick-hint')).toHaveText('還沒挑料')
  await expect(commitBtn(sheet(page))).toBeDisabled()
  expect(await intakeRows(page)).toEqual([])
  await lu.locator('.mr-head').click()
  await add(opts(page), 'tofu-sq').click()
  await expect(commitBtn(sheet(page))).toBeEnabled()
  await closeOpts(sheet(page))
  await commitBtn(sheet(page)).click()
  await expect(sheet(page)).toHaveCount(0)
  expect(await intakeRows(page)).toEqual([
    expect.objectContaining({ food_id: 89, kcal: 109, mods: ['pick:tofu-sq:1', 'oil:normal'] }),
    expect.objectContaining({ food_id: 11, kcal: 380 }),
  ])
})

test('照上次整組裡有沒挑料的舊滷味：點了整組放進這一餐、滷味的選項小 sheet 打開到料格、焦點進小 sheet', async ({ page }) => {
  await openDinner(page, fixWith({ history: [rec('2026-11-24', 89, 384), rec('2026-11-24', 11, 380)] }))
  const combo = sheet(page).locator('.pick-row[data-key^="combo:"]')
  await expect(combo).toHaveCount(1)
  await expect(combo).toContainText('滷味')
  await expect(sheet(page).locator('.meal-rows > li')).toHaveCount(0)
  await combo.click()
  const rows = sheet(page).locator('.meal-rows > li')
  await expect(rows).toHaveCount(2)
  const lu = rows.filter({ hasText: '滷味' })
  await expect(lu.locator('.mr-head')).toHaveAttribute('aria-expanded', 'true')
  await expect(opts(page).locator('.os-nm')).toHaveText('滷味')
  await expect(opts(page).locator('.pk')).toBeVisible()
  await expect.poll(() => focusInOpts(page)).toBe(true)
  await expect(sheet(page).locator('.pick-hint')).toHaveText('還沒挑料')
  await add(opts(page), 'tofu-sq').click()
  await expect(commitBtn(sheet(page))).toBeEnabled()
})

test('列上不寫 0 卡：記一筆搜尋的列、食品庫頁，空的底寫「挑料」', async ({ page }) => {
  await openDinner(page, fixWith({ foods: [LUWEI, BOX, food(12, '滷肉飯', null, 500, 15, 20, 60, '便當')] }))
  await box(page).fill('滷')
  await expect(pickRow(sheet(page), '滷肉飯')).toHaveCount(1)
  await expect(pickRow(sheet(page), '滷味').locator('.fr-kc')).toHaveText('挑料')
  await expect(pickRow(sheet(page), '滷味')).toHaveAttribute('aria-label', /^滷味，挑料$/)
  await box(page).fill('')
  await sheet(page).locator('.log-tool', { hasText: '食品庫' }).click()
  const libRow = sheet(page).locator('.find-row[data-key="lib:89"]')
  await expect(libRow.locator('.fr-kc')).toHaveText('挑料')
  await expect(sheet(page).locator('.find-row[data-key="lib:11"] .fr-kc')).toHaveText('380')
})

test('吃什麼搜尋「食品庫裡其他的」：空的底寫「挑料」、不寫剩幾卡與蛋白', async ({ page }) => {
  await openAppAt(page, DAY, {}, fixWith({}), '19:30:00')
  await page.locator('.bottom-bar .dm-ask').click()
  await sheet(page).getByRole('textbox', { name: '找想吃的' }).fill('滷味')
  const other = sheet(page).getByRole('region', { name: '食品庫裡其他的' }).locator('.dm-row')
  await expect(other).toHaveCount(1)
  await expect(other.locator('.dm-kc')).toHaveText('挑料')
  await expect(other.locator('.dm-ln')).toHaveCount(0)
})

test('套餐（鹽水雞（雞胸套餐）360）：選項小 sheet 不自己打開、記下照常；沒有調味那一排；加一份綠花椰＝402、記下寫 [pick:broccoli:1]', async ({ page }) => {
  const SET = food(90, '鹽水雞（雞胸套餐）', null, 360, 35, 10, 20, '小吃')
  await openDinner(page, fixWith({ foods: [LUWEI, BOX, SET] }))
  await box(page).fill('鹽水雞')
  await addFood(sheet(page), '鹽水雞（雞胸套餐）')
  await expect(opts(page)).toHaveCount(0)
  await expect(commitBtn(sheet(page))).toBeEnabled()
  await openOf(page, '鹽水雞（雞胸套餐）')
  await expect(opts(page).locator('.pk')).toBeVisible()
  await add(opts(page), 'broccoli').click()
  await expect(opts(page).locator('.os-kc-v')).toHaveText('402卡')
  await expect(opts(page).locator('.seg[aria-label="調味"]')).toHaveCount(0)
  await closeOpts(sheet(page))
  await commitBtn(sheet(page)).click()
  await expect(sheet(page)).toHaveCount(0)
  expect((await intakeRows(page))[0]).toMatchObject({ food_id: 90, kcal: 402, mods: ['pick:broccoli:1'] })
})

test('滷味還是 384（資料還沒改）：記下照常能按、選項小 sheet 不自己打開；挑的料加在 384 上、沒有調味', async ({ page }) => {
  await openDinner(page, fixWith({ foods: [food(89, '滷味', null, 384, 20, 15, 40, '小吃'), BOX] }))
  await box(page).fill('滷味')
  await addFood(sheet(page), '滷味')
  await expect(sticker(page, '滷味').locator('.mr-kc')).toHaveText('384卡')
  await expect(opts(page)).toHaveCount(0)
  await expect(sheet(page).locator('.pick-hint')).toHaveCount(0)
  await expect(commitBtn(sheet(page))).toBeEnabled()
  await openOf(page, '滷味')
  await add(opts(page), 'tofu-sq').click()
  await expect(opts(page).locator('.os-kc-v')).toHaveText('448卡')
  await expect(opts(page).locator('.seg[aria-label="調味"]')).toHaveCount(0)
  await closeOpts(sheet(page))
  await commitBtn(sheet(page)).click()
  await expect(sheet(page)).toHaveCount(0)
  expect((await intakeRows(page))[0]).toMatchObject({ food_id: 89, kcal: 448, mods: ['pick:tofu-sq:1'] })
})

test('AI 估的相近提示是空的底：寫「食品庫有「滷味」，要挑料」不寫 0 卡；改用之後那一樣的選項小 sheet 打開到料格', async ({ page }) => {
  await openDinner(page, fixWith({}))
  // 講了半份：品名對到食品庫也不自動換，降成相近提示（estimate.resolveAfterAi）
  await page.evaluate(() => {
    ;(window as unknown as { __estimate: unknown }).__estimate = { mode: 'ok', body: { items: [{ name: '滷味', kcal: 200, kcal_low: 150, kcal_high: 250, protein_g: 10, fat_g: 8, carb_g: 20, assumption: null }] } }
  })
  await box(page).fill('滷味半份')
  await sheet(page).locator('.ai-card-btn').click()
  const row = sheet(page).locator('.meal-rows > li').first()
  await expect(row.locator('.mr-near p')).toHaveText('食品庫有「滷味」，要挑料')
  await row.getByRole('button', { name: '改用食品庫的滷味' }).click()
  await expect(opts(page).locator('.os-nm')).toHaveText('滷味')
  await expect(opts(page).locator('.pk')).toBeVisible()
  await expect(sheet(page).locator('.pick-hint')).toHaveText('還沒挑料')
})

test('食品庫管理的列：空的底寫「挑料」不寫 0 卡；別的照寫熱量', async ({ page }) => {
  await openAppAt(page, DAY, {}, fixWith({}), '19:30:00')
  await page.locator('.tab[aria-label="設定"]').click()
  await page.locator('.entry-row', { hasText: '食品庫管理' }).click()
  const row = (name: string) => page.locator('[data-screen="food-library"] .lib-row').filter({ has: page.locator('.nm', { hasText: name }) })
  // 段 3a：首頁是店家目錄，要看到列先搜
  const search = page.locator('[aria-label="搜尋食品庫"]')
  await search.fill('滷味')
  await expect(row('滷味').locator('.lib-kcal')).toHaveText('挑料')
  await search.fill('雞胸餐盒')
  await expect(row('雞胸餐盒').locator('.lib-kcal')).toHaveText('380 卡')
})

test('今日頁：點開時就有料的那一筆（豆干＋一般＝109），最後一份料的「−」停用、寫「至少留一樣」，不送 PATCH', async ({ page }) => {
  const intake = [{ id: 303, meal: 'dinner', qty: 1, kcal: 109, protein: 7, fat: 8.4, carb: 1.4, name: null, mods: ['pick:tofu-sq:1', 'oil:normal'], food_id: 89, foods: LUWEI_ROW }]
  await openAppAt(page, DAY, {}, fixWith({ intake }), '19:30:00')
  const ROW = '.item[data-row="303"]'
  await page.locator(`${ROW} .item-content`).click()
  const ed = page.locator(`${ROW} .item-editor`)
  await ed.locator('.pmods-sum').click()
  await expect(ed.getByRole('button', { name: '少一份豆干' })).toBeDisabled()
  await expect(ed.locator('.pk-note')).toHaveText('至少留一樣；不要了就刪掉這筆')
  // 換一樣：先加新的，舊的就拿得掉
  await add(ed, 'enoki').click()
  await expect.poll(async () => (await patches(page)).length).toBe(1)
  await expect(ed.getByRole('button', { name: '少一份豆干' })).toBeEnabled()
  await expect(ed.locator('.pk-note')).toHaveCount(0)
  await ed.getByRole('button', { name: '少一份豆干' }).click()
  await expect.poll(async () => (await patches(page)).length).toBe(2)
  expect((await patches(page))[1]).toEqual({ mods: ['pick:enoki:1', 'oil:normal'], kcal: 60, protein: 1, fat: 5.1, carb: 2.9 })
  await expect(ed.getByRole('button', { name: '少一份金針菇' })).toBeDisabled()
})

test('今日頁：沒挑料的舊滷味手改熱量成 400，再挑一樣又拿掉 → 回到手改的 400（不是 384、不是 0）', async ({ page }) => {
  const intake = [{ id: 302, meal: 'lunch', qty: 1, kcal: 384, protein: 20, fat: 15, carb: 40, name: null, mods: [], food_id: 89, foods: LUWEI_ROW }]
  await openAppAt(page, DAY, {}, fixWith({ intake }), '19:30:00')
  const ROW = '.item[data-row="302"]'
  await page.locator(`${ROW} .item-content`).click()
  const ed = page.locator(`${ROW} .item-editor`)
  await ed.locator('.ed-more').click()
  const kcal = ed.getByLabel('熱量（卡）')
  await kcal.fill('400')
  await kcal.blur()
  await expect.poll(async () => (await patches(page)).length).toBe(1)
  expect((await patches(page))[0]).toEqual({ kcal: 400 })
  await ed.locator('.pmods-sum').click()
  await add(ed, 'tofu-sq').click()
  await expect.poll(async () => (await patches(page)).length).toBe(2)
  await ed.getByRole('button', { name: '少一份豆干' }).click()
  await expect.poll(async () => (await patches(page)).length).toBe(3)
  expect((await patches(page))[2]).toEqual({ mods: [], kcal: 400, protein: 20, fat: 15, carb: 40 })
})

test('今日頁：12 樣料、沒有調味的舊紀錄（底還是 384 時挑滿的）：上限那一行寫實際的「一次最多挑 12 樣」，不寫 11', async ({ page }) => {
  const ids = ['tofu-skin', 'tofu-pouch', 'tofu-sq', 'frozen-tofu', 'stinky-tofu', 'chicken-breast', 'gizzard', 'chicken-heart', 'cockscomb', 'pork-slice', 'beef-slice', 'duck-blood']
  const intake = [{ id: 304, meal: 'dinner', qty: 1, kcal: 1300, protein: 90, fat: 60, carb: 10, name: null, mods: ids.map((id) => `pick:${id}:1`), food_id: 89, foods: LUWEI_ROW }]
  await openAppAt(page, DAY, {}, fixWith({ intake }), '19:30:00')
  const ROW = '.item[data-row="304"]'
  await page.locator(`${ROW} .item-content`).click()
  const ed = page.locator(`${ROW} .item-editor`)
  await ed.locator('.pmods-sum').click()
  await expect(ed.locator('.pk-note')).toHaveText('一次最多挑 12 樣')
  await expect(add(ed, 'braised-egg')).toBeDisabled()
})
