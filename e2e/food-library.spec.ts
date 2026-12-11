/* 食品庫管理頁（v2.22）。鎖的是四條真的會壞的路徑：搜尋過濾、卡上編輯寫回（段 3a 起取代就地編輯）、
   刪除的樂觀＋5 秒復原（v2.185 取代封存）、以現有食物為範本新增。
   段 3a（v2.192）起首頁是店家目錄、沒有攤平的全部清單：要看到食物的列，進「不分店」（乳清、地瓜、香蕉）或打字搜尋；
   點一列開一張卡（[data-screen="food-card"]）。店家目錄、一家店、改店、併店另在 library-stores.spec.ts。
   刪除真的送出後 stub 比照線上 trigger 把品名抄進紀錄（e2e/stub.ts），但 trigger 本身驗不到：fetch 全 stub。 */
import { test, expect, type Page } from '@playwright/test'
import { FIX, TODAY } from './fixtures'
import { openApp, openLibrary, openStore, pickHit, shiftIso, springSettled } from './harness'
import type { ClassifyStub } from './stub'

const card = (page: Page) => page.locator('[data-screen="food-card"]')

/* 刪除與「以此為範本新增」在那一樣的卡上（段 3a 起；v2.147–v2.191 是點列展開的編輯區）。
   卡已經開著那一樣就不再點；開著別樣（或還在收）先等它收掉——卡是 modal，底下的列點不到。 */
async function openRowActions(page: Page, name: string) {
  if ((await card(page).count()) && (await page.locator('#le-name').inputValue()) === name) return
  await expect(card(page)).toHaveCount(0)
  await page.locator(`[aria-label="編輯 ${name}"]`).click()
  await expect(card(page)).toBeVisible()
}

/* openLibrary（等店家目錄到齊）在 harness，各檔共用同一個到齊條件。 */

/** 進「不分店」那一頁：fixture 的乳清、地瓜、香蕉三列。 */
async function openLoose(page: Page) {
  await openStore(page, '不分店')
  await expect(page.locator('.lib-row').first()).toBeVisible()
}

/** 首頁打字搜尋，等那一列出來（目錄沒有攤平的清單，要看某一樣的列就搜它）。 */
async function seek(page: Page, q: string, name = q) {
  await page.locator('[aria-label="搜尋食品庫"]').fill(q)
  await expect(page.locator(`[aria-label="編輯 ${name}"]`).first()).toBeVisible()
}

const settled = springSettled

const foodWrites = (page: Page) =>
  page.evaluate(() =>
    (window as unknown as { __writes: { table: string; method: string; path: string; body: Record<string, unknown> }[] }).__writes.filter(
      (w) => w.table === 'foods',
    ),
  )

const rows = (page: Page) => page.locator('.lib-row')

/* v2.185 拿掉「使用中／已封存」分頁：篩選列只剩「粗估」開關。選中態照 v2.30 的規則用 aria-pressed、不掛 tab 角色；
   讀食品庫的查詢不再帶 archived（新版不查也不篩那一欄，等舊資料搬完要刪它）。 */
test('篩選列是「其他」「粗估」兩個開關（aria-pressed、沒有 tab 角色）；讀食品庫不帶 archived', async ({ page }) => {
  await openApp(page)
  await openLibrary(page)

  await expect(page.locator('.tabrow .chip')).toHaveText(['其他', '粗估'])
  for (const c of await page.locator('.tabrow .chip').all()) await expect(c).toHaveAttribute('aria-pressed', 'false')
  await expect(page.locator('.tabrow [role="tab"]'), '篩選鈕殘留 role="tab"').toHaveCount(0)
  await expect(page.locator('.tabrow[role="tablist"]'), '容器殘留 role="tablist"').toHaveCount(0)

  const urls = await page.evaluate(() => (window as unknown as { __allFetches: string[] }).__allFetches)
  const foodsGets = urls.filter((u) => u.includes('/rest/v1/foods?'))
  expect(foodsGets.length, '沒有讀食品庫').toBeGreaterThan(0)
  for (const u of foodsGets) expect(decodeURIComponent(u)).not.toContain('archived')
})

test('搜尋同時比對品名與店家，清空後回到店家目錄', async ({ page }) => {
  await openApp(page)
  await openLibrary(page)

  // 段 3a：首頁是店家目錄，沒打字時沒有食物的列
  const stores = await page.locator('.sd-srow').count()
  expect(stores, '前提不成立：目錄是空的').toBeGreaterThan(1)
  await expect(rows(page)).toHaveCount(0)

  const search = page.locator('.search-box input')

  // 品名比對
  await search.fill('乳清')
  await expect(rows(page)).toHaveCount(1)
  await expect(rows(page).locator('.nm')).toContainText('乳清')

  /* 店家比對：搜尋字串完全不出現在任何品名裡，命中只可能來自 vendor 欄位——
     這是搜尋（storeKind.boxHits）連店家都比對的證據，只搜品名的實作在這裡會回 0 筆。 */
  await search.fill('全家')
  const byVendor = await rows(page).count()
  expect(byVendor, '搜尋沒有比對店家欄位').toBeGreaterThan(0)
  // 照店分段：段頭是那家（點了進那家）
  await expect(page.locator('.sd-shead-hit', { hasText: '全家' })).toHaveCount(1)
  for (const nm of await rows(page).locator('.nm').allTextContents()) {
    expect(nm, '這筆是靠品名命中的，測不到店家比對').not.toContain('全家')
  }

  await search.fill('')
  await expect(rows(page)).toHaveCount(0)
  await expect(page.locator('.sd-srow')).toHaveCount(stores)
})

test('找不到時顯示帶搜尋字串的空狀態，而不是空白畫面', async ({ page }) => {
  await openApp(page)
  await openLibrary(page)

  await page.locator('.search-box input').fill('不存在的食物zzz')
  await expect(rows(page)).toHaveCount(0)
  await expect(page.locator('.muted')).toContainText('找不到「不存在的食物zzz」')
})

test('卡上編輯：點一列開卡、改熱量後儲存，只送出一筆 PATCH 且卡收起', async ({ page }) => {
  await openApp(page)
  await openLibrary(page)
  await openLoose(page)

  const first = rows(page).first()
  const name = ((await first.locator('.nm').textContent()) ?? '').trim()
  await first.locator(`[aria-label="編輯 ${name}"]`).click()

  const editor = card(page)
  await expect(editor).toBeVisible()
  await expect(first.locator('.lib-edit'), '還在列下面就地展開').toHaveCount(0)
  await expect(editor.locator('#le-name')).toHaveValue(name)

  await editor.locator('#le-kcal').fill('321')
  await editor.locator('.pick-bar-btn').click()

  await expect.poll(async () => (await foodWrites(page)).length).toBe(1)
  const w = (await foodWrites(page))[0]
  expect(w.method).toBe('PATCH')
  expect(w.body).toMatchObject({ kcal: 321 })
  await expect(card(page), '存完了卡沒收起來').toHaveCount(0)
})

/* 迴歸鎖（2026-08-05 使用者真機截圖回報）：全域的 `.pick-bar-btn` 是 `width: 100%` ＋
   `flex-shrink: 0`（給底部確認列用，那裡獨佔一整列不該縮）。同一顆按鈕搬進這個 flex row
   跟 88px 的取消鈕並排時，那兩個宣告合起來變成「我要整個容器的寬度，而且不縮」——
   實測溢出 96px（＝取消鈕 88 ＋ gap 8），右緣被 .lib-group 的 overflow: clip 切掉。
   斷言「不超出容器」而不是「寬度等於某個數字」：後者換個裝置寬度就得改。
   段 3a 起編輯在卡上：取消／儲存在卡底那一列（.fc-bar），量的是同一件事。 */
test('卡上的儲存鈕不可以溢出卡，且與輸入框右緣切齊', async ({ page }) => {
  await openApp(page)
  await openLibrary(page)
  await openLoose(page)

  const first = rows(page).first()
  const name = ((await first.locator('.nm').textContent()) ?? '').trim()
  await first.locator(`[aria-label="編輯 ${name}"]`).click()
  await settled(card(page))

  const geo = await page.evaluate(() => {
    const edit = document.querySelector('[data-screen="food-card"] .fc-bar')!
    const r = (el: Element) => el.getBoundingClientRect()
    const cs = getComputedStyle(edit)
    const inner = {
      l: r(edit).left + parseFloat(cs.paddingLeft),
      r: r(edit).right - parseFloat(cs.paddingRight),
    }
    return {
      innerL: +inner.l.toFixed(1),
      innerR: +inner.r.toFixed(1),
      saveR: +r(edit.querySelector('.pick-bar-btn')!).right.toFixed(1),
      cancelL: +r(edit.querySelector('.cancel-btn')!).left.toFixed(1),
      inputR: +r(document.querySelector('#le-kcal')!).right.toFixed(1),
    }
  })

  expect(geo.saveR, '儲存鈕溢出編輯區——.pick-bar-btn 的 flex-shrink: 0 又生效了').toBeLessThanOrEqual(geo.innerR + 0.5)
  expect(geo.cancelL, '取消鈕沒有貼齊左內距').toBeGreaterThanOrEqual(geo.innerL - 0.5)
  // 儲存鈕右緣與整寬輸入框右緣切齊，才是「收在同一個欄位格線裡」
  expect(Math.abs(geo.saveR - geo.inputR), '儲存鈕右緣沒有跟輸入框對齊').toBeLessThanOrEqual(1)
})

