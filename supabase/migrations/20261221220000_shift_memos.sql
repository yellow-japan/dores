-- DO'reS シフト：コマ（時間ブロック）ごとのメモ＋日ごとのメモ。代表 2026-12-19。区分DOS。

-- 日ごとのメモ（店×日）
create table if not exists shift_day_notes (
  store_id uuid not null references stores(id) on delete cascade,
  business_date date not null,
  tenant_id uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  note text,
  updated_by uuid references people(id) on delete set null, updated_at timestamptz not null default now(),
  primary key (store_id, business_date)
);
alter table shift_day_notes enable row level security;
drop policy if exists sdn_sel on shift_day_notes;
create policy sdn_sel on shift_day_notes for select to authenticated using (tenant_id=current_tenant_id() and (shift_is_member(store_id) or can_see_sales(store_id)));
create or replace function set_shift_day_note(p_store uuid, p_date date, p_note text)
returns void language plpgsql security definer set search_path=public,pg_temp as $$
begin
  if not can_manage_store_staff(p_store) then raise exception 'メモは店長以上・SV・本部だけです'; end if;
  if nullif(btrim(coalesce(p_note,'')),'') is null then delete from shift_day_notes where store_id=p_store and business_date=p_date; return; end if;
  insert into shift_day_notes (store_id, business_date, tenant_id, note, updated_by)
    values (p_store, p_date, current_tenant_id(), btrim(p_note), current_person_id())
  on conflict (store_id, business_date) do update set note=excluded.note, updated_by=current_person_id(), updated_at=now();
end $$;
revoke execute on function set_shift_day_note(uuid,date,text) from public, anon;
grant execute on function set_shift_day_note(uuid,date,text) to authenticated;

-- コマごとのメモ：segments の各要素に memo を持たせる（shift_save_person_day を作り直し）
create or replace function shift_save_person_day(p_store uuid, p_date date, p_person uuid, p_blocks jsonb)
returns void language plpgsql security definer set search_path=public,pg_temp as $$
declare r record; v_name text; v_kind text; v_ten uuid := current_tenant_id(); v_prev int; v_pid uuid := shift_period_ensure(p_store, p_date);
begin
  if not can_manage_store_staff(p_store) then raise exception 'シフトを組めるのは店長以上・SV・本部だけです'; end if;
  select display_name into v_name from people where id=p_person;
  v_kind := case when exists(select 1 from employment_history e where e.person_id=p_person and e.kind='employee' and e.end_on is null) then 'staff' else 'part' end;
  v_prev := -1;
  for r in select (x->>'start')::int s, (x->>'end')::int e from jsonb_array_elements(coalesce(p_blocks,'[]'::jsonb)) x order by (x->>'start')::int loop
    if r.e <= r.s then raise exception '時間を入れてください'; end if;
    if r.s < v_prev then raise exception '時間が重なっています'; end if;
    v_prev := r.e;
  end loop;
  delete from shifts where store_id=p_store and business_date=p_date and person_id=p_person;
  insert into shifts (tenant_id, store_id, business_date, person_id, name, segments, work, kind, period_id, by_request)
    select v_ten, p_store, p_date, p_person, v_name,
      jsonb_agg(jsonb_build_object('start',(x->>'start')::int,'end',(x->>'end')::int,'memo',nullif(x->>'memo','')) order by (x->>'start')::int),
      coalesce(x->>'work','store'), v_kind, v_pid, bool_or(coalesce((x->>'by_request')::boolean,false))
    from jsonb_array_elements(coalesce(p_blocks,'[]'::jsonb)) x
    where coalesce(nullif(x->>'store_id',''),p_store::text) = p_store::text
    group by coalesce(x->>'work','store');
  delete from labor_help where from_store=p_store and business_date=p_date and person_id=p_person;
  insert into labor_help (tenant_id, business_date, from_store, to_store, person_id, name, kind, segments)
    select v_ten, p_date, p_store, (x->>'store_id')::uuid, p_person, v_name, v_kind,
      jsonb_agg(jsonb_build_object('start',(x->>'start')::int,'end',(x->>'end')::int,'memo',nullif(x->>'memo','')) order by (x->>'start')::int)
    from jsonb_array_elements(coalesce(p_blocks,'[]'::jsonb)) x
    where nullif(x->>'store_id','') is not null and (x->>'store_id') <> p_store::text
    group by (x->>'store_id')::uuid;
  perform shift_sync_labor(p_store, p_date);
  for r in select distinct (x->>'store_id')::uuid ts from jsonb_array_elements(coalesce(p_blocks,'[]'::jsonb)) x
      where nullif(x->>'store_id','') is not null and (x->>'store_id') <> p_store::text loop
    perform labor_recompute(r.ts, p_date);
  end loop;
end $$;
revoke execute on function shift_save_person_day(uuid,date,uuid,jsonb) from public, anon;
grant execute on function shift_save_person_day(uuid,date,uuid,jsonb) to authenticated;
