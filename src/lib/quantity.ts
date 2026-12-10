/* 份量輸入正規化。 */

/**
 * 空白、0、負數、非數字一律回 1；有效值捨入到小數第二位。
 * schema 有 check (qty > 0) 擋底，這裡先擋掉，不讓「加入」按下去才失敗。
 */
export function normalizeQty(v: unknown): number {
  const n = Number(String(v).trim())
  return Number.isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : 1
}

/**
 * 打字途中只收「能解析成正數」的值：這時還不正規化（"1." 這種中間狀態被改成 1，游標會跳走），
 * 正規化留到 blur 再做。解析不出正數回 null，呼叫端就不更新數量。
 */
export function parseTypedQty(raw: string): number | null {
  const n = Number(raw.trim())
  return Number.isFinite(n) && n > 0 ? n : null
}

export interface QtyChoices {
  unit: '份' | '顆'
  presets: { value: number; label: string }[]
  /** 「其他」的 − ＋ 一下多少 */
  step: number
}

/* 品名結尾的括號寫「顆」或「1顆」＝數字是一顆的（招牌鍋貼（顆）、水餃（薄皮 1顆））；「（10顆）」是一份十顆 */
const PER_PIECE = /[（(](?:[^（()）]*[^\d（()）])?(?:1\s*)?顆[）)]$/
const pick = (values: number[], label: (v: number) => string = String) => values.map((value) => ({ value, label: label(value) }))

/** 份數膠囊放哪幾個值（實帳 607 筆非 1 份的 64 筆，其餘走「其他」）。 */
export function qtyChoices(food: string): QtyChoices {
  return PER_PIECE.test(food.normalize('NFKC').trim())
    ? { unit: '顆', presets: pick([5, 8, 10, 12, 14]), step: 1 }
    : { unit: '份', presets: pick([0.5, 1, 1.5, 2, 3], (v) => (v === 0.5 ? '半' : v === 1.5 ? '1½' : String(v))), step: 0.1 }
}
