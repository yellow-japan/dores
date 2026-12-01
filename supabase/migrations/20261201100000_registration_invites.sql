-- =============================================================
-- DO'reS STEP2 追加 — 利用開始を「本人専用の登録リンク」に
-- 決定の正本: yellow-brain/07_decisions/2026-12-01-registration-invite-link.md (approved)
--
-- 方針（承認済み）:
--  - 仮パスワード(社員番号)方式はやめる。全員、本人専用リンクから自分で登録。
--  - リンクの合言葉(トークン)は推測不能。DBにはハッシュ(sha256)だけ保存。
--  - 1回だけ使える・作り直したら古いのは無効・期限14日。
--  - 出せる人: MAS=全員 / LEA=自店 / AREA=担当エリア。登録済みには出せない。出す/使う/取り消すは記録に残る。
--  - 登録前(anon)の画面は、合言葉が正しいときだけ「ニックネーム＋店舗名」だけを返す。
--  - 既に適用済みのマイグレーションは書き換えず、この新しい1本で足す。
--  - トークンのハッシュはアプリ側(Node/WebCrypto)で作る→SQLはpgcrypto不要。
-- =============================================================

-- -------------------------------------------------------------
-- 1. 登録リンクの表
-- -------------------------------------------------------------
create table registration_invites (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null references tenants(id) on delete restrict,
  person_id   uuid not null references people(id)  on delete restrict,
  token_hash  text not null,                 -- トークンのsha256(hex)。平文は保存しない
  status      text not null default 'active' check (status in ('active','used','revoked','expired')),
  created_by  uuid references people(id) on delete set null,
  created_at  timestamptz not null default now(),
  expires_at  timestamptz not null,
  used_at     timestamptz,
  updated_at  timestamptz not null default now()
);
comment on table registration_invites is '本人専用の登録リンク。1回だけ有効・ハッシュ保存・履歴は消さずstatusで管理';

create trigger trg_registration_invites_updated before update on registration_invites
  for each row execute function set_updated_at();

create unique index registration_invites_token_hash_uniq on registration_invites(token_hash);
create index idx_registration_invites_tenant on registration_invites(tenant_id);
create index idx_registration_invites_person on registration_invites(person_id);
-- 1人につき有効なリンクは1つだけ（作り直すと前のは revoked にする運用）
create unique index registration_invites_one_active on registration_invites(person_id) where status = 'active';

-- -------------------------------------------------------------
-- 2. リンクを出す issue_registration_invite(person, token_hash)
--    認可: can_see_person（MAS=全員 / LEA・AREA=自分の見える人）かつ 未登録のみ。
--    古い active は revoked に。14日期限。戻り値: invite id。
-- -------------------------------------------------------------
create or replace function issue_registration_invite(p_person uuid, p_token_hash text)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_tenant uuid;
  v_auth   uuid;
  v_id     uuid;
begin
  if current_person_id() is null then
    raise exception 'issue_registration_invite: ログインが必要です';
  end if;
  if not can_see_person(p_person) then
    raise exception 'issue_registration_invite: この人にリンクを出す権限がありません';
  end if;

  select tenant_id, auth_user_id into v_tenant, v_auth from people where id = p_person;
  if v_tenant is null then
    raise exception 'issue_registration_invite: 対象の人が見つかりません';
  end if;
  if v_auth is not null then
    raise exception 'issue_registration_invite: この人はすでに登録済みです';
  end if;
  if v_tenant <> current_tenant_id() then
    raise exception 'issue_registration_invite: 会社が違います';
  end if;

  -- 古い有効リンクは無効化（作り直し）
  update registration_invites
     set status = 'revoked'
   where person_id = p_person and status = 'active';

  insert into registration_invites (tenant_id, person_id, token_hash, created_by, expires_at)
  values (v_tenant, p_person, p_token_hash, current_person_id(), now() + interval '14 days')
  returning id into v_id;

  return v_id;
end;
$$;

revoke execute on function issue_registration_invite(uuid, text) from public;
revoke execute on function issue_registration_invite(uuid, text) from anon;
grant  execute on function issue_registration_invite(uuid, text) to authenticated;

