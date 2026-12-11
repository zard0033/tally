/* 食品庫的店家（段 3a，spec「食品庫地基重做 段 3」乙）：店家目錄、一家店（整理）、改店類、改店名、併店與 5 秒復原、
   舊名字「也叫 X ×」、在 X 加一樣、一張卡（店家那一行、換店家先補紀錄）。stores 讀不到 aliases 時照常（還沒跑 DDL 的樣子）。
   寫入不落地（stub 只記 __writes），所以改名、併店只驗送出的 rpc 參數；改名後的畫面由 rename_store 對線上驗（plan）。
   7-ELEVEN 有舊名字「7-11」：大亨堡的店家寫的是 7-11、茶葉蛋的紀錄也記成 7-11，都要算成 7-ELEVEN。 */
import { test, expect, type Page } from '@playwright/test'
import { FIX, TODAY } from './fixtures'
import { openApp, openFoodCard, openLibrary, openStore, shiftIso } from './harness'

test.describe.configure({ mode: 'parallel' })

const extra = (id: number, name: string, vendor: string | null, kcal: number, category: string) => ({
  id, name, vendor, kcal, protein: 8, fat: 4, carb: 20, category, category_manual: false,
})
const day = (n: number) => shiftIso(TODAY, -n)
const FIX_STORES = {
  ...FIX,
  foods: [...FIX.foods, extra(21, '茶葉蛋', '7-ELEVEN', 70, '配菜'), extra(22, '大亨堡', '7-11', 290, '速食')],
  stores: [
    { name: '7-ELEVEN', kind: '超商', aliases: ['7-11'] },
    { name: '全家', kind: '超商' },
  ],
  /* 7-ELEVEN 3 筆（兩筆記成舊名字 7-11）；全家 3 筆（無糖豆漿、不分店的香蕉、一筆沒對到食物的） */
  foodRecords: [
    { food_id: 21, vendor: '7-11', eaten_on: day(2) },
    { food_id: 21, vendor: '7-11', eaten_on: day(5) },
    { food_id: 22, vendor: '7-ELEVEN', eaten_on: day(9) },
    { food_id: 15, vendor: '全家', eaten_on: day(1) },
    { food_id: 17, vendor: '全家', eaten_on: day(3) },
    { food_id: null, vendor: '全家', eaten_on: day(4) },
  ],
} as unknown as typeof FIX

interface StubWindow {
  __writes: { path: string; table: string; method: string; body: Record<string, unknown> }[]
}
const writes = (page: Page, table?: string) =>
  page.evaluate((t) => (window as unknown as StubWindow).__writes.filter((w) => !t || w.table === t), table ?? null)
const head = (page: Page) => page.locator('.sd-mhead[data-mode="maintain"]')
const groupNames = (page: Page, title: string) =>
  page.locator('.lib-group', { has: page.locator('.lib-group-title', { hasText: new RegExp(`^${title}$`) }) }).locator('.lib-row .nm')

