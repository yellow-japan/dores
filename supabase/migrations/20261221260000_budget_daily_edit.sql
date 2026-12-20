-- 予算・目標を日ごとに直せるように（カレンダー）。代表 2026-12-20。冪等。
--  割り振りの決まり（rebuild_budget_daily / rebuild_target_daily を作り直す）：
--   1. 休みの日（is_closed）＝0円
--   2. 手で直した日（is_edited）＝その金額のまま
--   3. 残り＝月の金額−手で直した日の合計。休みでも手直しでもない日に、曜日の重みで割る
--   4. 端数は積み上げて丸める（最後の日でそろう）＝日の合計＝月の金額ぴったり
--   5. 残りがマイナス＝保存させない（エラー）
--  予算で休みにした日は目標でも休み（closed_by_budget の印。店長は外せない・外せるのは本部＝予算側）。
--  月の予算を保存し直しても手直し・休みはそのまま（save_budget_admin の「全部作り直す」のときだけ消す＝従来どおり）。

alter table store_target_daily add column if not exists closed_by_budget boolean not null default false;
comment on column store_target_daily.closed_by_budget is '予算で休みにした日なので目標も休み（本部が予算側で外すまで外せない）';

-- -------------------------------------------------------------
-- 割り振りの計算だけ（書き込まない）。p_skip の日は除き、p_rem を重みで割る。
-- 積み上げ丸め：各日＝round(残り×累積重み/総重み)−前日までの分。合計は必ず p_rem。
-- 重みが全部0なら均等に割る。
-- -------------------------------------------------------------
create or replace function daily_alloc(p_store uuid, p_start date, p_end date, p_rem numeric, p_skip date[])
returns table (business_date date, amount numeric)
language sql stable security definer set search_path = public, pg_temp as $$
  with d as (
    select g::date as dt, budget_day_weight(p_store, g::date) as w
    from generate_series(p_start, p_end, interval '1 day') g
    where not (g::date = any(coalesce(p_skip, '{}'::date[])))
  ), t as (
    select coalesce(sum(w), 0) as tw, count(*) as n from d
  ), c as (
    select d.dt,
      case when t.tw > 0 then sum(d.w) over (order by d.dt) / t.tw
           else (row_number() over (order by d.dt))::numeric / nullif(t.n, 0) end as cum
    from d, t
  ), r as (
    select dt, round(p_rem * cum) as upto from c
  )
  select dt, upto - coalesce(lag(upto) over (order by dt), 0) from r;
$$;
revoke execute on function daily_alloc(uuid, date, date, numeric, date[]) from public, anon;
grant execute on function daily_alloc(uuid, date, date, numeric, date[]) to authenticated;

-- -------------------------------------------------------------
-- 予算の日割り
-- -------------------------------------------------------------
create or replace function rebuild_budget_daily(p_store uuid, p_month date)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_tenant uuid := current_tenant_id();
  v_start date := date_trunc('month', p_month)::date;
  v_end   date := (date_trunc('month', p_month) + interval '1 month' - interval '1 day')::date;
  v_amt numeric; v_edited numeric; v_skip date[]; v_auto int;
begin
  select sales_budget into v_amt from store_budget where tenant_id=v_tenant and store_id=p_store and month=v_start;
  v_amt := coalesce(v_amt, 0);

  update store_budget_daily set amount = 0
    where tenant_id=v_tenant and store_id=p_store and business_date between v_start and v_end and is_closed and amount <> 0;
  select coalesce(sum(amount) filter (where is_edited and not is_closed), 0),
         coalesce(array_agg(business_date) filter (where is_edited or is_closed), '{}')
    into v_edited, v_skip
    from store_budget_daily where tenant_id=v_tenant and store_id=p_store and business_date between v_start and v_end;

  if v_amt - v_edited < 0 then raise exception '直した日の合計が月の予算をこえています'; end if;
  v_auto := (v_end - v_start + 1) - cardinality(v_skip);
  if v_auto = 0 and v_amt - v_edited <> 0 then
    raise exception '自動で割る日がありません（直した日の合計を月の予算に合わせてください）';
  end if;

  insert into store_budget_daily (tenant_id, store_id, business_date, amount, is_edited, is_closed)
    select v_tenant, p_store, a.business_date, a.amount, false, false
    from daily_alloc(p_store, v_start, v_end, v_amt - v_edited, v_skip) a
  on conflict (tenant_id, store_id, business_date) do update set amount=excluded.amount, is_edited=false, is_closed=false, updated_at=now();

  -- 予算の休みを目標にもそろえる（目標の月があるときだけ）
  perform rebuild_target_daily(p_store, v_start);
