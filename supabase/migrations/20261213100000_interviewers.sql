-- DO'reS 採用：面接官をプルダウンで選ぶ。代表決定 2026-12-13。
--   面接官マスター（本部/採用部が登録・並べ替え・休止）。合否に必須。分析は選んだ面接官で。
--   実名はコード/マイグレに書かない（代表が画面から入れる）。社員名簿とのつなぎは任意(person_id)。

-- 面接官マスター
create table if not exists interviewers (
  id           uuid primary key default gen_random_uuid(),
  tenant_id    uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  display_name text not null,
  sort_order   int not null default 0,
  active       boolean not null default true,   -- 休止=false
  person_id    uuid references people(id) on delete set null,  -- 社員名簿とのつなぎ（任意）
  created_by   uuid references people(id) on delete set null,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
create index if not exists idx_interviewers_tenant on interviewers (tenant_id, sort_order);

-- 応募に「選んだ面接官」
alter table applications add column if not exists interviewer_id uuid references interviewers(id) on delete set null;

-- 誰がいつ面接官を直したか
create table if not exists interviewer_change_log (
  id             uuid primary key default gen_random_uuid(),
  tenant_id      uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  application_id uuid not null references applications(id) on delete cascade,
  interviewer_id uuid references interviewers(id) on delete set null,
  changed_by     uuid references people(id) on delete set null,
  changed_at     timestamptz not null default now()
);
create index if not exists idx_ivchg on interviewer_change_log (tenant_id, application_id, changed_at desc);

alter table interviewers          enable row level security;
alter table interviewer_change_log enable row level security;
drop policy if exists iv_sel on interviewers;
create policy iv_sel on interviewers for select to authenticated using (tenant_id=current_tenant_id() and is_recruiter());
drop policy if exists ivchg_sel on interviewer_change_log;
create policy ivchg_sel on interviewer_change_log for select to authenticated using (tenant_id=current_tenant_id() and is_recruiter());

-- 一覧（既定は休止を除く）。採用部・本部。
create or replace function list_interviewers(p_include_inactive boolean default false)
returns table(id uuid, display_name text, sort_order int, active boolean, person_id uuid)
language sql stable security definer set search_path = public, pg_temp as $$
  select i.id, i.display_name, i.sort_order, i.active, i.person_id
  from interviewers i
  where i.tenant_id=current_acting_tenant_id() and is_recruiter()
    and (p_include_inactive or i.active)
  order by i.sort_order, i.display_name;
$$;
grant execute on function list_interviewers(boolean) to authenticated;

-- 追加・編集（名前/並び/休止/社員つなぎ）。採用部・本部。
create or replace function save_interviewer(p_id uuid, p_name text, p_active boolean, p_sort int, p_person uuid default null)
returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare v_id uuid;
begin
  if not is_recruiter() then raise exception '面接官を設定できるのは採用部か本部だけです'; end if;
  if nullif(btrim(coalesce(p_name,'')),'') is null then raise exception '名前を入れてください'; end if;
  if p_id is null then
    insert into interviewers (tenant_id, display_name, sort_order, active, person_id, created_by)
      values (current_acting_tenant_id(), btrim(p_name), coalesce(p_sort,0), coalesce(p_active,true), p_person, current_person_id())
      returning id into v_id;
  else
    update interviewers set display_name=btrim(p_name), sort_order=coalesce(p_sort,sort_order),
      active=coalesce(p_active,active), person_id=p_person, updated_at=now()
      where id=p_id and tenant_id=current_acting_tenant_id() returning id into v_id;
    if v_id is null then raise exception '面接官が見つかりません'; end if;
  end if;
  return v_id;
end $$;
revoke execute on function save_interviewer(uuid,text,boolean,int,uuid) from public, anon;
grant  execute on function save_interviewer(uuid,text,boolean,int,uuid) to authenticated;

-- 応募の面接官を直す（記録に残す）。採用部・本部。
create or replace function set_application_interviewer(p_app uuid, p_interviewer uuid)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not is_recruiter() then raise exception '面接官を直せるのは採用部か本部だけです'; end if;
  if p_interviewer is not null and not exists (select 1 from interviewers i where i.id=p_interviewer and i.tenant_id=current_tenant_id()) then
    raise exception '面接官が正しくありません';
  end if;
  update applications set interviewer_id=p_interviewer, updated_at=now()
    where id=p_app and tenant_id=current_tenant_id();
  if not found then raise exception '応募が見つかりません'; end if;
  insert into interviewer_change_log (tenant_id, application_id, interviewer_id, changed_by)
    values (current_tenant_id(), p_app, p_interviewer, current_person_id());
end $$;
revoke execute on function set_application_interviewer(uuid,uuid) from public, anon;
grant  execute on function set_application_interviewer(uuid,uuid) to authenticated;

-- 合否（面接官 必須）。既存の hire/reject を使い、面接官を保存＋記録。
create or replace function decide_application(p_app uuid, p_outcome text, p_interviewer uuid)
returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare v_person uuid;
begin
  if not is_recruiter() then raise exception '合否を押せるのは採用部か本部だけです'; end if;
  if p_interviewer is null then raise exception '面接官を選んでください'; end if;
  if not exists (select 1 from interviewers i where i.id=p_interviewer and i.tenant_id=current_tenant_id() and i.active) then
    raise exception '面接官が正しくありません（休止/不明）'; end if;
  if p_outcome='hired' then v_person := hire_applicant(p_app);
  elsif p_outcome='rejected' then perform reject_application(p_app);
  else raise exception '合否が不正です'; end if;
  update applications set interviewer_id=p_interviewer, updated_at=now() where id=p_app and tenant_id=current_tenant_id();
  insert into interviewer_change_log (tenant_id, application_id, interviewer_id, changed_by)
    values (current_tenant_id(), p_app, p_interviewer, current_person_id());
  return v_person;
end $$;
revoke execute on function decide_application(uuid,text,uuid) from public, anon;
grant  execute on function decide_application(uuid,text,uuid) to authenticated;

-- 分析v2：選んだ面接官で集計。面接官未設定の応募は「面接官未設定」でまとめる。
create or replace function recruiter_rates(p_from date, p_to date)
returns table(interviewer_id uuid, interviewer_name text, decided int, hired int, rejected int)
language sql stable security definer set search_path = public, pg_temp as $$
  select a.interviewer_id, coalesce(iv.display_name, '面接官未設定'),
         count(*)::int,
         count(*) filter (where a.status='hired')::int,
         count(*) filter (where a.status='rejected')::int
  from applications a
  left join interviewers iv on iv.id = a.interviewer_id
  where a.tenant_id=current_tenant_id() and is_recruiter()
    and a.decided_at is not null and a.decided_at::date between p_from and p_to
  group by a.interviewer_id, coalesce(iv.display_name, '面接官未設定');
$$;
grant execute on function recruiter_rates(date,date) to authenticated;

create or replace function recruiter_retention()
returns table(interviewer_id uuid, interviewer_name text, hired int,
              elig1 int, stay1 int, elig3 int, stay3 int, elig6 int, stay6 int)
language sql stable security definer set search_path = public, pg_temp as $$
  with h as (
    select a.interviewer_id as iv, pe.joined_on, pe.left_on
    from applications a
    join people pe on pe.id=a.hired_person_id
    where a.tenant_id=current_tenant_id() and is_recruiter() and a.status='hired' and pe.joined_on is not null
  )
  select h.iv, coalesce((select display_name from interviewers where id=h.iv), '面接官未設定'),
    count(*)::int,
    count(*) filter (where joined_on + interval '1 month' <= current_date)::int,
    count(*) filter (where joined_on + interval '1 month' <= current_date and (left_on is null or left_on > joined_on + interval '1 month'))::int,
    count(*) filter (where joined_on + interval '3 month' <= current_date)::int,
    count(*) filter (where joined_on + interval '3 month' <= current_date and (left_on is null or left_on > joined_on + interval '3 month'))::int,
    count(*) filter (where joined_on + interval '6 month' <= current_date)::int,
    count(*) filter (where joined_on + interval '6 month' <= current_date and (left_on is null or left_on > joined_on + interval '6 month'))::int
  from h group by h.iv;
$$;
grant execute on function recruiter_retention() to authenticated;
