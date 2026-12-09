---
title: "lesson-module-removal 整個模組移除與換測試對象的五條通則（2026-12-07）"
tags: ["removal", "e2e", "flaky", "spring-sheet"]
created: 2026-12-07T10:00:00.000Z
updated: 2026-12-09T02:00:00.000Z
sources: []
links: ["e2e-reference.md", "lesson-flaky-root-cause-2026-11-03.md", "lesson-spring-sheet-spring-sheet-2026-10-16.md"]
category: pattern
confidence: high
schemaVersion: 1
---

# lesson-module-removal 整個模組移除與換測試對象的五條通則（2026-12-07）

v2.182 把訓練模組整個拿掉（訓練改在 openGym 記），刪了約 360 個檔、app.css 少 700 行。

1. **刪之前先把資料搬走、驗過對方吃得進去**：全部六張表的 JSON 備份和目標 app 的匯入檔（Hevy CSV）都放在 repo 外。動作名稱要先對過目標 app 的對照表（openGym 的 `HEVY_TITLE_MAP`），對不上的會變成對方的自訂動作。使用者說「匯不進去」，原因是點了只收 .json/.zip 的「Import backup」，該點的是「Import from another app」。交付匯入檔時要講清楚從哪個入口匯入。
2. **用 class 差集找死 CSS 會漏也會誤殺**：「HEAD 時被刪的檔用過、現在 src 沒人用」的 class 才算死。這樣算會漏掉 `.set`、`.ex` 這類通用短字，要另外 grep 補刪；第三方元件在執行時才加的 class（`recharts-*`）會被誤判成死，要排除。e2e 裡塞探針元素讀 computed style 的測試（`motionProbes`、視覺規則），CSS 刪了之後它們照樣在找舊 class，要用被刪的 class 名 grep `e2e/`。
3. **偶發紅換了測試對象後變成穩定紅，是查清原因的機會，別放寬斷言**：spring-sheet「開啟中點一下把手」原本列在偶發清單、原因未查。改用比較高的記一筆 sheet 後，6 次紅 5 次。用 `MutationObserver` 記下 style 寫入的時間軸，看到點擊時 y 是負的（開啟 spring 衝過頭），接回 0 的條件只看 `y > 0.5`，真因就找到了。量「卡在多少」時取絕對值會把負號藏起來，例如 9.79 其實是 -9.79。
4. **motion 的放手速度是用幀時間戳算的，Playwright 的 `page.mouse` 會被重繪拖慢**：每一步都要等頁面畫完，sheet 一重，幀就拉到約 180ms，輕甩只量得到約 200 px/s。測速度門檻時改在頁面內送 pointer 事件：先送一小步讓拖曳開始，下一幀一次跳一大段，讓「每幀位移÷幀長」在慢機器上也過門檻；總位移仍要低於只靠位移就會關的比例。
5. **移除模組的收尾要掃文件，不只掃程式**（2026-12-09）：v2.182 部署兩天後，公開的 README 還在介紹健身功能、NOTICE 指向不存在的圖檔資料夾、DESIGN 還有純訓練的規則。用模組的中英文詞 grep 全部 tracked `.md`，再核對文件裡寫到的路徑、套件、class 是否還存在。
