/* 記一筆清單（v2.195 杯貼，樣張 ui-directions-bc.html 方向 B）：沒有預選；點一列就加進這一餐、再點拿掉；照上次與常吃組合是普通的列；
   還有 N 筆；列上店家在名字旁、右邊永遠是熱量；選項小 sheet；底部收據兩行；搭配卡；只記熱量跟已加的並存。
   時間釘在 2026-11-25（週三）晚上：照上次晚餐找 11/24（週二）那一組。寫入看 __writes。各條都自己開 app、不共用狀態。 */
import { test, expect, type Page } from '@playwright/test'
import { addFood, commitBtn, curName, openAppAt, openOpts, optBtn, closeOpts, pickRow, resultNames, stickerName } from './harness'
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

/* 雞胸餐盒週六午餐跟無糖豆漿一起吃過 → 這一餐有雞胸餐盒時出搭配卡 */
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
const meal = (page: Page) => sheet(page).locator('.meal-rows > li')
const lastRow = (page: Page) => sheet(page).locator('.pick-row[data-key="combo:last"]')
const oftenRow = (page: Page) => sheet(page).locator('.pick-row[data-key="combo:often"]')
const said = (page: Page) => sheet(page).locator('p.sr-only[role="status"]')
/** 今日頁大數字讀成「還能吃多少」：超出時是負的（讀頁面，不寫死——公式模式的目標會隨年齡跳） */
const roomNow = async (page: Page) => {
  const n = parseFloat((await page.locator('.gauge .gauge-num').textContent()) ?? '')
  return (await page.locator('.gauge .gauge-lead').textContent()) === '超出' ? -n : n
}
const intakeRows = async (page: Page) =>
  (await page.evaluate(() => (window as unknown as StubWindow).__writes.filter((w) => w.table === 'intake' && w.method === 'POST').map((w) => w.body))).flat() as Record<string, unknown>[]

async function open(page: Page, fix: typeof FIX = FIXTURE) {
  await openAppAt(page, DAY, {}, fix, '19:30:00')
  await page.click('button.cta')
  await expect(sheet(page)).toBeVisible()
  await sheet(page).getByLabel('換餐別').selectOption('dinner')
  await expect(sheet(page).locator('.sheet-title')).toHaveText('記一筆 · 晚餐')
}

test('剛打開、這一餐還沒東西：沒有預選（沒有貼紙、記下停用）；照上次晚餐是第一列，點了整組加進這一餐，記下寫整組', async ({ page }) => {
  await open(page)
  await expect(meal(page)).toHaveCount(0)
  await expect(sheet(page).locator('.pick-card, .pc-why')).toHaveCount(0)
  await expect(commitBtn(sheet(page))).toBeDisabled()
  await expect(sheet(page).locator('.pick-line .sub')).toHaveText('還沒加')
  await expect(lastRow(page)).toContainText('照上次晚餐')
  await expect(lastRow(page)).toContainText('雞胸餐盒、無糖豆漿')
  await expect(lastRow(page).locator('.fr-kc')).toHaveText('470')
  // 整組的列不是開關（點了是加一整組，不會再點拿掉）：沒有 aria-pressed，讀屏名稱說「加整組」
  await expect(lastRow(page)).not.toHaveAttribute('aria-pressed')
  await expect(lastRow(page)).toHaveAttribute('aria-label', /，加整組$/)
  await lastRow(page).click()
  await expect(meal(page).locator('.mr-name')).toHaveText(['雞胸餐盒', '無糖豆漿'])
  // 整組都加了，那一列不再出
  await expect(lastRow(page)).toHaveCount(0)
  await expect(commitBtn(sheet(page))).toHaveText('記下晚餐')
  await commitBtn(sheet(page)).click()
  await expect(sheet(page)).toHaveCount(0)
  expect((await intakeRows(page)).map((r) => [r.food_id, r.meal])).toEqual([[11, 'dinner'], [15, 'dinner']])
})

test('沒有照上次整組：沒有整組的列，晚餐常吃照常列出、一樣都沒加', async ({ page }) => {
  await open(page, NO_COMBO)
  await expect(sheet(page).locator('.pick-row[data-key^="combo:"]')).toHaveCount(0)
  await expect(pickRow(sheet(page), '雞胸餐盒')).toHaveAttribute('aria-pressed', 'false')
  await expect(pickRow(sheet(page), '香蕉')).toHaveAttribute('aria-pressed', 'false')
  await expect(meal(page)).toHaveCount(0)
})

