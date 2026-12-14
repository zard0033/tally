/* 記一筆「先選好一個」（spec「記一筆：先選好一個」，樣張 log-find-v3 A）：頂端卡預選、點列換上卡、再加一樣、已加不能點、整組、常吃組合、還有 N 筆、卡上微調。
   時間釘在 2026-11-25（週三）晚上：照上次晚餐找 11/24（週二）那一組。寫入看 __writes。各條都自己開 app、不共用狀態。 */
import { test, expect, type Page } from '@playwright/test'
import { addFood, cardName, commitBtn, openAppAt, pickFood, pickRow, resultNames, pickQty } from './harness'
import { FIX } from './fixtures'

test.describe.configure({ mode: 'parallel' })

const DAY = '2026-11-25'

interface StubWindow {
  __writes: { path: string; table: string; method: string; body: unknown }[]
}

const food = (id: number, name: string, vendor: string | null, kcal: number, protein: number, category: string) => ({
  id, name, vendor, kcal, protein, fat: 2, carb: 20, category, category_manual: false, aliases: [],
})
const FOODS = [
  food(11, '雞胸餐盒', '減醣廚房', 380, 40, '健康餐盒'),
  food(15, '無糖豆漿', '全家', 90, 8, '飲料'),
  food(17, '香蕉', null, 105, 1, '點心'),
  food(21, '冬瓜檸檬', '清心', 170, 0, '飲料'),
  food(22, '冬瓜茶', null, 130, 0, '飲料'),
  food(24, '炸排骨便當', null, 820, 30, '便當'),
  food(25, '茶葉蛋', null, 70, 7, '配菜'),
  food(18, '拿鐵', '全家', 150, 8, '飲料'),
  food(26, '厚乳拿鐵', '7-11', 180, 8, '飲料'),
  food(30, '無糖拿鐵', '可不可', 120, 6, '飲料'),
  food(31, '燕麥拿鐵', '路易莎', 200, 5, '飲料'),
]
const rec = (eaten_on: string, meal: string, food_id: number) => ({ eaten_on, meal, food_id, qty: 1, mods: [], name: null, vendor: null })
/* 晚餐：11/24（週二）雞胸餐盒＋無糖豆漿＝照上次整組；雞胸餐盒＋香蕉吃過兩次＝晚餐常吃組合（跟上次不同的組） */
const HISTORY = [
  rec('2026-11-24', 'dinner', 15),
  rec('2026-11-24', 'dinner', 11),
  rec('2026-11-20', 'dinner', 17),
  rec('2026-11-20', 'dinner', 11),
  rec('2026-11-19', 'dinner', 24),
  rec('2026-11-18', 'dinner', 17),
  rec('2026-11-18', 'dinner', 11),
]
const FIXTURE = { ...FIX, foods: FOODS, history: HISTORY } as unknown as typeof FIX
/* 上一個平日晚餐只有一樣（不算整組）、也沒有吃過兩次的兩樣組合 */
const NO_COMBO = {
  ...FIX,
  foods: FOODS,
  history: [rec('2026-11-24', 'dinner', 11), rec('2026-11-20', 'dinner', 11), rec('2026-11-19', 'dinner', 17)],
} as unknown as typeof FIX

/* 上一個平日晚餐只有雞胸餐盒一樣（不算整組）→ 預選常吃第一名雞胸餐盒；它週六午餐跟無糖豆漿一起吃過 → 卡上是它時出搭配卡 */
const PAIR_FIX = {
  ...FIX,
  foods: FOODS,
  history: [rec('2026-11-24', 'dinner', 11), rec('2026-11-21', 'lunch', 15), rec('2026-11-21', 'lunch', 11), rec('2026-11-20', 'dinner', 11)],
} as unknown as typeof FIX
/* 同名兩家（雞胸餐盒：減醣廚房、健康盒）＋不同名的兩樣 */
const SAME_NAME_FIX = {
  ...FIXTURE,
  foods: [...FOODS, food(12, '雞胸餐盒', '健康盒', 420, 45, '健康餐盒'), food(40, '雞胸沙拉', null, 250, 25, '健康餐盒'), food(41, '雞胸肉', null, 165, 31, '配菜')],
} as unknown as typeof FIX

