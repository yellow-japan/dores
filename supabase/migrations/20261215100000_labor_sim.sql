-- DO'reS 人時売上シミュレーター v1（土台：置き場・店の設定・計算エンジン・機能登録）。代表決定 2026-12-14〜15。
--  計算ルールはポータル(GAS)の人件費シミュレーターを正とする：
--   深夜割増 1.25（22:00-翌5:00）／24時こえOK（26:00=1560分）／15分単位／休憩6h超で60分（シフトの空きが足りれば引かない=中抜け）
--   同じ人の重なりは二重に数えない／社員費＝月給×人数×係数÷営業日数（1日割り・フラット）。個人の時給は持たない。
--  結果は store_labor_daily（総労働時間・人件費）に入れ、売上管理・全店一覧の人時売上はここから出す。

-- store_labor_daily に人件費を足す（売上管理で用意済み・総労働時間はある）
alter table store_labor_daily add column if not exists labor_cost numeric;

-- 1) 機能を登録（お店と数字・段階=開発中。新機能トリガで全社 hidden＝yellowも出さない）
insert into features (key, name, description, stage, layer, current_version, sort_order, category, parent_key, requires_key) values
  ('labor_sim','人時売上シミュレーター','シフトと売上から人時売上・総労働時間・人件費・人件費率を出す','developing','FUTURE','v1.0',240,'store','store_page',null)
on conflict (key) do update set name=excluded.name, description=excluded.description, category=excluded.category,
  layer=excluded.layer, parent_key=excluded.parent_key, requires_key=excluded.requires_key, sort_order=excluded.sort_order;

-- 2) 店の設定（本部・店長以上が直せる）。個人の給与は持たない。
create table if not exists labor_store_setting (
  tenant_id        uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  store_id         uuid primary key references stores(id) on delete cascade,
  part_wage_weekday numeric not null default 1100,  -- アルバイト平均時給（平日）
  part_wage_weekend numeric not null default 1200,  -- アルバイト平均時給（土日祝）
  night_mult        numeric not null default 1.25,  -- 深夜割増（22-5時）
  staff_monthly     numeric,                        -- 社員の平均月給
  staff_count       integer,                        -- 社員の人数
  staff_coef        numeric not null default 1.0,   -- 社員費係数
  part_coef         numeric not null default 1.0,   -- アルバイト費係数
  break_threshold_h numeric not null default 6,     -- この時間を超えたら休憩
  break_minutes     integer not null default 60,    -- 休憩（分）
  open_min          integer not null default 600,   -- 営業開始（分・10:00）
  close_min         integer not null default 1380,  -- 営業終了（分・23:00。翌日は+1440）
  biz_days          integer not null default 26,    -- 月の営業日数（社員費の1日割り用）
  updated_by        uuid references people(id) on delete set null,
  updated_at        timestamptz not null default now()
);
alter table labor_store_setting enable row level security;
drop policy if exists lss_sel on labor_store_setting;
create policy lss_sel on labor_store_setting for select to authenticated using (tenant_id=current_tenant_id() and can_see_sales(store_id));

