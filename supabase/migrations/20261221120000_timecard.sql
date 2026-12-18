-- DO'reS タイムカード v1（STEP B）。区分DOS。代表 2026-12-18。機能 key: timecard。
--  お店のiPadで打刻（端末ごとの鍵＋本人の4桁暗証番号）。店長があとから直せる（記録が残る）。
--  実働時間を store_labor_daily.actual_hours に入れて PL・Yリーグの人時売上（実際の時間）につなぐ。
--  暗証番号・端末の鍵はハッシュで保存（そのままは持たない）。打刻の時刻はサーバーの時刻を正とする。

-- 0) 端末（iPad）。鍵はハッシュで保存し、発行時だけ本体に渡す。
create table if not exists timecard_devices (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  store_id uuid not null references stores(id) on delete cascade,
  label text not null default '',
  token_hash text not null,
  registered_by uuid references people(id) on delete set null,
  created_at timestamptz not null default now(), last_used_at timestamptz, revoked_at timestamptz
);
create index if not exists tcd_store on timecard_devices (store_id);
alter table timecard_devices enable row level security;
drop policy if exists tcd_sel on timecard_devices;
create policy tcd_sel on timecard_devices for select to authenticated using (tenant_id=current_tenant_id() and can_manage_store_staff(store_id));

-- 1) 暗証番号（本人ごと・ハッシュ）。初回は店長が仮番号→本人が変える。
create table if not exists timecard_pins (
  person_id uuid primary key references people(id) on delete cascade,
  tenant_id uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  pin_hash text not null,
  must_change boolean not null default false,
  fail_count int not null default 0, locked_until timestamptz,
  updated_at timestamptz not null default now()
);
alter table timecard_pins enable row level security; -- 本人の判定はRPC経由（ここでは誰にも素の行は見せない）
drop policy if exists tcp_sel on timecard_pins;
create policy tcp_sel on timecard_pins for select to authenticated using (false);

-- 2) 打刻の生データ
create table if not exists timecard_punches (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  store_id uuid not null references stores(id) on delete cascade,
  person_id uuid not null references people(id) on delete cascade,
  business_date date not null,
  kind text not null check (kind in ('in','break_in','break_out','out')),
  punched_at timestamptz not null default now(),
  device_id uuid references timecard_devices(id) on delete set null,
  source text not null default 'device' check (source in ('device','manager_fix')),
  voided boolean not null default false,
  created_by uuid references people(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists tcp_pd on timecard_punches (person_id, business_date);
create index if not exists tcp_sd on timecard_punches (store_id, business_date);
alter table timecard_punches enable row level security;
drop policy if exists tcpu_sel on timecard_punches;
-- 本人は自分の打刻、店長以上は店の打刻
create policy tcpu_sel on timecard_punches for select to authenticated using (
  tenant_id=current_tenant_id() and (person_id=current_person_id() or can_manage_store_staff(store_id)));

-- 3) 日ごとのまとめ（打刻から作る）
create table if not exists timecard_days (
  tenant_id uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  store_id uuid not null references stores(id) on delete cascade,
  person_id uuid not null references people(id) on delete cascade,
  business_date date not null,
  in_at timestamptz, out_at timestamptz, break_min int not null default 0,
  work_min int not null default 0, night_min int not null default 0,
  updated_at timestamptz not null default now(),
  primary key (person_id, business_date, store_id)
);
alter table timecard_days enable row level security;
drop policy if exists tcday_sel on timecard_days;
create policy tcday_sel on timecard_days for select to authenticated using (
  tenant_id=current_tenant_id() and (person_id=current_person_id() or can_manage_store_staff(store_id)));

-- 4) 店長が直した記録
create table if not exists timecard_fix_log (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null default current_tenant_id(),
  store_id uuid, person_id uuid, business_date date, actor uuid references people(id) on delete set null,
  reason text, before jsonb, after jsonb, at timestamptz not null default now()
);
alter table timecard_fix_log enable row level security;
drop policy if exists tcfl_sel on timecard_fix_log;
create policy tcfl_sel on timecard_fix_log for select to authenticated using (tenant_id=current_tenant_id() and can_manage_store_staff(store_id));

