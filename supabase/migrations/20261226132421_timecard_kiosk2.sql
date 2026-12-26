-- DO'reS iPad タイムカードの改善（timecard-kiosk2）。代表 2026-12-26。区分DOS。
--  1) 今日のシフトの時間を名前の横に出す・出勤のひとこと（シフトとの差はサーバーの時刻で計算し、打刻に残す）
--  2) 退勤の押し忘れを閉店の45分後に店長・副店長へお知らせ（1日1回）。シフトの終わりでワンタッチ退勤・本人に聞く
--  3) Wi‑Fi が切れたときの打刻（オフライン打刻）：iPad の時刻のまま・印つき・重複なし・おかしいものは確認待ち
--  4) ヘルプの人を名前で検索して打刻（同じ会社だけ・2文字以上・10人まで）。働いた時間はヘルプ先の店に入る
--  4-2) 本人の「直してください」・店長の「確かめること」（あやしい打刻の印）・本部の「打刻を直した記録」
--  今ある timecard_fix_day・timecard_fix_log・締め（timecard_month_close）はそのまま使う。can_* は使うだけ。
--  公開リポジトリなので実名・店名・暗証番号は書かない。features.stage は変えない。

-- ========== 0) 列・表 ==========
alter table timecard_punches add column if not exists offline boolean not null default false;      -- Wi‑Fi が切れていたときの打刻
alter table timecard_punches add column if not exists client_id text;                              -- iPad が付けた打刻ごとの番号（重複を止める）
alter table timecard_punches add column if not exists device_at timestamptz;                       -- iPad で押した時刻（オフラインのとき）
alter table timecard_punches add column if not exists shift_diff_min int;                          -- シフトとの差（出勤＝開始、退勤＝終わり。＋はおそい）
alter table timecard_punches add column if not exists help_from_store uuid references stores(id) on delete set null; -- ヘルプで来た人の所属店
create unique index if not exists tcp_client_uniq on timecard_punches (device_id, client_id) where client_id is not null;

alter table timecard_fix_log add column if not exists kind text;          -- out_missed / in_missed / break_wrong / other
alter table timecard_fix_log add column if not exists request_id uuid;    -- 本人の「直してください」から直したとき

-- お知らせ（DO'reS の中のお知らせ＋スマホ通知のもと）。同じ人・種類・ref は1回だけ。
create table if not exists timecard_notices (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete restrict,
  person_id uuid not null references people(id) on delete cascade,
  type text not null,  -- tc_missed_out / tc_ask_out / tc_fix_request / tc_fix_done / tc_fix_rejected / tc_no_shift
  ref text not null,
  title text not null, body text not null default '', url text,
  created_at timestamptz not null default now(), pushed_at timestamptz, read_at timestamptz,
  unique (person_id, type, ref)
);
create index if not exists tcn_unpushed on timecard_notices (created_at) where pushed_at is null;
alter table timecard_notices enable row level security;
drop policy if exists tcn_sel on timecard_notices;
create policy tcn_sel on timecard_notices for select to authenticated using (person_id = current_person_id());

-- オフライン打刻の確認待ち（12時間より前・未来・順番がおかしいもの）
create table if not exists timecard_offline_pending (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete restrict,
  store_id uuid not null references stores(id) on delete cascade,
  person_id uuid not null references people(id) on delete cascade,
  kind text not null check (kind in ('in','break_in','break_out','out')),
  device_at timestamptz not null,
  device_id uuid references timecard_devices(id) on delete set null,
  client_id text not null,
  reason text not null,
  status text not null default 'pending' check (status in ('pending','accepted','dismissed')),
  decided_by uuid references people(id) on delete set null, decided_at timestamptz,
  created_at timestamptz not null default now()
);
create unique index if not exists tcop_client_uniq on timecard_offline_pending (device_id, client_id);
create index if not exists tcop_store on timecard_offline_pending (store_id, status);
alter table timecard_offline_pending enable row level security;
drop policy if exists tcop_sel on timecard_offline_pending;
create policy tcop_sel on timecard_offline_pending for select to authenticated using (tenant_id = current_tenant_id() and can_manage_store_staff(store_id));

-- 本人の「直してください」
create table if not exists timecard_fix_requests (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete restrict,
  store_id uuid not null references stores(id) on delete cascade,
  person_id uuid not null references people(id) on delete cascade,
  business_date date not null,
  kind text not null check (kind in ('out_missed','in_missed','break_wrong','other')),
  current_val jsonb not null default '{}'::jsonb,   -- 今の値 {in_at,out_at,break_min}
  requested jsonb not null default '{}'::jsonb,     -- 頼んだ値 {in_at,out_at,break_min}
  note text,
  status text not null default 'pending' check (status in ('pending','approved','rejected')),
  decided_by uuid references people(id) on delete set null, decided_at timestamptz,
  decided_val jsonb, decision_note text,
  created_at timestamptz not null default now()
);
create unique index if not exists tcfr_one_pending on timecard_fix_requests (person_id, business_date, store_id) where status = 'pending';
create index if not exists tcfr_store on timecard_fix_requests (store_id, status);
alter table timecard_fix_requests enable row level security;
drop policy if exists tcfr_sel on timecard_fix_requests;
create policy tcfr_sel on timecard_fix_requests for select to authenticated using (
  tenant_id = current_tenant_id() and (person_id = current_person_id() or can_manage_store_staff(store_id)));

-- あやしい打刻の「確認した」
create table if not exists timecard_flag_checks (
  store_id uuid not null references stores(id) on delete cascade,
  person_id uuid not null references people(id) on delete cascade,
  business_date date not null,
  flag text not null check (flag in ('shift_gap','offline','long_break','no_shift')),
  tenant_id uuid not null references tenants(id) on delete restrict,
  checked_by uuid references people(id) on delete set null,
  checked_at timestamptz not null default now(),
  primary key (store_id, person_id, business_date, flag)
);
alter table timecard_flag_checks enable row level security;
drop policy if exists tcfc_sel on timecard_flag_checks;
create policy tcfc_sel on timecard_flag_checks for select to authenticated using (tenant_id = current_tenant_id() and can_manage_store_staff(store_id));

-- 会社の設定（シフトずれの分）
create table if not exists timecard_company_setting (
  tenant_id uuid primary key references tenants(id) on delete restrict,
  shift_gap_min int not null default 30 check (shift_gap_min between 5 and 240),
  updated_by uuid references people(id) on delete set null, updated_at timestamptz not null default now()
);
alter table timecard_company_setting enable row level security;
drop policy if exists tccs_sel on timecard_company_setting;
create policy tccs_sel on timecard_company_setting for select to authenticated using (tenant_id = current_tenant_id());

create or replace function set_timecard_shift_gap(p_min int)
returns void language plpgsql security definer set search_path=public,pg_temp as $$
begin
  if not is_mas() then raise exception 'シフトずれの分は本部だけが決められます'; end if;
  if p_min is null or p_min < 5 or p_min > 240 then raise exception '5〜240分で入れてください'; end if;
  insert into timecard_company_setting (tenant_id, shift_gap_min, updated_by) values (current_tenant_id(), p_min, current_person_id())
  on conflict (tenant_id) do update set shift_gap_min=excluded.shift_gap_min, updated_by=excluded.updated_by, updated_at=now();
end $$;
revoke execute on function set_timecard_shift_gap(int) from public, anon;
grant execute on function set_timecard_shift_gap(int) to authenticated;

-- ========== 1) 便利関数 ==========
-- 端末の鍵 → 端末・店・会社（使えない鍵は止める）
create or replace function tc_device(p_token text, out dev uuid, out store uuid, out ten uuid)
language plpgsql security definer set search_path=public,pg_temp as $$
begin
  select id, store_id, tenant_id into dev, store, ten from timecard_devices
    where token_hash=encode(sha256(convert_to(coalesce(p_token,''),'UTF8')),'hex') and revoked_at is null;
  if dev is null then raise exception 'この端末は使えません'; end if;
