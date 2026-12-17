-- DO'reS シフト v1（半月ごと）。区分DOS。代表 2026-12-21。
--  流れ：アルバイトが入れる日だけ希望→締切→店長がシミュレーター画面で組む→公開。社員は休み希望を半月1日。
--  締切既定：1〜15日分＝前月20日／16〜末日分＝当月5日。時間帯既定：ランチ11:00-14:00・ディナー18:00-23:00。店ごとに変更可。
--  shifts から labor_plan・store_labor_daily（予定）を自動生成。ヘルプは labor_help。人件費・時給はアルバイトに出さない。

-- 便利：今の人が店に所属しているか
create or replace function shift_is_member(p_store uuid) returns boolean language sql stable security definer set search_path=public,pg_temp as $$
  select exists (select 1 from assignments a where a.person_id=current_person_id() and a.store_id=p_store and a.end_on is null);
$$;
grant execute on function shift_is_member(uuid) to authenticated;

-- 0) 店のシフト設定（時間帯・締切日）
create table if not exists shift_store_setting (
  store_id uuid primary key references stores(id) on delete cascade,
  tenant_id uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  lunch_start int not null default 660, lunch_end int not null default 840,
  dinner_start int not null default 1080, dinner_end int not null default 1380,
  deadline_a_day int not null default 20, -- 1〜15日分の締切（前月の何日）
  deadline_b_day int not null default 5,  -- 16〜末日分の締切（当月の何日）
  use_shifts boolean not null default false, -- この店でシフト機能を使う（ON＝シミュレーターがシフト画面）
  updated_by uuid references people(id) on delete set null, updated_at timestamptz not null default now()
);
alter table shift_store_setting enable row level security;
drop policy if exists sss_sel on shift_store_setting;
create policy sss_sel on shift_store_setting for select to authenticated using (tenant_id=current_tenant_id() and (shift_is_member(store_id) or can_see_sales(store_id)));
create or replace function set_shift_store_setting(p_store uuid, p_ls int, p_le int, p_ds int, p_de int, p_da int, p_db int, p_use boolean)
returns void language plpgsql security definer set search_path=public,pg_temp as $$
begin
  if not can_manage_store_staff(p_store) then raise exception 'シフトの設定は店長以上・SV・本部だけです'; end if;
  insert into shift_store_setting (store_id, tenant_id, lunch_start, lunch_end, dinner_start, dinner_end, deadline_a_day, deadline_b_day, use_shifts, updated_by)
    values (p_store, current_tenant_id(), coalesce(p_ls,660), coalesce(p_le,840), coalesce(p_ds,1080), coalesce(p_de,1380), coalesce(p_da,20), coalesce(p_db,5), coalesce(p_use,false), current_person_id())
  on conflict (store_id) do update set lunch_start=excluded.lunch_start, lunch_end=excluded.lunch_end, dinner_start=excluded.dinner_start, dinner_end=excluded.dinner_end,
    deadline_a_day=excluded.deadline_a_day, deadline_b_day=excluded.deadline_b_day, use_shifts=excluded.use_shifts, updated_by=current_person_id(), updated_at=now();
end $$;
revoke execute on function set_shift_store_setting(uuid,int,int,int,int,int,int,boolean) from public, anon;
grant execute on function set_shift_store_setting(uuid,int,int,int,int,int,int,boolean) to authenticated;

-- 1) 必要人数（店×平日/土日祝×ランチ/ディナー）
create table if not exists shift_need (
  store_id uuid not null references stores(id) on delete cascade,
  tenant_id uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  dow_kind text not null check (dow_kind in ('weekday','holiday')),
  slot text not null check (slot in ('lunch','dinner')),
  need_count int not null default 0,
  primary key (store_id, dow_kind, slot)
);
alter table shift_need enable row level security;
drop policy if exists sn_sel on shift_need;
create policy sn_sel on shift_need for select to authenticated using (tenant_id=current_tenant_id() and (shift_is_member(store_id) or can_see_sales(store_id)));
create or replace function set_shift_need(p_store uuid, p_dow text, p_slot text, p_count int)
returns void language plpgsql security definer set search_path=public,pg_temp as $$
begin
  if not can_manage_store_staff(p_store) then raise exception '必要人数は店長以上・SV・本部だけです'; end if;
  insert into shift_need (store_id, tenant_id, dow_kind, slot, need_count) values (p_store, current_tenant_id(), p_dow, p_slot, greatest(0,coalesce(p_count,0)))
  on conflict (store_id, dow_kind, slot) do update set need_count=excluded.need_count;
