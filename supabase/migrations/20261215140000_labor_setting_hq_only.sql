-- DO'reS 人時売上シミュ：店の設定（平均時給・社員の月給/人数・係数・休憩・営業時間）を直せるのは本部だけにする。
-- 店長・SV・マネージャーは見るだけ（SELECTのRLS lss_sel は can_see_sales のまま＝閲覧可）。代表決定 2026-12-15。
-- 直し＝SECURITY DEFINER 関数の判定を can_manage_store_staff（店長以上・SV・本部）→ is_mas（本部）に変更。
create or replace function set_labor_store_setting(
  p_store uuid, p_wd numeric, p_we numeric, p_night numeric, p_staff_monthly numeric, p_staff_count integer,
  p_staff_coef numeric, p_part_coef numeric, p_break_h numeric, p_break_min integer, p_open integer, p_close integer, p_biz_days integer
) returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not is_mas() then raise exception '店の設定を直せるのは本部だけです'; end if;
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
