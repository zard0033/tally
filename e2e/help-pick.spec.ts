/* 記一筆重做第二段「幫我想」（spec「記一筆重做：兩個情境」情境二，AC 11–13）。
   排序、理由、這週額度的規則由 src/lib/helpPick.test.ts 守；這裡驗畫面、換一組、就吃這個與工具列下那一行。
   日期釘在 2026-11-26（週四）19:30。每日目標自訂 1850／蛋白 120（不受公式影響），體重 65 kg → 每餐蛋白質 26～35.75 g。
   今天早午餐 480＋720＝1200 → 晚餐還能吃 650。各條都自己開 app、不共用狀態。 */
import { test, expect, type Page } from '@playwright/test'
import { gotoDate, openAppAt } from './harness'
import { FIX } from './fixtures'

test.describe.configure({ mode: 'parallel' })

const THU = '2026-11-26'

interface StubWindow {
  __writes: { path: string; table: string; method: string; body: unknown }[]
}

const food = (id: number, name: string, kcal: number, protein: number, category: string) => ({
  id, name, vendor: null, kcal, protein, fat: 5, carb: 30, category, category_manual: false, aliases: [],
})
const FOODS = [
  food(11, '雞胸餐盒', 380, 40, '健康餐盒'),
  food(25, '茶葉蛋', 70, 7, '配菜'),
  food(24, '炸排骨便當', 820, 30, '便當'),
  food(30, '牛肉麵', 600, 30, '麵'),
  food(31, '鹹酥雞', 900, 40, '其他正餐'),
  food(32, '珍奶', 600, 5, '飲料'),
]
const rec = (eaten_on: string, meal: string, food_id: number) => ({ eaten_on, meal, food_id, qty: 1, mods: [], name: null, vendor: null })
/* 晚餐吃過的整餐（由新到舊）：
   雞胸餐盒＋茶葉蛋 450 卡 47 g（兩次）＝最剛好；牛肉麵 600 卡（兩次、一個月前）＝換換口味；
   鹹酥雞＋珍奶 1500 卡（兩次）＝開心一下；炸排骨便當 820 卡（一次）只在最剛好的後面 */
const HISTORY = [
  rec('2026-11-25', 'dinner', 25),
  rec('2026-11-25', 'dinner', 11),
  rec('2026-11-24', 'dinner', 25),
  rec('2026-11-24', 'dinner', 11),
  rec('2026-11-22', 'dinner', 24),
  rec('2026-11-14', 'dinner', 32),
  rec('2026-11-14', 'dinner', 31),
  rec('2026-11-07', 'dinner', 32),
  rec('2026-11-07', 'dinner', 31),
  rec('2026-10-27', 'dinner', 30),
  rec('2026-10-20', 'dinner', 30),
]
const k = (eaten_on: string, meal: string, kcal: number) => ({ eaten_on, qty: 1, kcal, meal })
const full = (d: string, kcal: number) => [k(d, 'breakfast', 400), k(d, 'lunch', 500), k(d, 'dinner', kcal - 900)]
const item = (id: number, meal: string, kcal: number) => ({ id, meal, qty: 1, kcal, protein: 10, fat: 5, carb: 20, name: null, foods: { name: `測試${id}`, vendor: null } })

/** 週一 1350、週二 1450、週三 1850：這週多出 500＋400＝900 卡。 */
const ROOMY = [...full('2026-11-23', 1350), ...full('2026-11-24', 1450), ...full('2026-11-25', 1850)]
const fixWith = (over: Record<string, unknown> = {}) =>
  ({
    ...FIX,
    profile: [{ ...FIX.profile[0], use_custom_targets: true, custom_kcal: 1850, custom_protein_g: 120, custom_fat_g: 60, custom_carb_g: 200 }],
    weight: [{ weight_kg: 65, measured_on: '2026-11-20', body_fat_pct: null }],
    foods: FOODS,
    history: HISTORY,
    intake: [item(301, 'breakfast', 480), item(302, 'lunch', 720)],
    kcalWindow: ROOMY,
    ...over,
  }) as unknown as typeof FIX

const sheet = (page: Page) => page.locator('[data-screen="log-sheet"]')
const card = (page: Page, group: string) => sheet(page).locator(`.help-card[data-group="${group}"]`)

async function openHelp(page: Page, fix = fixWith()) {
  await openAppAt(page, THU, {}, fix, '19:30:00')
  await page.click('button.cta')
  await expect(sheet(page)).toBeVisible()
  await sheet(page).locator('.chip', { hasText: '晚餐' }).click()
  await sheet(page).locator('.log-tool[data-tool="help"]').click()
  await expect(sheet(page).locator('.sheet-title')).toHaveText('幫我想')
}

