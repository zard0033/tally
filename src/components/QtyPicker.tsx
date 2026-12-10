/* 份數：常用的幾個值一排膠囊、點了就好，不跳鍵盤；「其他」打開大顆 − 數字框 ＋（樣張 `_design-sample/pick-qty.html` 甲，
   使用者 2026-12-10 選）。按顆算的食物換顆數那一組。記一筆展開的列與今日頁就地編輯共用；狀態（份數、打字中的字）在呼叫端。 */
import { useState } from 'react'
import QtyStepper from '@/components/QtyStepper'
import { normalizeQty, qtyChoices } from '@/lib/quantity'

interface Props {
  qty: number
  draft: string
  /** 品名：決定份或顆（qtyChoices）。 */
  food: string
  /** 給了就把品名帶進步進器的讀屏名稱 */
  name?: string
  onSet: (qty: number) => void
  onInput: (raw: string) => void
  onBlur: (raw: string) => void
  /** 點了膠囊之後（記一筆那一排選了就收）。 */
  onPicked?: () => void
  disabled?: boolean
}

export default function QtyPicker({ qty, draft, food, name, onSet, onInput, onBlur, onPicked, disabled = false }: Props) {
  const { unit, presets, step } = qtyChoices(food)
  const listed = presets.some((p) => p.value === qty)
  /* 開過「其他」就留著：不然步進到剛好是膠囊上的值時，框會在手指底下消失 */
  const [more, setMore] = useState(!listed)
  return (
    <div className="qty-pick">
      <div className="qty-chips" role="group" aria-label={`${unit}數`}>
        {presets.map((p) => (
          <button
            key={p.value}
            className="qty-chip"
            type="button"
            disabled={disabled}
            aria-pressed={qty === p.value}
            onClick={() => {
              setMore(false)
              onSet(p.value)
              onPicked?.()
            }}
          >
            {p.label}
          </button>
        ))}
        <button className="qty-chip" type="button" disabled={disabled} aria-expanded={more || !listed} onClick={() => setMore(true)}>
          其他
        </button>
      </div>
      {(more || !listed) && (
        <QtyStepper
          qty={qty}
          draft={draft}
          name={name}
          step={step}
          disabled={disabled}
          onStep={(dir) => {
            setMore(true)
            onSet(normalizeQty(qty + dir * step))
          }}
          onInput={(raw) => {
            setMore(true)
            onInput(raw)
          }}
          onBlur={onBlur}
        />
      )}
    </div>
  )
}
