-- DO'reS タイプ診断 v4（いちばん近い＋いちばん遠い・18問）＋スタッフで試す。代表 2026-12-21。冪等。
--  ・判定は画面/サーバー（lib/type-check.ts）。DBは結果(result)と答えを保存し、分析用の1語(type_main)と版(type_version)を持つ。
--  ・スタッフで試す：本部が店ごと・期限つきのリンクを作る → その店のスタッフ（ログイン）が答える → person_type_check に source='staff_trial'。
--  ・見立て：店長(can_manage_store_staff)が自店のスタッフにタイプを1つ。見立てが入るまで staff_trial の結果は誰にも見せない。
--  ・診断のたしかめ：本部だけ。名前・IDは返さない（件数と割合を画面で計算するための元データ）。
--  答えと結果は個人情報。見られる人は今のまま（採用担当・店長・本部）。本人には見せない。

-- 1) 応募：版（v3 の古い答えは null＝v3 として数える）
alter table applications add column if not exists type_version text;

-- 2) 名簿のタイプ：どこから来たか・結果の全部（棒・苦手寄り・印）
alter table person_type_check add column if not exists source text not null default 'application';
alter table person_type_check add column if not exists result jsonb;
comment on column person_type_check.source is 'application（応募の診断）／staff_trial（スタッフで試す）';

-- 3) 答えの履歴（2回答えた人の比べ・問題ごとの分析用）。直接は読めない（関数だけ）。
create table if not exists type_check_responses (
  id         uuid primary key default gen_random_uuid(),
  tenant_id  uuid not null references tenants(id) on delete cascade default current_tenant_id(),
  person_id  uuid not null references people(id) on delete cascade,
  source     text not null check (source in ('application','staff_trial')),
  version    text not null,
  answers    jsonb not null default '{}'::jsonb,   -- {picks, positions, durationSec}
  result     jsonb not null,
  link_id    uuid,
  created_at timestamptz not null default now()
);
create index if not exists idx_tcr_person on type_check_responses (tenant_id, person_id, created_at);
alter table type_check_responses enable row level security;

-- 4) 見立て（店長がつけるタイプ1つ。1人の店長につき1人1つ＝直すと上書き）
create table if not exists type_check_ratings (
  id         uuid primary key default gen_random_uuid(),
  tenant_id  uuid not null references tenants(id) on delete cascade default current_tenant_id(),
  person_id  uuid not null references people(id) on delete cascade,
  rater_id   uuid not null references people(id) on delete cascade,
  type_key   text not null check (type_key in ('sun','support','care','challenge','steady')),
  created_at timestamptz not null default now(),
  unique (person_id, rater_id)
);
create index if not exists idx_tcrt_person on type_check_ratings (tenant_id, person_id);
alter table type_check_ratings enable row level security;
drop policy if exists tcrt_sel on type_check_ratings;
create policy tcrt_sel on type_check_ratings for select to authenticated using (
  tenant_id = current_tenant_id() and (rater_id = current_person_id() or is_mas()));

-- 5) スタッフ用の診断リンク（店ごと・期限つき。合言葉はハッシュだけ保存）
create table if not exists type_check_trial_links (
  id         uuid primary key default gen_random_uuid(),
  tenant_id  uuid not null references tenants(id) on delete cascade default current_tenant_id(),
  store_id   uuid not null references stores(id) on delete cascade,
  token_hash text not null unique,
  expires_at timestamptz not null,
  revoked_at timestamptz,
  created_by uuid references people(id) on delete set null,
  created_at timestamptz not null default now()
);
alter table type_check_trial_links enable row level security;
drop policy if exists tctl_sel on type_check_trial_links;
create policy tctl_sel on type_check_trial_links for select to authenticated using (tenant_id = current_tenant_id() and is_mas());