const sheet = (page: Page) => page.locator('[data-screen="log-sheet"]')
const box = (page: Page) => sheet(page).getByLabel('找食物')
const card = (page: Page) => sheet(page).locator('.pick-card')
const meal = (page: Page) => sheet(page).locator('.meal-rows > li')
const moreBtn = (page: Page) => sheet(page).locator('.pick-more-btn')
const intakeRows = async (page: Page) =>
  (await page.evaluate(() => (window as unknown as StubWindow).__writes.filter((w) => w.table === 'intake' && w.method === 'POST').map((w) => w.body))).flat() as Record<string, unknown>[]

async function open(page: Page, fix: typeof FIX = FIXTURE) {
  await openAppAt(page, DAY, {}, fix, '19:30:00')
  await page.click('button.cta')
  await expect(sheet(page)).toBeVisible()
  await sheet(page).locator('.chip', { hasText: '晚餐' }).click()
}

test('框空著、這一餐還沒東西：頂端卡預選照上次晚餐整組，記下直接寫整組', async ({ page }) => {
  await open(page)
  await expect(card(page).locator('.pc-why')).toHaveText('照上次晚餐 · 週二 11/24')
  await expect(cardName(sheet(page), '雞胸餐盒、無糖豆漿')).toHaveCount(1)
  await expect(card(page).locator('.pc-kc b')).toHaveText('470')
  // 整組在卡上就不另列一列
  await expect(sheet(page).locator('.find-row[data-key="combo:last"]')).toHaveCount(0)
  await expect(moreBtn(page)).toHaveText('再加一樣')
  await expect(commitBtn(sheet(page))).toHaveText('記下晚餐 · 470')
  await commitBtn(sheet(page)).click()
  await expect(sheet(page)).toHaveCount(0)
  expect((await intakeRows(page)).map((r) => [r.food_id, r.meal])).toEqual([[11, 'dinner'], [15, 'dinner']])
})

test('沒有照上次整組：預選晚餐常吃第一名（晚餐最常吃 · 上次 N 天前）；沒有常吃組合那一列', async ({ page }) => {
  await open(page, NO_COMBO)
  await expect(cardName(sheet(page), '雞胸餐盒')).toHaveCount(1)
  await expect(card(page).locator('.pc-why')).toHaveText('晚餐最常吃 · 上次 1 天前')
  await expect(sheet(page).locator('.find-row[data-key^="combo:"]')).toHaveCount(0)
  // 卡上那樣不在清單裡
  await expect(pickRow(sheet(page), '雞胸餐盒')).toHaveCount(0)
  await expect(pickRow(sheet(page), '香蕉')).toHaveCount(1)
})

test('框有字：預選第一個結果（最可能），記下寫卡上那一樣', async ({ page }) => {
  await open(page)
  await box(page).fill('茶葉蛋')
  await expect(cardName(sheet(page), '茶葉蛋')).toHaveCount(1)
  await expect(card(page).locator('.pc-why b')).toHaveText('最可能')
  await expect(commitBtn(sheet(page))).toHaveText('記下晚餐 · 70')
  await commitBtn(sheet(page)).click()
  await expect(sheet(page)).toHaveCount(0)
  expect((await intakeRows(page)).map((r) => r.food_id)).toEqual([25])
})

