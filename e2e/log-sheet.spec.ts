/* 記一筆重做第一段「主畫面重排」（spec「記一筆重做：兩個情境」AC 1–10，v2.167；樣張 _design-sample/logsheet-c3/c4/c5.html、learn-stories.html）。
   時間釘在 2026-11-25（週三）：整組「上一個同類日」要找得到 11/24（週二）那一組。
   read-label 由 stub 的 __estimate 控制（預設 null＝502）；寫入看 __writes。各條都自己開 app、不共用狀態。 */
import { test, expect, type Page } from '@playwright/test'
import { addFood, cardName, commitBtn, openAppAt, pickFood, pickHit, pickRow, resultNames, openStepper, pickQty } from './harness'
import { FIX } from './fixtures'

test.describe.configure({ mode: 'parallel' })

const DAY = '2026-11-25'

interface StubWindow {
  __writes: { path: string; table: string; method: string; body: unknown }[]
  __estimate: { mode: 'ok' | 'fail'; body?: unknown; delayMs?: number } | null
  __estimateCalls: string[]
  __estimateFix: { mode: 'ok' | 'fail'; body?: unknown } | null
  __estimateFixCalls: Record<string, unknown>[]
  __failNext: { table: string; method: string } | null
}

const food = (id: number, name: string, vendor: string | null, kcal: number, protein: number, category: string, aliases: string[] = []) => ({
  id, name, vendor, kcal, protein, fat: 2, carb: 20, category, category_manual: false, aliases,
})
const FOODS = [
  food(11, '雞胸餐盒', '減醣廚房', 380, 40, '健康餐盒'),
  food(15, '無糖豆漿', '全家', 90, 8, '飲料'),
  food(17, '香蕉', null, 105, 1, '點心'),
  food(21, '冬瓜檸檬', '清心', 170, 0, '飲料'),
  food(22, '冬瓜茶', null, 130, 0, '飲料'),
  food(23, '檸檬綠茶', '清心', 150, 0, '飲料'),
  food(24, '炸排骨便當', null, 820, 30, '便當'),
  food(25, '茶葉蛋', null, 70, 7, '配菜'),
  food(26, '厚乳拿鐵', '7-11', 180, 8, '飲料'),
  food(18, '拿鐵', '全家', 150, 8, '飲料'),
]
const rec = (eaten_on: string, meal: string, food_id: number, extra: Record<string, unknown> = {}) => ({ eaten_on, meal, food_id, qty: 1, mods: [], name: null, vendor: null, ...extra })
/* 晚餐：11/24（週二）雞胸餐盒＋無糖豆漿＝上一個同類日的整組；雞胸餐盒常跟豆漿、香蕉一起吃（搭配卡） */
const HISTORY = [
  rec('2026-11-24', 'dinner', 15),
  rec('2026-11-24', 'dinner', 11),
  rec('2026-11-22', 'dinner', 24),
  rec('2026-11-20', 'dinner', 17),
  rec('2026-11-20', 'dinner', 11),
  rec('2026-11-19', 'dinner', 15),
  rec('2026-11-19', 'dinner', 11),
]
const FIXTURE = { ...FIX, foods: FOODS, history: HISTORY } as unknown as typeof FIX
/** 故事三：食品庫沒有冬瓜檸檬 */
const NO_WINTER = { ...FIXTURE, foods: FOODS.filter((f) => f.id !== 21) } as unknown as typeof FIX

const sheet = (page: Page) => page.locator('[data-screen="log-sheet"]')
const box = (page: Page) => sheet(page).getByLabel('找食物')
const meal = (page: Page) => sheet(page).locator('.meal-rows > li')
/** 搜尋結果裡的那一樣（頂端卡或列，「先選好一個」） */
const hit = (page: Page, name: string | RegExp) => pickHit(sheet(page), name)
const card = (page: Page) => sheet(page).locator('.pick-card')
/** 食品庫頁的列（那一頁照舊是 ＋／✓ 開關） */
const libRow = (page: Page, name: string | RegExp) => sheet(page).locator('.find-row', { hasText: name })
const addBtn = (page: Page) => commitBtn(sheet(page))
const aiBtn = (page: Page) => sheet(page).locator('.ai-card-btn')
const writes = (page: Page, table: string, method = 'POST') =>
  page.evaluate(([t, m]) => (window as unknown as StubWindow).__writes.filter((w) => w.table === t && w.method === m).map((w) => w.body), [table, method] as const)
const intakeRows = async (page: Page) => (await writes(page, 'intake')).flat() as Record<string, unknown>[]
const setEstimate = (page: Page, v: StubWindow['__estimate']) => page.evaluate((x) => ((window as unknown as StubWindow).__estimate = x), v)
const estimateCalls = (page: Page) => page.evaluate(() => (window as unknown as StubWindow).__estimateCalls)
/* 這一餐的列展開後（樣張 ai-row.html 乙）：一句話的字（.mt-tok，讀屏名稱「甜度：全糖，AI 估計」）、點了下面那一排選項（.mt-opt）；
   一份幾卡、AI 的假設、拿掉收在「⋯」裡 */
type Row = ReturnType<typeof meal>
const GROUP_KEY: Record<string, string> = { 杯型: 'cup', 甜度: 'sweet', 配料: 'top', 飯量: 'rice', 麵量: 'noodle', 加主菜: 'main', 雞皮: 'skin', 份量: 'qty' }
const tok = (row: Row, group: string) => row.locator(`.mt-tok[data-group="${GROUP_KEY[group]}"]`)
const opt = (row: Row, label: string) => row.locator('.mt-opts .mt-opt', { hasText: new RegExp(`^${label}$`) })
const more = (row: Row) => row.getByRole('button', { name: /^更多：/ })
async function pickSweet(row: Row, label: string) {
  await tok(row, '甜度').click()
  await opt(row, label).click()
}
const est = (name: string, kcal: number, protein = 0) => ({ items: [{ name, kcal, kcal_low: kcal - 40, kcal_high: kcal + 40, protein_g: protein, fat_g: 0, carb_g: 40, assumption: '大杯全糖' }] })

async function open(page: Page, fix: typeof FIX = FIXTURE, opts: Parameters<typeof openAppAt>[2] = {}) {
  await openAppAt(page, DAY, opts, fix, '19:30:00')
  await page.click('button.cta')
  await expect(sheet(page)).toBeVisible()
  await sheet(page).locator('.chip', { hasText: '晚餐' }).click()
}
/** 加入（sheet 收起）之後再開一次晚餐 */
async function reopen(page: Page) {
  await expect(sheet(page)).toHaveCount(0)
  await page.click('button.cta')
  await sheet(page).locator('.chip', { hasText: '晚餐' }).click()
}

test('剛打開：餐別、框、工具列；框空著是「晚餐常吃」，頂端卡預選上次整組，再加一樣整組進這一餐、它就收掉（AC 1）', async ({ page }) => {
  await open(page)
  await expect(box(page)).toHaveAttribute('placeholder', '找食物：打品名或店家')
  await expect(sheet(page).locator('.log-tool')).toHaveText(['食品庫', '只記熱量'])
  await expect(sheet(page).locator('h3.sect-lb').first()).toHaveText('晚餐常吃')
  // 框空著、這一餐還沒東西：上次整組在頂端卡（先選好一個），不另列一列
  await expect(card(page).locator('.pc-why')).toHaveText('照上次晚餐 · 週二 11/24')
  await expect(cardName(sheet(page), '雞胸餐盒、無糖豆漿')).toHaveCount(1)
  await expect(sheet(page).locator('.find-row[data-key="combo:last"]')).toHaveCount(0)
  // 拿掉的：已選膠囊列、剛加的、別的餐勾的、建議段、全部食物分組、新店卡、新增「X」列、存進食品庫方格
  for (const t of ['剛加的', '別的餐勾的', '建議', '全部食物', '通用（說不出哪家）', '存進食品庫']) await expect(sheet(page).getByText(t, { exact: true })).toHaveCount(0)
  await expect(sheet(page).locator('.pick-pin, .shop-card, .add-food-row, .grp-more, .sect-suggest')).toHaveCount(0)
  await sheet(page).locator('.pick-more-btn').click()
  await expect(meal(page)).toHaveCount(2)
  await expect(meal(page).locator('.mr-nm')).toHaveText([/雞胸餐盒/, /無糖豆漿/])
  await expect(sheet(page).locator('.find-row', { hasText: '整組' })).toHaveCount(0)
  await expect(card(page)).toHaveCount(0)
  await addBtn(page).click()
  const rows = await intakeRows(page)
  expect(rows.map((r) => [r.food_id, r.meal])).toEqual([[11, 'dinner'], [15, 'dinner']])
})

test('常吃的列點了換上頂端卡（你選的）、原本卡上的整組回清單；再加一樣進這一餐、列寫「已加」不能點；拿掉要在這一餐那列（AC 2，先選好一個）', async ({ page }) => {
  await open(page)
  const banana = pickRow(sheet(page), '香蕉')
  await expect(banana).not.toHaveAttribute('aria-pressed')
  await banana.click()
  await expect(cardName(sheet(page), '香蕉')).toHaveCount(1)
  await expect(card(page).locator('.pc-why b')).toHaveText('你選的')
  await expect(banana).toHaveCount(0)
  await expect(sheet(page).locator('.find-row[data-key="combo:last"]')).toContainText('上次晚餐：雞胸餐盒、無糖豆漿')
  await expect(sheet(page).locator('.meal-sect')).toHaveCount(0)
  await sheet(page).locator('.pick-more-btn').click()
  await expect(meal(page)).toHaveCount(1)
  await expect(meal(page).first()).toContainText('香蕉')
  await expect(banana).toBeDisabled()
  await expect(banana).toContainText('已加')
  await meal(page).first().locator('.mr-head').click()
  await meal(page).first().getByRole('button', { name: '拿掉香蕉' }).click()
  await expect(sheet(page).locator('.meal-sect')).toHaveCount(0)
  // 這一餐又空了：頂端卡回到照上次整組，香蕉回清單、能點
  await expect(card(page).locator('.pc-why b')).toHaveText('照上次晚餐')
  await expect(banana).toBeEnabled()
  await expect(banana).not.toContainText('已加')
})

