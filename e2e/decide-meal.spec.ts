/* 決定吃什麼（spec「決定吃什麼」，v2.187 取代幫我想）。格子、分組、排序、別餐吃過哪一家由 src/lib/decideMeal.test.ts 與 helpPick.test.ts 守；
   這裡驗入口（底列「吃什麼」）、兩頁、選了之後與「換一個」、「其他」那一格改類型、空狀態。
   日期釘在 2026-11-26（週四）。每日目標自訂 1850／蛋白 120，體重 65 kg → 每餐蛋白質 26～35.75 g。
   今天早午餐 480＋720＝1200 → 還能吃 650；蛋白質已吃 20 → 還差 100、這一組要 36。各條都自己開 app、不共用狀態。 */
import { test, expect, type Page } from '@playwright/test'
import { addFood, gotoDate, openAppAt, mealRow } from './harness'
import { FIX } from './fixtures'

test.describe.configure({ mode: 'parallel' })

const THU = '2026-11-26'

interface StubWindow {
  __writes: { path: string; table: string; method: string; body: unknown }[]
  __writeDelayMs: number
}

const food = (id: number, name: string, kcal: number, protein: number, category: string, vendor: string | null = null) => ({
  id, name, vendor, kcal, protein, fat: 5, carb: 30, category, category_manual: false, aliases: [],
})
const FOODS = [
  food(11, '雞胸餐盒', 380, 40, '健康餐盒'),
  food(25, '茶葉蛋', 70, 7, '配菜'),
  food(24, '炸排骨便當', 820, 30, '便當'),
  food(30, '牛肉麵', 600, 30, '麵食', '大和'),
  food(31, '鹹酥雞', 900, 40, '速食'),
  food(32, '珍奶', 600, 5, '飲料'),
]
const rec = (eaten_on: string, meal: string, food_id: number) => ({ eaten_on, meal, food_id, qty: 1, mods: [], name: null, vendor: null })
/* 晚餐吃過的整餐（由新到舊）：雞胸餐盒＋茶葉蛋 450 卡 47 g（兩次，最近 11/25）、炸排骨便當 820（11/22）、
   鹹酥雞＋珍奶 1500（兩次，最近 11/14）、牛肉麵 600（大和，兩次，最近 10/27） */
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
const item = (id: number, meal: string, kcal: number) => ({ id, meal, qty: 1, kcal, protein: 10, fat: 5, carb: 20, name: null, foods: { name: `測試${id}`, vendor: null } })
const fixWith = (over: Record<string, unknown> = {}) =>
  ({
    ...FIX,
    profile: [{ ...FIX.profile[0], use_custom_targets: true, custom_kcal: 1850, custom_protein_g: 120, custom_fat_g: 60, custom_carb_g: 200 }],
    weight: [{ weight_kg: 65, measured_on: '2026-11-20', body_fat_pct: null }],
    foods: FOODS,
    history: HISTORY,
    intake: [item(301, 'breakfast', 480), item(302, 'lunch', 720)],
    ...over,
  }) as unknown as typeof FIX

const sheet = (page: Page) => page.locator('[data-screen="log-sheet"]')
const ask = (page: Page) => page.locator('.bottom-bar .dm-ask')
const tiles = (page: Page) => sheet(page).locator('.dm-tile')
const tile = (page: Page, kind: string) => tiles(page).filter({ has: page.locator('b', { hasText: new RegExp(`^${kind}$`) }) })
const rowsOf = (page: Page) => sheet(page).locator('.dm-row')

async function openDecide(page: Page, fix = fixWith(), time = '19:30:00') {
  await openAppAt(page, THU, {}, fix, time)
  await ask(page).click()
  await expect(sheet(page).locator('.sheet-title')).toHaveText('吃什麼')
}

test('入口：晚餐時段、晚餐還沒記＝「晚餐吃什麼」；看過去的日子不出', async ({ page }) => {
  await openAppAt(page, THU, {}, fixWith(), '19:30:00')
  await expect(ask(page)).toHaveText('晚餐吃什麼')
  await expect(page.locator('.bottom-bar .cta'), '記一筆照舊在右邊').toBeVisible()
  const [a, c] = await Promise.all([ask(page).boundingBox(), page.locator('.bottom-bar .cta').boundingBox()])
  expect(a!.x + a!.width).toBeLessThanOrEqual(c!.x)
  await gotoDate(page, '2026-11-25')
  await expect(ask(page)).toHaveCount(0)
})

