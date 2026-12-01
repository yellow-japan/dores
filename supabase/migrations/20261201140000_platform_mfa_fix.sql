-- =============================================================
-- DO'reS STEP5 修正 — 運営2段階認証を「ループしない正しい形」に
--  問題: 20261201120000 で is_platform_admin() に aal2 を必須化したところ、
--        運営ページ(/platform)の「運営でなければ / へ」リダイレクトと往復して無限ループになった。
--  方針:
--   ・is_platform_admin() は「運営メンバーかどうか」だけに戻す（＝ページは見られる・ループしない）。
--   ・is_platform_operator() を新設＝「運営メンバー かつ（aal2 または 復旧窓）」。
--   ・運営の『操作（書き込み）』ポリシーだけを is_platform_operator() に差し替え（DB側で2段階認証を必須化）。
--   ・『閲覧（select）』は is_platform_admin()（メンバー）のままでよい。
--  （prod では応急SQLで is_platform_admin を既にメンバーのみへ戻している。このmigrationで整合させる）
-- =============================================================

-- 運営メンバーかどうか（2段階認証は見ない）
create or replace function is_platform_admin()
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from platform_admins pa where pa.person_id = current_person_id());
$$;

-- 運営『操作』の資格＝メンバー かつ（aal2 or 復旧窓）
create or replace function is_platform_operator()
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from platform_admins pa where pa.person_id = current_person_id())
     and (
       current_aal() = 'aal2'
       or exists (select 1 from platform_admins pa
                  where pa.person_id = current_person_id()
                    and pa.mfa_recovery_until is not null and pa.mfa_recovery_until > now())
     );
$$;
revoke execute on function is_platform_operator() from public, anon;
grant  execute on function is_platform_operator() to authenticated;

-- ---- 運営『操作』ポリシーを is_platform_operator() に差し替え ----
-- access_kinds
drop policy if exists access_kinds_upd on access_kinds;
create policy access_kinds_upd on access_kinds for update to authenticated
  using (is_platform_operator()) with check (is_platform_operator());

-- platform_admins（運営スタッフの追加・削除）
drop policy if exists platform_admins_ins on platform_admins;
create policy platform_admins_ins on platform_admins for insert to authenticated with check (is_platform_operator());
drop policy if exists platform_admins_del on platform_admins;
create policy platform_admins_del on platform_admins for delete to authenticated using (is_platform_operator());

-- company_access_grants（会社に入る許可の発行・変更）
drop policy if exists cag_ins on company_access_grants;
create policy cag_ins on company_access_grants for insert to authenticated with check (is_platform_operator());
drop policy if exists cag_upd on company_access_grants;
create policy cag_upd on company_access_grants for update to authenticated
  using (is_platform_operator()) with check (is_platform_operator());

-- private_access_grants（個人情報アクセス許可の変更。対象会社MASは従来どおり）
drop policy if exists pag_upd on private_access_grants;
create policy pag_upd on private_access_grants for update to authenticated
  using (is_platform_operator() or (is_mas() and current_tenant_id() = target_tenant_id))
  with check (is_platform_operator() or (is_mas() and current_tenant_id() = target_tenant_id));

-- tenants（運営が入っている会社の設定変更）
drop policy if exists tenants_upd on tenants;
create policy tenants_upd on tenants for update to authenticated
  using (id = current_acting_tenant_id() and is_platform_operator())
  with check (id = current_acting_tenant_id() and is_platform_operator());

-- features / feature_layers / tenant_features / feature_reflections（機能の開発・反映）
drop policy if exists feature_layers_ins on feature_layers;
create policy feature_layers_ins on feature_layers for insert to authenticated with check (is_platform_operator());
drop policy if exists feature_layers_upd on feature_layers;
create policy feature_layers_upd on feature_layers for update to authenticated
  using (is_platform_operator()) with check (is_platform_operator());
drop policy if exists features_ins on features;
create policy features_ins on features for insert to authenticated with check (is_platform_operator());
drop policy if exists features_upd on features;
create policy features_upd on features for update to authenticated
  using (is_platform_operator()) with check (is_platform_operator());
drop policy if exists tenant_features_ins on tenant_features;
create policy tenant_features_ins on tenant_features for insert to authenticated with check (is_platform_operator());
drop policy if exists tenant_features_upd on tenant_features;
create policy tenant_features_upd on tenant_features for update to authenticated
  using (is_platform_operator()) with check (is_platform_operator());
drop policy if exists freflect_ins on feature_reflections;
create policy freflect_ins on feature_reflections for insert to authenticated with check (is_platform_operator());
