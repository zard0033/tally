/* 自己加的選項（spec「食品庫地基重做 段 3」3b，樣張 library-v3 B①–④）：記一筆「＋ 加選項」在 sheet 裡換頁加一組、組裡「＋」多一個、
   料格「＋」補一樣進共用的料單；食品庫的卡上「微調」一段看、改、刪；刪了以後舊紀錄照樣寫「（大）」、數字不變、微調收起；
   店類換了套不上的、選項表讀不到的照 3a。規則與數字（倍數、套到哪、同名、12 個代碼）由 customMods.test.ts、portionMods.test.ts 釘；這裡驗畫面接線。
   各條都自己開 app、不共用狀態。 */
import { test, expect, type Page } from '@playwright/test'
import { closeOpts, commitBtn, openApp, openFoodCard, openLibrary, openStore, addFood, optSheet } from './harness'
import { FIX, YDAY } from './fixtures'

test.describe.configure({ mode: 'parallel' })

interface StubWindow {
  __writes: { path: string; table: string; method: string; body: unknown }[]
}

const food = (id: number, name: string, vendor: string | null, kcal: number, protein: number, fat: number, carb: number, category: string) => ({
  id, name, vendor, kcal, protein, fat, carb, category, category_manual: false, verified: false, aliases: [],
})
const FRIES = food(61, '薯條', '麥當勞', 330, 4, 16, 42, '速食')
const KFC_FRIES = food(62, '薯條', '肯德基', 330, 4, 16, 42, '速食')
const THIGH = food(63, '雞腿堡', '麥當勞', 520, 25, 26, 46, '速食')
const LUWEI = food(89, '滷味', null, 0, 0, 0, 0, '小吃')
const SALT = food(90, '鹽水雞', null, 0, 0, 0, 0, '小吃')
const MALA = food(91, '麻辣燙', null, 0, 0, 0, 0, '小吃')
const MINE = [FRIES, KFC_FRIES, THIGH, LUWEI, SALT, MALA]
const STORES = [{ name: '麥當勞', kind: '速食店' }, { name: '肯德基', kind: '速食店' }]

const AT = '2026-12-01T00:00:00Z'
const group = (id: number, p: Record<string, unknown>) => ({ id, name: '組', choose: 'many', base_label: null, scope: 'food', food_id: 61, scope_value: null, deleted_at: null, created_at: AT, ...p })
const opt = (id: number, group_id: number, label: string, p: Record<string, unknown>) => ({
  id, group_id, label, factor: null, kcal: null, protein: null, fat: null, carb: null, verified: false, sort: 0, deleted_at: null, created_at: AT, ...p,
})
/** 麥當勞薯條「只有這一樣」的大小：中（現在的樣子）、大 ×1.4515（479 卡）、小 ×0.7 */
const SIZE = group(1, { name: '大小', choose: 'one', base_label: '中' })
const SIZE_OPTS = [opt(11, 1, '大', { factor: 1.4515 }), opt(12, 1, '小', { factor: 0.7, sort: 1 })]
/** 速食店的東西都有的加料：起司 +50 */
const CHEESE = group(2, { name: '加料', scope: 'store_kind', food_id: null, scope_value: '速食店' })
const CHEESE_OPTS = [opt(21, 2, '起司', { kcal: 50, protein: 3, fat: 4, carb: 1 })]

const fixWith = (over: Record<string, unknown>) => ({ ...FIX, foods: [...FIX.foods, ...MINE], stores: STORES, ...over }) as unknown as typeof FIX

const sheet = (page: Page) => page.locator('[data-screen="log-sheet"]')
const box = (page: Page) => sheet(page).getByLabel('找食物', { exact: true })
/** 選項小 sheet（v2.195）：點貼紙打開；「加選項」收在右上「⋯」裡 */
const optsOf = (page: Page) => optSheet(sheet(page))
const openCur = async (page: Page) => {
  await sheet(page).locator('.meal-row.is-current .mr-head').click()
  await expect(optsOf(page)).toBeVisible()
}
const addModBtn = async (page: Page) => {
  await optsOf(page).getByRole('button', { name: '更多', exact: true }).click()
  return optsOf(page).locator('.os-more').getByRole('button', { name: '加選項', exact: true })
}
/** 一組裡的選項（不含最後那顆「在 X 裡加一個」） */
const grpOpts = (page: Page, group: string) => optsOf(page).locator(`.os-grp[aria-label="${group}"] .os-opt:not(.os-add)`)
const addMod = (page: Page) => page.locator('[data-screen="add-mod"]')
const optRow = (page: Page, i: number) => addMod(page).locator('.am-opt').nth(i)
const writes = async (page: Page, table: string, method: string) =>
  (await page.evaluate(({ t, m }) => (window as unknown as StubWindow).__writes.filter((w) => w.table === t && w.method === m).map((w) => w.body), { t: table, m: method })) as unknown[]
