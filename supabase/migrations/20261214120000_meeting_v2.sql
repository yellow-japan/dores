-- DO'reS 店舗ミーティングシートの改善 v2。代表決定 2026-12-14。
--  ・参加者欄をやめる（participants 列は残すが使わない）。
--  ・自動の数字（保存時の値をシートに残す）。見られない人には出さない。
--  ・やること→店舗タスク、次の回で進み具合。営業後の引き継ぎ→翌日の営業前の上に。
--  ・本部/SV/マネージャーのコメント→書いた人に通知（受信箱）。
--  ・既定ひな形（本部が画面で入れ直せる）。記入済み/まだの一覧。

-- 保存時の自動の数字（スナップショット）
alter table meeting_note add column if not exists metrics jsonb not null default '{}'::jsonb;

-- 1) 自動の数字（can_see_sales が無い人には出さない）。p_asof＝そのシートの日付。
create or replace function meeting_metrics(p_store uuid, p_asof date)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  v_y date := p_asof - 1;                               -- 昨日
  v_ms date := date_trunc('month', p_asof)::date;       -- 今月
  v_lm date := (date_trunc('month', p_asof) - interval '1 month')::date;  -- 先月頭
  v_lme date := (date_trunc('month', p_asof) - interval '1 day')::date;   -- 先月末
  v_lpy_s date := (v_lm - interval '1 year')::date; v_lpy_e date := (v_lme - interval '1 year')::date;
  f record;
  v_ys numeric; v_yg int;
  v_la numeric; v_lb numeric; v_lpy numeric; v_lg int;
  v_den_e int; v_lv_e int; v_den_p int; v_lv_p int; v_den int; v_lv int;
begin
  if not can_see_sales(p_store) then return jsonb_build_object('visible', false); end if;

  select net_sales, guests into v_ys, v_yg from store_daily_sales where store_id=p_store and business_date=v_y;
  select * into f from store_sales_forecast(p_store, v_ms);

  select coalesce(sum(net_sales),0), coalesce(sum(guests),0) into v_la, v_lg
    from store_daily_sales where store_id=p_store and business_date between v_lm and v_lme;
  select sales_budget into v_lb from store_budget where store_id=p_store and store_budget.month=v_lm;
  select coalesce(sum(net_sales),0) into v_lpy
    from store_daily_sales where store_id=p_store and business_date between v_lpy_s and v_lpy_e;
  -- 先月の退職率（社員＋アルバイト合算）
  select denom, leavers into v_den_e, v_lv_e from turnover_at(p_store, v_lm, 'employee');
  select denom, leavers into v_den_p, v_lv_p from turnover_at(p_store, v_lm, 'part_time');
  v_den := coalesce(v_den_e,0)+coalesce(v_den_p,0); v_lv := coalesce(v_lv_e,0)+coalesce(v_lv_p,0);

  return jsonb_build_object(
    'visible', true,
    'y_date', v_y, 'y_sales', v_ys, 'y_guests', v_yg,
    'y_aov', case when coalesce(v_yg,0)>0 then round(v_ys/v_yg) else null end,
    'm_actual', f.actual_sales, 'm_forecast', f.forecast_sales,
    'm_budget_rate', case when coalesce(f.budget,0)>0 then round((f.forecast_sales/f.budget)*100) else null end,
    'm_needed_daily', nullif(f.needed_daily,0), 'm_through', f.through_date,
    'l_month', to_char(v_lm,'YYYY-MM'),
    'l_actual', v_la,
    'l_budget_rate', case when coalesce(v_lb,0)>0 then round((v_la/v_lb)*100) else null end,
    'l_prevyear_rate', case when coalesce(v_lpy,0)>0 then round((v_la/v_lpy)*100) else null end,
    'l_guests', v_lg, 'l_aov', case when coalesce(v_lg,0)>0 then round(v_la/v_lg) else null end,
    'l_turnover_rate', case when v_den>0 then round((v_lv::numeric/v_den)*100,1) else null end
  );
end $$;
grant execute on function meeting_metrics(uuid, date) to authenticated;

