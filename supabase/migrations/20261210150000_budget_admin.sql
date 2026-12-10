-- DO'reS：本部の「予算管理」（budget_admin・FUTURE の独立機能）。
--  予算データは既存 store_budget を流用。全店まとめ入力の画面＋変更の記録を足す。
--  入力は本部（SVは本部スイッチONで担当エリア）＝既存 can_edit_budget に合わせる。冪等。

-- 1) 機能を登録（FUTURE・お店と数字・全社 hidden）
insert into features (key, name, description, stage, layer, current_version, sort_order, category, parent_key, requires_key) values
  ('budget_admin','予算管理（本部）','全店の予算をまとめて入れる（本部）','planning','FUTURE','v1.0',220,'store',null,null)
on conflict (key) do update set
  name=excluded.name, description=excluded.description, layer=excluded.layer, category=excluded.category,
  parent_key=excluded.parent_key, requires_key=excluded.requires_key, sort_order=excluded.sort_order;

-- 2) 変更の記録（誰が・いつ・どの店・どの月・いくら→いくら）
create table if not exists budget_change_log (
  id         uuid primary key default gen_random_uuid(),
  tenant_id  uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  store_id   uuid not null references stores(id)  on delete restrict,
  month      date not null,
  field      text not null,            -- 売上予算／営業利益予算／予算原価率／客数予算
  old_value  numeric,
  new_value  numeric,
  changed_by uuid references people(id) on delete set null,
  changed_at timestamptz not null default now()
);
comment on table budget_change_log is '予算の変更記録（本部）。期の途中の変更はYリーグに影響する旨を画面で出す';
create index if not exists idx_bchg on budget_change_log (tenant_id, changed_at desc);
create index if not exists idx_bchg_store on budget_change_log (tenant_id, store_id, month);

-- 3) 本部まとめ入力：予算を保存（変更記録つき・日割りの作り直し方を選べる）
--   p_full_rebuild=true なら手直しした日も消して全部配分し直す。既定は手直しを残す。
create or replace function save_budget_admin(
  p_store uuid, p_month date, p_sales numeric, p_profit numeric, p_cost_rate numeric, p_guests integer,
  p_full_rebuild boolean default false
) returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_tenant uuid := current_tenant_id();
  v_start date := date_trunc('month', p_month)::date;
  v_old record; v_changed int := 0;
begin
  if not can_edit_budget(p_store) then raise exception '権限がありません'; end if;
  if not exists (select 1 from stores where id = p_store and tenant_id = v_tenant) then raise exception 'その店は見つかりません'; end if;

  select sales_budget, operating_profit_budget, budget_cost_rate, guests_budget
    into v_old from store_budget where tenant_id = v_tenant and store_id = p_store and month = v_start;

  -- 変更記録（変わった項目だけ）
  if coalesce(v_old.sales_budget, -1) is distinct from coalesce(p_sales, -1) then
    insert into budget_change_log (tenant_id, store_id, month, field, old_value, new_value, changed_by)
      values (v_tenant, p_store, v_start, '売上予算', v_old.sales_budget, p_sales, current_person_id()); v_changed := v_changed + 1;
  end if;
  if coalesce(v_old.operating_profit_budget, -1) is distinct from coalesce(p_profit, -1) then
    insert into budget_change_log (tenant_id, store_id, month, field, old_value, new_value, changed_by)
      values (v_tenant, p_store, v_start, '営業利益予算', v_old.operating_profit_budget, p_profit, current_person_id()); v_changed := v_changed + 1;
  end if;
  if coalesce(v_old.budget_cost_rate, -1) is distinct from coalesce(p_cost_rate, -1) then
    insert into budget_change_log (tenant_id, store_id, month, field, old_value, new_value, changed_by)
      values (v_tenant, p_store, v_start, '予算原価率', v_old.budget_cost_rate, p_cost_rate, current_person_id()); v_changed := v_changed + 1;
  end if;
  if coalesce(v_old.guests_budget, -1) is distinct from coalesce(p_guests, -1) then
    insert into budget_change_log (tenant_id, store_id, month, field, old_value, new_value, changed_by)
      values (v_tenant, p_store, v_start, '客数予算', v_old.guests_budget, p_guests, current_person_id()); v_changed := v_changed + 1;
  end if;

  -- 全部作り直すときは、その月の手直しフラグを消す
  if p_full_rebuild then
    update store_budget_daily set is_edited = false, is_closed = false
      where tenant_id = v_tenant and store_id = p_store
        and business_date >= v_start and business_date < (v_start + interval '1 month');
  end if;

  insert into store_budget (tenant_id, store_id, month, sales_budget, operating_profit_budget, budget_cost_rate, guests_budget, updated_by)
    values (v_tenant, p_store, v_start, p_sales, p_profit, p_cost_rate, p_guests, current_person_id())
  on conflict (tenant_id, store_id, month) do update set
    sales_budget=excluded.sales_budget, operating_profit_budget=excluded.operating_profit_budget,
    budget_cost_rate=excluded.budget_cost_rate, guests_budget=excluded.guests_budget,
    updated_by=excluded.updated_by, updated_at=now();
  perform rebuild_budget_daily(p_store, v_start);

  return jsonb_build_object('changed', v_changed);
end $$;
revoke execute on function save_budget_admin(uuid,date,numeric,numeric,numeric,integer,boolean) from public, anon;
grant execute on function save_budget_admin(uuid,date,numeric,numeric,numeric,integer,boolean) to authenticated;

-- 4) RLS：変更記録は本部だけ読める
alter table budget_change_log enable row level security;
drop policy if exists bchg_sel on budget_change_log;
create policy bchg_sel on budget_change_log for select to authenticated
  using (tenant_id = current_tenant_id() and is_mas());
-- 書き込みは save_budget_admin（SECURITY DEFINER）だけ。
