-- =============================================================
-- DO'reS — 個人情報の読み口を閉じる（指示書 2026-12-02・追加2／代表決定）
--  本部(MAS)は people_private を「直接」select できない＝必ず get_person_private を通す（記録が残る）。
--  本人（person_id = current_person_id()）は従来どおり自分の分を直接読める（「わたしの情報」用）。
--  会社をまたぐ運営(acting)の条件（期限付き許可 has_private_access）は、今のポリシーと同じに保つ。
--  ※ 取り込み(service_role)と security definer の関数(get_person_private・complete_registration)は
--    RLS の影響を受けないので、そのまま動く。
--  ・適用済みマイグレーションは変えず、この新しい1本で作り直す。冪等。
-- =============================================================

drop policy if exists people_private_sel on people_private;
create policy people_private_sel on people_private for select to authenticated
  using (
    tenant_id = current_acting_tenant_id()
    and (
      (not is_acting_cross_tenant() and person_id = current_person_id())
      or
      (is_acting_cross_tenant() and has_private_access(current_acting_tenant_id()))
    )
  );
