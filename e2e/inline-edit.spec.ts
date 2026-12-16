/* 今日頁品項的就地編輯（v2.20）。觸發是點按 item-content 展開，不再是長按開 sheet——
   長按整套（500ms 計時器、位移備援門檻、與 drag 手勢的互相取消）連同 sheet 一起移除，
   因此原本三條長按專屬的迴歸鎖（放手時機決定 blockClickUntil 的收斂點、sheet scrim 吃掉
   pointerup 導致窗口卡在 Infinity、長按計時器沒隨 unmount 清）也一併退場：它們鎖的
   程式碼已經不存在，留著會變成鎖著空氣的測試。

   保留下來的是**與觸發方式無關**的那條——「編輯區開著時那一列離開畫面，寫入前要被
   守門擋下」。它鎖的是 App.tsx 的 patchIntakeRow，而那道防線這輪還從單一 mutation
   擴成份量與餐別共用，所以改成兩條路徑各驗一次。 */
import { test, expect, type Page } from '@playwright/test'
import { commitBtn, nextDay, openApp, openEditMore, addFood, prevDay, openStepper, pickQty, settled, FIX_SWIPE, grabPoint, leg, mealItems, mealMain, mealRow, openMeal, openRow, openSwipe, slowDrag } from './harness'
import { FIX } from './fixtures'

/** fixture：id 102 是午餐「雞胸餐盒」，qty=1，kcal=420（單份快照） */
const ROW = '.item[data-row="102"]'

/** 午餐只有這一樣：展開那一餐就直接是編輯 */
const expand = (page: Page) => openRow(page, 'lunch', 102)
/** 午餐兩樣的 fixture（FIX_SWIPE）：溫泉蛋，那一餐的第二列 */
const EGG = '.item[data-row="103"]'

const patches = (page: Page) =>
  page.evaluate(() =>
    (window as unknown as { __writes: { path: string; table: string; method: string; body: unknown }[] }).__writes.filter(
      (w) => w.table === 'intake' && w.method === 'PATCH',
    ),
  )

test('點按品項就地展開編輯區，改份量後時間軸與小計立刻反映新值', async ({ page }) => {
  await openApp(page)
  await expand(page)

  // 展開的是編輯區，不是左滑 reveal——兩者共用同一顆 active state，不能互相污染
  await expect(page.locator(`${ROW} .item-row`)).toHaveClass(/is-edit/)
  await expect(page.locator(`${ROW} .item-row`)).not.toHaveClass(/is-open/)
  await expect(page.locator(`${ROW} .item-content`)).toHaveAttribute('aria-expanded', 'true')

  // qty 1 → 2：按一次增加鈕，不需要「存入」——就地編輯沒有送出鈕
  await pickQty(page.locator(ROW), '2')
  await expect(page.locator(`${ROW} .qty-chip[aria-pressed="true"]`)).toHaveText('2')

  await expect
    .poll(async () => (await patches(page)).length, { message: '沒有送出 intake 的 PATCH' })
    .toBeGreaterThan(0)
  expect((await patches(page))[0].body).toMatchObject({ qty: 2 })

  // 畫面立刻反映新 qty，不必重整：品名旁 ×2、該筆熱量 840（420×2）
  await expect(page.locator(`${ROW} .qty`)).toHaveText('×2')
  await expect(page.locator(`${ROW} .kc`)).toHaveText('840')
})

test('再點一次品項收合編輯區；點另一列則接手；點別餐原本那餐收起來，同時只有一列展開', async ({ page }) => {
  await openApp(page, {}, FIX_SWIPE)
  await expand(page)

  await page.locator(`${ROW} .item-content`).click()
  await expect(page.locator(`${ROW} .item-editor`)).toHaveCount(0)
  await expect(page.locator('.item'), '兩樣的餐：收的是編輯區，清單還開著').toHaveCount(2)

  // 展開 102 之後改點 103——單值 active state 天生只能有一列是活躍的
  await expand(page)
  await page.locator(`${EGG} .item-content`).click()
  await expect(page.locator(`${EGG} .item-editor`)).toBeVisible()
  await expect(page.locator(`${ROW} .item-editor`)).toHaveCount(0)

  // 點早餐：只有一樣，直接打開編輯；午餐收起來（同時只開一餐）
  await openRow(page, 'breakfast', 101)
  await expect(mealMain(page, 'lunch')).toHaveAttribute('aria-expanded', 'false')
  await expect(page.locator(ROW)).toHaveCount(0)
  await expect(page.locator('.timeline .item-editor')).toHaveCount(1)
})

test('改餐別成功：打開目的餐、捲到那一樣、焦點放上去；來源餐翻回沒記、只送 meal 一欄', async ({ page }) => {
  // 晚餐已經有一樣：搬過去之後是兩樣的清單，搬來的那一樣不直接進編輯
  const dinner = { id: 105, meal: 'dinner', qty: 1, kcal: 600, protein: 30, fat: 20, carb: 70, name: null, foods: { name: '牛肉麵', vendor: null } }
  await openApp(page, {}, { ...FIX, intake: [...FIX.intake, dinner] })
  await expand(page)

  // 餐別收在「改餐別、營養」裡（v2.162）
  await openEditMore(page, ROW)
  await page.locator(`${ROW} .seg button`, { hasText: '晚餐' }).click()

  await expect(mealMain(page, 'dinner'), '目的餐要打開').toHaveAttribute('aria-expanded', 'true')
  await expect(mealRow(page, 'dinner').locator('.item .nm')).toHaveText(['牛肉麵', '雞胸餐盒'])
  // 限定在目的餐裡找：來源餐收合途中還有同一個 data-row 的舊節點
  await expect(mealRow(page, 'dinner').locator(`${ROW} .item-content`), '焦點要跟著那一樣過去，不掉回 body').toBeFocused()
  await expect(page.locator('.timeline .item-editor')).toHaveCount(0)
  await settled(page.locator(ROW))
  const visible = await page.evaluate((sel) => {
    const r = document.querySelector(sel)!.getBoundingClientRect()
    return r.top >= 0 && r.bottom <= document.querySelector('.bottom-bar')!.getBoundingClientRect().top + 1
  }, ROW)
  expect(visible, '搬過去的那一樣要看得到').toBe(true)

  const sent = await patches(page)
  expect(sent, '沒有送出 meal 的 PATCH').toHaveLength(1)
  expect(sent[0].body).toEqual({ meal: 'dinner' })
  await expect(mealRow(page, 'lunch')).toHaveClass(/is-todo/)
})