const intakeRows = async (page: Page) => (await writes(page, 'intake', 'POST')).flat() as Record<string, unknown>[]

async function openDinner(page: Page, fix: typeof FIX, opts = {}) {
  await openApp(page, opts, fix)
  await page.click('button.cta')
  await expect(sheet(page)).toBeVisible()
  await sheet(page).getByLabel('換餐別').selectOption('dinner')
}

test('記一筆：薯條選項小 sheet「⋯ → 加選項」加一組大小（中＝330、大打 479 卡、小 ×0.7）、只有這一樣；回來小 sheet 開著有那一組，選大＝479，記下寫 x:<大>', async ({ page }) => {
  await openDinner(page, fixWith({}))
  await box(page).fill('麥當勞 薯條')
  await addFood(sheet(page), '薯條', '麥當勞')
  await openCur(page)
  // 還沒有自己的組：只有份數
  await expect(optsOf(page).locator('.os-lb')).toHaveText(['份數'])
  await (await addModBtn(page)).click()

  await expect(addMod(page)).toBeVisible()
  await expect(sheet(page).locator('.sheet-title')).toHaveText('加選項')
  await expect(sheet(page).locator('.am-sub')).toHaveText('薯條 · 麥當勞 · 現在一份 330 卡')
  await expect(sheet(page).locator('.libp-head .back-btn')).toBeFocused()
  await addMod(page).getByLabel('這一組叫', { exact: true }).fill('大小')
  await expect(addMod(page).locator('.seg[aria-label="怎麼選"] button[aria-pressed="true"]')).toHaveText('選一個')
  await addMod(page).getByLabel('第一格（例：中）', { exact: true }).fill('中')
  await optRow(page, 1).getByLabel('選項 1', { exact: true }).fill('大')
  // 打卡數：換成倍數存，右邊寫算出來的
  await optRow(page, 1).getByRole('button', { name: '現在打倍數，改打卡數' }).click()
  await optRow(page, 1).getByLabel('一份幾卡', { exact: true }).fill('479')
  await expect(optRow(page, 1).locator('.am-res')).toHaveText('＝ 479 卡')
  await addMod(page).getByRole('button', { name: '再加一個' }).click()
  await optRow(page, 2).getByLabel('選項 2', { exact: true }).fill('小')
  await optRow(page, 2).getByLabel('倍數', { exact: true }).fill('0.7')
  await expect(optRow(page, 2).locator('.am-res')).toHaveText('＝ 231 卡')
  await expect(addMod(page).locator('.seg[aria-label="來源"] button[aria-pressed="true"]')).toHaveText('粗估')

  await sheet(page).getByRole('button', { name: '下一步：套到哪' }).click()
  await expect(sheet(page).locator('.sheet-title')).toHaveText('「大小」套到哪')
  await expect(addMod(page).locator('.am-scope b')).toHaveText(['只有這一樣', '店類是速食店的', '類型是速食的'])
  await expect(addMod(page).locator('.am-scope[aria-checked="true"] b')).toHaveText('只有這一樣')
  await expect(addMod(page).locator('.am-scope').nth(1)).toContainText('2 家 3 樣：麥當勞 薯條、肯德基 薯條、麥當勞 雞腿堡')
  await expect(addMod(page).locator('.am-sum')).toContainText('小 231 · 中 330 · 大 479 卡 · 粗估')
  await sheet(page).getByRole('button', { name: '存下來' }).click()

  // 回到記一筆：那一樣的選項小 sheet 開回來，有「大小」一組、寫存好了
  await expect(optsOf(page).locator('.os-nm')).toHaveText('薯條，麥當勞')
  await expect(grpOpts(page, '大小')).toHaveText(['小', '中', '大'])
  await expect(optsOf(page).getByRole('button', { name: '在大小裡加一個' })).toBeVisible()
  await expect(optsOf(page).locator('.mt-saved')).toHaveText('「大小」存好了，只有這一樣')
  const posted = (await writes(page, 'mod_groups', 'POST'))[0]
  expect(posted).toEqual({ name: '大小', choose: 'one', base_label: '中', scope: 'food', food_id: 61, scope_value: null })
  const opts = (await writes(page, 'mod_options', 'POST')).flat() as Record<string, unknown>[]
  expect(opts.map((o) => [o.label, o.factor, o.kcal, o.verified, o.group_id])).toEqual([['大', 1.4515, null, false, 500], ['小', 0.7, null, false, 500]])

  await grpOpts(page, '大小').filter({ hasText: /^大$/ }).click()
  await expect(grpOpts(page, '大小').filter({ hasText: /^大$/ })).toHaveAttribute('aria-pressed', 'true')
  await expect(optsOf(page).locator('.os-kc-v')).toHaveText('479卡')
  await closeOpts(sheet(page))
  await expect(sheet(page).locator('.meal-row.is-current .mr-code').first()).toHaveText('大')
  await commitBtn(sheet(page)).click()
  await expect(sheet(page)).toHaveCount(0)
  const rows = await intakeRows(page)
  expect(rows).toHaveLength(1)
  expect(rows[0]).toMatchObject({ food_id: 61, mods: ['x:501'], kcal: 479 })
})

