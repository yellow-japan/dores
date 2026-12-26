-- DO'reS 日報の提出率95%を1月に回せるようにする（代表の決定 2026-12-26：2027年1月の全社員の提出率の目標 95%以上）。
--  ・数えるのは、日報を出すべき勤務日だけ。出さなくてよい日は分母から外す：
--      本人の休み（daily_report_days_off）／くり返しの休み（毎週◯曜日・daily_report_weekly_off）／
--      会社や店の「集計に入れない日」（daily_report_excluded_days）／書かない人（people.daily_report_exempt）。
--    ただし、その日に日報を出していれば「出した日」として数える（休みにしていても）。
--  ・数え方は1か所（_dr_should）にまとめ、人ごと・店ごと・月ごと・全社の率と「まだの人」は全部ここから出す（合計が合う）。
--  ・店長・本部が本人のかわりに休みを登録・取り消しできる（見られる人＝can_see_person の中だけ・だれが登録したかを残す）。
--  ・目標（%・既定95）と、目標の判定に使う率（既定＝結果の提出）を会社の設定に。
--  ・まだの人に「声をかけた」を残す（daily_report_followups）。
--  ・通知：店長に「昨日の日報 まだの人」を毎日1回（既定10時）／本部に月曜の朝「先週の提出率」。
--  features は変えない。冪等。

-- =============================================================
-- 1) 表・列
-- =============================================================
alter table daily_report_days_off add column if not exists by_proxy boolean not null default false;
comment on column daily_report_days_off.by_proxy is '本人ではなく店長・本部が代わりに登録した休み（だれが＝created_by）';

create table if not exists daily_report_weekly_off (
  id         uuid primary key default gen_random_uuid(),
  tenant_id  uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  person_id  uuid not null references people(id)  on delete restrict,
  weekday    int  not null check (weekday between 0 and 6),   -- 0=日 1=月 … 6=土
  starts_on  date not null,
  ends_on    date,                                            -- null＝今も続いている
  created_by uuid references people(id) on delete set null,
  created_at timestamptz not null default now(),
  ended_by   uuid references people(id) on delete set null
);
comment on table daily_report_weekly_off is 'くり返しの休み（毎週◯曜日）。starts_on〜ends_on の間、その曜日を日報の分母から外す。やめても過去の分は残る。';
create unique index if not exists uq_drwo_active on daily_report_weekly_off (tenant_id, person_id, weekday) where ends_on is null;
create index if not exists idx_drwo_person on daily_report_weekly_off (tenant_id, person_id);

create table if not exists daily_report_excluded_days (
  id         uuid primary key default gen_random_uuid(),
  tenant_id  uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  off_date   date not null,
  store_id   uuid references stores(id) on delete restrict,   -- null＝会社全体／店を指定＝その店の人だけ
  note       text,
  created_by uuid references people(id) on delete set null,
  created_at timestamptz not null default now()
);
comment on table daily_report_excluded_days is '日報の集計に入れない日（本部が決める）。例：1/1〜1/3、店の休業日。その日は分母から外す。';
create unique index if not exists uq_drx_day on daily_report_excluded_days (tenant_id, off_date, coalesce(store_id, '00000000-0000-0000-0000-000000000000'::uuid));

create table if not exists daily_report_followups (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  person_id   uuid not null references people(id)  on delete restrict,   -- 声をかけられた人
  report_date date not null,                                            -- どの日の日報のことか
  followed_by uuid references people(id) on delete set null,            -- 声をかけた人
  followed_at timestamptz not null default now()
);
comment on table daily_report_followups is '日報がまだの人に「声をかけた」の記録（だれが・いつ）。';
create index if not exists idx_drf on daily_report_followups (tenant_id, report_date, person_id);

alter table daily_report_settings add column if not exists target_rate numeric not null default 95;
alter table daily_report_settings add column if not exists target_basis text not null default 'result';
alter table daily_report_settings drop constraint if exists daily_report_settings_target_basis_check;
alter table daily_report_settings add constraint daily_report_settings_target_basis_check check (target_basis in ('result','pure'));
comment on column daily_report_settings.target_rate is '日報の提出率の目標（%）。既定95。';
comment on column daily_report_settings.target_basis is '目標の判定に使う率：result＝結果の提出（最後に出せた）／pure＝純提出（締切までに出せた）。';

-- =============================================================
-- 2) 数え方（1か所）
-- =============================================================
-- その人のその日は「出さなくてよい日」か（休み・くり返しの休み・集計に入れない日）
create or replace function dr_day_excluded(p_tenant uuid, p_person uuid, p_date date)
returns boolean language sql stable set search_path = public, pg_temp as $$
  select exists (select 1 from daily_report_days_off o where o.tenant_id = p_tenant and o.person_id = p_person and o.off_date = p_date)
      or exists (select 1 from daily_report_weekly_off w where w.tenant_id = p_tenant and w.person_id = p_person
                   and w.weekday = extract(dow from p_date)::int and w.starts_on <= p_date and (w.ends_on is null or w.ends_on >= p_date))
      or exists (select 1 from daily_report_excluded_days x where x.tenant_id = p_tenant and x.off_date = p_date
                   and (x.store_id is null or exists (select 1 from assignments a where a.person_id = p_person and a.store_id = x.store_id
                                                        and a.start_on <= p_date and (a.end_on is null or a.end_on >= p_date))));
$$;
comment on function dr_day_excluded(uuid,uuid,date) is 'その人のその日が、日報を出さなくてよい日か（休み・くり返しの休み・集計に入れない日）。';

