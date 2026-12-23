-- DO'reS 定休日（店ごと）＋予算・目標の日割りに反映。代表 2026-12-23。冪等。
--  ・ルール store_closed_rules：毎週○曜（weekly）／毎月 第n○曜（monthly_nth・nth 1〜5、-1＝最終）。いつから・いつまで付き。
--  ・日付 store_closed_dates：その日だけ休み（closed）／定休日だけどその日は営業（open）。日付がいちばん強い。
--  ・判定 store_is_closed(店, 日)：日付の決まり → ルール。ほかの画面（シフト・着地予想など）もこれを使えるように。
--  ・日割り：定休日は 0円・休み（印 closed_by_rule）。手で直した日・手で休みにした日はそのまま。残りの日で割る（今の休みと同じ）。
--  ・定休日を足す・消す・日付を変えたら、その店の「今月以降」の日割りを作り直す（過去の月は変えない）。
--  ・登録＝本部（can_edit_budget）と、その店の店長など（can_manage_store_staff）。見る＝その店を見られる人（can_see_store）。

-- 1) 表
create table if not exists store_closed_rules (
  id         uuid primary key default gen_random_uuid(),
  tenant_id  uuid not null references tenants(id) on delete cascade default current_tenant_id(),
  store_id   uuid not null references stores(id) on delete cascade,
  kind       text not null check (kind in ('weekly','monthly_nth')),
  weekday    smallint not null check (weekday between 0 and 6),   -- 0=日〜6=土
  nth        smallint check (nth is null or nth in (1,2,3,4,5,-1)),
  start_on   date,
  end_on     date,
  note       text,
  created_by uuid references people(id) on delete set null,
  created_at timestamptz not null default now(),
  check ((kind = 'weekly' and nth is null) or (kind = 'monthly_nth' and nth is not null)),
  check (start_on is null or end_on is null or start_on <= end_on)
);
create index if not exists idx_scr_store on store_closed_rules (tenant_id, store_id);
comment on table store_closed_rules is '店の定休日のルール（毎週○曜／毎月第n○曜）';

create table if not exists store_closed_dates (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null references tenants(id) on delete cascade default current_tenant_id(),
  store_id      uuid not null references stores(id) on delete cascade,
  business_date date not null,
  kind          text not null check (kind in ('closed','open')),
  note          text,
  created_by    uuid references people(id) on delete set null,
  created_at    timestamptz not null default now(),
  unique (store_id, business_date)
);
comment on table store_closed_dates is '店のその日だけの決まり（closed＝休み／open＝定休日だけど営業）。ルールより強い';

-- 日割りの印：定休日で休み（手で休みにした日と見分ける）
alter table store_budget_daily add column if not exists closed_by_rule boolean not null default false;
alter table store_target_daily add column if not exists closed_by_rule boolean not null default false;

-- 2) 権限・RLS（書くのは関数だけ）
create or replace function store_closed_can_edit(p_store uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from stores where id = p_store and tenant_id = current_tenant_id())
     and (can_edit_budget(p_store) or can_manage_store_staff(p_store));
$$;
grant execute on function store_closed_can_edit(uuid) to authenticated;

alter table store_closed_rules enable row level security;
alter table store_closed_dates enable row level security;
drop policy if exists scr_sel on store_closed_rules;
create policy scr_sel on store_closed_rules for select to authenticated using (tenant_id = current_tenant_id() and can_see_store(store_id));
drop policy if exists scd_sel on store_closed_dates;
create policy scd_sel on store_closed_dates for select to authenticated using (tenant_id = current_tenant_id() and can_see_store(store_id));

-- 3) 判定：その日は休みか（日付の決まり → ルール）
create or replace function store_is_closed(p_store uuid, p_date date)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(
    (select d.kind = 'closed' from store_closed_dates d where d.store_id = p_store and d.business_date = p_date),
    exists (
      select 1 from store_closed_rules r
      where r.store_id = p_store
        and (r.start_on is null or r.start_on <= p_date)
        and (r.end_on is null or r.end_on >= p_date)
        and r.weekday = extract(dow from p_date)::int
        and ( r.kind = 'weekly'
           or (r.nth > 0 and ((extract(day from p_date)::int - 1) / 7 + 1) = r.nth)
           or (r.nth = -1 and (p_date + 7) > (date_trunc('month', p_date) + interval '1 month' - interval '1 day')::date) ) ));
