-- =============================================================
-- DO'reS — アルバイト採用 v1（指示書 2026-12-05 / STEP0 代表確定）
--  正本：yellow-brain 06_system/feature-reviews/recruiting.md（3-1 / 4）
--  STEP0 代表確定（2026-12-05）：
--   ・応募URL＝「集団面接の1つのURL」。応募者がフォームで希望店を選ぶ（店で分かれる）。応募情報は一箇所に。
--     1回使い切りではなく“期限つきの共有URL”＋使いすぎ対策（最大件数）。
--   ・応募者情報を見られるのは 採用部 と 本部 だけ（店長は見られない）。
--   ・判定は 採用／不採用 の2つだけ（保留なし）。
--   ・不採用から1年で 氏名・連絡先・回答を消す（分析の記録は残す）。過去データは移さない。
--  要点（タスク/カレンダーと同じ思想）：
--   ・見える範囲は RLS、書くのは関数経由だけ。応募の個人情報は厳重（連絡先・回答は関数経由＝開いたら記録）。
--   ・採用で people にアルバイト名簿＋YA番号＋所属店舗。二度押しでも1人。取り込みの採番とぶつからない。
--   ・登録リンクは既存 issue_registration_invite を再利用（人材ページで発行）。
--   ・分析（応募数/採用率/面接官別/継続率）は DB 関数で（画面で全件数えない）。
--  機能key=recruiting（features 登録済み・yellow は hidden のまま＝tenant_features は触らない）。
--  時刻は日本時間：既存 dr_jst_today() を使う。冪等。
-- =============================================================

-- -------------------------------------------------------------
-- 0. 採用部フラグ（本部が部署を「採用部」に指定）
-- -------------------------------------------------------------
alter table departments add column if not exists is_recruiting boolean not null default false;

-- -------------------------------------------------------------
-- 1. 表（※関数が参照するので先に作る）
-- -------------------------------------------------------------
-- 応募の入口（Indeed/バイトル/紹介/店頭/その他）。本部が増やせる・分析の集計軸
create table if not exists recruit_sources (
  id         uuid primary key default gen_random_uuid(),
  tenant_id  uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  name       text not null,
  sort_order integer not null default 0,
  is_active  boolean not null default true,
  created_at timestamptz not null default now()
);
comment on table recruit_sources is '応募の入口マスタ（会社ごと・本部が増やせる）';
create index if not exists idx_recsrc_tenant on recruit_sources (tenant_id, sort_order);

-- 面接セッション（集団面接の共有URL。鍵はハッシュのみ・期限つき・使いすぎ対策）
create table if not exists interview_sessions (
  id                    uuid primary key default gen_random_uuid(),
  tenant_id             uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  label                 text not null,                         -- 例「12/10 集団面接」
  interviewer_person_id uuid references people(id) on delete set null,
  token_hash            text not null unique,                  -- sha256(raw) の16進。生値は保存しない
  expires_at            timestamptz not null,
  max_uses              integer,                               -- 使える回数の上限（null=無制限）
  used_count            integer not null default 0,
  revoked_at            timestamptz,
  created_by            uuid references people(id) on delete set null,
  created_at            timestamptz not null default now()
);
comment on table interview_sessions is '集団面接の応募URL（期限つき・共有）。鍵はハッシュのみ';
create index if not exists idx_ivs_tenant on interview_sessions (tenant_id);

