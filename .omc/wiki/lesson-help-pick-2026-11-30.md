---
title: "lesson-help-pick 推薦卡試算的三條通則（2026-11-30）"
tags: ["log-sheet", "suggestion", "review", "testing"]
created: 2026-11-30T06:00:00.000Z
updated: 2026-11-30T06:00:00.000Z
sources: []
links: ["lesson-meal-suggest-v2-2026-11-10.md", "lesson-controls-and-asks-2026-11-25.md"]
category: pattern
confidence: high
schemaVersion: 1
---

# lesson-help-pick 推薦卡試算的三條通則（2026-11-30）

記一筆第二段「幫我想」（v2.168）push 前 review 抓到的，加上 mutation 檢查時自己踩的坑。

1. **試算要用跟「按下去」同一套成員判定**：「剩多少卡」已經扣掉這一餐加的東西，排序卻拿整組熱量去比，「就吃這個」又只加還沒有的那幾樣——同一樣被算兩次，卡上寫「超 180 卡」、按下去其實只加 70 卡。推薦、理由、排序、執行動作要吃同一份「會真的加進去的」清單（`withoutFoods`），成員判定也要同一把尺（同一個食物，不看記成什麼品名店家）。
2. **畫面上「選中哪一個」記身分不記位置**：清單每次 render 從會變的輸入（剩的熱量、今天的紀錄）重算，記陣列位置的話清單變短就超出範圍、整頁崩，重排就兩組撞同一個。記 key，每次照現在的清單解析，找不到就退回預設。
3. **mutation 每輪先確認檔案真的變了**：改動腳本開檔失敗（Git Bash 的 `/d/...` 路徑給 Windows Python）時測試照舊全綠，看起來像「測試沒抓到」；mutation 讓 import 變成沒用到時 tsc 擋 build、e2e 起不來，也不是測試抓到。每輪 `cmp` 確認有改、看測試真的跑起來再判讀。
