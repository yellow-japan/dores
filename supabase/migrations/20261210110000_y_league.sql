-- 店舗ページ v1：Yリーグ（200点）。配点・基準・解放段階を設定テーブルで持ち、本部が画面で変えられる。
--  ・期（シーズン）＝4か月。1月/5月/9月始まり（設定で変えられる）。
--  ・5分類（売上20/利益40/営業クオリティ40/組織50/顧客満足度50）＋項目＋基準バンド。
--  ・解放の段階（5段階）。未解放は🔒。点数は解放した項目だけで出す。
--  ・期の途中で配点を変えても、その期は期初の設定で計算する＝設定は「期ごと」に持つ。
--  ・基準はすべて status:review の暫定値（承認後に数値だけ直す）。変更は記録に残す。
--  点数そのものの計算は lib/y-league.ts（読み出し時）。ここは設定と記録と置き場所。冪等。

-- 1) 期（シーズン）
create table if not exists y_league_season (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  name        text not null,
  start_month date not null,     -- 期の最初の月（1日）
  end_month   date not null,     -- 期の最後の月（1日）
  is_current  boolean not null default false,
  created_at  timestamptz not null default now(),
  unique (tenant_id, start_month)
);
comment on table y_league_season is 'Yリーグの期（4か月・1/5/9月始まり）。設定は期ごとに固定';

-- 2) 5分類（期ごと）
create table if not exists y_league_category (
  id         uuid primary key default gen_random_uuid(),
  tenant_id  uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  season_id  uuid not null references y_league_season(id) on delete cascade,
  code       text not null,
  name       text not null,
  max_points numeric not null,
  sort_order integer not null default 0,
  unique (season_id, code)
);
comment on table y_league_category is 'Yリーグの5分類（期ごと・配点）';

-- 3) 項目（期ごと）
create table if not exists y_league_item (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  season_id     uuid not null references y_league_season(id) on delete cascade,
  category_code text not null,
  code          text not null,
  name          text not null,
  max_points    numeric not null,
  auto          boolean not null default false,  -- v1で自動採点できるか
  metric_key    text,                            -- 自動採点の指標キー
  unlock_stage  text not null default '未解放'
                check (unlock_stage in ('未解放','計測開始','店舗公開・試験運用','正式KPI','Yリーグ連携')),
  sort_order    integer not null default 0,
  unique (season_id, code)
);
comment on table y_league_item is 'Yリーグの項目（期ごと・配点・解放段階）。解放＝正式KPI/Yリーグ連携で点数に入る';

-- 4) 点数の基準バンド（期ごと・項目ごと）。raw値が [lower, upper) に入れば points。
create table if not exists y_league_threshold (
  id         uuid primary key default gen_random_uuid(),
  tenant_id  uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  season_id  uuid not null references y_league_season(id) on delete cascade,
  item_code  text not null,
  lower      numeric,       -- 下限（null=-∞）。この値以上
  upper      numeric,       -- 上限（null=+∞）。この値未満
  points     numeric not null,
  sort_order integer not null default 0
);
comment on table y_league_threshold is 'Yリーグの点数バンド（raw値→点）。本部が変えられる';
create index if not exists idx_ylth on y_league_threshold (season_id, item_code, sort_order);

-- 5) 点数の置き場所（スナップショット。v1は読み出し時に計算、ここは将来の保存用）
create table if not exists y_league_score (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  store_id    uuid not null references stores(id) on delete restrict,
  season_id   uuid not null references y_league_season(id) on delete cascade,
  item_code   text not null,
  raw_value   numeric,
  points      numeric,
  computed_at timestamptz not null default now(),
  unique (tenant_id, store_id, season_id, item_code)
);
comment on table y_league_score is 'Yリーグの点数（店×期×項目）。v1は読み出し時に計算。将来のスナップショット用';