-- 応募（分析に残す面＝個人情報は最小限。氏名は1年で消す対象）
create table if not exists applications (
  id              uuid primary key default gen_random_uuid(),
  tenant_id       uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  session_id      uuid references interview_sessions(id) on delete set null,
  store_id        uuid references stores(id) on delete set null,     -- 希望店（応募者が選ぶ）
  source_id       uuid references recruit_sources(id) on delete set null,
  applicant_name  text,                                              -- 氏名（1年で消す）
  status          text not null default 'applied' check (status in ('applied','hired','rejected')),
  interview_on    date not null default dr_jst_today(),
  decided_by      uuid references people(id) on delete set null,     -- 合否を押した面接官
  decided_at      timestamptz,
  hired_person_id uuid references people(id) on delete set null,     -- 採用で紐づく名簿
  pii_purged_at   timestamptz,                                       -- 個人情報を消した日時
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
comment on table applications is '応募（分析に残す面）。氏名は1年で消す。連絡先・回答は application_private に分ける';
create index if not exists idx_app_tenant on applications (tenant_id, interview_on);
create index if not exists idx_app_store on applications (tenant_id, store_id);
create index if not exists idx_app_decider on applications (tenant_id, decided_by);
drop trigger if exists trg_app_updated on applications;
create trigger trg_app_updated before update on applications for each row execute function set_updated_at();

-- 応募の個人情報（連絡先・年齢・アンケート回答）。直接読めない＝get_application 経由だけ＝開いたら記録
create table if not exists application_private (
  application_id uuid primary key references applications(id) on delete restrict,
  tenant_id      uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  contact        text,
  age            integer,
  answers        jsonb not null default '{}'::jsonb,            -- 週何回/時間帯/シフト/平日/土日祝/日曜固定/頑張ったこと/20問 など
  created_at     timestamptz not null default now()
);
comment on table application_private is '応募の個人情報（連絡先・年齢・回答）。読み口を閉じる＝関数経由だけ・開いたら記録。1年で削除';

-- 応募者情報を開いた記録
create table if not exists recruit_access_logs (
  id              uuid primary key default gen_random_uuid(),
  tenant_id       uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  application_id  uuid not null references applications(id) on delete restrict,
  viewer_person_id uuid references people(id) on delete set null,
  at              timestamptz not null default now()
);
comment on table recruit_access_logs is '応募者の個人情報を開いた記録（誰が・いつ・どの応募）';
create index if not exists idx_reclog_app on recruit_access_logs (application_id, at);

-- -------------------------------------------------------------
-- 2. 判定関数
-- -------------------------------------------------------------
-- 採用部か（その部署に所属 or 本部）。採用の権限の土台
create or replace function is_recruiter()
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select is_mas() or exists (
    select 1 from assignments a join departments d on d.id=a.department_id
    where a.person_id=current_person_id() and d.is_recruiting
      and a.start_on<=current_date and (a.end_on is null or a.end_on>=current_date));
$$;
grant execute on function is_recruiter() to authenticated;

-- -------------------------------------------------------------
-- 3. 入口マスタ・採用部指定（本部）
-- -------------------------------------------------------------
create or replace function recruit_seed_sources()
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare v_tenant uuid := current_tenant_id();
begin
  if not is_mas() then raise exception '入口を用意できるのは本部だけです'; end if;
  if exists (select 1 from recruit_sources where tenant_id=v_tenant) then return; end if;
  insert into recruit_sources (tenant_id, name, sort_order) values
    (v_tenant,'Indeed',1),(v_tenant,'バイトル',2),(v_tenant,'紹介',3),(v_tenant,'店頭',4),(v_tenant,'その他',5);
end $$;
revoke execute on function recruit_seed_sources() from public, anon;
grant execute on function recruit_seed_sources() to authenticated;

create or replace function add_recruit_source(p_name text)
returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare v_id uuid; v_n int;
begin
  if not is_mas() then raise exception '入口を足せるのは本部だけです'; end if;
  if coalesce(btrim(p_name),'')='' then raise exception '名前を入れてください'; end if;
  select coalesce(max(sort_order),0)+1 into v_n from recruit_sources where tenant_id=current_tenant_id();
  insert into recruit_sources (tenant_id, name, sort_order) values (current_tenant_id(), btrim(p_name), v_n) returning id into v_id;
  return v_id;
end $$;
revoke execute on function add_recruit_source(text) from public, anon;
grant execute on function add_recruit_source(text) to authenticated;

-- 部署を「採用部」にする/外す（本部）
create or replace function set_department_recruiting(p_dept uuid, p_on boolean)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not is_mas() then raise exception '採用部の指定は本部だけです'; end if;
  update departments set is_recruiting = coalesce(p_on,false) where id=p_dept;
end $$;
revoke execute on function set_department_recruiting(uuid,boolean) from public, anon;
grant execute on function set_department_recruiting(uuid,boolean) to authenticated;

-- -------------------------------------------------------------
-- 4. 面接セッション（URLを作る・止める）
-- -------------------------------------------------------------
create or replace function create_interview_session(p_label text, p_interviewer uuid default null, p_expires_at timestamptz default null, p_max_uses integer default null)
returns text language plpgsql security definer set search_path = public, pg_temp as $$
declare v_raw text; v_hash text;
begin
  if not is_recruiter() then raise exception 'URLを作れるのは採用部か本部だけです'; end if;
  if coalesce(btrim(p_label),'')='' then raise exception 'ラベル（例：12/10 集団面接）を入れてください'; end if;
  v_raw := replace(gen_random_uuid()::text,'-','') || replace(gen_random_uuid()::text,'-','');
  v_hash := encode(sha256(convert_to(v_raw,'UTF8')),'hex');
  insert into interview_sessions (tenant_id, label, interviewer_person_id, token_hash, expires_at, max_uses, created_by)
    values (current_tenant_id(), btrim(p_label), p_interviewer,
            v_hash, coalesce(p_expires_at, now() + interval '7 days'), p_max_uses, current_person_id());
  return v_raw;
end $$;
revoke execute on function create_interview_session(text,uuid,timestamptz,integer) from public, anon;
grant execute on function create_interview_session(text,uuid,timestamptz,integer) to authenticated;

create or replace function revoke_interview_session(p_session uuid)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not is_recruiter() then raise exception 'この操作は採用部か本部だけです'; end if;
  update interview_sessions set revoked_at=now() where id=p_session and tenant_id=current_tenant_id();
end $$;
revoke execute on function revoke_interview_session(uuid) from public, anon;
grant execute on function revoke_interview_session(uuid) to authenticated;

-- -------------------------------------------------------------
-- 5. 応募フォーム（ログインなし・匿名）
-- -------------------------------------------------------------
-- フォームの選択肢（店・入口）。有効なURLのときだけ返す。anon から呼べる。
create or replace function apply_form_meta(p_token text)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare v_s interview_sessions%rowtype; v_stores jsonb; v_sources jsonb;
begin
  select * into v_s from interview_sessions where token_hash=encode(sha256(convert_to(p_token,'UTF8')),'hex');
  if v_s.id is null or v_s.revoked_at is not null or v_s.expires_at < now()
     or (v_s.max_uses is not null and v_s.used_count >= v_s.max_uses) then
    return jsonb_build_object('valid', false);
  end if;
  select coalesce(jsonb_agg(jsonb_build_object('id',id,'name',name) order by name),'[]'::jsonb) into v_stores
    from stores where tenant_id=v_s.tenant_id and status<>'closed';
  select coalesce(jsonb_agg(jsonb_build_object('id',id,'name',name) order by sort_order),'[]'::jsonb) into v_sources
    from recruit_sources where tenant_id=v_s.tenant_id and is_active;
  return jsonb_build_object('valid', true, 'label', v_s.label, 'stores', v_stores, 'sources', v_sources);
end $$;
grant execute on function apply_form_meta(text) to anon, authenticated;

-- 応募を送る（匿名）。有効なURLのときだけ・書き込みは関数経由だけ。答えた人は何も読めない。
create or replace function submit_application(p_token text, p_payload jsonb)
returns boolean language plpgsql security definer set search_path = public, pg_temp as $$
declare v_s interview_sessions%rowtype; v_app uuid; v_store uuid; v_source uuid; v_name text;
begin
  select * into v_s from interview_sessions where token_hash=encode(sha256(convert_to(p_token,'UTF8')),'hex') for update;
  if v_s.id is null or v_s.revoked_at is not null or v_s.expires_at < now()
     or (v_s.max_uses is not null and v_s.used_count >= v_s.max_uses) then
    raise exception 'この応募URLは使えません（期限切れ・停止・上限）';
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
  update interview_sessions set used_count = used_count + 1 where id=v_s.id;
  return true;
end $$;
grant execute on function submit_application(text,jsonb) to anon, authenticated;

-- -------------------------------------------------------------
-- 6. 応募者の中身（開いたら記録）・合否
-- -------------------------------------------------------------
-- 連絡先・年齢・回答を返す（採用部・本部だけ）。開いた記録を残す。
create or replace function get_application(p_app uuid)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare v_t uuid; v_priv application_private%rowtype;
begin
  if not is_recruiter() then raise exception '応募者の情報を見られるのは採用部か本部だけです'; end if;
  select tenant_id into v_t from applications where id=p_app;
  if v_t is null or v_t<>current_tenant_id() then raise exception '応募が見つかりません'; end if;
  insert into recruit_access_logs (tenant_id, application_id, viewer_person_id)
    values (current_tenant_id(), p_app, current_person_id());
  select * into v_priv from application_private where application_id=p_app;
  if v_priv.application_id is null then
    return jsonb_build_object('purged', true);
  end if;
  return jsonb_build_object('purged', false, 'contact', v_priv.contact, 'age', v_priv.age, 'answers', v_priv.answers);
end $$;
revoke execute on function get_application(uuid) from public, anon;
grant execute on function get_application(uuid) to authenticated;

-- 不採用にする（採用部・本部）。誰が・いつ。
create or replace function reject_application(p_app uuid)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not is_recruiter() then raise exception '合否を押せるのは採用部か本部だけです'; end if;
  update applications set status='rejected', decided_by=current_person_id(), decided_at=now(), updated_at=now()
    where id=p_app and tenant_id=current_tenant_id() and status<>'hired';
  if not found then raise exception '応募が見つからないか、すでに採用済みです'; end if;
end $$;
revoke execute on function reject_application(uuid) from public, anon;
grant execute on function reject_application(uuid) to authenticated;

-- 採用する（採用部・本部）。名簿＋YA番号＋所属店舗を作る。二度押しでも1人。
create or replace function hire_applicant(p_app uuid)
returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_app applications%rowtype; v_person uuid; v_name text;
  v_prefix text; v_width int; v_seq bigint; v_code text;
begin
  if not is_recruiter() then raise exception '採用を押せるのは採用部か本部だけです'; end if;
  select * into v_app from applications where id=p_app and tenant_id=current_tenant_id();
  if v_app.id is null then raise exception '応募が見つかりません'; end if;
  if v_app.hired_person_id is not null then return v_app.hired_person_id; end if;   -- 二度押し＝既存を返す

  v_name := coalesce(nullif(btrim(coalesce(v_app.applicant_name,'')),''), 'アルバイト');

  -- 名簿（アルバイト）を作る
  insert into people (tenant_id, employee_code, display_name, employment_status, joined_on)
    values (current_tenant_id(), 'TMP-'||substr(gen_random_uuid()::text,1,8), v_name, 'active', dr_jst_today())
    returning id into v_person;
  insert into employment_history (tenant_id, person_id, kind, start_on)
    values (current_tenant_id(), v_person, 'part_time', dr_jst_today());
  if v_app.store_id is not null then
    insert into assignments (tenant_id, person_id, store_id, assignment_type, start_on)
      values (current_tenant_id(), v_person, v_app.store_id, 'primary', dr_jst_today());
  end if;

  -- YA番号を採番（assign_person_code と同じロジックを内蔵＝採用部でも採用できるように・取り込みと衝突しない）
  select prefix, width, next_seq into v_prefix, v_width, v_seq
    from code_sequences where tenant_id=current_tenant_id() and kind='part_time' for update;
  if not found then raise exception 'アルバイトの番号設定(code_sequences)がありません'; end if;
  loop
    v_code := v_prefix || lpad(v_seq::text, v_width, '0');
    v_seq := v_seq + 1;
    exit when not exists (select 1 from people where tenant_id=current_tenant_id() and employee_code=v_code)
         and not exists (select 1 from person_codes where tenant_id=current_tenant_id() and code=v_code and kind in ('employee','part_time'));
  end loop;
  update code_sequences set next_seq=v_seq where tenant_id=current_tenant_id() and kind='part_time';
  insert into person_codes (tenant_id, person_id, code, kind, status, start_on)
    values (current_tenant_id(), v_person, v_code, 'part_time', 'current', dr_jst_today());
  update people set employee_code=v_code where id=v_person;

  -- 応募を採用にして名簿と紐づける
  update applications set status='hired', decided_by=current_person_id(), decided_at=now(), hired_person_id=v_person, updated_at=now()
    where id=p_app;
  return v_person;
end $$;
revoke execute on function hire_applicant(uuid) from public, anon;
grant execute on function hire_applicant(uuid) to authenticated;

-- -------------------------------------------------------------
-- 7. 1年たった不採用の個人情報を消す（毎日動かす）
-- -------------------------------------------------------------
create or replace function recruit_purge_expired()
returns integer language plpgsql security definer set search_path = public, pg_temp as $$
declare v_n int := 0;
begin
  -- 不採用から1年たった応募の 連絡先・年齢・回答 を削除し、氏名を消す。分析の記録（店/入口/面接官/結果/日付）は残す。
  with target as (
    select id from applications
    where status='rejected' and decided_at is not null and decided_at < now() - interval '1 year' and pii_purged_at is null
  )
  delete from application_private where application_id in (select id from target);
  update applications set applicant_name=null, pii_purged_at=now()
    where id in (select id from applications where status='rejected' and decided_at is not null and decided_at < now() - interval '1 year' and pii_purged_at is null);
  get diagnostics v_n = row_count;
  return v_n;
end $$;
revoke execute on function recruit_purge_expired() from public, anon;
grant execute on function recruit_purge_expired() to authenticated, service_role;

-- 毎日の実行（pg_cron があるときだけ登録。無ければスキップ＝pglite/未設定でもエラーにしない）
do $$ begin
  if exists (select 1 from pg_extension where extname='pg_cron') then
    perform cron.schedule('recruit-purge-daily','30 18 * * *','select recruit_purge_expired();');
  end if;
end $$;

-- -------------------------------------------------------------
-- 8. 分析（DB関数で集計。画面で全件数えない）
-- -------------------------------------------------------------
-- 月×店×入口 の 応募数・採用数（エリアは店から引ける）
create or replace function recruit_funnel(p_from date, p_to date)
returns table(ym text, store_id uuid, store_name text, area_id uuid, area_name text, source_id uuid, source_name text, applied int, hired int)
language sql stable security definer set search_path = public, pg_temp as $$
  select to_char(a.interview_on,'YYYY-MM') ym,
         a.store_id, s.name, s.area_id, ar.name,
         a.source_id, rs.name,
         count(*)::int applied,
         count(*) filter (where a.status='hired')::int hired
  from applications a
  left join stores s on s.id=a.store_id
  left join areas ar on ar.id=s.area_id
  left join recruit_sources rs on rs.id=a.source_id
  where a.tenant_id=current_tenant_id() and is_recruiter()
    and a.interview_on between p_from and p_to
  group by 1,2,3,4,5,6,7;
$$;
grant execute on function recruit_funnel(date,date) to authenticated;

-- 面接官ごとの 採用率・不採用率
create or replace function recruiter_rates(p_from date, p_to date)
returns table(interviewer_id uuid, interviewer_name text, decided int, hired int, rejected int)
language sql stable security definer set search_path = public, pg_temp as $$
  select a.decided_by, p.display_name,
         count(*)::int,
         count(*) filter (where a.status='hired')::int,
         count(*) filter (where a.status='rejected')::int
  from applications a join people p on p.id=a.decided_by
  where a.tenant_id=current_tenant_id() and is_recruiter()
    and a.decided_by is not null and a.decided_at::date between p_from and p_to
  group by 1,2;
$$;
grant execute on function recruiter_rates(date,date) to authenticated;

-- 面接官ごとの継続率（1/3/6か月。採用で紐づいた名簿の入社・退職から）
create or replace function recruiter_retention()
returns table(interviewer_id uuid, interviewer_name text, hired int,
              elig1 int, stay1 int, elig3 int, stay3 int, elig6 int, stay6 int)
language sql stable security definer set search_path = public, pg_temp as $$
  with h as (
    select a.decided_by as iv, pe.joined_on, pe.left_on, pe.employment_status
    from applications a
    join people pe on pe.id=a.hired_person_id
    where a.tenant_id=current_tenant_id() and is_recruiter() and a.status='hired' and pe.joined_on is not null
  )
  select iv, (select display_name from people where id=h.iv),
    count(*)::int,
    count(*) filter (where joined_on + interval '1 month' <= current_date)::int,
    count(*) filter (where joined_on + interval '1 month' <= current_date and (left_on is null or left_on > joined_on + interval '1 month'))::int,
    count(*) filter (where joined_on + interval '3 month' <= current_date)::int,
    count(*) filter (where joined_on + interval '3 month' <= current_date and (left_on is null or left_on > joined_on + interval '3 month'))::int,
    count(*) filter (where joined_on + interval '6 month' <= current_date)::int,
    count(*) filter (where joined_on + interval '6 month' <= current_date and (left_on is null or left_on > joined_on + interval '6 month'))::int
  from h group by iv;
$$;
grant execute on function recruiter_retention() to authenticated;

-- -------------------------------------------------------------
-- 9. RLS（select だけ。書く/消すは関数経由。応募は消さない）
-- -------------------------------------------------------------
alter table recruit_sources     enable row level security;
alter table interview_sessions  enable row level security;
alter table applications        enable row level security;
alter table application_private enable row level security;
alter table recruit_access_logs enable row level security;

drop policy if exists recsrc_sel on recruit_sources;
drop policy if exists ivs_sel on interview_sessions;
drop policy if exists app_sel on applications;
drop policy if exists reclog_sel on recruit_access_logs;

-- 入口マスタ：自社の採用部・本部が読む（フォームは apply_form_meta 経由）
create policy recsrc_sel on recruit_sources for select to authenticated
  using (tenant_id=current_tenant_id() and is_recruiter());
-- 面接セッション：採用部・本部
create policy ivs_sel on interview_sessions for select to authenticated
  using (tenant_id=current_tenant_id() and is_recruiter());
-- 応募（分析に残す面＝氏名まで）：採用部・本部だけ
create policy app_sel on applications for select to authenticated
  using (tenant_id=current_tenant_id() and is_recruiter());
-- 開いた記録：採用部・本部
create policy reclog_sel on recruit_access_logs for select to authenticated
  using (tenant_id=current_tenant_id() and is_recruiter());
-- application_private は select ポリシーを作らない＝直接読めない（get_application 経由だけ）

-- -------------------------------------------------------------
-- 10. 機能カタログの段階を「完成」に（表示だけ。会社ごとの出し分け＝tenant_features は触らない）
-- -------------------------------------------------------------
update features set stage='done', current_version='v1.0' where key='recruiting';
