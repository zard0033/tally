---
title: "e2e-reference 各 spec 涵蓋範圍、偶發紅清單、歷次跑測紀錄"
tags: ["e2e", "flaky", "跑測紀錄"]
created: 2026-11-02T01:46:40.000Z
updated: 2026-11-11T14:30:00.000Z
sources: []
links: []
category: reference
confidence: medium
schemaVersion: 1
---

# e2e-reference 各 spec 涵蓋範圍、偶發紅清單、歷次跑測紀錄

2026-11-02 從 CLAUDE.md 搬來（原本全塞在一條 bullet，每個請求都要載一次）。跑測規則留在 CLAUDE.md，這頁放會隨版本變動的細節。**每輪跑測的紀錄寫在這頁「歷次跑測紀錄」最上面，不要寫回 CLAUDE.md。**

條數一律用 `npx playwright test --list` 實測，這頁的數字都是當時的快照。

## 偶發紅清單

再紅先對這張表；不在表上的先對乾淨基線驗，別直接當偶發放過。

| 條目 | 已知狀況 |
| --- | --- |
| `food-library`「sheet 的底緣吃 --kb」（:306）、「sheet 的 top 吃 --vvtop」（:438） | 只在 CI 紅、重試就過，本機沒紅過。:306 是 2026-12-09 v2.187 shard 2 差 1px（期望 300、拿到 299，`Math.round` 兩個次像素位置相減），v2.187 沒碰 sheet 定位；:438 是 2026-12-04 v2.179 第一次。都是 Linux runner 的高度類斷言，先當環境差；同一條再紅兩次以上才查（可改成容差 ±1）。 |
| `daily-goal`「切分頁會收掉失敗的錯誤，之後別欄失敗再補上也收得掉」 | **已查明、v2.172 修掉（2026-12-01）**：不是存檔失敗，是點擊被吃掉。v2.169 CI trace 逐格畫面：點「自訂」後 58ms 點「自動」，分段控制的白塊（`.seg-thumb`，「自訂」的子節點）正從「自動」滑過去；按住的「自動」因 `:active` opacity 自成一層、被白塊蓋過，放開落在白塊上＝按下放開不同顆，不發 click，畫面停在自訂（`#g-protein` 不在→selectOption 逾時）。修法 `.seg-thumb { pointer-events: none }`，`daily-goal`「分段控制的白塊不攔點擊」守（修前紅）。之前「failNextPatch 打中排隊的切回自動」的猜測錯：這條路徑自訂欄是空的，根本沒送 PATCH。**再紅就是新原因。** |
| `tally.spec`「填份量後直接按加入」（`.pick-bar-btn` 等不到 stable） | 2026-11-11 v2.125 本機 smoke（2 worker）紅 1 次，失敗後整份累積狀態連鎖紅（sheet 沒關、後面的點擊被攔）；同一份 code 單跑 tally.spec 綠、再跑一次 smoke 55 全綠。改動（插圖前景改紙、踏腳石命中區）不碰記錄 sheet，推測是負載下 sheet 動畫落定慢、5 秒內按鈕沒穩；**假設，未對乾淨基線重複驗**。再紅就對 `914e754` 重複跑比次數 |
| `tally.spec` 復原提示條 `.undo-bar` 一族 | 2026-10-21 查過：headless WebKit 的 rAF 有些輪掉到 30Hz，220ms 退場動畫實測 258–440ms，寫死的 300／400ms 等待時過時不過。後半段改 `settle`（乘 2）後單 worker 重複 10 次全過；前半段 120–200ms 的等待沒動，再紅先看是不是同類。 |
| `interaction`「本機 session 格式認不得…慢態有出口」 | 時紅時綠，原因未查。2026-10-16 stash 回基線也紅過，當輪判定與改動無關。2026-11-02 整檔跑紅一次（`載入中…` 沒轉成 `比平常慢`），單跑 8 次全過。**2026-11-04 紅率高很多**：乾淨基線 `1140e9f` 重複 16 次紅 8 次、餐建議那批改動重複 8 次紅 2 次，都紅在等 `比平常慢` 那句（`interaction.spec.ts:1007`，測試本體 :999：`page.clock.runFor(120_000)` 之後的斷言）。基線一樣紅，與那批無關；原因未查。**2026-11-12 本機幾乎必紅**：乾淨基線 `8a7daec` 2 worker ×4 紅 2、1 worker ×8 紅 8；v2.132 那批 4＋8＋3 次全紅——兩邊一樣，不是改動造成。CI 靠重試才過（同日 3367c86 全綠）。使用者 2026-11-10 說先不查。 |
| `spring-sheet`「開啟中點一下把手」 | **已查明、v2.182 修掉（2026-12-07）**：開啟 spring 會衝過頭到負值（-2～-10px）再回來；點在那一段時 motion 停住動畫，`SpringSheet` 放手後接回 0 的條件只看 `y > 0.5`，負值不接，sheet 就停在頂端上方幾 px。改看絕對值。舊的「開始訓練」sheet 矮、多半在衝過頭之前就點到，所以只偶發；換成記一筆 sheet 後 6 次紅 5 次。**再紅就是新原因。** |
| `settings-nav`「三個入口都進得去」（從體重趨勢返回，lazy chunk）、「進次級頁收起底部列」 | 前者原因未查，單獨重複 20 次全過、整套才偶發；後者單跑 50 次紅 1 次（沒有查過原因的紀錄）。2026-11-02 兩條各紅一次，都是「從體重趨勢返回」，單跑各 8、15 次全過。推論（未驗證）：lazy chunk 在點擊途中載完，fallback 的返回鈕被真頁面換掉，那次點擊落空；基線 `efc1999` 也發生過，不是清理造成的。 |
| `food-library`「開啟 sheet 後焦點進到 sheet 裡」 | 原因未查。乾淨基線 `5ad1b89` 重複 16 次紅 4 次，該輪改動重複 12 次紅 1 次。 |
| `meal-suggest`「加入中切設定再切回…」、「sheet 寫入失敗：寫入中關不掉…」 | 2026-11-10 push 後全量（`da43c7b`，跑了 21.9 分鐘、比平常慢約 5 分鐘＝機器忙）各紅一次（15.2s、11.5s，前者紅在 `toHaveText`）。之後兩條各單跑 6 次、`meal-suggest` 整檔再跑一次全過。兩條都靠寫入延遲排時序，推論（未驗證）負載下等待逾時。**沒對乾淨基線重複**：只在全量負載下出現、單跑重現不了，對照不出差異；那批只改每日目標頁、設定頁一句副標與 `.goal-*` 樣式，沒碰餐建議的寫入與 sheet。原因未查。 |
| `meal-suggest`「「全選」命中區 ≥44×44…」 | 2026-11-10 餐建議第二版整檔跑紅一次，失敗細節被之後的單跑蓋掉、沒留下。之後單跑 8＋20 次、整檔再跑一輪全過（約 30 次紅 1 次）。**沒對乾淨基線重複**：這個重現率對照不出差異；這批沒動 `LogSheet` 與 sheet 的 CSS。測試量的是 spring 落定後的 `elementFromPoint`，推論（未驗證）跟負載下 sheet 還在微動有關。原因未查。 |
| `spring-sheet`「下滑手勢（慢拖、沒過門檻）：放手後 spring 回彈、sheet 還在」 | 2026-11-24 v2.165 CI shard 5 紅一次：「spring 應落定在 0」量到 153.6；重試過、本機 5 次全過。「動畫落定量得太早」類（CI 沒 GPU、幀率低）；再紅就把等落定改成輪詢 transform 到 0。 |
| `daily-goal`「切分頁會收掉失敗的錯誤，之後別欄失敗再補上也收得掉」 | 2026-11-24 v2.164 那次；**原因已查明並修掉，見上面同名那列（v2.172）**。 |
| `tally.spec`「Tally UI 回歸」→ 刪除的 undo 窗「刪除後焦點沒接到復原鈕，停在 BODY」 | 2026-11-24 v2.163 CI shard 6 紅一次、重試過；本機 3 次全過。斷言在 `settle(300)` 後量 `:focus`，屬「量得太早」類；要修就改成輪詢焦點（`expect.poll`）。 |
| `interaction`「慢請求在換日之後才失敗：不對正在看的這天彈別天的錯誤」 | 2026-11-24（週二）本機紅：`page.click('button.date-today-btn')` 等「回今天」鈕 stable 逾時 5 秒（element is not stable）。乾淨 HEAD 3 次紅 2、v2.162 tree 3 次紅 2，同比例→不是 v2.162 造成；同一天 CI（8cd2d2e，shard 3）一次就過，**只在本機紅**。往前切兩天在週二會跨週、日期列多一段換週動畫，推論是本機 WebKit 幀率慢讓按鈕持續位移，沒量時間線、原因未證實。跟上一列「日期快取 5」是不同條，別對錯。 |
| `interaction`「日期快取 5 — 慢請求…」 | 2026-11-02（週一）全量紅一次：點日期格前等元素穩定逾時 5 秒。單跑 12 次、整檔跑都過。週一往前一天會跨週要開月曆，多一段動畫，負載下可能逾時，這只是推論。 |

## 各 spec 涵蓋範圍