test('改餐別到空的餐：搬過去就是唯一一樣，直接打開編輯、焦點在那一列', async ({ page }) => {
  await openApp(page)
  await expand(page)
  await openEditMore(page, ROW)
  await page.locator(`${ROW} .seg button`, { hasText: '晚餐' }).click()
  await expect(mealRow(page, 'dinner').locator(`${ROW} .item-editor`)).toBeVisible()
  await expect(mealRow(page, 'dinner').locator(`${ROW} .item-content`)).toBeFocused()
  await expect(mealRow(page, 'lunch')).toHaveClass(/is-todo/)
  await expect(mealRow(page, 'dinner').locator(`${ROW} .item-content`), '來源餐收完之後焦點還在').toBeFocused()
})

test('編輯區裡的刪除鈕走既有的 5 秒復原流程，與左滑刪除同一條路徑', async ({ page }) => {
  await openApp(page)
  await expand(page)

  await page.locator(`${ROW} .ed-del`).click()

  // 樂觀移除 ＋ 浮出復原 pill；此時還沒真的送 DELETE
  await expect(page.locator(ROW)).toHaveCount(0)
  await expect(page.locator('.undo-bar')).toHaveCount(1)
  const dels = await page.evaluate(() =>
    (window as unknown as { __writes: { table: string; method: string }[] }).__writes.filter(
      (w) => w.table === 'intake' && w.method === 'DELETE',
    ),
  )
  expect(dels, '5 秒窗口內不該已經送出 DELETE').toHaveLength(0)
})

/* 迴歸鎖（v2.20 ➍ 評審回修）：Escape 原本掛在編輯區上，但展開後焦點停在 .item-content
   ——它是編輯區的**兄弟**不是祖先，事件只往上冒泡不會橫向傳，於是「展開後直接按 Esc」
   完全沒反應（實測確認）。修法是把 onKeyDown 上移到 .item-row 那層。 */
test('鍵盤路徑：Enter 展開後直接按 Escape 就能收合，不必先 Tab 進 stepper', async ({ page }) => {
  await openApp(page, {}, FIX_SWIPE)
  await openMeal(page, 'lunch')
  /* 走鍵盤而不是滑鼠：webkit 點擊 button 不保留焦點（macOS 原生行為），焦點會留在 body，
     keyboard.press 就打不到 .item-row。而 Escape 本來就只服務鍵盤使用者，用鍵盤路徑驗
     才對得上真實情境。 */
  await page.locator(`${ROW} .item-content`).focus()
  await page.keyboard.press('Enter')
  await expect(page.locator(`${ROW} .item-editor`)).toBeVisible()
  await expect(page.locator(`${ROW} .item-content`)).toBeFocused()

  await page.keyboard.press('Escape')
  await expect(page.locator('.timeline .item-editor'), 'Esc 沒收合——onKeyDown 可能又被搬回編輯區上').toHaveCount(0)
  await expect(page.locator(`${ROW} .item-content`), '收合後焦點沒回到品名列').toBeFocused()
})

/* 只有一樣的餐沒有「收回清單」這一層：點品名或按 Esc 就收起整餐，焦點接到餐列（品項列跟著卸載）。 */
test('只有一樣的餐：點餐列直接是編輯；點品名或按 Esc 收起整餐，焦點在餐列', async ({ page }) => {
  await openApp(page)
  const lunch = mealMain(page, 'lunch')
  await lunch.click()
  await expect(page.locator(`${ROW} .item-editor`)).toBeVisible()
  await page.locator(`${ROW} .item-content`).focus()
  await page.keyboard.press('Escape')
  await expect(lunch).toHaveAttribute('aria-expanded', 'false')
  await expect(lunch).toBeFocused()
  await expect(page.locator(ROW)).toHaveCount(0)

  await expand(page)
  await page.locator(`${ROW} .item-content`).focus()
  await page.keyboard.press('Enter')
  await expect(lunch).toHaveAttribute('aria-expanded', 'false')
  await expect(lunch).toBeFocused()
})

/* 迴歸鎖（v2.20 ➍ 評審回修）：×N 原本是會 ellipsis 的 .nm 的最後一個子節點，長品名
   一截斷第一個被吃掉的就是它——而它是這輪核心功能唯一的畫面回饋。這條鎖 DOM 結構
   （份量必須在 .nm 外面）＋ 實際可見寬度，兩者缺一都可能被「順手搬回去」破壞。 */
