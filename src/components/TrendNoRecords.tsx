/* WeightTrend 趨勢圖的「這段期間沒有紀錄」。 */
export default function TrendNoRecords({ onSeeAll }: { onSeeAll: () => void }) {
  return (
    <p className="trend-empty">
      這段期間沒有紀錄
      <button type="button" className="trend-link" onClick={onSeeAll}>看全部</button>
    </p>
  )
}