-- 6) 名簿のタイプの見える決まり：staff_trial は見立てが入るまで見せない。
--    店長・エリアは「自分が」見立てを入れるまで（見立ての表は自分の分しか読めないため）。本部は誰かの見立てが1つ入るまで。
drop policy if exists ptc_sel on person_type_check;
create policy ptc_sel on person_type_check for select to authenticated using (
  tenant_id = current_tenant_id()
  and ( is_mas() or exists (
      select 1 from assignments a where a.person_id = person_type_check.person_id and a.end_on is null and can_manage_store_staff(a.store_id)) )
  and ( source <> 'staff_trial'
     or exists (select 1 from type_check_ratings r where r.person_id = person_type_check.person_id) ) );

-- -------------------------------------------------------------
-- 応募：版も保存（submit_application を作り直す。中身は版の所以外そのまま）
-- -------------------------------------------------------------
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
    v_tm := case when coalesce((v_tc->>'balance')::boolean, false) then 'balance' else (v_tc->'main'->>0) end;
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

-- 採用で名簿に引き継ぐ：結果の全部と履歴も残す
create or replace function recruit_copy_type_on_hire()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
declare v_tc jsonb; v_r jsonb; v_main text[]; v_ver text;
begin
  if new.status='hired' and new.hired_person_id is not null and (old.status is distinct from 'hired') then
    select ap.answers->'type_check' into v_tc from application_private ap where ap.application_id=new.id;
    v_r := v_tc->'result';
    if v_r is not null then
      select array(select jsonb_array_elements_text(coalesce(v_r->'main','[]'::jsonb))) into v_main;
      v_ver := coalesce(v_tc->>'version', v_r->>'version', 'v1');
      insert into person_type_check (person_id, tenant_id, main, sub, balance, version, source, result)
        values (new.hired_person_id, new.tenant_id, coalesce(v_main,'{}'), v_r->>'sub', coalesce((v_r->>'balance')::boolean,false), v_ver, 'application', v_r)
      on conflict (person_id) do update set main=excluded.main, sub=excluded.sub, balance=excluded.balance, version=excluded.version,
        source=excluded.source, result=excluded.result, diagnosed_at=now();
      insert into type_check_responses (tenant_id, person_id, source, version, answers, result)
        values (new.tenant_id, new.hired_person_id, 'application', v_ver, v_tc - 'result', v_r);
    end if;
  end if;
  return new;
end $$;

-- -------------------------------------------------------------
-- スタッフで試す
-- -------------------------------------------------------------
-- 会社でタイプ診断が使えるか
create or replace function type_check_available()
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from tenant_features where tenant_id = current_tenant_id() and feature_key = 'recruit_type_check' and state = 'available');
$$;
grant execute on function type_check_available() to authenticated;

-- リンクを作る（本部だけ）。合言葉はここで1回だけ返す。
create or replace function create_type_check_trial_link(p_store uuid, p_days int default 14)
returns text language plpgsql security definer set search_path = public, pg_temp as $$
declare v_token text := replace(gen_random_uuid()::text,'-','') || replace(gen_random_uuid()::text,'-','');
begin
  if not is_mas() then raise exception '権限がありません'; end if;
  if not exists (select 1 from stores where id = p_store and tenant_id = current_tenant_id()) then raise exception 'その店は見つかりません'; end if;
  if coalesce(p_days,0) < 1 or p_days > 60 then raise exception '期限は1〜60日で決めてください'; end if;
  insert into type_check_trial_links (tenant_id, store_id, token_hash, expires_at, created_by)
    values (current_tenant_id(), p_store, encode(sha256(convert_to(v_token,'UTF8')),'hex'), now() + make_interval(days => p_days), current_person_id());
  return v_token;
end $$;
revoke execute on function create_type_check_trial_link(uuid,int) from public, anon;
grant execute on function create_type_check_trial_link(uuid,int) to authenticated;

