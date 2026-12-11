-- DO'reS 人材ページ 追加3（続き）：
--  1) 新役職「マネージャー」(MGR)＝スーパーバイザー(AREA)と全く同じ扱い（見る＋予算編集）。担当はエリアでも店でも、いくつでも。
--  2) 役職を複数持てる（例：本部＋SV）。見える範囲は OR＝自動で一番上に合う。判定用に person_top_role()。
--  3) 人ごとの「見られる段階」(access_overrides)：役職と別に本部が一時的に見える範囲を広げる。期限つき＝過ぎたら自動で戻る。
--     個人情報(get_person_private=is_mas必須)・応募者(is_recruiter)の線は広げない。
--  冪等・前方追加のみ。既存のデータ・判定は壊さない。

-- =============================================================
-- 1) role に 'MGR' を追加
-- =============================================================
do $$ declare c text; begin
  select conname into c from pg_constraint
   where conrelid = 'role_grants'::regclass and contype = 'c' and pg_get_constraintdef(oid) like '%MAS%';
  if c is not null then execute 'alter table role_grants drop constraint ' || quote_ident(c); end if;
end $$;
alter table role_grants add constraint role_grants_role_check
  check (role in ('MAS','AREA','LEA','MEM','PART','FC','MGR'));

-- =============================================================
-- 2) 見られる段階（人ごとの一時的な昇格）。本部だけが設定。期限つき。
-- =============================================================
create table if not exists access_overrides (
  id         uuid primary key default gen_random_uuid(),
  tenant_id  uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  person_id  uuid not null references people(id)  on delete restrict,
  level      text not null check (level in ('LEA','AREA','MAS')),   -- 店長と同じ / SV・マネージャーと同じ / 本部と同じ
  scope      text not null check (scope in ('all','area','store')),
  scope_id   uuid,                                                   -- store(level=LEA) / area(level=AREA) / null(level=MAS)
  reason     text,
  starts_on  date not null default current_date,
  expires_on date,                                                   -- null=無期限。過ぎたら無効（関数が日付で判定＝自動で戻る）
  granted_by uuid references people(id) on delete set null,
  created_at timestamptz not null default now(),
  check ((scope = 'all' and scope_id is null) or (scope <> 'all' and scope_id is not null))
);
comment on table access_overrides is '人ごとの「見られる段階」。役職と別に本部が一時的に見える範囲を広げる。期限切れは自動で無効。個人情報・応募者は対象外。';
create index if not exists idx_aovr on access_overrides (tenant_id, person_id);

alter table access_overrides enable row level security;
drop policy if exists aovr_sel on access_overrides;
create policy aovr_sel on access_overrides for select to authenticated
  using (tenant_id = current_tenant_id() and (is_mas() or person_id = current_person_id()));
-- 書き込みは set_person_position / set_access_override（SECURITY DEFINER）だけ。

-- いま有効な override があるか（期限内）
create or replace function has_active_override()
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select exists (
    select 1 from access_overrides o
    where o.person_id = current_person_id()
      and o.starts_on <= current_date
      and (o.expires_on is null or o.expires_on >= current_date) );
$$;
grant execute on function has_active_override() to authenticated;

-- 人材を見る側か（本部・店長・SV・マネージャー、または有効な見られる段階を持つ）
create or replace function is_people_manager()
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select exists (
    select 1 from role_grants g
    where g.person_id = current_person_id() and g.role in ('MAS','AREA','LEA','MGR')
      and g.start_on <= current_date and g.end_on is null
  ) or has_active_override();
$$;
grant execute on function is_people_manager() to authenticated;

-- その人の一番上の役職（本部>SV=マネージャー>店長>社員>アルバイト）。表示・判定用。
create or replace function person_top_role(p_person uuid)
returns text language sql stable security definer set search_path = public, pg_temp as $$
  select role from role_grants
   where person_id = p_person and end_on is null and role in ('MAS','AREA','MGR','LEA','MEM','PART')
   order by case role when 'MAS' then 5 when 'AREA' then 4 when 'MGR' then 4 when 'LEA' then 3 when 'MEM' then 2 else 1 end desc
   limit 1;
$$;
grant execute on function person_top_role(uuid) to authenticated;