-- 5) 月の締め（店×月）。締めたら本部しか直せない。
create table if not exists timecard_month_close (
  store_id uuid not null references stores(id) on delete cascade,
  tenant_id uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  month date not null, -- 月初
  closed_at timestamptz not null default now(), closed_by uuid references people(id) on delete set null,
  primary key (store_id, month)
);
alter table timecard_month_close enable row level security;
drop policy if exists tcmc_sel on timecard_month_close;
create policy tcmc_sel on timecard_month_close for select to authenticated using (tenant_id=current_tenant_id() and can_manage_store_staff(store_id));

-- ========== 便利関数 ==========
-- 打刻時刻→その打刻が属する営業日（朝5時くぎり：5時より前は前の日）
create or replace function tc_business_date(p_at timestamptz) returns date language sql immutable set search_path=public,pg_temp as $$
  select case when extract(hour from (p_at at time zone 'Asia/Tokyo')) < 5
    then ((p_at at time zone 'Asia/Tokyo')::date - 1) else (p_at at time zone 'Asia/Tokyo')::date end;
$$;

-- 営業日00:00(JST)からの分
create or replace function tc_min_of(p_date date, p_at timestamptz) returns int language sql immutable set search_path=public,pg_temp as $$
  select (extract(epoch from (p_at - (p_date::timestamp at time zone 'Asia/Tokyo')))/60)::int;
$$;

-- 2つの区間[a,b)と[c,d)の重なり分
create or replace function tc_overlap(a int, b int, c int, d int) returns int language sql immutable set search_path=public,pg_temp as $$
  select greatest(0, least(b,d) - greatest(a,c));
$$;

-- 日のまとめを打刻から作り直す（＋ store_labor_daily.actual_hours を更新）
create or replace function timecard_recompute_day(p_person uuid, p_date date, p_store uuid)
returns void language plpgsql security definer set search_path=public,pg_temp as $$
declare r record; v_open int; v_work int := 0; v_night int := 0; v_in timestamptz; v_out timestamptz; v_ten uuid;
  v_first boolean := true; v_m int; v_seg_s int; v_act numeric;
begin
  v_ten := (select tenant_id from stores where id=p_store);
  for r in
    select kind, punched_at from timecard_punches
    where person_id=p_person and business_date=p_date and store_id=p_store and not voided
    order by punched_at
  loop
    if r.kind='in' and v_first then v_in := r.punched_at; v_first := false; end if;
    if r.kind='out' then v_out := r.punched_at; end if;
    v_m := tc_min_of(p_date, r.punched_at);
    if r.kind in ('in','break_out') then v_open := v_m;
    elsif r.kind in ('break_in','out') and v_open is not null then
      v_work := v_work + greatest(0, v_m - v_open);
      -- 夜間 22:00(1320)〜翌5:00(1740)
      v_night := v_night + tc_overlap(v_open, v_m, 1320, 1740);
      v_open := null;
    end if;
  end loop;

  if v_in is null and v_out is null and v_work=0 then
    delete from timecard_days where person_id=p_person and business_date=p_date and store_id=p_store;
  else
    insert into timecard_days (tenant_id, store_id, person_id, business_date, in_at, out_at, break_min, work_min, night_min, updated_at)
      values (v_ten, p_store, p_person, p_date, v_in, v_out,
              greatest(0, case when v_in is not null and v_out is not null then (extract(epoch from (v_out - v_in))/60)::int - v_work else 0 end),
              v_work, v_night, now())
    on conflict (person_id, business_date, store_id) do update set in_at=excluded.in_at, out_at=excluded.out_at,
      break_min=excluded.break_min, work_min=excluded.work_min, night_min=excluded.night_min, updated_at=now();
  end if;

  -- 店の実働時間（打刻）をその日ぶん合計して store_labor_daily.actual_hours に入れる
  select coalesce(sum(work_min),0)/60.0 into v_act from timecard_days where store_id=p_store and business_date=p_date;
  update store_labor_daily set actual_hours=v_act where store_id=p_store and business_date=p_date;
  if not found then
    insert into store_labor_daily (tenant_id, store_id, business_date, actual_hours) values (v_ten, p_store, p_date, v_act)
    on conflict (store_id, business_date) do update set actual_hours=excluded.actual_hours;
  end if;
