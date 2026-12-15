-- Tally schema v2
-- Supabase Dashboard → SQL Editor → 貼上 → Run

create table foods (
  id         bigint generated always as identity primary key,
  user_id    uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name       text not null,
  kcal       numeric(7,2) not null,
  protein    numeric(6,2) not null,
  fat        numeric(6,2) not null,
  carb       numeric(6,2) not null,
  vendor     text,
  -- 沒有封存欄：段 2 乙（v2.185，spec「食品庫地基重做」）起食物是真刪，刪前由 trigger 把品名、類型、店家抄進紀錄（見 intake 下方）。
  -- 舊的 archived 欄已在 2026-12-09 刪除（當時 0 筆封存）；要還原只能 add column archived boolean not null default false，資料全是 false。
  -- 類型（2026-11-10，spec.md C 節「第三版」）：由 read-label 的分類模式在背景補上，值只會是
  -- src/lib/categories.ts 那張固定清單裡的字。null＝還沒分類（失敗或離線就留著，下次開 app 再補）。
  -- 不加 check 約束：清單之後可能增減，前端讀到清單外的值一律當「其他」。
  -- category_manual＝使用者在食品庫手動改過；AI 補判只寫 category is null and category_manual = false 的列，不覆蓋。
  -- 既有資料庫補這兩欄：
  --   alter table foods add column category text;
  --   alter table foods add column category_manual boolean not null default false;
  -- 回滾：alter table foods drop column category_manual; alter table foods drop column category;
  category        text,
  category_manual boolean not null default false,
  -- 來源、別名（2026-11-22 起，spec.md「食品庫改版」）。verified＝來源只分兩種（2026-11-23 使用者定）：
  -- true＝官方標示（照產品標示或官方資料打的）、false＝粗估（估一筆存的、舊資料沒標的）；aliases 給記一筆搜尋與估一筆比對用。
  -- 2026-11-22 原本是 source（標示／官方／AI 粗估／自己填／未標五值）＋ serving_g（一份幾克），11-23 換掉：
  -- 四種分太細、一份幾克沒有任何讀取端。換法（線上舊版還在讀舊欄，所以刪舊欄排在新前端部署之後）：
  --   alter table foods add column verified boolean not null default false;
  --   update foods set verified = source in ('label','official','manual');
  --   -- 新前端部署、而且每台裝置（含 iOS 主畫面 PWA）都換到新版後——舊版會 select 這兩欄，先刪它就載不出食品庫：
  --   update foods set verified = source in ('label','official','manual')
  --     where not verified and created_at > '2026-11-23T02:00:00Z';  -- 只補加欄位後舊版新建的；新版不寫 source，不限時間會蓋掉部署後手動改成粗估的舊食物
  --   alter table foods drop column serving_g; alter table foods drop column source;
  -- 2026-11-23 晚上已全部執行完：使用者手機換到 v2.159 後，補對應那句改到 0 筆（加欄位後新建的 18 筆都是直接寫入、verified 已設好），兩欄已刪、回讀確認。
  -- 換之前、刪之前每筆的 source／serving_g 都備份在本機 D:\Temp\tally-backup（repo 是 public，不放這裡）。
  -- 別名：alter table foods add column aliases text[] not null default '{}' check (cardinality(aliases) <= 10);
  -- 段 2 乙上限 10 → 50（50 是假設值，只為了擋學習出錯時無限長；前端 src/lib/foodForm.ts 的 ALIAS_MAX 同步）。
  verified  boolean not null default false,
  aliases   text[] not null default '{}' check (cardinality(aliases) <= 50),
  created_at timestamptz not null default now(),
  -- 段 3b（v2.193）：給 mod_groups 的複合外鍵用（自訂選項不會掛到別人的食物）。線上是後加的：
  -- alter table foods add constraint foods_user_id_id_key unique (user_id, id); 回滾：alter table foods drop constraint foods_user_id_id_key;
  constraint foods_user_id_id_key unique (user_id, id)
);

