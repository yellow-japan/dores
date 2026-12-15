-- DO'reS 人時売上シミュ：らくしふの名前の対応（表示名→DO'reSの人）。一度決めたら覚える。代表決定 2026-12-15。
create table if not exists labor_name_map (
  tenant_id    uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  display_name text not null,                               -- らくしふの表示名
  person_id    uuid references people(id) on delete cascade, -- DO'reSの人（null=ヘルプ受入など紐づけない）
  updated_by   uuid references people(id) on delete set null,
  updated_at   timestamptz not null default now(),
  primary key (tenant_id, display_name)
);
alter table labor_name_map enable row level security;
drop policy if exists lnm_sel on labor_name_map;
create policy lnm_sel on labor_name_map for select to authenticated using (tenant_id = current_tenant_id() and is_employee_or_above());

create or replace function set_labor_name_map(p_display text, p_person uuid)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not is_employee_or_above() then raise exception '権限がありません'; end if;
  if coalesce(btrim(p_display),'')='' then raise exception '名前を入れてください'; end if;
  insert into labor_name_map (tenant_id, display_name, person_id, updated_by)
    values (current_tenant_id(), btrim(p_display), p_person, current_person_id())
  on conflict (tenant_id, display_name) do update set person_id=excluded.person_id, updated_by=current_person_id(), updated_at=now();
end $$;
revoke execute on function set_labor_name_map(text,uuid) from public, anon;
grant execute on function set_labor_name_map(text,uuid) to authenticated;