test('入口：時段外（14:00）寫「吃什麼」，晚餐建議讀到了字也不變；打開預選下一個還沒記的正餐（晚餐）', async ({ page }) => {
  await openAppAt(page, THU, {}, fixWith(), '14:00:00')
  // 一定要等建議出現再驗字：它讀到之前字本來就是「吃什麼」，先驗的話守不住「讀到了才變字」
  await expect(mealRow(page, 'dinner').locator('.meal-add')).toHaveAttribute('aria-label', /^加入建議的晚餐/)
  await expect(ask(page)).toHaveText('吃什麼')
  await ask(page).click()
  await expect(sheet(page).locator('.dm-meals .chip[aria-pressed="true"]')).toHaveText('晚餐')
})

test('第一頁：還能吃與蛋白質差、只畫吃過的類型（照類型順序）、每格幾種幾天前、沒吃過的收成一行、底部看全部', async ({ page }) => {
  await openDecide(page)
  await expect(sheet(page).locator('.dm-line')).toHaveText('還能吃 650 卡 · 蛋白質差 100 g')
  // 膠囊只放還沒記的餐（早午餐記過了）
  await expect(sheet(page).locator('.dm-meals .chip')).toHaveText(['晚餐', '點心'])
  await expect(tiles(page).locator('b')).toHaveText(['便當', '健康餐盒', '麵食', '速食'])
  await expect(tiles(page).locator('small')).toHaveText(['1 種 · 4 天前', '1 種 · 1 天前', '1 種 · 30 天前', '1 種 · 12 天前'])
  await expect(sheet(page).locator('.dm-rest')).toHaveText('丼飯類、水餃鍋貼、早餐店、小吃、鍋物、熱炒燒烤、其他：近 60 天晚餐沒吃過，先收起來。')
  await expect(sheet(page).locator('.dm-foot .pick-bar-btn')).toHaveText('不挑，看全部 4 個')
})

test('第二頁：挑一類只看那一類、依店家分組；每列品項、吃過幾次幾天前、蛋白夠不夠、吃完剩幾卡；換一類回第一頁', async ({ page }) => {
  await openDecide(page)
  await tile(page, '健康餐盒').click()
  await expect(sheet(page).locator('.sheet-title')).toHaveText('健康餐盒')
  await expect(sheet(page).locator('.dm-line')).toHaveText('晚餐 · 還能吃 650 卡 · 蛋白質要 36 g')
  await expect(sheet(page).locator('.dm-shop-h b')).toHaveText(['沒寫店家'])
  const r = rowsOf(page)
  await expect(r).toHaveCount(1)
  await expect(r.locator('.dm-nm')).toHaveText('雞胸餐盒、茶葉蛋')
  await expect(r.locator('.dm-vd')).toHaveText('吃過 2 次 · 1 天前')
  await expect(r.locator('.dm-ln')).toHaveText('蛋白 47 g 夠吃完剩 200 卡')
  await expect(r.locator('.dm-kc')).toHaveText('450卡')
  await expect(r).toHaveAttribute('aria-label', '雞胸餐盒、茶葉蛋，450 卡，吃完剩 200 卡，蛋白質 47 克，選這個')
  await sheet(page).getByRole('button', { name: '換一類' }).click()
  await expect(sheet(page).locator('.sheet-title')).toHaveText('吃什麼')
  await expect(tiles(page)).toHaveCount(4)
})