test('同名的組：已有店類的「加料」，新的只能套「只有這一樣」（蓋過它）；「大小」已經是只有這一樣的，擋下來', async ({ page }) => {
  await openDinner(page, fixWith({ modGroups: [SIZE, CHEESE], modOptions: [...SIZE_OPTS, ...CHEESE_OPTS] }))
  await box(page).fill('麥當勞 薯條')
  await addFood(sheet(page), '薯條', '麥當勞')
  await openCur(page)
  await (await addModBtn(page)).click()
  await addMod(page).getByLabel('這一組叫', { exact: true }).fill('大小')
  await addMod(page).getByLabel('第一格（例：中）', { exact: true }).fill('一般')
  await optRow(page, 1).getByLabel('選項 1', { exact: true }).fill('超大')
  await optRow(page, 1).getByLabel('倍數', { exact: true }).fill('2')
  await sheet(page).getByRole('button', { name: '下一步：套到哪' }).click()
  await expect(sheet(page).locator('.sheet-error')).toHaveText('這一樣已經有「大小」（只有這一樣），換個名字，或到食品庫的卡上改那一組')

  await addMod(page).getByLabel('這一組叫', { exact: true }).fill('加料')
  await sheet(page).getByRole('button', { name: '下一步：套到哪' }).click()
  const scopes = addMod(page).locator('.am-scope')
  await expect(scopes.nth(0)).toBeEnabled()
  await expect(scopes.nth(1)).toBeDisabled()
  await expect(scopes.nth(2)).toBeDisabled()
  await expect(addMod(page).locator('.fc-note', { hasText: '蓋過去' })).toHaveText('這一樣原本的「加料」（店類速食店都有）會被這一組蓋過去')
  await sheet(page).getByRole('button', { name: '存下來' }).click()
  await expect(optsOf(page).locator('.mt-saved')).toHaveText('「加料」存好了，只有這一樣')
  expect(await writes(page, 'mod_groups', 'POST')).toEqual([expect.objectContaining({ name: '加料', scope: 'food', food_id: 61 })])
})

