-- DO'reS 人材ページから 社員を退職にする（本部だけ）。代表決定 2026-12-13。
--   ・アルバイト退職（20261212190000_resign_part）の仕組み（resignations・予約・cron・取消・記録）を使い回す。
--   ・押せるのは本部(is_mas())だけ。対象は区分が社員（PART以外）・在籍中・この会社の人。
--   ・店舗の縛りなし（store_ctx は null）。本部は全社員が対象。
--   ・退職日が今日/過去＝その場で確定、未来＝退職予定（今の cron が当日の翌日に反映）。
--   ・保存で 所属・役職(role_grants)・区分・見られる段階(access_overrides)・雇用履歴・トップドリーマーを退職日で終了。履歴は残す。個人情報は消さない。
--   ・取消は今の cancel_resignation（本部だけ）がそのまま社員にも効く。見られる段階も元に戻す。

-- 1) 反映（内部）を拡張：見られる段階(access_overrides)も退職日で終了し、取消用に元の期限を保存。
--    （既存のアルバイト退職にも効くが、退職者が override で見えたままになる穴をふさぐだけで挙動は正しくなる。）
create or replace function _apply_resignation(p_id uuid)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare
  r resignations%rowtype;
  v_asg uuid[]; v_roles uuid[]; v_emp uuid[]; v_td boolean; v_ov jsonb;
begin
  select * into r from resignations where id = p_id and applied_at is null and cancelled_at is null;
  if not found then return; end if;

  select coalesce(array_agg(id),'{}') into v_asg   from assignments        where person_id = r.person_id and end_on is null;
  select coalesce(array_agg(id),'{}') into v_roles from role_grants        where person_id = r.person_id and end_on is null;
  select coalesce(array_agg(id),'{}') into v_emp   from employment_history where person_id = r.person_id and end_on is null;
  select is_top_dreamer into v_td from people where id = r.person_id;
  -- 退職日より後まで効く「見られる段階」を拾って、退職日で切る（元の期限は取消用に保存）
  select coalesce(jsonb_agg(jsonb_build_object('id', o.id, 'prev', o.expires_on)), '[]'::jsonb) into v_ov
    from access_overrides o
    where o.person_id = r.person_id and (o.expires_on is null or o.expires_on > r.left_on);

  update assignments        set end_on = r.left_on, updated_at = now() where id = any(v_asg);
  update role_grants        set end_on = r.left_on, updated_at = now() where id = any(v_roles);
  update employment_history set end_on = r.left_on, updated_at = now() where id = any(v_emp);
  update access_overrides   set expires_on = r.left_on
    where person_id = r.person_id and (expires_on is null or expires_on > r.left_on);
  update people set employment_status = 'resigned', left_on = r.left_on,
                    resignation_type = r.resignation_type, is_top_dreamer = false, updated_at = now()
    where id = r.person_id;

  update resignations set applied_at = now(),
    ended = jsonb_build_object('assignments', to_jsonb(v_asg), 'role_grants', to_jsonb(v_roles),
                               'employment_history', to_jsonb(v_emp), 'was_top_dreamer', coalesce(v_td,false),
                               'access_overrides', v_ov)
    where id = r.id;
end $$;
revoke execute on function _apply_resignation(uuid) from public, anon, authenticated;

-- 2) 取り消しを拡張：見られる段階(access_overrides)の期限も元に戻す。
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
    -- 見られる段階は元の期限（null＝無期限／日付）に戻す。古い退職行（access_overrides 無し）は空＝何もしない。
    update access_overrides o set expires_on = nullif(e->>'prev','')::date
      from jsonb_array_elements(coalesce(r.ended->'access_overrides', '[]'::jsonb)) e
      where o.id = (e->>'id')::uuid;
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

-- 3) 本部が社員を「退職にする」（店舗の縛りなし・予約＝未来日もOK）。
create or replace function resign_staff_person(p_person uuid, p_left_on date, p_reason text, p_note text default null)
returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare v_id uuid; v_tenant uuid := current_acting_tenant_id();
begin
  if not is_mas() then raise exception '社員の退職は本部だけができます'; end if;
  if p_reason not in ('jiko','gakugyo','tenkyo','renraku','sonota') then raise exception '理由が不正です'; end if;
  if p_left_on is null then raise exception '退職日を入れてください'; end if;
  -- この会社の人か
  if not exists (select 1 from people where id = p_person and tenant_id = v_tenant) then
    raise exception 'この会社の人ではありません';
  end if;
  -- 対象は社員（アルバイトは店舗ページから）
  if is_part_person(p_person) then raise exception 'この人はアルバイトです。アルバイトは店舗ページから退職にします'; end if;
  if (select employment_status from people where id = p_person) <> 'active' then raise exception '在籍中の人だけです'; end if;

  insert into resignations (tenant_id, person_id, left_on, reason, resignation_type, note, store_ctx, created_by)
    values (v_tenant, p_person, p_left_on, p_reason, resign_type_of(p_reason), nullif(btrim(coalesce(p_note,'')),''), null, current_person_id())
    returning id into v_id;

  insert into people_admin_log (tenant_id, person_id, field, old_value, new_value, reason, changed_by)
    values (v_tenant, p_person, '退職', '在籍', p_left_on::text || '付け', p_reason || coalesce('：'||nullif(btrim(coalesce(p_note,'')),''),''), current_person_id());

  -- 今日/過去ならその場で反映。未来なら予約（cronが当日の翌日に反映）。
  if p_left_on <= current_date then perform _apply_resignation(v_id); end if;
  return v_id;
end $$;
revoke execute on function resign_staff_person(uuid,date,text,text) from public, anon;
grant  execute on function resign_staff_person(uuid,date,text,text) to authenticated;

-- 4) 退職の確認画面に出す「注意」。今その人が持っている役職を文章にする（本部だけ）。
--    例：「○○店の店長です。退職すると店長がいなくなります」
create or replace function resign_role_warnings(p_person uuid)
returns text[] language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(array_agg(txt order by ord), '{}')
  from (
    select case g.role
      when 'MAS'  then 'この人は本部です。'
      when 'AREA' then 'この人は' || coalesce(a.name, '担当エリア') || 'のスーパーバイザーです。退職するといなくなります。'
      when 'MGR'  then 'この人は' || coalesce(a.name, s.name, '担当') || 'のマネージャーです。退職するといなくなります。'
      when 'LEA'  then 'この人は' || coalesce(s.name, '担当店') || 'の店長です。退職すると店長がいなくなります。'
      when 'FC'   then 'この人はFCオーナーです。'
    end as txt,
    case g.role when 'MAS' then 0 when 'AREA' then 1 when 'MGR' then 2 when 'LEA' then 3 else 4 end as ord
    from role_grants g
    left join stores s on s.id = g.scope_id and g.scope = 'store'
    left join areas  a on a.id = g.scope_id and g.scope = 'area'
    where is_mas()
      and g.person_id = p_person and g.end_on is null and g.start_on <= current_date
      and g.role in ('MAS','AREA','MGR','LEA','FC')
  ) x where x.txt is not null;
$$;
grant execute on function resign_role_warnings(uuid) to authenticated;
