-- DO'reS 人材ページ 追加3：本部が「立場」（区分・役職・ランク・所属）を画面から設定できるようにする。
--  いまの「見られる範囲」は role_grants（区分/役職）・assignments（所属）・rank_history（ランク）で決まる。
--  この3つを本部(MAS)だけが直せる書き込みRPCを足す（SECURITY DEFINER）。変更は people_admin_log に残す。
--  区分＝role_grants の 1本：アルバイト=PART / 社員(役職なし)=MEM / 店長=LEA / スーパーバイザー=AREA / 本部=MAS。
--  役職の画面表示だけ日本語（店長/スーパーバイザー/本部）。中のデータ(LEA/AREA/MAS)は変えない＝既存判定を壊さない。
--  トップドリーマーは「ランクと別の手動の印」(people.is_top_dreamer)。冪等。

-- 1) ランクに「区分」列（社員用/アルバイト用、空=共通）。区分に合うランクだけ選択肢に出すため。
alter table ranks add column if not exists kind text;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'ranks_kind_chk') then
    alter table ranks add constraint ranks_kind_chk check (kind is null or kind in ('part','employee'));
  end if;
end $$;
comment on column ranks.kind is '社員用(employee)/アルバイト用(part)/共通(null)。立場カードで区分に合うものだけ出す。';

-- 2) トップドリーマーの手動の印（人ごと）。ランクとは切り離す。
alter table people add column if not exists is_top_dreamer boolean not null default false;
comment on column people.is_top_dreamer is '手動の印：アルバイトで自店の売上を見せたい人（トップドリーマー）。ランクとは別。';

-- 3) is_top_dreamer_person() を「PART（アルバイト）＋手動の印」で判定するよう変更（ランク連動をやめる）。
create or replace function is_top_dreamer_person()
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select exists (
    select 1 from role_grants g
    where g.person_id = current_person_id() and g.role = 'PART'
      and g.start_on <= current_date and g.end_on is null
  ) and exists (
    select 1 from people p where p.id = current_person_id() and p.is_top_dreamer
  );
$$;
grant execute on function is_top_dreamer_person() to authenticated;

-- 4) ランク履歴に「誰が変えたか」。
alter table rank_history add column if not exists changed_by uuid references people(id) on delete set null;

-- 5) 立場の変更記録（誰が・いつ・項目・前→後・理由）
create table if not exists people_admin_log (
  id         uuid primary key default gen_random_uuid(),
  tenant_id  uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  person_id  uuid not null references people(id)  on delete restrict,   -- 変えられた人
  field      text not null,            -- 区分／役職／ランク／主所属／兼務／トップドリーマー
  old_value  text,
  new_value  text,
  reason     text,
  changed_by uuid references people(id) on delete set null,             -- 変えた人（本部）
  changed_at timestamptz not null default now()
);
comment on table people_admin_log is '立場（区分・役職・ランク・所属）の変更記録。本部だけが読める。書き込みは setter 関数だけ。';
create index if not exists idx_padm on people_admin_log (tenant_id, person_id, changed_at desc);

alter table people_admin_log enable row level security;
drop policy if exists padm_sel on people_admin_log;
create policy padm_sel on people_admin_log for select to authenticated
  using (tenant_id = current_tenant_id() and is_mas());