test('目錄：不分店在最上，店類一段一段、還沒定最後；舊名字的東西與紀錄算進正式那家', async ({ page }) => {
  await openApp(page, {}, FIX_STORES)
  await openLibrary(page)
  await expect(page.locator('.sd-dir').first().locator('.sd-srow')).toHaveAttribute('aria-label', '不分店，3 樣')
  await expect(page.locator('.sd-sec .sd-shead')).toHaveText(['超商· 2 家', '還沒定· 2 家'])
  // 7-ELEVEN 近 90 天 3 次、全家 2 次（沒對到食物的也算那家）→ 7-ELEVEN 在前
  await expect(page.locator('.sd-sec').first().locator('.sd-srow').first()).toHaveAttribute('aria-label', '7-ELEVEN，2 樣')
  await expect(page.locator('.sd-sec').first().locator('.sd-srow .tx b')).toHaveText(['7-ELEVEN', '全家'])
  await expect(page.locator('.sd-srow[aria-label^="7-11，"]'), '舊名字不該自己變成一家').toHaveCount(0)
  // 店類段頭是下面那張卡的標題：離上一張卡（不分店）比離自己那張卡遠
  const above = (await page.locator('.sd-dir').first().boundingBox())!
  const label = (await page.locator('.sd-sec .sd-shead').first().boundingBox())!
  const below = (await page.locator('.sd-sec .sd-dir').first().boundingBox())!
  expect(label.y - (above.y + above.height), '段頭上距要比下距大').toBeGreaterThan(below.y - (label.y + label.height))

  // 打舊名字找得到正式那家的東西，段頭寫正式店名
  await page.locator('[aria-label="搜尋食品庫"]').fill('7-11')
  await expect(page.locator('.sd-shead-hit')).toHaveText([/^7-ELEVEN/])
  await expect(page.locator('.lib-row .nm')).toHaveText(['大亨堡', '茶葉蛋'])
  // 打店類：那一類的店的東西照店分段（在全家記過的不分店香蕉也算，分在「不分店」那段）
  await page.locator('[aria-label="搜尋食品庫"]').fill('超商')
  await expect(page.locator('.sd-shead-hit', { hasText: '7-ELEVEN' })).toHaveCount(1)
  await expect(page.locator('.sd-shead-hit', { hasText: '全家' })).toHaveCount(1)
  await expect(page.locator('.lib-row .nm')).toHaveCount(5)
  expect((await page.locator('.lib-row .nm').allTextContents()).sort()).toEqual(['大亨堡', '茶葉蛋', '拿鐵', '無糖豆漿', '香蕉'].sort())
  await expect(page.locator('.lib-row .nm', { hasText: '雞胸餐盒' }), '別類的店不該進來').toHaveCount(0)
})

test('目錄捲到底：食藥署出處整行在 FAB 上面，不被蓋住', async ({ page }) => {
  // 店多到一頁放不下（只有店家列的店照樣列出）
  const many = Array.from({ length: 10 }, (_, i) => ({ name: `店${i + 1}`, kind: '便當' }))
  await openApp(page, {}, { ...FIX_STORES, stores: [...(FIX_STORES as unknown as { stores: object[] }).stores, ...many] } as unknown as typeof FIX)
  await openLibrary(page)
  const scroller = page.locator('[data-screen="food-library"] .settings')
  expect(await scroller.evaluate((el) => el.scrollHeight > el.clientHeight), '要捲得動才測得到').toBe(true)
  await scroller.evaluate((el) => el.scrollTo(0, el.scrollHeight))
  const credit = (await page.locator('.lib-attrib').boundingBox())!
  const fab = (await page.locator('.lib-fab').boundingBox())!
  expect(credit.y + credit.height, '出處被 FAB 蓋住').toBeLessThanOrEqual(fab.y)
})

test('一家店：店頭寫店類、幾樣、記過幾次；分「全家的」與「在全家記過、不分店的」；在全家加一樣預填店家', async ({ page }) => {
  await openApp(page, {}, FIX_STORES)
  await openLibrary(page)
  await openStore(page, '全家')
  await expect(head(page).locator('.sd-kind')).toHaveText('超商')
  await expect(head(page).locator('small')).toHaveText('3 樣 · 記過 3 次')
  // 在這家記過多的在前（無糖豆漿 1 次、拿鐵 0 次）
  await expect(groupNames(page, '全家的')).toHaveText(['無糖豆漿', '拿鐵'])
  await expect(groupNames(page, '在全家記過、不分店的')).toHaveText(['香蕉'])
  await expect(page.locator('.lib-row', { hasText: '香蕉' }).locator('.sub')).toContainText('在這家記過 1 次')
  await expect(page.locator('.sd-remove'), '有東西的店不給移除').toHaveCount(0)

  await page.getByRole('button', { name: '在全家加一樣' }).click()
  const sheet = page.locator('[data-screen="food-add-sheet"]')
  await expect(sheet.locator('.sheet-title')).toHaveText('在全家加一樣')
  await expect(page.locator('#lf-vendor')).toHaveValue('全家')

  // 返回食品庫回到目錄
  await page.keyboard.press('Escape')
  await expect(sheet).toHaveCount(0)
  await page.getByRole('button', { name: '返回食品庫' }).click()
  await expect(page.locator('.sd-srow').first()).toBeVisible()
})