2026-12-07 v2.182 起 22 檔（快照，含各檔在測什麼；訓練相關的 training／analysis／recovery-foreground／rest-timer／sync-sheet／weight-suggest 已隨訓練模組刪除，舊說明在 git 歷史）：`daily-goal.spec.ts`＝每日目標 54 條（2026-11-04 `--list` 實測）：只送改動的欄位、改了就存與失敗退回、頁面關了才失敗要提示、連改與舊值競態、確認卡與改用、改回公式、四種狀態、自訂目標、NaN 不進畫面、iOS 等不到失焦時要主動存；`meal-suggest.spec.ts`＝餐建議 R、第二版與營養素條差 N 55 條（2026-11-10 `--list` 實測；第二版 5 條：晚餐依缺口挑與刪午餐換回常吃、換一個輪流與 sheet／加入跟著與紀錄變動回第一名、超 N 卡與命中區列高、單一候選無換一個、過去的日子不依缺口挑；目標用自訂目標釘死；改紀錄要 `intakePersist`，否則加入的列不會落地）：今日頁一鍵加入與復原、平日假日取來源、該餐已有紀錄、寫入失敗、連按、途中切日期或刪別筆、切分頁收窗、查詢失敗、加入後切明天的來源、sheet 建議段與全選、封存食物、同食物不重複、差 N 的顯示規則與字寬、待刪送失敗不寫、舊 GET 與舊預取丟棄、重撈不畫回已刪列、鎖與錯誤跨重掛、重撈失敗、段落順序、命中區、sheet 寫入中鎖住、待刪的 DELETE 已在路上、舊回應蓋掉 sheet 與就地編輯的新寫入（重抓）；開場一律用 `openAppAt` 釘日期，要走寫入後重撈的用 stub 的 `intakePersist`，要造舊 GET 或重撈失敗用 `__holdIntake`／`__failIntake`；`tally.spec.ts` 累積狀態的全份回歸（**偶發紅**：今日頁復原提示條 `.undo-bar` 一族，基線 `ddb5292` 單跑 10 次也紅 2 次，**2026-10-21 在已 push 的 `8dacb49` 單 worker 重複 6 次紅了 5 次（失敗點在「復原後提示條應該消失」「滑到底直接刪除」），同一天稍早的全量卻是綠的——所以不是這批改動造成**；原因已查（2026-10-21）：headless WebKit 的 rAF 有些輪掉到 30Hz，220ms 的退場動畫點完到消失實測 258–440ms，原本寫死的 300／400ms 等待時過時不過；後半段各步的等待改成 `settle`（乘 2）後單 worker 重複 10 次全過；前面的路徑（前半段 120–200ms 的等待）沒動，若再紅先看是不是同類；單跑重複的過濾字串用 `tally.spec`——寫 `tally` 會比對到 repo 路徑而把整套都跑進去）、`interaction.spec.ts` 47 條可單獨跑的互動路徑（含日期元件展開收合動效 6 條，含離線開機、登出分流、網路回來自動恢復、飲食頁底部列浮起與霧化帶不攔截、展開最後一列不被底部列蓋住、sheet 收合中的點擊不被 scrim 吃掉）、`vendor-autocomplete.spec.ts`、`meal-exit-animation.spec.ts`、`quota-warning.spec.ts`、`inline-edit.spec.ts`、`intake-detail.spec.ts`、`daily-goal.spec.ts`、`food-library.spec.ts`、`settings-nav.spec.ts`、`weight-trend.spec.ts`（體重趨勢頁：兩張圖與明細、範圍切換、7 日平均端點、十字線同步與讀數、各種空狀態與離線）、`form-macros-align.spec.ts`、**動效斷言不要逐幀（rAF）取樣**——機器忙時幀間隔會拖到 40–100ms，短動畫取不到中間幀而假紅；改讀 `getAnimations()` 的 delay、攔 `Element.animate`、用 `MutationObserver` 記 style 寫入，見 DESIGN v2.73；`spring-sheet.spec.ts`（自製 spring sheet，v2.182 起用記一筆 sheet 驗：開啟落定、第一幀不閃、四種關閉方式、下滑手勢三種結果、背景藏起來與焦點循環、減少動態、記一筆 sheet 辨識中鎖住關閉與焦點落在 sheet 本身、從餐別列下滑起手、點 chip 不被當成拖曳、鍵盤升起時頂緣留 12px、起手列 touch-action 接線；鍵盤位置桌面測不出，只能真機）、`service-worker.spec.ts`（SW 行為與離線冷啟動實測毫秒數，自己在 5502 起 preview 並真的關掉它，不吃 stub，用 `serviceWorkers: 'allow'`；其餘 spec 由 playwright.config 的 `'block'` 擋掉 SW）。

## 歷次跑測紀錄

2026-12-07 v2.182 移除訓練模組（本機，push 前）：`--list` 467 條 22 檔（刪 7 個 spec＋`seeded.ts`；smoke 58→33 條）。vitest 35 檔 904、lint、tsc、build 過。改過的 spec 第一輪 126 過 6 紅：4 條是測已刪的東西（Gym visual 著作權、組數值按下縮放、動作卡副標與進度點探針）→ 刪 2 條、2 條只留飲食端的探針；2 條 `spring-sheet` 改用記一筆 sheet 後穩定紅：「開啟中點一下把手」是 SpringSheet 真 bug（衝過頭 y<0 不接回，見偶發清單同名列與 wiki `lesson-module-removal`），「輕輕一甩」是量法（page.mouse 被重繪拖慢、motion 用幀時間算速度）→ 改頁內送事件。修後兩條 `--repeat-each=4` 8/8 綠；`e2e:affected` 判 FULL → smoke 33 過（95 秒）；spring-sheet＋interaction＋settings-nav 99 過；weekly-compare、weight-trend、tally 在第一輪已綠。截圖 393×745（今日頁、設定、週卡）看過，沒有黑色 fallback。**push 前 review（兩軸）抓到 daily-goal 23 條紅**：寫死的訓練起始日讓回推排除 10/12–11/08，e2e 用真實今天造資料，湊不滿天數（daily-goal 不在 smoke、這輪也沒跑到它，教訓：拿掉功能時要跑所有可能吃到它殘留規則的 spec，不只改過的檔）。使用者決定「訓練相關都移除」→「開始訓練後 28 天不用」整條拿掉，連帶 daily-goal 改 2 處（分頁剩兩顆 `nth(1)`、條件清單 3 條）。再跑：vitest 33 檔 885、smoke 33 過（2.2 分）、daily-goal＋weekly-compare＋weight-trend＋interaction＋settings-nav＋food-library 221 過 6 紅 → daily-goal 4 條修測試後過、interaction 2 條（undo 跨日期 2、日期快取 1）單跑即過，屬偶發清單同類。

2026-12-07 v2.181 沒做過的動作給起始重量（本機，未 push）：`--list` 715 條 29 檔。vitest 1533、lint、build 過；weight-suggest 12 過（改 2 條：沒做過的改斷言起點；新增 4 條：器械範圍與套用下限、當場修正、自建只給指引、沒填吃力程度提示）。`e2e:affected` 判 FULL（App.tsx）→ smoke 57 過 1 紅：`settings-nav`「三個入口都進得去」，偶發清單上、單跑過。mutation：vitest 三處（0.6 係數、四檔門檻、90 天窗口邊界）5 條紅；e2e 把體重門檻改成 9999（等於沒有身體資料）→ 起點 3 條紅、不靠身體資料的 2 條照綠。第一次 e2e mutation 寫成 `body={null}` 讓 `trainingBody` 變成沒用到、tsc 擋掉 build（webServer exit 2），不算數。review 修四處（空槓下限、剩 4+ 加兩格、只看前面的組、沒填不給起點）後：vitest 1535、weight-suggest 12、smoke 58 全過；三處新修 mutation 各紅 1 條。**CI（`1af7cc2`，run 47773913815）：8 份 714 過＋1 flaky＝715、已部署**（96／100／74／97／102／67＋1／89／89）；flaky 是 shard 6 `tally.spec`「Tally UI 回歸」（偶發清單上的今日頁一族，本批沒動今日頁）。

2026-12-04 v2.179 食品庫地基重做段 1＋條件字（`ba55e4f`，run 47306244890）：**8 份 710 過＋1 flaky＝711**、已部署。flaky 是 shard 2 `food-library:438`「sheet 的 top 吃 --vvtop」，這批只動搜尋邏輯沒碰 sheet 定位，第一次記到，再紅才查。本機 push 前：vitest 1501、smoke 58、log-sheet＋meal-vendor＋portion-mods 57 過；review 三輪 mutation 共 18 處全紅。`log-sheet`「故事二」原本偶發紅（打「711」那一刻還是常吃清單、兩列茶葉蛋撞 strict mode，strict mode 違規不重試），改成先 `toHaveCount(1)` 再取文字，重複 4 次過。**通則：清單會換內容的地方，先斷言條數再取單列文字。**

2026-11-23 v2.160 訓練分頁改版（本機 push 前）：vitest 1293；改版前 training.spec 147 條紅 29（首頁課表段、舊完成 sheet、空狀態字——都是結構換了，0 條刪除，全改走新流程並抽 helper `openRoutines`／`endWorkout`／`finishWorkout`）；修完 training 147、新檔 `training-home.spec.ts` 19（主對話重跑同樣 19 過）、rest-timer 34（＋1 條小條休息倒數）、interaction 64、analysis 17、spring-sheet 28、sync-sheet 14、recovery-foreground 1 全過；e2e:affected 印 FULL → `e2e:smoke` 55 過。新增 20 條都做 mutation（飲食提示「同一餐第二樣不提示」第一版測不到——提示比畫面晚到，改用 MutationObserver 記每個掛上的提示＋點心當屏障才紅得起來）。`e2e-affected.mjs` 表上加 training-home、FinishCelebration、TodayScene、trainingHome.ts。全量交 CI。

2026-11-23 v2.156 份量微調＋類型壓縮（本機 push 前）：vitest 1266；新檔 `portion-mods.spec.ts` 6 條；review 修正後 portion-mods＋meal-suggest＋intake-detail＋food-library＋estimate 154 過（修正前那批 146 過 2 紅＝寫入多帶 `mods: []`，改成沒調不帶）；smoke 55 過（修正前）。mutation：寫入不套微調 → 2 紅；拿掉今日頁後綴 → 紅（第一次拿掉 `{suffix}` 讓變數沒用到、tsc 擋 build，webServer 起不來、看起來像沒結果——mutation 要保持能編譯）。

2026-11-23 v2.155 來源併兩種＋按鈕區 B：第一次 CI（`cdf0a68`，run 45104459213）shard 2 **5 條真紅**（4 條食品庫類型斷言讀整段 `.sub`、多了粗估小標；1 條估一筆期望「食品庫」），沒部署；本機同樣紅了但 `| tail` 吃掉 exit code、只讀到 passed 行而漏看。修（類型名包 `.lib-cat-name`、期望改「食品庫・粗估」）後 CI（`3ab11e8`，run 45105775952）：**8 份 608 過、0 flaky**，已部署。本機 push 前：vitest 1249、smoke 55、food-library＋estimate 74 過；mutation（手打預設改粗估）→ 紅。

2026-11-22 v2.150 用詞＋v2.151 估一筆修正 CI（`ce6bb45`，run 45026166726）：**8 份 591 過＋1 flaky＝592**（＝585＋estimate 新 7 條）、已部署；flaky 是 shard 6 第 15 條 `tally.spec:37` 回歸（偶發清單復原條一族）。函式 read-label 先部署（`--use-api --no-verify-jwt --yes`，未登入打 estimate-fix 回 401 確認上線）再推前端。

2026-11-22 量 `openApp` 各段耗時（notepad 待辦 10，臨時 spec 序列跑 10 次、1 worker，本機）：中位數 **313 ms**＝裝 stub 5＋goto 121＋等外殼 132＋等首頁數字 56。以 2026-11-02 全量 415 條／14.4 分／2 worker 換算每條約 4.2 秒，openApp 只佔 7–8%，**不是瓶頸、不值得優化，待辦結案**；慢在各條本體（動畫落定、離線重試退避 7 秒等）。另：v2.150／v2.151 本機 push 前 smoke 55 過、estimate 20 過、vitest 1210 過；「慢態有出口」整套與單跑都紅（偶發清單：本機幾乎必紅、基線一樣），判與本批無關。