-- food_id 可空（段 2 乙，v2.185）：只記熱量、打半份的那一樣不建食物，直接寫 food_id 空的紀錄；
-- 食物刪掉時外鍵 on delete set null，刪之前 foods 上的 BEFORE DELETE trigger 把品名、類型、店家抄進紀錄（見表後）。
-- food_id 空的紀錄自帶 name（去空白後不可為空）與 category；不進常吃、整組、搭配卡、幫我想、搜尋，類型與店家照舊參與餐建議的避開重複。
-- 2026-07-31 到段 2 乙之前是 not null＋on delete restrict（食物只能封存不能刪）。
--
-- kcal/protein/fat/carb 是「當時那份」的營養快照（從 foods 複製過來的單份值，
-- 非乘 qty 後的值；乘 qty 是顯示時算），用來讓熱量對帳不隨食物庫日後修改而改寫歷史。
create table intake (
  id         bigint generated always as identity primary key,
  user_id    uuid not null default auth.uid() references auth.users(id) on delete cascade,
  eaten_on   date not null,
  meal       text not null check (meal in ('breakfast','lunch','dinner','snack')),
  food_id    bigint references foods(id) on delete set null,
  qty        numeric(6,2) not null check (qty > 0),
  kcal       numeric(7,2) not null,
  protein    numeric(6,2) not null,
  fat        numeric(6,2) not null,
  carb       numeric(6,2) not null,
  -- 這一筆自己的品名快照（2026-08-11）。null＝沿用 foods.name，是絕大多數紀錄的常態；
  -- 有值代表使用者為這一筆改過名（「雞排便當（去皮）」），食品庫日後改品名不回頭改寫它。
  -- 與上面四個營養快照同一套語意：紀錄的是「當天實際吃的那份」，不是食品庫的現況。
  -- **刻意不回填**——null 的 fallback 就是正確行為，回填只會讓每一筆都無謂地脫鉤。
  -- 既有資料庫補這欄：alter table intake add column name text;
  name       text,
  -- 份量微調（2026-11-23，spec「份量微調＋類型壓縮…」）：這一餐按了哪些（cup:m、sweet:half、top:pearl、rice:half、noodle:less、skin:off）。
  -- kcal 等四個快照存的是調整後的值；前端以固定清單驗證、清單外的忽略。記一筆「照上次」從最近一筆讀。
  -- 既有資料庫補這欄：alter table intake add column mods text[] not null default '{}' check (cardinality(mods) <= 12);
  -- 回滾：alter table intake drop column mods;
  mods       text[] not null default '{}' check (cardinality(mods) <= 12),
  -- 這一餐在哪買（2026-11-23，spec「每一餐記店家」）：當初只有食物本身沒店家（通用食物）時才寫；v2.167（spec「記一筆重做」）起
  -- 記一筆框裡打的店名照記，就算食物本身有店家（同一顆茶葉蛋在全家、7-11 都買）。顯示與餐建議用 intake.vendor ?? foods.vendor（rowVendor）。
  -- 刻意不回填：沒打店名的紀錄不寫這欄，食品庫改店家名照舊連動到那些紀錄。
  -- 既有資料庫補這欄（2026-11-23 已執行）：alter table intake add column vendor text check (vendor is null or char_length(vendor) between 1 and 40);
  -- 回滾：alter table intake drop column vendor;
  vendor     text check (vendor is null or char_length(vendor) between 1 and 40),
  -- 13 類快照（段 2 乙）：只有 food_id 空的紀錄用得到（AI 估回的類型；只記熱量的留 null）。指著食物的紀錄類型照讀 foods.category。
  category   text,
  created_at timestamptz not null default now(),
  constraint intake_name_when_orphan
    check (food_id is not null or char_length(btrim(coalesce(name, ''))) > 0)
);
create index intake_user_date_idx on intake (user_id, eaten_on);