test('看全部：照最剛好排、依店家分組，組的順序照組內第一名；超的寫「超 N 卡」', async ({ page }) => {
  await openDecide(page)
  await sheet(page).locator('.dm-foot .pick-bar-btn').click()
  await expect(sheet(page).locator('.sheet-title')).toHaveText('全部')
  // 雞胸組（兩個都做到）→ 鹹酥雞組（蛋白夠、超 850）→ 牛肉麵、炸排骨（蛋白都差 6；牛肉麵沒超在前）；牛肉麵是大和，自己一組
  await expect(sheet(page).locator('.dm-shop-h b')).toHaveText(['沒寫店家', '大和'])
  await expect(sheet(page).locator('.dm-shop').first().locator('.dm-nm')).toHaveText(['雞胸餐盒、茶葉蛋', '鹹酥雞、珍奶', '炸排骨便當'])
  await expect(sheet(page).locator('.dm-shop').first().locator('.dm-shop-h small')).toHaveText('健康餐盒 · 3 種')
  await expect(rowsOf(page).filter({ hasText: '鹹酥雞' }).locator('.dm-ln .ov')).toHaveText('超 850 卡')
  await expect(rowsOf(page).filter({ hasText: '牛肉麵' }).locator('.dm-ln')).toHaveText('蛋白 30 g，差 6 g吃完剩 50 卡')
})

test('選了之後：整組放進這一餐、回記一筆、焦點在第一列；「換一個」拿掉那組回到剛才那頁；加入照寫', async ({ page }) => {
  await openDecide(page)
  await tile(page, '健康餐盒').click()
  await rowsOf(page).first().click()
  await expect(sheet(page).getByLabel('找食物')).toBeVisible()
  const mealRows = sheet(page).locator('.meal-rows > li')
  await expect(mealRows.locator('.mr-nm')).toHaveText([/雞胸餐盒/, /茶葉蛋/])
  await expect(mealRows.first().locator('.mr-head')).toBeFocused()
  await expect(sheet(page).getByLabel('換餐別')).toHaveValue('dinner')
  await expect(sheet(page).locator('.dm-from')).toContainText('從吃什麼挑的')

  await sheet(page).locator('.dm-from').getByRole('button', { name: '換一個' }).click()
  await expect(sheet(page).locator('.sheet-title'), '回到剛才那一類').toHaveText('健康餐盒')
  await expect(sheet(page).locator('.libp-head .back-btn'), '焦點在「換一類」').toBeFocused()
  await sheet(page).getByRole('button', { name: '換一類' }).click()
  await tile(page, '速食').click()
  await rowsOf(page).first().click()
  await expect(mealRows.locator('.mr-nm'), '換掉、不是疊上去').toHaveText([/鹹酥雞/, /珍奶/])
  await sheet(page).locator('.log-main .pick-bar-btn').click()
  await expect(sheet(page)).toHaveCount(0)
  const written = await page.evaluate(() =>
    (window as unknown as StubWindow).__writes.filter((w) => w.table === 'intake' && w.method === 'POST').flatMap((w) => w.body as Record<string, unknown>[]),
  )
  expect(written.map((r) => [r.food_id, r.meal, r.eaten_on])).toEqual([[31, 'dinner', THU], [32, 'dinner', THU]])
})

test('挑來的那組自己拿掉了：「從吃什麼挑的」那行收起', async ({ page }) => {
  await openDecide(page)
  await tile(page, '麵食').click()
  await rowsOf(page).first().click()
  await expect(sheet(page).locator('.dm-from')).toBeVisible()
  // 「拿掉」在那一樣的選項小 sheet 的「⋯」裡（v2.195）
  await sheet(page).locator('.meal-rows .mr-head').first().click()
  const opts = sheet(page).locator('.opt-sheet')
  await opts.getByRole('button', { name: '更多', exact: true }).click()
  await opts.getByRole('button', { name: '拿掉牛肉麵' }).click()
  await expect(sheet(page).locator('.meal-rows > li')).toHaveCount(0)
  await expect(sheet(page).locator('.dm-from')).toHaveCount(0)
})

