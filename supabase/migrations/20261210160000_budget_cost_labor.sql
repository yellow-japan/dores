-- DO'reS 予算管理：予算に「原価予算・人件費予算」を足す（売上・原価・人件費・利益の金額で入れる）。
--  予算原価率(%)は「原価予算 ÷ 売上予算」で自動計算して budget_cost_rate に保存（Yリーグの原価率差に使う）。
--  save_budget_admin を新しい引数に作り直す（原価率の手入力は廃止）。冪等。

alter table store_budget add column if not exists cost_budget  numeric;  -- 原価予算
alter table store_budget add column if not exists labor_budget numeric;  -- 人件費予算
comment on column store_budget.cost_budget  is '原価予算（金額）。budget_cost_rate は 原価予算÷売上予算 で自動';
comment on column store_budget.labor_budget is '人件費予算（金額）';

-- 旧 save_budget_admin（原価率を手入力する版）を置き換え
drop function if exists save_budget_admin(uuid, date, numeric, numeric, numeric, integer, boolean);

create or replace function save_budget_admin(
  p_store uuid, p_month date, p_sales numeric, p_profit numeric, p_cost numeric, p_labor numeric, p_guests integer,
  p_full_rebuild boolean default false
) returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_tenant uuid := current_tenant_id();
  v_start date := date_trunc('month', p_month)::date;
  v_old record; v_changed int := 0;
  v_rate numeric;
begin
  if not can_edit_budget(p_store) then raise exception '権限がありません'; end if;
  if not exists (select 1 from stores where id = p_store and tenant_id = v_tenant) then raise exception 'その店は見つかりません'; end if;

  -- 予算原価率＝原価予算÷売上予算（自動）
  v_rate := case when p_sales is not null and p_sales <> 0 and p_cost is not null then p_cost / p_sales else null end;

  select sales_budget, operating_profit_budget, cost_budget, labor_budget, guests_budget
    into v_old from store_budget where tenant_id = v_tenant and store_id = p_store and month = v_start;

  -- 変更記録（変わった項目だけ）
  if coalesce(v_old.sales_budget, -1) is distinct from coalesce(p_sales, -1) then
    insert into budget_change_log (tenant_id, store_id, month, field, old_value, new_value, changed_by)
      values (v_tenant, p_store, v_start, '売上予算', v_old.sales_budget, p_sales, current_person_id()); v_changed := v_changed + 1; end if;
  if coalesce(v_old.cost_budget, -1) is distinct from coalesce(p_cost, -1) then
    insert into budget_change_log (tenant_id, store_id, month, field, old_value, new_value, changed_by)
      values (v_tenant, p_store, v_start, '原価予算', v_old.cost_budget, p_cost, current_person_id()); v_changed := v_changed + 1; end if;
  if coalesce(v_old.labor_budget, -1) is distinct from coalesce(p_labor, -1) then
    insert into budget_change_log (tenant_id, store_id, month, field, old_value, new_value, changed_by)
      values (v_tenant, p_store, v_start, '人件費予算', v_old.labor_budget, p_labor, current_person_id()); v_changed := v_changed + 1; end if;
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
    values (v_tenant, p_store, v_start, p_sales, p_profit, p_cost, p_labor, v_rate, p_guests, current_person_id())
  on conflict (tenant_id, store_id, month) do update set
    sales_budget=excluded.sales_budget, operating_profit_budget=excluded.operating_profit_budget,
    cost_budget=excluded.cost_budget, labor_budget=excluded.labor_budget, budget_cost_rate=excluded.budget_cost_rate,
    guests_budget=excluded.guests_budget, updated_by=excluded.updated_by, updated_at=now();
  perform rebuild_budget_daily(p_store, v_start);

  return jsonb_build_object('changed', v_changed);
end $$;
revoke execute on function save_budget_admin(uuid,date,numeric,numeric,numeric,numeric,integer,boolean) from public, anon;
grant execute on function save_budget_admin(uuid,date,numeric,numeric,numeric,numeric,integer,boolean) to authenticated;