end $$;
revoke execute on function tc_device(text) from public, anon, authenticated;

-- その人のその日・その店のシフトのコマ（確定シフト＋もらったヘルプ）。分は営業日0時から（日をまたぐと1440より大きい）
create or replace function tc_segments(p_store uuid, p_person uuid, p_date date)
returns table(s int, e int) language sql stable security definer set search_path=public,pg_temp as $$
  select (seg->>'start')::int, (seg->>'end')::int
    from shifts sh, jsonb_array_elements(sh.segments) seg
    where sh.store_id=p_store and sh.business_date=p_date and sh.person_id=p_person
  union all
  select (seg->>'start')::int, (seg->>'end')::int
    from labor_help lh, jsonb_array_elements(lh.segments) seg
    where lh.to_store=p_store and lh.business_date=p_date and lh.person_id=p_person;
$$;
revoke execute on function tc_segments(uuid,uuid,date) from public, anon, authenticated;

-- いちばん近いコマ（p_min がコマの中なら そのコマ、外なら 近いほう。終わったコマとの距離は2倍に数えて、これからのコマを少し優先）
create or replace function tc_near_segment(p_store uuid, p_person uuid, p_date date, p_min int, out s int, out e int)
language sql stable security definer set search_path=public,pg_temp as $$
  select x.s, x.e from tc_segments(p_store, p_person, p_date) x
  order by case when p_min between x.s and x.e then 0 when p_min < x.s then x.s - p_min else (p_min - x.e) * 2 end, x.s
  limit 1;
$$;
revoke execute on function tc_near_segment(uuid,uuid,date,int) from public, anon, authenticated;

-- 分 → "HH:MM"（24時より後は 25:00 のように）
create or replace function tc_hm(p_min int) returns text language sql immutable set search_path=public,pg_temp as $$
  select case when p_min is null then null else lpad((p_min/60)::text,2,'0')||':'||lpad((p_min%60)::text,2,'0') end;
$$;
grant execute on function tc_hm(int) to authenticated;

-- 出勤のひとこと（＋はおそい）
create or replace function tc_diff_text(p_diff int) returns text language sql immutable set search_path=public,pg_temp as $$
  select case when p_diff is null then null
    when p_diff < 0 then 'シフトより'||(-p_diff)||'分早い出勤です'
    when p_diff > 0 then 'シフトより'||p_diff||'分おそい出勤です'
    else 'シフトどおりです' end;
$$;

-- この店で打刻してよい人か（この店の人、または同じ会社のほかの店の人＝ヘルプ）。ヘルプなら所属店を返す。
create or replace function tc_punch_person(p_person uuid, p_store uuid, p_ten uuid, out ok boolean, out home uuid)
language plpgsql stable security definer set search_path=public,pg_temp as $$
begin
  ok := false; home := null;
  if not exists (select 1 from people where id=p_person and tenant_id=p_ten and employment_status='active') then return; end if;
  if exists (select 1 from assignments where person_id=p_person and store_id=p_store and end_on is null) then ok := true; return; end if;
  select a.store_id into home from assignments a join stores st on st.id=a.store_id
    where a.person_id=p_person and a.end_on is null and a.store_id is not null and st.tenant_id=p_ten
    order by (a.assignment_type='primary') desc limit 1;
  ok := home is not null;
end $$;
revoke execute on function tc_punch_person(uuid,uuid,uuid) from public, anon, authenticated;

-- お知らせを1件（同じ人・種類・ref は1回だけ）。入ったら true
create or replace function tc_notice(p_ten uuid, p_person uuid, p_type text, p_ref text, p_title text, p_body text, p_url text)
returns boolean language plpgsql security definer set search_path=public,pg_temp as $$
declare n int;
begin
  insert into timecard_notices (tenant_id, person_id, type, ref, title, body, url)
    values (p_ten, p_person, p_type, p_ref, p_title, coalesce(p_body,''), p_url)
  on conflict (person_id, type, ref) do nothing;
  get diagnostics n = row_count;
  return n > 0;
end $$;
revoke execute on function tc_notice(uuid,uuid,text,text,text,text,text) from public, anon, authenticated;

-- 店の店長（LEA）と副店長（所属の役職が「副店長」）
create or replace function tc_store_managers(p_store uuid)
returns table(person_id uuid) language sql stable security definer set search_path=public,pg_temp as $$
  select g.person_id from role_grants g join people p on p.id=g.person_id and p.employment_status='active'
    where g.role='LEA' and g.scope='store' and g.scope_id=p_store and g.end_on is null and g.start_on <= current_date
  union
  select a.person_id from assignments a join people p on p.id=a.person_id and p.employment_status='active'
    where a.store_id=p_store and a.end_on is null and a.position in ('店長','副店長');
$$;
revoke execute on function tc_store_managers(uuid) from public, anon, authenticated;

create or replace function tc_notify_managers(p_store uuid, p_type text, p_ref text, p_title text, p_body text, p_url text)
returns int language plpgsql security definer set search_path=public,pg_temp as $$
declare v_ten uuid; r record; n int := 0;
begin
  select tenant_id into v_ten from stores where id=p_store;
  for r in select person_id from tc_store_managers(p_store) loop
    if tc_notice(v_ten, r.person_id, p_type, p_ref, p_title, p_body, p_url) then n := n + 1; end if;
  end loop;
  return n;
end $$;
revoke execute on function tc_notify_managers(uuid,text,text,text,text,text) from public, anon, authenticated;

-- 今の状態（その店・その営業日の最後の打刻）：yet / work / break / done
create or replace function tc_state(p_store uuid, p_person uuid, p_date date, out st text, out last_kind text, out last_at timestamptz)
language sql stable security definer set search_path=public,pg_temp as $$
  select coalesce(case k.kind when 'in' then 'work' when 'break_out' then 'work' when 'break_in' then 'break' when 'out' then 'done' end, 'yet'),
         k.kind, k.punched_at
  from (select 1) one left join lateral (
    select tp.kind, tp.punched_at from timecard_punches tp
    where tp.store_id=p_store and tp.person_id=p_person and tp.business_date=p_date and not tp.voided
    order by tp.punched_at desc limit 1) k on true;
$$;
revoke execute on function tc_state(uuid,uuid,date) from public, anon, authenticated;

-- 打刻の順番として正しいか（前の打刻 → この打刻）
create or replace function tc_order_ok(p_prev text, p_kind text) returns boolean language sql immutable set search_path=public,pg_temp as $$
  select case
    when p_prev is null then p_kind = 'in'
    when p_prev in ('in','break_out') then p_kind in ('break_in','out')
    when p_prev = 'break_in' then p_kind = 'break_out'
    else false end;  -- 退勤のあとはおかしい（退勤のあとに出勤 など）
$$;

-- 打刻を1件入れる（共通）。シフトとの差・ヘルプの所属店・シフトのない打刻のお知らせ。
create or replace function tc_insert_punch(p_ten uuid, p_store uuid, p_person uuid, p_kind text, p_at timestamptz, p_dev uuid,
  p_offline boolean, p_client text, p_device_at timestamptz, p_home uuid)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare v_date date := tc_business_date(p_at); v_min int; v_s int; v_e int; v_diff int; v_name text; v_n int;
