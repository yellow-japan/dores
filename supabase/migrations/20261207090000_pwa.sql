-- =============================================================
-- DO'reS — PWA（ホーム画面に追加）(指示書 2026-12-07 / STEP0 代表確定)
--  目的：アプリストアに出さず、iPhone/Android のホーム画面に会社ごとのアプリとして置く。
--        URL(ホスト)から会社を判定し、名前・アイコン・色を会社ごとに出す（既存 host_branding の考え方）。
--  STEP0 代表確定（2026-12-07）：
--   ・案内（ホーム画面に追加）はログイン後の画面だけに出す。
--   ・yellow のアイコンはリポジトリに同梱して今すぐ出す（運営の設定画面からStorage差し替えも可）。
--  この移行で足すもの：
--   ・tenants に theme_color / background_color（起動画面・テーマ色。既定は今の暗い見た目）。
--   ・公開バケット pwa-icons（アイコンは公開情報。OSが認証なしで読むため公開）。運営だけ書ける。
--   ・host_pwa(host)：manifest 用に 種別・会社名・アイコンの置き場・色を1件返す（anon可）。
--   ・set_tenant_icon_path()：運営がアイコンの置き場(=アップロード済み)を記録する。
--  冪等。
-- =============================================================

-- 1. テーマ色・背景色（既定は今の暗い見た目に合わせる）
alter table tenants add column if not exists theme_color      text not null default '#171717';
alter table tenants add column if not exists background_color text not null default '#171717';

-- 2. 公開バケット pwa-icons（アイコン＝公開情報。OSが認証なしで取得する）
insert into storage.buckets (id, name, public) values ('pwa-icons','pwa-icons',true)
on conflict (id) do nothing;

-- 読みは公開（公開バケット）。書き（差し替え）は運営だけ。
drop policy if exists pwa_icons_ins on storage.objects;
drop policy if exists pwa_icons_upd on storage.objects;
create policy pwa_icons_ins on storage.objects for insert to authenticated
  with check (bucket_id='pwa-icons' and is_platform_admin());
create policy pwa_icons_upd on storage.objects for update to authenticated
  using (bucket_id='pwa-icons' and is_platform_admin())
  with check (bucket_id='pwa-icons' and is_platform_admin());

-- 3. manifest 用：そのホストの 種別・会社名・アイコン置き場・色（anon可・該当1件のみ）
create or replace function host_pwa(p_host text)
returns table(kind text, tenant_id uuid, slug text, display_name text, icon_path text, theme_color text, background_color text)
language sql stable security definer set search_path = public, pg_temp as $$
  select th.kind, th.tenant_id, t.slug, t.display_name, t.icon_path,
         coalesce(t.theme_color,'#171717'), coalesce(t.background_color,'#171717')
  from tenant_hostnames th
  left join tenants t on t.id = th.tenant_id
  where th.hostname = lower(p_host);
$$;
grant execute on function host_pwa(text) to anon, authenticated;

-- 4. 運営：アイコンをアップロードしたら置き場を記録（icon_path=テナントID）／外すと null
create or replace function set_tenant_icon_path(p_tenant uuid, p_path text)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not is_platform_admin() then raise exception 'アイコンを設定できるのは運営だけです'; end if;
  update tenants set icon_path = nullif(btrim(coalesce(p_path,'')),''), updated_at = now() where id = p_tenant;
end $$;
revoke execute on function set_tenant_icon_path(uuid,text) from public, anon;
grant execute on function set_tenant_icon_path(uuid,text) to authenticated;
