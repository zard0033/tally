/* 每日目標頁「怎麼算的」裡的「① 維持熱量（TDEE）」與算式（spec.md「上游重做：每日目標照紀錄走、一週一個數」）。
   算法、窗口與週檢查全在 src/lib/baseline.ts（純函式，有單元測試），這裡只決定怎麼說。

   維持熱量一次只有一個：照紀錄算的（measured_tdee）；從沒算出過時才用公式（冷啟動）。畫面上不並排第二個維持熱量，
   也沒有確認卡——每週一由 App 自動調（v2.196，取代 v2.143 的「小差自動調、大差才問」）。調過之後維持熱量那段留一行
   「M/D 依紀錄調整 −N 卡　還原」（從公式換過去那次寫「從公式改成照紀錄」），留到下次調整。 */
import type { ReactNode } from 'react'
import {
  BASELINE_NEEDS,
  DEADBAND_MIN_KCAL,
  RECENT_DAYS,
  WEEKLY_STEP_MAX_KCAL,
  WINDOW_WEEKS,
  estimateBelowBmr,
  expectedWeeklyChangeKg,
  type BaselineResult,
} from '@/lib/baseline'
import { monthDay } from '@/lib/dates'
import { SkelInline } from '@/components/Skeleton'
import { FAT_G_PER_KG, KCAL_PER_KG, type Goal } from '@/lib/formulas'
import type { WeekBasis } from '@/lib/weightTrend'
import type { MaintenanceEstimate } from '@/useMaintenanceEstimate'

type OkResult = Extract<BaselineResult, { status: 'ok' }>

/** 預期週變化小於這個值就說「大致持平」——體重的日常波動本來就比這大。 */
const FLAT_KG_PER_WEEK = 0.05

const r = Math.round
const kg = (n: number) => Math.abs(n).toFixed(2)
/** 欄位沒填完（出生年清空）時是 NaN：算式裡寫 —，不能出現 NaN。 */
const fin = (n: number) => (Number.isFinite(n) ? n : '—')

/** 誤差一律照實寫（v2.183，使用者 2026-12-09 選）：用判斷要不要調整的同一個 1 SE（baseline.ts 的 se），不另訂筆數門檻。 */
const errorText = (res: OkResult) => `誤差大約 ±${r(res.se)} 卡。`

function weeklyText(delta: number): string {
  if (Math.abs(delta) < FLAT_KG_PER_WEEK) return '體重大致持平'
  return delta < 0 ? `每週約瘦 ${kg(delta)} kg` : `每週約增加 ${kg(delta)} kg`
}

/** 負數用全形減號 −（toFixed 印的是 ASCII -，跟其他地方的 − 不一樣）。 */
const signed = (n: number, digits?: number) => {
  const abs = digits === undefined ? Math.abs(n) : Math.abs(n).toFixed(digits)
  return n < 0 ? `−${abs}` : String(abs)
}

/** 調整量的寫法：−100、＋60、±0。 */
const signedKcal = (n: number) => (n < 0 ? `−${-n}` : n > 0 ? `＋${n}` : '±0')

/** 體重換算的那一項（正數＝在掉，吃的比燒的少）：畫面上兩個整數相減，跟平均吃的加起來才對得上。 */
const shownWeightKcal = (res: OkResult) => r(res.maintenance) - r(res.meanIntake)

/** 「依據哪幾天」：窗口裡第一個完整日到上週日。 */
function basisText(res: OkResult): string {
  return `依據 ${monthDay(res.from)}–${monthDay(res.end)}：有記午、晚餐 ${res.loggedDays} 天、體重 ${res.weighIns} 筆。`
}

/** 叫人去查**對的東西**（review）：體重走勢離譜就查體重，維持熱量落界外而斜率正常多半是飲食記錄打錯。 */
function implausibleText(res: Extract<BaselineResult, { status: 'implausible' }>): string {
  switch (res.reason) {
    case 'slope':
      return `近 ${WINDOW_WEEKS} 週體重算出每週變化 ${Math.abs(res.slopeKgPerWeek).toFixed(1)} kg，不像真的，這週先不調。檢查一下這段時間的體重紀錄有沒有打錯。`
    case 'range':
      return `近 ${WINDOW_WEEKS} 週算出的維持熱量超出合理範圍，這週先不調。體重走勢正常，所以先檢查飲食記錄有沒有打錯份量或熱量。`
    default:
      return `近 ${WINDOW_WEEKS} 週算不出結果，這週先不調。檢查一下體重與飲食記錄有沒有打錯。`
  }
}