$$;
grant execute on function store_is_closed(uuid, date) to authenticated;

-- 期間の休みの日（シフトの表など画面用）。見られない店は空。
create or replace function store_closed_days_in_range(p_store uuid, p_from date, p_to date)
returns setof date language sql stable security definer set search_path = public, pg_temp as $$
  select g::date from generate_series(p_from, p_to, interval '1 day') g
  where can_see_store(p_store) and store_is_closed(p_store, g::date)
  order by 1;
$$;
grant execute on function store_closed_days_in_range(uuid, date, date) to authenticated;

-- 4) 日割りに定休日を反映（rebuild を作り直す。割り方は 20261221260000 と同じ）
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

  -- 定休日：手で直した日・手で休みにした日は変えない
  update store_budget_daily set closed_by_rule = false
    where tenant_id=v_tenant and store_id=p_store and business_date between v_start and v_end and is_edited and closed_by_rule;
  update store_budget_daily set is_closed = false, closed_by_rule = false
    where tenant_id=v_tenant and store_id=p_store and business_date between v_start and v_end
      and closed_by_rule and not store_is_closed(p_store, business_date);
  insert into store_budget_daily (tenant_id, store_id, business_date, amount, is_edited, is_closed, closed_by_rule)
    select v_tenant, p_store, g::date, 0, false, true, true
    from generate_series(v_start, v_end, interval '1 day') g
    where store_is_closed(p_store, g::date)
  on conflict (tenant_id, store_id, business_date) do update set amount = 0, is_closed = true, closed_by_rule = true, updated_at = now()
    where not store_budget_daily.is_edited and not (store_budget_daily.is_closed and not store_budget_daily.closed_by_rule);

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

  insert into store_budget_daily (tenant_id, store_id, business_date, amount, is_edited, is_closed, closed_by_rule)
    select v_tenant, p_store, a.business_date, a.amount, false, false, false
    from daily_alloc(p_store, v_start, v_end, v_amt - v_edited, v_skip) a
  on conflict (tenant_id, store_id, business_date) do update set amount=excluded.amount, is_edited=false, is_closed=false, closed_by_rule=false, updated_at=now();

  -- 予算の休みを目標にもそろえる（目標の月があるときだけ）
  perform rebuild_target_daily(p_store, v_start);
end $$;
revoke execute on function rebuild_budget_daily(uuid, date) from public, anon;
grant execute on function rebuild_budget_daily(uuid, date) to authenticated;

create or replace function rebuild_target_daily(p_store uuid, p_month date)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_tenant uuid := current_tenant_id();
  v_start date := date_trunc('month', p_month)::date;
  v_end   date := (date_trunc('month', p_month) + interval '1 month' - interval '1 day')::date;
  v_amt numeric; v_edited numeric; v_skip date[]; v_auto int;
