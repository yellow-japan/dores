-- DO'reS 毎月の退職率。代表決定 2026-12-12。
--   退職率＝その月の退職者 ÷ 月初の在籍（%）。社員/アルバイト別。早期=入社3か月以内。
--   理由の内訳（退職の5理由）・平均在籍期間。退職日が無い人は率から除外。名前は出さない。
--   見られる範囲は人材と同じ（can_see_store）。計算はDB側。

-- 店舗の feature 子部品（新機能は全社 hidden で用意される＝yellowもhidden）
insert into features (key, name, description, stage, layer, current_version, sort_order, category, parent_key, requires_key) values
  ('store_turnover','退職率','今月/先月の退職率・12か月の推移・理由の内訳（社員/アルバイト別・名前は出さない）','planning','FUTURE','v1.0',215,'store','store_page',null)
on conflict (key) do update set name=excluded.name, description=excluded.description, category=excluded.category,
  layer=excluded.layer, parent_key=excluded.parent_key, requires_key=excluded.requires_key, sort_order=excluded.sort_order;

-- 1店・1か月・1区分の 在籍/退職/早期/在籍日数合計
create or replace function turnover_at(p_store uuid, p_ms date, p_kind text)
returns table(denom int, leavers int, early int, tenure_sum numeric)
language sql stable security definer set search_path = public, pg_temp as $$
  with me as (select (date_trunc('month', p_ms) + interval '1 month - 1 day')::date d)
  select
    (select count(distinct p.id)::int from people p
       where p.joined_on is not null and p.joined_on <= p_ms and (p.left_on is null or p.left_on >= p_ms)
         and exists (select 1 from assignments a where a.person_id=p.id and a.store_id=p_store and a.start_on<=p_ms and (a.end_on is null or a.end_on>=p_ms))
         and exists (select 1 from employment_history e where e.person_id=p.id and e.kind=p_kind and e.start_on<=p_ms and (e.end_on is null or e.end_on>=p_ms))),
    (select count(distinct p.id)::int from people p, me
       where p.employment_status='resigned' and p.left_on between p_ms and me.d
         and exists (select 1 from assignments a where a.person_id=p.id and a.store_id=p_store and a.start_on<=p.left_on and (a.end_on is null or a.end_on>=p.left_on))
         and exists (select 1 from employment_history e where e.person_id=p.id and e.kind=p_kind and e.start_on<=p.left_on and (e.end_on is null or e.end_on>=p.left_on))),
    (select count(distinct p.id)::int from people p, me
       where p.employment_status='resigned' and p.left_on between p_ms and me.d and p.joined_on is not null and (p.left_on - p.joined_on) <= 90
         and exists (select 1 from assignments a where a.person_id=p.id and a.store_id=p_store and a.start_on<=p.left_on and (a.end_on is null or a.end_on>=p.left_on))
         and exists (select 1 from employment_history e where e.person_id=p.id and e.kind=p_kind and e.start_on<=p.left_on and (e.end_on is null or e.end_on>=p.left_on))),
    (select coalesce(sum(p.left_on - p.joined_on),0)::numeric from people p, me
       where p.employment_status='resigned' and p.left_on between p_ms and me.d and p.joined_on is not null
         and exists (select 1 from assignments a where a.person_id=p.id and a.store_id=p_store and a.start_on<=p.left_on and (a.end_on is null or a.end_on>=p.left_on))
         and exists (select 1 from employment_history e where e.person_id=p.id and e.kind=p_kind and e.start_on<=p.left_on and (e.end_on is null or e.end_on>=p.left_on)));
$$;
grant execute on function turnover_at(uuid, date, text) to authenticated;

