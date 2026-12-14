/* SpringSheet（全站精緻度改版 B0）：自製 spring sheet 取代 vaul。原本的試點「開始訓練」隨訓練模組移除（v2.182），
   元件行為改用記一筆 sheet 驗。這裡守的是元件本身的行為——開啟落定、各種關閉方式、下滑手勢的
   三種結果（慢拖回彈／拖過門檻關／輕甩關）、背景 inert、焦點、減少動態。
   **鍵盤升起時的位置（`--kb`／`--vvtop`）桌面測不出來，只能真機驗**（DESIGN v2.34–v2.35 同一條限制）。 */
import { test, expect, type Page, type Locator } from '@playwright/test'
import { SHEET_CLOSE_GUARD_MS } from '../src/lib/durations'
import { armClickDuringClose, centerOf, closeClickResult, openApp, openAppAt, springSettled } from './harness'

const sheet = (page: Page) => page.locator('[data-screen="log-sheet"]')
const cta = (page: Page) => page.locator('button.cta[aria-label="記一筆"]')
const scrim = (page: Page) => page.locator('.scrim')

async function openStartSheet(page: Page) {
  await openApp(page)
  await cta(page).click()
  await expect(sheet(page)).toBeVisible()
}

/* 收合中點頁面內容的兩條：點天空裡的日期列（落在 sheet 上緣 96px 以上）。釘在週三，同一週裡才有前一天可點 */
const PIN = '2026-12-09'
const PREV = '2026-12-08'
async function openSheetPinned(page: Page) {
  await openAppAt(page, PIN)
  await cta(page).click()
  await expect(sheet(page)).toBeVisible()
}
const prevDay = (page: Page) => page.locator(`.datectl-day[data-date="${PREV}"]`)

/** sheet 目前的 translateY（px）。 */
const ty = (el: Locator) => el.evaluate((n) => new DOMMatrix(getComputedStyle(n).transform).m42)
const settled = springSettled

/** 在把手上按下、往下拖 dy px（分 steps 步、每步間隔 gap ms），再放開。 */
async function dragHandle(page: Page, dy: number, steps: number, gap: number) {
  const b = (await sheet(page).locator('.sheet-grab').boundingBox())!
  const x = b.x + b.width / 2
  const y0 = b.y + 8
  await page.mouse.move(x, y0)
  await page.mouse.down()
  for (let i = 1; i <= steps; i++) {
    await page.mouse.move(x, y0 + (dy * i) / steps)
    if (gap) await page.waitForTimeout(gap)
  }
}

test('開啟：spring 進場後落定在 0，是 dialog、scrim 全亮', async ({ page }) => {
  await openStartSheet(page)
  await settled(sheet(page))
  expect(Math.abs(await ty(sheet(page))), '落定後 y 應為 0').toBeLessThan(0.5)
  await expect(sheet(page)).toHaveAttribute('role', 'dialog')
  expect(Number(await scrim(page).evaluate((n) => getComputedStyle(n).opacity))).toBeGreaterThan(0.95)
})

test('開啟的瞬間不會先出現在最終位置再跳走（第一幀就在畫面下方）', async ({ page }) => {
  await openApp(page)
  // 在 sheet 節點一出現就量它的 y：必須已經在下方，不是 0
  const first = await page.evaluate(
    () =>
      new Promise<number>((resolve) => {
        const mo = new MutationObserver(() => {
          const n = document.querySelector('[data-screen="log-sheet"]')
          if (n) {
            mo.disconnect()
            resolve(new DOMMatrix(getComputedStyle(n).transform).m42)
          }
        })
        mo.observe(document.body, { childList: true, subtree: true })
        document.querySelector<HTMLButtonElement>('button.cta[aria-label="記一筆"]')!.click()
      }),
  )
  expect(first, '節點剛掛上時 y 應該在畫面下方').toBeGreaterThan(100)
})

test('Escape 關閉：spring 收掉後節點才卸載', async ({ page }) => {
  await openStartSheet(page)
  await settled(sheet(page))
  await page.keyboard.press('Escape')
  await expect(sheet(page)).toHaveCount(0)
})

