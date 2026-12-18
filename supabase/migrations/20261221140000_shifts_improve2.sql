-- DO'reS シフトの改善②。区分DOS。代表 2026-12-18。
--  A提出の区切り / B提出の時間ルール / Cお願いで短い時間 / D代わり探し / E必要人数の上書き・F募集 / G公開前チェック。
--  生年月日・年齢は数字で出さない（18歳未満の印だけ）。アルバイトに時給・人件費・他人の出勤回数は出さない。

-- ========== A. 提出の区切り ==========
create table if not exists shift_submissions (
  period_id uuid not null references shift_periods(id) on delete cascade,
  person_id uuid not null references people(id) on delete cascade,
  store_id uuid not null references stores(id) on delete cascade,
  tenant_id uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  status text not null default 'draft' check (status in ('draft','submitted','none')),
  submitted_at timestamptz, note text, updated_at timestamptz not null default now(),
  primary key (period_id, person_id)
);
alter table shift_submissions enable row level security;
drop policy if exists ssub_sel on shift_submissions;
create policy ssub_sel on shift_submissions for select to authenticated using (tenant_id=current_tenant_id() and (person_id=current_person_id() or can_manage_store_staff(store_id)));

-- 希望を変えたら「途中(draft)」に戻す（内部util）
create or replace function shift_mark_draft(p_store uuid, p_date date, p_person uuid)
returns void language plpgsql security definer set search_path=public,pg_temp as $$
declare v_pid uuid := shift_period_ensure(p_store, p_date);
begin
  insert into shift_submissions (period_id, person_id, store_id, tenant_id, status)
    values (v_pid, p_person, p_store, current_tenant_id(), 'draft')
  on conflict (period_id, person_id) do update set status='draft', submitted_at=null, updated_at=now();
end $$;

-- 提出する（本人）。締切までは直せる＝直すと draft に戻るので再提出が要る。
create or replace function shift_submit(p_store uuid, p_date date)
returns void language plpgsql security definer set search_path=public,pg_temp as $$
declare v_pid uuid := shift_period_ensure(p_store, p_date); v_dl date;
begin
  if not shift_is_member(p_store) then raise exception 'この店に所属していません'; end if;
  select submit_deadline into v_dl from shift_periods where id=v_pid;
  if v_dl is not null and (now() at time zone 'Asia/Tokyo')::date > v_dl then raise exception '締切を過ぎています'; end if;
  insert into shift_submissions (period_id, person_id, store_id, tenant_id, status, submitted_at)
    values (v_pid, current_person_id(), p_store, current_tenant_id(), 'submitted', now())
  on conflict (period_id, person_id) do update set status='submitted', submitted_at=now(), updated_at=now();
end $$;
revoke execute on function shift_submit(uuid,date) from public, anon; grant execute on function shift_submit(uuid,date) to authenticated;

-- 今回は入れる日なし（本人）：希望を消して none
create or replace function shift_submit_none(p_store uuid, p_date date)
returns void language plpgsql security definer set search_path=public,pg_temp as $$
declare v_pid uuid := shift_period_ensure(p_store, p_date); v_dl date;
begin
  if not shift_is_member(p_store) then raise exception 'この店に所属していません'; end if;
  select submit_deadline into v_dl from shift_periods where id=v_pid;
  if v_dl is not null and (now() at time zone 'Asia/Tokyo')::date > v_dl then raise exception '締切を過ぎています'; end if;
  delete from shift_requests where person_id=current_person_id() and period_id=v_pid;
  delete from shift_day_off where person_id=current_person_id() and period_id=v_pid;
  insert into shift_submissions (period_id, person_id, store_id, tenant_id, status, submitted_at)
    values (v_pid, current_person_id(), p_store, current_tenant_id(), 'none', now())
  on conflict (period_id, person_id) do update set status='none', submitted_at=now(), updated_at=now();
end $$;
revoke execute on function shift_submit_none(uuid,date) from public, anon; grant execute on function shift_submit_none(uuid,date) to authenticated;

-- 店長の②まとめ：提出済み/途中/まだ/入れる日なし の人数と一覧
create or replace function shift_submission_status(p_store uuid, p_period uuid)
returns table(person_id uuid, name text, is_employee boolean, status text) language plpgsql stable security definer set search_path=public,pg_temp as $$
begin
  if not can_manage_store_staff(p_store) then raise exception '権限がありません'; end if;
  return query
    select a.person_id, pe.display_name,
      exists(select 1 from role_grants g where g.person_id=a.person_id and g.end_on is null and g.role in ('MEM','LEA','AREA','MGR','MAS')) as is_employee,
      coalesce(ss.status,'todo') as status
    from assignments a join people pe on pe.id=a.person_id
    left join shift_submissions ss on ss.period_id=p_period and ss.person_id=a.person_id
    where a.store_id=p_store and a.end_on is null and pe.employment_status='active'
    order by pe.display_name;