test('三組各一個：最剛好、換換口味、開心一下；頂端「晚餐還能吃 650 卡」（AC 11、12、13）', async ({ page }) => {
  await openHelp(page)
  await expect(sheet(page).locator('.help-room')).toHaveText('晚餐還能吃 650 卡')
  await expect(sheet(page).locator('.help-card h3')).toHaveText(['最剛好', '換換口味', '開心一下'])
  // 最剛好：蛋白質達標＋熱量不超的那組
  await expect(card(page, 'best').locator('.help-items')).toHaveText('雞胸餐盒、茶葉蛋')
  await expect(card(page, 'best').locator('.help-nums')).toContainText('450 卡 · 蛋白 47g')
  await expect(card(page, 'best').locator('.help-why')).toHaveText('蛋白質夠，吃完還剩 200 卡')
  await expect(card(page, 'variety').locator('.help-items')).toHaveText('牛肉麵')
  await expect(card(page, 'variety').locator('.help-why')).toHaveText('4 週沒吃')
  // 開心一下：超 850，這週多出 900 蓋得過
  await expect(card(page, 'treat').locator('.help-items')).toHaveText('鹹酥雞、珍奶')
  await expect(card(page, 'treat').locator('.help-why')).toHaveText('這週吃得下 ✓')
  await expect(card(page, 'treat')).toHaveClass(/is-treat/)
})

test('換一組：換成下一個、跳過別組正在顯示的；都沒得換的組沒有這顆鈕（AC 11）', async ({ page }) => {
  await openHelp(page)
  // 最剛好的清單：雞胸餐盒組 → 鹹酥雞組（開心一下正在顯示，跳過）→ 牛肉麵（換換口味正在顯示，跳過）→ 炸排骨便當
  await card(page, 'best').getByRole('button', { name: '換一組：最剛好' }).click()
  await expect(card(page, 'best').locator('.help-items')).toHaveText('炸排骨便當')
  await expect(card(page, 'best').locator('.help-why')).toHaveText('超 170 卡、蛋白質差 6 g')
  // 換換口味、開心一下各只有一個候選
  await expect(card(page, 'variety').locator('.help-next')).toHaveCount(0)
  await expect(card(page, 'treat').locator('.help-next')).toHaveCount(0)
})

test('就吃這個：整組加進這一餐、回到記一筆、焦點在剛加的第一列；加入照寫（AC 11）', async ({ page }) => {
  await openHelp(page)
  await card(page, 'treat').getByRole('button', { name: '就吃這個：鹹酥雞、珍奶' }).click()
  await expect(sheet(page).getByLabel('找食物')).toBeVisible()
  const rows = sheet(page).locator('.meal-rows > li')
  await expect(rows.locator('.mr-nm')).toHaveText([/鹹酥雞/, /珍奶/])
  await expect(rows.first().locator('.mr-head')).toBeFocused()
  await sheet(page).locator('.pick-bar-btn').click()
  await expect(sheet(page)).toHaveCount(0)
  const written = await page.evaluate(() =>
    (window as unknown as StubWindow).__writes.filter((w) => w.table === 'intake' && w.method === 'POST').flatMap((w) => w.body as Record<string, unknown>[]),
  )
  expect(written.map((r) => [r.food_id, r.meal, r.eaten_on])).toEqual([[31, 'dinner', THU], [32, 'dinner', THU]])
})

test('這週還能多吃 ≥ 300 卡：工具列下一行黃底，點了進幫我想；返回時焦點回到進去的那一個（AC 13）', async ({ page }) => {
  await openAppAt(page, THU, {}, fixWith(), '19:30:00')
  await page.click('button.cta')
  await sheet(page).locator('.chip', { hasText: '晚餐' }).click()
  await expect(sheet(page).locator('.log-tool')).toHaveText(['幫我想', '食品庫', '只記熱量'])
  const line = sheet(page).locator('.treat-line')
  await expect(line).toHaveText('這週還能多吃 900 卡，開心一下？')
  await line.click()
  await expect(sheet(page).locator('.help-card')).toHaveCount(3)
  await sheet(page).locator('.libp-head .back-btn').click()
  await expect(line).toBeFocused()
  // 從工具列那格進去的，回來焦點在那一格
  await sheet(page).locator('.log-tool[data-tool="help"]').click()
  await sheet(page).locator('.libp-head .back-btn').click()
  await expect(sheet(page).locator('.log-tool[data-tool="help"]')).toBeFocused()
})

test('這週蓋不過：開心一下寫「之後 3 天每天少吃 290 卡」，工具列下那一行不出（AC 13）', async ({ page }) => {
  // 週一到週三都剛好 1850：這週沒有多的，超的 850 攤到週五～週日
  await openHelp(page, fixWith({ kcalWindow: [...full('2026-11-23', 1850), ...full('2026-11-24', 1850), ...full('2026-11-25', 1850)] }))
  await expect(card(page, 'treat').locator('.help-why')).toHaveText('之後 3 天每天少吃 290 卡')
  await sheet(page).locator('.libp-head .back-btn').click()
  await expect(sheet(page).locator('.treat-line')).toHaveCount(0)
})

