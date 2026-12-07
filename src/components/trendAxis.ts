import { trendTickLabel } from '@/lib/weightTrend'

/** 趨勢圖的 X 軸設定（recharts 的 XAxis props）。目前只有 WeightTrend 用（原本與訓練分析共用，v2.182 移除）。 */
export const trendXAxis = (dom: [number, number] | null, ticks: number[]) => ({
  type: 'number' as const, dataKey: 't', domain: dom ?? ['auto', 'auto'] as [string, string], ticks,
  tickFormatter: trendTickLabel, tickLine: false, axisLine: { stroke: 'var(--rule)' },
})