-- =============================================================
-- 3) 見える範囲の判定を MGR＋見られる段階に対応（AREA と同じ扱いで追加）
-- =============================================================
-- 店を見てよいか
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
    or exists ( -- MGR（マネージャー）: 店舗付与 → その店
      select 1 from role_grants g
      where g.person_id = current_person_id() and g.role = 'MGR' and g.scope = 'store'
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

-- 売上を見てよいか（§6）＋ MGR・見られる段階
create or replace function can_see_sales(p_store_id uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select
    is_mas()
    or exists ( -- 社員(MEM)・店長(LEA)・SV(AREA)・マネージャー(MGR)＝全店
      select 1 from role_grants g
      where g.person_id = current_person_id() and g.role in ('MEM','LEA','AREA','MGR')
        and g.start_on <= current_date and g.end_on is null )
    or exists ( -- FC（FCオーナー）＝自社のFC店
      select 1 from role_grants g join stores s on s.id = p_store_id
      where g.person_id = current_person_id() and g.role = 'FC' and g.scope = 'company'
        and g.scope_id = s.company_id and s.operation_type = 'fc'
        and g.start_on <= current_date and g.end_on is null )
    or ( -- トップドリーマー＝自店だけ
      is_top_dreamer_person() and exists (
        select 1 from assignments a
        where a.person_id = current_person_id() and a.store_id = p_store_id
          and a.start_on <= current_date and a.end_on is null ) )
    or exists ( -- 見られる段階（期限内）
      select 1 from access_overrides o join stores s on s.id = p_store_id
      where o.person_id = current_person_id() and o.starts_on <= current_date
        and (o.expires_on is null or o.expires_on >= current_date)
        and ( o.level = 'MAS'
           or (o.level = 'AREA' and o.scope = 'area'  and o.scope_id = s.area_id)
           or (o.level = 'LEA'  and o.scope = 'store' and o.scope_id = p_store_id) ) );
$$;

-- 人を見てよいか：本部 / 本人 / （人材を見る側 かつ その人の所属店を見られる）
create or replace function can_see_person(p_person_id uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select
    is_mas()
    or p_person_id = current_person_id()
    or ( is_people_manager() and exists (
         select 1 from assignments a
         where a.person_id = p_person_id and a.store_id is not null
           and a.start_on <= current_date and a.end_on is null
           and can_see_store(a.store_id) ) );
$$;

-- 予算を入力してよいか：本部 / （本部スイッチON かつ 担当エリアの SV・マネージャー）
create or replace function can_edit_budget(p_store_id uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select
    is_mas()
    or ( coalesce((select allow_sv_budget from store_page_config where tenant_id = current_tenant_id()), false)
         and exists (
           select 1 from role_grants g join stores s on s.id = p_store_id
           where g.person_id = current_person_id() and g.role in ('AREA','MGR') and g.scope = 'area'
             and g.scope_id = s.area_id and g.start_on <= current_date and g.end_on is null ) );
$$;

-- =============================================================
-- 4) 立場の設定（本部だけ）。役職を複数（jsonb）＋ 見られる段階。null=変えない。
--    p_roles 例： '[{"role":"LEA"},{"role":"AREA","scope_id":"<area>"},{"role":"MGR","scope":"store","scope_id":"<store>"}]'
--      role=MAS→全社 / LEA→store(未指定は主所属) / AREA→area / MGR→area|store（scopeで指定・既定area）
-- =============================================================
drop function if exists set_person_position(uuid,text,text,uuid,uuid,uuid[],uuid,boolean,date,text);

create or replace function set_person_position(
  p_person            uuid,
  p_kind              text    default null,   -- 'employee' | 'part'
  p_roles             jsonb   default null,   -- 役職の集合（null=変えない / '[]'=役職なし）
  p_primary_store     uuid    default null,
  p_concurrent_stores uuid[]  default null,
  p_rank              uuid    default null,
  p_is_top_dreamer    boolean default null,
  p_override_level    text    default null,   -- null=変えない / 'none'=解除 / 'LEA'|'AREA'|'MAS'
  p_override_scope_ids uuid[] default null,   -- LEA=店の集合 / AREA=エリアの集合 / MAS=不要
  p_override_expires  date    default null,   -- いつまで（null=無期限）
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

  -- 今の区分・主所属・ランク・トップドリーマー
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

  -- 立場（区分＋役職）を直すのは kind か roles のどちらかが来たとき
  if p_kind is not null or p_roles is not null then
    -- いまの役職（jsonb）
    select coalesce(jsonb_agg(jsonb_build_object('role',role,'scope',scope,'scope_id',scope_id)),'[]'::jsonb)
      into v_current_roles from role_grants
      where person_id=p_person and end_on is null and role in ('LEA','AREA','MGR','MAS');

    -- 役職の集合を正規化（アルバイトは役職なし）
    if v_kind <> 'part' then
      for v_obj in select value from jsonb_array_elements(coalesce(p_roles, v_current_roles)) loop
        v_role := v_obj->>'role';
        if v_role = 'MAS' then v_sc := 'all'; v_scid := null;
        elsif v_role = 'LEA' then v_sc := 'store'; v_scid := coalesce(nullif(v_obj->>'scope_id','')::uuid, v_primary);
        elsif v_role = 'AREA' then v_sc := 'area'; v_scid := nullif(v_obj->>'scope_id','')::uuid;
        elsif v_role = 'MGR' then v_sc := coalesce(nullif(v_obj->>'scope',''), 'area'); v_scid := nullif(v_obj->>'scope_id','')::uuid;
        else continue; end if;
        if v_sc <> 'all' and v_scid is null then raise exception '役職の担当（店／エリア）を選んでください'; end if;
        v_roleset := v_roleset || jsonb_build_array(jsonb_build_object('role',v_role,'scope',v_sc,'scope_id',v_scid));
      end loop;
    end if;

    -- 望む付与の集合（区分＋役職＝role_grants）
    if v_kind = 'part' then
      if v_primary is null then raise exception '所属の店が決まっていません'; end if;
      v_desired := jsonb_build_array(jsonb_build_object('role','PART','scope','store','scope_id',v_primary));
    elsif v_roleset = '[]'::jsonb then
      if v_primary is null then raise exception '所属の店が決まっていません'; end if;
      v_desired := jsonb_build_array(jsonb_build_object('role','MEM','scope','store','scope_id',v_primary));
    else
      v_desired := v_roleset;
    end if;

    -- 記録用に 変更前の役職ラベル
    select string_agg(v_role_label->>role, '・' order by role) into v_old_roles
      from role_grants where person_id=p_person and end_on is null and role in ('LEA','AREA','MGR','MAS');

    -- いまの付与のうち、望む集合に無いものを終わらせる
    update role_grants g set end_on = v_eff, updated_at = now()
     where g.person_id = p_person and g.end_on is null and g.role in ('MAS','AREA','LEA','MEM','PART','MGR')
       and not exists (
         select 1 from jsonb_to_recordset(v_desired) as d(role text, scope text, scope_id uuid)
         where d.role = g.role and d.scope = g.scope
           and coalesce(d.scope_id,'00000000-0000-0000-0000-000000000000') = coalesce(g.scope_id,'00000000-0000-0000-0000-000000000000') );
    -- 望む集合のうち、まだ無いものを足す
    insert into role_grants (tenant_id, person_id, role, scope, scope_id, start_on)
      select v_tenant, p_person, d.role, d.scope, d.scope_id, v_eff
      from jsonb_to_recordset(v_desired) as d(role text, scope text, scope_id uuid)
      where not exists (
        select 1 from role_grants g where g.person_id = p_person and g.end_on is null
          and g.role = d.role and g.scope = d.scope
          and coalesce(g.scope_id,'00000000-0000-0000-0000-000000000000') = coalesce(d.scope_id,'00000000-0000-0000-0000-000000000000') );

    -- 記録（区分）
    if v_cur_kind is distinct from v_kind then
      insert into people_admin_log (tenant_id, person_id, field, old_value, new_value, reason, changed_by)
        values (v_tenant, p_person, '区分',
                case v_cur_kind when 'part' then 'アルバイト' when 'employee' then '社員' else null end,
                case v_kind when 'part' then 'アルバイト' else '社員' end, p_reason, v_actor);
      v_changed := v_changed + 1;
    end if;
    -- 記録（役職・複数）
    select string_agg(v_role_label->>role, '・' order by role) into v_new_roles
      from role_grants where person_id=p_person and end_on is null and role in ('LEA','AREA','MGR','MAS');
    if coalesce(v_old_roles,'') is distinct from coalesce(v_new_roles,'') then
      insert into people_admin_log (tenant_id, person_id, field, old_value, new_value, reason, changed_by)
        values (v_tenant, p_person, '役職', coalesce(v_old_roles,'なし'), coalesce(v_new_roles,'なし'), p_reason, v_actor);
      v_changed := v_changed + 1;
    end if;

    -- 雇用区分の履歴
    if v_cur_kind is distinct from v_kind then
      update employment_history set end_on = v_eff, updated_at = now()
        where person_id = p_person and end_on is null;
      insert into employment_history (tenant_id, person_id, kind, start_on)
        values (v_tenant, p_person, case when v_kind='part' then 'part_time' else 'employee' end, v_eff);
    end if;
  end if;

  -- 主所属（異動は履歴を残す）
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

  -- 兼務（集合で指定。null=変えない / '{}'=全部やめる）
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

  -- ランク（変わったとき履歴に1行）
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

  -- トップドリーマーの印
  if p_is_top_dreamer is not null and p_is_top_dreamer is distinct from coalesce(v_cur_td, false) then
    update people set is_top_dreamer = p_is_top_dreamer, updated_at = now() where id = p_person;
    insert into people_admin_log (tenant_id, person_id, field, old_value, new_value, reason, changed_by)
      values (v_tenant, p_person, 'トップドリーマー',
              case when coalesce(v_cur_td,false) then 'はい' else 'いいえ' end,
              case when p_is_top_dreamer then 'はい' else 'いいえ' end, p_reason, v_actor);
    v_changed := v_changed + 1;
  end if;

  -- 見られる段階（人ごと・期限つき）
  if p_override_level is not null then
    if p_override_level not in ('none','LEA','AREA','MAS') then raise exception '見られる段階が不正です'; end if;
    -- 変更前のまとめ
    select case when count(*)=0 then 'なし'
                else max(case level when 'MAS' then '本部と同じ' when 'AREA' then 'SV・マネージャーと同じ' else '店長と同じ' end)
                     || coalesce(' 〜' || max(expires_on::text), '') end
      into v_ovr_old from access_overrides
      where person_id=p_person and starts_on<=current_date and (expires_on is null or expires_on>=current_date);

    delete from access_overrides where person_id = p_person;  -- いまの段階を消して入れ替え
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
revoke execute on function set_person_position(uuid,text,jsonb,uuid,uuid[],uuid,boolean,text,uuid[],date,date,text) from public, anon;
grant  execute on function set_person_position(uuid,text,jsonb,uuid,uuid[],uuid,boolean,text,uuid[],date,date,text) to authenticated;

-- まとめて設定（複数人に同じ値）
drop function if exists set_people_positions_bulk(uuid[],text,text,uuid,uuid,uuid[],uuid,boolean,date,text);

create or replace function set_people_positions_bulk(
  p_people            uuid[],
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
declare v_pid uuid; v_people int := 0; v_changed int := 0; v_res jsonb;
begin
  if not is_mas() then raise exception '権限がありません（本部だけが立場を変えられます）'; end if;
  foreach v_pid in array p_people loop
    v_res := set_person_position(v_pid, p_kind, p_roles, p_primary_store, p_concurrent_stores,
                                 p_rank, p_is_top_dreamer, p_override_level, p_override_scope_ids,
                                 p_override_expires, p_effective_on, p_reason);
    v_people := v_people + 1;
    v_changed := v_changed + coalesce((v_res->>'changed')::int, 0);
  end loop;
  return jsonb_build_object('people', v_people, 'changed', v_changed);
end $$;
revoke execute on function set_people_positions_bulk(uuid[],text,jsonb,uuid,uuid[],uuid,boolean,text,uuid[],date,date,text) from public, anon;
grant  execute on function set_people_positions_bulk(uuid[],text,jsonb,uuid,uuid[],uuid,boolean,text,uuid[],date,date,text) to authenticated;

-- =============================================================
-- 5) ランク「マネージャー」→「マスター」（役職マネージャーと区別）。順番・基準は変えない。
-- =============================================================
update ranks set name = 'マスター', updated_at = now() where name = 'マネージャー';
