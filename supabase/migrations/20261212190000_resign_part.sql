-- DO'reS 店舗ページから アルバイトを退職にする（店長以上）。代表決定 2026-12-12。
--   ・対象は区分アルバイト(PART)だけ。社員の退職は本部が人材ページで（別）。
--   ・押せる人：店長(自店)・SV/マネージャー(担当の店/エリア)・本部(全店)・見られる段階=店長の人。
--   ・退職日は今日/過去=その場で確定、未来=退職予定（当日の翌日にcronで自動反映）。
--   ・保存で所属/役職/区分/トップドリーマーを退職日で終了（履歴は残す）。個人情報は消さない。
--   ・本部だけ「退職を取り消す」。記録を残す。

-- 1) 理由(5つ) → 退職分類(文化分析用)の対応
create or replace function resign_type_of(p_reason text)
returns text language sql immutable set search_path = public, pg_temp as $$
  select case p_reason
    when 'gakugyo' then 'graduation'    -- 学業・就職 → 卒業
    when 'tenkyo'  then 'unavoidable'   -- 転居     → やむなし
    when 'renraku' then 'involuntary'   -- 連絡取れない → 非自発
    when 'jiko'    then 'values_gap'    -- 自己都合  → 価値観相違
    else 'unavoidable'                  -- その他    → やむなし
  end;
$$;

-- 2) この店のスタッフを「退職」にしてよい立場か（店長以上。MEM/PART本人やFCは含めない）
create or replace function can_manage_store_staff(p_store_id uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select
    is_mas()
    or exists ( -- 店長：その店
      select 1 from role_grants g
      where g.person_id = current_person_id() and g.role = 'LEA' and g.scope = 'store'
        and g.scope_id = p_store_id and g.start_on <= current_date and g.end_on is null )
    or exists ( -- SV/マネージャー：その店のエリア
      select 1 from role_grants g join stores s on s.id = p_store_id
      where g.person_id = current_person_id() and g.role in ('AREA','MGR') and g.scope = 'area'
        and g.scope_id = s.area_id and g.start_on <= current_date and g.end_on is null )
    or exists ( -- SV/マネージャー：店指定
      select 1 from role_grants g
      where g.person_id = current_person_id() and g.role in ('AREA','MGR') and g.scope = 'store'
        and g.scope_id = p_store_id and g.start_on <= current_date and g.end_on is null )
    or exists ( -- 見られる段階（期限内）が店長以上
      select 1 from access_overrides o join stores s on s.id = p_store_id
      where o.person_id = current_person_id() and o.starts_on <= current_date
        and (o.expires_on is null or o.expires_on >= current_date)
        and ( o.level = 'MAS'
           or (o.level = 'AREA' and o.scope = 'area'  and o.scope_id = s.area_id)
           or (o.level = 'LEA'  and o.scope = 'store' and o.scope_id = p_store_id) ) );
$$;
grant execute on function can_manage_store_staff(uuid) to authenticated;

-- 3) 退職の記録＆予約（取り消し用に終了行も保存）
create table if not exists resignations (
  id             uuid primary key default gen_random_uuid(),
  tenant_id      uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  person_id      uuid not null references people(id) on delete restrict,
  left_on        date not null,
  reason         text not null check (reason in ('jiko','gakugyo','tenkyo','renraku','sonota')),
  resignation_type text check (resignation_type in ('graduation','unavoidable','values_gap','involuntary')),
  note           text,
  store_ctx      uuid references stores(id) on delete set null,   -- どの店から操作したか
  created_by     uuid references people(id) on delete set null,
  created_at     timestamptz not null default now(),
  applied_at     timestamptz,                                     -- 反映済み（null＝退職予定で未反映）
  ended          jsonb,                                           -- 反映時に終了させた行（取り消し用）
  cancelled_at   timestamptz,
  cancelled_by   uuid references people(id) on delete set null
);
-- 1人につき有効な退職は1件（取り消したものは除く）
create unique index if not exists resignations_one_active on resignations(person_id) where cancelled_at is null;
create index if not exists idx_resignations_pending on resignations(left_on) where applied_at is null and cancelled_at is null;

alter table resignations enable row level security;
drop policy if exists resign_sel on resignations;
create policy resign_sel on resignations for select to authenticated
  using (tenant_id = current_acting_tenant_id() and (is_mas() or (store_ctx is not null and can_manage_store_staff(store_ctx))));
-- 書き込みはRPC(definer)経由のみ

-- 4) 反映（内部）：所属・役職・区分・トップドリーマーを退職日で終了し、在籍を退職にする
create or replace function _apply_resignation(p_id uuid)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare
  r resignations%rowtype;
  v_asg uuid[]; v_roles uuid[]; v_emp uuid[]; v_td boolean;
begin
  select * into r from resignations where id = p_id and applied_at is null and cancelled_at is null;
  if not found then return; end if;

  select coalesce(array_agg(id),'{}') into v_asg   from assignments        where person_id = r.person_id and end_on is null;
  select coalesce(array_agg(id),'{}') into v_roles from role_grants        where person_id = r.person_id and end_on is null;
  select coalesce(array_agg(id),'{}') into v_emp   from employment_history where person_id = r.person_id and end_on is null;
  select is_top_dreamer into v_td from people where id = r.person_id;

  update assignments        set end_on = r.left_on, updated_at = now() where id = any(v_asg);
  update role_grants        set end_on = r.left_on, updated_at = now() where id = any(v_roles);
  update employment_history set end_on = r.left_on, updated_at = now() where id = any(v_emp);
  update people set employment_status = 'resigned', left_on = r.left_on,
                    resignation_type = r.resignation_type, is_top_dreamer = false, updated_at = now()
    where id = r.person_id;

  update resignations set applied_at = now(),
    ended = jsonb_build_object('assignments', to_jsonb(v_asg), 'role_grants', to_jsonb(v_roles),
                               'employment_history', to_jsonb(v_emp), 'was_top_dreamer', coalesce(v_td,false))
    where id = r.id;
