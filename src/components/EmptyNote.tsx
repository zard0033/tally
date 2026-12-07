/* 空狀態列（v2.135）：56px --plate 圓盤裡一個故事書圖示，字在右邊。用在食品庫、體重趨勢的「第一次使用、還沒有東西」。
   圖示是裝飾（字說過一次），aria-hidden。
   圖示出自 `_design-sample/other-pages-directions.html`（v2.132 樣張畫的設定列首圖示，當時沒採用在列首）。 */
import type { ReactNode } from 'react'

export type EmptyArt = 'bowl' | 'scale'

function Art({ art }: { art: EmptyArt }) {
  switch (art) {
    case 'bowl':
      /* 一只空碗（跟「飯類」類型圖示同一只，碗裡沒有飯） */
      return (
        <>
          <path d="M9 22.4h30c0 8-6.8 14-15 14s-15-6-15-14z" fill="var(--accent)" />
          <rect x="8.6" y="21.2" width="30.8" height="3.2" rx="1.6" fill="var(--hill-mid)" />
          <rect x="18" y="35.2" width="12" height="3" rx="1.5" fill="var(--ink)" />
        </>
      )
    case 'scale':
      /* 體重計（俯視） */
      return (
        <>
          <rect x="9" y="10" width="30" height="28" rx="7.5" fill="var(--accent)" />
          <path d="M15 27a9 9 0 0 1 18 0z" fill="var(--snow)" />
          <path d="M24 27l4.4-6.4" stroke="var(--clay)" strokeWidth="2.4" strokeLinecap="round" fill="none" />
          <circle cx="24" cy="27" r="2" fill="var(--clay)" />
          <rect x="14" y="31.2" width="20" height="3" rx="1.5" fill="var(--hill-far)" />
        </>
      )
  }
}

export default function EmptyNote({ art, children }: { art: EmptyArt; children: ReactNode }) {
  return (
    <div className="empty-note">
      <span className="empty-ico" aria-hidden="true">
        <svg className="art" viewBox="0 0 48 48">
          <Art art={art} />
        </svg>
      </span>
      <p>{children}</p>
    </div>
  )
}
