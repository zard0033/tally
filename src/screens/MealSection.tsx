/* 記一筆的「這餐加了」（v2.195，樣張 `_design-sample/ui-directions-bc.html` B②③）：加進這一餐的每一樣是一張小貼紙——
   品名＋店家灰字一行、熱量靠右；下面一排已選的短碼「中杯 · 微糖 · 1 份 ›」。整張貼紙是一顆鈕，點了打開那一樣的選項小 sheet（OptionSheet，由 LogSheet 畫）。
   現在這一樣（剛點的、剛改的）是杯貼：頂邊色帶粗一點、多一行蛋白質。AI 的列多一行「AI 估 300–400」；只記熱量的寫「只記熱量」。
   還在估的同一種貼紙、色帶畫成虛線、寫在等什麼；估不出來寫原因＋重試、拿掉。動效只動 transform／opacity，減少動態時浮現改淡入（CSS）。 */
import { useEffect, useState } from 'react'
import type { Food } from '@/lib/api'
import { asAiGave, draftName, isManualDraft, modTargetOf } from '@/lib/estimate'
import { foodLabel } from '@/lib/foodMatch'
import { kcalText } from '@/lib/formulas'
import { adoptMods, itemTotals, needsPick, perServing, type DraftItem, type EstItem, type LibItem, type MealItem } from '@/lib/logMeal'
import type { MealKey } from '@/lib/meals'
import { hasMods, hasUnknownMods, summaryOf, type ModTarget } from '@/lib/portionMods'
import { qtyChoices } from '@/lib/quantity'

interface Props {
  meal: MealKey
  items: MealItem[]
  foodOf: (id: number) => Food | undefined
  /** 現在這一樣（杯貼）。 */
  curId: string | null
  /** 選項小 sheet 開著的那一樣。 */
  optsId: string | null
  /** 剛估好回來的列：播浮現。 */
  fresh: ReadonlySet<string>
  /** 寫入中：什麼都不能改。 */
  locked: boolean
  onOpen: (id: string) => void
  onRemove: (id: string) => void
  onRetry: (id: string) => void
  /** AI 的列「食品庫有『X』N 卡　改用」。 */
  onAdopt: (id: string, foodId: number) => void
}

/** 等的時候換三次說法。秒數界線是設計決定（實測 p50 約 7 秒），只是讓人知道還在跑；秒數本身不寫（v2.195）。 */
function waitText(sec: number): string {
  return sec < 2 ? '在看你吃了什麼…' : sec < 4 ? '估份量中…' : '算熱量中…'
}

/** 估不出來的原因：連不上網路，或 AI 沒回應／回得不對（逾時、格式不對都收在 api 那一層，分不出來）。 */
function failText(): string {
  return typeof navigator !== 'undefined' && navigator.onLine === false ? '沒有網路，估不出來' : 'AI 沒回應，估不出來'
}

/** 貼紙上那一排短碼：選了什麼（沒調過也寫現在的樣子：大杯・無糖）＋份數。不出微調的只剩份數。 */
function codesOf(target: ModTarget, mods: readonly string[], showMods: boolean, qty: number): string[] {
  // 加的料去掉前面的「＋」：貼紙上的字只寫選了什麼，＋留給「加一個」的鈕
  const parts = showMods && hasMods(target) ? summaryOf(mods, target).split('・').map((c) => c.replace(/^＋/, '')) : []
  return [...parts, `${qty} ${qtyChoices(target.name).unit}`]
}

function EstRow({ item, locked, onRetry, onRemove }: { item: EstItem; locked: boolean; onRetry: () => void; onRemove: () => void }) {
  const busy = item.status === 'busy'
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!busy) return
    setNow(Date.now())
    const id = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(id)
  }, [busy])
  const sec = item.startedAt ? Math.max(0, Math.floor((now - item.startedAt) / 1000)) : 0
  return (
    <li className={busy ? 'meal-row est busy' : 'meal-row est'} data-key={item.id} tabIndex={-1} aria-busy={busy}>
      {/* 跟其他貼紙同一種長相（白底、4px、茶綠色帶）；還在估＝色帶畫成虛線＋一行「在看你吃了什麼…」 */}
      <div className="mr-est">
        <span className="mr-tx">
          <span className="mr-nm">
            {item.text}
            {item.store && <span className="mr-vd">{item.store}</span>}
          </span>
          {busy ? (
            <span className="mr-sub" aria-hidden="true">{waitText(sec)}</span>
          ) : (
            <span className="mr-sub mr-err" role="alert">{failText()}</span>
          )}
        </span>
        {!busy && (
          <span className="mr-est-acts">
            <button className="row-pill" type="button" aria-label={`重試估${item.text}`} disabled={locked} onClick={onRetry}>重試</button>
            <button className="row-pill" type="button" aria-label={`拿掉${item.text}`} disabled={locked} onClick={onRemove}>拿掉</button>
          </span>
        )}
      </div>
    </li>
  )
}

