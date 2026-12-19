-- DO'reS シフト：時間ブロックごとに「店（所属/ヘルプ先）」と「種類（営業/MTG/採用…）」。代表 2026-12-19。区分DOS。
--  会社ごとの種類 shift_work_types。1人1日のブロックをまとめて保存 shift_save_person_day（自店=shifts・他店=labor_help）。

-- 会社ごとの仕事の種類
create table if not exists shift_work_types (
  tenant_id uuid not null references tenants(id) on delete cascade default current_tenant_id(),
  key text not null,
  label text not null,
  color text not null default 'emerald',
  counts_sph boolean not null default false, -- 人時売上の時間に入れる（営業だけ true）
  counts_labor boolean not null default true, -- 人件費に入れる
  sort_order int not null default 100,
  hidden boolean not null default false,
  primary key (tenant_id, key)
);
alter table shift_work_types enable row level security;
drop policy if exists swt_sel on shift_work_types;
create policy swt_sel on shift_work_types for select to authenticated using (tenant_id = current_tenant_id());

-- 既定（yellow）：営業（人時売上に入れる）／ミーティング・採用・会議・研修（人件費のみ）
insert into shift_work_types (tenant_id, key, label, color, counts_sph, counts_labor, sort_order) values
  ('0000ffff-0000-0000-0000-000000000001','store','営業','emerald',true,true,10),
  ('0000ffff-0000-0000-0000-000000000001','meeting','ミーティング','violet',false,true,20),
  ('0000ffff-0000-0000-0000-000000000001','recruit','採用','sky',false,true,30),
  ('0000ffff-0000-0000-0000-000000000001','conference','会議','amber',false,true,40),
  ('0000ffff-0000-0000-0000-000000000001','training','研修','rose',false,true,50)
on conflict (tenant_id, key) do nothing;

create or replace function my_shift_work_types()
returns table(key text, label text, color text, counts_sph boolean, counts_labor boolean, sort_order int, hidden boolean)
language sql stable security definer set search_path=public,pg_temp as $$
  select key, label, color, counts_sph, counts_labor, sort_order, hidden from shift_work_types
  where tenant_id = current_tenant_id() order by sort_order, label;
$$;
grant execute on function my_shift_work_types() to authenticated;

-- 本部だけ：種類を足す/直す/隠す
create or replace function set_shift_work_type(p_key text, p_label text, p_color text, p_counts_sph boolean, p_counts_labor boolean, p_sort int, p_hidden boolean)
returns void language plpgsql security definer set search_path=public,pg_temp as $$
begin
  if not is_mas() then raise exception '種類を変えられるのは本部だけです'; end if;
  if p_key !~ '^[a-z0-9_]{1,24}$' then raise exception 'キーは英小文字・数字・_ だけです'; end if;
  insert into shift_work_types (tenant_id, key, label, color, counts_sph, counts_labor, sort_order, hidden)
    values (current_tenant_id(), p_key, coalesce(nullif(btrim(p_label),''),p_key), coalesce(p_color,'slate'), coalesce(p_counts_sph,false), coalesce(p_counts_labor,true), coalesce(p_sort,100), coalesce(p_hidden,false))
  on conflict (tenant_id, key) do update set label=excluded.label, color=excluded.color, counts_sph=excluded.counts_sph, counts_labor=excluded.counts_labor, sort_order=excluded.sort_order, hidden=excluded.hidden;
end $$;
revoke execute on function set_shift_work_type(text,text,text,boolean,boolean,int,boolean) from public, anon;
grant execute on function set_shift_work_type(text,text,text,boolean,boolean,int,boolean) to authenticated;

-- 1人・1日のブロックをまとめて保存。p_blocks=[{start,end,store_id,work,memo,by_request}]
--  store_id が自店＝shifts／ほかの店＝labor_help。両方の店の予定・人件費を作り直す。
create or replace function shift_save_person_day(p_store uuid, p_date date, p_person uuid, p_blocks jsonb)
returns void language plpgsql security definer set search_path=public,pg_temp as $$
declare r record; v_name text; v_kind text; v_ten uuid := current_tenant_id(); v_prev int; v_pid uuid := shift_period_ensure(p_store, p_date);
begin
  if not can_manage_store_staff(p_store) then raise exception 'シフトを組めるのは店長以上・SV・本部だけです'; end if;
  select display_name into v_name from people where id=p_person;
  v_kind := case when exists(select 1 from employment_history e where e.person_id=p_person and e.kind='employee' and e.end_on is null) then 'staff' else 'part' end;
  -- 重なりチェック（店をまたいでも）
  v_prev := -1;
  for r in select (x->>'start')::int s, (x->>'end')::int e from jsonb_array_elements(coalesce(p_blocks,'[]'::jsonb)) x order by (x->>'start')::int loop
    if r.e <= r.s then raise exception '時間を入れてください'; end if;
    if r.s < v_prev then raise exception '時間が重なっています'; end if;
    v_prev := r.e;
  end loop;
  -- 自店のシフト（この人・この日）を入れ直す。種類ごとに1行。
  delete from shifts where store_id=p_store and business_date=p_date and person_id=p_person;
  insert into shifts (tenant_id, store_id, business_date, person_id, name, segments, work, kind, period_id, by_request)
    select v_ten, p_store, p_date, p_person, v_name,
      jsonb_agg(jsonb_build_object('start',(x->>'start')::int,'end',(x->>'end')::int) order by (x->>'start')::int),
      coalesce(x->>'work','store'), v_kind, v_pid, bool_or(coalesce((x->>'by_request')::boolean,false))
    from jsonb_array_elements(coalesce(p_blocks,'[]'::jsonb)) x
    where coalesce(nullif(x->>'store_id',''),p_store::text) = p_store::text
    group by coalesce(x->>'work','store');
  -- ほかの店へのヘルプ（この人・この日・この店発）を入れ直す。店ごとに1行。
  delete from labor_help where from_store=p_store and business_date=p_date and person_id=p_person;
  insert into labor_help (tenant_id, business_date, from_store, to_store, person_id, name, kind, segments)
    select v_ten, p_date, p_store, (x->>'store_id')::uuid, p_person, v_name, v_kind,
      jsonb_agg(jsonb_build_object('start',(x->>'start')::int,'end',(x->>'end')::int) order by (x->>'start')::int)
    from jsonb_array_elements(coalesce(p_blocks,'[]'::jsonb)) x
    where nullif(x->>'store_id','') is not null and (x->>'store_id') <> p_store::text
    group by (x->>'store_id')::uuid;
  -- 予定・人件費を両方の店で作り直す
  perform shift_sync_labor(p_store, p_date);
  for r in select distinct (x->>'store_id')::uuid ts from jsonb_array_elements(coalesce(p_blocks,'[]'::jsonb)) x
      where nullif(x->>'store_id','') is not null and (x->>'store_id') <> p_store::text loop
    perform labor_recompute(r.ts, p_date);
  end loop;
end $$;
revoke execute on function shift_save_person_day(uuid,date,uuid,jsonb) from public, anon;
grant execute on function shift_save_person_day(uuid,date,uuid,jsonb) to authenticated;