end $$;
revoke execute on function rebuild_budget_daily(uuid, date) from public, anon;
grant execute on function rebuild_budget_daily(uuid, date) to authenticated;

-- -------------------------------------------------------------
-- 目標の日割り（予算で休みの日は目標でも休み）
-- -------------------------------------------------------------
create or replace function rebuild_target_daily(p_store uuid, p_month date)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_tenant uuid := current_tenant_id();
  v_start date := date_trunc('month', p_month)::date;
  v_end   date := (date_trunc('month', p_month) + interval '1 month' - interval '1 day')::date;
  v_amt numeric; v_edited numeric; v_skip date[]; v_auto int;
begin
  -- 目標の月が無ければ何も作らない（「目標なし」のまま）
  if not exists (select 1 from store_target where tenant_id=v_tenant and store_id=p_store and month=v_start) then return; end if;
  select target_sales into v_amt from store_target where tenant_id=v_tenant and store_id=p_store and month=v_start;
  v_amt := coalesce(v_amt, 0);

  -- 予算で休み → 目標も休み
  insert into store_target_daily (tenant_id, store_id, business_date, amount, is_edited, is_closed, closed_by_budget)
    select v_tenant, p_store, b.business_date, 0, false, true, true
    from store_budget_daily b
    where b.tenant_id=v_tenant and b.store_id=p_store and b.business_date between v_start and v_end and b.is_closed
  on conflict (tenant_id, store_id, business_date) do update set amount=0, is_edited=false, is_closed=true, closed_by_budget=true, updated_at=now();
  -- 予算の休みが外れた → 目標も自動にもどす
  update store_target_daily t set is_closed=false, closed_by_budget=false, updated_at=now()
    where t.tenant_id=v_tenant and t.store_id=p_store and t.business_date between v_start and v_end and t.closed_by_budget
      and not exists (select 1 from store_budget_daily b
        where b.tenant_id=v_tenant and b.store_id=p_store and b.business_date=t.business_date and b.is_closed);

  update store_target_daily set amount = 0
    where tenant_id=v_tenant and store_id=p_store and business_date between v_start and v_end and is_closed and amount <> 0;
  select coalesce(sum(amount) filter (where is_edited and not is_closed), 0),
         coalesce(array_agg(business_date) filter (where is_edited or is_closed), '{}')
    into v_edited, v_skip
    from store_target_daily where tenant_id=v_tenant and store_id=p_store and business_date between v_start and v_end;

  if v_amt - v_edited < 0 then raise exception '直した日の合計が月の目標をこえています'; end if;
  v_auto := (v_end - v_start + 1) - cardinality(v_skip);
  if v_auto = 0 and v_amt - v_edited <> 0 then
    raise exception '自動で割る日がありません（直した日の合計を月の目標に合わせてください）';
  end if;

  insert into store_target_daily (tenant_id, store_id, business_date, amount, is_edited, is_closed, closed_by_budget)
    select v_tenant, p_store, a.business_date, a.amount, false, false, false
    from daily_alloc(p_store, v_start, v_end, v_amt - v_edited, v_skip) a
  on conflict (tenant_id, store_id, business_date) do update set amount=excluded.amount, is_edited=false, is_closed=false, closed_by_budget=false, updated_at=now();
