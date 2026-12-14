/* 挑料的料格（spec「挑料：滷味、鹽水雞、麻辣燙」，樣張 `_design-sample/pick-qty.html` 下半段，使用者 2026-12-11 認可操作）：
   料單照五組分段、每組一行小標，兩欄；點一下加一份、再點再加，已加的右邊「−」拿掉一份；下面一排調味（少油／一般）。
   記一筆（選項小 sheet 的「料」那一組）與今日頁就地編輯（PortionMods）共用這一份。狀態在呼叫端；這裡只畫、只回報。
   調味那一排只在空的底（0 卡，pickBase）挑了料才出：底不是 0 的（鹽水雞套餐）本來的數字已含調味，不給它多 45 卡。
   自己補的料（段 3b）：最後一段「自己加的」，跟其他料一樣點好幾份；給了 onAdd（記一筆）那段最後一格是加號，補一樣進共用的料單。 */
import { useRef } from 'react'
import SegmentedControl from '@/components/SegmentedControl'
import { addPick, dropPick, optionsOf, pickCount, pickInGroup, pickItemsOf, pickLimit, picksOf, MAX_MODS, OWN_PICK_GROUP, PICK_GROUPS, PICK_MAX_QTY, type ModTarget } from '@/lib/portionMods'

interface PickGridProps {
  target: ModTarget
  mods: readonly string[]
  /** 空的底（品名出挑料、食品庫那一筆 0 卡）：出調味那一排，第一次挑帶上「一般」。 */
  pickBase: boolean
  /** 至少留一樣（今日頁一筆點開時就有料）：最後一份料的「−」停用，下面一行說不要了就刪掉這筆。 */
  keepOne?: boolean
  disabled: boolean
  onMods: (mods: string[]) => void
  /** 「自己加的」那段最後一格加號：補一樣料（記一筆換頁）。沒給就沒有那一格。 */
  onAdd?: () => void
}

export default function PickGrid({ target, mods, pickBase, keepOne = false, disabled, onMods, onAdd }: PickGridProps) {
  const addRefs = useRef<Record<string, HTMLButtonElement | null>>({})
  const items = pickItemsOf(target)
  const hasOwn = items.some((it) => it.group === OWN_PICK_GROUP)
  const groups = [...PICK_GROUPS, ...(hasOwn || onAdd ? [OWN_PICK_GROUP] : [])]
  const picked = picksOf(mods, target)
  // 已經挑得比上限多（12 樣料、沒有調味的舊紀錄）：寫實際挑了幾樣，不寫「最多 11 樣」
  const limit = Math.max(pickLimit(mods, target, pickBase), picked.length)
  const full = picked.length >= limit
  const last = keepOne && picked.length === 1 && picked[0].n === 1
  const oils = optionsOf('oil')
  /* 調味那一排：挑了料才出（沒挑料調味不算，給人按只會存一個沒意義的代碼、還會被當成改了數字送出去，review）。
     按著的照存的代碼；空的底有料卻沒代碼（12 個代碼已滿，withPickOil 加不上）兩顆都不按著——數字也沒算 45，照實。
     底不是 0 的（鹽水雞套餐）沒有代碼就不出。 */
  const oil = oils.find((o) => mods.includes(o.code))?.code ?? null
  const showOil = picked.length > 0 && (oil !== null || (pickBase && mods.length < MAX_MODS))
  return (
    <div className="pk">
      {full && (
        <p className="pk-note" role="status">
          一次最多挑 {limit} 樣
        </p>
      )}
      {groups.map((g) => (
        <div key={g} className="pk-grp" role="group" aria-label={g}>
          <p className="pk-lb" aria-hidden="true">{g}</p>
          <div className="pk-grid">
            {items.filter((it) => it.group === g).map((it) => {
              const n = pickCount(mods, it.id, target)
              return (
                <div key={it.id} className={n ? 'pk-item is-on' : 'pk-item'} data-pick={it.id}>
                  <button
                    ref={(el) => {
                      addRefs.current[it.id] = el
                    }}
                    className="pk-add"
                    type="button"
                    disabled={disabled || n >= PICK_MAX_QTY || (n === 0 && full)}
                    onClick={() => onMods(addPick(mods, it.id, target, pickBase))}
                  >
                    <b>{n > 1 ? `${it.label} ×${n}` : it.label}</b>
                    <small>{Math.round(it.m.kcal)} 卡</small>
                  </button>
                  {n > 0 && (
                    <button
                      className="pk-minus"
                      type="button"
                      aria-label={`少一份${it.label}`}
                      disabled={disabled || last}
                      onClick={() => {
                        onMods(dropPick(mods, it.id, target))
                        // 拿到 0 份「−」跟著不見：焦點接到那一格，不掉到 body
                        if (n === 1) addRefs.current[it.id]?.focus({ preventScroll: true })
                      }}
                    >
                      <svg viewBox="0 0 24 24" aria-hidden="true">
                        <path d="M6 12h12" />
                      </svg>
                    </button>
                  )}
                </div>
              )
            })}
            {g === OWN_PICK_GROUP && onAdd && (
              <button className="pk-new" type="button" aria-label="補一樣料" disabled={disabled || full} onClick={onAdd}>
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  <path d="M12 6v12M6 12h12" />
                </svg>
              </button>
            )}
          </div>
        </div>
      ))}
      {last && (
        <p className="pk-note" role="status">
          至少留一樣；不要了就刪掉這筆
        </p>
      )}
      {showOil && (
        <div className="pk-grp">
          <p className="pk-lb" aria-hidden="true">調味</p>
          <SegmentedControl
            label="調味"
            items={oils.map((o) => ({ key: o.code, label: o.label }))}
            value={oil}
            disabled={disabled}
            onPick={(k) => k !== oil && onMods(pickInGroup(mods, 'oil', k, target))}
          />
        </div>
      )}
    </div>
  )
}
