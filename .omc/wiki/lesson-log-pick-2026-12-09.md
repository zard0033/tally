---
title: "lesson-log-pick 預選式清單的三條通則（2026-12-09）"
tags: ["log-sheet", "preselect", "v2.188", "lesson"]
created: 2026-12-09T15:31:28.257Z
updated: 2026-12-09T15:31:28.257Z
sources: []
links: []
category: pattern
confidence: medium
schemaVersion: 1
---

# lesson-log-pick 預選式清單的三條通則（2026-12-09）

# lesson-log-pick 預選式清單的三條通則（2026-12-09）

v2.188 記一筆從「＋ 開關列」改成「頂端卡預選一個、記下寫已加＋卡上」。

1. **送出鈕預設就有東西時，每條「狀態變了」的路都要問：卡上那樣還該不該在。** 預選規則「已加非空就不預選」是為了防多記，但搭配卡因卡上那樣才出現、點了又讓已加非空 → 卡上主餐消失、只記到飲料（review H1）。解法：使用者對卡有任何動作（改份數、加搭配）就把選擇釘住（`chosen`），規則只管「沒人動過」的預選。
2. **「已加」的比對鍵要全站一致。** 框空時用 pickKey、搜尋與吃什麼用 food id，同一樣東西從不同入口加會被當成兩樣、重複記（review M1）。新寫一個「已加」判斷前先 grep 現有的。
3. **按鈕會送出「畫面上看到的選擇」時，輸入還沒反映到清單（IME 組字、useDeferredValue 晚一拍）要停用送出。** 用 `disabled` 而不是 handler 裡 return：Playwright 的 click 會等 enabled，不會變偶發紅。

另：Python 改 CRLF 檔，換行只在一個地方轉，否則變 `\r\r\n`（見全域 windows-shell-ledger）。

