/* e2e 共用件。從 tally.spec.ts 抽出來的目的只有一個：**讓新的互動測試可以單獨跑**。

   tally.spec.ts 是 15 條路徑跑在同一個 test() 裡的累積狀態回歸（那是刻意的紀律，見該檔頭），
   代價是要驗證一條斷言就得重跑整份、還得等前面的路徑把狀態鋪好，一輪 20 秒起跳。
   除錯手勢／動畫這種要反覆試的東西，那個迴圈太慢——2026-07-29 有一條拖曳斷言就是因為
   每次驗證都要重跑全份，試了幾輪還是沒查出根因，最後只能放棄留白。

   所以：既有那串原樣保留，新的互動路徑寫成各自獨立的 test()，開場呼叫 openApp() 一行到位。
   跑單一條：npx playwright test -g "關鍵字" */
import { expect, type Locator, type Page } from '@playwright/test'
import { FIX, TODAY, USER_ID } from './fixtures'
import { seedFetchStub, type StubOptions } from './stub'

/** 種好 fetch stub 與 session，開到今日頁且資料已到齊。零真實網路請求。
 *  opts 原樣轉發給 seedFetchStub（StubOptions）。**authMode 不適用這支**：那條路徑根本到不了
 *  今日頁，會卡在等 #view-app——開機失敗的測試直接呼叫 seedFetchStub。 */
export async function openApp(page: Page, opts: StubOptions = {}, fix: typeof FIX = FIX) {
  await seedFetchStub(page, fix, TODAY, USER_ID, opts)
  await page.goto('/', { waitUntil: 'domcontentloaded' })
  await page.waitForSelector('#view-app:not([hidden])', { timeout: 5000 })
  // Today 只在 profile／weight／targets 都到齊才掛載，#view-app 出現不代表內容在了
  await page.waitForSelector('.gauge-num', { timeout: 5000 })
}

/** 同 openApp，但把「今天」釘在 iso（早上 9 點，之後時間照常流動）：週一、週六、跨月這類規則不能賭跑測當天。
 *  先裝時鐘再種 stub，順序不可反——stub 的 session 到期時間要用同一個時鐘算。跳時間不要用 fastForward（見 CLAUDE.md）。 */
export async function openAppAt(page: Page, iso: string, opts: StubOptions = {}, fix: typeof FIX = FIX, time = '09:00:00') {
  await page.clock.install({ time: new Date(`${iso}T${time}`) })
  await seedFetchStub(page, fix, iso, USER_ID, opts)
  await page.goto('/', { waitUntil: 'domcontentloaded' })
  await page.waitForSelector('#view-app:not([hidden])', { timeout: 5000 })
  await page.waitForSelector('.gauge-num', { timeout: 5000 })
}

/* ── 日期（v2.197：週列的柱子＋月曆）──────────────────────────
   下面三支 helper **從畫面上讀目前選中的日期再算目標，不依賴「今天是星期幾」**：今天若是週一，
   前一天不在週列裡，要展開月曆去點；今天若是 1 號，還要翻到上個月。 */

/** yyyy-mm-dd 加減天數（本地時區，不經 UTC）。e2e 不從 src 匯入——跑的是 build 後的 preview。 */
export function shiftIso(iso: string, days: number): string {
  const [y, m, d] = iso.split('-').map(Number)
  const dt = new Date(y, m - 1, d + days)
  const p = (n: number) => String(n).padStart(2, '0')
  return `${dt.getFullYear()}-${p(dt.getMonth() + 1)}-${p(dt.getDate())}`
}

/** 目前選中的日期（週列裡 aria-pressed 的那一欄）。 */
export async function currentIso(page: Page): Promise<string> {
  const iso = await page.locator('.wr-day[aria-pressed="true"]').getAttribute('data-date')
  if (!iso) throw new Error('日期元件裡找不到選中的日期')
  return iso
}

/** 切到某天：週列裡有就直接點，沒有就展開月曆（必要時翻月）再點，點完把月曆收回去
 *  （月曆開著時選日期不會自己收合，後面的測試都假設月曆是收著的）。 */
