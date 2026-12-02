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

/* ── v2.174 整張卡左右滑（spec「幫我想翻頁改成圓底箭頭＋整張卡可滑」）──
   多一組咖哩飯：最剛好翻得到雞胸餐盒組、炸排骨、咖哩飯三個（鹹酥雞、牛肉麵被別張顯示著）。
   滑鼠拖曳模擬：每一步的速度壓在約 200 px/s（步距照拖的距離、每步的間隔由它推，換卡寬也不會變成在測甩；甩的門檻 400），
   放手前再停 200ms（超過 100ms 速度本來就當 0）。量的是位移那條規則。
   桌面測不到的：跟手手感、回彈、跟 sheet 下拉與捲動的分辨（touch-action）、左緣 20px（卡片左緣就在畫面 20px，滑鼠點不到 20px 內的卡），交給真機。 */
const SWIPE_FIX = () =>
  fixWith({ foods: [...FOODS, food(34, '咖哩飯', 700, 25, '丼飯類')], history: [...HISTORY, rec('2026-10-30', 'dinner', 34), rec('2026-10-25', 'dinner', 34)] })

/** 從 target 的（from 比例, 中線）起手，以約 200 px/s 拖 dx／dy，停 200ms 再放；放手前回傳卡片當下的橫向位移。 */
async function slowDrag(page: Page, target: ReturnType<Page['locator']>, dx: number, dy = 0, from = 0.6, during?: () => Promise<void>) {
  const b = (await target.boundingBox())!
  const x0 = b.x + b.width * from
  const y0 = b.y + b.height / 2
  await page.mouse.move(x0, y0)
  await page.mouse.down()
  const steps = 16
  const stepMs = Math.ceil((Math.hypot(dx, dy) / steps / 200) * 1000)
  for (let i = 1; i <= steps; i++) {
    await page.mouse.move(x0 + (dx * i) / steps, y0 + (dy * i) / steps)
    await page.waitForTimeout(stepMs)
  }
  await page.waitForTimeout(200)
  const held = await cardX(page, 'best')
  if (during) await during()
  await page.mouse.up()
  return held
}
/** 卡片當下的 translateX（沒有位移是 0）。 */
const cardX = (page: Page, group: string) =>
  card(page, group).evaluate((el) => new DOMMatrixReadOnly(getComputedStyle(el).transform === 'none' ? undefined : getComputedStyle(el).transform).m41)

test('整張卡滑：往左滑過一半＝下一個、往右＝上一個；不到一半放手彈回不換', async ({ page }) => {
  await openHelp(page, SWIPE_FIX())
  const best = card(page, 'best')
  await expect(best.locator('.help-pg-n')).toHaveText('1/3')
  const w = (await best.boundingBox())!.width
  const held = await slowDrag(page, best, -(w * 0.6))
  expect(held, '拖動中卡片跟著手指往左').toBeLessThan(-w * 0.4)
  await expect(best.locator('.help-items')).toHaveText('炸排骨便當')
  await expect(best.locator('.help-pg-n'), '跟箭頭同一套號碼').toHaveText('2/3')
  await expect.poll(() => cardX(page, 'best'), '翻完卡片回原位').toBe(0)
  await expect(sheet(page).locator('.help-ghost'), '翻頁路徑也收起兩旁').toHaveCount(0)

  await slowDrag(page, best, w * 0.6, 0, 0.3)
  await expect(best.locator('.help-pg-n')).toHaveText('1/3')
  await expect(best.locator('.help-items')).toHaveText('雞胸餐盒、茶葉蛋')

  // 不到一半：彈回、不換
  await slowDrag(page, best, -(w * 0.35))
  await expect.poll(() => cardX(page, 'best'), '彈回原位').toBe(0)
  await expect(best.locator('.help-pg-n')).toHaveText('1/3')
  await expect(best.locator('.help-items')).toHaveText('雞胸餐盒、茶葉蛋')
})

