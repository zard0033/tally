/* 記一筆的「吃什麼」頁（spec「決定吃什麼」，使用者 2026-12-09 核可；樣張 `_design-sample/decide-meal.html` 方向 C）。v2.187 起取代幫我想。
   第一頁「想吃哪一類」格子，第二頁那一類吃過的整餐、依店家分組；點一列＝整組放進這一餐、回到記一筆（還沒寫入，按「加入」才寫）。
   格子、分組、排序全在 lib/decideMeal.ts，這裡只接線。在哪一頁由 LogSheet 記著：記一筆那邊按「換一個」回來時停在同一頁。 */
import { useEffect, useRef, useState, type ReactNode } from 'react'
import CategoryIcon from '@/components/CategoryIcon'
import CategoryPick from '@/components/CategoryPick'
import { SheetGrabZone } from '@/components/SpringSheet'
import { FALLBACK_CATEGORY, MEAL_TYPE_CATEGORIES, categoryOf, type FoodCategory } from '@/lib/categories'
import { comboKind, kindTiles, leadFood, shopGroups, type DecideRow, type ShopGroup } from '@/lib/decideMeal'
import { errMsg, friendlyError } from '@/lib/errors'
import { comboLabel, type Combo } from '@/lib/helpPick'
import { pickUnpriced } from '@/lib/logMeal'
import { MEALS, mealLabel, type MealKey } from '@/lib/meals'

/** q＝搜尋框裡的字；find＝拿來找的字（注音組字中不跟著變）。 */
export type DecidePage = { step: 'kinds'; q?: string; find?: string } | { step: 'list'; kind: FoodCategory | null }

/** 一類吃過、卻一組都推不出來的原因：格子上的小字，點進去空狀態的標題與一句說明。 */
export interface OffWhy {
  tile: string
  title: string
  desc: string
}

interface Props {
  /** sheet 的關閉鈕（跟記一筆同一顆）。 */
  close: ReactNode
  meal: MealKey
  /** 頂端膠囊放哪幾餐（還沒記的，加上現在這一餐）。 */
  meals: readonly MealKey[]
  onMeal: (m: MealKey) => void
  /** 今天還能吃的（同 bestNeed.room），可以是負的。 */
  room: number
  /** 今天蛋白質還差的（第一頁那一行）。 */
  proteinLeft: number
  /** 這一組要補的蛋白質（bestNeed.protein，第二頁那一行與排序）。 */
  proteinNeed: number
  /** 這一餐吃過的整餐（避開店之前）：第一頁畫哪幾格。 */
  past: readonly Combo[]
  /** 真正能推的（helpCandidates.combos）。 */
  usable: readonly Combo[]
  viewDate: string
  /** 紀錄還在讀、讀不到時整頁只有這一句；讀好了是 null。 */
  loadText: string | null
  page: DecidePage
  onPage: (p: DecidePage) => void
  /** 搜尋框有字時的結果（searchCombos）；框空著是 null。 */
  results: { eaten: readonly Combo[]; rest: readonly Combo[] } | null
  /** 一類吃過、卻一組都推不出來的原因；推得出來或那一類根本沒吃過是 null。 */
  offWhy: (kind: FoodCategory) => OffWhy | null
  onPick: (c: Combo) => void
  /** 空狀態「記一筆」：回記一筆主畫面。 */
  onLog: () => void
  /** 從記一筆「換一個」進來的：第一頁左上「‹ 記一筆」，不換了回去（換一個拿掉的放回去）。其他時候 null。 */
  onBack: (() => void) | null
  onSetCategory: (id: number, category: FoodCategory) => Promise<void>
}

const PLUS = (
  <span className="fr-add" aria-hidden="true">
    <svg viewBox="0 0 24 24">
      <path d="M12 7v10M7 12h10" />
    </svg>
  </span>
)

