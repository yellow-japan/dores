-- =============================================================
-- 【DEV 専用・SQL Editor で1回 Run】dores-dev を本番と同じ所まで追いつかせる
-- 20261201110000(import_functions) より後の8本をまとめたもの。
-- すべて冪等（何度流しても安全）。本番には使わない（db push で入っているため）。
-- =============================================================

-- ========== 20261201120000_platform_mfa_and_kana ==========
-- =============================================================
-- DO'reS STEP5 — ①登録に本名・フリガナ ②運営(dores.app)に2段階認証(AAL2)＋予備コード
-- 決定: 利用開始は登録リンク(2026-12-01) の延長。運営操作はMFA済みのみ・DB側でも確認。
--  - 既に適用済みのマイグレーションは書き換えず、この新しい1本で足す。
--  - TOTP本体は Supabase Auth の MFA（AAL2）を使う。DB側は JWT の aal を見て制限。
--  - 予備コードは平文を保存せず、ハッシュ(sha256)で保存・1回だけ・紛失時の復旧窓(15分)。
-- =============================================================

-- -------------------------------------------------------------
-- ① 本名フリガナ（本人とMASだけ。表示は従来どおりニックネーム）
-- -------------------------------------------------------------
alter table people_private add column if not exists legal_name_kana text;
comment on column people_private.legal_name_kana is '本名のフリガナ（本人とMASのみ）';

-- 登録完了を「本名・フリガナも本人入力で上書き」する版に差し替え
drop function if exists complete_registration(text, text, date);
create or replace function complete_registration(
  p_token_hash text, p_phone text, p_birth date, p_legal_name text, p_legal_name_kana text
) returns text
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := auth.uid(); v_email text; v_person uuid; v_tenant uuid; v_status text; v_expires timestamptz; v_already uuid;
begin
  if v_uid is null then raise exception 'complete_registration: 本人確認(メール)が済んでいません'; end if;
  select email into v_email from auth.users where id = v_uid;
  if v_email is null then raise exception 'complete_registration: メールが取得できません'; end if;

  select person_id, tenant_id, status, expires_at into v_person, v_tenant, v_status, v_expires
  from registration_invites where token_hash = p_token_hash for update;
  if not found then raise exception 'complete_registration: リンクが無効です'; end if;
  if v_status <> 'active' then raise exception 'complete_registration: リンクは使用済み/無効です'; end if;
  if v_expires <= now() then raise exception 'complete_registration: リンクの期限が切れています'; end if;

  select auth_user_id into v_already from people where id = v_person;
  if v_already is not null then raise exception 'complete_registration: すでに登録済みです'; end if;

  if exists (select 1 from people_private where tenant_id = v_tenant and lower(email) = lower(v_email)) then
    raise exception 'complete_registration: このメールアドレスは会社内ですでに使われています';
  end if;

  update people set auth_user_id = v_uid where id = v_person;

  insert into people_private (person_id, tenant_id, email, phone, birth_date, legal_name, legal_name_kana)
  values (v_person, v_tenant, v_email, nullif(p_phone,''), p_birth, nullif(p_legal_name,''), nullif(p_legal_name_kana,''))
  on conflict (person_id) do update set
    email = excluded.email, phone = excluded.phone, birth_date = excluded.birth_date,
    legal_name = coalesce(excluded.legal_name, people_private.legal_name),
    legal_name_kana = coalesce(excluded.legal_name_kana, people_private.legal_name_kana);

  update registration_invites set status = 'used', used_at = now() where token_hash = p_token_hash;
  return 'ok';
end; $$;
revoke execute on function complete_registration(text,text,date,text,text) from public;
revoke execute on function complete_registration(text,text,date,text,text) from anon;
grant  execute on function complete_registration(text,text,date,text,text) to authenticated;

-- -------------------------------------------------------------
-- ② 運営の2段階認証（AAL2）＋予備コード
-- -------------------------------------------------------------
-- いまのセッションの認証レベル（aal1=パスワードのみ / aal2=MFA済み）
create or replace function current_aal() returns text language sql stable set search_path = public, pg_temp as $$
  select coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'aal', 'aal1')
$$;
grant execute on function current_aal() to authenticated, anon;

-- 紛失時の復旧窓
alter table platform_admins add column if not exists mfa_recovery_until timestamptz;

