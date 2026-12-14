/* 記一筆的畫面狀態型別：LogSheet 管狀態，OptionSheet 畫。 */

/** 一列的修正（spec A2 階段 1，v2.151；v2.167 起叫「不對？跟 AI 說」）：框開著沒有、打到一半的字、送出狀態。 */
export type FixStatus = 'idle' | 'busy' | 'error'
export interface FixState {
  open: boolean
  text: string
  status: FixStatus
}

/** 加選項從哪一顆進來：加一組、在那一組加一個、補一樣料。 */
export type AddModKind = { kind: 'group' } | { kind: 'option'; groupId: number } | { kind: 'pick' }