test('搜尋：完全符合排前面（在頂端卡）、對到的字粗體；不自動加進這一餐、不叫 AI；最下面永遠有「用 AI 估」（AC 3）', async ({ page }) => {
  await open(page)
  await box(page).fill('冬檸')
  await expect(hit(page, '冬瓜檸檬')).toHaveCount(1)
  await expect(hit(page, '冬瓜檸檬').locator('b.hl')).toHaveText(['冬', '檸'])
  await expect(aiBtn(page)).toHaveText('用 AI 估「冬檸」')
  await box(page).fill('排骨飯')
  await expect(hit(page, '炸排骨便當')).toHaveCount(1)
  await expect(hit(page, '炸排骨便當').locator('b.hl')).toHaveText('排骨')
  await box(page).fill('711')
  await expect(hit(page, '厚乳拿鐵')).toHaveCount(1)
  await box(page).fill('冬瓜檸檬')
  const names = resultNames(sheet(page))
  // 完全符合＝整串粗、預選在頂端卡；名字有對到的（冬瓜茶、檸檬綠茶）接在下面的列，不分段、不另寫段名
  await expect(cardName(sheet(page), '冬瓜檸檬')).toHaveCount(1)
  await expect(names.first().locator('b.hl')).toHaveText('冬瓜檸檬')
  await expect(card(page).locator('.pc-why b')).toHaveText('最可能')
  await expect(names.nth(1)).toContainText('冬瓜茶')
  await expect(sheet(page).locator('h3.sect-lb')).toHaveCount(0)
  await expect(sheet(page).locator('.ai-card')).toBeVisible()
  expect(await estimateCalls(page)).toEqual([])
  await expect(sheet(page).locator('.meal-sect')).toHaveCount(0)
})

test('打「冬檸」冬瓜檸檬預選在頂端卡、直接記下（沒按再加一樣）：一樣學成叫法「冬檸」（AC 4，先選好一個）', async ({ page }) => {
  await open(page, FIXTURE, { intakePersist: true })
  await box(page).fill('冬檸')
  await expect(cardName(sheet(page), '冬瓜檸檬')).toHaveCount(1)
  await expect(card(page).locator('.pc-why b')).toHaveText('最可能')
  await addBtn(page).click()
  await expect(sheet(page)).toHaveCount(0)
  expect((await intakeRows(page)).map((r) => [r.food_id, r.name])).toEqual([[21, null]])
  await expect.poll(() => writes(page, 'foods', 'PATCH')).toEqual([{ aliases: ['冬檸'] }])
  const patch = await page.evaluate(() => (window as unknown as StubWindow).__writes.find((w) => w.table === 'foods' && w.method === 'PATCH')?.path)
  expect(patch).toContain('id=eq.21')
})

test('故事一：打「冬檸」勾冬瓜檸檬、加入 → 冬瓜檸檬多一個別名「冬檸」，畫面上沒有提示；再打「冬檸」它排第一、小字「也叫 冬檸」；打「拿鐵」勾拿鐵、打「冬瓜」勾冬瓜茶不加別名（AC 4）', async ({ page }) => {
  await open(page, FIXTURE, { intakePersist: true })
  await box(page).fill('冬檸')
  await addFood(sheet(page), '冬瓜檸檬')
  await expect(sheet(page).getByText(/記住|叫法|別名/)).toHaveCount(0)
  await box(page).fill('拿鐵')
  await addFood(sheet(page), /^拿鐵/)
  // 「冬瓜」本來就是冬瓜茶名字的一段、找得到：不學叫法（使用者核可的例子）。最後一樣留在頂端卡直接記下
  await box(page).fill('冬瓜')
  await pickFood(sheet(page), /^冬瓜茶/)
  await addBtn(page).click()
  await expect.poll(() => writes(page, 'foods', 'PATCH')).toEqual([{ aliases: ['冬檸'] }])
  const patch = await page.evaluate(() => (window as unknown as StubWindow).__writes.find((w) => w.table === 'foods' && w.method === 'PATCH')?.path)
  expect(patch).toContain('id=eq.21')
  const rows = await intakeRows(page)
  expect(rows.map((r) => [r.food_id, r.name])).toEqual([[21, null], [18, null], [22, null]])
  await reopen(page)
  await box(page).fill('冬檸')
  // 排第一＝頂端卡
  await expect(cardName(sheet(page), '冬瓜檸檬')).toHaveText('冬瓜檸檬')
  // 靠叫法對到：卡上是食物本身的名字、不標粗，小字補「也叫」（v2.179）
  await expect(card(page).locator('b.hl')).toHaveCount(0)
  await expect(card(page).locator('.pc-aka')).toContainText('也叫 冬檸')
})

test('故事二：打「全家 茶葉蛋」勾茶葉蛋 → 紀錄店家＝全家、食品庫沒變；打「全家」茶葉蛋跟全家的東西排在一起、店家灰字；再用「7-11 茶葉蛋」記之後打「711」也有它（AC 4a、v2.179）', async ({ page }) => {
  await open(page, FIXTURE, { intakePersist: true })
  await box(page).fill('全家 茶葉蛋')
  await pickFood(sheet(page), '茶葉蛋')
  await addBtn(page).click()
  await expect.poll(async () => (await intakeRows(page)).map((r) => [r.food_id, r.vendor, r.name])).toEqual([[25, '全家', null]])
  await reopen(page)
  await box(page).fill('全家')
  // 不再分「你在全家吃過的」一段（v2.179）：在全家記過的茶葉蛋跟全家的東西同一張清單
  await expect(sheet(page).locator('h3.sect-lb')).toHaveCount(0)
  // 全家的東西：店家是全家的兩樣＋在全家記過的茶葉蛋，同一張清單（頂端卡＋列）
  await expect(resultNames(sheet(page))).toHaveCount(3)
  // 店家灰字：選上卡看（列上只在同名兩家以上才放店家，先選好一個）
  await pickFood(sheet(page), '茶葉蛋')
  await expect(card(page).locator('.fr-vd')).toHaveText('全家')
  await box(page).fill('7-11 茶葉蛋')
  await pickFood(sheet(page), '茶葉蛋')
  await addBtn(page).click()
  await expect.poll(async () => (await intakeRows(page)).map((r) => r.vendor)).toEqual(['全家', '7-11'])
  await reopen(page)
  await box(page).fill('711')
  // 先等清單換成只有 7-11 那家：剛打完那一刻還是常吃（全家、7-11 各一顆茶葉蛋），直接取文字會撞 strict mode 不重試
  await expect(hit(page, '茶葉蛋')).toHaveCount(1)
  await pickFood(sheet(page), '茶葉蛋')
  await expect(card(page).locator('.fr-vd')).toHaveText('7-11')
  // 食品庫始終只有一筆茶葉蛋：沒有新建、沒有改
  expect(await writes(page, 'foods')).toEqual([])
  expect(await writes(page, 'foods', 'PATCH')).toEqual([])
})

test('「X的＋品名＋份量」（v2.177）：X 是記過的店家才記店家；份量字不影響找、勾了是同一樣（不學別名）；AI 鈕送的是店名以外的原字', async ({ page }) => {
  await open(page, FIXTURE, { intakePersist: true })
  // 全家是記過的店家：拆成店名＋品名，AI 送「炸排骨便當一個」
  await box(page).fill('全家的炸排骨便當一個')
  await expect(aiBtn(page)).toHaveText('用 AI 估「炸排骨便當一個」')
  await pickFood(sheet(page), '炸排骨便當')
  await expect(card(page)).not.toContainText('照炸排骨便當算')
  await addBtn(page).click()
  await expect.poll(async () => (await intakeRows(page)).map((r) => [r.food_id, r.name, r.vendor, r.kcal])).toEqual([[24, null, '全家', 820]])
  // 阿明不是記過的店家：不記店家，也不學別名
  await reopen(page)
  await box(page).fill('阿明的炸排骨便當一個')
  await expect(aiBtn(page)).toHaveText('用 AI 估「阿明的炸排骨便當一個」')
  await pickFood(sheet(page), '炸排骨便當')
  await addBtn(page).click()
  await expect.poll(async () => (await intakeRows(page)).map((r) => [r.food_id, r.name ?? null, r.vendor ?? null])).toEqual([[24, null, '全家'], [24, null, null]])
  expect(await writes(page, 'foods', 'PATCH')).toEqual([])
})

test('故事三改 v2.179：打「春陽 冬瓜檸檬」勾冬瓜茶 → 不再代替：紀錄沒有自己的品名、店家＝春陽、熱量照冬瓜茶，冬瓜茶多一個叫法「冬瓜檸檬」；之後打「春陽」冬瓜茶一列、再打「冬瓜檸檬」它排第一', async ({ page }) => {
  await open(page, NO_WINTER, { intakePersist: true })
  await box(page).fill('春陽 冬瓜檸檬')
  await expect(aiBtn(page)).toHaveText('用 AI 估「冬瓜檸檬」')
  await addFood(sheet(page), '冬瓜茶')
  await expect(meal(page).first().locator('.mr-nm')).toHaveText('冬瓜茶春陽')
  await expect(meal(page).first()).not.toContainText('照冬瓜茶算')
  await addBtn(page).click()
  await expect.poll(async () => (await intakeRows(page)).map((r) => [r.food_id, r.name, r.vendor, r.kcal])).toEqual([[22, null, '春陽', 130]])
  await expect.poll(() => writes(page, 'foods', 'PATCH')).toEqual([{ aliases: ['冬瓜檸檬'] }])
  await reopen(page)
  await box(page).fill('春陽')
  await expect(hit(page, '冬瓜茶')).toHaveCount(1)
  await pickFood(sheet(page), '冬瓜茶')
  await expect(card(page).locator('.fr-vd')).toHaveText('春陽')
  await box(page).fill('冬瓜檸檬')
  // 排第一＝頂端卡
  await expect(cardName(sheet(page), '冬瓜茶')).toHaveText('冬瓜茶')
  await expect(card(page).locator('.pc-aka')).toContainText('也叫 冬瓜檸檬')
})