-- 刪食物前把品名、類型、店家抄進指著它的紀錄（段 2 乙）：已有值的不蓋；店家截成紀錄端 1–40 字的限制。
-- 放在資料庫是為了跟刪除同一個交易（前端抄完再刪，中間斷線就會留下沒名字的紀錄）。
-- security invoker：照刪的人自己的 RLS 改紀錄；search_path 清空，表名一律寫 public.。
create function foods_copy_to_intake() returns trigger
language plpgsql security invoker set search_path = '' as $fn$
begin
  update public.intake set
    name = case when char_length(btrim(coalesce(name, ''))) = 0 then old.name else name end,
    category = coalesce(category, old.category),
    vendor = coalesce(vendor, nullif(left(btrim(old.vendor), 40), ''))
  where food_id = old.id;
  -- 段 3b：掛在這一樣的自訂選項組標刪除、清 food_id（複合外鍵不用 on delete set null，那會連 user_id 一起清）。
  update public.mod_groups set deleted_at = coalesce(deleted_at, now()), food_id = null where food_id = old.id;
  return old;
end
$fn$;
create trigger foods_before_delete before delete on foods
  for each row execute function foods_copy_to_intake();

-- 體重／體脂直接存體脂計讀數，不做校正。固定偏移不改變趨勢斜率，
-- 對目標熱量的影響約 20 kcal（<1%），小於食品標示本身容許的誤差。
create table weight (
  id           bigint generated always as identity primary key,
  user_id      uuid not null default auth.uid() references auth.users(id) on delete cascade,
  measured_on  date not null,
  weight_kg    numeric(5,2) not null check (weight_kg > 0),
  -- 2026-08-03 起體脂率會餵進 Katch-McArdle 算 BMR（見 profile 表），不再只是紀錄用途，
  -- 範圍收在生理合理值——0 或 >100 會讓去脂體重算出負數或超過體重本身。
  -- 既有資料庫補這條：alter table weight add constraint weight_body_fat_pct_check
  --   check (body_fat_pct is null or (body_fat_pct >= 3 and body_fat_pct <= 70));
  body_fat_pct numeric(4,1) check (body_fat_pct is null or (body_fat_pct >= 3 and body_fat_pct <= 70)),
  muscle_pct   numeric(4,1),
  waist_cm     numeric(5,1),
  hip_cm       numeric(5,1),
  -- 體脂量法斷點（2026-11-14 建，11-20 改成只切體脂）：換電池／換秤後第一筆標 true，體脂趨勢在這裡重新起算。
  -- 既有資料庫補這欄：alter table weight add column method_break boolean not null default false;
  method_break boolean not null default false,
  created_at   timestamptz not null default now(),
  unique (user_id, measured_on)
);

