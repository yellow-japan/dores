-- DO'reS 予算管理（本部）を速く：店ごとに can_edit_budget を1回ずつ呼んでいた（店の数だけ往復）のを1回にまとめる。代表 2026-12-23。冪等。
--  中身は can_edit_budget と同じ判定（店ページ高速化の stores_i_can_see_sales と同じ考え方）。データも結果も変えない。
create or replace function stores_i_can_edit_budget()
returns table(id uuid)
language sql stable security definer set search_path = public, pg_temp as $$
  select s.id from stores s
  where s.tenant_id = current_acting_tenant_id()
    and s.status <> 'closed'
    and can_edit_budget(s.id);
$$;
revoke execute on function stores_i_can_edit_budget() from public, anon;
grant execute on function stores_i_can_edit_budget() to authenticated;
