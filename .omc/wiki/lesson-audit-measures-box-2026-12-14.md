---
title: "lesson-audit-measures-box 盤點量外框會誤報觸控區與遮擋（2026-12-14）"
tags: ["ui-audit", "e2e", "measurement"]
created: 2026-12-14T06:30:16.623Z
updated: 2026-12-14T06:30:16.623Z
sources: []
links: []
category: pattern
confidence: medium
schemaVersion: 1
---

# lesson-audit-measures-box 盤點量外框會誤報觸控區與遮擋（2026-12-14）

# lesson-audit-measures-box 盤點量外框會誤報觸控區與遮擋（2026-12-14）

- v2.194 的 5 個 bug 裡，F25（最後一列被底部列蓋住）與 F28（觸控區 36px）是盤點量錯：觸控區由 `::before` 撐到 44，量 `getBoundingClientRect` 只看得到 36 的外框；遮擋是在還沒捲到底時量的，捲到底實際留 28–37px。
- 通則：觸控區用 `elementFromPoint` 在按鈕外緣內外各探一點＋讀 `::before` 的 computed 尺寸；遮擋要在使用者會停的捲動位置量（捲到底）。盤點報告的數字先照這兩條複驗再開修。
- 修之前先確認舊測試有沒有已經鎖住（F25 已有一條），有就補「為何量錯」進 DESIGN，不硬改 CSS 去配合錯的量測。