-- 2026-08-03「每日目標」重新設計：年齡只問出生年（少滾一輪 date picker，±1 歲對 BMR 影響可忽略）；
-- 蛋白質改用 g/kg 體重（比固定百分比精準，不會因體重輕重算出不合理的量）；脂肪／碳水的「剩餘熱量」
-- 比例改成寫死在 formulas.ts 的目標對照表，不進 DB——沒有使用者輸入的欄位沒有存在 DB 的理由。
-- rate_kg_per_week 控制減重/增肌每天的熱量差額，goal=maintain 或自訂模式時不使用（留 null）。
-- use_custom_targets 開著時完全繞過公式，直接用 custom_* 四個數字。
-- 既有資料庫遷移：
--   alter table profile add column birth_year smallint;
--   update profile set birth_year = extract(year from birth_date)::smallint;
--   alter table profile alter column birth_year set not null;
--   alter table profile add constraint profile_birth_year_check check (birth_year between 1900 and 2100);
--   alter table profile drop column birth_date;
--   alter table profile add column protein_g_per_kg numeric(3,1) not null default 1.8
--     check (protein_g_per_kg > 0 and protein_g_per_kg <= 5);
--   alter table profile add column rate_kg_per_week numeric(3,2)
--     check (rate_kg_per_week is null or (rate_kg_per_week > 0 and rate_kg_per_week <= 3));
--   -- 補回 goal<>'maintain' 既有使用者的變化速度，不留 null——留 null 會被 formulas.ts
--   -- 的 Number.isFinite 檢查判定成「沒有速度」而悄悄變成維持態的熱量（precommit-review 抓到）。
--   update profile set rate_kg_per_week = 0.5 where goal <> 'maintain';
--   alter table profile drop column protein_pct;
--   alter table profile drop column fat_pct;
--   alter table profile drop column carb_pct;
--   alter table profile add column use_custom_targets boolean not null default false;
--   alter table profile add column custom_kcal numeric(6,1) check (custom_kcal is null or custom_kcal between 0 and 20000);
--   alter table profile add column custom_protein_g numeric(5,1) check (custom_protein_g is null or custom_protein_g between 0 and 2000);
--   alter table profile add column custom_fat_g numeric(5,1) check (custom_fat_g is null or custom_fat_g between 0 and 2000);
--   alter table profile add column custom_carb_g numeric(5,1) check (custom_carb_g is null or custom_carb_g between 0 and 2000);
-- 2026-11-04 起 measured_tdee＝現用的維持熱量（null＝冷啟動，用公式），measured_tdee_on＝最近一次調整的日期（2026-12-15 起不再是確認日）；
-- 範圍同 baseline.ts 的 PLAUSIBLE_MAINTENANCE。既有資料庫補這兩欄：
--   alter table profile add column measured_tdee numeric(6,1) check (measured_tdee is null or measured_tdee between 800 and 5000);
--   alter table profile add column measured_tdee_on date;
-- 2026-11-15 起 measured_tdee_prev＝上一次變動前的值（「還原」用；每週自動調整，spec「每日目標省心」）。既有資料庫補：
--   alter table profile add column measured_tdee_prev numeric(6,1) check (measured_tdee_prev is null or measured_tdee_prev between 800 and 5000);
-- 2026-11-24 起 goal_weight_kg＝目標體重（spec「每日目標改版」）：null＝還沒設，方向照舊看 goal；設了之後存檔時由它推方向寫回 goal
-- （差不到 0.5 kg＝maintain），computeTargets 照舊只讀 goal。既有資料庫補（2026-11-24 已執行）：
--   alter table profile add column goal_weight_kg numeric(4,1) check (goal_weight_kg is null or goal_weight_kg between 30 and 250);
--   回滾：alter table profile drop column goal_weight_kg;
-- 2026-12-15 起週一快照（spec「上游重做：每日目標照紀錄走、一週一個數」）：plan_week＝最近一次週檢查的週一，
-- plan_weight_kg／plan_body_fat_pct＝上週日的趨勢體重與體脂趨勢（null＝當沒有），tdee_catching_up＝冷啟動後還在追回推值。既有資料庫補（2026-12-15 已執行）：
--   alter table profile add column plan_week date;
--   alter table profile add column plan_weight_kg numeric(5,2) check (plan_weight_kg is null or plan_weight_kg between 30 and 250);
--   alter table profile add column plan_body_fat_pct numeric(4,1) check (plan_body_fat_pct is null or plan_body_fat_pct between 2 and 70);
--   alter table profile add column tdee_catching_up boolean not null default false;
--   回滾：alter table profile drop column plan_week, drop column plan_weight_kg, drop column plan_body_fat_pct, drop column tdee_catching_up;
create table profile (
  user_id            uuid primary key default auth.uid() references auth.users(id) on delete cascade,
  sex                text not null check (sex in ('male','female')),
  birth_year         smallint not null check (birth_year between 1900 and 2100),
  height_cm          numeric(5,1) not null,
  activity_factor    numeric(4,3) not null default 1.375,
  goal               text not null check (goal in ('cut','maintain','bulk')),
  rate_kg_per_week   numeric(3,2) check (rate_kg_per_week is null or (rate_kg_per_week > 0 and rate_kg_per_week <= 3)),
  protein_g_per_kg   numeric(3,1) not null default 1.8 check (protein_g_per_kg > 0 and protein_g_per_kg <= 5),
  use_custom_targets boolean not null default false,
  custom_kcal        numeric(6,1) check (custom_kcal is null or custom_kcal between 0 and 20000),
  custom_protein_g   numeric(5,1) check (custom_protein_g is null or custom_protein_g between 0 and 2000),
  custom_fat_g       numeric(5,1) check (custom_fat_g is null or custom_fat_g between 0 and 2000),
  custom_carb_g      numeric(5,1) check (custom_carb_g is null or custom_carb_g between 0 and 2000),
  measured_tdee      numeric(6,1) check (measured_tdee is null or measured_tdee between 800 and 5000),
  measured_tdee_on   date,
  measured_tdee_prev numeric(6,1) check (measured_tdee_prev is null or measured_tdee_prev between 800 and 5000),
  goal_weight_kg     numeric(4,1) check (goal_weight_kg is null or goal_weight_kg between 30 and 250),
  plan_week          date,
  plan_weight_kg     numeric(5,2) check (plan_weight_kg is null or plan_weight_kg between 30 and 250),
  plan_body_fat_pct  numeric(4,1) check (plan_body_fat_pct is null or plan_body_fat_pct between 2 and 70),
  tdee_catching_up   boolean not null default false
);