create or replace function set_labor_store_setting(
  p_store uuid, p_wd numeric, p_we numeric, p_night numeric, p_staff_monthly numeric, p_staff_count integer,
  p_staff_coef numeric, p_part_coef numeric, p_break_h numeric, p_break_min integer, p_open integer, p_close integer, p_biz_days integer
) returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not can_manage_store_staff(p_store) then raise exception '設定を直せるのは店長以上・SV・本部だけです'; end if;
  insert into labor_store_setting (tenant_id, store_id, part_wage_weekday, part_wage_weekend, night_mult, staff_monthly, staff_count,
    staff_coef, part_coef, break_threshold_h, break_minutes, open_min, close_min, biz_days, updated_by)
    values (current_tenant_id(), p_store, coalesce(p_wd,1100), coalesce(p_we,1200), coalesce(p_night,1.25), p_staff_monthly, p_staff_count,
      coalesce(p_staff_coef,1.0), coalesce(p_part_coef,1.0), coalesce(p_break_h,6), coalesce(p_break_min,60),
      coalesce(p_open,600), coalesce(p_close,1380), coalesce(p_biz_days,26), current_person_id())
  on conflict (store_id) do update set
    part_wage_weekday=excluded.part_wage_weekday, part_wage_weekend=excluded.part_wage_weekend, night_mult=excluded.night_mult,
    staff_monthly=excluded.staff_monthly, staff_count=excluded.staff_count, staff_coef=excluded.staff_coef, part_coef=excluded.part_coef,
    break_threshold_h=excluded.break_threshold_h, break_minutes=excluded.break_minutes, open_min=excluded.open_min, close_min=excluded.close_min,
    biz_days=excluded.biz_days, updated_by=current_person_id(), updated_at=now();
end $$;
revoke execute on function set_labor_store_setting(uuid,numeric,numeric,numeric,numeric,integer,numeric,numeric,numeric,integer,integer,integer,integer) from public, anon;
grant execute on function set_labor_store_setting(uuid,numeric,numeric,numeric,numeric,integer,numeric,numeric,numeric,integer,integer,integer,integer) to authenticated;

-- 3) シフトの置き場（店×日）。中抜け＝1人が複数行。入れ方：rakushifu_paste / manual / 将来 dores_shift。
create table if not exists labor_plan (
  tenant_id     uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  store_id      uuid not null references stores(id) on delete restrict,
  business_date date not null,
  input_method  text not null default 'manual' check (input_method in ('manual','rakushifu_paste','dores_shift')),
  lines         jsonb not null default '[]'::jsonb,  -- [{person_id?,name,kind:part|staff|helpin,start,end,brk,position?,from_store?}]（start/endは分・24時超可）
  help_out      jsonb not null default '[]'::jsonb,  -- 外した他店ヘルプの記録
  sales_mode    text not null default 'target' check (sales_mode in ('target','budget','recent','actual','manual')),
  manual_sales  numeric,
  total_hours   numeric, labor_cost numeric, part_cost numeric, staff_cost numeric,
  warnings      jsonb not null default '[]'::jsonb,
  created_by    uuid references people(id) on delete set null,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  primary key (store_id, business_date)
);
alter table labor_plan enable row level security;
drop policy if exists lp_sel on labor_plan;
create policy lp_sel on labor_plan for select to authenticated using (tenant_id=current_tenant_id() and can_see_sales(store_id));

-- 4) 計算エンジン：シフト行から 総労働時間・人件費・警告 を出す（純計算・保存しない）。
create or replace function labor_compute(p_store uuid, p_date date, p_lines jsonb)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  s labor_store_setting%rowtype;
  v_weekend boolean; v_wage numeric;
  v_total_min numeric := 0; v_part_cost numeric := 0; v_staff_cost numeric := 0;
  v_warn jsonb := '[]'::jsonb;
  pk text; rec record;