test('改店類：寫打店類找得到幾樣，存了送 stores（你改的蓋掉系統猜的）', async ({ page }) => {
  await openApp(page, {}, FIX_STORES)
  await openLibrary(page)
  await openStore(page, '健康盒')
  await expect(head(page).locator('.sd-kind')).toHaveText('還沒定店類')
  await head(page).getByRole('button', { name: '改店' }).click()
  const ed = page.locator('.sd-sedit')
  await expect(ed.getByRole('button', { name: '儲存' }), '什麼都沒改不能存').toBeDisabled()
  await ed.locator('.sd-kinds').getByRole('button', { name: '便當', exact: true }).click()
  await expect(ed.locator('.sd-hint')).toHaveText('選了之後打「便當」也找得到健康盒的 1 樣。')
  await ed.getByRole('button', { name: '儲存' }).click()
  await expect.poll(() => writes(page, 'stores')).toHaveLength(1)
  const w = (await writes(page, 'stores'))[0]
  expect(w.method).toBe('POST')
  expect(w.body).toEqual({ name: '健康盒', kind: '便當' })
  await expect(ed, '存完收起').toHaveCount(0)
})

test('改店名：寫幾樣幾筆一起改、舊名字留著；送 rename_store 帶這家的所有寫法', async ({ page }) => {
  await openApp(page, {}, FIX_STORES)
  await openLibrary(page)
  await openStore(page, '7-ELEVEN')
  await head(page).getByRole('button', { name: '改店' }).click()
  const ed = page.locator('.sd-sedit')
  await ed.locator('#sd-name').fill('統一超商')
  await expect(ed.locator('.sd-hint')).toHaveText('2 樣與 3 筆紀錄的店家一起改成 統一超商。7-ELEVEN留下來當另一個名字，打它照樣算這家。')
  await ed.getByRole('button', { name: '儲存' }).click()
  await expect.poll(() => writes(page, 'rpc/rename_store')).toHaveLength(1)
  const body = (await writes(page, 'rpc/rename_store'))[0].body
  expect(body.new_name).toBe('統一超商')
  expect(body.new_kind).toBe('超商')
  expect([...(body.old_names as string[])].sort()).toEqual(['7-11', '7-ELEVEN'])
})

test('改店名存完：留在改好的那一家（不是跳回目錄），舊名字併進「也叫」', async ({ page }) => {
  await openApp(page, { renamePersist: true }, FIX_STORES)
  await openLibrary(page)
  await openStore(page, '7-ELEVEN')
  await head(page).getByRole('button', { name: '改店' }).click()
  await page.locator('.sd-sedit #sd-name').fill('統一超商')
  await page.locator('.sd-sedit').getByRole('button', { name: '儲存' }).click()
  await expect.poll(() => writes(page, 'rpc/rename_store')).toHaveLength(1)
  const top = page.locator('[data-screen="food-library"][data-store] .lib-topbar h1')
  await expect(top).toHaveText('統一超商')
  // 重讀完（食物與紀錄都換成新名字）還在這家：幾樣幾筆照舊、舊名字兩個都在
  await expect(head(page).locator('small')).toHaveText('2 樣 · 記過 3 次')
  await expect(page.locator('.sd-also li')).toHaveCount(2)
  expect((await page.locator('.sd-also li').allTextContents()).map((t) => t.trim()).sort()).toEqual(['也叫 7-11', '也叫 7-ELEVEN'])
  await expect(top).toHaveText('統一超商')
  await expect(page.locator('.sd-srow'), '跳回目錄了').toHaveCount(0)
})