begin
  v_min := tc_min_of(v_date, p_at);
  select x.s, x.e into v_s, v_e from tc_near_segment(p_store, p_person, v_date, v_min) x;
  v_diff := case when v_s is null then null when p_kind='in' then v_min - v_s when p_kind='out' then v_min - v_e else null end;
  insert into timecard_punches (tenant_id, store_id, person_id, business_date, kind, punched_at, device_id, source, created_by,
                                offline, client_id, device_at, shift_diff_min, help_from_store)
    values (p_ten, p_store, p_person, v_date, p_kind, p_at, p_dev, 'device', p_person,
            coalesce(p_offline,false), p_client, p_device_at, v_diff, p_home)
  on conflict (device_id, client_id) where client_id is not null do nothing;
  get diagnostics v_n = row_count;
  if v_n = 0 then return jsonb_build_object('dup', true); end if;
  perform timecard_recompute_day(p_person, v_date, p_store);
  select display_name into v_name from people where id=p_person;
  -- シフトのない打刻は、店長に知らせる（その人・その日・その店で1回）
  if v_s is null then
    perform tc_notify_managers(p_store, 'tc_no_shift', p_person::text||':'||v_date::text,
      'シフトのない打刻（'||v_name||'さん）',
      to_char(v_date,'FMMM/FMDD')||' シフトがない日に打刻がありました。'||case when p_home is not null then 'ヘルプで来た人です。' else '' end||'確かめてください。',
      '/timecard/review?s='||p_store::text||'&d='||v_date::text);
  end if;
  return jsonb_build_object('dup', false, 'name', v_name, 'date', v_date, 'diff', v_diff, 'has_shift', v_s is not null,
    'shift', case when v_s is null then null else tc_hm(v_s)||'〜'||tc_hm(v_e) end);
end $$;
revoke execute on function tc_insert_punch(uuid,uuid,uuid,text,timestamptz,uuid,boolean,text,timestamptz,uuid) from public, anon, authenticated;

-- 暗証番号を確かめる（まちがい5回で1分止める）。合っていれば true。
--  まちがいは例外にせず false を返す（例外にすると、まちがいの回数が巻きもどって止められないため）
create or replace function tc_check_pin(p_person uuid, p_pin text) returns boolean
language plpgsql security definer set search_path=public,pg_temp as $$
declare v_h text; v_lock timestamptz;
begin
  select pin_hash, locked_until into v_h, v_lock from timecard_pins where person_id=p_person;
  if v_h is null then raise exception '暗証番号がまだ決まっていません。店長にご相談ください'; end if;
  if v_lock is not null and v_lock > now() then raise exception '少し待ってからもう一度お試しください'; end if;
  if v_h <> encode(sha256(convert_to(coalesce(p_pin,'')||':'||p_person::text,'UTF8')),'hex') then
    update timecard_pins set fail_count=fail_count+1, locked_until=case when fail_count+1>=5 then now()+interval '1 minute' else null end where person_id=p_person;
    return false;
  end if;
  update timecard_pins set fail_count=0, locked_until=null where person_id=p_person;
  return true;
end $$;
revoke execute on function tc_check_pin(uuid,text) from public, anon, authenticated;

-- ========== 2) iPad：今日の人（シフトの時間・状態・最後の打刻つき） ==========
drop function if exists timecard_roster(text);
create or replace function timecard_roster_at(p_token text, p_now timestamptz)
returns table(person_id uuid, name text, has_shift boolean, shift_start int, shift_end int, status text,
              last_kind text, last_at text, is_helper boolean, home_store text)
language plpgsql security definer set search_path=public,pg_temp as $$
declare d record; v_today date := tc_business_date(p_now); v_min int;
begin
  select * into d from tc_device(p_token);
  update timecard_devices set last_used_at=p_now where id=d.dev;
  v_min := tc_min_of(v_today, p_now);
  return query
  with ppl as (
    select a.person_id pid from assignments a join people pe on pe.id=a.person_id
      where a.store_id=d.store and a.end_on is null and pe.employment_status='active' and pe.tenant_id=d.ten
    union select sh.person_id from shifts sh where sh.store_id=d.store and sh.business_date=v_today and sh.person_id is not null
    union select lh.person_id from labor_help lh where lh.to_store=d.store and lh.business_date=v_today and lh.person_id is not null
    union select tp.person_id from timecard_punches tp where tp.store_id=d.store and tp.business_date=v_today and not tp.voided
  ), x as (
    select pe.id, pe.display_name, sg.s, sg.e, stt.st, stt.last_kind, stt.last_at,
      not exists (select 1 from assignments a where a.person_id=pe.id and a.store_id=d.store and a.end_on is null) helper
    from ppl join people pe on pe.id=ppl.pid and pe.tenant_id=d.ten
    left join lateral tc_near_segment(d.store, pe.id, v_today, v_min) sg on true
    left join lateral tc_state(d.store, pe.id, v_today) stt on true
  )
  select x.id, x.display_name, x.s is not null, x.s, x.e, x.st, x.last_kind,
    to_char(x.last_at at time zone 'Asia/Tokyo','HH24:MI'), x.helper,
    case when x.helper then (select st.name from assignments a join stores st on st.id=a.store_id
      where a.person_id=x.id and a.end_on is null and a.store_id is not null order by (a.assignment_type='primary') desc limit 1) end
  from x
  order by (x.s is not null) desc, x.s nulls last, x.display_name;
end $$;
revoke execute on function timecard_roster_at(text,timestamptz) from public, anon, authenticated;

create or replace function timecard_roster(p_token text)
returns table(person_id uuid, name text, has_shift boolean, shift_start int, shift_end int, status text,
              last_kind text, last_at text, is_helper boolean, home_store text)
language sql security definer set search_path=public,pg_temp as $$
  select * from timecard_roster_at(p_token, now());
$$;
revoke execute on function timecard_roster(text) from public;
grant execute on function timecard_roster(text) to anon, authenticated;

-- ========== 3) iPad：暗証番号を確かめて、出勤のひとことを出す ==========
create or replace function timecard_check_pin_at(p_token text, p_person uuid, p_pin text, p_now timestamptz)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare d record; pp record; v_today date := tc_business_date(p_now); v_min int; v_s int; v_e int; stt record; v_diff int;
begin
  select * into d from tc_device(p_token);
  select * into pp from tc_punch_person(p_person, d.store, d.ten);
  if not pp.ok then raise exception 'この会社の人ではありません'; end if;
  if not tc_check_pin(p_person, p_pin) then return jsonb_build_object('ok', false, 'error', '暗証番号がちがいます'); end if;
  v_min := tc_min_of(v_today, p_now);
  select x.s, x.e into v_s, v_e from tc_near_segment(d.store, p_person, v_today, v_min) x;
  select * into stt from tc_state(d.store, p_person, v_today);
  v_diff := case when v_s is null then null else v_min - v_s end;
  return jsonb_build_object('ok', true, 'status', stt.st,
    'shift', case when v_s is null then null else tc_hm(v_s)||'〜'||tc_hm(v_e) end,
    'diff', v_diff,
    'hint', case when v_s is null then '今日はこの店のシフトがありません。打刻すると、店長に「シフトのない打刻」として知らせます。'
                 else tc_diff_text(v_diff) end,
    'help', pp.home is not null);
end $$;
revoke execute on function timecard_check_pin_at(text,uuid,text,timestamptz) from public, anon, authenticated;

create or replace function timecard_check_pin(p_token text, p_person uuid, p_pin text)
returns jsonb language sql security definer set search_path=public,pg_temp as $$
  select timecard_check_pin_at(p_token, p_person, p_pin, now());
$$;
revoke execute on function timecard_check_pin(text,uuid,text) from public;
grant execute on function timecard_check_pin(text,uuid,text) to anon, authenticated;

