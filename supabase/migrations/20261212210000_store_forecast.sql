-- DO'reS 店舗ページ 着地予想（今のペース）。代表決定 2026-12-12。
--   着地予想＝実績(昨日まで)＋残り日の予想売上。
--   1日の予想＝直近4週の同じ曜日の平均（祝日は日曜扱い）。足りなければ 前年同月同曜日→日割り予算。
--   定休日(日割り予算0)は0。客数も同じ。過去の月は確定の実績（予想なし）。

create or replace function store_sales_forecast(p_store uuid, p_month date)
returns table(
  month date, budget numeric, target numeric,
  actual_sales numeric, actual_guests numeric, budget_to_date numeric, through_date date,
  forecast_sales numeric, forecast_guests numeric, forecast_aov numeric,
  budget_forecast numeric, prev_year_sales numeric,
  remaining_days int, needed_daily numeric, method text
) language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  v_ms date := date_trunc('month', p_month)::date;
  v_me date := (date_trunc('month', p_month) + interval '1 month - 1 day')::date;
  v_today date := (now() at time zone 'Asia/Tokyo')::date;
  v_yesterday date := v_today - 1;
  v_through date;
  v_actual_s numeric := 0; v_actual_g numeric := 0;
  v_fore_s numeric; v_fore_g numeric;
  v_budget numeric; v_target numeric; v_prevy numeric;
  v_budget_remain numeric := 0; v_remdays int := 0; v_bud_td numeric := 0;
  d date; v_dow int; v_amt numeric; v_pred_s numeric; v_pred_g numeric; v_cnt int;
  v_n_prev int := 0; v_n_bud int := 0;
begin
  if not can_see_sales(p_store) then return; end if;

  if v_yesterday >= v_me then v_through := v_me;           -- 過ぎた月：全部が実績
  elsif v_yesterday < v_ms then v_through := v_ms - 1;     -- これからの月：実績なし
  else v_through := v_yesterday; end if;                   -- 今月：昨日まで

  select sales_budget into v_budget from store_budget where store_id = p_store and store_budget.month = v_ms;
  select target_sales into v_target from store_target where store_id = p_store and store_target.month = v_ms;
  select coalesce(sum(net_sales),0), coalesce(sum(guests),0) into v_actual_s, v_actual_g
    from store_daily_sales where store_id = p_store and business_date between v_ms and v_through;
  select coalesce(sum(net_sales),0) into v_prevy
    from store_daily_sales where store_id = p_store
      and business_date between (v_ms - interval '1 year')::date and (v_me - interval '1 year')::date;
  select coalesce(sum(amount),0) into v_bud_td
    from store_budget_daily where store_id = p_store and business_date between v_ms and v_through;

  v_fore_s := v_actual_s; v_fore_g := v_actual_g;

  if v_through < v_me then
    for d in select generate_series(v_through + 1, v_me, interval '1 day')::date loop
      select amount into v_amt from store_budget_daily where store_id = p_store and business_date = d;
      v_budget_remain := v_budget_remain + coalesce(v_amt, 0);
      if coalesce(v_amt, 0) = 0 then continue; end if;      -- 定休/非営業は0
      v_remdays := v_remdays + 1;
      v_dow := case when exists (select 1 from holidays h where h.holiday_date = d) then 0 else extract(dow from d)::int end;

      -- 直近4週の同（実効）曜日。祝日は日曜(0)としてまとめる
      select avg(net_sales), avg(guests), count(*) into v_pred_s, v_pred_g, v_cnt from (
        select net_sales, guests from store_daily_sales s
        where s.store_id = p_store and s.business_date <= v_through and s.net_sales is not null
          and (case when exists (select 1 from holidays h where h.holiday_date = s.business_date) then 0 else extract(dow from s.business_date)::int end) = v_dow
        order by s.business_date desc limit 4
      ) t;

      if coalesce(v_cnt,0) < 1 then
        -- 前年同月の同曜日
        select avg(net_sales), avg(guests), count(*) into v_pred_s, v_pred_g, v_cnt from store_daily_sales s
        where s.store_id = p_store
          and s.business_date between (v_ms - interval '1 year')::date and (v_me - interval '1 year')::date
          and s.net_sales is not null
          and (case when exists (select 1 from holidays h where h.holiday_date = s.business_date) then 0 else extract(dow from s.business_date)::int end) = v_dow;
        if coalesce(v_cnt,0) >= 1 then v_n_prev := v_n_prev + 1;
        else v_pred_s := v_amt; v_pred_g := null; v_n_bud := v_n_bud + 1; end if;
      end if;

      v_fore_s := v_fore_s + coalesce(v_pred_s, 0);
      v_fore_g := v_fore_g + coalesce(v_pred_g, 0);
    end loop;
  end if;

  return query select
    v_ms, v_budget, v_target,
    v_actual_s, v_actual_g, v_bud_td, v_through,
    round(v_fore_s), round(v_fore_g),
    case when v_fore_g > 0 then round(v_fore_s / v_fore_g) else null end,
    round(v_actual_s + v_budget_remain), nullif(v_prevy, 0),
    v_remdays,
    case when v_budget is not null and v_budget > v_actual_s and v_remdays > 0 then round((v_budget - v_actual_s) / v_remdays) else 0 end,
    case when v_n_bud > 0 then 'budget' when v_n_prev > 0 then 'prevyear' else 'recent' end;
end $$;
grant execute on function store_sales_forecast(uuid, date) to authenticated;