end $$;
revoke execute on function set_shift_need(uuid,text,text,int) from public, anon;
grant execute on function set_shift_need(uuid,text,text,int) to authenticated;

-- 2) 半月の期間
create table if not exists shift_periods (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  store_id uuid not null references stores(id) on delete cascade,
  start_on date not null, end_on date not null, submit_deadline date,
  status text not null default 'collecting' check (status in ('collecting','building','published','locked')),
  created_by uuid references people(id) on delete set null, created_at timestamptz not null default now(),
  unique (store_id, start_on)
);
alter table shift_periods enable row level security;
drop policy if exists sp_sel on shift_periods;
create policy sp_sel on shift_periods for select to authenticated using (tenant_id=current_tenant_id() and (shift_is_member(store_id) or can_see_sales(store_id)));

-- その日の半月期間を取得（無ければ作る）。設定の締切日から submit_deadline を計算。店の所属者か管理者が呼べる。
create or replace function shift_period_ensure(p_store uuid, p_date date)
returns uuid language plpgsql security definer set search_path=public,pg_temp as $$
declare v_id uuid; v_s date; v_e date; v_dl date; v_da int := 20; v_db int := 5; v_first boolean;
begin
  if not (shift_is_member(p_store) or can_see_sales(p_store)) then raise exception '権限がありません'; end if;
  select deadline_a_day, deadline_b_day into v_da, v_db from shift_store_setting where store_id=p_store;
  v_da := coalesce(v_da,20); v_db := coalesce(v_db,5);
  v_first := extract(day from p_date)::int <= 15;
  if v_first then
    v_s := date_trunc('month', p_date)::date;
    v_e := v_s + 14;
    v_dl := (date_trunc('month', p_date) - interval '1 month')::date + (least(v_da, extract(day from (date_trunc('month', p_date)::date - 1))::int) - 1);
  else
    v_s := date_trunc('month', p_date)::date + 15;
    v_e := (date_trunc('month', p_date) + interval '1 month')::date - 1;
    v_dl := date_trunc('month', p_date)::date + (least(v_db, extract(day from ((date_trunc('month',p_date)+interval '1 month')::date - 1))::int) - 1);
  end if;
  select id into v_id from shift_periods where store_id=p_store and start_on=v_s;
  if v_id is null then
    insert into shift_periods (tenant_id, store_id, start_on, end_on, submit_deadline, created_by)
      values (current_tenant_id(), p_store, v_s, v_e, v_dl, current_person_id()) returning id into v_id;
  end if;
  return v_id;
end $$;
revoke execute on function shift_period_ensure(uuid,date) from public, anon;
grant execute on function shift_period_ensure(uuid,date) to authenticated;

-- 3) 希望（人×日。入れる日だけ）
create table if not exists shift_requests (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  period_id uuid not null references shift_periods(id) on delete cascade,
  store_id uuid not null references stores(id) on delete cascade,
  person_id uuid not null references people(id) on delete cascade,
  business_date date not null, start_min int not null, end_min int not null, memo text,
  help_ok boolean not null default false, help_stores uuid[] not null default '{}',
  submitted_at timestamptz not null default now(),
  unique (person_id, business_date)
);
alter table shift_requests enable row level security;
drop policy if exists sr_sel on shift_requests;
create policy sr_sel on shift_requests for select to authenticated using (
  tenant_id=current_tenant_id() and (person_id=current_person_id() or can_manage_store_staff(store_id)));
-- ④「ヘルプに来られる人」：help_ok で p_store を選んだ人の、その日の希望（関数経由＝RLS素通り）
create or replace function shift_help_candidates(p_store uuid, p_date date)
returns table(person_id uuid, name text, start_min int, end_min int, from_store uuid, from_store_name text)
language plpgsql security definer set search_path=public,pg_temp as $$
begin
  if not can_manage_store_staff(p_store) then raise exception '権限がありません'; end if;
  return query
    select sr.person_id, pe.display_name, sr.start_min, sr.end_min, sr.store_id, st.name
    from shift_requests sr join people pe on pe.id=sr.person_id join stores st on st.id=sr.store_id
    where sr.tenant_id=current_tenant_id() and sr.business_date=p_date and sr.help_ok and p_store = any(sr.help_stores) and sr.store_id<>p_store;
end $$;
revoke execute on function shift_help_candidates(uuid,date) from public, anon;
grant execute on function shift_help_candidates(uuid,date) to authenticated;

