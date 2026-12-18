-- DO'reS シフト・タイムカードを「店ごと」に使い始められるように。区分DOS。代表 2026-12-18。
--  会社で「使える」＋店のスイッチ（use_shifts / use_timecard）の両方オンのときだけ出す。
--  出勤のお願い（shift_ask）の通知を追加（アルバイトにも届ける）。

-- 1) 店の設定にタイムカードのスイッチを足す
alter table shift_store_setting add column if not exists use_timecard boolean not null default false;

-- 2) 店の設定の保存（use_timecard も含める）。古い8引数版は落として9引数版に。
drop function if exists set_shift_store_setting(uuid,int,int,int,int,int,int,boolean);
create or replace function set_shift_store_setting(p_store uuid, p_ls int, p_le int, p_ds int, p_de int, p_da int, p_db int, p_use boolean, p_use_tc boolean)
returns void language plpgsql security definer set search_path=public,pg_temp as $$
begin
  if not can_manage_store_staff(p_store) then raise exception 'シフトの設定は店長以上・SV・本部だけです'; end if;
  insert into shift_store_setting (store_id, tenant_id, lunch_start, lunch_end, dinner_start, dinner_end, deadline_a_day, deadline_b_day, use_shifts, use_timecard, updated_by)
    values (p_store, current_tenant_id(), coalesce(p_ls,660), coalesce(p_le,840), coalesce(p_ds,1080), coalesce(p_de,1380), coalesce(p_da,20), coalesce(p_db,5), coalesce(p_use,false), coalesce(p_use_tc,false), current_person_id())
  on conflict (store_id) do update set lunch_start=excluded.lunch_start, lunch_end=excluded.lunch_end, dinner_start=excluded.dinner_start, dinner_end=excluded.dinner_end,
    deadline_a_day=excluded.deadline_a_day, deadline_b_day=excluded.deadline_b_day, use_shifts=excluded.use_shifts, use_timecard=excluded.use_timecard, updated_by=current_person_id(), updated_at=now();
end $$;
revoke execute on function set_shift_store_setting(uuid,int,int,int,int,int,int,boolean,boolean) from public, anon;
grant execute on function set_shift_store_setting(uuid,int,int,int,int,int,int,boolean,boolean) to authenticated;

-- 3) 通知の種類に shift_ask（出勤のお願い）を追加
create or replace function notification_default(p_type text, p_which text)
returns int language sql immutable set search_path = public, pg_temp as $$
  select case p_type
    when 'daily_missing'   then case p_which when 'hour' then 23 else 1 end
    when 'task_due'        then case p_which when 'hour' then 9  else 1 end
    when 'overdue_summary' then case p_which when 'hour' then 9  else 1 end
    when 'schedule'        then case p_which when 'hour' then 18 else 1 end
    when 'notice'          then case p_which when 'hour' then -1 else 1 end
    when 'report_comment'  then case p_which when 'hour' then -1 else 1 end
    when 'shift_deadline'  then case p_which when 'hour' then 18 else 1 end
    when 'shift_changed'   then case p_which when 'hour' then -1 else 1 end
    when 'shift_ask'       then case p_which when 'hour' then -1 else 1 end
    else case p_which when 'hour' then -1 else 1 end
  end;
$$;
grant execute on function notification_default(text,text) to authenticated;

create or replace function set_notification_enabled(p_type text, p_enabled boolean)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare v_tenant uuid := current_acting_tenant_id();
begin
  if not (is_mas() or is_platform_operator()) then raise exception '権限がありません（本部だけ）'; end if;
  if p_type not in ('daily_missing','task_due','overdue_summary','schedule','notice','report_comment','shift_deadline','shift_changed','shift_ask') then
    raise exception '不明な通知の種類です';
  end if;
  insert into notification_settings (tenant_id, type, hour, enabled, updated_by)
    values (v_tenant, p_type, notification_default(p_type, 'hour'), p_enabled, current_person_id())
  on conflict (tenant_id, type) do update
    set enabled = excluded.enabled, updated_by = current_person_id(), updated_at = now();
end $$;
revoke execute on function set_notification_enabled(text, boolean) from public, anon;
grant  execute on function set_notification_enabled(text, boolean) to authenticated;

create or replace function my_company_notification_settings()
returns table(type text, enabled boolean) language sql security definer set search_path = public, pg_temp as $$
  select t.type, coalesce(s.enabled, true) as enabled
  from (values ('daily_missing'),('task_due'),('overdue_summary'),('schedule'),('notice'),('report_comment'),('shift_deadline'),('shift_changed'),('shift_ask')) as t(type)
  left join notification_settings s on s.tenant_id = current_acting_tenant_id() and s.type = t.type
  where is_mas() or is_platform_operator();
