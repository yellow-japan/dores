-- DO'reS 売上管理（全店の数字を一覧）。代表決定 2026-12-13。
--   店舗ページと同じ着地予想関数を使う。人時売上・仕入れ原価率はPLを使わず、店×日の置き場から計算（無ければ準備中）。
--   見られる店だけ（can_see_sales）。合計にも見られない店は入れない。

-- 機能（新機能は全社hidden＝yellowもhidden）
insert into features (key, name, description, stage, layer, current_version, sort_order, category, parent_key, requires_key) values
  ('sales_overview','売上管理','全店の数字を一覧で見る（前日・累計・着地予想・客数・客単価ほか）','planning','FUTURE','v1.0',230,'store',null,null)
on conflict (key) do update set name=excluded.name, description=excluded.description, category=excluded.category,
  layer=excluded.layer, parent_key=excluded.parent_key, requires_key=excluded.requires_key, sort_order=excluded.sort_order;

-- 置き場①：店×日の総労働時間（今後シフト・タイムカードが入れる）
create table if not exists store_labor_daily (
  tenant_id     uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  store_id      uuid not null references stores(id)  on delete restrict,
  business_date date not null,
  labor_hours   numeric,
  updated_at    timestamptz not null default now(),
  primary key (store_id, business_date)
);
comment on table store_labor_daily is '店×日の総労働時間の置き場（人時売上用）。今後シフト・タイムカードが入れる';

-- 置き場②：店×日の仕入れ（今後インフォマート取込が入れる）
create table if not exists store_purchase_daily (
  tenant_id     uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  store_id      uuid not null references stores(id)  on delete restrict,
  business_date date not null,
  food          numeric,
  drink         numeric,
  updated_at    timestamptz not null default now(),
  primary key (store_id, business_date)
);
comment on table store_purchase_daily is '店×日の仕入れ(食材・ドリンク)の置き場（仕入れ原価率用）。今後インフォマート取込が入れる';

alter table store_labor_daily    enable row level security;
alter table store_purchase_daily enable row level security;
drop policy if exists sld_sel on store_labor_daily;
create policy sld_sel on store_labor_daily for select to authenticated using (can_see_sales(store_id));
drop policy if exists sld_wr on store_labor_daily;
create policy sld_wr on store_labor_daily for all to authenticated using (tenant_id=current_tenant_id() and is_mas()) with check (tenant_id=current_tenant_id() and is_mas());
drop policy if exists spd_sel on store_purchase_daily;
create policy spd_sel on store_purchase_daily for select to authenticated using (can_see_sales(store_id));
drop policy if exists spd_wr on store_purchase_daily;
create policy spd_wr on store_purchase_daily for all to authenticated using (tenant_id=current_tenant_id() and is_mas()) with check (tenant_id=current_tenant_id() and is_mas());

-- 色分けの基準（本部が変えられる）
create table if not exists sales_overview_config (
  tenant_id   uuid primary key references tenants(id) on delete restrict default current_tenant_id(),
  budget_good numeric not null default 1.0,   -- これ以上=緑
  budget_bad  numeric not null default 0.95,  -- これ未満=赤
  updated_by  uuid references people(id) on delete set null,
  updated_at  timestamptz not null default now()
);
-- 読み書きは関数(SECURITY DEFINER)経由のみ。直接アクセスは防ぐ（RLS有効・ポリシーなし）。
alter table sales_overview_config enable row level security;
create or replace function sales_overview_config_for()
returns table(budget_good numeric, budget_bad numeric)
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(c.budget_good,1.0), coalesce(c.budget_bad,0.95)
  from (select 1) one
  left join sales_overview_config c on c.tenant_id = current_acting_tenant_id();
$$;
grant execute on function sales_overview_config_for() to authenticated;
create or replace function set_sales_overview_config(p_good numeric, p_bad numeric)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not is_mas() then raise exception '変えられるのは本部だけです'; end if;
  insert into sales_overview_config (tenant_id, budget_good, budget_bad, updated_by)
    values (current_acting_tenant_id(), p_good, p_bad, current_person_id())
  on conflict (tenant_id) do update set budget_good=excluded.budget_good, budget_bad=excluded.budget_bad,
    updated_by=current_person_id(), updated_at=now();
end $$;
revoke execute on function set_sales_overview_config(numeric,numeric) from public, anon;
grant  execute on function set_sales_overview_config(numeric,numeric) to authenticated;