/* v2.197 功能驗收退回的：打開編輯時品項列的外距、上框線、店家行一次到位，motion 的 layout 把整張卡從 0.71 倍拉回來（字被壓扁），
   編輯區的目標高度也在縮放中量到（97 量成 68.8），長到 131px 再一幀跳到 160px。記 style 的每次寫入與 motion 量到的高度，不逐幀取樣。 */
for (const reduce of [false, true]) {
  test(`打開、收合編輯：那一列不縮放，高度從原本的長到位、不跳${reduce ? '（減少動態）' : ''}`, async ({ page }) => {
    if (reduce) await page.emulateMedia({ reducedMotion: 'reduce' })
    const fix = { ...FIX_SWIPE, intake: FIX_SWIPE.intake.map((r) => ({ ...r, foods: { ...r.foods, vendor: '健康盒' } })) } as unknown as typeof FIX
    await openApp(page, {}, fix)
    await openMeal(page, 'lunch')
    const toggle = async (open: boolean) => {
      await page.evaluate((sel) => {
        const li = document.querySelector<HTMLElement>(sel)!
        const box = () => li.querySelector<HTMLElement>('.item-editor')?.parentElement
        const rec = { before: li.offsetHeight, commit: null as number | null, moved: [] as string[], measured: [] as number[], natural: li.querySelector<HTMLElement>('.item-editor')?.offsetHeight ?? 0 }
        const w = window as unknown as { __rec: typeof rec; __mo?: MutationObserver; __rect?: typeof Element.prototype.getBoundingClientRect }
        w.__mo?.disconnect()
        w.__rec = rec
        // motion 用 getBoundingClientRect 量 auto 有多高，當動畫的終點（收合是起點）：量錯就是結尾跳一下
        const rect = (w.__rect ??= Element.prototype.getBoundingClientRect)
        Element.prototype.getBoundingClientRect = function () {
          const r = rect.call(this)
          if (this === box() && (this as HTMLElement).style.height === 'auto') w.__rec.measured.push(r.height)
          return r
        }
        w.__mo = new MutationObserver((rs) => {
          // 換樣子的那一次重畫：高度還沒開始長，不該已經變了（編輯區自己是 0 或原本的高度）
          if (rec.commit === null && rs.some((r) => r.attributeName === 'class')) rec.commit = li.offsetHeight
          for (const el of document.querySelectorAll<HTMLElement>('.meal[data-meal="lunch"] .item')) if (/scale|translate/.test(el.style.transform)) rec.moved.push(el.style.transform)
          rec.natural ||= li.querySelector<HTMLElement>('.item-editor')?.offsetHeight ?? 0
        })
        w.__mo.observe(li.parentElement!, { subtree: true, childList: true, attributes: true, attributeFilter: ['style', 'class'] })
      }, ROW)
      await page.locator(`${ROW} .item-content`).click()
      const editor = page.locator(`${ROW} .item-editor`)
      if (open) await expect.poll(() => editor.evaluate((el) => el.parentElement!.style.height)).toBe('auto')
      else await expect(editor).toHaveCount(0)
      await settled(page.locator(`${ROW} .item-row`))
      return page.evaluate(() => (window as unknown as { __rec: { before: number; commit: number; moved: string[]; measured: number[]; natural: number } }).__rec)
    }
    const a = await toggle(true)
    expect(a.moved, '打開時品項列被縮放或推移').toEqual([])
    const b = await toggle(false)
    expect(b.moved, '收合時品項列被縮放或推移').toEqual([])
    if (reduce) return
    expect(Math.abs(a.commit - a.before), `打開那一下列高就跳了：${a.before} → ${a.commit}`).toBeLessThanOrEqual(1)
    expect(Math.abs(b.commit - b.before), `收合那一下列高就跳了：${b.before} → ${b.commit}`).toBeLessThanOrEqual(1)
    for (const [what, r] of [['打開的終點', a], ['收合的起點', b]] as const) {
      expect(r.measured.length, `${what}沒量到，這條就守不住了`).toBeGreaterThan(0)
      for (const h of r.measured) expect(Math.abs(h - r.natural), `${what}量成 ${h}，實際高 ${r.natural}`).toBeLessThanOrEqual(1)
    }
  })
}

test('收合途中的編輯區是 inert：Tab 走不進看不見的鈕，原本在裡面的焦點當下就回品名', async ({ page }) => {
  await openApp(page, {}, FIX_SWIPE)
  await openRow(page, 'lunch', 102)
  await openEditMore(page, ROW)
  await page.locator(`${ROW} .ed-del`).focus()
  // 退場最短 0.2 秒，機器忙時來回一趟就過了：在頁內記下離開 DOM 之前有沒有設上、當時焦點在哪
  await page.evaluate((sel) => {
    const el = document.querySelector<HTMLElement>(`${sel} .item-editor`)!
    new MutationObserver(() => {
      ;(window as unknown as { __inert: unknown }).__inert = { inert: el.inert, connected: el.isConnected, focus: document.activeElement?.className }
    }).observe(el, { attributes: true, attributeFilter: ['inert'] })
  }, ROW)
  await page.keyboard.press('Escape')
  await expect(page.locator(`${ROW} .item-editor`)).toHaveCount(0)
  expect(await page.evaluate(() => (window as unknown as { __inert: unknown }).__inert)).toEqual({ inert: true, connected: true, focus: 'item-content' })
  await expect(page.locator(`${ROW} .item-content`)).toBeFocused()
})

