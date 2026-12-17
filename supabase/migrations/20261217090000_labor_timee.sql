-- DO'reS 人時売上シミュ：タイミーを別区分で登録。費用＝時給×時間×(1+手数料率)。時給・手数料は店の設定（本部）で開始日つきの履歴。代表 2026-12-17。
-- 区分＝DOS共通、値＝会社/店ごと(YOS)。保存は can_manage_store_staff（本部/SV/店長）、設定変更は本部だけ(is_mas)。

-- 1) タイミーの時給・手数料率の履歴（アルバイト時給 labor_wage と同じ仕組み）
create table if not exists labor_timee_setting (
  tenant_id      uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  store_id       uuid not null references stores(id) on delete cascade,
  effective_from date not null,
  hourly         numeric not null,                 -- タイミーの時給
  fee_rate       numeric not null default 0.30,    -- 手数料率（既定30%）
  created_by     uuid references people(id) on delete set null,
  created_at     timestamptz not null default now(),
  updated_by     uuid references people(id) on delete set null,
  updated_at     timestamptz not null default now(),
  primary key (store_id, effective_from)
);
alter table labor_timee_setting enable row level security;
drop policy if exists lts_sel on labor_timee_setting;
create policy lts_sel on labor_timee_setting for select to authenticated using (tenant_id = current_tenant_id() and can_see_sales(store_id));

-- 2) 日の置き場にタイミー費を別に持つ（PLの「タイミー」行の月合計の元）
alter table store_labor_daily add column if not exists timee_cost numeric;
comment on column store_labor_daily.timee_cost is 'その日のタイミー費（時給×時間×(1+手数料率)）。PLのタイミー行の参考に使う。';

-- 3) 本部だけ：タイミー設定を足す/直す（開始日つき・同じ開始日は上書き）
create or replace function set_labor_timee(p_store uuid, p_effective date, p_hourly numeric, p_fee numeric)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not is_mas() then raise exception 'タイミーの設定を変えられるのは本部だけです'; end if;
  if p_effective is null then raise exception '適用開始日を入れてください'; end if;
  if coalesce(p_hourly,0) <= 0 then raise exception 'タイミーの時給を入れてください'; end if;
  if not exists (select 1 from stores where id = p_store and tenant_id = current_tenant_id()) then raise exception 'その店は見つかりません'; end if;
  insert into labor_timee_setting (tenant_id, store_id, effective_from, hourly, fee_rate, created_by, updated_by)
    values (current_tenant_id(), p_store, p_effective, p_hourly, coalesce(p_fee,0.30), current_person_id(), current_person_id())
  on conflict (store_id, effective_from) do update set hourly=excluded.hourly, fee_rate=excluded.fee_rate, updated_by=current_person_id(), updated_at=now();
end $$;
revoke execute on function set_labor_timee(uuid,date,numeric,numeric) from public, anon;
grant execute on function set_labor_timee(uuid,date,numeric,numeric) to authenticated;

-- 4) 本部だけ：全店まとめて
create or replace function set_labor_timee_all(p_effective date, p_hourly numeric, p_fee numeric)
returns integer language plpgsql security definer set search_path = public, pg_temp as $$
declare r record; v_n integer := 0;
begin
  if not is_mas() then raise exception 'タイミーの設定を変えられるのは本部だけです'; end if;
  for r in select id from stores where tenant_id = current_tenant_id() loop
    perform set_labor_timee(r.id, p_effective, p_hourly, p_fee); v_n := v_n + 1;
  end loop;
  return v_n;
end $$;
revoke execute on function set_labor_timee_all(date,numeric,numeric) from public, anon;
grant execute on function set_labor_timee_all(date,numeric,numeric) to authenticated;

-- 5) 本部だけ：未来の開始日のものだけ消せる
create or replace function delete_labor_timee(p_store uuid, p_effective date)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare v_today date := (now() at time zone 'Asia/Tokyo')::date;
begin
  if not is_mas() then raise exception 'タイミーの設定を変えられるのは本部だけです'; end if;
  if p_effective <= v_today then raise exception '消せるのは未来の開始日の設定だけです'; end if;
  delete from labor_timee_setting where store_id = p_store and effective_from = p_effective;
end $$;
revoke execute on function delete_labor_timee(uuid,date) from public, anon;
grant execute on function delete_labor_timee(uuid,date) to authenticated;

-- 6) labor_compute：タイミー費を別に計算（時給×時間×(1+手数料率)）。時間は総労働時間・人時売上に入る。
create or replace function labor_compute(p_store uuid, p_date date, p_lines jsonb)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  s labor_store_setting%rowtype;
  v_weekend boolean; v_wage numeric; v_wd numeric; v_we numeric;
  v_tw numeric; v_tf numeric;
  v_total_min numeric := 0; v_part_cost numeric := 0; v_staff_cost numeric := 0; v_timee_cost numeric := 0;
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
             (l->>'start')::int as st, (l->>'end')::int as en
      from jsonb_array_elements(p_lines) l
    ),
    mins as ( select pkey, g as m from lines, generate_series(st, en - 1) g ),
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
      v_deduct := v_req - v_taken;
      v_net := rec.worked - v_deduct;
      v_total_min := v_total_min + v_net;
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
    'part_cost', v_part_cost, 'staff_cost', v_staff_cost, 'timee_cost', v_timee_cost,
    'labor_cost', v_part_cost + v_staff_cost + v_timee_cost,
    'warnings', v_warn, 'wage_weekday', v_wd, 'wage_weekend', v_we
  );
end $$;
grant execute on function labor_compute(uuid, date, jsonb) to authenticated;

-- 7) save_labor_plan：タイミー費も日の置き場に保存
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
      (v_calc->>'total_hours')::numeric, (v_calc->>'labor_cost')::numeric, (v_calc->>'part_cost')::numeric, (v_calc->>'staff_cost')::numeric,
      v_calc->'warnings', current_person_id())
  on conflict (store_id, business_date) do update set
    input_method=excluded.input_method, lines=excluded.lines, help_out=excluded.help_out,
    sales_mode=excluded.sales_mode, manual_sales=excluded.manual_sales,
    total_hours=excluded.total_hours, labor_cost=excluded.labor_cost, part_cost=excluded.part_cost, staff_cost=excluded.staff_cost,
    warnings=excluded.warnings, updated_at=now();

  insert into store_labor_daily (tenant_id, store_id, business_date, labor_hours, labor_cost, timee_cost)
    values (current_tenant_id(), p_store, p_date, (v_calc->>'total_hours')::numeric, (v_calc->>'labor_cost')::numeric, (v_calc->>'timee_cost')::numeric)
  on conflict (store_id, business_date) do update set labor_hours=excluded.labor_hours, labor_cost=excluded.labor_cost, timee_cost=excluded.timee_cost, updated_at=now();

  return v_calc;
end $$;
revoke execute on function save_labor_plan(uuid,date,jsonb,text,jsonb,text,numeric) from public, anon;
grant execute on function save_labor_plan(uuid,date,jsonb,text,jsonb,text,numeric) to authenticated;
