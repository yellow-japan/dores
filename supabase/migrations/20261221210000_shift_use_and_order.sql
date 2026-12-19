-- DO'reS シフト：use_* が保存で勝手にオフに戻る不具合の修正＋名前の並び順の保存。代表 2026-12-19。区分DOS。

-- オン/オフを最後に変えた人・日時（管理画面に出す）
alter table shift_store_setting add column if not exists use_updated_by uuid references people(id) on delete set null;
alter table shift_store_setting add column if not exists use_updated_at timestamptz;

-- 設定の保存：null の項目は「今の値のまま」。必要人数・時間帯の保存では use_*（null）を送らない＝オンのまま。
create or replace function set_shift_store_setting(p_store uuid, p_ls int, p_le int, p_ds int, p_de int, p_da int, p_db int, p_use boolean default null, p_use_tc boolean default null)
returns void language plpgsql security definer set search_path=public,pg_temp as $$
declare cur shift_store_setting%rowtype;
begin
  if not can_manage_store_staff(p_store) then raise exception 'シフトの設定は店長以上・SV・本部だけです'; end if;
  select * into cur from shift_store_setting where store_id=p_store;
  insert into shift_store_setting (store_id, tenant_id, lunch_start, lunch_end, dinner_start, dinner_end, deadline_a_day, deadline_b_day, use_shifts, use_timecard, updated_by, use_updated_by, use_updated_at)
    values (p_store, current_tenant_id(),
      coalesce(p_ls, cur.lunch_start, 660), coalesce(p_le, cur.lunch_end, 840), coalesce(p_ds, cur.dinner_start, 1080), coalesce(p_de, cur.dinner_end, 1380),
      coalesce(p_da, cur.deadline_a_day, 20), coalesce(p_db, cur.deadline_b_day, 5),
      coalesce(p_use, cur.use_shifts, false), coalesce(p_use_tc, cur.use_timecard, false), current_person_id(),
      case when p_use is not null and p_use is distinct from cur.use_shifts then current_person_id() else cur.use_updated_by end,
      case when p_use is not null and p_use is distinct from cur.use_shifts then now() else cur.use_updated_at end)
  on conflict (store_id) do update set
    lunch_start=excluded.lunch_start, lunch_end=excluded.lunch_end, dinner_start=excluded.dinner_start, dinner_end=excluded.dinner_end,
    deadline_a_day=excluded.deadline_a_day, deadline_b_day=excluded.deadline_b_day,
    use_shifts=excluded.use_shifts, use_timecard=excluded.use_timecard, updated_by=current_person_id(), updated_at=now(),
    use_updated_by=excluded.use_updated_by, use_updated_at=excluded.use_updated_at;
end $$;
revoke execute on function set_shift_store_setting(uuid,int,int,int,int,int,int,boolean,boolean) from public, anon;
grant execute on function set_shift_store_setting(uuid,int,int,int,int,int,int,boolean,boolean) to authenticated;

-- 名前の並び順（店ごと・店長以上が保存）
create table if not exists shift_member_order (
  store_id uuid not null references stores(id) on delete cascade,
  person_id uuid not null references people(id) on delete cascade,
  tenant_id uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  sort_order int not null default 0,
  primary key (store_id, person_id)
);
alter table shift_member_order enable row level security;
drop policy if exists smo_sel on shift_member_order;
create policy smo_sel on shift_member_order for select to authenticated using (tenant_id=current_tenant_id() and (shift_is_member(store_id) or can_see_sales(store_id)));

create or replace function set_shift_member_order(p_store uuid, p_person_ids uuid[])
returns void language plpgsql security definer set search_path=public,pg_temp as $$
begin
  if not can_manage_store_staff(p_store) then raise exception '並び替えは店長以上・SV・本部だけです'; end if;
  delete from shift_member_order where store_id=p_store;
  insert into shift_member_order (store_id, tenant_id, person_id, sort_order)
    select p_store, current_tenant_id(), pid, ord from unnest(p_person_ids) with ordinality as t(pid, ord);
end $$;
revoke execute on function set_shift_member_order(uuid,uuid[]) from public, anon;
grant execute on function set_shift_member_order(uuid,uuid[]) to authenticated;
