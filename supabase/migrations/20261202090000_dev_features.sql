-- =============================================================
-- DO'reS — 「開発と反映」に会社に届ける単位の機能を登録（指示書 2026-12-02）
--  STEP1: 予定機能7件を登録（v1.0・指定の段階/層）。全機能×全会社に tenant_features(hidden) を用意。
--  STEP2: 機能を足したら全会社に hidden／会社を作ったら全機能に hidden を自動化（トリガー）。
--  STEP3の記録: 機能の追加・名前変更・段階変更を feature_admin_log に記録（層付け替えは既存トリガー）。
--  ・適用済みマイグレーションは変更せず、この新しい1本で足す。冪等（何度流しても同じ）。
--  ・層は「仮」（代表が画面で付け替える）。
-- =============================================================

-- -------------------------------------------------------------
-- STEP2: tenant_features を自動で揃えるトリガー（先に作る）
-- -------------------------------------------------------------
-- 機能を足したら、全会社に hidden の行を作る
create or replace function ensure_tenant_features_for_feature()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  insert into tenant_features (tenant_id, feature_key, state, enabled_version)
  select t.id, new.key, 'hidden', null from tenants t
  on conflict (tenant_id, feature_key) do nothing;
  return new;
end $$;
drop trigger if exists trg_feature_ins_tenant_features on features;
create trigger trg_feature_ins_tenant_features after insert on features
  for each row execute function ensure_tenant_features_for_feature();

-- 会社を作ったら、全機能に hidden の行を作る（会社作成の経路に関係なく漏れなし）
create or replace function ensure_tenant_features_for_tenant()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  insert into tenant_features (tenant_id, feature_key, state, enabled_version)
  select new.id, f.key, 'hidden', null from features f
  on conflict (tenant_id, feature_key) do nothing;
  return new;
end $$;
drop trigger if exists trg_tenant_ins_tenant_features on tenants;
create trigger trg_tenant_ins_tenant_features after insert on tenants
  for each row execute function ensure_tenant_features_for_tenant();

-- -------------------------------------------------------------
-- STEP1: 予定機能7件を登録（上の trg で自動的に全会社へ hidden 行が作られる）
--   段階 stage: planning=計画中 / developing=開発中、層 layer: 仮
-- -------------------------------------------------------------
insert into features (key, name, description, stage, layer, current_version, sort_order) values
  ('daily_report','日報','営業クオリティ5段階・25時締め・純提出率と結果の提出率','developing','DOING','v1.0',2),
  ('people'      ,'人材','店舗→一覧→個人。人材力・ランク・登録リンク'          ,'developing','FUTURE','v1.0',3),
  ('tasks'       ,'タスク','期限と担当のあるやること'                          ,'planning' ,'DOING','v1.0',4),
  ('calendar'    ,'カレンダー','予定の共有'                                    ,'planning' ,'DOING','v1.0',5),
  ('recruiting'  ,'採用','面接アンケート→採用→名簿→登録リンク'               ,'planning' ,'DOING','v1.0',6),
  ('timecard'    ,'タイムカード','各店専用の端末で打刻'                        ,'planning' ,'DOING','v1.0',8)
on conflict (key) do nothing;

-- shifts（dev に見本がある場合は値を更新。無ければ作る）
insert into features (key, name, description, stage, layer, current_version, sort_order) values
  ('shifts','シフト','シフト提出と確定','planning','DOING','v1.0',7)
on conflict (key) do update set
  name            = excluded.name,
  description     = excluded.description,
  stage           = excluded.stage,
  layer           = excluded.layer,
  current_version = excluded.current_version,
  sort_order      = excluded.sort_order;

-- 念のため：全7機能×全会社に hidden 行（on conflict do nothing。shifts更新経路でも漏れない）
insert into tenant_features (tenant_id, feature_key, state, enabled_version)
select t.id, f.key, 'hidden', null
from tenants t cross join features f
where f.key in ('daily_report','people','tasks','calendar','recruiting','shifts','timecard')
on conflict (tenant_id, feature_key) do nothing;

-- -------------------------------------------------------------
-- STEP3の記録: 機能の追加・名前変更・段階変更を記録（層の付け替えは既存 trg_features_layer_log）
--   ※ 上の seed を記録に残さないよう、トリガーは seed のあとに作る。
-- -------------------------------------------------------------
create or replace function log_feature_admin()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if tg_op = 'INSERT' then
    insert into feature_admin_log(action, feature_key, detail, changed_by)
      values ('feature_add', new.key, 'name='||coalesce(new.name,''), current_person_id());
  elsif tg_op = 'UPDATE' then
    if new.name is distinct from old.name then
      insert into feature_admin_log(action, feature_key, detail, changed_by)
        values ('feature_rename', new.key, coalesce(old.name,'')||' -> '||coalesce(new.name,''), current_person_id());
    end if;
    if new.stage is distinct from old.stage then
      insert into feature_admin_log(action, feature_key, detail, changed_by)
        values ('feature_stage_change', new.key, coalesce(old.stage,'')||' -> '||coalesce(new.stage,''), current_person_id());
    end if;
  end if;
  return new;
end $$;
drop trigger if exists trg_features_admin_log on features;
create trigger trg_features_admin_log after insert or update on features
  for each row execute function log_feature_admin();
