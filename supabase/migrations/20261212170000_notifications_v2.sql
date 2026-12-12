-- DO'reS 通知の方針変更（代表決定 2026-12-12）
--   ・本人の種類ごとON/OFF（notification_prefs）は使わない（全部オン扱い）。
--   ・区分アルバイト（PART）には通知を送らない。
--   ・会社ごとのON/OFF（本部）は従来どおり有効。

-- 区分アルバイト(PART)か（本人指定）
create or replace function is_part_person(p_person uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select exists (
    select 1 from role_grants g
    where g.person_id = p_person and g.end_on is null and g.start_on <= current_date and g.role = 'PART'
  );
$$;
grant execute on function is_part_person(uuid) to authenticated, service_role;

-- 自分が区分アルバイトか（画面の出し分け用）
create or replace function am_i_part()
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select is_part_person(current_person_id());
$$;
grant execute on function am_i_part() to authenticated;

-- 「いま送る分」v2：本人OFFは見ない／区分アルバイト(PART)は全種類から外す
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
  if v_h < 7 then return; end if;  -- 夜中は送らない

  return query
  with cand(tenant_id, person_id, type, ref, title, body, url) as (
    -- 1) 日報の書き忘れ（決まった時刻）：社員で今日の日報が無い・休みでない
    select p.tenant_id, p.id, 'daily_missing'::text, v_d::text,
      '日報の書き忘れ'::text, '今日の日報がまだです（締切 25時）'::text, '/'::text
    from people p
    join notification_settings s on s.tenant_id = p.tenant_id and s.type='daily_missing' and s.enabled and s.hour = v_h
    where p.employment_status='active'
      and exists (select 1 from role_grants g where g.person_id=p.id and g.end_on is null and g.start_on<=v_d and g.role in ('MEM','LEA','AREA','MGR','MAS'))
      and not exists (select 1 from daily_reports r where r.person_id=p.id and r.report_date=v_d)
      and not exists (select 1 from daily_report_days_off o where o.person_id=p.id and o.off_date=v_d)

    union all
    -- 2) タスクの期限（決まった時刻）：個人タスクで今日期限 or 昨日期限で未完了 → 担当者
    select t.tenant_id, t.assignee_person_id, 'task_due', t.id::text,
      'タスクの期限', t.title || '（' || case when t.due_on=v_d then '今日が期限' else '期限切れ' end || '）', '/tasks'
    from tasks t
    join notification_settings s on s.tenant_id = t.tenant_id and s.type='task_due' and s.enabled and s.hour = v_h
    where t.kind='personal' and t.assignee_person_id is not null and t.status<>'done'
      and (t.due_on = v_d or t.due_on = v_yes)

    union all
    -- 3) 期限切れのまとめ（決まった時刻）：店長・SV・本部に 範囲の期限切れ件数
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
    -- 4) お知らせ（出来事）：公開済み（直近36h）→ 対象者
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
    -- 5) 予定（決まった時刻・前日）：明日の単発イベント → 対象者（v1は all/person/store/area）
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
    -- 6) 日報へのコメント（出来事）：直近36h → 日報の書き手（本人以外から）
    select c.tenant_id, dr.person_id, 'report_comment', c.id::text, '日報へのコメント', '日報にコメントがつきました', '/report'
    from daily_report_comments c
    join daily_reports dr on dr.id = c.report_id
    join notification_settings s on s.tenant_id = c.tenant_id and s.type='report_comment' and s.enabled
    where c.author_person_id <> dr.person_id and c.created_at >= p_now - interval '36 hours'
  )
  select c.tenant_id, c.person_id, c.type, c.ref, c.title, c.body, c.url
  from cand c
  where c.person_id is not null
    -- 二重送信を防ぐ
    and not exists (select 1 from notification_log l where l.person_id=c.person_id and l.type=c.type and l.ref=c.ref)
    -- 区分アルバイト(PART)には送らない（本人OFF=notification_prefs は見ない＝全部オン扱い）
    and not exists (select 1 from role_grants g where g.person_id=c.person_id and g.end_on is null and g.start_on<=v_d and g.role='PART');
end $$;
revoke execute on function notifications_due(timestamptz) from public, anon, authenticated;
grant  execute on function notifications_due(timestamptz) to service_role;
