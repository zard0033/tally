/* 類型圖示＋改類型（食品庫每一列、吃什麼「其他」那一格每一列共用）：原生 select 透明疊在類型圖示上當命中區（同每日目標的 .goal-pick），
   iOS 叫出系統滾輪。選了就回報，存檔與錯誤由呼叫端管。 */
import CategoryIcon from './CategoryIcon'
import { MEAL_TYPE_CATEGORIES, SIDE_CATEGORIES, normalizeCategory, type FoodCategory } from '@/lib/categories'

interface Props {
  /** 現在的類型（存檔中就是剛選的那個）；null＝還沒分類。 */
  category: FoodCategory | null
  /** 讀屏念的那樣食物名。 */
  name: string
  onPick: (category: FoodCategory) => void
  /** 存檔中：不能再改（連改兩次，晚回來的那次會蓋掉後選的）。 */
  disabled?: boolean
}

export default function CategoryPick({ category, name, onPick, disabled = false }: Props) {
  return (
    <label className="lib-cat" data-empty={category === null || undefined}>
      <CategoryIcon category={category} size={40} decorative />
      <select aria-label={`${name} 的類型：${category ?? '未分類'}`} value={category ?? ''} disabled={disabled} onChange={(e) => onPick(normalizeCategory(e.target.value))}>
        {category === null && (
          <option value="" disabled>
            未分類
          </option>
        )}
        <optgroup label="餐點類型">
          {MEAL_TYPE_CATEGORIES.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </optgroup>
        <optgroup label="搭配類">
          {SIDE_CATEGORIES.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </optgroup>
      </select>
    </label>
  )
}
