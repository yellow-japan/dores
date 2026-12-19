-- DO'reS アルバイトの所属変更（予約つき）＋シフト提出先の切り替え。代表 2026-12-19。区分DOS。
--  ・店舗ページ「アルバイト所属一覧」から、店長以上(自店/先の店)・SV/マネージャー・本部が所属を変える/予約する。
--  ・予約は別表(assignment_reservations)に持ち、effective_on が来たら cron / 画面オープンで切り替える（冪等）。
--  ・シフトの提出先は「その日の所属の店」。予約先がシフト未使用なら今の店のまま（店長の画面に注記）。
--  ・提出済みの希望は消さず予約先に移す。対象はアルバイト(PART)・在籍中・同じ会社の店のみ。
--  ・個人情報は出さない／アルバイトに時給・人件費・他人の出勤回数は出さない。

-- =============================================================
-- 1) 予約の表
-- =============================================================
create table if not exists assignment_reservations (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  person_id     uuid not null references people(id) on delete restrict,
  from_store_id uuid references stores(id) on delete set null,
  to_store_id   uuid not null references stores(id) on delete restrict,
  effective_on  date not null,                                   -- この日から新しい店
  status        text not null default 'pending' check (status in ('pending','applied','canceled')),
  reason        text,
  created_by    uuid references people(id) on delete set null,
  created_at    timestamptz not null default now(),
  applied_at    timestamptz,
  canceled_at   timestamptz,
  canceled_by   uuid references people(id) on delete set null
);
-- 1人につき予約(pending)は1件まで
create unique index if not exists asgres_one_pending on assignment_reservations(person_id) where status = 'pending';
create index if not exists idx_asgres_due on assignment_reservations(effective_on) where status = 'pending';
create index if not exists idx_asgres_to on assignment_reservations(to_store_id) where status = 'pending';

alter table assignment_reservations enable row level security;
drop policy if exists asgres_sel on assignment_reservations;
create policy asgres_sel on assignment_reservations for select to authenticated
  using (tenant_id = current_tenant_id()
    and (is_mas() or person_id = current_person_id()
      or (from_store_id is not null and can_manage_store_staff(from_store_id))
      or can_manage_store_staff(to_store_id)));
-- 書き込みはRPC(definer)経由のみ

