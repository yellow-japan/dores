-- =============================================================
-- DO'reS — 採用 追加：面接メモ ＋ 学年を名簿へ ＋ 店舗の学年内訳（2026-12-06）
--  代表の追加要望（2026-12-06）：
--   ・応募が来たら、その子のところに面接メモを打ち込める：
--       学校 / 何年生 / 出身 / 住まい / お店まで何分 / 今までのバイト / 所感 / 星(1〜5)
--   ・採用したら店舗の所属になるので、その店で「大学何年生が何人いるか」を見られるようにする。
--  方針：面接メモは応募の個人情報扱い（application_private に足す＝開いたら記録・1年で消える）。
--        採用時に 学校・学年 を名簿(people_school)へ引き継ぎ、あとで更新もできる。店舗の内訳は関数で集計。
--  冪等。
-- =============================================================

-- -------------------------------------------------------------
-- 1. 面接メモの列（応募の個人情報に足す）
-- -------------------------------------------------------------
alter table application_private add column if not exists school           text;
alter table application_private add column if not exists school_year      text;
alter table application_private add column if not exists origin           text;
alter table application_private add column if not exists residence        text;
alter table application_private add column if not exists minutes_to_store integer;
alter table application_private add column if not exists past_jobs        text;
alter table application_private add column if not exists impression       text;
alter table application_private add column if not exists stars            integer;

-- 面接メモを保存（採用部・本部）。星は1〜5に丸める。
create or replace function save_interview_notes(p_app uuid, p_notes jsonb)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not is_recruiter() then raise exception '面接メモを書けるのは採用部か本部だけです'; end if;
  if not exists (select 1 from applications where id=p_app and tenant_id=current_tenant_id()) then raise exception '応募が見つかりません'; end if;
  update application_private set
    school           = nullif(btrim(coalesce(p_notes->>'school','')),''),
    school_year      = nullif(btrim(coalesce(p_notes->>'school_year','')),''),
    origin           = nullif(btrim(coalesce(p_notes->>'origin','')),''),
    residence        = nullif(btrim(coalesce(p_notes->>'residence','')),''),
    minutes_to_store = nullif(p_notes->>'minutes','')::int,
    past_jobs        = nullif(btrim(coalesce(p_notes->>'past_jobs','')),''),
    impression       = nullif(btrim(coalesce(p_notes->>'impression','')),''),
    stars            = case when nullif(p_notes->>'stars','') is null then null
                            else least(5, greatest(1, (p_notes->>'stars')::int)) end
  where application_id=p_app;
  if not found then raise exception 'この応募の情報は編集できません（保存期間切れの可能性）'; end if;
end $$;
revoke execute on function save_interview_notes(uuid,jsonb) from public, anon;
grant execute on function save_interview_notes(uuid,jsonb) to authenticated;

-- get_application を作り直し（面接メモも返す・開いたら記録は従来どおり）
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
  return jsonb_build_object('purged', false,
    'contact', v_priv.contact, 'age', v_priv.age, 'answers', v_priv.answers,
    'school', v_priv.school, 'school_year', v_priv.school_year, 'origin', v_priv.origin,
    'residence', v_priv.residence, 'minutes_to_store', v_priv.minutes_to_store,
    'past_jobs', v_priv.past_jobs, 'impression', v_priv.impression, 'stars', v_priv.stars);
end $$;
revoke execute on function get_application(uuid) from public, anon;
grant execute on function get_application(uuid) to authenticated;

-- -------------------------------------------------------------
-- 2. 名簿の学校・学年（採用で引き継ぐ・あとで更新可）
-- -------------------------------------------------------------
create table if not exists people_school (
  person_id   uuid primary key references people(id) on delete restrict,
  tenant_id   uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  school      text,
  school_year text,                                  -- 例「大学2年」「高校3年」「社会人」
  updated_by  uuid references people(id) on delete set null,
  updated_at  timestamptz not null default now()
);
comment on table people_school is '名簿の学校・学年（採用で引き継ぎ・店舗の学年内訳に使う。学年は進級で更新する）';
create index if not exists idx_pschool_tenant on people_school (tenant_id);

