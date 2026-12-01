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