-- =============================================================
-- 2) 便利関数
-- =============================================================
-- 店がシフト機能を使っているか
create or replace function shift_store_uses(p_store uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce((select use_shifts from shift_store_setting where store_id = p_store), false);
$$;
grant execute on function shift_store_uses(uuid) to authenticated;

-- 今の主所属の店
create or replace function current_primary_store(p_person uuid)
returns uuid language sql stable security definer set search_path = public, pg_temp as $$
  select store_id from assignments
   where person_id = p_person and assignment_type = 'primary' and end_on is null and store_id is not null
   order by start_on desc limit 1;
$$;
grant execute on function current_primary_store(uuid) to authenticated;

-- その人の予約（pending）をJSONで（画面のバッジ用）。無ければ null。
create or replace function pending_transfer(p_person uuid)
returns jsonb language sql stable security definer set search_path = public, pg_temp as $$
  select jsonb_build_object(
      'id', r.id, 'to', r.to_store_id, 'to_name', s.name,
      'from', r.from_store_id, 'on', r.effective_on, 'uses_shifts', coalesce(ss.use_shifts,false))
    from assignment_reservations r
    join stores s on s.id = r.to_store_id
    left join shift_store_setting ss on ss.store_id = r.to_store_id
   where r.person_id = p_person and r.status = 'pending'
   order by r.created_at desc limit 1;
$$;
grant execute on function pending_transfer(uuid) to authenticated;

-- この店に「移ってくる予定の人」（店長以上だけ）。移る先の店の一覧に薄く出す用。
create or replace function incoming_transfers(p_store uuid)
returns table(reservation_id uuid, person_id uuid, name text, from_store_name text, effective_on date)
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if not can_manage_store_staff(p_store) then raise exception '権限がありません'; end if;
  return query
    select r.id, r.person_id, pe.display_name, fs.name, r.effective_on
      from assignment_reservations r
      join people pe on pe.id = r.person_id
      left join stores fs on fs.id = r.from_store_id
     where r.to_store_id = p_store and r.status = 'pending'
     order by r.effective_on, pe.display_name;
end $$;
grant execute on function incoming_transfers(uuid) to authenticated;

-- その人・その日に「提出すべき店」。予約先(シフト使用)が effective_on 以降なら予約先、ふだんは今の主所属。
create or replace function shift_submit_store(p_person uuid, p_date date)
returns uuid language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(
    (select r.to_store_id from assignment_reservations r
      where r.person_id = p_person and r.status = 'pending'
        and r.effective_on <= p_date and shift_store_uses(r.to_store_id)
      order by r.effective_on desc limit 1),
    current_primary_store(p_person));
$$;
grant execute on function shift_submit_store(uuid, date) to authenticated;

-- 本人・期間の「提出の計画」：日ごとにどの店へ出すか（提出画面・店長の表で使う）。
create or replace function shift_submit_plan(p_person uuid, p_start date, p_end date)
returns table(business_date date, store_id uuid, store_name text, uses_shifts boolean)
language sql stable security definer set search_path = public, pg_temp as $$
  select d::date,
         shift_submit_store(p_person, d::date) as sid,
         (select name from stores where id = shift_submit_store(p_person, d::date)),
         shift_store_uses(shift_submit_store(p_person, d::date))
    from generate_series(p_start, p_end, interval '1 day') d;
$$;
grant execute on function shift_submit_plan(uuid, date, date) to authenticated;

-- 内部：ガードなしで半月期間IDを返す（予約先の期間を作るときに使う）。shift_period_ensure と同じ日付計算。
create or replace function _shift_period_id(p_store uuid, p_date date)
returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare v_id uuid; v_s date; v_e date; v_dl date; v_da int := 20; v_db int := 5; v_first boolean;
begin
  select deadline_a_day, deadline_b_day into v_da, v_db from shift_store_setting where store_id = p_store;
  v_da := coalesce(v_da,20); v_db := coalesce(v_db,5);
  v_first := extract(day from p_date)::int <= 15;
  if v_first then
    v_s := date_trunc('month', p_date)::date; v_e := v_s + 14;
    v_dl := (date_trunc('month', p_date) - interval '1 month')::date + (least(v_da, extract(day from (date_trunc('month', p_date)::date - 1))::int) - 1);
  else
    v_s := date_trunc('month', p_date)::date + 15;
    v_e := (date_trunc('month', p_date) + interval '1 month')::date - 1;
    v_dl := date_trunc('month', p_date)::date + (least(v_db, extract(day from ((date_trunc('month',p_date)+interval '1 month')::date - 1))::int) - 1);
  end if;
  select id into v_id from shift_periods where store_id = p_store and start_on = v_s;
  if v_id is null then
    insert into shift_periods (tenant_id, store_id, start_on, end_on, submit_deadline, created_by)
      values (current_tenant_id(), p_store, v_s, v_e, v_dl, current_person_id()) returning id into v_id;
  end if;
  return v_id;
end $$;
revoke execute on function _shift_period_id(uuid,date) from public, anon, authenticated;

-- 内部：出した希望を、effective_on 以降の日だけ from→to へ移す（予約先がシフト使用のとき）。本人に記録。
create or replace function _move_requests(p_person uuid, p_from uuid, p_to uuid, p_eff date, p_back boolean default false)
returns int language plpgsql security definer set search_path = public, pg_temp as $$
declare rec record; n int := 0; v_src uuid := case when p_back then p_to else p_from end; v_dst uuid := case when p_back then p_from else p_to end;
begin
  if v_dst is null or not shift_store_uses(v_dst) then return 0; end if;
  for rec in select id, business_date from shift_requests
      where person_id = p_person and store_id = v_src and business_date >= p_eff loop
    update shift_requests set store_id = v_dst, period_id = _shift_period_id(v_dst, rec.business_date), submitted_at = now()
      where id = rec.id;
    n := n + 1;
  end loop;
  -- 休み希望は期間ごと1件なので、effective以降だけの切り分けは難しい→移さない（店長の画面に注記）
  return n;
end $$;
revoke execute on function _move_requests(uuid,uuid,uuid,date,boolean) from public, anon, authenticated;

-- =============================================================
-- 3) 反映（内部）：主所属とPART付与を effective_on で切り替える
-- =============================================================
create or replace function _apply_part_transfer(p_id uuid)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare r assignment_reservations%rowtype; v_from uuid;
begin
  select * into r from assignment_reservations where id = p_id and status = 'pending';
  if not found then return; end if;
  v_from := coalesce(r.from_store_id, current_primary_store(r.person_id));

  -- 主所属：今の行を effective で終え、予約先を start=effective で入れる
  update assignments set end_on = r.effective_on, updated_at = now()
    where person_id = r.person_id and assignment_type = 'primary' and end_on is null;
  insert into assignments (tenant_id, person_id, store_id, assignment_type, start_on)
    values (r.tenant_id, r.person_id, r.to_store_id, 'primary', r.effective_on);

  -- PART付与：scope_id を予約先へ（終えて入れ直す）
  update role_grants set end_on = r.effective_on, updated_at = now()
    where person_id = r.person_id and end_on is null and role = 'PART';
  insert into role_grants (tenant_id, person_id, role, scope, scope_id, start_on)
    select r.tenant_id, r.person_id, 'PART', 'store', r.to_store_id, r.effective_on
    where not exists (select 1 from role_grants g where g.person_id = r.person_id and g.end_on is null and g.role='PART' and g.scope_id = r.to_store_id);

  update assignment_reservations set status = 'applied', applied_at = now() where id = r.id;

  insert into people_admin_log (tenant_id, person_id, field, old_value, new_value, reason, changed_by)
    values (r.tenant_id, r.person_id, '主所属',
            (select name from stores where id = v_from),
            (select name from stores where id = r.to_store_id),
            coalesce(r.reason,'') || '（予約の反映）', r.created_by);