test('框有字：點一列就加進這一餐（列變按下、貼紙出現、讀屏念已加），框裡的字留著；再點一次拿掉', async ({ page }) => {
  await open(page)
  await box(page).fill('茶葉蛋')
  const row = pickRow(sheet(page), '茶葉蛋')
  await expect(row).toHaveAttribute('aria-pressed', 'false')
  // 沒點之前不算：記下停用
  await expect(commitBtn(sheet(page))).toBeDisabled()
  await row.click()
  await expect(row).toHaveAttribute('aria-pressed', 'true')
  await expect(curName(sheet(page), '茶葉蛋')).toHaveCount(1)
  await expect(said(page)).toHaveText('已加茶葉蛋')
  await expect(box(page)).toHaveValue('茶葉蛋')
  await row.click()
  await expect(row).toHaveAttribute('aria-pressed', 'false')
  await expect(meal(page)).toHaveCount(0)
  await expect(said(page)).toHaveText('拿掉茶葉蛋')
  await row.click()
  await commitBtn(sheet(page)).click()
  await expect(sheet(page)).toHaveCount(0)
  expect((await intakeRows(page)).map((r) => r.food_id)).toEqual([25])
})

test('再點清單上已加的那列：沒改過的拿掉；改過份量或選項的不拿掉，改打開它的選項小 sheet（拿掉在那裡）', async ({ page }) => {
  await open(page)
  await box(page).fill('豆漿')
  const row = pickRow(sheet(page), '無糖豆漿')
  await addFood(sheet(page), '無糖豆漿')
  // 沒改過（跟這列會加的一樣）：再點就拿掉
  await row.click()
  await expect(meal(page)).toHaveCount(0)
  await expect(said(page)).toHaveText('拿掉無糖豆漿')
  // 改成中杯之後再點：不拿掉，打開那一樣的選項小 sheet
  await addFood(sheet(page), '無糖豆漿')
  const opts = await openOpts(sheet(page), '無糖豆漿')
  await optBtn(opts, '杯型', '中杯').click()
  await closeOpts(sheet(page))
  await row.click()
  await expect(opts).toBeVisible()
  await expect(meal(page)).toHaveCount(1)
  await expect(optBtn(opts, '杯型', '中杯')).toHaveAttribute('aria-pressed', 'true')
})

test('已加的在搜尋結果裡照樣列出、是按下的；換個字再搜也一樣', async ({ page }) => {
  await open(page)
  await box(page).fill('冬瓜')
  await expect(resultNames(sheet(page))).toHaveCount(2)
  const [first, second] = await resultNames(sheet(page)).allTextContents()
  await addFood(sheet(page), first)
  await box(page).fill('冬')
  await box(page).fill('冬瓜')
  await expect(pickRow(sheet(page), first)).toHaveAttribute('aria-pressed', 'true')
  await expect(pickRow(sheet(page), second)).toHaveAttribute('aria-pressed', 'false')
  await expect(meal(page)).toHaveCount(1)
})

test('照上次整組加了再打字加一樣：現在這一樣是最後加的，記下寫三樣', async ({ page }) => {
  await open(page)
  await lastRow(page).click()
  await expect(meal(page)).toHaveCount(2)
  await box(page).fill('香蕉')
  await addFood(sheet(page), '香蕉')
  await expect(curName(sheet(page), '香蕉')).toHaveCount(1)
  await expect(sheet(page).locator('.meal-row.is-current')).toHaveCount(1)
  await expect(sheet(page).locator('.pick-line .sub')).toHaveText(/^3 樣575卡/)
  await commitBtn(sheet(page)).click()
  await expect(sheet(page)).toHaveCount(0)
  expect((await intakeRows(page)).map((r) => r.food_id)).toEqual([11, 15, 17])
})

test('晚餐常吃組合：吃過兩次、跟上次不同的組在照上次下面一列；點了那一組加進這一餐，記下寫那一組', async ({ page }) => {
  await open(page)
  await expect(oftenRow(page)).toContainText('晚餐常吃組合')
  await expect(oftenRow(page)).toContainText(/雞胸餐盒、香蕉|香蕉、雞胸餐盒/)
  await oftenRow(page).click()
  await expect(meal(page)).toHaveCount(2)
  await expect(oftenRow(page)).toHaveCount(0)
  // 照上次那組只剩這一餐還沒有的那一樣
  await expect(lastRow(page)).toContainText('無糖豆漿')
  await expect(sheet(page).locator('.pick-line .sub')).toHaveText(/^2 樣485卡/)
  await commitBtn(sheet(page)).click()
  await expect(sheet(page)).toHaveCount(0)
  expect((await intakeRows(page)).map((r) => r.food_id).sort()).toEqual([11, 17])
})

