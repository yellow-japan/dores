-- DO'reS 人時売上シミュ：仕事の種類（店舗勤務／ミーティング／採用／会議）。代表 2026-12-19。
--  人時売上の「時間」は店舗勤務だけ。ミーティング・採用・会議は人件費には入れるが人時売上の時間には入れない。
--  休憩は店舗勤務から先に引く（足りない分だけ、ミーティング→採用→会議から）。
--  らくしふの印の種類語（MTG/面接 等）で自動振り分け。区分＝CORE、値＝店ごと(YOS)。種類語の変更は本部だけ。

-- 1) 店の設定に「種類の言葉」。既定：ミーティング=MTG/ミーティング、採用=面接/採用、会議=会議。
alter table labor_store_setting add column if not exists rk_work_words jsonb not null
  default '{"meeting":["MTG","ミーティング"],"recruit":["面接","採用"],"conference":["会議"]}'::jsonb;
comment on column labor_store_setting.rk_work_words is 'らくしふの印がこの言葉なら、その種類の勤務として取り込む（人件費に入る・人時売上の時間には入らない）。本部が設定。';

-- 2) 「外す言葉」の既定から MTG・面接 を外す（本部・研修だけ）。既存の店からも MTG・面接 を取り除く（種類へ移ったため）。
alter table labor_store_setting alter column rk_exclude_words set default array['本部','研修'];
update labor_store_setting
  set rk_exclude_words = coalesce((select array_agg(w) from unnest(rk_exclude_words) w where w not in ('MTG','面接')), '{}')
  where rk_exclude_words && array['MTG','面接'];

-- 3) 本部だけ：種類の言葉を設定
create or replace function set_labor_work_words(p_store uuid, p_words jsonb)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not is_mas() then raise exception '種類の言葉を変えられるのは本部だけです'; end if;
  insert into labor_store_setting (tenant_id, store_id, rk_work_words, updated_by)
    values (current_tenant_id(), p_store, coalesce(p_words, '{}'::jsonb), current_person_id())
  on conflict (store_id) do update set rk_work_words = coalesce(p_words, '{}'::jsonb), updated_by = current_person_id(), updated_at = now();
end $$;
revoke execute on function set_labor_work_words(uuid, jsonb) from public, anon;
grant execute on function set_labor_work_words(uuid, jsonb) to authenticated;

-- 4) 計算エンジン：work（仕事の種類）で時間を分ける。人件費は全部、人時売上の時間は店舗勤務だけ。休憩は店舗から先に。
create or replace function labor_compute(p_store uuid, p_date date, p_lines jsonb)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  s labor_store_setting%rowtype;
  v_weekend boolean; v_wage numeric; v_wd numeric; v_we numeric;
  v_tw numeric; v_tf numeric;
  v_total_min numeric := 0; v_part_cost numeric := 0; v_staff_cost numeric := 0; v_timee_cost numeric := 0;
  v_store_min numeric := 0; v_meet_min numeric := 0; v_rec_min numeric := 0; v_conf_min numeric := 0;
  v_warn jsonb := '[]'::jsonb; rec record;