end $$;
revoke execute on function shift_submission_status(uuid,uuid) from public, anon; grant execute on function shift_submission_status(uuid,uuid) to authenticated;

-- ========== B. アルバイトの提出の時間ルール ==========
alter table shift_store_setting add column if not exists part_rule_on boolean not null default false;
alter table shift_store_setting add column if not exists part_starts int[] not null default '{600,630}'; -- 10:00,10:30
alter table shift_store_setting add column if not exists part_end int not null default 1380;            -- 23:00
create or replace function set_shift_part_rule(p_store uuid, p_on boolean, p_starts int[], p_end int)
returns void language plpgsql security definer set search_path=public,pg_temp as $$
begin
  if not can_manage_store_staff(p_store) then raise exception 'シフトの設定は店長以上・SV・本部だけです'; end if;
  insert into shift_store_setting (store_id, tenant_id, part_rule_on, part_starts, part_end)
    values (p_store, current_tenant_id(), coalesce(p_on,false), coalesce(p_starts,'{600,630}'), coalesce(p_end,1380))
  on conflict (store_id) do update set part_rule_on=coalesce(p_on,false), part_starts=coalesce(p_starts,'{600,630}'), part_end=coalesce(p_end,1380), updated_at=now();
end $$;
revoke execute on function set_shift_part_rule(uuid,boolean,int[],int) from public, anon; grant execute on function set_shift_part_rule(uuid,boolean,int[],int) to authenticated;

-- ========== C. お店のお願いで短い時間（確定シフトに印） ==========
alter table shifts add column if not exists by_request boolean not null default false;
alter table shifts add column if not exists request_note text;

-- ========== E. 日ごとの必要人数の上書き ==========
create table if not exists shift_need_override (
  store_id uuid not null references stores(id) on delete cascade,
  tenant_id uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  business_date date not null, slot text not null check (slot in ('lunch','dinner')),
  need_count int not null default 0, reason text,
  primary key (store_id, business_date, slot)
);
alter table shift_need_override enable row level security;
drop policy if exists sno_sel on shift_need_override;
create policy sno_sel on shift_need_override for select to authenticated using (tenant_id=current_tenant_id() and (shift_is_member(store_id) or can_see_sales(store_id)));
create or replace function set_shift_need_override(p_store uuid, p_date date, p_slot text, p_count int, p_reason text)
returns void language plpgsql security definer set search_path=public,pg_temp as $$
begin
  if not can_manage_store_staff(p_store) then raise exception '必要人数の上書きは店長以上・SV・本部だけです'; end if;
  if p_count is null or p_count < 0 then
    delete from shift_need_override where store_id=p_store and business_date=p_date and slot=p_slot; return;
  end if;
  insert into shift_need_override (store_id, tenant_id, business_date, slot, need_count, reason)
    values (p_store, current_tenant_id(), p_date, p_slot, p_count, nullif(btrim(coalesce(p_reason,'')),''))
  on conflict (store_id, business_date, slot) do update set need_count=excluded.need_count, reason=excluded.reason;
end $$;
revoke execute on function set_shift_need_override(uuid,date,text,int,text) from public, anon; grant execute on function set_shift_need_override(uuid,date,text,int,text) to authenticated;

-- 必要人数（上書き優先）を返す util
create or replace function shift_need_for(p_store uuid, p_date date, p_slot text) returns int language sql stable security definer set search_path=public,pg_temp as $$
  select coalesce(
    (select need_count from shift_need_override o where o.store_id=p_store and o.business_date=p_date and o.slot=p_slot),
    (select need_count from shift_need n where n.store_id=p_store and n.slot=p_slot
      and n.dow_kind = case when extract(dow from p_date)::int in (0,6) or exists(select 1 from holidays h where h.holiday_date=p_date) then 'holiday' else 'weekday' end),
    0);
$$;
grant execute on function shift_need_for(uuid,date,text) to authenticated;

-- 日ごとの件数：必要人数は上書き優先に
create or replace function shift_day_counts(p_store uuid, p_start date, p_end date)
returns table(business_date date, lunch int, dinner int, need_lunch int, need_dinner int)
language plpgsql stable security definer set search_path=public,pg_temp as $$
declare s shift_store_setting%rowtype;
begin
  if not (shift_is_member(p_store) or can_see_sales(p_store)) then raise exception '権限がありません'; end if;
  select * into s from shift_store_setting where store_id=p_store;
  if not found then s.lunch_start:=660; s.lunch_end:=840; s.dinner_start:=1080; s.dinner_end:=1380; end if;
  return query
  with days as (select d::date bd from generate_series(p_start, p_end, interval '1 day') d),
  req as (
    select sr.business_date bd,
      count(*) filter (where sr.start_min < s.lunch_end and sr.end_min > s.lunch_start) lc,
      count(*) filter (where sr.start_min < s.dinner_end and sr.end_min > s.dinner_start) dc
    from shift_requests sr where sr.store_id=p_store and sr.business_date between p_start and p_end group by sr.business_date
  )
  select days.bd, coalesce(req.lc,0)::int, coalesce(req.dc,0)::int,
    shift_need_for(p_store, days.bd, 'lunch'), shift_need_for(p_store, days.bd, 'dinner')
  from days left join req on req.bd=days.bd order by days.bd;
