-- DO'reS 半月の締切を画面から変えられるように。代表 2026-12-19。区分DOS。
--  公開前（collecting/building）だけ・店長以上・記録を残す。延ばしたぶんは締切リマインド(shift_deadline)が拾う。
create or replace function shift_period_set_deadline(p_period uuid, p_date date)
returns void language plpgsql security definer set search_path=public,pg_temp as $$
declare v_store uuid; v_status text; v_old date;
begin
  select store_id, status, submit_deadline into v_store, v_status, v_old from shift_periods where id=p_period and tenant_id=current_tenant_id();
  if v_store is null then raise exception '期間が見つかりません'; end if;
  if not can_manage_store_staff(v_store) then raise exception '締切を変えられるのは店長以上・SV・本部だけです'; end if;
  if v_status not in ('collecting','building') then raise exception '公開したあとの締切は変えられません'; end if;
  update shift_periods set submit_deadline=p_date where id=p_period;
  insert into shift_change_log (store_id, business_date, actor, action, before, after)
    values (v_store, null, current_person_id(), 'deadline', jsonb_build_object('deadline', v_old), jsonb_build_object('deadline', p_date));
end $$;
revoke execute on function shift_period_set_deadline(uuid,date) from public, anon;
grant execute on function shift_period_set_deadline(uuid,date) to authenticated;