alter table foods   enable row level security;
alter table intake  enable row level security;
alter table weight  enable row level security;
alter table profile enable row level security;

create policy owner_all on foods   for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy owner_all on intake  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy owner_all on weight  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy owner_all on profile for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- 這一餐沒吃（2026-11-24，spec「熱量看這一週」）：早、午、晚餐空著時使用者按「沒吃」才寫；這週卡把那餐算 0、不再問「沒記完」。
-- 那餐之後有了紀錄就不算（前端判斷，不刪這筆）。點心不問、不寫。2026-11-24 已建（anon 讀回空、寫入被 RLS 擋，已驗）。
-- 回滾：drop table meal_skip;
create table meal_skip (
  user_id    uuid not null default auth.uid() references auth.users(id) on delete cascade,
  eaten_on   date not null,
  meal       text not null check (meal in ('breakfast','lunch','dinner')),
  created_at timestamptz not null default now(),
  primary key (user_id, eaten_on, meal)
);
alter table meal_skip enable row level security;
create policy owner_all on meal_skip for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- 店家與店類（2026-12-09，spec「食品庫地基重做」段 2 甲，v2.184）：一家店一列，只存店類；不知道店類的店不建列。
-- 店名當鍵、不加 store_id：foods.vendor、intake.vendor 照舊是店名字串，店名在搜尋、餐建議、別名到處都用字串比。
-- 代價：段 3 改店名時要一起改 foods.vendor、intake.vendor 與「店家 品名」別名。店名比對在前端（忽略空白、全半形、大小寫），主鍵只擋完全相同的字串。
-- kind 是自由字串（起始 13 個：燒臘、便當、健康餐盒、早餐店、手搖飲、速食、便利商店、麵食、飯類、小吃、點心、鍋物、其他；清單在 src/lib/storeKind.ts）。
-- 寫入：記一筆加入成功後背景學店類（insert … on conflict do nothing，已有的列不覆蓋）。起始 54 家的 seed 不進 repo（店名是私人資料）。
-- 讀不到（還沒建、斷線）時記一筆照常，只是打店類沒有加成——所以先部署前端、後建表也行。
-- 回滾：drop table stores;
create table stores (
  user_id    uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name       text not null check (char_length(btrim(name)) between 1 and 40),
  kind       text not null check (char_length(btrim(kind)) between 1 and 20),
  -- 段 3a（v2.192）：這家的舊名字。改店名／併店後舊名字留下來，打它照樣算這家；同名的列算這家（舊版 App 背景學店類可能插回舊名字）。
  -- 每個 ≤ 40 字由前端擋（同 foods.aliases）。回滾：alter table stores drop column aliases;
  aliases    text[] not null default '{}' check (cardinality(aliases) <= 50),
  created_at timestamptz not null default now(),
  primary key (user_id, name)
);
alter table stores enable row level security;
create policy owner_all on stores for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- 改店名／併店（段 3a，v2.192）：一次改 foods.vendor、intake.vendor、「店家 品名」別名與 stores 列，跨表所以寫成函式。
-- old_names：前端收集的同一家所有寫法（原樣字串）；new_name：先經別名換成正式店名（打別家舊名字＝併進那家）；
-- new_kind：併進已有的店可以是 null（留那一家的），否則前端給（目標店的 → 這家的 → 使用者選的）。
-- 每筆紀錄的熱量與三大快照一個都不動。回滾：drop function rename_store(text[], text, text);
create function public.rename_store(old_names text[], new_name text, new_kind text)
returns void language plpgsql security invoker set search_path = '' as $$
declare
  n text := btrim(new_name);
  carried text[];
  -- 「店家 品名」叫法的切法跟前端 splitAlias 同一條：前後空白去掉、第一段連續空白切開，空白＝JS 的 \s（含全形空白）
  w constant text := ' \t\n\v\f\r\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff';
