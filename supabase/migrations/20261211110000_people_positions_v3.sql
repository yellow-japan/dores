-- DO'reS 人材ページ 追加3（続き3）：
--  スーパーバイザー(AREA)・マネージャー(MGR) が「エリアも店舗も複数」担当できるようにする。
--  （例：東京にいて博多のSV、SVとしてFC店の担当）。店指定の AREA/MGR はその店（FC含む）を見られる＋予算も触れる。
--  役職の複数持ちは既に role_grants 複数行で対応済み。ここでは AREA に店指定を許し、判定に店指定の枝を足すだけ。冪等。

-- 店を見てよいか（AREA/MGR の店指定を追加）
create or replace function can_see_store(p_store_id uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select
    is_mas()
    or exists ( -- LEA（店長）: 店舗付与
      select 1 from role_grants g
      where g.person_id = current_person_id() and g.role = 'LEA' and g.scope = 'store'
        and g.scope_id = p_store_id and g.start_on <= current_date and g.end_on is null )
    or exists ( -- AREA/MGR（SV・マネージャー）: エリア付与 → そのエリアの店舗
      select 1 from role_grants g join stores s on s.id = p_store_id
      where g.person_id = current_person_id() and g.role in ('AREA','MGR') and g.scope = 'area'
        and g.scope_id = s.area_id and g.start_on <= current_date and g.end_on is null )
    or exists ( -- AREA/MGR（SV・マネージャー）: 店舗付与 → その店（FC店など・エリア外もOK）
      select 1 from role_grants g
      where g.person_id = current_person_id() and g.role in ('AREA','MGR') and g.scope = 'store'
        and g.scope_id = p_store_id and g.start_on <= current_date and g.end_on is null )
    or exists ( -- FC（FCオーナー）: 法人付与 → 自社のFC店
      select 1 from role_grants g join stores s on s.id = p_store_id
      where g.person_id = current_person_id() and g.role = 'FC' and g.scope = 'company'
        and g.scope_id = s.company_id and s.operation_type = 'fc'
        and g.start_on <= current_date and g.end_on is null )
    or exists ( -- MEM・PART: 現在の所属店舗
      select 1 from assignments a
      where a.person_id = current_person_id() and a.store_id = p_store_id
        and a.start_on <= current_date and a.end_on is null )
    or exists ( -- 見られる段階（期限内）
      select 1 from access_overrides o join stores s on s.id = p_store_id
      where o.person_id = current_person_id() and o.starts_on <= current_date
        and (o.expires_on is null or o.expires_on >= current_date)
        and ( o.level = 'MAS'
           or (o.level = 'AREA' and o.scope = 'area'  and o.scope_id = s.area_id)
           or (o.level = 'LEA'  and o.scope = 'store' and o.scope_id = p_store_id) ) );
$$;

-- 予算を入力してよいか（AREA/MGR の店指定も追加）
create or replace function can_edit_budget(p_store_id uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select
    is_mas()
    or ( coalesce((select allow_sv_budget from store_page_config where tenant_id = current_tenant_id()), false)
         and (
           exists ( -- 担当エリアの SV・マネージャー
             select 1 from role_grants g join stores s on s.id = p_store_id
             where g.person_id = current_person_id() and g.role in ('AREA','MGR') and g.scope = 'area'
               and g.scope_id = s.area_id and g.start_on <= current_date and g.end_on is null )
           or exists ( -- 店指定の SV・マネージャー（FC店など）
             select 1 from role_grants g
             where g.person_id = current_person_id() and g.role in ('AREA','MGR') and g.scope = 'store'
               and g.scope_id = p_store_id and g.start_on <= current_date and g.end_on is null ) ) );
$$;

-- 立場の設定：AREA も店指定(scope)を使えるように（MGR と同じ扱い）。シグネチャは変えない。
create or replace function set_person_position(
  p_person            uuid,
  p_kind              text    default null,
  p_roles             jsonb   default null,
  p_primary_store     uuid    default null,
  p_concurrent_stores uuid[]  default null,
  p_rank              uuid    default null,
  p_is_top_dreamer    boolean default null,
  p_override_level    text    default null,
  p_override_scope_ids uuid[] default null,
  p_override_expires  date    default null,
  p_effective_on      date    default null,
  p_reason            text    default null
) returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_tenant uuid := current_tenant_id();
  v_actor  uuid := current_person_id();
  v_eff    date := coalesce(p_effective_on, current_date);
  v_changed int := 0;
  v_cur_kind text; v_cur_primary uuid; v_cur_rank uuid; v_cur_td boolean;
  v_kind text; v_primary uuid;
  v_current_roles jsonb; v_roleset jsonb := '[]'::jsonb; v_desired jsonb;
  v_obj jsonb; v_role text; v_sc text; v_scid uuid;
  v_old_roles text; v_new_roles text; v_sid uuid;
  v_role_label jsonb := jsonb_build_object('PART','アルバイト','MEM','社員','LEA','店長','AREA','スーパーバイザー','MGR','マネージャー','MAS','本部');
  v_ovr_old text; v_ovr_new text;
begin
  if not is_mas() then raise exception '権限がありません（本部だけが立場を変えられます）'; end if;
  if not exists (select 1 from people where id = p_person and tenant_id = v_tenant) then
    raise exception 'その人は見つかりません'; end if;
  if p_kind is not null and p_kind not in ('employee','part') then raise exception '区分が不正です'; end if;

  select case when exists (select 1 from role_grants where person_id=p_person and end_on is null and role='PART')
              then 'part'
              when exists (select 1 from role_grants where person_id=p_person and end_on is null and role in ('MEM','LEA','AREA','MGR','MAS'))
              then 'employee' else null end
    into v_cur_kind;
  select store_id into v_cur_primary from assignments
    where person_id=p_person and end_on is null and assignment_type='primary' and store_id is not null
    order by start_on desc limit 1;
  select rank_id into v_cur_rank from rank_history where person_id=p_person order by achieved_on desc, created_at desc limit 1;
  select is_top_dreamer into v_cur_td from people where id=p_person;

  v_kind := coalesce(p_kind, v_cur_kind, 'employee');
  v_primary := coalesce(p_primary_store, v_cur_primary);

  if p_kind is not null or p_roles is not null then
    select coalesce(jsonb_agg(jsonb_build_object('role',role,'scope',scope,'scope_id',scope_id)),'[]'::jsonb)
      into v_current_roles from role_grants
      where person_id=p_person and end_on is null and role in ('LEA','AREA','MGR','MAS');

    if v_kind <> 'part' then
      for v_obj in select value from jsonb_array_elements(coalesce(p_roles, v_current_roles)) loop
        v_role := v_obj->>'role';
        if v_role = 'MAS' then v_sc := 'all'; v_scid := null;
        elsif v_role = 'LEA' then v_sc := 'store'; v_scid := coalesce(nullif(v_obj->>'scope_id','')::uuid, v_primary);
        elsif v_role in ('AREA','MGR') then v_sc := coalesce(nullif(v_obj->>'scope',''), 'area'); v_scid := nullif(v_obj->>'scope_id','')::uuid;
        else continue; end if;
        if v_sc <> 'all' and v_scid is null then raise exception '役職の担当（店／エリア）を選んでください'; end if;
        v_roleset := v_roleset || jsonb_build_array(jsonb_build_object('role',v_role,'scope',v_sc,'scope_id',v_scid));
      end loop;
    end if;

    if v_kind = 'part' then
      if v_primary is null then raise exception '所属の店が決まっていません'; end if;
      v_desired := jsonb_build_array(jsonb_build_object('role','PART','scope','store','scope_id',v_primary));
    elsif v_roleset = '[]'::jsonb then
      if v_primary is null then raise exception '所属の店が決まっていません'; end if;
      v_desired := jsonb_build_array(jsonb_build_object('role','MEM','scope','store','scope_id',v_primary));
    else
      v_desired := v_roleset;
    end if;

    select string_agg(v_role_label->>role, '・' order by role) into v_old_roles
      from role_grants where person_id=p_person and end_on is null and role in ('LEA','AREA','MGR','MAS');

    update role_grants g set end_on = v_eff, updated_at = now()
     where g.person_id = p_person and g.end_on is null and g.role in ('MAS','AREA','LEA','MEM','PART','MGR')
       and not exists (
         select 1 from jsonb_to_recordset(v_desired) as d(role text, scope text, scope_id uuid)
         where d.role = g.role and d.scope = g.scope
           and coalesce(d.scope_id,'00000000-0000-0000-0000-000000000000') = coalesce(g.scope_id,'00000000-0000-0000-0000-000000000000') );
    insert into role_grants (tenant_id, person_id, role, scope, scope_id, start_on)
      select v_tenant, p_person, d.role, d.scope, d.scope_id, v_eff
      from jsonb_to_recordset(v_desired) as d(role text, scope text, scope_id uuid)
      where not exists (
        select 1 from role_grants g where g.person_id = p_person and g.end_on is null
          and g.role = d.role and g.scope = d.scope
          and coalesce(g.scope_id,'00000000-0000-0000-0000-000000000000') = coalesce(d.scope_id,'00000000-0000-0000-0000-000000000000') );

    if v_cur_kind is distinct from v_kind then
      insert into people_admin_log (tenant_id, person_id, field, old_value, new_value, reason, changed_by)
        values (v_tenant, p_person, '区分',
                case v_cur_kind when 'part' then 'アルバイト' when 'employee' then '社員' else null end,
                case v_kind when 'part' then 'アルバイト' else '社員' end, p_reason, v_actor);
      v_changed := v_changed + 1;
    end if;
    select string_agg(v_role_label->>role, '・' order by role) into v_new_roles
      from role_grants where person_id=p_person and end_on is null and role in ('LEA','AREA','MGR','MAS');
    if coalesce(v_old_roles,'') is distinct from coalesce(v_new_roles,'') then
      insert into people_admin_log (tenant_id, person_id, field, old_value, new_value, reason, changed_by)
        values (v_tenant, p_person, '役職', coalesce(v_old_roles,'なし'), coalesce(v_new_roles,'なし'), p_reason, v_actor);
      v_changed := v_changed + 1;
    end if;

    if v_cur_kind is distinct from v_kind then
      update employment_history set end_on = v_eff, updated_at = now()
        where person_id = p_person and end_on is null;
      insert into employment_history (tenant_id, person_id, kind, start_on)
        values (v_tenant, p_person, case when v_kind='part' then 'part_time' else 'employee' end, v_eff);
    end if;
  end if;

  if p_primary_store is not null and p_primary_store is distinct from v_cur_primary then
    update assignments set end_on = v_eff, updated_at = now()
      where person_id = p_person and end_on is null and assignment_type = 'primary';
    insert into assignments (tenant_id, person_id, store_id, assignment_type, start_on)
      values (v_tenant, p_person, p_primary_store, 'primary', v_eff);
    insert into people_admin_log (tenant_id, person_id, field, old_value, new_value, reason, changed_by)
      values (v_tenant, p_person, '主所属',
              (select name from stores where id = v_cur_primary),
              (select name from stores where id = p_primary_store), p_reason, v_actor);
    v_changed := v_changed + 1;
  end if;

  if p_concurrent_stores is not null then
    update assignments set end_on = v_eff, updated_at = now()
      where person_id = p_person and end_on is null and assignment_type = 'concurrent'
        and store_id is not null and not (store_id = any(p_concurrent_stores));
    foreach v_sid in array p_concurrent_stores loop
      if v_sid is distinct from v_primary
         and not exists (select 1 from assignments where person_id = p_person and store_id = v_sid
                           and assignment_type = 'concurrent' and end_on is null) then
        insert into assignments (tenant_id, person_id, store_id, assignment_type, start_on)
          values (v_tenant, p_person, v_sid, 'concurrent', v_eff);
        insert into people_admin_log (tenant_id, person_id, field, old_value, new_value, reason, changed_by)
          values (v_tenant, p_person, '兼務', null, (select name from stores where id = v_sid), p_reason, v_actor);
        v_changed := v_changed + 1;
      end if;
    end loop;
  end if;

  if p_rank is not null and p_rank is distinct from v_cur_rank then
    if not exists (select 1 from ranks where id = p_rank and tenant_id = v_tenant) then
      raise exception 'そのランクは見つかりません'; end if;
    insert into rank_history (tenant_id, person_id, rank_id, achieved_on, basis, changed_by)
      values (v_tenant, p_person, p_rank, v_eff, p_reason, v_actor);
    insert into people_admin_log (tenant_id, person_id, field, old_value, new_value, reason, changed_by)
      values (v_tenant, p_person, 'ランク',
              (select name from ranks where id = v_cur_rank),
              (select name from ranks where id = p_rank), p_reason, v_actor);
    v_changed := v_changed + 1;
  end if;

  if p_is_top_dreamer is not null and p_is_top_dreamer is distinct from coalesce(v_cur_td, false) then
    update people set is_top_dreamer = p_is_top_dreamer, updated_at = now() where id = p_person;
    insert into people_admin_log (tenant_id, person_id, field, old_value, new_value, reason, changed_by)
      values (v_tenant, p_person, 'トップドリーマー',
              case when coalesce(v_cur_td,false) then 'はい' else 'いいえ' end,
              case when p_is_top_dreamer then 'はい' else 'いいえ' end, p_reason, v_actor);
    v_changed := v_changed + 1;
  end if;

  if p_override_level is not null then
    if p_override_level not in ('none','LEA','AREA','MAS') then raise exception '見られる段階が不正です'; end if;
    select case when count(*)=0 then 'なし'
                else max(case level when 'MAS' then '本部と同じ' when 'AREA' then 'SV・マネージャーと同じ' else '店長と同じ' end)
                     || coalesce(' 〜' || max(expires_on::text), '') end
      into v_ovr_old from access_overrides
      where person_id=p_person and starts_on<=current_date and (expires_on is null or expires_on>=current_date);

    delete from access_overrides where person_id = p_person;
    if p_override_level = 'MAS' then
      insert into access_overrides (tenant_id, person_id, level, scope, scope_id, reason, starts_on, expires_on, granted_by)
        values (v_tenant, p_person, 'MAS', 'all', null, p_reason, v_eff, p_override_expires, v_actor);
    elsif p_override_level in ('LEA','AREA') then
      foreach v_sid in array coalesce(p_override_scope_ids, '{}'::uuid[]) loop
        insert into access_overrides (tenant_id, person_id, level, scope, scope_id, reason, starts_on, expires_on, granted_by)
          values (v_tenant, p_person, p_override_level,
                  case when p_override_level='LEA' then 'store' else 'area' end, v_sid,
                  p_reason, v_eff, p_override_expires, v_actor);
      end loop;
    end if;

    v_ovr_new := case p_override_level
                   when 'none' then 'なし' when 'MAS' then '本部と同じ'
                   when 'AREA' then 'SV・マネージャーと同じ' else '店長と同じ' end
                 || coalesce(' 〜' || p_override_expires::text, '');
    if coalesce(v_ovr_old,'なし') is distinct from v_ovr_new then
      insert into people_admin_log (tenant_id, person_id, field, old_value, new_value, reason, changed_by)
        values (v_tenant, p_person, '見られる段階', v_ovr_old, v_ovr_new, p_reason, v_actor);
      v_changed := v_changed + 1;
    end if;
  end if;

  return jsonb_build_object('changed', v_changed);
end $$;