export async function gotoDate(page: Page, iso: string) {
  const bar = page.locator(`.wr-day[data-date="${iso}"]`)
  if ((await bar.count()) > 0) {
    await bar.click()
    return
  }
  const month = page.locator('.datectl-month')
  if ((await month.count()) === 0) await page.locator('.datectl-title').click()
  const day = month.locator(`[data-date="${iso}"]`)
  for (let i = 0; i < 24 && (await day.count()) === 0; i++) {
    const shown = await month.getAttribute('data-month')
    await page.getByRole('button', { name: iso.slice(0, 7) < shown! ? '上個月' : '下個月' }).click()
  }
  await day.click()
  await page.locator('.datectl-title').click()
  await expect(month).toHaveCount(0)
}

export async function prevDay(page: Page) {
  await gotoDate(page, shiftIso(await currentIso(page), -1))
}

export async function nextDay(page: Page) {
  await gotoDate(page, shiftIso(await currentIso(page), 1))
}

export async function must(page: Page, sel: string, label: string) {
  if ((await page.locator(sel).count()) === 0) {
    throw new Error(`契約缺失：${label}　selector \`${sel}\` 在畫面上不存在`)
  }
}

/* waitForTimeout 之後立刻 count() 一次是賭一個固定毫秒數在所有並行負載下都夠——
   tally.spec.ts 同時起跑時 CPU 被搶，React 狀態更新／DOM 移除可能比那個數字慢，
   斷言就會在「其實還沒到，只是還沒等到」的時候讀到舊值（2026-07-31 verifier 抓到，
   e2e/interaction.spec.ts 的 undo 跨日期／日期快取 4 各掛過一次）。
   改用 Playwright 內建的輪詢斷言：有明確的到達條件（count 等於期望值），
   到了就馬上通過，沒到才等到 timeout 才真的失敗——不是「等更久」，是「等對事」。 */
export async function waitCount(page: Page, sel: string, n: number, msg: string, timeout = 5000) {
  await expect(page.locator(sel), msg).toHaveCount(n, { timeout })
}

export async function mustText(page: Page, sel: string, want: string, label: string) {
  const got = ((await page.locator(sel).first().textContent()) ?? '').trim()
  if (!got.includes(want)) throw new Error(`${label}：預期含「${want}」，實際「${got}」`)
}

export function check(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error(msg)
}

export const numFrom = async (page: Page, sel: string) =>
  Number(((await page.locator(sel).first().textContent()) ?? '').replace(/[^\d.-]/g, ''))

/* 逐點移動＋每點停一小段。`mouse.move(x, y, { steps })` 在冷頁面上不足以讓 motion 的
   drag 起手——實測同一個手勢連跑四次全都沒觸發拖曳、收尾等於一次 click，於是「拖了
   沒刪」這種斷言會在什麼都沒發生的情況下綠著（verifier 抓到的假通過風險）。 */
export async function slowDrag(page: Page, from: { x: number; y: number }, path: { x: number; y: number }[]) {
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  for (const p of path) {
    await page.mouse.move(p.x, p.y)
    await page.waitForTimeout(16)
  }
  await page.mouse.up()
}

/** 從起點到終點切成 n 段，配合 slowDrag 用 */
export const leg = (from: { x: number; y: number }, to: { x: number; y: number }, n = 10) =>
  Array.from({ length: n }, (_, i) => ({
    x: from.x + ((to.x - from.x) * (i + 1)) / n,
    y: from.y + ((to.y - from.y) * (i + 1)) / n,
  }))

/* ── 今日頁的餐（v2.197）：平常一餐一列，點了才展開品項；同時只開一餐，只有一樣的餐打開就直接是編輯 ── */

export type Meal = 'breakfast' | 'lunch' | 'dinner' | 'snack'

/** 某一餐那一列。 */
export const mealRow = (page: Page, meal: Meal) => page.locator(`.meal[data-meal="${meal}"]`)
/** 某一餐左邊那顆大鈕：記了＝展開收起，沒記＝開記一筆。 */
export const mealMain = (page: Page, meal: Meal) => mealRow(page, meal).locator('.meal-main')

/** 展開某一餐（已經開著就不動），等托盤長完。 */
export async function openMeal(page: Page, meal: Meal): Promise<Locator> {
  const main = mealMain(page, meal)
  await expect(main, `${meal} 沒有東西可以展開`).toHaveAttribute('aria-expanded', /true|false/)
  if ((await main.getAttribute('aria-expanded')) === 'false') await main.click()
  await expect(mealRow(page, meal).locator('.meal-tray')).toBeVisible()
  await settled(mealRow(page, meal), `${meal} 的托盤沒有停下來`)
  return mealRow(page, meal)
}