-- 6) 立場を1人分まとめて設定（本部だけ）。null の項目は「変えない」。すぐ見える範囲に効く。
--    区分＋役職 → role_grants 1本（PART/MEM/LEA/AREA/MAS）に反映。古い付与は end_on で終わらせ履歴を残す。
--    所属は主所属(primary)1つ＋兼務(concurrent)複数。異動は end_on で終わらせ新規行。
--    ランクは変わったとき rank_history に1行追加。トップドリーマーは people.is_top_dreamer。
create or replace function set_person_position(
  p_person            uuid,
  p_kind              text    default null,   -- 'employee' | 'part'（null=変えない）
  p_role              text    default null,   -- 'none' | 'LEA' | 'AREA' | 'MAS'（null=変えない）
  p_role_scope_id     uuid    default null,   -- LEA=店ID / AREA=エリアID（役職に合わせて使う）
  p_primary_store     uuid    default null,   -- 主所属の店（null=変えない）
  p_concurrent_stores uuid[]  default null,   -- 兼務の店の集合（null=変えない・'{}'=無し）
  p_rank              uuid    default null,   -- ランクID（null=変えない）
  p_is_top_dreamer    boolean default null,   -- トップドリーマーの印（null=変えない）
  p_effective_on      date    default null,   -- いつから（null=今日）
  p_reason            text    default null    -- 理由（記録に残す）
) returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_tenant uuid := current_tenant_id();
  v_actor  uuid := current_person_id();
  v_eff    date := coalesce(p_effective_on, current_date);
  v_changed int := 0;
  -- 今の立場
  v_cur_role text; v_cur_scope text; v_cur_scope_id uuid;
  v_cur_kind text; v_cur_primary uuid; v_cur_rank uuid; v_cur_td boolean;
  -- 変更後
  v_kind text; v_role text; v_new_role text; v_new_scope text; v_new_scope_id uuid;
  v_primary uuid; v_cur record; v_sid uuid;
  v_role_label jsonb := jsonb_build_object('PART','アルバイト','MEM','社員','LEA','店長','AREA','スーパーバイザー','MAS','本部');
begin
  if not is_mas() then raise exception '権限がありません（本部だけが立場を変えられます）'; end if;
  if not exists (select 1 from people where id = p_person and tenant_id = v_tenant) then
    raise exception 'その人は見つかりません'; end if;
  if p_kind is not null and p_kind not in ('employee','part') then raise exception '区分が不正です'; end if;
  if p_role is not null and p_role not in ('none','LEA','AREA','MAS') then raise exception '役職が不正です'; end if;

  -- 今の「立場の付与」（役職/区分の1本）
  select role, scope, scope_id into v_cur_role, v_cur_scope, v_cur_scope_id
    from role_grants
    where person_id = p_person and end_on is null and role in ('MAS','AREA','LEA','MEM','PART')
    order by start_on desc limit 1;
  v_cur_kind := case when v_cur_role = 'PART' then 'part'
                     when v_cur_role is not null then 'employee' else null end;
  -- 今の主所属
  select store_id into v_cur_primary from assignments
    where person_id = p_person and end_on is null and assignment_type = 'primary' and store_id is not null
    order by start_on desc limit 1;
  -- 今のランク・トップドリーマー
  select rank_id into v_cur_rank from rank_history
    where person_id = p_person order by achieved_on desc, created_at desc limit 1;
  select is_top_dreamer into v_cur_td from people where id = p_person;

  -- 変更後の区分・役職を決める（null は現状を引き継ぐ）
  v_kind := coalesce(p_kind, v_cur_kind, 'employee');
  v_role := coalesce(p_role, case when v_cur_role in ('LEA','AREA','MAS') then v_cur_role else 'none' end);
  v_primary := coalesce(p_primary_store, v_cur_primary);

  -- 区分＋役職 → role_grants 1本
  if v_kind = 'part' then
    v_new_role := 'PART'; v_new_scope := 'store'; v_new_scope_id := v_primary;
  elsif v_role = 'LEA' then
    v_new_role := 'LEA';  v_new_scope := 'store'; v_new_scope_id := coalesce(p_role_scope_id, v_primary);
  elsif v_role = 'AREA' then
    v_new_role := 'AREA'; v_new_scope := 'area';  v_new_scope_id := p_role_scope_id;
  elsif v_role = 'MAS' then
    v_new_role := 'MAS';  v_new_scope := 'all';   v_new_scope_id := null;
  else
    v_new_role := 'MEM';  v_new_scope := 'store'; v_new_scope_id := v_primary;
  end if;
  if v_new_scope = 'store' and v_new_scope_id is null then raise exception '所属の店が決まっていません'; end if;
  if v_new_scope = 'area'  and v_new_scope_id is null then raise exception 'スーパーバイザーの担当エリアを選んでください'; end if;

  -- 立場の付与を入れ替え（変わったときだけ）
  if (v_cur_role is distinct from v_new_role)
     or (v_cur_scope is distinct from v_new_scope)
     or (v_cur_scope_id is distinct from v_new_scope_id) then
    update role_grants set end_on = v_eff, updated_at = now()
      where person_id = p_person and end_on is null and role in ('MAS','AREA','LEA','MEM','PART');
    insert into role_grants (tenant_id, person_id, role, scope, scope_id, start_on)
      values (v_tenant, p_person, v_new_role, v_new_scope, v_new_scope_id, v_eff);
    -- 区分が変わった記録
    if v_cur_kind is distinct from v_kind then
      insert into people_admin_log (tenant_id, person_id, field, old_value, new_value, reason, changed_by)
        values (v_tenant, p_person, '区分',
                case v_cur_kind when 'part' then 'アルバイト' when 'employee' then '社員' else null end,
                case v_kind     when 'part' then 'アルバイト' else '社員' end, p_reason, v_actor);
      v_changed := v_changed + 1;
    end if;
    -- 役職が変わった記録（表示は日本語。なし=役職なし）
    if coalesce(v_cur_role,'') is distinct from v_new_role then
      insert into people_admin_log (tenant_id, person_id, field, old_value, new_value, reason, changed_by)
        values (v_tenant, p_person, '役職',
                coalesce(v_role_label->>v_cur_role, 'なし'),
                case when v_new_role in ('MEM','PART') then 'なし' else v_role_label->>v_new_role end,
                p_reason, v_actor);
      v_changed := v_changed + 1;
    end if;
  end if;

  -- 雇用区分の履歴（employment_history）も実態に合わせる
  if v_cur_kind is distinct from v_kind then
    update employment_history set end_on = v_eff, updated_at = now()
      where person_id = p_person and end_on is null;
    insert into employment_history (tenant_id, person_id, kind, start_on)
      values (v_tenant, p_person, case when v_kind = 'part' then 'part_time' else 'employee' end, v_eff);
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
    -- 指定に無い今の兼務を終わらせる
    update assignments set end_on = v_eff, updated_at = now()
      where person_id = p_person and end_on is null and assignment_type = 'concurrent'
        and store_id is not null and not (store_id = any(p_concurrent_stores));
    -- 新しく足す兼務（まだ無いものだけ。主所属と同じ店は入れない）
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

  return jsonb_build_object('changed', v_changed);