2026-11-24 v2.165 熱量看這一週 CI（`458be76`，run 45371701422）：**8 份 678 過＋1 flaky、burn-in 80 過、已部署**；flaky 是 shard 5 `spring-sheet`「下滑手勢（慢拖、沒過門檻）」spring 沒落定（量到 153.6，要 < 0.5），重試過；本機 `--repeat-each 5` 全過；v2.165 沒動 SpringSheet→環境差。本機：vitest 1379、smoke 55、受影響 341 條（1 紅＝本機限定那條）。

2026-11-25 v2.166 三小改 CI（`c16315d`，run 45540140898）：**7 份全過、shard 3 紅 1 條（重試也紅）、未部署**；紅的是新加的 `interaction`「今日頁天空比訓練頁矮 28px」，CI 量到今日 226.4、訓練 252.4（差 26，本機差 28）——兩頁天空裡的字不同，Linux 字型讓今日頁高 2px，是**斷言量了整塊含字的區塊**，不是功能壞。改量 `.sky` 的 padding-bottom（CSS `--band`）與 `.scene-hills` 的實際高度（TodayScene `BAND_H`）兩處，今日 20／訓練 48；兩個 mutation（今日 --band 改 48、BAND_H.today 改 48）各自會紅、改回後綠（review 指出只量 CSS 時改 BAND_H 抓不到）。通則：**高度斷言只量要守的那一截，不量裝著字的容器**。本機 push 前：vitest 1378、smoke 55、改到的 spec 163＋47。修正後 `7751381`（run 45543790395）：**8 份 692 全過、無重試、burn-in 5 過、已部署**。

2026-11-24 v2.164 一個框記一餐 CI（`879b178`，run 45351829826）：**8 份 676 過＋1 flaky、已部署**；flaky 是 shard 1 `daily-goal`「切分頁會收掉失敗的錯誤…」等 `#g-protein` 逾時 5 秒，重試過；本機 `--repeat-each 10` 全過。本機：vitest 1350、smoke 55、estimate 等 4 檔 75 條。

2026-11-24 v2.163 每日目標改版 CI（`740d063`，run 45330624873）：**8 份 664 過＋1 flaky、已部署**；flaky 是 shard 6 `tally.spec`「Tally UI 回歸」的「刪除後焦點沒接到復原鈕，停在 BODY」（固定 settle 300ms 後量焦點，CI 慢時量得太早），重試過；本機 `tally.spec --repeat-each 3` 全過；v2.163 沒動今日頁、v2.162 CI 首跑就過→環境差，不是回歸。本機：vitest 1339、smoke 55、daily-goal 等 5 檔 122 條。

2026-11-24 v2.162 記店家改版 CI（`c24669a`，run 45319875515）：**8 份 659 條全過、0 flaky、burn-in 75 過、已部署**；vitest 1323。本機：smoke 55 過、受影響的 spec 逐檔單跑全過；`interaction`「慢請求在換日之後才失敗」本機紅（乾淨 HEAD 同比例、CI 過，見偶發紅清單）。同日 hotfix `8cd2d2e`（估一筆別名店家）CI run 45309216795 全過。

2026-11-22 v2.149 CI（`1c72c9a`，run 44923372398）：**8 份 585 條全過、0 flaky、已部署**（`--list` 實測 585 條 23 檔＝577＋weight-trend 新 8 條）；burn-in 80 過。

2026-11-21 v2.149 體重趨勢講人話＋觸控（本機，autopilot）：weight-trend 20 過（新 5 條觸控、改 9 條用詞）；weekly-compare＋analysis＋recovery-foreground＋settings-nav 35 過；vitest 1197 過。`e2e:affected` 判 FULL（app.css、新檔 useChartHover）→ smoke 第一次只跑 **54 條全過**——**少一條不是過**：smoke.json 存的是測試標題原文，我改了 weight-trend 一條標題，-g 對不到、靜默略過。`scripts/e2e-smoke.mjs` 加檢查（標題對不到任何 spec 就 exit 1，實測會擋），清單改新標題後 55 過。**通則：數條數，不只看綠**。mutation 3 個（stale 過濾、讀數固定優先序、touchcancel）都紅；第一次做 mutation 時改到變數沒用到，`tsc -b` 擋下 build、e2e 一條沒跑，輸出看起來像「沒結果」，要改成能編譯的 mutation。

2026-11-20 v2.148 吃、練、體重並排（`fc1ca52`，run 44723223743）：**CI 8 份 577 條全過、0 flaky、已部署**（87＋75＋50＋85＋72＋64＋72＋72＝577＝上一輪 570＋新檔 `weekly-compare.spec.ts` 7 條）；burn-in 40 過、vitest 1197 過。本機 push 前：`e2e:affected` 判 FULL（app.css）→ smoke 55 過；weekly-compare＋weight-trend＋settings-nav 32 過。改到的既有測試一條：weight-trend「趨勢頁自己的請求失敗、但設定頁已經有資料」原本斷言整頁沒有「連不上伺服器」，新卡斷網時照實說連不上，改成只看體重卡與明細、另斷言並排卡說連不上。mutation 5 個（記完整判斷、打勾判斷、變化基準、實心門檻、體重排 band 比例尺）都紅。

2026-11-16 v2.145 訓練換皮（本機，push 前）：`--list` 571 條 22 檔（這輪沒加測試，掛點都沒動）。`e2e:affected` 判 FULL（app.css、useSkyEdge）→ smoke 55 過；另跑 training＋rest-timer＋weight-suggest 188 條，185 過 3 紅（training「點縮圖只放大不選取」「動畫載不到退成靜態縮圖」「有氧 sheet：標題是動作名稱」）。三條都碰不到這次的改動（加動作 sheet 的檢視器、有氧 sheet 本身），那一輪我同時在 PowerShell 跑 vitest；單跑 8 過、`--repeat-each=4` 12 過，重現不出來，判負載。**教訓：跑 e2e 時別同時跑 vitest**，CLAUDE.md 只寫了 build 與另開 e2e。vitest 1172 過。review 修正後重跑（沒有別的負載）：training＋rest-timer 180 條紅 1 條，又是「有氧 sheet：標題是動作名稱」；單跑 `--repeat-each=10` 10 過；再跑 training 整檔 147 全過。這條整檔三輪紅兩輪、單跑 14 次全過，抓不到穩定重現，CI（run 43821993989）571 全過、0 flaky，這條一次就過；**仍是觀察項**，再紅就要查（錯誤細節兩次都被下一輪的輸出蓋掉了，下次整檔紅要先把 test-results 拷出來）。smoke 55 過。

2026-11-15 v2.143 每日目標省心＋v2.144（估一筆關掉思考、sheet 焦點、有氧摘要、動作改名）（本機，push 前）：`--list` 571 條 22 檔。executor 跑 daily-goal 71、smoke 55、settings-nav＋tally.spec＋weight-trend＋meal-suggest 88、interaction 64 全過；我這邊 spring-sheet＋training＋food-library＋sync-sheet＋inline-edit 248 過、smoke 55 過；review 修正後 daily-goal＋spring-sheet＋settings-nav＋weight-trend 122 過 1 紅（我的修正擋掉了用公式時數字一樣的改用，修法錯、不是測試錯，改回後 daily-goal 71 過）、smoke 55 過。vitest 1172 過。mutation：焦點修正第一個 mutant 讓 opener 變成沒用到的變數、tsc 先擋，不算數，改成 `opener && null` 才紅在 inactive；review LOW「差 0 卡還能改用」補的 e2e 在 mutation 下沒紅，查出那一列在用回推時本來就不是按鈕——情境不存在，防護與測試都撤掉。**通則**：mutation 沒紅時先查情境存不存在，別急著補斷言；review 的 LOW 也要先查證再修。

2026-11-15 v2.141 時間軸＋「加進來」、v2.142 簡單記粗估三大（本機，push 前）：`--list` 565 條 22 檔。meal-suggest＋estimate＋interaction＋inline-edit＋meal-exit-animation 159 過 2 紅、重跑同樣 2 紅——interaction「踏腳石」與 meal-suggest「舊 GET 在 POST 之後」斷言從 sheet 加入後會進「載入中…」，這批刻意改成原地重撈（loadDay 會讓時間軸重掛、動畫跑不了），改成斷言不進載入態後 2 過；smoke 55 過；vitest 1160 過。新增 e2e 3 條（加進來 ×2、粗估列在 AI 估算後保留）。「加進來」第一版偵測恆假：新列是跟外層 `ul` 一起插進來的，`addedNodes` 只看最外層節點抓不到，要連子孫 `querySelectorAll`。mutation：initial 改 false、sheet 路徑 flashAdded 排到重撈後（都紅在 fadeIn）、改回 loadDay（紅在 pop）。**通則**：MutationObserver 找新掛上的元素，要搜 addedNodes 的子孫，不只看節點本身。

2026-11-15 v2.140 CI（run 43702330220）紅在 shard 3：interaction「v2.53 週列左右滑切週」——**每到星期日必紅、不是偶發**：測試假設從今天往下一週滑一定被擋下，但星期日的明天是下週一，app 照設計夾到明天（旁邊那條驗的就是這個）。改成星期日從明天起手。這批（重量建議）沒動週列，部署被這條擋住。**通則**：斷言「不動」的日期測試，要先想今天是星期幾／月底時會不會剛好越界。

2026-11-15 v2.140 重量建議用上 RPE（本機，push 前）：`e2e:affected` 247 過；review 修完 weight-suggest 8 過、smoke 55 過；vitest 1155 過。mutation 九項（RPE ≤7 加重、RPE 9 維持、降一格、取最後一組、熱身排除、改回兩次、同訓練兩筆不合併、降級看全部組、維持不寫重量）各自都紅。

2026-11-14 v2.139 拍照讀標示鈕套 AI 光暈（本機，push 前）：food-library＋spring-sheet 66 過（review 修完再跑一次 66 過）、smoke 55 過兩輪。純樣式、選擇器不變，沒有新測試；鍵盤焦點框另截圖確認看得到。

2026-11-14 v2.138 量法斷點（本機，push 前）：`--list` 560 條 22 檔。第一輪 smoke 55＋daily-goal／settings／weight-trend／meal-suggest 151 全過；review 修完再跑 smoke 55＋daily-goal／settings／weight-trend 90 全過。mutation：段號全 0（斷點失效）vitest 紅 4、e2e 紅 3；更新身體數據沒勾也帶欄位 → 紅；review 三項（窗口筆數扣斷點、跨度加總、改到 0 列報錯）各有單元測試。vitest 1144 全過。

2026-11-14 v2.137 回推四項＋趨勢頁計畫線（本機，push 前）：smoke 55 過；daily-goal＋settings＋weight-trend＋interaction＋meal-suggest 209 過 1 紅，紅的是偶發清單上的「慢態有出口」（本機幾乎必紅、基線一樣，這批沒動開機與 session），單跑 ×3 全過。中途抓到 19 條 daily-goal 紅：stub 用「select 不含 meal」認回推查詢，查詢多抓 meal 後被送去餐建議的 handler（見 lesson-state-text-to-visual ⑥）。mutation：baseline 四項各拿掉一項都紅、review 三項修正各還原都紅、拿掉計畫線 e2e 紅。vitest 1136 全過。