end $$;
revoke execute on function _apply_part_transfer(uuid) from public, anon, authenticated;

-- =============================================================
-- 4) 予約する / 今すぐ変える / 取り消す / 自動反映
-- =============================================================
-- 予約（effective_on は明日以降。今日以前なら今すぐ反映）
create or replace function part_transfer_reserve(p_person uuid, p_to_store uuid, p_effective_on date, p_reason text default null)
returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare v_id uuid; v_tenant uuid := current_acting_tenant_id(); v_from uuid; v_eff date := p_effective_on; v_moved int;
begin
  if not is_part_person(p_person) then raise exception 'アルバイトだけが対象です'; end if;
  if (select employment_status from people where id = p_person) <> 'active' then raise exception '在籍中の人だけです'; end if;
  v_from := current_primary_store(p_person);
  if v_from is null then raise exception '今の所属の店が分かりません'; end if;
  if not (can_manage_store_staff(v_from) or can_manage_store_staff(p_to_store)) then raise exception '権限がありません（店長以上）'; end if;
  if p_to_store = v_from then raise exception 'いまと同じ店です'; end if;
  if (select company_id from stores where id = p_to_store) is distinct from (select company_id from stores where id = v_from) then
    raise exception '同じ会社の店だけに移せます'; end if;
  if v_eff is null then raise exception 'いつからかを選んでください'; end if;
  if exists (select 1 from assignment_reservations where person_id = p_person and status = 'pending') then
    raise exception 'すでに所属変更の予約があります。先に取り消してください'; end if;

  insert into assignment_reservations (tenant_id, person_id, from_store_id, to_store_id, effective_on, reason, created_by)
    values (v_tenant, p_person, v_from, p_to_store, v_eff, nullif(btrim(coalesce(p_reason,'')),''), current_person_id())
    returning id into v_id;

  insert into people_admin_log (tenant_id, person_id, field, old_value, new_value, reason, changed_by)
    values (v_tenant, p_person, '所属変更の予約',
            (select name from stores where id = v_from),
            (select name from stores where id = p_to_store) || '（' || v_eff::text || 'から）',
            nullif(btrim(coalesce(p_reason,'')),''), current_person_id());

  -- 出した希望を予約先に移す（予約先がシフト使用のとき）＋本人に通知を記録
  v_moved := _move_requests(p_person, v_from, p_to_store, v_eff, false);
  if v_moved > 0 then
    insert into notification_log (tenant_id, person_id, type, ref, title, body)
      values (v_tenant, p_person, 'shift_moved', v_id::text, 'シフトの提出先が変わりました',
              (select name from stores where id = p_to_store) || ' に提出します（' || v_eff::text || 'から）')
    on conflict (person_id, type, ref) do nothing;
  end if;

  if v_eff <= current_date then perform _apply_part_transfer(v_id); end if;
  return v_id;
