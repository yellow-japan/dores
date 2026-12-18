-- DO'reS 日報を書かない人（代表・会長など）の設定。区分DOS。代表 2026-12-18。
--  役割は増やさず、人ごとの設定 daily_report_exempt。通知・提出率・まだの一覧・ホーム催促から外す。書こうと思えば書ける。変えられるのは本部だけ。

-- 1) 列
alter table people add column if not exists daily_report_exempt boolean not null default false;
comment on column people.daily_report_exempt is '日報を書かない人（代表・会長など）。通知・提出率・まだの一覧から外す。書くことはできる。';

-- 2) 本部だけが切り替え（変更は people_admin_log に記録）
create or replace function set_daily_report_exempt(p_person uuid, p_exempt boolean)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare v_old boolean;
begin
  if not is_mas() then raise exception '変えられるのは本部だけです'; end if;
  select daily_report_exempt into v_old from people where id=p_person and tenant_id=current_tenant_id();
  if v_old is null then raise exception 'その人は見つかりません'; end if;
  if v_old is distinct from coalesce(p_exempt,false) then
    update people set daily_report_exempt=coalesce(p_exempt,false) where id=p_person;
    insert into people_admin_log (tenant_id, person_id, field, old_value, new_value, reason, changed_by)
      values (current_tenant_id(), p_person, 'daily_report_exempt', v_old::text, coalesce(p_exempt,false)::text, '日報を書かない設定', current_person_id());
  end if;
end $$;
revoke execute on function set_daily_report_exempt(uuid, boolean) from public, anon;
grant execute on function set_daily_report_exempt(uuid, boolean) to authenticated;

-- 3) 提出率（1人）：exempt の人は should を0に（分母に入れない）
create or replace function daily_report_rates(p_person uuid, p_from date, p_to date)
returns table (should_days int, pure_days int, result_days int) language sql stable security definer set search_path = public, pg_temp as $$
  with s as (select started_on from daily_report_settings where tenant_id=current_tenant_id()),
  days as (
    select d::date as d
    from generate_series(greatest(p_from, coalesce((select started_on from s), p_from)),
                         least(p_to, dr_jst_today()), interval '1 day') g(d)
  ),
  should as (
    select dd.d from days dd
    where not exists (select 1 from people pe where pe.id=p_person and pe.daily_report_exempt)  -- 書かない人は分母に入れない
    and exists (
      select 1 from assignments a where a.person_id=p_person and a.store_id is not null
        and a.start_on <= dd.d and (a.end_on is null or a.end_on >= dd.d))
    and not exists (
      select 1 from daily_report_days_off o where o.person_id=p_person and o.off_date=dd.d and o.tenant_id=current_tenant_id())
  )
  select
    (select count(*) from should)::int,
    (select count(*) from should sh join daily_reports r on r.person_id=p_person and r.report_date=sh.d and r.tenant_id=current_tenant_id() and r.on_time is true)::int,
    (select count(*) from should sh join daily_reports r on r.person_id=p_person and r.report_date=sh.d and r.tenant_id=current_tenant_id() and r.status='submitted')::int
  where (p_person = current_person_id() or can_see_person(p_person));
$$;
grant execute on function daily_report_rates(uuid,date,date) to authenticated;

-- 4) 提出率（範囲）：exempt を一覧（分母）から外す
create or replace function daily_report_rates_scope(p_from date, p_to date, p_store uuid default null)
returns table (person_id uuid, display_name text, store_name text, should_days int, pure_days int, result_days int)
language sql stable security definer set search_path = public, pg_temp as $$
  with days as (
    select d::date as d from generate_series(
      greatest(p_from, coalesce((select started_on from daily_report_settings where tenant_id=current_tenant_id()), p_from)),
      least(p_to, dr_jst_today()), interval '1 day') g(d)
  ),
  ppl as (
    select distinct on (p.id) p.id, p.display_name, s.name as store_name
    from people p
    join employment_history e on e.person_id=p.id and e.kind='employee' and e.end_on is null
    join assignments a on a.person_id=p.id and a.store_id is not null and a.end_on is null
    join stores s on s.id=a.store_id
    where p.tenant_id=current_tenant_id() and p.employment_status<>'resigned' and not p.daily_report_exempt
      and can_see_person(p.id) and (p_store is null or a.store_id=p_store)
    order by p.id, case when a.assignment_type='primary' then 0 else 1 end
  ),
  should as (
    select pp.id pid, dd.d
    from ppl pp cross join days dd
    where exists (select 1 from assignments a where a.person_id=pp.id and a.store_id is not null and a.start_on<=dd.d and (a.end_on is null or a.end_on>=dd.d))
      and not exists (select 1 from daily_report_days_off o where o.person_id=pp.id and o.off_date=dd.d and o.tenant_id=current_tenant_id())
  )
  select pp.id, pp.display_name, pp.store_name,
    (select count(*) from should sh where sh.pid=pp.id)::int,
    (select count(*) from should sh join daily_reports r on r.person_id=pp.id and r.report_date=sh.d and r.tenant_id=current_tenant_id() and r.on_time is true where sh.pid=pp.id)::int,
    (select count(*) from should sh join daily_reports r on r.person_id=pp.id and r.report_date=sh.d and r.tenant_id=current_tenant_id() and r.status='submitted' where sh.pid=pp.id)::int
  from ppl pp
  order by pp.store_name nulls last, pp.display_name;