test('改店名送成功、之後重讀失敗：不算沒改成，編輯收起、講一句請你重新整理', async ({ page }) => {
  await openApp(page, { refreshFailAfterRename: true }, FIX_STORES)
  await openLibrary(page)
  await openStore(page, '7-ELEVEN')
  await head(page).getByRole('button', { name: '改店' }).click()
  await page.locator('.sd-sedit #sd-name').fill('統一超商')
  await page.locator('.sd-sedit').getByRole('button', { name: '儲存' }).click()
  await expect.poll(() => writes(page, 'rpc/rename_store')).toHaveLength(1)
  await expect(page.locator('.sd-note')).toHaveText('改好了，畫面還沒跟上，重新整理看看')
  await expect(page.locator('.sd-sedit'), '改好了還開著編輯').toHaveCount(0)
  await expect(page.locator('.sheet-error'), '改好了不該寫失敗').toHaveCount(0)
})

test('刪除等著送時不能開始改店（刪除的復原會被併店的復原蓋掉）', async ({ page }) => {
  await openApp(page, {}, FIX_STORES)
  await openLibrary(page)
  await openStore(page, '全家')
  const card = await openFoodCard(page, '拿鐵')
  await card.getByRole('button', { name: '刪除 拿鐵' }).click()
  await expect(page.locator('.undo-pill')).toContainText('已刪除')
  await expect(head(page).getByRole('button', { name: '改店' })).toBeDisabled()
})

test('名字不能是空的：擋下、寫原因', async ({ page }) => {
  await openApp(page, {}, FIX_STORES)
  await openLibrary(page)
  await openStore(page, '全家')
  await head(page).getByRole('button', { name: '改店' }).click()
  await page.locator('#sd-name').fill('  ')
  await expect(page.locator('.sd-block')).toBeVisible()
  await expect(page.locator('.sd-sedit').getByRole('button', { name: '儲存' })).toBeDisabled()
})

test('打別家的舊名字＝併進那家：寫兩家各幾樣幾筆與「拆不回來」，5 秒內復原就不送', async ({ page }) => {
  await openApp(page, {}, FIX_STORES)
  await openLibrary(page)
  await openStore(page, '全家')
  await head(page).getByRole('button', { name: '改店' }).click()
  const ed = page.locator('.sd-sedit')
  await ed.locator('#sd-name').fill('7-11')
  const hint = ed.locator('.sd-merge')
  await expect(hint).toContainText('全家（3 樣、3 筆紀錄）會併進 7-ELEVEN（2 樣、3 筆紀錄），變成一家，拆不回來')
  await expect(hint).toContainText('按了 5 秒內可以復原')
  await expect(ed.locator('.sd-kinds'), '兩家都有店類，不問').toHaveCount(0)
  await ed.getByRole('button', { name: '併成一家' }).click()

  const pill = page.locator('.undo-pill')
  await expect(pill).toHaveText(/「全家」併進「7-ELEVEN」・復原/)
  await expect(head(page).getByRole('button', { name: '改店' }), '窗內不能再改').toBeDisabled()
  await pill.click()
  await expect(pill).toHaveCount(0)
  await page.waitForTimeout(5500)
  expect(await writes(page, 'rpc/rename_store'), '按了復原還是送了').toEqual([])
  await expect(page.locator('.lib-topbar h1'), '還在全家').toHaveText('全家')
})

test('併店 5 秒到才送：rename_store 帶兩家的所有寫法、併進 7-ELEVEN、不帶店類', async ({ page }) => {
  await openApp(page, {}, FIX_STORES)
  await openLibrary(page)
  await openStore(page, '全家')
  await head(page).getByRole('button', { name: '改店' }).click()
  await page.locator('#sd-name').fill('7-11')
  await page.getByRole('button', { name: '併成一家' }).click()
  expect(await writes(page, 'rpc/rename_store'), '窗內就送了').toEqual([])
  await expect.poll(() => writes(page, 'rpc/rename_store'), { timeout: 8000 }).toHaveLength(1)
  const body = (await writes(page, 'rpc/rename_store'))[0].body
  expect(body.new_name).toBe('7-ELEVEN')
  expect(body.new_kind).toBeNull()
  expect([...(body.old_names as string[])].sort()).toEqual(['7-11', '7-ELEVEN', '全家'])
})