end $$;
revoke execute on function shift_day_counts(uuid,date,date) from public, anon; grant execute on function shift_day_counts(uuid,date,date) to authenticated;

-- ========== F. この時間だけでも募集 ==========
create table if not exists shift_wants (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references stores(id) on delete cascade,
  tenant_id uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  business_date date not null, start_min int not null, end_min int not null, count int not null default 1,
  message text, status text not null default 'open' check (status in ('open','filled','closed')),
  created_by uuid references people(id) on delete set null, created_at timestamptz not null default now()
);
create index if not exists sw_store_date on shift_wants (store_id, business_date);
alter table shift_wants enable row level security;
drop policy if exists sw_sel on shift_wants;
create policy sw_sel on shift_wants for select to authenticated using (tenant_id=current_tenant_id() and (shift_is_member(store_id) or can_manage_store_staff(store_id)));
create table if not exists shift_want_applicants (
  want_id uuid not null references shift_wants(id) on delete cascade,
  person_id uuid not null references people(id) on delete cascade,
  tenant_id uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  applied_at timestamptz not null default now(), primary key (want_id, person_id)
);
alter table shift_want_applicants enable row level security;
drop policy if exists swa_sel on shift_want_applicants;
create policy swa_sel on shift_want_applicants for select to authenticated using (
  tenant_id=current_tenant_id() and (person_id=current_person_id() or exists(select 1 from shift_wants w where w.id=want_id and can_manage_store_staff(w.store_id))));

create or replace function shift_want_create(p_store uuid, p_date date, p_start int, p_end int, p_count int, p_message text)
returns uuid language plpgsql security definer set search_path=public,pg_temp as $$
declare v_id uuid;
begin
  if not can_manage_store_staff(p_store) then raise exception '募集は店長以上・SV・本部だけです'; end if;
  insert into shift_wants (store_id, tenant_id, business_date, start_min, end_min, count, message, created_by)
    values (p_store, current_tenant_id(), p_date, p_start, p_end, greatest(1,coalesce(p_count,1)), nullif(btrim(coalesce(p_message,'')),''), current_person_id())
  returning id into v_id; return v_id;
end $$;
revoke execute on function shift_want_create(uuid,date,int,int,int,text) from public, anon; grant execute on function shift_want_create(uuid,date,int,int,int,text) to authenticated;

-- 本人が応募：募集の時間で希望を入れる（時間ルールの例外）＋応募を記録
create or replace function shift_want_apply(p_want uuid)
returns void language plpgsql security definer set search_path=public,pg_temp as $$
declare w shift_wants%rowtype; v_pid uuid;
begin
  select * into w from shift_wants where id=p_want and tenant_id=current_tenant_id();
  if w.id is null then raise exception '募集が見つかりません'; end if;
  if w.status<>'open' then raise exception 'この募集は終わりました'; end if;
  if not shift_is_member(w.store_id) then raise exception 'この店に所属していません'; end if;
  v_pid := shift_period_ensure(w.store_id, w.business_date);
  insert into shift_want_applicants (want_id, person_id, tenant_id) values (p_want, current_person_id(), current_tenant_id())
    on conflict do nothing;
  insert into shift_requests (tenant_id, period_id, store_id, person_id, business_date, start_min, end_min, memo)
    values (current_tenant_id(), v_pid, w.store_id, current_person_id(), w.business_date, w.start_min, w.end_min, '募集に応募')
  on conflict (person_id, business_date) do update set start_min=excluded.start_min, end_min=excluded.end_min, memo='募集に応募', submitted_at=now();
end $$;
revoke execute on function shift_want_apply(uuid) from public, anon; grant execute on function shift_want_apply(uuid) to authenticated;

create or replace function shift_want_close(p_want uuid, p_status text)
returns void language plpgsql security definer set search_path=public,pg_temp as $$
declare w shift_wants%rowtype;
begin
  select * into w from shift_wants where id=p_want;
  if w.id is null or not can_manage_store_staff(w.store_id) then raise exception '権限がありません'; end if;
  update shift_wants set status = case when p_status in ('filled','closed','open') then p_status else 'closed' end where id=p_want;
end $$;
revoke execute on function shift_want_close(uuid,text) from public, anon; grant execute on function shift_want_close(uuid,text) to authenticated;

-- ========== D. 代わり探し・お願いの group と closed ==========
alter table shift_asks drop constraint if exists shift_asks_status_check;
alter table shift_asks add constraint shift_asks_status_check check (status in ('sent','yes','no','closed'));
alter table shift_asks add column if not exists group_id uuid;