2026-11-14 v2.136 過場／下拉縫／整頁錯誤太陽（本機，push 前）：smoke 55 條全過；interaction＋meal-suggest＋service-worker＋settings 143 過（含新增「過場」兩條）。新增兩條做過 mutation：拿掉過場淡出動畫→兩條都紅；減少動態選擇器改回去→第二條紅（量到 0.22s）。全量交給 CI。

2026-11-14 v2.135 登入頁／開機／骨架（本機，push 前）：`e2e:affected --dry` 印 FULL → `e2e:smoke` 55 條全過（兩輪）；另跑受影響的 spec：interaction＋food-library＋analysis＋weight-trend＋service-worker 134 過 2 紅（開機慢態按鈕還在找 `.notice .action-btn`，漏改定位器，修後綠）、meal-suggest＋training＋estimate 217 過 2 紅（meal-suggest:676、:910：今日分頁整頁錯誤的「重試」移到底部後被「復原」膠囊蓋住，真 bug，地面多讓一個膠囊高度後綠）；修完重跑 interaction＋SW 70 過、那兩條 2 過。全量交給 CI。

2026-11-14 暖機上線（`95dc8c7`，run 43462942351）：551 條 8 份全過、1 flaky、已部署。暖機每份 2.5–4.5 秒。**各份第一條（無暖機兩輪 → 有暖機）**：meal-exit 5.0/5.3→2.9s（熱機 2.1）、sync-sheet:171 8.2/8.3→5.9s（4.0）、estimate:61 7.9/7.8→4.1s、training:3015 11.6/11.1→6.6s（6.6）、analysis:67 4.6/3.2→2.3s、intake-detail:48 3.5/2.2→1.4s、training:821 3.7/3.4→3.0s（1.5）；quota-warning:9 5.2→6.7s 是唯一沒變快的（只有一個點，未查）。冷啟動成本大多搬進暖機了，**機制仍未查明**（不是字型快取；推測是 WebKit 執行檔與磁碟快取）。flaky 是 `tally.spec:37` 復原條焦點（「刪除後焦點沒接到復原鈕，停在 BODY」），在 shard 第 15 條、不是冷啟動，屬偶發清單 `.undo-bar` 一族。

2026-11-14 容器上 main 第二輪（`2f59132`，run 43456770514）：**551 條 8 份全過、0 flaky，已部署**。SW spec 起不來的原因：preview 其實起來了（印出 `Local: http://localhost:5502`），是測試裡 `fetch('http://localhost:5502')` 連不上——推測 localhost 在容器裡同時解析成 ::1 與 127.0.0.1、vite 綁一個 fetch 連另一個；改成 preview 綁 127.0.0.1、測試也連 127.0.0.1 後 diag 與全量都綠。主 server（5501）也用 localhost 但沒事，因為 Playwright 的 webServer 檢查走 Node `http`、跟 vite 同一套解析。各份第一條（無暖機基線，第二次量）：meal-exit 5.3s、sync-sheet:171 8.3s、training:3015 11.1s、training:821 3.4s、estimate:61 7.8s——跟上一輪一致。下一步：globalSetup 暖機（`e2e/warmup.ts`，失敗只印 `::warning::` 不擋測試）上線後再量同一批。注意 diag 也有 `CI=true`，暖機上線後 diag 重現不了冷啟動。

2026-11-13 容器上 main 第一輪（`cd492e3`，run 43440639196）：7 份全過、0 flaky；字型快取命中；burn-in 選到 meal-exit:7 跑 5 次全過。**shard 5 的 `service-worker.spec` 8 條全紅（兩次都紅）：自己 spawn 的 preview（5502）15 秒內沒起來**，本機 8 條全綠，原因待 diag 查（preview 的輸出原本被 `stdio: 'ignore'` 吞掉，已改成帶進錯誤訊息）。冷啟動懲罰在容器裡還在、約小一半：shard 第一條 meal-exit 5.0s（排後面 2.1s）、sync-sheet:171 8.2s（4.0s）、training:821 3.7s（1.5s）、training:3015 11.6s（6.6s）——diag 那次看不到懲罰是探針先暖過機。

2026-11-13 CI e2e 根治（分支 `ci-e2e-hardening`）：統計 11-10 改雲端後 26 次 run（8 份×1 worker 之後 20 次）——紅 8 次＝5 次測試時序、2 次 apt 解析不到 ubuntu 鏡像（一條測試都沒跑）、1 次真 bug（interaction:901）；另有 9 次重試才過。**共同底層：shard 的前幾條跑在冷機器上**——每份 shard 第一條的耗時是同一條排在後面時的 2–5 倍（多 5–8 秒）：`meal-exit:7` 排第一 16 次 3.9–13.5s、排後面 2.3–3.1s；`sync-sheet:171` 第一 5–22s、平常 4s；`training:904` 4–13s、平常 2.3s。紅過抖過的 training:3067/3068、904–970 一帶都在 shard 開頭。裸 runner 上 apt 有跑 fontconfig trigger，所以不是字型快取沒建，冷啟動機制**未查明**。改成 Playwright 官方容器後 diag（run 43437585830，左滑 7 條×10）70 過、第一條沒有懲罰（2.2s vs 2.0s），**但 diag 先跑了探針可能已暖機，未證實**；合併後看 8 份 shard 第一條的耗時才算數，懲罰還在就加每個 worker 先暖機。本機用 rAF 燒主執行緒（每幀 25／50／80ms）模擬慢幀，左滑紅重現不出來，那個工具已拿掉。通則：**CI 偶發紅先看它在 shard 裡排第幾**（log 的 `✓ N e2e/…` 的 N），排前面的先懷疑冷啟動。

2026-11-13 `feat/one-line-meal` 估一筆（v2.134，未合併、函式未部署）：`--list` 551 條 22 檔。第一次全量 549 條 545 過 4 紅——全是本批造成：「估一筆『…』」列沿用了 `.add-food-row`，既有測試（inline-edit、spring-sheet、vendor-autocomplete×2）用那個 class 點「新增」撞嚴格模式；改成獨立的 `.est-row` 後重跑那幾檔全過。改流程（帶回清單、合併加入）後再跑全量 17.1 分鐘 550 過 1 紅，紅的是偶發清單上的「慢態有出口」。`estimate.spec.ts` 11 條 `--repeat-each=3` 33 過。mutation：不封存、重試不沿用 foodId 都轉紅。vitest 1115 全過；lint 0 error。**通則**：新元件沿用既有 class 拿樣式前，先 grep e2e 有沒有拿那個 class 當選擇器——撞了就是嚴格模式紅，而且分散在好幾個檔。

2026-11-13 push 前全量（v2.133 App 圖示換成樣張 A，`?v=6`→7；動到 `vite.config.ts`（只改註解）＋precache 的圖示資產，屬例外清單，所以 push 前跑）：`--list` 540 條 21 檔，18.3 分鐘，539 過 1 紅。紅的是 `interaction`「慢態有出口」，偶發清單上、本機幾乎必紅、基線一樣，使用者說先不查。這批沒動登入與 session 路徑，判定與本批無關。push 前：`npx vitest run` 1056 全過（31 檔，PowerShell）；`npm run lint` 0 error；build 含在 e2e 裡。

2026-11-11 push 後全量（`c769ce8`，v2.127–v2.129）：541 條 8 份全過、0 偶發。之前三輪全紅都是環境：runner 解析不到 `*.ubuntu.com`（azure 鏡像、官方鏡像都一樣，GitHub 狀態頁沒公告），8 份卡在 apt 裝字型，最多 1 份撐過去；workflow 改成 apt 前把 `/etc/resolv.conf` 換成 1.1.1.1／8.8.8.8 就好了。撐過去那 1 份測出真紅：`interaction:901` 在讀取一次失敗就拋（v2.128）後，開機「載入中…」一閃而過、Linux CI 量不到——本機量得到，**本機綠不代表 CI 綠，動到時序的改動要找「斷言中間態」的測試**。

2026-11-11 v2.128（冷啟動不等重試、全站 AI 一份設定、設定頁 AI 段，未跑全量、未推）：vitest 1058 過；build、lint 過。`meal-suggest`＋`settings-nav`＋`service-worker`＋`quota-warning`＋`inline-edit` 104 過、`training`「連不上伺服器」1 過、smoke 55 過（smoke 第一輪紅 1：`tally.spec` 的「零真實網路請求」把 stub 接住的 read-label 額度查詢也算進去，改成排除 read-label）。冷啟動（token 有效）e2e 實測 7644 ms → 334 ms，門檻 12 秒收到 3 秒。mutation：vitest 6 處（辨識只用校準過的、白名單、額度欄位驗型別、credits 嚴格 true、log 遮 key、空白辨識串）都紅；e2e 3 處（拿掉 `rest.retry=false` 回到 7.6 秒、分類不帶 model、寫入後重撈不重試）都紅；**第一次「分類不帶 model」的 mutant 讓 tsc 擋掉 build、測試根本沒跑，不算數**，改成能編譯的寫法才得到真的紅。**陷阱：關掉 postgrest-js 退避重試後，靠「等 7 秒退避」的斷言會變成量不到中間態**（weight-trend 的骨架斷言拿掉）。新 stub 開關 `__dropIntake`（下一次當日清單查詢斷一次網）、`__credits`、`__readLabelModels`。訓練頁同步的 1 秒重試沒有 e2e 守。

2026-11-11 記一筆 sheet 依類型分組（v2.127，未跑全量）：`npx vitest run` 1046 過；build、lint 過；`e2e:affected --dry` 印 FULL。`meal-suggest`＋`quota-warning`＋`inline-edit` 85 過、`training` 寫入失敗 2 過、smoke 55 過（review 修正前後各跑一輪，兩輪都綠）。新增 e2e 1 條（分組、組序、徽章、收合、搜尋不分組、早餐不提示、換餐別收回）。mutation：vitest 7 處（沒歷史不收、次數排序、這一餐吃過的不收、早餐不提示、只收餐點類型、最早那餐，第 3 處第一次**活下來**——fixture 晚餐和早餐的類型剛好不重疊，補一條重疊的才紅）；e2e 1 處（拿掉徽章）紅。**陷阱：`openApp` 不釘時鐘，sheet 的預設餐別跟著跑測時刻走**（`openAppAt` 才釘 09:00）。以前每個餐別看到的清單都一樣所以沒差；這批讓「別餐吃過的類型收起來」之後，晚上跑就紅了 quota-warning 兩條、inline-edit 有兩條是潛在紅（CI runner 是 UTC，台灣晚上推等於午餐）。通則：**開 sheet 點特定食物前先點餐別 chip 釘住**，不要靠預設餐別。

