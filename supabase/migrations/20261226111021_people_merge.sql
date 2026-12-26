-- 同じ人が2人分いる（重複）を、1組ずつ「本物」にまとめる。元にもどせる。本部(MAS)だけ。冪等。
--  重複の方は消さない：employment_status = 'merged'・merged_into = 本物。一覧・人数・名簿の取り込みから外れる。
--  移すもの：人に付いているデータ（シフト・提出・日報・タスク・タイムカード など）。ぶつかるもの（同じ日のシフトが本物にもある・同じものがすでにある）は移さずに一覧で返す。
--  移さないもの：個人情報（people_private）・雇用の履歴・記録（*_log など）。重複の方に残る。
--  ポータルの番号（person_codes の legacy）は本物へ移す＝次の名簿の取り込みから同じ人として扱われる。
--  重複の方の今の所属・役職は昨日で終わりにする（end_on。今日の人数にも入らない）。使えるままの登録リンクは無効（revoked）にする。

-- 1) 状態「まとめた」
alter table people drop constraint if exists people_employment_status_check;
alter table people add constraint people_employment_status_check check (employment_status = any (array['active', 'leave', 'resigned', 'merged']));
alter table people add column if not exists merged_into uuid references people(id) on delete restrict;
alter table people add column if not exists merged_at timestamptz;
alter table people add column if not exists merged_by uuid references people(id) on delete restrict;

-- 2) まとめた記録（元にもどすため）
create table if not exists people_merges (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete restrict,
  keep_id uuid not null references people(id) on delete restrict,
  dup_id uuid not null references people(id) on delete restrict,
  prev_status text not null,
  moved jsonb not null default '[]',     -- [{t, c, k}] 移した行（k=主キー）
  ended jsonb not null default '[]',     -- [{t, id, prev}] 終わりにした所属・役職／無効にした登録リンク
  conflicts jsonb not null default '[]', -- [{t, c, why}] 移さなかったもの
  moved_auth boolean not null default false,
  note text,
  merged_by uuid references people(id) on delete restrict,
  merged_at timestamptz not null default now(),
  undone_by uuid references people(id) on delete restrict,
  undone_at timestamptz
);
alter table people_merges enable row level security;
drop policy if exists people_merges_sel on people_merges;
create policy people_merges_sel on people_merges for select to authenticated using (tenant_id = current_tenant_id() and is_mas());
-- 書くのは関数だけ（直接は書けない）

-- 移す対象の列（people を指す1列の外部キー）。移さない表はここで外す。
create or replace function _merge_targets()
returns table(t text, c text, pk text[])
language sql stable security definer set search_path = public, pg_temp as $$
  select cr.conrelid::regclass::text, a.attname::text,
         (select array_agg(pa.attname::text order by k.n) from pg_index i
            cross join lateral unnest(i.indkey) with ordinality k(attnum, n)
            join pg_attribute pa on pa.attrelid = i.indrelid and pa.attnum = k.attnum
           where i.indrelid = cr.conrelid and i.indisprimary)
  from pg_constraint cr
  join pg_attribute a on a.attrelid = cr.conrelid and a.attnum = cr.conkey[1]
  where cr.contype = 'f' and cr.confrelid = 'public.people'::regclass and array_length(cr.conkey, 1) = 1
    and cr.conrelid::regclass::text not in ('people', 'people_private', 'person_codes', 'employment_history', 'assignments', 'role_grants',
                                            'registration_invites', 'people_merges', 'person_deletions', 'resignations', 'platform_admins', 'platform_backup_codes')
    and cr.conrelid::regclass::text not like '%\_log' escape '\'
$$;
revoke execute on function _merge_targets() from public, anon, authenticated;

-- 主キーの値を jsonb にする式（主キーが無い表は ctid）
create or replace function _merge_pk_expr(p_pk text[])
returns text language sql immutable as $$
  select case when p_pk is null then 'jsonb_build_object(''ctid'', ctid::text)'
              else 'jsonb_build_object(' || (select string_agg(quote_literal(x) || ', ' || quote_ident(x), ', ') from unnest(p_pk) x) || ')' end
$$;
create or replace function _merge_pk_where(p_pk text[], p_key jsonb)
returns text language sql immutable as $$
  select case when p_pk is null then 'ctid = ' || quote_literal(p_key->>'ctid') || '::tid'
              else (select string_agg(quote_ident(x) || '::text = ' || quote_literal(p_key->>x), ' and ') from unnest(p_pk) x) end
