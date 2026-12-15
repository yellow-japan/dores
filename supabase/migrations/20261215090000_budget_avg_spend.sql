-- DO'reS 予算管理：客単価（予算）を足して客数を自動計算。代表決定 2026-12-14。
--  ・客数 ＝ 売上予算 ÷ 客単価（四捨五入）。客単価を入れたら客数が出る。
--  ・客数を手で直したら客単価を逆算（売上 ÷ 客数）。どちらを手入力したかを guests_mode に残す。
--  ・既存の guests_budget はそのまま使う。日割り客数は「日割り売上 ÷ 客単価」で読み側が計算。

alter table store_budget add column if not exists avg_spend_budget numeric;                 -- 客単価（予算）
alter table store_budget add column if not exists guests_mode text;                         -- 'by_aov'(客単価優先) / 'by_guests'(客数優先)

-- save_budget_admin に 客単価・モード を足す（引数が増えるので作り直す）
drop function if exists save_budget_admin(uuid,date,numeric,numeric,numeric,numeric,integer,boolean);
create function save_budget_admin(
  p_store uuid, p_month date, p_sales numeric, p_profit numeric, p_cost_rate numeric, p_labor_rate numeric,
  p_guests integer, p_avg_spend numeric, p_guests_mode text default 'by_aov', p_full_rebuild boolean default false
) returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_tenant uuid := current_tenant_id();
  v_start date := date_trunc('month', p_month)::date;
  v_old record; v_changed int := 0;
  v_cost numeric; v_labor numeric;
  v_guests integer := p_guests; v_aov numeric := p_avg_spend; v_mode text := coalesce(p_guests_mode,'by_aov');
begin
  if not can_edit_budget(p_store) then raise exception '権限がありません'; end if;
  if not exists (select 1 from stores where id = p_store and tenant_id = v_tenant) then raise exception 'その店は見つかりません'; end if;

  -- 客数と客単価は片方から計算（手入力した方を正とする）
  if v_mode = 'by_guests' then
    if p_sales is not null and coalesce(v_guests,0) > 0 then v_aov := round(p_sales / v_guests);
    else v_aov := p_avg_spend; end if;
  else -- by_aov
    if p_sales is not null and coalesce(v_aov,0) > 0 then v_guests := round(p_sales / v_aov);
    else v_guests := p_guests; end if;
  end if;

  v_cost  := case when p_sales is not null and p_cost_rate  is not null then round(p_sales * p_cost_rate)  else null end;
  v_labor := case when p_sales is not null and p_labor_rate is not null then round(p_sales * p_labor_rate) else null end;

  select sales_budget, operating_profit_budget, cost_budget, labor_budget, guests_budget, avg_spend_budget
    into v_old from store_budget where tenant_id = v_tenant and store_id = p_store and month = v_start;

  if coalesce(v_old.sales_budget, -1) is distinct from coalesce(p_sales, -1) then
    insert into budget_change_log (tenant_id, store_id, month, field, old_value, new_value, changed_by)
      values (v_tenant, p_store, v_start, '売上予算', v_old.sales_budget, p_sales, current_person_id()); v_changed := v_changed + 1; end if;
  if coalesce(v_old.cost_budget, -1) is distinct from coalesce(v_cost, -1) then
    insert into budget_change_log (tenant_id, store_id, month, field, old_value, new_value, changed_by)
      values (v_tenant, p_store, v_start, '原価予算', v_old.cost_budget, v_cost, current_person_id()); v_changed := v_changed + 1; end if;
  if coalesce(v_old.labor_budget, -1) is distinct from coalesce(v_labor, -1) then
    insert into budget_change_log (tenant_id, store_id, month, field, old_value, new_value, changed_by)
      values (v_tenant, p_store, v_start, '人件費予算', v_old.labor_budget, v_labor, current_person_id()); v_changed := v_changed + 1; end if;
  if coalesce(v_old.operating_profit_budget, -1) is distinct from coalesce(p_profit, -1) then
    insert into budget_change_log (tenant_id, store_id, month, field, old_value, new_value, changed_by)
      values (v_tenant, p_store, v_start, '営業利益予算', v_old.operating_profit_budget, p_profit, current_person_id()); v_changed := v_changed + 1; end if;
  if coalesce(v_old.guests_budget, -1) is distinct from coalesce(v_guests, -1) then
    insert into budget_change_log (tenant_id, store_id, month, field, old_value, new_value, changed_by)
      values (v_tenant, p_store, v_start, '客数予算', v_old.guests_budget, v_guests, current_person_id()); v_changed := v_changed + 1; end if;
  if coalesce(v_old.avg_spend_budget, -1) is distinct from coalesce(v_aov, -1) then
    insert into budget_change_log (tenant_id, store_id, month, field, old_value, new_value, changed_by)
      values (v_tenant, p_store, v_start, '客単価予算', v_old.avg_spend_budget, v_aov, current_person_id()); v_changed := v_changed + 1; end if;

  if p_full_rebuild then
    update store_budget_daily set is_edited = false, is_closed = false
      where tenant_id = v_tenant and store_id = p_store
        and business_date >= v_start and business_date < (v_start + interval '1 month');
  end if;

  insert into store_budget (tenant_id, store_id, month, sales_budget, operating_profit_budget, cost_budget, labor_budget, budget_cost_rate, guests_budget, avg_spend_budget, guests_mode, updated_by)
    values (v_tenant, p_store, v_start, p_sales, p_profit, v_cost, v_labor, p_cost_rate, v_guests, v_aov, v_mode, current_person_id())
  on conflict (tenant_id, store_id, month) do update set
    sales_budget=excluded.sales_budget, operating_profit_budget=excluded.operating_profit_budget,
    cost_budget=excluded.cost_budget, labor_budget=excluded.labor_budget, budget_cost_rate=excluded.budget_cost_rate,
    guests_budget=excluded.guests_budget, avg_spend_budget=excluded.avg_spend_budget, guests_mode=excluded.guests_mode,
    updated_by=excluded.updated_by, updated_at=now();
  perform rebuild_budget_daily(p_store, v_start);

  return jsonb_build_object('changed', v_changed, 'guests', v_guests, 'avg_spend', v_aov);
