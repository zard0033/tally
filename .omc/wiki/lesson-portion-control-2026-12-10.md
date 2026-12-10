---
title: "lesson-portion-control 換掉常用控件的兩條通則（2026-12-10）"
tags: ["tally", "ux", "react"]
created: 2026-12-10T15:41:17.595Z
updated: 2026-12-10T15:41:17.595Z
sources: []
links: []
category: pattern
confidence: medium
schemaVersion: 1
---

# lesson-portion-control 換掉常用控件的兩條通則（2026-12-10）

1. 換輸入控件前先查實帳的值分布。份數膠囊原本只打算放 半／1／1½／2／3，查到非 1 份的 64 筆裡有 33 筆落在外面（1.2、0.7、按顆算的 12、14），才補「其他」與顆數那組。
2. 元件內的 helper 用到後面才宣告的 const，`tsc -b` 與 build 不會抓，畫面整頁白掉；新畫面路徑要有 e2e 實際走到（v2.189 吃什麼搜尋就是 e2e 抓到的）。