/* 迴歸鎖（v2.29 precommit-review 抓到，是 v2.28 自己引入的）：pill 從「封頂半個螢幕」
   放寬成整行之後，長品名會水平覆蓋到右下角的 FAB，而 pill 的 z-index(6) 高於 FAB(5)——
   那 5 秒內想按新增會變成誤觸復原。修法沿用「編輯中隱藏 FAB」同一套語言。
   這條同時鎖住「藏起來」與「事後回得來」，只驗前者的話 FAB 一去不返也不會有人發現。 */
test('復原提示出現時隱藏 FAB：pill 放寬到整行後會蓋住它，z-index 也比它高', async ({ page }) => {
  await openApp(page)
  await openLibrary(page)

  await expect(page.locator('.lib-fab')).toBeVisible()

  // FAB 只在首頁：從首頁搜尋開卡刪
  const name = '地瓜'
  await seek(page, name)
  await openRowActions(page, name)
  await page.locator(`[aria-label="刪除 ${name}"]`).click()

  await expect(page.locator('.undo-pill')).toBeVisible()
  await expect(page.locator('.lib-fab'), '復原提示會壓在 FAB 上，那 5 秒按新增等於誤觸復原').toHaveCount(0)

  await page.locator('.undo-pill').click()
  await expect(page.locator('.undo-pill')).toHaveCount(0)
  await expect(page.locator('.lib-fab'), '復原之後 FAB 沒回來').toBeVisible()
})

/* 段 3a：點一列開的是蓋在上面的卡（取代 v2.147 的就地展開）。舊的「編輯中隱藏 FAB」不再需要——卡是 sheet，
   儲存鈕在卡底、不跟清單同一層。這條鎖「點列開卡、不就地展開」與取消後回到原地。 */
test('點一列開卡、不在列下面展開；取消收起卡，底下的清單與 FAB 都還在', async ({ page }) => {
  await openApp(page)
  await openLibrary(page)
  await seek(page, '香蕉')

  await page.locator('[aria-label="編輯 香蕉"]').click()
  await expect(card(page)).toBeVisible()
  await expect(card(page).locator('.sheet-title')).toHaveText('改這一樣')
  await expect(page.locator('.lib-edit'), '還有就地展開的編輯區').toHaveCount(0)
  await expect(page.locator('[aria-label="編輯 香蕉"]'), '列不該再有展開狀態').not.toHaveAttribute('aria-expanded', /./)

  await card(page).locator('.cancel-btn').click()
  await expect(card(page)).toHaveCount(0)
  await expect(page.locator('[aria-label="編輯 香蕉"]')).toBeVisible()
  await expect(page.locator('.lib-fab'), '取消後 FAB 沒回來').toBeVisible()
})

test('刪除：該列樂觀消失並浮出復原 pill，5 秒內按復原就回到清單、不送 DELETE', async ({ page }) => {
  await openApp(page)
  await openLibrary(page)
  await openLoose(page)

  const total = await rows(page).count()
  const first = rows(page).first()
  const name = ((await first.locator('.nm').textContent()) ?? '').trim()

  await openRowActions(page, name)
  await page.locator(`[aria-label="刪除 ${name}"]`).click()

  await expect(rows(page)).toHaveCount(total - 1)
  const pill = page.locator('.undo-pill')
  await expect(pill).toBeVisible()
  await expect(pill).toContainText(`已刪除「${name}」`)

  await pill.click()
  await expect(rows(page), '按了復原卻沒回到清單').toHaveCount(total)
  await expect(page.locator('.undo-pill')).toHaveCount(0)

  /* 刪除不可逆，所以照今日頁刪品項那套：5 秒窗內還沒送，復原只是放回來（FoodLibrary.tsx 檔頭）。
     要等過原本的 5 秒才驗得到「計時器真的清掉了」——提早看的話，沒清掉的計時器也還沒到點。 */
  await page.waitForTimeout(5500)
  expect(await foodWrites(page), '按了復原還是送出了寫入').toEqual([])
  await expect(rows(page)).toHaveCount(total)
})

/* 迴歸鎖（2026-08-05 使用者回報「封存好像沒有提示」）。提示本來就在，是四件事疊起來
   讓它實際上看不到／聽不到：① 貼底但沒補 `env(safe-area-inset-bottom)`，而這個畫面的
   底部列是收起來的、沒有東西幫它擋 home indicator ② `left: 50%` 把絕對定位元素的收縮
   寬度卡在半個螢幕（196.5px），真實品名「油雞腿飯」需要 226px，文字就在固定 44px 高的
   膠囊裡換行溢出 ③ 沒有 role="status"／aria-live，螢幕閱讀器完全不會播報 ④ 沒有進場動畫。

   **①的安全區在無頭瀏覽器下 env() 恆為 0，測不出來**——這裡誠實記帳：只鎖 ②③，
   ①靠 CSS 註解與 DESIGN.md 守著。 */
test('刪除提示：長品名不會撐破膠囊，只截品名不截「復原」，且有無障礙播報', async ({ page }) => {
  await openApp(page)
  await openLibrary(page)
  await openLoose(page)

  const first = rows(page).first()
  const name = ((await first.locator('.nm').textContent()) ?? '').trim()
  await openRowActions(page, name)
  await page.locator(`[aria-label="刪除 ${name}"]`).click()

  const pill = page.locator('.undo-pill')
  await expect(pill).toBeVisible()
  /* role=status 必須在**外層**：掛在 button 上會取代掉按鈕的隱含 role，讀屏就找不到
     這顆唯一的復原入口了（v2.28 一度寫錯，v2.29 review 抓到）。所以這裡兩件事都要驗：
     外層有播報、內層仍然是一顆沒有被覆寫 role 的 button。 */
  const wrap = page.locator('.undo-pill-wrap')
  await expect(wrap, '刪除對螢幕閱讀器沒有任何回饋').toHaveAttribute('role', 'status')
  await expect(pill).toHaveAttribute('aria-label', `復原剛刪除的「${name}」`)
  await expect(wrap).toHaveAttribute('aria-live', 'polite')
  expect(await pill.evaluate((el) => el.tagName), '復原不是 button 了').toBe('BUTTON')
  expect(
    await pill.evaluate((el) => el.getAttribute('role')),
    'role 又被掛回 button 上，按鈕語意會被取代掉',
  ).toBeNull()

  const geo = await page.evaluate(() => {
    const p = document.querySelector('.undo-pill') as HTMLElement
    const nm = p.querySelector('.nm') as HTMLElement
    const measure = (chars: number) => {
      nm.textContent = '雞'.repeat(chars)
      const r = p.getBoundingClientRect()
      return { h: +r.height.toFixed(1), w: +r.width.toFixed(1), nmClipped: nm.scrollWidth > nm.clientWidth + 1 }
    }
    const short = measure(4)
    const long = measure(30)
    return { short, long, viewportW: window.innerWidth, hasNmSpan: !!nm }
  })

  expect(geo.hasNmSpan, '品名沒有包在 .nm 裡，過長時會把「・復原」一起截掉').toBe(true)
  // 換行的話高度會從 44 長高——這正是修之前真實品名會發生的事
  expect(geo.short.h, '一般長度的品名就把膠囊撐高了').toBe(44)
  expect(geo.long.h, '極長品名把膠囊撐高了').toBe(44)
  // 短品名時要能用超過半個螢幕的寬度（left: 50% 的寫法會把它卡在 196.5px）
  expect(geo.short.w, '寬度又被卡在半個螢幕，文字會在膠囊裡換行').toBeGreaterThan(geo.viewportW / 2)
  expect(geo.long.nmClipped, '極長品名沒有走 ellipsis').toBe(true)
  expect(geo.long.w, '膠囊超出畫面寬度').toBeLessThanOrEqual(geo.viewportW)
})

/* v2.29：新增／範本新增從整頁改成 sheet。這條鎖「是覆蓋層不是換頁」——底下的清單必須
   還在，而且三種關法都要能用。舊的整頁 marker 一併驗它消失，否則兩套並存不會有人發現。 */
test('新增走 sheet 不是換頁：底下清單還在，關閉鈕／Esc 都能關', async ({ page }) => {
  await openApp(page)
  await openLibrary(page)

  // 段 3a 起首頁是店家目錄：底下留著的是目錄的列
  const listRows = await page.locator('.sd-srow').count()
  await page.locator('.lib-fab').click()

  const sheet = page.locator('[data-screen="food-add-sheet"]')
  await expect(sheet).toBeVisible()
  await expect(page.locator('[data-screen="food-library-add"]'), '舊的整頁新增畫面還在，兩套並存了').toHaveCount(0)
  await expect(page.locator('.sd-srow'), 'sheet 是覆蓋層，底下的目錄不該被換掉').toHaveCount(listRows)

  await sheet.locator('.icon-btn[aria-label="關閉"]').click()
  await expect(sheet).toHaveCount(0)

  await page.locator('.lib-fab').click()
  await expect(sheet).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(sheet, 'Esc 關不掉，鍵盤使用者會被困在 sheet 裡').toHaveCount(0)
})

