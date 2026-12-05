-- dores-dev 専用：yellow で採用を「使える」にする（localhost で画面を見るため）。
-- 本番(dores-prod)では流さない。yellow は本番では hidden のまま。
-- 使い方：Supabase(dev) の SQL Editor に貼って Run。先に 20261205110000_recruiting.sql を適用しておくこと。
update tenant_features
  set state='available', enabled_version='v1.0'
  where tenant_id='0000ffff-0000-0000-0000-000000000001' and feature_key='recruiting';

-- 確認用
select feature_key, state, enabled_version
from tenant_features
where tenant_id='0000ffff-0000-0000-0000-000000000001' and feature_key='recruiting';
