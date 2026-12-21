-- DO'reS 大人数対応：索引追加・shift_day_coverage の高速化・人材一覧RLSの1回化。代表 2026-12-21。区分CORE。
--  （dores-dev の架空2,400人・3か月で測定し、0.5秒を超えた所を直す。結果は同条件で測り直す。）

-- =============================================================
-- 1) 索引（店＋業務日で引く所が Seq Scan だった）
-- =============================================================
create index if not exists idx_shift_requests_store_date on shift_requests (store_id, business_date);
create index if not exists idx_shift_change_log_store_date on shift_change_log (store_id, business_date);

-- =============================================================
-- 2) shift_day_coverage を1パスで（日ごと×4回スキャンをやめる）。返り値・意味は同じ。
--    ランチ/ディナーを15分で区切り、組んだ(built=店舗勤務シフト＋来るヘルプ)・希望(wish) の「同時最少/最多」。
-- =============================================================
create or replace function shift_day_coverage(p_store uuid, p_start date, p_end date)
returns table(business_date date,
  built_lunch_min int, built_lunch_max int, built_dinner_min int, built_dinner_max int,
  wish_lunch_min int, wish_lunch_max int, wish_dinner_min int, wish_dinner_max int,
  need_lunch int, need_dinner int)
language plpgsql stable security definer set search_path=public,pg_temp as $$
declare s shift_store_setting%rowtype;
begin
  if not (shift_is_member(p_store) or can_see_sales(p_store)) then raise exception '権限がありません'; end if;
  select * into s from shift_store_setting where store_id=p_store;
  if not found then s.lunch_start:=660; s.lunch_end:=840; s.dinner_start:=1080; s.dinner_end:=1380; end if;
  return query
  with ivl as (
    select sh.business_date d, 'built'::text k, (seg->>'start')::int st, (seg->>'end')::int en
      from shifts sh cross join lateral jsonb_array_elements(sh.segments) seg
      where sh.store_id=p_store and sh.work='store' and sh.business_date between p_start and p_end
    union all
    select lh.business_date, 'built', (seg->>'start')::int, (seg->>'end')::int
      from labor_help lh cross join lateral jsonb_array_elements(lh.segments) seg
      where lh.to_store=p_store and lh.business_date between p_start and p_end
    union all
    select sr.business_date, 'wish', sr.start_min, sr.end_min
      from shift_requests sr
      where sr.store_id=p_store and sr.business_date between p_start and p_end
  ),
  slots(slot, ws, we) as (values ('lunch', s.lunch_start, s.lunch_end), ('dinner', s.dinner_start, s.dinner_end)),
  grid as (
    select d::date gd, sl.slot, g
    from generate_series(p_start, p_end, interval '1 day') d
    cross join slots sl
    cross join lateral generate_series(sl.ws, greatest(sl.ws, sl.we-15), 15) g
    where sl.we > sl.ws
  ),
  cov as (
    select grid.gd, grid.slot,
      count(*) filter (where ivl.k='built') built_c,
      count(*) filter (where ivl.k='wish')  wish_c
    from grid left join ivl on ivl.d=grid.gd and ivl.st <= grid.g and ivl.en > grid.g
    group by grid.gd, grid.slot, grid.g
  ),
  agg as (
    select gd, slot, min(built_c)::int bmin, max(built_c)::int bmax, min(wish_c)::int wmin, max(wish_c)::int wmax
    from cov group by gd, slot
  )
  select dd::date,
    coalesce(bl.bmin,0), coalesce(bl.bmax,0), coalesce(bdn.bmin,0), coalesce(bdn.bmax,0),
    coalesce(bl.wmin,0), coalesce(bl.wmax,0), coalesce(bdn.wmin,0), coalesce(bdn.wmax,0),
    shift_need_for(p_store, dd::date, 'lunch'), shift_need_for(p_store, dd::date, 'dinner')
  from generate_series(p_start, p_end, interval '1 day') dd
  left join agg bl  on bl.gd=dd::date  and bl.slot='lunch'
  left join agg bdn on bdn.gd=dd::date and bdn.slot='dinner'
  order by dd;
end $$;
revoke execute on function shift_day_coverage(uuid,date,date) from public, anon;
grant execute on function shift_day_coverage(uuid,date,date) to authenticated;

-- =============================================================
-- 3) 人材一覧の RLS を1回化（本部は is_mas を1回だけ評価して素通り。結果は同じ）
--    tenant/is_mas/cross_tenant を (select …) にして行ごとの関数呼び出しを無くす。
-- =============================================================
drop policy if exists people_sel on people;
create policy people_sel on people for select to authenticated
  using (
    tenant_id = (select current_acting_tenant_id())
    and ( (select is_mas()) or (select is_acting_cross_tenant()) or can_see_person(id) )
  );
