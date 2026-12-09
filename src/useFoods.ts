import { useCallback, useState } from 'react'
import { createFood as apiCreateFood, deleteFood as apiDeleteFood, updateFood as apiUpdateFood, type Food, type NewFood } from '@/lib/api'
import type { FoodCategory } from '@/lib/categories'
import { byFoodName } from '@/lib/foodForm'

export function useFoods() {
  const [foods, setFoods] = useState<Food[] | null>(null)

  const handleCreateFood = useCallback(async (food: NewFood): Promise<Food> => {
    const created = await apiCreateFood(food)
    setFoods((prev) => [...(prev ?? []), created].sort(byFoodName))
    return created
  }, [])

  /* 食品庫管理頁的就地編輯：只動品名／店家／營養值。
   * App 的 foods（今日頁挑選清單）跟著更新同一筆，不必整包重撈。 */
  const handleUpdateFood = useCallback(async (id: number, patch: Partial<NewFood>): Promise<void> => {
    await apiUpdateFood(id, patch)
    setFoods((prev) => prev?.map((f) => (f.id === id ? { ...f, ...patch } : f)) ?? prev)
  }, [])

  /** 刪除（段 2 乙，v2.185）：真的 DELETE 成功才從清單拿掉。5 秒復原窗由 FoodLibrary 管——窗內只是畫面上藏起來、
   *  還沒送出，復原不打網路；所以這裡沒有「復原」那一半。identity 要穩定：FoodLibrary 的 pagehide 結清 effect 依賴它。 */
  const handleDeleteFood = useCallback(async (id: number): Promise<void> => {
    await apiDeleteFood(id)
    setFoods((prev) => prev?.filter((f) => f.id !== id) ?? prev)
  }, [])

  /** 食品庫手動改類型：標成手動，之後 AI 補判不覆蓋。 */
  const handleSetFoodCategory = useCallback(async (id: number, category: FoodCategory): Promise<void> => {
    await apiUpdateFood(id, { category, category_manual: true })
    setFoods((prev) => prev?.map((f) => (f.id === id ? { ...f, category, category_manual: true } : f)) ?? prev)
  }, [])

  /** AI 補判寫入成功的類型。只補還沒有類型、沒手動改過的——補判途中手動改了的以手動為準。 */
  const applyAiCategories = useCallback((cats: ReadonlyMap<number, FoodCategory>) => {
    setFoods((prev) =>
      prev?.map((f) => {
        const c = cats.get(f.id)
        return c && f.category === null && !f.category_manual ? { ...f, category: c } : f
      }) ?? prev,
    )
  }, [])

  return {
    foods,
    setFoods,
    handleCreateFood,
    handleUpdateFood,
    handleDeleteFood,
    handleSetFoodCategory,
    applyAiCategories,
  }
}