2026-11-10 push 後全量（`da43c7b` 每日目標照算式排）：519 條 21.9 分鐘，517 過 2 紅，都在 `meal-suggest`（見偶發清單「加入中切設定再切回」那列）；兩條各單跑 6 次、整檔再跑一次（55 過）都綠，判定是負載下的偶發，與本批無關。`daily-goal` 60 條這輪全過。

2026-11-10 每日目標 v2.118 push 前 review 修正：兩路 review 0 blocking。修了：怎麼算的速度寫選單上的值（原本換算回來成 1.52）、自己點紀錄回推的路徑（範圍內）沒有測試、切模式不重設 `picked`、「已儲存」改到膠囊下面（原本在右邊讓膠囊每次存檔跳一下）、popover 往上開時箭頭位置、算式數字用畫面整數相加減與全形負號、碳水夾成 0 的說明、讀取中／讀不到的寫法、設定頁入口用詞、Katch／Mifflin 判斷跟 formulas.ts 一致。新增 e2e 2 條（範圍內點列改用＋切模式不自己又開、速度寫法）。`daily-goal` 60 條全過；smoke 55 過。**陷阱：新測試第一次的前提錯（第一頁用預設 75.95 kg、第二頁 75 kg，公式值不同，回推根本不在範圍內），測試本來就紅——那輪做的 mutation「變紅」不算數，修好前提後重做才得到真的紅。** 另「每一列命中區」因頂端多預留一行、活動係數列落到可視範圍外，`elementFromPoint` 量不到，改成先捲進畫面再量。

2026-11-10 每日目標照算式排（v2.118，未 commit、沒跑全量）：`daily-goal` 舊 54 條先跑紅 19 條（全是改了用詞或版面的），逐條改成在新版面驗同一件事（「依你的記錄推算」→ 紀錄回推那一列 `.goal-est`、「要改用嗎」→ 點那一列、四條依據清單 → 算式代入數字），再加 4 條（頂端算式相減＝大數字、兩列算式在 393 與捲軸少 15px 都不換行、ⓘ popover 開關與 44px 命中區、已改用後最新回推跑出範圍外的「要更新嗎」），共 58 條全過。拿掉的斷言：清單 marker 的三條（「怎麼算的」不再是清單）。`npx vitest run` 971 全過；build、lint 過；`e2e:affected --dry` 印 FULL（`app.css`、`formulas.ts`）。mutation 4 處（公式算不出來還能點改回、年齡 NaN 進算式、沒有「要更新嗎」、ⓘ 命中區）都紅；**「要更新嗎」那處第一次寫成 `false && …` 又讓 tsc 先失敗、沒跑到測試**，改成永假的比較才得到真的紅。webkit 393×745 真畫面截了四張（記錄不夠、確認框、已改用＋ⓘ、怎麼算的），截圖已刪。`npm run e2e:smoke` 54 過 1 紅：`analysis`「訓練分析入口列」（偶發清單上），單跑 8 次全過；這批 CSS 只動 `.goal-*`。**踩到的實際 bug**：已改用時清空出生年，公式算不出來，公式推導那列卻還能點、點了目標會算不出來；改成算不出來時不能點、算式裡缺的值寫 —。

2026-11-10 push 後全量（`bf4eb71` 餐建議第二版）：513 條 15.6 分鐘，511 過 2 紅，都在偶發清單上、乾淨基線 `1140e9f` 也紅過：`food-library`「開啟 sheet 後焦點」、`interaction`「慢態有出口」。兩條各重複 4 次：前者 4 紅 1、後者 4 全過。這批沒動 `FoodLibrary`、登入與 session 路徑，判定與本批無關。

2026-11-10 餐建議第二版 push 前 review 修正：兩路 review 0 blocking。修了：換一個的簽章一變就丟掉（原本只比對，切走再切回、復原還原紀錄會回到換過的那一名；簽章加入日期與目標）、換一個清掉上一組的寫入錯誤、脂碳超出與蛋白質達標先捨到 0.1 g、淡化透明度對齊 .6、spec AC 重排與決策樹「缺口 ≤ 0 不出」對齊條列。新增 vitest 1 條（浮點）——**第一版算例沒真的產生浮點誤差，mutation 沒紅才發現；改用 node 實算出 2.9e-15 的組合**。e2e 換一個那條加「換日期再切回回第一名」與「每次換都重閃（舊的 `.sg-flash` 要 detach、`getAnimations` 有 flash）」。vitest 971 全過、lint 0、`meal-suggest -g 第二版` 5 過、smoke 55 過；mutation「只比日期不比簽章」紅在換一個那條。

2026-11-10 餐建議第二版（未 commit、沒跑全量）：`--list` 513 條 21 檔，其中 `meal-suggest` 55 條（+5；回看 14→28 天改了兩條的邊界日期 10-19→10-05）。`npx vitest run` 970 全過（28 檔）；`npm run lint` 0 error；`e2e:affected --dry` 印 FULL（`App.tsx`、`app.css`、`types.ts`），`npm run e2e:smoke` 55 過；`meal-suggest` 整檔兩輪：54 過 1 紅（「全選」命中區，見偶發清單）、55 過。mutation：邏輯 6 處（拿掉脂碳超出、拿掉次數、減重也用 1.1、蛋白質容差 0、常吃門檻 1、晚餐不需午餐）、畫面 3 處（換一個不看紀錄簽章、單一候選也顯示換一個、過去也依缺口挑）全紅在斷言上。**陷阱：第一次「過去也依缺口挑」的 mutation 讓 `isPlannable` 變成沒用到的 import，`tsc` 先失敗、一條測試都沒跑，輸出只是沒有結果行——要看到 x 才算數。** webkit 393×745 真畫面截了一般與超標兩張，色值是 token、無黑色 fallback，截圖已刪。

2026-11-10 push 後全量（`481d965` 每日目標改版）：508 條 17.1 分鐘，全綠（「慢態有出口」這輪剛好沒紅，不代表修好）。push 前：`npx vitest run` 954 全過；`npm run lint` 0 error；`e2e:affected --dry` 印 FULL，`npm run e2e:smoke` 55 過。

2026-11-04 每日目標改版（未 push、沒跑全量）：`--list` 508 條 21 檔，其中 `daily-goal` 54 條（原 22 條，綁舊版面的逐條改寫）。`npx vitest run` 954 全過；`npm run e2e:smoke` 55 過；`daily-goal` 重複 2 輪 108 過；前一輪受影響檔整批 229 條紅 1 條（`連改`，測試時序問題，已修）。獨立 review 三輪都抓到測試當時全綠的問題；mutation 共 38 處，第一次有 3 處不算數（`tsc` 先失敗一處、假綠兩處），修過測試後都紅在目標斷言。**陷阱：`smoke.json` 用標題選條目，改了標題 smoke 不會報錯，條數默默從 55 變 53，要看條數。** 本輪 smoke 紅過一次 `analysis`「訓練分析入口列」（從分析頁返回訓練頁，5 秒內沒看到 `[data-screen="training"]`），單跑 10 次與下一輪 smoke 都過，這批沒動那條路徑；原因未查，沒有對乾淨基線重複。

2026-11-04 push 後全量（`009be2e`）：476 條 16.2 分鐘，474 過 2 紅，都判定偶發、與本批無關。`spring-sheet`「開啟中點一下把手」負載下 3 秒內沒收斂到 0（讀到 2.29），測的是訓練的開始 sheet，不經過這批改的 `LogSheet`，重複單跑 12 次全過。`interaction`「慢態有出口」重複 4 次紅 1 次，基線本來就高機率紅，原因未查、值得另查。

2026-11-04 餐建議第二輪驗證修正 F1–F3 與小修（未 commit、沒跑全量）：`--list` 476 條 21 檔，其中 `meal-suggest` 50 條。`npx vitest run` 951 全過（28 檔）；`npm run lint` 0 error；`npm run e2e:smoke` 55 過（前一次跑紅 1 條 `settings-nav`「三個入口」，偶發清單上、同症狀「從體重趨勢返回」，單跑 5 次全過，之後整輪 55 過）；`meal-suggest interaction tally.spec inline-edit quota-warning food-library spring-sheet sync-sheet` 209 條全過 6.0 分鐘（基線也紅的「慢態有出口」「開啟 sheet 後焦點」這輪剛好沒紅，不代表修好）。`e2e:affected --dry` 印 FULL。mutation 都紅在斷言上。**通則**：`TaskStop` 停背景的 e2e 只殺外層 shell，playwright 與 preview 會留著占 5501，下一輪直接報 `already used`，要用 `taskkill /T` 收掉。

2026-11-04 餐建議第一輪驗證修正 R1–R13（未 commit、沒跑全量）：`--list` 465 條 21 檔，其中 `meal-suggest` 39 條。`npx vitest run` 951 全過（28 檔）；`npm run lint` 0 error；`npm run e2e:smoke` 55 過；`meal-suggest interaction tally.spec inline-edit quota-warning food-library spring-sheet sync-sheet` 198 條，196 過 2 紅，兩條都在偶發紅清單上：`food-library`「開啟 sheet 後焦點進到 sheet 裡」、`interaction`「本機 session 格式認不得…慢態有出口」。兩條對乾淨基線 `1140e9f`（`git archive` 匯出）各重複 8 次：`interaction` 這條基線 8 紅 8、本輪 8 紅 8；`food-library` 基線 6 紅 8、本輪 3 紅 8，所以跟這輪改動無關。注意 `interaction` 這條 2 worker 重複跑是穩定紅，單獨跑一次會過，比清單上寫的「時紅時綠」更嚴重，原因仍未查。新測試裡吃時序的 10 條各重複 3 次，30 過。mutation 踩到三個假綠，寫法都修了：斷言會重試時，DELETE 一落地畫面自己變對（改只看一次）；被蓋掉的列還在退場動畫裡，看列會過（先看 `.gauge-side .cur`）；sheet 還在飛就量 `elementFromPoint` 會量到視窗外（先等 transform 到位）。

2026-11-04 餐建議 R＋差 N（未 commit、沒跑全量）：`--list` 449 條 21 檔，其中 `meal-suggest` 23 條。`npx vitest run` 951 全過（28 檔）；`npm run e2e:smoke` 55 過；`meal-suggest` 整檔 23 過；`quota-warning`、`food-library`、`spring-sheet`、`sync-sheet`、`inline-edit` 合跑 99 過。`e2e:affected --dry` 印 FULL（`App.tsx`、`app.css`、`api.ts` 等表上沒有的檔）。mutation 都紅在斷言上，含：拿掉 `suggestRepeatByMeal` 的當日檢查紅在 sheet 的 `.sect-suggest`（今日頁的卡片本來就不在有紀錄的分支，紅不了）、切分頁不收窗、`handleCreateIntake` 不 invalidate。