$$;
grant execute on function daily_report_rates_scope(date,date,uuid) to authenticated;

-- 5) まだ出していない人：exempt を外す
create or replace function daily_report_not_submitted(p_date date, p_store uuid default null)
returns table (person_id uuid, display_name text, store_name text)
language sql stable security definer set search_path = public, pg_temp as $$
  select distinct on (p.id) p.id, p.display_name, s.name
  from people p
  join employment_history e on e.person_id=p.id and e.kind='employee' and e.end_on is null
  join assignments a on a.person_id=p.id and a.store_id is not null and a.end_on is null and a.start_on<=p_date
  join stores s on s.id=a.store_id
  where p.tenant_id=current_tenant_id() and p.employment_status<>'resigned' and not p.daily_report_exempt
    and can_see_person(p.id) and (p_store is null or a.store_id=p_store)
    and p_date >= coalesce((select started_on from daily_report_settings where tenant_id=current_tenant_id()), p_date)
    and not exists (select 1 from daily_report_days_off o where o.person_id=p.id and o.off_date=p_date and o.tenant_id=current_tenant_id())
    and not exists (select 1 from daily_reports r where r.person_id=p.id and r.report_date=p_date and r.tenant_id=current_tenant_id() and r.status='submitted')
  order by p.id, s.name;
$$;
grant execute on function daily_report_not_submitted(date,uuid) to authenticated;

-- 6) 書き忘れ通知から exempt を外す（notifications_due の最後のフィルタに追加）
create or replace function notifications_due(p_now timestamptz default now())
returns table(tenant_id uuid, person_id uuid, type text, ref text, title text, body text, url text)
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  v_jts timestamp := (p_now at time zone 'Asia/Tokyo');
  v_d date := v_jts::date;
  v_h int := extract(hour from v_jts)::int;
  v_tom date := v_d + 1;
  v_yes date := v_d - 1;
