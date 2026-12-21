-- DO'reS タイプ診断 v4 を「24問・いちばん近いを1つ・飛ばせる」に決め直し。代表 2026-12-21。冪等。
--  表・関数（スタッフで試す・見立て・たしかめ）は 20261221294819_type_check_v4 のものをそのまま使う。
--  変えるのは1か所：答えが15問未満で「判定できない」応募は type_main='insufficient'（採用の分析で1つの行として数える）。
--  ※近い・遠いの答えは本番に0件（2026-12-21 確認）なので、版名 v4 はこの形で使う。

-- 応募：判定できないも type_main に残す（submit_application を作り直す。中身はその1行以外そのまま）
create or replace function submit_application(p_token text, p_payload jsonb, p_ip text default null, p_device text default null)
returns boolean language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_s interview_sessions%rowtype; v_app uuid; v_store uuid; v_source uuid; v_name text; v_tm text; v_tc jsonb; v_tv text;
  v_ip   text := case when nullif(btrim(coalesce(p_ip,'')),'')     is null then null else encode(sha256(convert_to(p_ip,'UTF8')),'hex')     end;
  v_dev  text := case when nullif(btrim(coalesce(p_device,'')),'') is null then null else encode(sha256(convert_to(p_device,'UTF8')),'hex') end;
  v_ipn  int;  v_devn int;
  IP_LIMIT  constant int := 50;
  DEV_LIMIT constant int := 10;
begin
  select * into v_s from interview_sessions where token_hash=encode(sha256(convert_to(p_token,'UTF8')),'hex') for update;
  if v_s.id is null or v_s.revoked_at is not null or v_s.expires_at < now() then
    raise exception 'この応募URLは使えません（期限切れ・停止）'; end if;
  if not v_s.is_open then raise exception 'ただいま受付を終了しています。面接の担当者にご確認ください。'; end if;
  if v_ip is not null then
    select count(*) into v_ipn from recruit_submit_log where ip_hash=v_ip and created_at > now() - interval '10 minutes';
    if v_ipn >= IP_LIMIT then raise exception '送信が混み合っています。少し時間をおいてもう一度お試しください。'; end if; end if;
  if v_dev is not null then
    select count(*) into v_devn from recruit_submit_log where device_hash=v_dev and created_at > now() - interval '10 minutes';
    if v_devn >= DEV_LIMIT then raise exception '送信が混み合っています。少し時間をおいてもう一度お試しください。'; end if; end if;

  v_name := btrim(coalesce(p_payload->>'name',''));
  if v_name='' then raise exception 'お名前を入れてください'; end if;
  v_store  := nullif(p_payload->>'store_id','')::uuid;
  v_source := nullif(p_payload->>'source_id','')::uuid;
  if v_store is not null and not exists (select 1 from stores where id=v_store and tenant_id=v_s.tenant_id) then v_store := null; end if;
  if v_source is not null and not exists (select 1 from recruit_sources where id=v_source and tenant_id=v_s.tenant_id) then v_source := null; end if;

  v_tc := p_payload->'answers'->'type_check'->'result';
  if v_tc is not null then
    v_tm := case when coalesce((v_tc->>'insufficient')::boolean, false) then 'insufficient'
                 when coalesce((v_tc->>'balance')::boolean, false) then 'balance' else (v_tc->'main'->>0) end;
    v_tv := coalesce(p_payload->'answers'->'type_check'->>'version', v_tc->>'version');
  end if;

  insert into applications (tenant_id, session_id, store_id, source_id, applicant_name, type_main, type_version)
    values (v_s.tenant_id, v_s.id, v_store, v_source, v_name, v_tm, v_tv) returning id into v_app;
  insert into application_private (application_id, tenant_id, contact, age, answers)
    values (v_app, v_s.tenant_id, nullif(btrim(coalesce(p_payload->>'contact','')),''), nullif(p_payload->>'age','')::int, coalesce(p_payload->'answers','{}'::jsonb));

  insert into recruit_submit_log (tenant_id, session_id, ip_hash, device_hash) values (v_s.tenant_id, v_s.id, v_ip, v_dev);
  delete from recruit_submit_log where created_at < now() - interval '1 day';
  update interview_sessions set used_count = used_count + 1 where id=v_s.id;
  return true;
end $$;
grant execute on function submit_application(text,jsonb,text,text) to anon, authenticated;