-- 日ごとの希望人数（ランチ/ディナー）と必要人数。件数だけ（氏名は返さない）＝アルバイトにも出せる。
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
  select days.bd,
    coalesce(req.lc,0)::int, coalesce(req.dc,0)::int,
    coalesce((select need_count from shift_need n where n.store_id=p_store and n.slot='lunch'
      and n.dow_kind = case when extract(dow from days.bd)::int in (0,6) or exists(select 1 from holidays h where h.holiday_date=days.bd) then 'holiday' else 'weekday' end),0)::int,
    coalesce((select need_count from shift_need n where n.store_id=p_store and n.slot='dinner'
      and n.dow_kind = case when extract(dow from days.bd)::int in (0,6) or exists(select 1 from holidays h where h.holiday_date=days.bd) then 'holiday' else 'weekday' end),0)::int
  from days left join req on req.bd=days.bd order by days.bd;
end $$;
revoke execute on function shift_day_counts(uuid,date,date) from public, anon;
grant execute on function shift_day_counts(uuid,date,date) to authenticated;

-- 希望を入れる/直す。本人は締切前のみ・自店所属。店長以上は相手を指定していつでも。
create or replace function shift_request_upsert(p_store uuid, p_date date, p_person uuid, p_start int, p_end int, p_memo text, p_help_ok boolean, p_help_stores uuid[])
returns uuid language plpgsql security definer set search_path=public,pg_temp as $$
declare v_pid uuid := shift_period_ensure(p_store, p_date); v_dl date; v_id uuid; v_self boolean;
begin
  v_self := (p_person = current_person_id());
  if v_self then
    if not shift_is_member(p_store) then raise exception 'この店に所属していません'; end if;
    select submit_deadline into v_dl from shift_periods where id=v_pid;
    if v_dl is not null and (now() at time zone 'Asia/Tokyo')::date > v_dl then raise exception '締切を過ぎています。店長にご相談ください'; end if;
  else
    if not can_manage_store_staff(p_store) then raise exception '他の人の希望を直せるのは店長以上・SV・本部だけです'; end if;
  end if;
  if coalesce(p_end,0) <= coalesce(p_start,0) then raise exception '時間を入れてください'; end if;
  insert into shift_requests (tenant_id, period_id, store_id, person_id, business_date, start_min, end_min, memo, help_ok, help_stores)
    values (current_tenant_id(), v_pid, p_store, p_person, p_date, p_start, p_end, nullif(btrim(coalesce(p_memo,'')),''), coalesce(p_help_ok,false), coalesce(p_help_stores,'{}'))
  on conflict (person_id, business_date) do update set store_id=excluded.store_id, period_id=excluded.period_id, start_min=excluded.start_min, end_min=excluded.end_min,
    memo=excluded.memo, help_ok=excluded.help_ok, help_stores=excluded.help_stores, submitted_at=now()
  returning id into v_id;
  return v_id;
end $$;
revoke execute on function shift_request_upsert(uuid,date,uuid,int,int,text,boolean,uuid[]) from public, anon;
grant execute on function shift_request_upsert(uuid,date,uuid,int,int,text,boolean,uuid[]) to authenticated;

create or replace function shift_request_delete(p_store uuid, p_date date, p_person uuid)
returns void language plpgsql security definer set search_path=public,pg_temp as $$
declare v_dl date;
begin
  if p_person = current_person_id() then
    select submit_deadline into v_dl from shift_periods sp join shift_requests sr on sr.period_id=sp.id where sr.person_id=p_person and sr.business_date=p_date;
    if v_dl is not null and (now() at time zone 'Asia/Tokyo')::date > v_dl then raise exception '締切を過ぎています'; end if;
  elsif not can_manage_store_staff(p_store) then raise exception '権限がありません'; end if;
  delete from shift_requests where person_id=p_person and business_date=p_date;
end $$;
revoke execute on function shift_request_delete(uuid,date,uuid) from public, anon;
grant execute on function shift_request_delete(uuid,date,uuid) to authenticated;

