/* 記一筆重做第二段「幫我想」（spec「記一筆重做：兩個情境」情境二，AC 11–13）。
   排序、理由、這週額度、翻頁與同家的規則由 src/lib/helpPick.test.ts 守；這裡驗畫面、翻頁、就吃這個、工具列下那一行，
   以及今日頁晚餐建議＝最剛好第一名與燈泡入口（v2.173）。
   日期釘在 2026-11-26（週四）19:30。每日目標自訂 1850／蛋白 120（不受公式影響），體重 65 kg → 每餐蛋白質 26～35.75 g。
   今天早午餐 480＋720＝1200 → 晚餐還能吃 650。各條都自己開 app、不共用狀態。 */
import { test, expect, type Page } from '@playwright/test'
import { deleteViaTap, gotoDate, openAppAt } from './harness'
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

test('翻頁：‹ n/N › 取代換一組；往後跳過別張卡正在顯示的、號碼只算翻得到的；只有一個候選的卡沒有翻頁（AC 11）', async ({ page }) => {
  await openHelp(page)
  // 最剛好的清單：雞胸餐盒組 → 鹹酥雞組（開心一下正在顯示）→ 牛肉麵（換換口味正在顯示）→ 炸排骨便當：翻得到的只有 2 個
  const best = card(page, 'best')
  await expect(best.locator('.help-pg-n')).toHaveText('1/2')
  await expect(best.locator('.help-pg')).toHaveAttribute('aria-label', '最剛好，第 1 個，共 2 個')
  await best.getByRole('button', { name: '下一個：最剛好' }).click()
  await expect(best.locator('.help-items')).toHaveText('炸排骨便當')
  await expect(best.locator('.help-why')).toHaveText('超 170 卡、蛋白質差 6 g')
  await expect(best.locator('.help-pg-n')).toHaveText('2/2')
  await best.getByRole('button', { name: '上一個：最剛好' }).click()
  await expect(best.locator('.help-items'), '看過的翻得回去').toHaveText('雞胸餐盒、茶葉蛋')
  // 換換口味、開心一下各只有一個候選：不出翻頁
  await expect(card(page, 'variety').locator('.help-pg')).toHaveCount(0)
  await expect(card(page, 'treat').locator('.help-pg')).toHaveCount(0)
  await expect(sheet(page).locator('.help-next'), '換一組拿掉了').toHaveCount(0)
})

