/* 組編輯 sheet（訓練中畫面改版，spec.md「訓練中畫面改版」AC 1–3）：點某一組的重量或次數開這張，
   取代原本「點輸入框在該組下方展開調整列」（使用者回報原地展開把整頁撐很長）。

   **每次 ± 或打字立即寫入**，背景頁該列同步更新，沒有「儲存」鈕。點中間的大數字才叫出鍵盤；
   不合法的輸入（打不出數字、負數、超過 DDL 的上限）放回原值，不截斷成別的數字。
   （v2.104 拿掉「上次」籤：加動作時重量與次數已預填上次實際完成的值，兩邊語意相同；RPE 區也拿掉「清除」；v2.108 起改成「再點同一格取消」，寫 null。）
   底部一列左右並排：🗑 刪除（最左）｜同步剩餘 N 組｜完成。
   走 SpringSheet（含輸入欄位，守 `--kb`／`--vvtop`）。目標與開關分開（呼叫端），關閉動畫期間內容不能消失，
   所以這裡留一份最後一次算得出來的畫面（刪掉這一組後，目標在資料裡已經找不到）。 */
import { useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react'
import ConfirmDialog from '@/components/ConfirmDialog'
import Flip from '@/components/Flip'
import SpringSheet from '@/components/SpringSheet'
import { NUMBER_FLIP_MS } from '@/lib/durations'
import { catalogKey, muscleGroupLabel, weightStep } from '@/lib/exerciseCatalog'
import { suggestWeight, type WeightSuggestion } from '@/lib/strength'
import { firstTimeSuggestion, type Body } from '@/lib/startWeight'
import {
  RPE_SHEET_OPTIONS,
  clampSetReps,
  clampSetWeight,
  exerciseDisplayName,
  formatKg,
  parseSetReps,
  parseSetWeight,
  remainingSetsAfter,
  removeSetOps,
  syncSetsForwardOps,
  type Row,
  type RowOp,
  type TrainingDb,
  type WorkoutDetail,
} from '@/lib/training'

export interface SetTarget {
  entryId: string
  setId: string
}

interface SetSheetProps {
  open: boolean
  onClose: () => void
  target: SetTarget | null
  detail: WorkoutDetail
  db: TrainingDb
  /** 性別＋最新體重，沒做過的動作估起始重量用；沒有就只給指引 */
  body: Body | null
  run: (ops: RowOp[]) => Promise<boolean>
  /** 關閉後焦點回到哪（被點的那顆重量／次數鈕）。 */
  finalFocus: RefObject<HTMLElement | null>
  /** 同步剩餘組數寫成功後，通知背景頁讓被改的列淡綠閃一下。 */
  onSynced: (setIds: string[]) => void
  /** 刪除成功後（這一組已不存在），呼叫端要把焦點落點改到還在的元素。 */
  onDeleted: () => void
}

interface SetView {
  setId: string
  name: string
  group: string
  no: number
  total: number
  set: Row
  /** 重量建議；徒手動作不給（null，整行不出現） */
  suggest: Exclude<WeightSuggestion, { kind: 'none' }> | null
  remaining: number
}

/** 有紀錄走 suggestWeight；這次之前沒做過、而且是現存的動作列，改走起始重量／當場修正（spec「沒做過的動作給起點」）。 */
function suggestOf(db: TrainingDb, exercise: Row | null, exerciseId: string, step: number, workoutId: string, body: Body | null, setId: string): WeightSuggestion {
  const s = suggestWeight(db, exerciseId, step, workoutId)
  return s.kind === 'insufficient' && exercise ? firstTimeSuggestion(db, exercise, step, workoutId, body, setId) : s
}

/** 「沒有重量可加」（0 kg 記法）的動作整行不出現，同徒手動作。 */
const hideNone = (s: WeightSuggestion): Exclude<WeightSuggestion, { kind: 'none' }> | null => (s.kind === 'none' ? null : s)

function viewOf(detail: WorkoutDetail, db: TrainingDb, target: SetTarget | null, body: Body | null): SetView | null {
  if (!target) return null
  const ex = detail.exercises.find((e) => e.entry.id === target.entryId)
  const index = ex ? ex.sets.findIndex((s) => s.id === target.setId) : -1
  if (!ex || index < 0) return null
  const exerciseId = String(ex.entry.exercise_id)
  const step = weightStep(ex.exercise ? catalogKey(ex.exercise) : null)
  return {
    setId: target.setId,
    name: exerciseDisplayName(ex.exercise),
    group: ex.exercise ? muscleGroupLabel(ex.exercise.muscle_group) : '',
    no: index + 1,
    total: ex.sets.length,
    set: ex.sets[index],
    suggest: step === null ? null : hideNone(suggestOf(db, ex.exercise, exerciseId, step, detail.workout.id, body, target.setId)),
    remaining: remainingSetsAfter(detail, target.setId).length,
  }
}

/** 一個數字：平常是大數字鈕，點了才變成輸入框（叫鍵盤）。失焦或 Enter 寫入；Esc 或不合法就放回原值。 */
function BigNumber({
  label,
  value,
  text,
  inputMode,
  parse,
  onCommit,
}: {
  label: string
  value: number
  text: string
  inputMode: 'decimal' | 'numeric'
  parse: (raw: string) => number | null
  onCommit: (v: number) => void
}) {
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState('')
  const inputRef = useRef<HTMLInputElement>(null)
  const cancelled = useRef(false)

  // 在使用者點擊的同一個事件裡聚焦，iOS 才會真的升起鍵盤
  useLayoutEffect(() => {
    if (!editing) return
    inputRef.current?.focus()
    inputRef.current?.select()
  }, [editing])

  const finish = () => {
    if (cancelled.current) {
      cancelled.current = false
      setEditing(false)
      return
    }
    const v = parse(draft)
    setEditing(false)
    if (v !== null && v !== value) onCommit(v)
  }

  if (editing) {
    return (
      <input
        ref={inputRef}
        className="step-num is-input"
        type="text"
        inputMode={inputMode}
        value={draft}
        aria-label={label}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={finish}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur()
          else if (e.key === 'Escape') {
            // 第一下 Esc 只取消輸入，不連 sheet 一起關掉
            e.stopPropagation()
            cancelled.current = true
            e.currentTarget.blur()
          }
        }}
      />
    )
  }
  return (
    <button
      className="step-num"
      type="button"
      aria-label={`${label}，點一下直接輸入`}
      onClick={() => {
        setDraft(text)
        setEditing(true)
      }}
    >
      <Flip text={text} ms={NUMBER_FLIP_MS} />
    </button>
  )
}

