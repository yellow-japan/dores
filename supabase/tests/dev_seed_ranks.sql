-- =============================================================
-- 【DEV 専用・手で流す】テスト会社に「仮ランク」を入れる（指示書 2026-12-02 Q2 代表決定）
--  目的：人材ページの動作確認用。本番 yellow には入れない（教育制度の確定後に本物を入れる）。
--  ・これは migrations/ ではなく tests/ なので、db push では本番に反映されません。
--  ・流すのは dores-dev の「テスト会社」だけ。display_name を自社のテスト会社名に合わせてください。
--  ・すでにランクがある会社には入れません（冪等）。
-- =============================================================
do $$
declare
  v_tenant uuid;
begin
  -- ★ ここをテスト会社名に合わせる（例：'テスト株式会社B'）
  select id into v_tenant from tenants where display_name = 'テスト株式会社B' limit 1;
  if v_tenant is null then
    raise notice 'テスト会社が見つかりません。display_name を確認してください。';
    return;
  end if;
  if exists (select 1 from ranks where tenant_id = v_tenant) then
    raise notice 'この会社にはすでにランクがあります。何もしません。';
    return;
  end if;
  insert into ranks (tenant_id, name, sort_order) values
    (v_tenant, 'ルーキー', 1),
    (v_tenant, 'ランナー', 2),
    (v_tenant, 'メンバー', 3),
    (v_tenant, 'リーダー', 4),
    (v_tenant, 'マネージャー', 5);
  raise notice '仮ランクを5件入れました（tenant=%）', v_tenant;
end $$;