test('整張卡滑：拖到一半，旁邊跟著滑進來的是真的下一組／上一組（樣張乙③）；靜止時收起、只露邊', async ({ page }) => {
  await openHelp(page, SWIPE_FIX())
  const best = card(page, 'best')
  const deck = sheet(page).locator('.help-deck:has(> [data-group="best"])')
  const next = deck.locator('.help-ghost.is-next')
  const prev = deck.locator('.help-ghost.is-prev')
  /** 旁邊那張在 deck 裡看得到的寬度（兩個方框的橫向交集）。 */
  const shown = async (ghost: typeof next) => {
    const g = (await ghost.boundingBox())!
    const d = (await deck.boundingBox())!
    return Math.min(g.x + g.width, d.x + d.width) - Math.max(g.x, d.x)
  }
  await expect(next, '靜止時不掛旁邊那張').toHaveCount(0)
  await expect(prev).toHaveCount(0)
  const w = (await best.boundingBox())!.width
  // 往左拖 40%（不到一半）：下一組（炸排骨便當）從右邊跟著進來
  await slowDrag(page, best, -(w * 0.4), 0, 0.6, async () => {
    await expect(next).toBeVisible()
    await expect(prev, '第 1 個沒有上一組').toHaveCount(0)
    await expect(next.locator('.help-items')).toHaveText('炸排骨便當')
    await expect(next.locator('.help-pg-n')).toHaveText('2/3')
    // 箭頭也跟著進來（v2.176）：2/3 兩邊都翻得動，兩顆都不灰
    await expect(next.locator('.help-pg-b')).toHaveCount(2)
    await expect(next.locator('.help-pg-b[aria-disabled="true"]')).toHaveCount(0)
    expect(await shown(next), '下一組要真的露出來，不是在畫面外').toBeGreaterThan(w * 0.25)
    await expect(deck.locator('.help-peek'), '拖動中那條空白的邊收起').toBeHidden()
    // 旁邊那張讀屏與鍵盤看不到
    await expect(next).toHaveAttribute('aria-hidden', 'true')
    expect(await next.evaluate((el) => (el as HTMLElement & { inert: boolean }).inert)).toBe(true)
  })
  await expect.poll(() => cardX(page, 'best')).toBe(0)
  await expect(next, '落定後收起').toHaveCount(0)
  await expect(deck.locator('.help-peek.is-r')).toBeVisible()

  await best.getByRole('button', { name: '下一個：最剛好' }).click()
  await expect(best.locator('.help-pg-n')).toHaveText('2/3')
  // 往右拖：上一組（雞胸餐盒組）從左邊進來
  await slowDrag(page, best, w * 0.4, 0, 0.3, async () => {
    await expect(prev).toBeVisible()
    await expect(prev.locator('.help-items')).toHaveText('雞胸餐盒、茶葉蛋')
    await expect(prev.locator('.help-pg-n')).toHaveText('1/3')
    // 1/3 到頭：往前那顆灰、往後那顆不灰（跟翻過去之後真的那張一樣）
    await expect(prev.locator('.help-pg-b').first()).toHaveAttribute('aria-disabled', 'true')
    await expect(prev.locator('.help-pg-b').last()).not.toHaveAttribute('aria-disabled', 'true')
    expect(await shown(prev)).toBeGreaterThan(w * 0.25)
  })
  await expect.poll(() => cardX(page, 'best')).toBe(0)
  await expect(prev).toHaveCount(0)

  // 往左拖：滑進來的是最後一個（3/3），它往後那顆灰、往前那顆不灰（review：補到底的那一邊）
  await slowDrag(page, best, -(w * 0.4), 0, 0.6, async () => {
    await expect(next.locator('.help-pg-n')).toHaveText('3/3')
    await expect(next.locator('.help-pg-b').last()).toHaveAttribute('aria-disabled', 'true')
    await expect(next.locator('.help-pg-b').first()).not.toHaveAttribute('aria-disabled', 'true')
  })
  await expect.poll(() => cardX(page, 'best')).toBe(0)
})