test('舊紀錄的品名（以前代替記的「排骨飯」）併進食物那一列：打「排骨飯」只有炸排骨便當一列、排第一、小字「也叫 排骨飯」；點了不寫品名、學成叫法（v2.179）', async ({ page }) => {
  const OLD = { ...FIXTURE, history: [rec('2026-11-23', 'dinner', 24, { name: '排骨飯' }), ...HISTORY] } as unknown as typeof FIX
  // 不開 intakePersist：stub 那時回的是這次寫進去的紀錄，不是 fixture 的舊紀錄
  await open(page, OLD)
  await box(page).fill('排骨飯')
  await expect(resultNames(sheet(page))).toHaveCount(1)
  await expect(cardName(sheet(page), '炸排骨便當')).toHaveText('炸排骨便當')
  await expect(card(page).locator('b.hl')).toHaveCount(0)
  await expect(card(page).locator('.pc-aka')).toContainText('也叫 排骨飯')
  await addFood(sheet(page), '炸排骨便當')
  const row = meal(page).first()
  await expect(row.locator('.mr-nm')).toHaveText('炸排骨便當')
  await expect(row.locator('.mr-sub')).not.toContainText('照炸排骨便當算')
  await addBtn(page).click()
  await expect.poll(async () => (await intakeRows(page)).map((r) => [r.food_id, r.name, r.kcal])).toEqual([[24, null, 820]])
  await expect.poll(() => writes(page, 'foods', 'PATCH')).toEqual([{ aliases: ['排骨飯'] }])
})

test('框裡第一段被當成店名時，框下看得到「在 早上 買」；按掉（不是店名）就整串當品名，勾拿鐵不記店家、也不學「早上 拿鐵」這個叫法（含空白會變成「店家 品名」別名，v2.179 review）', async ({ page }) => {
  await open(page)
  await box(page).fill('早上 拿鐵')
  const chip = sheet(page).locator('.store-chip')
  await expect(chip).toContainText('在 早上 買')
  await expect(aiBtn(page)).toHaveText('用 AI 估「拿鐵」')
  await chip.getByRole('button', { name: '不是店名：早上' }).click()
  await expect(chip).toHaveCount(0)
  await expect(aiBtn(page)).toHaveText('用 AI 估「早上 拿鐵」')
  await expect(box(page)).toBeFocused()
  await pickFood(sheet(page), /^拿鐵/)
  await addBtn(page).click()
  const [row] = await intakeRows(page)
  expect(row.food_id).toBe(18)
  expect(row).not.toHaveProperty('vendor')
  // 叫法在加入成功後才送：等 sheet 收起（加入成功）再看
  await expect(sheet(page)).toHaveCount(0)
  expect(await writes(page, 'foods', 'PATCH')).toEqual([])
})

test('條件字放前面（「大杯 拿鐵」）不當店名：框下沒有「在 大杯 買」，整串是品名；勾拿鐵不記店家、不學叫法（review 第二輪）', async ({ page }) => {
  await open(page)
  await box(page).fill('大杯 拿鐵')
  await expect(aiBtn(page)).toHaveText('用 AI 估「大杯 拿鐵」')
  await expect(sheet(page).locator('.store-chip')).toHaveCount(0)
  await pickFood(sheet(page), /^拿鐵/)
  await addBtn(page).click()
  const [row] = await intakeRows(page)
  expect(row.food_id).toBe(18)
  expect(row).not.toHaveProperty('vendor')
  // 叫法在加入成功後才送：等 sheet 收起（加入成功）再看
  await expect(sheet(page)).toHaveCount(0)
  expect(await writes(page, 'foods', 'PATCH')).toEqual([])
})

test('只打店名（「全家」）：列那家的東西（店家對到的、在那家記過的），沒有「用 AI 估『全家』」', async ({ page }) => {
  await open(page)
  await box(page).fill('全家')
  await expect(hit(page, '無糖豆漿')).toHaveCount(1)
  await expect(sheet(page).locator('.ai-card')).toHaveCount(0)
})

test('整組裡有一樣已經在這一餐：整組只列、只加還沒有的那幾樣，不重複', async ({ page }) => {
  await open(page)
  await addFood(sheet(page), '雞胸餐盒')
  // 這一餐有東西、框空著：不預選，整組回到清單，只剩還沒加的那樣
  const combo = sheet(page).locator('.find-row[data-key="combo:last"]')
  await expect(combo).toContainText('上次晚餐：無糖豆漿')
  await combo.click()
  await expect(cardName(sheet(page), '無糖豆漿')).toHaveText('無糖豆漿')
  await sheet(page).locator('.pick-more-btn').click()
  await expect(meal(page).locator('.mr-nm')).toHaveText([/雞胸餐盒/, /無糖豆漿/])
  await expect(combo).toHaveCount(0)
  // 再加一樣：焦點回框，接著找下一樣
  await expect(box(page)).toBeFocused()
})

test('焦點接手：只記熱量選了一檔（面板收起）→ 剛多的那一列；進食品庫 → 返回鈕；回來 → 工具列的「食品庫」', async ({ page }) => {
  await open(page)
  await sheet(page).locator('.log-tool', { hasText: '只記熱量' }).click()
  await sheet(page).locator('.kcal-panel .est-tier', { hasText: '吃得簡單' }).click()
  await expect(meal(page).first().locator('.mr-head')).toBeFocused()
  await sheet(page).locator('.log-tool', { hasText: '食品庫' }).click()
  await expect(sheet(page).locator('.libp-head .back-btn')).toBeFocused()
  await sheet(page).locator('.libp-head .back-btn').click()
  await expect(sheet(page).locator('.log-tool', { hasText: '食品庫' })).toBeFocused()
})

test('食品庫頁：從搜尋記了店名的那一樣也是 ✓，不重複加；按 ✓ 拿掉', async ({ page }) => {
  await open(page)
  await box(page).fill('全家 茶葉蛋')
  await addFood(sheet(page), '茶葉蛋')
  await sheet(page).locator('.log-tool', { hasText: '食品庫' }).click()
  const egg = libRow(page, '茶葉蛋')
  await expect(egg).toHaveAttribute('aria-pressed', 'true')
  await egg.click()
  await expect(egg).toHaveAttribute('aria-pressed', 'false')
  await sheet(page).locator('.libp-head .back-btn').click()
  await expect(sheet(page).locator('.meal-sect')).toHaveCount(0)
})

test('按「用 AI 估」才送、送的是去掉店名的那段；估好那一列同一種長相、小字「AI 估 · 蛋白」；加入後食品庫多一筆（粗估），打的跟 AI 名不同時是別名，店名只在紀錄上（AC 5）', async ({ page }) => {
  await open(page, NO_WINTER)
  await setEstimate(page, { mode: 'ok', body: est('冬瓜檸檬', 210, 1), delayMs: 400 })
  await box(page).fill('春陽 冬檸')
  await aiBtn(page).click()
  await expect(box(page)).toHaveValue('')
  await expect(sheet(page).locator('.meal-row.est.busy')).toContainText('冬檸')
  await expect(addBtn(page)).toBeDisabled()
  expect(await estimateCalls(page)).toEqual(['冬檸'])
  const row = meal(page).first()
  await expect(row.locator('.mr-sub')).toHaveText('AI 估 170–250 · 蛋白 1g')
  await expect(row.locator('.mr-nm')).toContainText('冬瓜檸檬')
  await expect(row.locator('.mr-vd')).toHaveText('春陽')
  // 一句話只回一樣：自己展開
  await expect(row.locator('.mr-body')).toBeVisible()
  await addBtn(page).click()
  await expect.poll(() => writes(page, 'foods')).toEqual([{ name: '冬瓜檸檬', vendor: null, kcal: 210, protein: 1, fat: 0, carb: 40, verified: false, aliases: ['冬檸'] }])
  const rows = await intakeRows(page)
  expect(rows.map((r) => [r.food_id, r.vendor, r.name, r.kcal])).toEqual([[999, '春陽', null, 210]])
})

test('AI 估：食品庫已有同名的不另建，照 AI 數字記、打的叫法加到那一筆（AC 5）', async ({ page }) => {
  await open(page)
  // 食品庫的冬瓜檸檬是清心的、這次沒打店名：AI 回的同名不自動換（v2.154 H1），存的時候照同名不另建
  // （打的字不用「大杯」：大杯是沒調的條件字，收叫法前會拿掉，使用者 2026-12-04）
  await setEstimate(page, { mode: 'ok', body: est('冬瓜檸檬', 200) })
  await box(page).fill('冬瓜檸檬特調')
  await aiBtn(page).click()
  await expect(meal(page).first().locator('.mr-sub')).toHaveText('AI 估 160–240 · 蛋白 0g')
  await expect(meal(page).first().locator('.mr-near')).toContainText('食品庫有「清心 冬瓜檸檬」170 卡')
  await addBtn(page).click()
  await expect.poll(async () => (await intakeRows(page)).map((r) => [r.food_id, r.kcal])).toEqual([[21, 200]])
  expect(await writes(page, 'foods')).toEqual([])
  await expect.poll(() => writes(page, 'foods', 'PATCH')).toEqual([{ aliases: ['冬瓜檸檬特調'] }])
})

test('AI 估算中：標題、底部那行、停用原因是同一個數；卡數只算估好的，鈕不寫數字（v2.194 F18）', async ({ page }) => {
  await open(page)
  await box(page).fill('茶葉蛋')
  await addFood(sheet(page), '茶葉蛋')
  await setEstimate(page, { mode: 'ok', body: est('鹽酥雞', 500, 20), delayMs: 1500 })
  await box(page).fill('鹽酥雞')
  await aiBtn(page).click()
  await expect(sheet(page).locator('.meal-sect h3')).toHaveText('晚餐已加 · 2 樣 估好的 70 卡（1 樣估算中）')
  await expect(sheet(page).locator('.pick-line .sub')).toHaveText(/^2 樣 · 估好的 70 卡（1 樣估算中）/)
  // 畫面寫「卡」、讀屏寫「大卡」（DESIGN「熱量單位」）
  await expect(sheet(page).locator('.pick-line')).toHaveAttribute('aria-label', /^2 樣，估好的 70 大卡（1 樣估算中），/)
  await expect(sheet(page).locator('.pick-hint')).toHaveText('還有 1 樣估算中')
  await expect(addBtn(page)).toHaveText('記下晚餐')
  await expect(addBtn(page)).toBeDisabled()
  // 估好了：回到「N 樣 K 卡」
  await expect(sheet(page).locator('.meal-sect h3')).toHaveText('晚餐已加 · 2 樣 570 卡')
  await expect(sheet(page).locator('.pick-line')).toHaveAttribute('aria-label', /^2 樣，570 大卡，/)
  await expect(sheet(page).locator('.pick-hint')).toHaveCount(0)
  await expect(addBtn(page)).toHaveText('記下晚餐 · 570')
})