/* v2.197：晚餐建議旁的燈泡拿掉，入口只剩底列這一顆；今天晚餐有「最剛好」的建議時，不在晚餐時段也預選晚餐。 */
test('今天晚餐那列有「最剛好」的建議：預選晚餐；✕ 關回今日頁、焦點回「吃什麼」；記一筆工具列不再有幫我想', async ({ page }) => {
  // 中午 12 點、午餐時段，早午餐都記了：沒有建議時照時段是「吃什麼」，有建議就問晚餐
  await openAppAt(page, THU, {}, fixWith(), '12:00:00')
  await expect(mealRow(page, 'dinner').locator('.meal-add')).toHaveAttribute('aria-label', /^加入建議的晚餐：雞胸餐盒・茶葉蛋，450 卡$/)
  await ask(page).click()
  await expect(sheet(page).locator('.sheet-title')).toHaveText('吃什麼')
  await expect(sheet(page).locator('.dm-meals .chip[aria-pressed="true"]')).toHaveText('晚餐')
  await sheet(page).getByRole('button', { name: '關閉' }).click()
  await expect(sheet(page)).toHaveCount(0)
  await expect(ask(page)).toBeFocused()
  await page.click('button.cta')
  await expect(sheet(page).getByLabel('找食物')).toBeVisible()
  await expect(sheet(page).locator('.log-tool')).toHaveText(['只記熱量', '去食品庫找'])
  await expect(sheet(page).locator('.dm-from')).toHaveCount(0)
})

test('看明天也有「吃什麼」：預選第一個還沒記的正餐（早餐），不看現在幾點', async ({ page }) => {
  await openAppAt(page, THU, {}, fixWith(), '19:30:00')
  await gotoDate(page, '2026-11-27')
  await expect(mealRow(page, 'breakfast')).toHaveClass(/is-todo/)
  await expect(ask(page)).toBeVisible()
  await ask(page).click()
  await expect(sheet(page).locator('.dm-meals .chip[aria-pressed="true"]')).toHaveText('早餐')
})

test('避開今天別餐吃過的店：午餐吃了燒臘店，便當那格變灰寫「今天吃過」，點了說是午餐吃過、看其他類回第一頁', async ({ page }) => {
  const ROAST = food(50, '燒臘便當', 600, 40, '便當', '燒臘店')
  const lunch = { ...item(302, 'lunch', 720), foods: { name: '叉燒飯', vendor: '燒臘店', category: '丼飯類' } }
  await openDecide(page, fixWith({ foods: [...FOODS, ROAST], history: [rec('2026-11-25', 'dinner', 50), rec('2026-11-20', 'dinner', 30)], intake: [item(301, 'breakfast', 480), lunch] }))
  await expect(tile(page, '便當')).toHaveClass(/is-off/)
  await expect(tile(page, '便當').locator('small')).toHaveText('今天吃過')
  await expect(sheet(page).locator('.dm-foot .pick-bar-btn')).toHaveText('不挑，看全部 1 個')
  await tile(page, '便當').click()
  await expect(sheet(page).locator('.dm-empty h4')).toHaveText('便當今天午餐吃過了')
  await sheet(page).getByRole('button', { name: '看其他類' }).click()
  await expect(sheet(page).locator('.sheet-title')).toHaveText('吃什麼')
})

test('「其他」那一格：每列的類型圖示可以改（送 category＋category_manual），改完那組離開「其他」', async ({ page }) => {
  const ODD = food(60, '神秘套餐', 500, 36, '其他')
  await openDecide(page, fixWith({ foods: [...FOODS, ODD], history: [...HISTORY, rec('2026-11-23', 'dinner', 60)] }))
  await tile(page, '其他').click()
  await expect(rowsOf(page).locator('.dm-nm')).toHaveText(['神秘套餐'])
  // 別類沒有改類型的圖示
  const pick = sheet(page).locator('.dm-item .lib-cat select')
  await expect(pick).toHaveAttribute('aria-label', '神秘套餐 的類型：其他')
  await pick.selectOption('便當')
  await expect
    .poll(() => page.evaluate(() => (window as unknown as StubWindow).__writes.filter((w) => w.table === 'foods').map((w) => w.body)))
    .toEqual([{ category: '便當', category_manual: true }])
  await expect(sheet(page).locator('.dm-empty h4')).toHaveText('「其他」裡沒有了')
  await expect(sheet(page).getByRole('button', { name: '看其他類' }), '下拉跟著那一列卸載，焦點接到空狀態的鈕').toBeFocused()
  await sheet(page).getByRole('button', { name: '看其他類' }).click()
  await expect(tile(page, '便當').locator('small')).toHaveText('2 種 · 3 天前')
  await tile(page, '便當').click()
  await expect(rowsOf(page)).toHaveCount(2)
  await expect(sheet(page).locator('.dm-item')).toHaveCount(0)
})

