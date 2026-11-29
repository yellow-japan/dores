-- =============================================================
-- DO'reS — 独自ドメイン dores.app を tenant_hostnames に追加
--
-- 代表が dores.app を取得し、Vercel の dores プロジェクトに
--   dores.app / www.dores.app / yellow.dores.app / *.dores.app を追加。
--   （www.dores.app は dores.app へ308転送＝アプリには届かないので登録不要）
--
-- ここでやること：URL↔テナントの対応データに
--   dores.app        → DO'reS運営（黒いホーム）
--   yellow.dores.app → yellow.inc（会社）
-- を足す。vercel.app の名前（dores-home / yellow-dores / dores-ruby）は
-- しばらく残すので消さない。
--
-- ※ 適用済みマイグレーションは変更せず、この新しい1本で足す。
-- =============================================================

insert into tenant_hostnames (hostname, kind, tenant_id) values
  ('dores.app',        'platform', null),
  ('yellow.dores.app', 'tenant',  '0000ffff-0000-0000-0000-000000000001')
on conflict (hostname) do nothing;