test('組的最後一顆「在 X 裡加一個」在這一組多一個（特大 ×2＝660）；肯德基薯條沒有麥當勞那組大小', async ({ page }) => {
  await openDinner(page, fixWith({ modGroups: [SIZE], modOptions: SIZE_OPTS }))
  await box(page).fill('麥當勞 薯條')
  await addFood(sheet(page), '薯條', '麥當勞')
  await openCur(page)
  await optsOf(page).getByRole('button', { name: '在大小裡加一個' }).click()
  await expect(sheet(page).locator('.sheet-title')).toHaveText('在「大小」加一個')
  await optRow(page, 0).getByLabel('選項 1', { exact: true }).fill('特大')
  await optRow(page, 0).getByLabel('倍數', { exact: true }).fill('2')
  await expect(optRow(page, 0).locator('.am-res')).toHaveText('＝ 660 卡')
  await sheet(page).getByRole('button', { name: '存下來' }).click()
  await expect(grpOpts(page, '大小')).toHaveText(['小', '中', '大', '特大'])
  await expect(optsOf(page).locator('.mt-saved')).toHaveText('「特大」加進「大小」了')
  const opts = (await writes(page, 'mod_options', 'POST')).flat() as Record<string, unknown>[]
  expect(opts).toEqual([expect.objectContaining({ group_id: 1, label: '特大', factor: 2, kcal: null, sort: 2 })])

  await closeOpts(sheet(page))
  await box(page).fill('肯德基 薯條')
  await addFood(sheet(page), '薯條', '肯德基')
  await openCur(page)
  await expect(optsOf(page).locator('.os-nm')).toHaveText('薯條，肯德基')
  await expect(optsOf(page).locator('.os-lb')).toHaveText(['份數'])
  await expect(await addModBtn(page)).toBeEnabled()
})

test('12 個代碼滿了：「⋯」裡的「加選項」、組裡的「在 X 裡加一個」停用', async ({ page }) => {
  const many = group(3, { name: '配菜' })
  const twelve = Array.from({ length: 12 }, (_, i) => opt(31 + i, 3, `菜${i + 1}`, { kcal: 10, sort: i }))
  const mods = twelve.map((o) => `x:${o.id}`)
  await openDinner(page, fixWith({ modGroups: [many], modOptions: twelve, history: [{ eaten_on: YDAY, meal: 'dinner', food_id: 61, qty: 1, mods, kcal: 450, protein: 4, fat: 16, carb: 42 }] }))
  await box(page).fill('麥當勞 薯條')
  await addFood(sheet(page), '薯條', '麥當勞')
  await openCur(page)
  await expect(optsOf(page).locator('.os-kc-v')).toHaveText('450卡')
  await expect(optsOf(page).getByRole('button', { name: '在配菜裡加一個' })).toBeDisabled()
  await expect(await addModBtn(page)).toBeDisabled()
})

test('料格「＋」補一樣進共用的料單：滷味補貢丸 60 卡，鹽水雞、麻辣燙也有；挑了照內建的算（＋一般調味）', async ({ page }) => {
  await openDinner(page, fixWith({}))
  await box(page).fill('滷味')
  // 挑料的底：點了直接打開選項小 sheet 挑料
  await addFood(sheet(page), '滷味')
  await expect(optsOf(page)).toBeVisible()
  await expect(optsOf(page).locator('.pk-lb')).toHaveText(['豆製品', '肉與內臟', '蛋', '蔬菜菇類', '主食', '自己加的'])
  await optsOf(page).getByRole('button', { name: '補一樣料' }).click()
  await expect(sheet(page).locator('.sheet-title')).toHaveText('補一樣料')
  await optRow(page, 0).getByLabel('名字', { exact: true }).fill('貢丸')
  await optRow(page, 0).getByLabel('一份幾卡', { exact: true }).fill('60')
  await optRow(page, 0).getByLabel('蛋白質 g', { exact: true }).fill('4')
  await sheet(page).getByRole('button', { name: '存下來' }).click()

  await expect(optsOf(page).locator('.mt-saved')).toHaveText('「貢丸」補進料單了，滷味、鹽水雞、麻辣燙都有')
  expect(await writes(page, 'mod_groups', 'POST')).toEqual([expect.objectContaining({ scope: 'pick', choose: 'stack' })])
  expect((await writes(page, 'mod_options', 'POST')).flat()).toEqual([expect.objectContaining({ group_id: 500, label: '貢丸', kcal: 60, protein: 4, factor: null, sort: 0 })])
  await optsOf(page).locator('.pk-item[data-pick="u501"] .pk-add').click()
  await expect(optsOf(page).locator('.os-kc-v')).toHaveText('105卡')
  await closeOpts(sheet(page))

  // 鹽水雞、麻辣燙的料格也有貢丸（看完從「⋯」拿掉，這一餐只記滷味）
  for (const name of ['鹽水雞', '麻辣燙']) {
    await box(page).fill(name)
    await addFood(sheet(page), name)
    await expect(optsOf(page).locator('.pk-item[data-pick="u501"] .pk-add b')).toHaveText('貢丸')
    await optsOf(page).getByRole('button', { name: '更多', exact: true }).click()
    await optsOf(page).getByRole('button', { name: `拿掉${name}` }).click()
    await expect(optsOf(page)).toHaveCount(0)
  }
  // 滷味剛挑的照留
  await expect(sheet(page).locator('.meal-rows > li')).toHaveCount(1)
  await expect(sheet(page).locator('.meal-row .mr-kc')).toHaveText('105卡')
  await commitBtn(sheet(page)).click()
  await expect(sheet(page)).toHaveCount(0)
  expect((await intakeRows(page))[0]).toMatchObject({ food_id: 89, mods: ['pick:u501:1', 'oil:normal'], kcal: 105 })
})