create or replace function revoke_type_check_trial_link(p_link uuid)
returns boolean language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not is_mas() then raise exception '権限がありません'; end if;
  update type_check_trial_links set revoked_at = now() where id = p_link and tenant_id = current_tenant_id() and revoked_at is null;
  return true;
end $$;
revoke execute on function revoke_type_check_trial_link(uuid) from public, anon;
grant execute on function revoke_type_check_trial_link(uuid) to authenticated;

-- リンクを開いた人に：使えるか・店の名前・もう答えたか
create or replace function type_check_trial_meta(p_token text)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare l type_check_trial_links%rowtype; v_me uuid := current_person_id();
begin
  select * into l from type_check_trial_links where token_hash = encode(sha256(convert_to(coalesce(p_token,''),'UTF8')),'hex');
  if l.id is null or l.tenant_id <> current_tenant_id() or l.revoked_at is not null or l.expires_at < now() then
    return jsonb_build_object('valid', false, 'reason', 'このリンクは使えません（期限切れ・停止）'); end if;
  if not type_check_available() then return jsonb_build_object('valid', false, 'reason', 'この会社ではタイプ診断はまだ使えません'); end if;
  if v_me is null or not exists (select 1 from assignments a where a.person_id = v_me and a.store_id = l.store_id and a.end_on is null) then
    return jsonb_build_object('valid', false, 'reason', 'このリンクは、この店のスタッフだけが使えます'); end if;
  return jsonb_build_object('valid', true, 'store_name', (select name from stores where id = l.store_id),
    'answered', (select count(*) from type_check_responses r where r.person_id = v_me and r.source = 'staff_trial'));
end $$;
revoke execute on function type_check_trial_meta(text) from public, anon;
grant execute on function type_check_trial_meta(text) to authenticated;

-- 答えを保存（結果はサーバー側 lib/type-check.ts で計算し直したもの）。本人には結果を返さない。
create or replace function submit_type_check_trial(p_token text, p_answers jsonb, p_result jsonb)
returns boolean language plpgsql security definer set search_path = public, pg_temp as $$
declare l type_check_trial_links%rowtype; v_me uuid := current_person_id(); v_main text[];
begin
  select * into l from type_check_trial_links where token_hash = encode(sha256(convert_to(coalesce(p_token,''),'UTF8')),'hex');
  if l.id is null or l.tenant_id <> current_tenant_id() or l.revoked_at is not null or l.expires_at < now() then
    raise exception 'このリンクは使えません（期限切れ・停止）'; end if;
  if not type_check_available() then raise exception 'この会社ではタイプ診断はまだ使えません'; end if;
  if v_me is null or not exists (select 1 from assignments a where a.person_id = v_me and a.store_id = l.store_id and a.end_on is null) then
    raise exception 'このリンクは、この店のスタッフだけが使えます'; end if;
  if p_result is null or coalesce(p_result->>'version','') <> 'v4' then raise exception '答えがそろっていません'; end if;

  select array(select jsonb_array_elements_text(coalesce(p_result->'main','[]'::jsonb))) into v_main;
  insert into type_check_responses (tenant_id, person_id, source, version, answers, result, link_id)
    values (l.tenant_id, v_me, 'staff_trial', 'v4', coalesce(p_answers,'{}'::jsonb), p_result, l.id);
  insert into person_type_check (person_id, tenant_id, main, sub, balance, version, source, result)
    values (v_me, l.tenant_id, coalesce(v_main,'{}'), p_result->>'sub', coalesce((p_result->>'balance')::boolean,false), 'v4', 'staff_trial', p_result)
  on conflict (person_id) do update set main=excluded.main, sub=excluded.sub, balance=excluded.balance, version=excluded.version,
    source=excluded.source, result=excluded.result, diagnosed_at=now();
  return true;
end $$;
revoke execute on function submit_type_check_trial(text,jsonb,jsonb) from public, anon;
grant execute on function submit_type_check_trial(text,jsonb,jsonb) to authenticated;

