---
title: "lesson-delete-invalidates-caches 刪資料要連持有該 id 的快取一起失效（2026-12-09）"
tags: ["tally", "delete", "cache", "postgrest"]
created: 2026-12-09T06:15:34.643Z
updated: 2026-12-09T06:15:34.643Z
sources: []
links: []
category: pattern
confidence: medium
schemaVersion: 1
---

# lesson-delete-invalidates-caches 刪資料要連持有該 id 的快取一起失效（2026-12-09）

# lesson-delete-invalidates-caches 刪資料要連持有該 id 的快取一起失效（2026-12-09）

來源：段 2 乙（封存改真刪）push 前 review。

1. **封存改真刪後，原本靠「列還在」成立的假設都要重查。** 封存時外鍵永遠過；真刪後，任何還握著舊 food_id 的快取（今日頁常吃／上次建議的回看資料）按「加入」都會被外鍵擋。刪除成功的那一刻要失效所有持有該 id 的快取，e2e 用 stub 固定回看資料，所以鎖「刪除後有重撈」，不鎖重撈的內容。
2. **postgrest-js 批次 insert 缺欄送 null，不走欄位預設。** columns 取所有列的聯集，缺的送 null，所以 not null 且有預設的欄位（intake.mods）在「部分列有、部分列沒有」時整批 23502。修法：混合時才補空陣列，沒混合就原樣（不動既有的送出內容，現有 e2e 斷言送出 body）。線上 596 筆資料沒有混合批次可驗，只靠讀套件原始碼與單元測試。
3. **離開頁面才送的刪除失敗沒有畫面可顯示**，至少留 console.warn，不靜默吞。
4. **部署與搬資料之間的空窗**：新版不篩封存時，這段時間舊食物會冒出來，所以部署後確認手機換版就立刻搬，間隔要短。