alter table people_school enable row level security;
drop policy if exists pschool_sel on people_school;
create policy pschool_sel on people_school for select to authenticated
  using (tenant_id=current_tenant_id() and (can_see_person(person_id) or is_recruiter()));

-- 学校・学年を更新（本部・採用部・その人の店の管理者）
create or replace function set_person_school(p_person uuid, p_school text, p_year text)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not (is_mas() or is_recruiter() or exists (
            select 1 from assignments a where a.person_id=p_person and a.store_id is not null
              and manages_store(a.store_id) and a.start_on<=current_date and (a.end_on is null or a.end_on>=current_date)))
  then raise exception '学年を更新できるのは本部・採用部・その店の管理者です'; end if;
  insert into people_school (person_id, tenant_id, school, school_year, updated_by)
    values (p_person, current_tenant_id(), nullif(btrim(coalesce(p_school,'')),''), nullif(btrim(coalesce(p_year,'')),''), current_person_id())
  on conflict (person_id) do update set
    school=excluded.school, school_year=excluded.school_year, updated_by=excluded.updated_by, updated_at=now();
end $$;
revoke execute on function set_person_school(uuid,text,text) from public, anon;
grant execute on function set_person_school(uuid,text,text) to authenticated;

-- -------------------------------------------------------------
-- 3. 採用で 学校・学年 を名簿へ引き継ぐ（hire_applicant を作り直し）
-- -------------------------------------------------------------
create or replace function hire_applicant(p_app uuid)
returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_app applications%rowtype; v_person uuid; v_name text;
  v_prefix text; v_width int; v_seq bigint; v_code text;
begin
  if not is_recruiter() then raise exception '採用を押せるのは採用部か本部だけです'; end if;
  select * into v_app from applications where id=p_app and tenant_id=current_tenant_id();
  if v_app.id is null then raise exception '応募が見つかりません'; end if;
  if v_app.hired_person_id is not null then return v_app.hired_person_id; end if;

  v_name := coalesce(nullif(btrim(coalesce(v_app.applicant_name,'')),''), 'アルバイト');

  insert into people (tenant_id, employee_code, display_name, employment_status, joined_on)
    values (current_tenant_id(), 'TMP-'||substr(gen_random_uuid()::text,1,8), v_name, 'active', dr_jst_today())
    returning id into v_person;
  insert into employment_history (tenant_id, person_id, kind, start_on)
    values (current_tenant_id(), v_person, 'part_time', dr_jst_today());
  if v_app.store_id is not null then
    insert into assignments (tenant_id, person_id, store_id, assignment_type, start_on)
      values (current_tenant_id(), v_person, v_app.store_id, 'primary', dr_jst_today());
  end if;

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

  -- 面接メモの 学校・学年 を名簿へ引き継ぐ
  insert into people_school (person_id, tenant_id, school, school_year, updated_by)
    select v_person, current_tenant_id(), ap.school, ap.school_year, current_person_id()
    from application_private ap
    where ap.application_id=p_app and (ap.school is not null or ap.school_year is not null)
  on conflict (person_id) do update set school=excluded.school, school_year=excluded.school_year, updated_at=now();

  update applications set status='hired', decided_by=current_person_id(), decided_at=now(), hired_person_id=v_person, updated_at=now()
    where id=p_app;
  return v_person;
end $$;
revoke execute on function hire_applicant(uuid) from public, anon;
grant execute on function hire_applicant(uuid) to authenticated;

-- -------------------------------------------------------------
-- 4. 店舗の学年の内訳（在籍の人を学年ごとに数える）
-- -------------------------------------------------------------
create or replace function store_school_breakdown(p_store uuid)
returns table(school_year text, cnt int)
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(nullif(btrim(coalesce(ps.school_year,'')),''), '未登録') as school_year, count(*)::int
  from assignments a
  join people pe on pe.id=a.person_id and pe.employment_status<>'resigned'
  left join people_school ps on ps.person_id=a.person_id
  where a.store_id=p_store and a.start_on<=current_date and (a.end_on is null or a.end_on>=current_date)
    and (is_mas() or manages_store(p_store) or is_recruiter())
  group by 1
  order by 1;
$$;
grant execute on function store_school_breakdown(uuid) to authenticated;