test('估不出來：那列寫原因＋重試；加入停用、底部寫「還有 1 樣沒估好」；重試成功就能加入（AC 6）', async ({ page }) => {
  await open(page)
  await setEstimate(page, { mode: 'fail' })
  await box(page).fill('鹽酥雞')
  await aiBtn(page).click()
  const row = sheet(page).locator('.meal-row.est')
  await expect(row.locator('[role="alert"]')).toHaveText('AI 沒回應，估不出來')
  await expect(sheet(page).locator('.pick-hint')).toHaveText('還有 1 樣沒估好')
  await expect(addBtn(page)).toBeDisabled()
  await setEstimate(page, { mode: 'ok', body: est('鹽酥雞', 500, 20) })
  await row.getByRole('button', { name: '重試估鹽酥雞' }).click()
  await expect(meal(page).first().locator('.mr-sub')).toHaveText('AI 估 460–540 · 蛋白 20g')
  await expect(sheet(page).locator('.pick-hint')).toHaveCount(0)
  await expect(addBtn(page)).toBeEnabled()
})

test('這一餐每一列點了原地展開，一次只開一列；最下面「拿掉」（AC 7）', async ({ page }) => {
  await open(page)
  await addFood(sheet(page), '香蕉')
  await addFood(sheet(page), '雞胸餐盒')
  const [a, b] = [meal(page).nth(0), meal(page).nth(1)]
  await a.locator('.mr-head').click()
  await expect(a.locator('.mr-body')).toBeVisible()
  await b.locator('.mr-head').click()
  await expect(b.locator('.mr-body')).toBeVisible()
  await expect(a.locator('.mr-body')).toHaveCount(0)
  await expect(sheet(page).locator('.mr-body')).toHaveCount(1)
  // 份量改 2（「1 份」那顆字點開是份數膠囊）：列上熱量跟著變
  await tok(b, '份量').click()
  await pickQty(b, '2')
  await expect(b.locator('.mr-kc')).toHaveText('760')
  await expect(tok(b, '份量')).toHaveText('2 份')
  // 食品庫的列：「拿掉」直接在底部那一行（沒有 ⋯）
  await expect(more(b)).toHaveCount(0)
  await b.getByRole('button', { name: '拿掉雞胸餐盒' }).click()
  await expect(meal(page)).toHaveCount(1)
  // 拿掉了：清單那列不再是「已加」，又能選
  await expect(pickRow(sheet(page), '雞胸餐盒')).toBeEnabled()
  await expect(pickRow(sheet(page), '雞胸餐盒')).not.toContainText('已加')
})

test('這一餐的食品庫列點開有份量微調（飲料中杯），寫入調整後的單份與 mods', async ({ page }) => {
  await open(page)
  await addFood(sheet(page), '無糖豆漿')
  await meal(page).first().locator('.mr-head').click()
  await tok(meal(page).first(), '杯型').click()
  await opt(meal(page).first(), '中杯').click()
  await expect(tok(meal(page).first(), '杯型')).toHaveText('中杯')
  await addBtn(page).click()
  const [row] = await intakeRows(page)
  expect(row.mods).toEqual(['cup:m'])
  expect(Number(row.kcal)).toBeLessThan(90)
})

test('只記熱量：工具列那格原地展開三檔＋自己打，選了這一餐多一列、面板收起（AC 8）', async ({ page }) => {
  await open(page)
  const tool = sheet(page).locator('.log-tool', { hasText: '只記熱量' })
  await tool.click()
  await expect(tool).toHaveAttribute('aria-expanded', 'true')
  const panel = sheet(page).locator('.kcal-panel')
  await expect(panel.locator('.est-tier')).toHaveText([/吃得簡單.*約 400.*麵包、飯糰/, /一般正餐.*約 700.*便當、麵/, /吃很多.*約 1000.*聚餐、吃到飽/])
  await panel.locator('.est-tier', { hasText: '一般正餐' }).click()
  await expect(panel).toHaveCount(0)
  await expect(meal(page).first()).toContainText('晚餐（一般正餐）')
  await expect(meal(page).first().locator('.mr-sub')).toContainText('只記熱量')
  await tool.click()
  await sheet(page).getByLabel('自己打').fill('450')
  await sheet(page).getByRole('button', { name: '記這個' }).click()
  await expect(meal(page)).toHaveCount(2)
  await expect(meal(page).nth(1).locator('.mr-kc')).toHaveText('450')
  await addBtn(page).click()
  // 只記熱量的不建食物（段 2 乙）：直接寫紀錄，food_id 空、品名照預設名規則（不可為空）、類型留空
  await expect.poll(async () => (await intakeRows(page)).length).toBe(2)
  const rows = await intakeRows(page)
  expect(rows.map((r) => [r.food_id, r.kcal, 'category' in r])).toEqual([[null, 700, false], [null, 450, false]])
  expect(rows[0].name).toBe('晚餐（一般正餐）')
  expect(String(rows[1].name ?? '').trim(), '自己打的那一列也要有品名').not.toBe('')
  expect(await writes(page, 'foods'), '只記熱量的不該建食物').toEqual([])
})

test('食品庫頁：照類型分組、可搜尋、＋ 勾；底部「加 N 樣，回到晚餐」回來那幾樣在這一餐；最上面新增食物打開原本的表單（AC 9）', async ({ page }) => {
  await open(page)
  await sheet(page).locator('.log-tool', { hasText: '食品庫' }).click()
  await expect(sheet(page).locator('.sheet-title')).toHaveText('食品庫')
  await expect(sheet(page).locator('h3.sect-lb')).toContainText(['便當', '健康餐盒', '飲料'])
  await libRow(page, '炸排骨便當').click()
  await sheet(page).getByLabel('找食品庫').fill('茶葉')
  await expect(sheet(page).locator('.find-row')).toHaveCount(1)
  await libRow(page, '茶葉蛋').click()
  await expect(sheet(page).locator('.pick-bar-btn')).toHaveText('加 2 樣，回到晚餐')
  await sheet(page).locator('.pick-bar-btn').click()
  await expect(meal(page).locator('.mr-nm')).toHaveText([/炸排骨便當/, /茶葉蛋/])
  await sheet(page).locator('.log-tool', { hasText: '食品庫' }).click()
  await sheet(page).getByRole('button', { name: '新增食物（自己填營養標示）' }).click()
  await expect(sheet(page).locator('.sheet-title')).toHaveText('新增食物')
  await expect(sheet(page).locator('#f-name')).toBeVisible()
})

test('sheet 開著時整頁不回彈、關掉恢復（v2.176：清單短到捲不動時 iOS 把整頁拉一下又彈回）', async ({ page }) => {
  /* 這版 Playwright WebKit（Windows）不支援 overscroll-behavior（CSS.supports 回 false、宣告被丟掉），驗不到值、也讀不到宣告。
     這條只守兩件事：規則還在（選擇器字串）、它的選擇器在 sheet 開關時跟著切；**宣告改成別的值這裡抓不到**，iOS 的效果交給真機（review） */
  const on = () => page.evaluate(() => document.documentElement.matches(':has(.spring-sheet)'))
  await openAppAt(page, DAY, {}, FIXTURE, '19:30:00')
  expect(await on(), '平常頁面照留回彈').toBe(false)
  await page.click('button.cta')
  await expect(sheet(page)).toBeVisible()
  expect(await on()).toBe(true)
  await sheet(page).getByRole('button', { name: '關閉' }).click()
  await expect(sheet(page)).toHaveCount(0)
  expect(await on()).toBe(false)
  // 規則本身在：選擇器就是上面這個
  expect(await page.evaluate(() => [...document.styleSheets].some((ss) => [...ss.cssRules].some((r) => r instanceof CSSStyleRule && r.selectorText.includes('html:has(.spring-sheet)'))))).toBe(true)
})

test('同名的店家別名（v2.175）：記一筆搜尋只出一列「蒜泥白肉便當」（沒打店名不帶別名的店家，v2.179）；食品庫頁也搜得到它（review：曾被過濾掉）', async ({ page }) => {
  const PORK = food(154, '蒜泥白肉便當', null, 942, 35, '便當', ['親子園食堂 蒜泥白肉便當'])
  await open(page, { ...FIXTURE, foods: [...FOODS, PORK] } as unknown as typeof FIX)
  await box(page).fill('蒜泥白肉')
  const rows = hit(page, '蒜泥白肉便當')
  await expect(rows).toHaveCount(1)
  // 只有它一樣、在頂端卡上：卡上有店家才會有灰字（列上不放 .fr-vd，那邊驗不到）
  await expect(cardName(sheet(page), '蒜泥白肉便當')).toHaveCount(1)
  await expect(card(page).locator('.fr-vd')).toHaveCount(0)
  await expect(card(page)).not.toContainText('親子園食堂')
  await box(page).fill('')
  await sheet(page).locator('.log-tool', { hasText: '食品庫' }).click()
  await sheet(page).getByLabel('找食品庫').fill('蒜泥白肉')
  await expect(sheet(page).locator('.find-row', { hasText: '蒜泥白肉便當' })).toHaveCount(1)
  await expect(sheet(page).locator('.find-empty')).toHaveCount(0)
})

