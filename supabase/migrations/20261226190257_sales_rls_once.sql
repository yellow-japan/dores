-- 売上・予算・PL の表の読み取り制限(RLS)を「1回化」する（速さと見やすさ v2・2026-12-26）
--   いままで：行ごとに can_see_sales(store_id) を呼んでいた（中で my_access_level などを毎回）。
--            予算管理は全店×1か月の日ごとの行を何百〜何千行も読むので、ここが遅さの原因。
--   これから：見られる店のIDを my_visible_sales_store_ids() で1回だけ出し、ポリシーは store_id in (…) にする。
--   見られる範囲は今と同じ：「今見ている会社の店」で can_see_sales が通る店（can_see_sales の中身は変えない）。
--   can_see_sales は最初に store_in_acting_tenant を見る＝今見ている会社の店でなければ false。なので会社の店だけを調べれば同じ。

create or replace function my_visible_sales_store_ids()
returns setof uuid
language sql stable security definer set search_path = public, pg_temp as $$
  select s.id from stores s
  where s.tenant_id = current_acting_tenant_id()
    and can_see_sales(s.id);
$$;
revoke execute on function my_visible_sales_store_ids() from public;
revoke execute on function my_visible_sales_store_ids() from anon;
grant  execute on function my_visible_sales_store_ids() to authenticated;
comment on function my_visible_sales_store_ids() is
  '売上・予算・PL を見られる店のID（今見ている会社の店で can_see_sales が通るもの・閉店もふくむ）。RLS で行ごとに can_see_sales を呼ばず1回で済ませるため。';

-- 日ごとの売上（ダイニー）
drop policy if exists sds_sel on store_daily_sales;
create policy sds_sel on store_daily_sales for select to authenticated
  using (tenant_id = (select current_tenant_id()) and store_id in (select my_visible_sales_store_ids()));

-- 月の予算
drop policy if exists sbdg_sel on store_budget;
create policy sbdg_sel on store_budget for select to authenticated
  using (tenant_id = (select current_tenant_id()) and store_id in (select my_visible_sales_store_ids()));

-- 日割りの予算
drop policy if exists sbdd_sel on store_budget_daily;
create policy sbdd_sel on store_budget_daily for select to authenticated
  using (tenant_id = (select current_tenant_id()) and store_id in (select my_visible_sales_store_ids()));

-- PL（月）
drop policy if exists plst_sel on pl_statement;
create policy plst_sel on pl_statement for select to authenticated
  using (tenant_id = (select current_tenant_id()) and store_id in (select my_visible_sales_store_ids()));

-- PL の行
drop policy if exists plln_sel on pl_line;
create policy plln_sel on pl_line for select to authenticated
  using (tenant_id = (select current_tenant_id())
     and exists (select 1 from pl_statement s where s.id = statement_id and s.store_id in (select my_visible_sales_store_ids())));
