/* 只跑受影響的 e2e spec。改動檔 = 對 origin/main 的差 ∪ 未暫存 ∪ 已暫存 ∪ 未追蹤，
   對照下面的表換成 spec 清單。

   fail-safe：src/、e2e/ 或設定檔裡「表上沒有」的改動一律跑全量並說明原因——
   漏列只會多跑，不會漏測。純文件／狀態檔（見 IGNORED）不觸發任何 spec。

   用法：node scripts/e2e-affected.mjs [--dry] [playwright 參數…]
   --dry   只印選到的 spec 清單（或 FULL＋原因），不跑
   --files a,b,c   隱藏旗標，用給定清單取代 git 偵測（測試這支腳本用）

   positional 參數是對檔案路徑比對的 regex，而 repo 路徑含 "Tally"，所以一律傳
   `e2e/<name>\.spec\.ts`，不能傳裸字（`tally` 會比到全部）。
   直接用 node 呼叫 playwright 的 cli、不經 shell。退出碼＝playwright 的。 */
import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))

const FOOD = [
  'tally', 'interaction', 'quota-warning', 'food-library', 'vendor-autocomplete',
  'inline-edit', 'intake-detail', 'meal-exit-animation', 'form-macros-align', 'meal-suggest', 'portion-mods',
  'log-sheet', 'estimate', 'meal-vendor', 'decide-meal', 'log-pick', 'pick-items',
  'library-stores', 'unknown-mods', 'week-card', 'today-sticker',
]
const SETTINGS = ['settings-nav', 'daily-goal', 'weekly-check', 'weight-trend', 'weekly-compare']
/* spring-sheet 的元件行為測試用記一筆 sheet 驗（v2.182 訓練移除後） */
const SHEETS = ['spring-sheet']

/* 食品庫的入口列在設定頁，settings-nav 守「入口都進得去」，所以多帶它 */
const SCREENS = {
  TodayScene: FOOD, // 今日頁的天空插圖
  WeekCard: FOOD, // 今日頁的週列（v2.197）
  // 記一筆 sheet 也被 spring-sheet 開來測（push 前 review 查到：漏列會讓改了 LogSheet 卻沒跑）
  // weekly-check 從今日頁的讀屏名讀目標與蛋白質下限
  Today: [...FOOD, ...SHEETS, 'weekly-check'],
  ItemEditor: [...FOOD, ...SHEETS], LogSheet: [...FOOD, ...SHEETS], FoodLibrary: [...FOOD, 'settings-nav'],
  // 記一筆的三個子元件（v2.167）：這一餐的列、找東西的列、食品庫頁
  MealSection: [...FOOD, ...SHEETS], NameRuns: [...FOOD, ...SHEETS], LogLibrary: [...FOOD, ...SHEETS],
  DecideMeal: [...FOOD, ...SHEETS], // 吃什麼（v2.187 取代幫我想）
  LogPick: [...FOOD, ...SHEETS], // 記一筆「先選好一個」的頂端卡與列
  // 一家店（食品庫「整理」＋吃什麼「挑」）、食品庫的卡（段 3a）
  StoreMenu: [...FOOD, ...SHEETS, 'settings-nav'], FoodCard: [...FOOD, 'settings-nav'],
  // 食品庫從設定頁進（food-library.spec 的 openSettingsTab）
  Settings: [...SETTINGS, 'food-library', 'tally', 'interaction', 'form-macros-align'], DailyGoal: SETTINGS, MaintenanceCard: SETTINGS, WeightTrend: SETTINGS, WeeklyCompare: SETTINGS,
  Login: ['interaction'],
}

/* 邏輯層與 hook（import 關係查過）。體重趨勢頁只有 settings-nav、weight-trend、weekly-compare 會開。
   src/lib/weightTrend.ts 刻意不列（升全量）：v2.196 起週快照（weekBasis、weekSnapshot、snapshotPatch）在裡面，
   每一頁的目標與週檢查的寫入都靠它，影響面跟 formulas.ts 一樣看不出來 */
const FILES = {
  'src/lib/weeklyCompare.ts': ['settings-nav', 'weight-trend', 'weekly-compare'],
  'src/lib/baseline.ts': SETTINGS,
  'src/useMaintenanceEstimate.ts': SETTINGS,
  'src/lib/mealSuggest.ts': FOOD,
  // 今日頁餐列「哪一樣最主要」的排序（v2.197）
  'src/lib/mealRow.ts': FOOD,
  // 記一筆的找與這一餐（v2.167）
  'src/lib/logFind.ts': FOOD,
  'src/lib/logMeal.ts': FOOD,
  // 店家與店類（段 2 甲，v2.184）：記一筆、食品庫（段 3a 起店名換正式的）與今日頁顯示
  'src/lib/storeKind.ts': FOOD,
  'src/lib/helpPick.ts': FOOD,
  'src/lib/decideMeal.ts': FOOD,
  // 記一筆「先選好一個」的預選規則：log-pick、log-sheet 與各檔記一筆都走這裡
  'src/lib/logPick.ts': FOOD,
  'src/useRepeatHistory.ts': FOOD,
  // 份量微調：記一筆已選與今日頁就地編輯共用（v2.156）
  'src/lib/portionMods.ts': FOOD,
  'src/components/PortionMods.tsx': FOOD,
  // 挑料的料格（v2.191）：記一筆的 ModOptions 與今日頁的 PortionMods 共用
  'src/components/PickGrid.tsx': FOOD,
  // 段 3a：店家目錄與一家店、改店（食品庫與吃什麼用）；吃什麼與一家店「挑」共用的列；食品庫的列
  'src/lib/storeDirectory.ts': FOOD,
  'src/lib/storeEdit.ts': FOOD,
  'src/components/FitRow.tsx': [...FOOD, ...SHEETS],
  'src/components/LibFoodRow.tsx': FOOD,
}