-- -------------------------------------------------------------
-- 3. リンクを取り消す revoke_registration_invites(person)
-- -------------------------------------------------------------
create or replace function revoke_registration_invites(p_person uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if current_person_id() is null or not can_see_person(p_person) then
    raise exception 'revoke_registration_invites: 権限がありません';
  end if;
  update registration_invites
     set status = 'revoked'
   where person_id = p_person and status = 'active';
end;
$$;

revoke execute on function revoke_registration_invites(uuid) from public;
revoke execute on function revoke_registration_invites(uuid) from anon;
grant  execute on function revoke_registration_invites(uuid) to authenticated;

-- -------------------------------------------------------------
-- 4. 登録画面を開く start_registration(token_hash) … anon から呼べる
--    合言葉が正しく有効なときだけ「ニックネーム＋店舗名」を返す。他は状態だけ。
--    返す state: ok / used / revoked / expired / invalid
-- -------------------------------------------------------------
create or replace function start_registration(p_token_hash text)
returns table(display_name text, store_name text, state text)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_person  uuid;
  v_status  text;
  v_expires timestamptz;
begin
  select person_id, status, expires_at into v_person, v_status, v_expires
  from registration_invites where token_hash = p_token_hash;

  if not found then
    return query select null::text, null::text, 'invalid'::text; return;
  end if;
  if v_status = 'used' then
    return query select null::text, null::text, 'used'::text; return;
  end if;
  if v_status = 'revoked' then
    return query select null::text, null::text, 'revoked'::text; return;
  end if;
  if v_status = 'active' and v_expires <= now() then
    return query select null::text, null::text, 'expired'::text; return;
  end if;
  if v_status <> 'active' then
    return query select null::text, null::text, 'invalid'::text; return;
  end if;

  -- 有効: その人のニックネームと現在の店舗名だけ返す
  return query
    select p.display_name,
           (select s.name from assignments a join stores s on s.id = a.store_id
             where a.person_id = v_person and a.store_id is not null and a.end_on is null
             order by a.start_on desc limit 1),
           'ok'::text
    from people p where p.id = v_person;
end;
$$;

revoke execute on function start_registration(text) from public;
grant  execute on function start_registration(text) to anon;
grant  execute on function start_registration(text) to authenticated;

-- -------------------------------------------------------------
-- 5. 登録を完了する complete_registration(token_hash, phone, birth)
--    前提: メール確認コード(OTP)が済み auth.uid() がある。
--    メールは auth.users の確認済みメールを使う（本人確認済み）。
--    会社内メール重複は禁止。people と auth を結び、people_private に保存、リンクを used に。
-- -------------------------------------------------------------
create or replace function complete_registration(p_token_hash text, p_phone text, p_birth date)
returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid    uuid := auth.uid();
  v_email  text;
  v_person uuid;
  v_tenant uuid;
  v_status text;
  v_expires timestamptz;
  v_already uuid;
begin
  if v_uid is null then
    raise exception 'complete_registration: 本人確認(メール)が済んでいません';
  end if;
  select email into v_email from auth.users where id = v_uid;
  if v_email is null then
    raise exception 'complete_registration: メールが取得できません';
  end if;

  select person_id, tenant_id, status, expires_at
    into v_person, v_tenant, v_status, v_expires
  from registration_invites where token_hash = p_token_hash
  for update;

  if not found then raise exception 'complete_registration: リンクが無効です'; end if;
  if v_status <> 'active' then raise exception 'complete_registration: リンクは使用済み/無効です'; end if;
  if v_expires <= now() then raise exception 'complete_registration: リンクの期限が切れています'; end if;

  -- 対象が未登録か
  select auth_user_id into v_already from people where id = v_person;
  if v_already is not null then raise exception 'complete_registration: すでに登録済みです'; end if;

  -- このメールが同じ auth に紐づくか、会社内で重複していないか
  if exists (
    select 1 from people_private
     where tenant_id = v_tenant and lower(email) = lower(v_email)
  ) then
    raise exception 'complete_registration: このメールアドレスは会社内ですでに使われています';
  end if;

  -- 名簿とアカウントを結ぶ
  update people set auth_user_id = v_uid where id = v_person;

  -- 個人情報（本人とMASだけ閲覧）
  insert into people_private (person_id, tenant_id, email, phone, birth_date)
  values (v_person, v_tenant, v_email, nullif(p_phone,''), p_birth)
  on conflict (person_id) do update
    set email = excluded.email, phone = excluded.phone, birth_date = excluded.birth_date;

  -- リンクを使用済みに
  update registration_invites
     set status = 'used', used_at = now()
   where token_hash = p_token_hash;

  return 'ok';
end;
$$;

revoke execute on function complete_registration(text, text, date) from public;
revoke execute on function complete_registration(text, text, date) from anon;
grant  execute on function complete_registration(text, text, date) to authenticated;

-- -------------------------------------------------------------
-- 6. RLS（他社は見えない。閲覧は人と同じ範囲、変更は関数経由＝MASのみ直接）
-- -------------------------------------------------------------
alter table registration_invites enable row level security;

create policy reg_invites_sel on registration_invites for select to authenticated
  using (tenant_id = current_tenant_id() and can_see_person(person_id));
create policy reg_invites_write on registration_invites for all to authenticated
  using (tenant_id = current_tenant_id() and is_mas())
  with check (tenant_id = current_tenant_id() and is_mas());
