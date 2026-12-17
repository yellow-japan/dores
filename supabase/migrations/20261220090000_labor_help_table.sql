-- DO'reS 人時売上シミュ：ヘルプを「1件ずつの記録」labor_help にして、出す店・もらう店の両方から見て直せる。代表 2026-12-20。
--  人時売上の時間＝もらった店だけ。出した店は表示だけ（時間・費用に入れない）。社員は時間だけ・費用0（従来どおり）。
--  片方の店で直すと、両方の店のその日の集計を計算し直す。公開リポジトリなので氏名・店名はコードに書かない。

-- 1) ヘルプ1件＝1人の1日
create table if not exists labor_help (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  business_date date not null,
  from_store    uuid not null references stores(id) on delete cascade,  -- 出した店
  to_store      uuid not null references stores(id) on delete cascade,  -- もらった店
  person_id     uuid references people(id) on delete set null,          -- 名簿の人（なしも可＝タイミー等）
  name          text not null,
  kind          text not null default 'part' check (kind in ('part','staff','timee')),
  segments      jsonb not null default '[]'::jsonb,                      -- [{start,end}]（分）
  work          text not null default 'store',
  source        text not null default 'manual_from' check (source in ('manual_from','manual_to','rakushifu')),
  created_by    uuid references people(id) on delete set null,
  updated_by    uuid references people(id) on delete set null,
  updated_by_store uuid references stores(id) on delete set null,       -- どちらの店の画面で直したか
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create unique index if not exists labor_help_uniq on labor_help (business_date, from_store, to_store, coalesce(person_id::text, name));
create index if not exists labor_help_to on labor_help (to_store, business_date);
create index if not exists labor_help_from on labor_help (from_store, business_date);
alter table labor_help enable row level security;
drop policy if exists lh_sel on labor_help;
create policy lh_sel on labor_help for select to authenticated using (
  tenant_id = current_tenant_id() and (can_manage_store_staff(from_store) or can_manage_store_staff(to_store)));

-- 2) 変更の記録（消しても残す）
create table if not exists labor_help_log (
  id         uuid primary key default gen_random_uuid(),
  tenant_id  uuid not null default current_tenant_id(),
  help_id    uuid,
  business_date date,
  from_store uuid, to_store uuid,
  action     text not null check (action in ('insert','update','delete')),
  actor      uuid references people(id) on delete set null,
  actor_store uuid references stores(id) on delete set null,
  before     jsonb, after jsonb,
  at         timestamptz not null default now()
);
alter table labor_help_log enable row level security;
drop policy if exists lhl_sel on labor_help_log;
create policy lhl_sel on labor_help_log for select to authenticated using (
  tenant_id = current_tenant_id() and (can_manage_store_staff(from_store) or can_manage_store_staff(to_store)));