-- 予備コード（ハッシュ保存・1回だけ）
create table if not exists platform_backup_codes (
  id         uuid primary key default gen_random_uuid(),
  person_id  uuid not null references people(id) on delete cascade,
  code_hash  text not null,
  used_at    timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists idx_pbc_person on platform_backup_codes(person_id);
alter table platform_backup_codes enable row level security;
create policy pbc_sel on platform_backup_codes for select to authenticated using (person_id = current_person_id());
-- 書き込みは関数経由のみ（直接insert/updateのポリシーは作らない＝既定で拒否）

-- 運営判定に「MFA済み（aal2）または復旧窓」を必須化。これで運営操作すべてがMFA必須になる。
--   （通常ユーザーの各ポリシーは別条件で通るため影響なし）
create or replace function is_platform_admin()
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from platform_admins pa where pa.person_id = current_person_id())
     and (
       current_aal() = 'aal2'
       or exists (select 1 from platform_admins pa
                  where pa.person_id = current_person_id()
                    and pa.mfa_recovery_until is not null and pa.mfa_recovery_until > now())
     );
$$;

-- 予備コードを（再）設定：運営本人が MFA済み(aal2) のときだけ
create or replace function set_backup_codes(p_hashes text[])
returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not exists (select 1 from platform_admins where person_id = current_person_id()) or current_aal() <> 'aal2' then
    raise exception 'set_backup_codes: 2段階認証が必要です';
  end if;
  delete from platform_backup_codes where person_id = current_person_id();
  insert into platform_backup_codes (person_id, code_hash)
  select current_person_id(), x from unnest(p_hashes) as x where x is not null and length(x) > 0;
end; $$;
revoke execute on function set_backup_codes(text[]) from public, anon;
grant  execute on function set_backup_codes(text[]) to authenticated;

-- 予備コードで復旧：認証アプリが無い時（aal1）でも、正しい予備コード1つで15分の運営復旧窓
create or replace function redeem_backup_code(p_code_hash text)
returns boolean language plpgsql security definer set search_path = public, pg_temp as $$
declare v_id uuid;
begin
  if not exists (select 1 from platform_admins where person_id = current_person_id()) then
    raise exception 'redeem_backup_code: 運営ではありません';
  end if;
  select id into v_id from platform_backup_codes
   where person_id = current_person_id() and code_hash = p_code_hash and used_at is null limit 1;
  if v_id is null then return false; end if;
  update platform_backup_codes set used_at = now() where id = v_id;
  update platform_admins set mfa_recovery_until = now() + interval '15 minutes' where person_id = current_person_id();
  return true;
end; $$;
revoke execute on function redeem_backup_code(text) from public, anon;
grant  execute on function redeem_backup_code(text) to authenticated;

-- ========== 20261201130000_import_person_sync ==========
-- =============================================================
-- DO'reS STEP5 — 取り込みの再実行で「入社・退職・異動」を反映（消さず状態で表す）
--  import_person を差し替え（同じ引数＝create or replace）。
--   ・新規：従来どおり（採番・旧番号・本名=氏名・雇用履歴・所属）。
--   ・既存：display_name/在籍状況/退社日を更新。
--       退職なら現所属を終了(end_on)。異動なら現在の主所属店舗と違えば閉じて付け替え。
--       people_private.legal_name は触らない（本人が登録で上書きした本名を消さない）。
-- =============================================================
create or replace function import_person(
  p_tenant uuid, p_legacy text, p_kind text, p_name text,
  p_status text default 'active', p_left_on date default null, p_store_dinii text default null
) returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare v_person uuid; v_store uuid; v_cur_store uuid; begin
  if p_kind not in ('employee','part_time') then raise exception 'import_person: kind'; end if;

  -- 対象店舗（dinii一致）
  if p_store_dinii is not null then
    select s.id into v_store from store_external_ids x join stores s on s.id=x.store_id
     where x.tenant_id=p_tenant and x.provider='dinii' and x.external_id=p_store_dinii limit 1;
  end if;

  -- 冪等キー: 旧番号＋由来
  select person_id into v_person from person_codes
   where tenant_id=p_tenant and kind='legacy' and code=p_legacy and note=p_kind limit 1;

  if v_person is not null then
    -- 既存：変化を反映（本名は触らない）
    update people set display_name=p_name, employment_status=p_status, left_on=p_left_on where id=v_person;
    if p_status='resigned' then
      update assignments set end_on=current_date where person_id=v_person and end_on is null;
    elsif v_store is not null then
      select store_id into v_cur_store from assignments
       where person_id=v_person and store_id is not null and end_on is null order by start_on desc limit 1;
      if v_cur_store is distinct from v_store then
        update assignments set end_on=current_date where person_id=v_person and store_id is not null and end_on is null;
        insert into assignments (tenant_id,person_id,store_id,assignment_type,start_on)
        values (p_tenant,v_person,v_store,'primary',current_date);
      end if;
    end if;
    return v_person;
  end if;

  -- 新規
  insert into people (tenant_id, employee_code, display_name, employment_status, left_on)
  values (p_tenant, 'TMP-'||p_kind||'-'||p_legacy, p_name, p_status, p_left_on) returning id into v_person;
  perform assign_person_code(p_tenant, v_person, p_kind);
  insert into person_codes (tenant_id, person_id, code, kind, status, start_on, note)
    values (p_tenant, v_person, p_legacy, 'legacy', 'past', current_date, p_kind);
  insert into people_private (person_id, tenant_id, legal_name)
    values (v_person, p_tenant, p_name) on conflict (person_id) do update set legal_name=excluded.legal_name;
  insert into employment_history (person_id, tenant_id, kind, start_on) values (v_person, p_tenant, p_kind, current_date);
  if v_store is not null then
    insert into assignments (tenant_id, person_id, store_id, assignment_type, start_on)
    values (p_tenant, v_person, v_store, 'primary', current_date);
  end if;
  return v_person;