test('料單兩台同時建：這一台讀到空、建的時候撞唯一索引（23505）就改用另一台建好的那組，貢丸照樣補進去', async ({ page }) => {
  await openDinner(page, fixWith({}), { pickRace: true })
  await box(page).fill('滷味')
  await addFood(sheet(page), '滷味')
  await optsOf(page).getByRole('button', { name: '補一樣料' }).click()
  await optRow(page, 0).getByLabel('名字', { exact: true }).fill('貢丸')
  await optRow(page, 0).getByLabel('一份幾卡', { exact: true }).fill('60')
  await sheet(page).getByRole('button', { name: '存下來' }).click()
  await expect(optsOf(page).locator('.mt-saved')).toHaveText('「貢丸」補進料單了，滷味、鹽水雞、麻辣燙都有')
  expect((await writes(page, 'mod_options', 'POST')).flat()).toEqual([expect.objectContaining({ group_id: 499, label: '貢丸', kcal: 60 })])
  const lib = await page.evaluate(() => (window as unknown as { __modLib: () => { groups: { scope: string }[] } }).__modLib())
  expect(lib.groups.filter((g) => g.scope === 'pick')).toHaveLength(1)
  await optsOf(page).locator('.pk-item[data-pick="u500"] .pk-add').click()
  await expect(optsOf(page).locator('.os-kc-v')).toHaveText('105卡')
})

test('食品庫卡上「微調」：列出按得到的每一組與套到哪；自己加的點了改（大改 ×1.5）、兩下刪掉', async ({ page }) => {
  await openApp(page, {}, fixWith({ modGroups: [SIZE, CHEESE], modOptions: [...SIZE_OPTS, ...CHEESE_OPTS] }))
  await openLibrary(page)
  await openStore(page, '麥當勞')
  const fc = await openFoodCard(page, '薯條')
  const rows = fc.locator('.fc-mods .fc-mg')
  await expect(rows.locator('.fc-mg-t')).toHaveText(['大小只有這一樣', '加料店類速食店都有'])
  await expect(rows.locator('.fc-mg-o')).toHaveText(['大 +149 · 小 −99', '起司 +50'])
  await expect(fc.getByRole('button', { name: '加一組選項' })).toBeVisible()

  await fc.getByRole('button', { name: '改「大小」' }).click()
  await expect(fc.locator('.sheet-title')).toHaveText('改「大小」')
  await optRow(page, 1).getByLabel('倍數', { exact: true }).fill('1.5')
  await expect(optRow(page, 1).locator('.am-res')).toHaveText('＝ 495 卡')
  await fc.getByRole('button', { name: '存下來' }).click()
  await expect(fc.locator('.mt-saved')).toHaveText('「大小」改好了')
  await expect(rows.locator('.fc-mg-o').first()).toHaveText('大 +165 · 小 −99')
  expect(await writes(page, 'mod_options', 'PATCH')).toEqual([expect.objectContaining({ label: '大', factor: 1.5, kcal: null })])
  expect(await page.evaluate(() => (window as unknown as StubWindow).__writes.filter((w) => w.table === 'mod_options' && w.method === 'PATCH').map((w) => w.path))).toEqual([expect.stringContaining('id=eq.11')])

  await fc.getByRole('button', { name: '改「大小」' }).click()
  await fc.getByRole('button', { name: '刪掉這一組' }).click()
  await fc.getByRole('button', { name: '確定刪掉「大小」' }).click()
  await expect(fc.locator('.mt-saved')).toHaveText('「大小」刪掉了')
  await expect(rows.locator('.fc-mg-t')).toHaveText(['加料店類速食店都有'])
  expect(await writes(page, 'mod_groups', 'PATCH')).toEqual([{ deleted_at: expect.any(String) }])
})