-- ========== 4) iPad：打刻（鍵＋本人＋暗証番号）。ヘルプの人も打てる。打刻は止めない（早くても遅くても） ==========
create or replace function timecard_punch_at(p_token text, p_person uuid, p_pin text, p_kind text, p_now timestamptz)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare d record; pp record; r jsonb;
begin
  select * into d from tc_device(p_token);
  if p_kind not in ('in','break_in','break_out','out') then raise exception '打刻の種類が不明です'; end if;
  select * into pp from tc_punch_person(p_person, d.store, d.ten);
  if not pp.ok then raise exception 'この会社の人ではありません'; end if;
  if not tc_check_pin(p_person, p_pin) then return jsonb_build_object('ok', false, 'error', '暗証番号がちがいます'); end if;
  r := tc_insert_punch(d.ten, d.store, p_person, p_kind, p_now, d.dev, false, null, null, pp.home);
  return r || jsonb_build_object('ok', true, 'kind', p_kind, 'at', to_char(p_now at time zone 'Asia/Tokyo','HH24:MI'),
    'hint', case when p_kind='in' and (r->>'diff') is not null then tc_diff_text((r->>'diff')::int) end);
end $$;
revoke execute on function timecard_punch_at(text,uuid,text,text,timestamptz) from public, anon, authenticated;

create or replace function timecard_punch(p_token text, p_person uuid, p_pin text, p_kind text)
returns jsonb language sql security definer set search_path=public,pg_temp as $$
  select timecard_punch_at(p_token, p_person, p_pin, p_kind, now());
$$;
revoke execute on function timecard_punch(text,uuid,text,text) from public;
grant execute on function timecard_punch(text,uuid,text,text) to anon, authenticated;

-- ========== 5) iPad：オフライン打刻をあとで送る ==========
--  暗証番号は確かめられない（ためていない）ので「オフライン」の印つき。iPad の時刻をそのまま使う。
--  同じ番号は2回入らない（dup）。12時間より前・未来・順番がおかしいものは入れずに確認待ち（pending）。
create or replace function timecard_punch_offline_at(p_token text, p_person uuid, p_kind text, p_device_at timestamptz, p_client_id text, p_now timestamptz)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare d record; pp record; v_reason text; v_date date; v_prev text; v_next text; r jsonb;
begin
  select * into d from tc_device(p_token);
  if p_kind not in ('in','break_in','break_out','out') or p_device_at is null
     or coalesce(length(p_client_id),0) not between 8 and 80 then
    return jsonb_build_object('status','rejected','reason','打刻の形がおかしい');
  end if;
  select * into pp from tc_punch_person(p_person, d.store, d.ten);
  if not pp.ok then return jsonb_build_object('status','rejected','reason','この会社の人ではありません'); end if;
  if exists (select 1 from timecard_punches where device_id=d.dev and client_id=p_client_id)
     or exists (select 1 from timecard_offline_pending where device_id=d.dev and client_id=p_client_id) then
    return jsonb_build_object('status','dup');
  end if;

  if p_device_at < p_now - interval '12 hours' then v_reason := '12時間より前の打刻';
  elsif p_device_at > p_now + interval '5 minutes' then v_reason := '未来の時刻の打刻';
  else
    v_date := tc_business_date(p_device_at);
    select kind into v_prev from timecard_punches where person_id=p_person and store_id=d.store and business_date=v_date and not voided and punched_at <= p_device_at
      order by punched_at desc limit 1;
    select kind into v_next from timecard_punches where person_id=p_person and store_id=d.store and business_date=v_date and not voided and punched_at > p_device_at
      order by punched_at limit 1;
    if not tc_order_ok(v_prev, p_kind) or (v_next is not null and not tc_order_ok(p_kind, v_next)) then
      v_reason := '打刻の順番がおかしい（退勤のあとに出勤 など）';
    end if;
  end if;

  if v_reason is not null then
    insert into timecard_offline_pending (tenant_id, store_id, person_id, kind, device_at, device_id, client_id, reason)
      values (d.ten, d.store, p_person, p_kind, p_device_at, d.dev, p_client_id, v_reason)
    on conflict (device_id, client_id) do nothing;
    return jsonb_build_object('status','pending','reason',v_reason);
  end if;

  r := tc_insert_punch(d.ten, d.store, p_person, p_kind, p_device_at, d.dev, true, p_client_id, p_device_at, pp.home);
  if (r->>'dup')::boolean then return jsonb_build_object('status','dup'); end if;
  return jsonb_build_object('status','ok');
end $$;
revoke execute on function timecard_punch_offline_at(text,uuid,text,timestamptz,text,timestamptz) from public, anon, authenticated;

create or replace function timecard_punch_offline(p_token text, p_person uuid, p_kind text, p_device_at timestamptz, p_client_id text)
returns jsonb language sql security definer set search_path=public,pg_temp as $$
  select timecard_punch_offline_at(p_token, p_person, p_kind, p_device_at, p_client_id, now());
$$;
revoke execute on function timecard_punch_offline(text,uuid,text,timestamptz,text) from public;
grant execute on function timecard_punch_offline(text,uuid,text,timestamptz,text) to anon, authenticated;

-- 店長：確認待ちを入れる／見送る
create or replace function timecard_offline_decide(p_id uuid, p_accept boolean)
returns void language plpgsql security definer set search_path=public,pg_temp as $$
declare r timecard_offline_pending%rowtype;
begin
  select * into r from timecard_offline_pending where id=p_id;
  if r.id is null or not can_manage_store_staff(r.store_id) then raise exception '権限がありません'; end if;
  if r.status <> 'pending' then raise exception 'もう決まっています'; end if;
  if p_accept then
    if tc_is_closed(r.store_id, tc_business_date(r.device_at)) and not is_mas() then raise exception '締めた月は本部だけが直せます'; end if;
    perform tc_insert_punch(r.tenant_id, r.store_id, r.person_id, r.kind, r.device_at, r.device_id, true, null, r.device_at,
      (select home from tc_punch_person(r.person_id, r.store_id, r.tenant_id)));
  end if;
  update timecard_offline_pending set status=case when p_accept then 'accepted' else 'dismissed' end,
    decided_by=current_person_id(), decided_at=now() where id=p_id;
end $$;
revoke execute on function timecard_offline_decide(uuid,boolean) from public, anon;
grant execute on function timecard_offline_decide(uuid,boolean) to authenticated;