begin
  if cardinality(old_names) = 0 then raise exception '沒有要改的店名'; end if;
  if char_length(n) not between 1 and 40 then raise exception '店名要 1–40 字'; end if;
  if not (n = any(old_names)) and n ~ '\s' then raise exception '新店名不能有空白'; end if;
  if exists (select 1 from public.stores where n = any(aliases) and not (name = any(old_names))) then
    raise exception '這是別家的舊名字，要併就用那家的名字'; end if;
  if not exists (select 1 from public.stores where name = n)
     and (new_kind is null or char_length(btrim(new_kind)) not between 1 and 20) then raise exception '要有店類'; end if;
  update public.foods  set vendor = n where vendor = any(old_names);
  update public.intake set vendor = n where vendor = any(old_names);
  update public.foods f set aliases = (
    select coalesce(array_agg(a2 order by o), '{}') from (
      select a2, min(ord) o from (
        select case when m[1] = any(old_names) then n || ' ' || m[2] else a end a2, ord
        from unnest(f.aliases) with ordinality t(a, ord)
        cross join lateral (select regexp_match(regexp_replace(a, '^[' || w || ']+|[' || w || ']+$', '', 'g'),
                                                '^([^' || w || ']+)[' || w || ']+([^' || w || '].*)$') m) p) s
      group by a2) u)
  where exists (select 1 from unnest(f.aliases) a
                where (regexp_match(regexp_replace(a, '^[' || w || ']+|[' || w || ']+$', '', 'g'),
                                    '^([^' || w || ']+)[' || w || ']+([^' || w || '].*)$'))[1] = any(old_names));
  select coalesce(array_agg(distinct x), '{}') into carried from (
    select unnest(old_names) x
    union select unnest(aliases) from public.stores where name = any(old_names) or name = n) t
  where x <> n;
  delete from public.stores where (name = any(old_names) or name = any(carried)) and name <> n;
  -- 併進已有的店時 new_kind 是 null：values 先過 not null 才輪到 on conflict，所以先補那一家的店類
  insert into public.stores as st (name, kind, aliases)
  values (n, coalesce(nullif(btrim(new_kind), ''), (select s.kind from public.stores s where s.name = n)), carried)
  on conflict (user_id, name) do update
    set aliases = excluded.aliases,
        kind = coalesce(nullif(btrim(new_kind), ''), st.kind);  -- 給了店類就用給的；併店送 null＝留那一家的
end $$;
revoke execute on function public.rename_store(text[], text, text) from public, anon;
grant execute on function public.rename_store(text[], text, text) to authenticated;