export interface MaintenanceSectionProps {
  estimate: MaintenanceEstimate
  /** 目標實際用的維持熱量。 */
  inUseTdee: number | null
  formulaTdee: number | null
  bmr: number | null
  activityFactor: number
  /** 在用照紀錄算的（measured_tdee 有值）；false＝冷啟動，用公式。 */
  usingMeasured: boolean
  measuredTdee: number | null
  /** 最近一次調整的週一（measured_tdee_on）；null＝沒有可還原的調整。 */
  measuredOn: string | null
  /** 調整前的值（measured_tdee_prev）；null＝那次是從公式換過去。 */
  prevTdee: number | null
  /** 活動係數那一列（只影響公式，冷啟動時才給）。 */
  activityRow: ReactNode
  onRestore: () => void
}

/**
 * 調整紀錄那一行（spec 第 7 條），留到下次調整；還原不用確認、只撤銷這一次。
 * - 一般調整：「M/D 依紀錄調整 −N 卡　還原」，N＝現值 − 調整前。
 * - 從公式換過去：「M/D 從公式改成照紀錄 −N 卡　還原」，N 跟本週的公式值比（換過去當時的公式值沒存；還原回到的也是現在的公式值）。
 */
function RestoreLine(p: Pick<MaintenanceSectionProps, 'measuredTdee' | 'measuredOn' | 'prevTdee' | 'formulaTdee' | 'onRestore'>) {
  if (p.measuredOn === null || p.measuredTdee === null) return null
  const base = p.prevTdee ?? p.formulaTdee
  if (base === null) return null
  const diff = signedKcal(r(p.measuredTdee) - r(base))
  return (
    <div className="goal-undo">
      <span>{p.prevTdee !== null ? `${monthDay(p.measuredOn)} 依紀錄調整 ${diff} 卡` : `${monthDay(p.measuredOn)} 從公式改成照紀錄 ${diff} 卡`}</span>
      <button
        type="button"
        className="goal-undo-btn"
        aria-label={p.prevTdee !== null ? `還原成 ${r(p.prevTdee)} 卡` : `還原成公式的 ${r(base)} 卡`}
        onClick={p.onRestore}
      >
        還原
      </button>
    </div>
  )
}

/** 冷啟動時「照紀錄算」到哪了：只說狀態、不出數字（畫面上一次只有一個維持熱量），也不說還差幾天（spec 第 5 條）。 */
function RecordStatus({ estimate }: { estimate: MaintenanceEstimate }) {
  const cur = estimate.state === 'done' ? estimate.result : null
  return (
    <div className="goal-row">
      <span className="lb">照紀錄算</span>
      <span className="val">
        {estimate.state === 'loading' ? <SkelInline w="4.5em" />
          : estimate.state === 'error' ? '讀不到紀錄'
          : cur?.status === 'ok' ? '下週一改用'
          : cur?.status === 'implausible' ? '資料看起來有誤' : '資料還不夠'}
      </span>
    </div>
  )
}

/** ① 維持熱量（TDEE）：在用的那一個，加上調整紀錄與提醒。 */
export default function MaintenanceSection(p: MaintenanceSectionProps) {
  const cur = p.estimate.state === 'done' ? p.estimate.result : null
  return (
    <div className="goal-sec" data-card="maintenance">
      <div className="goal-sec-h"><span>① 維持熱量（TDEE）</span><span className="out">{p.inUseTdee !== null ? `${r(p.inUseTdee)} 卡` : '—'}</span></div>
      <div className="goal-group">
        <div className="goal-est">
          <span className="goal-est-tx">
            <span className="goal-est-lb">{p.usingMeasured ? '照你的紀錄算' : '用公式算'}</span>
            <span className="goal-est-sub">
              {p.usingMeasured
                ? `每週一照近 ${WINDOW_WEEKS} 週的紀錄調一次`
                : <>BMR <b>{p.bmr !== null ? r(p.bmr) : '—'}</b> × 活動係數 <b>{p.activityFactor}</b></>}
            </span>
          </span>
        </div>
        {!p.usingMeasured && p.activityRow}
        {!p.usingMeasured && <RecordStatus estimate={p.estimate} />}
        <RestoreLine measuredTdee={p.measuredTdee} measuredOn={p.measuredOn} prevTdee={p.prevTdee} formulaTdee={p.formulaTdee} onRestore={p.onRestore} />
        {cur !== null && estimateBelowBmr(cur, p.bmr) && <div className="goal-note-box goal-note-in">照紀錄算比基礎代謝還低，可能有漏記。</div>}
        {cur?.status === 'implausible' && <div className="goal-note-box goal-note-in">{implausibleText(cur)}</div>}
      </div>
    </div>
  )
}