-- 2) 保存（metrics も残す）。参加者は残すが既定空。
drop function if exists save_meeting_note(uuid,uuid,uuid,uuid,text,timestamptz,text,jsonb,text,jsonb);
create function save_meeting_note(
  p_id uuid, p_type uuid, p_store uuid, p_dept uuid, p_title text, p_held_at timestamptz,
  p_status text, p_answers jsonb, p_decisions text, p_participants jsonb, p_metrics jsonb default '{}'::jsonb
) returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare v_id uuid; v_old meeting_note%rowtype;
begin
  if p_store is null and p_dept is null then raise exception '店か部署を指定してください'; end if;
  if not can_write_meeting(p_type, p_store, p_dept) then raise exception '権限がありません'; end if;

  if p_id is not null then
    select * into v_old from meeting_note where id = p_id and tenant_id = current_tenant_id();
    if not found then raise exception 'そのシートは見つかりません'; end if;
    insert into meeting_note_edit (tenant_id, note_id, edited_by, snapshot)
      values (current_tenant_id(), p_id, current_person_id(),
              jsonb_build_object('title',v_old.title,'answers',v_old.answers,'decisions',v_old.decisions,
                                 'participants',v_old.participants,'status',v_old.status,'held_at',v_old.held_at,'metrics',v_old.metrics));
    update meeting_note set
      type_id=p_type, store_id=p_store, department_id=p_dept, title=p_title,
      held_at=coalesce(p_held_at, held_at), status=case when p_status='final' then 'final' else 'draft' end,
      answers=coalesce(p_answers,'{}'::jsonb), decisions=p_decisions,
      metrics=case when p_metrics is null or p_metrics='{}'::jsonb then v_old.metrics else p_metrics end,
      updated_at=now()
    where id=p_id returning id into v_id;
  else
    insert into meeting_note (tenant_id, type_id, store_id, department_id, title, held_at, status, answers, decisions, participants, metrics, created_by)
      values (current_tenant_id(), p_type, p_store, p_dept, p_title, coalesce(p_held_at,now()),
              case when p_status='final' then 'final' else 'draft' end,
              coalesce(p_answers,'{}'::jsonb), p_decisions, '[]'::jsonb, coalesce(p_metrics,'{}'::jsonb), current_person_id())
    returning id into v_id;
  end if;
  return v_id;
end $$;
revoke execute on function save_meeting_note(uuid,uuid,uuid,uuid,text,timestamptz,text,jsonb,text,jsonb,jsonb) from public, anon;
grant execute on function save_meeting_note(uuid,uuid,uuid,uuid,text,timestamptz,text,jsonb,text,jsonb,jsonb) to authenticated;

-- 3) やること→店舗タスク（ミーティングを書ける人なら作れる＝can_write_meeting を満たす）。
create or replace function add_meeting_todo(p_note uuid, p_text text, p_assignee uuid, p_due date)
returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare v_note meeting_note%rowtype; v_id uuid; v_comp uuid;
begin
  select * into v_note from meeting_note where id=p_note and tenant_id=current_tenant_id();
  if not found then raise exception 'シートが見つかりません'; end if;
  if v_note.store_id is null then raise exception '店のミーティングだけタスクにできます'; end if;
  if not can_write_meeting(v_note.type_id, v_note.store_id, v_note.department_id) then raise exception '権限がありません'; end if;
  if coalesce(btrim(p_text),'')='' then raise exception 'やることを入れてください'; end if;
  if p_assignee is not null and not is_employee_now(p_assignee) then
    -- 担当は店の人なら誰でも可（アルバイト含む）。is_employee_now でなくても所属していればOK。
    if not exists (select 1 from assignments a where a.person_id=p_assignee and a.store_id=v_note.store_id and a.end_on is null) then
      raise exception '担当はその店の人から選んでください';
    end if;
  end if;
  insert into tasks (tenant_id, kind, title, due_on, assignee_person_id, store_id, created_by, source_meeting_id)
    values (current_tenant_id(), 'store', btrim(p_text), p_due, p_assignee, v_note.store_id, current_person_id(), p_note)
    returning id into v_id;
  return v_id;
end $$;
revoke execute on function add_meeting_todo(uuid,text,uuid,date) from public, anon;
grant execute on function add_meeting_todo(uuid,text,uuid,date) to authenticated;