-- 3) 店×日の集計を「自分の勤務＋もらったヘルプ」で計算し直して保存（labor_plan の lines は自分の勤務だけ。help: の古い行は捨てる）
create or replace function labor_recompute(p_store uuid, p_date date)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare v_own jsonb; v_help jsonb; v_lines jsonb; v_calc jsonb; v_exists boolean; v_ten uuid;
begin
  select tenant_id into v_ten from stores where id = p_store; -- current_tenant_id() は移行時(owner実行)に null になり得るため店から引く
  select coalesce(jsonb_agg(l), '[]'::jsonb) into v_own
    from labor_plan lp, jsonb_array_elements(lp.lines) l
    where lp.store_id = p_store and lp.business_date = p_date and coalesce(l->>'source','') not like 'help:%';
  v_own := coalesce(v_own, '[]'::jsonb);
  select coalesce(jsonb_agg(jsonb_build_object(
           'gid', coalesce(h.person_id::text, 'help:'||h.id::text),
           'person_id', h.person_id, 'name', h.name,
           'kind', case when h.kind='staff' then 'helpstaff' else 'helpin' end,
           'work','store', 'start', (s->>'start')::int, 'end', (s->>'end')::int,
           'from_store', h.from_store::text, 'source', 'help:'||h.from_store::text)), '[]'::jsonb) into v_help
    from labor_help h, jsonb_array_elements(h.segments) s
    where h.to_store = p_store and h.business_date = p_date;
  v_lines := v_own || coalesce(v_help, '[]'::jsonb);
  v_calc := labor_compute(p_store, p_date, v_lines);

  select exists(select 1 from labor_plan where store_id=p_store and business_date=p_date) into v_exists;
  if v_exists then
    update labor_plan set lines = v_own,
      total_hours=(v_calc->>'store_hours')::numeric, labor_cost=(v_calc->>'labor_cost')::numeric,
      part_cost=(v_calc->>'part_cost')::numeric, staff_cost=(v_calc->>'staff_cost')::numeric,
      warnings=v_calc->'warnings', updated_at=now()
    where store_id=p_store and business_date=p_date;
  elsif coalesce(jsonb_array_length(v_help),0) > 0 then
    insert into labor_plan (tenant_id, store_id, business_date, input_method, lines, help_out, sales_mode, manual_sales,
      total_hours, labor_cost, part_cost, staff_cost, warnings, created_by)
      values (v_ten, p_store, p_date, 'manual', '[]'::jsonb, '[]'::jsonb, 'target', null,
        (v_calc->>'store_hours')::numeric, (v_calc->>'labor_cost')::numeric, (v_calc->>'part_cost')::numeric, (v_calc->>'staff_cost')::numeric,
        v_calc->'warnings', current_person_id());
  end if;

  insert into store_labor_daily (tenant_id, store_id, business_date, labor_hours, labor_cost, timee_cost)
    values (v_ten, p_store, p_date, (v_calc->>'store_hours')::numeric, (v_calc->>'labor_cost')::numeric, (v_calc->>'timee_cost')::numeric)
  on conflict (store_id, business_date) do update set labor_hours=excluded.labor_hours, labor_cost=excluded.labor_cost, timee_cost=excluded.timee_cost, updated_at=now();
end $$;
grant execute on function labor_recompute(uuid, date) to authenticated;

-- 4) ヘルプを足す/直す（出す店・もらう店のどちらかを管理できる人）。p_actor_store＝直した画面の店。
create or replace function labor_help_upsert(
  p_id uuid, p_date date, p_from uuid, p_to uuid, p_person uuid, p_name text, p_kind text, p_segments jsonb, p_source text, p_actor_store uuid
) returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare v_id uuid; v_before jsonb; v_act text; v_name text;
begin
  if not (can_manage_store_staff(p_from) or can_manage_store_staff(p_to)) then raise exception 'ヘルプを直せるのは、出す店かもらう店の店長以上・SV・本部だけです'; end if;
  if p_from = p_to then raise exception '出す店ともらう店が同じです'; end if;
  if p_kind not in ('part','staff','timee') then raise exception 'kind'; end if;
  v_name := coalesce(nullif(btrim(p_name),''), 'ヘルプ');
  if p_id is not null then
    select to_jsonb(h) into v_before from labor_help h where id = p_id and tenant_id = current_tenant_id();
    update labor_help set business_date=p_date, from_store=p_from, to_store=p_to, person_id=p_person, name=v_name,
      kind=p_kind, segments=coalesce(p_segments,'[]'::jsonb), source=coalesce(p_source,'manual_from'),
      updated_by=current_person_id(), updated_by_store=p_actor_store, updated_at=now()
    where id = p_id and tenant_id = current_tenant_id() returning id into v_id;
    v_act := 'update';
  else
    insert into labor_help (tenant_id, business_date, from_store, to_store, person_id, name, kind, segments, work, source, created_by, updated_by, updated_by_store)
      values (current_tenant_id(), p_date, p_from, p_to, p_person, v_name, p_kind, coalesce(p_segments,'[]'::jsonb), 'store', coalesce(p_source,'manual_from'), current_person_id(), current_person_id(), p_actor_store)
    on conflict (business_date, from_store, to_store, coalesce(person_id::text, name)) do update set
      kind=excluded.kind, segments=excluded.segments, source=excluded.source, name=excluded.name,
      updated_by=current_person_id(), updated_by_store=p_actor_store, updated_at=now()
    returning id into v_id;
    v_act := 'insert';
  end if;
  insert into labor_help_log (help_id, business_date, from_store, to_store, action, actor, actor_store, before, after)
    values (v_id, p_date, p_from, p_to, v_act, current_person_id(), p_actor_store, v_before, (select to_jsonb(h) from labor_help h where id=v_id));
  perform labor_recompute(p_from, p_date);
  perform labor_recompute(p_to, p_date);
  return v_id;