end $$;
revoke execute on function _apply_resignation(uuid) from public, anon, authenticated;

-- 5) 店長以上が「退職にする」（予約＝未来日もOK）
create or replace function resign_part_person(p_person uuid, p_store uuid, p_left_on date, p_reason text, p_note text default null)
returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare v_id uuid; v_tenant uuid := current_acting_tenant_id();
begin
  if not can_manage_store_staff(p_store) then raise exception '権限がありません（店長以上）'; end if;
  if p_reason not in ('jiko','gakugyo','tenkyo','renraku','sonota') then raise exception '理由が不正です'; end if;
  if p_left_on is null then raise exception '退職日を入れてください'; end if;
  -- 対象はアルバイト(PART)・在籍中・その店に所属
  if not is_part_person(p_person) then raise exception 'アルバイトだけが対象です'; end if;
  if (select employment_status from people where id = p_person) <> 'active' then raise exception '在籍中の人だけです'; end if;
  if not exists (select 1 from assignments a where a.person_id = p_person and a.store_id = p_store and a.end_on is null) then
    raise exception 'その人はこの店に所属していません';
  end if;

  insert into resignations (tenant_id, person_id, left_on, reason, resignation_type, note, store_ctx, created_by)
    values (v_tenant, p_person, p_left_on, p_reason, resign_type_of(p_reason), nullif(btrim(coalesce(p_note,'')),''), p_store, current_person_id())
    returning id into v_id;

  insert into people_admin_log (tenant_id, person_id, field, old_value, new_value, reason, changed_by)
    values (v_tenant, p_person, '退職', '在籍', p_left_on::text || '付け', p_reason || coalesce('：'||nullif(btrim(coalesce(p_note,'')),''),''), current_person_id());

  -- 今日/過去ならその場で反映。未来なら予約（cronが当日の翌日に反映）。
  if p_left_on <= current_date then perform _apply_resignation(v_id); end if;
  return v_id;
end $$;
revoke execute on function resign_part_person(uuid,uuid,date,text,text) from public, anon;
grant  execute on function resign_part_person(uuid,uuid,date,text,text) to authenticated;

-- 6) 予約の自動反映（cron・毎日）。退職日を過ぎた（＝翌日以降）未反映を反映。
create or replace function apply_due_resignations()
returns int language plpgsql security definer set search_path = public, pg_temp as $$
declare rec record; n int := 0;
begin
  for rec in select id from resignations where applied_at is null and cancelled_at is null and left_on < current_date loop
    perform _apply_resignation(rec.id); n := n + 1;
  end loop;
  return n;
end $$;
revoke execute on function apply_due_resignations() from public, anon, authenticated;
grant  execute on function apply_due_resignations() to service_role;

-- 7) 本部だけ「退職を取り消す」。反映済みなら終了した行を元に戻す。
create or replace function cancel_resignation(p_person uuid)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare r resignations%rowtype; v_asg uuid[]; v_roles uuid[]; v_emp uuid[]; v_td boolean;
begin
  if not is_mas() then raise exception '取り消せるのは本部だけです'; end if;
  select * into r from resignations where person_id = p_person and cancelled_at is null
    order by created_at desc limit 1;
  if not found then raise exception '取り消す退職がありません'; end if;

  if r.applied_at is not null then
    -- 反映済み：終了させた行を元に戻す
    select array(select jsonb_array_elements_text(r.ended->'assignments'))::uuid[] into v_asg;
    select array(select jsonb_array_elements_text(r.ended->'role_grants'))::uuid[] into v_roles;
    select array(select jsonb_array_elements_text(r.ended->'employment_history'))::uuid[] into v_emp;
    v_td := coalesce((r.ended->>'was_top_dreamer')::boolean, false);
    update assignments        set end_on = null, updated_at = now() where id = any(v_asg);
    update role_grants        set end_on = null, updated_at = now() where id = any(v_roles);
    update employment_history set end_on = null, updated_at = now() where id = any(v_emp);
    update people set employment_status = 'active', left_on = null, resignation_type = null,
                      is_top_dreamer = v_td, updated_at = now()
      where id = p_person;
  end if;

  update resignations set cancelled_at = now(), cancelled_by = current_person_id() where id = r.id;

  insert into people_admin_log (tenant_id, person_id, field, old_value, new_value, reason, changed_by)
    values (r.tenant_id, p_person, '退職取消', r.left_on::text || '付け退職', '在籍にもどす', null, current_person_id());
end $$;
revoke execute on function cancel_resignation(uuid) from public, anon;
grant  execute on function cancel_resignation(uuid) to authenticated;

-- 8) 退職予定（未反映の有効な退職）を取る：画面の「退職予定」バッジ用
create or replace function pending_resignation(p_person uuid)
returns date language sql stable security definer set search_path = public, pg_temp as $$
  select left_on from resignations
   where person_id = p_person and applied_at is null and cancelled_at is null
   order by created_at desc limit 1;
$$;
grant execute on function pending_resignation(uuid) to authenticated;