test('一樣東西一列（v2.179，真機截圖）：搜「油雞腿」燒臘油雞腿便當一列在前、滷／炸雞腿便當各一列在後，只對到「雞腿」的麥當勞、AOZA 不出；搜「滷雞腿飯」滷雞腿便當一列、小字也叫；店家一律灰字', async ({ page }) => {
  const LEG = [
    food(200, '炭燒醬烤雞腿堡', '麥當勞', 510, 25, '速食'),
    food(201, '嫩煎雞腿排早午餐拼盤', 'AOZA', 780, 35, '早餐店'),
    food(145, '滷雞腿便當', null, 885, 40, '便當', ['日光食堂 滷雞腿飯', '楓之味食堂 滷雞腿飯']),
    food(146, '炸雞腿便當', null, 980, 38, '便當', ['本便當 炸雞腿飯']),
    food(155, '燒臘油雞腿便當', null, 900, 42, '便當', ['十八燒 油雞腿飯']),
  ]
  // 以前代替記的「油雞腿飯 · 十八燒」：搜尋時併進燒臘油雞腿便當那一列
  const SHOT_FIX = { ...FIXTURE, foods: [...FOODS, ...LEG], history: [rec('2026-11-23', 'lunch', 155, { name: '油雞腿飯', vendor: '十八燒' }), ...HISTORY] } as unknown as typeof FIX
  await open(page, SHOT_FIX)
  await box(page).fill('油雞腿')
  const names = resultNames(sheet(page))
  await expect(names).toHaveCount(3)
  // 排第一＝頂端卡
  await expect(names.first()).toHaveText('燒臘油雞腿便當')
  await expect(cardName(sheet(page), '燒臘油雞腿便當')).toHaveCount(1)
  for (const n of ['燒臘油雞腿便當', '滷雞腿便當', '炸雞腿便當']) await expect(hit(page, n)).toHaveCount(1)
  await expect(sheet(page).locator('.pick-card, .find-row').filter({ hasText: /麥當勞|AOZA|雞腿堡|早午餐/ })).toHaveCount(0)
  await box(page).fill('滷雞腿飯')
  const braised = hit(page, '滷雞腿便當')
  await expect(braised).toHaveCount(1)
  await expect(cardName(sheet(page), '滷雞腿便當')).toHaveText('滷雞腿便當')
  await expect(card(page).locator('.pc-aka')).toContainText('也叫 滷雞腿飯')
  await expect(card(page).locator('.fr-vd')).toHaveCount(0)
  // 條件字（使用者 2026-12-04）：打「去皮滷雞腿便當」找滷雞腿便當，卡上的微調是會記的「去皮」、熱量照去皮算
  await box(page).fill('去皮滷雞腿便當')
  await expect(cardName(sheet(page), '滷雞腿便當')).toHaveText('滷雞腿便當')
  await expect(card(page).locator('.mt-tok')).toContainText(['去皮'])
  await expect(card(page).locator('.pc-kc b')).not.toHaveText('885')
  // 打店名＋品名：那家的店名灰字，排最前
  await box(page).fill('日光食堂 滷雞腿')
  await expect(cardName(sheet(page), '滷雞腿便當')).toHaveText('滷雞腿便當')
  await expect(card(page).locator('.fr-vd')).toHaveText('日光食堂')
  // 打了店名就只列那家的東西（使用者 2026-12-04）：別家的雞腿便當不出
  await expect(names).toHaveCount(1)
  await addFood(sheet(page), '滷雞腿便當')
  // 打了別家的店名：只看記成那家的這一樣，還沒加（預選在卡上）；再加一樣另加一樣記成那家（review）
  await box(page).fill('楓之味食堂 滷雞腿')
  await expect(cardName(sheet(page), '滷雞腿便當')).toHaveCount(1)
  await expect(card(page).locator('.fr-vd')).toHaveText('楓之味食堂')
  await addFood(sheet(page), '滷雞腿便當')
  await expect(sheet(page).locator('.meal-rows > li')).toHaveCount(2)
  // 這一餐已經有滷雞腿便當（記成日光食堂、楓之味食堂），再搜不帶店名的「滷雞腿」那一列也是已加（一樣東西一列，使用者 2026-12-04）
  await box(page).fill('滷雞腿')
  const row = pickRow(sheet(page), '滷雞腿便當')
  await expect(row).toContainText('已加')
  // 先選好一個：已加的列不能點（以前「再按一次＝拿掉」取消，拿掉在這一餐那兩列）
  await expect(row).toBeDisabled()
  await expect(cardName(sheet(page), '滷雞腿便當')).toHaveCount(0)
  await expect(sheet(page).locator('.meal-rows > li')).toHaveCount(2)
})

test('搭配卡：正餐已經在這一餐（頂端卡空著）也出；點了進這一餐、有飲料後不出（AC 10）', async ({ page }) => {
  await open(page)
  await addFood(sheet(page), '雞胸餐盒')
  await expect(card(page)).toHaveCount(0)
  const pair = sheet(page).locator('.pair-card')
  await expect(pair.locator('.pair-chip')).toHaveText([/無糖豆漿 · 全家\s*90/, /香蕉\s*105/])
  await pair.locator('.pair-chip', { hasText: '無糖豆漿' }).click()
  await expect(meal(page).locator('.mr-nm')).toHaveText([/雞胸餐盒/, /無糖豆漿/])
  await expect(pair).toHaveCount(0)
  await expect(card(page)).toHaveCount(0)
  await addBtn(page).click()
  await expect.poll(async () => (await intakeRows(page)).map((r) => r.food_id)).toEqual([11, 15])
})

test('搭配卡：這一餐有正餐類、沒有飲料時出，列一起吃過、放得進剩下額度的飲料點心；加了飲料後不出（AC 10）', async ({ page }) => {
  await open(page)
  // 剛打開預選的是上次整組（雞胸餐盒＋無糖豆漿），已經有飲料
  await expect(sheet(page).locator('.pair-card')).toHaveCount(0)
  // 頂端卡選的那樣也算進「有沒有正餐」（先選好一個）：只選雞胸餐盒、還沒加進這一餐就出
  await pickFood(sheet(page), '雞胸餐盒')
  await expect(meal(page)).toHaveCount(0)
  const pair = sheet(page).locator('.pair-card')
  await expect(pair.locator('.pair-head')).toContainText('要不要來杯飲料、點心？')
  await expect(pair.locator('.pair-room')).toHaveText(/^還剩 \d+ 卡$/)
  await expect(pair.locator('.pair-chip')).toHaveText([/無糖豆漿 · 全家\s*90/, /香蕉\s*105/])
  // 點了直接進已加，頂端卡的雞胸餐盒還在；記下兩樣一起寫
  await pair.locator('.pair-chip', { hasText: '無糖豆漿' }).click()
  await expect(meal(page)).toHaveCount(1)
  await expect(meal(page).first()).toContainText('無糖豆漿')
  await expect(cardName(sheet(page), '雞胸餐盒')).toHaveCount(1)
  await expect(pair).toHaveCount(0)
  await addBtn(page).click()
  await expect.poll(async () => (await intakeRows(page)).map((r) => r.food_id)).toEqual([15, 11])
})

test('打半份（「麵線糊半碗」，v2.177）：AI 估好的只記這一次，不建食物（段 2 乙）——紀錄 food_id 空、自帶品名與 AI 估回的類型（AI 對半份給的是半份的數字，prereg-v5 沒過）', async ({ page }) => {
  await open(page)
  const body = est('麵線糊', 130, 4)
  await setEstimate(page, { mode: 'ok', body: { items: body.items.map((i) => ({ ...i, category: '麵食' })) } })
  await box(page).fill('大和麵食館 麵線糊半碗')
  await aiBtn(page).click()
  await expect(meal(page).first()).toContainText('麵線糊')
  await addBtn(page).click()
  await expect.poll(async () => (await intakeRows(page)).length).toBe(1)
  const [r] = await intakeRows(page)
  expect([r.food_id, r.name, r.category, r.kcal, r.vendor]).toEqual([null, '麵線糊', '麵食', 130, '大和麵食館'])
  expect(await writes(page, 'foods'), '半份不該建食物').toEqual([])
})

test('打半份、食品庫已有同名（一碗 260，v2.177 review）：不換成食品庫那一碗，照 AI 的半碗數字記、掛到那一筆，食品庫不動', async ({ page }) => {
  const NOODLE = food(166, '麵線糊', null, 260, 8, '麵食')
  await open(page, { ...FIXTURE, foods: [...FOODS, NOODLE] } as unknown as typeof FIX, { intakePersist: true })
  await setEstimate(page, { mode: 'ok', body: est('麵線糊', 130, 4) })
  await box(page).fill('麵線糊半碗')
  await aiBtn(page).click()
  await expect(meal(page).first().locator('.mr-kc')).toHaveText('130')
  await addBtn(page).click()
  await expect.poll(async () => (await intakeRows(page)).map((r) => [r.food_id, r.kcal])).toEqual([[166, 130]])
  expect(await writes(page, 'foods')).toEqual([])
  expect(await writes(page, 'foods', 'PATCH')).toEqual([])
})

test('不對？跟 AI 說：送那一段＋目前的估算＋修正字，只換那一列；加入失敗按重試，已經存好的食物不再存一次', async ({ page }) => {
  await open(page, NO_WINTER)
  await setEstimate(page, { mode: 'ok', body: est('冬瓜檸檬', 210) })
  await box(page).fill('冬瓜檸檬')
  await aiBtn(page).click()
  const row = meal(page).first()
  await row.getByRole('button', { name: '不對？跟 AI 說' }).click()
  await page.evaluate(() => ((window as unknown as StubWindow).__estimateFix = { mode: 'ok', body: { items: [{ name: '冬瓜檸檬', kcal: 150, kcal_low: 120, kcal_high: 180, protein_g: 0, fat_g: 0, carb_g: 37, assumption: '微糖' }] } }))
  await row.getByLabel('跟 AI 說冬瓜檸檬哪裡不對').fill('微糖')
  await row.getByRole('button', { name: '重估' }).click()
  await expect(row.locator('.mr-kc')).toHaveText('150')
  const sent = await page.evaluate(() => (window as unknown as StubWindow).__estimateFixCalls[0])
  expect(sent).toMatchObject({ mode: 'estimate-fix', text: '冬瓜檸檬', fix: '微糖' })
  await page.evaluate(() => ((window as unknown as StubWindow).__failNext = { table: 'intake', method: 'POST' }))
  await addBtn(page).click()
  await expect(sheet(page).locator('.sheet-error')).toContainText('存不進去')
  await expect(addBtn(page)).toHaveText('重試')
  await addBtn(page).click()
  await expect(sheet(page)).toHaveCount(0)
  expect((await writes(page, 'foods')).length).toBe(1)
  expect((await writes(page, 'intake')).length).toBe(2)
})

/* 第三段（AI 依類型給微調，AC 14）：AI 回類型與它假設的條件；改條件由程式從反推的基準重算，不再叫 AI。 */
const lemonEst = (o: Record<string, unknown> = {}) => ({
  items: [{ name: '冬瓜檸檬', category: '飲料', mods: ['sweet:full'], kcal: 330, kcal_low: 280, kcal_high: 380, protein_g: 0, fat_g: 0, carb_g: 82, assumption: '大杯全糖', ...o }],
})