/** 打開某一餐裡某一樣的編輯區。 */
export async function openEdit(page: Page, meal: Meal, name?: string | RegExp): Promise<Locator> {
  const row = await openMeal(page, meal)
  const item = name === undefined ? row.locator('.item').first() : row.locator('.item').filter({ has: page.locator('.nm', { hasText: name }) })
  if ((await item.locator('.item-editor').count()) === 0) await item.locator('.item-content').click()
  await expect(item.locator('.item-editor')).toBeVisible()
  await settled(item)
  return item
}

/** 看的這天記了哪些東西，照畫面順序（不給 meal＝四餐全部）。品項收在餐列裡，所以從收合列的讀屏名讀
 *  （「早餐，乳清（1匙） 2 份、無糖豆漿，330 卡」），不必先展開。要等畫面到齊時外面包 expect.poll。 */
export async function mealItems(page: Page, meal?: Meal): Promise<string[]> {
  const mains = page.locator(meal ? `.meal.is-done[data-meal="${meal}"] .meal-main` : '.meal.is-done .meal-main')
  const labels = await mains.evaluateAll((els) => els.map((el) => el.getAttribute('aria-label') ?? ''))
  return labels.flatMap((l) => l.split('，')[1]?.split('、') ?? []).filter(Boolean).map((n) => n.replace(/ [\d.]+ 份$/, ''))
}

/** 打開某一餐裡 id 那一筆的編輯區（只有一樣的餐一展開就是編輯）。 */
export async function openRow(page: Page, meal: Meal, id: number): Promise<Locator> {
  await openMeal(page, meal)
  const item = page.locator(`.item[data-row="${id}"]`)
  if ((await item.locator('.item-editor').count()) === 0) await item.locator('.item-content').click()
  await expect(item.locator('.item-editor')).toBeVisible()
  await settled(item)
  return item
}

/* 累積狀態的路徑開場先把第一列正規化成關閉，斷言才不會建在上一條留下的中間狀態上。
   v2.20 起「活躍」有兩種樣子（is-open＝左滑露出刪除鈕、is-edit＝點按展開編輯區），
   兩種都要收——點一下 .item-content 對兩者都是收合（同一顆 active state）。 */
export async function closeFirstRow(page: Page) {
  const row = page.locator('.timeline .item-row').first()
  if ((await row.count()) === 0) return
  if (await row.evaluate((el) => el.classList.contains('is-open') || el.classList.contains('is-edit'))) {
    await page.locator('.timeline .item-content').first().click()
    await page.waitForTimeout(300)
  }
}

/** 就地編輯展開「改餐別、品名、營養」（v2.162 起預設收著，spec「記店家改版」D）。編輯區要先打開。 */
export async function openEditMore(page: Page, row: string) {
  const more = page.locator(`${row} .item-editor .ed-more`)
  if ((await more.getAttribute('aria-expanded')) !== 'true') await more.click()
  await expect(page.locator(`${row} .item-editor .ed-more-body`)).toBeVisible()
}

/** 不經手勢的刪除路徑：展開那一餐 → 點品項打開編輯區 → 按裡面的垃圾桶。
 *  不給 meal＝第一個有東西的餐（FIX 是早餐的乳清）。入口再搬只改這裡，不必回頭掃每一條刪除測試。 */
export async function deleteViaTap(page: Page, meal?: Meal, name?: string | RegExp) {
  const which = meal ?? ((await page.locator('.meal.is-done').first().getAttribute('data-meal')) as Meal)
  const item = await openEdit(page, which, name)
  await item.locator('.ed-del').click()
}

/** 左滑要有兩樣以上的餐（只有一樣的餐打開就是編輯，編輯中的白卡不能滑）：午餐兩樣，熱量高的排前面。 */
export const FIX_SWIPE: typeof FIX = {
  ...FIX,
  intake: [...FIX.intake, { id: 103, meal: 'lunch', qty: 1, kcal: 80, protein: 7, fat: 5, carb: 1, name: null, foods: { name: '溫泉蛋', vendor: '減醣廚房' } }],
}
/** 開到今日頁、午餐展開，第一列（雞胸餐盒）可以左滑。 */
export async function openSwipe(page: Page, opts: StubOptions = {}) {
  await openApp(page, opts, FIX_SWIPE)
  await openMeal(page, 'lunch')
}