-- 全店まとめて（見られる店だけ）。1回で計算。
create or replace function sales_overview(p_date date)
returns table(
  store_id uuid, store_name text, area_id uuid, area_name text,
  day_sales numeric, day_budget numeric, day_budget_rate numeric, day_prevyear numeric, day_prevyear_rate numeric,
  mtd_sales numeric, mtd_budget numeric, mtd_budget_rate numeric,
  forecast_sales numeric, forecast_budget_rate numeric, forecast_target_rate numeric, month_budget numeric, month_target numeric,
  day_guests int, mtd_guests int, day_aov numeric, mtd_aov numeric,
  day_labor numeric, mtd_labor numeric, day_sph numeric, mtd_sph numeric,
  day_food numeric, day_drink numeric, mtd_purchase numeric, day_cost_rate numeric, mtd_cost_rate numeric,
  budget_cost_rate numeric
) language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  v_ms date := date_trunc('month', p_date)::date;
  v_py date := p_date - 364;  -- 前年の同じ曜日
  s record; f record;
  v_dsales numeric; v_dguests int; v_dbud numeric; v_py_sales numeric;
  v_msales numeric; v_mguests int; v_mbud numeric;
  v_dlab numeric; v_mlab numeric; v_dfood numeric; v_ddrink numeric; v_mpur numeric; v_bcr numeric;
begin
  for s in select st.id, st.name, st.area_id, a.name as area_name
             from stores st left join areas a on a.id = st.area_id
            where st.tenant_id = current_acting_tenant_id() and st.status <> 'closed' and can_see_sales(st.id)
            order by st.area_id, st.store_code loop
    select sd.net_sales, sd.guests into v_dsales, v_dguests from store_daily_sales sd where sd.store_id=s.id and sd.business_date=p_date;
    select bd.amount into v_dbud from store_budget_daily bd where bd.store_id=s.id and bd.business_date=p_date;
    select sd.net_sales into v_py_sales from store_daily_sales sd where sd.store_id=s.id and sd.business_date=v_py;
    select coalesce(sum(sd.net_sales),0), coalesce(sum(sd.guests),0) into v_msales, v_mguests
      from store_daily_sales sd where sd.store_id=s.id and sd.business_date between v_ms and p_date;
    select coalesce(sum(bd.amount),0) into v_mbud from store_budget_daily bd where bd.store_id=s.id and bd.business_date between v_ms and p_date;
    select ld.labor_hours into v_dlab from store_labor_daily ld where ld.store_id=s.id and ld.business_date=p_date;
    select coalesce(sum(ld.labor_hours),0) into v_mlab from store_labor_daily ld where ld.store_id=s.id and ld.business_date between v_ms and p_date;
    select pd.food, pd.drink into v_dfood, v_ddrink from store_purchase_daily pd where pd.store_id=s.id and pd.business_date=p_date;
    select coalesce(sum(coalesce(pd.food,0)+coalesce(pd.drink,0)),0) into v_mpur from store_purchase_daily pd where pd.store_id=s.id and pd.business_date between v_ms and p_date;
    select bg.budget_cost_rate into v_bcr from store_budget bg where bg.store_id=s.id and bg.month=v_ms;
    -- 着地予想（店舗ページと同じ関数）
    select * into f from store_sales_forecast(s.id, v_ms);

    store_id := s.id; store_name := s.name; area_id := s.area_id; area_name := s.area_name;
    day_sales := v_dsales; day_budget := v_dbud;
    day_budget_rate := case when v_dbud>0 then v_dsales/v_dbud else null end;
    day_prevyear := v_py_sales; day_prevyear_rate := case when v_py_sales>0 then v_dsales/v_py_sales else null end;
    mtd_sales := v_msales; mtd_budget := v_mbud; mtd_budget_rate := case when v_mbud>0 then v_msales/v_mbud else null end;
    forecast_sales := f.forecast_sales;
    forecast_budget_rate := case when f.budget>0 then f.forecast_sales/f.budget else null end;
    forecast_target_rate := case when f.target>0 then f.forecast_sales/f.target else null end;
    month_budget := f.budget; month_target := f.target;
    day_guests := v_dguests; mtd_guests := v_mguests;
    day_aov := case when v_dguests>0 then round(v_dsales/v_dguests) else null end;
    mtd_aov := case when v_mguests>0 then round(v_msales/v_mguests) else null end;
    day_labor := v_dlab; mtd_labor := nullif(v_mlab,0);
    day_sph := case when coalesce(v_dlab,0)>0 then round(v_dsales/v_dlab) else null end;
    mtd_sph := case when coalesce(v_mlab,0)>0 then round(v_msales/v_mlab) else null end;
    day_food := v_dfood; day_drink := v_ddrink;
    mtd_purchase := nullif(v_mpur,0);
    day_cost_rate := case when coalesce(v_dsales,0)>0 and (coalesce(v_dfood,0)+coalesce(v_ddrink,0))>0 then (coalesce(v_dfood,0)+coalesce(v_ddrink,0))/v_dsales else null end;
    mtd_cost_rate := case when v_msales>0 and v_mpur>0 then v_mpur/v_msales else null end;
    budget_cost_rate := v_bcr;
    return next;

    v_dsales:=null; v_dguests:=null; v_dbud:=null; v_py_sales:=null; v_dlab:=null; v_dfood:=null; v_ddrink:=null; v_bcr:=null;
  end loop;
end $$;
grant execute on function sales_overview(date) to authenticated;
