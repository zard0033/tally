---
title: "lesson-decide-meal 吃什麼取代幫我想的三條通則（2026-12-09）"
tags: ["decide-meal", "e2e", "mutation", "v2.187"]
created: 2026-12-09T12:55:51.282Z
updated: 2026-12-09T12:55:51.282Z
sources: []
links: []
category: pattern
confidence: medium
schemaVersion: 1
---

# lesson-decide-meal 吃什麼取代幫我想的三條通則（2026-12-09）

# lesson-decide-meal 吃什麼取代幫我想的三條通則（2026-12-09）

1. **底部列多一顆鈕，先 grep e2e 裡用座標探測的測試。** interaction.spec「底部列浮起」用 `elementFromPoint((tabbar.right + cta.left)/2)` 驗空白不攔點擊，新的「吃什麼」正好坐在那個點上。這條不在 smoke 裡，`e2e:affected` 雖然判 FULL，本機照規則只跑 smoke，結果是 review 才抓到；沒抓到的話 CI 會紅、不部署。動到底部列或任何浮起元件時，先 `grep elementFromPoint e2e/` 找出受影響的測試單跑。
2. **「推不出來」的原因不只一個，灰格的字要照實際卡住的那一步寫。** 候選有三道過濾（拿掉這一餐已有的 → 只推同一家 → 避開別餐吃過的店），n=0 時一律寫「今天吃過」是錯的。`helpCandidates` 回傳每一步的結果，用它分原因（`offWhy`），而且要先確認那一類根本有沒有吃過（沒吃過回 null，不然會誤報「已經在這一餐」）。
3. **fixture 剛好已經照目標順序、剛好同一種拼法，排序與摺疊的 mutation 就活得下來。** kindTiles 換成照吃的先後、shopGroups 不 foldKey、leadFood 沒有 fallback，三個 mutation 原本全綠；補「吃的先後跟類型順序相反」「同一家兩種寫法」「第一樣沒分類」三條才紅。寫排序／正規化的測試時，故意讓輸入的順序與寫法跟答案不同。