/** 第 n 列的可觀察狀態。斷言與探針共用——量出來再改，不要用推理決定手勢的門檻。 */
export async function rowState(page: Page, n = 0) {
  const row = page.locator('.timeline .item-row').nth(n)
  const slide = page.locator('.timeline .item-slide').nth(n)
  return {
    count: await page.locator('.timeline .item').count(),
    open: (await row.count()) > 0 && (await row.evaluate((el) => el.classList.contains('is-open'))),
    transform: (await slide.count()) > 0 ? await slide.evaluate((el) => getComputedStyle(el).transform) : 'gone',
    undoBar: await page.locator('.undo-bar').count(),
  }
}

/** 第 n 列 .item-content 的中心偏右起手點（避開左邊的品名文字） */
export async function grabPoint(page: Page, n = 0) {
  const box = await page.locator('.timeline .item-content').nth(n).boundingBox()
  expect(box, '拿不到品項座標').not.toBeNull()
  return { x: box!.x + box!.width - 20, y: box!.y + box!.height / 2 }
}

/** 預約：sheet 一開始收合（popup 的 pointerEvents 變 none），過 afterMs 就對這個座標點一下。
 *  整段在頁內跑，不用 waitForTimeout 再 mouse.click：全量跑時機器滿載，Playwright 來回的時間可能比收合還久，
 *  點擊落在卸載之後就驗不到收合中的情境了。用 elementFromPoint 取目標，所以蓋在上面的背板一樣會把這一下吃掉。
 *  先呼叫這支、再觸發關閉，結果由 closeClickResult 取。 */
export async function armClickDuringClose(page: Page, screen: string, point: { x: number; y: number }, afterMs: number) {
  await page.evaluate(
    ({ screen, point, afterMs }) => {
      const sheet = document.querySelector<HTMLElement>(`[data-screen="${screen}"]`)!
      ;(window as unknown as { __closeClick: Promise<{ sheetStillThere: boolean; elapsedMs: number }> }).__closeClick = new Promise((resolve) => {
        const observer = new MutationObserver(() => {
          if (sheet.style.pointerEvents !== 'none') return
          observer.disconnect()
          const start = performance.now()
          setTimeout(() => {
            const hit = document.elementFromPoint(point.x, point.y) as HTMLElement | null
            resolve({ sheetStillThere: sheet.isConnected, elapsedMs: Math.round(performance.now() - start) })
            // 焦點比照真實點擊：Safari 點按鈕不會取得焦點、原本的焦點掉到 body。SVG 沒有 .click()，所以發事件
            ;(document.activeElement as HTMLElement | null)?.blur()
            hit?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
          }, afterMs)
        })
        observer.observe(sheet, { attributes: true, attributeFilter: ['style'] })
      })
    },
    { screen, point, afterMs },
  )
}

export const closeClickResult = (page: Page) =>
  page.evaluate(() => (window as unknown as { __closeClick: Promise<{ sheetStillThere: boolean; elapsedMs: number }> }).__closeClick)

/** 等 SpringSheet 的 spring 落定在 0：相隔 80ms 的兩次讀數都在 0 附近（translateY，JS 動畫，`getAnimations()` 看不到）。
 *  只看「兩次讀數一樣」會在衝過頭的最高點誤判（那一瞬速度≈0；CI 沒有 GPU、幀更慢，2026-11-11 診斷實測停在 −8）；
 *  只看「在 0 附近」會在 spring 往回穿過 0 的那一瞬誤判。兩個都要。呼叫點的終點必須是 0（拖住不放時不能用）。 */
export async function springSettled(el: Locator) {
  const ty = () => el.evaluate((n) => new DOMMatrix(getComputedStyle(n).transform).m42)
  await expect
    .poll(
      async () => {
        const a = await ty()
        await el.page().waitForTimeout(80)
        return Math.max(Math.abs(a), Math.abs(await ty()))
      },
      { message: 'spring 應落定在 0', timeout: 5000 },
    )
    .toBeLessThan(0.5)
}