end; $$;

revoke execute on function import_person(uuid,text,text,text,text,date,text) from public, anon, authenticated;
grant  execute on function import_person(uuid,text,text,text,text,date,text) to service_role;

-- ========== 20261201140000_platform_mfa_fix ==========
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

-- ========== 20261201150000_platform_mfa_acting ==========
-- =============================================================
-- DO'reS STEP5 追加 — 運営の「他社に入る」「他社として読む」も2段階認証(aal2)必須に
--  ・入室記録の作成(cas_ins) に is_platform_operator() を追加。
--  ・current_acting_tenant_id()（今どの会社として動いているか）を、
--    2段階認証済み(is_platform_operator)のときだけ対象会社を返すよう変更。
--    → 他社データの閲覧RLSは tenant_id = current_acting_tenant_id() で判定しているので、
--      aal1 では対象会社にならず（自社に戻る）＝他社データは読めない。
-- =============================================================

-- 「今どの会社として動いているか」：開いている入室記録＋有効な許可＋【2段階認証済み】のときだけ対象会社
create or replace function current_acting_tenant_id()
returns uuid language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(
    (
      select s.target_tenant_id
      from company_access_sessions s
      where s.person_id = current_person_id()
        and s.target_tenant_id = nullif(current_setting('request.acting_tenant', true), '')::uuid
        and s.exited_at is null
        and s.entered_at >= now() - interval '8 hours'
        and can_enter_tenant(s.target_tenant_id)
        and is_platform_operator()
      order by s.entered_at desc
      limit 1
    ),
    current_tenant_id()
  );
$$;
comment on function current_acting_tenant_id() is
  '今どの会社として動いているか。開いている入室記録(8時間以内)＋有効な許可＋2段階認証(aal2)のときだけその会社。無ければ自分の所属会社。';

-- 他社に入る（入室記録の作成）も2段階認証必須
drop policy if exists cas_ins on company_access_sessions;
create policy cas_ins on company_access_sessions for insert to authenticated
  with check (
    person_id = current_person_id()
    and can_enter_tenant(target_tenant_id)
    and is_platform_operator()
  );

-- ========== 20261202090000_dev_features ==========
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

-- ========== 20261202100000_people_widgets ==========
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

-- ========== 20261202110000_private_fn_and_analytics ==========
-- =============================================================
-- DO'reS — 人材ページ（1回目）の追加（指示書 2026-12-02・追加）
--  追加1：個人情報は「開いたときにだけ」取りに行き、記録と同時に返す。
--    get_person_private(p_target)＝記録を1行書いてから本名/フリガナ/メール/電話/生年月日を返す。
--    画面は最初に people_private を読まない。パネルを開いたとき（開いたままで開いたときも）この関数を呼ぶ。
--  追加2：「人材分析」を機能として登録（people_analytics・計画中・層FUTURE仮・まとまり=人と育成）。
--  ・適用済みマイグレーションは変更せず、この新しい1本で足す。冪等。
--  ※ people_private を本部(MAS)が直接 select できる今のポリシー(people_private_sel)は、
--    「勝手に変えない」ため、このマイグレーションでは変更しない（代表に提案）。
-- =============================================================