end $$;
grant execute on function timecard_recompute_day(uuid,date,uuid) to authenticated, service_role;

-- ========== 暗証番号 ==========
create or replace function set_my_timecard_pin(p_pin text)
returns void language plpgsql security definer set search_path=public,pg_temp as $$
declare v_me uuid := current_person_id();
begin
  if v_me is null then raise exception 'ログインが必要です'; end if;
  if p_pin !~ '^[0-9]{4}$' then raise exception '暗証番号は数字4桁です'; end if;
  insert into timecard_pins (person_id, tenant_id, pin_hash, must_change, fail_count, locked_until, updated_at)
    values (v_me, current_tenant_id(), encode(sha256(convert_to(p_pin||':'||v_me::text,'UTF8')),'hex'), false, 0, null, now())
  on conflict (person_id) do update set pin_hash=excluded.pin_hash, must_change=false, fail_count=0, locked_until=null, updated_at=now();
end $$;
revoke execute on function set_my_timecard_pin(text) from public, anon;
grant execute on function set_my_timecard_pin(text) to authenticated;

-- 店長が仮の暗証番号を出す（本人が次に変える）
create or replace function set_temp_timecard_pin(p_person uuid, p_pin text)
returns void language plpgsql security definer set search_path=public,pg_temp as $$
declare v_store uuid;
begin
  if p_pin !~ '^[0-9]{4}$' then raise exception '暗証番号は数字4桁です'; end if;
  select store_id into v_store from assignments where person_id=p_person and end_on is null and store_id is not null limit 1;
  if v_store is null or not can_manage_store_staff(v_store) then raise exception '仮番号を出せるのは店長以上・SV・本部だけです'; end if;
  insert into timecard_pins (person_id, tenant_id, pin_hash, must_change, fail_count, locked_until, updated_at)
    values (p_person, current_tenant_id(), encode(sha256(convert_to(p_pin||':'||p_person::text,'UTF8')),'hex'), true, 0, null, now())
  on conflict (person_id) do update set pin_hash=excluded.pin_hash, must_change=true, fail_count=0, locked_until=null, updated_at=now();
end $$;
revoke execute on function set_temp_timecard_pin(uuid,text) from public, anon;
grant execute on function set_temp_timecard_pin(uuid,text) to authenticated;

-- ========== 端末（iPad） ==========
-- 端末を登録（鍵を発行して1回だけ返す。ハッシュだけ保存）
create or replace function register_timecard_device(p_store uuid, p_label text)
returns text language plpgsql security definer set search_path=public,pg_temp as $$
declare v_token text;
begin
  if not can_manage_store_staff(p_store) then raise exception '端末の登録は店長以上・SV・本部だけです'; end if;
  v_token := replace(gen_random_uuid()::text,'-','') || replace(gen_random_uuid()::text,'-','');
  insert into timecard_devices (tenant_id, store_id, label, token_hash, registered_by)
    values (current_tenant_id(), p_store, coalesce(nullif(btrim(p_label),''),'iPad'), encode(sha256(convert_to(v_token,'UTF8')),'hex'), current_person_id());
  return v_token;
end $$;
revoke execute on function register_timecard_device(uuid,text) from public, anon;
grant execute on function register_timecard_device(uuid,text) to authenticated;

create or replace function revoke_timecard_device(p_id uuid)
returns void language plpgsql security definer set search_path=public,pg_temp as $$
declare v_store uuid;
begin
  select store_id into v_store from timecard_devices where id=p_id;
  if v_store is null or not can_manage_store_staff(v_store) then raise exception '権限がありません'; end if;
  update timecard_devices set revoked_at=now() where id=p_id;
end $$;
revoke execute on function revoke_timecard_device(uuid) from public, anon;
grant execute on function revoke_timecard_device(uuid) to authenticated;