test('今日頁：組刪了以後舊紀錄照樣寫「薯條（大）」、數字不變、微調收起；店類套得上的照常改，換了店類套不上就收起', async ({ page }) => {
  const intake = [
    ...FIX.intake,
    { id: 411, meal: 'dinner', qty: 1, kcal: 479, protein: 5.8, fat: 23.2, carb: 61, name: null, mods: ['x:11'], food_id: 61, foods: { name: '薯條', vendor: '麥當勞', category: '速食' } },
    { id: 412, meal: 'dinner', qty: 1, kcal: 570, protein: 28, fat: 30, carb: 47, name: null, mods: ['x:21'], food_id: 63, foods: { name: '雞腿堡', vendor: '麥當勞', category: '速食' } },
  ]
  await openApp(page, {}, fixWith({ intake, modGroups: [{ ...SIZE, deleted_at: '2026-12-10T00:00:00Z' }, CHEESE], modOptions: [...SIZE_OPTS, ...CHEESE_OPTS] }))
  const fries = page.locator('.item[data-row="411"]')
  await expect(fries.locator('.nm')).toContainText('薯條（大）')
  await expect(fries.locator('.kc')).toHaveText('479')
  await fries.locator('.item-content').click()
  await expect(fries.locator('.item-editor')).toBeVisible()
  await expect(fries.locator('.pmods-sum')).toHaveCount(0)

  const burger = page.locator('.item[data-row="412"]')
  await expect(burger.locator('.nm')).toContainText('雞腿堡（＋起司）')
  await burger.locator('.item-content').click()
  const sum = burger.locator('.pmods-sum')
  await expect(sum).toContainText('＋起司')
  await sum.click()
  await expect(burger.locator('.pmods-chips[aria-label="加料，雞腿堡"] button[aria-pressed="true"]')).toHaveText('起司')
  // 拿掉起司：用食品庫現在的數字重算，一次送 mods 與四個值
  await burger.locator('.pmods-chips[aria-label="加料，雞腿堡"] button', { hasText: '起司' }).click()
  await expect.poll(async () => (await writes(page, 'intake', 'PATCH')).length).toBe(1)
  expect((await writes(page, 'intake', 'PATCH'))[0]).toEqual({ mods: [], kcal: 520, protein: 25, fat: 26, carb: 46 })
  await expect(burger.locator('.nm')).not.toContainText('（＋起司）')
})

test('今日頁：12 個代碼滿了（滷味 11 樣料＋調味），自己加的「起司」停用——不然按了會悄悄砍掉一樣料', async ({ page }) => {
  const picks = ['tofu-skin', 'tofu-pouch', 'tofu-sq', 'frozen-tofu', 'stinky-tofu', 'chicken-breast', 'gizzard', 'chicken-heart', 'cockscomb', 'pork-slice', 'beef-slice'].map((id) => `pick:${id}:1`)
  const intake = [...FIX.intake, { id: 421, meal: 'dinner', qty: 1, kcal: 913, protein: 107.5, fat: 53.7, carb: 8.2, name: null, mods: [...picks, 'oil:normal'], food_id: 89, foods: { name: '滷味', vendor: null, category: '小吃' } }]
  const TOPPING = group(4, { name: '加料', scope: 'category', food_id: null, scope_value: '小吃' })
  await openApp(page, {}, fixWith({ intake, modGroups: [TOPPING], modOptions: [opt(41, 4, '起司', { kcal: 50 })] }))
  const row = page.locator('.item[data-row="421"]')
  await row.locator('.item-content').click()
  await row.locator('.pmods-sum').click()
  await expect(row.locator('.pmods-chips[aria-label="加料，滷味"] button', { hasText: '起司' })).toBeDisabled()
  expect(await writes(page, 'intake', 'PATCH')).toHaveLength(0)
})