-- 6) 変更の記録
create table if not exists y_league_change_log (
  id         uuid primary key default gen_random_uuid(),
  tenant_id  uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  changed_by uuid references people(id) on delete set null,
  changed_at timestamptz not null default now(),
  summary    text not null,
  detail     jsonb
);
comment on table y_league_change_log is 'Yリーグの基準・配点・解放段階の変更記録';
create index if not exists idx_ylchg on y_league_change_log (tenant_id, changed_at desc);

-- -------------------------------------------------------------
-- 期に初期設定（5分類・項目・基準バンド）を入れる。内部用・冪等。
-- -------------------------------------------------------------
create or replace function seed_y_league_season_for(p_tenant uuid, p_season uuid)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare v_tenant uuid := p_tenant;
begin
  -- 分類
  insert into y_league_category (tenant_id, season_id, code, name, max_points, sort_order) values
    (v_tenant,p_season,'sales','売上',20,1),
    (v_tenant,p_season,'profit','利益',40,2),
    (v_tenant,p_season,'quality','営業クオリティ',40,3),
    (v_tenant,p_season,'organization','組織',50,4),
    (v_tenant,p_season,'customer','顧客満足度',50,5)
  on conflict (season_id, code) do nothing;

  -- 項目（v1自動＝売上/利益の5項目は正式KPI、それ以外は未解放🔒）
  insert into y_league_item (tenant_id, season_id, category_code, code, name, max_points, auto, metric_key, unlock_stage, sort_order) values
    (v_tenant,p_season,'sales','sales_yoy','売上 昨対',10,true,'sales_yoy','正式KPI',1),
    (v_tenant,p_season,'sales','sales_budget','売上 予算達成率',10,true,'sales_budget_rate','正式KPI',2),
    (v_tenant,p_season,'profit','op_profit_budget','営業利益 予算達成率',10,true,'profit_budget_rate','正式KPI',1),
    (v_tenant,p_season,'profit','cost_rate','原価率',15,true,'cost_rate_diff','正式KPI',2),
    (v_tenant,p_season,'profit','sph','人時売上',15,true,'sales_per_hour','正式KPI',3),
    (v_tenant,p_season,'quality','qsca_q','Q（クオリティ）',10,false,null,'未解放',1),
    (v_tenant,p_season,'quality','qsca_s','S（サービス）',10,false,null,'未解放',2),
    (v_tenant,p_season,'quality','qsca_c','C（クレンリネス）',10,false,null,'未解放',3),
    (v_tenant,p_season,'quality','qsca_a','A（アトモスフィア）',10,false,null,'未解放',4),
    (v_tenant,p_season,'organization','people_power','現在の人材力',15,false,null,'未解放',1),
    (v_tenant,p_season,'organization','growth','成長力',15,false,null,'未解放',2),
    (v_tenant,p_season,'organization','forum','キャストフォーラム',20,false,null,'未解放',3),
    (v_tenant,p_season,'customer','g_rating','Google口コミ評価',10,false,null,'未解放',1),
    (v_tenant,p_season,'customer','g_rate','Google口コミ獲得率',10,false,null,'未解放',2),
    (v_tenant,p_season,'customer','cs','お客様満足度',15,false,null,'未解放',3),
    (v_tenant,p_season,'customer','revisit','再来店意欲',15,false,null,'未解放',4)
  on conflict (season_id, code) do nothing;

  -- 基準バンド（暫定値）。既にあれば入れ直さない。
  if not exists (select 1 from y_league_threshold where season_id = p_season) then
    -- 率系（昨対・予算達成率・営業利益予算達成率）10点
    insert into y_league_threshold (tenant_id, season_id, item_code, lower, upper, points, sort_order)
    select v_tenant, p_season, code, lower, upper, points, so
    from (values ('sales_yoy'),('sales_budget'),('op_profit_budget')) as it(code)
    cross join (values
      (null::numeric, 0.98::numeric, 0::numeric, 1),
      (0.98, 1.00, 1, 2),
      (1.00, 1.05, 5, 3),
      (1.05, 1.10, 7, 4),
      (1.10, null, 10, 5)
    ) as b(lower, upper, points, so);

    -- 原価率（予算原価率との差＝ポイント。低いほど良い）15点
    insert into y_league_threshold (tenant_id, season_id, item_code, lower, upper, points, sort_order) values
      (v_tenant,p_season,'cost_rate',null,0.0000001,15,1),
      (v_tenant,p_season,'cost_rate',0.0000001,0.5,12,2),
      (v_tenant,p_season,'cost_rate',0.5,1,9,3),
      (v_tenant,p_season,'cost_rate',1,1.5,6,4),
      (v_tenant,p_season,'cost_rate',1.5,2,3,5),
      (v_tenant,p_season,'cost_rate',2,null,0,6);

    -- 人時売上（円）15点
    insert into y_league_threshold (tenant_id, season_id, item_code, lower, upper, points, sort_order) values
      (v_tenant,p_season,'sph',null,5000,0,1),
      (v_tenant,p_season,'sph',5000,5500,3,2),
      (v_tenant,p_season,'sph',5500,6000,6,3),
      (v_tenant,p_season,'sph',6000,6500,9,4),
      (v_tenant,p_season,'sph',6500,7000,12,5),
      (v_tenant,p_season,'sph',7000,null,15,6);
  end if;
