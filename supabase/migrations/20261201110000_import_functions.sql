-- =============================================================
-- DO'reS STEP3 — 取り込み用の関数（名簿だけ・アカウントは作らない・冪等）
-- 指示書: ~/Downloads/DOreS_指示書_本物のデータを移す.md / _追加.md の STEP3
--
-- 方針:
--  - 取り込みは service_role（取り込みの道具）だけが呼ぶ。authenticated/anon からは呼べない。
--  - 冪等: 店舗は dinii の外部ID、人は「旧番号(id)＋由来(社員/アルバイト)」で重複を防ぐ。
--  - 番号(Y/YA)は assign_person_code で採番（呼ぶ順＝旧番号順は呼び出し側で並べる）。
--  - 氏名は display_name と legal_name の両方に（本名の別列が無いため・代表決定2026-12-01）。
--  - 入社日は取り込まない（データがほぼ空・後日収集）。メールも取り込まない（登録で本人入力）。
--  - アカウント(auth)は作らない。people.auth_user_id は null のまま（登録リンクで本人が連結）。
-- =============================================================

-- dinii 外部IDで冪等にできるよう一意化（会社内）
create unique index if not exists store_external_ids_tenant_provider_ext_uniq
  on store_external_ids (tenant_id, provider, external_id);

-- 会社・ブランド・エリアを名前で用意（会社内で冪等）
create or replace function import_ensure_company(p_tenant uuid, p_name text, p_type text)
returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare v uuid; begin
  select id into v from companies where tenant_id=p_tenant and name=p_name limit 1;
  if v is not null then return v; end if;
  insert into companies (tenant_id, name, company_type) values (p_tenant, p_name, p_type) returning id into v;
  return v;
end; $$;

create or replace function import_ensure_brand(p_tenant uuid, p_name text)
returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare v uuid; begin
  select id into v from brands where tenant_id=p_tenant and name=p_name limit 1;
  if v is not null then return v; end if;
  insert into brands (tenant_id, name) values (p_tenant, p_name) returning id into v;
  return v;
end; $$;

create or replace function import_ensure_area(p_tenant uuid, p_name text)
returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare v uuid; begin
  if p_name is null or length(trim(p_name))=0 then return null; end if;
  select id into v from areas where tenant_id=p_tenant and name=p_name limit 1;
  if v is not null then return v; end if;
  insert into areas (tenant_id, name) values (p_tenant, p_name) returning id into v;
  return v;
end; $$;

-- 店舗を取り込む（dinii外部IDで冪等）。戻り値: store_id
create or replace function import_store(
  p_tenant uuid, p_dinii text, p_name text, p_area text,
  p_operation text default 'direct', p_company_name text default '自社', p_company_type text default 'own',
  p_brand_name text default 'yellow'
) returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare v_store uuid; v_comp uuid; v_brand uuid; v_area uuid; v_seq int; v_code text; begin
  -- 既存（dinii一致）なら名前・エリアを更新して返す
  select s.id into v_store from store_external_ids x join stores s on s.id=x.store_id
   where x.tenant_id=p_tenant and x.provider='dinii' and x.external_id=p_dinii limit 1;
  v_comp  := import_ensure_company(p_tenant, p_company_name, p_company_type);
  v_brand := import_ensure_brand(p_tenant, p_brand_name);
  v_area  := import_ensure_area(p_tenant, p_area);
  if v_store is not null then
    update stores set name=p_name, area_id=v_area, operation_type=p_operation, company_id=v_comp, brand_id=v_brand
     where id=v_store;
    return v_store;
  end if;
  -- 新規: 空いている店舗コード S001.. を採番
  select count(*)+1 into v_seq from stores where tenant_id=p_tenant;
  loop
    v_code := 'S' || lpad(v_seq::text, 3, '0');
    exit when not exists (select 1 from stores where tenant_id=p_tenant and store_code=v_code);
    v_seq := v_seq + 1;
  end loop;
  insert into stores (tenant_id, store_code, name, brand_id, area_id, company_id, operation_type, status)
  values (p_tenant, v_code, p_name, v_brand, v_area, v_comp, p_operation, 'open') returning id into v_store;
  insert into store_external_ids (tenant_id, store_id, provider, external_id) values (p_tenant, v_store, 'dinii', p_dinii);
  return v_store;
end; $$;