test('AI 估「春陽 冬瓜檸檬」回飲料、大杯、全糖：展開一句「大杯 全糖 ＋配料 1 份」、AI 估計的帶小太陽點；改微糖熱量當場變、不送請求、那顆的點不見；加入存基準與類型、紀錄記微糖（AC 14）', async ({ page }) => {
  await open(page, NO_WINTER)
  await setEstimate(page, { mode: 'ok', body: lemonEst() })
  await box(page).fill('春陽 冬瓜檸檬')
  await aiBtn(page).click()
  const row = meal(page).first()
  // 範圍在列頭小字；類型不寫（樣張乙）
  await expect(row.locator('.mr-sub')).toHaveText('AI 估 280–380 · 蛋白 0g')
  await expect(row.locator('.mt-tok .mt-pill')).toHaveText(['大杯', '全糖', '＋配料', '1 份'])
  await expect(tok(row, '杯型')).toHaveAccessibleName('杯型：大杯，AI 估計')
  await expect(tok(row, '甜度')).toHaveAccessibleName('甜度：全糖，AI 估計')
  await expect(tok(row, '配料')).toHaveAccessibleName('＋配料，沒加')
  await expect(row.locator('.mr-legend')).toHaveText('AI 估計')
  await expect(row.locator('.mr-kc')).toHaveText('330')
  await pickSweet(row, '微糖')
  // 150（大杯無糖）＋ 45 × 0.35 × 4 ＝ 213
  await expect(row.locator('.mr-kc')).toHaveText('213')
  await expect(tok(row, '甜度')).toHaveAccessibleName('甜度：微糖')
  await expect(tok(row, '甜度').locator('.mt-dot')).toHaveCount(0)
  // 不是 AI 給的樣子了：範圍拿掉
  await expect(row.locator('.mr-sub')).toHaveText('AI 估 · 蛋白 0g')
  await expect(tok(row, '杯型').locator('.mt-dot')).toHaveCount(1)
  await expect(row.locator('.mr-legend')).toHaveText('AI 估計')
  await more(row).click()
  await expect(row.getByLabel('一份幾卡', { exact: true })).toHaveValue('213')
  expect(await estimateCalls(page)).toEqual(['冬瓜檸檬'])
  expect(await page.evaluate(() => (window as unknown as StubWindow).__estimateFixCalls)).toEqual([])
  await addBtn(page).click()
  await expect.poll(() => writes(page, 'foods')).toEqual([{ name: '冬瓜檸檬', vendor: null, kcal: 150, protein: 0, fat: 0, carb: 37, verified: false, category: '飲料' }])
  const rows = await intakeRows(page)
  expect(rows.map((r) => [r.food_id, r.vendor, r.kcal, r.mods])).toEqual([[999, '春陽', 213, ['sweet:slight']]])
  // 已經有類型：不再送 AI 分類
  expect(await page.evaluate(() => (window as unknown as { __classifyCalls: unknown[] }).__classifyCalls)).toEqual([])
})

test('AI 說的類型沒有微調組（臭豆腐＝小吃）：沒有微調的字、沒有圖例，只有份數；範圍在小字', async ({ page }) => {
  await open(page)
  await setEstimate(page, { mode: 'ok', body: { items: [{ name: '臭豆腐', category: '小吃', mods: [], kcal: 480, kcal_low: 380, kcal_high: 600, protein_g: 22, fat_g: 30, carb_g: 28, assumption: '炸臭豆腐 6 塊' }] } })
  await box(page).fill('臭豆腐')
  await aiBtn(page).click()
  const row = meal(page).first()
  await expect(row.locator('.mr-sub')).toHaveText('AI 估 380–600 · 蛋白 22g')
  await expect(row.locator('.mr-body')).toBeVisible()
  // 只有份數那顆字、沒有 AI 估計的點與圖例
  await expect(row.locator('.mt-tok .mt-pill')).toHaveText(['1 份'])
  await expect(row.locator('.mr-legend')).toHaveCount(0)
  await addBtn(page).click()
  await expect.poll(async () => (await intakeRows(page)).map((r) => [r.kcal, r.mods])).toEqual([[480, undefined]])
})

test('AI 的數字跟它說的條件對不起來（全糖卻只有 100 卡）：基準夾成 0、顯示程式算的 180，微調照常；存基準、記條件', async ({ page }) => {
  await open(page, NO_WINTER)
  await setEstimate(page, { mode: 'ok', body: lemonEst({ kcal: 100, kcal_low: 80, kcal_high: 120, carb_g: 25 }) })
  await box(page).fill('冬瓜檸檬')
  await aiBtn(page).click()
  const row = meal(page).first()
  // 基準 0 ＋ 全糖 45 g × 4 ＝ 180；範圍撐開到包住它
  await expect(row.locator('.mr-kc')).toHaveText('180')
  await expect(row.locator('.mr-sub')).toHaveText('AI 估 80–180 · 蛋白 0g')
  await expect(tok(row, '甜度')).toHaveAccessibleName('甜度：全糖，AI 估計')
  await pickSweet(row, '微糖')
  // 0 ＋ 45 × 0.35 × 4 ＝ 63
  await expect(row.locator('.mr-kc')).toHaveText('63')
  await addBtn(page).click()
  await expect.poll(() => writes(page, 'foods')).toEqual([{ name: '冬瓜檸檬', vendor: null, kcal: 0, protein: 0, fat: 0, carb: 0, verified: false, category: '飲料' }])
  expect((await intakeRows(page)).map((r) => [r.kcal, r.mods])).toEqual([[63, ['sweet:slight']]])
})

test('AI 估：食品庫已有同名的（不是這次的基準）照 AI 數字記、不記條件', async ({ page }) => {
  await open(page)
  await setEstimate(page, { mode: 'ok', body: lemonEst() })
  await box(page).fill('冬瓜檸檬')
  await aiBtn(page).click()
  await expect(tok(meal(page).first(), '甜度')).toHaveAccessibleName('甜度：全糖，AI 估計')
  await addBtn(page).click()
  await expect.poll(async () => (await intakeRows(page)).map((r) => [r.food_id, r.kcal, r.mods])).toEqual([[21, 330, undefined]])
  expect(await writes(page, 'foods')).toEqual([])
})

test('AI 回的品名完全對到食品庫（沒店家的冬瓜茶）：換成那一筆、帶上 AI 的條件（半糖），照食品庫那一筆套條件記', async ({ page }) => {
  await open(page)
  await setEstimate(page, { mode: 'ok', body: lemonEst({ name: '冬瓜茶', mods: ['sweet:half'], kcal: 230, kcal_low: 200, kcal_high: 260, carb_g: 45 }) })
  await box(page).fill('冬瓜茶')
  await aiBtn(page).click()
  const row = meal(page).first()
  await expect(row.locator('.mr-sub')).toHaveText('食品庫 · 蛋白 0g')
  // 130（食品庫那一筆）＋ 45 × 0.55 × 4 ＝ 229
  await expect(row.locator('.mr-kc')).toHaveText('229')
  // 食品庫的列：一樣是一句話，但不標 AI 估計
  await expect(tok(row, '甜度')).toHaveAccessibleName('甜度：半糖')
  await expect(row.locator('.mt-dot')).toHaveCount(0)
  await expect(row.locator('.mr-legend')).toHaveCount(0)
  await addBtn(page).click()
  await expect.poll(async () => (await intakeRows(page)).map((r) => [r.food_id, r.kcal, r.mods])).toEqual([[22, 229, ['sweet:half']]])
  expect(await writes(page, 'foods')).toEqual([])
})

test('包裝飲料（飲料、沒回任何條件）：沒有微調的字、沒有圖例，照 AI 的數字存', async ({ page }) => {
  await open(page)
  await setEstimate(page, { mode: 'ok', body: lemonEst({ name: '可口可樂', mods: [], kcal: 140, kcal_low: 130, kcal_high: 150, carb_g: 35, assumption: '330 ml 一罐' }) })
  await box(page).fill('可口可樂')
  await aiBtn(page).click()
  const row = meal(page).first()
  await expect(row.locator('.mr-sub')).toHaveText('AI 估 130–150 · 蛋白 0g')
  await expect(row.locator('.mr-body')).toBeVisible()
  await expect(row.locator('.mt-tok .mt-pill')).toHaveText(['1 份'])
  await expect(row.locator('.mr-legend')).toHaveCount(0)
  await addBtn(page).click()
  await expect.poll(() => writes(page, 'foods')).toEqual([{ name: '可口可樂', vendor: null, kcal: 140, protein: 0, fat: 0, carb: 35, verified: false, category: '飲料' }])
  expect((await intakeRows(page)).map((r) => [r.kcal, r.mods])).toEqual([[140, undefined]])
})

test('一份幾卡：打字時微調組不收起；失焦後照現在的條件重新反推，再改條件從新的基準算', async ({ page }) => {
  await open(page, NO_WINTER)
  await setEstimate(page, { mode: 'ok', body: lemonEst() })
  await box(page).fill('冬瓜檸檬')
  await aiBtn(page).click()
  const row = meal(page).first()
  await pickSweet(row, '微糖')
  await expect(row.locator('.mr-kc')).toHaveText('213')
  await more(row).click()
  const kc = row.getByLabel('一份幾卡', { exact: true })
  await kc.fill('')
  await kc.pressSequentially('4')
  await expect(tok(row, '甜度')).toHaveCount(1)
  await kc.pressSequentially('26')
  await expect(tok(row, '甜度')).toHaveCount(1)
  await kc.blur()
  // 426 微糖 → 基準 426 − 63 ＝ 363；改全糖 ＝ 363 ＋ 180
  await pickSweet(row, '全糖')
  await expect(row.locator('.mr-kc')).toHaveText('543')
  await addBtn(page).click()
  await expect.poll(() => writes(page, 'foods')).toEqual([{ name: '冬瓜檸檬', vendor: null, kcal: 363, protein: 0, fat: 0, carb: expect.any(Number), verified: false, category: '飲料' }])
  expect((await intakeRows(page)).map((r) => [r.kcal, r.mods])).toEqual([[543, ['sweet:full']]])
})