begin
  select * into s from labor_store_setting where store_id = p_store;
  if not found then
    s.part_wage_weekday := 1100; s.part_wage_weekend := 1200; s.night_mult := 1.25;
    s.staff_coef := 1.0; s.part_coef := 1.0; s.break_threshold_h := 6; s.break_minutes := 60;
    s.staff_monthly := null; s.staff_count := null; s.biz_days := 26;
  end if;
  v_weekend := extract(dow from p_date)::int in (0,6) or exists (select 1 from holidays h where h.holiday_date = p_date);
  v_wage := (case when v_weekend then s.part_wage_weekend else s.part_wage_weekday end) * coalesce(s.part_coef,1.0);

  -- 人ごとに：勤務分(重なりは1回)・深夜分・休憩控除・重なり/休憩の警告
  for rec in
    with lines as (
      select row_number() over () rn,
             coalesce(l->>'person_id', l->>'name') as pkey,
             coalesce(l->>'name','') as nm,
             coalesce(l->>'kind','part') as kind,
             (l->>'start')::int as st, (l->>'end')::int as en
      from jsonb_array_elements(p_lines) l
    ),
    mins as ( -- 人ごとに覆っている「分」(重なり除去)
      select pkey, nm, kind, g as m
      from lines, generate_series(st, en - 1) g
    ),
    per as (
      select pkey, max(nm) nm, max(kind) kind,
             count(distinct m) worked,
             count(distinct m) filter (where (m % 1440) >= 1320 or (m % 1440) < 300) night,
             min(m) mn, max(m) mx,
             sum(case when true then 0 else 0 end) z
      from mins group by pkey
    ),
    raw as ( select pkey, sum(en-st) raw_min from lines group by pkey )
    select p.pkey, p.nm, p.kind, p.worked, p.night, p.mn, p.mx, r.raw_min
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
        -- 通常分＋深夜割増分（深夜は休憩で減らさない簡便版）
        v_part_cost := v_part_cost + v_wage * (v_net/60.0) + v_wage * (coalesce(s.night_mult,1.25)-1) * (rec.night/60.0);
      end if;

      -- 警告：休憩が足りない（基準超なのに実質休憩0）／重なり（生の合計＞勤務分）
      if rec.worked > s.break_threshold_h*60 and v_deduct = 0 and v_gap < v_req then
        v_warn := v_warn || jsonb_build_object('person', rec.nm, 'type', 'break');
      end if;
      if rec.raw_min > rec.worked then
        v_warn := v_warn || jsonb_build_object('person', rec.nm, 'type', 'overlap');
      end if;
    end;
  end loop;

  -- 社員費（1日割り・フラット）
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

-- 5) 売上 A/B/C/実際（日ごと）。A=目標 B=予算 C=直近4週同曜日平均 実際=ダイニー。
create or replace function labor_day_sales(p_store uuid, p_date date)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v_t numeric; v_b numeric; v_c numeric; v_a numeric; v_dow int;
begin
  if not can_see_sales(p_store) then return jsonb_build_object('visible', false); end if;
  select amount into v_t from store_target_daily where store_id=p_store and business_date=p_date;
  select amount into v_b from store_budget_daily where store_id=p_store and business_date=p_date;
  select net_sales into v_a from store_daily_sales where store_id=p_store and business_date=p_date;
  v_dow := case when exists (select 1 from holidays h where h.holiday_date=p_date) then 0 else extract(dow from p_date)::int end;
  select avg(net_sales) into v_c from (
    select net_sales from store_daily_sales s
    where s.store_id=p_store and s.business_date < p_date and s.net_sales is not null
      and (case when exists (select 1 from holidays h where h.holiday_date=s.business_date) then 0 else extract(dow from s.business_date)::int end) = v_dow
    order by s.business_date desc limit 4) q;
  return jsonb_build_object('visible', true, 'target', v_t, 'budget', v_b, 'recent', round(v_c), 'actual', v_a);
end $$;
grant execute on function labor_day_sales(uuid, date) to authenticated;

-- 6) 保存：計算して labor_plan に入れ、store_labor_daily（総労働時間・人件費）にも反映。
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

  -- 売上管理の置き場へ（全店一覧の人時売上の元）
  insert into store_labor_daily (tenant_id, store_id, business_date, labor_hours, labor_cost)
    values (current_tenant_id(), p_store, p_date, (v_calc->>'total_hours')::numeric, (v_calc->>'labor_cost')::numeric)
  on conflict (store_id, business_date) do update set labor_hours=excluded.labor_hours, labor_cost=excluded.labor_cost, updated_at=now();

  return v_calc;
end $$;
revoke execute on function save_labor_plan(uuid,date,jsonb,text,jsonb,text,numeric) from public, anon;
grant execute on function save_labor_plan(uuid,date,jsonb,text,jsonb,text,numeric) to authenticated;