/* 沒指定 finalFocus 的 sheet：關掉後焦點回到開啟它的那顆按鈕，不掉到 body（Safari 點按鈕不給焦點，Base UI 的預設還不回去；2026-11-15） */
test('關閉後焦點回到開啟它的按鈕', async ({ page }) => {
  await openStartSheet(page)
  await settled(sheet(page))
  await page.keyboard.press('Escape')
  await expect(sheet(page)).toHaveCount(0)
  await expect(cta(page)).toBeFocused()
})

test('點 scrim 關閉', async ({ page }) => {
  await openStartSheet(page)
  await settled(sheet(page))
  await page.mouse.click(200, 60) // sheet 上方露出的區域
  await expect(sheet(page)).toHaveCount(0)
})

/* 收合約 0.8 秒，頭 300ms 擋連按，之後頁面要能點：scrim 與 popup 自己關掉
   pointerEvents 還不夠，Base UI 在 modal 時另有一層蓋滿全螢幕的內部背板。 */
test('收合中點頁面內容：點得到，不用等收合跑完', async ({ page }) => {
  await openSheetPinned(page)
  await settled(sheet(page))
  const point = await centerOf(prevDay(page))
  await armClickDuringClose(page, 'log-sheet', point, SHEET_CLOSE_GUARD_MS + 60)
  await sheet(page).getByRole('button', { name: '關閉' }).click()
  expect((await closeClickResult(page)).sheetStillThere, '前提：點擊落在收合中').toBe(true)
  await expect(prevDay(page), '這一下被吃掉了').toHaveAttribute('aria-pressed', 'true')
  await expect(sheet(page)).toHaveCount(0)
})

test('收合一開始點頁面內容：這一下被擋住，連按關閉不會穿透', async ({ page }) => {
  await openSheetPinned(page)
  await settled(sheet(page))
  const point = await centerOf(prevDay(page))
  await armClickDuringClose(page, 'log-sheet', point, 100)
  await sheet(page).getByRole('button', { name: '關閉' }).click()
  const { sheetStillThere, elapsedMs } = await closeClickResult(page)
  expect(sheetStillThere, '前提：點擊落在收合中').toBe(true)
  expect(elapsedMs, '前提：點擊落在透明罩還在的時候（機器太忙會超過，紅在這裡才不會誤報穿透）').toBeLessThan(SHEET_CLOSE_GUARD_MS)
  await expect(sheet(page)).toHaveCount(0)
  await expect(prevDay(page), '第二下穿透了').toHaveAttribute('aria-pressed', 'false')
})

test('收合中重開：回到定位、焦點在 sheet 裡、背景鎖回去，之後照常收得掉', async ({ page }) => {
  await openStartSheet(page)
  await settled(sheet(page))
  const point = await centerOf(cta(page))
  await armClickDuringClose(page, 'log-sheet', point, SHEET_CLOSE_GUARD_MS + 60)
  await sheet(page).getByRole('button', { name: '關閉' }).click()
  expect((await closeClickResult(page)).sheetStillThere, '前提：點擊落在收合中').toBe(true)
  await page.waitForTimeout(1200) // 比收合久：點擊沒接到的話 sheet 這時已經卸載
  await expect(sheet(page), '收合中點開啟鈕要能重開').toHaveCount(1)
  await settled(sheet(page))
  expect(Math.abs(await ty(sheet(page))), '重開後要回到 0').toBeLessThan(1)
  expect(await sheet(page).evaluate((n) => n.contains(document.activeElement)), '焦點要在 sheet 裡').toBe(true)
  expect(await page.evaluate(() => document.body.style.overflow), '背景要鎖回去').toBe('hidden')

  await page.keyboard.press('Escape')
  await expect(sheet(page)).toHaveCount(0)
  expect(await page.evaluate(() => document.body.style.overflow)).not.toBe('hidden')
})