end $$;
revoke execute on function seed_y_league_season_for(uuid,uuid) from public, anon;
grant execute on function seed_y_league_season_for(uuid,uuid) to authenticated, service_role;

-- 当会社に初期設定を入れる（current_tenant_id を使う薄いラッパー）
create or replace function seed_y_league_defaults(p_season uuid)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  perform seed_y_league_season_for(current_tenant_id(), p_season);
end $$;
revoke execute on function seed_y_league_defaults(uuid) from public, anon;
grant execute on function seed_y_league_defaults(uuid) to authenticated;

-- 期を作る（本部）。初期設定も入れる。make_current=true なら当期にする。
create or replace function create_y_league_season(p_name text, p_start date, p_end date, p_make_current boolean default false)
returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare v_id uuid; v_tenant uuid := current_tenant_id();
begin
  if not is_mas() then raise exception '権限がありません'; end if;
  insert into y_league_season (tenant_id, name, start_month, end_month, is_current)
    values (v_tenant, p_name, date_trunc('month',p_start)::date, date_trunc('month',p_end)::date, coalesce(p_make_current,false))
  on conflict (tenant_id, start_month) do update set name=excluded.name, end_month=excluded.end_month
  returning id into v_id;
  if coalesce(p_make_current,false) then
    update y_league_season set is_current = (id = v_id) where tenant_id = v_tenant;
  end if;
  perform seed_y_league_defaults(v_id);
  return v_id;
end $$;
revoke execute on function create_y_league_season(text,date,date,boolean) from public, anon;
grant execute on function create_y_league_season(text,date,date,boolean) to authenticated;

-- 変更を記録する。内部用。
create or replace function log_y_league_change(p_summary text, p_detail jsonb)
returns void language sql security definer set search_path = public, pg_temp as $$
  insert into y_league_change_log (tenant_id, changed_by, summary, detail)
    values (current_tenant_id(), current_person_id(), p_summary, p_detail);
$$;
revoke execute on function log_y_league_change(text,jsonb) from public, anon;
grant execute on function log_y_league_change(text,jsonb) to authenticated;

-- 項目の解放段階・配点を変える（本部）。記録に残す。
create or replace function set_y_league_item(p_season uuid, p_code text, p_stage text, p_points numeric)
returns boolean language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not is_mas() then raise exception '権限がありません'; end if;
  update y_league_item set
    unlock_stage = coalesce(p_stage, unlock_stage),
    max_points   = coalesce(p_points, max_points)
  where tenant_id = current_tenant_id() and season_id = p_season and code = p_code;
  if not found then raise exception 'その項目は見つかりません'; end if;
  perform log_y_league_change('項目を変更: '||p_code, jsonb_build_object('season',p_season,'code',p_code,'stage',p_stage,'points',p_points));
  return true;