-- 4) 社員の休み希望（半月1日まで）
create table if not exists shift_day_off (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  period_id uuid not null references shift_periods(id) on delete cascade,
  store_id uuid not null references stores(id) on delete cascade,
  person_id uuid not null references people(id) on delete cascade,
  business_date date not null,
  unique (period_id, person_id)
);
alter table shift_day_off enable row level security;
drop policy if exists sdo_sel on shift_day_off;
create policy sdo_sel on shift_day_off for select to authenticated using (tenant_id=current_tenant_id() and (person_id=current_person_id() or can_manage_store_staff(store_id)));
-- 押す＝その日に設定（半月1日なので入れかわる）。同じ日をもう一度＝取り消し。
create or replace function shift_day_off_set(p_store uuid, p_date date)
returns void language plpgsql security definer set search_path=public,pg_temp as $$
declare v_pid uuid := shift_period_ensure(p_store, p_date); v_cur date; v_dl date;
begin
  if not shift_is_member(p_store) then raise exception 'この店に所属していません'; end if;
  select submit_deadline into v_dl from shift_periods where id=v_pid;
  if v_dl is not null and (now() at time zone 'Asia/Tokyo')::date > v_dl then raise exception '締切を過ぎています'; end if;
  select business_date into v_cur from shift_day_off where period_id=v_pid and person_id=current_person_id();
  if v_cur = p_date then delete from shift_day_off where period_id=v_pid and person_id=current_person_id(); return; end if;
  insert into shift_day_off (tenant_id, period_id, store_id, person_id, business_date)
    values (current_tenant_id(), v_pid, p_store, current_person_id(), p_date)
  on conflict (period_id, person_id) do update set business_date=excluded.business_date, store_id=excluded.store_id;
end $$;
revoke execute on function shift_day_off_set(uuid,date) from public, anon;
grant execute on function shift_day_off_set(uuid,date) to authenticated;

-- 5) 出勤のお願い
create table if not exists shift_asks (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  store_id uuid not null references stores(id) on delete cascade,
  business_date date not null, start_min int, end_min int, message text,
  person_id uuid not null references people(id) on delete cascade,
  status text not null default 'sent' check (status in ('sent','yes','no')),
  created_by uuid references people(id) on delete set null, created_at timestamptz not null default now(), replied_at timestamptz
);
alter table shift_asks enable row level security;
drop policy if exists sa_sel on shift_asks;
create policy sa_sel on shift_asks for select to authenticated using (tenant_id=current_tenant_id() and (person_id=current_person_id() or can_manage_store_staff(store_id)));
create or replace function shift_ask_send(p_store uuid, p_date date, p_start int, p_end int, p_message text, p_persons uuid[])
returns int language plpgsql security definer set search_path=public,pg_temp as $$
declare v_n int := 0; v_p uuid;
begin
  if not can_manage_store_staff(p_store) then raise exception '出勤のお願いは店長以上・SV・本部だけです'; end if;
  foreach v_p in array coalesce(p_persons,'{}') loop
    insert into shift_asks (tenant_id, store_id, business_date, start_min, end_min, message, person_id, created_by)
      values (current_tenant_id(), p_store, p_date, p_start, p_end, nullif(btrim(coalesce(p_message,'')),''), v_p, current_person_id());
    v_n := v_n + 1;
  end loop;
  return v_n;
end $$;
revoke execute on function shift_ask_send(uuid,date,int,int,text,uuid[]) from public, anon;
grant execute on function shift_ask_send(uuid,date,int,int,text,uuid[]) to authenticated;
create or replace function shift_ask_reply(p_id uuid, p_yes boolean)
returns void language plpgsql security definer set search_path=public,pg_temp as $$
begin
  update shift_asks set status = case when p_yes then 'yes' else 'no' end, replied_at=now()
    where id=p_id and person_id=current_person_id();
  if not found then raise exception 'お願いが見つかりません'; end if;
end $$;
revoke execute on function shift_ask_reply(uuid,boolean) from public, anon;
grant execute on function shift_ask_reply(uuid,boolean) to authenticated;

