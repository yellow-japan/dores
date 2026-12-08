-- 採用の応募URL：件数の上限で止める方式をやめ、「受付の開け閉め」＋「ゆるい連打対策」にする。
--  ねらい：集団面接で20〜30人が同じWi-Fiから一斉に送っても止めない。1台から何十回もの明らかな連打だけ止める。
--  ・受付中/受付終了（面接官が切替。面接の時間だけ開ける＝いたずらはほぼ防げる）
--  ・同じ回線(IP)：10分で50件まで ／ 1台の端末：10分で10回まで（超えたら一時的に断る）
--  ・記録は IP と 端末ID の「ハッシュだけ」（生のIPや個人情報は持たない・1日で自動削除）
-- すべて冪等。書き込みは関数経由だけ（直接 insert/update/delete 不可）。

-- 1) 受付の開け閉め列（既定＝受付中）
alter table interview_sessions add column if not exists is_open boolean not null default true;
comment on column interview_sessions.is_open is '受付中(true)/受付終了(false)。面接官が切替。応募は受付中のときだけ送れる';

-- 2) 連打対策のログ（ハッシュだけ・個人情報なし・1日で消す）
create table if not exists recruit_submit_log (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid references tenants(id) on delete cascade,
  session_id  uuid references interview_sessions(id) on delete set null,
  ip_hash     text,   -- sha256(生IP)の16進。生IPは保存しない
  device_hash text,   -- sha256(端末が持つランダムID)の16進
  created_at  timestamptz not null default now()
);
comment on table recruit_submit_log is '応募送信のゆるい連打対策用。IP/端末のハッシュのみ・1日で自動削除';
create index if not exists idx_rsl_ip     on recruit_submit_log (ip_hash, created_at);
create index if not exists idx_rsl_device on recruit_submit_log (device_hash, created_at);
create index if not exists idx_rsl_created on recruit_submit_log (created_at);
alter table recruit_submit_log enable row level security;  -- 直接の読み書きは不可（定義関数だけが触る）

-- 3) 受付中/受付終了の切替（採用部と本部だけ＝is_recruiter）
create or replace function set_interview_session_open(p_session uuid, p_open boolean)
returns boolean language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not is_recruiter() then raise exception '権限がありません'; end if;
  update interview_sessions set is_open = p_open
    where id = p_session and tenant_id = current_tenant_id();
  return found;
end $$;
revoke execute on function set_interview_session_open(uuid, boolean) from public, anon;
grant execute on function set_interview_session_open(uuid, boolean) to authenticated;

-- 4) 応募フォームのメタ：上限ではなく「受付中か」で見る
create or replace function apply_form_meta(p_token text)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare v_s interview_sessions%rowtype; v_stores jsonb; v_sources jsonb;
begin
  select * into v_s from interview_sessions where token_hash=encode(sha256(convert_to(p_token,'UTF8')),'hex');
  if v_s.id is null or v_s.revoked_at is not null or v_s.expires_at < now() or not v_s.is_open then
    return jsonb_build_object('valid', false);
  end if;
  select coalesce(jsonb_agg(jsonb_build_object('id',id,'name',name) order by name),'[]'::jsonb) into v_stores
    from stores where tenant_id=v_s.tenant_id and status<>'closed';
  select coalesce(jsonb_agg(jsonb_build_object('id',id,'name',name) order by sort_order),'[]'::jsonb) into v_sources
    from recruit_sources where tenant_id=v_s.tenant_id and is_active;
  return jsonb_build_object('valid', true, 'label', v_s.label, 'stores', v_stores, 'sources', v_sources);
end $$;
grant execute on function apply_form_meta(text) to anon, authenticated;

