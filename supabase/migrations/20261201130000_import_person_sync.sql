-- =============================================================
-- DO'reS STEP5 — 取り込みの再実行で「入社・退職・異動」を反映（消さず状態で表す）
--  import_person を差し替え（同じ引数＝create or replace）。
--   ・新規：従来どおり（採番・旧番号・本名=氏名・雇用履歴・所属）。
--   ・既存：display_name/在籍状況/退社日を更新。
--       退職なら現所属を終了(end_on)。異動なら現在の主所属店舗と違えば閉じて付け替え。
--       people_private.legal_name は触らない（本人が登録で上書きした本名を消さない）。
-- =============================================================
create or replace function import_person(
  p_tenant uuid, p_legacy text, p_kind text, p_name text,
  p_status text default 'active', p_left_on date default null, p_store_dinii text default null
) returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare v_person uuid; v_store uuid; v_cur_store uuid; begin
  if p_kind not in ('employee','part_time') then raise exception 'import_person: kind'; end if;

  -- 対象店舗（dinii一致）
  if p_store_dinii is not null then
    select s.id into v_store from store_external_ids x join stores s on s.id=x.store_id
     where x.tenant_id=p_tenant and x.provider='dinii' and x.external_id=p_store_dinii limit 1;
  end if;

  -- 冪等キー: 旧番号＋由来
  select person_id into v_person from person_codes
   where tenant_id=p_tenant and kind='legacy' and code=p_legacy and note=p_kind limit 1;

  if v_person is not null then
    -- 既存：変化を反映（本名は触らない）
    update people set display_name=p_name, employment_status=p_status, left_on=p_left_on where id=v_person;
    if p_status='resigned' then
      update assignments set end_on=current_date where person_id=v_person and end_on is null;
    elsif v_store is not null then
      select store_id into v_cur_store from assignments
       where person_id=v_person and store_id is not null and end_on is null order by start_on desc limit 1;
      if v_cur_store is distinct from v_store then
        update assignments set end_on=current_date where person_id=v_person and store_id is not null and end_on is null;
        insert into assignments (tenant_id,person_id,store_id,assignment_type,start_on)
        values (p_tenant,v_person,v_store,'primary',current_date);
      end if;
    end if;
    return v_person;
  end if;

  -- 新規
  insert into people (tenant_id, employee_code, display_name, employment_status, left_on)
  values (p_tenant, 'TMP-'||p_kind||'-'||p_legacy, p_name, p_status, p_left_on) returning id into v_person;
  perform assign_person_code(p_tenant, v_person, p_kind);
  insert into person_codes (tenant_id, person_id, code, kind, status, start_on, note)
    values (p_tenant, v_person, p_legacy, 'legacy', 'past', current_date, p_kind);
  insert into people_private (person_id, tenant_id, legal_name)
    values (v_person, p_tenant, p_name) on conflict (person_id) do update set legal_name=excluded.legal_name;
  insert into employment_history (person_id, tenant_id, kind, start_on) values (v_person, p_tenant, p_kind, current_date);
  if v_store is not null then
    insert into assignments (tenant_id, person_id, store_id, assignment_type, start_on)
    values (p_tenant, v_person, v_store, 'primary', current_date);
  end if;
  return v_person;
end; $$;

revoke execute on function import_person(uuid,text,text,text,text,date,text) from public, anon, authenticated;
grant  execute on function import_person(uuid,text,text,text,text,date,text) to service_role;