export interface CalcDetailProps {
  estimate: MaintenanceEstimate
  /** 本週的體重、體脂與它從哪來（週快照；讀不到時是最新一筆）。 */
  basis: WeekBasis
  usingMeasured: boolean
  /** 追上階段（剛從公式換過來）：每週直接往紀錄算的走。 */
  catchingUp: boolean
  heightCm: number
  age: number
  sex: string
  bmr: number | null
  activityFactor: number
  formulaTdee: number | null
  inUseTdee: number | null
  goal: Goal
  /** 選單上顯示的速度（kg/月）與資料庫實際存的（kg/週，numeric(3,2)）：算式用存的，前面寫選的。 */
  rateKgPerMonth: number | null
  rateKgPerWeek: number | null
  proteinGPerKg: number
  kcal: number
  protein: number
  fat: number
  carb: number
  plannedKgPerWeek: number | null
}

/** 這週用的體重從哪來（spec 第 8 條）。讀不到快照、退回最新一筆時要標出來。 */
export function BasisNote({ basis: b }: { basis: WeekBasis }) {
  if (b.source === 'latest') return <>這週的平均體重還沒讀到，先用最近一次量的 {b.weightKg.toFixed(2)} kg 算。</>
  const fat = b.bodyFatPct !== null ? `、體脂 ${b.bodyFatPct.toFixed(1)}%` : ''
  // 上週日以前沒有體重（這週才第一次量）：快照是第一筆，不是平均
  if (b.fromEarliest) return <>這週先用第一次量的 {b.weightKg.toFixed(2)} kg{fat} 算，下週一才更新。</>
  return <>這週用上週日的平均體重 {b.weightKg.toFixed(2)} kg{fat}，下週一才更新。</>
}