test('標題列的關閉鈕關閉', async ({ page }) => {
  await openStartSheet(page)
  await sheet(page).getByRole('button', { name: '關閉' }).click()
  await expect(sheet(page)).toHaveCount(0)
})

test('關閉後再開：仍從畫面下方進場、再落定（不殘留上一次的位置）', async ({ page }) => {
  await openStartSheet(page)
  await settled(sheet(page))
  await page.keyboard.press('Escape')
  await expect(sheet(page)).toHaveCount(0)
  await cta(page).click()
  await expect(sheet(page)).toBeVisible()
  await settled(sheet(page))
  expect(Math.abs(await ty(sheet(page)))).toBeLessThan(0.5)
})

test('下滑手勢（慢拖、沒過門檻）：放手後 spring 回彈、sheet 還在', async ({ page }) => {
  await openStartSheet(page)
  await settled(sheet(page))
  await dragHandle(page, 40, 8, 25) // 約 200ms 拖 40px：速度低、位移遠小於 35%
  const mid = await ty(sheet(page))
  expect(mid, '拖到一半時 sheet 應跟著手指（1:1）').toBeGreaterThan(20)
  await page.mouse.up()
  await settled(sheet(page))
  expect(Math.abs(await ty(sheet(page))), '回彈後回到 0').toBeLessThan(0.5)
  await expect(sheet(page)).toBeVisible()
})

test('下滑手勢（慢拖過門檻）：放手後關閉', async ({ page }) => {
  await openStartSheet(page)
  await settled(sheet(page))
  const h = (await sheet(page).boundingBox())!.height
  await dragHandle(page, Math.round(h * 0.5), 12, 25) // 拖過 35%
  await page.mouse.up()
  await expect(sheet(page)).toHaveCount(0)
})

/* 輕甩在頁面內送 pointer 事件，不用 page.mouse（v2.182 換成記一筆 sheet 時踩到）。motion 的放手速度＝相鄰兩幀的
   位移÷幀時間戳差；這台 WebKit 拖動記一筆 sheet 時一幀要約 180ms，page.mouse 每步又等畫完，
   70px 分五步只量得到約 200–300 px/s，過不了 500 的輕甩門檻。所以先送 12px 讓拖曳開始，下一幀一次跳到 150px：
   幀長 270ms 以內速度都過 500；150px 仍低於 35%（約 227px），只靠位移不會關。 */
const flick = (page: Page) =>
  sheet(page)
    .locator('.sheet-grab')
    .evaluate(async (n) => {
      const r = n.getBoundingClientRect()
      const x = r.left + r.width / 2
      const y0 = r.top + 6
      const send = (type: string, target: EventTarget, dy: number) =>
        target.dispatchEvent(
          new PointerEvent(type, { bubbles: true, pointerId: 9, clientX: x, clientY: y0 + dy, button: 0, buttons: 1, isPrimary: true, pointerType: 'touch' }),
        )
      const frame = () => new Promise((res) => requestAnimationFrame(() => res(null)))
      send('pointerdown', n, 0)
      await frame()
      send('pointermove', window, 12)
      await frame()
      send('pointermove', window, 150)
      await frame()
      send('pointerup', window, 150)
    })

test('下滑手勢（輕輕一甩）：位移不大但速度快也會關', async ({ page }) => {
  await openStartSheet(page)
  await settled(sheet(page))
  await flick(page)
  await expect(sheet(page)).toHaveCount(0)
})

/** 在把手上送一次沒有移動的 pointerdown＋pointerup（單純點一下）。 */
const tapGrab = (page: Page) =>
  sheet(page)
    .locator('.sheet-grab')
    .evaluate((n) => {
      const init = { bubbles: true, pointerId: 7, clientX: 200, clientY: 500, button: 0, isPrimary: true, pointerType: 'touch' }
      n.dispatchEvent(new PointerEvent('pointerdown', init))
      window.dispatchEvent(new PointerEvent('pointerup', init))
    })