test('沒有吃過的整餐：一句「先去記幾餐」＋記一筆回主畫面；換到點心（沒吃過）也一樣', async ({ page }) => {
  await openDecide(page, fixWith({ history: [] }))
  await expect(sheet(page).locator('.dm-empty h4')).toHaveText('晚餐還沒有吃過的整餐')
  await expect(sheet(page).locator('.dm-foot')).toHaveCount(0)
  await sheet(page).getByRole('button', { name: '記一筆' }).click()
  await expect(sheet(page).getByLabel('找食物')).toBeVisible()
  await expect(sheet(page).getByLabel('找食物')).toBeFocused()
})

test('換餐別：點心沒吃過整餐＝空狀態；換回晚餐格子回來', async ({ page }) => {
  await openDecide(page)
  await sheet(page).locator('.dm-meals .chip', { hasText: '點心' }).click()
  await expect(sheet(page).locator('.dm-empty h4')).toHaveText('點心還沒有吃過的整餐')
  await sheet(page).locator('.dm-meals .chip', { hasText: '晚餐' }).click()
  await expect(tiles(page)).toHaveCount(4)
})

test('換一個之後不換了：「‹ 記一筆」回去，拿掉的那組放回來；這一餐已經有的那類格子寫「已經在這一餐」', async ({ page }) => {
  await openDecide(page)
  await expect(sheet(page).locator('.dm-head .back-btn'), '直接打開的沒有返回').toHaveCount(0)
  await tile(page, '健康餐盒').click()
  await rowsOf(page).first().click()
  // 自己再從搜尋加一碗牛肉麵
  await sheet(page).getByLabel('找食物').fill('牛肉麵')
  await addFood(sheet(page), '牛肉麵')
  await sheet(page).locator('.dm-from').getByRole('button', { name: '換一個' }).click()
  await sheet(page).getByRole('button', { name: '換一類' }).click()
  await expect(sheet(page).locator('.dm-head .chip[aria-pressed="true"]'), '從格子回來焦點在餐別').toHaveText('晚餐')
  await expect(tile(page, '麵食')).toHaveClass(/is-off/)
  await expect(tile(page, '麵食').locator('small')).toHaveText('已經在這一餐')
  await tile(page, '麵食').click()
  await expect(sheet(page).locator('.dm-empty h4')).toHaveText('麵食已經在這一餐了')
  await sheet(page).getByRole('button', { name: '看其他類' }).click()
  await sheet(page).locator('.dm-head .back-btn').click()
  await expect(sheet(page).locator('.meal-rows > li .mr-nm')).toHaveText([/牛肉麵/, /雞胸餐盒/, /茶葉蛋/])
  await expect(sheet(page).locator('.dm-from button'), '挑來的放回來了，那一行也回來、焦點在換一個').toBeFocused()
})

test('這一餐已經有別家的正餐：別家的那類寫「這餐選了別家」，點進去說只推同一家', async ({ page }) => {
  const ROAST = food(50, '燒臘便當', 600, 40, '便當', '燒臘店')
  await openDecide(page, fixWith({ foods: [...FOODS, ROAST], history: [...HISTORY, rec('2026-11-21', 'dinner', 50)] }))
  await tile(page, '健康餐盒').click()
  await rowsOf(page).first().click()
  // 自己再加燒臘店的便當（有店家的正餐），然後換一個：挑來的健康餐盒那組拿掉，便當留著
  await sheet(page).getByLabel('找食物').fill('燒臘')
  await addFood(sheet(page), '燒臘便當')
  await sheet(page).locator('.dm-from').getByRole('button', { name: '換一個' }).click()
  await sheet(page).getByRole('button', { name: '換一類' }).click()
  // 麵食只有大和的牛肉麵：別家 → 灰；便當還有沒寫店家的炸排骨 → 照推
  await expect(tile(page, '麵食')).toHaveClass(/is-off/)
  await expect(tile(page, '麵食').locator('small')).toHaveText('這餐選了別家')
  await expect(tile(page, '便當')).not.toHaveClass(/is-off/)
  await tile(page, '麵食').click()
  await expect(sheet(page).locator('.dm-empty h4')).toHaveText('麵食沒有同一家的')
})