-- 5) 応募を送る（匿名）。受付中のときだけ・ゆるい連打対策つき。
--    件数の上限(max_uses)では止めない。IP/端末のハッシュで「明らかな連打」だけ一時的に断る。
--    旧2引数版は廃止し、IP/端末を受け取る版に置き換える（送信はサーバー経由 /api/apply から呼ぶ）。
drop function if exists submit_application(text, jsonb);
create or replace function submit_application(p_token text, p_payload jsonb, p_ip text default null, p_device text default null)
returns boolean language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_s interview_sessions%rowtype; v_app uuid; v_store uuid; v_source uuid; v_name text;
  v_ip   text := case when nullif(btrim(coalesce(p_ip,'')),'')     is null then null else encode(sha256(convert_to(p_ip,'UTF8')),'hex')     end;
  v_dev  text := case when nullif(btrim(coalesce(p_device,'')),'') is null then null else encode(sha256(convert_to(p_device,'UTF8')),'hex') end;
  v_ipn  int;  v_devn int;
  IP_LIMIT  constant int := 50;  -- 同じ回線：10分で50件まで（集団面接でも止めない）
  DEV_LIMIT constant int := 10;  -- 1台の端末：10分で10回まで（超える＝明らかな連打）
begin
  select * into v_s from interview_sessions where token_hash=encode(sha256(convert_to(p_token,'UTF8')),'hex') for update;
  if v_s.id is null or v_s.revoked_at is not null or v_s.expires_at < now() then
    raise exception 'この応募URLは使えません（期限切れ・停止）';
  end if;
  if not v_s.is_open then
    raise exception 'ただいま受付を終了しています。面接の担当者にご確認ください。';
  end if;

  -- ゆるい連打対策（直近10分）。IP/端末が分かるときだけ見る。
  if v_ip is not null then
    select count(*) into v_ipn from recruit_submit_log where ip_hash=v_ip and created_at > now() - interval '10 minutes';
    if v_ipn >= IP_LIMIT then raise exception '送信が混み合っています。少し時間をおいてもう一度お試しください。'; end if;
  end if;
  if v_dev is not null then
    select count(*) into v_devn from recruit_submit_log where device_hash=v_dev and created_at > now() - interval '10 minutes';
    if v_devn >= DEV_LIMIT then raise exception '送信が混み合っています。少し時間をおいてもう一度お試しください。'; end if;
  end if;

  v_name := btrim(coalesce(p_payload->>'name',''));
  if v_name='' then raise exception 'お名前を入れてください'; end if;
  v_store  := nullif(p_payload->>'store_id','')::uuid;
  v_source := nullif(p_payload->>'source_id','')::uuid;
  if v_store is not null and not exists (select 1 from stores where id=v_store and tenant_id=v_s.tenant_id) then v_store := null; end if;
  if v_source is not null and not exists (select 1 from recruit_sources where id=v_source and tenant_id=v_s.tenant_id) then v_source := null; end if;

  insert into applications (tenant_id, session_id, store_id, source_id, applicant_name)
    values (v_s.tenant_id, v_s.id, v_store, v_source, v_name) returning id into v_app;
  insert into application_private (application_id, tenant_id, contact, age, answers)
    values (v_app, v_s.tenant_id,
            nullif(btrim(coalesce(p_payload->>'contact','')),''),
            nullif(p_payload->>'age','')::int,
            coalesce(p_payload->'answers','{}'::jsonb));

  -- 送信ログ（ハッシュのみ）＋古いログ掃除（1日より前）
  insert into recruit_submit_log (tenant_id, session_id, ip_hash, device_hash) values (v_s.tenant_id, v_s.id, v_ip, v_dev);
  delete from recruit_submit_log where created_at < now() - interval '1 day';

  update interview_sessions set used_count = used_count + 1 where id=v_s.id;  -- 「何人応募したか」の表示用
  return true;
end $$;
grant execute on function submit_application(text, jsonb, text, text) to anon, authenticated;

-- 6) 日々の掃除にログの掃除も足す（不採用1年＋送信ログ1日）
create or replace function recruit_purge_expired()
returns integer language plpgsql security definer set search_path = public, pg_temp as $$
declare v_n int := 0;
begin
  with target as (
    select id from applications
    where status='rejected' and decided_at is not null and decided_at < now() - interval '1 year' and pii_purged_at is null
  )
  delete from application_private where application_id in (select id from target);
  update applications set applicant_name=null, pii_purged_at=now()
    where id in (select id from applications where status='rejected' and decided_at is not null and decided_at < now() - interval '1 year' and pii_purged_at is null);
  get diagnostics v_n = row_count;
  delete from recruit_submit_log where created_at < now() - interval '1 day';
  return v_n;
end $$;
revoke execute on function recruit_purge_expired() from public, anon;
grant execute on function recruit_purge_expired() to authenticated, service_role;