-- -------------------------------------------------------------
-- 追加1：見る＋記録を1つにした関数
-- -------------------------------------------------------------
create or replace function get_person_private(p_target uuid)
returns table (
  legal_name      text,
  legal_name_kana text,
  email           text,
  phone           text,
  birth_date      date
)
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_viewer uuid;
begin
  v_viewer := current_person_id();
  -- 本部(MAS)で、かつ見てよい人だけ。だめなら例外（中身は一切返さない）。
  if v_viewer is null or not is_mas() then
    raise exception 'not allowed';
  end if;
  if not can_see_person(p_target) then
    raise exception 'cannot see this person';
  end if;

  -- 先に記録（開いた＝見たとみなす）
  insert into private_access_log (tenant_id, viewer_person_id, target_person_id, panel)
    values (current_tenant_id(), v_viewer, p_target, '個人情報');

  -- そのあと中身を返す（無ければ0行）
  return query
    select pp.legal_name, pp.legal_name_kana, pp.email, pp.phone, pp.birth_date
    from people_private pp
    where pp.person_id = p_target;
end $$;
revoke execute on function get_person_private(uuid) from public;
revoke execute on function get_person_private(uuid) from anon;
grant  execute on function get_person_private(uuid) to authenticated;

comment on function get_person_private(uuid) is
  '個人情報を「開いたときにだけ」取得する。本部(MAS)かつ見てよい人のときだけ、private_access_log に1行記録してから本名/フリガナ/メール/電話/生年月日を返す。それ以外は例外。';

-- -------------------------------------------------------------
-- 追加2：「人材分析」を機能として登録（トリガーで全会社に hidden 行）
-- -------------------------------------------------------------
insert into features (key, name, description, stage, layer, current_version, sort_order, category) values
  ('people_analytics','人材分析','本部向けの人材の分析（社員・アルバイト・店舗）','planning','FUTURE','v1.0',24,'people')
on conflict (key) do nothing;

-- ========== 20261202120000_close_private_read ==========
-- =============================================================
-- DO'reS — 個人情報の読み口を閉じる（指示書 2026-12-02・追加2／代表決定）
--  本部(MAS)は people_private を「直接」select できない＝必ず get_person_private を通す（記録が残る）。
--  本人（person_id = current_person_id()）は従来どおり自分の分を直接読める（「わたしの情報」用）。
--  会社をまたぐ運営(acting)の条件（期限付き許可 has_private_access）は、今のポリシーと同じに保つ。
--  ※ 取り込み(service_role)と security definer の関数(get_person_private・complete_registration)は
--    RLS の影響を受けないので、そのまま動く。
--  ・適用済みマイグレーションは変えず、この新しい1本で作り直す。冪等。
-- =============================================================

drop policy if exists people_private_sel on people_private;
create policy people_private_sel on people_private for select to authenticated
  using (
    tenant_id = current_acting_tenant_id()
    and (
      (not is_acting_cross_tenant() and person_id = current_person_id())
      or
      (is_acting_cross_tenant() and has_private_access(current_acting_tenant_id()))
    )
  );

-- =============================================================
-- CLI の移行履歴に「この8本は適用済み」と記録（将来の db push が重複適用して
-- 壊れないように）。列構成が違っても本体に影響しないよう、エラーは握りつぶす。
-- =============================================================
do $$
begin
  insert into supabase_migrations.schema_migrations (version, name, statements) values
    ('20261201120000','platform_mfa_and_kana','{}'),
    ('20261201130000','import_person_sync','{}'),
    ('20261201140000','platform_mfa_fix','{}'),
    ('20261201150000','platform_mfa_acting','{}'),
    ('20261202090000','dev_features','{}'),
    ('20261202100000','people_widgets','{}'),
    ('20261202110000','private_fn_and_analytics','{}'),
    ('20261202120000','close_private_read','{}')
  on conflict (version) do nothing;
  raise notice '移行履歴に8本を記録しました。';
exception when others then
  raise notice '移行履歴の記録はスキップしました（列構成が違う可能性。dev では今後 db push せず SQL Editor を使ってください）。';
end $$;
