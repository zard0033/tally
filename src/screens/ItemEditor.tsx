import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useIsPresent } from 'motion/react'
import type { IntakeDetailPatch, IntakeRow } from '@/lib/api'
import { DeleteIcon } from '@/components/DeleteIcon'
import PortionMods from '@/components/PortionMods'
import QtyPicker from '@/components/QtyPicker'
import SegmentedControl from '@/components/SegmentedControl'
import { num } from '@/lib/formulas'
import { MEALS, type MealKey } from '@/lib/meals'
import { MACRO_MAX } from '@/lib/foodForm'
import { applyMods, hasUnknownMods, isPickBase, normalizeMods, picksOf, type Macros, type ModTarget } from '@/lib/portionMods'
import { normalizeQty, parseTypedQty } from '@/lib/quantity'

/* 就地編輯區的數字欄標籤。與新增食物表單同一組字（DESIGN.md「新增食物表單欄位」），
   單位帶在 label 上而不是欄位旁——欄位窄，額外的單位字會擠掉輸入空間。 */
type DetailKey = 'kcal' | 'protein' | 'fat' | 'carb'
const DETAIL_LABEL: Record<DetailKey, string> = {
  kcal: '熱量（卡）',
  protein: '蛋白質 g',
  fat: '脂肪 g',
  carb: '碳水 g',
}

/* 就地編輯區（v2.20，取代 v2.14 的長按 sheet；v2.197 換成白卡，跟上面的品名列連成一張）。
   由上到下：份數一排、份量微調一行（適用才出）、最下面「改餐別、營養 ⌄」與垃圾桶同一行。改了就存，沒有儲存鈕。 */