-- 自己加的選項（段 3b，v2.193，spec「食品庫地基重做 段 3」3b）：一組（大小、加料……）一列，組裡的選項各一列。
-- 紀錄的 mods 存代碼 x:<選項 id>、自己補的料 pick:u<選項 id>:<份數>；算法與套用順序在 src/lib/portionMods.ts、哪些組套到哪一樣在 src/lib/customMods.ts。
-- 只標刪除不真刪：舊紀錄的代碼永遠解得出名字。scope：food＝只這一樣、store_kind／category＝店類／類型是 scope_value 的都有、pick＝料單（每人一組，滷味類共用）。
-- verified 放選項上不放組上：料單一組多樣料、每樣各有來源；「選一個／好幾個」的組由前端一次寫同一個值。
-- 字數、倍數上限都是假設值，前端 src/lib/customMods.ts 的 MOD_NAME_MAX／FACTOR_MAX 同步。
-- 讀不到（還沒建、斷線）時照 3a：帶自訂代碼的紀錄微調收起、照留代碼，沒有「＋ 加選項」——所以先部署前端、後建表也行。
-- 回滾（先回前端再跑；drop 後紀錄裡的代碼還在，只是解不出名字）：
--   drop table mod_options; drop table mod_groups; 再把 foods_copy_to_intake 去掉 mod_groups 那句、foods 去掉 foods_user_id_id_key。
create table mod_groups (
  id          bigint generated always as identity primary key,
  user_id     uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name        text not null check (char_length(btrim(name)) between 1 and 10),
  choose      text not null check (choose in ('one', 'many', 'stack')),             -- stack 只給料單
  base_label  text check (base_label is null or char_length(btrim(base_label)) between 1 and 10),  -- 選一個的組：第一格（現在的樣子）叫什麼
  scope       text not null check (scope in ('food', 'store_kind', 'category', 'pick')),
  food_id     bigint,                                                               -- 刪食物前 trigger 標刪除並清成 null
  scope_value text check (scope_value is null or char_length(btrim(scope_value)) between 1 and 20),
  deleted_at  timestamptz,
  created_at  timestamptz not null default now(),
  unique (user_id, id),
  foreign key (user_id, food_id) references foods (user_id, id),                    -- 不會掛到別人的食物；food_id 空時不檢查
  check ((choose = 'one') = (base_label is not null)),
  check ((scope = 'pick') = (choose = 'stack')),
  check ((scope = 'food') = (food_id is not null) or deleted_at is not null),
  check ((scope in ('store_kind', 'category')) = (scope_value is not null))
);
create unique index mod_groups_one_pick on mod_groups (user_id) where scope = 'pick';  -- 料單每人一組（刪了也算，不重建；兩台同時補料第二台撞 23505 改讀現有的）

create table mod_options (
  id         bigint generated always as identity primary key,
  user_id    uuid not null default auth.uid() references auth.users(id) on delete cascade,
  group_id   bigint not null,
  label      text not null check (char_length(btrim(label)) between 1 and 10),
  factor     numeric(6,4) check (factor is null or (factor > 0 and factor <= 5)),     -- 4 位小數讓「打 479 卡」算得回 479
  kcal       numeric(6,1), protein numeric(5,1), fat numeric(5,1), carb numeric(5,1),
  verified   boolean not null default false,                                        -- true＝官方標示（同 foods）
  sort       smallint not null default 0,
  deleted_at timestamptz,
  created_at timestamptz not null default now(),
  foreign key (user_id, group_id) references mod_groups (user_id, id),              -- 不會掛到別人的組
  check ((factor is null) <> (kcal is null))
);
alter table mod_groups  enable row level security;
alter table mod_options enable row level security;
create policy owner_all on mod_groups  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy owner_all on mod_options for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- ── 訓練記錄（2026-10-13 建；2026-12-04 從 spec 搬來，欄位已對過線上 information_schema）──
-- 2026-12-07（v2.182）前端移除訓練模組、改用 openGym：這六張表留著不讀寫，openGym 用穩了再 drop（屆時另問）。
-- 主鍵 uuid 由客戶端產生、不給 default：離線寫入用 upsert 才冪等（與上面四表的 identity id 不同，是刻意的）。
-- 預設動作的 id 由 user_id＋動作 key 算（uuid v5），Safari 分頁與主畫面各自預填也只會 upsert 到同一列。
-- 刻意不加 unique (workout_exercise_id, set_no)：離線編輯／重排會短暫撞號，排序用 set_no、created_at。
create table exercises (
  id           uuid primary key,
  user_id      uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name         text not null check (length(btrim(name)) > 0),
  muscle_group text not null check (muscle_group in
                 ('chest','back','legs','shoulder','arms','core','other')),   -- 胸部／背部／下半身／肩膀／手臂／腹肌／其他
  tips         text,                                   -- 動作要點：唯一的文字欄
  archived     boolean not null default false,         -- 不真刪，歷史才不爛
  -- 2026-10-22 有氧併入動作：'strength'／'incline_walk'／'boxing'，意義由客戶端 CARDIO_KINDS 定
  kind         text not null default 'strength' check (length(btrim(kind)) > 0),
  created_at   timestamptz not null default now()
);

