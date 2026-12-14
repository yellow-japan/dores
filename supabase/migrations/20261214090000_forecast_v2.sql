-- DO'reS 着地予想 v2（不具合修正＋予想の順番変更）。代表決定 2026-12-14。
--  直すこと：
--   ① 予算未入力の月でも着地予想を出す。残りの日を飛ばす「定休」は「予算が入っていて、その日が0」のときだけ。
--   ② 残りの日の予想順：①直近4週の同曜日平均 → ②前年同月の同曜日平均 → ③今月これまでの1日平均（実績合計÷売上がある日数）。
--      日割り予算は予想に使わない。客数も同じ順（③は今月の1日平均客数）。
--   ③ 実績は「昨日まで」ではなく「売上が入っている最後の日まで」。最後の日より後は残りの日として予想。
--   ④ 「確定」は過ぎた月だけ（今月は残り0日でも「着地予想」）。is_closed を返す。
--   ⑤ 今月の実績が1日も無いときだけ forecast は null（予想なし）。

-- 戻り値の列が増える（is_closed）ので一度 drop してから作り直す。
drop function if exists store_sales_forecast(uuid, date);
create function store_sales_forecast(p_store uuid, p_month date)
returns table(
  month date, budget numeric, target numeric,
  actual_sales numeric, actual_guests numeric, budget_to_date numeric, through_date date,
  forecast_sales numeric, forecast_guests numeric, forecast_aov numeric,
  budget_forecast numeric, prev_year_sales numeric,
  remaining_days int, needed_daily numeric, method text, is_closed boolean
) language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  v_ms date := date_trunc('month', p_month)::date;
  v_me date := (date_trunc('month', p_month) + interval '1 month - 1 day')::date;
  v_today date := (now() at time zone 'Asia/Tokyo')::date;
  v_cur_ms date := date_trunc('month', v_today)::date;
  v_through date;
  v_is_closed boolean := false;
  v_actual_s numeric := 0; v_actual_g numeric := 0; v_sales_days int := 0;
  v_mavg_s numeric; v_mavg_g numeric;
  v_fore_s numeric; v_fore_g numeric;
  v_budget numeric; v_target numeric; v_prevy numeric;
  v_budget_remain numeric := 0; v_remdays int := 0; v_bud_td numeric := 0;
  v_has_bud boolean := false;
  d date; v_dow int; v_amt numeric; v_pred_s numeric; v_pred_g numeric; v_cnt int;
  v_n_prev int := 0; v_n_month int := 0;
begin
  if not can_see_sales(p_store) then return; end if;

  -- 実績の最終日（through）：過ぎた月＝月末まで / これからの月＝実績なし / 今月＝売上が入っている最後の日
  if v_ms < v_cur_ms then
    v_is_closed := true; v_through := v_me;
  elsif v_ms > v_cur_ms then
    v_through := v_ms - 1;  -- これからの月
  else
    select max(business_date) into v_through from store_daily_sales
      where store_id = p_store and business_date between v_ms and least(v_today, v_me) and net_sales is not null;
    if v_through is null then v_through := v_ms - 1; end if;  -- 今月まだ1日も無い
  end if;

  select sales_budget into v_budget from store_budget  where store_id = p_store and store_budget.month = v_ms;
  select target_sales into v_target from store_target  where store_id = p_store and store_target.month = v_ms;
  select exists (select 1 from store_budget_daily where store_id = p_store and business_date between v_ms and v_me) into v_has_bud;

  if v_through >= v_ms then
    select coalesce(sum(net_sales),0), coalesce(sum(guests),0),
           count(*) filter (where net_sales is not null)
      into v_actual_s, v_actual_g, v_sales_days
      from store_daily_sales where store_id = p_store and business_date between v_ms and v_through;
  end if;
  select coalesce(sum(amount),0) into v_bud_td
    from store_budget_daily where store_id = p_store and business_date between v_ms and v_through;
  select coalesce(sum(net_sales),0) into v_prevy
    from store_daily_sales where store_id = p_store
      and business_date between (v_ms - interval '1 year')::date and (v_me - interval '1 year')::date;

  v_mavg_s := case when v_sales_days > 0 then v_actual_s / v_sales_days else null end;
  v_mavg_g := case when v_sales_days > 0 then v_actual_g / v_sales_days else null end;

  if v_is_closed then
    v_fore_s := v_actual_s; v_fore_g := v_actual_g;              -- 過ぎた月＝確定
  elsif v_sales_days = 0 then
    v_fore_s := null; v_fore_g := null;                         -- 今月まだ実績なし＝予想なし
  else
    v_fore_s := v_actual_s; v_fore_g := v_actual_g;
    for d in select generate_series(v_through + 1, v_me, interval '1 day')::date loop
      select amount into v_amt from store_budget_daily where store_id = p_store and business_date = d;
      v_budget_remain := v_budget_remain + coalesce(v_amt, 0);
      -- 定休で飛ばすのは「予算が入っていて、その日が0」のときだけ。予算未入力の月は全部営業日。
      if v_has_bud and v_amt = 0 then continue; end if;
      v_remdays := v_remdays + 1;
      v_dow := case when exists (select 1 from holidays h where h.holiday_date = d) then 0 else extract(dow from d)::int end;

      -- ① 直近4週の同（実効）曜日。祝日は日曜(0)にまとめる。
      select avg(net_sales), avg(guests), count(*) into v_pred_s, v_pred_g, v_cnt from (
        select net_sales, guests from store_daily_sales s
        where s.store_id = p_store and s.business_date <= v_through and s.net_sales is not null
          and (case when exists (select 1 from holidays h where h.holiday_date = s.business_date) then 0 else extract(dow from s.business_date)::int end) = v_dow
        order by s.business_date desc limit 4
      ) t;

      if coalesce(v_cnt,0) < 1 then
        -- ② 前年同月の同曜日
        select avg(net_sales), avg(guests), count(*) into v_pred_s, v_pred_g, v_cnt from store_daily_sales s
        where s.store_id = p_store
          and s.business_date between (v_ms - interval '1 year')::date and (v_me - interval '1 year')::date
          and s.net_sales is not null
          and (case when exists (select 1 from holidays h where h.holiday_date = s.business_date) then 0 else extract(dow from s.business_date)::int end) = v_dow;
        if coalesce(v_cnt,0) >= 1 then v_n_prev := v_n_prev + 1;
        else
          -- ③ 今月これまでの1日平均（売上・客数）
          v_pred_s := v_mavg_s; v_pred_g := v_mavg_g; v_n_month := v_n_month + 1;
        end if;
      end if;

      v_fore_s := v_fore_s + coalesce(v_pred_s, 0);
      v_fore_g := v_fore_g + coalesce(v_pred_g, 0);
    end loop;
  end if;

  return query select
    v_ms, v_budget, v_target,
    v_actual_s, v_actual_g, v_bud_td, v_through,
    case when v_fore_s is null then null else round(v_fore_s) end,
    case when v_fore_g is null then null else round(v_fore_g) end,
    case when coalesce(v_fore_g,0) > 0 then round(v_fore_s / v_fore_g) else null end,
    round(v_actual_s + v_budget_remain), nullif(v_prevy, 0),
    v_remdays,
    case when v_budget is not null and v_budget > v_actual_s and v_remdays > 0 then round((v_budget - v_actual_s) / v_remdays) else 0 end,
    case when v_n_month > 0 then 'monthavg' when v_n_prev > 0 then 'prevyear' else 'recent' end,
    v_is_closed;
end $$;
grant execute on function store_sales_forecast(uuid, date) to authenticated;