-- 内部：日報を出すべき「人×日」（見られる人の決まりはかけない。外から呼べない）
--   書く人＝今の雇用区分が社員・退職していない・書かない人でない・その日に店の所属がある。
--   店は今の主所属（無ければ兼務）。出すべき日＝出さなくてよい日でない日、または提出した日。
create or replace function _dr_should(p_tenant uuid, p_from date, p_to date)
returns table (person_id uuid, display_name text, store_id uuid, store_name text, d date, pure boolean, result boolean)
language sql stable security definer set search_path = public, pg_temp as $$
  with days as (
    select g::date as d from generate_series(
      greatest(p_from, coalesce((select started_on from daily_report_settings where tenant_id = p_tenant), p_from)),
      least(p_to, dr_jst_today()), interval '1 day') g
  ),
  ppl as (
    select distinct on (p.id) p.id, p.display_name, s.id as sid, s.name as sname
    from people p
    join employment_history e on e.person_id = p.id and e.kind = 'employee' and e.end_on is null
    join assignments a on a.person_id = p.id and a.store_id is not null and a.end_on is null
    join stores s on s.id = a.store_id
    where p.tenant_id = p_tenant and p.employment_status <> 'resigned' and not p.daily_report_exempt
    order by p.id, case when a.assignment_type = 'primary' then 0 else 1 end
  ),
  pd as (
    select pp.id, pp.display_name, pp.sid, pp.sname, dd.d, r.status, r.on_time
    from ppl pp cross join days dd
    left join daily_reports r on r.tenant_id = p_tenant and r.person_id = pp.id and r.report_date = dd.d
    where exists (select 1 from assignments a where a.person_id = pp.id and a.store_id is not null
                    and a.start_on <= dd.d and (a.end_on is null or a.end_on >= dd.d))
  )
  select pd.id, pd.display_name, pd.sid, pd.sname, pd.d,
         coalesce(pd.status = 'submitted' and pd.on_time is true, false), coalesce(pd.status = 'submitted', false)
  from pd
  where pd.status = 'submitted' or not dr_day_excluded(p_tenant, pd.id, pd.d);
$$;
revoke execute on function _dr_should(uuid,date,date) from public, anon, authenticated;

-- 見てよい人だけ（本人・店長=自店・エリア長=担当・本部=全員）
create or replace function _dr_should_visible(p_from date, p_to date)
returns table (person_id uuid, display_name text, store_id uuid, store_name text, d date, pure boolean, result boolean)
language sql stable security definer set search_path = public, pg_temp as $$
  with s as (select * from _dr_should(current_tenant_id(), p_from, p_to)),
  vis as (select x.pid from (select distinct s.person_id as pid from s) x
          where x.pid = current_person_id() or can_see_person(x.pid))
  select s.* from s where s.person_id in (select pid from vis);
$$;
revoke execute on function _dr_should_visible(date,date) from public, anon, authenticated;

-- 提出率（1人）
create or replace function daily_report_rates(p_person uuid, p_from date, p_to date)
returns table (should_days int, pure_days int, result_days int)
language sql stable security definer set search_path = public, pg_temp as $$
  select count(*)::int, count(*) filter (where s.pure)::int, count(*) filter (where s.result)::int
  from _dr_should(current_tenant_id(), p_from, p_to) s
  where s.person_id = p_person and (p_person = current_person_id() or can_see_person(p_person));
$$;
grant execute on function daily_report_rates(uuid,date,date) to authenticated;
comment on function daily_report_rates(uuid,date,date) is '1人の日報の提出率（出すべき日・純提出の日・結果の提出の日）。休み・くり返しの休み・集計に入れない日は外す。本人と見てよい人だけ。';

-- 提出率（範囲・人ごと）。p_store を渡すとその店（今の主所属）の人だけ。
create or replace function daily_report_rates_scope(p_from date, p_to date, p_store uuid default null)
returns table (person_id uuid, display_name text, store_name text, should_days int, pure_days int, result_days int)
language sql stable security definer set search_path = public, pg_temp as $$
  select s.person_id, min(s.display_name), min(s.store_name),
         count(*)::int, count(*) filter (where s.pure)::int, count(*) filter (where s.result)::int
  from _dr_should_visible(p_from, p_to) s
  where p_store is null or s.store_id = p_store
  group by s.person_id
  order by min(s.store_name) nulls last, min(s.display_name);
$$;
grant execute on function daily_report_rates_scope(date,date,uuid) to authenticated;
comment on function daily_report_rates_scope(date,date,uuid) is '人ごとの日報の提出率（見てよい人だけ・p_store でその店の人だけ）。';

-- 店ごと・月ごとの率（ジャービス：「先月の提出率が低かった店は？」に答える）
create or replace function daily_report_store_month_rates(p_from date, p_to date)
returns table (month date, store_id uuid, store_name text, people int, should_days int, pure_days int, result_days int,
               pure_rate numeric, result_rate numeric)
language sql stable security definer set search_path = public, pg_temp as $$
  select date_trunc('month', s.d)::date, s.store_id, min(s.store_name), count(distinct s.person_id)::int,
         count(*)::int, count(*) filter (where s.pure)::int, count(*) filter (where s.result)::int,
         round(100.0 * count(*) filter (where s.pure) / nullif(count(*), 0), 1),
         round(100.0 * count(*) filter (where s.result) / nullif(count(*), 0), 1)
  from _dr_should_visible(p_from, p_to) s
  group by 1, 2
  order by 1, 9 nulls first, 3;
$$;
revoke execute on function daily_report_store_month_rates(date,date) from public, anon;
grant execute on function daily_report_store_month_rates(date,date) to authenticated;
comment on function daily_report_store_month_rates(date,date) is
  '店ごと・月ごとの日報の提出率（人数・出すべき日・純提出・結果の提出・率%）。見てよい人だけ。率の低い順。店は今の主所属。';

-- 全体の率と目標（本部＝全社／店長＝自店…見てよい範囲の合計）
create or replace function daily_report_rate_summary(p_from date, p_to date)
returns jsonb language sql stable security definer set search_path = public, pg_temp as $$
  with s as (select * from _dr_should_visible(p_from, p_to)),
  t as (select coalesce(target_rate, 95) tr, coalesce(target_basis, 'result') tb from daily_report_settings where tenant_id = current_tenant_id())
  select jsonb_build_object(
    'from', p_from, 'to', p_to,
    'people', (select count(distinct person_id) from s),
    'should_days', (select count(*) from s),
    'pure_days', (select count(*) from s where pure),
    'result_days', (select count(*) from s where result),
    'pure_rate', (select round(100.0 * count(*) filter (where pure) / nullif(count(*), 0), 1) from s),
    'result_rate', (select round(100.0 * count(*) filter (where result) / nullif(count(*), 0), 1) from s),
    'target_rate', coalesce((select tr from t), 95),
    'target_basis', coalesce((select tb from t), 'result'));
