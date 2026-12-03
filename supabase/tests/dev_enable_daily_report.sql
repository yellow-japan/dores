-- =============================================================
-- 【DEV 専用・手で流す】dev の yellow で「日報」を使えるようにする（画面確認用）
--  ・本番(dores-prod)では流さない。本番の yellow は hidden のまま（代表が「開発と反映」でONにする）。
--  ・提出率の起点(日報を始めた日)を7日前にしておく（テストで数字が出るように）。
-- =============================================================
update tenant_features
   set state = 'available'
 where tenant_id = '0000ffff-0000-0000-0000-000000000001'
   and feature_key = 'daily_report';

update daily_report_settings
   set started_on = current_date - 7
 where tenant_id = '0000ffff-0000-0000-0000-000000000001'
   and started_on is null;
