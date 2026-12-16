/* 今日頁頂端的天空（v2.122 起的插圖；v2.197 換成杯貼樣張 `_design-sample/today-sticker.html` 的畫法）。
   日期、大數字、週列都坐在它上面（children）；整幅 aria-hidden：它說的事情（幾點）不需要讀出來。
   太陽的位置＝現在幾點，不是今天的那幾頁固定在下午三點；底色分白天、傍晚、晚上三種，掛在外層的 data-tone
   （app.css 的 .sky 照它換色，狀態列色條也跟著）。位置與底色怎麼算在 src/lib/todayScene.ts；這裡只把比例擺上去。 */
import { useEffect, useId, useState, type ReactNode } from 'react'
import { localDate } from '@/lib/dates'
import { FIXED_SCENE_MIN, minutesOf, skyAt, skyTone } from '@/lib/todayScene'

/* 太陽一分鐘挪一次就夠了（一分鐘只走 0.05%，肉眼看不出來，但開著不關的話傍晚會落山）。時間收在這個元件裡，
   每分鐘只重畫插圖、不重畫整頁（children 是同一份，React 會跳過）。PWA 從背景回來時立刻對一次。 */
function useNow(): Date {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const tick = () => setNow(new Date())
    const onVisible = () => {
      if (document.visibilityState === 'visible') tick()
    }
    const id = setInterval(tick, 60_000)
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      clearInterval(id)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [])
  return now
}

/* 以下座標都在 393×236 的插圖裡。弧線只走右半邊：左半是大數字，太陽不該從字後面升起；落山時（半徑 30）也整顆留在畫面裡。 */
const sunX = (t: number) => 393 * (0.6 + 0.27 * t)
const sunY = (h: number) => 156 - 82 * h

export default function TodayScene({ date, children }: { date: string; children: ReactNode }) {
  const now = useNow()
  const isToday = date === localDate(now)
  const sky = skyAt(isToday ? minutesOf(now) : FIXED_SCENE_MIN)
  const tone = skyTone(sky)
  const glowId = useId()
  const x = sky.kind === 'sun' ? sunX(sky.t) : 330
  const y = sky.kind === 'sun' ? sunY(sky.h) : 92
  const r = tone === 'eve' ? 30 : 24

  return (
    <div className="sky" data-tone={tone}>
      {/* key：換日期時重畫一次，太陽重新升起 */}
      <svg key={date} className="scene art" viewBox="0 0 393 236" preserveAspectRatio="xMidYMax slice" aria-hidden="true">
        <defs>
          <radialGradient id={glowId}>
            <stop offset=".3" stopColor="var(--sun-pale)" stopOpacity=".95" />
            <stop offset="1" stopColor="var(--sun-pale)" stopOpacity="0" />
          </radialGradient>
        </defs>
        {sky.kind === 'sun' ? (
          <>
            <g className="scene-sun">
              <circle cx={x} cy={y} r={r * 2} fill={`url(#${glowId})`} />
              <circle cx={x} cy={y} r={r} fill="var(--sky-sun)" />
            </g>
            <g fill="var(--snow)" opacity=".9">
              <ellipse cx="270" cy="76" rx="20" ry="8" />
              <ellipse cx="286" cy="70" rx="14" ry="9" />
              <ellipse cx="300" cy="77" rx="16" ry="6.5" />
            </g>
          </>
        ) : (
          <>
            <g className="scene-moon">
              <circle cx={x} cy={y} r="52" fill={`url(#${glowId})`} opacity=".45" />
              <path d="M330 70a23 23 0 1 0 14 38 19 19 0 0 1-14-38z" fill="var(--sky-moon)" />
            </g>
            <g fill="var(--sky-moon)">
              <circle cx="262" cy="70" r="1.8" />
              <circle cx="288" cy="112" r="1.5" />
              <circle cx="368" cy="62" r="1.8" />
              <circle cx="236" cy="104" r="1.3" />
            </g>
          </>
        )}
        <path d="M0 152C70 132 130 160 200 150S330 116 393 132V236H0Z" fill="var(--sky-h1)" />
        <path d="M0 176C90 158 170 182 250 168S350 156 393 164V236H0Z" fill="var(--sky-h2)" />
        {/* 最前面這層是頁面的底色：週列的「一～日」站在這塊地上，餐點卡接在下面 */}
        <path d="M0 204H393V236H0Z" fill="var(--ground)" />
      </svg>
      {children}
    </div>
  )
}