$$;
revoke execute on function daily_report_rate_summary(date,date) from public, anon;
grant execute on function daily_report_rate_summary(date,date) to authenticated;
comment on function daily_report_rate_summary(date,date) is '見てよい範囲（本部＝全社）の日報の提出率の合計と、目標（%）・目標の判定に使う率（result/pure）。';

-- ある日に「まだ出ていない」人（見てよい範囲）
create or replace function daily_report_not_submitted(p_date date, p_store uuid default null)
returns table (person_id uuid, display_name text, store_name text)
language sql stable security definer set search_path = public, pg_temp as $$
  select s.person_id, s.display_name, s.store_name
  from _dr_should_visible(p_date, p_date) s
  where not s.result and (p_store is null or s.store_id = p_store)
  order by s.store_name, s.display_name;
$$;
grant execute on function daily_report_not_submitted(date,uuid) to authenticated;

-- まだの人＋声をかけた記録（本部・店長のフォロー用。電話番号などは出さない）
create or replace function daily_report_missing_follow(p_date date, p_store uuid default null)
returns table (person_id uuid, display_name text, store_name text, followed_at timestamptz, followed_by_name text, follow_count int)
language sql stable security definer set search_path = public, pg_temp as $$
  select s.person_id, s.display_name, s.store_name,
         (select max(f.followed_at) from daily_report_followups f where f.tenant_id = current_tenant_id() and f.person_id = s.person_id and f.report_date = p_date),
         (select p.display_name from daily_report_followups f join people p on p.id = f.followed_by
            where f.tenant_id = current_tenant_id() and f.person_id = s.person_id and f.report_date = p_date order by f.followed_at desc limit 1),
         (select count(*)::int from daily_report_followups f where f.tenant_id = current_tenant_id() and f.person_id = s.person_id and f.report_date = p_date)
  from _dr_should_visible(p_date, p_date) s
  where not s.result and (p_store is null or s.store_id = p_store) and s.person_id <> current_person_id()
    and my_access_level() >= 4
  order by s.store_name, s.display_name;
$$;
revoke execute on function daily_report_missing_follow(date,uuid) from public, anon;
grant execute on function daily_report_missing_follow(date,uuid) to authenticated;
comment on function daily_report_missing_follow(date,uuid) is 'その日の日報がまだの人と、声をかけた記録（最後にだれがいつ・回数）。店長・エリア長・本部の見てよい範囲だけ。';

