-- DO'reS シフト：人数の数え方（同時にいる最少）＋所属変更（異動）予約の抜け直し。代表 2026-12-20。区分DOS。
--  A) 「少しでも重なる人」を全部数える → 15分ごとに区切って「同時にいる人数の最少」で数える。店の時間帯設定を使う。
--  B) 予約の抜け：提出済みの引き継ぎ・前の日の提出先・店長側のガード・組みずみシフトの扱い。

-- =============================================================
-- A. 人数の数え方（組んだ数・希望の数を、ランチ/ディナーの時間帯で「同時最少/最多」）
-- =============================================================
-- 内部：ある店・日・区分(built=組んだ／wish=希望)・時間帯[ws,we) の 15分ごとの同時人数の 最少/最多
create or replace function _cov_minmax(p_store uuid, p_date date, p_src text, p_ws int, p_we int, out mn int, out mx int)
returns record language sql stable security definer set search_path=public,pg_temp as $$
  with seg as (
    -- 組んだ：その店の店舗勤務シフト ＋ 来ているヘルプ（to_store=この店）。よそへ出るヘルプ(from_store)は含まない。
    select (e->>'start')::int s, (e->>'end')::int en
      from shifts sh, jsonb_array_elements(sh.segments) e
      where p_src='built' and sh.store_id=p_store and sh.work='store' and sh.business_date=p_date
    union all
    select (e->>'start')::int, (e->>'end')::int
      from labor_help lh, jsonb_array_elements(lh.segments) e
      where p_src='built' and lh.to_store=p_store and lh.business_date=p_date
    union all
    -- 希望
    select sr.start_min, sr.end_min from shift_requests sr
      where p_src='wish' and sr.store_id=p_store and sr.business_date=p_date
  ),
  grid as (select g from generate_series(p_ws, greatest(p_ws, p_we-15), 15) g where p_we > p_ws),
  cov as (select (select count(*) from seg where seg.s <= grid.g and seg.en > grid.g)::int c from grid)
  select coalesce(min(c),0)::int, coalesce(max(c),0)::int from cov;
$$;
revoke execute on function _cov_minmax(uuid,date,text,int,int) from public, anon;
grant execute on function _cov_minmax(uuid,date,text,int,int) to authenticated;

-- 日ごとの人数（組んだ・希望それぞれ 最少/最多）＋必要人数。店の時間帯設定（ランチ/ディナー）で数える。
create or replace function shift_day_coverage(p_store uuid, p_start date, p_end date)
returns table(business_date date,
  built_lunch_min int, built_lunch_max int, built_dinner_min int, built_dinner_max int,
  wish_lunch_min int, wish_lunch_max int, wish_dinner_min int, wish_dinner_max int,
  need_lunch int, need_dinner int)
language plpgsql stable security definer set search_path=public,pg_temp as $$
declare s shift_store_setting%rowtype;
begin
  if not (shift_is_member(p_store) or can_see_sales(p_store)) then raise exception '権限がありません'; end if;
  select * into s from shift_store_setting where store_id=p_store;
  if not found then s.lunch_start:=660; s.lunch_end:=840; s.dinner_start:=1080; s.dinner_end:=1380; end if;
  return query
  select d.bd::date,
    bl.mn, bl.mx, bdn.mn, bdn.mx, wl.mn, wl.mx, wdn.mn, wdn.mx,
    shift_need_for(p_store, d.bd::date, 'lunch'), shift_need_for(p_store, d.bd::date, 'dinner')
  from generate_series(p_start, p_end, interval '1 day') d(bd)
    cross join lateral _cov_minmax(p_store, d.bd::date, 'built', s.lunch_start,  s.lunch_end)  bl
    cross join lateral _cov_minmax(p_store, d.bd::date, 'built', s.dinner_start, s.dinner_end) bdn
    cross join lateral _cov_minmax(p_store, d.bd::date, 'wish',  s.lunch_start,  s.lunch_end)  wl
    cross join lateral _cov_minmax(p_store, d.bd::date, 'wish',  s.dinner_start, s.dinner_end) wdn
  order by d.bd;
end $$;
revoke execute on function shift_day_coverage(uuid,date,date) from public, anon;
grant execute on function shift_day_coverage(uuid,date,date) to authenticated;