-- iPad：鍵で店と「今日の人」を取る（今日シフトのある人を上に）。ログイン不要（anon）。
create or replace function timecard_roster(p_token text)
returns table(person_id uuid, name text, has_shift boolean) language plpgsql security definer set search_path=public,pg_temp as $$
declare v_store uuid; v_ten uuid; v_today date;
begin
  select store_id, tenant_id into v_store, v_ten from timecard_devices where token_hash=encode(sha256(convert_to(coalesce(p_token,''),'UTF8')),'hex') and revoked_at is null;
  if v_store is null then raise exception 'この端末は使えません'; end if;
  update timecard_devices set last_used_at=now() where token_hash=encode(sha256(convert_to(p_token,'UTF8')),'hex');
  v_today := tc_business_date(now());
  return query
    select a.person_id, pe.display_name,
      exists(select 1 from shifts s where s.store_id=v_store and s.business_date=v_today and s.person_id=a.person_id) as has_shift
    from assignments a join people pe on pe.id=a.person_id
    where a.store_id=v_store and a.end_on is null and pe.employment_status='active' and pe.tenant_id=v_ten
    order by has_shift desc, pe.display_name;
end $$;
revoke execute on function timecard_roster(text) from public;
grant execute on function timecard_roster(text) to anon, authenticated;

-- iPad：打刻（鍵＋本人＋暗証番号）。ログイン不要（anon）。サーバーの時刻を正とする。
create or replace function timecard_punch(p_token text, p_person uuid, p_pin text, p_kind text)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare v_dev uuid; v_store uuid; v_ten uuid; v_h text; v_lock timestamptz; v_fail int; v_name text; v_date date; v_at timestamptz := now();
begin
  select id, store_id, tenant_id into v_dev, v_store, v_ten from timecard_devices where token_hash=encode(sha256(convert_to(coalesce(p_token,''),'UTF8')),'hex') and revoked_at is null;
  if v_dev is null then raise exception 'この端末は使えません'; end if;
  if p_kind not in ('in','break_in','break_out','out') then raise exception '打刻の種類が不明です'; end if;
  if not exists (select 1 from assignments where person_id=p_person and store_id=v_store and end_on is null) then raise exception 'この店の人ではありません'; end if;
  select pin_hash, locked_until, fail_count into v_h, v_lock, v_fail from timecard_pins where person_id=p_person;
  if v_h is null then raise exception '暗証番号がまだ決まっていません。店長にご相談ください'; end if;
  if v_lock is not null and v_lock > now() then raise exception '少し待ってからもう一度お試しください'; end if;
  if v_h <> encode(sha256(convert_to(coalesce(p_pin,'')||':'||p_person::text,'UTF8')),'hex') then
    update timecard_pins set fail_count=fail_count+1, locked_until=case when fail_count+1>=5 then now()+interval '1 minute' else null end where person_id=p_person;
    raise exception '暗証番号がちがいます';
  end if;
  update timecard_pins set fail_count=0, locked_until=null where person_id=p_person;
  v_date := tc_business_date(v_at);
  insert into timecard_punches (tenant_id, store_id, person_id, business_date, kind, punched_at, device_id, source, created_by)
    values (v_ten, v_store, p_person, v_date, p_kind, v_at, v_dev, 'device', p_person);
  perform timecard_recompute_day(p_person, v_date, v_store);
  select display_name into v_name from people where id=p_person;
  return jsonb_build_object('ok', true, 'name', v_name, 'kind', p_kind, 'at', to_char(v_at at time zone 'Asia/Tokyo','HH24:MI'));
end $$;
revoke execute on function timecard_punch(text,uuid,text,text) from public;
grant execute on function timecard_punch(text,uuid,text,text) to anon, authenticated;

-- ========== 店長の修正・締め ==========
-- 月が締まっているか
create or replace function tc_is_closed(p_store uuid, p_date date) returns boolean language sql stable security definer set search_path=public,pg_temp as $$
  select exists(select 1 from timecard_month_close where store_id=p_store and month=date_trunc('month',p_date)::date);
$$;
grant execute on function tc_is_closed(uuid,date) to authenticated;

