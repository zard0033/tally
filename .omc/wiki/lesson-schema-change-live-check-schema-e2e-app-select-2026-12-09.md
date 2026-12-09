---
title: "lesson-schema-change-live-check 改 schema 後 e2e 驗不到，要把 app 的 select 對線上實跑（2026-12-09）"
tags: ["supabase", "schema", "verification"]
created: 2026-12-09T09:15:39.354Z
updated: 2026-12-09T09:15:39.354Z
sources: []
links: []
category: pattern
confidence: medium
schemaVersion: 1
---

# lesson-schema-change-live-check 改 schema 後 e2e 驗不到，要把 app 的 select 對線上實跑（2026-12-09）

# lesson-schema-change-live-check 改 schema 後 e2e 驗不到，要把 app 的 select 對線上實跑（2026-12-09）

e2e 的 fetch 全 stub，欄位改名、刪欄、外鍵行為改變它都看不到。刪 `foods.archived` 時的做法：

1. 刪欄前先查依賴：`pg_indexes`、`pg_policies`、`pg_proc.prosrc`、`pg_views.definition` 對欄名做正則，0 筆才刪；欄位資料全是預設值才能保證「還原＝add column」無損。
2. 刪在 `begin … commit` 裡，交易內斷言筆數不變、欄真的消失。
3. 驗讀取查詢：把 `api.ts` 的 select 字串逐條改成 REST GET，用 secret key（只 GET，不寫）打線上，因為 anon 會被 RLS 擋成空陣列、看不出內嵌關聯有沒有壞。重點看兩件事：回 200（欄位存在），以及 `foods(...)` 內嵌在 `food_id` 為空的紀錄上回 null、其他列都帶得到（外鍵改成 `on delete set null` 後內嵌仍可用）。
4. 寫入路徑（trigger、批次插入）要在搬資料當下驗，刪欄這次不重跑。

腳本放 `~/.claude/scratch`，不進 repo；key 從 `.env.local` 讀、不印。

