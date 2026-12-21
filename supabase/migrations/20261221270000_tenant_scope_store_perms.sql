-- DO'reS 会社の分離を固くする：店に対する権限関数に「その店が自分の会社の店か」を必ず付ける。代表 2026-12-21。区分CORE。
--  見つかった穴：本部(MAS)等は is_mas() 等だけで通り、別会社の店の RPC（shift_save_person_day・set_shift_day_note 等）が通ってしまう。
--  直し：can_manage_store_staff / can_see_store / can_see_sales / can_edit_budget を「店の tenant = 今の会社」でくくる。
--  読み取りのRLS（select）は元々 tenant_id=current_tenant_id() も見ているので漏れないが、SECURITY DEFINER 関数が素通りしていた。

-- 店が自分の（または運営が入っている）会社の店か
create or replace function store_in_acting_tenant(p_store_id uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce((select s.tenant_id from stores s where s.id = p_store_id) = current_acting_tenant_id(), false);
$$;
grant execute on function store_in_acting_tenant(uuid) to authenticated;

create or replace function can_manage_store_staff(p_store_id uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select store_in_acting_tenant(p_store_id) and (
    is_mas()
    or exists ( select 1 from role_grants g
      where g.person_id = current_person_id() and g.role = 'LEA' and g.scope = 'store'
        and g.scope_id = p_store_id and g.start_on <= current_date and g.end_on is null )
    or exists ( select 1 from role_grants g join stores s on s.id = p_store_id
      where g.person_id = current_person_id() and g.role in ('AREA','MGR') and g.scope = 'area'
        and g.scope_id = s.area_id and g.start_on <= current_date and g.end_on is null )
    or exists ( select 1 from role_grants g
      where g.person_id = current_person_id() and g.role in ('AREA','MGR') and g.scope = 'store'
        and g.scope_id = p_store_id and g.start_on <= current_date and g.end_on is null )
    or exists ( select 1 from access_overrides o join stores s on s.id = p_store_id
      where o.person_id = current_person_id() and o.starts_on <= current_date
        and (o.expires_on is null or o.expires_on >= current_date)
        and ( o.level = 'MAS'
           or (o.level = 'AREA' and o.scope = 'area'  and o.scope_id = s.area_id)
           or (o.level = 'LEA'  and o.scope = 'store' and o.scope_id = p_store_id) ) ) );
$$;
grant execute on function can_manage_store_staff(uuid) to authenticated;

create or replace function can_see_store(p_store_id uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select store_in_acting_tenant(p_store_id) and (
    is_mas()
    or exists ( select 1 from role_grants g
      where g.person_id = current_person_id() and g.role = 'LEA' and g.scope = 'store'
        and g.scope_id = p_store_id and g.start_on <= current_date and g.end_on is null )
    or exists ( select 1 from role_grants g join stores s on s.id = p_store_id
      where g.person_id = current_person_id() and g.role in ('AREA','MGR') and g.scope = 'area'
        and g.scope_id = s.area_id and g.start_on <= current_date and g.end_on is null )
    or exists ( select 1 from role_grants g
      where g.person_id = current_person_id() and g.role in ('AREA','MGR') and g.scope = 'store'
        and g.scope_id = p_store_id and g.start_on <= current_date and g.end_on is null )
    or exists ( select 1 from role_grants g join stores s on s.id = p_store_id
      where g.person_id = current_person_id() and g.role = 'FC' and g.scope = 'company'
        and g.scope_id = s.company_id and s.operation_type = 'fc'
        and g.start_on <= current_date and g.end_on is null )
    or exists ( select 1 from assignments a
      where a.person_id = current_person_id() and a.store_id = p_store_id
        and a.start_on <= current_date and a.end_on is null )
    or exists ( select 1 from access_overrides o join stores s on s.id = p_store_id
      where o.person_id = current_person_id() and o.starts_on <= current_date
        and (o.expires_on is null or o.expires_on >= current_date)
        and ( o.level = 'MAS'
           or (o.level = 'AREA' and o.scope = 'area'  and o.scope_id = s.area_id)
           or (o.level = 'LEA'  and o.scope = 'store' and o.scope_id = p_store_id) ) ) );
$$;

create or replace function can_see_sales(p_store_id uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select store_in_acting_tenant(p_store_id) and (
    (my_access_level() >= access_see_all('store_sales'))
    or (my_access_level() >= access_see_own('store_sales') and is_my_assigned_store(p_store_id))
    or exists ( select 1 from role_grants g join stores s on s.id = p_store_id
      where g.person_id = current_person_id() and g.role = 'FC' and g.scope = 'company'
        and g.scope_id = s.company_id and s.operation_type = 'fc'
        and g.start_on <= current_date and g.end_on is null )
    or exists ( select 1 from access_overrides o join stores s on s.id = p_store_id
      where o.person_id = current_person_id() and o.starts_on <= current_date
        and (o.expires_on is null or o.expires_on >= current_date)
        and ( o.level = 'MAS'
           or (o.level = 'AREA' and o.scope = 'area'  and o.scope_id = s.area_id)
           or (o.level = 'LEA'  and o.scope = 'store' and o.scope_id = p_store_id) ) ) );
$$;

create or replace function can_edit_budget(p_store_id uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select store_in_acting_tenant(p_store_id) and (
    is_mas()
    or ( coalesce((select allow_sv_budget from store_page_config where tenant_id = current_acting_tenant_id()), false)
         and (
           exists ( select 1 from role_grants g join stores s on s.id = p_store_id
             where g.person_id = current_person_id() and g.role in ('AREA','MGR') and g.scope = 'area'
               and g.scope_id = s.area_id and g.start_on <= current_date and g.end_on is null )
           or exists ( select 1 from role_grants g
             where g.person_id = current_person_id() and g.role in ('AREA','MGR') and g.scope = 'store'
               and g.scope_id = p_store_id and g.start_on <= current_date and g.end_on is null ) ) ) );
$$;
