/* 食品庫的一列（食品庫搜尋結果、一家店「整理」的列共用；段 3a）：列首類型圖示可改（CategoryPick），點列開那一樣的卡。
   列尾熱量（挑料的底寫「挑料」：0 卡是「料從 0 加起」，不是它沒熱量）。aria-label 沿用就地編輯時代的「編輯 品名」。 */
import type { ReactNode } from 'react'
import CategoryPick from './CategoryPick'
import type { Food } from '@/lib/api'
import type { FoodCategory } from '@/lib/categories'
import { sourceTag } from '@/lib/foodSource'
import { isPickBase } from '@/lib/portionMods'

const CHEV = (
  <svg className="lib-chev" viewBox="0 0 24 24" aria-hidden="true">
    <path d="M9 6l6 6-6 6" />
  </svg>
)

interface Props {
  food: Food
  /** 畫的類型（改類型存檔中就是剛選的那個）。 */
  category: FoodCategory | null
  catBusy: boolean
  onCategory: (c: FoodCategory) => void
  onOpen: () => void
  /** 類型後面接的一段（「在這家記過 3 次」「近 90 天 1,200 卡」）。 */
  extra?: ReactNode
  /** 改類型失敗的那一句。 */
  catErr?: string | null
}

export default function LibFoodRow({ food: f, category, catBusy, onCategory, onOpen, extra, catErr }: Props) {
  return (
    <li className="lib-row" data-food={f.id}>
      <div className="lib-row-main">
        <CategoryPick category={category} name={f.name} disabled={catBusy} onPick={onCategory} />
        <button className="lib-row-hit" type="button" aria-label={`編輯 ${f.name}`} onClick={onOpen}>
          <span className="nm-wrap">
            <span className="nm">{f.name}</span>
            <span className="sub">
              {/* 類型名自己一個 span：副標後面可能接次數與粗估小標，測試與讀屏都要能單獨拿到類型 */}
              <span className="lib-cat-name">{category ?? '未分類'}</span>
              {extra}
              <span className={f.verified ? 'src-tag is-official' : 'src-tag'}>
                {f.verified && (
                  <svg viewBox="0 0 24 24" aria-hidden="true">
                    <path d="M5 12.5l4.5 4.5L19 7.5" />
                  </svg>
                )}
                {sourceTag(f.verified)}
              </span>
            </span>
          </span>
          {isPickBase(f, Number(f.kcal)) ? (
            <span className="lib-kcal">
              <small>挑料</small>
            </span>
          ) : (
            <span className="lib-kcal">
              {Math.round(f.kcal)}
              <small> 卡</small>
            </span>
          )}
          {CHEV}
        </button>
      </div>
      {catErr && (
        <p className="sheet-error lib-cat-err" role="alert">
          類型沒有存到：{catErr}
        </p>
      )}
    </li>
  )
}