end $$;
revoke execute on function labor_help_upsert(uuid,date,uuid,uuid,uuid,text,text,jsonb,text,uuid) from public, anon;
grant execute on function labor_help_upsert(uuid,date,uuid,uuid,uuid,text,text,jsonb,text,uuid) to authenticated;

create or replace function labor_help_delete(p_id uuid, p_actor_store uuid)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare h labor_help%rowtype;
begin
  select * into h from labor_help where id = p_id and tenant_id = current_tenant_id();
  if not found then return; end if;
  if not (can_manage_store_staff(h.from_store) or can_manage_store_staff(h.to_store)) then raise exception 'ヘルプを消せるのは、出す店かもらう店の店長以上・SV・本部だけです'; end if;
  insert into labor_help_log (help_id, business_date, from_store, to_store, action, actor, actor_store, before, after)
    values (h.id, h.business_date, h.from_store, h.to_store, 'delete', current_person_id(), p_actor_store, to_jsonb(h), null);
  delete from labor_help where id = p_id;
  perform labor_recompute(h.from_store, h.business_date);
  perform labor_recompute(h.to_store, h.business_date);
end $$;
revoke execute on function labor_help_delete(uuid,uuid) from public, anon;
grant execute on function labor_help_delete(uuid,uuid) to authenticated;

-- 5) ヘルプの人を選ぶ候補（会社の在籍中・ニックネーム/区分/所属店だけ。本名・連絡先は出さない）
create or replace function help_candidates(p_store uuid)
returns table(person_id uuid, name text, kind text, store_name text)
language plpgsql security definer set search_path = public, pg_temp as $$
#variable_conflict use_column
begin
  if not (is_mas() or exists (select 1 from role_grants rg where rg.person_id=current_person_id() and rg.role in ('LEA','AREA','MGR') and rg.end_on is null)) then
    raise exception '権限がありません'; end if;
  return query
    select a.person_id, p.display_name,
      (select eh.kind from employment_history eh where eh.person_id=a.person_id order by eh.start_on desc nulls last limit 1),
      st.name
    from assignments a
    join people p on p.id=a.person_id and p.tenant_id=current_tenant_id() and p.employment_status='active'
    join stores st on st.id=a.store_id
    where a.store_id=p_store and a.end_on is null
    order by p.display_name;
end $$;
revoke execute on function help_candidates(uuid) from public, anon;
grant execute on function help_candidates(uuid) to authenticated;

-- 6) save_labor_plan：自分の勤務だけ lines に。集計は「自分＋もらったヘルプ」。ヘルプの連動は labor_help 側がやるので sync_help は呼ばない。
create or replace function save_labor_plan(
  p_store uuid, p_date date, p_lines jsonb, p_input_method text, p_help_out jsonb,
  p_sales_mode text, p_manual_sales numeric
) returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare v_own jsonb; v_help jsonb; v_calc jsonb;
begin
  if not can_manage_store_staff(p_store) then raise exception 'シフトを直せるのは店長以上・SV・本部だけです'; end if;
  -- 渡された行から help: を除く（自分の勤務だけ）
  select coalesce(jsonb_agg(l), '[]'::jsonb) into v_own from jsonb_array_elements(coalesce(p_lines,'[]'::jsonb)) l where coalesce(l->>'source','') not like 'help:%';
  -- もらったヘルプを足して集計
  select coalesce(jsonb_agg(jsonb_build_object(
           'gid', coalesce(h.person_id::text, 'help:'||h.id::text), 'person_id', h.person_id, 'name', h.name,
           'kind', case when h.kind='staff' then 'helpstaff' else 'helpin' end,
           'work','store','start',(s->>'start')::int,'end',(s->>'end')::int,'source','help:'||h.from_store::text)), '[]'::jsonb) into v_help
    from labor_help h, jsonb_array_elements(h.segments) s where h.to_store=p_store and h.business_date=p_date;
  v_calc := labor_compute(p_store, p_date, v_own || coalesce(v_help,'[]'::jsonb));

  insert into labor_plan (tenant_id, store_id, business_date, input_method, lines, help_out, sales_mode, manual_sales,
    total_hours, labor_cost, part_cost, staff_cost, warnings, created_by)
    values (current_tenant_id(), p_store, p_date, coalesce(p_input_method,'manual'), v_own, '[]'::jsonb,
      coalesce(p_sales_mode,'target'), p_manual_sales,
      (v_calc->>'store_hours')::numeric, (v_calc->>'labor_cost')::numeric, (v_calc->>'part_cost')::numeric, (v_calc->>'staff_cost')::numeric,
      v_calc->'warnings', current_person_id())
  on conflict (store_id, business_date) do update set
    input_method=excluded.input_method, lines=excluded.lines, sales_mode=excluded.sales_mode, manual_sales=excluded.manual_sales,
    total_hours=excluded.total_hours, labor_cost=excluded.labor_cost, part_cost=excluded.part_cost, staff_cost=excluded.staff_cost,
    warnings=excluded.warnings, updated_at=now();

  insert into store_labor_daily (tenant_id, store_id, business_date, labor_hours, labor_cost, timee_cost)
    values (current_tenant_id(), p_store, p_date, (v_calc->>'store_hours')::numeric, (v_calc->>'labor_cost')::numeric, (v_calc->>'timee_cost')::numeric)
  on conflict (store_id, business_date) do update set labor_hours=excluded.labor_hours, labor_cost=excluded.labor_cost, timee_cost=excluded.timee_cost, updated_at=now();
  return v_calc;