test('翻頁：不繞回（到底按了沒反應、焦點留著）；別張卡翻到這張也有的那組，這張 N 少 1、正在看的不被換掉', async ({ page }) => {
  // 多一組咖哩飯 700 卡 25 g（10/30、10/25 吃過）：換換口味有牛肉麵、咖哩飯兩個；最剛好排在最後
  const CURRY = food(34, '咖哩飯', 700, 25, '丼飯類')
  await openHelp(page, fixWith({ foods: [...FOODS, CURRY], history: [...HISTORY, rec('2026-10-30', 'dinner', 34), rec('2026-10-25', 'dinner', 34)] }))
  const best = card(page, 'best')
  const variety = card(page, 'variety')
  const prev = best.getByRole('button', { name: '上一個：最剛好' })
  const next = best.getByRole('button', { name: '下一個：最剛好' })
  // 最剛好：雞胸餐盒組、炸排骨、咖哩飯（鹹酥雞、牛肉麵被別張顯示著，不算進 N、不佔號）
  await expect(best.locator('.help-pg-n')).toHaveText('1/3')
  expect(await prev.getAttribute('aria-disabled'), '在第 1 個：‹ 變淡').toBe('true')
  expect(await next.getAttribute('aria-disabled')).toBeNull()
  await expect(variety.locator('.help-pg-n')).toHaveText('1/2')

  await next.focus()
  await page.keyboard.press('Enter')
  await expect(best.locator('.help-items')).toHaveText('炸排骨便當')
  await expect(best.locator('.help-pg-n'), '號碼連續').toHaveText('2/3')
  await page.keyboard.press('Enter')
  await expect(best.locator('.help-items')).toHaveText('咖哩飯')
  await expect(best.locator('.help-pg-n')).toHaveText('3/3')
  expect(await next.getAttribute('aria-disabled'), '在最後一個：› 變淡').toBe('true')
  expect(await prev.getAttribute('aria-disabled')).toBeNull()
  const faint = await next.evaluate((b) => {
    const s = document.createElement('span')
    s.style.color = 'var(--ink-faint)'
    document.body.append(s)
    const want = getComputedStyle(s).color
    s.remove()
    return { got: getComputedStyle(b).color, want }
  })
  expect(faint.got, '變淡用 --ink-faint').toBe(faint.want)
  // 到底再按：不繞回第一個、焦點還在 › 上
  await page.keyboard.press('Enter')
  await expect(best.locator('.help-items')).toHaveText('咖哩飯')
  await expect(best.locator('.help-pg-n')).toHaveText('3/3')
  await expect(next).toBeFocused()
  // 最剛好正在顯示咖哩飯：換換口味只剩牛肉麵翻得到，翻頁收起
  await expect(variety.locator('.help-items')).toHaveText('牛肉麵')
  await expect(variety.locator('.help-pg')).toHaveCount(0)

  await prev.click()
  await expect(best.locator('.help-items')).toHaveText('炸排骨便當')
  await expect(variety.locator('.help-pg-n')).toHaveText('1/2')
  // 換換口味翻到咖哩飯：最剛好正在看的炸排骨不被換掉；咖哩飯不算了、讓出來的牛肉麵算進來，號碼照順序重排（雞胸餐盒組、牛肉麵、炸排骨）
  await variety.getByRole('button', { name: '下一個：換換口味' }).click()
  await expect(variety.locator('.help-items')).toHaveText('咖哩飯')
  await expect(variety.locator('.help-pg-n')).toHaveText('2/2')
  await expect(best.locator('.help-items')).toHaveText('炸排骨便當')
  await expect(best.locator('.help-pg-n')).toHaveText('3/3')
  await expect(best.locator('.help-pg')).toHaveAttribute('aria-label', '最剛好，第 3 個，共 3 個')
  await prev.click()
  await expect(best.locator('.help-items'), '往前一個是讓出來的牛肉麵').toHaveText('牛肉麵')
  await expect(variety.locator('.help-pg'), '牛肉麵被最剛好顯示著：換換口味只剩咖哩飯').toHaveCount(0)
})

test('翻頁：箭頭命中區 44×44、不撐高標題列（跟沒有翻頁的卡一樣高）', async ({ page }) => {
  await openHelp(page)
  const arrow = await card(page, 'best').locator('.help-pg-b').first().boundingBox()
  expect([arrow!.width, arrow!.height]).toEqual([44, 44])
  const h = async (g: string) => (await card(page, g).locator('.help-h').boundingBox())!.height
  expect(await h('best')).toBe(await h('treat'))
})

test('今日頁晚餐建議＝幫我想最剛好的第一名；燈泡打開記一筆直接在晚餐的幫我想，‹ 晚餐回記一筆、✕ 關回今日頁', async ({ page }) => {
  await openAppAt(page, THU, {}, fixWith(), '19:30:00')
  const sg = page.locator('.timeline .node').filter({ hasText: '晚餐' }).locator('.sg')
  await expect(sg.locator('.sg-src')).toHaveText('建議')
  await expect(sg.locator('.sg-items')).toHaveText('雞胸餐盒・茶葉蛋')
  await expect(sg.locator('.sg-kc')).toHaveText('450')

  await sg.getByRole('button', { name: '幫我想晚餐' }).click()
  await expect(sheet(page)).toBeVisible()
  await expect(sheet(page).locator('.sheet-title')).toHaveText('幫我想')
  await expect(sheet(page).locator('.libp-head .back-btn')).toHaveText('晚餐')
  await expect(sheet(page).locator('.libp-head .back-btn'), '一打開焦點就在「‹ 晚餐」').toBeFocused()
  await expect(card(page, 'best').locator('.help-items')).toHaveText('雞胸餐盒、茶葉蛋')
  // 幫我想裡翻到別組，今日頁那條不跟著變
  await card(page, 'best').getByRole('button', { name: '下一個：最剛好' }).click()
  await expect(card(page, 'best').locator('.help-items')).toHaveText('炸排骨便當')

  await sheet(page).locator('.libp-head .back-btn').click()
  await expect(sheet(page).getByLabel('找食物')).toBeVisible()
  await expect(sheet(page).locator('.log-tool[data-tool="help"]')).toBeFocused()
  await sheet(page).getByRole('button', { name: '關閉' }).click()
  await expect(sheet(page)).toHaveCount(0)
  await expect(sg.locator('.sg-items')).toHaveText('雞胸餐盒・茶葉蛋')

  // 再按一次燈泡，✕ 直接關回今日頁、焦點回燈泡
  await sg.getByRole('button', { name: '幫我想晚餐' }).click()
  await expect(sheet(page).locator('.sheet-title')).toHaveText('幫我想')
  await sheet(page).getByRole('button', { name: '關閉' }).click()
  await expect(sheet(page)).toHaveCount(0)
  await expect(sg.getByRole('button', { name: '幫我想晚餐' })).toBeFocused()
  // 從 CTA 開記一筆：照舊在主畫面
  await page.click('button.cta')
  await expect(sheet(page).getByLabel('找食物')).toBeVisible()
})