$$;
revoke execute on function _merge_pk_expr(text[]), _merge_pk_where(text[], jsonb) from public, anon, authenticated;

-- 共通の確認（本部・同じ会社・まだまとめていない）
create or replace function _merge_check(p_keep uuid, p_dup uuid)
returns uuid language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v_tenant uuid := current_tenant_id(); k people; d people;
begin
  if not is_mas() then raise exception 'まとめられるのは本部だけです'; end if;
  if p_keep = p_dup then raise exception '同じ人どうしはまとめられません'; end if;
  select * into k from people where id = p_keep; select * into d from people where id = p_dup;
  if k.id is null or d.id is null then raise exception '人が見つかりません'; end if;
  if k.tenant_id <> v_tenant or d.tenant_id <> v_tenant then raise exception 'ほかの会社の人はまとめられません'; end if;
  if k.employment_status = 'merged' or d.employment_status = 'merged' then raise exception 'すでにまとめた人です'; end if;
  if k.auth_user_id is not null and d.auth_user_id is not null then raise exception '2人とも登録済みです（ログインが2つあるので、まとめられません）'; end if;
  return v_tenant;
end $$;
revoke execute on function _merge_check(uuid, uuid) from public, anon, authenticated;

-- 確認画面用：まとめると何が何件移るか（何も変えない）
create or replace function merge_person_preview(p_keep uuid, p_dup uuid)
returns table(what text, n int, note text)
language plpgsql security definer set search_path = public, pg_temp as $$
declare f record; v_n int; v_c int;
begin
  perform _merge_check(p_keep, p_dup);
  for f in select * from _merge_targets() loop
    execute format('select count(*) from %s where %I = $1', f.t, f.c) into v_n using p_dup;
    if v_n > 0 then
      v_c := 0;
      if f.t = 'shifts' and f.c = 'person_id' then
        select count(*) into v_c from shifts x where x.person_id = p_dup and exists (select 1 from shifts y where y.person_id = p_keep and y.business_date = x.business_date);
      end if;
      what := f.t || '.' || f.c; n := v_n; note := case when v_c > 0 then v_c || '件は同じ日に本物にもシフトがあるので移しません' end; return next;
    end if;
  end loop;
  select count(*) into v_n from person_codes where person_id = p_dup and kind = 'legacy';
  if v_n > 0 then what := 'ポータルの番号'; n := v_n; note := '本物へ移します'; return next; end if;
  select count(*) into v_n from assignments where person_id = p_dup and end_on is null;
  if v_n > 0 then what := '所属'; n := v_n; note := '重複の方の所属を終わりにします'; return next; end if;
  select count(*) into v_n from role_grants where person_id = p_dup and end_on is null;
  if v_n > 0 then what := '役職'; n := v_n; note := '重複の方の役職を終わりにします'; return next; end if;
  select count(*) into v_n from registration_invites where person_id = p_dup and status = 'active';
  if v_n > 0 then what := '登録リンク'; n := v_n; note := '重複の方のリンクを無効にします'; return next; end if;
end $$;
revoke execute on function merge_person_preview(uuid, uuid) from public, anon;
grant execute on function merge_person_preview(uuid, uuid) to authenticated;

-- まとめる（1組）
create or replace function merge_person(p_keep uuid, p_dup uuid, p_note text default null)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_tenant uuid; v_actor uuid := current_person_id(); f record; r record; v_key jsonb;
  v_moved jsonb := '[]'; v_ended jsonb := '[]'; v_conf jsonb := '[]'; v_prev text; v_auth uuid; v_moved_auth boolean := false; v_id uuid;