-- 店の12か月推移（区分別）。見られる範囲は人材と同じ。
create or replace function store_turnover_series(p_store uuid, p_months int default 12)
returns table(month date, kind text, denom int, leavers int, early int, avg_tenure numeric, rate numeric)
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v_cur date := date_trunc('month', (now() at time zone 'Asia/Tokyo')::date)::date; i int; k text; v record; m date;
begin
  if not can_see_store(p_store) then return; end if;
  i := p_months - 1;
  while i >= 0 loop
    m := (v_cur - (i || ' months')::interval)::date;
    foreach k in array array['employee','part_time'] loop
      select * into v from turnover_at(p_store, m, k);
      month := m; kind := k; denom := v.denom; leavers := v.leavers; early := v.early;
      avg_tenure := case when v.leavers > 0 then round(v.tenure_sum / v.leavers) else null end;
      rate := case when v.denom > 0 then round((v.leavers::numeric / v.denom) * 100, 1) else null end;
      return next;
    end loop;
    i := i - 1;
  end loop;
end $$;
grant execute on function store_turnover_series(uuid, int) to authenticated;

-- 店の理由の内訳（期間）。resignations.reason（無ければ unknown）。
create or replace function store_turnover_reasons(p_store uuid, p_from date, p_to date)
returns table(reason text, cnt int)
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(r.reason, 'unknown') as reason, count(*)::int
  from people p
  left join lateral (
    select reason from resignations rr where rr.person_id = p.id and rr.cancelled_at is null order by created_at desc limit 1
  ) r on true
  where can_see_store(p_store) and p.employment_status='resigned' and p.left_on between p_from and p_to
    and exists (select 1 from assignments a where a.person_id=p.id and a.store_id=p_store and a.start_on<=p.left_on and (a.end_on is null or a.end_on>=p.left_on))
  group by coalesce(r.reason, 'unknown');
$$;
grant execute on function store_turnover_reasons(uuid, date, date) to authenticated;

-- 人材分析：全社/エリア/店の12か月推移（区分指定）。見られる店だけ合算。
create or replace function turnover_series_scope(p_scope text, p_scope_id uuid, p_kind text, p_months int default 12)
returns table(month date, denom int, leavers int, rate numeric)
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v_cur date := date_trunc('month', (now() at time zone 'Asia/Tokyo')::date)::date; i int; m date; v_d int; v_l int; s record; t record;
begin
  i := p_months - 1;
  while i >= 0 loop
    m := (v_cur - (i || ' months')::interval)::date; v_d := 0; v_l := 0;
    for s in select st.id from stores st where st.tenant_id = current_acting_tenant_id()
       and (p_scope='all' or (p_scope='area' and st.area_id=p_scope_id) or (p_scope='store' and st.id=p_scope_id))
       and can_see_store(st.id) loop
      select * into t from turnover_at(s.id, m, p_kind);
      v_d := v_d + coalesce(t.denom,0); v_l := v_l + coalesce(t.leavers,0);
    end loop;
    month := m; denom := v_d; leavers := v_l; rate := case when v_d>0 then round((v_l::numeric/v_d)*100,1) else null end;
    return next;
    i := i - 1;
  end loop;
end $$;
grant execute on function turnover_series_scope(text, uuid, text, int) to authenticated;

-- 人材分析：店の並び（高い順）。ある月・区分。
create or replace function turnover_ranking(p_scope text, p_scope_id uuid, p_kind text, p_month date)
returns table(store_id uuid, store_name text, denom int, leavers int, rate numeric)
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare s record; t record;
begin
  for s in select st.id, st.name from stores st where st.tenant_id = current_acting_tenant_id()
     and (p_scope='all' or (p_scope='area' and st.area_id=p_scope_id) or (p_scope='store' and st.id=p_scope_id))
     and can_see_store(st.id) loop
    select * into t from turnover_at(s.id, p_month, p_kind);
    store_id := s.id; store_name := s.name; denom := t.denom; leavers := t.leavers;
    rate := case when t.denom>0 then round((t.leavers::numeric/t.denom)*100,1) else null end;
    return next;
  end loop;
end $$;
grant execute on function turnover_ranking(text, uuid, text, date) to authenticated;