test('「也叫 7-11 ×」：拿掉送那一列的 aliases（拿掉之後打 7-11 不再算這家）', async ({ page }) => {
  await openApp(page, {}, FIX_STORES)
  await openLibrary(page)
  await openStore(page, '7-ELEVEN')
  await expect(page.locator('.sd-also li')).toHaveText(['也叫 7-11'])
  await page.getByRole('button', { name: '不再把 7-11 算成 7-ELEVEN' }).click()
  await expect.poll(() => writes(page, 'stores')).toHaveLength(1)
  const w = (await writes(page, 'stores'))[0]
  expect(w.method).toBe('PATCH')
  expect(decodeURIComponent(w.path)).toContain('name=eq.7-ELEVEN')
  expect(w.body).toEqual({ aliases: [] })
})

test('卡：屬於某家的寫那家（點了回那家）；不分店的寫在哪幾家記過；類型點了出 16 格', async ({ page }) => {
  await openApp(page, {}, FIX_STORES)
  await openLibrary(page)
  await openStore(page, '不分店')
  const card = await openFoodCard(page, '香蕉')
  await expect(card.locator('.fc-shop-loose')).toContainText('不分店 · 在這幾家記過：')
  await expect(card.locator('.fc-st')).toHaveText(['全家超商'])
  await card.locator('.fc-type').click()
  await expect(card.locator('.fc-tc')).toHaveCount(16)
  await expect(card.locator('.fc-tc[aria-pressed="true"]')).toHaveText('點心')
  await card.locator('.fc-st').click()
  await expect(card).toHaveCount(0)
  await expect(page.locator('.lib-topbar h1')).toHaveText('全家')

  const c2 = await openFoodCard(page, '拿鐵')
  await expect(c2.getByRole('button', { name: '看 全家 全部' })).toContainText('店類 超商')
  await expect(c2.locator('#le-vendor')).toHaveValue('全家')
})

test('卡上換店家：先把沒記店家的舊紀錄補上原本那家，再改食物；店家寫舊名字存成正式店名', async ({ page }) => {
  await openApp(page, {}, FIX_STORES)
  await openLibrary(page)
  await openStore(page, '7-ELEVEN')
  // 大亨堡的店家原本寫 7-11：卡上顯示正式店名
  const card = await openFoodCard(page, '大亨堡')
  await expect(card.locator('#le-vendor')).toHaveValue('7-ELEVEN')
  await card.locator('#le-vendor').fill('全家')
  await card.locator('.lib-edit-actions .pick-bar-btn').click()
  await expect(card).toHaveCount(0)
  await expect.poll(async () => (await writes(page)).filter((w) => w.table === 'intake' || w.table === 'foods').length).toBe(2)
  const [fill, food] = (await writes(page)).filter((w) => w.table === 'intake' || w.table === 'foods')
  expect([fill.table, fill.method]).toEqual(['intake', 'PATCH'])
  expect(decodeURIComponent(fill.path)).toContain('food_id=eq.22')
  expect(fill.path).toContain('vendor=is.null')
  expect(fill.body).toEqual({ vendor: '7-ELEVEN' })
  expect([food.table, food.method]).toEqual(['foods', 'PATCH'])
  expect(food.body).toMatchObject({ vendor: '全家' })
})