test('關閉中點一下把手：sheet 仍然收完並卸載（不會卡在半路變成關不掉的 modal）', async ({ page }) => {
  await openStartSheet(page)
  await settled(sheet(page))
  await page.keyboard.press('Escape')
  await page.waitForTimeout(60) // 關閉 spring 剛跑起來
  await tapGrab(page)
  await expect(sheet(page)).toHaveCount(0, { timeout: 2000 })
  // 卸載之後還能再開、再關，證明 Dialog 沒有殘留在 modal 狀態
  await cta(page).click()
  await expect(sheet(page)).toBeVisible()
  await settled(sheet(page))
  await page.keyboard.press('Escape')
  await expect(sheet(page)).toHaveCount(0)
})

/* 開啟 spring 會衝過頭到負值再回來；點在那一段時 y<0，接回條件只看 y>0.5 就會卡在頂端上方幾 px（v2.182 換成較高的記一筆 sheet 才撞到） */
test('開啟中點一下把手：sheet 接回去落定在 0（不會停在半路）', async ({ page }) => {
  await openStartSheet(page)
  await page.waitForTimeout(50) // 開啟 spring 還在跑
  await tapGrab(page)
  /* 輪詢到收斂在 0（這裡要的是「一直停在半路」也紅；`springSettled` 現在同樣要求停在 0，這段保留是為了 3 秒的較短時限）。
     舊版 settled 只看兩次讀數差很小，負載下讀到過 0.52 就判停，才另寫這段。 */
  await expect
    .poll(async () => Math.abs(await ty(sheet(page))), { message: '點一下之後應落定回 0', timeout: 3000 })
    .toBeLessThan(0.5)
})

test('scrim 是跟著 sheet 自己的高度淡出，落定時全亮、關到底時是 0', async ({ page }) => {
  await openStartSheet(page)
  await settled(sheet(page))
  expect(Number(await scrim(page).evaluate((n) => getComputedStyle(n).opacity))).toBeGreaterThan(0.99)
  const h = (await sheet(page).boundingBox())!.height
  await dragHandle(page, Math.round(h * 0.6), 10, 25) // 不放手，停在 60% 處
  const mid = Number(await scrim(page).evaluate((n) => getComputedStyle(n).opacity))
  // 以自己的高度算：1 − 0.6 ≈ 0.4。若誤用螢幕高度（745）當分母，這裡會是 0.48 上下
  expect(mid, `拖到自己高度的 60% 時 scrim 約剩 0.4，實際 ${mid}`).toBeGreaterThan(0.3)
  expect(mid).toBeLessThan(0.45)
  await page.mouse.up()
})

test('拖曳中 scrim 跟著變淡（隨位置，不是等放手）', async ({ page }) => {
  await openStartSheet(page)
  await settled(sheet(page))
  const before = Number(await scrim(page).evaluate((n) => getComputedStyle(n).opacity))
  await dragHandle(page, 140, 10, 20)
  const during = Number(await scrim(page).evaluate((n) => getComputedStyle(n).opacity))
  expect(during, `拖曳中 scrim 應變淡（${before} → ${during}）`).toBeLessThan(before - 0.1)
  await page.mouse.up()
})

test('往上拖不會把 sheet 拉出頂端（y 不為負）', async ({ page }) => {
  await openStartSheet(page)
  await settled(sheet(page))
  await dragHandle(page, -120, 8, 20)
  expect(await ty(sheet(page))).toBeGreaterThanOrEqual(-0.5)
  await page.mouse.up()
  await settled(sheet(page))
  await expect(sheet(page)).toBeVisible()
})