end $$;
revoke execute on function set_y_league_item(uuid,text,text,numeric) from public, anon;
grant execute on function set_y_league_item(uuid,text,text,numeric) to authenticated;

-- 基準バンドを入れ直す（本部）。項目まるごと置き換え。記録に残す。
create or replace function set_y_league_thresholds(p_season uuid, p_code text, p_bands jsonb)
returns boolean language plpgsql security definer set search_path = public, pg_temp as $$
declare b jsonb; i int := 0;
begin
  if not is_mas() then raise exception '権限がありません'; end if;
  delete from y_league_threshold where tenant_id = current_tenant_id() and season_id = p_season and item_code = p_code;
  for b in select * from jsonb_array_elements(coalesce(p_bands,'[]'::jsonb)) loop
    i := i + 1;
    insert into y_league_threshold (tenant_id, season_id, item_code, lower, upper, points, sort_order)
      values (current_tenant_id(), p_season, p_code,
              nullif(b->>'lower','')::numeric, nullif(b->>'upper','')::numeric, (b->>'points')::numeric, i);
  end loop;
  perform log_y_league_change('基準を変更: '||p_code, jsonb_build_object('season',p_season,'code',p_code,'bands',p_bands));
  return true;
end $$;
revoke execute on function set_y_league_thresholds(uuid,text,jsonb) from public, anon;
grant execute on function set_y_league_thresholds(uuid,text,jsonb) to authenticated;

-- -------------------------------------------------------------
-- RLS（設定は会社の人は読める・変更は本部だけ関数経由。変更記録は本部だけ）
-- -------------------------------------------------------------
alter table y_league_season    enable row level security;
alter table y_league_category  enable row level security;
alter table y_league_item      enable row level security;
alter table y_league_threshold enable row level security;
alter table y_league_score     enable row level security;
alter table y_league_change_log enable row level security;

drop policy if exists yls_sel on y_league_season;
create policy yls_sel on y_league_season for select to authenticated using (tenant_id = current_tenant_id());
drop policy if exists ylc_sel on y_league_category;
create policy ylc_sel on y_league_category for select to authenticated using (tenant_id = current_tenant_id());
drop policy if exists yli_sel on y_league_item;
create policy yli_sel on y_league_item for select to authenticated using (tenant_id = current_tenant_id());
drop policy if exists ylt_sel on y_league_threshold;
create policy ylt_sel on y_league_threshold for select to authenticated using (tenant_id = current_tenant_id());
drop policy if exists ylsc_sel on y_league_score;
create policy ylsc_sel on y_league_score for select to authenticated using (tenant_id = current_tenant_id() and can_see_sales(store_id));
drop policy if exists ylchg_sel on y_league_change_log;
create policy ylchg_sel on y_league_change_log for select to authenticated using (tenant_id = current_tenant_id() and is_mas());

-- -------------------------------------------------------------
-- 期の初期データ（yellow）。当期＝今日(2026-12)を含む 2026-09〜2026-12、次期も作る。
-- -------------------------------------------------------------
do $$
declare v_tenant uuid := '0000ffff-0000-0000-0000-000000000001'; s uuid;
begin
  perform set_config('request.jwt.claims', json_build_object('role','service_role')::text, true);
  -- seed系関数は current_tenant_id() を使うので、直接 insert してから seed を呼ぶ
  if not exists (select 1 from y_league_season where tenant_id = v_tenant and start_month = '2026-09-01') then
    insert into y_league_season (tenant_id, name, start_month, end_month, is_current)
      values (v_tenant,'2026年 9〜12月期','2026-09-01','2026-12-01',true) returning id into s;
    perform seed_y_league_season_for(v_tenant, s);
  end if;
  if not exists (select 1 from y_league_season where tenant_id = v_tenant and start_month = '2027-01-01') then
    insert into y_league_season (tenant_id, name, start_month, end_month, is_current)
      values (v_tenant,'2027年 1〜4月期','2027-01-01','2027-04-01',false) returning id into s;
    perform seed_y_league_season_for(v_tenant, s);
  end if;
end $$;
