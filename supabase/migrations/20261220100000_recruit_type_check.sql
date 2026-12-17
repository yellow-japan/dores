-- DO'reS アルバイト採用「イエロータイプ診断」。代表 2026-12-17。区分YOS（会社ごとに出す/出さない）。
--  応募アンケートに20問。面接官はタイプ(☀太陽/🤝サポーター/👀気配り/🔥チャレンジ/🌱コツコツ/🌈バランス)を見る。
--  本人には結果を見せない。タイプで不採用にしない。判定はサーバー(/api/apply)で計算し直して保存。

-- 1) 分析用：メインタイプの1語（個人情報でない＝purgeで消さない）
alter table applications add column if not exists type_main text;

-- 2) 採用後：名簿の人にタイプを引き継ぐ（本人には見せない）
create table if not exists person_type_check (
  person_id    uuid primary key references people(id) on delete cascade,
  tenant_id    uuid not null references tenants(id) on delete cascade default current_tenant_id(),
  main         text[] not null default '{}',
  sub          text,
  balance      boolean not null default false,
  version      text not null default 'v1',
  diagnosed_at timestamptz not null default now()
);
alter table person_type_check enable row level security;
drop policy if exists ptc_sel on person_type_check;
-- 見られるのは本部／その人の店を管理できる人（店長・エリア）。本人には見せない（本人判定を入れない）。
create policy ptc_sel on person_type_check for select to authenticated using (
  tenant_id = current_tenant_id() and (
    is_mas() or exists (
      select 1 from assignments a where a.person_id = person_type_check.person_id and a.end_on is null and can_manage_store_staff(a.store_id))));

-- 3) 機能登録（会社ごとに出す/出さない。段階は代表が決める）
insert into features (key, name, description, stage, layer, current_version, sort_order, category, parent_key, requires_key) values
  ('recruit_type_check','タイプ診断','アルバイト採用アンケートのタイプ診断（面接・育成の参考。合否には使わない）','developing','FUTURE','v1.0',270,'store',null,null)
on conflict (key) do update set name=excluded.name, description=excluded.description, category=excluded.category,
  layer=excluded.layer, parent_key=excluded.parent_key, requires_key=excluded.requires_key, sort_order=excluded.sort_order;

-- 4) 応募フォームのメタに「タイプ診断を出すか」を足す（会社の機能が available のときだけ）
create or replace function apply_form_meta(p_token text)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare v_s interview_sessions%rowtype; v_stores jsonb; v_sources jsonb; v_tc boolean;
begin
  select * into v_s from interview_sessions where token_hash=encode(sha256(convert_to(p_token,'UTF8')),'hex');
  if v_s.id is null or v_s.revoked_at is not null or v_s.expires_at < now() or not v_s.is_open then
    return jsonb_build_object('valid', false);
  end if;
  select coalesce(jsonb_agg(jsonb_build_object('id',id,'name',name) order by name),'[]'::jsonb) into v_stores
    from stores where tenant_id=v_s.tenant_id and status<>'closed';
  select coalesce(jsonb_agg(jsonb_build_object('id',id,'name',name) order by sort_order),'[]'::jsonb) into v_sources
    from recruit_sources where tenant_id=v_s.tenant_id and is_active;
  select exists(select 1 from tenant_features where tenant_id=v_s.tenant_id and feature_key='recruit_type_check' and state='available') into v_tc;
  return jsonb_build_object('valid', true, 'label', v_s.label, 'stores', v_stores, 'sources', v_sources, 'type_check', v_tc);
end $$;
grant execute on function apply_form_meta(text) to anon, authenticated;

-- 5) submit_application：回答に入っている type_check.result（/api/apply がサーバーで計算し直した値）から type_main を保存
create or replace function submit_application(p_token text, p_payload jsonb, p_ip text default null, p_device text default null)
returns boolean language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_s interview_sessions%rowtype; v_app uuid; v_store uuid; v_source uuid; v_name text; v_tm text; v_tc jsonb;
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
    v_tm := case when coalesce((v_tc->>'balance')::boolean, false) then 'balance' else (v_tc->'main'->>0) end;
  end if;

  insert into applications (tenant_id, session_id, store_id, source_id, applicant_name, type_main)
    values (v_s.tenant_id, v_s.id, v_store, v_source, v_name, v_tm) returning id into v_app;
  insert into application_private (application_id, tenant_id, contact, age, answers)
    values (v_app, v_s.tenant_id, nullif(btrim(coalesce(p_payload->>'contact','')),''), nullif(p_payload->>'age','')::int, coalesce(p_payload->'answers','{}'::jsonb));

  insert into recruit_submit_log (tenant_id, session_id, ip_hash, device_hash) values (v_s.tenant_id, v_s.id, v_ip, v_dev);
  delete from recruit_submit_log where created_at < now() - interval '1 day';
  update interview_sessions set used_count = used_count + 1 where id=v_s.id;
  return true;
end $$;
grant execute on function submit_application(text,jsonb,text,text) to anon, authenticated;

-- 6) 採用したら名簿にタイプを引き継ぐ（トリガー。application_private の type_check.result から）
create or replace function recruit_copy_type_on_hire()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
declare v_r jsonb; v_main text[]; v_sub text; v_bal boolean; v_ver text;
begin
  if new.status='hired' and new.hired_person_id is not null and (old.status is distinct from 'hired') then
    select ap.answers->'type_check'->'result' into v_r from application_private ap where ap.application_id=new.id;
    if v_r is not null then
      select array(select jsonb_array_elements_text(coalesce(v_r->'main','[]'::jsonb))) into v_main;
      v_sub := v_r->>'sub'; v_bal := coalesce((v_r->>'balance')::boolean,false);
      select coalesce(ap.answers->'type_check'->>'version','v1') into v_ver from application_private ap where ap.application_id=new.id;
      insert into person_type_check (person_id, tenant_id, main, sub, balance, version)
        values (new.hired_person_id, new.tenant_id, coalesce(v_main,'{}'), v_sub, v_bal, coalesce(v_ver,'v1'))
      on conflict (person_id) do update set main=excluded.main, sub=excluded.sub, balance=excluded.balance, version=excluded.version, diagnosed_at=now();
    end if;
  end if;
  return new;
end $$;
drop trigger if exists trg_recruit_copy_type on applications;
create trigger trg_recruit_copy_type after update on applications for each row execute function recruit_copy_type_on_hire();