begin
  v_tenant := _merge_check(p_keep, p_dup);
  perform 1 from people where id in (p_keep, p_dup) for update;
  select employment_status, auth_user_id into v_prev, v_auth from people where id = p_dup;

  for f in select * from _merge_targets() loop
    for r in execute format('select ctid::text tid from %s where %I = $1', f.t, f.c) using p_dup loop
      -- 同じ日に本物にもシフトがあるときは移さない
      if f.t = 'shifts' and f.c = 'person_id' and exists (
           select 1 from shifts y where y.person_id = p_keep and y.business_date = (select x.business_date from shifts x where x.ctid = r.tid::tid)) then
        v_conf := v_conf || jsonb_build_object('t', f.t, 'c', f.c, 'why', '同じ日に本物にもシフトがある', 'date', (select x.business_date from shifts x where x.ctid = r.tid::tid));
        continue;
      end if;
      begin
        execute format('update %s set %I = $1 where ctid = $2::tid returning %s', f.t, f.c, _merge_pk_expr(f.pk)) into v_key using p_keep, r.tid;
        v_moved := v_moved || jsonb_build_object('t', f.t, 'c', f.c, 'k', v_key);
      exception when unique_violation or exclusion_violation then
        v_conf := v_conf || jsonb_build_object('t', f.t, 'c', f.c, 'why', '同じものが本物にすでにある');
      end;
    end loop;
  end loop;

  -- ポータルの番号を本物へ
  for v_id in update person_codes set person_id = p_keep where person_id = p_dup and kind = 'legacy' returning id loop
    v_moved := v_moved || jsonb_build_object('t', 'person_codes', 'c', 'person_id', 'k', jsonb_build_object('id', v_id));
  end loop;
  -- 重複の方の今の所属・役職を終わりにする／使えるリンクを無効にする
  for r in update assignments set end_on = greatest(start_on, current_date - 1) where person_id = p_dup and end_on is null returning id loop
    v_ended := v_ended || jsonb_build_object('t', 'assignments', 'id', r.id, 'prev', null);
  end loop;
  for r in update role_grants set end_on = greatest(start_on, current_date - 1) where person_id = p_dup and end_on is null returning id loop
    v_ended := v_ended || jsonb_build_object('t', 'role_grants', 'id', r.id, 'prev', null);
  end loop;
  for r in update registration_invites set status = 'revoked' where person_id = p_dup and status = 'active' returning id loop
    v_ended := v_ended || jsonb_build_object('t', 'registration_invites', 'id', r.id, 'prev', 'active');
  end loop;
  -- 重複の方だけがログインを持っていたら、本物へ移す
  if v_auth is not null then
    update people set auth_user_id = null where id = p_dup;
    update people set auth_user_id = v_auth where id = p_keep;
    v_moved_auth := true;
  end if;

  update people set employment_status = 'merged', merged_into = p_keep, merged_at = now(), merged_by = v_actor where id = p_dup;
  insert into people_merges (tenant_id, keep_id, dup_id, prev_status, moved, ended, conflicts, moved_auth, note, merged_by)
    values (v_tenant, p_keep, p_dup, v_prev, v_moved, v_ended, v_conf, v_moved_auth, p_note, v_actor) returning id into v_id;
  insert into people_admin_log (tenant_id, person_id, field, old_value, new_value, reason, changed_by) values
    (v_tenant, p_dup, '同じ人としてまとめた', v_prev, (select employee_code from people where id = p_keep), p_note, v_actor),
    (v_tenant, p_keep, '同じ人としてまとめた', null, (select employee_code from people where id = p_dup) || ' をこの人にまとめた', p_note, v_actor);
  return jsonb_build_object('merge_id', v_id, 'moved', jsonb_array_length(v_moved), 'ended', jsonb_array_length(v_ended), 'conflicts', v_conf);
end $$;
revoke execute on function merge_person(uuid, uuid, text) from public, anon;
grant execute on function merge_person(uuid, uuid, text) to authenticated;