test('開著時背景對輔助技術是藏起來的、焦點留在 sheet 裡', async ({ page }) => {
  await openStartSheet(page)
  await settled(sheet(page))
  const inside = await page.evaluate(() => !!document.activeElement?.closest('[data-screen="log-sheet"]'))
  expect(inside, '開啟後焦點應進到 sheet').toBe(true)
  // 連按 Tab 走完一圈還多：焦點必須一直留在 sheet 裡。Base UI 的焦點陷阱靠兩端的 guard 接力，轉移可能是非同步的，
  // 所以每按一下就輪詢到「在 sheet 裡」，並記下走過哪些元素，證明確實在 sheet 內循環（不是卡在原地）
  const seen = new Set<string>()
  for (let i = 0; i < 6; i++) {
    await page.keyboard.press('Tab')
    await expect
      .poll(() => page.evaluate(() => !!document.activeElement?.closest('[data-screen="log-sheet"]')), { message: `第 ${i + 1} 次 Tab 後焦點應在 sheet 裡` })
      .toBe(true)
    seen.add(await page.evaluate(() => (document.activeElement as HTMLElement).getAttribute('aria-label') ?? (document.activeElement as HTMLElement).textContent?.trim().slice(0, 12) ?? ''))
  }
  // 每次都換到不同的元素＝焦點確實在 sheet 裡移動；卡在原地只會有一個
  expect(seen.size, `6 次 Tab 應在 sheet 內的元素間移動，實際只走過 ${[...seen].join('、')}`).toBeGreaterThanOrEqual(3)
  // Base UI 為了保留 aria-live 區域（讓讀屏仍念得出狀態變化），不會把 #root 整個藏起來，而是逐層往下藏沒有 live region 的兄弟；
  // 所以要驗的是「背景裡真正可操作的東西」（分頁按鈕）在輔助技術眼裡被藏起來，不是 #root 本身
  const bgHidden = await page.evaluate(() => {
    const tab = document.querySelector('.tab[aria-label="設定"]')
    return !!tab && !!tab.closest('[aria-hidden="true"],[inert]')
  })
  expect(bgHidden, '背景的分頁按鈕應被標成 aria-hidden 或 inert（讀屏不該掃到 sheet 後面）').toBe(true)
})

test('減少動態：進場與關閉改為幾乎瞬間（不跑 spring 位移）', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await openStartSheet(page)
  await expect.poll(() => ty(sheet(page)), { timeout: 600 }).toBeLessThan(0.5)
  await page.keyboard.press('Escape')
  await expect(sheet(page)).toHaveCount(0, { timeout: 1500 })
})

/* ── 記一筆 sheet（B1b 第一步：vaul → SpringSheet）用到的兩個新屬性 ──
   `locked`：AI 辨識中鎖住關閉。vaul 時代是 `dismissible={!scanBusy}`，那一條從來沒有 e2e，
   這裡補上；只擋關閉鈕沒用，Escape、點 scrim、下滑都會關，而誤關的代價是那張照片白拍。
   `initialFocus`＋`popupRef`：開啟時焦點落在 sheet 容器本身（與 vaul 版一致），不是第一顆餐別 chip。 */
const logSheet = (page: Page) => page.locator('[data-screen="log-sheet"]')

const SCAN_BODY = { name: '測試奶茶', basis: 'per_serving', serving_g: 17, kcal: 82, protein_g: 0.4, fat_g: 3.6, carb_g: 12.1 }
const PNG = {
  name: 'label.png',
  mimeType: 'image/png',
  buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64'),
}

async function openLogSheet(page: Page) {
  await openApp(page)
  await page.click('button.cta')
  await expect(logSheet(page)).toBeVisible()
  await settled(logSheet(page))
}

test('記一筆 sheet 開啟：焦點落在 sheet 容器本身，不是第一顆餐別 chip', async ({ page }) => {
  await openLogSheet(page)
  const focused = await page.evaluate(() => {
    const el = document.activeElement
    return { isSheet: el?.getAttribute('data-screen') === 'log-sheet', tag: `${el?.tagName.toLowerCase()}.${[...(el?.classList ?? [])].join('.')}` }
  })
  expect(focused.isSheet, `焦點應落在 [data-screen="log-sheet"] 本身，實際在 ${focused.tag}`).toBe(true)
})