-- =============================================================
-- 3) 休み・声かけ・設定の関数（ジャービスでも使う）
-- =============================================================
-- 内部：本人のかわりに操作してよいか（店長以上で、見てよい人）
create or replace function dr_can_act_for(p_person uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select p_person is not null and p_person <> current_person_id()
     and exists (select 1 from people where id = p_person and tenant_id = current_tenant_id())
     and my_access_level() >= 4 and can_see_person(p_person);
$$;
revoke execute on function dr_can_act_for(uuid) from public, anon;
grant execute on function dr_can_act_for(uuid) to authenticated;
comment on function dr_can_act_for(uuid) is '日報の休みや声かけを、本人のかわりにしてよいか（店長・エリア長・本部で、見てよい人だけ）。';

-- 休みの登録／取り消し（本人のかわりに）。期間は本人と同じ（今日から設定の日数前まで）。
create or replace function set_day_off_for(p_person uuid, p_date date, p_on boolean)
returns boolean language plpgsql security definer set search_path = public, pg_temp as $$
declare v_tenant uuid := current_tenant_id(); v_backfill int; v_today date := dr_jst_today();
begin
  if not dr_can_act_for(p_person) then raise exception 'この人の休みは登録できません（店長・本部が、見てよい人だけ）'; end if;
  select coalesce(backfill_days, 7) into v_backfill from daily_report_settings where tenant_id = v_tenant;
  if p_on then
    if p_date > v_today then raise exception '未来は登録できません'; end if;
    if p_date < v_today - coalesce(v_backfill, 7) then raise exception '% 日より前は登録できません', coalesce(v_backfill, 7); end if;
    if exists (select 1 from daily_reports where tenant_id = v_tenant and person_id = p_person and report_date = p_date and status = 'submitted') then
      raise exception 'この日はもう日報を出しています'; end if;
    insert into daily_report_days_off (tenant_id, person_id, off_date, created_by, by_proxy)
      values (v_tenant, p_person, p_date, current_person_id(), true) on conflict (tenant_id, person_id, off_date) do nothing;
    return found;
  else
    delete from daily_report_days_off where tenant_id = v_tenant and person_id = p_person and off_date = p_date;
    return found;
  end if;
end $$;
revoke execute on function set_day_off_for(uuid,date,boolean) from public, anon;
grant execute on function set_day_off_for(uuid,date,boolean) to authenticated;
comment on function set_day_off_for(uuid,date,boolean) is '店長・本部が、本人のかわりに日報の休みを登録（p_on=true）・取り消し（false）する。見てよい人だけ・今日から7日前まで。だれが登録したかを残す。';

comment on function register_day_off(date,boolean) is '本人が日報の休みを登録（p_on=true）・取り消し（false）する。今日から7日前まで。出した日は休みにできない。';

-- くり返しの休み（毎週◯曜日）。p_person が null なら自分。今日から効く（過去は変えない）。
create or replace function set_weekly_day_off(p_person uuid, p_weekday int, p_on boolean)
returns boolean language plpgsql security definer set search_path = public, pg_temp as $$
declare v_tenant uuid := current_tenant_id(); v_p uuid := coalesce(p_person, current_person_id()); v_today date := dr_jst_today();
begin
  if v_p is null then raise exception 'ログインしてください'; end if;
  if v_p = current_person_id() then
    if not is_report_writer(v_p) then raise exception '社員だけが使えます'; end if;
  elsif not dr_can_act_for(v_p) then raise exception 'この人の休みは登録できません（店長・本部が、見てよい人だけ）';
  end if;
  if p_weekday is null or p_weekday not between 0 and 6 then raise exception '曜日が正しくありません'; end if;
  if p_on then
    if exists (select 1 from daily_report_weekly_off where tenant_id = v_tenant and person_id = v_p and weekday = p_weekday and ends_on is null) then return false; end if;
    insert into daily_report_weekly_off (tenant_id, person_id, weekday, starts_on, created_by) values (v_tenant, v_p, p_weekday, v_today, current_person_id());
  else
    -- 今日始めたものは消す。前からのものは昨日で終える（過去の分は休みのまま）
    delete from daily_report_weekly_off where tenant_id = v_tenant and person_id = v_p and weekday = p_weekday and ends_on is null and starts_on >= v_today;
    update daily_report_weekly_off set ends_on = v_today - 1, ended_by = current_person_id()
     where tenant_id = v_tenant and person_id = v_p and weekday = p_weekday and ends_on is null;
  end if;
  return true;
end $$;
revoke execute on function set_weekly_day_off(uuid,int,boolean) from public, anon;
grant execute on function set_weekly_day_off(uuid,int,boolean) to authenticated;
comment on function set_weekly_day_off(uuid,int,boolean) is 'くり返しの休み（毎週 p_weekday 曜日・0=日〜6=土）を登録・やめる。p_person が null なら自分。他の人は店長・本部が見てよい人だけ。今日から効き、過去の分は変えない。';

-- 集計に入れない日（本部）
create or replace function set_daily_report_excluded_day(p_date date, p_store uuid, p_note text, p_on boolean)
returns boolean language plpgsql security definer set search_path = public, pg_temp as $$
declare v_tenant uuid := current_tenant_id();
begin
  if not is_mas() then raise exception '集計に入れない日を決められるのは本部だけです'; end if;
  if p_date is null then raise exception '日付を入れてください'; end if;
  if p_store is not null and not exists (select 1 from stores where id = p_store and tenant_id = v_tenant) then raise exception 'その店は見つかりません'; end if;
  if p_on then
    insert into daily_report_excluded_days (tenant_id, off_date, store_id, note, created_by)
      select v_tenant, p_date, p_store, nullif(btrim(coalesce(p_note, '')), ''), current_person_id()
      where not exists (select 1 from daily_report_excluded_days where tenant_id = v_tenant and off_date = p_date and store_id is not distinct from p_store);
  else
    delete from daily_report_excluded_days where tenant_id = v_tenant and off_date = p_date and store_id is not distinct from p_store;
  end if;
  return found;
end $$;
revoke execute on function set_daily_report_excluded_day(date,uuid,text,boolean) from public, anon;
grant execute on function set_daily_report_excluded_day(date,uuid,text,boolean) to authenticated;
comment on function set_daily_report_excluded_day(date,uuid,text,boolean) is '日報の集計に入れない日を足す（p_on=true）・外す（false）。本部だけ。p_store が null なら会社全体、店を指定するとその店の人だけ。';

-- 声をかけた（店長・本部）
create or replace function daily_report_mark_followed(p_person uuid, p_date date)
returns timestamptz language plpgsql security definer set search_path = public, pg_temp as $$
declare v_at timestamptz := now();
begin
  if not dr_can_act_for(p_person) then raise exception '声かけを記録できるのは、店長・本部が見てよい人だけです'; end if;
  insert into daily_report_followups (tenant_id, person_id, report_date, followed_by, followed_at)
    values (current_tenant_id(), p_person, p_date, current_person_id(), v_at);
  return v_at;
end $$;
revoke execute on function daily_report_mark_followed(uuid,date) from public, anon;
grant execute on function daily_report_mark_followed(uuid,date) to authenticated;
comment on function daily_report_mark_followed(uuid,date) is '日報がまだの人に「声をかけた」を記録する（だれが・いつ）。店長・本部が見てよい人だけ。';

-- 目標の設定（本部）。店長への「まだの人」通知の時刻もここで（0〜23時）。
create or replace function set_daily_report_target(p_rate numeric, p_basis text, p_lead_hour int default null)
returns boolean language plpgsql security definer set search_path = public, pg_temp as $$
declare v_tenant uuid := current_tenant_id();
begin
  if not is_mas() then raise exception '目標を決められるのは本部だけです'; end if;
  if p_rate is null or p_rate <= 0 or p_rate > 100 then raise exception '目標は1〜100%%で入れてください'; end if;
  if coalesce(p_basis, 'result') not in ('result', 'pure') then raise exception '判定に使う率が正しくありません'; end if;
  if p_lead_hour is not null and (p_lead_hour < 7 or p_lead_hour > 23) then raise exception '通知の時刻は7〜23時で入れてください'; end if;
  update daily_report_settings set target_rate = p_rate, target_basis = coalesce(p_basis, 'result'), updated_at = now() where tenant_id = v_tenant;
  if p_lead_hour is not null then
    insert into notification_settings (tenant_id, type, hour, enabled, updated_by) values (v_tenant, 'daily_missing_lead', p_lead_hour, true, current_person_id())
    on conflict (tenant_id, type) do update set hour = excluded.hour, updated_by = current_person_id(), updated_at = now();
  end if;
  return true;
end $$;
revoke execute on function set_daily_report_target(numeric,text,int) from public, anon;
grant execute on function set_daily_report_target(numeric,text,int) to authenticated;
comment on function set_daily_report_target(numeric,text,int) is '日報の提出率の目標（%）と判定に使う率（result＝結果の提出／pure＝純提出）を決める。p_lead_hour で店長への「まだの人」通知の時刻（7〜23時）。本部だけ。';

-- =============================================================
-- 4) 休みの日に出したら「出した日」（休みの登録は取り消す）
-- =============================================================
create or replace function save_daily_report(
  p_report_date date,
  p_quality integer,
  p_answers jsonb,
  p_submit boolean,
  p_store_id uuid default null
) returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_person uuid := current_person_id();
  v_tenant uuid := current_tenant_id();
  v_backfill int; v_started date; v_today date := dr_jst_today();
  v_store uuid; v_report daily_reports%rowtype; v_rid uuid;
  v_improve_item uuid; v_improve_val text;
  k text; v text;