test('「兩杯冬瓜檸檬」：AI 回一份的數字＋份數 2 → 列上 ×2、一份 330；改微糖一份變 213；加入記份數 2、一份 213、微糖，食物存一份的基準 150', async ({ page }) => {
  await open(page, NO_WINTER)
  await setEstimate(page, { mode: 'ok', body: { items: [{ ...lemonEst().items[0], qty: 2 }] } })
  await box(page).fill('兩杯冬瓜檸檬')
  await aiBtn(page).click()
  const row = meal(page).first()
  await expect(row.locator('.mr-qty')).toHaveText('×2')
  // 列上的熱量是合計（份數 × 一份），一份幾卡是一份的
  await expect(row.locator('.mr-kc')).toHaveText('660')
  await expect(tok(row, '份量')).toHaveText('2 份')
  await more(row).click()
  await expect(row.getByLabel('一份幾卡', { exact: true })).toHaveValue('330')
  await expect(sheet(page).getByRole('status')).toHaveText('估好了：冬瓜檸檬 ×2 660 卡')
  // 份數不是 1 不給「不對？跟 AI 說」（修正提示詞是照一份測的）；改回 1 份就有
  await expect(row.getByRole('button', { name: '不對？跟 AI 說' })).toHaveCount(0)
  await tok(row, '份量').click()
  await pickQty(row, '1')
  await expect(row.getByRole('button', { name: '不對？跟 AI 說' })).toBeVisible()
  await tok(row, '份量').click()
  await pickQty(row, '2')
  await expect(row.locator('.mr-qty')).toHaveText('×2')
  await pickSweet(row, '微糖')
  await expect(row.getByLabel('一份幾卡', { exact: true })).toHaveValue('213')
  await expect(row.locator('.mr-kc')).toHaveText('426')
  expect(await estimateCalls(page)).toEqual(['兩杯冬瓜檸檬'])
  await addBtn(page).click()
  // 講了份數的那段字不是品名的叫法：不學成別名
  await expect.poll(() => writes(page, 'foods')).toEqual([{ name: '冬瓜檸檬', vendor: null, kcal: 150, protein: 0, fat: 0, carb: 37, verified: false, category: '飲料' }])
  expect((await intakeRows(page)).map((r) => [r.qty, r.kcal, r.mods])).toEqual([[2, 213, ['sweet:slight']]])
})

test('「兩杯冬瓜茶」對到食品庫（沒店家）：換成那一筆、份數 2、帶 AI 的半糖，記份數 2、一份照食品庫套半糖', async ({ page }) => {
  await open(page)
  await setEstimate(page, { mode: 'ok', body: lemonEst({ name: '冬瓜茶', mods: ['sweet:half'], qty: 2, kcal: 230, kcal_low: 200, kcal_high: 260, carb_g: 45 }) })
  await box(page).fill('兩杯冬瓜茶')
  await aiBtn(page).click()
  const row = meal(page).first()
  await expect(row.locator('.mr-sub')).toHaveText('食品庫 · 蛋白 0g')
  await expect(tok(row, '甜度')).toHaveText('半糖')
  await expect(row.locator('.mr-qty')).toHaveText('×2')
  // 一份 130 ＋ 99 ＝ 229，兩份 458
  await expect(row.locator('.mr-kc')).toHaveText('458')
  await addBtn(page).click()
  await expect.poll(async () => (await intakeRows(page)).map((r) => [r.food_id, r.qty, r.kcal, r.mods])).toEqual([[22, 2, 229, ['sweet:half']]])
  expect(await writes(page, 'foods')).toEqual([])
  // 打的那段有份數：不學成冬瓜茶的別名
  expect(await writes(page, 'foods', 'PATCH')).toEqual([])
})

test('AI 的列按「改用」換成相近的食品庫那一筆：份數與現在選的條件一起帶過去；相近提示的卡數照條件算', async ({ page }) => {
  await open(page)
  // 食品庫的冬瓜檸檬是清心的、沒打店名：不自動換，出相近提示
  await setEstimate(page, { mode: 'ok', body: { items: [{ ...lemonEst().items[0], qty: 2 }] } })
  await box(page).fill('兩杯冬瓜檸檬')
  await aiBtn(page).click()
  const row = meal(page).first()
  // 清心那一筆 170 ＋ 全糖 180
  await expect(row.locator('.mr-near')).toContainText('食品庫有「清心 冬瓜檸檬」350 卡')
  await pickSweet(row, '微糖')
  // 170 ＋ 63
  await expect(row.locator('.mr-near')).toContainText('食品庫有「清心 冬瓜檸檬」233 卡')
  await row.getByRole('button', { name: '改用食品庫的清心 冬瓜檸檬' }).click()
  const lib = meal(page).first()
  await lib.locator('.mr-head').click()
  await expect(tok(lib, '甜度')).toHaveText('微糖')
  await expect(lib.locator('.mr-qty')).toHaveText('×2')
  await expect(lib.locator('.mr-kc')).toHaveText('466')
  await addBtn(page).click()
  await expect.poll(async () => (await intakeRows(page)).map((r) => [r.food_id, r.qty, r.kcal, r.mods])).toEqual([[21, 2, 233, ['sweet:slight']]])
  expect(await writes(page, 'foods')).toEqual([])
})

test('展開後一句話（樣張乙）：點一顆字下面出那一組、一次只開一排、再點收起；單選選了就收起、焦點回那顆字；配料可複選不收；Esc 只收那一排；「1 份」開份數膠囊；「⋯」裡是一份幾卡、假設、拿掉', async ({ page }) => {
  await open(page, NO_WINTER)
  await setEstimate(page, { mode: 'ok', body: lemonEst() })
  await box(page).fill('冬瓜檸檬')
  await aiBtn(page).click()
  const row = meal(page).first()
  const opts = row.locator('.mt-opts')
  await expect(opts).toHaveCount(0)
  await tok(row, '甜度').click()
  await expect(tok(row, '甜度')).toHaveAttribute('aria-expanded', 'true')
  await expect(opts).toHaveCount(1)
  await expect(opts).toHaveAttribute('aria-label', '甜度')
  await expect(row.locator('.mt-opt')).toHaveText(['無糖', '一分糖', '微糖', '半糖', '少糖', '全糖'])
  await expect(opt(row, '全糖')).toHaveAttribute('aria-pressed', 'true')
  // 換點杯型：還是只有一排，換成杯型那一排
  await tok(row, '杯型').click()
  await expect(opts).toHaveCount(1)
  await expect(row.locator('.mt-opt')).toHaveText(['大杯', '中杯'])
  await expect(tok(row, '甜度')).toHaveAttribute('aria-expanded', 'false')
  // 再點同一顆收起
  await tok(row, '杯型').click()
  await expect(opts).toHaveCount(0)
  // 單選：選了就收起、焦點回那顆字
  await pickSweet(row, '半糖')
  await expect(opts).toHaveCount(0)
  await expect(tok(row, '甜度')).toBeFocused()
  await expect(tok(row, '甜度')).toHaveText('半糖')
  // 配料可複選：點了留著
  await tok(row, '配料').click()
  await opt(row, '珍珠').click()
  await opt(row, '寒天').click()
  await expect(opts).toHaveCount(1)
  await expect(tok(row, '配料')).toHaveText('＋珍珠＋寒天')
  // Esc 只收這一排，sheet 不關，焦點回那顆字
  await opt(row, '寒天').press('Escape')
  await expect(opts).toHaveCount(0)
  await expect(sheet(page)).toBeVisible()
  await expect(tok(row, '配料')).toBeFocused()
  // 「1 份」開份數膠囊，點了就收
  await tok(row, '份量').click()
  await pickQty(row, '2')
  await expect(opts).toHaveCount(0)
  await expect(tok(row, '份量')).toHaveText('2 份')
  await expect(row.locator('.mr-qty')).toHaveText('×2')
  // 「⋯」：一份幾卡、AI 的假設、拿掉；再按收起
  const m = more(row)
  await expect(m).toHaveAccessibleName('更多：一份幾卡、AI 估計、拿掉')
  await expect(m).toHaveAttribute('aria-expanded', 'false')
  await expect(row.getByLabel('一份幾卡', { exact: true })).toHaveCount(0)
  await m.click()
  const panel = row.locator('.mr-more')
  await expect(panel.getByLabel('一份幾卡', { exact: true })).toBeVisible()
  await expect(panel.locator('.mr-assume')).toHaveText('AI 估計：大杯全糖')
  await expect(panel.getByRole('button', { name: '拿掉冬瓜檸檬' })).toBeVisible()
  await m.click()
  await expect(panel).toHaveCount(0)
  expect(await estimateCalls(page)).toEqual(['冬瓜檸檬'])
})

test('一句話的鍵盤與讀屏：打開一排焦點移到選中的那格；Esc 在字上、⋯ 上、一份幾卡框裡都只收那一塊、焦點回去、sheet 不關；打開的虛線字看得出開著', async ({ page }) => {
  await open(page, NO_WINTER)
  await setEstimate(page, { mode: 'ok', body: lemonEst() })
  await box(page).fill('冬瓜檸檬')
  await aiBtn(page).click()
  const row = meal(page).first()
  const opts = row.locator('.mt-opts')
  // 打開甜度：焦點到選中的「全糖」
  await tok(row, '甜度').click()
  await expect(opt(row, '全糖')).toBeFocused()
  // Esc 在字上（焦點回到字、那一排還開著時）：只收那一排
  await tok(row, '甜度').focus()
  await tok(row, '甜度').press('Escape')
  await expect(opts).toHaveCount(0)
  await expect(sheet(page)).toBeVisible()
  await expect(tok(row, '甜度')).toBeFocused()
  // 配料沒選：焦點到第一格；打開的虛線字是主藍框、深藍字
  await tok(row, '配料').click()
  await expect(opt(row, '珍珠')).toBeFocused()
  const pill = tok(row, '配料').locator('.mt-pill')
  expect(await pill.evaluate((el) => [getComputedStyle(el).color, getComputedStyle(el).borderTopStyle])).toEqual(['rgb(35, 74, 117)', 'solid'])
  await tok(row, '配料').click()
  // 份數那排：焦點到選中的那顆膠囊（不落在數字框，才不會跳鍵盤）
  await tok(row, '份量').click()
  await expect(row.locator('.mt-opts .qty-chip[aria-pressed="true"]')).toBeFocused()
  await tok(row, '份量').click()
  // ⋯：Esc 在鈕上、在一份幾卡框裡都只收那一塊，焦點回 ⋯
  const m = more(row)
  await m.click()
  await m.press('Escape')
  await expect(row.locator('.mr-more')).toHaveCount(0)
  await expect(sheet(page)).toBeVisible()
  await expect(m).toBeFocused()
  await m.click()
  await row.getByLabel('一份幾卡', { exact: true }).press('Escape')
  await expect(row.locator('.mr-more')).toHaveCount(0)
  await expect(sheet(page)).toBeVisible()
  await expect(m).toBeFocused()
})

