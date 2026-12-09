---
title: "lesson-category-rename 改類型清單的三條通則（2026-12-09）"
tags: ["categories", "deploy", "migration", "read-label"]
created: 2026-12-09T11:46:11.282Z
updated: 2026-12-09T11:46:11.282Z
sources: []
links: []
category: pattern
confidence: medium
schemaVersion: 1
---

# lesson-category-rename 改類型清單的三條通則（2026-12-09）

# lesson-category-rename 改類型清單的三條通則（2026-12-09）

v2.186 把類型 13 → 16（其他正餐改其他、滷味／鹽水雞併小吃、拆出水餃鍋貼／鍋物／熱炒燒烤）時 review 抓到的。

1. **換版空窗會把「錯的 fallback」永久寫進 DB**：前端 `normalizeCategory` 把清單外的值收成 fallback 再寫回（api.ts 補判寫入），補判只碰 `category is null`。所以「新前端＋舊 read-label」或「舊 PWA＋新 read-label」期間新增的食物會被寫成 fallback、之後沒有流程會修。順序：push → CI 綠部署 → 立刻 `supabase functions deploy read-label` → 確認手機設定頁版本號 → 才跑搬資料。
2. **搬資料 SQL 照 id 改完，再用舊值收尾**（`where category = '舊值'`），foods 與 intake 都做（intake 不限 `food_id is null`）；最後的檢查查詢要看到舊值 0 列。名單是某一刻撈的，空窗與之後新增的不在裡面。
3. **兩支提示詞（CLASSIFY、ESTIMATE）的界線字句沒有測試互相比對**，只有清單字串與 spec 逐字被鎖；改界線要兩支一起對著讀。規則有衝突時（炸物歸速食 vs 臭豆腐歸小吃）要寫明誰優先。

另：清單裡已沒有斜線，`listedCategory`／`toCategory`／估一筆解析的半形斜線轉換一併拿掉。

4. **`supabase db query --yes` 吃整段多語句（begin…commit）會回 `rows: []` 卻一筆都沒改**。搬資料一句一次、每句 `returning id` 數筆數，跑完再唯讀回讀（v2.186 第一次就是這樣落空，回讀才發現）。