-- ========== 6) iPad：ヘルプの人をさがす（同じ会社のほかの店・2文字以上・10人まで） ==========
create or replace function timecard_search_helper_at(p_token text, p_query text, p_now timestamptz)
returns table(person_id uuid, name text, home_store text, has_shift boolean, shift_start int, shift_end int)
language plpgsql security definer set search_path=public,pg_temp as $$
declare d record; v_q text := btrim(coalesce(p_query,'')); v_today date := tc_business_date(p_now);
begin
  select * into d from tc_device(p_token);
  if char_length(v_q) < 2 then return; end if;
  v_q := replace(replace(replace(v_q,'\','\\'),'%','\%'),'_','\_');
  return query
  with c as (
    select pe.id, pe.display_name,
      (select st.name from assignments a join stores st on st.id=a.store_id
        where a.person_id=pe.id and a.end_on is null and a.store_id is not null and st.tenant_id=d.ten
        order by (a.assignment_type='primary') desc limit 1) home
    from people pe
    where pe.tenant_id=d.ten and pe.employment_status='active' and pe.display_name ilike v_q||'%'
      and not exists (select 1 from assignments a where a.person_id=pe.id and a.store_id=d.store and a.end_on is null)
  )
  select c.id, c.display_name, c.home, sg.s is not null, sg.s, sg.e
  from c left join lateral (select min(x.s) s, max(x.e) e from tc_segments(d.store, c.id, v_today) x having count(*) > 0) sg on true
  where c.home is not null
  order by (sg.s is not null) desc, c.display_name
  limit 10;
end $$;
revoke execute on function timecard_search_helper_at(text,text,timestamptz) from public, anon, authenticated;

create or replace function timecard_search_helper(p_token text, p_query text)
returns table(person_id uuid, name text, home_store text, has_shift boolean, shift_start int, shift_end int)
language sql security definer set search_path=public,pg_temp as $$
  select * from timecard_search_helper_at(p_token, p_query, now());
$$;
revoke execute on function timecard_search_helper(text,text) from public;
grant execute on function timecard_search_helper(text,text) to anon, authenticated;

-- ========== 7) 退勤の押し忘れ：閉店の45分後に店長・副店長へ（Vercel cron が15分ごと） ==========
--  閉店＝その日のシフトのいちばん遅い終わり（なければ店のディナーの終わり）。営業日は朝5時くぎり。1日1回。
create or replace function timecard_missed_out_scan(p_now timestamptz default now())
returns int language plpgsql security definer set search_path=public,pg_temp as $$
declare r record; v_bd date; v_close int; v_at timestamptz; v_names text; v_cnt int; n int := 0;
begin
  for r in select ss.store_id, st.name, ss.dinner_end from shift_store_setting ss join stores st on st.id=ss.store_id where ss.use_timecard loop
    foreach v_bd in array array[tc_business_date(p_now), tc_business_date(p_now) - 1] loop
      select max((seg->>'end')::int) into v_close from (
        select seg from shifts sh, jsonb_array_elements(sh.segments) seg where sh.store_id=r.store_id and sh.business_date=v_bd
        union all select seg from labor_help lh, jsonb_array_elements(lh.segments) seg where lh.to_store=r.store_id and lh.business_date=v_bd) z;
      v_close := coalesce(v_close, r.dinner_end, 1380);
      v_at := (v_bd::timestamp at time zone 'Asia/Tokyo') + make_interval(mins => v_close + 45);
      if p_now < v_at or p_now >= v_at + interval '6 hours' then continue; end if;
      select count(*), string_agg(pe.display_name||'さん', '、' order by pe.display_name) into v_cnt, v_names
        from people pe
        where exists (select 1 from timecard_punches p where p.person_id=pe.id and p.store_id=r.store_id and p.business_date=v_bd and p.kind='in' and not p.voided)
          and not exists (select 1 from timecard_punches p where p.person_id=pe.id and p.store_id=r.store_id and p.business_date=v_bd and p.kind='out' and not p.voided);
      if v_cnt > 0 then
        n := n + tc_notify_managers(r.store_id, 'tc_missed_out', r.store_id::text||':'||v_bd::text,
          '退勤を押していない人がいます（'||r.name||'）',
          v_cnt||'人：'||v_names||'。押して確かめてください。',
          '/timecard/review?s='||r.store_id::text||'&d='||v_bd::text);
      end if;
    end loop;
  end loop;
  return n;
end $$;
revoke execute on function timecard_missed_out_scan(timestamptz) from public, anon, authenticated;
grant execute on function timecard_missed_out_scan(timestamptz) to service_role;

-- 店長：その日の退勤の押し忘れ（出勤していて退勤がない人）と、シフトの終わり
create or replace function timecard_missed_out_list(p_store uuid, p_date date)
returns table(person_id uuid, name text, in_at timestamptz, shift_start int, shift_end int, suggest_out timestamptz, asked boolean)
language plpgsql stable security definer set search_path=public,pg_temp as $$
begin
  if not can_manage_store_staff(p_store) then raise exception '見られるのは店長以上・SV・本部だけです'; end if;
  return query
  select pe.id, pe.display_name, i.t_in, sg.s, sg.e,
    case when sg.e is null then null else (p_date::timestamp at time zone 'Asia/Tokyo') + make_interval(mins => sg.e) end,
    exists (select 1 from timecard_notices n where n.person_id=pe.id and n.type='tc_ask_out' and n.ref=p_store::text||':'||p_date::text)
  from people pe
  join lateral (select min(p.punched_at) t_in from timecard_punches p where p.person_id=pe.id and p.store_id=p_store and p.business_date=p_date and p.kind='in' and not p.voided) i on i.t_in is not null
  left join lateral tc_near_segment(p_store, pe.id, p_date, tc_min_of(p_date, i.t_in)) sg on true
  where not exists (select 1 from timecard_punches p where p.person_id=pe.id and p.store_id=p_store and p.business_date=p_date and p.kind='out' and not p.voided)
  order by pe.display_name;
end $$;
revoke execute on function timecard_missed_out_list(uuid,date) from public, anon;
grant execute on function timecard_missed_out_list(uuid,date) to authenticated;

-- 店長：ワンタッチで退勤を入れる（今の打刻は残して「退勤」だけ足す）。記録は timecard_fix_log に残す。
create or replace function timecard_fix_out(p_store uuid, p_person uuid, p_date date, p_out timestamptz)
returns void language plpgsql security definer set search_path=public,pg_temp as $$
declare v_before jsonb; v_in timestamptz;
begin
  if not can_manage_store_staff(p_store) then raise exception '直せるのは店長以上・SV・本部だけです'; end if;
  if tc_is_closed(p_store, p_date) and not is_mas() then raise exception '締めた月は本部だけが直せます'; end if;
  if p_out is null then raise exception '退勤の時刻を入れてください'; end if;
  select min(punched_at) into v_in from timecard_punches where person_id=p_person and store_id=p_store and business_date=p_date and kind='in' and not voided;
  if v_in is null then raise exception '出勤の打刻がありません'; end if;
  if exists (select 1 from timecard_punches where person_id=p_person and store_id=p_store and business_date=p_date and kind='out' and not voided) then
    raise exception 'もう退勤が入っています';
  end if;
  if p_out <= v_in then raise exception '退勤は出勤より後にしてください'; end if;
  select to_jsonb(d) into v_before from timecard_days d where person_id=p_person and business_date=p_date and store_id=p_store;
  -- 休憩中のままなら、退勤の時刻で休憩も終える
  if (select kind from timecard_punches where person_id=p_person and store_id=p_store and business_date=p_date and not voided order by punched_at desc limit 1) = 'break_in' then
    insert into timecard_punches (tenant_id, store_id, person_id, business_date, kind, punched_at, source, created_by)
      select tenant_id, p_store, p_person, p_date, 'break_out', p_out, 'manager_fix', current_person_id() from stores where id=p_store;
  end if;
  insert into timecard_punches (tenant_id, store_id, person_id, business_date, kind, punched_at, source, created_by)
    select tenant_id, p_store, p_person, p_date, 'out', p_out, 'manager_fix', current_person_id() from stores where id=p_store;
  perform timecard_recompute_day(p_person, p_date, p_store);
  insert into timecard_fix_log (tenant_id, store_id, person_id, business_date, actor, reason, before, after, kind)
    select st.tenant_id, p_store, p_person, p_date, current_person_id(), '退勤の押し忘れ（店長が入力）', v_before, to_jsonb(d), 'out_missed'
    from timecard_days d join stores st on st.id=d.store_id where d.person_id=p_person and d.business_date=p_date and d.store_id=p_store;
end $$;
revoke execute on function timecard_fix_out(uuid,uuid,date,timestamptz) from public, anon;
grant execute on function timecard_fix_out(uuid,uuid,date,timestamptz) to authenticated;

-- 店長：「本人に聞く」→ 本人に「退勤を押し忘れていませんか？」（その日・その店で1回）
create or replace function timecard_ask_out(p_store uuid, p_person uuid, p_date date)
returns boolean language plpgsql security definer set search_path=public,pg_temp as $$
begin
  if not can_manage_store_staff(p_store) then raise exception '店長以上・SV・本部だけです'; end if;
  return tc_notice((select tenant_id from stores where id=p_store), p_person, 'tc_ask_out', p_store::text||':'||p_date::text,
    '退勤を押し忘れていませんか？',
    to_char(p_date,'FMMM/FMDD')||' の退勤がまだです。押し忘れなら「この日を直してください」から正しい時刻を送ってください。',
    '/timecard/me?d='||p_date::text);
end $$;
revoke execute on function timecard_ask_out(uuid,uuid,date) from public, anon;
grant execute on function timecard_ask_out(uuid,uuid,date) to authenticated;

-- ========== 8) 本人の「直してください」 ==========
create or replace function tc_fix_kind_label(p_kind text) returns text language sql immutable set search_path=public,pg_temp as $$
  select case p_kind when 'out_missed' then '退勤を押し忘れた' when 'in_missed' then '出勤を押し忘れた'
    when 'break_wrong' then '休憩をまちがえた' else 'そのほか' end;
$$;
grant execute on function tc_fix_kind_label(text) to authenticated;

-- 本人：自分の打刻を日ごとに（シフト・出勤・休憩・退勤・締め・確認待ち）
create or replace function my_timecard_days(p_from date, p_to date)
returns table(store_id uuid, store_name text, business_date date, shift_start int, shift_end int,
              in_at timestamptz, out_at timestamptz, break_min int, work_min int, closed boolean,
              req_id uuid, req_status text, req_kind text, decision_note text)
language plpgsql stable security definer set search_path=public,pg_temp as $$
declare v_me uuid := current_person_id();
begin
  if v_me is null then raise exception 'ログインが必要です'; end if;
  return query
  with k as (
    select d.store_id sid, d.business_date bd from timecard_days d where d.person_id=v_me and d.business_date between p_from and p_to
    union select sh.store_id, sh.business_date from shifts sh
      where sh.person_id=v_me and sh.business_date between p_from and least(p_to, tc_business_date(now()))
        and exists (select 1 from shift_periods sp where sp.id=sh.period_id and sp.status in ('published','locked'))
    union select lh.to_store, lh.business_date from labor_help lh where lh.person_id=v_me and lh.business_date between p_from and least(p_to, tc_business_date(now()))
  )
  select k.sid, st.name, k.bd, sg.s, sg.e, d.in_at, d.out_at, d.break_min, d.work_min, tc_is_closed(k.sid, k.bd),
    rq.id, rq.status, rq.kind, rq.decision_note
  from k join stores st on st.id=k.sid
  left join timecard_days d on d.person_id=v_me and d.store_id=k.sid and d.business_date=k.bd
  left join lateral (select min(x.s) s, max(x.e) e from tc_segments(k.sid, v_me, k.bd) x having count(*) > 0) sg on true
  left join lateral (select r.id, r.status, r.kind, r.decision_note from timecard_fix_requests r
    where r.person_id=v_me and r.store_id=k.sid and r.business_date=k.bd order by (r.status='pending') desc, r.created_at desc limit 1) rq on true
  order by k.bd desc, st.name;
end $$;
revoke execute on function my_timecard_days(date,date) from public, anon;
grant execute on function my_timecard_days(date,date) to authenticated;

create or replace function timecard_request_fix(p_store uuid, p_date date, p_kind text, p_in timestamptz, p_out timestamptz, p_break_min int, p_note text)
returns uuid language plpgsql security definer set search_path=public,pg_temp as $$
declare v_me uuid := current_person_id(); v_ten uuid; v_cur jsonb; d timecard_days%rowtype; v_in timestamptz; v_out timestamptz; v_brk int; v_id uuid; v_name text;
begin
  if v_me is null then raise exception 'ログインが必要です'; end if;
  if p_kind not in ('out_missed','in_missed','break_wrong','other') then raise exception '何をまちがえたかを選んでください'; end if;
  select tenant_id into v_ten from stores where id=p_store;
  if v_ten is null or v_ten <> (select tenant_id from people where id=v_me) then raise exception 'この店の打刻は直せません'; end if;
  if not (exists (select 1 from timecard_days x where x.person_id=v_me and x.store_id=p_store and x.business_date=p_date)
       or exists (select 1 from tc_segments(p_store, v_me, p_date))
       or exists (select 1 from assignments a where a.person_id=v_me and a.store_id=p_store and a.end_on is null)) then
    raise exception 'この店の打刻は直せません';
  end if;
  if tc_is_closed(p_store, p_date) then raise exception '締めた月の日は送れません。本部に相談してください'; end if;
  if exists (select 1 from timecard_fix_requests where person_id=v_me and store_id=p_store and business_date=p_date and status='pending') then
    raise exception 'この日はもう店長の確認待ちです';
  end if;
  select * into d from timecard_days x where x.person_id=v_me and x.store_id=p_store and x.business_date=p_date;
  v_cur := jsonb_build_object('in_at', d.in_at, 'out_at', d.out_at, 'break_min', coalesce(d.break_min,0));
  v_in := coalesce(p_in, d.in_at); v_out := coalesce(p_out, d.out_at); v_brk := coalesce(p_break_min, d.break_min, 0);
  if v_brk < 0 or v_brk > 600 then raise exception '休憩の分がおかしいです'; end if;
  if v_in is not null and v_out is not null and v_out <= v_in then raise exception '退勤は出勤より後にしてください'; end if;
  if v_in is null and v_out is null then raise exception '正しい時刻を入れてください'; end if;
  insert into timecard_fix_requests (tenant_id, store_id, person_id, business_date, kind, current_val, requested, note)
    values (v_ten, p_store, v_me, p_date, p_kind, v_cur, jsonb_build_object('in_at', v_in, 'out_at', v_out, 'break_min', v_brk),
            nullif(btrim(coalesce(p_note,'')),''))
  returning id into v_id;
  select display_name into v_name from people where id=v_me;
  perform tc_notify_managers(p_store, 'tc_fix_request', v_me::text||':'||p_date::text,
    '打刻を直してください（'||v_name||'さん）',
    to_char(p_date,'FMMM/FMDD')||' '||tc_fix_kind_label(p_kind)||'。確かめてください。',
    '/timecard/review?s='||p_store::text||'#req-'||v_id::text);
  return v_id;
end $$;
revoke execute on function timecard_request_fix(uuid,date,text,timestamptz,timestamptz,int,text) from public, anon;
grant execute on function timecard_request_fix(uuid,date,text,timestamptz,timestamptz,int,text) to authenticated;

-- 本人：確認待ちを取り下げる
create or replace function timecard_cancel_fix_request(p_id uuid)
returns void language plpgsql security definer set search_path=public,pg_temp as $$
begin
  delete from timecard_fix_requests where id=p_id and person_id=current_person_id() and status='pending';
  if not found then raise exception '取り下げられません'; end if;
end $$;
revoke execute on function timecard_cancel_fix_request(uuid) from public, anon;
grant execute on function timecard_cancel_fix_request(uuid) to authenticated;

-- 店長：店の「直してください」（名前・シフトつき）
create or replace function timecard_fix_requests_for(p_store uuid)
returns table(id uuid, person_id uuid, name text, business_date date, kind text, current_val jsonb, requested jsonb, note text,
              shift_start int, shift_end int, closed boolean, created_at timestamptz)
language plpgsql stable security definer set search_path=public,pg_temp as $$
begin
  if not can_manage_store_staff(p_store) then raise exception '見られるのは店長以上・SV・本部だけです'; end if;
  return query
  select r.id, r.person_id, pe.display_name, r.business_date, r.kind, r.current_val, r.requested, r.note, sg.s, sg.e,
    tc_is_closed(r.store_id, r.business_date), r.created_at
  from timecard_fix_requests r join people pe on pe.id=r.person_id
  left join lateral (select min(x.s) s, max(x.e) e from tc_segments(r.store_id, r.person_id, r.business_date) x having count(*) > 0) sg on true
  where r.store_id=p_store and r.status='pending'
  order by r.created_at;
end $$;
revoke execute on function timecard_fix_requests_for(uuid) from public, anon;
grant execute on function timecard_fix_requests_for(uuid) to authenticated;

-- 店長：OK（頼まれたとおり）／ change（時刻を入れ直す）／ reject（見送り）
create or replace function timecard_decide_fix(p_id uuid, p_action text, p_in timestamptz, p_out timestamptz, p_break_min int, p_note text)
returns void language plpgsql security definer set search_path=public,pg_temp as $$
declare r timecard_fix_requests%rowtype; v_in timestamptz; v_out timestamptz; v_brk int; v_log uuid; v_note text := nullif(btrim(coalesce(p_note,'')),'');
begin
  select * into r from timecard_fix_requests where id=p_id;
  if r.id is null or not can_manage_store_staff(r.store_id) then raise exception '権限がありません'; end if;
  if r.status <> 'pending' then raise exception 'もう決まっています'; end if;
  if p_action not in ('ok','change','reject') then raise exception '決め方が不明です'; end if;
  if p_action = 'reject' then
    update timecard_fix_requests set status='rejected', decided_by=current_person_id(), decided_at=now(), decision_note=v_note where id=p_id;
    perform tc_notice(r.tenant_id, r.person_id, 'tc_fix_rejected', p_id::text, '直してくださいを見送りました',
      to_char(r.business_date,'FMMM/FMDD')||' の打刻は、そのままにしました。'||coalesce('店長から：'||v_note,''), '/timecard/me?d='||r.business_date::text);
    return;
  end if;
  v_in := (r.requested->>'in_at')::timestamptz; v_out := (r.requested->>'out_at')::timestamptz; v_brk := coalesce((r.requested->>'break_min')::int,0);
  if p_action = 'change' then v_in := coalesce(p_in, v_in); v_out := coalesce(p_out, v_out); v_brk := coalesce(p_break_min, v_brk); end if;
  if v_in is not null and v_out is not null and v_out <= v_in then raise exception '退勤は出勤より後にしてください'; end if;
  perform timecard_fix_day(r.person_id, r.business_date, r.store_id, v_in, v_out, v_brk,
    '本人から：'||tc_fix_kind_label(r.kind)||coalesce('（'||r.note||'）',''));
  select id into v_log from timecard_fix_log where person_id=r.person_id and business_date=r.business_date and store_id=r.store_id
    order by at desc limit 1;
  update timecard_fix_log set kind=r.kind, request_id=r.id where id=v_log;
  update timecard_fix_requests set status='approved', decided_by=current_person_id(), decided_at=now(), decision_note=v_note,
    decided_val=jsonb_build_object('in_at', v_in, 'out_at', v_out, 'break_min', v_brk) where id=p_id;
  perform tc_notice(r.tenant_id, r.person_id, 'tc_fix_done', p_id::text, '打刻を直しました',
    to_char(r.business_date,'FMMM/FMDD')||' の打刻を店長が直しました。'||coalesce('店長から：'||v_note,''), '/timecard/me?d='||r.business_date::text);
end $$;
revoke execute on function timecard_decide_fix(uuid,text,timestamptz,timestamptz,int,text) from public, anon;
grant execute on function timecard_decide_fix(uuid,text,timestamptz,timestamptz,int,text) to authenticated;

-- ========== 9) 店長：あやしい打刻（まちがいとは限らない・印だけ） ==========
--  shift_gap：シフトの開始・終わりから N分以上ずれた（N は会社の設定・既定30）
--  offline：Wi‑Fi が切れていたときの打刻
--  long_break：休憩が2時間以上、または ふだん（その人の前60日の平均・3回以上）の2倍以上
--  no_shift：その日シフトがないのに打刻した
create or replace function timecard_flags(p_store uuid, p_from date, p_to date)
returns table(person_id uuid, name text, business_date date, flag text, detail text, checked boolean)
language plpgsql stable security definer set search_path=public,pg_temp as $$
declare v_gap int;
begin
  if not can_manage_store_staff(p_store) then raise exception '見られるのは店長以上・SV・本部だけです'; end if;
  select coalesce((select c.shift_gap_min from timecard_company_setting c join stores st on st.tenant_id=c.tenant_id where st.id=p_store), 30) into v_gap;
  return query
  with d as (
    select x.* from timecard_days x where x.store_id=p_store and x.business_date between p_from and p_to
  ), f as (
    -- シフトずれ（出勤）
    select d.person_id pid, d.business_date bd, 'shift_gap'::text fl,
      'シフト '||tc_hm(sg.s)||' → 出勤 '||to_char(d.in_at at time zone 'Asia/Tokyo','HH24:MI')||'（'||abs(tc_min_of(d.business_date,d.in_at)-sg.s)||'分'||
      case when tc_min_of(d.business_date,d.in_at) > sg.s then 'おそい' else '早い' end||'）' tx
    from d cross join lateral tc_near_segment(p_store, d.person_id, d.business_date, tc_min_of(d.business_date, d.in_at)) sg
    where d.in_at is not null and sg.s is not null and abs(tc_min_of(d.business_date,d.in_at) - sg.s) >= v_gap
    union all
    -- シフトずれ（退勤）
    select d.person_id, d.business_date, 'shift_gap',
      'シフト終わり '||tc_hm(sg.e)||' → 退勤 '||to_char(d.out_at at time zone 'Asia/Tokyo','HH24:MI')||'（'||abs(tc_min_of(d.business_date,d.out_at)-sg.e)||'分'||
      case when tc_min_of(d.business_date,d.out_at) > sg.e then 'おそい' else '早い' end||'）'
    from d cross join lateral tc_near_segment(p_store, d.person_id, d.business_date, tc_min_of(d.business_date, d.out_at)) sg
    where d.out_at is not null and sg.e is not null and abs(tc_min_of(d.business_date,d.out_at) - sg.e) >= v_gap
    union all
    -- オフライン
    select d.person_id, d.business_date, 'offline', 'Wi‑Fi が切れていたときの打刻（'||count(*)||'件）'
    from d join timecard_punches p on p.person_id=d.person_id and p.store_id=p_store and p.business_date=d.business_date and p.offline and not p.voided
    group by d.person_id, d.business_date
    union all
    -- 休憩が長い
    select d.person_id, d.business_date, 'long_break',
      '休憩 '||(d.break_min/60)||'時間'||(d.break_min%60)||'分'||coalesce('（ふだんは'||round(u.avg_b)::int||'分）','')
    from d left join lateral (
      select avg(o.break_min) avg_b from timecard_days o
      where o.person_id=d.person_id and o.break_min > 0 and o.business_date between d.business_date - 60 and d.business_date - 1
      having count(*) >= 3) u on true
    where d.break_min >= 120 or (u.avg_b is not null and d.break_min >= 2 * u.avg_b)
    union all
    -- シフトなし
    select d.person_id, d.business_date, 'no_shift', 'その日シフトがないのに打刻しました'
    from d where (d.in_at is not null or d.out_at is not null) and not exists (select 1 from tc_segments(p_store, d.person_id, d.business_date))
  )
  select f.pid, pe.display_name, f.bd, f.fl, string_agg(f.tx, '／'),
    exists (select 1 from timecard_flag_checks c where c.store_id=p_store and c.person_id=f.pid and c.business_date=f.bd and c.flag=f.fl)
  from f join people pe on pe.id=f.pid
  group by f.pid, pe.display_name, f.bd, f.fl
  order by f.bd desc, pe.display_name, f.fl;