test('只有一樣的餐收合途中整塊是 inert，焦點當下就回餐列', async ({ page }) => {
  await openApp(page)
  await expand(page)
  await page.locator(`${ROW} .ed-del`).focus()
  await page.evaluate(() => {
    const el = document.querySelector<HTMLElement>('.meal[data-meal="lunch"] .meal-fold')!
    new MutationObserver(() => {
      ;(window as unknown as { __inert: unknown }).__inert = { inert: el.inert, connected: el.isConnected, focus: document.activeElement?.className }
    }).observe(el, { attributes: true, attributeFilter: ['inert'] })
  })
  await page.keyboard.press('Escape')
  await expect(page.locator(ROW)).toHaveCount(0)
  expect(await page.evaluate(() => (window as unknown as { __inert: unknown }).__inert)).toEqual({ inert: true, connected: true, focus: 'meal-main' })
  await expect(mealMain(page, 'lunch')).toBeFocused()
})

test('矮螢幕（375×600）按「改餐別、營養」：展開的欄位捲到底列上面', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 600 })
  await openApp(page, {}, FIX_SWIPE)
  await openRow(page, 'lunch', 102)
  await openEditMore(page, ROW)
  await expect
    .poll(() => page.evaluate((sel) => document.querySelector('.bottom-bar')!.getBoundingClientRect().top - document.querySelector(`${sel} .ed-more-body`)!.getBoundingClientRect().bottom, ROW), { message: '欄位還在底列下面' })
    .toBeGreaterThanOrEqual(0)
  await expect(page.locator(`${ROW} .ed-more-body input`).first()).toBeInViewport({ ratio: 1 })
})

test('份量標記不在會截斷的 .nm 裡，長品名也吃不掉它', async ({ page }) => {
  await openApp(page)
  await expand(page)
  await pickQty(page.locator(ROW), '2')
  await expect(page.locator(`${ROW} .qty`)).toHaveText('×2')

  const geo = await page.evaluate(() => {
    const row = document.querySelector('.item[data-row="102"]')!
    const qty = row.querySelector('.qty')!
    const nm = row.querySelector('.nm')!
    return {
      qtyInsideNm: nm.contains(qty),
      qtyWidth: Math.round(qty.getBoundingClientRect().width),
      qtyRight: Math.round(qty.getBoundingClientRect().right),
      kcLeft: Math.round(row.querySelector('.kc')!.getBoundingClientRect().left),
    }
  })
  expect(geo.qtyInsideNm, '份量又被搬回 .nm 裡了，長品名會把它截掉').toBe(false)
  expect(geo.qtyWidth, '份量寬度為 0，等於看不到').toBeGreaterThan(0)
  expect(geo.qtyRight, '份量與熱量重疊').toBeLessThanOrEqual(geo.kcLeft)
})

/* 迴歸鎖（v2.20 ➍ 評審回修，使用者裁決）：蛋白質吃超過目標不轉破表色。
   減脂情境下蛋白質吃足是好事，染紅等於告訴使用者「你做錯了」。v2.196 起蛋白質是下限（標籤寫「至少 N g」），
   脂肪、碳水也沒有超過狀態了（spec「上游重做」第 10 條），三條都不該有 over。 */
test('蛋白質超過目標不轉破表：寫「夠了」，顏色跟沒到的時候一樣', async ({ page }) => {
  await openApp(page)
  const protein = page.locator('.macros .macro').first()
  const look = () =>
    protein.evaluate((el) => ({ val: getComputedStyle(el.querySelector('.val')!).color, fill: getComputedStyle(el.querySelector('.fill')!).backgroundColor }))
  await expect(protein.locator('.val')).toHaveText(/^差 \d+ g$/)
  const before = await look()
  await expand(page)
  // fixture 蛋白質 69/137；把午餐那筆拉到 3 份 → 45×3+24 = 159 > 137
  await openStepper(page.locator(ROW))
  await page.locator(`${ROW} .qty-value`).fill('3')
  await page.locator(`${ROW} .qty-value`).blur()
  await expect(page.locator(`${ROW} .qty`)).toHaveText('×3')

  await expect(protein).toHaveAttribute('aria-label', /^蛋白質 159\.0 克，至少 \d+ 克$/)
  const min = Number(/至少 (\d+) 克/.exec((await protein.getAttribute('aria-label'))!)![1])
  expect(159, '前提不成立：蛋白質沒有超過目標，測不到這條').toBeGreaterThan(min)
  await expect(protein.locator('.val')).toHaveText('夠了')
  expect(await look(), '吃夠了不該換成別的顏色').toEqual(before)
})

/* spec「上游重做」第 10 條（使用者 2026-12-15）：判定只看熱量和蛋白質。碳水吃超過目標照樣寫吃了多少／目標，
   但不轉紅、不加高、讀屏不念「已超出」——跟沒超過的脂肪長得一樣。 */
test('碳水超過目標沒有超過狀態：顏色、條高跟沒超過的脂肪一樣，讀屏不念已超出', async ({ page }) => {
  // 今天吃了碳水 32／脂肪 13.5（fixture 的 intake）；目標碳水 20（超過）、脂肪 60（沒超過），熱量 540／2000 沒超過
  const fix = { ...FIX, profile: [{ ...FIX.profile[0], use_custom_targets: true, custom_kcal: 2000, custom_protein_g: 150, custom_fat_g: 60, custom_carb_g: 20 }] } as unknown as typeof FIX
  await openApp(page, {}, fix)
  const fat = page.locator('.macros .macro').nth(1)
  const carb = page.locator('.macros .macro').nth(2)
  await expect(carb).toHaveAttribute('aria-label', '碳水 32.0 克，目標 20 克')
  await expect(fat).toHaveAttribute('aria-label', '脂肪 13.5 克，目標 60 克，還差 47 克')
  await expect(carb.locator('.val')).toHaveText('32/20')

  const look = (m: typeof carb) =>
    m.evaluate((el) => ({
      fill: getComputedStyle(el.querySelector('.fill')!).backgroundColor,
      track: getComputedStyle(el.querySelector('.track')!).height,
      val: getComputedStyle(el.querySelector('.val')!).color,
    }))
  expect(await look(carb), '碳水超過時長得跟沒超過的脂肪不一樣').toEqual(await look(fat))
  // 條滿了就停在 100%，不會撐出框
  const w = await carb.evaluate((el) => ({ fill: el.querySelector('.fill')!.getBoundingClientRect().width, track: el.querySelector('.track')!.getBoundingClientRect().width }))
  expect(w.fill).toBeLessThanOrEqual(w.track + 0.5)
})