test('點一列換上頂端卡（你選的）、原本卡上那樣回到清單；焦點接到卡上', async ({ page }) => {
  await open(page)
  await box(page).fill('冬瓜')
  await expect(resultNames(sheet(page))).toHaveCount(2)
  const [first, second] = await resultNames(sheet(page)).allTextContents()
  await expect(cardName(sheet(page), first)).toHaveCount(1)
  await expect(pickRow(sheet(page), first)).toHaveCount(0)
  await pickRow(sheet(page), second).click()
  await expect(cardName(sheet(page), second)).toHaveCount(1)
  await expect(card(page).locator('.pc-why b')).toHaveText('你選的')
  await expect(card(page)).toBeFocused()
  // 換下來的回到清單、能點；換上去的不在清單
  await expect(pickRow(sheet(page), first)).toBeEnabled()
  await expect(pickRow(sheet(page), second)).toHaveCount(0)
  // 列不是開關
  await expect(pickRow(sheet(page), first)).not.toHaveAttribute('aria-pressed')
})

test('框有字、已加的跳過：預選下一名；已加那列寫「已加」不能點', async ({ page }) => {
  await open(page)
  await box(page).fill('冬瓜')
  await expect(resultNames(sheet(page))).toHaveCount(2)
  const [first, second] = await resultNames(sheet(page)).allTextContents()
  await addFood(sheet(page), first)
  await box(page).fill('冬瓜')
  await expect(cardName(sheet(page), second)).toHaveCount(1)
  const added = pickRow(sheet(page), first)
  await expect(added).toContainText('已加')
  await expect(added).toBeDisabled()
  await expect(added).toHaveAccessibleName(`${first}，已加`)
})

test('再加一樣：選的那樣進已加、框清空回焦點、沒有卡也沒有再加一樣；記下只寫已加的', async ({ page }) => {
  await open(page)
  await pickFood(sheet(page), '香蕉')
  await moreBtn(page).click()
  await expect(meal(page)).toHaveCount(1)
  await expect(meal(page).first()).toContainText('香蕉')
  await expect(sheet(page).locator('.meal-sect h3')).toHaveText('晚餐已加 · 1 樣 105 卡')
  await expect(box(page)).toHaveValue('')
  await expect(box(page)).toBeFocused()
  // 框空著、這一餐已經有東西：不預選（不然記下會多記一樣沒選的）
  await expect(card(page)).toHaveCount(0)
  await expect(moreBtn(page)).toHaveCount(0)
  await expect(pickRow(sheet(page), '香蕉')).toBeDisabled()
  await expect(commitBtn(sheet(page))).toHaveText('記下晚餐 · 105')
  await commitBtn(sheet(page)).click()
  await expect(sheet(page)).toHaveCount(0)
  expect((await intakeRows(page)).map((r) => r.food_id)).toEqual([17])
})

test('整組在卡上按再加一樣：整組都進已加；接著打字選一樣，記下寫已加＋卡上的', async ({ page }) => {
  await open(page)
  await moreBtn(page).click()
  await expect(meal(page).locator('.mr-nm')).toHaveText([/雞胸餐盒/, /無糖豆漿/])
  await expect(card(page)).toHaveCount(0)
  await expect(sheet(page).locator('.find-row[data-key="combo:last"]')).toHaveCount(0)
  await expect(box(page)).toBeFocused()
  await box(page).fill('香蕉')
  await expect(cardName(sheet(page), '香蕉')).toHaveCount(1)
  // K＝已加的加上選的
  await expect(commitBtn(sheet(page))).toHaveText('記下晚餐 · 575')
  await commitBtn(sheet(page)).click()
  await expect(sheet(page)).toHaveCount(0)
  expect((await intakeRows(page)).map((r) => r.food_id)).toEqual([11, 15, 17])
})