end $$;
revoke execute on function set_person_position(uuid,text,text,uuid,uuid,uuid[],uuid,boolean,date,text) from public, anon;
grant  execute on function set_person_position(uuid,text,text,uuid,uuid,uuid[],uuid,boolean,date,text) to authenticated;

-- 7) まとめて設定（複数人に同じ値を適用。本部だけ）。各人に set_person_position を順に呼ぶ。
create or replace function set_people_positions_bulk(
  p_people            uuid[],
  p_kind              text    default null,
  p_role              text    default null,
  p_role_scope_id     uuid    default null,
  p_primary_store     uuid    default null,
  p_concurrent_stores uuid[]  default null,
  p_rank              uuid    default null,
  p_is_top_dreamer    boolean default null,
  p_effective_on      date    default null,
  p_reason            text    default null
) returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare v_pid uuid; v_people int := 0; v_changed int := 0; v_res jsonb;
begin
  if not is_mas() then raise exception '権限がありません（本部だけが立場を変えられます）'; end if;
  foreach v_pid in array p_people loop
    v_res := set_person_position(v_pid, p_kind, p_role, p_role_scope_id, p_primary_store,
                                 p_concurrent_stores, p_rank, p_is_top_dreamer, p_effective_on, p_reason);
    v_people := v_people + 1;
    v_changed := v_changed + coalesce((v_res->>'changed')::int, 0);
  end loop;
  return jsonb_build_object('people', v_people, 'changed', v_changed);
end $$;
revoke execute on function set_people_positions_bulk(uuid[],text,text,uuid,uuid,uuid[],uuid,boolean,date,text) from public, anon;
grant  execute on function set_people_positions_bulk(uuid[],text,text,uuid,uuid,uuid[],uuid,boolean,date,text) to authenticated;
