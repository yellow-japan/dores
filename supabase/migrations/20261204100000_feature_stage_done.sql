-- =============================================================
-- DO'reS — 機能カタログの「段階」を実態に合わせる（2026-12-04）
--  ・タスク(tasks) v1 が完成したので stage=done（完成）・層 DOING に。
--  ・日報(daily_report) も v1 稼働中なので done に揃える。
--  ・これはカタログ(features)の表示（計画中/開発中/テスト中/完成）だけ。
--    会社ごとの「使える/準備中/出さない」(tenant_features)は変えない＝yellow は hidden のまま。
--  ・冪等（何度流しても同じ）。
-- =============================================================
update features set stage='done', layer='DOING', current_version='v1.0'
  where key in ('tasks','daily_report');
