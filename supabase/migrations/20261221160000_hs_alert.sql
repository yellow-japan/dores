-- DO'reS 公開前チェック：働きすぎ（簡易版）をやめ、高校生（15〜18歳）のアラートに替える。代表 2026-12-18。
--  年齢は数字で出さない（「高校生」の印だけ）。生年月日は people_private にある人だけ判定。
create or replace function shift_publish_check(p_period uuid)
returns table(kind text, business_date date, detail text) language plpgsql stable security definer set search_path=public,pg_temp as $$
#variable_conflict use_column
declare v_store uuid; v_s date; v_e date;
begin
  select store_id, start_on, end_on into v_store, v_s, v_e from shift_periods where id=p_period;
  if v_store is null or not can_manage_store_staff(v_store) then raise exception '権限がありません'; end if;
  return query
  -- 1) 人数がたりない時間（組んだ人数＜必要人数・上書き込み）
  with d as (select gs::date bd from generate_series(v_s, v_e, interval '1 day') gs),
  st as (select * from shift_store_setting where store_id=v_store)
  select 'understaffed'::text, d.bd,
    (case when slot='lunch' then 'ランチ' else 'ディナー' end || ' 組み ' || cnt || '／必要 ' || needc)::text
  from d cross join lateral (values ('lunch'),('dinner')) sl(slot)
  cross join lateral (
    select (select count(distinct sh.person_id) from shifts sh, st where sh.store_id=v_store and sh.business_date=d.bd and sh.work='store'
              and ((sl.slot='lunch' and exists(select 1 from jsonb_array_elements(sh.segments) g where (g->>'start')::int<st.lunch_end and (g->>'end')::int>st.lunch_start))
                or (sl.slot='dinner' and exists(select 1 from jsonb_array_elements(sh.segments) g where (g->>'start')::int<st.dinner_end and (g->>'end')::int>st.dinner_start)))) cnt,
           shift_need_for(v_store, d.bd, sl.slot) needc
  ) x
  where needc > 0 and cnt < needc
  union all
  -- 2) 社員の休み希望の日にシフトがある
  select 'dayoff_conflict', o.business_date, (pe.display_name || ' は休み希望の日に入っています')::text
  from shift_day_off o join shifts sh on sh.store_id=v_store and sh.business_date=o.business_date and sh.person_id=o.person_id and sh.work='store'
  join people pe on pe.id=o.person_id
  where o.store_id=v_store and o.business_date between v_s and v_e
  union all
  -- 3) 18歳未満が22時以降（生年月日がある人だけ）
  select 'minor_night', sh.business_date, (pe.display_name || ' が22時以降に入っています（18歳未満）')::text
  from shifts sh join people_private pp on pp.person_id=sh.person_id join people pe on pe.id=sh.person_id
  where sh.store_id=v_store and sh.business_date between v_s and v_e and sh.work='store'
    and pp.birth_date is not null and pp.birth_date > (sh.business_date - interval '18 years')
    and exists(select 1 from jsonb_array_elements(sh.segments) g where (g->>'end')::int > 1320 or (g->>'start')::int < 300)
  union all
  -- 4) 高校生（15〜18歳）がシフトに入っている日（勤務時間・深夜に注意）
  select 'highschool', sh.business_date, (pe.display_name || ' は高校生です（勤務時間に注意）')::text
  from shifts sh join people_private pp on pp.person_id=sh.person_id join people pe on pe.id=sh.person_id
  where sh.store_id=v_store and sh.business_date between v_s and v_e and sh.work='store'
    and pp.birth_date is not null
    and pp.birth_date >  (sh.business_date - interval '18 years')
    and pp.birth_date <= (sh.business_date - interval '15 years')
  union all
  -- 5) 生年月日が無い人（18歳未満か分からない）
  select 'no_birthday', null::date, (pe.display_name)::text
  from (select distinct person_id from shifts where store_id=v_store and business_date between v_s and v_e and person_id is not null) sp
  join people pe on pe.id=sp.person_id
  where not exists(select 1 from people_private pp where pp.person_id=sp.person_id and pp.birth_date is not null)
  union all
  -- (おまけ) お願いで短い時間
  select 'by_request', sh.business_date, (pe.display_name || ' はお願いで短い時間です')::text
  from shifts sh join people pe on pe.id=sh.person_id
  where sh.store_id=v_store and sh.business_date between v_s and v_e and sh.by_request;
end $$;
revoke execute on function shift_publish_check(uuid) from public, anon; grant execute on function shift_publish_check(uuid) to authenticated;
