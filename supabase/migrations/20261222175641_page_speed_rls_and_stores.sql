-- DO'reS ページ高速化：区分CORE。2026-12-22。
-- 画面のDB関数自体は速いのに /people・/shift/build・/store が遅い。原因は2つ：
--  (1) getViewableStores が「店ごとに can_see_sales を1件ずつ」呼ぶ＝往復が店の数だけ。→ 1回で返す関数を足す。
--  (2) 人材一覧の埋め込み（所属・ランク・役職）を読むとき、埋め込み先テーブルのRLSが「1行ごとに」権限関数を呼ぶ。
--      しかも assignments / rank_history の select ポリシーには is_mas() の短絡が無く、本部でも全行 can_see_person() を呼ぶ。
--      → people_sel と同じく (select …) で1回化し、is_mas() の短絡を足す。結果（見える行）は変えない。
-- データは変えない。読み取りの結果も変えない（速くするだけ）。

-- =============================================================
-- (1) 見られる店（売上を見てよい店）を 1回の問い合わせで返す。getViewableStores の N+1 を無くす。
--     中身は can_see_sales と同じ判定。SECURITY DEFINER で内側のRLSを通さず、店ごとの判定だけを1回で回す。
-- =============================================================
create or replace function stores_i_can_see_sales()
returns table(id uuid, name text, area_id uuid, store_code text, status text)
language sql stable security definer set search_path = public, pg_temp as $$
  select s.id, s.name, s.area_id, s.store_code, s.status
  from stores s
  where s.tenant_id = current_acting_tenant_id()
    and s.status <> 'closed'
    and can_see_sales(s.id)
  order by s.store_code;
$$;
revoke execute on function stores_i_can_see_sales() from public, anon;
grant execute on function stores_i_can_see_sales() to authenticated;

-- =============================================================
-- (2) 埋め込み先テーブルの select ポリシーを「1回化」。
--     ・tenant / cross_tenant / is_mas は行に依存しない → (select …) にして1回だけ評価。
--     ・本部(is_mas)のときは can_see_person / can_see_store を呼ばずに素通り（結果は同じ：本部は全員・全店見える）。
--     ・本部以外は今までどおり can_see_person 等で1行ずつ判定（見える人数が少ないので軽い）。
-- =============================================================

-- 店：本部は素通り（can_see_store も本部なら true）。
drop policy if exists stores_sel on stores;
create policy stores_sel on stores for select to authenticated
  using (
    tenant_id = (select current_acting_tenant_id())
    and ( (select is_acting_cross_tenant()) or (select is_mas()) or can_see_store(id) )
  );

-- 所属：is_mas の短絡を追加（今まで無かったので本部でも全行 can_see_person を呼んでいた）。
drop policy if exists assignments_sel on assignments;
create policy assignments_sel on assignments for select to authenticated
  using (
    tenant_id = (select current_acting_tenant_id())
    and ( (select is_acting_cross_tenant()) or (select is_mas()) or can_see_person(person_id) )
  );

-- 役職：元から is_mas / 本人 だけ（他人の役職はRLSでは見せない）。(select …) で1回化。
drop policy if exists role_grants_sel on role_grants;
create policy role_grants_sel on role_grants for select to authenticated
  using (
    tenant_id = (select current_acting_tenant_id())
    and ( (select is_acting_cross_tenant()) or (select is_mas()) or person_id = (select current_person_id()) )
  );

-- ランク履歴：is_mas の短絡を追加（所属と同じ）。
drop policy if exists rank_hist_sel on rank_history;
create policy rank_hist_sel on rank_history for select to authenticated
  using (
    tenant_id = (select current_acting_tenant_id())
    and ( (select is_acting_cross_tenant()) or (select is_mas()) or can_see_person(person_id) )
  );