test('晚餐常吃組合：吃過兩次、跟上次不同的組在照上次下面一列；點了換上卡，記下寫那一組', async ({ page }) => {
  await open(page)
  const often = sheet(page).locator('.find-row[data-key="combo:often"]')
  await expect(often).toContainText('整組')
  await expect(often).toContainText(/晚餐常吃組合：(雞胸餐盒、香蕉|香蕉、雞胸餐盒)/)
  await expect(often).toContainText('吃過 2 次')
  await often.click()
  await expect(card(page).locator('.pc-why')).toHaveText('晚餐常吃組合 · 吃過 2 次')
  // 換下來的照上次整組回到清單
  await expect(sheet(page).locator('.find-row[data-key="combo:last"]')).toContainText('上次晚餐：雞胸餐盒、無糖豆漿')
  await expect(often).toHaveCount(0)
  await expect(commitBtn(sheet(page))).toHaveText('記下晚餐 · 485')
  await commitBtn(sheet(page)).click()
  await expect(sheet(page)).toHaveCount(0)
  expect((await intakeRows(page)).map((r) => r.food_id).sort()).toEqual([11, 17])
})

test('搜尋結果卡上那樣之外先列 2 筆，其餘收在「還有 N 筆」，按了展開；零結果寫「沒有「…」」、不預選', async ({ page }) => {
  await open(page)
  await box(page).fill('拿鐵')
  await expect(card(page)).toHaveCount(1)
  await expect(sheet(page).locator('.pick-row')).toHaveCount(2)
  const more = sheet(page).locator('.pick-more')
  await expect(more).toHaveText('還有 1 筆')
  await more.click()
  await expect(more).toHaveCount(0)
  await expect(sheet(page).locator('.pick-row')).toHaveCount(3)
  // 焦點接到剛展開的第一列（按的那顆不見了）
  await expect(sheet(page).locator('.pick-row').nth(2)).toBeFocused()
  await expect(resultNames(sheet(page))).toHaveCount(4)
  expect((await resultNames(sheet(page)).allTextContents()).sort()).toEqual(['厚乳拿鐵', '拿鐵', '無糖拿鐵', '燕麥拿鐵'])
  await box(page).fill('鹽酥雞')
  await expect(sheet(page).locator('.find-empty')).toHaveText('沒有「鹽酥雞」')
  await expect(card(page)).toHaveCount(0)
  await expect(sheet(page).locator('.ai-card-btn')).toHaveText('用 AI 估「鹽酥雞」')
  // 沒選也沒已加：底部確認列不出
  await expect(commitBtn(sheet(page))).toHaveCount(0)
})

test('卡上的微調跟已加的列同一個元件：改中杯熱量當場變、大字前標差多少，記下寫調整後的單份與 mods', async ({ page }) => {
  await open(page)
  await box(page).fill('豆漿')
  await expect(cardName(sheet(page), '無糖豆漿')).toHaveCount(1)
  await expect(card(page).locator('.pc-kc b')).toHaveText('90')
  await expect(card(page).locator('.pc-d')).toHaveCount(0)
  await card(page).locator('.mt-tok[data-group="cup"]').click()
  await card(page).locator('.mt-opts .mt-opt', { hasText: /^中杯$/ }).click()
  await expect(card(page).locator('.mt-tok[data-group="cup"]')).toHaveText('中杯')
  const kcal = Number(await card(page).locator('.pc-kc b').textContent())
  expect(kcal).toBeLessThan(90)
  await expect(card(page).locator('.pc-d')).toHaveText(`−${90 - kcal}`)
  await expect(commitBtn(sheet(page))).toHaveText(`記下晚餐 · ${kcal}`)
  await commitBtn(sheet(page)).click()
  await expect(sheet(page)).toHaveCount(0)
  const [row] = await intakeRows(page)
  expect(row.food_id).toBe(15)
  expect(row.mods).toEqual(['cup:m'])
  expect(Math.round(Number(row.kcal))).toBe(kcal)
})

test('原本卡上那樣回到清單原來的位置：展開「還有 N 筆」後點第三名，列變成第一、二、四名', async ({ page }) => {
  await open(page)
  await box(page).fill('拿鐵')
  await sheet(page).locator('.pick-more').click()
  await expect(resultNames(sheet(page))).toHaveCount(4)
  const [a, b, c, d] = await resultNames(sheet(page)).allTextContents()
  await expect(cardName(sheet(page), a)).toHaveCount(1)
  await pickRow(sheet(page), c).click()
  await expect(cardName(sheet(page), c)).toHaveCount(1)
  await expect(sheet(page).locator('.pick-row .fr-name')).toHaveText([a, b, d])
})