test('今日頁晚餐建議：在別天刪掉推過的那組紀錄、切回來就不再推它（review M1）', async ({ page }) => {
  // 晚餐只吃過兩組：雞胸餐盒（昨天 11/25）＝最剛好；牛肉麵（11/20）蛋白質不夠、排第二。intakePersist：記一筆那份近 60 天紀錄讀得到刪除
  const dinner = (id: number, eaten_on: string, f: (typeof FOODS)[number]) => ({
    id, eaten_on, meal: 'dinner', food_id: f.id, qty: 1, kcal: f.kcal, protein: f.protein, fat: f.fat, carb: f.carb, name: null, created_at: `${eaten_on}T11:00:00.000Z`,
    foods: { name: f.name, vendor: f.vendor, archived: false, category: f.category },
  })
  const fix = fixWith({ intakeYday: [dinner(401, '2026-11-25', FOODS[0])], repeatWindow: [dinner(402, '2026-11-20', FOODS[3])] })
  await openAppAt(page, THU, { intakePersist: true }, fix, '19:30:00')
  const sg = page.locator('.timeline .node').filter({ hasText: '晚餐' }).locator('.sg')
  await expect(sg.locator('.sg-items')).toHaveText('雞胸餐盒')
  await gotoDate(page, '2026-11-25')
  await expect(page.locator('.timeline .item')).toHaveCount(1)
  await deleteViaTap(page, 0)
  await expect(page.locator('.timeline .item')).toHaveCount(0)
  await gotoDate(page, THU)
  // 刪除在復原窗結束時才送出；送出後就要換成牛肉麵
  await expect(page.locator('.undo-bar')).toHaveCount(0, { timeout: 15_000 })
  await expect(sg.locator('.sg-items')).toHaveText('牛肉麵')
  await sg.getByRole('button', { name: '幫我想晚餐' }).click()
  await expect(card(page, 'best').locator('.help-items'), '跟幫我想第一名一致').toHaveText('牛肉麵')
})

test('避開當天別餐吃過的店：午餐吃燒臘店，今日頁與幫我想都不推燒臘店的便當', async ({ page }) => {
  const ROAST = { ...food(50, '燒臘便當', 600, 40, '便當'), vendor: '燒臘店' }
  const lunch = { ...item(302, 'lunch', 720), foods: { name: '叉燒飯', vendor: '燒臘店', category: '丼飯類' } }
  // 燒臘便當（11/25）蛋白質夠、最接近 650 ⇒ 沒有午餐那家的話它是第一名；牛肉麵（11/20）排在後面
  await openAppAt(page, THU, {}, fixWith({ foods: [...FOODS, ROAST], history: [rec('2026-11-25', 'dinner', 50), rec('2026-11-20', 'dinner', 30)], intake: [item(301, 'breakfast', 480), lunch] }), '19:30:00')
  const sg = page.locator('.timeline .node').filter({ hasText: '晚餐' }).locator('.sg')
  await expect(sg.locator('.sg-items')).toHaveText('牛肉麵')
  await sg.getByRole('button', { name: '幫我想晚餐' }).click()
  await expect(card(page, 'best').locator('.help-items')).toHaveText('牛肉麵')
  await expect(card(page, 'best').locator('.help-pg'), '燒臘便當不在清單上').toHaveCount(0)
})