export default function ItemEditor({
  id,
  row,
  name,
  qty,
  openerRef,
  onQty,
  onMeal,
  onDetail,
  onDelete,
  err,
  modBase,
}: {
  id: string
  row: IntakeRow
  name: string
  qty: number
  openerRef: React.RefObject<HTMLButtonElement | null>
  onQty: (qty: number) => Promise<void>
  onMeal: (meal: MealKey) => Promise<void>
  onDetail: (patch: IntakeDetailPatch) => Promise<void>
  onDelete: () => void
  err: string | null
  /** 份量微調的基準（食品庫現在那一筆）；查不到（不指食物的紀錄、食物已刪）就不出微調。 */
  modBase?: { target: ModTarget; base: Macros } | null
}) {
  const [localQty, setLocalQty] = useState(qty)
  const [draft, setDraft] = useState(String(qty))
  /** 最後一次存成功的值：失敗時回到它。 */
  const savedQty = useRef(qty)
  /** 最後送出的值，是比較「有沒有變」的基準。不能用 savedQty：前一筆還在路上時按 + 再按 −，會被當成沒變而不送，
   *  資料庫停在 + 的結果；也不能用 localQty：打字途中它已經跟著改了。 */
  const sentQty = useRef(qty)
  const inFlight = useRef(0)
  const anyFailed = useRef(false)
  /* 餐別也走樂觀：按下當場就渲染成選中，不等往返。原本 aria-current 綁 row.meal（伺服器
     真值）＋ disabled 只改 cursor，於是慢網路下按「晚餐」畫面上一個 pixel 都不會變，
     使用者會重按（hallmark 與 impeccable 兩個獨立 reviewer 撞在同一條）。 */
  const [localMeal, setLocalMeal] = useState<MealKey>(row.meal)
  const [busy, setBusy] = useState(false)
  const [said, setSaid] = useState('')

  /* 開始收合就設 inert：收到 0 高之後還會留在 DOM 一下（等餐別白塊的 spring 停），那段時間 Tab 會走進看不見的鈕。
     設上去之前先把焦點還給品名列。**但只在焦點還在編輯區裡時才搶**，而且 preventScroll——
     這裡會在每一條收合路徑上跑（點別列、開始拖曳、Escape），無條件
     focus() 會順帶把視窗捲回剛離開的那一列：往下捲到第 5 列點它 → 第 1 列的編輯區收起
     → 捲動跳回第 1 列 → 第 5 列的 onAnimationComplete 再捲一次，一次點擊兩段互打的捲動
     （impeccable 抓到）。改餐別那條路徑由 handleChangeMeal 自己把焦點送到新位置，
     這裡不插手。 */
  const rootRef = useRef<HTMLFormElement>(null)
  const present = useIsPresent()
  useLayoutEffect(() => {
    const el = rootRef.current!
    if (!present && el.contains(document.activeElement)) openerRef.current?.focus({ preventScroll: true })
    el.inert = !present
  }, [present, openerRef])

  /* ponytail: 每按一次 +／− 就直接送一次 PATCH，不做 debounce。連按會送出多個請求，
     但每個都是「完整覆寫 qty」而不是增量，同一條連線下到達順序即發送順序，最後一次
     獲勝。升級路徑：真的遇到畫面與 DB 對不上，再加 300ms debounce ＋ 收合時 flush——
     那需要多一組 timer 生命週期，而這個元件已經在 timer 清理上翻船過兩次（長按計時器
     沒隨 unmount 清、sheet 關閉計時器），先不引入第三組。 */
  async function commitQty(next: number) {
    setLocalQty(next)
    setDraft(String(next))
    if (next === sentQty.current) return // 只送有變的，同營養欄
    sentQty.current = next
    inFlight.current += 1
    try {
      await onQty(next)
      savedQty.current = next
      setSaid(`份量已改為 ${next}`)
    } catch {
      anyFailed.current = true
      // 訊息由 Today 層的 editErr 供應（它活得比這個元件久），這裡只負責回滾自己的值
    }
    inFlight.current -= 1
    // 全部回來才回滾：前一筆失敗、後一筆成功時畫面本來就對，提早回滾會停在舊值
    if (inFlight.current === 0 && anyFailed.current) {
      anyFailed.current = false
      sentQty.current = savedQty.current
      setLocalQty(savedQty.current)
      setDraft(String(savedQty.current))
    }
  }

  // 打字途中不正規化，理由與 LogSheet 的 handleQtyInput 相同：中間態被改掉游標會跳走
  function handleInput(raw: string) {
    setDraft(raw)
    const n = parseTypedQty(raw)
    if (n !== null) setLocalQty(n)
  }

  /* 空白、0、打錯字：不送、還原，同營養欄（normalizeQty 會把它們當成 1 份存進去）。
     回到最後送出的值：先打 3 再清空時 localQty 已經是 3，那個 3 沒送過。 */
  function handleBlur(raw: string) {
    if (parseTypedQty(raw) !== null) return void commitQty(normalizeQty(raw))
    setLocalQty(sentQty.current)
    setDraft(String(sentQty.current))
    setSaid('份量要填大於 0 的數字，已還原')
  }

  /* 四個營養數字：**改的是這一筆，不是食品庫**（去皮、少醬、店家給多了）。
     每欄 blur 時各自 commit 一次、只送有變的那一欄，份量欄的 onBlur 也是同一套（與 sentQty 比對，沒變不送）——
     不做「儲存」按鈕，編輯區沒有送出的概念，每個動作都是即時的。
     品名不能改（地基重做段 1，v2.179）：一樣東西一個名字，叫法由記一筆背景學；舊紀錄的品名照樣顯示。 */
  const [detail, setDetail] = useState({
    kcal: String(num(row.kcal)),
    protein: String(num(row.protein)),
    fat: String(num(row.fat)),
    carb: String(num(row.carb)),
  })

  /* 本地驗證失敗（空白、負數、打錯字）**不走「存不進去」那條錯誤訊息**——那句是 PATCH
     失敗專用的，借來說「你打錯了」會讓兩種完全不同的狀況長得一樣。改成當場還原該欄並
     用既有的 sr-only 播報說明，視覺上使用者也看得到值跳回去了。 */
  async function commitMacro(key: DetailKey, raw: string) {
    const prev = num(row[key])
    const trimmed = raw.trim()
    const n = Number(trimmed)
    /* 空字串要自己擋：`Number('')` 是 0 而不是 NaN，少了這半清空欄位會被當成
       「我今天吃的這份脂肪是 0」靜靜存進去，而且畫面上那格還是留白的（e2e 抓到）。
       想歸零的人打得出 0，清空從來不是那個意思。 */
    /* 上界對齊 DB 的 numeric(6,2)（kcal 是 (7,2)，取嚴的那個當統一門檻）。少了它，手滑
       多打一個 0 會讓 Postgres 回 numeric field overflow，使用者看到的是一句資料庫原文
       ——同一種「你打錯了」，卻走了跟負數完全不同的呈現路徑（review 抓到）。 */
    if (!trimmed || !Number.isFinite(n) || n < 0 || n > MACRO_MAX) {
      setDetail((d) => ({ ...d, [key]: String(prev) }))
      setSaid(`${DETAIL_LABEL[key]} 要填 0 到 ${MACRO_MAX} 之間的數字，已還原`)
      return
    }
    /* 先捨到兩位小數再送，因為 DB 那四欄都是 numeric(_,2)：直接送 123.456 的話 Postgres
       存成 123.46，而本地 rows 與 cacheRef 留著 123.456，兩邊要等下一次真的 fetch 才對齊。
       捨在這裡＝畫面、本地狀態、DB 三層看到的是同一個數字。 */
    const rounded = Math.round(n * 100) / 100
    /* 值沒變也要把草稿正規化：打 `420.00` 或 `420.` 與現值數學相等，早退的話那串
       非正規化的字面會一直留在欄位上（review 抓到）。 */
    if (rounded === prev) {
      setDetail((d) => ({ ...d, [key]: String(prev) }))
      return
    }
    try {
      await onDetail({ [key]: rounded })
      setDetail((d) => ({ ...d, [key]: String(rounded) }))
      // 沒有料時手改的數字：之後挑了料又全拿掉要回到手改的這個
      if (!picksOf(localMods, modBase?.target).length) setUnpickedMacros((u) => (u ? { ...u, [key]: rounded } : u))
      setSaid(`${DETAIL_LABEL[key]} 已改為 ${rounded}`)
    } catch {
      setDetail((d) => ({ ...d, [key]: String(prev) }))
    }
  }

  const macroField = (key: DetailKey) => (
    <div className="field-float">
      <input
        id={`${id}-${key}`}
        type="text"
        inputMode="decimal"
        placeholder=" "
        value={detail[key]}
        onChange={(e) => setDetail((d) => ({ ...d, [key]: e.target.value }))}
        onBlur={(e) => void commitMacro(key, e.target.value)}
      />
      <label htmlFor={`${id}-${key}`}>{DETAIL_LABEL[key]}</label>
    </div>
  )

  /* 份量微調（spec「份量微調」）：改了就用食品庫現在的數字重算，微調與四個營養值一次送（同一個動作，分開送會有一半存進去的中間態）。 */
  const [localMods, setLocalMods] = useState<string[]>(row.mods)
  const [modsOpen, setModsOpen] = useState(false)
  /* 送出中鎖住微調（v2.156 review）：連按兩下時第一筆失敗、第二筆成功，回滾會把畫面退回比資料庫還舊的狀態 */
  const [modsBusy, setModsBusy] = useState(false)
  /** 沒有料時這一筆的數字（沒挑料的舊滷味 384、或手改過的）：挑料的底挑了料又全拿掉時回到它（照重算會寫成 0 卡）。
   *  點開時就有料的是 null：沒有「沒料時的數字」可回，最後一份料拿不掉（PickGrid keepOne），不要了就刪掉這筆（review）。 */
  const [unpickedMacros, setUnpickedMacros] = useState<Macros | null>(() =>
    picksOf(row.mods, modBase?.target).length ? null : { kcal: num(row.kcal), protein: num(row.protein), fat: num(row.fat), carb: num(row.carb) },
  )
  async function commitMods(next: string[]) {
    if (!modBase || modsBusy) return
    const prev = localMods
    const m = normalizeMods(next, modBase.target)
    const unpicked = isPickBase(modBase.target, modBase.base.kcal) && picksOf(m, modBase.target).length === 0
    if (unpicked && !unpickedMacros) return
    const v = unpicked && unpickedMacros ? unpickedMacros : applyMods(modBase.base, m, modBase.target).result
    setLocalMods(m)
    setModsBusy(true)
    try {
      await onDetail({ mods: m, kcal: v.kcal, protein: v.protein, fat: v.fat, carb: v.carb })
      setDetail((d) => ({ ...d, kcal: String(v.kcal), protein: String(v.protein), fat: String(v.fat), carb: String(v.carb) }))
      setSaid(`已改為 ${Math.round(v.kcal)} 卡`)
    } catch {
      setLocalMods(prev)
    } finally {
      setModsBusy(false)
    }
  }

  /* 點開只露常用的（v2.162，spec「記店家改版」D）：份量、份量微調那一行、刪除；餐別、營養收成一行，點了才在原地展開。
     每次點開都收著（這個元件跟著點開掛載，初始值就是收著）。店家沒有入口：店家跟著記一筆勾的那一列，要換就刪掉重勾。 */
  const [moreOpen, setMoreOpen] = useState(false)
  const moreId = `${id}-more`
  /* 展開的欄位可能落在底列下面（矮螢幕）：捲到看得見，本來就看得到就不動 */
  const moreRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!moreOpen) return
    const quick = matchMedia('(prefers-reduced-motion: reduce)').matches
    moreRef.current?.scrollIntoView({ block: 'nearest', behavior: quick ? 'auto' : 'smooth' })
  }, [moreOpen])

  async function pickMeal(key: MealKey) {
    if (key === localMeal || busy) return
    const prev = localMeal
    setLocalMeal(key)
    setBusy(true)
    try {
      await onMeal(key)
      // 成功後這個元件會被收合卸載，setState 不會有機會跑到；失敗才走下面
    } catch {
      setLocalMeal(prev)
      setBusy(false)
    }
  }

  return (
    /* `<form>` 而不是 `<div>`：給 iOS 的鍵盤上下箭頭一個明確的欄位分組（理由與
       FoodFormFields 那份相同）。`onSubmit` preventDefault——這個編輯區沒有送出的概念，
       每一欄 blur 時各自 commit。裡面所有 button 都已經標了 `type="button"`，不會誤觸 submit。
       **`role="group"` 是刻意留著的**：有 accessible name 的 `<form>` 會成為 form landmark，
       而這裡的 `<form>` 純粹是給 iOS 用的技術手段，不是一份要填要送的表單——讓它進 landmark
       列表只會在導覽時多一個沒有意義的入口。另外兩處（FoodFormFields、體重 sheet）的 form
       都沒有 `aria-label`，本來就不會變 landmark，三處語意一致（review 提出）。 */
    <form
      className="item-editor"
      id={id}
      ref={rootRef}
      role="group"
      aria-label={`編輯 ${name}`}
      onSubmit={(e) => e.preventDefault()}
    >
      <div className="ed-line">
        <QtyPicker
          qty={localQty}
          draft={draft}
          // 份或顆看食品庫的品名（同記一筆）：紀錄自己的叫法（「鍋貼」）沒有（顆）
          food={modBase?.target.name ?? name}
          onSet={(n) => void commitQty(n)}
          onInput={handleInput}
          onBlur={handleBlur}
        />
      </div>
      {/* 帶著解不出來的自訂選項（段 3a）：微調收起——用食品庫現值重算會把那個選項的數字丟掉；改份數照這筆自己的單份值 */}
      {modBase && !hasUnknownMods(row.mods, modBase.target) && (
        <PortionMods
          target={modBase.target}
          base={modBase.base}
          mods={localMods}
          open={modsOpen}
          onToggleOpen={() => setModsOpen((o) => !o)}
          onChange={(m) => void commitMods(m)}
          note="用食品庫現在的數字重算"
          disabled={modsBusy}
          keepOnePick={isPickBase(modBase.target, modBase.base.kcal) && !unpickedMacros}
        />
      )}
      <div className="ed-last">
        <button
          className="ed-more"
          type="button"
          aria-expanded={moreOpen}
          aria-controls={moreId}
          onClick={() => setMoreOpen((o) => !o)}
        >
          <span className="ed-more-lb">改餐別、營養</span>
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M6 9l6 6 6-6" />
          </svg>
        </button>
        <button className="ed-del" type="button" aria-label={`刪除 ${name} 這一筆`} onClick={onDelete}>
          <DeleteIcon />
        </button>
      </div>
      {moreOpen && (
        <div className="ed-more-body" id={moreId} ref={moreRef}>
          <div className="ed-line">
            {/* 餐別是互斥的四選一，用分段控制器而不是記一筆 sheet 那排可捲動的 pill chip。
                **選中態用 aria-pressed，不用 aria-current**：後者的規範語意是「目前所在的
                頁面／步驟／位置」，用在一個按下去會改變資料值的控制項上是誤用（a11y 稽核
                抓到；LogSheet 那排 chip 已比照改好）。
                沒有升級成 radiogroup 是刻意的取捨：APG 的 radiogroup 契約要 roving tabindex
                ＋方向鍵導航，半套實作會讓螢幕閱讀器期待方向鍵可用卻沒有，比不做更糟。
                另配字重 600 當非顏色訊號——選中的白塊對軌道只有 1.18:1（v2.68 改版後；原為 --accent-soft 對 --card 1.22:1）。
                **不用原生 disabled 擋重入**：那會讓正被按下、正持有焦點的那顆瞬間失焦，
                失敗時焦點就掉到 body 再也回不來（a11y 稽核抓到）；改用 busy 邏輯守衛。 */}
            <SegmentedControl label="餐別" items={MEALS} value={localMeal} onPick={(k) => void pickMeal(k)} />
          </div>
          {/* 營養值。欄位版型照新增食物表單（DESIGN.md「新增食物表單欄位」）：熱量整行、三大營養素三欄並排——
              同一組數字在兩個地方長得一樣，使用者不必重學。品名、店家不在這裡：品名不能改（v2.179），
              店家跟著記一筆勾的那一列（spec「記店家改版」），有店家的食物店家是食品庫的屬性。 */}
          <div className="ed-line ed-detail">
            {macroField('kcal')}
            <div className="field-row">
              {macroField('protein')}
              {macroField('fat')}
              {macroField('carb')}
            </div>
          </div>
        </div>
      )}
      {err && (
        <p className="sheet-error ed-error" role="alert">
          存不進去：{err}
        </p>
      )}
      {/* 改份量／改餐別成功後畫面只有數字變動，螢幕閱讀器聽不到任何確認（WCAG 4.1.3）。
          改餐別的播報由 handleChangeMeal 把焦點送到新位置代勞（VoiceOver 會唸出整列），
          這裡負責份量。 */}
      <span className="sr-only" role="status" aria-live="polite">
        {said}
      </span>
    </form>
  )
}