-- 元にもどす
create or replace function unmerge_person(p_merge_id uuid)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare m people_merges; v_actor uuid := current_person_id(); it jsonb; v_pk text[]; v_n int := 0; v_back int;
begin
  if not is_mas() then raise exception '元にもどせるのは本部だけです'; end if;
  select * into m from people_merges where id = p_merge_id for update;
  if m.id is null or m.tenant_id <> current_tenant_id() then raise exception 'まとめた記録が見つかりません'; end if;
  if m.undone_at is not null then raise exception 'すでに元にもどしています'; end if;

  for it in select * from jsonb_array_elements(m.moved) loop
    if it->>'t' = 'person_codes' then
      update person_codes set person_id = m.dup_id where id = (it->'k'->>'id')::uuid and person_id = m.keep_id;
      get diagnostics v_back = row_count;
    else
      select pk into v_pk from _merge_targets() where t = it->>'t' and c = it->>'c';
      execute format('update %s set %I = $1 where %I = $2 and %s', it->>'t', it->>'c', it->>'c', _merge_pk_where(v_pk, it->'k')) using m.dup_id, m.keep_id;
      get diagnostics v_back = row_count;
    end if;
    v_n := v_n + v_back;
  end loop;
  for it in select * from jsonb_array_elements(m.ended) loop
    if it->>'t' = 'assignments' then update assignments set end_on = null where id = (it->>'id')::uuid;
    elsif it->>'t' = 'role_grants' then update role_grants set end_on = null where id = (it->>'id')::uuid;
    elsif it->>'t' = 'registration_invites' then
      update registration_invites set status = 'active' where id = (it->>'id')::uuid and status = 'revoked'
        and not exists (select 1 from registration_invites o where o.person_id = m.dup_id and o.status = 'active');
    end if;
  end loop;
  if m.moved_auth then
    update people set auth_user_id = (select auth_user_id from people where id = m.keep_id) where id = m.dup_id;
    update people set auth_user_id = null where id = m.keep_id;
  end if;
  update people set employment_status = m.prev_status, merged_into = null, merged_at = null, merged_by = null where id = m.dup_id;
  update people_merges set undone_at = now(), undone_by = v_actor where id = m.id;
  insert into people_admin_log (tenant_id, person_id, field, old_value, new_value, reason, changed_by) values
    (m.tenant_id, m.dup_id, 'まとめたのを元にもどした', 'merged', m.prev_status, null, v_actor),
    (m.tenant_id, m.keep_id, 'まとめたのを元にもどした', null, (select employee_code from people where id = m.dup_id) || ' を分けた', null, v_actor);
  return jsonb_build_object('back', v_n);
end $$;
revoke execute on function unmerge_person(uuid) from public, anon;
grant execute on function unmerge_person(uuid) to authenticated;

-- 3) 人数・一覧の関数：退職と同じく「まとめた」人も外す（本番の今の中身＋'merged'）。
--    similar_people は会社全体で探す（前は同じエリアだけ）。
CREATE OR REPLACE FUNCTION public.calendar_target_people(p_event uuid)
 RETURNS SETOF uuid
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
begin
  if not (can_manage_calendar() or exists (select 1 from calendar_events e where e.id=p_event and e.created_by=current_person_id())) then
    raise exception '対象者の一覧を見られるのは本部か作成者だけです';
  end if;
  return query
    select p.id from people p
    where p.tenant_id=current_tenant_id() and p.employment_status not in ('resigned', 'merged')
      and exists (
        select 1 from calendar_targets t where t.event_id=p_event and (
          t.kind='all'
          or (t.kind='person' and t.ref_id=p.id)
          or (t.kind='store' and exists (select 1 from assignments a where a.person_id=p.id and a.store_id=t.ref_id and a.start_on<=current_date and (a.end_on is null or a.end_on>=current_date)))
          or (t.kind='area' and exists (select 1 from assignments a join stores s on s.id=a.store_id where a.person_id=p.id and s.area_id=t.ref_id and a.start_on<=current_date and (a.end_on is null or a.end_on>=current_date)))
          or (t.kind='department' and exists (select 1 from assignments a where a.person_id=p.id and a.department_id=t.ref_id and a.start_on<=current_date and (a.end_on is null or a.end_on>=current_date)))
          or (t.kind='role' and exists (select 1 from role_grants g where g.person_id=p.id and g.start_on<=current_date and (g.end_on is null or g.end_on>=current_date) and ((t.at_least and role_rank(g.role)>=role_rank(t.role_code)) or (not t.at_least and g.role=t.role_code))))
          or (t.kind='rank' and exists (select 1 from ranks tr where tr.id=t.ref_id and person_rank_sort(p.id) is not null and ((t.at_least and person_rank_sort(p.id)>=tr.sort_order) or (not t.at_least and person_rank_sort(p.id)=tr.sort_order))))
        )
      );
end $function$;