-- 代わり候補：希望者（未配置）→ヘルプ可能→その他 の順。出勤回数・その週の時間・18歳未満の印つき。
create or replace function shift_cover_candidates(p_store uuid, p_date date, p_start int, p_end int)
returns table(person_id uuid, name text, rank int, month_count int, week_hours numeric, under18 boolean)
language plpgsql stable security definer set search_path=public,pg_temp as $$
#variable_conflict use_column
declare v_ms date := date_trunc('month',p_date)::date; v_me date := (date_trunc('month',p_date)+interval '1 month')::date - 1;
  v_ws date := p_date - ((extract(dow from p_date)::int + 6) % 7); -- 月曜
begin
  if not can_manage_store_staff(p_store) then raise exception '権限がありません'; end if;
  return query
  with cand as (
    -- 1) その日に希望を出していて、まだ入っていない人
    select sr.person_id, 1 as rk from shift_requests sr
      where sr.store_id=p_store and sr.business_date=p_date
        and sr.start_min < p_end and sr.end_min > p_start
        and not exists (select 1 from shifts sh where sh.store_id=p_store and sh.business_date=p_date and sh.person_id=sr.person_id)
    union
    -- 2) ほかの店でヘルプ可能にしてこの店を選んでいる人
    select sr.person_id, 2 from shift_requests sr
      where sr.business_date=p_date and sr.help_ok and p_store = any(sr.help_stores) and sr.store_id<>p_store
    union
    -- 3) その他この店のアルバイト（その日の希望なし）
    select a.person_id, 3 from assignments a
      where a.store_id=p_store and a.end_on is null
        and exists (select 1 from role_grants g where g.person_id=a.person_id and g.end_on is null and g.role='PART')
        and not exists (select 1 from shift_requests sr where sr.store_id=p_store and sr.business_date=p_date and sr.person_id=a.person_id)
        and not exists (select 1 from shifts sh where sh.store_id=p_store and sh.business_date=p_date and sh.person_id=a.person_id)
  ), best as (select person_id, min(rk) rk from cand group by person_id)
  select b.person_id, pe.display_name, b.rk,
    (select count(*) from shifts s2 where s2.person_id=b.person_id and s2.business_date between v_ms and v_me and s2.work='store')::int,
    coalesce((select sum((seg->>'end')::int - (seg->>'start')::int) from shifts s3, jsonb_array_elements(s3.segments) seg
       where s3.person_id=b.person_id and s3.business_date between v_ws and v_ws+6),0)/60.0,
    exists(select 1 from people_private pp where pp.person_id=b.person_id and pp.birth_date is not null and pp.birth_date > (p_date - interval '18 years'))
  from best b join people pe on pe.id=b.person_id
  order by b.rk, pe.display_name;
end $$;
revoke execute on function shift_cover_candidates(uuid,date,int,int) from public, anon; grant execute on function shift_cover_candidates(uuid,date,int,int) to authenticated;

-- 出勤のお願いを送る（group をつけて、まとめて送れる）。返り値は group_id。
drop function if exists shift_ask_send(uuid,date,int,int,text,uuid[]);
create or replace function shift_ask_send(p_store uuid, p_date date, p_start int, p_end int, p_message text, p_persons uuid[])
returns uuid language plpgsql security definer set search_path=public,pg_temp as $$
declare v_g uuid := gen_random_uuid(); v_p uuid;
begin
  if not can_manage_store_staff(p_store) then raise exception '出勤のお願いは店長以上・SV・本部だけです'; end if;
  foreach v_p in array coalesce(p_persons,'{}') loop
    insert into shift_asks (tenant_id, store_id, business_date, start_min, end_min, message, person_id, created_by, group_id)
      values (current_tenant_id(), p_store, p_date, p_start, p_end, nullif(btrim(coalesce(p_message,'')),''), v_p, current_person_id(), v_g);
  end loop;
  return v_g;
end $$;
revoke execute on function shift_ask_send(uuid,date,int,int,text,uuid[]) from public, anon; grant execute on function shift_ask_send(uuid,date,int,int,text,uuid[]) to authenticated;

-- 1人決まったら、同じお願いのほかの人を「もう決まりました(closed)」に
create or replace function shift_ask_close_siblings(p_id uuid)
returns void language plpgsql security definer set search_path=public,pg_temp as $$
declare v_g uuid; v_store uuid;
begin
  select group_id, store_id into v_g, v_store from shift_asks where id=p_id;
  if v_store is null or not can_manage_store_staff(v_store) then raise exception '権限がありません'; end if;
  if v_g is null then return; end if;
  update shift_asks set status='closed' where group_id=v_g and id<>p_id and status='sent';
end $$;
revoke execute on function shift_ask_close_siblings(uuid) from public, anon; grant execute on function shift_ask_close_siblings(uuid) to authenticated;