-- -------------------------------------------------------------
-- 見立て
-- -------------------------------------------------------------
-- その人に見立てを入れられるか（今の所属の店を管理できる人）
create or replace function type_check_can_rate(p_person uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from assignments a join people p on p.id = a.person_id
    where a.person_id = p_person and a.end_on is null and p.tenant_id = current_tenant_id() and can_manage_store_staff(a.store_id));
$$;
grant execute on function type_check_can_rate(uuid) to authenticated;

create or replace function set_type_check_rating(p_person uuid, p_type text)
returns boolean language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not type_check_can_rate(p_person) then raise exception '権限がありません'; end if;
  if p_type is null or p_type not in ('sun','support','care','challenge','steady') then raise exception 'タイプを1つ選んでください'; end if;
  insert into type_check_ratings (tenant_id, person_id, rater_id, type_key)
    values (current_tenant_id(), p_person, current_person_id(), p_type)
  on conflict (person_id, rater_id) do update set type_key = excluded.type_key, created_at = now();
  return true;
end $$;
revoke execute on function set_type_check_rating(uuid,text) from public, anon;
grant execute on function set_type_check_rating(uuid,text) to authenticated;

-- 人材ページ用：試した結果が隠れているか・見立てを入れられるか・自分の見立て
create or replace function type_check_person_status(p_person uuid)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  v_can boolean := type_check_can_rate(p_person);
  v_trial boolean := exists (select 1 from person_type_check where person_id = p_person and source = 'staff_trial');
  v_mine text := (select type_key from type_check_ratings where person_id = p_person and rater_id = current_person_id());
begin
  if not (v_can or (is_mas() and exists (select 1 from people where id = p_person and tenant_id = current_tenant_id()))) then
    return jsonb_build_object('visible', false); end if;
  return jsonb_build_object('visible', true, 'can_rate', v_can,
    'has_trial', v_trial,
    'hidden', v_trial and not (v_mine is not null or (is_mas() and exists (select 1 from type_check_ratings where person_id = p_person))),
    'my_rating', v_mine);
end $$;
revoke execute on function type_check_person_status(uuid) from public, anon;
grant execute on function type_check_person_status(uuid) to authenticated;

-- -------------------------------------------------------------
-- 診断のたしかめ（本部だけ）。名前・IDは返さない（同じ人の答えは番号 who でまとめるだけ）。
-- -------------------------------------------------------------
create or replace function type_check_validation_data()
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v_t uuid := current_tenant_id(); v_resp jsonb; v_pairs jsonb;
begin
  if not is_mas() then raise exception '権限がありません'; end if;
  with r as (
    select dense_rank() over (order by person_id) as who, source, version, answers, result, created_at
      from type_check_responses where tenant_id = v_t
    union all
    -- まだ名簿に入っていない応募者の答え（採用された人は履歴に入っているので除く）
    select null, 'application', coalesce(ap.answers->'type_check'->>'version', 'v1'), (ap.answers->'type_check') - 'result', ap.answers->'type_check'->'result', a.created_at
      from applications a join application_private ap on ap.application_id = a.id
      where a.tenant_id = v_t and a.hired_person_id is null and ap.answers->'type_check'->'result' is not null
  )
  select coalesce(jsonb_agg(jsonb_build_object('who', who, 'source', source, 'version', version,
           'picks', answers->'picks', 'result', result) order by created_at), '[]'::jsonb) into v_resp from r;
  select coalesce(jsonb_agg(jsonb_build_object('rating', t.type_key, 'main', to_jsonb(c.main), 'version', c.version)), '[]'::jsonb) into v_pairs
    from type_check_ratings t join person_type_check c on c.person_id = t.person_id
    where t.tenant_id = v_t;
  return jsonb_build_object('responses', v_resp, 'pairs', v_pairs);
end $$;
revoke execute on function type_check_validation_data() from public, anon;
grant execute on function type_check_validation_data() to authenticated;