test('整張卡滑：翻頁落定那一刻新的那組就在原位（不等下一幀）；系統取消（pointercancel）不算放手、不翻（review）', async ({ page }) => {
  await openHelp(page, SWIPE_FIX())
  const best = card(page, 'best')
  const w = (await best.boundingBox())!.width
  // 旁邊那張被卸掉的那一刻（同一個 task 的 microtask）記下這張卡的 transform
  await page.evaluate(() => {
    const deck = document.querySelector('[data-screen="log-sheet"] .help-deck:has(> [data-group="best"])')!
    const c = deck.querySelector<HTMLElement>('[data-group="best"]')!
    const w = window as unknown as { __settle: string[] }
    w.__settle = []
    new MutationObserver((ms) => {
      if (ms.some((m) => [...m.removedNodes].some((n) => (n as Element).classList?.contains('help-ghost')))) w.__settle.push(c.style.transform)
    }).observe(deck, { childList: true })
  })
  await slowDrag(page, best, -(w * 0.6))
  await expect(best.locator('.help-pg-n')).toHaveText('2/3')
  expect(await page.evaluate(() => (window as unknown as { __settle: string[] }).__settle[0]), '換成新的那組時位移已經清掉').toBe('none')

  // 拖過一半，系統取消（不是放手）：不翻
  await page.waitForTimeout(200)
  await slowDrag(page, best, -(w * 0.6), 0, 0.6, async () => {
    await page.evaluate(() => window.dispatchEvent(new PointerEvent('pointercancel', { bubbles: true, isPrimary: true, pointerId: 1, pointerType: 'mouse' })))
  })
  await expect.poll(() => cardX(page, 'best')).toBe(0)
  await expect(best.locator('.help-pg-n')).toHaveText('2/3')
})

test('整張卡滑：放手翻頁先滑完再換（v2.175，真機「像瞬移」）：整排接著滑到旁邊那張停在中間的位置，到位才換內容', async ({ page }) => {
  await openHelp(page, SWIPE_FIX())
  const best = card(page, 'best')
  const w = (await best.boundingBox())!.width
  // 記每一次寫進卡片 style 的位移（oldValue：滑完、清成 none 在同一個 task，回呼裡讀當下值只看得到 none），不逐幀取樣
  await page.evaluate(() => {
    const c = document.querySelector<HTMLElement>('[data-screen="log-sheet"] [data-group="best"]')!
    const w = window as unknown as { __xs: number[] }
    w.__xs = []
    const px = (s: string | null) => Number(/translateX\((-?[\d.]+)px\)/.exec(s ?? '')?.[1] ?? 0)
    new MutationObserver((ms) => {
      for (const m of ms) w.__xs.push(px(m.oldValue))
      w.__xs.push(px(c.getAttribute('style')))
    }).observe(c, { attributes: true, attributeFilter: ['style'], attributeOldValue: true })
  })
  const held = await slowDrag(page, best, -(w * 0.6))
  await expect(best.locator('.help-pg-n')).toHaveText('2/3')
  await expect.poll(() => cardX(page, 'best')).toBe(0)
  const xs = await page.evaluate(() => (window as unknown as { __xs: number[] }).__xs)
  expect(Math.min(...xs), `放手時在 ${Math.round(held)}，要接著滑到約一整張卡寬（${Math.round(w)}）才換`).toBeLessThan(-w * 0.9)
})