/* v2.32：iOS 鍵盤彈出時 layout viewport 不變，貼死 `bottom: 0` 的 sheet 底緣會落在
   鍵盤底下，底部欄位被確認鈕壓掉（真機回報，附截圖）。修法是 App.tsx 從
   `visualViewport` 算出鍵盤高度寫進 `--kb`，sheet 的 `bottom` 吃它。

   **桌面 WebKit 產生不出鍵盤，這條驗不到 `visualViewport` 的讀數**——它守的是另一半：
   接線。CSS 變數名打錯、選擇器沒命中、被更晚的規則蓋掉，任何一種都會讓整個修法靜默
   失效而畫面看起來一切正常。所以這裡直接餵一個 `--kb` 進去，量 sheet 有沒有真的縮上來，
   順帶確認可捲區跟著變矮、確認鈕還在 sheet 裡面。讀數那半只能真機驗。

   **`--kb` 設在 sheet 元素身上，不是 `documentElement`**：App.tsx 那支 `sync()` 寫的正是
   root 的 inline style，桌面上任何一次 `visualViewport` 的 resize／scroll 都會把它蓋回
   `0px`——設在 root 上等於跟 effect 搶同一格，是個等著發作的 flaky 源（review 抓到）。
   設在元素自己身上則永遠贏過繼承來的值，與 effect 井水不犯河水。 */
test('sheet 的底緣吃 --kb（鍵盤高度）：縮上來之後可捲區變矮、確認鈕仍在框內', async ({ page }) => {
  await openApp(page)
  await openLibrary(page)
  await page.locator('.lib-fab').click()

  const sheet = page.locator('[data-screen="food-add-sheet"]')
  await expect(sheet).toBeVisible()

  const box = async (l: ReturnType<Page['locator']>) => (await l.boundingBox())!
  /* 等進場 spring 落定再量。原本沒有這行也對，因為當時只比**高度**——translateY 不改變高度。
     改成比**位置**之後基準線就浮動了，動畫途中量到的 y 是半路值。 */
  await settled(sheet)
  const before = await box(sheet)
  const formBefore = await box(sheet.locator('.form-wrap'))

  const KB = 300
  await sheet.evaluate((el, kb) => el.style.setProperty('--kb', `${kb}px`), KB)

  const after = await box(sheet)
  /* v2.46 起 `--kb` 同時牽動兩端：底緣照舊上移 KB，**頂緣也把原本的 96px 空隙收回來**
     （鍵盤升起時那個空隙的用途已經消失，見 app.css `.sheet`）。所以「高度剛好縮 KB」
     不再成立——但那從來不是這條要守的東西，它要守的是「`--kb` 這條線有接上」。
     改成分開驗兩端，反而把兩條獨立的線各自鎖住：一條斷了另一條不會替它遮掩。 */
  expect(
    Math.round(before.y + before.height - (after.y + after.height)),
    'sheet 底緣沒有吃到 --kb，接線斷了',
  ).toBe(KB)
  // 桌面 env(safe-area-inset-top) 回 0，KB > 96 ⇒ 頂緣收到 0＋--sheet-top-gap（v2.65 起 12px，原本貼著狀態列是 0）
  expect(Math.round(after.y), '鍵盤升起時頂緣沒有收到 safe-area 下方並留 12px（v2.46／v2.65）').toBe(12)

  /* 可捲區吸收**整段**淨變化（確認列是 flex-shrink:0，不該被壓）。寫成「等於 sheet 的
     淨高度變化」而不是寫死 KB：這樣頂緣那條規則以後再調，這個不變量仍然成立。 */
  const formAfter = await box(sheet.locator('.form-wrap'))
  expect(Math.round(formBefore.height - formAfter.height), '縮減沒有落在可捲區身上').toBe(
    Math.round(before.height - after.height),
  )

  // 確認鈕仍在 sheet 的可視範圍內，不是被推到框外
  const btn = await box(sheet.locator('.pick-bar-btn'))
  expect(btn.y + btn.height, '「加入食品庫」被擠出 sheet 了').toBeLessThanOrEqual(after.y + after.height + 1)
})

/* v2.45：鍵盤佔掉空間之後，焦點切到底部欄位要自動捲進可視區。守的是 v2.34 關掉
   `repositionInputs` 時一併關掉、當時沒補回來的那段 `scrollIntoView`（真機回報：從熱量往下切，
   蛋白質那排被鍵盤蓋住；表單捲得動，只是不會自己捲）。
   **前提斷言不可省**——沒有它的話，哪天版面變短、碳水欄本來就在框內，這條會永遠是綠的
   而什麼都沒驗到。 */
test('鍵盤佔掉空間時，焦點切到底部欄位會自動捲進可視區', async ({ page }) => {
  await openApp(page)
  await openLibrary(page)
  await page.locator('.lib-fab').click()
  const sheet = page.locator('[data-screen="food-add-sheet"]')
  await expect(sheet).toBeVisible()

  /* **先等開啟動畫停**，不然量到的是半路上的位置（實測 kb 每加 20 框底掉 120，
     那不是版面在動是動畫還沒停）。380 是量出來的：門檻在 355 附近（框底 385／碳水頂 390），
     取再高一階留餘裕；可捲餘裕 181px，捲得回來。 */
  await settled(sheet)
  /* 380 是 v2.45 量的（當時門檻約 355）。v2.46 把頂部空隙收回來之後 sheet 高了 96px，
     同樣重量一次門檻：碳水欄在 kb=455 附近才離開框內，取 480 留一樣的餘裕。
     **不是把數字調大到綠為止**——門檻是量出來的，餘裕是照上一輪的取法。 */
  await sheet.evaluate((el) => el.style.setProperty('--kb', '480px'))
  const sheetBox = (await sheet.boundingBox())!
  const bottom = sheetBox.y + sheetBox.height

  const carb = page.locator('#lf-carb')
  const before = (await carb.boundingBox())!
  expect(before.y, '前提不成立：碳水欄本來就在框內，這條測不到東西').toBeGreaterThan(bottom)

  /* **`preventScroll: true` 不可省**：桌面 WebKit 的 `focus()` 自己就會把元素捲進可視區，
     不關掉這半的話，這條測試量到的是瀏覽器內建行為、跟我們補的那段無關——**第一版就是這樣，
     mutation 檢查照樣是綠的才抓到**。而真機的症狀正是「iOS 用表單上下箭頭切換時不做這件事」，
     所以關掉它才是在模擬真實條件。 */
  await carb.evaluate((el: HTMLElement) => el.focus({ preventScroll: true }))
  const after = (await carb.boundingBox())!
  expect(after.y + after.height, '焦點切過去了，但欄位沒被捲進可視區').toBeLessThanOrEqual(bottom + 1)
})

/* v2.46：**版面安定之後**再捲一次。上一條守的是 `onFocus`——它是同步的，跑在 iOS 調整
   版面之前。真機用鍵盤上下箭頭切欄位時鍵盤高度沒變，`visualViewport` 只發 `scroll` 不發
   `resize`（iOS 是靠捲 layout viewport 去露出目標欄位，而那正是 `--vvtop` 在補償的東西），
   於是 `onFocus` 那條算的是舊版面——這就是 v2.45「捲了但量不夠」的真正機制。

   **這條刻意不碰焦點**：焦點已經在碳水欄上，先手動把可捲區捲回頂端讓它離開視野，再單獨
   發一次 visualViewport 事件。全程沒有任何 focus 事件，所以上一條的 `onFocus` 幫不上忙，
   紅綠只反映新加的那支 listener（mutation：拿掉它這條就轉紅，上一條仍綠）。 */
test('版面在焦點移動之後才改變時，焦點欄位仍會被捲回可視區', async ({ page }) => {
  await openApp(page)
  await openLibrary(page)
  await page.locator('.lib-fab').click()

  const sheet = page.locator('[data-screen="food-add-sheet"]')
  await expect(sheet).toBeVisible()
  await settled(sheet)
  await sheet.evaluate((el) => el.style.setProperty('--kb', '480px'))

  const carb = page.locator('#lf-carb')
  await carb.evaluate((el: HTMLElement) => el.focus({ preventScroll: true }))

  // 把可捲區捲回頂端：焦點不動，但碳水欄離開可視區——模擬「焦點還在，版面卻變了」
  await sheet.locator('.form-wrap').evaluate((el) => { el.scrollTop = 0 })
  const bottom = (await sheet.boundingBox())!.y + (await sheet.boundingBox())!.height
  const before = (await carb.boundingBox())!
  expect(before.y, '前提不成立：碳水欄還在框內，這條測不到東西').toBeGreaterThan(bottom)

  await page.evaluate(() => window.visualViewport?.dispatchEvent(new Event('scroll')))

  const after = (await carb.boundingBox())!
  expect(after.y + after.height, '版面安定後沒有把焦點欄位捲回可視區').toBeLessThanOrEqual(bottom + 1)
})

/* v2.35：`--vvtop` 補的是**位移**，跟上面那條 `--kb` 補的**高度**是兩件事。
   欄位落在表單下半部時，iOS 會把整個 layout viewport 往上捲去讓它露出來，而
   `position: fixed` 是釘在 layout viewport 上的，於是 sheet 整個被推出可見區——真機
   截圖：點碳水欄，「新增食物」標題貼到螢幕最頂、確認鈕掉到鍵盤底下，連 `?debug` 讀數列
   自己都被推不見了。點品名欄則 `vvTop=0`、一切正常，兩者的差別只有欄位位置。

   **兩條接線鎖都要留**：`--kb` 斷了 sheet 不會縮、`--vvtop` 斷了 sheet 不會下移，
   兩種靜默失效在桌面看起來都一模一樣（`visualViewport` 讀數恆為 0，畫面完全正常）。
   同樣把變數設在 sheet 元素身上而不是 `documentElement`，理由見上一條。 */