begin
  select * into s from labor_store_setting where store_id = p_store;
  if not found then
    s.part_wage_weekday := 1100; s.part_wage_weekend := 1200; s.night_mult := 1.25;
    s.staff_coef := 1.0; s.part_coef := 1.0; s.break_threshold_h := 6; s.break_minutes := 60;
    s.staff_monthly := null; s.staff_count := null; s.biz_days := 26;
  end if;
  v_weekend := extract(dow from p_date)::int in (0,6) or exists (select 1 from holidays h where h.holiday_date = p_date);

  select part_wage_weekday, part_wage_weekend into v_wd, v_we
    from labor_wage where store_id = p_store and effective_from <= p_date order by effective_from desc limit 1;
  if not found then v_wd := coalesce(s.part_wage_weekday, 1100); v_we := coalesce(s.part_wage_weekend, 1200); end if;
  v_wage := (case when v_weekend then v_we else v_wd end) * coalesce(s.part_coef, 1.0);

  select hourly, fee_rate into v_tw, v_tf
    from labor_timee_setting where store_id = p_store and effective_from <= p_date order by effective_from desc limit 1;
  if not found then v_tw := null; v_tf := 0.30; end if;

  for rec in
    with lines as (
      select coalesce(l->>'gid', l->>'person_id', l->>'name') as pkey,
             coalesce(l->>'name','') as nm, coalesce(l->>'kind','part') as kind,
             coalesce(l->>'work','store') as work,
             (l->>'start')::int as st, (l->>'end')::int as en
      from jsonb_array_elements(p_lines) l
    ),
    mins as ( select pkey, g as m, work from lines, generate_series(st, en - 1) g ),
    mins2 as ( -- 1分ごとに仕事の種類を1つ決める（store>meeting>recruit>conference 優先）
      select pkey, m,
        case when bool_or(work='store') then 'store'
             when bool_or(work='meeting') then 'meeting'
             when bool_or(work='recruit') then 'recruit'
             when bool_or(work='conference') then 'conference'
             else 'store' end as work
      from mins group by pkey, m
    ),
    per as (
      select pkey, count(*) worked,
             count(*) filter (where (m % 1440) >= 1320 or (m % 1440) < 300) night,
             min(m) mn, max(m) mx,
             count(*) filter (where work='store') store_min,
             count(*) filter (where work='meeting') meet_min,
             count(*) filter (where work='recruit') rec_min,
             count(*) filter (where work='conference') conf_min
      from mins2 group by pkey
    ),
    raw as ( select pkey, max(nm) nm, max(kind) kind, sum(en-st) raw_min from lines group by pkey )
    select p.pkey, r.nm, r.kind, p.worked, p.night, p.mn, p.mx, r.raw_min, p.store_min, p.meet_min, p.rec_min, p.conf_min
    from per p join raw r on r.pkey = p.pkey
  loop
    declare v_span int := rec.mx - rec.mn + 1; v_gap int; v_req int; v_taken int; v_deduct int; v_net numeric;
            v_d int; v_sn int; v_mn int; v_rn int; v_cn int; v_t int;
    begin
      v_gap := v_span - rec.worked;
      v_req := case when rec.worked > s.break_threshold_h*60 then s.break_minutes else 0 end;
      v_taken := least(v_gap, v_req);
      v_deduct := v_req - v_taken;
      v_net := rec.worked - v_deduct;
      v_total_min := v_total_min + v_net;
      -- 休憩を店舗→ミーティング→採用→会議の順に引く
      v_d := v_deduct; v_sn := rec.store_min; v_mn := rec.meet_min; v_rn := rec.rec_min; v_cn := rec.conf_min;
      v_t := least(v_d, v_sn); v_sn := v_sn - v_t; v_d := v_d - v_t;
      v_t := least(v_d, v_mn); v_mn := v_mn - v_t; v_d := v_d - v_t;
      v_t := least(v_d, v_rn); v_rn := v_rn - v_t; v_d := v_d - v_t;
      v_t := least(v_d, v_cn); v_cn := v_cn - v_t; v_d := v_d - v_t;
      v_store_min := v_store_min + v_sn; v_meet_min := v_meet_min + v_mn; v_rec_min := v_rec_min + v_rn; v_conf_min := v_conf_min + v_cn;
      if rec.kind in ('part','helpin') then
        v_part_cost := v_part_cost + v_wage * (v_net/60.0) + v_wage * (coalesce(s.night_mult,1.25)-1) * (rec.night/60.0);
      elsif rec.kind = 'timee' and v_tw is not null then
        v_timee_cost := v_timee_cost + v_tw * (v_net/60.0) * (1 + coalesce(v_tf,0.30));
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
  v_part_cost := round(v_part_cost); v_timee_cost := round(v_timee_cost);

  return jsonb_build_object(
    'total_hours', round((v_total_min/60.0)::numeric, 2),
    'store_hours', round((v_store_min/60.0)::numeric, 2),
    'other_hours', jsonb_build_object('meeting', round((v_meet_min/60.0)::numeric,2), 'recruit', round((v_rec_min/60.0)::numeric,2), 'conference', round((v_conf_min/60.0)::numeric,2)),
    'part_cost', v_part_cost, 'staff_cost', v_staff_cost, 'timee_cost', v_timee_cost,
    'labor_cost', v_part_cost + v_staff_cost + v_timee_cost,
    'warnings', v_warn, 'wage_weekday', v_wd, 'wage_weekend', v_we
  );
end $$;
grant execute on function labor_compute(uuid, date, jsonb) to authenticated;

-- 5) 保存：人時売上の「時間」は店舗勤務だけ（store_hours）を labor_plan.total_hours と store_labor_daily.labor_hours に入れる。
create or replace function save_labor_plan(
  p_store uuid, p_date date, p_lines jsonb, p_input_method text, p_help_out jsonb,
  p_sales_mode text, p_manual_sales numeric
) returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare v_calc jsonb;
begin
  if not can_manage_store_staff(p_store) then raise exception 'シフトを直せるのは店長以上・SV・本部だけです'; end if;
  v_calc := labor_compute(p_store, p_date, coalesce(p_lines,'[]'::jsonb));

  insert into labor_plan (tenant_id, store_id, business_date, input_method, lines, help_out, sales_mode, manual_sales,
    total_hours, labor_cost, part_cost, staff_cost, warnings, created_by)
    values (current_tenant_id(), p_store, p_date,
      coalesce(p_input_method,'manual'), coalesce(p_lines,'[]'::jsonb), coalesce(p_help_out,'[]'::jsonb),
      coalesce(p_sales_mode,'target'), p_manual_sales,
      (v_calc->>'store_hours')::numeric, (v_calc->>'labor_cost')::numeric, (v_calc->>'part_cost')::numeric, (v_calc->>'staff_cost')::numeric,
      v_calc->'warnings', current_person_id())
  on conflict (store_id, business_date) do update set
    input_method=excluded.input_method, lines=excluded.lines, help_out=excluded.help_out,
    sales_mode=excluded.sales_mode, manual_sales=excluded.manual_sales,
    total_hours=excluded.total_hours, labor_cost=excluded.labor_cost, part_cost=excluded.part_cost, staff_cost=excluded.staff_cost,
    warnings=excluded.warnings, updated_at=now();

  insert into store_labor_daily (tenant_id, store_id, business_date, labor_hours, labor_cost, timee_cost)
    values (current_tenant_id(), p_store, p_date, (v_calc->>'store_hours')::numeric, (v_calc->>'labor_cost')::numeric, (v_calc->>'timee_cost')::numeric)
  on conflict (store_id, business_date) do update set labor_hours=excluded.labor_hours, labor_cost=excluded.labor_cost, timee_cost=excluded.timee_cost, updated_at=now();

  perform labor_sync_help(p_store, p_date, coalesce(p_help_out,'[]'::jsonb));
  return v_calc;