end $$;
revoke execute on function rebuild_target_daily(uuid, date) from public, anon;
grant execute on function rebuild_target_daily(uuid, date) to authenticated;

-- -------------------------------------------------------------
-- 予算の日を直す（本部）。p_closed=true で休み（0円）。同じ月を割り振り直す。
-- -------------------------------------------------------------
create or replace function set_budget_day(p_store uuid, p_date date, p_amount numeric, p_closed boolean default false)
returns boolean language plpgsql security definer set search_path = public, pg_temp as $$
declare v_closed boolean := coalesce(p_closed, false);
begin
  if not can_edit_budget(p_store) then raise exception '権限がありません'; end if;
  if not exists (select 1 from stores where id=p_store and tenant_id=current_tenant_id()) then raise exception 'その店は見つかりません'; end if;
  if p_date is null then raise exception '日付がありません'; end if;
  if not v_closed then
    if p_amount is null or p_amount < 0 then raise exception '金額は0円以上で入れてください'; end if;
    if not exists (select 1 from store_budget where tenant_id=current_tenant_id() and store_id=p_store
                     and month=date_trunc('month', p_date)::date and sales_budget is not null) then
      raise exception '先に月の予算を保存してください';
    end if;
  end if;
  insert into store_budget_daily (tenant_id, store_id, business_date, amount, is_edited, is_closed, updated_by)
    values (current_tenant_id(), p_store, p_date, case when v_closed then 0 else round(p_amount) end, not v_closed, v_closed, current_person_id())
  on conflict (tenant_id, store_id, business_date) do update set
    amount=excluded.amount, is_edited=excluded.is_edited, is_closed=excluded.is_closed, updated_by=excluded.updated_by, updated_at=now();
  perform rebuild_budget_daily(p_store, p_date);
  return true;
end $$;
revoke execute on function set_budget_day(uuid,date,numeric,boolean) from public, anon;
grant execute on function set_budget_day(uuid,date,numeric,boolean) to authenticated;

create or replace function reset_budget_day(p_store uuid, p_date date)
returns boolean language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not can_edit_budget(p_store) then raise exception '権限がありません'; end if;
  update store_budget_daily set is_edited=false, is_closed=false, updated_by=current_person_id()
    where tenant_id=current_tenant_id() and store_id=p_store and business_date=p_date;
  perform rebuild_budget_daily(p_store, p_date);
  return true;
end $$;
revoke execute on function reset_budget_day(uuid,date) from public, anon;
grant execute on function reset_budget_day(uuid,date) to authenticated;

-- 月の手直し・休みを全部やめて自動にもどす（予算）
create or replace function reset_budget_month(p_store uuid, p_month date)
returns boolean language plpgsql security definer set search_path = public, pg_temp as $$
declare v_start date := date_trunc('month', p_month)::date;
begin
  if not can_edit_budget(p_store) then raise exception '権限がありません'; end if;
  update store_budget_daily set is_edited=false, is_closed=false, updated_by=current_person_id()
    where tenant_id=current_tenant_id() and store_id=p_store
      and business_date >= v_start and business_date < (v_start + interval '1 month');
  perform rebuild_budget_daily(p_store, v_start);
  return true;
end $$;
revoke execute on function reset_budget_month(uuid,date) from public, anon;
grant execute on function reset_budget_month(uuid,date) to authenticated;