begin
  if not exists (select 1 from store_target where tenant_id=v_tenant and store_id=p_store and month=v_start) then return; end if;
  select target_sales into v_amt from store_target where tenant_id=v_tenant and store_id=p_store and month=v_start;
  v_amt := coalesce(v_amt, 0);

  -- 予算で休み → 目標も休み
  insert into store_target_daily (tenant_id, store_id, business_date, amount, is_edited, is_closed, closed_by_budget)
    select v_tenant, p_store, b.business_date, 0, false, true, true
    from store_budget_daily b
    where b.tenant_id=v_tenant and b.store_id=p_store and b.business_date between v_start and v_end and b.is_closed
  on conflict (tenant_id, store_id, business_date) do update set amount=0, is_edited=false, is_closed=true, closed_by_budget=true, updated_at=now();
  -- 予算の休みが外れた → 目標も自動にもどす（定休日なら下でまた休みになる）
  update store_target_daily t set is_closed=false, closed_by_budget=false, closed_by_rule=false, updated_at=now()
    where t.tenant_id=v_tenant and t.store_id=p_store and t.business_date between v_start and v_end and t.closed_by_budget
      and not exists (select 1 from store_budget_daily b
        where b.tenant_id=v_tenant and b.store_id=p_store and b.business_date=t.business_date and b.is_closed);

  -- 定休日（予算の月が無くても目標に効く）：手で直した日・店長が手で休みにした日は変えない
  update store_target_daily set closed_by_rule = false
    where tenant_id=v_tenant and store_id=p_store and business_date between v_start and v_end and is_edited and closed_by_rule;
  update store_target_daily set is_closed = false, closed_by_rule = false
    where tenant_id=v_tenant and store_id=p_store and business_date between v_start and v_end
      and closed_by_rule and not closed_by_budget and not store_is_closed(p_store, business_date);
  insert into store_target_daily (tenant_id, store_id, business_date, amount, is_edited, is_closed, closed_by_rule)
    select v_tenant, p_store, g::date, 0, false, true, true
    from generate_series(v_start, v_end, interval '1 day') g
    where store_is_closed(p_store, g::date)
  on conflict (tenant_id, store_id, business_date) do update set amount = 0, is_closed = true, closed_by_rule = true, updated_at = now()
    where not store_target_daily.is_edited
      and not (store_target_daily.is_closed and not store_target_daily.closed_by_rule and not store_target_daily.closed_by_budget);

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

  insert into store_target_daily (tenant_id, store_id, business_date, amount, is_edited, is_closed, closed_by_budget, closed_by_rule)
    select v_tenant, p_store, a.business_date, a.amount, false, false, false, false
    from daily_alloc(p_store, v_start, v_end, v_amt - v_edited, v_skip) a
  on conflict (tenant_id, store_id, business_date) do update set amount=excluded.amount, is_edited=false, is_closed=false, closed_by_budget=false, closed_by_rule=false, updated_at=now();
end $$;
revoke execute on function rebuild_target_daily(uuid, date) from public, anon;
grant execute on function rebuild_target_daily(uuid, date) to authenticated;

-- 5) その店の「今月以降」の日割りを作り直す（予算か目標がある月だけ。過去の月は変えない）
create or replace function rebuild_store_daily_from_now(p_store uuid)
returns int language plpgsql security definer set search_path = public, pg_temp as $$
declare v_from date := date_trunc('month', (now() at time zone 'Asia/Tokyo'))::date; m date; n int := 0;
begin
  for m in
    select month from store_budget where tenant_id = current_tenant_id() and store_id = p_store and month >= v_from
    union
    select month from store_target where tenant_id = current_tenant_id() and store_id = p_store and month >= v_from
    order by 1
  loop
    perform rebuild_budget_daily(p_store, m);   -- 中で目標も作り直す
    if not exists (select 1 from store_budget where tenant_id = current_tenant_id() and store_id = p_store and month = m) then
      perform rebuild_target_daily(p_store, m);
    end if;
    n := n + 1;
  end loop;
  return n;
end $$;
revoke execute on function rebuild_store_daily_from_now(uuid) from public, anon;

-- 6) 書く関数（登録すると今月以降を作り直す。作り直した月の数を返す）
create or replace function add_store_closed_rule(p_store uuid, p_kind text, p_weekday int, p_nth int default null,
  p_start date default null, p_end date default null, p_note text default null)
returns int language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not store_closed_can_edit(p_store) then raise exception '権限がありません'; end if;
  if p_kind not in ('weekly','monthly_nth') then raise exception '定休日の種類が不正です'; end if;
  if p_weekday is null or p_weekday < 0 or p_weekday > 6 then raise exception '曜日を選んでください'; end if;
  if p_kind = 'monthly_nth' and (p_nth is null or p_nth not in (1,2,3,4,5,-1)) then raise exception '第何週かを選んでください'; end if;
  if p_start is not null and p_end is not null and p_start > p_end then raise exception '「いつから」が「いつまで」より後です'; end if;
  insert into store_closed_rules (tenant_id, store_id, kind, weekday, nth, start_on, end_on, note, created_by)
    values (current_tenant_id(), p_store, p_kind, p_weekday, case when p_kind = 'weekly' then null else p_nth end, p_start, p_end, nullif(btrim(coalesce(p_note,'')),''), current_person_id());
  return rebuild_store_daily_from_now(p_store);
