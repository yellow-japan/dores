-- DO'reS 人材ページ「人を追加」（本部）。
--  これから人が増える入口は基本「採用」。それまでのつなぎ＋採用を通らない人（中途の役員・異動）のために、
--  本部が人材ページから直接 人を追加できるようにする。
--  採番は既存 assign_person_code（Y/YA の次の空き）、立場は追加3の set_person_position、記録は people_admin_log を再利用。
--  個人情報（本名・電話・生年月日）は入れない＝本人が登録リンクから入れる。冪等（関数の作り直しのみ）。

-- 1人追加（本部だけ）。将来の採用の「採用」ボタンもこの関数を呼ぶ想定（名簿に入れる共通の入口）。
create or replace function add_person(
  p_name              text,
  p_employee_code     text    default null,   -- 空なら自動採番
  p_kind              text    default 'employee', -- 'employee' | 'part'
  p_primary_store     uuid    default null,   -- 主所属（必須）
  p_concurrent_stores uuid[]  default null,   -- 兼務（任意）
  p_roles             jsonb   default null,   -- 役職の集合（追加3と同じ形）
  p_rank              uuid    default null,
  p_is_top_dreamer    boolean default null,
  p_joined_on         date    default null,   -- 入社日（空なら今日）
  p_reason            text    default null
) returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_tenant uuid := current_tenant_id();
  v_actor  uuid := current_person_id();
  v_person uuid;
  v_code   text;
  v_code_kind text := case when p_kind = 'part' then 'part_time' else 'employee' end;
  v_joined date := coalesce(p_joined_on, current_date);
  v_input_code text := nullif(trim(coalesce(p_employee_code,'')), '');
begin
  if not is_mas() then raise exception '権限がありません（本部だけが人を追加できます）'; end if;
  if coalesce(trim(p_name),'') = '' then raise exception '名前（ニックネーム）を入れてください'; end if;
  if p_kind not in ('employee','part') then raise exception '区分が不正です'; end if;
  if p_primary_store is null then raise exception '主所属の店を選んでください'; end if;
  if not exists (select 1 from stores where id = p_primary_store and tenant_id = v_tenant) then
    raise exception 'その店は見つかりません'; end if;

  -- 社員番号の手入力があれば重複チェック（people・person_codes 両方）
  if v_input_code is not null then
    if exists (select 1 from people where tenant_id = v_tenant and employee_code = v_input_code)
       or exists (select 1 from person_codes where tenant_id = v_tenant and code = v_input_code and kind in ('employee','part_time')) then
      raise exception 'その社員番号はすでに使われています（%）', v_input_code;
    end if;
  end if;

  -- people を作成（本名などは入れない）。自動採番のときは一時コードで入れてから assign_person_code で上書き。
  insert into people (tenant_id, employee_code, display_name, employment_status, joined_on)
    values (v_tenant, coalesce(v_input_code, 'TMP-' || gen_random_uuid()::text), trim(p_name), 'active', v_joined)
    returning id into v_person;

  -- 社員番号を確定
  if v_input_code is not null then
    v_code := v_input_code;
    insert into person_codes (tenant_id, person_id, code, kind, status, start_on)
      values (v_tenant, v_person, v_code, v_code_kind, 'current', v_joined);
  else
    v_code := assign_person_code(v_tenant, v_person, v_code_kind);  -- Y/YA の次の空き
  end if;

  -- 立場（区分・役職・所属・ランク・トップドリーマー・雇用履歴）＝追加3の関数をそのまま
  perform set_person_position(
    v_person, p_kind, p_roles, p_primary_store, p_concurrent_stores,
    p_rank, p_is_top_dreamer, null, null, null, v_joined, coalesce(p_reason, '新規追加'));

  -- 追加の記録（誰が・いつ・誰を）
  insert into people_admin_log (tenant_id, person_id, field, old_value, new_value, reason, changed_by)
    values (v_tenant, v_person, '追加', null, trim(p_name) || '（' || v_code || '）', p_reason, v_actor);

  return jsonb_build_object('person_id', v_person, 'employee_code', v_code);
end $$;
revoke execute on function add_person(text,text,text,uuid,uuid[],jsonb,uuid,boolean,date,text) from public, anon;
grant  execute on function add_person(text,text,text,uuid,uuid[],jsonb,uuid,boolean,date,text) to authenticated;

-- 類似の人（同じエリア＋同じニックネーム）を返す（追加前の「同じ人では？」警告用）。本部だけ。
create or replace function similar_people(p_name text, p_primary_store uuid)
returns table (id uuid, display_name text, employee_code text, store_name text)
language sql stable security definer set search_path = public, pg_temp as $$
  select p.id, p.display_name, p.employee_code, s.name
  from people p
  join assignments a on a.person_id = p.id and a.assignment_type = 'primary' and a.end_on is null and a.store_id is not null
  join stores s on s.id = a.store_id
  where is_mas()
    and p.tenant_id = current_tenant_id()
    and p.employment_status <> 'resigned'
    and lower(trim(p.display_name)) = lower(trim(p_name))
    and s.area_id is not distinct from (select area_id from stores where id = p_primary_store);
$$;
grant execute on function similar_people(text, uuid) to authenticated;
