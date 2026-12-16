---
title: "lesson-today-sticker 今日頁換樣式的三條通則（2026-12-16）"
tags: ["motion", "layout", "inert", "focus", "e2e", "v2.197"]
created: 2026-12-16T03:13:37.433Z
updated: 2026-12-16T03:13:37.433Z
sources: []
links: []
category: pattern
confidence: medium
schemaVersion: 1
---

# lesson-today-sticker 今日頁換樣式的三條通則（2026-12-16）

# lesson-today-sticker 今日頁換樣式的三條通則（2026-12-16）

1. **列的外框在切換狀態時當場變高，又掛了 motion 的 `layout`，就會被縮放。** 展開編輯時外距、色帶、店家行讓列高 45→63 一次跳，`layout` 當成改大小，整張卡從 scaleY 0.71 拉回；同時 motion 量自動高度量到被壓過的值，結尾再跳 29px。只要位移的列用 `layout="position"`，會變高的零件跟展開區用同一個時長一起長。
2. **設 `inert` 或提早還焦點，會讓原本丟掉的輸入變成存檔。** 舊寫法等卸載才處理焦點，React 移除輸入框時不跑 `onBlur`；改成收合當下移焦點後 `onBlur` 會跑，「份數清空」就被正規化成 1 存進去。動焦點時機要連帶檢查每個 `onBlur` 對空白、0、打錯字怎麼處理。
3. **斷言可能鎖著違反規格的畫面。** 「超 N」的 e2e 斷言它是紅字，spec 寫不轉紅；全綠、兩輪審查都沒抓到，拿 spec 逐條對畫面的功能驗收才抓到。改版時舊斷言要先對新規格，不能只看綠不綠。