begin
  if v_person is null or not is_report_writer(v_person) then raise exception '日報を書けるのは社員だけです'; end if;
  select backfill_days, started_on into v_backfill, v_started from daily_report_settings where tenant_id=v_tenant;
  v_backfill := coalesce(v_backfill,7);
  if p_report_date > v_today then raise exception '未来の日付には書けません'; end if;
  if p_report_date < v_today - v_backfill then raise exception '% 日より前は書けません', v_backfill; end if;
  if v_started is not null and p_report_date < v_started then raise exception '日報の開始日より前は書けません'; end if;
  if p_submit and p_quality is not null and p_quality <= 2 then
    select id into v_improve_item from daily_report_items where tenant_id=v_tenant and item_key='improve' and active limit 1;
    v_improve_val := p_answers->>(v_improve_item::text);
    if v_improve_item is not null and coalesce(btrim(v_improve_val),'')='' then
      raise exception '営業クオリティが2以下のときは「改善すること」を書いてください'; end if;
  end if;
  -- 働いた店舗：指定があれば自社の店だけ採用、無ければ所属店
  if p_store_id is not null and exists (select 1 from stores where id=p_store_id and tenant_id=v_tenant) then
    v_store := p_store_id;
  else
    select store_id into v_store from assignments
     where person_id=v_person and store_id is not null and end_on is null
     order by case when assignment_type='primary' then 0 else 1 end limit 1;
  end if;

  select * into v_report from daily_reports where tenant_id=v_tenant and person_id=v_person and report_date=p_report_date;
  if v_report.id is null then
    insert into daily_reports (tenant_id, person_id, store_id, report_date, status, quality, last_edited_at)
      values (v_tenant, v_person, v_store, p_report_date, case when p_submit then 'submitted' else 'draft' end, p_quality, now())
      returning id into v_rid;
  else
    v_rid := v_report.id;
    if v_report.status='submitted' then
      insert into daily_report_revisions (report_id, edited_by, snapshot)
      values (v_rid, v_person, jsonb_build_object(
        'status', v_report.status, 'quality', v_report.quality, 'store_id', v_report.store_id,
        'answers', coalesce((select jsonb_agg(jsonb_build_object('item_id',a.item_id,'value',a.value_text)) from daily_report_answers a where a.report_id=v_rid),'[]'::jsonb)));
    end if;
    update daily_reports set
      quality = p_quality,
      store_id = v_store,
      status = case when p_submit then 'submitted' else status end,
      last_edited_at = now(), updated_at = now()
    where id=v_rid;
  end if;

  if p_submit and (v_report.id is null or v_report.first_submitted_at is null) then
    update daily_reports set first_submitted_at = now(),
      on_time = (now() <= dr_deadline(v_tenant, p_report_date))
    where id=v_rid and first_submitted_at is null;
  end if;
  -- 休みに登録していた日に出したら、休みの登録は取り消す（出した日として数える）
  if p_submit then
    delete from daily_report_days_off where tenant_id=v_tenant and person_id=v_person and off_date=p_report_date;
  end if;

  if p_answers is not null then
    for k, v in select * from jsonb_each_text(p_answers) loop
      if exists (select 1 from daily_report_items i where i.id=k::uuid and i.tenant_id=v_tenant) then
        insert into daily_report_answers (report_id, item_id, value_text) values (v_rid, k::uuid, v)
        on conflict (report_id, item_id) do update set value_text=excluded.value_text, updated_at=now();
      end if;
    end loop;
  end if;
  return v_rid;
end $$;
revoke execute on function save_daily_report(date,integer,jsonb,boolean,uuid) from public, anon;
grant execute on function save_daily_report(date,integer,jsonb,boolean,uuid) to authenticated;

-- =============================================================
-- 5) RLS
-- =============================================================
alter table daily_report_weekly_off enable row level security;
alter table daily_report_excluded_days enable row level security;
alter table daily_report_followups enable row level security;
drop policy if exists drwo_sel on daily_report_weekly_off;
create policy drwo_sel on daily_report_weekly_off for select to authenticated
  using (tenant_id = (select current_tenant_id()) and (person_id = current_person_id() or can_see_person(person_id)));
drop policy if exists drx_sel on daily_report_excluded_days;
create policy drx_sel on daily_report_excluded_days for select to authenticated
  using (tenant_id = (select current_tenant_id()));
drop policy if exists drf_sel on daily_report_followups;
create policy drf_sel on daily_report_followups for select to authenticated
  using (tenant_id = (select current_tenant_id()) and my_access_level() >= 4 and can_see_person(person_id));
-- 書き込みは上の関数（SECURITY DEFINER）だけ。

-- =============================================================
-- 6) 通知の種類を足す：店長への「昨日の日報 まだの人」（既定10時）／本部への「先週の提出率」（月曜9時）
-- =============================================================
create or replace function notification_default(p_type text, p_which text)
returns int language sql immutable set search_path = public, pg_temp as $$
  select case p_type
    when 'daily_missing' then case p_which when 'hour' then 23 else 1 end
    when 'task_due' then case p_which when 'hour' then 9 else 1 end
    when 'overdue_summary' then case p_which when 'hour' then 9 else 1 end
    when 'schedule' then case p_which when 'hour' then 18 else 1 end
    when 'notice' then case p_which when 'hour' then -1 else 1 end
    when 'report_comment' then case p_which when 'hour' then -1 else 1 end
    when 'shift_deadline' then case p_which when 'hour' then 18 else 1 end
    when 'shift_changed' then case p_which when 'hour' then -1 else 1 end
    when 'shift_ask' then case p_which when 'hour' then -1 else 1 end
    when 'shift_published' then case p_which when 'hour' then -1 else 1 end
    when 'daily_missing_lead' then case p_which when 'hour' then 10 else 1 end
    when 'daily_rate_weekly' then case p_which when 'hour' then 9 else 1 end
    else case p_which when 'hour' then -1 else 1 end
  end;
$$;
grant execute on function notification_default(text,text) to authenticated;

create or replace function set_notification_enabled(p_type text, p_enabled boolean)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare v_tenant uuid := current_acting_tenant_id();
begin
  if not (is_mas() or is_platform_operator()) then raise exception '権限がありません（本部だけ）'; end if;
  if p_type not in ('daily_missing','task_due','overdue_summary','schedule','notice','report_comment','shift_deadline','shift_changed','shift_ask','shift_published','daily_missing_lead','daily_rate_weekly') then
    raise exception '不明な通知の種類です';
  end if;
  insert into notification_settings (tenant_id, type, hour, enabled, updated_by)
    values (v_tenant, p_type, notification_default(p_type, 'hour'), p_enabled, current_person_id())
  on conflict (tenant_id, type) do update set enabled = excluded.enabled, updated_by = current_person_id(), updated_at = now();