test('列上第二個資訊：同名兩家的列放店家，其餘放熱量', async ({ page }) => {
  await open(page, SAME_NAME_FIX)
  await box(page).fill('雞胸')
  // 兩家雞胸餐盒都不在卡上：卡換成雞胸沙拉
  await pickFood(sheet(page), '雞胸沙拉')
  const more = sheet(page).locator('.pick-more')
  if ((await more.count()) > 0) await more.click()
  await expect(sheet(page).locator('.pick-row')).toHaveCount(3)
  await expect(cardName(sheet(page), '雞胸餐盒')).toHaveCount(0)
  for (const v of ['減醣廚房', '健康盒']) await expect(pickRow(sheet(page), '雞胸餐盒', v).locator('.fr-kc-wrap')).toHaveText(v)
  await expect(pickRow(sheet(page), '雞胸肉').locator('.fr-kc-wrap')).toHaveText('165')
})

test('底部那行算進卡上的：已加一樣＋卡上一樣是「2 樣 · K 卡」', async ({ page }) => {
  await open(page)
  await addFood(sheet(page), '香蕉')
  await expect(sheet(page).locator('.pick-line .sub')).toHaveText(/^1 樣 · 105 卡/)
  await box(page).fill('茶葉蛋')
  await expect(cardName(sheet(page), '茶葉蛋')).toHaveCount(1)
  await expect(sheet(page).locator('.pick-line .sub')).toHaveText(/^2 樣 · 175 卡/)
  await expect(commitBtn(sheet(page))).toHaveText('記下晚餐 · 175')
})

test('預選的那樣出搭配卡，點了飲料（已加不再是空的）卡上那樣還在，記下兩樣一起寫', async ({ page }) => {
  await open(page, PAIR_FIX)
  // 沒有自己點：預選的（晚餐最常吃）
  await expect(cardName(sheet(page), '雞胸餐盒')).toHaveCount(1)
  await expect(card(page).locator('.pc-why b')).toHaveText('晚餐最常吃')
  const pair = sheet(page).locator('.pair-card')
  await pair.locator('.pair-chip', { hasText: '無糖豆漿' }).click()
  await expect(meal(page)).toHaveCount(1)
  await expect(meal(page).first()).toContainText('無糖豆漿')
  // 框空著、已加不是空的本來不預選；但搭配卡是因為卡上那樣才出的，卡上那樣要留著
  await expect(cardName(sheet(page), '雞胸餐盒')).toHaveCount(1)
  await expect(pair).toHaveCount(0)
  await commitBtn(sheet(page)).click()
  await expect(sheet(page)).toHaveCount(0)
  expect((await intakeRows(page)).map((r) => r.food_id)).toEqual([15, 11])
})

test('預選的那樣在卡上改過份數，之後已加多了東西（只記熱量）：卡上那樣還在、照改過的記', async ({ page }) => {
  await open(page, PAIR_FIX)
  await expect(card(page).locator('.pc-why b')).toHaveText('晚餐最常吃')
  await card(page).locator('.mt-tok[data-group="qty"]').click()
  await pickQty(card(page), '2')
  await expect(card(page).locator('.mt-tok[data-group="qty"]')).toHaveText('2 份')
  await sheet(page).locator('.log-tool', { hasText: '只記熱量' }).click()
  await sheet(page).locator('.kcal-panel .est-tier', { hasText: '吃得簡單' }).click()
  await expect(meal(page)).toHaveCount(1)
  await expect(cardName(sheet(page), '雞胸餐盒')).toHaveCount(1)
  await expect(card(page).locator('.mt-tok[data-group="qty"]')).toHaveText('2 份')
  await commitBtn(sheet(page)).click()
  await expect(sheet(page)).toHaveCount(0)
  const rows = await intakeRows(page)
  expect(rows.map((r) => [r.food_id, r.qty])).toEqual([[null, 1], [11, 2]])
  expect(rows[0].kcal).toBe(400)
})