-- 4) 前回のやることの進み具合（同じ店・同じ種類の直近の確定シートのタスク）。
create or replace function meeting_prev_progress(p_store uuid, p_type uuid)
returns table(task_id uuid, title text, status text, due_on date, overdue boolean, assignee text, note_held timestamptz)
language sql stable security definer set search_path = public, pg_temp as $$
  with prev as (
    select id, held_at from meeting_note
    where tenant_id=current_tenant_id() and store_id=p_store and type_id=p_type and status='final'
    order by held_at desc limit 1
  )
  select t.id, t.title, t.status, t.due_on,
         (t.status<>'done' and t.due_on is not null and t.due_on < (now() at time zone 'Asia/Tokyo')::date),
         pe.display_name, p.held_at
  from prev p join tasks t on t.source_meeting_id = p.id
  left join people pe on pe.id = t.assignee_person_id
  where can_see_sales(p_store)
  order by t.status, t.due_on nulls last;
$$;
grant execute on function meeting_prev_progress(uuid, uuid) to authenticated;

-- 5) 営業後の「明日に引き継ぐこと」→ 翌日の営業前の上に。直近(過去36時間)の営業後(final)の handover。
create or replace function meeting_handover(p_store uuid)
returns table(held_at timestamptz, handover text)
language sql stable security definer set search_path = public, pg_temp as $$
  select mn.held_at, mn.answers->>'handover'
  from meeting_note mn join meeting_type mt on mt.id=mn.type_id
  where mn.tenant_id=current_tenant_id() and mn.store_id=p_store and mt.code='post_shift'
    and mn.status='final' and can_see_sales(p_store)
    and coalesce(nullif(btrim(mn.answers->>'handover'),''),'') <> ''
    and mn.held_at >= now() - interval '36 hours'
  order by mn.held_at desc limit 1;
$$;
grant execute on function meeting_handover(uuid) to authenticated;

-- 6) 前回の内容を呼び出す（同じ店・同じ種類の直近の確定シートの答え）。
create or replace function meeting_prev_answers(p_store uuid, p_type uuid)
returns jsonb language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(answers,'{}'::jsonb) from meeting_note
  where tenant_id=current_tenant_id() and store_id=p_store and type_id=p_type and status='final'
    and can_view_meeting_note(store_id, department_id, type_id)
  order by held_at desc limit 1;
$$;
grant execute on function meeting_prev_answers(uuid, uuid) to authenticated;