end $$;
revoke execute on function part_transfer_reserve(uuid,uuid,date,text) from public, anon;
grant execute on function part_transfer_reserve(uuid,uuid,date,text) to authenticated;

-- 今すぐ変える（今日から）
create or replace function part_transfer_now(p_person uuid, p_to_store uuid, p_reason text default null)
returns uuid language sql security definer set search_path = public, pg_temp as $$
  select part_transfer_reserve(p_person, p_to_store, current_date, p_reason);
$$;
revoke execute on function part_transfer_now(uuid,uuid,text) from public, anon;
grant execute on function part_transfer_now(uuid,uuid,text) to authenticated;

-- 取り消す（まだ反映していない予約だけ）。移した希望はもとに戻す。
create or replace function part_transfer_cancel(p_reservation uuid)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare r assignment_reservations%rowtype;
begin
  select * into r from assignment_reservations where id = p_reservation;
  if not found then raise exception '予約が見つかりません'; end if;
  if r.status <> 'pending' then raise exception 'この予約はもう取り消せません'; end if;
  if not (is_mas() or (r.from_store_id is not null and can_manage_store_staff(r.from_store_id)) or can_manage_store_staff(r.to_store_id)) then
    raise exception '権限がありません（店長以上）'; end if;

  perform _move_requests(r.person_id, r.from_store_id, r.to_store_id, r.effective_on, true);
  update assignment_reservations set status = 'canceled', canceled_at = now(), canceled_by = current_person_id() where id = r.id;
  insert into people_admin_log (tenant_id, person_id, field, old_value, new_value, reason, changed_by)
    values (r.tenant_id, r.person_id, '所属変更の予約', r.effective_on::text || 'から移る予約', '取り消し', null, current_person_id());
end $$;
revoke execute on function part_transfer_cancel(uuid) from public, anon;
grant execute on function part_transfer_cancel(uuid) to authenticated;

-- 予約の自動反映（cron・毎朝。画面オープンでも呼べる＝冪等）。effective_on<=今日 の pending を反映。
create or replace function apply_part_transfers()
returns int language plpgsql security definer set search_path = public, pg_temp as $$
declare rec record; n int := 0;
begin
  for rec in select id from assignment_reservations where status = 'pending' and effective_on <= current_date loop
    perform _apply_part_transfer(rec.id); n := n + 1;
  end loop;
  return n;
end $$;
revoke execute on function apply_part_transfers() from public, anon;
grant execute on function apply_part_transfers() to authenticated, service_role;

