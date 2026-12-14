-- DO'reS 店の状態（準備中/営業中/休業/閉店）とオープン日を本部が画面で変える。代表決定 2026-12-14。
--   ・本物の店名や状態はマイグレーションで書き換えない（代表が画面で設定）。
--   ・変えた記録（誰がいつ・前後）を残す。

-- 変更の記録
create table if not exists store_status_log (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  store_id    uuid not null references stores(id) on delete cascade,
  old_status  text, new_status text,
  old_opened  date, new_opened date,
  changed_by  uuid references people(id) on delete set null,
  changed_at  timestamptz not null default now()
);
create index if not exists idx_store_status_log on store_status_log (tenant_id, store_id, changed_at desc);
alter table store_status_log enable row level security;
drop policy if exists ssl_sel on store_status_log;
create policy ssl_sel on store_status_log for select to authenticated
  using (tenant_id = current_tenant_id() and is_mas());

-- 本部が店の状態・オープン日を変える
create or replace function set_store_status(p_store uuid, p_status text, p_opened_on date)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare v_old_status text; v_old_opened date;
begin
  if not is_mas() then raise exception '店の状態を変えられるのは本部だけです'; end if;
  if p_status not in ('preparing','open','suspended','closed') then raise exception '状態が正しくありません'; end if;
  select status, opened_on into v_old_status, v_old_opened
    from stores where id = p_store and tenant_id = current_tenant_id();
  if v_old_status is null then raise exception '店が見つかりません'; end if;

  update stores set status = p_status, opened_on = p_opened_on, updated_at = now()
    where id = p_store and tenant_id = current_tenant_id();

  if v_old_status is distinct from p_status or v_old_opened is distinct from p_opened_on then
    insert into store_status_log (tenant_id, store_id, old_status, new_status, old_opened, new_opened, changed_by)
      values (current_tenant_id(), p_store, v_old_status, p_status, v_old_opened, p_opened_on, current_person_id());
  end if;
end $$;
revoke execute on function set_store_status(uuid, text, date) from public, anon;
grant  execute on function set_store_status(uuid, text, date) to authenticated;

-- 本部の設定画面用：店の一覧（状態・オープン日つき）。本部だけ。
create or replace function stores_for_status()
returns table(store_id uuid, store_name text, area_id uuid, area_name text, status text, opened_on date, store_code text)
language sql stable security definer set search_path = public, pg_temp as $$
  select st.id, st.name, st.area_id, a.name, st.status, st.opened_on, st.store_code
  from stores st left join areas a on a.id = st.area_id
  where st.tenant_id = current_tenant_id() and is_mas()
  order by st.area_id, st.store_code;
$$;
grant execute on function stores_for_status() to authenticated;

-- 全店一覧で「オープン前」を分けられるよう、sales_overview に status を足す（列が増えるので作り直す）。
drop function if exists sales_overview(date);
create function sales_overview(p_date date)
returns table(
  store_id uuid, store_name text, area_id uuid, area_name text, store_status text,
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
  v_py date := p_date - 364;
  s record; f record;
  v_dsales numeric; v_dguests int; v_dbud numeric; v_py_sales numeric;
  v_msales numeric; v_mguests int; v_mbud numeric;
  v_dlab numeric; v_mlab numeric; v_dfood numeric; v_ddrink numeric; v_mpur numeric; v_bcr numeric;
begin
  for s in select st.id, st.name, st.area_id, a.name as area_name, st.status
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
    select * into f from store_sales_forecast(s.id, v_ms);

    store_id := s.id; store_name := s.name; area_id := s.area_id; area_name := s.area_name; store_status := s.status;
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