/** 算式：三段對應 ①②③，每個數字都代入自己的值，算到最後就是頂端的每日目標。維持熱量只寫在用的那一種。 */
export function CalcDetail(p: CalcDetailProps) {
  const cur = p.estimate.state === 'done' ? p.estimate.result : null
  const w = p.basis.weightKg
  const fat = p.basis.bodyFatPct
  const lean = fat !== null ? w * (1 - fat / 100) : null
  const ln = (children: ReactNode) => <p className="goal-calc-ln">{children}</p>
  const delta = p.rateKgPerWeek !== null ? (p.rateKgPerWeek * KCAL_PER_KG) / 7 : null
  const bmrTxt = p.bmr !== null ? r(p.bmr) : '—'
  const bmrLines = lean !== null && fat !== null
    ? <>
        {ln(<>去脂體重 ＝ 體重 <b>{w.toFixed(2)}</b> × (1 − 體脂 <b>{fat.toFixed(1)}</b>%) ＝ <b>{lean.toFixed(2)}</b> kg</>)}
        {ln(<>BMR（Katch-McArdle）＝ 370 ＋ 21.6 × <b>{lean.toFixed(2)}</b> ＝ <b>{bmrTxt}</b></>)}
      </>
    : ln(<>BMR（Mifflin-St Jeor）＝ 10 × 體重 <b>{w.toFixed(2)}</b> ＋ 6.25 × 身高 <b>{fin(p.heightCm)}</b> − 5 × 年齡 <b>{fin(p.age)}</b> {p.sex === 'male' ? '＋ 5' : '− 161'} ＝ <b>{bmrTxt}</b></>)

  return (
    <div className="goal-calc">
      <p className="goal-calc-fine"><BasisNote basis={p.basis} /></p>
      {p.usingMeasured ? (
        <>
          <h3>① 照你的紀錄算</h3>
          {ln(<>維持熱量 ＝ 有記午、晚餐那幾天平均每天吃的 − 體重每天的變化 × 7700</>)}
          {cur?.status === 'ok' && ln(<>
            這週的紀錄：平均吃 <b>{r(cur.meanIntake)}</b>、體重每週 <b>{signed(cur.slopeKgPerWeek, 2)}</b> kg（吃的比燒的{shownWeightKcal(cur) >= 0 ? '少' : '多'}約 <b>{Math.abs(shownWeightKcal(cur))}</b> 卡）
          </>)}
          {p.inUseTdee !== null && ln(<>使用中 ＝ <span className="res">{r(p.inUseTdee)} 卡</span></>)}
          <p className="goal-calc-fine">
            {p.catchingUp
              ? `剛從公式換過來：每週一直接往紀錄算的走，一次最多 ${WEEKLY_STEP_MAX_KCAL} 卡。`
              : `每週一檢查一次：差不多就不動（±${cur?.status === 'ok' ? Math.max(r(cur.se), DEADBAND_MIN_KCAL) : DEADBAND_MIN_KCAL} 卡以內），超過就往那邊調一半，一次最多 ${WEEKLY_STEP_MAX_KCAL} 卡。`}
            {`往下調不低於基礎代謝 ${bmrTxt} 卡。`}
          </p>
          {cur?.status === 'ok' ? (
            <>
              <p className="goal-calc-fine">
                {`體重變化是把 ${cur.weighIns} 筆體重整體看下來的走向，不是只拿第一筆和最後一筆相減。`}
                {errorText(cur)}
                {`${basisText(cur)}漏記的餐會讓它偏低；改變運動習慣後要好幾週才反映。`}
              </p>
              <p className="goal-calc-fine">
                {`照現在的目標吃，${weeklyText(expectedWeeklyChangeKg(cur.maintenance, p.kcal))}`}
                {p.plannedKgPerWeek !== null && `；你設定的是${weeklyText(p.plannedKgPerWeek)}`}。
              </p>
            </>
          ) : (
            <div className="goal-calc-fine">
              {p.estimate.state === 'loading' ? <SkelInline w="14em" label="讀取紀錄中" />
                : p.estimate.state === 'error' ? '讀不到紀錄，這段先算不出來。'
                : cur?.status === 'implausible' ? `近 ${WINDOW_WEEKS} 週的資料看起來有誤，這週沿用原本的數字。`
                : `這週的資料不夠，沿用原本的數字。`}
            </div>
          )}
          <h3>基礎代謝</h3>
          {bmrLines}
        </>
      ) : (
        <>
          <h3>① 用公式算</h3>
          {bmrLines}
          {ln(<>維持熱量 ＝ BMR <b>{bmrTxt}</b> × 活動係數 <b>{p.activityFactor}</b> ＝ <span className="res">{p.formulaTdee !== null ? `${r(p.formulaTdee)} 卡` : '—'}</span></>)}
          <div className="goal-calc-fine">
            {`照紀錄算得出來後，每週一會自動改用照紀錄算的（公式通常偏高）。`}
            {cur?.status === 'insufficient' && (
              /* 條列（v2.150 用詞檢查：原本一整段規則塞在一句裡）。只寫要符合什麼，不寫還差幾天（spec 第 5 條） */
              <>
                要符合這幾件：
                <ul className="goal-need" role="list">
                  <li>近 {WINDOW_WEEKS} 週裡，有 {BASELINE_NEEDS.loggedDays} 天記了午、晚餐</li>
                  <li>量 {BASELINE_NEEDS.weighIns} 次以上體重，加起來跨 {BASELINE_NEEDS.weightSpanDays} 天以上</li>
                  <li>最近 {RECENT_DAYS} 天裡至少 {BASELINE_NEEDS.recentDays} 天有記午、晚餐</li>
                </ul>
              </>
            )}
          </div>
        </>
      )}

      <h3>② {p.goal === 'cut' ? '減重' : p.goal === 'bulk' ? '增重' : '維持'}</h3>
      {p.goal === 'maintain' || delta === null
        ? ln(<>維持不加不減，每日目標＝維持熱量。</>)
        : <>
            {ln(<>速度 <b>{p.rateKgPerMonth ?? '—'}</b> kg/月（存成每週 <b>{p.rateKgPerWeek}</b> kg）；1 公斤約 7700 卡</>)}
            {ln(<>每天{p.goal === 'cut' ? '少' : '多'}吃 ＝ <b>{p.rateKgPerWeek}</b> × 7700 ÷ 7 ＝ <span className="res">{r(delta)} 卡</span></>)}
          </>}
      {p.inUseTdee !== null && ln(<>每日目標 ＝ <b>{r(p.inUseTdee)}</b>{p.goal !== 'maintain' && delta !== null && <> {p.goal === 'cut' ? '−' : '＋'} <b>{r(delta)}</b></>} ＝ <span className="res">{r(p.kcal)} 卡</span></>)}

      <h3>③ 怎麼分</h3>
      {ln(<>蛋白質至少 ＝ <b>{p.proteinGPerKg}</b> g × 體重 <b>{w.toFixed(2)}</b> ＝ <span className="res">{r(p.protein)} g</span></>)}
      {ln(<>脂肪 ＝ <b>{FAT_G_PER_KG}</b> g × 體重 <b>{w.toFixed(2)}</b> ＝ <span className="res">{r(p.fat)} g</span></>)}
      {ln(<>
        碳水 ＝（<b>{r(p.kcal)}</b> − 蛋白 <b>{r(p.protein)}</b> × 4 − 脂肪 <b>{r(p.fat)}</b> × 9）÷ 4 ＝ <span className="res">{r(p.carb)} g</span>
        {/* formulas.ts 把負的剩餘熱量夾成 0：算式算出來是負的，要說為什麼寫 0 */}
        {p.kcal - p.protein * 4 - p.fat * 9 < 0 && '（蛋白質和脂肪已經超過目標熱量，剩下的不夠分，算成 0）'}
      </>)}
    </div>
  )
}