test('iOS 收起時框還有焦點：先失焦再收——一份幾卡改了、按 ⋯ 收起（焦點不跟著走），再改條件從新的基準算；份數打「2.」收起再開是「2」', async ({ page }) => {
  await open(page, NO_WINTER)
  await setEstimate(page, { mode: 'ok', body: lemonEst() })
  await box(page).fill('冬瓜檸檬')
  await aiBtn(page).click()
  const row = meal(page).first()
  await pickSweet(row, '微糖')
  await more(row).click()
  await row.getByLabel('一份幾卡', { exact: true }).fill('426')
  // 照 iOS：點了鈕焦點不會移過去——用 DOM 的 click()，框的焦點留著
  await more(row).evaluate((el) => (el as HTMLElement).click())
  await expect(row.locator('.mr-more')).toHaveCount(0)
  // 426 微糖 → 基準 363；改全糖 363 ＋ 180
  await pickSweet(row, '全糖')
  await expect(row.locator('.mr-kc')).toHaveText('543')
  await tok(row, '份量').click()
  await openStepper(row)
  await row.locator('.mt-opts input').fill('2.')
  await tok(row, '份量').evaluate((el) => (el as HTMLElement).click())
  await expect(row.locator('.mt-opts')).toHaveCount(0)
  await tok(row, '份量').click()
  await expect(row.locator('.mt-opts .qty-chip[aria-pressed="true"]')).toHaveText('2')
})

test('修正框接在底部那一行下面；修正中份數那顆照樣能按（跟步進器同一個停用條件），微調的字停用；改過條件範圍拿掉、改回 AI 的又寫', async ({ page }) => {
  await open(page, NO_WINTER)
  await setEstimate(page, { mode: 'ok', body: lemonEst() })
  await box(page).fill('冬瓜檸檬')
  await aiBtn(page).click()
  const row = meal(page).first()
  await pickSweet(row, '微糖')
  await expect(row.locator('.mr-sub')).toHaveText('AI 估 · 蛋白 0g')
  await pickSweet(row, '全糖')
  await expect(row.locator('.mr-sub')).toHaveText('AI 估 280–380 · 蛋白 0g')
  await row.getByRole('button', { name: '不對？跟 AI 說' }).click()
  await expect(row.locator('.mr-foot + .est-fix')).toHaveCount(1)
  await page.evaluate(() => ((window as unknown as { __estimateFix: unknown }).__estimateFix = { mode: 'fail', delayMs: 1500 }))
  await row.getByLabel('跟 AI 說冬瓜檸檬哪裡不對').fill('半糖')
  await row.getByRole('button', { name: '重估' }).click()
  await expect(tok(row, '甜度')).toBeDisabled()
  // 不能用會等的 toBeEnabled：修正 1.5 秒後失敗、停用解除，等一下就會變綠——要在修正中當場量
  expect(await tok(row, '份量').isEnabled()).toBe(true)
  await expect(row.locator('.est-fix-in')).toHaveAttribute('aria-busy', 'true')
  await expect(row.locator('.est-fix-err')).toHaveText('修正沒成功，原本的估算還在')
})

/* ── 店家與店類（spec「食品庫地基重做」段 2 甲，v2.184）──
   可不可＝手搖飲、十八燒＝燒臘（stores 有列）；立京燒臘沒有列（店名含「燒臘」就算那一類），叉燒便當只在那裡記過。 */
const KIND_FOODS = [
  ...FOODS,
  food(30, '無糖拿鐵', '可不可', 120, 6, '飲料'),
  food(31, '燒臘油雞腿便當', null, 900, 42, '便當', ['十八燒 油雞腿飯']),
  food(32, '三寶飯', '十八燒', 950, 40, '便當'),
  food(33, '叉燒便當', null, 850, 35, '便當'),
]
const KIND_FIX = {
  ...FIXTURE,
  foods: KIND_FOODS,
  history: [rec('2026-11-23', 'lunch', 33, { vendor: '立京燒臘' }), ...HISTORY],
  stores: [{ name: '可不可', kind: '手搖飲' }, { name: '十八燒', kind: '燒臘' }],
} as unknown as typeof FIX
/** 搜尋結果的品名（頂端卡＋列） */
const rowNames = (page: Page) => resultNames(sheet(page))

test('打店類「手搖飲」：列得出無糖拿鐵（品名沒有那三個字，只有店類找得到）、別家的拿鐵不出；不出「在 X 買」；勾了紀錄不寫店家、不學叫法（段 2 甲）', async ({ page }) => {
  await open(page, KIND_FIX)
  await box(page).fill('手搖飲')
  await expect(rowNames(page)).toHaveText(['無糖拿鐵'])
  await expect(sheet(page).locator('.store-chip')).toHaveCount(0)
  // 灰字是食物本身的店家（店類不是店）；只有一樣，在頂端卡
  await expect(cardName(sheet(page), '無糖拿鐵')).toHaveCount(1)
  await expect(card(page).locator('.fr-vd')).toHaveText('可不可')
  await addBtn(page).click()
  await expect(sheet(page)).toHaveCount(0)
  const [row] = await intakeRows(page)
  expect(row.food_id).toBe(30)
  expect(row).not.toHaveProperty('vendor')
  expect(await writes(page, 'foods', 'PATCH')).toEqual([])
  expect(await writes(page, 'stores')).toEqual([])
})

test('打「十八燒」跟以前一樣只列那家的東西；打「燒臘」找得到只在「立京燒臘」記過的叉燒便當，照字找到的排前；「燒臘 雞腿」在那一類裡找、AI 送整串；勾了不寫店家（段 2 甲）', async ({ page }) => {
  await open(page, KIND_FIX)
  await box(page).fill('十八燒')
  await expect(sheet(page).locator('.store-chip')).toContainText('在 十八燒 買')
  await expect(rowNames(page)).toHaveCount(2)
  expect((await rowNames(page).allTextContents()).sort()).toEqual(['三寶飯', '燒臘油雞腿便當'])
  await box(page).fill('燒臘')
  // 照字找到的（品名有燒臘）在前，再接那一類店家的（十八燒的三寶飯、立京燒臘記過的叉燒便當），照吃得下排
  await expect(rowNames(page)).toHaveCount(3)
  const names = await rowNames(page).allTextContents()
  expect(names[0]).toBe('燒臘油雞腿便當')
  expect(names.slice(1).sort()).toEqual(['三寶飯', '叉燒便當'])
  await expect(sheet(page).locator('.store-chip')).toHaveCount(0)
  await box(page).fill('燒臘 雞腿')
  await expect(rowNames(page)).toHaveText(['燒臘油雞腿便當'])
  await expect(aiBtn(page)).toHaveText('用 AI 估「燒臘 雞腿」')
  await box(page).fill('燒臘')
  await pickFood(sheet(page), '叉燒便當')
  await addBtn(page).click()
  await expect(sheet(page)).toHaveCount(0)
  const [row] = await intakeRows(page)
  expect(row.food_id).toBe(33)
  expect(row).not.toHaveProperty('vendor')
})

test('stores 讀不到（表還沒建）：搜尋照舊、打店類沒有加成、沒有錯誤提示（段 2 甲）', async ({ page }) => {
  await open(page, KIND_FIX, { storesFail: true })
  await expect.poll(() => page.evaluate(() => (window as unknown as { __allFetches: string[] }).__allFetches.some((u) => u.includes('/rest/v1/stores')))).toBe(true)
  await box(page).fill('拿鐵')
  await expect(hit(page, '無糖拿鐵')).toHaveCount(1)
  await box(page).fill('手搖飲')
  await expect(sheet(page).locator('.ai-card')).toBeVisible()
  await expect(sheet(page).locator('.find-empty')).toHaveText('沒有「手搖飲」')
  await expect(sheet(page).locator('.find-row, .pick-card')).toHaveCount(0)
  // 店名含「燒臘」也不算那一類：只在立京燒臘記過的叉燒便當不出
  await box(page).fill('燒臘')
  await expect(sheet(page).locator('.ai-card-btn')).toHaveText('用 AI 估「燒臘」')
  await expect(hit(page, '叉燒便當')).toHaveCount(0)
  // 照舊：第一段當店名
  await box(page).fill('燒臘 雞腿')
  await expect(sheet(page).locator('.store-chip')).toContainText('在 燒臘 買')
  await expect(page.getByRole('alert')).toHaveCount(0)
})

test('學店類：「阿華 油雞腿」勾燒臘油雞腿便當（也在十八燒＝燒臘）加入後寫 阿華＝燒臘、已有的不覆蓋；只記了茶葉蛋（配菜）不寫（段 2 甲）', async ({ page }) => {
  await open(page, KIND_FIX)
  await box(page).fill('阿華 油雞腿')
  await pickFood(sheet(page), '燒臘油雞腿便當')
  await addBtn(page).click()
  await expect.poll(() => writes(page, 'stores')).toEqual([{ name: '阿華', kind: '燒臘' }])
  const path = await page.evaluate(() => (window as unknown as StubWindow).__writes.find((w) => w.table === 'stores')?.path)
  expect(decodeURIComponent(path ?? '')).toContain('on_conflict=user_id,name')
  const prefer = await page.evaluate(() => (window as unknown as { __writes: { table: string; prefer?: string }[] }).__writes.find((w) => w.table === 'stores')?.prefer)
  expect(prefer, '已有的列不覆蓋').toContain('resolution=ignore-duplicates')
  await reopen(page)
  await box(page).fill('阿華 茶葉蛋')
  await pickFood(sheet(page), '茶葉蛋')
  await addBtn(page).click()
  await expect(sheet(page)).toHaveCount(0)
  expect(await writes(page, 'stores')).toHaveLength(1)
})

test('近 60 天紀錄讀不到：照樣加得進去，但不學店類（段 2 甲）', async ({ page }) => {
  await open(page, KIND_FIX, { recentFail: true })
  await box(page).fill('阿華 油雞腿')
  await pickFood(sheet(page), '燒臘油雞腿便當')
  await addBtn(page).click()
  await expect(sheet(page)).toHaveCount(0)
  expect(await writes(page, 'stores')).toHaveLength(0)
})