test('sheet 的 top 吃 --vvtop（visual viewport 位移）：整條跟著往下移', async ({ page }) => {
  await openApp(page)
  await openLibrary(page)
  await page.locator('.lib-fab').click()

  const sheet = page.locator('[data-screen="food-add-sheet"]')
  await expect(sheet).toBeVisible()

  /* 要等進場 spring 落定再量——量在途中的話基準線是浮動的（第一次寫這條就撞到：位移 +120 量出來是 -154）。 */
  await settled(sheet)
  const before = (await sheet.boundingBox())!

  const OFFSET = 120
  await sheet.evaluate((el, v) => el.style.setProperty('--vvtop', `${v}px`), OFFSET)

  const after = (await sheet.boundingBox())!
  expect(Math.round(after.y - before.y), 'sheet 的 top 沒有吃到 --vvtop，接線斷了').toBe(OFFSET)
})

/* v2.29：食品庫的店家欄位補上 Autocomplete。在這之前它是純 text input——同一件事從
   「記一筆」進去能搜既有店家、從食品庫進去不能，是能力差異不是風格差異。

   **這條真正在守的是 portal**：vaul 時代 Drawer 會把 body 設成 pointer-events:none，
   店家下拉若掛在預設的 document.body 就會**看得到、點不到**（DESIGN.md「店家欄位」條，
   LogSheet 撞過一次）。換成 SpringSheet 後 Base UI 不再那樣，但選單仍該在 sheet 裡；
   所以這裡一定要真的 click 選項並驗值，不能只驗選單出現。 */
test('新增 sheet 的店家是 Autocomplete，且下拉選項在 sheet 裡點得到', async ({ page }) => {
  await openApp(page)
  await openLibrary(page)

  await page.locator('.lib-fab').click()
  await expect(page.locator('[data-screen="food-add-sheet"]')).toBeVisible()

  const vendor = page.locator('#lf-vendor')
  await vendor.click()
  await expect(page.locator('.vendor-popup'), '店家欄位沒有下拉，還是純 text input').toBeVisible()

  const option = page.locator('.vendor-item', { hasText: '減醣廚房' })
  expect(await option.count(), '「減醣廚房」選項應該只出現一次（去重）').toBe(1)
  await option.first().click()
  expect(await vendor.inputValue(), '點得到卻選不進去——portal 掛錯層的典型症狀').toBe('減醣廚房')
})

/* 補遺 3 的裁決：新增有自動完成、編輯沒有，等於用一個分岔換掉另一個。段 3a 起編輯在卡上。 */
test('卡上的店家欄位同樣是 Autocomplete', async ({ page }) => {
  await openApp(page)
  await openLibrary(page)
  await openLoose(page)

  const first = rows(page).first()
  const name = ((await first.locator('.nm').textContent()) ?? '').trim()
  await first.locator(`[aria-label="編輯 ${name}"]`).click()

  const vendor = page.locator('#le-vendor')
  await vendor.click()
  await expect(page.locator('.vendor-popup'), '卡上的店家還是純 text input').toBeVisible()
})

test('以現有食物為範本新增：表單預填來源的值，送出是 POST 新增而不是改到原本那筆', async ({ page }) => {
  await openApp(page)
  await openLibrary(page)
  await openLoose(page)

  const first = rows(page).first()
  const name = ((await first.locator('.nm').textContent()) ?? '').trim()
  await openRowActions(page, name)
  await page.locator(`[aria-label="以 ${name} 為範本新增"]`).click()

  const sheet = page.locator('[data-screen="food-add-sheet"]')
  await expect(sheet).toBeVisible()
  await expect(sheet.locator('.sheet-title')).toContainText(`以「${name}」為範本新增`)
  await expect(page.locator('#lf-name'), '範本沒有預填來源的品名').toHaveValue(name)

  /* 這條路徑會在掛載當下把焦點送到店家欄（`vendorAutoFocus`），而 v2.45 之後那個焦點事件
     也會觸發一次 `scrollIntoView`——**發生在抽屜還在開啟動畫的時候**（precommit review 提的）。
     驗的是「沒有捲到任何不該捲的地方」：兩個捲軸都該還在原點。 */
  await page.waitForTimeout(500)
  const scrolled = await page.evaluate(() => ({
    win: Math.round(window.scrollY),
    form: document.querySelector('[data-screen="food-add-sheet"] .form-wrap')?.scrollTop ?? -1,
  }))
  expect(scrolled, '掛載時的自動聚焦把畫面捲跑了').toEqual({ win: 0, form: 0 })

  await page.locator('#lf-name').fill(`${name}（大份）`)
  await sheet.locator('.confirm-wrap .pick-bar-btn').click()

  // 送出成功要把 sheet 關掉（清單一直都在，驗清單可見等於沒驗）
  await expect(sheet, '送出後 sheet 沒關').toHaveCount(0)
  const writes = await foodWrites(page)
  expect(writes, '不該動到原本那筆，只該新增一筆').toHaveLength(1)
  expect(writes[0].method).toBe('POST')
  expect(writes[0].body).toMatchObject({ name: `${name}（大份）` })
  // 來源跟著範本走（使用者 2026-11-23；fixture 沒有 verified＝粗估）；別名不繼承（v2.153 review：共用會讓估一筆對到兩筆）
  expect(writes[0].body, '範本新增的來源沒跟著範本、或繼承了別名').toMatchObject({ verified: false, aliases: [] })
})

test('新增必填擋在送出前：品名留空時顯示錯誤且不送出', async ({ page }) => {
  await openApp(page)
  await openLibrary(page)

  await page.locator('.lib-fab').click()
  await expect(page.locator('[data-screen="food-add-sheet"]')).toBeVisible()

  const sheet = page.locator('[data-screen="food-add-sheet"]')
  await page.locator('#lf-kcal').fill('200')
  await sheet.locator('.confirm-wrap .pick-bar-btn').click()

  await expect(sheet.locator('.sheet-error')).toBeVisible()
  await expect(sheet, '驗證沒過卻把 sheet 關掉了，使用者要重打一遍').toBeVisible()
  expect(await foodWrites(page), '驗證沒過卻送出了新增').toHaveLength(0)
})

/* AI 辨識輸入。辨識中**整組欄位鎖住**（使用者裁決：等辨識完再讓人操作），所以下面驗的是
   「真的鎖住了」而不是「打的字有沒有被保留」。
   元件裡合併結果時仍然讀 formRef 的最新值而不是閉包裡的 `form`——那修的是一個真的發生過的
   bug（stale closure 會把等待期間打的字整組還原，含辨識根本沒讀的店家欄）。欄位鎖住之後那條
   路走不到了，留著是保險：哪天有人放寬某個欄位，不會連帶把這個 bug 放回來。 */
const SCAN_READING = {
  name: '伯朗奶茶-減糖香濃原味(三合一)',
  basis: 'per_serving', serving_g: 17,
  kcal: 82, protein_g: 0.4, fat_g: 3.6, carb_g: 12.1,
}
const TINY_PNG = {
  name: 'label.png',
  mimeType: 'image/png',
  buffer: Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
    'base64',
  ),
}

test('辨識中整組鎖住（欄位＋關閉鈕），結束後解鎖', async ({ page }) => {
  await openApp(page)
  await openLibrary(page)
  await page.locator('.lib-fab').click()
  const sheet = page.locator('[data-screen="food-add-sheet"]')
  await expect(sheet).toBeVisible()

  // delayMs 給我們一段「辨識中」的時間可以操作畫面——bug 只在那個窗口現形
  await settled(sheet)
  await page.evaluate((body) => {
    ;(window as unknown as { __scan: unknown }).__scan = { mode: 'ok', body, delayMs: 4500 }
  }, SCAN_READING)

  await page.locator('[data-testid="lf-scan-input"]').setInputFiles(TINY_PNG)

  // 辨識中：按鈕與關閉鈕都該停用（誤關的代價是那張照片白拍）
  await expect(sheet.locator('.scan-btn')).toBeDisabled()
  await expect(sheet.locator('.sheet-head .icon-btn'), '辨識中關閉鈕沒鎖，誤按就得重拍').toBeDisabled()

  // 辨識中整組欄位鎖住（使用者裁決：等辨識完再讓人操作）
  await expect(page.locator('#lf-vendor'), '辨識中欄位沒鎖住').toBeDisabled()
  await expect(page.locator('#lf-name')).toBeDisabled()

  /* 關閉鈕之外的三條路也要鎖：Escape、點 scrim、拖標題列。關閉是 spring（約 1 秒才卸載），
     所以「還看得到」不夠，要看 sheet 仍停在 y≈0、沒開始往下收。欄位全 disabled、焦點會掉到 body，
     先把焦點放回 sheet，測的才是「鎖住」而不是「沒收到按鍵」。 */
  const ty = () => sheet.evaluate((n) => new DOMMatrix(getComputedStyle(n).transform).m42)
  const stillOpen = async (msg: string) => {
    await page.waitForTimeout(300)
    // 辨識得還在跑，否則 sheet 已解鎖、關掉是對的，測試會為錯的原因紅
    await expect(sheet.locator('.scan-btn'), '辨識已經結束，這條量不到鎖').toContainText('辨識中')
    expect(await ty(), msg).toBeLessThan(2)
  }
  await sheet.focus()
  await page.keyboard.press('Escape')
  await stillOpen('辨識中 Escape 把新增食物 sheet 關了')
  await page.mouse.click(200, 20) // sheet 上方露出的 scrim
  await stillOpen('辨識中點 scrim 把新增食物 sheet 關了')
  const head = (await sheet.locator('.sheet-head').boundingBox())!
  await page.mouse.move(head.x + head.width / 2, head.y + head.height / 2)
  await page.mouse.down()
  for (let i = 1; i <= 12; i++) {
    await page.mouse.move(head.x + head.width / 2, head.y + head.height / 2 + 40 * i)
    await page.waitForTimeout(25)
  }
  expect(await ty(), '辨識中拖標題列，sheet 不該跟著手指走').toBeLessThan(2)
  await page.mouse.up()
  await stillOpen('辨識中下滑把新增食物 sheet 關了')

  await expect(page.locator('#lf-kcal')).toHaveValue('82')
  await expect(page.locator('#lf-vendor'), '辨識結束後欄位該解鎖').toBeEnabled()
  await expect(page.locator('#lf-name')).toHaveValue('伯朗奶茶-減糖香濃原味(三合一)（每份 17g）')
  await expect(sheet.locator('.sheet-head .icon-btn'), '辨識結束後關閉鈕該解鎖').toBeEnabled()
})