-- =============================================================
-- 5) シフト提出を予約先対応に（本人は「その日の提出先」にだけ出せる）
-- =============================================================
-- 本人のその日の提出が p_store で正しいか（所属 or 予約先）＋予約で別の店に移る日は今の店に出せない
create or replace function _shift_submit_guard(p_store uuid, p_date date)
returns void language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if exists (select 1 from assignment_reservations r
      where r.person_id = current_person_id() and r.status = 'pending'
        and r.effective_on <= p_date and shift_store_uses(r.to_store_id) and r.to_store_id <> p_store) then
    raise exception 'この日からは移る先の店に提出します';
  end if;
  if not (shift_is_member(p_store)
      or exists (select 1 from assignment_reservations r
          where r.person_id = current_person_id() and r.status = 'pending'
            and r.effective_on <= p_date and r.to_store_id = p_store)) then
    raise exception 'この店に所属していません';
  end if;
end $$;
revoke execute on function _shift_submit_guard(uuid,date) from public, anon, authenticated;

-- 希望の登録を予約先対応に作り直す（本人の所属チェックを予約先対応に。会社の時間ルール・draft戻しは従来どおり）
create or replace function shift_request_upsert(p_store uuid, p_date date, p_person uuid, p_start int, p_end int, p_memo text, p_help_ok boolean, p_help_stores uuid[])
returns uuid language plpgsql security definer set search_path=public,pg_temp as $$
declare v_pid uuid; v_dl date; v_id uuid; v_self boolean; c shift_company_setting%rowtype; v_part boolean; v_maxstart int;
begin
  v_self := (p_person = current_person_id());
  if v_self then
    perform _shift_submit_guard(p_store, p_date);
    v_pid := _shift_period_id(p_store, p_date);
    select submit_deadline into v_dl from shift_periods where id=v_pid;
    if v_dl is not null and (now() at time zone 'Asia/Tokyo')::date > v_dl then raise exception '締切を過ぎています。店長にご相談ください'; end if;
    -- 会社のルール（含んでいればOK）。アルバイト本人のときだけ。
    select * into c from shift_company_setting where tenant_id=current_tenant_id();
    v_part := exists(select 1 from role_grants g where g.person_id=p_person and g.end_on is null and g.role='PART');
    if found and c.part_rule_on and v_part then
      v_maxstart := (select max(x) from unnest(c.part_starts) x);
      if not (p_start <= v_maxstart and p_end >= c.part_end) then
        raise exception 'このお店は % から % まで を含む時間で出してください',
          (select string_agg(to_char((x || ' minutes')::interval,'HH24:MI'), ' か ' order by x) from unnest(c.part_starts) x),
          to_char((c.part_end || ' minutes')::interval,'HH24:MI');
      end if;
    end if;
  else
    if not can_manage_store_staff(p_store) then raise exception '他の人の希望を直せるのは店長以上・SV・本部だけです'; end if;
    v_pid := shift_period_ensure(p_store, p_date);
  end if;
  if coalesce(p_end,0) <= coalesce(p_start,0) then raise exception '時間を入れてください'; end if;
  insert into shift_requests (tenant_id, period_id, store_id, person_id, business_date, start_min, end_min, memo, help_ok, help_stores)
    values (current_tenant_id(), v_pid, p_store, p_person, p_date, p_start, p_end, nullif(btrim(coalesce(p_memo,'')),''), coalesce(p_help_ok,false), coalesce(p_help_stores,'{}'))
  on conflict (person_id, business_date) do update set store_id=excluded.store_id, period_id=excluded.period_id, start_min=excluded.start_min, end_min=excluded.end_min,
    memo=excluded.memo, help_ok=excluded.help_ok, help_stores=excluded.help_stores, submitted_at=now()
  returning id into v_id;
  -- 自分の希望を入れ直したら「途中(draft)」に戻す（予約先の期間でも動くよう、ガードなしで直接）
  if v_self then
    insert into shift_submissions (period_id, person_id, store_id, tenant_id, status)
      values (v_pid, p_person, p_store, current_tenant_id(), 'draft')
    on conflict (period_id, person_id) do update set status='draft', submitted_at=null, updated_at=now();
  end if;
  return v_id;
