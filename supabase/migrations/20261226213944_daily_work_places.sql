-- DO'reS 日報の「働いた場所」を、所属以外の店・オフィス・1日に複数の店から選べるようにする。代表 2026-12-26。
--  ・daily_reports.worked_store_ids（働いた店・いくつでも・選んだ順）と worked_office（オフィスで働いた）を足す。
--  ・store_id は今までどおり「最初に選んだ店」（一覧の店名・店ごとの読み方はそのまま使える）。オフィスだけの日は null。
--  ・働いた店の店長・エリア長は、所属が違ってもその日報を読める（前は1店だけ→選んだ店ぜんぶ）。
--  ・提出率の数え方は変えない（所属で数える）。冪等。

-- 1) 列
alter table daily_reports add column if not exists worked_store_ids uuid[] not null default '{}';
alter table daily_reports add column if not exists worked_office boolean not null default false;
comment on column daily_reports.worked_store_ids is '働いた店（いくつでも・所属以外も・選んだ順）。store_id はこの1つめ';
comment on column daily_reports.worked_office is 'オフィス（本部）で働いた';
update daily_reports set worked_store_ids = array[store_id] where store_id is not null and worked_store_ids = '{}';
create index if not exists idx_dr_worked_stores on daily_reports using gin (worked_store_ids);

-- 2) 保存（引数を足すので、前の5つの版は落として作り直す）
drop function if exists save_daily_report(date, integer, jsonb, boolean, uuid);
create or replace function save_daily_report(
  p_report_date date,
  p_quality integer,
  p_answers jsonb,
  p_submit boolean,
  p_store_id uuid default null,
  p_store_ids uuid[] default null,   -- 働いた店（いくつでも・所属以外も）。null なら p_store_id か所属店
  p_office boolean default null      -- オフィス（本部）で働いた
) returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_person uuid := current_person_id();
  v_tenant uuid := current_tenant_id();
  v_backfill int; v_started date; v_today date := dr_jst_today();
  v_store uuid; v_stores uuid[]; v_office boolean := coalesce(p_office, false); v_report daily_reports%rowtype; v_rid uuid;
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
  -- 働いた場所：店（いくつでも・自社の店だけ・選んだ順）とオフィス。何も選ばなければ所属店。
  if p_store_ids is not null then
    select coalesce(array_agg(x.sid order by x.ord), '{}') into v_stores
      from (select distinct on (u.sid) u.sid, u.ord from unnest(p_store_ids) with ordinality u(sid, ord)
             join stores s on s.id = u.sid and s.tenant_id = v_tenant order by u.sid, u.ord) x;
  elsif p_store_id is not null and exists (select 1 from stores where id=p_store_id and tenant_id=v_tenant) then
    v_stores := array[p_store_id];
  end if;
  if coalesce(array_length(v_stores, 1), 0) = 0 and not v_office then
    select array[store_id] into v_stores from assignments
     where person_id=v_person and store_id is not null and end_on is null
     order by case when assignment_type='primary' then 0 else 1 end limit 1;
  end if;
  v_stores := coalesce(v_stores, '{}');
  v_store := v_stores[1];

  select * into v_report from daily_reports where tenant_id=v_tenant and person_id=v_person and report_date=p_report_date;
  if v_report.id is null then
    insert into daily_reports (tenant_id, person_id, store_id, worked_store_ids, worked_office, report_date, status, quality, last_edited_at)
      values (v_tenant, v_person, v_store, v_stores, v_office, p_report_date, case when p_submit then 'submitted' else 'draft' end, p_quality, now())
      returning id into v_rid;
  else
    v_rid := v_report.id;
    if v_report.status='submitted' then
      insert into daily_report_revisions (report_id, edited_by, snapshot)
      values (v_rid, v_person, jsonb_build_object(
        'status', v_report.status, 'quality', v_report.quality, 'store_id', v_report.store_id,
        'worked_store_ids', v_report.worked_store_ids, 'worked_office', v_report.worked_office,
        'answers', coalesce((select jsonb_agg(jsonb_build_object('item_id',a.item_id,'value',a.value_text)) from daily_report_answers a where a.report_id=v_rid),'[]'::jsonb)));
    end if;
    update daily_reports set
      quality = p_quality,
      store_id = v_store,
      worked_store_ids = v_stores,
      worked_office = v_office,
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
revoke execute on function save_daily_report(date,integer,jsonb,boolean,uuid,uuid[],boolean) from public, anon;
grant execute on function save_daily_report(date,integer,jsonb,boolean,uuid,uuid[],boolean) to authenticated;
comment on function save_daily_report(date,integer,jsonb,boolean,uuid,uuid[],boolean) is
  '日報を保存（下書き or 提出）。本人だけ・今日から7日前まで。働いた場所は p_store_ids（店・いくつでも・所属以外も）と p_office（オフィス）。何も選ばなければ所属店。休みに登録した日に出したら休みは取り消す。';

-- 3) 読める人：働いた店のどれかの担当（店長・エリア長・本部）も読める
drop policy if exists dr_sel on daily_reports;
create policy dr_sel on daily_reports for select to authenticated
  using (tenant_id=current_tenant_id() and (person_id=current_person_id() or can_see_person(person_id)
         or (store_id is not null and manages_store(store_id))
         or exists (select 1 from unnest(worked_store_ids) ws(sid) where manages_store(ws.sid))));