/* 迴歸鎖（precommit review 抓到的 confirmed，本輪自己引入的迴歸）：失敗訊息提到 Today 層
   之後，v2.14 的 sheet 每次開啟都會 setEditErr(null) 這件事沒被帶過來——收合再展開同一列，
   上一次的「存不進去」會在使用者還沒做任何操作前就重現，誤導他以為這次也失敗了。 */
test('改份量失敗顯示錯誤；收合再展開同一列，舊的失敗訊息不可以殘留', async ({ page }) => {
  await openApp(page)
  await expand(page)

  await page.evaluate(() => {
    ;(window as unknown as { __failNext: { table: string; method: string } | null }).__failNext = {
      table: 'intake',
      method: 'PATCH',
    }
  })
  await pickQty(page.locator(ROW), '2')

  const err = page.locator(`${ROW} .ed-error`)
  await expect(err, '寫入失敗卻沒有就地顯示訊息').toBeVisible()
  await expect(err).toContainText('存不進去')
  // 樂觀值要回滾：畫面不能停在使用者以為存好的 2
  await expect(page.locator(`${ROW} .qty`), '失敗了卻沒回滾，畫面停在假的新值').toHaveCount(0)

  // 收合再展開——這裡是迴歸點
  await page.locator(`${ROW} .item-content`).click()
  await expect(page.locator('.timeline .item-editor')).toHaveCount(0)
  await expand(page)
  await expect(page.locator(`${ROW} .ed-error`), '上一次的失敗訊息殘留到這一次').toHaveCount(0)
})

test('左滑仍露出刪除鈕，且不會順手展開編輯區；打開編輯的那一列滑不動', async ({ page }) => {
  await openSwipe(page)
  const g = await grabPoint(page)
  await slowDrag(page, g, leg(g, { x: g.x - 80, y: g.y }))
  await expect(page.locator(`${ROW} .item-row`)).toHaveClass(/is-open/)
  await expect(page.locator(`${ROW} .item-editor`)).toHaveCount(0)

  // 編輯中的白卡不能左滑：編輯區不跟著位移，滑起來會上下錯開；刪除用裡面的垃圾桶
  await page.locator(`${ROW} .item-content`).click() // 先收回左滑
  await expect(page.locator(`${ROW} .item-row`)).not.toHaveClass(/is-open/)
  await expand(page)
  const g2 = await grabPoint(page)
  await slowDrag(page, g2, leg(g2, { x: g2.x - 300, y: g2.y }))
  expect(await page.locator(`${ROW} .item-slide`).evaluate((el) => new DOMMatrix(getComputedStyle(el).transform).m41), '編輯中的列被拖動了').toBe(0)
  await expect(page.locator(ROW), '編輯中拖到底也不該刪掉').toHaveCount(1)
  await expect(page.locator('.undo-bar')).toHaveCount(0)
})

/* v2.14 時代有兩條迴歸鎖在驗「編輯 sheet 還開著、底下那一列卻被換掉了」——那是自建
   覆蓋層才有的狀態：sheet 掛在 Today 根節點下，那一列卸載它照樣開著，於是要靠 App.tsx
   寫入前的守門當最後一道防線。

   就地編輯**結構上消滅了那個狀態**：編輯區是 .item-row 的子節點，那一列卸載它必然
   一起走，按不到 stepper 也按不到分段控制器（改寫這兩條時實際撞到——舊寫法在新架構下
   會 timeout 在「找不到 .qty-btn」，等於前提不成立）。所以這裡改成鎖那個結構性保證，
   不是鎖守門的行為。

   **App.tsx 的守門仍然留著**，但誠實記帳：它在就地編輯下已經不是主要防線，而是廉價的
   深度防禦——真正擋住這類問題的是「編輯 UI 跟著資料列一起生滅」這個結構。留它的理由是
   下一個編輯入口未必還有這個結構（session-state 記過同一個教訓：v2.14 那道守門當時只
   服務一個 mutation，這輪新增改餐別時就得回頭補）。 */
test('換日期時編輯區隨那一列一起卸載，且不留下任何 PATCH', async ({ page }) => {
  await openApp(page)
  await expand(page)

  await prevDay(page)

  await expect(page.locator(ROW)).toHaveCount(0)
  await expect(page.locator('.timeline .item-editor'), '那一列走了，編輯區不該還留在畫面上').toHaveCount(0)
  expect(await patches(page), '只是換個日期，不該送出任何 PATCH').toHaveLength(0)

  // 切回今天：值沒被寫壞——qty 還是 1（不顯示 ×N）、熱量還是 420
  await nextDay(page)
  await expect.poll(() => mealItems(page, 'lunch')).toEqual(['雞胸餐盒'])
  await expect(mealRow(page, 'lunch').locator('.meal-n')).toHaveCount(0)
  await expect(mealRow(page, 'lunch').locator('.meal-kc')).toHaveText('420')
})