end $$;
revoke execute on function set_notification_enabled(text, boolean) from public, anon; grant execute on function set_notification_enabled(text, boolean) to authenticated;

create or replace function my_company_notification_settings()
returns table(type text, enabled boolean) language sql security definer set search_path = public, pg_temp as $$
  select t.type, coalesce(s.enabled, true) from (values ('daily_missing'),('task_due'),('overdue_summary'),('schedule'),('notice'),('report_comment'),('shift_deadline'),('shift_changed'),('shift_ask'),('shift_published'),('daily_missing_lead'),('daily_rate_weekly')) as t(type)
  left join notification_settings s on s.tenant_id = current_acting_tenant_id() and s.type = t.type
  where is_mas() or is_platform_operator();
$$;
grant execute on function my_company_notification_settings() to authenticated;

create or replace function my_notification_prefs()
returns table(type text, enabled boolean) language sql stable security definer set search_path = public, pg_temp as $$
  select t.type, coalesce(p.enabled, true) from (values ('daily_missing'),('task_due'),('overdue_summary'),('schedule'),('notice'),('report_comment'),('shift_deadline'),('shift_changed'),('shift_ask'),('shift_published'),('daily_missing_lead'),('daily_rate_weekly')) as t(type)
  left join notification_prefs p on p.person_id = current_person_id() and p.type = t.type;
$$;
grant execute on function my_notification_prefs() to authenticated;

-- 全部の会社に、新しい2種類の設定行（無いと送られない）
insert into notification_settings (tenant_id, type, hour, enabled)
  select t.id, x.type, x.hour, true from tenants t cross join (values ('daily_missing_lead', 10), ('daily_rate_weekly', 9)) as x(type, hour)
on conflict (tenant_id, type) do nothing;

-- 店長への通知の時刻を読む（本部の設定画面用）
create or replace function daily_report_target_settings()
returns jsonb language sql stable security definer set search_path = public, pg_temp as $$
  select jsonb_build_object(
    'target_rate', coalesce((select target_rate from daily_report_settings where tenant_id = current_tenant_id()), 95),
    'target_basis', coalesce((select target_basis from daily_report_settings where tenant_id = current_tenant_id()), 'result'),
    'started_on', (select started_on from daily_report_settings where tenant_id = current_tenant_id()),
    'lead_hour', coalesce((select hour from notification_settings where tenant_id = current_tenant_id() and type = 'daily_missing_lead'), 10),
    'lead_enabled', coalesce((select enabled from notification_settings where tenant_id = current_tenant_id() and type = 'daily_missing_lead'), true),
    'excluded', coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'date', x.off_date, 'store_id', x.store_id,
                   'store_name', (select name from stores where id = x.store_id), 'note', x.note) order by x.off_date, x.store_id nulls first)
                 from daily_report_excluded_days x where x.tenant_id = current_tenant_id() and x.off_date >= dr_jst_today() - 62), '[]'::jsonb))
  where is_mas();
$$;
revoke execute on function daily_report_target_settings() from public, anon;
grant execute on function daily_report_target_settings() to authenticated;
comment on function daily_report_target_settings() is '日報の目標の設定（目標%・判定に使う率・開始日・店長への通知の時刻・この2か月の集計に入れない日）。本部だけ。';

-- =============================================================
-- 7) notifications_due：日報の書き忘れは「出さなくてよい日」に送らない／店長へのまとめ・本部への週のまとめを足す
--    （20261221180000_shifts_improve1 の版に足した）
-- =============================================================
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
      and not dr_day_excluded(p.tenant_id, p.id, v_d)  -- 休み・くり返しの休み・集計に入れない日は送らない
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
    union all
    -- シフトができました（公開・店 use_shifts・その半月にシフトがある人／ヘルプで来る人）
    select sp.tenant_id, pp.pid, 'shift_published', sp.id::text,
      'シフトができました', to_char(sp.start_on,'MM/DD') || '〜' || to_char(sp.end_on,'MM/DD') || ' のシフトができました', '/shift'
    from shift_periods sp
    join shift_store_setting ss on ss.store_id = sp.store_id and ss.use_shifts
    join notification_settings s on s.tenant_id = sp.tenant_id and s.type='shift_published' and s.enabled
    cross join lateral (
      select distinct pid from (
        select sh.person_id pid from shifts sh where sh.store_id=sp.store_id and sh.period_id=sp.id and sh.person_id is not null
        union
        select lh.person_id from labor_help lh where lh.to_store=sp.store_id and lh.business_date between sp.start_on and sp.end_on and lh.person_id is not null
      ) u(pid)
    ) pp
    where sp.published_at is not null and sp.published_at >= p_now - interval '36 hours'
    union all
    -- 店長へ：昨日の日報がまだの人のまとめ（毎日1回・本部が決めた時刻・その店の今の主所属の人）
    select lm.tenant_id, lm.lead_id, 'daily_missing_lead', v_yes::text, '昨日の日報 まだの人',
      lm.cnt || '人：' || lm.names || case when lm.cnt > 5 then ' ほか' else '' end, '/report/rates'
    from (
      select y.tid as tenant_id, g.person_id as lead_id, count(distinct y.person_id)::int as cnt,
             array_to_string((array_agg(distinct y.display_name))[1:5], '・') as names
      from (select t.id as tid, s.* from tenants t
              join notification_settings ns on ns.tenant_id = t.id and ns.type = 'daily_missing_lead' and ns.enabled and ns.hour = v_h
              cross join lateral _dr_should(t.id, v_yes, v_yes) s
             where not s.result) y
      join role_grants g on g.tenant_id = y.tid and g.role = 'LEA' and g.scope = 'store' and g.scope_id = y.store_id
                        and g.end_on is null and g.start_on <= v_d
      group by y.tid, g.person_id
    ) lm
    where lm.cnt > 0
    union all
    -- 本部へ：月曜の朝、先週（月〜日）の提出率のまとめ
    select w.tenant_id, g.person_id, 'daily_rate_weekly', (v_d - 7)::text, '先週の日報 提出率',
      '結果の提出 ' || coalesce(w.rr::text, '—') || '%・純提出 ' || coalesce(w.pr::text, '—') || '%（目標 ' || trim(to_char(w.tr, 'FM990.0')) || '%）',
      '/report/rates'
    from (
      select t.id as tenant_id,
             round(100.0 * count(*) filter (where s.result) / nullif(count(*), 0), 1) as rr,
             round(100.0 * count(*) filter (where s.pure) / nullif(count(*), 0), 1) as pr,
             coalesce((select x.target_rate from daily_report_settings x where x.tenant_id = t.id), 95) as tr,
             count(*) as n
      from tenants t
      join notification_settings ns on ns.tenant_id = t.id and ns.type = 'daily_rate_weekly' and ns.enabled and ns.hour = v_h
      cross join lateral _dr_should(t.id, v_d - 7, v_d - 1) s
      where extract(isodow from v_d) = 1
      group by t.id
    ) w
    join role_grants g on g.tenant_id = w.tenant_id and g.role = 'MAS' and g.end_on is null and g.start_on <= v_d
    where w.n > 0
  )
  select c.tenant_id, c.person_id, c.type, c.ref, c.title, c.body, c.url
  from cand c
  where c.person_id is not null
    and not exists (select 1 from notification_log l where l.person_id=c.person_id and l.type=c.type and l.ref=c.ref)
    and (c.type in ('shift_deadline','shift_changed','shift_ask','shift_published')
         or not exists (select 1 from role_grants g where g.person_id=c.person_id and g.end_on is null and g.start_on<=v_d and g.role='PART'))
    and not (c.type='daily_missing' and exists (select 1 from people pp where pp.id=c.person_id and pp.daily_report_exempt));