/** 等元素停下來再動手或量：它自己、子孫、祖先都沒有在跑的有限次動畫（CSS transition／animation、WAAPI），
 *  而且相隔 80ms 的兩次讀數（位置、尺寸、祖先鏈累乘的不透明度）一樣——Motion 這類 JS 每幀寫 style 的動畫 `getAnimations()` 看不到，靠讀數抓。
 *  取代「`waitForTimeout(N)` 等動畫跑完」：CI 沒有 GPU，WebKit 幀率掉到約 30Hz，本機量出來夠的 N 到 CI 就不夠
 *  （2026-11-10～13 雲端全量紅 8 次，5 次是這類，見 wiki e2e-reference）。無限循環的動畫（光暈、等待插圖）不算。
 *  spring 要等「落定在 0」用 springSettled（衝過頭的最高點兩次讀數也可能一樣）。 */
export async function settled(target: Locator, message = '元素的動畫沒有停下來') {
  const sample = () =>
    target.evaluate((el) => {
      const chain: Element[] = []
      for (let n: Element | null = el; n; n = n.parentElement) chain.push(n)
      const running = [...el.getAnimations({ subtree: true }), ...chain.slice(1).flatMap((n) => n.getAnimations())].filter(
        (a) => (a.pending || a.playState === 'running') && a.effect?.getComputedTiming().iterations !== Infinity,
      ).length
      const r = el.getBoundingClientRect()
      const opacity = chain.reduce((o, n) => o * Number(getComputedStyle(n).opacity), 1)
      return { running, at: [r.x, r.y, r.width, r.height].map((v) => v.toFixed(1)).join(','), opacity: opacity.toFixed(3) }
    })
  await expect
    .poll(
      async () => {
        const a = await sample()
        await target.page().waitForTimeout(80)
        const b = await sample()
        return a.running === 0 && b.running === 0 && a.at === b.at && a.opacity === b.opacity
      },
      { message, timeout: 5000 },
    )
    .toBe(true)
}

/** 元素中心點，給 armClickDuringClose 用。 */
export async function centerOf(locator: Locator) {
  const box = (await locator.boundingBox())!
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
}

/** 在元素上派一個觸控事件（client 座標）。桌面 WebKit 不能 `new Touch`，這裡用一般 Event 掛上
 *  touches／changedTouches——React 與 recharts 讀的就是這兩個欄位（v2.149）。touchend／touchcancel 的 touches 是空的。 */
export async function touch(target: Locator, type: 'touchstart' | 'touchmove' | 'touchend' | 'touchcancel', x: number, y: number) {
  await target.evaluate(
    (el, { type, x, y }) => {
      const t = { identifier: 1, target: el, clientX: x, clientY: y, pageX: x + window.scrollX, pageY: y + window.scrollY, screenX: x, screenY: y }
      const down = type === 'touchstart' || type === 'touchmove'
      const e = new Event(type, { bubbles: true, cancelable: true })
      Object.defineProperty(e, 'touches', { value: down ? [t] : [] })
      Object.defineProperty(e, 'targetTouches', { value: down ? [t] : [] })
      Object.defineProperty(e, 'changedTouches', { value: [t] })
      el.dispatchEvent(e)
    },
    { type, x, y },
  )
}

/* ── 記一筆清單（v2.195 杯貼，樣張 ui-directions-bc.html 方向 B）──────────────────────────
   清單的列是開關：點了就加進這一餐（上面「這餐加了」多一張貼紙，列 aria-pressed＝true），再點一次拿掉；沒有預選、猜的不算。
   貼紙點了打開那一樣的選項小 sheet（.opt-sheet）。各 spec 改用下面這幾支，入口再改只改這裡。
   sheet 傳記一筆 sheet 的 locator（`[data-screen="log-sheet"]`）。 */