/* 上一條鎖住時「拖標題列不動」，換成沒鎖的狀態要真的收得掉——不然把標題列的起手區拿掉，鎖住那條照樣綠（空轉）。 */
test('沒在辨識時，拖標題列往下可以關掉新增食物 sheet', async ({ page }) => {
  await openApp(page)
  await openLibrary(page)
  await page.locator('.lib-fab').click()
  const sheet = page.locator('[data-screen="food-add-sheet"]')
  await expect(sheet).toBeVisible()
  await settled(sheet)

  const head = (await sheet.locator('.sheet-head').boundingBox())!
  const x = head.x + head.width / 3
  const y0 = head.y + head.height / 2
  await page.mouse.move(x, y0)
  await page.mouse.down()
  for (let i = 1; i <= 12; i++) {
    await page.mouse.move(x, y0 + 40 * i)
    await page.waitForTimeout(25)
  }
  await page.mouse.up()
  await expect(sheet, '拖標題列沒有關掉 sheet').toHaveCount(0, { timeout: 4000 })
})

/* 秒數只回答「它還活著嗎」，不是進度（真實進度拿不到，理由在元件註解）。這裡驗它**真的在走**
   ——只驗「有出現數字」的話，把 setInterval 拿掉照樣是綠的。 */
test('辨識中的秒數會往上跳，結束後消失', async ({ page }) => {
  await openApp(page)
  await openLibrary(page)
  await page.locator('.lib-fab').click()
  const sheet = page.locator('[data-screen="food-add-sheet"]')
  await expect(sheet).toBeVisible()

  await page.evaluate((body) => {
    ;(window as unknown as { __scan: unknown }).__scan = { mode: 'ok', body, delayMs: 2400 }
  }, SCAN_READING)
  await page.locator('[data-testid="lf-scan-input"]').setInputFiles(TINY_PNG)

  // 跳到 1 就夠證明計時器在走（停在 0 = 只印了初始值）；不驗更大的數字免得跟 delayMs 賽跑
  await expect(sheet.locator('.scan-sec'), '秒數沒有往上跳').toHaveText('1')
  await expect(sheet.locator('.scan-btn'), '辨識結束後該回到原文案、不留秒數').toHaveText('AI 辨識輸入')
})

/* sheet 開啟時焦點必須進到 sheet 裡。**這條擋的是一個真的發生過的缺陷**（vaul 時代）：vaul 不會自己搬焦點，
   焦點留在觸發的那顆 FAB 上，而 `#root` 此時已被標成 `aria-hidden`——瀏覽器會直接在 console
   警告，而且 `aria-hidden` 擋不住聚焦，鍵盤 Tab 會走進一個對讀屏不存在的區域。
   驗的是「焦點在 sheet 裡」而不是「焦點在某個特定元素上」：容器或第一個輸入框都算通過，
   鎖太細會讓 `vendorAutoFocus` 那條刻意的行為變成假紅。 */
test('開啟 sheet 後焦點進到 sheet 裡（aria-hidden 蓋不到的地方）', async ({ page }) => {
  await openApp(page)
  await openLibrary(page)
  await page.locator('.lib-fab').click()
  await expect(page.locator('[data-screen="food-add-sheet"]')).toBeVisible()
  // 輪詢：焦點移進 sheet 是 Base UI 非同步做的，一出現就只讀一次會在負載下讀早（乾淨基線也紅過）。要守的是「一直卡在觸發鈕上」
  await expect
    .poll(() => page.evaluate(() => !!document.activeElement?.closest('[data-screen="food-add-sheet"]')), {
      message: '焦點沒進 sheet——會留在 aria-hidden 底下的觸發鈕上',
    })
    .toBe(true)
})

test('辨識失敗只留一行字，欄位不動、仍可手動完成新增', async ({ page }) => {
  await openApp(page)
  await openLibrary(page)
  await page.locator('.lib-fab').click()
  const sheet = page.locator('[data-screen="food-add-sheet"]')

  await page.locator('#lf-name').fill('自己打的名字')
  await page.evaluate(() => {
    ;(window as unknown as { __scan: unknown }).__scan = { mode: 'fail' }
  })
  await page.locator('[data-testid="lf-scan-input"]').setInputFiles(TINY_PNG)

  await expect(sheet.locator('.scan-error')).toHaveText('辨識失敗，請手動填寫')
  await expect(page.locator('#lf-name'), '失敗不該動到已經打好的欄位').toHaveValue('自己打的名字')
  await expect(sheet, '失敗不該把 sheet 關掉').toBeVisible()

  // 一開始打字就把錯誤訊息清掉——他已經在走手打這條路了
  await page.locator('#lf-kcal').fill('100')
  await expect(sheet.locator('.scan-error')).toHaveCount(0)
})

/* 刪除（段 2 乙，v2.185）：5 秒到才真的送 DELETE，只送一次、指著那一筆；送了就不回來。
   紀錄怎麼留名字是資料庫 trigger 的事（stub 比照），這裡只驗前端送了什麼。 */
test('刪除超過 5 秒：送出一次 DELETE（指著那一筆），那一列不回來', async ({ page }) => {
  await openApp(page)
  await openLibrary(page)
  await openLoose(page)
  const total = await rows(page).count()
  const name = '地瓜'
  const id = 14
  await openRowActions(page, name)
  await page.locator(`[aria-label="刪除 ${name}"]`).click()
  // 窗內還沒送
  expect(await foodWrites(page)).toEqual([])
  await expect(page.locator('.undo-pill'), '復原提示應該在 5 秒後消失').toHaveCount(0, { timeout: 8000 })

  await expect.poll(async () => (await foodWrites(page)).map((w) => [w.method, w.path])).toEqual([['DELETE', `foods?id=eq.${id}`]])
  await expect(rows(page)).toHaveCount(total - 1)
  await expect(page.locator(`[aria-label="編輯 ${name}"]`)).toHaveCount(0)
})

test('刪除窗內切走 App（visibilitychange）：不等 5 秒，當場送出 DELETE、提示收起', async ({ page }) => {
  await openApp(page)
  await openLibrary(page)
  await openLoose(page)
  const name = ((await rows(page).first().locator('.nm').textContent()) ?? '').trim()
  await openRowActions(page, name)
  await page.locator(`[aria-label="刪除 ${name}"]`).click()
  await expect(page.locator('.undo-pill')).toBeVisible()

  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' })
    document.dispatchEvent(new Event('visibilitychange'))
  })
  // 窗本身 5 秒會自己到期，timeout 要比它短才驗得到是切背景結清的
  await expect.poll(async () => (await foodWrites(page)).map((w) => w.method), { timeout: 1000 }).toEqual(['DELETE'])
  await expect(page.locator('.undo-pill')).toHaveCount(0, { timeout: 1000 })
})

test('刪除窗內離開食品庫頁：當場送出 DELETE', async ({ page }) => {
  await openApp(page)
  await openLibrary(page)
  // 從首頁搜尋開卡刪，才按得到「返回設定」
  const name = '地瓜'
  await seek(page, name)
  await openRowActions(page, name)
  await page.locator(`[aria-label="刪除 ${name}"]`).click()
  await page.locator('[data-screen="food-library"] [aria-label="返回設定"]').click()
  await expect(page.locator('[data-screen="food-library"]')).toHaveCount(0)
  await expect.poll(async () => (await foodWrites(page)).map((w) => w.method), { timeout: 1000 }).toEqual(['DELETE'])
})

/* 段 3a：卡上按刪除，卡跟著收起；復原只把列放回來，卡不重開（舊的「編輯區不該復活」同一件事）。 */
test('卡上刪除再復原：卡收起、不重開，那一列與新增鈕回來', async ({ page }) => {
  await openApp(page)
  await openLibrary(page)
  const name = '香蕉'
  await seek(page, name)
  await openRowActions(page, name)
  await page.locator(`[aria-label="刪除 ${name}"]`).click()
  await expect(card(page), '刪了卡還開著').toHaveCount(0)
  await page.locator('.undo-pill').click()

  await expect(page.locator(`[aria-label="編輯 ${name}"]`)).toBeVisible()
  await expect(card(page), '卡不該復活').toHaveCount(0)
  await expect(page.locator('.lib-fab'), '新增鈕要回來').toBeVisible()
})

test('刪除送不出去：那一列放回來、講原因', async ({ page }) => {
  await openApp(page)
  await openLibrary(page)
  await openLoose(page)
  const total = await rows(page).count()
  const name = ((await rows(page).first().locator('.nm').textContent()) ?? '').trim()
  await page.evaluate(() => {
    ;(window as unknown as { __failNext: { table: string; method: string } }).__failNext = { table: 'foods', method: 'DELETE' }
  })
  await openRowActions(page, name)
  await page.locator(`[aria-label="刪除 ${name}"]`).click()
  await expect(rows(page)).toHaveCount(total - 1)

  await expect(page.locator('.lib-del-err'), '刪除失敗沒講').toContainText(`刪不掉「${name}」`, { timeout: 8000 })
  await expect(rows(page), '刪除失敗那一列要放回來').toHaveCount(total)
  await expect(page.locator(`[aria-label="編輯 ${name}"]`)).toBeVisible()
})