-- =============================================================
-- B-3. その日の主所属（反映ずみの異動でも、移る日より前は前の店）
-- =============================================================
create or replace function primary_store_on(p_person uuid, p_date date)
returns uuid language sql stable security definer set search_path=public,pg_temp as $$
  select store_id from assignments
   where person_id=p_person and assignment_type='primary' and store_id is not null
     and start_on <= p_date and (end_on is null or end_on > p_date)
   order by start_on desc limit 1;
$$;
grant execute on function primary_store_on(uuid,date) to authenticated;

-- shift_submit_store を primary_store_on 基準に（予約先がシフト使用なら予約先・それ以外はその日の主所属）
create or replace function shift_submit_store(p_person uuid, p_date date)
returns uuid language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(
    (select r.to_store_id from assignment_reservations r
      where r.person_id = p_person and r.status = 'pending'
        and r.effective_on <= p_date and shift_store_uses(r.to_store_id)
      order by r.effective_on desc limit 1),
    primary_store_on(p_person, p_date),
    current_primary_store(p_person));
$$;
grant execute on function shift_submit_store(uuid, date) to authenticated;

-- =============================================================
-- B-2. 希望を移すとき、提出の状態も新しい店の期間に引き継ぐ（取り消しは逆＋前店の記録を消す）
-- =============================================================
create or replace function _move_requests(p_person uuid, p_from uuid, p_to uuid, p_eff date, p_back boolean default false)
returns int language plpgsql security definer set search_path = public, pg_temp as $$
declare rec record; n int := 0; v_src uuid; v_dst uuid; v_pid_src uuid; v_pid_dst uuid; v_status text; v_dates date[];
begin
  v_src := case when p_back then p_to else p_from end;
  v_dst := case when p_back then p_from else p_to end;
  if v_dst is null or not shift_store_uses(v_dst) then return 0; end if;
  -- 移す対象の日
  select coalesce(array_agg(business_date), '{}') into v_dates from shift_requests where person_id=p_person and store_id=v_src and business_date >= p_eff;
  for rec in select id, business_date from shift_requests where person_id=p_person and store_id=v_src and business_date >= p_eff loop
    v_pid_dst := _shift_period_id(v_dst, rec.business_date);
    update shift_requests set store_id=v_dst, period_id=v_pid_dst, submitted_at=now() where id=rec.id;
    n := n + 1;
  end loop;
  -- 提出の状態（submitted/draft/none）を、関わった期間ごとに引き継ぐ
  for rec in select distinct business_date bd from unnest(v_dates) business_date loop
    v_pid_src := _shift_period_id(v_src, rec.bd);
    v_pid_dst := _shift_period_id(v_dst, rec.bd);
    select status into v_status from shift_submissions where period_id=v_pid_src and person_id=p_person;
    if v_status is not null then
      insert into shift_submissions (period_id, person_id, store_id, tenant_id, status, submitted_at)
        values (v_pid_dst, p_person, v_dst, current_tenant_id(), v_status, now())
      on conflict (period_id, person_id) do update set status=excluded.status, submitted_at=now(), updated_at=now();
      if p_back then delete from shift_submissions where period_id=v_pid_src and person_id=p_person; end if;
    end if;
  end loop;
  return n;
end $$;
revoke execute on function _move_requests(uuid,uuid,uuid,date,boolean) from public, anon, authenticated;

-- =============================================================
-- B-5. 予約のとき、前の店で移る日以降に組んだ店舗勤務シフトの扱い（消す／ヘルプで残す）
-- =============================================================
-- 件数を見る（モーダルの確認用）
create or replace function transfer_floor_shift_days(p_person uuid, p_from uuid, p_eff date)
returns int language sql stable security definer set search_path=public,pg_temp as $$
  select count(distinct business_date)::int from shifts
   where person_id=p_person and store_id=p_from and work='store' and business_date >= p_eff;
$$;
grant execute on function transfer_floor_shift_days(uuid,uuid,date) to authenticated;