-- ========== C(続き). shift_save_day に by_request/request_note を持たせる ==========
create or replace function shift_save_day(p_store uuid, p_date date, p_rows jsonb)
returns void language plpgsql security definer set search_path=public,pg_temp as $$
declare v_pid uuid := shift_period_ensure(p_store, p_date); r jsonb; v_status text; v_old uuid[]; v_p uuid;
begin
  if not can_manage_store_staff(p_store) then raise exception 'シフトを組めるのは店長以上・SV・本部だけです'; end if;
  select status into v_status from shift_periods where id=v_pid;
  select array_agg(distinct person_id) into v_old from shifts where store_id=p_store and business_date=p_date and person_id is not null;
  delete from shifts where store_id=p_store and business_date=p_date;
  for r in select value from jsonb_array_elements(coalesce(p_rows,'[]'::jsonb)) loop
    if jsonb_array_length(coalesce(r->'segments','[]'::jsonb)) = 0 then continue; end if;
    insert into shifts (tenant_id, store_id, business_date, person_id, name, segments, work, kind, period_id, by_request, request_note)
      values (current_tenant_id(), p_store, p_date, nullif(r->>'person_id','')::uuid, coalesce(r->>'name','（名前なし）'),
              r->'segments', coalesce(r->>'work','store'), coalesce(r->>'kind','part'), v_pid,
              coalesce((r->>'by_request')::boolean,false), nullif(r->>'request_note',''));
  end loop;
  perform shift_sync_labor(p_store, p_date);
  if v_status in ('published','locked') then
    for v_p in select distinct pid from (select unnest(coalesce(v_old,'{}'::uuid[])) pid union select person_id from shifts where store_id=p_store and business_date=p_date and person_id is not null) u(pid) where pid is not null loop
      insert into shift_change_log (store_id, business_date, actor, action, person_id) values (p_store, p_date, current_person_id(), 'edit', v_p);
    end loop;
  end if;
end $$;
revoke execute on function shift_save_day(uuid,date,jsonb) from public, anon; grant execute on function shift_save_day(uuid,date,jsonb) to authenticated;

-- ========== A(続き). 希望を変えたら draft に戻す（upsert/delete/day_off を作り直し） ==========
create or replace function shift_request_upsert(p_store uuid, p_date date, p_person uuid, p_start int, p_end int, p_memo text, p_help_ok boolean, p_help_stores uuid[])
returns uuid language plpgsql security definer set search_path=public,pg_temp as $$
declare v_pid uuid := shift_period_ensure(p_store, p_date); v_dl date; v_id uuid; v_self boolean; s shift_store_setting%rowtype; v_part boolean;
begin
  v_self := (p_person = current_person_id());
  if v_self then
    if not shift_is_member(p_store) then raise exception 'この店に所属していません'; end if;
    select submit_deadline into v_dl from shift_periods where id=v_pid;
    if v_dl is not null and (now() at time zone 'Asia/Tokyo')::date > v_dl then raise exception '締切を過ぎています。店長にご相談ください'; end if;
    -- B: アルバイトの提出の時間ルール（本人が出すときだけ）
    select * into s from shift_store_setting where store_id=p_store;
    v_part := exists(select 1 from role_grants g where g.person_id=p_person and g.end_on is null and g.role='PART');
    if found and s.part_rule_on and v_part then
      if not (p_start = any(s.part_starts) and p_end = s.part_end) then
        raise exception 'このお店は決まった時間で出します（終わりは %:%）', (s.part_end/60), lpad((s.part_end%60)::text,2,'0');
      end if;
    end if;
  else
    if not can_manage_store_staff(p_store) then raise exception '他の人の希望を直せるのは店長以上・SV・本部だけです'; end if;
  end if;
  if coalesce(p_end,0) <= coalesce(p_start,0) then raise exception '時間を入れてください'; end if;
  insert into shift_requests (tenant_id, period_id, store_id, person_id, business_date, start_min, end_min, memo, help_ok, help_stores)
    values (current_tenant_id(), v_pid, p_store, p_person, p_date, p_start, p_end, nullif(btrim(coalesce(p_memo,'')),''), coalesce(p_help_ok,false), coalesce(p_help_stores,'{}'))
  on conflict (person_id, business_date) do update set store_id=excluded.store_id, period_id=excluded.period_id, start_min=excluded.start_min, end_min=excluded.end_min,
    memo=excluded.memo, help_ok=excluded.help_ok, help_stores=excluded.help_stores, submitted_at=now()
  returning id into v_id;
  if v_self then perform shift_mark_draft(p_store, p_date, p_person); end if;
  return v_id;
end $$;
revoke execute on function shift_request_upsert(uuid,date,uuid,int,int,text,boolean,uuid[]) from public, anon; grant execute on function shift_request_upsert(uuid,date,uuid,int,int,text,boolean,uuid[]) to authenticated;