-- 6) 確定シフト
create table if not exists shifts (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  store_id uuid not null references stores(id) on delete cascade,
  business_date date not null, person_id uuid references people(id) on delete set null, name text not null,
  segments jsonb not null default '[]'::jsonb, work text not null default 'store', kind text not null default 'part',
  period_id uuid references shift_periods(id) on delete set null, version int not null default 1,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create index if not exists shifts_store_date on shifts (store_id, business_date);
alter table shifts enable row level security;
drop policy if exists sh_sel on shifts;
-- 公開済み期間は店の所属者に見える（全員分・名前だけ）。作成中は管理者だけ。
create policy sh_sel on shifts for select to authenticated using (
  tenant_id=current_tenant_id() and (
    can_manage_store_staff(store_id)
    or (shift_is_member(store_id) and exists (select 1 from shift_periods sp where sp.id=shifts.period_id and sp.status in ('published','locked')))));

create table if not exists shift_change_log (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null default current_tenant_id(),
  store_id uuid, business_date date, actor uuid references people(id) on delete set null, action text, before jsonb, after jsonb, at timestamptz not null default now()
);
alter table shift_change_log enable row level security;
drop policy if exists shl_sel on shift_change_log;
create policy shl_sel on shift_change_log for select to authenticated using (tenant_id=current_tenant_id() and can_manage_store_staff(store_id));

-- 7) shifts → labor_plan 生成（予定の時間）。shift_save_day から呼ぶ。
create or replace function shift_sync_labor(p_store uuid, p_date date)
returns void language plpgsql security definer set search_path=public,pg_temp as $$
declare v_lines jsonb;
begin
  select coalesce(jsonb_agg(l), '[]'::jsonb) into v_lines from (
    select jsonb_build_object('gid', coalesce(s.person_id::text, 'sh:'||s.id::text), 'person_id', s.person_id, 'name', s.name,
             'kind', s.kind, 'work', s.work, 'start', (seg->>'start')::int, 'end', (seg->>'end')::int) l
    from shifts s, jsonb_array_elements(s.segments) seg
    where s.store_id=p_store and s.business_date=p_date
  ) q;
  insert into labor_plan (tenant_id, store_id, business_date, input_method, lines, help_out, sales_mode, manual_sales, total_hours, labor_cost, part_cost, staff_cost, warnings, created_by)
    values (current_tenant_id(), p_store, p_date, 'dores_shift', v_lines, '[]'::jsonb, 'target', null, 0,0,0,0,'[]'::jsonb, current_person_id())
  on conflict (store_id, business_date) do update set input_method='dores_shift', lines=v_lines, updated_at=now();
  perform labor_recompute(p_store, p_date); -- 自分の勤務＋もらうヘルプで集計し直す
end $$;
grant execute on function shift_sync_labor(uuid, date) to authenticated;

-- 店長が1日分のシフトを保存（シミュレーター画面から）。p_lines=[{person_id,name,kind,work,segments:[{start,end}]}]
create or replace function shift_save_day(p_store uuid, p_date date, p_rows jsonb)
returns void language plpgsql security definer set search_path=public,pg_temp as $$
declare v_pid uuid := shift_period_ensure(p_store, p_date); r jsonb;
begin
  if not can_manage_store_staff(p_store) then raise exception 'シフトを組めるのは店長以上・SV・本部だけです'; end if;
  delete from shifts where store_id=p_store and business_date=p_date;
  for r in select value from jsonb_array_elements(coalesce(p_rows,'[]'::jsonb)) loop
    if jsonb_array_length(coalesce(r->'segments','[]'::jsonb)) = 0 then continue; end if;
    insert into shifts (tenant_id, store_id, business_date, person_id, name, segments, work, kind, period_id)
      values (current_tenant_id(), p_store, p_date, nullif(r->>'person_id','')::uuid, coalesce(r->>'name','（名前なし）'),
              r->'segments', coalesce(r->>'work','store'), coalesce(r->>'kind','part'), v_pid);
  end loop;
  perform shift_sync_labor(p_store, p_date);
end $$;
revoke execute on function shift_save_day(uuid,date,jsonb) from public, anon;
grant execute on function shift_save_day(uuid,date,jsonb) to authenticated;

-- 公開（半月）。status→published。公開後の変更はログ＋通知（通知は画面側/別途）。
create or replace function shift_publish(p_period uuid)
returns void language plpgsql security definer set search_path=public,pg_temp as $$
declare v_store uuid;
begin
  select store_id into v_store from shift_periods where id=p_period and tenant_id=current_tenant_id();
  if v_store is null then raise exception '期間が見つかりません'; end if;
  if not can_manage_store_staff(v_store) then raise exception '公開できるのは店長以上・SV・本部だけです'; end if;
  update shift_periods set status='published' where id=p_period;
  insert into shift_change_log (store_id, business_date, actor, action, after) values (v_store, null, current_person_id(), 'publish', jsonb_build_object('period', p_period));
end $$;
revoke execute on function shift_publish(uuid) from public, anon;
grant execute on function shift_publish(uuid) to authenticated;

-- 8) 機能の登録（stageは変えない＝既存の段階を尊重）
insert into features (key, name, description, stage, layer, current_version, sort_order, category, parent_key, requires_key) values
  ('shifts','シフト','半月ごとのシフト希望・作成・公開（らくしふと同じ流れ）','developing','FUTURE','v1.0',280,'store',null,null),
  ('timecard','タイムカード','お店のiPadで打刻し、実働時間をPL・Yリーグに反映','developing','FUTURE','v1.0',290,'store',null,null)
on conflict (key) do update set name=excluded.name, description=excluded.description, category=excluded.category,
  layer=excluded.layer, parent_key=excluded.parent_key, requires_key=excluded.requires_key, sort_order=excluded.sort_order;
