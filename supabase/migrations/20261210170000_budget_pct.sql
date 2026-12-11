-- DO'reS 予算管理：原価・人件費の予算入力を「％」にする（代表 2026-12-11）。
--  save_budget_admin の第5・第6引数を「原価率・人件費率（0〜1）」に変更（引数の数・型は同じなので置き換えのみ）。
--  金額は 売上予算×率 で自動計算して cost_budget / labor_budget に保存。budget_cost_rate＝原価率。冪等。

-- 引数名を変える（p_cost/p_labor → p_cost_rate/p_labor_rate）ので、create or replace では置けない。一度 drop する。
drop function if exists save_budget_admin(uuid,date,numeric,numeric,numeric,numeric,integer,boolean);

create or replace function save_budget_admin(
  p_store uuid, p_month date, p_sales numeric, p_profit numeric, p_cost_rate numeric, p_labor_rate numeric, p_guests integer,
  p_full_rebuild boolean default false
) returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_tenant uuid := current_tenant_id();
  v_start date := date_trunc('month', p_month)::date;
  v_old record; v_changed int := 0;
  v_cost numeric; v_labor numeric;
begin
  if not can_edit_budget(p_store) then raise exception '権限がありません'; end if;
  if not exists (select 1 from stores where id = p_store and tenant_id = v_tenant) then raise exception 'その店は見つかりません'; end if;

  -- 率×売上で金額を計算（売上が無ければ金額は空）
  v_cost  := case when p_sales is not null and p_cost_rate  is not null then round(p_sales * p_cost_rate)  else null end;
  v_labor := case when p_sales is not null and p_labor_rate is not null then round(p_sales * p_labor_rate) else null end;

  select sales_budget, operating_profit_budget, cost_budget, labor_budget, guests_budget
    into v_old from store_budget where tenant_id = v_tenant and store_id = p_store and month = v_start;

  -- 変更記録（変わった項目だけ・金額で記録）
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
  if coalesce(v_old.guests_budget, -1) is distinct from coalesce(p_guests, -1) then
    insert into budget_change_log (tenant_id, store_id, month, field, old_value, new_value, changed_by)
      values (v_tenant, p_store, v_start, '客数予算', v_old.guests_budget, p_guests, current_person_id()); v_changed := v_changed + 1; end if;

  if p_full_rebuild then
    update store_budget_daily set is_edited = false, is_closed = false
      where tenant_id = v_tenant and store_id = p_store
        and business_date >= v_start and business_date < (v_start + interval '1 month');
  end if;

  insert into store_budget (tenant_id, store_id, month, sales_budget, operating_profit_budget, cost_budget, labor_budget, budget_cost_rate, guests_budget, updated_by)
    values (v_tenant, p_store, v_start, p_sales, p_profit, v_cost, v_labor, p_cost_rate, p_guests, current_person_id())
  on conflict (tenant_id, store_id, month) do update set
    sales_budget=excluded.sales_budget, operating_profit_budget=excluded.operating_profit_budget,
    cost_budget=excluded.cost_budget, labor_budget=excluded.labor_budget, budget_cost_rate=excluded.budget_cost_rate,
    guests_budget=excluded.guests_budget, updated_by=excluded.updated_by, updated_at=now();
  perform rebuild_budget_daily(p_store, v_start);

  return jsonb_build_object('changed', v_changed);
end $$;
revoke execute on function save_budget_admin(uuid,date,numeric,numeric,numeric,numeric,integer,boolean) from public, anon;
grant execute on function save_budget_admin(uuid,date,numeric,numeric,numeric,numeric,integer,boolean) to authenticated;
