-- DO'reS 店舗の追加（本部）＋店舗ページ用の人時売上まとめ。代表 2026-12-19。
--  ・add_store：本部だけが店舗を足せる（店名・エリア・直営/FC・状態）。採用の店舗選択には stores を見るので自動で出る。
--  ・store_sph_month：月の人時売上（予測＝目標/直近4週同曜日平均、実績＝その日までの実売上）。labor_plan.total_hours＝店舗勤務時間。

-- 1) 本部だけ：店舗を足す（dinii連携は後から。重複コードは避けて採番）
create or replace function add_store(p_name text, p_area text, p_operation text default 'direct', p_status text default 'preparing')
returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare v_tenant uuid := current_tenant_id(); v_store uuid; v_comp uuid; v_brand uuid; v_area uuid; v_seq int; v_code text;
begin
  if not is_mas() then raise exception '店舗を追加できるのは本部だけです'; end if;
  if coalesce(btrim(p_name),'') = '' then raise exception '店名を入れてください'; end if;
  if p_operation not in ('direct','fc') then raise exception '直営かFCを選んでください'; end if;
  if p_status not in ('preparing','open') then p_status := 'preparing'; end if;
  v_comp  := import_ensure_company(v_tenant, case when p_operation='fc' then 'FCパートナー' else '自社' end, case when p_operation='fc' then 'fc_partner' else 'own' end);
  v_brand := import_ensure_brand(v_tenant, 'yellow');
  v_area  := import_ensure_area(v_tenant, nullif(btrim(p_area),''));
  select count(*)+1 into v_seq from stores where tenant_id = v_tenant;
  loop
    v_code := 'S' || lpad(v_seq::text, 3, '0');
    exit when not exists (select 1 from stores where tenant_id = v_tenant and store_code = v_code);
    v_seq := v_seq + 1;
  end loop;
  insert into stores (tenant_id, store_code, name, brand_id, area_id, company_id, operation_type, status)
    values (v_tenant, v_code, btrim(p_name), v_brand, v_area, v_comp, p_operation, p_status)
    returning id into v_store;
  return v_store;
end $$;
revoke execute on function add_store(text, text, text, text) from public, anon;
grant execute on function add_store(text, text, text, text) to authenticated;

-- 2) 月の人時売上まとめ（店舗ページのカード用）。シフト(labor_plan)がある日だけを母数にする。
--    予測：目標売上/直近4週同曜日平均 を Σ ÷ Σ店舗勤務時間。実績：その日までの実売上 Σ ÷ Σ店舗勤務時間。
create or replace function store_sph_month(p_store uuid, p_ms date, p_me date, p_today date)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  rec record; v_dow int; v_c numeric; v_a numeric; v_t numeric;
  s_plan numeric := 0; s_target numeric := 0; s_recent numeric := 0;
  s_actual numeric := 0; s_plan_actual numeric := 0; n_days int := 0; n_actual int := 0;
begin
  if not can_see_sales(p_store) then return jsonb_build_object('visible', false); end if;
  for rec in
    select business_date, coalesce(total_hours,0) as h from labor_plan
    where store_id = p_store and business_date between p_ms and p_me and coalesce(total_hours,0) > 0
  loop
    s_plan := s_plan + rec.h; n_days := n_days + 1;
    select amount into v_t from store_target_daily where store_id = p_store and business_date = rec.business_date;
    s_target := s_target + coalesce(v_t, 0);
    v_dow := case when exists (select 1 from holidays h where h.holiday_date = rec.business_date) then 0 else extract(dow from rec.business_date)::int end;
    select avg(net_sales) into v_c from (
      select net_sales from store_daily_sales s
      where s.store_id = p_store and s.business_date < rec.business_date and s.net_sales is not null
        and (case when exists (select 1 from holidays h where h.holiday_date = s.business_date) then 0 else extract(dow from s.business_date)::int end) = v_dow
      order by s.business_date desc limit 4) q;
    s_recent := s_recent + coalesce(v_c, 0);
    if rec.business_date <= p_today then
      select net_sales into v_a from store_daily_sales where store_id = p_store and business_date = rec.business_date;
      if v_a is not null then s_actual := s_actual + v_a; s_plan_actual := s_plan_actual + rec.h; n_actual := n_actual + 1; end if;
    end if;
  end loop;
  return jsonb_build_object(
    'visible', true,
    'plan_hours', round(s_plan, 2), 'days', n_days,
    'target_sales', round(s_target), 'recent_sales', round(s_recent),
    'actual_sales', round(s_actual), 'actual_hours', round(s_plan_actual, 2), 'days_actual', n_actual,
    'sph_target', case when s_plan > 0 then round(s_target / s_plan) else null end,
    'sph_recent', case when s_plan > 0 then round(s_recent / s_plan) else null end,
    'sph_actual', case when s_plan_actual > 0 then round(s_actual / s_plan_actual) else null end
  );
end $$;
grant execute on function store_sph_month(uuid, date, date, date) to authenticated;