-- 内部：予約時に、前店の移る日以降の店舗勤務シフトを 消す or ヘルプ(from=予約先,to=前店)として残す
create or replace function _handle_existing_shifts(p_person uuid, p_from uuid, p_to uuid, p_eff date, p_keep boolean)
returns void language plpgsql security definer set search_path=public,pg_temp as $$
declare rec record; v_ten uuid := current_tenant_id();
begin
  if not shift_store_uses(p_to) then return; end if;
  if p_keep then
    insert into labor_help (tenant_id, business_date, from_store, to_store, person_id, name, kind, segments)
      select v_ten, sh.business_date, p_to, p_from, p_person, sh.name, sh.kind, sh.segments
        from shifts sh where sh.person_id=p_person and sh.store_id=p_from and sh.work='store' and sh.business_date >= p_eff;
  end if;
  for rec in select distinct business_date from shifts where person_id=p_person and store_id=p_from and work='store' and business_date >= p_eff loop
    delete from shifts where person_id=p_person and store_id=p_from and work='store' and business_date=rec.business_date;
    perform shift_sync_labor(p_from, rec.business_date);
  end loop;
end $$;
revoke execute on function _handle_existing_shifts(uuid,uuid,uuid,date,boolean) from public, anon, authenticated;

-- 旧シグネチャ（230000）を落としてから作り直す（p_keep を足すので）
drop function if exists part_transfer_reserve(uuid,uuid,date,text);
drop function if exists part_transfer_now(uuid,uuid,text);

-- 予約する（p_keep：前店の組みずみシフトを true=ヘルプで残す / false=消す）
create or replace function part_transfer_reserve(p_person uuid, p_to_store uuid, p_effective_on date, p_reason text default null, p_keep boolean default false)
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

  -- 前の店で移る日以降に組んだシフトの扱い（消す／ヘルプで残す）
  perform _handle_existing_shifts(p_person, v_from, p_to_store, v_eff, p_keep);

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
revoke execute on function part_transfer_reserve(uuid,uuid,date,text,boolean) from public, anon;
grant execute on function part_transfer_reserve(uuid,uuid,date,text,boolean) to authenticated;

create or replace function part_transfer_now(p_person uuid, p_to_store uuid, p_reason text default null, p_keep boolean default false)
returns uuid language sql security definer set search_path = public, pg_temp as $$
  select part_transfer_reserve(p_person, p_to_store, current_date, p_reason, p_keep);
$$;
revoke execute on function part_transfer_now(uuid,uuid,text,boolean) from public, anon;
grant execute on function part_transfer_now(uuid,uuid,text,boolean) to authenticated;

-- =============================================================
-- B-4. 店長側のガード：その日の提出先が別の店なら、この店の店舗勤務は入れられない（ヘルプはOK）
-- =============================================================
-- 希望の登録（本人＝予約先ガード・会社ルール・draft戻し。本人以外＝店長のガードを追加）
create or replace function shift_request_upsert(p_store uuid, p_date date, p_person uuid, p_start int, p_end int, p_memo text, p_help_ok boolean, p_help_stores uuid[])
returns uuid language plpgsql security definer set search_path=public,pg_temp as $$
declare v_pid uuid; v_dl date; v_id uuid; v_self boolean; c shift_company_setting%rowtype; v_part boolean; v_maxstart int; v_correct uuid;
begin
  v_self := (p_person = current_person_id());
  if v_self then
    perform _shift_submit_guard(p_store, p_date);
    v_pid := _shift_period_id(p_store, p_date);
    select submit_deadline into v_dl from shift_periods where id=v_pid;
    if v_dl is not null and (now() at time zone 'Asia/Tokyo')::date > v_dl then raise exception '締切を過ぎています。店長にご相談ください'; end if;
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
    v_correct := shift_submit_store(p_person, p_date);
    if v_correct is not null and v_correct <> p_store then
      raise exception 'この日は % に移る予定です', (select name from stores where id=v_correct); end if;
    v_pid := shift_period_ensure(p_store, p_date);
  end if;
  if coalesce(p_end,0) <= coalesce(p_start,0) then raise exception '時間を入れてください'; end if;
  insert into shift_requests (tenant_id, period_id, store_id, person_id, business_date, start_min, end_min, memo, help_ok, help_stores)
    values (current_tenant_id(), v_pid, p_store, p_person, p_date, p_start, p_end, nullif(btrim(coalesce(p_memo,'')),''), coalesce(p_help_ok,false), coalesce(p_help_stores,'{}'))
  on conflict (person_id, business_date) do update set store_id=excluded.store_id, period_id=excluded.period_id, start_min=excluded.start_min, end_min=excluded.end_min,
    memo=excluded.memo, help_ok=excluded.help_ok, help_stores=excluded.help_stores, submitted_at=now()
  returning id into v_id;
  if v_self then
    insert into shift_submissions (period_id, person_id, store_id, tenant_id, status)
      values (v_pid, p_person, p_store, current_tenant_id(), 'draft')
    on conflict (period_id, person_id) do update set status='draft', submitted_at=null, updated_at=now();
  end if;
  return v_id;