end $$;
revoke execute on function add_store_closed_rule(uuid,text,int,int,date,date,text) from public, anon;
grant execute on function add_store_closed_rule(uuid,text,int,int,date,date,text) to authenticated;

create or replace function delete_store_closed_rule(p_rule uuid)
returns int language plpgsql security definer set search_path = public, pg_temp as $$
declare v_store uuid;
begin
  select store_id into v_store from store_closed_rules where id = p_rule and tenant_id = current_tenant_id();
  if v_store is null then raise exception 'その定休日は見つかりません'; end if;
  if not store_closed_can_edit(v_store) then raise exception '権限がありません'; end if;
  delete from store_closed_rules where id = p_rule;
  return rebuild_store_daily_from_now(v_store);
end $$;
revoke execute on function delete_store_closed_rule(uuid) from public, anon;
grant execute on function delete_store_closed_rule(uuid) to authenticated;

-- 日付の決まり：p_kind='closed'（休み）／'open'（定休日だけど営業）／null（決まりを消す）。今月より前の日は日割りを作り直さない。
create or replace function set_store_closed_date(p_store uuid, p_date date, p_kind text, p_note text default null)
returns int language plpgsql security definer set search_path = public, pg_temp as $$
declare v_from date := date_trunc('month', (now() at time zone 'Asia/Tokyo'))::date;
begin
  if not store_closed_can_edit(p_store) then raise exception '権限がありません'; end if;
  if p_date is null then raise exception '日付がありません'; end if;
  if p_kind is null then
    delete from store_closed_dates where store_id = p_store and business_date = p_date;
  elsif p_kind in ('closed','open') then
    insert into store_closed_dates (tenant_id, store_id, business_date, kind, note, created_by)
      values (current_tenant_id(), p_store, p_date, p_kind, nullif(btrim(coalesce(p_note,'')),''), current_person_id())
    on conflict (store_id, business_date) do update set kind = excluded.kind, note = excluded.note, created_by = excluded.created_by;
  else
    raise exception '種類が不正です';
  end if;
  -- 「この日だけ営業」「その日だけ休み」は手直し・手の休みより優先してその日を自動にもどす
  if p_date >= v_from then
    update store_budget_daily set is_edited = false, is_closed = false, closed_by_rule = false
      where tenant_id = current_tenant_id() and store_id = p_store and business_date = p_date and p_kind is not null;
    update store_target_daily set is_edited = false, is_closed = false, closed_by_rule = false, closed_by_budget = false
      where tenant_id = current_tenant_id() and store_id = p_store and business_date = p_date and p_kind is not null;
    perform rebuild_budget_daily(p_store, p_date);
    perform rebuild_target_daily(p_store, p_date);
    return 1;
  end if;
  return 0;
end $$;
revoke execute on function set_store_closed_date(uuid,date,text,text) from public, anon;
grant execute on function set_store_closed_date(uuid,date,text,text) to authenticated;

-- 作り直す前の確認用：今月以降で作り直す月（予算か目標がある月）
create or replace function store_daily_months_from_now(p_store uuid)
returns setof date language sql stable security definer set search_path = public, pg_temp as $$
  select month from store_budget where tenant_id = current_tenant_id() and store_id = p_store
    and month >= date_trunc('month', (now() at time zone 'Asia/Tokyo'))::date and can_see_store(p_store)
  union
  select month from store_target where tenant_id = current_tenant_id() and store_id = p_store
    and month >= date_trunc('month', (now() at time zone 'Asia/Tokyo'))::date and can_see_store(p_store)
  order by 1;
$$;
grant execute on function store_daily_months_from_now(uuid) to authenticated;
