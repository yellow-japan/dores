-- DO'reS PL の入力を、本部が選んだ人（企画の兼任など）に任せる。代表 2026-12-26（pl-manual の続き）。
--  ・「見られる人の設定」(access_rules) は立場（レベル）ごとなので、人を1人ずつは選べない → 人を選ぶ表を足す。
--  ・任された人は、その会社の全店の PL を入れられる（保存・確定・前の月のコピー）。確定の解除は今までどおり本部だけ。
--  ・任せる／やめるは本部だけ。だれが・いつ任せたかを残し、people_admin_log にも書く。消さない（やめた日を入れる）。
--  features は変えない。冪等。

create table if not exists pl_entry_delegates (
  id         uuid primary key default gen_random_uuid(),
  tenant_id  uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  person_id  uuid not null references people(id)  on delete restrict,
  granted_by uuid references people(id) on delete set null,
  granted_at timestamptz not null default now(),
  ended_by   uuid references people(id) on delete set null,
  ended_at   timestamptz                                      -- null＝今も任せている
);
comment on table pl_entry_delegates is 'PLの入力を任された人（本部が選ぶ）。任された人は全店のPLを入れられる。ended_at が null の行が今の担当。';
create unique index if not exists uq_pl_entry_delegates_active on pl_entry_delegates (tenant_id, person_id) where ended_at is null;

-- 自分がPLの入力を任されているか
create or replace function is_pl_entry_delegate()
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select exists (
    select 1 from pl_entry_delegates d join people p on p.id = d.person_id
    where d.tenant_id = current_tenant_id() and d.person_id = current_person_id()
      and d.ended_at is null and p.employment_status = 'active');
$$;
revoke execute on function is_pl_entry_delegate() from public, anon;
grant execute on function is_pl_entry_delegate() to authenticated;
comment on function is_pl_entry_delegate() is '自分が本部からPLの入力を任されているか（任された人は全店のPLを入れられる）。';

-- 入れてよいか：今の決まり（本部=全店／SV=担当エリア／店長=自店）＋ 任された人（全店）
create or replace function can_edit_pl(p_store uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from stores where id = p_store and tenant_id = current_tenant_id())
     and (can_manage_store(p_store) or is_pl_entry_delegate());
$$;
comment on function can_edit_pl(uuid) is 'その店のPLを入れてよいか：本部=全店／SV=担当エリア／店長=自店／本部がPLの入力を任せた人=全店。';

-- 任せる／やめる（本部だけ）
create or replace function set_pl_entry_delegate(p_person uuid, p_on boolean)
returns boolean language plpgsql security definer set search_path = public, pg_temp as $$
declare v_tenant uuid := current_tenant_id(); v_now boolean;
begin
  if not is_mas() then raise exception 'PLの入力を任せられるのは本部だけです'; end if;
  if not exists (select 1 from people where id = p_person and tenant_id = v_tenant and employment_status = 'active') then
    raise exception 'その人は見つかりません';
  end if;
  v_now := exists (select 1 from pl_entry_delegates where tenant_id = v_tenant and person_id = p_person and ended_at is null);
  if coalesce(p_on, false) = v_now then return false; end if;
  if p_on then
    insert into pl_entry_delegates (tenant_id, person_id, granted_by) values (v_tenant, p_person, current_person_id());
  else
    update pl_entry_delegates set ended_at = now(), ended_by = current_person_id()
     where tenant_id = v_tenant and person_id = p_person and ended_at is null;
  end if;
  insert into people_admin_log (tenant_id, person_id, field, old_value, new_value, changed_by)
    values (v_tenant, p_person, 'PL入力の担当', case when v_now then '任せる' else null end, case when p_on then '任せる' else null end, current_person_id());
  return true;
end $$;
revoke execute on function set_pl_entry_delegate(uuid,boolean) from public, anon;
grant execute on function set_pl_entry_delegate(uuid,boolean) to authenticated;
comment on function set_pl_entry_delegate(uuid,boolean) is 'PLの入力を任せる（p_on=true）／やめる（false）。本部だけ。記録は pl_entry_delegates と people_admin_log。';

-- 今の担当の一覧（本部だけ）
create or replace function pl_entry_delegate_list()
returns table (person_id uuid, display_name text, employee_code text, granted_at timestamptz, granted_by_name text)
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if not is_mas() then raise exception '見られるのは本部だけです'; end if;
  return query
    select d.person_id, p.display_name, p.employee_code, d.granted_at, g.display_name
    from pl_entry_delegates d join people p on p.id = d.person_id
    left join people g on g.id = d.granted_by
    where d.tenant_id = current_tenant_id() and d.ended_at is null
    order by d.granted_at;
end $$;
revoke execute on function pl_entry_delegate_list() from public, anon;
grant execute on function pl_entry_delegate_list() to authenticated;
comment on function pl_entry_delegate_list() is 'PLの入力を任せている人の一覧（本部だけ）。';

alter table pl_entry_delegates enable row level security;
drop policy if exists pled_sel on pl_entry_delegates;
create policy pled_sel on pl_entry_delegates for select to authenticated
  using (tenant_id = (select current_tenant_id()) and (is_mas() or person_id = current_person_id()));
-- 書き込みは set_pl_entry_delegate（SECURITY DEFINER）だけ。