/* 份量欄（2026-11-02 整體盤點抓到）：品名與營養欄都只送有變的，份量欄沒有這道檢查；
   打字途中 localQty 已經改掉，失敗時回滾基準是剛打的數字，畫面看起來像存好了。 */
test('份量欄點進去沒改就離開：不送 PATCH', async ({ page }) => {
  await openApp(page)
  await expand(page)
  await openStepper(page.locator(ROW))
  const input = page.locator(`${ROW} .qty-value`)
  await input.focus()
  await input.blur()
  await page.waitForTimeout(300)
  expect(await patches(page), '沒改份量不該寫入').toHaveLength(0)
  await expect(input).toHaveValue('1')
})

/* 收合時焦點當下就還給品名，欄位在那一刻失焦：打好的照存，清空的不可以變成 1 份（或 0 卡）寫進去。 */
const FIX_TWO = { ...FIX_SWIPE, intake: FIX_SWIPE.intake.map((r) => (r.id === 102 ? { ...r, qty: 2 } : r)) } as typeof FIX
const escAndReopen = async (page: Page) => {
  await page.keyboard.press('Escape')
  await expect(page.locator(`${ROW} .item-editor`)).toHaveCount(0)
  await page.waitForTimeout(300)
  const sent = await patches(page)
  await openRow(page, 'lunch', 102)
  return sent
}

for (const typed of [[''], ['3', ''], ['0']]) {
  test(`份數${typed.map((t) => (t === '' ? '清空' : `打 ${t}`)).join('再')}按 Esc：不送 PATCH，再打開仍是原本的 2 份`, async ({ page }) => {
    await openApp(page, {}, FIX_TWO)
    await openRow(page, 'lunch', 102)
    await openStepper(page.locator(ROW))
    for (const t of typed) await page.locator(`${ROW} .qty-value`).fill(t)
    expect(await escAndReopen(page)).toEqual([])
    await expect(page.locator(`${ROW} .qty-chip[aria-pressed="true"]`)).toHaveText('2')
    await expect(page.locator(`${ROW} .kc`)).toHaveText('840')
  })
}

test('份數打 3 再清空、點別處：框與膠囊都回到原本的 2，不送 PATCH；之後打有效值照存', async ({ page }) => {
  await openApp(page, {}, FIX_TWO)
  await openRow(page, 'lunch', 102)
  await openStepper(page.locator(ROW))
  const input = page.locator(`${ROW} .qty-value`)
  await input.fill('3')
  await input.fill('')
  await input.blur()
  await expect(input).toHaveValue('2')
  await expect(page.locator(`${ROW} .qty-chip[aria-pressed="true"]`)).toHaveText('2')
  await page.waitForTimeout(300)
  expect(await patches(page)).toEqual([])
  await input.fill('1.256')
  await input.blur()
  await expect(input).toHaveValue('1.26')
  await expect.poll(async () => (await patches(page)).map((w) => w.body)).toEqual([{ qty: 1.26 }])
})

test('熱量打 300 按 Esc：只送那一樣的 kcal 一次，再打開是 300', async ({ page }) => {
  await openApp(page, {}, FIX_SWIPE)
  await openRow(page, 'lunch', 102)
  await openEditMore(page, ROW)
  await page.locator(`${ROW} input[id$="-kcal"]`).fill('300')
  const sent = await escAndReopen(page)
  expect(sent.map((w) => w.body)).toEqual([{ kcal: 300 }])
  expect(sent[0].path).toContain('id=eq.102')
  await openEditMore(page, ROW)
  await expect(page.locator(`${ROW} input[id$="-kcal"]`)).toHaveValue('300')
})

test('熱量清空按 Esc：不送 PATCH，再打開是原本的 420', async ({ page }) => {
  await openApp(page, {}, FIX_SWIPE)
  await openRow(page, 'lunch', 102)
  await openEditMore(page, ROW)
  await page.locator(`${ROW} input[id$="-kcal"]`).fill('')
  expect(await escAndReopen(page)).toEqual([])
  await openEditMore(page, ROW)
  await expect(page.locator(`${ROW} input[id$="-kcal"]`)).toHaveValue('420')
})

test('份量欄打字後送出失敗：回到改之前的值，不留剛打的數字', async ({ page }) => {
  await openApp(page)
  await expand(page)
  await page.evaluate(() => {
    ;(window as unknown as { __failNext: { table: string; method: string } }).__failNext = { table: 'intake', method: 'PATCH' }
  })
  await openStepper(page.locator(ROW))
  const input = page.locator(`${ROW} .qty-value`)
  await input.fill('3')
  await input.blur()
  await expect.poll(async () => (await patches(page)).length, { message: '應該送出一次' }).toBe(1)
  await expect(input, '失敗後要回到伺服器上的值').toHaveValue('1')
})

/* 連按時前一筆還在路上（2026-11-02 push 前 review 抓到）。比對基準若用「存成功的值」，
   按 + 再按 − 會被當成沒變而不送，資料庫停在 + 的結果、畫面卻顯示 −。 */
/* 連按兩下：在頁內連發，兩下之間只隔一個 task。Playwright 的 click 要來回，機器滿載時兩下可能隔到 500ms 以上，
   前一筆早就回來了，就不是「前一筆還在路上」（2026-11-03 量到：第一筆失敗退回 1 才按第二下，送的是 2、畫面也是 2）。 */