test('AI 辨識中：Escape、點 scrim、下滑都收不掉記一筆 sheet；辨識結束後 Escape 收得掉', async ({ page }) => {
  await openLogSheet(page)
  // v2.167：新增食物在食品庫頁最上面
  await logSheet(page).locator('.log-tool', { hasText: '食品庫' }).click()
  const q = page.locator('input[aria-label="找食品庫"]')
  await q.click()
  await q.pressSequentially('測試奶茶', { delay: 30 })
  await page.getByRole('button', { name: '新增食物', exact: true }).click()
  await page.waitForSelector('#f-kcal')
  await page.evaluate((body) => {
    ;(window as unknown as { __scan: unknown }).__scan = { mode: 'ok', body, delayMs: 4500 }
  }, SCAN_BODY)
  await page.locator('[data-testid="f-scan-input"]').setInputFiles(PNG)
  await expect(page.locator('#f-vendor'), '辨識沒開始（欄位沒鎖住）').toBeDisabled()

  // 鎖住時關閉鈕按了沒反應，外觀要看得出來（最長鎖 45 秒）
  const close = logSheet(page).locator('.icon-btn[aria-label="關閉"]').first()
  await expect(close).toBeDisabled()
  await expect(close, '關閉鈕鎖住時要淡掉').toHaveCSS('opacity', '0.35')
  await expect(close).toHaveCSS('cursor', 'default')

  // 辨識中欄位全 disabled、焦點會掉到 body，Escape 到不了 Dialog；先把焦點放回 sheet，測的才是「鎖住」而不是「沒收到按鍵」
  await logSheet(page).focus()
  // 關閉是 spring（約 1 秒才卸載），所以「還在畫面上」不夠——要看它還停在 y=0，沒有開始往下收
  const stillOpen = async (msg: string) => {
    await page.waitForTimeout(400)
    expect(await ty(logSheet(page)), msg).toBeLessThan(2)
  }
  await page.keyboard.press('Escape')
  await stillOpen('辨識中 Escape 把 sheet 關了（開始往下收）')

  await page.mouse.click(200, 40) // sheet 上方露出的 scrim
  await stillOpen('辨識中點 scrim 把 sheet 關了（開始往下收）')

  const b = (await logSheet(page).locator('.sheet-grab').boundingBox())!
  await page.mouse.move(b.x + b.width / 2, b.y + 8)
  await page.mouse.down()
  for (let i = 1; i <= 12; i++) {
    await page.mouse.move(b.x + b.width / 2, b.y + 8 + 40 * i)
    await page.waitForTimeout(25)
  }
  expect(await ty(logSheet(page)), '辨識中拖把手，sheet 不該跟著手指走').toBeLessThan(2)
  await page.mouse.up()
  await stillOpen('辨識中下滑把 sheet 關了（開始往下收）')

  // 新增食物那頁的標題列也是下滑起手區（B1b 加的 SheetGrabZone），辨識中同樣要鎖住
  const head = (await logSheet(page).locator('.sheet-head').boundingBox())!
  await page.mouse.move(head.x + head.width / 2, head.y + head.height / 2)
  await page.mouse.down()
  for (let i = 1; i <= 12; i++) {
    await page.mouse.move(head.x + head.width / 2, head.y + head.height / 2 + 40 * i)
    await page.waitForTimeout(25)
  }
  expect(await ty(logSheet(page)), '辨識中拖標題列，sheet 不該跟著手指走').toBeLessThan(2)
  await page.mouse.up()
  await stillOpen('辨識中拖標題列把 sheet 關了（開始往下收）')

  await expect(page.locator('#f-kcal')).toHaveValue('82') // 辨識結束
  await expect(page.locator('#f-vendor'), '辨識結束後欄位該解鎖').toBeEnabled()
  await page.keyboard.press('Escape')
  await expect(logSheet(page), '辨識結束後 Escape 應該收得掉').toHaveCount(0)
})

/* 頂端把手只有約 12px 高、很難拉（真機回報）。標題列（v2.195 起標題「記一筆 · 晚餐」就是換餐選單；新增食物頁的標題列同）
   也當下滑起手區；點標題仍然是換餐，不能被當成拖曳。 */