-- 店長が1日の出勤・退勤・休憩を直す（打刻を置き換える）。締めた月は本部だけ。
create or replace function timecard_fix_day(p_person uuid, p_date date, p_store uuid, p_in timestamptz, p_out timestamptz, p_break_min int, p_reason text)
returns void language plpgsql security definer set search_path=public,pg_temp as $$
declare v_before jsonb;
begin
  if not can_manage_store_staff(p_store) then raise exception '直せるのは店長以上・SV・本部だけです'; end if;
  if tc_is_closed(p_store, p_date) and not is_mas() then raise exception '締めた月は本部だけが直せます'; end if;
  select to_jsonb(d) into v_before from timecard_days d where person_id=p_person and business_date=p_date and store_id=p_store;
  -- 既存の打刻を「直し」で置き換える（元のは voided）
  update timecard_punches set voided=true where person_id=p_person and business_date=p_date and store_id=p_store and not voided;
  if p_in is not null then
    insert into timecard_punches (tenant_id, store_id, person_id, business_date, kind, punched_at, source, created_by)
      values (current_tenant_id(), p_store, p_person, p_date, 'in', p_in, 'manager_fix', current_person_id());
  end if;
  if p_in is not null and coalesce(p_break_min,0) > 0 and p_out is not null then
    -- 休憩は真ん中に1回入れる（分数だけ合わせる）
    insert into timecard_punches (tenant_id, store_id, person_id, business_date, kind, punched_at, source, created_by)
      values (current_tenant_id(), p_store, p_person, p_date, 'break_in', p_in + ((p_out - p_in)/2) - (make_interval(mins => p_break_min)/2), 'manager_fix', current_person_id()),
             (current_tenant_id(), p_store, p_person, p_date, 'break_out', p_in + ((p_out - p_in)/2) + (make_interval(mins => p_break_min)/2), 'manager_fix', current_person_id());
  end if;
  if p_out is not null then
    insert into timecard_punches (tenant_id, store_id, person_id, business_date, kind, punched_at, source, created_by)
      values (current_tenant_id(), p_store, p_person, p_date, 'out', p_out, 'manager_fix', current_person_id());
  end if;
  perform timecard_recompute_day(p_person, p_date, p_store);
  insert into timecard_fix_log (tenant_id, store_id, person_id, business_date, actor, reason, before, after)
    select current_tenant_id(), p_store, p_person, p_date, current_person_id(), p_reason, v_before, to_jsonb(d)
    from timecard_days d where person_id=p_person and business_date=p_date and store_id=p_store;
end $$;
revoke execute on function timecard_fix_day(uuid,date,uuid,timestamptz,timestamptz,int,text) from public, anon;
grant execute on function timecard_fix_day(uuid,date,uuid,timestamptz,timestamptz,int,text) to authenticated;

create or replace function timecard_close_month(p_store uuid, p_month date, p_close boolean)
returns void language plpgsql security definer set search_path=public,pg_temp as $$
begin
  if not can_manage_store_staff(p_store) then raise exception '締めは店長以上・SV・本部だけです'; end if;
  if p_close then
    insert into timecard_month_close (store_id, tenant_id, month, closed_by) values (p_store, current_tenant_id(), date_trunc('month',p_month)::date, current_person_id())
    on conflict (store_id, month) do nothing;
  else
    if not is_mas() then raise exception '締めをもどせるのは本部だけです'; end if;
    delete from timecard_month_close where store_id=p_store and month=date_trunc('month',p_month)::date;
  end if;
end $$;
revoke execute on function timecard_close_month(uuid,date,boolean) from public, anon;
grant execute on function timecard_close_month(uuid,date,boolean) to authenticated;

-- 書き出し（給与計算用）：番号・ニックネーム・日・出勤・退勤・休憩・実働・深夜
create or replace function timecard_export(p_store uuid, p_from date, p_to date)
returns table(employee_code text, name text, business_date date, in_at text, out_at text, break_min int, work_min int, night_min int)
language plpgsql stable security definer set search_path=public,pg_temp as $$
begin
  if not can_manage_store_staff(p_store) then raise exception '書き出しは店長以上・SV・本部だけです'; end if;
  return query
    select pe.employee_code, pe.display_name, d.business_date,
      to_char(d.in_at at time zone 'Asia/Tokyo','HH24:MI'), to_char(d.out_at at time zone 'Asia/Tokyo','HH24:MI'),
      d.break_min, d.work_min, d.night_min
    from timecard_days d join people pe on pe.id=d.person_id
    where d.store_id=p_store and d.business_date between p_from and p_to
    order by pe.display_name, d.business_date;
end $$;
revoke execute on function timecard_export(uuid,date,date) from public, anon;
grant execute on function timecard_export(uuid,date,date) to authenticated;

-- 機能は登録ずみ（20261221090000 で timecard を insert）。stage は代表が決める。
