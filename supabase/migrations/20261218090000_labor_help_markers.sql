-- DO'reS 人時売上シミュ ②店舗勤務だけ＋③ヘルプの行き来（らくしふの印から自動連動）。代表 2026-12-17。
--  ②：らくしふのセルの [印]（例 [イエ本部] [Ye渋谷]）で、よその勤務の時間をこの店の計算から外す。
--     「外す言葉」（本部/MTG/研修/面接など）は店の設定（本部）に持つ。
--  ③：会社の「印→店」対応表（本部）。印＝他店なら、その時間をこの店から外して、行き先の店のその日に「ヘルプ受入」で自動追加。
--     費用：アルバイト→受けた店の時給。社員→時間だけ受けた店に入り費用は元の店（受けた店は0）。
--  区分＝DOS共通、値＝会社/店ごと(YOS)。設定変更は本部だけ(is_mas)。

-- 1) 店の設定に「外す言葉」を足す（本部が決める。印にこの語が入っていたら、どこへも回さず外すだけ）
alter table labor_store_setting add column if not exists rk_exclude_words text[] not null default array['本部','MTG','研修','面接'];
comment on column labor_store_setting.rk_exclude_words is 'らくしふの印にこの語が入っていたら、ヘルプに回さず計算から外す（本部・MTG等）。本部が設定。';

create or replace function set_labor_exclude_words(p_store uuid, p_words text[])
returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not is_mas() then raise exception '外す言葉を変えられるのは本部だけです'; end if;
  insert into labor_store_setting (tenant_id, store_id, rk_exclude_words, updated_by)
    values (current_tenant_id(), p_store, coalesce(p_words, '{}'), current_person_id())
  on conflict (store_id) do update set rk_exclude_words = coalesce(p_words, '{}'), updated_by = current_person_id(), updated_at = now();
end $$;
revoke execute on function set_labor_exclude_words(uuid, text[]) from public, anon;
grant execute on function set_labor_exclude_words(uuid, text[]) to authenticated;

-- 2) 会社の「らくしふの印 → 店」対応表（本部が決める）。store_id=null は「店ではない」（本部・研修など＝外すだけ）。
create table if not exists labor_rk_marker (
  tenant_id  uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  marker_key text not null,                           -- 印の比較用キー（全角正規化＋空白除去）
  marker     text not null,                           -- 表示用の元の印
  store_id   uuid references stores(id) on delete cascade,  -- 行き先の店（null=店ではない＝外すだけ）
  created_by uuid references people(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_by uuid references people(id) on delete set null,
  updated_at timestamptz not null default now(),
  primary key (tenant_id, marker_key)
);
alter table labor_rk_marker enable row level security;
drop policy if exists lrm_sel on labor_rk_marker;
-- 数字が見られる人（店長・SV・本部）は会社の対応表を読める（他店へ回す判定に使うため）
create policy lrm_sel on labor_rk_marker for select to authenticated using (tenant_id = current_tenant_id());

create or replace function set_labor_rk_marker(p_key text, p_marker text, p_store uuid)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not is_mas() then raise exception '印の対応を変えられるのは本部だけです'; end if;
  if coalesce(btrim(p_key),'') = '' then raise exception '印が空です'; end if;
  if p_store is not null and not exists (select 1 from stores where id = p_store and tenant_id = current_tenant_id()) then
    raise exception 'その店は見つかりません'; end if;
  insert into labor_rk_marker (tenant_id, marker_key, marker, store_id, created_by, updated_by)
    values (current_tenant_id(), p_key, coalesce(nullif(btrim(p_marker),''), p_key), p_store, current_person_id(), current_person_id())
  on conflict (tenant_id, marker_key) do update set marker = excluded.marker, store_id = excluded.store_id, updated_by = current_person_id(), updated_at = now();
end $$;
revoke execute on function set_labor_rk_marker(text, text, uuid) from public, anon;
grant execute on function set_labor_rk_marker(text, text, uuid) to authenticated;

create or replace function delete_labor_rk_marker(p_key text)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not is_mas() then raise exception '印の対応を変えられるのは本部だけです'; end if;
  delete from labor_rk_marker where tenant_id = current_tenant_id() and marker_key = p_key;
end $$;
revoke execute on function delete_labor_rk_marker(text) from public, anon;
grant execute on function delete_labor_rk_marker(text) to authenticated;

-- 3) ヘルプを相手の店へ反映する（元の店 p_from が自分のシフトを保存するたびに呼ぶ）。
--    p_help = [{to_store, person_id?, name, kind('part'|'staff'|'timee'), start, end}]
--    相手店のその日の labor_plan に source='help:元店' の行を作り直す（前の分は消す→二重にならない）。
--    kind: 社員(staff)→helpstaff（時間だけ・費用0）、それ以外→helpin（受けた店の時給）。
create or replace function labor_sync_help(p_from uuid, p_date date, p_help jsonb)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_tag text := 'help:' || p_from::text;
  v_ten uuid := current_tenant_id();
  ts uuid; v_keep jsonb; v_add jsonb; v_lines jsonb; v_calc jsonb; v_exists boolean;