-- 7) コメント（本部・SV・マネージャー）＋ 書いた人に通知（受信箱）。
create table if not exists meeting_note_comment (
  id         uuid primary key default gen_random_uuid(),
  tenant_id  uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  note_id    uuid not null references meeting_note(id) on delete cascade,
  body       text not null,
  author_person_id uuid references people(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists idx_mncomment on meeting_note_comment (tenant_id, note_id, created_at);
alter table meeting_note_comment enable row level security;
drop policy if exists mnc_sel on meeting_note_comment;
create policy mnc_sel on meeting_note_comment for select to authenticated
  using (tenant_id=current_tenant_id()
     and exists (select 1 from meeting_note mn where mn.id=note_id and can_view_meeting_note(mn.store_id, mn.department_id, mn.type_id)));

-- コメントできるのは 本部・SV・マネージャー（my_access_level>=5）
create or replace function add_meeting_comment(p_note uuid, p_body text)
returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare v_note meeting_note%rowtype; v_id uuid;
begin
  if my_access_level() < 5 then raise exception 'コメントできるのは本部・SV・マネージャーだけです'; end if;
  select * into v_note from meeting_note where id=p_note and tenant_id=current_tenant_id();
  if not found then raise exception 'シートが見つかりません'; end if;
  if coalesce(btrim(p_body),'')='' then raise exception 'コメントを入れてください'; end if;

  insert into meeting_note_comment (tenant_id, note_id, body, author_person_id)
    values (current_tenant_id(), p_note, btrim(p_body), current_person_id()) returning id into v_id;

  -- 書いた人に通知（受信箱）。自分のコメントには通知しない。アルバイトは書けない人なので対象外。
  if v_note.created_by is not null and v_note.created_by <> current_person_id() then
    insert into notification_log (tenant_id, person_id, type, ref, title, body)
      values (current_tenant_id(), v_note.created_by, 'meeting_comment', v_id::text,
              'ミーティングにコメント', 'あなたのミーティングシートにコメントがつきました')
    on conflict (person_id, type, ref) do nothing;
  end if;
  return v_id;
end $$;
revoke execute on function add_meeting_comment(uuid,text) from public, anon;
grant execute on function add_meeting_comment(uuid,text) to authenticated;

-- 受信箱のバッジに meeting_comment を足す
create or replace function notif_badge_types()
returns text[] language sql immutable set search_path = public, pg_temp as $$
  select array['notice','task_due','report_comment','meeting_comment']::text[];
$$;

-- 8) 記入済み/まだ（全店一覧の印）。今日の営業前/営業後、今月の店舗ミーティング。見られる店だけ。
create or replace function store_meeting_status(p_date date)
returns table(store_id uuid, pre_done boolean, post_done boolean, month_store_done boolean)
language sql stable security definer set search_path = public, pg_temp as $$
  select st.id,
    exists (select 1 from meeting_note mn join meeting_type mt on mt.id=mn.type_id
            where mn.store_id=st.id and mt.code='pre_shift' and mn.status='final'
              and (mn.held_at at time zone 'Asia/Tokyo')::date = p_date),
    exists (select 1 from meeting_note mn join meeting_type mt on mt.id=mn.type_id
            where mn.store_id=st.id and mt.code='post_shift' and mn.status='final'
              and (mn.held_at at time zone 'Asia/Tokyo')::date = p_date),
    exists (select 1 from meeting_note mn join meeting_type mt on mt.id=mn.type_id
            where mn.store_id=st.id and mt.code='store_meeting' and mn.status='final'
              and date_trunc('month',(mn.held_at at time zone 'Asia/Tokyo')::date) = date_trunc('month', p_date))
  from stores st
  where st.tenant_id=current_acting_tenant_id() and st.status<>'closed' and can_see_sales(st.id);
$$;
grant execute on function store_meeting_status(date) to authenticated;

-- 9) 既定のひな形に入れ直す（本部）。項目に型(type)を付ける。本物の店名は書かない。
--    type: short(短文)/long(長文)/select(選択)/money(金額)/todo(やること)/auto(自動の数字)
create or replace function reset_meeting_templates()
returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not is_mas() then raise exception '本部だけが入れ直せます'; end if;

  perform set_meeting_type('pre_shift','営業前ミーティング',1,'topdreamer','all',
    jsonb_build_array(
      jsonb_build_object('key','auto_pre','label','今の数字','type','auto','metrics', jsonb_build_array('y_sales','m_forecast','m_budget_rate','m_needed_daily')),
      jsonb_build_object('key','goal','label','今日の目標売上','type','money','default_metric','m_needed_daily'),
      jsonb_build_object('key','focus','label','今日いちばん意識すること','type','short'),
      jsonb_build_object('key','reservation','label','予約・団体・注意点','type','long'),
      jsonb_build_object('key','share','label','共有すること','type','long')
    ), true);

  perform set_meeting_type('post_shift','営業後ミーティング',2,'topdreamer','all',
    jsonb_build_array(
      jsonb_build_object('key','goal_hit','label','今日の目標に届いたか','type','select','options', jsonb_build_array('届いた','届かなかった')),
      jsonb_build_object('key','goal_note','label','ひとこと','type','short'),
      jsonb_build_object('key','good','label','良かったこと（チームとして）','type','long'),
      jsonb_build_object('key','fix','label','直すこと（チームとして）','type','long'),
      jsonb_build_object('key','handover','label','明日に引き継ぐこと','type','long')
    ), true);

  perform set_meeting_type('store_meeting','店舗ミーティング（月1）',3,'staff','decisions',
    jsonb_build_array(
      jsonb_build_object('key','auto_month','label','先月の数字','type','auto','metrics', jsonb_build_array('l_actual','l_budget_rate','l_prevyear_rate','l_guests','l_aov','l_turnover_rate')),
      jsonb_build_object('key','review','label','先月の振り返り（良かったこと／課題）','type','long'),
      jsonb_build_object('key','theme','label','今月の目標とテーマ','type','long'),
      jsonb_build_object('key','todo','label','取り組み（3つまで）','type','todo'),
      jsonb_build_object('key','people','label','人のこと（採用・育成）','type','long'),
      jsonb_build_object('key','to_hq','label','本部への相談','type','long')
    ), true);
end $$;
revoke execute on function reset_meeting_templates() from public, anon;
grant execute on function reset_meeting_templates() to authenticated;