test('搜尋結果先列 3 筆，其餘收在「還有 N 筆」，按了展開、焦點接到第一筆新的；零結果寫「沒有「…」」、記下停用', async ({ page }) => {
  await open(page)
  await box(page).fill('拿鐵')
  await expect(sheet(page).locator('.pick-row')).toHaveCount(3)
  const more = sheet(page).locator('.pick-more')
  await expect(more).toHaveText('還有 1 筆')
  await more.click()
  await expect(more).toHaveCount(0)
  await expect(sheet(page).locator('.pick-row')).toHaveCount(4)
  await expect(sheet(page).locator('.pick-row').nth(3)).toBeFocused()
  expect((await resultNames(sheet(page)).allTextContents()).sort()).toEqual(['厚乳拿鐵', '拿鐵', '無糖拿鐵', '燕麥拿鐵'])
  // 已加的列照樣在原來的位置（列不會被抽走）
  const before = await resultNames(sheet(page)).allTextContents()
  await sheet(page).locator('.pick-row').nth(2).click()
  await expect(resultNames(sheet(page))).toHaveText(before)
  await box(page).fill('鹽酥雞')
  await expect(sheet(page).locator('.find-empty')).toHaveText('沒有「鹽酥雞」')
  await expect(sheet(page).locator('.ai-card-btn')).toHaveText('用 AI 估「鹽酥雞」')
})

test('選項小 sheet：點貼紙打開，改中杯熱量當場變（貼紙、小 sheet 頭都是），好了收起、焦點回貼紙；記下寫調整後的單份與 mods', async ({ page }) => {
  await open(page)
  await box(page).fill('豆漿')
  await addFood(sheet(page), '無糖豆漿')
  await expect(sheet(page).locator('.meal-row .mr-kc')).toHaveText('90卡')
  const opts = await openOpts(sheet(page), '無糖豆漿')
  await expect(opts).toHaveAttribute('role', 'dialog')
  await expect(opts.locator('.os-nm')).toContainText('無糖豆漿')
  // 這幾組都在同一張、各有小標
  await expect(opts.locator('.os-grp[aria-label="杯型"] .os-opt[aria-pressed="true"]')).toHaveText('大杯')
  await optBtn(opts, '杯型', '中杯').click()
  await expect(optBtn(opts, '杯型', '中杯')).toHaveAttribute('aria-pressed', 'true')
  const kcal = Number((await opts.locator('.os-kc .sr-only').textContent())!.replace(/\D/g, ''))
  expect(kcal).toBeLessThan(90)
  await closeOpts(sheet(page))
  await expect(sheet(page).locator('.meal-row .mr-head')).toBeFocused()
  await expect(sheet(page).locator('.meal-row .mr-codes')).toContainText('中杯')
  await expect(sheet(page).locator('.meal-row .mr-kc')).toHaveText(`${kcal}卡`)
  await commitBtn(sheet(page)).click()
  await expect(sheet(page)).toHaveCount(0)
  const [row] = await intakeRows(page)
  expect(row.food_id).toBe(15)
  expect(row.mods).toEqual(['cup:m'])
  expect(Math.round(Number(row.kcal))).toBe(kcal)
})

test('選項小 sheet：Esc 只收小 sheet（記一筆還開著），開著時底下的清單不能點', async ({ page }) => {
  await open(page)
  await box(page).fill('豆漿')
  await addFood(sheet(page), '無糖豆漿')
  const opts = await openOpts(sheet(page), '無糖豆漿')
  await expect(sheet(page).locator('.log-main')).toHaveAttribute('inert', '')
  // 焦點落在選中的那一格
  await expect(opts.locator('.os-grp[aria-label="杯型"] .os-opt[aria-pressed="true"]')).toBeFocused()
  // 真的去點、去聚焦底下清單那一列：點不到、焦點進不去，這一餐不變
  const row = pickRow(sheet(page), '無糖豆漿')
  await row.click({ timeout: 1500 }).catch(() => {})
  await row.focus()
  await expect(row).not.toBeFocused()
  await expect(row).toHaveAttribute('aria-pressed', 'true')
  await expect(meal(page)).toHaveCount(1)
  await expect(opts).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(opts).toHaveCount(0)
  await expect(sheet(page)).toBeVisible()
  await expect(sheet(page).locator('.log-main')).not.toHaveAttribute('inert')
})