const pressStepsFast = (page: Page, first: 'plus' | 'minus', second: 'plus' | 'minus') =>
  page.evaluate(
    async ({ sel, first, second }) => {
      const all = document.querySelectorAll<HTMLElement>(sel)
      const press = (k: 'plus' | 'minus') => (k === 'minus' ? all[0] : all[all.length - 1]).click()
      press(first)
      await new Promise((r) => setTimeout(r))
      press(second)
    },
    { sel: `${ROW} .qty-btn`, first, second },
  )

const slowWrites = (page: Page, ms: number) =>
  page.evaluate((delay) => {
    ;(window as unknown as { __writeDelayMs: number }).__writeDelayMs = delay
  }, ms)

test('連按：按 + 再按 − 時前一筆還沒回來，兩筆都要送，最後一筆是改回來的值', async ({ page }) => {
  await openApp(page)
  await expand(page)
  await openStepper(page.locator(ROW))
  await slowWrites(page, 400)
  await pressStepsFast(page, 'plus', 'minus')
  await expect.poll(async () => (await patches(page)).length, { message: '兩筆都要送出' }).toBe(2)
  expect((await patches(page)).at(-1)?.body, '最後一筆要是改回來的 1').toEqual({ qty: 1 })
  await page.waitForTimeout(1000) // 兩筆都落定
  await expect(page.locator(`${ROW} .qty-value`)).toHaveValue('1')
})

test('連按：前一筆失敗、後一筆成功，畫面停在成功的值', async ({ page }) => {
  await openApp(page)
  await expand(page)
  await openStepper(page.locator(ROW))
  await slowWrites(page, 300)
  await page.evaluate(() => {
    ;(window as unknown as { __failNext: { table: string; method: string } }).__failNext = { table: 'intake', method: 'PATCH' }
  })
  await pressStepsFast(page, 'plus', 'plus')
  await expect.poll(async () => (await patches(page)).length).toBe(2)
  await page.waitForTimeout(1000) // 兩筆都落定
  await expect(page.locator(`${ROW} .qty-value`), '第二筆成功，伺服器上是 1.2（步進器一下 0.1）').toHaveValue('1.2')
})

test('連按：兩筆都失敗，畫面回到原本的值，之後再按同一個值還是會送', async ({ page }) => {
  await openApp(page)
  await expand(page)
  await openStepper(page.locator(ROW))
  await slowWrites(page, 200)
  await page.evaluate(() => {
    ;(window as unknown as { __rejectWrite: Record<string, number> | null }).__rejectWrite = { intake: 500 }
  })
  await pressStepsFast(page, 'plus', 'plus')
  await expect.poll(async () => (await patches(page)).length).toBe(2)
  await page.waitForTimeout(800) // 兩筆都落定
  await expect(page.locator(`${ROW} .qty-value`), '兩筆都失敗要回到 1').toHaveValue('1')

  await page.evaluate(() => {
    ;(window as unknown as { __rejectWrite: Record<string, number> | null }).__rejectWrite = null
  })
  await page.locator(`${ROW} .qty-btn`).last().click()
  await expect.poll(async () => (await patches(page)).length, { message: '失敗後再按 + 要送得出去' }).toBe(3)
})

/* 寫入失敗的訊息：網路類換成白話，伺服器回的業務訊息維持原樣（讀取與刪除早就是這樣，
   存檔與就地編輯原本直接秀 'TypeError: Load failed'）。 */
const setDown = (page: Page, down: boolean) =>
  page.evaluate((d) => {
    ;(window as unknown as { __dataDown: boolean }).__dataDown = d
  }, down)

test('就地編輯斷網失敗：訊息是白話，不是 TypeError 原文', async ({ page }) => {
  await openApp(page)
  await expand(page)
  await setDown(page, true)
  await pickQty(page.locator(ROW), '2')
  const err = page.locator(`${ROW} .ed-error`)
  await expect(err).toBeVisible()
  await expect(err).toContainText('連不上網路')
  await expect(err).not.toContainText('TypeError')
  await expect(err).not.toContainText('Load failed')
})

test('就地編輯伺服器回業務訊息：維持原文', async ({ page }) => {
  await openApp(page)
  await expand(page)
  await page.evaluate(() => {
    ;(window as unknown as { __failNext: { table: string; method: string } }).__failNext = { table: 'intake', method: 'PATCH' }
  })
  await pickQty(page.locator(ROW), '2')
  await expect(page.locator(`${ROW} .ed-error`)).toContainText('模擬的寫入失敗')
})

test('記錄食物存檔斷網失敗：訊息是白話，不是 TypeError 原文', async ({ page }) => {
  await openApp(page)
  await page.click('button.cta')
  const sheet = page.locator('[data-screen="log-sheet"]')
  await expect(sheet).toBeVisible()
  // 釘午餐：雞胸餐盒在午餐常吃（v2.167 起框空著只列這一餐的常吃）
  await sheet.getByLabel('換餐別').selectOption('lunch')
  await addFood(sheet, '雞胸餐盒', '健康盒')
  await setDown(page, true)
  await commitBtn(sheet).click()
  const err = sheet.locator('.sheet-error')
  await expect(err).toBeVisible()
  await expect(err).toContainText('連不上網路')
  await expect(err).not.toContainText('TypeError')
  await expect(err).not.toContainText('Load failed')
})