create or replace function shift_day_off_set(p_store uuid, p_date date)
returns void language plpgsql security definer set search_path=public,pg_temp as $$
declare v_pid uuid := shift_period_ensure(p_store, p_date); v_cur date; v_dl date;
begin
  if not shift_is_member(p_store) then raise exception 'この店に所属していません'; end if;
  select submit_deadline into v_dl from shift_periods where id=v_pid;
  if v_dl is not null and (now() at time zone 'Asia/Tokyo')::date > v_dl then raise exception '締切を過ぎています'; end if;
  select business_date into v_cur from shift_day_off where period_id=v_pid and person_id=current_person_id();
  if v_cur = p_date then delete from shift_day_off where period_id=v_pid and person_id=current_person_id();
  else
    insert into shift_day_off (tenant_id, period_id, store_id, person_id, business_date)
      values (current_tenant_id(), v_pid, p_store, current_person_id(), p_date)
    on conflict (period_id, person_id) do update set business_date=excluded.business_date, store_id=excluded.store_id;
  end if;
  perform shift_mark_draft(p_store, p_date, current_person_id());
end $$;
revoke execute on function shift_day_off_set(uuid,date) from public, anon; grant execute on function shift_day_off_set(uuid,date) to authenticated;

-- ========== A(続き). 締切リマインドは submitted/none の人には送らない ==========
-- notifications_due の shift_deadline の条件を「提出が未(submitted/none でない)」に。full 再定義。
create or replace function notifications_due(p_now timestamptz default now())
returns table(tenant_id uuid, person_id uuid, type text, ref text, title text, body text, url text)
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  v_jts timestamp := (p_now at time zone 'Asia/Tokyo'); v_d date := v_jts::date; v_h int := extract(hour from v_jts)::int; v_tom date := v_d + 1; v_yes date := v_d - 1;
begin
  if v_h < 7 then return; end if;
  return query
  with cand(tenant_id, person_id, type, ref, title, body, url) as (
    select p.tenant_id, p.id, 'daily_missing'::text, v_d::text, '日報の書き忘れ'::text, '今日の日報がまだです（締切 25時）'::text, '/'::text
    from people p
    join notification_settings s on s.tenant_id = p.tenant_id and s.type='daily_missing' and s.enabled and s.hour = v_h
    where p.employment_status='active'
      and exists (select 1 from role_grants g where g.person_id=p.id and g.end_on is null and g.start_on<=v_d and g.role in ('MEM','LEA','AREA','MGR','MAS'))
      and not exists (select 1 from daily_reports r where r.person_id=p.id and r.report_date=v_d)
      and not exists (select 1 from daily_report_days_off o where o.person_id=p.id and o.off_date=v_d)
    union all
    select t.tenant_id, t.assignee_person_id, 'task_due', t.id::text, 'タスクの期限', t.title || '（' || case when t.due_on=v_d then '今日が期限' else '期限切れ' end || '）', '/tasks'
    from tasks t join notification_settings s on s.tenant_id = t.tenant_id and s.type='task_due' and s.enabled and s.hour = v_h
    where t.kind='personal' and t.assignee_person_id is not null and t.status<>'done' and (t.due_on = v_d or t.due_on = v_yes)
    union all
    select m.tenant_id, m.person_id, 'overdue_summary', v_d::text, '期限切れのまとめ', '期限切れのタスクが ' || m.cnt || '件あります', '/tasks/overdue'
    from (
      select g.tenant_id, g.person_id, count(distinct t.id) as cnt from role_grants g
      join tasks t on t.tenant_id=g.tenant_id and t.status<>'done' and t.due_on < v_d and t.store_id is not null
      join stores st on st.id = t.store_id
      where g.end_on is null and g.start_on<=v_d
        and ( g.role='MAS' or (g.role='LEA' and g.scope='store' and g.scope_id=t.store_id)
           or (g.role in ('AREA','MGR') and g.scope='area' and g.scope_id=st.area_id)
           or (g.role in ('AREA','MGR') and g.scope='store' and g.scope_id=t.store_id) )
      group by g.tenant_id, g.person_id
    ) m join notification_settings s on s.tenant_id = m.tenant_id and s.type='overdue_summary' and s.enabled and s.hour = v_h
    where m.cnt > 0
    union all
    select n.tenant_id, r.pid, 'notice', n.id::text, 'お知らせ', n.title, '/notices'
    from notices n join notification_settings s on s.tenant_id = n.tenant_id and s.type='notice' and s.enabled
    cross join lateral (
      select distinct pid from (
        select p.id as pid from notice_targets nt join people p on p.tenant_id=n.tenant_id and p.employment_status='active' where nt.notice_id=n.id and nt.active and nt.target_type='all'
        union select nt.target_id from notice_targets nt where nt.notice_id=n.id and nt.active and nt.target_type='person'
        union select a.person_id from notice_targets nt join assignments a on a.store_id=nt.target_id and a.end_on is null where nt.notice_id=n.id and nt.active and nt.target_type='store'
        union select a.person_id from notice_targets nt join stores st on st.area_id=nt.target_id join assignments a on a.store_id=st.id and a.end_on is null where nt.notice_id=n.id and nt.active and nt.target_type='area'
        union select rh.person_id from notice_targets nt join rank_history rh on rh.rank_id=nt.target_id where nt.notice_id=n.id and nt.active and nt.target_type='rank' and rh.achieved_on=(select max(achieved_on) from rank_history r2 where r2.person_id=rh.person_id)
      ) u(pid)
    ) r
    where n.status='published' and n.published_at is not null and n.published_at >= p_now - interval '36 hours'
    union all
    select e.tenant_id, r.pid, 'schedule', e.id::text || ':' || v_tom::text, '予定', e.title || '（明日）', '/calendar'
    from calendar_events e join notification_settings s on s.tenant_id = e.tenant_id and s.type='schedule' and s.enabled and s.hour = v_h
    cross join lateral (
      select distinct pid from (
        select p.id from calendar_targets ct join people p on p.tenant_id=e.tenant_id and p.employment_status='active' where ct.event_id=e.id and ct.kind='all'
        union select ct.ref_id from calendar_targets ct where ct.event_id=e.id and ct.kind='person'
        union select a.person_id from calendar_targets ct join assignments a on a.store_id=ct.ref_id and a.end_on is null where ct.event_id=e.id and ct.kind='store'
        union select a.person_id from calendar_targets ct join stores st on st.area_id=ct.ref_id join assignments a on a.store_id=st.id and a.end_on is null where ct.event_id=e.id and ct.kind='area'
      ) u(pid)
    ) r(pid)
    where e.recur_freq='none' and e.status<>'cancelled' and (e.starts_at at time zone 'Asia/Tokyo')::date = v_tom
    union all
    select c.tenant_id, dr.person_id, 'report_comment', c.id::text, '日報へのコメント', '日報にコメントがつきました', '/report'
    from daily_report_comments c join daily_reports dr on dr.id = c.report_id
    join notification_settings s on s.tenant_id = c.tenant_id and s.type='report_comment' and s.enabled
    where c.author_person_id <> dr.person_id and c.created_at >= p_now - interval '36 hours'
    union all
    -- シフトの締切リマインド（店 use_shifts・2日前/前日・まだ提出していない人＝submitted/none でない）
    select sp.tenant_id, a.person_id, 'shift_deadline', sp.id::text || ':' || v_d::text,
      'シフトの提出', 'シフトの締切が近づいています（締切 ' || to_char(sp.submit_deadline,'MM/DD') || '）', '/shift'
    from shift_periods sp
    join shift_store_setting ss on ss.store_id = sp.store_id and ss.use_shifts
    join notification_settings s on s.tenant_id = sp.tenant_id and s.type='shift_deadline' and s.enabled and s.hour = v_h
    join assignments a on a.store_id = sp.store_id and a.end_on is null
    join people p on p.id = a.person_id and p.employment_status='active'
    where sp.status='collecting' and sp.submit_deadline in (v_d + 1, v_d + 2)
      and not exists (select 1 from shift_submissions su where su.period_id=sp.id and su.person_id=a.person_id and su.status in ('submitted','none'))
    union all
    select cl.tenant_id, cl.person_id, 'shift_changed', cl.id::text, 'シフトの変更', '公開中のシフトが変わりました（' || to_char(cl.business_date,'MM/DD') || '）', '/shift'
    from shift_change_log cl join shift_store_setting ss on ss.store_id = cl.store_id and ss.use_shifts
    join notification_settings s on s.tenant_id = cl.tenant_id and s.type='shift_changed' and s.enabled
    where cl.action='edit' and cl.person_id is not null and cl.at >= p_now - interval '36 hours'
    union all
    select ask.tenant_id, ask.person_id, 'shift_ask', ask.id::text, '店長から出勤のお願い',
      to_char(ask.business_date,'MM/DD') || coalesce('　' || to_char((ask.start_min||' minutes')::interval, 'HH24:MI') || '〜' || to_char((ask.end_min||' minutes')::interval,'HH24:MI'), ''), '/shift'
    from shift_asks ask join shift_store_setting ss on ss.store_id = ask.store_id and ss.use_shifts
    join notification_settings s on s.tenant_id = ask.tenant_id and s.type='shift_ask' and s.enabled
    where ask.status='sent' and ask.created_at >= p_now - interval '36 hours'
  )
  select c.tenant_id, c.person_id, c.type, c.ref, c.title, c.body, c.url
  from cand c
  where c.person_id is not null
    and not exists (select 1 from notification_log l where l.person_id=c.person_id and l.type=c.type and l.ref=c.ref)
    and (c.type in ('shift_deadline','shift_changed','shift_ask')
         or not exists (select 1 from role_grants g where g.person_id=c.person_id and g.end_on is null and g.start_on<=v_d and g.role='PART'))
    and not (c.type='daily_missing' and exists (select 1 from people pp where pp.id=c.person_id and pp.daily_report_exempt));