test('今日頁：食物刪掉的紀錄（food_id 空）照樣寫「薯條（大）」，數字照留', async ({ page }) => {
  const intake = [...FIX.intake, { id: 431, meal: 'dinner', qty: 1, kcal: 479, protein: 5.8, fat: 23.2, carb: 61, name: '薯條', category: '速食', vendor: '麥當勞', mods: ['x:11'], food_id: null, foods: null }]
  await openApp(page, {}, fixWith({ intake, modGroups: [SIZE], modOptions: SIZE_OPTS }))
  const row = page.locator('.item[data-row="431"]')
  await expect(row.locator('.nm')).toContainText('薯條（大）')
  await expect(row.locator('.kc')).toHaveText('479')
})

test('店類換了、組套不上：舊紀錄的選項照留、名字照寫、微調收起', async ({ page }) => {
  const intake = [...FIX.intake, { id: 412, meal: 'dinner', qty: 1, kcal: 570, protein: 28, fat: 30, carb: 47, name: null, mods: ['x:21'], food_id: 63, foods: { name: '雞腿堡', vendor: '麥當勞', category: '速食' } }]
  await openApp(page, {}, fixWith({ intake, stores: [{ name: '麥當勞', kind: '早餐店' }], modGroups: [CHEESE], modOptions: CHEESE_OPTS }))
  const burger = page.locator('.item[data-row="412"]')
  await expect(burger.locator('.nm')).toContainText('雞腿堡（＋起司）')
  await expect(burger.locator('.kc')).toHaveText('570')
  await burger.locator('.item-content').click()
  await expect(burger.locator('.item-editor')).toBeVisible()
  // 雞腿堡有內建的去皮：收起的是整個微調（不然用內建的一重算就把起司的數字丟了）
  await expect(burger.locator('.pmods-sum')).toHaveCount(0)
})

test('選項表讀不到：記一筆照常（「⋯」裡不出「加選項」、料格沒有「補一樣料」）、記得下；帶自訂選項的紀錄照 3a 收起', async ({ page }) => {
  const intake = [...FIX.intake, { id: 412, meal: 'dinner', qty: 1, kcal: 570, protein: 28, fat: 30, carb: 47, name: null, mods: ['x:21'], food_id: 63, foods: { name: '雞腿堡', vendor: '麥當勞', category: '速食' } }]
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  await openApp(page, { modFail: true }, fixWith({ intake, modGroups: [CHEESE], modOptions: CHEESE_OPTS }))
  const burger = page.locator('.item[data-row="412"]')
  await expect(burger.locator('.kc')).toHaveText('570')
  await burger.locator('.item-content').click()
  await expect(burger.locator('.item-editor')).toBeVisible()
  await expect(burger.locator('.pmods-sum')).toHaveCount(0)

  await page.click('button.cta')
  await expect(sheet(page)).toBeVisible()
  await sheet(page).getByLabel('換餐別').selectOption('dinner')
  await box(page).fill('麥當勞 薯條')
  await addFood(sheet(page), '薯條', '麥當勞')
  await openCur(page)
  await expect(optsOf(page).locator('.os-lb')).toHaveText(['份數'])
  await optsOf(page).getByRole('button', { name: '更多', exact: true }).click()
  await expect(optsOf(page).locator('.os-more .os-more-item')).toHaveText(['拿掉'])
  await closeOpts(sheet(page))
  await box(page).fill('滷味')
  await addFood(sheet(page), '滷味')
  await expect(optsOf(page).locator('.pk-item').first()).toBeVisible()
  await expect(optsOf(page).locator('.pk-new')).toHaveCount(0)
  // 這一餐只記薯條：滷味從「⋯」拿掉
  await optsOf(page).getByRole('button', { name: '更多', exact: true }).click()
  await optsOf(page).getByRole('button', { name: '拿掉滷味' }).click()
  await expect(optsOf(page)).toHaveCount(0)
  await commitBtn(sheet(page)).click()
  await expect(sheet(page)).toHaveCount(0)
  expect((await intakeRows(page))[0]).toMatchObject({ food_id: 61, kcal: 330 })
  expect(errors).toEqual([])
})