2026-11-03 push 後全量（`d4880a7`）：426 條 14.6 分鐘，425 過 1 紅（`inline-edit`「連按：前一筆失敗、後一筆成功」），查明是測試賽跑、產品沒問題：負載下 40 次重現 2 次，都是兩下隔超過 300ms，第一筆失敗退回 1 才按第二下，送 `{qty:2}` 兩次、畫面也是 2，與伺服器一致。三條連按測試改用頁內連發的 `pressStepsFast`，負載下 3 條各 30 次全過；提早回滾、比對存成功的值兩個 mutation 都紅。只改測試，未 commit，沒再跑全量。

2026-11-03 `training`「有氧 sheet 寫入失敗」查明，移出偶發清單：**是真 bug。** `CardioForm` 用 `useEffect` 回報 busy，effect 觸發的上層更新是非同步排程的，有一段空檔按鈕已 disabled、`SpringSheet` 的 `locked` 還是 false，這時按 Escape 會把 sheet 關掉，失敗時填的值跟著不見。改成同一批更新回報（比照 `SyncSheet`）。對照：4 個燒 CPU 的行程＋頁內日誌下重複 40 次，舊寫法紅 5 次（日誌 `locked=false reason=escape-key`），修正版全綠（40 次都是 `locked=true`）。測試原本用 `toBeVisible` 驗不到，收合要 0.8 秒，開始收了也還看得見，改驗 `pointerEvents`。沒跑全量。

2026-11-03 刪除 `public/_probe/` 後全量（未 commit，動到 `vite.config.ts` 要 push 前綠）：426 條 15.2 分鐘，全綠。

2026-11-03 push 後全量（`d2ee2f8`）：426 條 15.3 分鐘，425 過 1 紅（`training` 有氧 sheet 寫入失敗，查明見上一筆）。

2026-11-03 push 前 review 修正：`e2e/harness.ts` 新增 `armClickDuringClose`，收合中的點擊在頁內排程，不用 `waitForTimeout` 再 `mouse.click`；唯一例外是搶焦點那條，合成事件重現不了，用真滑鼠。修正後全量 426 條 15.2 分鐘全綠。

2026-11-03 收合吃點擊修正後全量（v2.113，未 commit）：424 條 14.1 分鐘，423 過，紅的是當輪新增的「從收到一半的位置彈回去」：固定等 120ms，滿載時 sheet 已快收到底。改成在頁內等 y 過門檻就點，`spring-sheet` 整檔重複 3 次 81 條過 80 條，mutation 確認會紅；唯一的紅是偶發清單上的「開啟中點把手」，單跑 12 次全過。之後只改這條測試，沒有再跑全量。

2026-11-03 `service-worker`「新版 SW 裝好就接手」查明（舊紀錄在 notepad 已知問題，已移除）：**SW 沒有卡住，是測試讀到過時的值。** `clientsClaim` 在 activate 期間就觸發 App 重載，WebKit 給重載後那一頁的 `ServiceWorker` 物件有時停在 `activating`、之後不再更新。診斷 8 次重現 2 次，兩次都是頁面讀 `activating`，但 SW 自己報 `activated`、fetch 7ms 回 200、另開分頁讀到 `activated`。改成另開分頁才讀，連跑 8 次全過；讓 `activate` 真的卡死會紅。產品碼沒有讀這個值，沒有使用者影響；真機沒驗。

2026-11-03 第三輪全量（下一輪 8 項，未 commit）：421 條 13.4 分鐘，420 過 1 紅（`service-worker` AC 6，下一條）。之前穩定紅的兩條都查明、修掉：
- `recovery-foreground`：**不是**之前推論的跨午夜，早上照樣 10 次全紅。撥快 13 小時讓 session 過期，回前景時 refresh 被 stub 擋下（599），被踢回登入頁，斷言在跟登出賽跑。改成撥時鐘前設 `__authMode = 'ok'`。
- `training` 逐組單點：點擊落在第 3 組 120ms 的延遲內，顏色還沒變，取消完成後沒有新 transition，等不到事件。改成等延遲走完，並用 `MutationObserver` 在 `done` 拿掉的當下量。連跑 20 次全過，拿掉 `endCascade` 會紅。

2026-11-02 第二輪全量（`8d49d6d`，之後只改文件成 `2b6064b`）：415 條 14.4 分鐘，412 過 3 紅（`recovery-foreground`、`spring-sheet` 開啟中點把手、`training` 逐組單點）。重複 10 次：`spring-sheet` 全過；另兩條在已上線的 `7c71941` 上紅得一樣多，判定不是這批造成。push 前沒再跑一次全量，產品碼與測試從 `8d49d6d` 起沒變。

2026-11-02 push 後全量（`7c71941`）：398 條 14.9 分鐘，全綠。

2026-11-02 push 前最後一次全量（`484bcad`）：397 條 14.7 分鐘，396 過，紅的是 `interaction`「日期快取 5」（偶發，見清單）。之後 verify 抓到 `FoodLibrary` 的 stale closure，修正只動兩行並新增 1 條，跑 `FoodLibrary` 對應的 spec，沒有再跑全量。

2026-11-02 批次 4 之後全量：392 條 14.8 分鐘，390 過 2 紅（`settings-nav` 三個入口、`training` 有氧 sheet 寫入失敗），兩條各單跑 8 次全過。push 前 review 抓到 B2 的回歸（按 + 再按 − 第二筆不送），修正時新增 5 條，`--list` 實測 397 條；stub 補 `__writeDelayMs` 造「前一筆還在路上」。

2026-11-02 批次 1 之後全量：392 條 14.5 分鐘，391 過，紅的是 `interaction`「undo 跨日期 3」。這條不是偶發，是測試本身的賽跑：探針量到刪除在第 0.9 秒、切回在第 6 秒左右，5 秒計時器每輪都已送出 DELETE，通過只是趕上提示條的退場動畫。切日期改用 `dispatchEvent` 後重複 20 次全過；mutation（換日期時收掉提示條）確認會紅。已移出偶發清單。**通則：反覆出現的「偶發紅」先量時間線，別一直靠重跑放行。**

2026-11-02 B1–B6 修正（新增 11 條，10 條修前紅、修後綠；「小幅拖曳不到門檻」修前就綠，留作守門）：`interaction`、`inline-edit`、`food-library` 整檔 91 條 90 過，唯一的紅是偶發清單上的 undo 跨日期 3；`e2e:smoke` 55 條全綠；`training` 的同步與組編輯 7 條全綠。`--list` 實測 392 條 20 檔。沒跑全量，留到批次 1 之後一起跑。

2026-11-02 全量基線（`efc1999`，工作樹只有 wiki index 改動，整體清理前）：381 條 14.6 分鐘，377 過 4 紅——`interaction` undo 跨日期 3、`recovery-foreground`、`settings-nav` 三個入口、`training` 指標拖曳橡皮筋。4 條各單獨重複 5 次（`--repeat-each=5`，2 worker）共 20 次全過，判定偶發。

2026-11-02 `npx playwright test --list` 實測：381 條、20 個檔（沒有跑測，只是計數）。

以下是搬過來的原文，由新到舊，新紀錄加在這段最上面。原文裡的「下面」是搬動前的排列：`tally.spec` 的部分看上方偶發紅清單與各 spec 涵蓋範圍，其餘在本段後文。