CREATE OR REPLACE FUNCTION public.daily_report_not_submitted(p_date date, p_store uuid DEFAULT NULL::uuid)
 RETURNS TABLE(person_id uuid, display_name text, store_name text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  select distinct on (p.id) p.id, p.display_name, s.name
  from people p
  join employment_history e on e.person_id=p.id and e.kind='employee' and e.end_on is null
  join assignments a on a.person_id=p.id and a.store_id is not null and a.end_on is null and a.start_on<=p_date
  join stores s on s.id=a.store_id
  where p.tenant_id=current_tenant_id() and p.employment_status not in ('resigned', 'merged') and not p.daily_report_exempt
    and can_see_person(p.id) and (p_store is null or a.store_id=p_store)
    and p_date >= coalesce((select started_on from daily_report_settings where tenant_id=current_tenant_id()), p_date)
    and not exists (select 1 from daily_report_days_off o where o.person_id=p.id and o.off_date=p_date and o.tenant_id=current_tenant_id())
    and not exists (select 1 from daily_reports r where r.person_id=p.id and r.report_date=p_date and r.tenant_id=current_tenant_id() and r.status='submitted')
  order by p.id, s.name;
$function$;

CREATE OR REPLACE FUNCTION public.daily_report_rates_scope(p_from date, p_to date, p_store uuid DEFAULT NULL::uuid)
 RETURNS TABLE(person_id uuid, display_name text, store_name text, should_days integer, pure_days integer, result_days integer)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  with days as (
    select d::date as d from generate_series(
      greatest(p_from, coalesce((select started_on from daily_report_settings where tenant_id=current_tenant_id()), p_from)),
      least(p_to, dr_jst_today()), interval '1 day') g(d)
  ),
  ppl as (
    select distinct on (p.id) p.id, p.display_name, s.name as store_name
    from people p
    join employment_history e on e.person_id=p.id and e.kind='employee' and e.end_on is null
    join assignments a on a.person_id=p.id and a.store_id is not null and a.end_on is null
    join stores s on s.id=a.store_id
    where p.tenant_id=current_tenant_id() and p.employment_status not in ('resigned', 'merged') and not p.daily_report_exempt
      and can_see_person(p.id) and (p_store is null or a.store_id=p_store)
    order by p.id, case when a.assignment_type='primary' then 0 else 1 end
  ),
  should as (
    select pp.id pid, dd.d
    from ppl pp cross join days dd
    where exists (select 1 from assignments a where a.person_id=pp.id and a.store_id is not null and a.start_on<=dd.d and (a.end_on is null or a.end_on>=dd.d))
      and not exists (select 1 from daily_report_days_off o where o.person_id=pp.id and o.off_date=dd.d and o.tenant_id=current_tenant_id())
  )
  select pp.id, pp.display_name, pp.store_name,
    (select count(*) from should sh where sh.pid=pp.id)::int,
    (select count(*) from should sh join daily_reports r on r.person_id=pp.id and r.report_date=sh.d and r.tenant_id=current_tenant_id() and r.on_time is true where sh.pid=pp.id)::int,
    (select count(*) from should sh join daily_reports r on r.person_id=pp.id and r.report_date=sh.d and r.tenant_id=current_tenant_id() and r.status='submitted' where sh.pid=pp.id)::int
  from ppl pp
  order by pp.store_name nulls last, pp.display_name;
$function$;

CREATE OR REPLACE FUNCTION public.store_school_breakdown(p_store uuid)
 RETURNS TABLE(school_year text, cnt integer)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  select coalesce(nullif(btrim(coalesce(ps.school_year,'')),''), '未登録') as school_year, count(*)::int
  from assignments a
  join people pe on pe.id=a.person_id and pe.employment_status not in ('resigned', 'merged')
  left join people_school ps on ps.person_id=a.person_id
  where a.store_id=p_store and a.start_on<=current_date and (a.end_on is null or a.end_on>=current_date)
    and (is_mas() or manages_store(p_store) or is_recruiter())
  group by 1
  order by 1;
$function$;

CREATE OR REPLACE FUNCTION public.similar_people(p_name text, p_primary_store uuid)
 RETURNS TABLE(id uuid, display_name text, employee_code text, store_name text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  select p.id, p.display_name, p.employee_code, s.name
  from people p
  join assignments a on a.person_id = p.id and a.assignment_type = 'primary' and a.end_on is null and a.store_id is not null
  join stores s on s.id = a.store_id
  where is_mas()
    and p.tenant_id = current_tenant_id()
    and p.employment_status not in ('resigned', 'merged')
    and lower(trim(p.display_name)) = lower(trim(p_name));
$function$;