end $$;
revoke execute on function timecard_flags(uuid,date,date) from public, anon;
grant execute on function timecard_flags(uuid,date,date) to authenticated;

create or replace function timecard_flag_check(p_store uuid, p_person uuid, p_date date, p_flag text)
returns void language plpgsql security definer set search_path=public,pg_temp as $$
begin
  if not can_manage_store_staff(p_store) then raise exception '店長以上・SV・本部だけです'; end if;
  insert into timecard_flag_checks (store_id, person_id, business_date, flag, tenant_id, checked_by)
    select p_store, p_person, p_date, p_flag, st.tenant_id, current_person_id() from stores st where st.id=p_store
  on conflict (store_id, person_id, business_date, flag) do update set checked_by=excluded.checked_by, checked_at=now();
end $$;
revoke execute on function timecard_flag_check(uuid,uuid,date,text) from public, anon;
grant execute on function timecard_flag_check(uuid,uuid,date,text) to authenticated;

-- 店長：オフラインの確認待ち（名前つき）
create or replace function timecard_offline_pending_for(p_store uuid)
returns table(id uuid, person_id uuid, name text, kind text, device_at timestamptz, reason text)
language plpgsql stable security definer set search_path=public,pg_temp as $$
begin
  if not can_manage_store_staff(p_store) then raise exception '見られるのは店長以上・SV・本部だけです'; end if;
  return query select o.id, o.person_id, pe.display_name, o.kind, o.device_at, o.reason
    from timecard_offline_pending o join people pe on pe.id=o.person_id
    where o.store_id=p_store and o.status='pending' order by o.device_at;