end $$;
revoke execute on function save_labor_plan(uuid,date,jsonb,text,jsonb,text,numeric) from public, anon;
grant execute on function save_labor_plan(uuid,date,jsonb,text,jsonb,text,numeric) to authenticated;

-- 6) ヘルプ反映も店舗勤務の時間（store_hours）で保存する（ヘルプは店舗勤務なので store_hours=total だが整合のため合わせる）。
create or replace function labor_sync_help(p_from uuid, p_date date, p_help jsonb)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_tag text := 'help:' || p_from::text;
  v_ten uuid := current_tenant_id();
  ts uuid; v_keep jsonb; v_add jsonb; v_lines jsonb; v_calc jsonb; v_exists boolean;
begin
  if not can_manage_store_staff(p_from) then raise exception 'ヘルプを反映できるのは店長以上・SV・本部だけです'; end if;
  for ts in
    select distinct x from (
      select (h->>'to_store')::uuid x from jsonb_array_elements(coalesce(p_help,'[]'::jsonb)) h where h->>'to_store' is not null
      union
      select lp.store_id from labor_plan lp where lp.business_date = p_date and lp.tenant_id = v_ten
        and exists (select 1 from jsonb_array_elements(lp.lines) l where l->>'source' = v_tag)
    ) q where x is not null and x <> p_from
  loop
    select coalesce(jsonb_agg(l), '[]'::jsonb) into v_keep
      from labor_plan lp, jsonb_array_elements(lp.lines) l
      where lp.store_id = ts and lp.business_date = p_date and lp.tenant_id = v_ten and coalesce(l->>'source','') <> v_tag;
    v_keep := coalesce(v_keep, '[]'::jsonb);
    select coalesce(jsonb_agg(jsonb_build_object(
             'gid', coalesce(h->>'person_id', 'help:'||p_from::text||':'||(h->>'name')),
             'person_id', h->>'person_id', 'name', coalesce(h->>'name',''),
             'kind', case when h->>'kind' = 'staff' then 'helpstaff' else 'helpin' end,
             'start', (h->>'start')::int, 'end', (h->>'end')::int,
             'work', 'store', 'from_store', p_from::text, 'source', v_tag
           )), '[]'::jsonb) into v_add
      from jsonb_array_elements(coalesce(p_help,'[]'::jsonb)) h
      where (h->>'to_store')::uuid = ts;
    v_lines := v_keep || coalesce(v_add, '[]'::jsonb);
    v_calc := labor_compute(ts, p_date, v_lines);

    select exists(select 1 from labor_plan where store_id = ts and business_date = p_date) into v_exists;
    if v_exists then
      update labor_plan set lines = v_lines,
        total_hours = (v_calc->>'store_hours')::numeric, labor_cost = (v_calc->>'labor_cost')::numeric,
        part_cost = (v_calc->>'part_cost')::numeric, staff_cost = (v_calc->>'staff_cost')::numeric,
        warnings = v_calc->'warnings', updated_at = now()
      where store_id = ts and business_date = p_date;
    else
      insert into labor_plan (tenant_id, store_id, business_date, input_method, lines, help_out, sales_mode, manual_sales,
        total_hours, labor_cost, part_cost, staff_cost, warnings, created_by)
      values (v_ten, ts, p_date, 'manual', v_lines, '[]'::jsonb, 'target', null,
        (v_calc->>'store_hours')::numeric, (v_calc->>'labor_cost')::numeric, (v_calc->>'part_cost')::numeric, (v_calc->>'staff_cost')::numeric,
        v_calc->'warnings', current_person_id());
    end if;

    insert into store_labor_daily (tenant_id, store_id, business_date, labor_hours, labor_cost, timee_cost)
      values (v_ten, ts, p_date, (v_calc->>'store_hours')::numeric, (v_calc->>'labor_cost')::numeric, (v_calc->>'timee_cost')::numeric)
    on conflict (store_id, business_date) do update set labor_hours=excluded.labor_hours, labor_cost=excluded.labor_cost, timee_cost=excluded.timee_cost, updated_at=now();
  end loop;
end $$;
revoke execute on function labor_sync_help(uuid, date, jsonb) from public, anon;
grant execute on function labor_sync_help(uuid, date, jsonb) to authenticated;
