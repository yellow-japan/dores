-- =============================================================
-- DO'reS — 人材ページの改善と「部品を会社ごとに選ぶ」STEP1（指示書 2026-12-02・1回目）
--  1. 人材ページの部品用の機能を4件追加（計画中・v1.0・層は仮）。既存トリガーで全会社に hidden 行が自動でできる。
--  2. 機能の「まとまり（グループ）」欄を足す（機能一覧 /apps の並び。運営が画面で選ぶ）。
--  3. 個人情報(people_private)を開いた記録 private_access_log（誰が・いつ・誰の分を・どのパネルを）。
--     書き込みは関数経由だけ・読めるのは本部(MAS)だけ・削除できない。
--  ・適用済みマイグレーションは変更せず、この新しい1本で足す。冪等（何度流しても同じ）。
-- =============================================================

-- -------------------------------------------------------------
-- 2. 機能のまとまり feature_categories（機能一覧のグループ。運営カタログ・全社共通）
-- -------------------------------------------------------------
create table if not exists feature_categories (
  code       text primary key,
  label      text not null,
  sort_order integer not null default 0,
  created_at timestamptz not null default now()
);
comment on table feature_categories is '機能一覧（/apps）のまとまり。毎日つかう／人と育成／お店と数字／考える・学ぶ 等。運営が「開発と反映」で機能ごとに選ぶ';

insert into feature_categories (code, label, sort_order) values
  ('daily','毎日つかう',1),
  ('people','人と育成',2),
  ('store','お店と数字',3),
  ('learn','考える・学ぶ',4)
on conflict (code) do update set label = excluded.label, sort_order = excluded.sort_order;

alter table features add column if not exists category text references feature_categories(code) on delete set null;
comment on column features.category is '機能一覧のまとまり（feature_categories.code）。未設定なら一覧では「その他」';

-- 既に登録済みの機能に、まとまりを付ける（空のものだけ）
update features set category = 'daily'  where key in ('notices','daily_report','tasks','calendar','shifts','timecard') and category is null;
update features set category = 'people' where key in ('people','recruiting') and category is null;

-- feature_categories の RLS（読みは全員・変更は運営の2段階認証のみ）
alter table feature_categories enable row level security;
drop policy if exists fcat_sel on feature_categories;
drop policy if exists fcat_ins on feature_categories;
drop policy if exists fcat_upd on feature_categories;
create policy fcat_sel on feature_categories for select to authenticated using (true);
create policy fcat_ins on feature_categories for insert to authenticated with check (is_platform_operator());
create policy fcat_upd on feature_categories for update to authenticated using (is_platform_operator()) with check (is_platform_operator());

-- -------------------------------------------------------------
-- 1. 人材ページの部品用の機能を追加（層は仮。トリガーで全会社に hidden 行）
--    skill_radar=能力のバランス / quests=クエスト / interview_sheet=面談シート / store_page=店舗ページ
-- -------------------------------------------------------------
insert into features (key, name, description, stage, layer, current_version, sort_order, category) values
  ('store_page'     ,'店舗ページ'  ,'店舗の売上・KPI・所属一覧'                ,'planning','FUTURE' ,'v1.0',20,'store'),
  ('skill_radar'    ,'能力のバランス','ランクの基準に対する6軸（または3軸）のバランス','planning','FUTURE' ,'v1.0',21,'people'),
  ('interview_sheet','面談シート'  ,'本部・エリア長が使う面談の記録'            ,'planning','FUTURE' ,'v1.0',22,'people'),
  ('quests'         ,'クエスト'    ,'現場で教えて申請→本部チェックで合格'        ,'planning','THINKING','v1.0',23,'people')
on conflict (key) do nothing;

-- -------------------------------------------------------------
-- 3. 個人情報を開いた記録 private_access_log
-- -------------------------------------------------------------
create table if not exists private_access_log (
  id               uuid primary key default gen_random_uuid(),
  tenant_id        uuid not null references tenants(id)  on delete restrict,
  viewer_person_id uuid not null references people(id)   on delete restrict,
  target_person_id uuid not null references people(id)   on delete restrict,
  panel            text not null default '個人情報',
  viewed_at        timestamptz not null default now()
);
comment on table private_access_log is '個人情報(people_private)を開いた記録。誰が・いつ・誰の分を・どのパネルを。書き込みは log_private_view 関数だけ・読めるのは本部(MAS)だけ・削除できない';
create index if not exists idx_pal_target on private_access_log (tenant_id, target_person_id, viewed_at desc);
create index if not exists idx_pal_viewer on private_access_log (tenant_id, viewer_person_id, viewed_at desc);

-- 記録を残す関数（本部(MAS)が、見てよい人の個人情報を開いたときだけ）
create or replace function log_private_view(p_target uuid, p_panel text default '個人情報')
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_viewer uuid;
  v_tenant uuid;
begin
  v_viewer := current_person_id();
  if v_viewer is null or not is_mas() then
    raise exception 'not allowed';
  end if;
  if not can_see_person(p_target) then
    raise exception 'cannot see this person';
  end if;
  v_tenant := current_tenant_id();
  insert into private_access_log (tenant_id, viewer_person_id, target_person_id, panel)
    values (v_tenant, v_viewer, p_target, coalesce(nullif(p_panel,''),'個人情報'));
end $$;
revoke execute on function log_private_view(uuid, text) from public;
revoke execute on function log_private_view(uuid, text) from anon;
grant  execute on function log_private_view(uuid, text) to authenticated;

-- RLS：読めるのは本部(MAS)だけ（自社のぶん）。insert/update/delete ポリシーは作らない
--   → 直接の書き込み・書き換え・削除は誰もできない（記録は log_private_view 関数経由だけ）。
alter table private_access_log enable row level security;
drop policy if exists pal_sel on private_access_log;
create policy pal_sel on private_access_log for select to authenticated
  using (is_mas() and tenant_id = current_tenant_id());