export default function MealSection(p: Props) {
  const lastId = p.items.length ? p.items[p.items.length - 1].id : null
  const cur = p.curId !== null && p.items.some((i) => i.id === p.curId) ? p.curId : lastId

  function sticker(item: LibItem | DraftItem, o: { name: string; vendor: string | null; target: ModTarget; mods: readonly string[]; showMods: boolean; note: string | null; pick: boolean }) {
    const t = itemTotals(item, p.foodOf)
    const kcal = Math.round(t?.kcal ?? 0)
    const isCur = item.id === cur
    const codes = codesOf(o.target, o.mods, o.showMods, item.qty)
    const open = p.optsId === item.id
    return (
      <button
        className="mr-head"
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={`${o.name}${o.vendor ? `，${o.vendor}` : ''}，${codes.join('、')}，${o.pick ? '挑料' : `${kcal} 大卡`}${isCur ? `，蛋白質 ${Math.round(t?.protein ?? 0)} 克` : ''}，改選項`}
        onClick={() => p.onOpen(item.id)}
      >
        <span className="mr-line" aria-hidden="true">
          <span className="mr-nm">
            <span className="mr-name">{o.name}</span>
            {o.vendor && <span className="mr-vd">{o.vendor}</span>}
          </span>
          {o.pick ? (
            <span className="mr-kc is-pick">挑料</span>
          ) : (
            <span className="mr-kc num">
              {kcalText(kcal)}
              <small>卡</small>
            </span>
          )}
        </span>
        <span className="mr-line" aria-hidden="true">
          <span className="mr-codes">
            {codes.map((c, i) => (
              <span key={i} className="mr-code">{c}</span>
            ))}
            <svg className="mr-chev" viewBox="0 0 24 24">
              <path d="M9 6l6 6-6 6" />
            </svg>
          </span>
          {isCur && (
            <span className="mr-pro">
              蛋白 <span className="num">{Math.round(t?.protein ?? 0)}</span> g
            </span>
          )}
        </span>
        {o.note && (
          <span className="mr-sub" aria-hidden="true">
            {o.note}
          </span>
        )}
      </button>
    )
  }

  function renderLib(item: LibItem) {
    const f = p.foodOf(item.foodId)
    if (!f) return null
    const name = item.name ?? f.name
    const vendor = item.vendor ?? f.vendor
    // 記成別的品名（以前代替記的）：寫照哪一樣算
    const note = item.name ? `照${f.name}算` : null
    return (
      <li key={item.id} className={item.id === cur ? 'meal-row is-current' : 'meal-row'} data-key={item.id}>
        {sticker(item, { name, vendor, target: f, mods: item.mods, showMods: !hasUnknownMods(item.mods, f), note, pick: needsPick(f, item.mods) })}
      </li>
    )
  }

  function renderDraft(item: DraftItem) {
    const d = item.draft
    const name = draftName(d, p.meal)
    const manual = isManualDraft(d)
    const made = item.saved !== null
    const near = !manual && d.near && !made ? d.near : null
    // 相近那一筆照這一列現在的條件算一份（改用之後列上就是這個數字；基準夾過 0 的食物才不會寫「0 卡」）
    const nearFood = near ? p.foodOf(near.id) : undefined
    const nearKcal = near && nearFood ? Math.round(perServing(nearFood, adoptMods(d, nearFood)).kcal) : near?.kcal
    // 相近的是挑料的底（0 卡的滷味）：改用之後要挑料，寫「挑料」不寫 0 卡
    const nearPick = !!nearFood && needsPick(nearFood, adoptMods(d, nearFood))
    // AI 的範圍；改過熱量或條件，範圍就對不上了，只寫「AI 估」
    const range = asAiGave(d) && d.low !== null && d.high !== null ? ` ${d.low}–${d.high}` : ''
    const target = modTargetOf(d)
    const showMods = !manual && d.base !== null && hasMods(target)
    return (
      <li key={item.id} className={`meal-row${item.id === cur ? ' is-current' : ''}${p.fresh.has(item.id) ? ' fresh' : ''}`} data-key={item.id}>
        {sticker(item, { name, vendor: item.vendor, target, mods: d.mods, showMods, note: manual ? '只記熱量' : `AI 估${range}`, pick: false })}
        {near && (
          <div className="est-near mr-near">
            <p>食品庫有「<b>{foodLabel(near)}</b>」{nearPick ? '，要挑料' : <><span className="num">{nearKcal}</span> 卡</>}</p>
            <button className="row-pill" type="button" aria-label={`改用食品庫的${foodLabel(near)}`} disabled={p.locked} onClick={() => p.onAdopt(item.id, near.id)}>
              改用
            </button>
          </div>
        )}
      </li>
    )
  }

  if (p.items.length === 0) return null
  return (
    <section className="meal-sect" aria-label="這一餐">
      <h3 className="sect-lb">這餐加了</h3>
      <ul className="meal-rows">
        {p.items.map((it) =>
          it.kind === 'lib' ? renderLib(it) : it.kind === 'draft' ? renderDraft(it) : (
            <EstRow key={it.id} item={it} locked={p.locked} onRetry={() => p.onRetry(it.id)} onRemove={() => p.onRemove(it.id)} />
          ),
        )}
      </ul>
    </section>
  )
}
