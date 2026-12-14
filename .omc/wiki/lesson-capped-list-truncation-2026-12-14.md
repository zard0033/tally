---
title: "lesson-capped-list-truncation 有上限的清單靠正規化截斷，就等於悄悄刪使用者的選擇（2026-12-14）"
tags: ["portion-mods", "review", "v2.193", "mutation"]
created: 2026-12-14T03:04:37.558Z
updated: 2026-12-14T03:04:37.558Z
sources: []
links: []
category: pattern
confidence: medium
schemaVersion: 1
---

# lesson-capped-list-truncation 有上限的清單靠正規化截斷，就等於悄悄刪使用者的選擇（2026-12-14）

# lesson-capped-list-truncation 有上限的清單靠正規化截斷，就等於悄悄刪使用者的選擇（2026-12-14）

出處：段 3b（v2.193）自己加選項，push 前 review M1。

1. **資料庫的上限擋不住這種錯。** `intake.mods` 有 `cardinality <= 12` 的 check，`normalizeMods` 也會截到 12，所以 DB 從來不會拒絕寫入。可是使用者點了第 13 個選項，`normalizeMods` 照優先序丟掉的是**另一個**已選的代碼（滷味挑滿料後在今日頁點「起司」，牛肉片不見、913→838 卡），而且照樣 PATCH。正確做法是在每個會「多一個代碼」的按鈕上停用（`addBlocked`），單選組內換格、「沒調」那格、已選的不擋。
2. **新增一種代碼會讓舊的上限第一次被碰到。** 3b 之前只有挑料碰得到 12；自訂選項一加，內建的配料、加主菜也碰得到了。加新代碼來源時，要把所有既有的加入路徑（內建多選、單選、挑料、調味、照上次、AI 改用）重新對一次上限。
3. **mutation 存活的測試要補一個不在上限邊上的案例。** 「飯量不吃自訂倍數」原本的測試白飯剛好撞到 250 g 上限，兩種寫法數字一樣，mutation 存活；補一個碳水 82 g（低於上限）的案例才變紅。

