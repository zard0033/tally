---
title: "lesson-stub-no-persist 寫入後的畫面測不到：stub 不落地的盲區（2026-12-11）"
tags: ["e2e", "stub", "mutation", "段 3a"]
created: 2026-12-11T09:22:34.088Z
updated: 2026-12-11T09:22:34.088Z
sources: []
links: []
category: pattern
confidence: medium
schemaVersion: 1
---

# lesson-stub-no-persist 寫入後的畫面測不到：stub 不落地的盲區（2026-12-11）

# lesson-stub-no-persist 寫入後的畫面測不到：stub 不落地的盲區（2026-12-11）

v2.192 段 3a：改店名存完會跳回目錄（M1）。e2e 全綠，因為 stub 收了 rpc 卻不改資料，重讀還是舊店名，「存完停在哪」根本沒被測到；是 code review 讀碼才抓到。

通則：
1. 「寫入 → 重讀 → 畫面依新資料決定去哪」的流程，stub 要能落地那次寫入（v2.192 加 `renamePersist`、`refreshFailAfterRename`），否則只驗得到「有送出」。
2. 寫入跟重讀之間會多 render 一次，看「東西不見了就退回」的 effect 要在寫入期間停判（`storeWriting` 用 try/finally 釋放）。
3. mutation 紅了要看錯誤行：mutation 讓 tsc／build 失敗也會整條紅（H5、I1 都踩過），那是假紅，換能編譯的寫法重驗。
4. 測試資料太小會讓斷言恆真：捲到底不被 FAB 蓋住，一頁放得下的 fixture 永遠過（換成多 10 家店的 fixture 才紅）。

