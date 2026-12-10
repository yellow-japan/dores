-- 店舗ページ v1：予算と目標売上（2本立て。代表 2026-12-10）。
--  ① 予算（本部が決める）：店×月の売上予算・営業利益予算・予算原価率・客数予算。入力=本部（SVは本部スイッチONのとき担当店）。Yリーグの計算に使う。
--  ② 目標売上（店が決める）：店×月の目標売上。入力=店長（自店）。Yリーグには使わない。
--  日割り：月の数字を曜日の重みで日に割る。祝日は土日と同じ重みを初期値に。重みは本部と店長(自店)が設定。
--          予算の日割り手直し=本部、目標の日割り手直し=店長。直した日は印、合計とのズレは表示。
--  書き込みは関数だけ。閲覧は can_see_sales を流用。冪等。

-- 0) 祝日（全社共通）
create table if not exists holidays (
  holiday_date date primary key,
  name text
);
comment on table holidays is '日本の祝日（全社共通）。予算・目標の日割りで祝日の重みを使う日';

-- 1) 予算（本部が決める。店×月）
create table if not exists store_budget (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  store_id      uuid not null references stores(id)  on delete restrict,
  month         date not null,
  sales_budget           numeric,
  operating_profit_budget numeric,
  budget_cost_rate       numeric,   -- 0〜1
  guests_budget          integer,
  updated_by    uuid references people(id) on delete set null,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  unique (tenant_id, store_id, month)
);
comment on table store_budget is '店×月の予算（本部が決める）。Yリーグの予算達成率・原価率差に使う';
create index if not exists idx_sbdg_store_month on store_budget (tenant_id, store_id, month);
drop trigger if exists trg_sbdg_updated on store_budget;
create trigger trg_sbdg_updated before update on store_budget for each row execute function set_updated_at();

-- 2) 目標売上（店が決める。店×月）
create table if not exists store_target (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  store_id      uuid not null references stores(id)  on delete restrict,
  month         date not null,
  target_sales  numeric,
  updated_by    uuid references people(id) on delete set null,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  unique (tenant_id, store_id, month)
);
comment on table store_target is '店×月の目標売上（店長が決める）。予算とは別・Yリーグには使わない';
create index if not exists idx_stgt_store_month on store_target (tenant_id, store_id, month);
drop trigger if exists trg_stgt_updated on store_target;
create trigger trg_stgt_updated before update on store_target for each row execute function set_updated_at();

-- 3) 曜日の重み（店ごと・予算と目標で共通）。weekday 0=日〜6=土、7=祝日。無ければ1。
create table if not exists store_budget_weekday (
  id         uuid primary key default gen_random_uuid(),
  tenant_id  uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  store_id   uuid not null references stores(id)  on delete restrict,
  weekday    smallint not null check (weekday between 0 and 7),
  weight     numeric not null default 1,
  updated_at timestamptz not null default now(),
  unique (tenant_id, store_id, weekday)
);
comment on table store_budget_weekday is '店ごとの曜日の重み（0=日〜6=土、7=祝日）。予算・目標の日割り共通。無い曜日は1';

-- 4) 日別（予算）
create table if not exists store_budget_daily (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  store_id      uuid not null references stores(id)  on delete restrict,
  business_date date not null,
  amount        numeric not null default 0,
  is_edited     boolean not null default false,
  is_closed     boolean not null default false,
  updated_by    uuid references people(id) on delete set null,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  unique (tenant_id, store_id, business_date)
);
comment on table store_budget_daily is '日別予算（本部が手直し可）';
create index if not exists idx_sbdd_store_date on store_budget_daily (tenant_id, store_id, business_date);
drop trigger if exists trg_sbdd_updated on store_budget_daily;
create trigger trg_sbdd_updated before update on store_budget_daily for each row execute function set_updated_at();

-- 5) 日別（目標）
create table if not exists store_target_daily (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  store_id      uuid not null references stores(id)  on delete restrict,
  business_date date not null,
  amount        numeric not null default 0,
  is_edited     boolean not null default false,
  is_closed     boolean not null default false,
  updated_by    uuid references people(id) on delete set null,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  unique (tenant_id, store_id, business_date)
);
comment on table store_target_daily is '日別目標売上（店長が手直し可）';
create index if not exists idx_stdd_store_date on store_target_daily (tenant_id, store_id, business_date);
drop trigger if exists trg_stdd_updated on store_target_daily;
create trigger trg_stdd_updated before update on store_target_daily for each row execute function set_updated_at();