test('今日頁晚餐建議超過今天剩的：跟幫我想最剛好同一組、同一句「超 N 卡」', async ({ page }) => {
  // 今天已經吃了 1800：晚餐只剩 50 卡，每一組都超（同「最剛好永遠不空」那條）
  await openAppAt(page, THU, {}, fixWith({ intake: [item(301, 'breakfast', 800), item(302, 'lunch', 1000)] }), '19:30:00')
  const sg = page.locator('.timeline .node').filter({ hasText: '晚餐' }).locator('.sg')
  await expect(sg.locator('.sg-items')).toHaveText('雞胸餐盒・茶葉蛋')
  await expect(sg.locator('.sg-kc')).toHaveText('超 400 卡')
  await sg.getByRole('button', { name: '幫我想晚餐' }).click()
  await expect(card(page, 'best').locator('.help-items')).toHaveText('雞胸餐盒、茶葉蛋')
  await expect(card(page, 'best').locator('.help-why')).toHaveText('超 400 卡')
})

const shop = (id: number, name: string, vendor: string, kcal: number, protein: number, category: string) => ({ ...food(id, name, kcal, protein, category), vendor })
const SHOP_FOODS = [
  ...FOODS,
  shop(40, '舒肥雞餐盒', '壯壯', 380, 40, '健康餐盒'),
  shop(41, '牛肉餐盒', '壯壯', 450, 35, '健康餐盒'),
  shop(42, '咖哩飯', '咖哩店', 700, 25, '丼飯類'),
]
/** 開記一筆晚餐（對照：先進幫我想看這一餐還空著時推什麼，再回來）、從搜尋加壯壯的舒肥雞餐盒、進幫我想。 */
async function helpWithShop(page: Page, history: unknown[], whenEmpty: string, emptyPage: string | null) {
  await openAppAt(page, THU, {}, fixWith({ foods: SHOP_FOODS, history }), '19:30:00')
  await page.click('button.cta')
  await sheet(page).locator('.chip', { hasText: '晚餐' }).click()
  await sheet(page).locator('.log-tool[data-tool="help"]').click()
  await expect(card(page, 'best').locator('.help-items'), '這一餐還是空的：照推').toHaveText(whenEmpty)
  if (emptyPage) await expect(card(page, 'best').locator('.help-pg-n')).toHaveText(emptyPage)
  await sheet(page).locator('.libp-head .back-btn').click()
  await sheet(page).getByLabel('找食物').fill('舒肥雞')
  await sheet(page).locator('.find-row:not([data-key="combo"])', { hasText: '舒肥雞餐盒' }).first().click()
  await sheet(page).locator('.log-tool[data-tool="help"]').click()
  await expect(sheet(page).locator('.sheet-title')).toHaveText('幫我想')
}

test('這一餐已經有正餐時只推同一家：已有壯壯的舒肥雞餐盒，咖哩店那組不推、壯壯的照推', async ({ page }) => {
  // 吃過的：牛肉餐盒（壯壯）＋珍奶（沒寫店家的飲料）1050 卡 40 g、咖哩飯（咖哩店）700 卡 25 g。
  // 這一餐還空著（還能吃 650、要補 35.75 g）：蛋白質夠的牛肉餐盒組在前、咖哩飯第二 ⇒ 1/2
  await helpWithShop(page, [rec('2026-11-25', 'dinner', 32), rec('2026-11-25', 'dinner', 41), rec('2026-11-24', 'dinner', 42)], '牛肉餐盒、珍奶', '1/2')
  // 加了舒肥雞餐盒（380／40）之後還能吃 270，牛肉餐盒組照推；咖哩飯不在清單上
  await expect(card(page, 'best').locator('.help-items')).toHaveText('牛肉餐盒、珍奶')
  await expect(sheet(page).locator('.help-card')).toHaveCount(1)
  await expect(card(page, 'best').locator('.help-pg'), '咖哩飯不在清單上：只剩一組，沒有翻頁').toHaveCount(0)
})

test('這一餐已經有正餐時只推同一家：只吃過別家的正餐＝空狀態，不退回別家', async ({ page }) => {
  await helpWithShop(page, [rec('2026-11-24', 'dinner', 42)], '咖哩飯', null)
  await expect(sheet(page).locator('.find-empty')).toHaveText('吃過的晚餐沒有同一家的')
  await expect(sheet(page).locator('.help-card')).toHaveCount(0)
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