-- 人を取り込む（旧番号(id)＋由来(kind)で冪等）。アカウントは作らない。戻り値: person_id
--   p_kind: 'employee'（社員）/ 'part_time'（アルバイト）
--   p_status: 'active' / 'leave' / 'resigned'
create or replace function import_person(
  p_tenant uuid, p_legacy text, p_kind text, p_name text,
  p_status text default 'active', p_left_on date default null, p_store_dinii text default null
) returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare v_person uuid; v_store uuid; begin
  if p_kind not in ('employee','part_time') then raise exception 'import_person: kind'; end if;
  -- 冪等: 旧番号＋由来が既にあれば、その人を返す（二重に作らない）
  select person_id into v_person from person_codes
   where tenant_id=p_tenant and kind='legacy' and code=p_legacy and note=p_kind limit 1;
  if v_person is not null then
    update people set display_name=p_name, employment_status=p_status, left_on=p_left_on where id=v_person;
    return v_person;
  end if;

  insert into people (tenant_id, employee_code, display_name, employment_status, left_on)
  values (p_tenant, 'TMP-'||p_kind||'-'||p_legacy, p_name, p_status, p_left_on) returning id into v_person;

  perform assign_person_code(p_tenant, v_person, p_kind);          -- Y/YA を採番
  insert into person_codes (tenant_id, person_id, code, kind, status, start_on, note)  -- 旧番号(由来つき)
    values (p_tenant, v_person, p_legacy, 'legacy', 'past', current_date, p_kind);

  insert into people_private (person_id, tenant_id, legal_name)     -- 本名＝氏名（決定）
    values (v_person, p_tenant, p_name) on conflict (person_id) do update set legal_name=excluded.legal_name;

  insert into employment_history (person_id, tenant_id, kind, start_on) values (v_person, p_tenant, p_kind, current_date);

  if p_store_dinii is not null then
    select s.id into v_store from store_external_ids x join stores s on s.id=x.store_id
     where x.tenant_id=p_tenant and x.provider='dinii' and x.external_id=p_store_dinii limit 1;
    if v_store is not null then
      insert into assignments (tenant_id, person_id, store_id, assignment_type, start_on)
      values (p_tenant, v_person, v_store, 'primary', current_date);
    end if;
  end if;
  return v_person;
end; $$;

-- 役割を付与（店長=LEA/自店、SV=AREA/その店のエリア）。旧番号で人を特定。冪等。
create or replace function import_role(p_tenant uuid, p_person_legacy text, p_role text, p_store_dinii text)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare v_person uuid; v_store uuid; v_area uuid; begin
  if p_role not in ('LEA','AREA') then raise exception 'import_role: role'; end if;
  select person_id into v_person from person_codes
   where tenant_id=p_tenant and kind='legacy' and code=p_person_legacy and note='employee' limit 1;
  select s.id, s.area_id into v_store, v_area from store_external_ids x join stores s on s.id=x.store_id
   where x.tenant_id=p_tenant and x.provider='dinii' and x.external_id=p_store_dinii limit 1;
  if v_person is null or v_store is null then return; end if;

  if p_role='LEA' then
    if not exists (select 1 from role_grants where person_id=v_person and role='LEA' and scope='store' and scope_id=v_store and end_on is null) then
      insert into role_grants (tenant_id, person_id, role, scope, scope_id, start_on) values (p_tenant, v_person, 'LEA','store', v_store, current_date);
    end if;
  else
    if v_area is null then return; end if;
    if not exists (select 1 from role_grants where person_id=v_person and role='AREA' and scope='area' and scope_id=v_area and end_on is null) then
      insert into role_grants (tenant_id, person_id, role, scope, scope_id, start_on) values (p_tenant, v_person, 'AREA','area', v_area, current_date);
    end if;
  end if;
end; $$;

-- 取り込み関数は service_role（取り込みの道具）だけ
do $$
declare fn text;
begin
  foreach fn in array array[
    'import_ensure_company(uuid,text,text)','import_ensure_brand(uuid,text)','import_ensure_area(uuid,text)',
    'import_store(uuid,text,text,text,text,text,text,text)','import_person(uuid,text,text,text,text,date,text)',
    'import_role(uuid,text,text,text)'
  ] loop
    execute format('revoke execute on function %s from public', fn);
    execute format('revoke execute on function %s from anon', fn);
    execute format('revoke execute on function %s from authenticated', fn);
    execute format('grant execute on function %s to service_role', fn);
  end loop;
end $$;