test('框有字、卡上是預選的最可能時只記熱量：記下只寫熱量那一筆（v2.194 F5）', async ({ page }) => {
  await open(page)
  await box(page).fill('茶葉蛋')
  await expect(card(page).locator('.pc-why b')).toHaveText('最可能')
  await sheet(page).locator('.log-tool', { hasText: '只記熱量' }).click()
  await sheet(page).locator('.kcal-panel .est-tier', { hasText: '吃得簡單' }).click()
  await expect(meal(page)).toHaveCount(1)
  await expect(card(page)).toHaveCount(0)
  // 卡收掉了讀屏也要知道
  await expect(sheet(page).locator('p.sr-only[role="status"]')).toHaveText('已記約 400 卡，取代茶葉蛋')
  await commitBtn(sheet(page)).click()
  await expect(sheet(page)).toHaveCount(0)
  expect((await intakeRows(page)).map((r) => [r.food_id, r.kcal])).toEqual([[null, 400]])
})

test('框有字、自己點了第二筆（你選的）再只記熱量：框裡的字、卡上那樣都留著，記下兩樣都寫（v2.194 F5）', async ({ page }) => {
  await open(page)
  await box(page).fill('冬瓜')
  await expect(resultNames(sheet(page))).toHaveCount(2)
  const [, second] = await resultNames(sheet(page)).allTextContents()
  await pickRow(sheet(page), second).click()
  await expect(card(page).locator('.pc-why b')).toHaveText('你選的')
  await sheet(page).locator('.log-tool', { hasText: '只記熱量' }).click()
  await sheet(page).locator('.kcal-panel .est-tier', { hasText: '吃得簡單' }).click()
  await expect(meal(page)).toHaveCount(1)
  await expect(box(page)).toHaveValue('冬瓜')
  await expect(cardName(sheet(page), second)).toHaveCount(1)
  await expect(card(page).locator('.pc-why b')).toHaveText('你選的')
  await commitBtn(sheet(page)).click()
  await expect(sheet(page)).toHaveCount(0)
  const id = FOODS.find((f) => f.name === second)!.id
  expect((await intakeRows(page)).map((r) => r.food_id)).toEqual([null, id])
})

test('卡上是預選猜的（框有字、最可能）時只記熱量：熱量取代卡上那樣，記下不帶它；已加的照記（v2.194 F5）', async ({ page }) => {
  await open(page)
  // 先把茶葉蛋確定加進這一餐
  await box(page).fill('茶葉蛋')
  await expect(cardName(sheet(page), '茶葉蛋')).toHaveCount(1)
  await moreBtn(page).click()
  await expect(meal(page)).toHaveCount(1)
  // 再打香蕉：卡上是預選的（沒點、沒改）
  await box(page).fill('香蕉')
  await expect(cardName(sheet(page), '香蕉')).toHaveCount(1)
  await expect(card(page).locator('.pc-why b')).toHaveText('最可能')
  await sheet(page).locator('.log-tool', { hasText: '只記熱量' }).click()
  await sheet(page).locator('.kcal-panel .est-tier', { hasText: '吃得簡單' }).click()
  await expect(meal(page)).toHaveCount(2)
  await expect(card(page), '卡上猜的那樣被只記熱量取代').toHaveCount(0)
  await expect(box(page)).toHaveValue('')
  await expect(commitBtn(sheet(page))).toHaveText('記下晚餐 · 470')
  await commitBtn(sheet(page)).click()
  await expect(sheet(page)).toHaveCount(0)
  const rows = await intakeRows(page)
  expect(rows.map((r) => [r.food_id, r.kcal])).toEqual([[25, 70], [null, 400]])
})
