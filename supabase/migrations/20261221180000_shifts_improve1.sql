-- DO'reS シフトの改善①：公開の通知・出勤回数（人ごと・店の平均）。代表 2026-12-18。区分DOS。
--  ほか（お店全体のシフト・ヘルプの日の表示）は画面側。中抜け・③の inline 編集・1か月表は後回し。

-- #1 公開の通知 shift_published -----------------------------------------------
alter table shift_periods add column if not exists published_at timestamptz;

create or replace function shift_publish(p_period uuid)
returns void language plpgsql security definer set search_path=public,pg_temp as $$
declare v_store uuid;
begin
  select store_id into v_store from shift_periods where id=p_period and tenant_id=current_tenant_id();
  if v_store is null then raise exception '期間が見つかりません'; end if;
  if not can_manage_store_staff(v_store) then raise exception '公開できるのは店長以上・SV・本部だけです'; end if;
  update shift_periods set status='published', published_at=coalesce(published_at, now()) where id=p_period;
  insert into shift_change_log (store_id, business_date, actor, action, after) values (v_store, null, current_person_id(), 'publish', jsonb_build_object('period', p_period));
end $$;
revoke execute on function shift_publish(uuid) from public, anon; grant execute on function shift_publish(uuid) to authenticated;

-- 通知の種類に shift_published を足す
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
    else case p_which when 'hour' then -1 else 1 end
  end;
$$;
grant execute on function notification_default(text,text) to authenticated;

create or replace function set_notification_enabled(p_type text, p_enabled boolean)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare v_tenant uuid := current_acting_tenant_id();
begin
  if not (is_mas() or is_platform_operator()) then raise exception '権限がありません（本部だけ）'; end if;
  if p_type not in ('daily_missing','task_due','overdue_summary','schedule','notice','report_comment','shift_deadline','shift_changed','shift_ask','shift_published') then
    raise exception '不明な通知の種類です';
  end if;
  insert into notification_settings (tenant_id, type, hour, enabled, updated_by)
    values (v_tenant, p_type, notification_default(p_type, 'hour'), p_enabled, current_person_id())
  on conflict (tenant_id, type) do update set enabled = excluded.enabled, updated_by = current_person_id(), updated_at = now();
end $$;
revoke execute on function set_notification_enabled(text, boolean) from public, anon; grant execute on function set_notification_enabled(text, boolean) to authenticated;

create or replace function my_company_notification_settings()
returns table(type text, enabled boolean) language sql security definer set search_path = public, pg_temp as $$
  select t.type, coalesce(s.enabled, true) from (values ('daily_missing'),('task_due'),('overdue_summary'),('schedule'),('notice'),('report_comment'),('shift_deadline'),('shift_changed'),('shift_ask'),('shift_published')) as t(type)
  left join notification_settings s on s.tenant_id = current_acting_tenant_id() and s.type = t.type
  where is_mas() or is_platform_operator();
$$;
grant execute on function my_company_notification_settings() to authenticated;

create or replace function my_notification_prefs()
returns table(type text, enabled boolean) language sql stable security definer set search_path = public, pg_temp as $$
  select t.type, coalesce(p.enabled, true) from (values ('daily_missing'),('task_due'),('overdue_summary'),('schedule'),('notice'),('report_comment'),('shift_deadline'),('shift_changed'),('shift_ask'),('shift_published')) as t(type)
  left join notification_prefs p on p.person_id = current_person_id() and p.type = t.type;
$$;
grant execute on function my_notification_prefs() to authenticated;

insert into notification_settings (tenant_id, type, hour, enabled) values ('0000ffff-0000-0000-0000-000000000001','shift_published', -1, true)
on conflict (tenant_id, type) do nothing;

-- #7 出勤回数 -----------------------------------------------------------------
-- 人ごと（その店の社員以上だけ見られる）。planned＝その月に店舗勤務シフト or この店から出したヘルプがある日数。actual＝打刻日数。
create or replace function shift_attendance_counts(p_store uuid, p_month date)
returns table(person_id uuid, name text, planned int, actual int) language plpgsql stable security definer set search_path=public,pg_temp as $$
#variable_conflict use_column
declare v_ms date := date_trunc('month',p_month)::date; v_me date := (date_trunc('month',p_month)+interval '1 month')::date - 1;
begin
  if not can_manage_store_staff(p_store) then raise exception '出勤回数は店長以上・SV・本部だけです'; end if;
  return query
  with ppl as (
    select distinct a.person_id from assignments a where a.store_id=p_store and a.end_on is null
    union select sh.person_id from shifts sh where sh.store_id=p_store and sh.business_date between v_ms and v_me and sh.person_id is not null
  )
  select pp.person_id, pe.display_name,
    (select count(distinct bd) from (
       select sh.business_date bd from shifts sh where sh.store_id=p_store and sh.person_id=pp.person_id and sh.work='store' and sh.business_date between v_ms and v_me
       union select lh.business_date from labor_help lh where lh.from_store=p_store and lh.person_id=pp.person_id and lh.business_date between v_ms and v_me
    ) d)::int,
    (select count(distinct td.business_date) from timecard_days td where td.store_id=p_store and td.person_id=pp.person_id and td.business_date between v_ms and v_me and td.work_min > 0)::int
  from ppl pp join people pe on pe.id=pp.person_id
  order by pe.display_name;
end $$;
revoke execute on function shift_attendance_counts(uuid,date) from public, anon; grant execute on function shift_attendance_counts(uuid,date) to authenticated;

-- 店ごとのアルバイト平均出勤回数（見られる店だけ）。1回以上出たアルバイトの平均。
create or replace function shift_attendance_by_store(p_month date)
returns table(store_id uuid, name text, avg_planned numeric, ppl int) language plpgsql stable security definer set search_path=public,pg_temp as $$
#variable_conflict use_column
declare v_ms date := date_trunc('month',p_month)::date; v_me date := (date_trunc('month',p_month)+interval '1 month')::date - 1;
begin
  return query
  select s.id, s.name, coalesce(round(avg(x.cnt),1),0), count(*)::int
  from stores s
  join lateral (
    select a.person_id, (
      select count(distinct bd) from (
        select sh.business_date bd from shifts sh where sh.store_id=s.id and sh.person_id=a.person_id and sh.work='store' and sh.business_date between v_ms and v_me
        union select lh.business_date from labor_help lh where lh.from_store=s.id and lh.person_id=a.person_id and lh.business_date between v_ms and v_me
      ) d) cnt
    from assignments a
    where a.store_id=s.id and a.end_on is null
      and exists(select 1 from role_grants g where g.person_id=a.person_id and g.end_on is null and g.role='PART')
  ) x on x.cnt > 0
  where s.status<>'closed' and can_see_sales(s.id)
  group by s.id, s.name
  order by s.name;
end $$;
revoke execute on function shift_attendance_by_store(date) from public, anon; grant execute on function shift_attendance_by_store(date) to authenticated;

-- #1 notifications_due に shift_published を追加（アルバイトにも）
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