create table routines (                                -- 課表
  id         uuid primary key,
  user_id    uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name       text not null check (length(btrim(name)) > 0),
  archived   boolean not null default false,
  created_at timestamptz not null default now()
);

create table routine_exercises (                       -- 課表只存動作、順序、預設組數次數，不存重量
  id          uuid primary key,
  user_id     uuid not null default auth.uid() references auth.users(id) on delete cascade,
  routine_id  uuid not null references routines(id) on delete cascade,
  exercise_id uuid not null references exercises(id) on delete restrict,
  position    smallint not null check (position >= 0),
  target_sets smallint not null default 3 check (target_sets between 1 and 20),        -- 只在該動作沒有歷史時才用
  target_reps smallint check (target_reps is null or (target_reps between 1 and 999)),
  created_at  timestamptz not null default now()
);
create index routine_exercises_routine_idx on routine_exercises (routine_id);

create table workouts (
  id           uuid primary key,
  user_id      uuid not null default auth.uid() references auth.users(id) on delete cascade,
  performed_on date not null,                          -- 本機日期；跨午夜算開始那天
  started_at   timestamptz not null,
  ended_at     timestamptz,                            -- null＝進行中
  routine_id   uuid references routines(id) on delete set null,
  created_at   timestamptz not null default now(),
  check (ended_at is null or ended_at >= started_at)
);
create index workouts_user_date_idx on workouts (user_id, performed_on);

create table workout_exercises (
  id          uuid primary key,
  user_id     uuid not null default auth.uid() references auth.users(id) on delete cascade,
  workout_id  uuid not null references workouts(id) on delete cascade,
  exercise_id uuid not null references exercises(id) on delete restrict,
  position    smallint not null check (position >= 0),
  -- 有氧卡（2026-10-22）：一張卡＝一列、沒有組。est_kcal 只存不算，欄名刻意不叫 burned
  minutes     numeric(5,1) check (minutes is null or (minutes > 0 and minutes <= 1440)),
  speed_kmh   numeric(4,1) check (speed_kmh is null or (speed_kmh > 0 and speed_kmh <= 40)),
  incline_pct numeric(3,1) check (incline_pct is null or (incline_pct >= 0 and incline_pct <= 40)),
  est_kcal    numeric(6,1) check (est_kcal is null or (est_kcal >= 0 and est_kcal <= 10000)),
  created_at  timestamptz not null default now()
);
create index workout_exercises_workout_idx  on workout_exercises (workout_id);
create index workout_exercises_exercise_idx on workout_exercises (exercise_id);

create table workout_sets (
  id                  uuid primary key,
  user_id             uuid not null default auth.uid() references auth.users(id) on delete cascade,
  workout_exercise_id uuid not null references workout_exercises(id) on delete cascade,
  set_no              smallint not null check (set_no >= 1),
  weight_kg           numeric(6,2) not null check (weight_kg >= 0 and weight_kg <= 1000),
  reps                smallint not null check (reps >= 0 and reps <= 999),
  done                boolean not null default false,
  rpe                 smallint check (rpe is null or rpe between 5 and 10),   -- 2026-10-21：10 − 還能再做幾下；選填
  created_at          timestamptz not null default now()
);
create index workout_sets_we_idx on workout_sets (workout_exercise_id);

alter table exercises         enable row level security;
alter table routines          enable row level security;
alter table routine_exercises enable row level security;
alter table workouts          enable row level security;
alter table workout_exercises enable row level security;
alter table workout_sets      enable row level security;
create policy owner_all on exercises         for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy owner_all on routines          for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy owner_all on routine_exercises for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy owner_all on workouts          for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy owner_all on workout_exercises for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy owner_all on workout_sets      for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