test('刪除後開別列的卡：5 秒後真的刪，不關掉別列的卡、草稿還在', async ({ page }) => {
  await openApp(page)
  await openLibrary(page)
  await openLoose(page)
  const nameOf = async (n: number) => ((await rows(page).nth(n).locator('.nm').textContent()) ?? '').trim()
  const a = await nameOf(0)
  const b = await nameOf(1)
  await openRowActions(page, a)
  await page.locator(`[aria-label="刪除 ${a}"]`).click()
  await openRowActions(page, b)
  await page.locator('#le-name').fill('別列的草稿')

  await expect.poll(async () => (await foodWrites(page)).map((w) => w.method), { timeout: 8000 }).toEqual(['DELETE'])
  await expect(card(page), '別列的卡不該被關掉').toHaveCount(1)
  await expect(page.locator('#le-name')).toHaveValue('別列的草稿')
})

/* 同時只有一筆待刪（同今日頁刪品項）：A 的窗還在時刪 B，A 先真的送出，提示換成 B、復原只救 B。 */
test('窗內再刪另一筆：前一筆當場送出 DELETE，復原只救後一筆', async ({ page }) => {
  await openApp(page)
  await openLibrary(page)
  await openLoose(page)
  const total = await rows(page).count()
  const [a, b] = ['地瓜', '香蕉']
  await openRowActions(page, a)
  await page.locator(`[aria-label="刪除 ${a}"]`).click()
  await openRowActions(page, b)
  await page.locator(`[aria-label="刪除 ${b}"]`).click()

  await expect.poll(async () => (await foodWrites(page)).map((w) => w.path), { timeout: 1000 }).toEqual(['foods?id=eq.14'])
  await expect(page.locator('.undo-pill')).toContainText(`已刪除「${b}」`)
  await page.locator('.undo-pill').click()
  await expect(rows(page)).toHaveCount(total - 1)
  await expect(page.locator(`[aria-label="編輯 ${b}"]`)).toBeVisible()
  await expect(page.locator(`[aria-label="編輯 ${a}"]`)).toHaveCount(0)
})

/* 「有 N 筆紀錄」（段 2 乙）：進這頁讀一次全部紀錄，前端照 food_id 數。
   段 3a 起同一支也要店家與日期（目錄的次數、近 90 天排序、沒對到食物的紀錄也算那家），所以撈 food_id,vendor,eaten_on、不篩 food_id。 */
test('卡上寫「有 N 筆紀錄」：照指著那一筆的紀錄數，沒有就寫「沒有紀錄」', async ({ page }) => {
  const fix = { ...FIX, foodRecords: [{ food_id: 13 }, { food_id: 13 }, { food_id: 15 }, { food_id: null }, { food_id: 13 }] } as unknown as typeof FIX
  await openApp(page, {}, fix)
  await openLibrary(page)
  await openLoose(page)
  await openRowActions(page, '乳清（1匙）')
  await expect(card(page).locator('.lib-del-note')).toHaveText('有 3 筆紀錄')
  await card(page).locator('.cancel-btn').click()
  await openRowActions(page, '地瓜')
  await expect(card(page).locator('.lib-del-note')).toHaveText('沒有紀錄')

  const urls = await page.evaluate(() => (window as unknown as { __allFetches: string[] }).__allFetches)
  const q = urls.map((u) => decodeURIComponent(u)).filter((u) => u.includes('/intake?select=food_id,vendor,eaten_on&'))
  expect(q, '只要讀一次').toHaveLength(2) // 第一頁＋空頁（分頁停在空頁）
  expect(q[0], '不分日期').not.toContain('eaten_on=')
})

/* 寫入失敗要說人話：網路斷線的原文（Load failed、Failed to fetch）對使用者沒有意義（lib/errors 的 friendlyError）。 */
const OFFLINE_TEXT = '連不上網路，請確認 Wi-Fi 或行動網路'
const dropNetwork = (page: Page) =>
  page.evaluate(() => {
    ;(window as unknown as { __dataDown: boolean }).__dataDown = true
  })

test('卡上編輯時斷網：顯示看得懂的錯誤，不是原始錯誤', async ({ page }) => {
  await openApp(page)
  await openLibrary(page)
  await openLoose(page)
  const first = rows(page).first()
  const name = ((await first.locator('.nm').textContent()) ?? '').trim()
  await first.locator(`[aria-label="編輯 ${name}"]`).click()
  const editor = card(page)
  await editor.locator('#le-kcal').fill('321')
  await dropNetwork(page)
  await editor.locator('.pick-bar-btn').click()
  await expect(editor.locator('.sheet-error')).toHaveText(OFFLINE_TEXT)
})

test('新增食物時斷網：顯示看得懂的錯誤，不是原始錯誤', async ({ page }) => {
  await openApp(page)
  await openLibrary(page)
  await page.locator('.lib-fab').click()
  const sheet = page.locator('[data-screen="food-add-sheet"]')
  await expect(sheet).toBeVisible()
  await page.locator('#lf-name').fill('斷網時新增的食物')
  await page.locator('#lf-kcal').fill('200')
  await dropNetwork(page)
  await sheet.locator('.confirm-wrap .pick-bar-btn').click()
  await expect(sheet.locator('.sheet-error')).toHaveText(OFFLINE_TEXT)
})

/* ── 類型標籤與背景補判（v2.120，spec.md C 節「第三版」）──
   分類模式由 stub 回應（StubOptions.classify）：ok 依品名查表、fail 回 502。fixture 的食物預設都已分類，
   這裡把地瓜（14）與拿鐵（18）改回未分類，開機的補判才有對象。 */
interface ClassifyWindow {
  __classify: ClassifyStub
  __classifyCalls: { id: number; name: string; vendor: string | null }[][]
  __allFetches: string[]
}
const UNCLASSIFIED_FIX = {
  ...FIX,
  foods: FIX.foods.map((f) => (f.id === 14 || f.id === 18 ? { ...f, category: null } : f)),
} as unknown as typeof FIX
const AI_CATS = { 地瓜: '主食', 拿鐵: '飲料', 測試便當: '便當' }

const classifyCalls = (page: Page) => page.evaluate(() => (window as unknown as ClassifyWindow).__classifyCalls)
const tagOf = (page: Page, name: string) => rows(page).filter({ hasText: name }).locator('.lib-row-hit .lib-cat-name')
const iconOf = (page: Page, name: string) => rows(page).filter({ hasText: name }).locator('.lib-cat .ci')
const catSelect = (page: Page, name: string) => rows(page).filter({ hasText: name }).locator('.lib-cat select')

test('類型補判：開 app 後只送未分類的、一個類型寫一次且帶「未分類、沒手動改過」的條件，食品庫標籤補上', async ({ page }) => {
  await openApp(page, { classify: { mode: 'ok', categories: AI_CATS } }, UNCLASSIFIED_FIX)

  await expect.poll(() => classifyCalls(page)).toEqual([[
    { id: 14, name: '地瓜', vendor: null },
    { id: 18, name: '拿鐵', vendor: '全家' },
  ]])
  // 未分類查詢不帶 archived（v2.185 起新版不查也不篩那一欄）
  const listQuery = (await page.evaluate(() => (window as unknown as ClassifyWindow).__allFetches)).find(
    (u) => u.includes('/foods?') && u.includes('category=is.null'),
  )
  expect(listQuery, '沒有打未分類查詢').toBeTruthy()
  expect(listQuery).toContain('category_manual=eq.false')
  expect(listQuery).not.toContain('archived=')

  await expect.poll(async () => (await foodWrites(page)).length).toBe(2)
  const writes = await foodWrites(page)
  expect(writes.map((w) => w.method)).toEqual(['PATCH', 'PATCH'])
  expect(writes.map((w) => w.body)).toEqual([{ category: '主食' }, { category: '飲料' }])
  for (const w of writes) {
    expect(w.path).toContain('category=is.null')
    expect(w.path).toContain('category_manual=eq.false')
  }
  expect(decodeURIComponent(writes[0].path)).toContain('id=in.(14)')
  expect(decodeURIComponent(writes[1].path)).toContain('id=in.(18)')

  await openLibrary(page)
  await seek(page, '地瓜')
  await expect(tagOf(page, '地瓜')).toHaveText('主食')
  await expect(catSelect(page, '地瓜')).toHaveAttribute('aria-label', '地瓜 的類型：主食')
  // v2.131：標籤左端是同類型的圖示，補判回來圖示跟著換
  await expect(iconOf(page, '地瓜')).toHaveAttribute('data-category', '主食')
  await seek(page, '拿鐵')
  await expect(tagOf(page, '拿鐵')).toHaveText('飲料')
  await seek(page, '溫泉蛋')
  await expect(tagOf(page, '溫泉蛋'), '原本就有類型的照舊').toHaveText('配菜')
  await expect(iconOf(page, '溫泉蛋')).toHaveAttribute('data-category', '配菜')
})