/** 字串＝整個品名一字不差（整組的名字「照上次晚餐」才不會被別的列對到）；RegExp 照給的比。 */
const exactName = (name: string | RegExp) => (typeof name === 'string' ? new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`) : name)

/** 找東西的列（不含整組那兩列）。name 對的是品名那段；給了 vendor 還要名字旁的店家灰字一樣。 */
export const pickRow = (sheet: Locator, name: string | RegExp, vendor?: string) => {
  const rows = sheet.locator('.pick-row:not([data-key^="combo:"])').filter({ has: sheet.page().locator('.fr-name', { hasText: exactName(name) }) })
  return vendor === undefined ? rows : rows.filter({ has: sheet.page().locator('.fr-vd', { hasText: exactName(vendor) }) })
}

/** 「這餐加了」裡叫 name 的貼紙的品名；給了 vendor 還要貼紙上的店家灰字一樣。 */
export const stickerName = (sheet: Locator, name: string | RegExp, vendor?: string) =>
  (vendor === undefined ? sheet.locator('.meal-row') : sheet.locator('.meal-row').filter({ has: sheet.page().locator('.mr-vd', { hasText: exactName(vendor) }) })).locator(
    '.mr-name',
    { hasText: exactName(name) },
  )

/** 現在這一樣（最後加的或改的那張貼紙，色帶比較粗）的品名。 */
export const curName = (sheet: Locator, name: string | RegExp, vendor?: string) =>
  (vendor === undefined ? sheet.locator('.meal-row.is-current') : sheet.locator('.meal-row.is-current').filter({ has: sheet.page().locator('.mr-vd', { hasText: exactName(vendor) }) })).locator(
    '.mr-name',
    { hasText: exactName(name) },
  )

/** 叫 name 的那張貼紙（整張是一顆鈕，點了開選項小 sheet）。 */
export const sticker = (sheet: Locator, name: string | RegExp) =>
  sheet.locator('.meal-row').filter({ has: sheet.page().locator('.mr-name', { hasText: exactName(name) }) })

/** 搜尋結果裡叫 name 的那一列（.locator('b.hl') 之類查對到的粗體）。 */
export const pickHit = (sheet: Locator, name: string | RegExp) => pickRow(sheet, name)

/** 搜尋結果（不含整組）的品名，照畫面順序。超過 3 樣的要先按「還有 N 筆」。 */
export const resultNames = (sheet: Locator) => sheet.locator('.pick-row:not([data-key^="combo:"]) .fr-name')

/** 記下鈕（以前的「加入」）。 */
export const commitBtn = (sheet: Locator) => sheet.locator('.log-main .pick-bar-btn')

/** 框裡的字已經反映到清單：有搜尋結果段，而且「用 AI 估『…』」送的那段是框裡字的結尾（送的是去掉店名的那段）。
 *  剛打完那一刻畫面可能還是上一串字或框空著的樣子（useDeferredValue），列的名字會誤對到。
 *  AI 送的字不是框裡字結尾的（品名裡有份量字會被拿掉）、只打店名時沒有 AI 鈕：等到沒有 AI 鈕為止（上一串也只打店名時分不出來，已知限制）。 */
async function searchSettled(sheet: Locator) {
  const value = await sheet.getByLabel('找食物').inputValue()
  if (value === '') return
  await expect
    .poll(
      async () => {
        if ((await sheet.locator('section[aria-label="搜尋結果"]').count()) === 0) return false
        const ai = sheet.locator('.ai-card-btn')
        if ((await ai.count()) === 0) return true
        const sent = /「(.*)」/.exec((await ai.textContent()) ?? '')?.[1]
        // 送出去的字會把全形標點正規化成半形（NFKC），比之前兩邊都正規化
        return sent !== undefined && value.normalize('NFKC').endsWith(sent.normalize('NFKC'))
      },
      { message: `清單一直沒換成「${value}」的搜尋結果` },
    )
    .toBe(true)
}

/** 把 name 那一樣加進這一餐：已經加了就不動，不然點那一列（收在「還有 N 筆」裡就先展開）。框有字時先等清單跟上框裡的字。
 *  挑料的底加了會直接打開選項小 sheet（呼叫端接著在 .opt-sheet 裡挑料）。 */
export async function addFood(sheet: Locator, name: string | RegExp, vendor?: string) {
  await searchSettled(sheet)
  const row = pickRow(sheet, name, vendor)
  const more = sheet.locator('.pick-more')
  await expect(row.or(more).first(), `找不到「${name}」：清單、還有 N 筆都沒有`).toBeVisible()
  if ((await row.count()) === 0) await more.click()
  if ((await row.getAttribute('aria-pressed')) === 'true') return
  const before = await sheet.locator('.meal-rows > li').count()
  await row.click()
  await expect(row).toHaveAttribute('aria-pressed', 'true')
  await expect.poll(() => sheet.locator('.meal-rows > li').count(), { message: '點了列之後這一餐沒有多一張貼紙' }).toBeGreaterThan(before)
}

/** 選項小 sheet（點貼紙打開）。 */
export const optSheet = (sheet: Locator) => sheet.locator('.opt-sheet')

/** 點 name 那張貼紙，打開它的選項小 sheet。 */
export async function openOpts(sheet: Locator, name: string | RegExp): Promise<Locator> {
  await sticker(sheet, name).locator('.mr-head').click()
  await expect(optSheet(sheet)).toBeVisible()
  return optSheet(sheet)
}

/** 選項小 sheet 裡某一組（杯型、甜度、配料……）的某個選項。 */
export const optBtn = (scope: Locator, group: string, label: string | RegExp) =>
  scope.locator(`.os-grp[aria-label="${group}"] .os-opt`, {
    // 字要整格對上（「糖」不會對到「半糖」）；AI 假設的那格讀屏名稱多「，AI 估計」，字不變
    hasText: typeof label === 'string' ? new RegExp(`^${label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`) : label,
  })

/** 按「好了」收起選項小 sheet。 */
export async function closeOpts(sheet: Locator) {
  await optSheet(sheet).locator('.os-done').click()
  await expect(optSheet(sheet)).toHaveCount(0)
}

/** 記下某個元素文字的每一次變化（MutationObserver），抓「一閃而過」的值：輪詢斷言只看得到最後停在哪。
 *  回傳讀取函式；記錄放在 window 上，以 key 區分。 */
export async function recordText(page: Page, selector: string, key: string): Promise<() => Promise<string[]>> {
  await page.evaluate(
    ({ selector, key }) => {
      const el = document.querySelector(selector)!
      const w = window as unknown as Record<string, string[]>
      w[key] = []
      new MutationObserver(() => w[key].push(el.textContent ?? '')).observe(el, { childList: true, characterData: true, subtree: true })
    },
    { selector, key },
  )
  return () => page.evaluate((key) => (window as unknown as Record<string, string[]>)[key], key)
}

/** 份數（v2.190）：常用值點膠囊；0.7 這類、或要打字與按 − ＋ 的先開「其他」。 */
export const pickQty = (scope: Locator, label: string) => scope.locator('.qty-chips').getByRole('button', { name: label, exact: true }).click()
export const openStepper = (scope: Locator) => pickQty(scope, '其他')

/* ── 食品庫（段 3a 起首頁是店家目錄：不分店 → 各店類一段 → 還沒定；點一家進那家、點一樣開卡） ── */

/** 設定 → 食品庫管理，等店家目錄到齊再交還控制權。openApp 只等 profile/weight/targets（`.gauge-num`），
 *  食品庫、店家、紀錄是另外的查詢——沒有這道守門，用一次性 count() 取基準值的測試會在資料還沒回來時讀到 0，
 *  失敗訊息指向「找不到某個 aria-label」，跟真正的原因無關（precommit-review 抓到）。 */
export async function openLibrary(page: Page) {
  await page.locator('.tab[aria-label="設定"]').click()
  await page.locator('.entry-row', { hasText: '食品庫管理' }).click()
  await expect(page.locator('[data-screen="food-library"]')).toBeVisible()
  await expect(page.locator('.sd-srow').first()).toBeVisible()
}

/** 從目錄進一家（name 是目錄上寫的店名；「不分店」也一樣）。 */
export async function openStore(page: Page, name: string) {
  await page.locator(`.sd-srow[aria-label^="${name}，"]`).click()
  await expect(page.locator('[data-screen="food-library"][data-store] .lib-topbar h1')).toHaveText(name)
}

/** 點一樣開那一樣的卡（列要在畫面上：進那家或先搜尋）。 */
export async function openFoodCard(page: Page, name: string): Promise<Locator> {
  await page.locator(`[aria-label="編輯 ${name}"]`).first().click()
  const card = page.locator('[data-screen="food-card"]')
  await expect(card).toBeVisible()
  return card
}