end $$;
revoke execute on function shift_request_upsert(uuid,date,uuid,int,int,text,boolean,uuid[]) from public, anon;
grant execute on function shift_request_upsert(uuid,date,uuid,int,int,text,boolean,uuid[]) to authenticated;

-- シフトを組む：その日の提出先が別の店なら、この店の店舗勤務は入れられない（ヘルプ＝よその店指定はOK）。メモ対応は維持。
create or replace function shift_save_person_day(p_store uuid, p_date date, p_person uuid, p_blocks jsonb)
returns void language plpgsql security definer set search_path=public,pg_temp as $$
declare r record; v_name text; v_kind text; v_ten uuid := current_tenant_id(); v_prev int; v_pid uuid := shift_period_ensure(p_store, p_date); v_correct uuid;
begin
  if not can_manage_store_staff(p_store) then raise exception 'シフトを組めるのは店長以上・SV・本部だけです'; end if;
  -- 所属変更：この日の提出先が別の店なら、この店の店舗勤務は入れられない（ヘルプなら先の店を選ぶ）
  v_correct := shift_submit_store(p_person, p_date);
  if v_correct is not null and v_correct <> p_store
     and exists (select 1 from jsonb_array_elements(coalesce(p_blocks,'[]'::jsonb)) x
                 where coalesce(nullif(x->>'store_id',''),p_store::text) = p_store::text) then
    raise exception 'この日は % に移る予定です。ヘルプなら移る先の店を選んでください', (select name from stores where id=v_correct);
  end if;
  select display_name into v_name from people where id=p_person;
  v_kind := case when exists(select 1 from employment_history e where e.person_id=p_person and e.kind='employee' and e.end_on is null) then 'staff' else 'part' end;
  v_prev := -1;
  for r in select (x->>'start')::int s, (x->>'end')::int e from jsonb_array_elements(coalesce(p_blocks,'[]'::jsonb)) x order by (x->>'start')::int loop
    if r.e <= r.s then raise exception '時間を入れてください'; end if;
    if r.s < v_prev then raise exception '時間が重なっています'; end if;
    v_prev := r.e;
  end loop;
  delete from shifts where store_id=p_store and business_date=p_date and person_id=p_person;
  insert into shifts (tenant_id, store_id, business_date, person_id, name, segments, work, kind, period_id, by_request)
    select v_ten, p_store, p_date, p_person, v_name,
      jsonb_agg(jsonb_build_object('start',(x->>'start')::int,'end',(x->>'end')::int,'memo',nullif(x->>'memo','')) order by (x->>'start')::int),
      coalesce(x->>'work','store'), v_kind, v_pid, bool_or(coalesce((x->>'by_request')::boolean,false))
    from jsonb_array_elements(coalesce(p_blocks,'[]'::jsonb)) x
    where coalesce(nullif(x->>'store_id',''),p_store::text) = p_store::text
    group by coalesce(x->>'work','store');
  delete from labor_help where from_store=p_store and business_date=p_date and person_id=p_person;
  insert into labor_help (tenant_id, business_date, from_store, to_store, person_id, name, kind, segments)
    select v_ten, p_date, p_store, (x->>'store_id')::uuid, p_person, v_name, v_kind,
      jsonb_agg(jsonb_build_object('start',(x->>'start')::int,'end',(x->>'end')::int,'memo',nullif(x->>'memo','')) order by (x->>'start')::int)
    from jsonb_array_elements(coalesce(p_blocks,'[]'::jsonb)) x
    where nullif(x->>'store_id','') is not null and (x->>'store_id') <> p_store::text
    group by (x->>'store_id')::uuid;
  perform shift_sync_labor(p_store, p_date);
  for r in select distinct (x->>'store_id')::uuid ts from jsonb_array_elements(coalesce(p_blocks,'[]'::jsonb)) x
      where nullif(x->>'store_id','') is not null and (x->>'store_id') <> p_store::text loop
    perform labor_recompute(r.ts, p_date);
  end loop;
end $$;
revoke execute on function shift_save_person_day(uuid,date,uuid,jsonb) from public, anon;
grant execute on function shift_save_person_day(uuid,date,uuid,jsonb) to authenticated;