test('類型補判失敗：維持未分類、不寫入；重新開 app 再補一次就補上', async ({ page }) => {
  await openApp(page, { classify: { mode: 'fail' } }, UNCLASSIFIED_FIX)
  await expect.poll(async () => (await classifyCalls(page)).length).toBe(1)
  await openLibrary(page)
  await seek(page, '地瓜')
  await expect(tagOf(page, '地瓜')).toHaveText('未分類')
  await expect(iconOf(page, '地瓜')).toHaveAttribute('data-category', '未分類')
  await expect(rows(page).filter({ hasText: '地瓜' }).locator('.lib-cat')).toHaveAttribute('data-empty', 'true')
  expect(await foodWrites(page), '失敗了不該寫任何東西').toHaveLength(0)
  await expect(page.locator('.notice'), '背景補判失敗不打擾使用者').toHaveCount(0)

  // 下次開 app：分類恢復正常（後加的 init script 在 stub 之後跑，蓋掉它的設定）
  await page.addInitScript((cats) => {
    ;(window as unknown as ClassifyWindow).__classify = { mode: 'ok', categories: cats }
  }, AI_CATS)
  await page.reload()
  await page.waitForSelector('.gauge-num', { timeout: 5000 })
  await expect.poll(async () => (await classifyCalls(page)).length).toBe(1)
  await openLibrary(page)
  await seek(page, '地瓜')
  await expect(tagOf(page, '地瓜')).toHaveText('主食')
  await seek(page, '拿鐵')
  await expect(tagOf(page, '拿鐵')).toHaveText('飲料')
})

test('手動改類型：送 category＋category_manual，標籤換掉；補判晚回來也不覆蓋', async ({ page }) => {
  // 補判延遲 3 秒：在它回來之前先手動改地瓜（下面先斷言還是未分類，確認真的搶在前面）
  await openApp(page, { classify: { mode: 'ok', categories: AI_CATS, delayMs: 3000 } }, UNCLASSIFIED_FIX)
  await openLibrary(page)
  await seek(page, '地瓜')
  await expect(tagOf(page, '地瓜')).toHaveText('未分類')
  await catSelect(page, '地瓜').selectOption('點心')

  await expect(tagOf(page, '地瓜')).toHaveText('點心')
  await expect.poll(async () => (await foodWrites(page)).length).toBe(1)
  const manual = (await foodWrites(page))[0]
  expect(manual.method).toBe('PATCH')
  expect(manual.body).toEqual({ category: '點心', category_manual: true })
  expect(manual.path).toContain('id=eq.14')

  // 同一批的拿鐵寫進去了＝補判那批已經處理完
  await expect.poll(async () => (await foodWrites(page)).length).toBe(2)
  const ai = (await foodWrites(page))[1]
  expect(ai.body).toEqual({ category: '飲料' })
  expect(decodeURIComponent(ai.path), '手動改過的不該再送補判').toContain('id=in.(18)')
  await expect(tagOf(page, '地瓜'), '補判回來把手動改的蓋掉了').toHaveText('點心')
  await seek(page, '拿鐵')
  await expect(tagOf(page, '拿鐵')).toHaveText('飲料')

  // 改已分類的也一樣：飲料 → 蛋白質補充
  await catSelect(page, '拿鐵').selectOption('蛋白質補充')
  await expect(tagOf(page, '拿鐵')).toHaveText('蛋白質補充')
  await expect.poll(async () => (await foodWrites(page)).length).toBe(3)
  expect((await foodWrites(page))[2].body).toEqual({ category: '蛋白質補充', category_manual: true })
})

test('手動改類型失敗：標籤退回、那一列下面講原因', async ({ page }) => {
  await openApp(page)
  await openLibrary(page)
  await seek(page, '溫泉蛋')
  await page.evaluate(() => {
    ;(window as unknown as { __failNext: { table: string; method: string } | null }).__failNext = { table: 'foods', method: 'PATCH' }
  })
  await catSelect(page, '溫泉蛋').selectOption('點心')
  const row = rows(page).filter({ hasText: '溫泉蛋' })
  await expect(row.locator('.lib-cat-err')).toContainText('類型沒有存到')
  await expect(tagOf(page, '溫泉蛋')).toHaveText('配菜')
})

test('新增食物：存完 sheet 立刻關（不等分類），之後背景補上類型', async ({ page }) => {
  await openApp(page, { classify: { mode: 'ok', categories: AI_CATS, delayMs: 3000 } })
  await openLibrary(page)
  await page.locator('.lib-fab').click()
  const sheet = page.locator('[data-screen="food-add-sheet"]')
  await expect(sheet).toBeVisible()
  await page.locator('#lf-name').fill('測試便當')
  await page.locator('#lf-kcal').fill('650')
  await sheet.locator('.confirm-wrap .pick-bar-btn').click()

  await expect(sheet).toHaveCount(0)
  await seek(page, '測試便當')
  await expect(tagOf(page, '測試便當'), '分類回來之前先是未分類').toHaveText('未分類')
  await expect(tagOf(page, '測試便當')).toHaveText('便當')
  expect(await classifyCalls(page), '開機時沒有未分類的食物，只有新增的這一次').toEqual([[{ id: 999, name: '測試便當', vendor: null }]])
  const writes = await foodWrites(page)
  expect(writes.map((w) => w.method)).toEqual(['POST', 'PATCH'])
  expect(writes[1].body).toEqual({ category: '便當' })
})

test('類型標籤：393 寬命中區 ≥ 44×44、不撐出這一列', async ({ page }) => {
  await openApp(page)
  await openLibrary(page)
  await seek(page, '溫泉蛋')
  const row = rows(page).filter({ hasText: '溫泉蛋' })
  const sel = await row.locator('.lib-cat select').boundingBox()
  const rowBox = await row.boundingBox()
  expect(sel!.width).toBeGreaterThanOrEqual(44)
  expect(sel!.height).toBeGreaterThanOrEqual(44)
  expect(sel!.y + sel!.height, '命中區撐出列底，會蓋到下一列').toBeLessThanOrEqual(rowBox!.y + rowBox!.height + 0.5)
})

/* ───── 食品庫改版：來源、別名（v2.153；2026-11-23 來源併成官方標示／粗估兩種、一份幾克刪掉） ───── */

/* fixture 沒有 verified 的列（15–18）要被當成粗估（同 DB 預設）——讀取邊界的 normalizeFood 在守這件事 */
const SRC_FIX = {
  ...FIX,
  foods: FIX.foods.map((f) =>
    f.id === 11 ? { ...f, verified: true, aliases: [] }
    : f.id === 12 ? { ...f, verified: false, aliases: [] }
    : f.id === 13 ? { ...f, verified: true, aliases: [] }
    : f.id === 14 ? { ...f, verified: true, aliases: [] }
    : f,
  ),
  // 近 90 天吃了多少（快照熱量 × 份量）：官方標示的 11 吃最多，但不在「粗估」裡
  foodKcal90: [
    { food_id: 11, kcal: 420, qty: 20 },
    { food_id: 12, kcal: 380, qty: 1 },
    { food_id: 12, kcal: 380, qty: 0.5 },
    { food_id: 16, kcal: 80, qty: 3 },
    { food_id: 17, kcal: 105, qty: 1 },
  ],
} as unknown as typeof FIX

test('來源小標：兩邊都標——官方（主色打勾、無底色）／粗估（灰底，含舊資料沒有這欄的）；食藥署出處一律在清單底', async ({ page }) => {
  await openApp(page, {}, SRC_FIX)
  await openLibrary(page)
  const ATTRIB = '官方數字部分取自衛福部食藥署食品營養成分資料庫（政府資料開放授權）'
  // 首頁（店家目錄）底下就有出處
  await expect(page.locator('.lib-attrib')).toHaveText(ATTRIB)
  // 搜尋結果照店分段：段頭是店名（.sd-shead-hit）
  const tagOf = (name: string, vendor?: string) => {
    const row = rows(page).filter({ has: page.locator('.nm', { hasText: name }) })
    return (vendor ? page.locator('.lib-group', { has: page.locator('.sd-shead-hit', { hasText: vendor }) }).locator('.lib-row').filter({ has: page.locator('.nm', { hasText: name }) }) : row).locator('.src-tag')
  }
  await seek(page, '雞胸餐盒')
  await expect(tagOf('雞胸餐盒', '健康盒')).toHaveText('官方')
  await expect(tagOf('雞胸餐盒', '健康盒')).toHaveClass(/is-official/)
  await expect(tagOf('雞胸餐盒', '減醣廚房')).toHaveText('粗估')
  await page.locator('[aria-label="搜尋食品庫"]').fill('')
  await openLoose(page)
  await expect(tagOf('乳清（1匙）')).toHaveText('官方')
  await expect(tagOf('地瓜')).toHaveText('官方')
  await expect(tagOf('香蕉')).toHaveText('粗估')
  // 一家店的清單底下也有
  await expect(page.locator('.lib-attrib')).toHaveText(ATTRIB)
})

test('粗估篩選：只列粗估，依近 90 天吃掉的熱量排，沒吃過的照品名排最後', async ({ page }) => {
  await openApp(page, {}, SRC_FIX)
  await openLibrary(page)
  const chip = page.locator('.tabrow .chip.lib-unverified')
  await expect(chip).toHaveText('粗估')
  await expect(chip).toHaveAttribute('aria-pressed', 'false')
  await chip.click()
  await expect(chip).toHaveAttribute('aria-pressed', 'true')
  await expect(page.locator('.lib-group-title')).toHaveText(['粗估・近 90 天吃最多的在前'])
  // 12（570）> 16（240）> 17（105）> 沒吃過的 15、18 照品名；官方標示的 11、13、14 不在
  const names = await page.locator('.lib-row .nm').allTextContents()
  expect(names.slice(0, 3)).toEqual(['雞胸餐盒', '溫泉蛋', '香蕉'])
  expect([...names.slice(3)].sort()).toEqual(['拿鐵', '無糖豆漿'].sort())
  expect(names).toHaveLength(5)
  await expect(rows(page).first().locator('.sub')).toContainText('近 90 天 570 卡')
  // 撈的是近 90 天
  const urls = await page.evaluate(() => (window as unknown as { __allFetches: string[] }).__allFetches)
  const q = urls.map((u) => decodeURIComponent(u)).find((u) => u.includes('select=food_id,kcal,qty'))
  expect(q, '沒有送出近 90 天的查詢').toBeDefined()
  expect(q).toContain(`eaten_on=gte.${shiftIso(TODAY, -90)}`)
  // 關掉回到店家目錄
  await chip.click()
  await expect(page.locator('.lib-group-title')).toHaveCount(0)
  await expect(page.locator('.sd-srow').first()).toBeVisible()
})