`npm run e2e` 共 379 條（`--list` 實測；2026-10-29 v2.107 拿掉動作卡 RPE 頁尾，刪 7 條、新增 2 條，淨 −5，只跑 `rest-timer`／`training` 的 RPE 相關條目，沒跑全量；2026-10-28 v2.105 階段 0 新增 1 條〔RPE 標籤〕、review 修正後再新增 2 條〔要點長度不跳高、清空鈕 Tab 焦點〕，這一輪的全量紀錄只有 DESIGN v2.105 那句「全量 384 條（review 修正後）」；2026-10-28 v2.103 新增 2 條〔封存確認框、編輯動作 sheet 縮圖〕、左滑預期值 REVEAL 56→72 重算；v2.104 新增 1 條〔要點清空鈕〕、刪 1 條〔沒做過的動作「沒有紀錄」〕，淨 +2；這兩輪只跑 `training`／`sync-sheet` 等相關檔，沒跑全量；2026-10-27 v2.98（日期元件展開收合動效，`interaction.spec` 新增 6 條）**這一輪跑了全量**：375 條跑 373 過、2 紅——`spring-sheet`「開啟中點一下把手」是下面記過的已知偶發（乾淨基線 origin/main 單跑 6 次紅 1 次，本輪單跑 6 次紅 2 次，沒動到 SpringSheet）；`interaction`「v2.53 往未來滑夾到明天」是真的被這輪改動打到（展開收合有動畫後，`gotoDate` 點完日期要等月曆走完才能量週列座標），已修，該檔 v2.53＋日期元件 13 條重複 3 次全過；再前一輪 v2.97（動作庫管理搬到設定頁，原有動作庫測試的 helper 改走設定頁，條數不變）**同樣沒有跑全量**〔使用者裁決〕：跑 `training`＋`settings-nav`＋`food-library`＋`daily-goal`＋`weight-trend`＋`form-macros-align`＋`rest-timer`＋`spring-sheet` 八個檔共 252 條全過（第一輪 4 條紅，都是「從動作庫返回後以為回訓練頁」的舊假設，已改，不是 bug）；再前一輪 v2.96（Picker 加「新增動作」，`training.spec` 新增 5 條）也沒有跑全量，跑 `training`＋`rest-timer`＋`spring-sheet` 三個檔共 192 條全過；再前一輪 v2.95（要點條，展開的卡頂部就地寫要點、拿掉 ⋯ 選單的編輯要點，`training.spec` 淨增 2 條）**同樣沒有跑全量**〔使用者裁決〕：跑 `training`＋`rest-timer`＋`spring-sheet` 三個檔共 187 條全過；再前一輪 v2.94（動作替換，訓練中卡片頭 ⓘ 換成替換鈕，`training.spec` 淨增 4 條）也沒有跑全量，跑 `training`＋`rest-timer` 兩個檔共 161 條全過；前一輪 2026-10-22 v2.93（封存從編輯動作 sheet 搬到動作庫列表，`training.spec` 新增 6 條）**同樣沒有跑全量**〔使用者裁決〕：`training.spec` 整檔 123 條跑 122 過、1 紅（「訓練中排序（指標拖曳）：拉過清單上緣…被拖的卡是收合後的高度」，下面記過的 dnd-kit 高度觀測偶發，單跑 5 次全過）；再前一輪 v2.91／v2.92（編輯動作 sheet 的 CTA 釘底與鍵盤處理、組列左滑停點、勾的按下回饋）也沒有跑全量〔使用者裁決〕：v2.91 跑 166 條（`training`／`food-library`／`spring-sheet`／`vendor-autocomplete`／`form-macros-align`／`settings-nav`）全過，v2.92 跑 189 條（`training` 117／`spring-sheet` 24／`rest-timer` 34／`sync-sheet` 14）全過；之前 v2.90 有氧縮圖那輪同樣**沒有跑全量**〔使用者裁決〕，只跑受影響的檔：`training.spec` 107 過、`service-worker.spec` 8 過、`spring-sheet.spec` 24 過、`rest-timer.spec` 34 過〔第一輪 33 過 1 紅：「休息條答 9 之後，組編輯 sheet 裡 RPE 9 是高亮的」逾時，單跑 8 次與整檔重跑都過，列入偶發〕；上一輪全量是 340 條：2026-10-22 有氧併入動作 review 修正後全量實測 **338 過、2 紅、695 秒**：`food-library`「開啟 sheet 後焦點進到 sheet 裡」是下面記過的已知偶發（單跑 8 次全過）；`recovery-foreground`「肌群狀態：回到前景…」**不在已知清單**，單跑 6 次全過、路徑與有氧無關，但沒有對乾淨基線驗證，再紅先查；其中 `training.spec` 有氧卡新增 14 條、`rest-timer.spec` 新增 1 條；review 前那輪是 338 條 337 過、1 紅（`interaction`「慢態有出口」，單跑 6 次全過）；以下是 325 條時的紀錄：2026-10-21 重量建議上線後全量實測 **325 條全過、642 秒**，其中 7 條是 `weight-suggest.spec.ts`；再往前是 318 條時的紀錄：2026-10-21 `--list` 實測，全量 314 過、1 紅（已知偶發「慢態有出口」，單跑 5 次全過）、595 秒，二十個檔加總；全量牆鐘數字是 291 條時量的；**全量牆鐘 2026-10-21 實測：改前 981 秒、`training.spec` 檔內平行後 659 秒（291 全過）、動作庫改用現成 fixture 後 573 秒（289 過、2 紅）**；紅的是 `settings-nav`「三個入口都進得去」（從體重趨勢返回，lazy chunk；另一條同檔「進次級頁收起底部列」也偶發紅過，單跑 50 次紅 1 次）與 `spring-sheet`「開啟中點一下把手」（動畫 3 秒內沒落定），**兩條單獨重複跑各 20 次全過，整套一起跑才偶發，原因未查**，與 `tally.spec` 的偶發同歸一類；其中 17 條是 `analysis.spec.ts`（動作進度 10＋肌群狀態 7，含近力竭與熱身那條）、33 條是 `rest-timer.spec.ts`（含休息條 RPE 問題列 13 條、動作卡 RPE 頁尾 8 條，v2.107 已拿掉）、3 條是著作權標示；加著作權標示那輪全量 275 條跑 272 過、3 紅——`tally.spec`「Tally UI 回歸」與 `interaction`「慢態有出口」是下面記過的偶發，單跑重跑都綠；第三條 `food-library.spec`「開啟 sheet 後焦點進到 sheet 裡」也是偶發紅，**乾淨基線（沒有著作權標示的 `5ad1b89`）重複跑 16 次紅 4 次、本輪改動重複跑 12 次紅 1 次**，原因未查、不是本輪造成；前一輪（沒有著作權標示）全量 272 條全過；以下是 260 條時的紀錄：比 2026-10-19 的 249 多的 11 條＝`weight-trend.spec.ts` 10 條（含 review 後補的兩條離線）＋設定頁致謝 1 條，換圖那輪新增「減少動態」1 條、刪掉「上游兩張相同」1 條，淨 0。2026-10-20 review 修正後全量 260 條全過（這一輪 `tally.spec.ts` 的偶發沒有紅）；以下是更早的紀錄：v2.74 點縮圖放大那輪比 242 多的 7 條都在 `training.spec.ts`；此前同日全量：review 前 240 條全過、review 修正後 242 條跑 241 過、1 紅，紅的是 `tally.spec.ts` 的偶發（基線也會紅，見下面與 DESIGN v2.73 限制②），之後沒有再跑出全綠的一輪；比 236 多的 6 條都在 `training.spec.ts`；前一次 2026-10-17 `--list` 是 236 條，其全量 237 條實測：236 過、1 紅，紅的就是下面那條時紅時綠的「慢態有出口」；動作示意圖那輪另有一次「訓練中排序（指標拖曳）」的被拖卡高度偶發偏高（dnd-kit 位置觀測非同步，斷言已改輪詢，見 DESIGN v2.71）；前一輪 B2 全跑 227 條、之後補動效 +4、動作示意圖 +6；前一輪 2026-10-16 食品庫新增食物 sheet 換 SpringSheet 後是 215 全過；同日稍早曾 206 過、1 紅，紅的是 `interaction.spec.ts` 的「本機 session 格式認不得…慢態有出口」，它時紅時綠、原因未查（2026-10-15 全跑 4 次紅、1 次綠；2026-10-16 單跑 3 次 1 紅、全跑兩次中一次綠一次紅，與改動無關：stash 回基線也紅過）；**實測計數，不要用「舊數字＋本輪新增」外推**——那正是它一路從 57 漂到 65 的原因）。

2026-11-25 v2.167 記一筆重做第一段 CI（`9dca7e0`，run 45587331259）：**8 份 661 全過、無重試、已部署**。本機 push 前：vitest 1373、smoke 58、記一筆相關 spec 47＋253。e2e 條數 692→661：刪掉 picked-inplace、meal-suggest 只測建議段的 9 條等，新增 log-sheet.spec（AC 1–10 與 review 修正）。

2026-11-30 v2.168 記一筆重做第二段「幫我想」CI（`6d5aee7`，run 46360683507）：**8 份 637 過＋1 flaky、burn-in 過、已部署**；flaky 是 shard 7 `training`「訓練中排序（指標拖曳）：拉過清單上緣只露出橡皮筋的一小段…」，重試過；本機 `--repeat-each 5` 全過；v2.168 沒動訓練頁→環境差（拖曳類，同 v2.71 的位置觀測非同步）。本機 push 前：vitest 1397、smoke 58、log-sheet＋help-pick 30。同一次 push 帶上前一 session 沒推的兩個交接 commit（`a7869f7`、`dd51f53`，只有文字）。

2026-11-30 v2.169 記一筆重做第三段「AI 依類型給微調」CI（`6cd0d3b`，run 46372379644）：首跑 shard 1 紅 1 條（`daily-goal`「切分頁會收掉失敗的錯誤…」，重試也紅，**未部署**）→ re-run 失敗的那份過，**8 份全過＋1 flaky（同一條）、已部署**；那條沒動、加進偶發紅清單（原因未查明）。本機 push 前：vitest 1431、smoke 58、記一筆相關 5 檔 56。read-label 先部署（新回應對舊前端相容）。

2026-11-30 v2.170 第三段兩個限制（倒推歸 0、AI 回份數 qty）CI（`88cdb75`，run 46381462474）：**8 份 680 全過、無重試、burn-in 過、已部署**；前端上線後才部署 read-label（v4 提示詞，舊前端不認 qty），沒帶 token 回 401。本機 push 前：vitest 1444、smoke 58、記一筆相關 5 檔 59。

2026-12-01 v2.171 這一餐的列一句話＋幫我想晚餐三張卡 CI（`3b4f876`，run 46552467884）：**8 份 685 過、0 flaky、burn-in 過、已部署**（82／95／81／72／85／86／99／85）。本機：vitest 1451、smoke 58、log-sheet／estimate／portion-mods／meal-vendor／quota-warning／help-pick／inline-edit／tally.spec 90 條全過；`log-sheet --list` 35 條。

2026-12-01 v2.172 分段控制白塊不攔點擊 CI（`3a5cf92`，run 46556616352）：**8 份 686 過（v2.171 的 685＋新增 1）、0 flaky、burn-in 5 過、已部署**。本機：daily-goal 79、白塊＋原偶發紅那條各 ×5 共 10、smoke 58 全過；新測試修前紅。

2026-12-01 v2.173 今日頁建議與幫我想合成一套＋翻頁＋同家／避開別餐同店 CI（`9217d9c`，run 46591799194）：**8 份 694 過（`--list` 實測 694）、0 flaky、burn-in 75 過、已部署**。本機：vitest 1453、smoke 58、help-pick／meal-suggest／log-sheet／spring-sheet 136 全過；smoke 首輪 interaction:807、quota-warning:9 各紅一次，單跑 ×5 與重跑 smoke 全綠，新 hook 只在當天紀錄讀到後才撈、後端連不上時不發請求，判定與本批無關。

2026-12-01 v2.174 幫我想圓底箭頭＋整張卡可滑 CI（`cd1a464`，run 46632321543）：**8 份 703 過（`--list` 實測 703）、0 flaky、burn-in 45 過、已部署**。本機：vitest 1460、smoke 58、help-pick／log-sheet／spring-sheet 90 全過。**陷阱**：我停掉背景 e2e 時留下孤兒 `vite preview` 佔住 5501，下一輪 playwright 報 already used——停掉跑到一半的 e2e 後要查 5501 有沒有殘留。

2026-12-02 v2.175 幫我想滑動先滑完再換＋同名店家別名併一列（本機，push 前）：`--list` 705 條 29 檔（v2.174 的 703＋新增 2）。vitest 1462 全過；e2e:affected 17 檔跑三輪：前兩輪 329 全過，第三輪（review 修完的最終版）329 過 1 紅，紅的是 `interaction`「慢態有出口」（偶發清單上），單跑 ×3 紅 1 次，跟本批無關。新測試三條都做過 mutation：滑出那段拿掉紅在 −211／353、foundItem 的 twin 判斷拿掉紅、食品庫頁濾掉 twin 列紅。CI 全量待確認。

2026-12-02 v2.175 CI（`e1f708b`，run 46797703035）：**8 份 705 過（`--list` 實測 705）、0 flaky、burn-in 10 過、已部署**。

2026-12-02 v2.176 滑進來的卡也畫箭頭＋sheet 開著時整頁不回彈（本機，push 前）：動到 `app.css` → affected 印 FULL → smoke 58 全過；help-pick＋log-sheet 65 全過；review 後補的兩條再單跑過。vitest 1462 全過。`overscroll-behavior` 這版 Playwright WebKit（Windows）不支援（`CSS.supports` 回 false），e2e 只驗選擇器與規則在，效果交給真機。mutation：拿掉旁邊那張往後的箭頭→紅。

2026-12-02 v2.176 CI（`7cfff87`，run 46804545051）：**8 份 706 過、0 flaky、burn-in 10 過、已部署**。

2026-12-02 v2.177 打的字不收份量、「X的」只認記過的店、半份不進食品庫（本機，push 前）：`--list` 708 條 29 檔（v2.176 的 706＋新增 2）。vitest 1469 全過；e2e:affected 17 檔三輪：初版 332、複審修完 332、加半份擋法後 333 全過。mutation：relationOf 的份量處理、parseBox 的「X的」拆法、空白後只是份量、代替品名、半份擋法（vitest 與 e2e 各一）拿掉都紅。另跑 prereg-v5（半份提示詞）沒過，見 spec 同節。