end $$;
revoke execute on function save_budget_admin(uuid,date,numeric,numeric,numeric,numeric,integer,numeric,text,boolean) from public, anon;
grant execute on function save_budget_admin(uuid,date,numeric,numeric,numeric,numeric,integer,numeric,text,boolean) to authenticated;

-- ミーティングの「今の数字」で客数・客単価の予算比も見られるように（keyを足すだけ）
create or replace function meeting_metrics(p_store uuid, p_asof date)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  v_y date := p_asof - 1;
  v_ms date := date_trunc('month', p_asof)::date;
  v_lm date := (date_trunc('month', p_asof) - interval '1 month')::date;
  v_lme date := (date_trunc('month', p_asof) - interval '1 day')::date;
  v_lpy_s date := (v_lm - interval '1 year')::date; v_lpy_e date := (v_lme - interval '1 year')::date;
  f record;
  v_ys numeric; v_yg int;
  v_la numeric; v_lb numeric; v_lpy numeric; v_lg int;
  v_den_e int; v_lv_e int; v_den_p int; v_lv_p int; v_den int; v_lv int;
  v_gb int; v_ab numeric;
begin
  if not can_see_sales(p_store) then return jsonb_build_object('visible', false); end if;

  select net_sales, guests into v_ys, v_yg from store_daily_sales where store_id=p_store and business_date=v_y;
  select * into f from store_sales_forecast(p_store, v_ms);
  select guests_budget, avg_spend_budget into v_gb, v_ab from store_budget where store_id=p_store and store_budget.month=v_ms;

  select coalesce(sum(net_sales),0), coalesce(sum(guests),0) into v_la, v_lg
    from store_daily_sales where store_id=p_store and business_date between v_lm and v_lme;
  select sales_budget into v_lb from store_budget where store_id=p_store and store_budget.month=v_lm;
  select coalesce(sum(net_sales),0) into v_lpy
    from store_daily_sales where store_id=p_store and business_date between v_lpy_s and v_lpy_e;
  select denom, leavers into v_den_e, v_lv_e from turnover_at(p_store, v_lm, 'employee');
  select denom, leavers into v_den_p, v_lv_p from turnover_at(p_store, v_lm, 'part_time');
  v_den := coalesce(v_den_e,0)+coalesce(v_den_p,0); v_lv := coalesce(v_lv_e,0)+coalesce(v_lv_p,0);

  return jsonb_build_object(
    'visible', true,
    'y_date', v_y, 'y_sales', v_ys, 'y_guests', v_yg,
    'y_aov', case when coalesce(v_yg,0)>0 then round(v_ys/v_yg) else null end,
    'm_actual', f.actual_sales, 'm_forecast', f.forecast_sales,
    'm_budget_rate', case when coalesce(f.budget,0)>0 then round((f.forecast_sales/f.budget)*100) else null end,
    'm_needed_daily', nullif(f.needed_daily,0), 'm_through', f.through_date,
    'm_guests', f.forecast_guests, 'm_aov', f.forecast_aov,
    'm_guest_budget_rate', case when coalesce(v_gb,0)>0 and f.forecast_guests is not null then round((f.forecast_guests/v_gb)*100) else null end,
    'm_aov_budget_rate',  case when coalesce(v_ab,0)>0 and f.forecast_aov is not null   then round((f.forecast_aov/v_ab)*100) else null end,
    'l_month', to_char(v_lm,'YYYY-MM'),
    'l_actual', v_la,
    'l_budget_rate', case when coalesce(v_lb,0)>0 then round((v_la/v_lb)*100) else null end,
    'l_prevyear_rate', case when coalesce(v_lpy,0)>0 then round((v_la/v_lpy)*100) else null end,
    'l_guests', v_lg, 'l_aov', case when coalesce(v_lg,0)>0 then round(v_la/v_lg) else null end,
    'l_turnover_rate', case when v_den>0 then round((v_lv::numeric/v_den)*100,1) else null end
  );
end $$;
grant execute on function meeting_metrics(uuid, date) to authenticated;