test('一鍵加入送出中「吃什麼」跟著鎖，按了不開記一筆（review）', async ({ page }) => {
  await openAppAt(page, THU, {}, fixWith(), '19:30:00')
  await page.evaluate(() => ((window as unknown as StubWindow).__writeDelayMs = 3000))
  await mealRow(page, 'dinner').locator('.meal-add').click()
  await expect(ask(page)).toHaveAttribute('aria-disabled', 'true')
  await ask(page).click({ force: true })
  expect(await sheet(page).count(), '鎖著時按了不開記一筆').toBe(0)
  await page.evaluate(() => ((window as unknown as StubWindow).__writeDelayMs = 0))
})

test('搜尋：別的餐吃過的、沒吃過的都找得到；點一列整組進這一餐；清掉回格子', async ({ page }) => {
  const lunch = rec('2026-11-20', 'lunch', 40)
  await openDecide(page, fixWith({ foods: [...FOODS, food(40, '潛艇堡（雞柳）', 420, 30, '速食', 'Subway'), food(41, '潛艇堡（鮪魚）', 450, 20, '速食', 'Subway')], history: [lunch, ...HISTORY] }))
  const box = sheet(page).getByRole('textbox', { name: '找想吃的' })
  await box.fill('subway')
  await expect(tiles(page)).toHaveCount(0)
  await expect(rowsOf(page).locator('.dm-nm')).toHaveText(['潛艇堡（雞柳）', '潛艇堡（鮪魚）'])
  await expect(rowsOf(page).locator('.dm-vd')).toHaveText(['吃過 1 次 · 6 天前'])
  await expect(sheet(page).getByRole('region', { name: '食品庫裡其他的' }).locator('.dm-nm')).toHaveText(['潛艇堡（鮪魚）'])
  await box.fill('沒有這種東西')
  await expect(sheet(page).locator('.find-empty')).toHaveText('沒有「沒有這種東西」')
  await sheet(page).getByRole('button', { name: '清掉搜尋的字' }).click()
  await expect(tiles(page).first()).toBeVisible()
  await box.fill('subway')
  await rowsOf(page).first().click()
  await expect(sheet(page).locator('.dm-from')).toBeVisible()
  await expect(sheet(page)).toContainText('潛艇堡（雞柳）')
})

/* ── 一家店「挑」（段 3a，spec「食品庫地基重做 段 3」：吃什麼的搜尋進店）──
   大和：牛肉麵（屬於大和）＋茶葉蛋（不分店，11/10 午餐在大和記過 2 份）。進那家照最剛好排、每列剩幾卡與蛋白跟吃什麼同一支；
   挑不分店的茶葉蛋，送出的紀錄 vendor 是大和、份量照在大和上次那筆。 */
const AT_DAIWA = { eaten_on: '2026-11-10', meal: 'lunch', food_id: 25, qty: 2, mods: [], name: null, vendor: '大和' }
const daiwaFix = () => fixWith({ history: [AT_DAIWA, ...HISTORY] })
const storeHead = (page: Page) => sheet(page).locator('.sd-mhead[data-mode="choose"]')

test('搜尋結果的店家段頭點了進那家：寫幾樣（不出店類），每列剩幾卡與蛋白；「‹ 吃什麼」回到原本的搜尋', async ({ page }) => {
  await openDecide(page, daiwaFix())
  const box = sheet(page).getByRole('textbox', { name: '找想吃的' })
  await box.fill('牛肉麵')
  await sheet(page).getByRole('button', { name: '看 大和 全部' }).click()
  await expect(sheet(page).locator('.sheet-title')).toHaveText('大和')
  await expect(sheet(page).locator('.dm-line')).toHaveText('晚餐 · 還能吃 650 卡 · 蛋白質要 36 g')
  await expect(storeHead(page).locator('.sd-kind'), '店類是整理用的，挑的時候不出').toHaveCount(0)
  await expect(storeHead(page).locator('small')).toHaveText('2 樣')
  const r = sheet(page).locator('.sd-choose .dm-row')
  await expect(r).toHaveCount(2)
  await expect(r.filter({ hasText: '牛肉麵' })).toHaveAttribute('aria-label', '牛肉麵，600 卡，吃完剩 50 卡，蛋白質 30 克，選這個')
  // 茶葉蛋照在大和上次那筆（2 份）算：140 卡、蛋白 14
  await expect(r.filter({ hasText: '茶葉蛋' })).toHaveAttribute('aria-label', '茶葉蛋 ×2，140 卡，吃完剩 510 卡，蛋白質 14 克，選這個')

  await sheet(page).locator('.libp-head .back-btn').click()
  await expect(sheet(page).locator('.sheet-title')).toHaveText('吃什麼')
  await expect(box, '回去搜尋的字要還在').toHaveValue('牛肉麵')
  await expect(sheet(page).getByRole('button', { name: '看 大和 全部' })).toBeVisible()
})