-- 6) 店舗ページの会社設定（SVの予算入力スイッチ。初期OFF）
create table if not exists store_page_config (
  tenant_id       uuid primary key references tenants(id) on delete cascade,
  allow_sv_budget boolean not null default false,  -- SVも担当店の予算を入力できる
  updated_at      timestamptz not null default now()
);
comment on table store_page_config is '店舗ページの会社ごと設定（SVの予算入力可否など）';

-- -------------------------------------------------------------
-- 判定関数
-- -------------------------------------------------------------
-- 店を管理（PLの入力）してよいか：本部=全店／SV(AREA)=担当エリア／店長(LEA)=自店
create or replace function can_manage_store(p_store_id uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select
    is_mas()
    or exists (
      select 1 from role_grants g join stores s on s.id = p_store_id
      where g.person_id = current_person_id() and g.role = 'AREA' and g.scope = 'area'
        and g.scope_id = s.area_id and g.start_on <= current_date and g.end_on is null )
    or exists (
      select 1 from role_grants g
      where g.person_id = current_person_id() and g.role = 'LEA'
        and g.start_on <= current_date and g.end_on is null
        and ( (g.scope = 'store' and g.scope_id = p_store_id)
           or exists (select 1 from assignments a
               where a.person_id = current_person_id() and a.store_id = p_store_id
                 and a.start_on <= current_date and a.end_on is null) ) );
$$;
grant execute on function can_manage_store(uuid) to authenticated;

-- 店長(LEA)が自店か（内部ヘルパー相当）。目標・重みの判定に使う。
create or replace function is_store_leader(p_store_id uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select exists (
    select 1 from role_grants g
    where g.person_id = current_person_id() and g.role = 'LEA'
      and g.start_on <= current_date and g.end_on is null
      and ( (g.scope = 'store' and g.scope_id = p_store_id)
         or exists (select 1 from assignments a
             where a.person_id = current_person_id() and a.store_id = p_store_id
               and a.start_on <= current_date and a.end_on is null) ) );
$$;
grant execute on function is_store_leader(uuid) to authenticated;

-- 予算を入力してよいか：本部＝全店／SV＝会社スイッチONのとき担当エリア（店長は不可）
create or replace function can_edit_budget(p_store_id uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select
    is_mas()
    or ( coalesce((select allow_sv_budget from store_page_config where tenant_id = current_tenant_id()), false)
         and exists (
           select 1 from role_grants g join stores s on s.id = p_store_id
           where g.person_id = current_person_id() and g.role = 'AREA' and g.scope = 'area'
             and g.scope_id = s.area_id and g.start_on <= current_date and g.end_on is null ) );
$$;
grant execute on function can_edit_budget(uuid) to authenticated;

-- 目標売上を入力してよいか：店長＝自店（本部も可）
create or replace function can_edit_target(p_store_id uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select is_mas() or is_store_leader(p_store_id);
$$;
grant execute on function can_edit_target(uuid) to authenticated;

-- 曜日の重みを設定してよいか：本部と店長(自店)
create or replace function can_edit_weights(p_store_id uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select is_mas() or is_store_leader(p_store_id);
$$;
grant execute on function can_edit_weights(uuid) to authenticated;

-- ある店・ある日の曜日重み（祝日は7）。無ければ1。
create or replace function budget_day_weight(p_store uuid, p_date date)
returns numeric language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(
    (select w.weight from store_budget_weekday w
      where w.store_id = p_store
        and w.weekday = case when exists (select 1 from holidays h where h.holiday_date = p_date)
                             then 7 else extract(dow from p_date)::int end),
    1);
$$;
grant execute on function budget_day_weight(uuid, date) to authenticated;

-- -------------------------------------------------------------
-- 日別の配分（予算・目標で共通ロジック。手直し日は上書きしない）
-- -------------------------------------------------------------
create or replace function rebuild_budget_daily(p_store uuid, p_month date)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_tenant uuid := current_tenant_id();
  v_start date := date_trunc('month', p_month)::date;
  v_end   date := (date_trunc('month', p_month) + interval '1 month' - interval '1 day')::date;
  v_amt numeric; v_total_w numeric; d date; v_w numeric;
begin
  select sales_budget into v_amt from store_budget where tenant_id=v_tenant and store_id=p_store and month=v_start;
  v_amt := coalesce(v_amt, 0);
  select coalesce(sum(budget_day_weight(p_store, g::date)),0) into v_total_w
    from generate_series(v_start, v_end, interval '1 day') g;
  d := v_start;
  while d <= v_end loop
    if not exists (select 1 from store_budget_daily where tenant_id=v_tenant and store_id=p_store and business_date=d and is_edited) then
      v_w := budget_day_weight(p_store, d);
      insert into store_budget_daily (tenant_id, store_id, business_date, amount, is_edited, is_closed)
        values (v_tenant, p_store, d, case when v_total_w>0 then round(v_amt*v_w/v_total_w) else 0 end, false, false)
      on conflict (tenant_id, store_id, business_date) do update set amount=excluded.amount, is_edited=false, is_closed=false, updated_at=now();
    end if;
    d := d + 1;
  end loop;
end $$;
revoke execute on function rebuild_budget_daily(uuid, date) from public, anon;
grant execute on function rebuild_budget_daily(uuid, date) to authenticated;

create or replace function rebuild_target_daily(p_store uuid, p_month date)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_tenant uuid := current_tenant_id();
  v_start date := date_trunc('month', p_month)::date;
  v_end   date := (date_trunc('month', p_month) + interval '1 month' - interval '1 day')::date;
  v_amt numeric; v_total_w numeric; d date; v_w numeric;
begin
  select target_sales into v_amt from store_target where tenant_id=v_tenant and store_id=p_store and month=v_start;
  v_amt := coalesce(v_amt, 0);
  select coalesce(sum(budget_day_weight(p_store, g::date)),0) into v_total_w
    from generate_series(v_start, v_end, interval '1 day') g;
  d := v_start;
  while d <= v_end loop
    if not exists (select 1 from store_target_daily where tenant_id=v_tenant and store_id=p_store and business_date=d and is_edited) then
      v_w := budget_day_weight(p_store, d);
      insert into store_target_daily (tenant_id, store_id, business_date, amount, is_edited, is_closed)
        values (v_tenant, p_store, d, case when v_total_w>0 then round(v_amt*v_w/v_total_w) else 0 end, false, false)
      on conflict (tenant_id, store_id, business_date) do update set amount=excluded.amount, is_edited=false, is_closed=false, updated_at=now();
    end if;
    d := d + 1;
  end loop;
end $$;
revoke execute on function rebuild_target_daily(uuid, date) from public, anon;
grant execute on function rebuild_target_daily(uuid, date) to authenticated;

-- -------------------------------------------------------------
-- 書き込み関数
-- -------------------------------------------------------------
-- 予算を保存（本部／SVスイッチ）
create or replace function set_store_budget(
  p_store uuid, p_month date, p_sales numeric, p_profit numeric, p_cost_rate numeric, p_guests integer
) returns boolean language plpgsql security definer set search_path = public, pg_temp as $$
declare v_start date := date_trunc('month', p_month)::date;
begin
  if not can_edit_budget(p_store) then raise exception '権限がありません'; end if;
  if not exists (select 1 from stores where id=p_store and tenant_id=current_tenant_id()) then raise exception 'その店は見つかりません'; end if;
  insert into store_budget (tenant_id, store_id, month, sales_budget, operating_profit_budget, budget_cost_rate, guests_budget, updated_by)
    values (current_tenant_id(), p_store, v_start, p_sales, p_profit, p_cost_rate, p_guests, current_person_id())
  on conflict (tenant_id, store_id, month) do update set
    sales_budget=excluded.sales_budget, operating_profit_budget=excluded.operating_profit_budget,
    budget_cost_rate=excluded.budget_cost_rate, guests_budget=excluded.guests_budget,
    updated_by=excluded.updated_by, updated_at=now();
  perform rebuild_budget_daily(p_store, v_start);
  return true;
end $$;
revoke execute on function set_store_budget(uuid,date,numeric,numeric,numeric,integer) from public, anon;
grant execute on function set_store_budget(uuid,date,numeric,numeric,numeric,integer) to authenticated;

-- 目標売上を保存（店長／本部）
create or replace function set_store_target(p_store uuid, p_month date, p_target numeric)
returns boolean language plpgsql security definer set search_path = public, pg_temp as $$
declare v_start date := date_trunc('month', p_month)::date;
begin
  if not can_edit_target(p_store) then raise exception '権限がありません'; end if;
  if not exists (select 1 from stores where id=p_store and tenant_id=current_tenant_id()) then raise exception 'その店は見つかりません'; end if;
  insert into store_target (tenant_id, store_id, month, target_sales, updated_by)
    values (current_tenant_id(), p_store, v_start, p_target, current_person_id())
  on conflict (tenant_id, store_id, month) do update set target_sales=excluded.target_sales, updated_by=excluded.updated_by, updated_at=now();
  perform rebuild_target_daily(p_store, v_start);
  return true;
end $$;
revoke execute on function set_store_target(uuid,date,numeric) from public, anon;
grant execute on function set_store_target(uuid,date,numeric) to authenticated;

-- 曜日の重みを保存（本部・店長）。予算と目標の両方を配分し直す。
create or replace function set_budget_weekday(p_store uuid, p_weekday smallint, p_weight numeric)
returns boolean language plpgsql security definer set search_path = public, pg_temp as $$
declare m date;
begin
  if not can_edit_weights(p_store) then raise exception '権限がありません'; end if;
  if p_weekday < 0 or p_weekday > 7 then raise exception '曜日が不正です'; end if;
  insert into store_budget_weekday (tenant_id, store_id, weekday, weight)
    values (current_tenant_id(), p_store, p_weekday, greatest(coalesce(p_weight,1),0))
  on conflict (tenant_id, store_id, weekday) do update set weight=excluded.weight, updated_at=now();
  for m in select month from store_budget where tenant_id=current_tenant_id() and store_id=p_store loop
    perform rebuild_budget_daily(p_store, m);
  end loop;
  for m in select month from store_target where tenant_id=current_tenant_id() and store_id=p_store loop
    perform rebuild_target_daily(p_store, m);
  end loop;
  return true;
end $$;
revoke execute on function set_budget_weekday(uuid,smallint,numeric) from public, anon;
grant execute on function set_budget_weekday(uuid,smallint,numeric) to authenticated;

-- 日別予算を手で直す（本部）
create or replace function set_budget_daily(p_store uuid, p_date date, p_amount numeric, p_closed boolean default false)
returns boolean language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not can_edit_budget(p_store) then raise exception '権限がありません'; end if;
  insert into store_budget_daily (tenant_id, store_id, business_date, amount, is_edited, is_closed, updated_by)
    values (current_tenant_id(), p_store, p_date, case when p_closed then 0 else coalesce(p_amount,0) end, true, coalesce(p_closed,false), current_person_id())
  on conflict (tenant_id, store_id, business_date) do update set
    amount=case when excluded.is_closed then 0 else excluded.amount end, is_edited=true, is_closed=excluded.is_closed, updated_by=excluded.updated_by, updated_at=now();
  return true;
end $$;
revoke execute on function set_budget_daily(uuid,date,numeric,boolean) from public, anon;
grant execute on function set_budget_daily(uuid,date,numeric,boolean) to authenticated;

-- 日別目標を手で直す（店長）
create or replace function set_target_daily(p_store uuid, p_date date, p_amount numeric, p_closed boolean default false)
returns boolean language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not can_edit_target(p_store) then raise exception '権限がありません'; end if;
  insert into store_target_daily (tenant_id, store_id, business_date, amount, is_edited, is_closed, updated_by)
    values (current_tenant_id(), p_store, p_date, case when p_closed then 0 else coalesce(p_amount,0) end, true, coalesce(p_closed,false), current_person_id())
  on conflict (tenant_id, store_id, business_date) do update set
    amount=case when excluded.is_closed then 0 else excluded.amount end, is_edited=true, is_closed=excluded.is_closed, updated_by=excluded.updated_by, updated_at=now();
  return true;
end $$;
revoke execute on function set_target_daily(uuid,date,numeric,boolean) from public, anon;
grant execute on function set_target_daily(uuid,date,numeric,boolean) to authenticated;

-- 日別を自動配分に戻す
create or replace function reset_budget_daily(p_store uuid, p_date date)
returns boolean language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not can_edit_budget(p_store) then raise exception '権限がありません'; end if;
  update store_budget_daily set is_edited=false, is_closed=false where tenant_id=current_tenant_id() and store_id=p_store and business_date=p_date;
  perform rebuild_budget_daily(p_store, p_date);
  return true;
end $$;
revoke execute on function reset_budget_daily(uuid,date) from public, anon;
grant execute on function reset_budget_daily(uuid,date) to authenticated;

create or replace function reset_target_daily(p_store uuid, p_date date)
returns boolean language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not can_edit_target(p_store) then raise exception '権限がありません'; end if;
  update store_target_daily set is_edited=false, is_closed=false where tenant_id=current_tenant_id() and store_id=p_store and business_date=p_date;
  perform rebuild_target_daily(p_store, p_date);
  return true;
end $$;
revoke execute on function reset_target_daily(uuid,date) from public, anon;
grant execute on function reset_target_daily(uuid,date) to authenticated;

-- 会社設定（SVの予算入力スイッチ）。本部だけ。
create or replace function set_store_page_config(p_allow_sv_budget boolean)
returns boolean language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not is_mas() then raise exception '権限がありません'; end if;
  insert into store_page_config (tenant_id, allow_sv_budget, updated_at)
    values (current_tenant_id(), coalesce(p_allow_sv_budget,false), now())
  on conflict (tenant_id) do update set allow_sv_budget=excluded.allow_sv_budget, updated_at=now();
  return true;
end $$;
revoke execute on function set_store_page_config(boolean) from public, anon;
grant execute on function set_store_page_config(boolean) to authenticated;

-- -------------------------------------------------------------
-- RLS（閲覧は can_see_sales。祝日は全員読める。書き込みは関数だけ）
-- -------------------------------------------------------------
alter table holidays             enable row level security;
alter table store_budget         enable row level security;
alter table store_target         enable row level security;
alter table store_budget_weekday enable row level security;
alter table store_budget_daily   enable row level security;
alter table store_target_daily   enable row level security;
alter table store_page_config    enable row level security;

drop policy if exists hol_sel on holidays;
create policy hol_sel on holidays for select to authenticated using (true);
drop policy if exists sbdg_sel on store_budget;
create policy sbdg_sel on store_budget for select to authenticated using (tenant_id=current_tenant_id() and can_see_sales(store_id));
drop policy if exists stgt_sel on store_target;
create policy stgt_sel on store_target for select to authenticated using (tenant_id=current_tenant_id() and can_see_sales(store_id));
drop policy if exists sbwk_sel on store_budget_weekday;
create policy sbwk_sel on store_budget_weekday for select to authenticated using (tenant_id=current_tenant_id() and can_see_sales(store_id));
drop policy if exists sbdd_sel on store_budget_daily;
create policy sbdd_sel on store_budget_daily for select to authenticated using (tenant_id=current_tenant_id() and can_see_sales(store_id));
drop policy if exists stdd_sel on store_target_daily;
create policy stdd_sel on store_target_daily for select to authenticated using (tenant_id=current_tenant_id() and can_see_sales(store_id));
drop policy if exists spc_sel on store_page_config;
create policy spc_sel on store_page_config for select to authenticated using (tenant_id=current_tenant_id());

-- 祝日の初期データ（2026〜2027・日本の祝日）。冪等。
insert into holidays (holiday_date, name) values
  ('2026-01-01','元日'),('2026-01-12','成人の日'),('2026-02-11','建国記念の日'),
  ('2026-02-23','天皇誕生日'),('2026-03-20','春分の日'),('2026-04-29','昭和の日'),
  ('2026-05-03','憲法記念日'),('2026-05-04','みどりの日'),('2026-05-05','こどもの日'),
  ('2026-05-06','振替休日'),('2026-07-20','海の日'),('2026-08-11','山の日'),
  ('2026-09-21','敬老の日'),('2026-09-22','国民の休日'),('2026-09-23','秋分の日'),
  ('2026-10-12','スポーツの日'),('2026-11-03','文化の日'),('2026-11-23','勤労感謝の日'),
  ('2027-01-01','元日'),('2027-01-11','成人の日'),('2027-02-11','建国記念の日'),
  ('2027-02-23','天皇誕生日'),('2027-03-21','春分の日'),('2027-03-22','振替休日'),
  ('2027-04-29','昭和の日'),('2027-05-03','憲法記念日'),('2027-05-04','みどりの日'),
  ('2027-05-05','こどもの日'),('2027-07-19','海の日'),('2027-08-11','山の日'),
  ('2027-09-20','敬老の日'),('2027-09-23','秋分の日'),('2027-10-11','スポーツの日'),
  ('2027-11-03','文化の日'),('2027-11-23','勤労感謝の日')
on conflict (holiday_date) do nothing;
