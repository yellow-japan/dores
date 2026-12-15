-- DO'reS 人時売上シミュ：アルバイトの平均時給を「適用開始日つきの履歴」にする。区分＝DOS共通、値＝会社/店ごと。代表決定 2026-12-15。
--  ・時給＝(適用開始日, 平日, 土日祝) の組。店ごとに何件でも。計算はその日に有効な時給（その日以前で一番新しい開始日）を使う。
--  ・過去の日の計算は、前の時給のまま変わらない。変えられるのは本部だけ。履歴は消さず残す（直した記録も labor_wage_log に残す）。

-- 1) 時給の履歴
create table if not exists labor_wage (
  tenant_id         uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  store_id          uuid not null references stores(id) on delete cascade,
  effective_from    date not null,                 -- 適用開始日（この日から有効）
  part_wage_weekday numeric not null,              -- 平日の平均時給
  part_wage_weekend numeric not null,              -- 土日祝の平均時給
  created_by        uuid references people(id) on delete set null,
  created_at        timestamptz not null default now(),
  updated_by        uuid references people(id) on delete set null,
  updated_at        timestamptz not null default now(),
  primary key (store_id, effective_from)
);
alter table labor_wage enable row level security;
drop policy if exists lw_sel on labor_wage;
create policy lw_sel on labor_wage for select to authenticated using (tenant_id = current_tenant_id() and can_see_sales(store_id));

-- 2) 時給の変更記録（足す・直す・消す）
create table if not exists labor_wage_log (
  id             bigint generated always as identity primary key,
  tenant_id      uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  store_id       uuid not null references stores(id) on delete cascade,
  effective_from date not null,
  action         text not null check (action in ('insert','update','delete')),
  old_weekday numeric, old_weekend numeric, new_weekday numeric, new_weekend numeric,
  changed_by     uuid references people(id) on delete set null,
  changed_at     timestamptz not null default now()
);
alter table labor_wage_log enable row level security;
drop policy if exists lwlog_sel on labor_wage_log;
create policy lwlog_sel on labor_wage_log for select to authenticated using (tenant_id = current_tenant_id() and (is_mas() or can_see_sales(store_id)));

-- 3) 既存の時給（labor_store_setting）を履歴の初期値として引き継ぐ（はるか昔の開始日で1件）。
--    これで「今までの時給」はそのまま・過去の日も変わらない。
insert into labor_wage (tenant_id, store_id, effective_from, part_wage_weekday, part_wage_weekend, created_by)
  select s.tenant_id, s.store_id, date '2000-01-01', s.part_wage_weekday, s.part_wage_weekend, s.updated_by
  from labor_store_setting s
  on conflict (store_id, effective_from) do nothing;

-- 4) 1店の時給を足す/直す（本部だけ）。開始日が同じなら上書き。変更はログに残す。
create or replace function set_labor_wage(p_store uuid, p_effective date, p_weekday numeric, p_weekend numeric)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare v_old_wd numeric; v_old_we numeric; v_found boolean;
begin
  if not is_mas() then raise exception '時給を変えられるのは本部だけです'; end if;
  if p_effective is null then raise exception '適用開始日を入れてください'; end if;
  if coalesce(p_weekday,0) <= 0 or coalesce(p_weekend,0) <= 0 then raise exception '平日・土日祝の時給を入れてください'; end if;
  if not exists (select 1 from stores where id = p_store and tenant_id = current_tenant_id()) then raise exception 'その店は見つかりません'; end if;

  select part_wage_weekday, part_wage_weekend into v_old_wd, v_old_we from labor_wage where store_id = p_store and effective_from = p_effective;
  v_found := found;
  insert into labor_wage (tenant_id, store_id, effective_from, part_wage_weekday, part_wage_weekend, created_by, updated_by)
    values (current_tenant_id(), p_store, p_effective, p_weekday, p_weekend, current_person_id(), current_person_id())
  on conflict (store_id, effective_from) do update set
    part_wage_weekday = excluded.part_wage_weekday, part_wage_weekend = excluded.part_wage_weekend,
    updated_by = current_person_id(), updated_at = now();

  insert into labor_wage_log (tenant_id, store_id, effective_from, action, old_weekday, old_weekend, new_weekday, new_weekend, changed_by)
    values (current_tenant_id(), p_store, p_effective, case when v_found then 'update' else 'insert' end,
            v_old_wd, v_old_we, p_weekday, p_weekend, current_person_id());
end $$;
revoke execute on function set_labor_wage(uuid,date,numeric,numeric) from public, anon;
grant execute on function set_labor_wage(uuid,date,numeric,numeric) to authenticated;

-- 5) 全店まとめて登録（本部だけ）。会社の全店に同じ開始日・時給を入れる（店ごとの上書きは set_labor_wage で）。
create or replace function set_labor_wage_all(p_effective date, p_weekday numeric, p_weekend numeric)
returns integer language plpgsql security definer set search_path = public, pg_temp as $$
declare r record; v_n integer := 0;
begin
  if not is_mas() then raise exception '時給を変えられるのは本部だけです'; end if;
  for r in select id from stores where tenant_id = current_tenant_id() loop
    perform set_labor_wage(r.id, p_effective, p_weekday, p_weekend);
    v_n := v_n + 1;
  end loop;
  return v_n;
end $$;
revoke execute on function set_labor_wage_all(date,numeric,numeric) from public, anon;
grant execute on function set_labor_wage_all(date,numeric,numeric) to authenticated;

-- 6) 時給を消す（本部だけ・未来の開始日だけ）。履歴は残す方針なので、過去・当日は消せない。消した記録はログに残す。
create or replace function delete_labor_wage(p_store uuid, p_effective date)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare v_wd numeric; v_we numeric; v_today date := (now() at time zone 'Asia/Tokyo')::date;
begin
  if not is_mas() then raise exception '時給を変えられるのは本部だけです'; end if;
  if p_effective <= v_today then raise exception '消せるのは未来の開始日の時給だけです'; end if;
  select part_wage_weekday, part_wage_weekend into v_wd, v_we from labor_wage where store_id = p_store and effective_from = p_effective;
  if not found then return; end if;
  delete from labor_wage where store_id = p_store and effective_from = p_effective;
  insert into labor_wage_log (tenant_id, store_id, effective_from, action, old_weekday, old_weekend, changed_by)
    values (current_tenant_id(), p_store, p_effective, 'delete', v_wd, v_we, current_person_id());
end $$;
revoke execute on function delete_labor_wage(uuid,date) from public, anon;
grant execute on function delete_labor_wage(uuid,date) to authenticated;

-- 7) labor_compute：時給はその日に有効な履歴（effective_from <= 日付の最新）を使う。無ければ labor_store_setting→既定。
create or replace function labor_compute(p_store uuid, p_date date, p_lines jsonb)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  s labor_store_setting%rowtype;
  v_weekend boolean; v_wage numeric; v_wd numeric; v_we numeric;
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

  -- その日に有効な時給（履歴）→無ければ設定→既定
  select part_wage_weekday, part_wage_weekend into v_wd, v_we
    from labor_wage where store_id = p_store and effective_from <= p_date
    order by effective_from desc limit 1;
  if not found then v_wd := coalesce(s.part_wage_weekday, 1100); v_we := coalesce(s.part_wage_weekend, 1200); end if;
  v_wage := (case when v_weekend then v_we else v_wd end) * coalesce(s.part_coef, 1.0);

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
    'warnings', v_warn, 'wage_weekday', v_wd, 'wage_weekend', v_we
  );
end $$;
grant execute on function labor_compute(uuid, date, jsonb) to authenticated;