test('記錄食物存檔伺服器回業務訊息：維持原文', async ({ page }) => {
  await openApp(page)
  await page.click('button.cta')
  const sheet = page.locator('[data-screen="log-sheet"]')
  // 釘午餐：雞胸餐盒在午餐常吃（v2.167 起框空著只列這一餐的常吃）
  await sheet.getByLabel('換餐別').selectOption('lunch')
  await addFood(sheet, '雞胸餐盒', '健康盒')
  await page.evaluate(() => {
    ;(window as unknown as { __failNext: { table: string; method: string } }).__failNext = { table: 'intake', method: 'POST' }
  })
  await commitBtn(sheet).click()
  await expect(sheet.locator('.sheet-error')).toContainText('模擬的寫入失敗')
})

test('記錄食物裡新增食物斷網失敗：訊息是白話', async ({ page }) => {
  await openApp(page)
  await page.click('button.cta')
  const sheet = page.locator('[data-screen="log-sheet"]')
  // v2.167：新增食物在食品庫頁最上面
  await sheet.locator('.log-tool', { hasText: '食品庫' }).click()
  await sheet.getByLabel('找食品庫').fill('測試用新食物')
  await sheet.getByRole('button', { name: '新增食物', exact: true }).click()
  await sheet.locator('#f-kcal').fill('200')
  await setDown(page, true)
  await sheet.locator('.confirm-wrap .pick-bar-btn').click()
  const err = sheet.locator('.sheet-error')
  await expect(err).toBeVisible()
  await expect(err).toContainText('連不上網路')
  await expect(err).not.toContainText('TypeError')
})

/* v2.194 F26／F28：垃圾桶整顆在卡裡（以前懸出卡外 12px、被裁掉還超出螢幕）。
   v2.197：編輯中的那一樣是托盤裡的一張卡，左右各內縮 8px（樣張 .ed），熱量只跟著內縮這 8px；
   「半飯 ⌄」「改餐別、營養 ⌄」整行就是 44px 高，不再靠 ::before 外補。 */
test('展開的卡只內縮 8px、垃圾桶整顆在卡裡點得到；份量微調與改餐別兩行命中區 ≥44', async ({ page }) => {
  const BENTO = { id: 41, name: '排骨便當（滷）', vendor: null, kcal: 858, protein: 33.8, fat: 25.8, carb: 119.5, category: '便當', category_manual: false, verified: false, aliases: [] }
  const fix = {
    ...FIX,
    foods: [...FIX.foods, BENTO],
    intake: [...FIX.intake, { id: 301, meal: 'dinner', qty: 1, kcal: 629.3, protein: 29.9, fat: 25.4, carb: 68.3, name: null, mods: ['rice:half'], food_id: 41, foods: { name: '排骨便當（滷）', vendor: null, category: '便當' } }, { id: 302, meal: 'dinner', qty: 1, kcal: 80, protein: 7, fat: 5, carb: 1, name: null, mods: [], foods: { name: '溫泉蛋', vendor: null } }],
  } as unknown as typeof FIX
  await openApp(page, {}, fix)
  await openMeal(page, 'dinner')
  const sel = '.item[data-row="301"]'
  const kcRightOf = () => page.locator(`${sel} .kc`).evaluate((e) => e.getBoundingClientRect().right)
  const collapsed = await kcRightOf()
  await openRow(page, 'dinner', 301)
  // 捲到中間：靠近底部列時 elementFromPoint 會點到底部列，量不到自己的命中區
  await settled(page.locator(`${sel} .item-editor`))
  await page.locator(`${sel} .item-editor`).evaluate((el) => el.scrollIntoView({ block: 'center' }))
  await settled(page.locator(`${sel} .item-row`))
  const geo = await page.evaluate((s) => {
    const row = document.querySelector(s)!
    const card = row.querySelector('.item-row')!.getBoundingClientRect()
    const del = row.querySelector('.ed-del') as HTMLElement
    const d = del.getBoundingClientRect()
    const kc = row.querySelector('.kc')!.getBoundingClientRect()
    const icon = del.querySelector('svg')!.getBoundingClientRect()
    /** 上下緣往內 1px 都點得到自己＝沒被裁掉、沒被鄰居蓋住 */
    const reach = (q: string) => {
      const e = row.querySelector(q) as HTMLElement
      const b = e.getBoundingClientRect()
      const x = b.left + Math.min(b.width / 2, 20)
      const on = (y: number) => e.contains(document.elementFromPoint(x, y))
      return { tall: b.height >= 44, top: on(b.top + 1), bottom: on(b.bottom - 1) }
    }
    return {
      vw: innerWidth,
      cardRight: card.right,
      delRight: d.right,
      delHitRightEdge: del.contains(document.elementFromPoint(d.right - 2, d.top + d.height / 2)),
      iconRight: Math.round(icon.right),
      kcRight: Math.round(kc.right),
      pmods: reach('.pmods-sum'),
      more: reach('.ed-more'),
    }
  }, sel)
  expect(Math.round(collapsed) - geo.kcRight, '熱量只跟著卡片內縮 8px').toBe(8)
  expect(geo.delRight, '垃圾桶不能超出卡（會被裁掉、還超出螢幕）').toBeLessThanOrEqual(geo.cardRight)
  expect(geo.cardRight, '卡不超出螢幕').toBeLessThanOrEqual(geo.vw)
  expect(geo.delHitRightEdge, '垃圾桶右緣點得到').toBe(true)
  expect(Math.abs(geo.iconRight - geo.kcRight), '圖示右緣跟熱量數字同線').toBeLessThanOrEqual(1)
  expect(geo.pmods).toEqual({ tall: true, top: true, bottom: true })
  expect(geo.more).toEqual({ tall: true, top: true, bottom: true })
})