test('只打店名：最上面一列「大和 全部 2 樣」，點了進那家', async ({ page }) => {
  await openDecide(page, daiwaFix())
  await sheet(page).getByRole('textbox', { name: '找想吃的' }).fill('大和')
  const all = sheet(page).locator('.dm-all')
  await expect(all).toHaveText('大和 全部 2 樣')
  await all.click()
  await expect(sheet(page).locator('.sheet-title')).toHaveText('大和')
  await expect(sheet(page).locator('.sd-choose .dm-row')).toHaveCount(2)
  // 打的不是店名：沒有那一列
  await sheet(page).locator('.libp-head .back-btn').click()
  await sheet(page).getByRole('textbox', { name: '找想吃的' }).fill('牛肉麵')
  await expect(sheet(page).locator('.dm-all')).toHaveCount(0)
})

test('在那家挑不分店的東西：進記一筆這一餐，送出的紀錄記成那家、份量照那家上次', async ({ page }) => {
  await openDecide(page, daiwaFix())
  await sheet(page).getByRole('textbox', { name: '找想吃的' }).fill('大和')
  await sheet(page).locator('.dm-all').click()
  await sheet(page).locator('.sd-choose .dm-row').filter({ hasText: '茶葉蛋' }).click()
  await expect(sheet(page).getByLabel('找食物')).toBeVisible()
  await expect(sheet(page).getByLabel('換餐別')).toHaveValue('dinner')
  await expect(sheet(page).locator('.meal-rows > li .mr-nm')).toHaveText([/茶葉蛋/])
  await sheet(page).locator('.log-main .pick-bar-btn').click()
  await expect(sheet(page)).toHaveCount(0)
  const written = await page.evaluate(() =>
    (window as unknown as StubWindow).__writes.filter((w) => w.table === 'intake' && w.method === 'POST').flatMap((w) => w.body as Record<string, unknown>[]),
  )
  expect(written.map((r) => [r.food_id, r.vendor, r.qty, r.meal, r.eaten_on])).toEqual([[25, '大和', 2, 'dinner', THU]])
})

test('在那家挑叫法掛在那家、還沒在那家記過的不分店東西：也記成那家，份量照它別處最近那次', async ({ page }) => {
  // 滷豆干不分店、叫法「大和 滷豆干」，只在全家記過 1.5 份：從大和挑，紀錄的店家要是大和（不是沿用上次那筆的全家）
  const TOFU = { ...food(34, '滷豆干', 120, 12, '配菜'), aliases: ['大和 滷豆干'] }
  const elsewhere = { eaten_on: '2026-11-12', meal: 'lunch', food_id: 34, qty: 1.5, mods: [], name: null, vendor: '全家' }
  await openDecide(page, fixWith({ foods: [...FOODS, TOFU], history: [elsewhere, ...HISTORY] }))
  await sheet(page).getByRole('textbox', { name: '找想吃的' }).fill('大和')
  await sheet(page).locator('.dm-all').click()
  await sheet(page).locator('.sd-choose .dm-row').filter({ hasText: '滷豆干' }).click()
  await sheet(page).locator('.log-main .pick-bar-btn').click()
  await expect(sheet(page)).toHaveCount(0)
  const written = await page.evaluate(() =>
    (window as unknown as StubWindow).__writes.filter((w) => w.table === 'intake' && w.method === 'POST').flatMap((w) => w.body as Record<string, unknown>[]),
  )
  expect(written.map((r) => [r.food_id, r.vendor, r.qty])).toEqual([[34, '大和', 1.5]])
})
