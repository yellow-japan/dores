-- 店舗ページ v1：部品の並び順を会社ごとに変えられるように（ホームの部品と同じ考え方）。
--  tenant_features に sort_order を足す（null＝features の既定の並び）。
--  更新は既存の tenant_features の書き込みポリシー（運営だけ）で行う。冪等。
alter table tenant_features add column if not exists sort_order integer;
comment on column tenant_features.sort_order is '会社ごとの部品の並び順（null＝featuresの既定 sort_order）。店舗ページの部品で使う';