end $$;
revoke execute on function save_labor_plan(uuid,date,jsonb,text,jsonb,text,numeric) from public, anon;
grant execute on function save_labor_plan(uuid,date,jsonb,text,jsonb,text,numeric) to authenticated;

-- 7) 既存データ移行：labor_plan.help_out → labor_help（名前も時間もない行は移さない）。もらう店の help: 行は捨てる。両店を再計算。
do $$
declare lp record; it jsonb; v_to uuid; v_name text; v_kind text; v_st int; v_en int; v_skip int := 0; v_moved int := 0;
  v_affect text[] := array[]::text[]; v_k text;
begin
  for lp in select store_id, business_date, help_out, tenant_id from labor_plan where jsonb_array_length(coalesce(help_out,'[]'::jsonb)) > 0 loop
    for it in select value from jsonb_array_elements(lp.help_out) loop
      v_to := nullif(it->>'to_store','')::uuid;
      v_name := btrim(coalesce(it->>'name',''));
      v_st := (it->>'start')::int; v_en := (it->>'end')::int;
      v_kind := coalesce(it->>'kind','part'); if v_kind not in ('part','staff','timee') then v_kind := 'part'; end if;
      if v_to is null then v_skip := v_skip + 1; continue; end if;
      if v_name = '' and (v_st is null or v_en is null or v_en <= v_st) then v_skip := v_skip + 1; continue; end if; -- 名前も時間もない
      if v_name = '' then v_name := 'ヘルプ'; end if;
      insert into labor_help (tenant_id, business_date, from_store, to_store, person_id, name, kind, segments, work, source, created_by, updated_by, updated_by_store)
        values (lp.tenant_id, lp.business_date, lp.store_id, v_to, nullif(it->>'person_id','')::uuid, v_name, v_kind,
          jsonb_build_array(jsonb_build_object('start', v_st, 'end', v_en)), 'store', 'manual_from', null, null, lp.store_id)
      on conflict (business_date, from_store, to_store, coalesce(person_id::text, name)) do update set
        segments = labor_help.segments || excluded.segments;
      v_moved := v_moved + 1;
      v_affect := v_affect || (lp.store_id::text || '|' || lp.business_date::text);
      v_affect := v_affect || (v_to::text || '|' || lp.business_date::text);
    end loop;
  end loop;
  -- もらう店の help: 行を捨てる＆help_outを空に
  update labor_plan set lines = coalesce((select jsonb_agg(l) from jsonb_array_elements(lines) l where coalesce(l->>'source','') not like 'help:%'), '[]'::jsonb)
    where exists (select 1 from jsonb_array_elements(lines) l where coalesce(l->>'source','') like 'help:%');
  update labor_plan set help_out = '[]'::jsonb where jsonb_array_length(coalesce(help_out,'[]'::jsonb)) > 0;
  -- 影響した店×日を再計算
  for v_k in select distinct unnest(v_affect) loop
    perform labor_recompute(split_part(v_k,'|',1)::uuid, split_part(v_k,'|',2)::date);
  end loop;
  raise notice 'labor_help 移行: % 件 / 見送り(名前も時間もない等): % 件', v_moved, v_skip;
end $$;