end $$;
revoke execute on function notifications_due(timestamptz) from public, anon, authenticated;
grant  execute on function notifications_due(timestamptz) to service_role;

-- ========== G. 公開前チェック・18歳未満の印 ==========
-- 店の18歳未満の人（印だけ・年齢は返さない）
create or replace function shift_minors(p_store uuid) returns table(person_id uuid) language plpgsql stable security definer set search_path=public,pg_temp as $$
begin
  if not can_manage_store_staff(p_store) then raise exception '権限がありません'; end if;
  return query
    select distinct a.person_id from assignments a join people_private pp on pp.person_id=a.person_id
    where a.store_id=p_store and a.end_on is null and pp.birth_date is not null and pp.birth_date > (current_date - interval '18 years');
end $$;
revoke execute on function shift_minors(uuid) from public, anon; grant execute on function shift_minors(uuid) to authenticated;

-- 公開前チェック（この半月）。kind: understaffed/dayoff_conflict/minor_night/overwork/no_birthday/by_request
create or replace function shift_publish_check(p_period uuid)
returns table(kind text, business_date date, detail text) language plpgsql stable security definer set search_path=public,pg_temp as $$
#variable_conflict use_column
declare v_store uuid; v_s date; v_e date;
begin
  select store_id, start_on, end_on into v_store, v_s, v_e from shift_periods where id=p_period;
  if v_store is null or not can_manage_store_staff(v_store) then raise exception '権限がありません'; end if;
  return query
  -- 1) 人数がたりない時間（組んだ人数＜必要人数・上書き込み）
  with d as (select gs::date bd from generate_series(v_s, v_e, interval '1 day') gs),
  st as (select * from shift_store_setting where store_id=v_store)
  select 'understaffed'::text, d.bd,
    (case when slot='lunch' then 'ランチ' else 'ディナー' end || ' 組み ' || cnt || '／必要 ' || needc)::text
  from d cross join lateral (values ('lunch'),('dinner')) sl(slot)
  cross join lateral (
    select (select count(distinct sh.person_id) from shifts sh, st where sh.store_id=v_store and sh.business_date=d.bd and sh.work='store'
              and ((sl.slot='lunch' and exists(select 1 from jsonb_array_elements(sh.segments) g where (g->>'start')::int<st.lunch_end and (g->>'end')::int>st.lunch_start))
                or (sl.slot='dinner' and exists(select 1 from jsonb_array_elements(sh.segments) g where (g->>'start')::int<st.dinner_end and (g->>'end')::int>st.dinner_start)))) cnt,
           shift_need_for(v_store, d.bd, sl.slot) needc
  ) x
  where needc > 0 and cnt < needc
  union all
  -- 2) 社員の休み希望の日にシフトがある
  select 'dayoff_conflict', o.business_date, (pe.display_name || ' は休み希望の日に入っています')::text
  from shift_day_off o join shifts sh on sh.store_id=v_store and sh.business_date=o.business_date and sh.person_id=o.person_id and sh.work='store'
  join people pe on pe.id=o.person_id
  where o.store_id=v_store and o.business_date between v_s and v_e
  union all
  -- 3) 18歳未満が22時以降（生年月日がある人だけ）
  select 'minor_night', sh.business_date, (pe.display_name || ' が22時以降に入っています（18歳未満）')::text
  from shifts sh join people_private pp on pp.person_id=sh.person_id join people pe on pe.id=sh.person_id
  where sh.store_id=v_store and sh.business_date between v_s and v_e and sh.work='store'
    and pp.birth_date is not null and pp.birth_date > (sh.business_date - interval '18 years')
    and exists(select 1 from jsonb_array_elements(sh.segments) g where (g->>'end')::int > 1320 or (g->>'start')::int < 300)
  union all
  -- 4) 働きすぎ：休憩なしで6時間超の日（週40h・6連勤は detail に大まかに）
  select 'overwork', sh.business_date, (pe.display_name || ' が1日6時間を大きくこえています')::text
  from shifts sh join people pe on pe.id=sh.person_id
  where sh.store_id=v_store and sh.business_date between v_s and v_e and sh.work='store'
    and (select sum((g->>'end')::int-(g->>'start')::int) from jsonb_array_elements(sh.segments) g) > 600
  union all
  -- 5) 生年月日が無い人（18歳未満の判定ができない）
  select 'no_birthday', null::date, (pe.display_name)::text
  from (select distinct person_id from shifts where store_id=v_store and business_date between v_s and v_e and person_id is not null) sp
  join people pe on pe.id=sp.person_id
  where not exists(select 1 from people_private pp where pp.person_id=sp.person_id and pp.birth_date is not null)
  union all
  -- (おまけ) お願いで短い時間
  select 'by_request', sh.business_date, (pe.display_name || ' はお願いで短い時間です')::text
  from shifts sh join people pe on pe.id=sh.person_id
  where sh.store_id=v_store and sh.business_date between v_s and v_e and sh.by_request;
end $$;
revoke execute on function shift_publish_check(uuid) from public, anon; grant execute on function shift_publish_check(uuid) to authenticated;