begin
  if not can_manage_store_staff(p_from) then raise exception 'ヘルプを反映できるのは店長以上・SV・本部だけです'; end if;
  -- 影響する相手店＝今回の行き先 ∪ 前回この店から入っていた店
  for ts in
    select distinct x from (
      select (h->>'to_store')::uuid x from jsonb_array_elements(coalesce(p_help,'[]'::jsonb)) h where h->>'to_store' is not null
      union
      select lp.store_id from labor_plan lp where lp.business_date = p_date and lp.tenant_id = v_ten
        and exists (select 1 from jsonb_array_elements(lp.lines) l where l->>'source' = v_tag)
    ) q where x is not null and x <> p_from
  loop
    -- 相手店の既存行から「この元店からのヘルプ」を除く
    select coalesce(jsonb_agg(l), '[]'::jsonb) into v_keep
      from labor_plan lp, jsonb_array_elements(lp.lines) l
      where lp.store_id = ts and lp.business_date = p_date and lp.tenant_id = v_ten and coalesce(l->>'source','') <> v_tag;
    v_keep := coalesce(v_keep, '[]'::jsonb);
    -- 今回のヘルプ行（この店 ts 向け）
    select coalesce(jsonb_agg(jsonb_build_object(
             'gid', coalesce(h->>'person_id', 'help:'||p_from::text||':'||(h->>'name')),
             'person_id', h->>'person_id',
             'name', coalesce(h->>'name',''),
             'kind', case when h->>'kind' = 'staff' then 'helpstaff' else 'helpin' end,
             'start', (h->>'start')::int, 'end', (h->>'end')::int,
             'from_store', p_from::text, 'source', v_tag
           )), '[]'::jsonb) into v_add
      from jsonb_array_elements(coalesce(p_help,'[]'::jsonb)) h
      where (h->>'to_store')::uuid = ts;
    v_lines := v_keep || coalesce(v_add, '[]'::jsonb);
    v_calc := labor_compute(ts, p_date, v_lines);

    select exists(select 1 from labor_plan where store_id = ts and business_date = p_date) into v_exists;
    if v_exists then
      update labor_plan set lines = v_lines,
        total_hours = (v_calc->>'total_hours')::numeric, labor_cost = (v_calc->>'labor_cost')::numeric,
        part_cost = (v_calc->>'part_cost')::numeric, staff_cost = (v_calc->>'staff_cost')::numeric,
        warnings = v_calc->'warnings', updated_at = now()
      where store_id = ts and business_date = p_date;
    else
      insert into labor_plan (tenant_id, store_id, business_date, input_method, lines, help_out, sales_mode, manual_sales,
        total_hours, labor_cost, part_cost, staff_cost, warnings, created_by)
      values (v_ten, ts, p_date, 'manual', v_lines, '[]'::jsonb, 'target', null,
        (v_calc->>'total_hours')::numeric, (v_calc->>'labor_cost')::numeric, (v_calc->>'part_cost')::numeric, (v_calc->>'staff_cost')::numeric,
        v_calc->'warnings', current_person_id());
    end if;

    insert into store_labor_daily (tenant_id, store_id, business_date, labor_hours, labor_cost, timee_cost)
      values (v_ten, ts, p_date, (v_calc->>'total_hours')::numeric, (v_calc->>'labor_cost')::numeric, (v_calc->>'timee_cost')::numeric)
    on conflict (store_id, business_date) do update set labor_hours=excluded.labor_hours, labor_cost=excluded.labor_cost, timee_cost=excluded.timee_cost, updated_at=now();
  end loop;
end $$;
revoke execute on function labor_sync_help(uuid, date, jsonb) from public, anon;
grant execute on function labor_sync_help(uuid, date, jsonb) to authenticated;

-- 4) save_labor_plan：保存のたびに help_out を相手店へ反映する。自分の lines は「この店の勤務だけ」（外した分は入れない）。
create or replace function save_labor_plan(
  p_store uuid, p_date date, p_lines jsonb, p_input_method text, p_help_out jsonb,
  p_sales_mode text, p_manual_sales numeric
) returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare v_calc jsonb;
begin
  if not can_manage_store_staff(p_store) then raise exception 'シフトを直せるのは店長以上・SV・本部だけです'; end if;
  v_calc := labor_compute(p_store, p_date, coalesce(p_lines,'[]'::jsonb));

  insert into labor_plan (tenant_id, store_id, business_date, input_method, lines, help_out, sales_mode, manual_sales,
    total_hours, labor_cost, part_cost, staff_cost, warnings, created_by)
    values (current_tenant_id(), p_store, p_date,
      coalesce(p_input_method,'manual'), coalesce(p_lines,'[]'::jsonb), coalesce(p_help_out,'[]'::jsonb),
      coalesce(p_sales_mode,'target'), p_manual_sales,
      (v_calc->>'total_hours')::numeric, (v_calc->>'labor_cost')::numeric, (v_calc->>'part_cost')::numeric, (v_calc->>'staff_cost')::numeric,
      v_calc->'warnings', current_person_id())
  on conflict (store_id, business_date) do update set
    input_method=excluded.input_method, lines=excluded.lines, help_out=excluded.help_out,
    sales_mode=excluded.sales_mode, manual_sales=excluded.manual_sales,
    total_hours=excluded.total_hours, labor_cost=excluded.labor_cost, part_cost=excluded.part_cost, staff_cost=excluded.staff_cost,
    warnings=excluded.warnings, updated_at=now();

  insert into store_labor_daily (tenant_id, store_id, business_date, labor_hours, labor_cost, timee_cost)
    values (current_tenant_id(), p_store, p_date, (v_calc->>'total_hours')::numeric, (v_calc->>'labor_cost')::numeric, (v_calc->>'timee_cost')::numeric)
  on conflict (store_id, business_date) do update set labor_hours=excluded.labor_hours, labor_cost=excluded.labor_cost, timee_cost=excluded.timee_cost, updated_at=now();

  -- ③ ヘルプを相手店へ自動反映（外した他店ぶん）
  perform labor_sync_help(p_store, p_date, coalesce(p_help_out,'[]'::jsonb));

  return v_calc;
end $$;
revoke execute on function save_labor_plan(uuid,date,jsonb,text,jsonb,text,numeric) from public, anon;
grant execute on function save_labor_plan(uuid,date,jsonb,text,jsonb,text,numeric) to authenticated;
