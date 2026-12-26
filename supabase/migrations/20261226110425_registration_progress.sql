-- 登録リンク：本人がどこまで進んだかを記録する（店長の「登録」の列で「メールで止まっています」などを出すため）。冪等。
--  記録するのは段階と時刻と、最後のエラーの種類だけ（メールアドレス・入力した中身は残さない）。
--  段階：opened＝リンクを開いた／code_sent＝確認コードを送った／code_ok＝コードが合った（パスワードの画面へ）／failed＝最後で失敗／done＝登録できた

alter table registration_invites add column if not exists last_step text;
alter table registration_invites add column if not exists last_step_at timestamptz;
alter table registration_invites add column if not exists last_error text;

-- 本人（ログイン前でもよい）が、自分のリンクの進み具合を書く。使えるリンク（active）だけ。
create or replace function registration_progress(p_token_hash text, p_step text, p_error text default null)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if p_step not in ('opened', 'code_sent', 'code_ok', 'failed') then return; end if;
  update registration_invites
     set last_step = p_step,
         last_step_at = now(),
         last_error = case when p_step = 'failed' then left(coalesce(p_error, ''), 80) else null end
   where token_hash = p_token_hash and status = 'active';
end;
$$;
revoke execute on function registration_progress(text, text, text) from public;
grant  execute on function registration_progress(text, text, text) to anon, authenticated;

-- 登録の完了：今までと同じ（20261201120000）＋ 完了したら段階を done にする
create or replace function complete_registration(p_token_hash text, p_phone text, p_birth date, p_legal_name text, p_legal_name_kana text)
returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $$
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

  update registration_invites set status = 'used', used_at = now(), last_step = 'done', last_step_at = now(), last_error = null
   where token_hash = p_token_hash;
  return 'ok';
end; $$;
revoke execute on function complete_registration(text,text,date,text,text) from public;
revoke execute on function complete_registration(text,text,date,text,text) from anon;
grant  execute on function complete_registration(text,text,date,text,text) to authenticated;