end $$;
revoke execute on function timecard_offline_pending_for(uuid) from public, anon;
grant execute on function timecard_offline_pending_for(uuid) to authenticated;

-- ========== 10) 本部：打刻を直した記録 ==========
-- 直しの種類（記録に kind が無い昔の直しは、前と後から見分ける）
create or replace function tc_fix_kind_of(p_kind text, p_before jsonb, p_after jsonb) returns text language sql immutable set search_path=public,pg_temp as $$
  select coalesce(p_kind,
    case when (p_before->>'out_at') is null and (p_after->>'out_at') is not null then 'out_missed'
         when (p_before->>'in_at') is null and (p_after->>'in_at') is not null then 'in_missed'
         when coalesce((p_before->>'break_min')::int,0) <> coalesce((p_after->>'break_min')::int,0) then 'break_wrong'
         else 'other' end);
$$;

-- 月・店ごと（店の名前・数だけ。人の名前は出さない）。見られる店（店長以上・SV・本部）だけ。
create or replace function timecard_fix_stats(p_month date)
returns table(store_id uuid, store_name text, punches int, fixes int, from_staff int, after_close int,
              per100 numeric, k_out int, k_in int, k_break int, k_other int, k_no_shift int)
language plpgsql stable security definer set search_path=public,pg_temp as $$
declare v_ms date := date_trunc('month', p_month)::date; v_me date := (date_trunc('month', p_month) + interval '1 month - 1 day')::date;
begin
  if current_person_id() is null then raise exception 'ログインが必要です'; end if;
  return query
  with s as (select st.id, st.name from stores st where st.tenant_id=current_tenant_id() and st.status <> 'closed' and can_manage_store_staff(st.id)),
  pu as (select p.store_id sid, count(*)::int n from timecard_punches p where p.business_date between v_ms and v_me and not p.voided and p.source='device' group by p.store_id),
  fl as (
    select l.store_id sid, count(*)::int n,
      count(*) filter (where l.request_id is not null)::int staff,
      count(*) filter (where mc.closed_at is not null and l.at > mc.closed_at)::int aft,
      count(*) filter (where tc_fix_kind_of(l.kind, l.before, l.after)='out_missed')::int ko,
      count(*) filter (where tc_fix_kind_of(l.kind, l.before, l.after)='in_missed')::int ki,
      count(*) filter (where tc_fix_kind_of(l.kind, l.before, l.after)='break_wrong')::int kb,
      count(*) filter (where tc_fix_kind_of(l.kind, l.before, l.after)='other')::int kx
    from timecard_fix_log l left join timecard_month_close mc on mc.store_id=l.store_id and mc.month=v_ms
    where l.business_date between v_ms and v_me group by l.store_id),
  ns as (select d.store_id sid, count(*)::int n from timecard_days d where d.business_date between v_ms and v_me
           and not exists (select 1 from tc_segments(d.store_id, d.person_id, d.business_date)) group by d.store_id)
  select s.id, s.name, coalesce(pu.n,0), coalesce(fl.n,0), coalesce(fl.staff,0), coalesce(fl.aft,0),
    case when coalesce(pu.n,0)=0 then null else round(coalesce(fl.n,0)*100.0/pu.n, 1) end,
    coalesce(fl.ko,0), coalesce(fl.ki,0), coalesce(fl.kb,0), coalesce(fl.kx,0), coalesce(ns.n,0)
  from s left join pu on pu.sid=s.id left join fl on fl.sid=s.id left join ns on ns.sid=s.id
  order by 7 desc nulls last, 4 desc, s.name;
