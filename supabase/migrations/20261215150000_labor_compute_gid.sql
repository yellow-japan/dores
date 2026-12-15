-- DO'reS 人時売上シミュ：重なり・休憩の判定を「名前」ではなく「行（gid＝人ID/行ID）」単位にする。代表決定 2026-12-15。
-- これまで coalesce(person_id, name) でまとめていたため、「名前なし」の行どうしが同じ人に合体し、
-- 勤務分の重複除去や重なり警告が誤っていた。lines の各要素に入れた gid でまとめる（無ければ従来どおり person_id→name）。
create or replace function labor_compute(p_store uuid, p_date date, p_lines jsonb)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  s labor_store_setting%rowtype;
  v_weekend boolean; v_wage numeric;
  v_total_min numeric := 0; v_part_cost numeric := 0; v_staff_cost numeric := 0;
  v_warn jsonb := '[]'::jsonb;
  rec record;
begin
  select * into s from labor_store_setting where store_id = p_store;
  if not found then
    s.part_wage_weekday := 1100; s.part_wage_weekend := 1200; s.night_mult := 1.25;
    s.staff_coef := 1.0; s.part_coef := 1.0; s.break_threshold_h := 6; s.break_minutes := 60;
    s.staff_monthly := null; s.staff_count := null; s.biz_days := 26;
  end if;
  v_weekend := extract(dow from p_date)::int in (0,6) or exists (select 1 from holidays h where h.holiday_date = p_date);
  v_wage := (case when v_weekend then s.part_wage_weekend else s.part_wage_weekday end) * coalesce(s.part_coef,1.0);

  -- 行(gid)ごとに：勤務分(重なりは1回)・深夜分・休憩控除・重なり/休憩の警告
  for rec in
    with lines as (
      select coalesce(l->>'gid', l->>'person_id', l->>'name') as pkey,
             coalesce(l->>'name','') as nm,
             coalesce(l->>'kind','part') as kind,
             (l->>'start')::int as st, (l->>'end')::int as en
      from jsonb_array_elements(p_lines) l
    ),
    mins as ( -- gidごとに覆っている「分」(重なり除去)
      select pkey, g as m
      from lines, generate_series(st, en - 1) g
    ),
    per as (
      select pkey, count(distinct m) worked,
             count(distinct m) filter (where (m % 1440) >= 1320 or (m % 1440) < 300) night,
             min(m) mn, max(m) mx
      from mins group by pkey
    ),
    raw as ( select pkey, max(nm) nm, max(kind) kind, sum(en-st) raw_min from lines group by pkey )
    select p.pkey, r.nm, r.kind, p.worked, p.night, p.mn, p.mx, r.raw_min
    from per p join raw r on r.pkey = p.pkey
  loop
    declare v_span int := rec.mx - rec.mn + 1; v_gap int; v_req int; v_taken int; v_deduct int; v_net numeric;
    begin
      v_gap := v_span - rec.worked;
      v_req := case when rec.worked > s.break_threshold_h*60 then s.break_minutes else 0 end;
      v_taken := least(v_gap, v_req);
      v_deduct := v_req - v_taken;      -- 空き(中抜け)で足りていれば引かない
      v_net := rec.worked - v_deduct;

      v_total_min := v_total_min + v_net;

      if rec.kind in ('part','helpin') then
        v_part_cost := v_part_cost + v_wage * (v_net/60.0) + v_wage * (coalesce(s.night_mult,1.25)-1) * (rec.night/60.0);
      end if;

      if rec.worked > s.break_threshold_h*60 and v_deduct = 0 and v_gap < v_req then
        v_warn := v_warn || jsonb_build_object('person', rec.nm, 'gid', rec.pkey, 'type', 'break');
      end if;
      if rec.raw_min > rec.worked then
        v_warn := v_warn || jsonb_build_object('person', rec.nm, 'gid', rec.pkey, 'type', 'overlap');
      end if;
    end;
  end loop;

  if coalesce(s.staff_monthly,0) > 0 and coalesce(s.staff_count,0) > 0 and coalesce(s.biz_days,0) > 0 then
    v_staff_cost := round(s.staff_monthly * s.staff_count * coalesce(s.staff_coef,1.0) / s.biz_days);
  end if;
  v_part_cost := round(v_part_cost);

  return jsonb_build_object(
    'total_hours', round((v_total_min/60.0)::numeric, 2),
    'part_cost', v_part_cost, 'staff_cost', v_staff_cost, 'labor_cost', v_part_cost + v_staff_cost,
    'warnings', v_warn
  );
end $$;
grant execute on function labor_compute(uuid, date, jsonb) to authenticated;