begin
  if v_h < 7 then return; end if;
  return query
  with cand(tenant_id, person_id, type, ref, title, body, url) as (
    select p.tenant_id, p.id, 'daily_missing'::text, v_d::text,
      '日報の書き忘れ'::text, '今日の日報がまだです（締切 25時）'::text, '/'::text
    from people p
    join notification_settings s on s.tenant_id = p.tenant_id and s.type='daily_missing' and s.enabled and s.hour = v_h
    where p.employment_status='active'
      and exists (select 1 from role_grants g where g.person_id=p.id and g.end_on is null and g.start_on<=v_d and g.role in ('MEM','LEA','AREA','MGR','MAS'))
      and not exists (select 1 from daily_reports r where r.person_id=p.id and r.report_date=v_d)
      and not exists (select 1 from daily_report_days_off o where o.person_id=p.id and o.off_date=v_d)
    union all
    select t.tenant_id, t.assignee_person_id, 'task_due', t.id::text,
      'タスクの期限', t.title || '（' || case when t.due_on=v_d then '今日が期限' else '期限切れ' end || '）', '/tasks'
    from tasks t
    join notification_settings s on s.tenant_id = t.tenant_id and s.type='task_due' and s.enabled and s.hour = v_h
    where t.kind='personal' and t.assignee_person_id is not null and t.status<>'done'
      and (t.due_on = v_d or t.due_on = v_yes)
    union all
    select m.tenant_id, m.person_id, 'overdue_summary', v_d::text,
      '期限切れのまとめ', '期限切れのタスクが ' || m.cnt || '件あります', '/tasks/overdue'
    from (
      select g.tenant_id, g.person_id, count(distinct t.id) as cnt
      from role_grants g
      join tasks t on t.tenant_id=g.tenant_id and t.status<>'done' and t.due_on < v_d and t.store_id is not null
      join stores st on st.id = t.store_id
      where g.end_on is null and g.start_on<=v_d
        and ( g.role='MAS'
           or (g.role='LEA' and g.scope='store' and g.scope_id=t.store_id)
           or (g.role in ('AREA','MGR') and g.scope='area' and g.scope_id=st.area_id)
           or (g.role in ('AREA','MGR') and g.scope='store' and g.scope_id=t.store_id) )
      group by g.tenant_id, g.person_id
    ) m
    join notification_settings s on s.tenant_id = m.tenant_id and s.type='overdue_summary' and s.enabled and s.hour = v_h
    where m.cnt > 0
    union all
    select n.tenant_id, r.pid, 'notice', n.id::text, 'お知らせ', n.title, '/notices'
    from notices n
    join notification_settings s on s.tenant_id = n.tenant_id and s.type='notice' and s.enabled
    cross join lateral (
      select distinct pid from (
        select p.id as pid from notice_targets nt join people p on p.tenant_id=n.tenant_id and p.employment_status='active'
          where nt.notice_id=n.id and nt.active and nt.target_type='all'
        union select nt.target_id from notice_targets nt where nt.notice_id=n.id and nt.active and nt.target_type='person'
        union select a.person_id from notice_targets nt join assignments a on a.store_id=nt.target_id and a.end_on is null
          where nt.notice_id=n.id and nt.active and nt.target_type='store'
        union select a.person_id from notice_targets nt join stores st on st.area_id=nt.target_id
            join assignments a on a.store_id=st.id and a.end_on is null
          where nt.notice_id=n.id and nt.active and nt.target_type='area'
        union select rh.person_id from notice_targets nt join rank_history rh on rh.rank_id=nt.target_id
          where nt.notice_id=n.id and nt.active and nt.target_type='rank'
            and rh.achieved_on=(select max(achieved_on) from rank_history r2 where r2.person_id=rh.person_id)
      ) u(pid)
    ) r
    where n.status='published' and n.published_at is not null and n.published_at >= p_now - interval '36 hours'
    union all
    select e.tenant_id, r.pid, 'schedule', e.id::text || ':' || v_tom::text, '予定', e.title || '（明日）', '/calendar'
    from calendar_events e
    join notification_settings s on s.tenant_id = e.tenant_id and s.type='schedule' and s.enabled and s.hour = v_h
    cross join lateral (
      select distinct pid from (
        select p.id from calendar_targets ct join people p on p.tenant_id=e.tenant_id and p.employment_status='active'
          where ct.event_id=e.id and ct.kind='all'
        union select ct.ref_id from calendar_targets ct where ct.event_id=e.id and ct.kind='person'
        union select a.person_id from calendar_targets ct join assignments a on a.store_id=ct.ref_id and a.end_on is null
          where ct.event_id=e.id and ct.kind='store'
        union select a.person_id from calendar_targets ct join stores st on st.area_id=ct.ref_id
            join assignments a on a.store_id=st.id and a.end_on is null
          where ct.event_id=e.id and ct.kind='area'
      ) u(pid)
    ) r(pid)
    where e.recur_freq='none' and e.status<>'cancelled'
      and (e.starts_at at time zone 'Asia/Tokyo')::date = v_tom
    union all
    select c.tenant_id, dr.person_id, 'report_comment', c.id::text, '日報へのコメント', '日報にコメントがつきました', '/report'
    from daily_report_comments c
    join daily_reports dr on dr.id = c.report_id
    join notification_settings s on s.tenant_id = c.tenant_id and s.type='report_comment' and s.enabled
    where c.author_person_id <> dr.person_id and c.created_at >= p_now - interval '36 hours'
  )
  select c.tenant_id, c.person_id, c.type, c.ref, c.title, c.body, c.url
  from cand c
  where c.person_id is not null
    and not exists (select 1 from notification_log l where l.person_id=c.person_id and l.type=c.type and l.ref=c.ref)
    and not exists (select 1 from role_grants g where g.person_id=c.person_id and g.end_on is null and g.start_on<=v_d and g.role='PART')
    -- 日報を書かない人（代表など）には「書き忘れ」を送らない
    and not (c.type='daily_missing' and exists (select 1 from people pp where pp.id=c.person_id and pp.daily_report_exempt));
end $$;
revoke execute on function notifications_due(timestamptz) from public, anon, authenticated;
grant  execute on function notifications_due(timestamptz) to service_role;