2026-12-02 v2.177 第三輪 review 補（半份不換成食品庫那一筆、半份認法放寬）：`--list` 709 條。vitest 1470 全過；`estimate.ts` 不在挑檔表 → FULL → smoke 58 過，另跑 log-sheet／estimate／portion-mods／meal-vendor 59 過。mutation：resolveAfterAi 的 half、半糖排除、LogSheet 傳半份旗標，拿掉都紅。

2026-12-02 v2.177 CI（`65e39b3`，run 46827755773）：**8 份 709 過、0 flaky、burn-in 15 過、已部署**。

2026-12-03 v2.178 健康餐盒飯量（本機，push 前）：新增 1 條（portion-mods：健康餐盒半飯＋加蛋）。vitest 1476 全過；e2e:affected 15 檔 293 全過；review 修完重跑 portion-mods 8 條全過。mutation：健康餐盒白飯上限改回 250（vitest 3 條紅）、健康餐盒拿掉飯量（新 e2e 紅）。WebKit 393×745 截圖：「正常飯量 ＋主菜 帶皮 1 份」排一行不折。

2026-12-03 v2.178 CI（`4699599`，run 47078210804）：**8 份 710 過、0 flaky、burn-in 過、已部署**。

2026-12-07 v2.180 回推窗口 8 週（本機，push 前）：e2e 條數不變，daily-goal 的回推情境照 56 天窗口重造。vitest 1504 全過（baseline 89 條）；e2e:affected 4 檔 120 全過。mutation：跨度門檻改回 14（4 紅）、窗口改回 28（整檔紅）、完整天數改回 21（8 紅）、回溯改成取最近一串（新補那條紅）。

2026-12-07 v2.180 CI（`808f65e`，run 47762371198）：**8 份 711 過、0 flaky、burn-in 過、已部署**。

2026-12-09 v2.183 回推誤差寫法＋v2.184 段 2 甲店類搜尋（本機，push 前）：`--list` 472 條 22 檔。vitest 34 檔 905、build、lint 過。v2.183：daily-goal 79 過。v2.184：`e2e:affected` 判 FULL（stub.ts、api.ts）→ smoke 33 過，加跑 log-sheet／meal-vendor／estimate／help-pick／portion-mods 96 過。review 後 mutation 三項各轉紅：拿掉 `histState === 'done'`、upsert 改成覆蓋、stores 讀不到仍認店類。stub 新增 `recentFail`、寫入紀錄帶 `prefer` 標頭。WebKit 393×745 看過打「燒臘」的結果。

2026-12-09 v2.183＋v2.184 CI（`2754a46`，run 48215995613）：**8 份 472 過、0 flaky、burn-in 過、已部署**。

2026-12-09 v2.185 段 2 乙 App（本機，push 前）：`--list` 476 條 22 檔。vitest 34 檔 913、build、lint 過。`e2e:affected` 判 FULL（stub.ts、App.tsx、api.ts）→ smoke 33 過，加跑 food-library／log-sheet／meal-suggest／portion-mods／help-pick／week-card／estimate／meal-vendor／inline-edit 共 241 過。新增 e2e：刪食物後回看資料重撈（mutation 驗過）、刪除 5 秒復原／超時送／切走／離開頁／連刪／送失敗、food_id 空的紀錄今日頁顯示、只記熱量與半份不建食物。
2026-12-09 v2.185 CI（abd21b7，run 48243269414）：pw、build、burn-in、e2e 8 份全 success，deploy success；flaky 數沒查。
2026-12-09 v2.187 決定吃什麼（56d9be5，run 48317566039）：pw、build、burn-in、e2e 8 份全 success，deploy success；1 flaky＝shard 2 `food-library:306`「sheet 的底緣吃 --kb」差 1px，重試過（記進偶發紅表）。本機 push 前：vitest 914、smoke 33、decide-meal＋interaction＋log-sheet＋meal-suggest＋food-library 228 過＋1 條焦點斷言紅、修後 decide-meal 15 過。

2026-12-10 v2.189 吃什麼搜尋＋v2.190 份數膠囊（本機，push 前）：`--list` 482 條 23 檔。vitest 37 檔 930、build、lint 過。`e2e:affected` 判 FULL（app.css）→ smoke 34 過；份數控件換掉紅 28 條（測試改走膠囊或「其他」，步進器步幅 1→0.1），改完相關 11 檔 179 過 1 紅（填色那條，補開「其他」後過），review 修完 decide-meal／inline-edit／portion-mods／log-sheet 94＋smoke 34 過。

2026-12-10 v2.189／190 CI（6270150，run 48583599009）：e2e 8 份裡 shard 7 紅 1 條（重試也紅、真紅），deploy skipped，線上停在 v2.188。`meal-vendor:199` 還在斷言今日頁點開「只有份量框」1 個 input；v2.190 份數改膠囊後 1 份不出數字框＝0 個。本機 push 前的 smoke／affected 沒選到 meal-vendor（smoke 不含這條）。2026-12-11 改成斷言 `.qty-chips` 在、input 0 個，單檔 7 條綠。

2026-12-11 v2.189／190 重推 CI（614c27c，run 48690787365）：pw、build、burn-in、e2e 8 份全 success，deploy success，v2.189／190 這次才上線；flaky 數沒查。本機 push 前：vitest 37 檔 930、meal-vendor 7 條、lint 過。

2026-12-11 v2.191 挑料（本機，push 前）：`--list` 501 條 24 檔（新檔 pick-items 19 條）。vitest 37 檔 953、build、lint 過。`e2e:affected` 判 FULL → smoke 34 過；pick-items 19 過；相關 8 檔（pick-items、inline-edit、meal-suggest、decide-meal、log-sheet、log-pick、portion-mods、food-library）229 過；第二輪修完 inline-edit＋portion-mods＋log-sheet 78 過。mutation：第一輪 M1–M17／E1–E9、review 修 V1–V8／E10–E22、第二輪 F1–F7 全紅。
2026-12-11 v2.191 CI（b0dae98，run 48721990944）：vitest 953、burn-in 95 過、e2e 8 份 111＋79＋70＋93＋14＋70＋54＋10＝501 過、0 flaky，deploy success。

2026-12-11 v2.192 段 3a（本機，push 前）：`--list` 528 條 26 檔（新檔 library-stores、unknown-mods）。vitest 39 檔 986（刪 8 條死碼測試）、build、lint 過。`e2e:affected` 判 FULL → smoke 34 過；受影響 6 檔（library-stores、unknown-mods、food-library、decide-meal、pick-items、meal-suggest）166 過。mutation：M1–M9／E1–E11、review 修 G1–G4／H1–H8、最後一輪 I1–I3 全紅（H5、I1 第一次的寫法讓 build 掛掉、是假紅，換寫法重驗）。DDL 對線上 authenticated begin…rollback 試跑：改名、併店、別名改寫、改回舊名字照給的店類、三種該擋的全對。
2026-12-11 v2.192 CI（bc30f88，run 48754094928）：build、pw、burn-in 過；e2e 8 份 79＋73＋93＋19＋66＋66＋74＋58＝528 過、0 flaky，deploy success。

2026-12-14 v2.193 段 3b（本機，push 前）：`--list` 540 條 27 檔（新檔 custom-mods 12 條）。vitest 40 檔 1012、build、lint 過。`e2e:affected` 判 FULL → smoke 34 過；受影響 5 檔（custom-mods、portion-mods、pick-items、inline-edit、log-sheet）109 過（第一次 3 紅：三條精確列表斷言沒算到「＋ 加選項」「自己加的」，屬預期改動）。mutation：479/330 倍數取 2 位、自訂倍數排到甜度後、飯量吃倍數（原測試撞 250 g 上限而存活，補低於上限的案例才紅）、刪掉的選項不進 names、12 碼停用、刪食物的紀錄名字，全紅。DDL 對線上 authenticated begin…rollback 試跑 13 種該擋的全擋、刪食物組標刪除。
2026-12-14 v2.193 CI（9af3146，run 49203997839）：build、pw、burn-in 75 過；e2e 8 份 67＋91＋15＋93＋73＋58＋76＋67＝540 過、0 flaky，deploy success。
2026-12-14 v2.194 修 5 個 bug（本機，push 前）：新增 7 條（log-pick F5×3、log-sheet F18、inline-edit F26/F28、meal-suggest F28）。vitest 40 檔 1013、build、lint 過；`e2e:affected` 判 FULL → smoke 34 過；受影響 7 檔 173 過。mutation：F5 守衛改無條件、拿掉 setSaid、aria 單位改回卡、is-edit 列 margin 放回、::before 內縮歸零，全紅。
2026-12-14 v2.194 CI（0e6e1da，run 49229428346）：build（vitest 1013）、pw、burn-in 30 過；e2e 8 份 91＋73＋94＋16＋68＋68＋78＋58＝546 過、0 flaky，deploy success；`--list` 546 條 27 檔。
2026-12-14 v2.195 記一筆重新設計（本機，push 前）：行為改變（不預選、選項小 sheet、收據兩行），約 20 個 spec 改寫，`e2e/smoke.json` 7 條標題重新對應、仍 34 條。vitest 40 檔 997（刪掉沒人用的 export 連同測試，自 1009 減 12）、build、lint 過；`e2e:affected` 判 FULL → smoke 34 過；受影響 24 檔 506 條 502 過 4 紅（3 條改錯已修、1 條計時類單跑過）。批次中兩條負載下紅、單跑過、不在本表：spring-sheet:249 遮罩透明度 0.4607＞0.45（之後全負載再跑過）、food-library:583 掃描鎖（掃描比斷言先完成）。
2026-12-14 v2.195 CI（42a41f1，run 49267047723）：build、pw、burn-in 過；e2e 8 份 91＋73＋94＋14＋68＋68＋78＋57＝543 過＋1 flaky＝544，deploy success；flaky 是 shard 8 `tally.spec:35`「刪除後焦點沒接到復原鈕，停在 BODY」（本表已列，量得太早類）。

2026-12-16 v2.197 今日頁換杯貼樣式（本機，push 前）：`--list` 573 條 29 檔（新檔 today-sticker 22 條）。vitest 41 檔 1033、build、lint 過；smoke 34 過；改過的 17 檔＋log-sheet 365 過，最後兩處小修後再跑受影響 8 檔 192 過、today-sticker 22 過。前一輪 `interaction`「慢態有出口」紅 1 次（本表已列），之後兩輪都綠。功能驗收抓到 e2e 沒守的兩件：「超 N」被舊斷言鎖成紅字（斷言跟著錯規格走）、開關編輯時卡片被 `layout` 縮放壓扁；都補了修前會紅的測試。