$$;
grant execute on function my_company_notification_settings() to authenticated;

create or replace function my_notification_prefs()
returns table(type text, enabled boolean) language sql stable security definer set search_path = public, pg_temp as $$
  select t.type, coalesce(p.enabled, true) as enabled
  from (values ('daily_missing'),('task_due'),('overdue_summary'),('schedule'),('notice'),('report_comment'),('shift_deadline'),('shift_changed'),('shift_ask')) as t(type)
  left join notification_prefs p on p.person_id = current_person_id() and p.type = t.type;
$$;
grant execute on function my_notification_prefs() to authenticated;

insert into notification_settings (tenant_id, type, hour, enabled) values
  ('0000ffff-0000-0000-0000-000000000001','shift_ask', -1, true)
on conflict (tenant_id, type) do nothing;

-- 4) notifications_due：shift_* は店の use_shifts もオンのときだけ。shift_ask を追加。shift_* はアルバイトにも届ける。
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
    union all
    -- シフトの締切リマインド（店の use_shifts オンのときだけ・2日前/前日・未提出者）
    select sp.tenant_id, a.person_id, 'shift_deadline', sp.id::text || ':' || v_d::text,
      'シフトの提出', 'シフトの締切が近づいています（締切 ' || to_char(sp.submit_deadline,'MM/DD') || '）', '/shift'
    from shift_periods sp
    join shift_store_setting ss on ss.store_id = sp.store_id and ss.use_shifts
    join notification_settings s on s.tenant_id = sp.tenant_id and s.type='shift_deadline' and s.enabled and s.hour = v_h
    join assignments a on a.store_id = sp.store_id and a.end_on is null
    join people p on p.id = a.person_id and p.employment_status='active'
    where sp.status='collecting' and sp.submit_deadline in (v_d + 1, v_d + 2)
      and not exists (select 1 from shift_requests r where r.period_id=sp.id and r.person_id=a.person_id)
      and not exists (select 1 from shift_day_off o where o.period_id=sp.id and o.person_id=a.person_id)
    union all
    -- 公開後の変更（店の use_shifts オンのときだけ・本人へ）
    select cl.tenant_id, cl.person_id, 'shift_changed', cl.id::text,
      'シフトの変更', '公開中のシフトが変わりました（' || to_char(cl.business_date,'MM/DD') || '）', '/shift'
    from shift_change_log cl
    join shift_store_setting ss on ss.store_id = cl.store_id and ss.use_shifts
    join notification_settings s on s.tenant_id = cl.tenant_id and s.type='shift_changed' and s.enabled
    where cl.action='edit' and cl.person_id is not null and cl.at >= p_now - interval '36 hours'
    union all
    -- 出勤のお願い（店の use_shifts オンのときだけ・本人へ）
    select ask.tenant_id, ask.person_id, 'shift_ask', ask.id::text,
      '店長から出勤のお願い',
      to_char(ask.business_date,'MM/DD') || coalesce('　' || to_char((ask.start_min||' minutes')::interval, 'HH24:MI') || '〜' || to_char((ask.end_min||' minutes')::interval,'HH24:MI'), ''),
      '/shift'
    from shift_asks ask
    join shift_store_setting ss on ss.store_id = ask.store_id and ss.use_shifts
    join notification_settings s on s.tenant_id = ask.tenant_id and s.type='shift_ask' and s.enabled
    where ask.status='sent' and ask.created_at >= p_now - interval '36 hours'
  )
  select c.tenant_id, c.person_id, c.type, c.ref, c.title, c.body, c.url
  from cand c
  where c.person_id is not null
    and not exists (select 1 from notification_log l where l.person_id=c.person_id and l.type=c.type and l.ref=c.ref)
    -- アルバイト(PART)には shift_* だけ届ける（ほかは従来どおり社員だけ）
    and (c.type in ('shift_deadline','shift_changed','shift_ask')
         or not exists (select 1 from role_grants g where g.person_id=c.person_id and g.end_on is null and g.start_on<=v_d and g.role='PART'))
    -- 日報を書かない人（代表など）には「書き忘れ」を送らない
    and not (c.type='daily_missing' and exists (select 1 from people pp where pp.id=c.person_id and pp.daily_report_exempt));
end $$;
revoke execute on function notifications_due(timestamptz) from public, anon, authenticated;
grant  execute on function notifications_due(timestamptz) to service_role;