test('列上店家寫在名字旁，右邊永遠是熱量', async ({ page }) => {
  await open(page, SAME_NAME_FIX)
  await box(page).fill('雞胸')
  const more = sheet(page).locator('.pick-more')
  await expect(more).toHaveText('還有 1 筆')
  await more.click()
  for (const [v, k] of [['減醣廚房', '380'], ['健康盒', '420']] as const) {
    const row = pickRow(sheet(page), '雞胸餐盒', v)
    await expect(row.locator('.fr-vd')).toHaveText(v)
    await expect(row.locator('.fr-kc')).toHaveText(k)
  }
  await expect(pickRow(sheet(page), '雞胸肉').locator('.fr-kc')).toHaveText('165')
  await expect(pickRow(sheet(page), '雞胸肉').locator('.fr-vd')).toHaveCount(0)
})

test('底部收據兩行：「N 樣 ⋯ K 卡」「記下後還能吃 ⋯ N 卡」；記下鈕不寫數字', async ({ page }) => {
  await open(page)
  const room = await roomNow(page)
  const remainV = sheet(page).locator('.pick-line .remain .pl-v')
  // 還沒加：寫還能吃多少，跟今日頁大數字同一個數
  await expect(sheet(page).locator('.pick-line .remain .pl-l')).toHaveText('還能吃')
  await expect(remainV).toHaveText(`${Math.round(room).toLocaleString('en-US')}卡`)
  await box(page).fill('香蕉')
  await addFood(sheet(page), '香蕉')
  await expect(sheet(page).locator('.pick-line .sub')).toHaveText(/^1 樣105卡$/)
  await expect(sheet(page).locator('.pick-line .remain .pl-l')).toHaveText('記下後還能吃')
  await expect(remainV).toHaveText(`${Math.round(room - 105).toLocaleString('en-US')}卡`)
  await box(page).fill('茶葉蛋')
  await addFood(sheet(page), '茶葉蛋')
  await expect(sheet(page).locator('.pick-line .sub')).toHaveText(/^2 樣175卡$/)
  await expect(remainV).toHaveText(`${Math.round(room - 175).toLocaleString('en-US')}卡`)
  await expect(commitBtn(sheet(page))).toHaveText('記下晚餐')
  await expect(sheet(page).locator('.macro-line')).toHaveCount(0)
})

test('搭配卡：這一餐有雞胸餐盒時出一起吃過的飲料，點了加進這一餐，記下兩樣一起寫', async ({ page }) => {
  await open(page, PAIR_FIX)
  const pair = sheet(page).locator('.pair-card')
  // 沒點之前不算這一餐有雞胸餐盒
  await expect(pair).toHaveCount(0)
  await addFood(sheet(page), '雞胸餐盒')
  await pair.locator('.pair-chip', { hasText: '無糖豆漿' }).click()
  await expect(meal(page)).toHaveCount(2)
  await expect(stickerName(sheet(page), '無糖豆漿')).toHaveCount(1)
  await expect(pair).toHaveCount(0)
  await commitBtn(sheet(page)).click()
  await expect(sheet(page)).toHaveCount(0)
  expect((await intakeRows(page)).map((r) => r.food_id)).toEqual([11, 15])
})

test('框有字、只加了一樣再只記熱量：框裡的字、加的那樣都留著，記下兩樣都寫（框裡的字不是猜的那樣，不算）', async ({ page }) => {
  await open(page)
  await box(page).fill('冬瓜')
  await expect(resultNames(sheet(page))).toHaveCount(2)
  const [, second] = await resultNames(sheet(page)).allTextContents()
  await addFood(sheet(page), second)
  await sheet(page).locator('.log-tool', { hasText: '只記熱量' }).click()
  await sheet(page).locator('.kcal-panel .est-tier', { hasText: '吃得簡單' }).click()
  await expect(meal(page)).toHaveCount(2)
  await expect(box(page)).toHaveValue('冬瓜')
  await commitBtn(sheet(page)).click()
  await expect(sheet(page)).toHaveCount(0)
  const id = FOODS.find((f) => f.name === second)!.id
  expect((await intakeRows(page)).map((r) => [r.food_id, r.kcal])).toEqual([[id, FOODS.find((f) => f.id === id)!.kcal], [null, 400]])
})

test('框有字但一樣都沒點就只記熱量：只寫熱量那一筆（框裡第一個結果不會被帶進去）', async ({ page }) => {
  await open(page)
  await box(page).fill('茶葉蛋')
  await sheet(page).locator('.log-tool', { hasText: '只記熱量' }).click()
  await sheet(page).locator('.kcal-panel .est-tier', { hasText: '吃得簡單' }).click()
  await expect(meal(page)).toHaveCount(1)
  await expect(said(page)).toHaveText('已加約 400 卡')
  await commitBtn(sheet(page)).click()
  await expect(sheet(page)).toHaveCount(0)
  expect((await intakeRows(page)).map((r) => [r.food_id, r.kcal])).toEqual([[null, 400]])
})