-- -------------------------------------------------------------
-- 目標の日を直す（店長・本部）。予算で休みの日は直せない。
-- -------------------------------------------------------------
create or replace function set_target_day(p_store uuid, p_date date, p_amount numeric, p_closed boolean default false)
returns boolean language plpgsql security definer set search_path = public, pg_temp as $$
declare v_closed boolean := coalesce(p_closed, false);
begin
  if not can_edit_target(p_store) then raise exception '権限がありません'; end if;
  if not exists (select 1 from stores where id=p_store and tenant_id=current_tenant_id()) then raise exception 'その店は見つかりません'; end if;
  if p_date is null then raise exception '日付がありません'; end if;
  if exists (select 1 from store_budget_daily where tenant_id=current_tenant_id() and store_id=p_store and business_date=p_date and is_closed) then
    raise exception '本部が予算で休みにした日です（目標でも休み）';
  end if;
  if not exists (select 1 from store_target where tenant_id=current_tenant_id() and store_id=p_store
                   and month=date_trunc('month', p_date)::date and target_sales is not null) then
    raise exception '先に月の目標を保存してください';
  end if;
  if not v_closed and (p_amount is null or p_amount < 0) then raise exception '金額は0円以上で入れてください'; end if;
  insert into store_target_daily (tenant_id, store_id, business_date, amount, is_edited, is_closed, closed_by_budget, updated_by)
    values (current_tenant_id(), p_store, p_date, case when v_closed then 0 else round(p_amount) end, not v_closed, v_closed, false, current_person_id())
  on conflict (tenant_id, store_id, business_date) do update set
    amount=excluded.amount, is_edited=excluded.is_edited, is_closed=excluded.is_closed, closed_by_budget=false,
    updated_by=excluded.updated_by, updated_at=now();
  perform rebuild_target_daily(p_store, p_date);
  return true;
end $$;
revoke execute on function set_target_day(uuid,date,numeric,boolean) from public, anon;
grant execute on function set_target_day(uuid,date,numeric,boolean) to authenticated;

create or replace function reset_target_day(p_store uuid, p_date date)
returns boolean language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not can_edit_target(p_store) then raise exception '権限がありません'; end if;
  if exists (select 1 from store_budget_daily where tenant_id=current_tenant_id() and store_id=p_store and business_date=p_date and is_closed) then
    raise exception '本部が予算で休みにした日です（目標でも休み）';
  end if;
  update store_target_daily set is_edited=false, is_closed=false, closed_by_budget=false, updated_by=current_person_id()
    where tenant_id=current_tenant_id() and store_id=p_store and business_date=p_date;
  perform rebuild_target_daily(p_store, p_date);
  return true;
end $$;
revoke execute on function reset_target_day(uuid,date) from public, anon;
grant execute on function reset_target_day(uuid,date) to authenticated;

-- 月の手直し・休みを全部やめて自動にもどす（目標。予算の休みは残る）
create or replace function reset_target_month(p_store uuid, p_month date)
returns boolean language plpgsql security definer set search_path = public, pg_temp as $$
declare v_start date := date_trunc('month', p_month)::date;
begin
  if not can_edit_target(p_store) then raise exception '権限がありません'; end if;
  update store_target_daily set is_edited=false, is_closed=false, closed_by_budget=false, updated_by=current_person_id()
    where tenant_id=current_tenant_id() and store_id=p_store
      and business_date >= v_start and business_date < (v_start + interval '1 month');
  perform rebuild_target_daily(p_store, v_start);
  return true;
end $$;
revoke execute on function reset_target_month(uuid,date) from public, anon;
grant execute on function reset_target_month(uuid,date) to authenticated;

-- -------------------------------------------------------------
-- 旧い関数は新しい決まりに合わせる（中身を新関数へ）
-- -------------------------------------------------------------
create or replace function set_budget_daily(p_store uuid, p_date date, p_amount numeric, p_closed boolean default false)
returns boolean language sql security definer set search_path = public, pg_temp as $$
  select set_budget_day(p_store, p_date, p_amount, p_closed);
$$;
create or replace function set_target_daily(p_store uuid, p_date date, p_amount numeric, p_closed boolean default false)
returns boolean language sql security definer set search_path = public, pg_temp as $$
  select set_target_day(p_store, p_date, p_amount, p_closed);
$$;
create or replace function reset_budget_daily(p_store uuid, p_date date)
returns boolean language sql security definer set search_path = public, pg_temp as $$
  select reset_budget_day(p_store, p_date);
$$;
create or replace function reset_target_daily(p_store uuid, p_date date)
returns boolean language sql security definer set search_path = public, pg_temp as $$
  select reset_target_day(p_store, p_date);
$$;