test('整張卡滑：拖動中比較高的旁邊那張不蓋到下面不能翻的卡（review）', async ({ page }) => {
  // 炸排骨便當改成很長的品名：最剛好翻得到雞胸餐盒組與它，旁邊那張品項四行、比這張高；換換口味只有牛肉麵、是不能翻的靜態卡
  const LONG = '炸排骨便當加滷蛋加青菜加豆干加海帶加貢丸湯加辣椒醬加酸菜加白飯加大加玉米濃湯加泡菜加荷包蛋加香腸加肉鬆加小黃瓜'
  await openHelp(page, fixWith({ foods: FOODS.map((f) => (f.id === 24 ? { ...f, name: LONG } : f)) }))
  const best = card(page, 'best')
  const variety = card(page, 'variety')
  await expect(variety.locator('.help-pg')).toHaveCount(0)
  const w = (await best.boundingBox())!.width
  await slowDrag(page, best, -(w * 0.6), 0, 0.6, async () => {
    const ghost = sheet(page).locator('.help-ghost.is-next')
    await expect(ghost.locator('.help-items')).toHaveText(LONG)
    const g = (await ghost.boundingBox())!
    const v = (await variety.boundingBox())!
    const x = Math.min(g.x + g.width, v.x + v.width) - 30
    const y = v.y + 12
    expect(g.y + g.height, '前提：旁邊那張真的長到下面那張卡的標題列').toBeGreaterThan(y)
    expect(x, '前提：量的點在旁邊那張的橫向範圍裡').toBeGreaterThan(g.x)
    // 旁邊那張是 pointer-events: none＋inert，elementFromPoint 會略過它：量的那一下暫時讓它打得到，量的是「誰畫在上面」
    const hit = await page.evaluate(([px, py]) => {
      const g = document.querySelector<HTMLElement>('.help-ghost.is-next')!
      g.style.pointerEvents = 'auto'
      g.inert = false
      const top = document.elementFromPoint(px, py)?.closest('[data-group], .help-ghost')
      g.style.pointerEvents = ''
      g.inert = true
      return top?.getAttribute('data-group') ?? 'ghost'
    }, [x, y])
    expect(hit, '下面那張卡蓋在旁邊那張上面').toBe('variety')
  })
})

test('整張卡滑：到頭往右、到底往左只拉得動約 1/4，放手彈回不翻；露邊只在還有的那一邊', async ({ page }) => {
  await openHelp(page, SWIPE_FIX())
  const best = card(page, 'best')
  const deck = sheet(page).locator('.help-deck:has(> [data-group="best"])')
  expect(await best.evaluate((el) => getComputedStyle(el).touchAction), '橫向歸手勢、縱向捲動與雙指縮放照留（WCAG 1.4.4）').toBe('pan-y pinch-zoom')
  await expect(deck.locator('.help-peek')).toHaveClass(['help-peek is-r'])
  const w = (await best.boundingBox())!.width
  const held = await slowDrag(page, best, w * 0.6, 0, 0.3)
  expect(held, `到頭那邊被阻尼（拖 ${Math.round(w * 0.6)} 只動 ${Math.round(held)}）`).toBeGreaterThan(w * 0.6 * 0.1)
  expect(held).toBeLessThan(w * 0.6 * 0.4)
  await expect.poll(() => cardX(page, 'best')).toBe(0)
  await expect(best.locator('.help-pg-n')).toHaveText('1/3')

  await best.getByRole('button', { name: '下一個：最剛好' }).click()
  await expect(best.locator('.help-pg-n')).toHaveText('2/3')
  await expect(deck.locator('.help-peek')).toHaveClass(['help-peek is-l', 'help-peek is-r'])
  await best.getByRole('button', { name: '下一個：最剛好' }).click()
  await expect(best.locator('.help-pg-n')).toHaveText('3/3')
  await expect(deck.locator('.help-peek')).toHaveClass(['help-peek is-l'])
  await slowDrag(page, best, -(w * 0.6))
  await expect.poll(() => cardX(page, 'best')).toBe(0)
  await expect(best.locator('.help-pg-n'), '到底不繞回').toHaveText('3/3')
  // 翻得到的只剩一個的卡（開心一下的咖哩飯正被最剛好顯示著，只剩鹹酥雞）：不能滑、沒有露邊
  await expect(sheet(page).locator('.help-deck:has(> [data-group="treat"])')).toHaveCount(0)
})

