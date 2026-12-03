-- =============================================================
-- DO'reS — 日報 v1 追加（代表 2026-12-03）
--  ① 記入欄に「働いた店舗」を入れる（助っ人など、所属と違う店で働いた日も記録できる）。
--     save_daily_report に p_store_id を足す（指定が無ければ今までどおり所属店）。
--  ② 記入欄に「業務内容」を足す（全員共通の項目）。
--  ③ 「働いた店舗」の担当（店長=その店/エリア長=その店のエリア/本部）は、
--     所属が違っても その社員の日報を読めるようにする（dr_sel に can_see_store を足す）。
--  ・適用済みは触らず、この新しい1本で足す。冪等。
-- =============================================================

-- ① 働いた店舗の選択肢（社員が選べるよう、自社の店を返す。所属以外も選べる）
create or replace function daily_report_stores()
returns table (id uuid, name text) language sql stable security definer set search_path = public, pg_temp as $$
  select s.id, s.name from stores s
  where s.tenant_id = current_tenant_id() and s.status <> 'closed'
  order by s.name;
$$;
grant execute on function daily_report_stores() to authenticated;

-- ② 業務内容を全員共通に足す（既存の会社に・新しい会社はseed関数で）
create or replace function dr_seed_items_for_tenant(p_tenant uuid)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  insert into daily_report_items (tenant_id, item_key, label, input_type, required, required_if_low, sort_order, min_rank_sort)
  select p_tenant, v.k, v.l, v.ty, v.req, v.rlow, v.so, null
  from (values
    ('work','業務内容','textarea', false, false, 0),
    ('good','良かったこと','textarea', false, false, 1),
    ('improve','改善すること','textarea', false, true, 2),
    ('tomorrow','明日やること','textarea', false, false, 3)
  ) as v(k,l,ty,req,rlow,so)
  where not exists (select 1 from daily_report_items i where i.tenant_id=p_tenant and i.item_key=v.k);
end $$;
do $$ declare t record; begin for t in select id from tenants loop perform dr_seed_items_for_tenant(t.id); end loop; end $$;

-- ① 書く関数を作り直し（p_store_id を追加・指定が無ければ所属店）。旧4引数は落とす。
drop function if exists save_daily_report(date, integer, jsonb, boolean);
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
  if exists (select 1 from daily_report_days_off where tenant_id=v_tenant and person_id=v_person and off_date=p_report_date) then
    raise exception 'この日は休みに登録されています'; end if;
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

-- 「その店の担当（管理職）」か＝is_mas / 店長(その店) / エリア長(その店のエリア) / FC(自社FC店)。
--   ※ 一般社員・アルバイトの「自分の所属店」は含めない（can_see_store との違い）。
create or replace function manages_store(p_store_id uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select
    is_mas()
    or exists (select 1 from role_grants g
       where g.person_id=current_person_id() and g.role='LEA' and g.scope='store'
         and g.scope_id=p_store_id and g.start_on<=current_date and g.end_on is null)
    or exists (select 1 from role_grants g join stores s on s.id=p_store_id
       where g.person_id=current_person_id() and g.role='AREA' and g.scope='area'
         and g.scope_id=s.area_id and g.start_on<=current_date and g.end_on is null)
    or exists (select 1 from role_grants g join stores s on s.id=p_store_id
       where g.person_id=current_person_id() and g.role='FC' and g.scope='company'
         and g.scope_id=s.company_id and s.operation_type='fc' and g.start_on<=current_date and g.end_on is null);
$$;
grant execute on function manages_store(uuid) to authenticated;

-- ③ 読む範囲を広げる：本人／見てよい人（所属）／働いた店舗の担当（管理職）
drop policy if exists dr_sel on daily_reports;
create policy dr_sel on daily_reports for select to authenticated
  using (tenant_id=current_tenant_id() and (person_id=current_person_id() or can_see_person(person_id) or (store_id is not null and manages_store(store_id))));
