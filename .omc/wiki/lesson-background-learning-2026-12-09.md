---
title: "lesson-background-learning 背景推斷寫入要等輸入讀齊（2026-12-09）"
tags: ["lesson", "supabase", "background-write"]
created: 2026-12-09T02:39:56.705Z
updated: 2026-12-09T02:39:56.705Z
sources: []
links: []
category: pattern
confidence: medium
schemaVersion: 1
---

# lesson-background-learning 背景推斷寫入要等輸入讀齊（2026-12-09）

App 自己從歷史資料推斷、背景寫進資料庫的東西（v2.184 學店類），如果寫入是「已有的列不覆蓋」，錯一次就永久錯。推斷用到的每個來源都要確認讀完且成功才寫；讀取中、讀失敗一律當「不知道」、這次不寫。只檢查要寫的那張表讀到了不夠，推斷的輸入（近 60 天紀錄）也要檢查。

測法：stub 讓那個來源回 500，斷言沒有寫入；拿掉條件要轉紅。