test('整張卡滑：從「就吃這個」起手拖不算按；以垂直為主的移動不翻頁', async ({ page }) => {
  await openHelp(page, SWIPE_FIX())
  const best = card(page, 'best')
  const w = (await best.boundingBox())!.width
  await slowDrag(page, best.locator('.help-go'), -(w * 0.6), 0, 0.5)
  await expect(best.locator('.help-pg-n')).toHaveText('2/3')
  await expect(sheet(page).locator('.sheet-title'), '還在幫我想，沒有被當成就吃這個').toHaveText('幫我想')
  await expect(sheet(page).locator('.meal-rows > li')).toHaveCount(0)

  // 往下拖 160、橫向只偏 30：交給捲動，卡片不動、不翻
  const held = await slowDrag(page, best, -30, 160)
  expect(held, '鎖成縱向後卡片不跟著橫移').toBe(0)
  await expect(best.locator('.help-pg-n')).toHaveText('2/3')
  // 沒拖動的點一下照樣是按（拖完 150ms 內補的那一下才吃掉）
  await page.waitForTimeout(200)
  await best.locator('.help-go').click()
  await expect(sheet(page).locator('.meal-rows > li .mr-nm')).toHaveText([/炸排骨便當/])
})

test('整張卡滑：點「就吃這個」時手指漂幾 px（已經開始拖、還沒鎖定方向）照樣是按（review）', async ({ page }) => {
  await openHelp(page, SWIPE_FIX())
  const best = card(page, 'best')
  /* 「甩了又停住才放手不算甩」只有 vitest 守（pageSwipe 的 idleMs）：這裡的 headless WebKit 量到的放手速度近乎 0，
     連沒停住的快甩都不會翻（實測 3/3），e2e 造不出甩，真機驗 */
  // 在「就吃這個」上按下、漂 5px（還沒鎖定方向）再放：算按
  const go = (await best.locator('.help-go').boundingBox())!
  await page.mouse.move(go.x + go.width / 2, go.y + go.height / 2)
  await page.mouse.down()
  // 每一步都等過一幀：motion 一幀才取一次指標，沒等的話放手前拖動根本沒開始，量不到「已經開始拖、還沒鎖定方向」
  await page.mouse.move(go.x + go.width / 2 - 3, go.y + go.height / 2 + 2)
  await page.waitForTimeout(50)
  await page.mouse.move(go.x + go.width / 2 - 4, go.y + go.height / 2 + 3)
  await page.waitForTimeout(50)
  await page.mouse.up()
  await expect(sheet(page).locator('.meal-rows > li .mr-nm'), '小漂移不能吃掉主按鈕').toHaveText([/雞胸餐盒/, /茶葉蛋/])
})

test('整張卡滑：減少動態時卡片不跟手，滑過門檻直接換', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await openHelp(page, SWIPE_FIX())
  const best = card(page, 'best')
  const w = (await best.boundingBox())!.width
  const held = await slowDrag(page, best, -(w * 0.6))
  expect(held, '不跟手').toBe(0)
  await expect(best.locator('.help-pg-n')).toHaveText('2/3')
})

test('圓底箭頭：可以按的是 --accent-soft 圓底＋主藍箭頭，到頭那顆 --fill 灰圓＋--ink-faint 灰箭頭；圓 36px、命中區 44px', async ({ page }) => {
  await openHelp(page, SWIPE_FIX())
  const best = card(page, 'best')
  const look = (name: string) =>
    best.getByRole('button', { name }).evaluate((b) => {
      const token = (v: string) => {
        const s = document.createElement('span')
        s.style.color = `var(${v})`
        document.body.append(s)
        const c = getComputedStyle(s).color
        s.remove()
        return c
      }
      const after = getComputedStyle(b, '::after')
      const r = b.getBoundingClientRect()
      return {
        circle: after.backgroundColor,
        arrow: getComputedStyle(b).color,
        size: [r.width, r.height, r.width - 2 * parseFloat(after.left)],
        want: { soft: token('--accent-soft'), accent: token('--accent'), fill: token('--fill'), faint: token('--ink-faint') },
      }
    })
  const on = await look('下一個：最剛好')
  expect([on.circle, on.arrow]).toEqual([on.want.soft, on.want.accent])
  expect(on.size).toEqual([44, 44, 36])
  const off = await look('上一個：最剛好')
  expect([off.circle, off.arrow]).toEqual([off.want.fill, off.want.faint])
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