end $$;
revoke execute on function notifications_due(timestamptz) from public, anon, authenticated;
grant  execute on function notifications_due(timestamptz) to service_role;

-- =============================================================
-- 8) 店舗ページ「今日」の「昨日の日報がまだの人」も同じ数え方に（20261226170247 の版の1か所だけ変えた）
-- =============================================================
create or replace function store_today_summary(p_store uuid, p_date date default null)
returns jsonb language plpgsql stable security definer set search_path=public,pg_temp as $$
declare
  v_date date := coalesce(p_date, (now() at time zone 'Asia/Tokyo')::date);
  v_y date := coalesce(p_date, (now() at time zone 'Asia/Tokyo')::date) - 1;
  v_sales boolean := can_see_sales(p_store);
  v_mgr boolean := can_manage_store_staff(p_store);
  v_member boolean := shift_is_member(p_store);
  v_published boolean; v_shift_ok boolean; ss shift_store_setting%rowtype;
  v_now int := (extract(hour from (now() at time zone 'Asia/Tokyo'))*60 + extract(minute from (now() at time zone 'Asia/Tokyo')))::int;
  v_from int; v_to int; out jsonb := '{}'::jsonb; v_todo jsonb := '[]'::jsonb; n int; r record;
begin
  if not (v_sales or v_mgr or v_member) then raise exception 'この店は見られません'; end if;
  out := jsonb_build_object('date', v_date, 'closed', store_is_closed(p_store, v_date), 'can_sales', v_sales, 'can_manage', v_mgr);

  -- ---- 今日の売上（社員以上） ----
  if v_sales then
    out := out || jsonb_build_object('sales', jsonb_build_object(
      'today_budget', (select amount from store_budget_daily where store_id=p_store and business_date=v_date),
      'today_target', (select amount from store_target_daily where store_id=p_store and business_date=v_date),
      'today_budget_closed', coalesce((select is_closed from store_budget_daily where store_id=p_store and business_date=v_date), false),
      'y_date', v_y,
      'y_sales', (select net_sales from store_daily_sales where store_id=p_store and business_date=v_y),
      'y_budget', (select amount from store_budget_daily where store_id=p_store and business_date=v_y),
      'y_target', (select amount from store_target_daily where store_id=p_store and business_date=v_y)));
  end if;

  -- ---- 今日のシフト ----
  select * into ss from shift_store_setting where store_id=p_store;
  v_published := exists (select 1 from shifts sh join shift_periods sp on sp.id=sh.period_id
                         where sh.store_id=p_store and sh.business_date=v_date and sp.status in ('published','locked'));
  v_shift_ok := v_mgr or ((v_sales or v_member) and v_published);
  if v_shift_ok then
    select least(coalesce(ss.lunch_start,660), coalesce(min(x.s), 9999)), greatest(coalesce(ss.dinner_end,1380), coalesce(max(x.e), 0))
      into v_from, v_to
      from (select (e->>'start')::int s, (e->>'end')::int e from shifts sh, jsonb_array_elements(sh.segments) e where sh.store_id=p_store and sh.work='store' and sh.business_date=v_date
            union all select (e->>'start')::int, (e->>'end')::int from labor_help lh, jsonb_array_elements(lh.segments) e where lh.to_store=p_store and lh.business_date=v_date) x;
    v_from := (v_from / 60) * 60; v_to := ((v_to + 59) / 60) * 60;
    out := out || jsonb_build_object('shift', jsonb_build_object(
      'use_shifts', coalesce(ss.use_shifts, false), 'use_timecard', coalesce(ss.use_timecard, false), 'published', v_published,
      'hours', coalesce((select jsonb_agg(jsonb_build_object('h', t.h, 'have', t.have, 'need', t.need) order by t.h) from store_today_hours(p_store, v_date, v_from, v_to) t), '[]'::jsonb),
      'people', coalesce((
        with ppl as (
          select sh.person_id pid, sh.name nm, min((e->>'start')::int) s, max((e->>'end')::int) en
            from shifts sh, jsonb_array_elements(sh.segments) e
            where sh.store_id=p_store and sh.business_date=v_date and sh.work='store'
            group by sh.person_id, sh.name, sh.id
          union all
          select lh.person_id, lh.name, min((e->>'start')::int), max((e->>'end')::int)
            from labor_help lh, jsonb_array_elements(lh.segments) e
            where lh.to_store=p_store and lh.business_date=v_date
            group by lh.person_id, lh.name, lh.id
        ), x as (
          select ppl.*,
            coalesce(pe.display_name, ppl.nm) dn,
            (ppl.pid is not null and not exists (select 1 from assignments a where a.person_id=ppl.pid and a.store_id=p_store and a.end_on is null)) is_help,
            (select st.name from assignments a join stores st on st.id=a.store_id where a.person_id=ppl.pid and a.end_on is null and a.store_id is not null and a.store_id<>p_store
               order by (a.assignment_type='primary') desc limit 1) home,
            (select tp.kind from timecard_punches tp where tp.person_id=ppl.pid and tp.store_id=p_store and tp.business_date=v_date and not tp.voided
               order by tp.punched_at desc limit 1) last_kind
          from ppl left join people pe on pe.id=ppl.pid
        )
        select jsonb_agg(jsonb_build_object('name', x.dn, 'start', x.s, 'end', x.en, 'help', x.is_help, 'home', x.home,
          'status', case
            when coalesce(ss.use_timecard,false) then case x.last_kind when 'out' then 'done' when 'break_in' then 'break' when 'in' then 'work' when 'break_out' then 'work' else 'yet' end
            when v_date < (now() at time zone 'Asia/Tokyo')::date then 'done'
            when v_date > (now() at time zone 'Asia/Tokyo')::date then 'yet'
            when v_now < x.s then 'yet' when v_now >= x.en then 'done' else 'work' end) order by x.s, x.dn)
        from x), '[]'::jsonb)));
  end if;

  -- ---- やること ----
  if v_sales then
    for r in select t.id, t.title, t.due_on from tasks t
             where t.store_id=p_store and t.status <> 'done' and t.due_on is not null and t.due_on <= v_date
             order by t.due_on, t.created_at limit 5 loop
      v_todo := v_todo || jsonb_build_object('kind', case when r.due_on < v_date then 'overdue' else 'today' end,
        'title', r.title, 'sub', case when r.due_on < v_date then 'タスク・'||to_char(r.due_on,'FMMM/FMDD')||'まで' else 'タスク・今日まで' end,
        'href', '/tasks/'||r.id::text);
    end loop;
  end if;
  if v_mgr then
    -- タイムカードの確かめること（直してください・オフラインの確認待ち・昨日の退勤の押し忘れ）
    if coalesce(ss.use_timecard,false) then
      n := (select count(*) from timecard_fix_requests where store_id=p_store and status='pending')
         + (select count(*) from timecard_offline_pending where store_id=p_store and status='pending')
         + (select count(distinct p.person_id) from timecard_punches p where p.store_id=p_store and p.business_date=v_y and p.kind='in' and not p.voided
              and not exists (select 1 from timecard_punches o where o.person_id=p.person_id and o.store_id=p_store and o.business_date=v_y and o.kind='out' and not o.voided));
      if n > 0 then
        v_todo := v_todo || jsonb_build_object('kind', 'check', 'title', '打刻の確かめること '||n||'件', 'sub', 'タイムカード（直してください・押し忘れなど）',
          'href', '/timecard/review?s='||p_store::text, 'count', n);
      end if;
    end if;
    -- 昨日の日報がまだの人（社員・日報を書く人だけ）
    --   提出率と同じ数え方（_dr_should：休み・くり返しの休み・集計に入れない日は外す。今の主所属がこの店の人）
    n := (select count(*) from _dr_should((select tenant_id from stores where id=p_store), v_y, v_y) s
          where s.store_id=p_store and not s.result);
    if n > 0 then
      v_todo := v_todo || jsonb_build_object('kind', 'report', 'title', '昨日の日報がまだの人 '||n||'人', 'sub', '日報', 'href', '/report/rates?store='||p_store::text, 'count', n);
    end if;
    -- ライブラリー：「読みました」を求めるページを、この店でまだ読んでいない人（全員向け・社員だけ のページ。店・業態の指定も見る）
    for r in
      select lp.id, coalesce(v.title, lp.title) title, (
        select count(distinct a.person_id) from assignments a join people pe on pe.id=a.person_id join stores st on st.id=a.store_id
        where a.store_id=p_store and a.end_on is null and pe.employment_status='active'
          and (coalesce(lp.audience->>'who','all')='all'
               or (lp.audience->>'who'='staff' and not exists (select 1 from role_grants g where g.person_id=pe.id and g.role='PART' and g.end_on is null)))
          and (coalesce(lp.audience->>'where','all')='all'
               or (lp.audience->>'where'='stores' and p_store::text in (select jsonb_array_elements_text(coalesce(lp.audience->'store_ids','[]'::jsonb))))
               or (lp.audience->>'where'='brands' and st.brand_id::text in (select jsonb_array_elements_text(coalesce(lp.audience->'brand_ids','[]'::jsonb)))))
          and not exists (select 1 from library_reads rd where rd.page_id=lp.id and rd.person_id=pe.id and rd.version=lp.version)) cnt
      from library_pages lp left join library_page_versions v on v.page_id=lp.id and v.version=lp.version
      where lp.tenant_id=(select tenant_id from stores where id=p_store) and lp.status='published' and lp.require_read
        and coalesce(lp.audience->>'who','all') in ('all','staff')
      order by lp.published_at desc limit 3
    loop
      if r.cnt > 0 then
        v_todo := v_todo || jsonb_build_object('kind', 'library', 'title', '「'||r.title||'」をまだ読んでいない人 '||r.cnt||'人', 'sub', 'ライブラリー',
          'href', '/library/'||r.id::text, 'count', r.cnt);
      end if;
    end loop;
  end if;
  return out || jsonb_build_object('todo', (select coalesce(jsonb_agg(t), '[]'::jsonb) from (select t from jsonb_array_elements(v_todo) t limit 5) z));
end $$;
comment on function store_today_summary(uuid,date) is
  '店舗ページ「今日」タブの中身を1回で返す（今日の売上の日割り・今日のシフト・やること5件まで）。見られる人の決まりは中で守る';
revoke execute on function store_today_summary(uuid,date) from public, anon;
grant execute on function store_today_summary(uuid,date) to authenticated;