test('記一筆 sheet：從標題列往下拖也能關閉', async ({ page }) => {
  await openLogSheet(page)
  const bar = (await logSheet(page).locator('.log-head').boundingBox())!
  const x = bar.x + 60 // 落在標題（換餐選單）上
  const y0 = bar.y + bar.height / 2
  await page.mouse.move(x, y0)
  await page.mouse.down()
  for (let i = 1; i <= 12; i++) {
    await page.mouse.move(x, y0 + 40 * i)
    await page.waitForTimeout(25)
  }
  expect(await ty(logSheet(page)), '從標題列起手，sheet 應該跟著手指走').toBeGreaterThan(100)
  await page.mouse.up()
  await expect(logSheet(page)).toHaveCount(0)
})

test('記一筆 sheet：點標題仍是換餐，sheet 不動、不關', async ({ page }) => {
  await openLogSheet(page)
  const select = logSheet(page).getByLabel('換餐別')
  // 點一下（不拖）：sheet 不動
  await select.click()
  await page.waitForTimeout(300)
  expect(Math.abs(await ty(logSheet(page))), '點標題後 sheet 應停在 y=0').toBeLessThan(2)
  await expect(logSheet(page)).toBeVisible()
  // 換一個目前沒選的餐：標題跟著換，sheet 照樣在
  const now = await select.inputValue()
  const other = now === 'lunch' ? 'dinner' : 'lunch'
  await select.selectOption(other)
  await expect(logSheet(page).locator('.sheet-title')).toHaveText(other === 'lunch' ? '記一筆 · 午餐' : '記一筆 · 晚餐')
  expect(Math.abs(await ty(logSheet(page))), '換餐後 sheet 應停在 y=0').toBeLessThan(2)
  await expect(logSheet(page)).toBeVisible()
})

/* v2.65：鍵盤升起時 sheet 頂緣收到狀態列（safe-area）下方，原本剛好貼著，使用者回報不好看，改留 12px
   （`--sheet-top-gap`，`.sheet` 的 top 用）。桌面產生不出鍵盤、
   env(safe-area-inset-top) 也回 0，所以直接把 `--kb` 設在 sheet 元素身上（理由見 food-library.spec 那條）。
   沒有鍵盤時仍是 96px——只有鍵盤升起那一刻才多這 12px。 */
test('鍵盤升起時近全高 sheet 的頂緣留 12px；沒有鍵盤時仍是 96px', async ({ page }) => {
  await openLogSheet(page)
  const top = async () => Math.round((await logSheet(page).boundingBox())!.y)
  expect(await top(), '沒有鍵盤時頂緣應為 96px（今日頁主數字露在上方）').toBe(96)
  await logSheet(page).evaluate((el) => el.style.setProperty('--kb', '400px'))
  expect(await top(), '鍵盤升起時頂緣應收到 safe-area（桌面 0）＋12px，不是貼著狀態列的 0').toBe(12)
})

/* 滑鼠不走 touch-action，桌面測不出實際手勢仲裁（只能真機）；這條守的是「線有接上」：
   標題列（SheetGrabZone）要是 pan-x，否則從標題起手的垂直拖曳會被瀏覽器接走（pointercancel）。
   v2.195 拿掉餐別膠囊那條橫向捲動列之後，標題列裡沒有捲動容器，touch-action 一路算到標題列為止。 */
test('下滑起手區的 touch-action 接線：標題列是 pan-x、裡面沒有橫向捲動容器', async ({ page }) => {
  await openLogSheet(page)
  const ta = (sel: string) => logSheet(page).locator(sel).first().evaluate((el) => getComputedStyle(el).touchAction)
  expect(await ta('.log-head'), '.log-head（SheetGrabZone）應為 pan-x').toBe('pan-x')
  const scrollers = await logSheet(page).locator('.log-head *').evaluateAll((els) => els.filter((e) => /auto|scroll/.test(getComputedStyle(e).overflowX)).length)
  expect(scrollers, '標題列裡有捲動容器，touch-action 會到它為止').toBe(0)
  expect(await ta('.sheet-grab'), '頂端把手維持 none').toBe('none')
})