export default function DecideMeal(props: Props) {
  const { close, meal, meals, onMeal, room, proteinLeft, proteinNeed, past, usable, viewDate, loadText, page, onPage, results, offWhy, onPick, onLog, onBack, onSetCategory } = props
  const ml = mealLabel(meal)
  const composingRef = useRef(false)
  const searchRef = useRef<HTMLInputElement | null>(null)
  /** 「其他」那一格改類型：存檔中先畫成選的那個；失敗那一列底下一行字。 */
  const [catBusy, setCatBusy] = useState<{ id: number; category: FoodCategory } | null>(null)
  const [catErr, setCatErr] = useState<{ id: number; msg: string } | null>(null)
  /** 剛改好類型的那一樣（food id）：那一列離開「其他」、下拉跟著卸載之後，焦點接到下一列的下拉或空狀態的鈕。 */
  const refocusRef = useRef<number | null>(null)
  useEffect(() => {
    const id = refocusRef.current
    if (id === null) return
    const sheet = document.querySelector('[data-screen="log-sheet"]')
    // 那一列還在（食品庫的新類型還沒畫進來）：等下一輪
    if (!sheet || sheet.querySelector(`.dm-item[data-food="${id}"]`)) return
    refocusRef.current = null
    // 焦點掉了才接：落在 body，或被 Base UI 收回 sheet 本身
    const a = document.activeElement
    if (a !== document.body && a !== sheet) return
    sheet.querySelector<HTMLElement>('.dm-item select, .dm-empty .dm-btn')?.focus()
  })

  async function setCategory(id: number, category: FoodCategory) {
    setCatBusy({ id, category })
    setCatErr(null)
    try {
      await onSetCategory(id, category)
      refocusRef.current = id
    } catch (e) {
      setCatErr({ id, msg: friendlyError(errMsg(e)) })
    } finally {
      setCatBusy((cur) => (cur?.id === id ? null : cur))
    }
  }

  const roomText =
    room > 0 ? (
      <>
        還能吃 <b className="num">{room}</b> 卡
      </>
    ) : (
      <>今天已經吃到目標了</>
    )

  const emptyBox = (title: string, desc: string, act: ReactNode) => (
    <div className="dm-empty" role="status">
      <h4>{title}</h4>
      <p>{desc}</p>
      <div className="dm-empty-act">{act}</div>
    </div>
  )
  const logBtn = (
    <button className="dm-btn solid" type="button" onClick={onLog}>
      記一筆
    </button>
  )
  const kindsBtn = (
    <button className="dm-btn solid" type="button" onClick={() => onPage({ step: 'kinds' })}>
      看其他類
    </button>
  )

  const kind = page.step === 'list' ? page.kind : null
  const groups = loadText ? [] : shopGroups(usable, kind, room, proteinNeed, viewDate)
  const other = kind === FALLBACK_CATEGORY
  const row = (x: DecideRow) => {
    const c = x.combo
    const label = comboLabel(c)
    const kc = Math.round(c.kcal)
    const p = Math.round(c.protein)
    const lead = leadFood(c)
    const cat = catBusy?.id === lead.id ? catBusy.category : categoryOf(lead.category)
    // 食品庫裡沒吃過的挑料的底（0 卡的滷味）：沒有數字可寫，熱量那格寫「挑料」、不寫剩幾卡與蛋白
    const pick = c.rows.some(pickUnpriced)
    return (
      <li key={c.key} className={other ? 'dm-item' : undefined} data-food={other ? lead.id : undefined}>
        {/* 「其他」那一格：每列的類型圖示可以改（同食品庫那支），改的是代表那一樣；改完那組離開「其他」 */}
        {other && <CategoryPick category={cat} name={lead.name} disabled={catBusy?.id === lead.id} onPick={(v) => void setCategory(lead.id, v)} />}
        <button
          className="dm-row"
          type="button"
          aria-label={pick ? `${label}，挑料，選這個` : `${label}，${kc} 卡，${x.over > 0 ? `超 ${x.over} 卡` : `吃完剩 ${x.rem} 卡`}，蛋白質 ${p} 克，選這個`}
          onClick={() => onPick(c)}
        >
          <span className="dm-tx">
            <span className="dm-nm">{label}</span>
            {/* 搜尋到沒吃過的（count 0）不寫：分段標題已經說了 */}
            {c.count > 0 && (
              <span className="dm-vd">
                吃過 {c.count} 次 · {x.daysAgo} 天前
              </span>
            )}
            {!pick && (
              <span className="dm-ln">
                {x.short === 0 ? <span className="ok">蛋白 {p} g 夠</span> : <span>蛋白 {p} g，差 {x.short} g</span>}
                {x.over > 0 ? (
                  <span className="ov">超 {x.over} 卡</span>
                ) : (
                  <span>
                    吃完剩 <b>{x.rem}</b> 卡
                  </span>
                )}
              </span>
            )}
          </span>
          <span className="dm-kc">{pick ? '挑料' : <><b>{kc}</b>卡</>}</span>
          {PLUS}
        </button>
        {catErr?.id === lead.id && (
          <p className="lib-cat-err sheet-error" role="alert">
            類型沒有存到：{catErr.msg}
          </p>
        )}
      </li>
    )
  }

  const shopBlock = (g: ShopGroup, withKind: boolean) => {
    const name = g.shop ?? '沒寫店家'
    const first = comboKind(g.rows[0].combo)
    return (
      <section className="dm-shop" aria-label={name} key={name}>
        <div className="dm-shop-h">
          <CategoryIcon category={first} size={24} decorative />
          <b>{name}</b>
          <small>
            {withKind ? `${first} · ` : ''}
            {g.rows.length} 種
          </small>
        </div>
        <ul className="dm-list">{g.rows.map(row)}</ul>
      </section>
    )
  }
  const found = (cs: readonly Combo[]) => shopGroups(cs, null, room, proteinNeed, viewDate).map((g) => shopBlock(g, true))

  if (page.step === 'kinds') {
    const q = page.q ?? ''
    const setQ = (v: string) => onPage({ step: 'kinds', q: v, find: composingRef.current ? page.find : v })
    const tiles = loadText ? [] : kindTiles(past, usable, viewDate)
    const seen = new Set(tiles.map((t) => t.kind))
    const rest = MEAL_TYPE_CATEGORIES.filter((k) => !seen.has(k))
    return (
      <>
        <SheetGrabZone className="dm-head">
          {onBack ? (
            <button className="back-btn" type="button" onClick={onBack}>
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d="M15 6l-6 6 6 6" />
              </svg>
              記一筆
            </button>
          ) : (
            <span className="sheet-title">吃什麼</span>
          )}
          {/* 選中態用 aria-pressed（同記一筆的餐別膠囊） */}
          <div className="dm-meals" role="group" aria-label="這餐">
            {meals.map((m) => (
              <button key={m} className="chip" type="button" aria-pressed={meal === m} onClick={() => onMeal(m)}>
                {MEALS.find((x) => x.key === m)?.label}
              </button>
            ))}
          </div>
          {close}
        </SheetGrabZone>
        {!loadText && (
          <div className="search-wrap dm-search">
            <div className="search-box">
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <circle cx="11" cy="11" r="6" />
                <path d="M20 20l-4-4" />
              </svg>
              <input
                ref={searchRef}
                type="text"
                placeholder="找吃過的：打店名或品名"
                aria-label="找想吃的"
                enterKeyHint="search"
                value={q}
                onChange={(e) => setQ(e.target.value)}
                onCompositionStart={() => (composingRef.current = true)}
                onCompositionEnd={(e) => {
                  composingRef.current = false
                  setQ(e.currentTarget.value)
                }}
                // 組字中被換頁拆掉可能收不到 compositionend：離開框就歸零，不然之後打字永遠不找
                onBlur={() => (composingRef.current = false)}
              />
              {q && (
                <button className="search-clear" type="button" aria-label="清掉搜尋的字" onClick={() => {
                  composingRef.current = false
                  onPage({ step: 'kinds' })
                  searchRef.current?.focus({ preventScroll: true })
                }}>
                  <svg viewBox="0 0 24 24" aria-hidden="true">
                    <path d="M7 7l10 10M17 7L7 17" />
                  </svg>
                </button>
              )}
            </div>
          </div>
        )}
        <p className="dm-line">
          {roomText} · 蛋白質差 <b className="num">{Math.max(0, proteinLeft)}</b> g
        </p>
        <div className="food-scroll" key="decide-kinds">
          {loadText ? (
            <p className="find-empty">{loadText}</p>
          ) : results ? (
            results.eaten.length + results.rest.length === 0 ? (
              <p className="find-empty">沒有「{page.find?.trim()}」</p>
            ) : (
              <>
                {found(results.eaten)}
                {results.rest.length > 0 && (
                  <section aria-label="食品庫裡其他的">
                    <h3 className="sect-lb">食品庫裡其他的</h3>
                    {found(results.rest)}
                  </section>
                )}
              </>
            )
          ) : tiles.length === 0 ? (
            emptyBox(`${ml}還沒有吃過的整餐`, '先去記幾餐，之後這裡就有得挑。', logBtn)
          ) : (
            <>
              <h3 className="sect-lb">想吃哪一類？</h3>
              <div className="dm-grid">
                {tiles.map((t) => {
                  const sub = t.n > 0 ? `${t.n} 種 · ${t.daysAgo} 天前` : (offWhy(t.kind)?.tile ?? '沒有能推的')
                  return (
                    <button
                      key={t.kind}
                      className={`dm-tile${t.n > 0 ? '' : ' is-off'}`}
                      type="button"
                      aria-label={`${t.kind}，${sub}`}
                      onClick={() => onPage({ step: 'list', kind: t.kind })}
                    >
                      <CategoryIcon category={t.kind} size={32} decorative />
                      <b>{t.kind}</b>
                      <small>{sub}</small>
                    </button>
                  )
                })}
              </div>
              {rest.length > 0 && (
                <p className="dm-rest">
                  {rest.join('、')}：近 60 天{ml}沒吃過，先收起來。
                </p>
              )}
            </>
          )}
        </div>
        {!loadText && !results && usable.length > 0 && (
          <div className="dm-foot">
            <button className="pick-bar-btn" type="button" onClick={() => onPage({ step: 'list', kind: null })}>
              不挑，看全部 {usable.length} 個
            </button>
          </div>
        )}
      </>
    )
  }

  let body: ReactNode
  if (loadText) body = <p className="find-empty">{loadText}</p>
  else if (groups.length > 0) body = groups.map((g) => shopBlock(g, kind === null))
  else if (kind === null) body = emptyBox(`${ml}還沒有吃過的整餐`, '先去記幾餐，之後這裡就有得挑。', logBtn)
  else {
    const why = offWhy(kind)
    body = why
      ? emptyBox(why.title, why.desc, kindsBtn)
      : other
        ? emptyBox('「其他」裡沒有了', '每一組都有類型了。', kindsBtn)
        : emptyBox(`${kind}沒有${ml}的紀錄`, `近 60 天${ml}沒吃過這類。`, kindsBtn)
  }

  return (
    <>
      <SheetGrabZone className="libp-head">
        <button className="back-btn" type="button" onClick={() => onPage({ step: 'kinds' })}>
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M15 6l-6 6 6 6" />
          </svg>
          換一類
        </button>
        <span className="sheet-title">{kind ?? '全部'}</span>
        {close}
      </SheetGrabZone>
      <p className="dm-line">
        {ml} · {roomText} · 蛋白質要 <b className="num">{Math.max(0, Math.round(proteinNeed))}</b> g
      </p>
      <div className="food-scroll" key="decide-list">
        {body}
      </div>
    </>
  )
}