end $$;
revoke execute on function shift_request_upsert(uuid,date,uuid,int,int,text,boolean,uuid[]) from public, anon;
grant execute on function shift_request_upsert(uuid,date,uuid,int,int,text,boolean,uuid[]) to authenticated;

-- 提出（本人）を予約先対応に
create or replace function shift_submit(p_store uuid, p_date date)
returns void language plpgsql security definer set search_path=public,pg_temp as $$
declare v_pid uuid; v_dl date;
begin
  perform _shift_submit_guard(p_store, p_date);
  v_pid := _shift_period_id(p_store, p_date);
  select submit_deadline into v_dl from shift_periods where id=v_pid;
  if v_dl is not null and (now() at time zone 'Asia/Tokyo')::date > v_dl then raise exception '締切を過ぎています'; end if;
  insert into shift_submissions (period_id, person_id, store_id, tenant_id, status, submitted_at)
    values (v_pid, current_person_id(), p_store, current_tenant_id(), 'submitted', now())
  on conflict (period_id, person_id) do update set status='submitted', submitted_at=now(), updated_at=now();
end $$;
revoke execute on function shift_submit(uuid,date) from public, anon; grant execute on function shift_submit(uuid,date) to authenticated;

-- 入れる日なし（本人）を予約先対応に
create or replace function shift_submit_none(p_store uuid, p_date date)
returns void language plpgsql security definer set search_path=public,pg_temp as $$
declare v_pid uuid; v_dl date;
begin
  perform _shift_submit_guard(p_store, p_date);
  v_pid := _shift_period_id(p_store, p_date);
  select submit_deadline into v_dl from shift_periods where id=v_pid;
  if v_dl is not null and (now() at time zone 'Asia/Tokyo')::date > v_dl then raise exception '締切を過ぎています'; end if;
  delete from shift_requests where person_id=current_person_id() and period_id=v_pid;
  delete from shift_day_off where person_id=current_person_id() and period_id=v_pid;
  insert into shift_submissions (period_id, person_id, store_id, tenant_id, status, submitted_at)
    values (v_pid, current_person_id(), p_store, current_tenant_id(), 'none', now())
  on conflict (period_id, person_id) do update set status='none', submitted_at=now(), updated_at=now();
end $$;
revoke execute on function shift_submit_none(uuid,date) from public, anon; grant execute on function shift_submit_none(uuid,date) to authenticated;

-- 休み希望（社員）も予約先対応に
create or replace function shift_day_off_set(p_store uuid, p_date date)
returns void language plpgsql security definer set search_path=public,pg_temp as $$
declare v_pid uuid; v_cur date; v_dl date;
begin
  perform _shift_submit_guard(p_store, p_date);
  v_pid := _shift_period_id(p_store, p_date);
  select submit_deadline into v_dl from shift_periods where id=v_pid;
  if v_dl is not null and (now() at time zone 'Asia/Tokyo')::date > v_dl then raise exception '締切を過ぎています'; end if;
  select business_date into v_cur from shift_day_off where period_id=v_pid and person_id=current_person_id();
  if v_cur = p_date then delete from shift_day_off where period_id=v_pid and person_id=current_person_id(); return; end if;
  insert into shift_day_off (tenant_id, period_id, store_id, person_id, business_date)
    values (current_tenant_id(), v_pid, p_store, current_person_id(), p_date)
  on conflict (period_id, person_id) do update set business_date=excluded.business_date, store_id=excluded.store_id;
end $$;
revoke execute on function shift_day_off_set(uuid,date) from public, anon; grant execute on function shift_day_off_set(uuid,date) to authenticated;