/* v2.186：AI 判不出的落在「其他」；舊值「其他正餐」轉換前也算「其他」。 */
const OTHER_FIX = {
  ...FIX,
  foods: FIX.foods.map((f) => (f.id === 14 ? { ...f, category: '其他' } : f.id === 17 ? { ...f, category: '其他正餐' } : f)),
} as unknown as typeof FIX

test('其他篩選：只列落在「其他」的，用類型下拉改完那列就離開（卡開著時收起才離開），全改完說一句；跟粗估同開時另一句', async ({ page }) => {
  await openApp(page, {}, OTHER_FIX)
  await openLibrary(page)
  const chip = page.locator('.tabrow .chip.lib-other')
  await expect(chip).toHaveText('其他')
  await expect(chip).toHaveAttribute('aria-pressed', 'false')
  await chip.click()
  await expect(chip).toHaveAttribute('aria-pressed', 'true')
  await expect(page.locator('.lib-row .nm')).toHaveText(['地瓜', '香蕉'])
  await expect(iconOf(page, '地瓜')).toHaveAttribute('data-category', '其他')

  // 段 3a：在卡上改類型（點了出 16 格）：卡照樣開著（草稿不跟著那列消失），收起卡那列已經離開
  await page.locator('[aria-label="編輯 地瓜"]').click()
  await card(page).locator('.fc-type').click()
  await card(page).locator('.fc-tgrid').getByRole('button', { name: '主食', exact: true }).click()
  await expect.poll(async () => (await foodWrites(page)).length).toBe(1)
  expect((await foodWrites(page))[0].body).toEqual({ category: '主食', category_manual: true })
  await expect(card(page).locator('.fc-type b')).toHaveText('主食')
  await expect(card(page), '改了類型卡不該跟著收起').toBeVisible()
  await card(page).locator('.cancel-btn').click()
  await expect(card(page)).toHaveCount(0)
  await expect(page.locator('.lib-row .nm')).toHaveText(['香蕉'])

  await catSelect(page, '香蕉').selectOption('點心')
  await expect(page.locator('.lib-row')).toHaveCount(0)
  await expect(page.getByText('「其他」裡沒有東西，每一樣都有類型了')).toBeVisible()
  await page.locator('.tabrow .chip.lib-unverified').click()
  await expect(page.getByText('「其他」裡沒有粗估的')).toBeVisible()
  await page.locator('.tabrow .chip.lib-unverified').click()

  // 關掉回到店家目錄
  await chip.click()
  await expect(page.locator('.sd-srow[aria-label^="減醣廚房，"]')).toBeVisible()
})

test('來源、別名：卡上一打開就展開，收起時寫狀態；Enter 與頓號加入、✕ 拿掉，存檔送出；記一筆搜尋別名找得到', async ({ page }) => {
  await openApp(page, {}, SRC_FIX)
  await openLibrary(page)
  await openLoose(page)
  await page.locator('[aria-label="編輯 地瓜"]').click()
  const ed = card(page)
  const more = ed.locator('.form-more-btn')
  // 段 3a：卡往下捲就是全部，「來源、別名」一打開就展開（v2.153–v2.191 就地編輯是收著、寫狀態）
  await expect(more).toHaveAttribute('aria-expanded', 'true')
  // 沒有「一份幾克」了
  await expect(page.locator('#le-serving')).toHaveCount(0)
  // 來源：官方標示那格按下（地瓜的 fixture 是 verified）
  await expect(ed.locator('.seg button', { hasText: '官方標示' })).toHaveAttribute('aria-pressed', 'true')
  const alias = page.locator('#le-alias')
  await alias.fill('番薯')
  await alias.press('Enter')
  await alias.fill('甘藷、')
  await expect(ed.locator('.alias-chips li')).toHaveText(['番薯', '甘藷'])
  await expect(alias).toHaveValue('')
  await page.locator('[aria-label="拿掉別名 甘藷"]').click()
  await expect(ed.locator('.alias-chips li')).toHaveText(['番薯'])
  // 改成粗估再收起：寫的狀態跟著變
  await ed.locator('.seg button', { hasText: '粗估' }).click()
  await more.click()
  await expect(more.locator('.form-more-sum')).toHaveText('粗估・1 個別名')
  await ed.locator('.pick-bar-btn', { hasText: '儲存' }).click()
  await expect.poll(async () => (await foodWrites(page)).length).toBe(1)
  const body = (await foodWrites(page))[0].body as Record<string, unknown>
  expect(body).toMatchObject({ aliases: ['番薯'], verified: false })
  expect(body, '還在送一份幾克').not.toHaveProperty('serving_g')

  // 記一筆的搜尋：打別名找得到地瓜
  await page.locator('[aria-label="返回食品庫"]').click()
  await page.locator('[aria-label="返回設定"]').click()
  await page.locator('.tab[aria-label="飲食"]').click()
  await page.click('button.cta')
  await page.waitForSelector('.sheet', { timeout: 3000 })
  await page.fill('input[aria-label="找食物"]', '番薯')
  await expect(pickHit(page.locator('[data-screen="log-sheet"]'), '地瓜')).toBeVisible()
})

test('新增食物：手打的預設官方標示；拍標示讀進來、改了數字也照樣是官方標示', async ({ page }) => {
  await openApp(page)
  await openLibrary(page)
  await page.locator('.lib-fab').click()
  const sheet = page.locator('[data-screen="food-add-sheet"]')
  await settled(sheet)
  await expect(sheet.locator('.form-more-sum')).toHaveText('官方標示・沒有別名')
  await page.evaluate((body) => {
    ;(window as unknown as { __scan: unknown }).__scan = { mode: 'ok', body }
  }, SCAN_READING)
  await page.locator('[data-testid="lf-scan-input"]').setInputFiles(TINY_PNG)
  await expect(page.locator('#lf-kcal')).toHaveValue('82')
  await page.locator('#lf-kcal').fill('90')
  await sheet.locator('.pick-bar-btn', { hasText: '加入食品庫' }).click()
  await expect.poll(async () => (await foodWrites(page)).filter((w) => w.method === 'POST').length).toBe(1)
  const body = (await foodWrites(page)).filter((w) => w.method === 'POST')[0].body as Record<string, unknown>
  expect(body).toMatchObject({ verified: true, kcal: 90 })
  expect(body).not.toHaveProperty('serving_g')
})

/* ── 新增時查重（spec「食品庫改版」AC 13）＋文字鈕新規則（v2.154） ── */

test('新增時查重：同店家同品名擋下（鈕停用）；品名一樣、店家不同只提醒、照樣能存', async ({ page }) => {
  await openApp(page)
  await openLibrary(page)
  await page.locator('.lib-fab').click()
  const sheet = page.locator('[data-screen="food-add-sheet"]')
  await expect(sheet).toBeVisible()
  await page.locator('#lf-name').fill('無糖豆漿')
  await page.locator('#lf-vendor').fill('全家')
  await expect(sheet.locator('.dup-block')).toHaveText('食品庫已有「全家 無糖豆漿」')
  await expect(sheet.locator('.confirm-wrap .pick-bar-btn')).toBeDisabled()
  // 換成別的店家：只提醒
  await page.locator('#lf-vendor').fill('7-11')
  await expect(sheet.locator('.dup-block')).toHaveCount(0)
  await expect(sheet.locator('.dup-note')).toContainText('食品庫已有 全家 的「無糖豆漿」')
  await page.locator('#lf-kcal').fill('130')
  await sheet.locator('.confirm-wrap .pick-bar-btn').click()
  await expect(sheet).toHaveCount(0)
  const writes = await foodWrites(page)
  expect(writes).toHaveLength(1)
  expect(writes[0].body).toMatchObject({ name: '無糖豆漿', vendor: '7-11' })
})

test('編輯時改名撞到另一筆才擋；沒改名只改數字不擋', async ({ page }) => {
  await openApp(page)
  await openLibrary(page)
  await openLoose(page)
  await openRowActions(page, '地瓜')
  await page.locator('#le-kcal').fill('140')
  await expect(card(page).locator('.dup-block')).toHaveCount(0)
  await page.locator('#le-name').fill('香蕉')
  await expect(page.locator('.dup-block')).toHaveText('食品庫已有「香蕉」')
  await expect(page.locator('.lib-edit-actions .pick-bar-btn')).toBeDisabled()
})

test('文字鈕新規則：食品庫卡上的「取消」是藍字', async ({ page }) => {
  await openApp(page)
  await openLibrary(page)
  await openLoose(page)
  await openRowActions(page, '地瓜')
  const accent = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--accent').trim())
  const color = await page.locator('.lib-edit-actions .cancel-btn').evaluate((el) => getComputedStyle(el).color)
  const rgb = `rgb(${parseInt(accent.slice(1, 3), 16)}, ${parseInt(accent.slice(3, 5), 16)}, ${parseInt(accent.slice(5, 7), 16)})`
  expect(color).toBe(rgb)
})
