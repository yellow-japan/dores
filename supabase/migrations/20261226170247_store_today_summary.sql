-- DO'reS 店舗ページ「今日」（store-page-today）。代表 2026-12-26。区分DOS。
--  今日タブで新しく出すもの（今日の売上の日割り・今日のシフト・やることの中身）を、1回の呼び出しでまとめて返す。
--  見られる人の決まりはこの関数の中で守る（画面で隠すだけにしない）：
--    売上（今日の予算・目標・昨日の実績）＝ can_see_sales（社員以上）
--    今日のシフト ＝ 店長以上（can_manage_store_staff）は いつも。社員・アルバイト（その店の人）は公開ずみのシフトだけ
--    やること：タスク＝社員以上。打刻の確かめること・日報まだ・ライブラリー未読＝店長以上だけ
--  シフト・タイムカード・ライブラリー・タスク・日報の表と関数は読むだけ（変えない）。

-- 1時間ごとの「同時にいる人数の最少」（15分ごとに数えて、その1時間の中で一番少ない人数）。shift_day_coverage と同じ数え方。
create or replace function store_today_hours(p_store uuid, p_date date, p_from int, p_to int)
returns table(h int, have int, need int) language sql stable security definer set search_path=public,pg_temp as $$
  with st as (select coalesce(s.lunch_start,660) ls, coalesce(s.lunch_end,840) le, coalesce(s.dinner_start,1080) ds, coalesce(s.dinner_end,1380) de
              from (select 1) one left join shift_store_setting s on s.store_id=p_store),
  seg as (
    select (e->>'start')::int s, (e->>'end')::int en from shifts sh, jsonb_array_elements(sh.segments) e
      where sh.store_id=p_store and sh.work='store' and sh.business_date=p_date
    union all
    select (e->>'start')::int, (e->>'end')::int from labor_help lh, jsonb_array_elements(lh.segments) e
      where lh.to_store=p_store and lh.business_date=p_date
  ),
  grid as (select g, g/60 hh from generate_series(p_from, greatest(p_from, p_to-15), 15) g where p_to > p_from),
  cov as (select hh, (select count(*) from seg where seg.s <= grid.g and seg.en > grid.g)::int c from grid)
  select cov.hh, min(cov.c)::int,
    (select case when cov.hh*60 >= st.ls and cov.hh*60 < st.le then shift_need_for(p_store, p_date, 'lunch')
                 when cov.hh*60 >= st.ds and cov.hh*60 < st.de then shift_need_for(p_store, p_date, 'dinner')
                 else null end from st)
  from cov group by cov.hh order by cov.hh;
$$;
comment on function store_today_hours(uuid,date,int,int) is '店のその日の1時間ごとの人数（同時にいる最少）と必要人数（ランチ・ディナーの時間帯だけ）';
revoke execute on function store_today_hours(uuid,date,int,int) from public, anon, authenticated;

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
    n := (select count(distinct a.person_id) from assignments a join people pe on pe.id=a.person_id
          where a.store_id=p_store and a.end_on is null and pe.employment_status='active' and not pe.daily_report_exempt
            and exists (select 1 from role_grants g where g.person_id=pe.id and g.end_on is null and g.start_on<=v_y and g.role in ('MEM','LEA'))
            and not exists (select 1 from daily_reports d where d.person_id=pe.id and d.report_date=v_y)
            and not exists (select 1 from daily_report_days_off o where o.person_id=pe.id and o.off_date=v_y));
    if n > 0 then
      v_todo := v_todo || jsonb_build_object('kind', 'report', 'title', '昨日の日報がまだの人 '||n||'人', 'sub', '日報', 'href', '/report', 'count', n);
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