test('卡上的店家打舊名字：存成正式店名，不補紀錄（沒換家）', async ({ page }) => {
  await openApp(page, {}, FIX_STORES)
  await openLibrary(page)
  await openStore(page, '7-ELEVEN')
  const card = await openFoodCard(page, '茶葉蛋')
  await card.locator('#le-kcal').fill('75')
  await card.locator('#le-vendor').fill('7-11')
  await card.locator('.lib-edit-actions .pick-bar-btn').click()
  await expect(card).toHaveCount(0)
  await expect.poll(async () => (await writes(page, 'foods')).length).toBe(1)
  expect((await writes(page, 'foods'))[0].body).toMatchObject({ vendor: '7-ELEVEN', kcal: 75 })
  expect(await writes(page, 'intake'), '沒換家不該補紀錄').toEqual([])
})

test('卡上查重先換正式店名：大亨堡改成「7-11 的茶葉蛋」擋下（7-ELEVEN 已有茶葉蛋）', async ({ page }) => {
  await openApp(page, {}, FIX_STORES)
  await openLibrary(page)
  await openStore(page, '7-ELEVEN')
  const card = await openFoodCard(page, '大亨堡')
  await card.locator('#le-name').fill('茶葉蛋')
  await card.locator('#le-vendor').fill('7-11')
  await expect(card.locator('.dup-block')).toBeVisible()
  await expect(card.locator('.lib-edit-actions .pick-bar-btn')).toBeDisabled()
})

test('併店等著送時：卡上不能存、不能刪（刪除的復原會蓋掉併店的復原）', async ({ page }) => {
  await openApp(page, {}, FIX_STORES)
  await openLibrary(page)
  await openStore(page, '全家')
  await head(page).getByRole('button', { name: '改店' }).click()
  await page.locator('.sd-sedit #sd-name').fill('7-11')
  await page.getByRole('button', { name: '併成一家' }).click()
  await expect(page.locator('.undo-pill')).toBeVisible()
  const card = await openFoodCard(page, '拿鐵')
  await expect(card.locator('.lib-edit-actions .pick-bar-btn')).toBeDisabled()
  await expect(card.getByRole('button', { name: '刪除 拿鐵' })).toBeDisabled()
  await expect(card.locator('.dup-note')).toHaveText('併店送出後才能存')
})

test('讀不到店家（stores 表讀不到）：不給改店（收集不到全部寫法，改了會漏）', async ({ page }) => {
  await openApp(page, { storesFail: true }, FIX_STORES)
  await openLibrary(page)
  await openStore(page, '7-ELEVEN')
  await expect(head(page).getByRole('button', { name: '改店' })).toBeDisabled()
})

test('stores 讀不到舊名字那欄（還沒跑 DDL）：目錄照常、店類照出，沒有「也叫」', async ({ page }) => {
  await openApp(page, { storesAliasFail: true }, FIX_STORES)
  await openLibrary(page)
  await expect(page.locator('.sd-sec .sd-shead').first()).toContainText('超商')
  // 沒有舊名字：7-11 寫的那些自己是一家
  await expect(page.locator('.sd-srow[aria-label^="7-11，"]')).toHaveCount(1)
  await openStore(page, '7-ELEVEN')
  await expect(page.locator('.sd-also')).toHaveCount(0)
  await expect(head(page).locator('.sd-kind')).toHaveText('超商')
})

test('沒東西也沒紀錄、有店家列的店：可以移除（送 DELETE stores）', async ({ page }) => {
  const fix = { ...FIX_STORES, stores: [...(FIX_STORES as unknown as { stores: object[] }).stores, { name: '空的店', kind: '便當' }] } as unknown as typeof FIX
  await openApp(page, {}, fix)
  await openLibrary(page)
  await openStore(page, '空的店')
  await expect(page.locator('.sd-only-records')).toHaveText('食品庫裡沒有空的店的東西')
  await page.getByRole('button', { name: '移除這家' }).click()
  await expect.poll(() => writes(page, 'stores')).toHaveLength(1)
  const w = (await writes(page, 'stores'))[0]
  expect(w.method).toBe('DELETE')
  expect(decodeURIComponent(w.path)).toContain('name=eq.空的店')
})