function StepLine({
  label,
  deltas,
  value,
  text,
  inputMode,
  parse,
  clamp,
  unit,
  onChange,
}: {
  label: string
  deltas: readonly [number, number, number, number]
  value: number
  text: string
  inputMode: 'decimal' | 'numeric'
  parse: (raw: string) => number | null
  clamp: (n: number) => number
  unit: string
  onChange: (v: number) => void
}) {
  const signed = (d: number) => (d < 0 ? `−${-d}` : `+${d}`)
  const btn = (d: number) => (
    <button
      key={d}
      className="step-b"
      type="button"
      aria-label={`${label}${d < 0 ? '減' : '加'} ${Math.abs(d)}${unit}`}
      onClick={() => onChange(clamp(value + d))}
    >
      {signed(d)}
    </button>
  )
  return (
    <div className="step-line" role="group" aria-label={label}>
      {btn(deltas[0])}
      {btn(deltas[1])}
      <BigNumber label={label} value={value} text={text} inputMode={inputMode} parse={parse} onCommit={onChange} />
      {btn(deltas[2])}
      {btn(deltas[3])}
    </div>
  )
}

export default function SetSheet({ open, onClose, target, detail, db, body, run, finalFocus, onSynced, onDeleted }: SetSheetProps) {
  // 訓練中整頁每秒重繪（計時）：沒做過的動作要掃同部位的歷史算個人倍數，輸入沒變就不重算（v2.181 review）
  const fresh = useMemo(() => viewOf(detail, db, target, body), [detail, db, target, body])
  const cache = useRef<SetView | null>(null)
  if (fresh) cache.current = fresh
  const view = fresh ?? cache.current
  const [askDelete, setAskDelete] = useState(false)
  /** 剛同步過的那一組。這個 sheet 常駐不重掛，只存布林的話換開另一組還會顯示「已同步 ✓」。 */
  const [syncedSetId, setSyncedSetId] = useState<string | null>(null)

  const patch = (payload: Record<string, unknown>, touchesSync = true) => {
    if (!target || !fresh) return
    void run([{ op: 'update', table: 'workout_sets', rowId: target.setId, payload }])
    if (touchesSync) setSyncedSetId(null) // RPE 不在「同步剩餘組數」複製的欄位裡，改它不該把「已同步 ✓」打回去
  }

  const sync = async () => {
    if (!target) return
    const ops = syncSetsForwardOps(detail, target.setId)
    if (await run(ops)) {
      onSynced(ops.map((o) => o.rowId))
      setSyncedSetId(target.setId)
    }
  }

  const doDelete = async () => {
    if (!target) return
    setAskDelete(false)
    if (await run(removeSetOps(detail, target.setId))) {
      onDeleted()
      onClose()
    }
  }

  const label = view ? `${view.name} · 第 ${view.no} 組` : '編輯這一組'
  const weight = view ? Number(view.set.weight_kg) : 0
  const reps = view ? Number(view.set.reps) : 0
  const done = view?.set.done === true
  const suggest = view?.suggest ?? null
  const rpe = view?.set.rpe == null ? null : Number(view.set.rpe)

  return (
    <SpringSheet open={open} onClose={onClose} title={label} screen="set-sheet" fit finalFocus={finalFocus}>
      {view && (
        <div className="tr-sheet-body tr-sheet-scroll set-sheet-body">
          {suggest && (
            <div className="set-suggest" data-section="suggest">
              {suggest.kind === 'suggest' ? (
                <>
                  <span className="set-suggest-text">
                    <span className="set-suggest-num">
                      {suggest.perHand ? '建議每手 ' : '建議 '}
                      {formatKg(suggest.weight_kg)}
                      {suggest.max_kg !== undefined ? `–${formatKg(suggest.max_kg)}` : ''} kg
                    </span>{' '}
                    · {suggest.reason}
                  </span>
                  <button
                    type="button"
                    aria-label={weight === suggest.weight_kg ? undefined : `套用建議重量 ${formatKg(suggest.weight_kg)} 公斤`}
                    disabled={weight === suggest.weight_kg}
                    onClick={() => patch({ weight_kg: suggest.weight_kg })}
                  >
                    {weight === suggest.weight_kg ? '已套用' : '套用'}
                  </button>
                </>
              ) : suggest.askRpe ? (
                /* 沒做過、這組前面已做一組但沒填吃力程度：不給數字（起點可能跟剛舉的對不上），填了才調得出這一組（spec 當場修正「沒填 → 不給」） */
                <span className="set-none"><span>剛做完那組填了還能做幾下，</span><span>就能幫你調下一組</span></span>
              ) : (
                /* 這次之前沒做過、也估不出起點（自建動作、對照表沒有、沒有體重）：只給指引（Helms 2016：靠熱身組的 RPE 挑重量） */
                <span className="set-none"><span>之前沒做過這個動作：</span><span>先輕輕做一組熱身，</span><span>再挑做完還能多做 2–3 下的重量</span></span>
              )}
            </div>
          )}

          <div className="step-block">
            <span className="set-sec">重量 kg</span>
            <StepLine
              label="重量"
              unit=" 公斤"
              deltas={[-5, -2.5, 2.5, 5]}
              value={weight}
              text={formatKg(weight)}
              inputMode="decimal"
              parse={parseSetWeight}
              clamp={clampSetWeight}
              onChange={(v) => patch({ weight_kg: v })}
            />
          </div>
          <div className="step-block">
            <span className="set-sec">次數</span>
            <StepLine
              label="次數"
              unit=""
              deltas={[-5, -1, 1, 5]}
              value={reps}
              text={String(reps)}
              inputMode="numeric"
              parse={parseSetReps}
              clamp={clampSetReps}
              onChange={(v) => patch({ reps: v })}
            />
          </div>

          {done && (
            <div className="step-block" data-section="rpe">
              <div className="set-sec-row">
                <span className="set-sec">還能再做幾下</span>
              </div>
              <div className="rpe-row" role="group" aria-label="還能再做幾下">
                {RPE_SHEET_OPTIONS.map(({ rpe: v, label }) => (
                  <button
                    key={v}
                    className={`rpe-opt${rpe === v ? ' is-current' : ''}`}
                    type="button"
                    data-rpe={v}
                    aria-pressed={rpe === v}
                    onClick={() => patch({ rpe: rpe === v ? null : v }, false)}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="set-acts">
            <button
              className="set-del"
              type="button"
              aria-label="刪除這一組"
              disabled={view.total <= 1}
              onClick={() => (done ? setAskDelete(true) : void doDelete())}
            >
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v6M14 11v6" />
              </svg>
            </button>
            <button className="tr-secondary set-sync" type="button" disabled={view.remaining === 0} onClick={() => void sync()}>
              {view.remaining === 0 ? '後面沒有組了' : syncedSetId === view.setId ? '已套用 ✓' : `套用到後面 ${view.remaining} 組`}
            </button>
            <button className="action-btn" type="button" onClick={onClose}>
              完成
            </button>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={askDelete}
        title="刪除這一組？"
        cancelLabel="先不要"
        confirmLabel="刪除"
        danger
        onCancel={() => setAskDelete(false)}
        onConfirm={() => void doDelete()}
      >
        <p>這一組已經打勾，刪掉後總重量會跟著減少。</p>
      </ConfirmDialog>
    </SpringSheet>
  )
}