end $$;
revoke execute on function timecard_fix_stats(date) from public, anon;
grant execute on function timecard_fix_stats(date) to authenticated;

-- 本部だけ：その店で直しがいちばん多い人
create or replace function timecard_fix_top_people(p_store uuid, p_month date)
returns table(person_id uuid, name text, fixes int, top_kind text)
language plpgsql stable security definer set search_path=public,pg_temp as $$
declare v_ms date := date_trunc('month', p_month)::date; v_me date := (date_trunc('month', p_month) + interval '1 month - 1 day')::date;
begin
  if not is_mas() then raise exception '人の名前が見られるのは本部だけです'; end if;
  if not exists (select 1 from stores where id=p_store and tenant_id=current_tenant_id()) then raise exception '店が見つかりません'; end if;
  return query
  select l.person_id, pe.display_name, count(*)::int,
    mode() within group (order by tc_fix_kind_of(l.kind, l.before, l.after))
  from timecard_fix_log l join people pe on pe.id=l.person_id
  where l.store_id=p_store and l.business_date between v_ms and v_me
  group by l.person_id, pe.display_name
  order by 3 desc, pe.display_name limit 10;
end $$;
revoke execute on function timecard_fix_top_people(uuid,date) from public, anon;
grant execute on function timecard_fix_top_people(uuid,date) to authenticated;

-- ========== 11) お知らせ：スマホ通知（cron がまとめて送る） ==========
create or replace function timecard_notices_unpushed(p_limit int default 500)
returns table(id uuid, tenant_id uuid, person_id uuid, type text, ref text, title text, body text, url text)
language sql stable security definer set search_path=public,pg_temp as $$
  select n.id, n.tenant_id, n.person_id, n.type, n.ref, n.title, n.body, n.url from timecard_notices n
  where n.pushed_at is null and n.created_at > now() - interval '2 days'
  order by n.created_at limit greatest(1, least(coalesce(p_limit,500), 2000));
$$;
revoke execute on function timecard_notices_unpushed(int) from public, anon, authenticated;
grant execute on function timecard_notices_unpushed(int) to service_role;

create or replace function timecard_notices_mark_pushed(p_ids uuid[])
returns int language plpgsql security definer set search_path=public,pg_temp as $$
declare n int;
begin
  update timecard_notices set pushed_at=now() where id = any(coalesce(p_ids,'{}')) and pushed_at is null;
  get diagnostics n = row_count; return n;
end $$;
revoke execute on function timecard_notices_mark_pushed(uuid[]) from public, anon, authenticated;
grant execute on function timecard_notices_mark_pushed(uuid[]) to service_role;

-- 本人：お知らせを読んだ
create or replace function timecard_notices_read(p_ids uuid[])
returns void language sql security definer set search_path=public,pg_temp as $$
  update timecard_notices set read_at=now() where person_id=current_person_id() and id = any(coalesce(p_ids,'{}')) and read_at is null;
$$;
revoke execute on function timecard_notices_read(uuid[]) from public, anon;
grant execute on function timecard_notices_read(uuid[]) to authenticated;

-- iPad：端末の店の名前（画面の左上に出す）
create or replace function timecard_device_store(p_token text)
returns text language plpgsql security definer set search_path=public,pg_temp as $$
declare d record;
begin
  select * into d from tc_device(p_token);
  return (select name from stores where id=d.store);
end $$;
revoke execute on function timecard_device_store(text) from public;
grant execute on function timecard_device_store(text) to anon, authenticated;