/* 不影響任何 e2e 的路徑：文件、狀態、腳本、建置產物、後端定義（e2e 的 fetch 全 stub）、
   vitest 的單元測試（由 `npx vitest run` 守） */
const IGNORED = [
  /\.md$/, /^\.omc\//, /^scripts\//, /^session-state\//, /^test-results\//, /^dist\//,
  /^_design-sample\//, /^supabase\//, /^schema\.sql$/, /^\.gitignore$/, /^\.claude\//,
  /^e2e\/smoke\.json$/, /^e2e\/shots\//, /^src\/lib\/.*\.test\.ts$/,
]

/** 回傳 { ignore } | { full: 原因 } | { specs: [名稱…] } */
function classify(file) {
  if (IGNORED.some((re) => re.test(file))) return { ignore: true }
  if (file === 'src/app.css') return { full: 'src/app.css（可能動到全域規則或 token，從路徑分辨不出來）' }
  const spec = file.match(/^e2e\/([^/]+)\.spec\.ts$/)
  if (spec) return { specs: [spec[1]] }
  const screen = file.match(/^src\/screens\/([^/]+)\.tsx$/)
  if (screen && SCREENS[screen[1]]) return { specs: SCREENS[screen[1]] }
  if (FILES[file]) return { specs: FILES[file] }
  return { full: `${file}（共用或表上沒有）` }
}

const args = process.argv.slice(2)
const dry = args.includes('--dry')
const filesIdx = args.indexOf('--files')
if (filesIdx >= 0 && !args[filesIdx + 1]) {
  console.error('--files 後面要接逗號分隔的檔案清單')
  process.exit(2)
}
const forced = filesIdx >= 0 ? args[filesIdx + 1] : null
const passthrough = args.filter((a, i) => a !== '--dry' && a !== '--files' && !(filesIdx >= 0 && i === filesIdx + 1))

function git(...a) {
  // core.quotePath=false：含非 ASCII 的路徑不被 git 加引號跳脫，IGNORED 的比對才對得上
  const r = spawnSync('git', ['-c', 'core.quotePath=false', ...a], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
  if (r.status !== 0) throw new Error(`git ${a.join(' ')} 失敗`)
  return r.stdout.split(/\r?\n/).filter(Boolean)
}

let changed
let gitFailure = null
if (forced !== null) {
  changed = forced.split(',').map((s) => s.trim()).filter(Boolean)
} else {
  try {
    changed = [...new Set([
      ...git('diff', '--name-only', 'origin/main'),
      ...git('diff', '--name-only'),
      ...git('diff', '--name-only', '--cached'),
      ...git('ls-files', '--others', '--exclude-standard'),
    ])]
  } catch (e) {
    gitFailure = e.message
  }
}

const reasons = []
const specs = new Set()
if (gitFailure) {
  reasons.push(`${gitFailure}，無法判斷改了什麼`)
} else {
  for (const f of changed) {
    const c = classify(f)
    if (c.full) reasons.push(c.full)
    else if (c.specs) c.specs.forEach((s) => specs.add(s))
  }
}

const full = reasons.length > 0

/* 已刪除的 spec 不能傳給 playwright（會變成「No tests found」） */
const list = [...specs].filter((s) => existsSync(new URL(`../e2e/${s}.spec.ts`, import.meta.url)))
const positional = list.map((s) => `e2e/${s}\\.spec\\.ts`)

console.log(`改動檔 ${changed?.length ?? '?'} 個`)
if (full) {
  console.log('FULL（跑全量）：')
  reasons.forEach((r) => console.log(`  - ${r}`))
} else if (positional.length === 0) {
  console.log('沒有影響 e2e 的改動，不跑。')
} else {
  console.log(`受影響的 spec ${positional.length} 個：`)
  list.forEach((s) => console.log(`  - e2e/${s}.spec.ts`))
}

if (dry || (!full && positional.length === 0)) process.exit(0)

const cli = createRequire(import.meta.url).resolve('@playwright/test/cli')
const r = spawnSync(process.execPath, [cli, 'test', ...(full ? [] : positional), ...passthrough], {
  cwd: root,
  stdio: 'inherit',
})
process.exit(r.status ?? 1)