test('最剛好永遠不空：沒有一組做得到時仍推一組、理由寫差多少（AC 12）', async ({ page }) => {
  // 今天已經吃了 1800：晚餐只剩 50 卡，每一組都超
  await openHelp(page, fixWith({ intake: [item(301, 'breakfast', 800), item(302, 'lunch', 1000)] }))
  await expect(sheet(page).locator('.help-room')).toHaveText('晚餐還能吃 50 卡')
  await expect(card(page, 'best').locator('.help-items')).toHaveText('雞胸餐盒、茶葉蛋')
  await expect(card(page, 'best').locator('.help-why')).toHaveText('超 400 卡')
})

test('完全沒有吃過的整餐：只有一句「先記幾天」', async ({ page }) => {
  await openHelp(page, fixWith({ history: [] }))
  await expect(sheet(page).locator('.find-empty')).toHaveText('還沒有吃過的整餐可以推，先記幾天')
  await expect(sheet(page).locator('.help-card')).toHaveCount(0)
})

test('這一餐已經有雞胸餐盒：推薦只算還沒有的那幾樣，就吃這個不重複加', async ({ page }) => {
  await openAppAt(page, THU, {}, fixWith(), '19:30:00')
  await page.click('button.cta')
  await sheet(page).locator('.chip', { hasText: '晚餐' }).click()
  await sheet(page).locator('.find-row:not([data-key="combo"])', { hasText: '雞胸餐盒' }).click()
  await sheet(page).locator('.log-tool[data-tool="help"]').click()
  // 650 − 380 ＝ 270；雞胸餐盒組只剩茶葉蛋 70 卡，蛋白質已經由雞胸餐盒補到
  await expect(sheet(page).locator('.help-room')).toHaveText('晚餐還能吃 270 卡')
  await expect(card(page, 'best').locator('.help-items')).toHaveText('茶葉蛋')
  await expect(card(page, 'best').locator('.help-why')).toHaveText('蛋白質夠，吃完還剩 200 卡')
  await card(page, 'best').getByRole('button', { name: '就吃這個：茶葉蛋' }).click()
  await expect(sheet(page).locator('.meal-rows > li .mr-nm')).toHaveText([/雞胸餐盒/, /茶葉蛋/])
})

test('看過去的日子：工具列下那一行不出，開心一下只寫「超 N 卡」（這週怎麼攤要從今天算）', async ({ page }) => {
  // 吃到飽 2000 卡吃過兩次、最近一次 11/18（不到 14 天，不進換換口味）；11/25 那天 fixture 已記 130（intakeYday），還能吃 1720，超 280
  const BIG = food(33, '吃到飽', 2000, 60, '其他正餐')
  await openAppAt(page, THU, {}, fixWith({ foods: [...FOODS, BIG], history: [...HISTORY, rec('2026-11-18', 'dinner', 33), rec('2026-11-11', 'dinner', 33)] }), '19:30:00')
  await gotoDate(page, '2026-11-25')
  await page.click('button.cta')
  await sheet(page).locator('.chip', { hasText: '晚餐' }).click()
  await expect(sheet(page).locator('.log-tool')).toHaveCount(3)
  await expect(sheet(page).locator('.treat-line')).toHaveCount(0)
  await sheet(page).locator('.log-tool[data-tool="help"]').click()
  await expect(card(page, 'treat').locator('.help-items')).toHaveText('吃到飽')
  await expect(card(page, 'treat').locator('.help-why')).toHaveText('超 280 卡')
})

test('同一組同時符合換換口味與開心一下：給候選少的開心一下，換換口味改推別組，三張卡都在（使用者 2026-11-30 晚餐只看到兩張）', async ({ page }) => {
  // 鹹酥雞＋珍奶改成 10/15、10/08 吃的：42 天沒吃（換換口味排第一）、1500 卡（開心一下唯一的候選）
  const history = HISTORY.map((r) => (r.eaten_on === '2026-11-14' ? { ...r, eaten_on: '2026-10-15' } : r.eaten_on === '2026-11-07' ? { ...r, eaten_on: '2026-10-08' } : r))
  await openHelp(page, fixWith({ history }))
  await expect(sheet(page).locator('.help-card h3')).toHaveText(['最剛好', '換換口味', '開心一下'])
  await expect(card(page, 'treat').locator('.help-items')).toHaveText('鹹酥雞、珍奶')
  await expect(card(page, 'variety').locator('.help-items')).toHaveText('牛肉麵')
})
