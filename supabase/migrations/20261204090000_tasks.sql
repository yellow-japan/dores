-- =============================================================
-- DO'reS — タスク v1（指示書 2026-12-03 / STEP0 代表確定）
--  正本：yellow-brain 06_system/feature-reviews/tasks.md、代表決定(2026-12-03)
--  要点：
--   ・タスクは4種類：個人 / 店舗 / 部署 / 全店一斉。
--   ・作れる人：店舗=店長以上(manages_store) / 部署=部署の責任者or本部 / 一斉=本部(MAS)だけ / 個人=社員本人（担当は社員）。
--   ・見える範囲（代表確定）：
--       店舗タスク … その店の担当(店長/エリア長/本部) ＋ その店の社員（アルバイトは見られない）
--       部署タスク … 本部 ＋ その部署の責任者 ＋ その部署の社員
--       個人タスク … 担当本人・作成者 ＋ 人を見られる人(can_see_person＝本部/担当エリア/自店の社員の管理者)
--       一斉タスク … 本部は全店。各店の担当・社員は自店の分。アルバイトは見られない。
--   ・チェックリスト（小さな手順）・期限の延長は理由必須で記録・完了は誰がいつ＋期限内か(on_time)を凍結。
--   ・一斉は店ごとに完了を押す（誰が・いつ・任意で完了写真）。本部は全店の完了/未完了を見られる。
--   ・消さない：delete ポリシーを作らない。書く/直す/完了/延長/部署登録は関数経由だけ（直接 insert/update/delete 不可）。
--   ・完了率（期限内に終えた割合）を関数で返す（個人・店舗）。KPI組込みは関数を用意するだけ。
--   ・将来の準備（代表確定）：source_meeting_id（ミーティング発の空欄）/ source_notice_id（お知らせ発）/ 通知の相手を決める関数。
--  機能key=tasks（既に features に登録済み・yellow は hidden のまま）。
--  時刻は日本時間(JST)で判定。既存の dr_jst_today() を使う。適用済みは触らず、この1本で足す。冪等。
-- =============================================================

-- -------------------------------------------------------------
-- 0. 部署に「並び順」を足す ＋ 部署の責任者 department_leads
-- -------------------------------------------------------------
alter table departments add column if not exists sort_order integer not null default 0;

create table if not exists department_leads (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null references tenants(id)     on delete restrict default current_tenant_id(),
  department_id uuid not null references departments(id) on delete restrict,
  person_id     uuid not null references people(id)      on delete restrict,
  start_on      date not null default current_date,
  end_on        date,
  created_at    timestamptz not null default now()
);
comment on table department_leads is '部署の責任者（本部がDO''reS画面で登録。複数可・履歴で残す。end_on 空＝現任）';
create index if not exists idx_deptlead_dept on department_leads (tenant_id, department_id);
create index if not exists idx_deptlead_person on department_leads (tenant_id, person_id);

-- -------------------------------------------------------------
-- 1. 表（※関数が参照するので先に作る）
-- -------------------------------------------------------------
create table if not exists tasks (
  id                 uuid primary key default gen_random_uuid(),
  tenant_id          uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  kind               text not null check (kind in ('personal','store','department','broadcast')),
  title              text not null,
  body               text,
  due_on             date,
  status             text not null default 'todo' check (status in ('todo','doing','done')),
  assignee_person_id uuid references people(id)      on delete restrict,
  store_id           uuid references stores(id)      on delete restrict,
  department_id      uuid references departments(id) on delete restrict,
  created_by         uuid references people(id)      on delete set null,
  completed_at       timestamptz,
  completed_by       uuid references people(id)      on delete set null,
  completed_on_time  boolean,
  source_meeting_id  uuid,                                    -- 将来：どのミーティングで生まれたか（今は空欄）
  source_notice_id   uuid references notices(id)     on delete set null,  -- お知らせ発の一斉タスク
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  constraint tasks_target_ck check (
       (kind='store'      and store_id is not null and department_id is null)
    or (kind='department' and department_id is not null and store_id is null)
    or (kind='personal'   and store_id is null and department_id is null and assignee_person_id is not null)
    or (kind='broadcast'  and store_id is null and department_id is null and assignee_person_id is null)
  )
);
comment on table tasks is 'タスク（個人/店舗/部署/一斉）。消せない。書く/直すは関数経由だけ。一斉の完了は task_targets で店ごとに持つ';
create index if not exists idx_tasks_tenant     on tasks (tenant_id);
create index if not exists idx_tasks_assignee   on tasks (tenant_id, assignee_person_id);
create index if not exists idx_tasks_store       on tasks (tenant_id, store_id);
create index if not exists idx_tasks_department  on tasks (tenant_id, department_id);
create index if not exists idx_tasks_due         on tasks (tenant_id, due_on);
drop trigger if exists trg_tasks_updated on tasks;
create trigger trg_tasks_updated before update on tasks for each row execute function set_updated_at();

create table if not exists task_checklist_items (
  id         uuid primary key default gen_random_uuid(),
  tenant_id  uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  task_id    uuid not null references tasks(id)   on delete restrict,
  label      text not null,
  done       boolean not null default false,
  done_at    timestamptz,
  done_by    uuid references people(id) on delete set null,
  sort_order integer not null default 0,
  created_at timestamptz not null default now()
);
comment on table task_checklist_items is 'タスクの中の小さな手順（チェックリスト）。どこまで進んだか分かる';
create index if not exists idx_tcl_task on task_checklist_items (task_id, sort_order);

create table if not exists task_targets (
  id                uuid primary key default gen_random_uuid(),
  tenant_id         uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  task_id           uuid not null references tasks(id)   on delete restrict,
  store_id          uuid not null references stores(id)  on delete restrict,
  status            text not null default 'todo' check (status in ('todo','done')),
  completed_at      timestamptz,
  completed_by      uuid references people(id) on delete set null,
  completed_on_time boolean,
  photo_path        text,                                  -- 完了写真（Storage: task-photos）。任意
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  unique (task_id, store_id)
);
comment on table task_targets is '一斉タスクの店ごとの完了。誰が・いつ押したか・任意で完了写真';
create index if not exists idx_ttg_task  on task_targets (task_id);
create index if not exists idx_ttg_store on task_targets (tenant_id, store_id);
drop trigger if exists trg_task_targets_updated on task_targets;
create trigger trg_task_targets_updated before update on task_targets for each row execute function set_updated_at();

create table if not exists task_extensions (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  task_id     uuid not null references tasks(id)   on delete restrict,
  from_due    date,
  to_due      date,
  reason      text not null,
  extended_by uuid references people(id) on delete set null,
  at          timestamptz not null default now()
);
comment on table task_extensions is '期限の延長の記録（理由を一言必須）。延長した人・いつ';
create index if not exists idx_text_task on task_extensions (task_id, at);

-- -------------------------------------------------------------
-- 2. 判定関数（security definer・anon不可）
-- -------------------------------------------------------------
-- タスクを使える人か（社員。本部は常に可）
create or replace function can_use_tasks()
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select is_mas() or exists (
    select 1 from employment_history e
    where e.person_id = current_person_id() and e.kind='employee' and e.end_on is null);
$$;

-- その人が「現在 社員」か（担当にできるのは社員だけ＝アルバイトにタスクは振らない）
create or replace function is_employee_now(p_person uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select exists (
    select 1 from employment_history e
    where e.person_id = p_person and e.kind='employee' and e.end_on is null);
$$;

-- その店に「社員として現在所属」しているか（アルバイトの自店は含めない＝店舗タスクの閲覧用）
create or replace function works_store_as_employee(p_store uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select exists (
    select 1 from assignments a
    join employment_history e on e.person_id=a.person_id and e.kind='employee' and e.end_on is null
    where a.person_id=current_person_id() and a.store_id=p_store
      and a.start_on<=current_date and a.end_on is null);
$$;

-- その部署に現在所属しているか（部署タスクの閲覧用）
create or replace function works_dept_as_member(p_dept uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select exists (
    select 1 from assignments a
    where a.person_id=current_person_id() and a.department_id=p_dept
      and a.start_on<=current_date and a.end_on is null);
$$;

-- その部署の責任者か（本部は常に可）
create or replace function is_department_lead(p_dept uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select is_mas() or exists (
    select 1 from department_leads dl
    where dl.person_id=current_person_id() and dl.department_id=p_dept
      and dl.start_on<=current_date and dl.end_on is null);
$$;

-- 一斉タスクが、その人の担当/所属する店の分として見えるか（RLSの相互参照を避けるため definer）
create or replace function broadcast_store_visible(p_task uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select exists (
    select 1 from task_targets tt
    where tt.task_id=p_task and (manages_store(tt.store_id) or works_store_as_employee(tt.store_id)));
$$;

-- そのタスクを直せる人か（本部 / 作成者 / 担当 / 店舗=管理職 / 部署=責任者）
create or replace function can_edit_task(p_task uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select exists (
    select 1 from tasks t
    where t.id=p_task and t.tenant_id=current_tenant_id() and (
      is_mas() or t.created_by=current_person_id() or t.assignee_person_id=current_person_id()
      or (t.kind='store' and manages_store(t.store_id))
      or (t.kind='department' and is_department_lead(t.department_id))
      or (t.kind='broadcast' and is_mas())
    ));
$$;

grant execute on function can_use_tasks(), is_employee_now(uuid), works_store_as_employee(uuid),
  works_dept_as_member(uuid), is_department_lead(uuid), broadcast_store_visible(uuid), can_edit_task(uuid)
  to authenticated;

-- -------------------------------------------------------------
-- 3. 書く・直す・完了・延長（ルールをDBで守るため関数経由）
-- -------------------------------------------------------------
-- タスクを作る。種類ごとに「作れる人」を関数内で必ず確認する。
--   p_checklist … ["手順1","手順2"] の形。p_target_stores … 一斉の対象店（null＝自社の開いている全店）
create or replace function create_task(
  p_kind text,
  p_title text,
  p_body text default null,
  p_due date default null,
  p_assignee uuid default null,
  p_store uuid default null,
  p_department uuid default null,
  p_checklist jsonb default '[]'::jsonb,
  p_target_stores uuid[] default null,
  p_source_meeting uuid default null,
  p_source_notice uuid default null
) returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_me uuid := current_person_id();
  v_tenant uuid := current_tenant_id();
  v_assignee uuid := p_assignee;
  v_id uuid; v_label text; v_i int := 0; v_s uuid;
begin
  if v_me is null or not can_use_tasks() then raise exception 'タスクを使えるのは社員です'; end if;
  if coalesce(btrim(p_title),'')='' then raise exception 'タイトルを入れてください'; end if;

  if p_kind='personal' then
    v_assignee := coalesce(v_assignee, v_me);
    if not is_employee_now(v_assignee) then raise exception '担当にできるのは社員です'; end if;
  elsif p_kind='store' then
    if p_store is null or not exists (select 1 from stores where id=p_store and tenant_id=v_tenant) then raise exception '店舗を指定してください'; end if;
    if not manages_store(p_store) then raise exception '店舗タスクを作れるのは店長以上です'; end if;
    if v_assignee is not null and not is_employee_now(v_assignee) then raise exception '担当にできるのは社員です'; end if;
  elsif p_kind='department' then
    if p_department is null or not exists (select 1 from departments where id=p_department and tenant_id=v_tenant) then raise exception '部署を指定してください'; end if;
    if not is_department_lead(p_department) then raise exception '部署タスクを作れるのは部署の責任者か本部です'; end if;
    if v_assignee is not null and not is_employee_now(v_assignee) then raise exception '担当にできるのは社員です'; end if;
  elsif p_kind='broadcast' then
    if not is_mas() then raise exception '全店一斉タスクを作れるのは本部だけです'; end if;
    v_assignee := null;
  else
    raise exception 'タスクの種類が不正です';
  end if;

  insert into tasks (tenant_id, kind, title, body, due_on, assignee_person_id, store_id, department_id,
                     created_by, source_meeting_id, source_notice_id)
  values (v_tenant, p_kind, btrim(p_title), nullif(btrim(coalesce(p_body,'')),''), p_due,
          case when p_kind='broadcast' then null else v_assignee end,
          case when p_kind='store' then p_store else null end,
          case when p_kind='department' then p_department else null end,
          v_me, p_source_meeting, p_source_notice)
  returning id into v_id;

  -- 一斉：対象店に未完了の行を用意（指定なしは自社の閉店以外すべて）
  if p_kind='broadcast' then
    if p_target_stores is null or array_length(p_target_stores,1) is null then
      insert into task_targets (tenant_id, task_id, store_id)
        select v_tenant, v_id, s.id from stores s where s.tenant_id=v_tenant and s.status<>'closed';
    else
      foreach v_s in array p_target_stores loop
        if exists (select 1 from stores where id=v_s and tenant_id=v_tenant) then
          insert into task_targets (tenant_id, task_id, store_id) values (v_tenant, v_id, v_s)
          on conflict (task_id, store_id) do nothing;
        end if;
      end loop;
    end if;
  end if;

  -- チェックリスト
  if p_checklist is not null then
    for v_label in select jsonb_array_elements_text(p_checklist) loop
      if coalesce(btrim(v_label),'')<>'' then
        insert into task_checklist_items (tenant_id, task_id, label, sort_order) values (v_tenant, v_id, btrim(v_label), v_i);
        v_i := v_i + 1;
      end if;
    end loop;
  end if;

  return v_id;
end $$;
revoke execute on function create_task(text,text,text,date,uuid,uuid,uuid,jsonb,uuid[],uuid,uuid) from public, anon;
grant execute on function create_task(text,text,text,date,uuid,uuid,uuid,jsonb,uuid[],uuid,uuid) to authenticated;

-- タイトル・メモ・担当を直す（直せる人だけ）
create or replace function update_task(p_task uuid, p_title text, p_body text, p_assignee uuid default null)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare v_kind text;
begin
  if not can_edit_task(p_task) then raise exception 'このタスクを直せません'; end if;
  select kind into v_kind from tasks where id=p_task;
  if coalesce(btrim(p_title),'')='' then raise exception 'タイトルを入れてください'; end if;
  if p_assignee is not null and not is_employee_now(p_assignee) then raise exception '担当にできるのは社員です'; end if;
  update tasks set
    title = btrim(p_title),
    body = nullif(btrim(coalesce(p_body,'')),''),
    assignee_person_id = case when v_kind='broadcast' then null else coalesce(p_assignee, assignee_person_id) end,
    updated_at = now()
  where id=p_task;
end $$;
revoke execute on function update_task(uuid,text,text,uuid) from public, anon;
grant execute on function update_task(uuid,text,text,uuid) to authenticated;

-- 状態（未着手/進行中/完了）を変える。完了にしたとき 誰が・いつ・期限内か を初回だけ凍結。
--   一斉は店ごとなので対象外（complete_store_target を使う）。
create or replace function set_task_status(p_task uuid, p_status text)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare v_t tasks%rowtype;
begin
  if p_status not in ('todo','doing','done') then raise exception '状態が不正です'; end if;
  if not can_edit_task(p_task) then raise exception 'このタスクを直せません'; end if;
  select * into v_t from tasks where id=p_task;
  if v_t.kind='broadcast' then raise exception '一斉タスクは店ごとに完了します'; end if;
  if p_status='done' and v_t.completed_at is null then
    update tasks set status='done',
      completed_at=now(), completed_by=current_person_id(),
      completed_on_time = (v_t.due_on is null or dr_jst_today() <= v_t.due_on),
      updated_at=now()
    where id=p_task;
  else
    update tasks set status=p_status, updated_at=now() where id=p_task;
  end if;
end $$;
revoke execute on function set_task_status(uuid,text) from public, anon;
grant execute on function set_task_status(uuid,text) to authenticated;

-- 期限の延長（理由必須・記録を残す）
create or replace function extend_task_due(p_task uuid, p_new_due date, p_reason text)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare v_old date;
begin
  if not can_edit_task(p_task) then raise exception 'このタスクを直せません'; end if;
  if coalesce(btrim(p_reason),'')='' then raise exception '延長の理由を一言書いてください'; end if;
  select due_on into v_old from tasks where id=p_task;
  insert into task_extensions (tenant_id, task_id, from_due, to_due, reason, extended_by)
    values (current_tenant_id(), p_task, v_old, p_new_due, btrim(p_reason), current_person_id());
  update tasks set due_on=p_new_due, updated_at=now() where id=p_task;
end $$;
revoke execute on function extend_task_due(uuid,date,text) from public, anon;
grant execute on function extend_task_due(uuid,date,text) to authenticated;

-- チェックリスト：足す・チェックを付け外し（直せる人だけ）
create or replace function add_checklist_item(p_task uuid, p_label text)
returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare v_id uuid; v_next int;
begin
  if not can_edit_task(p_task) then raise exception 'このタスクを直せません'; end if;
  if coalesce(btrim(p_label),'')='' then raise exception '手順を入れてください'; end if;
  select coalesce(max(sort_order)+1,0) into v_next from task_checklist_items where task_id=p_task;
  insert into task_checklist_items (tenant_id, task_id, label, sort_order)
    values (current_tenant_id(), p_task, btrim(p_label), v_next) returning id into v_id;
  return v_id;
end $$;
revoke execute on function add_checklist_item(uuid,text) from public, anon;
grant execute on function add_checklist_item(uuid,text) to authenticated;

create or replace function toggle_checklist_item(p_item uuid, p_done boolean)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare v_task uuid;
begin
  select task_id into v_task from task_checklist_items where id=p_item;
  if v_task is null then raise exception '手順が見つかりません'; end if;
  if not can_edit_task(v_task) then raise exception 'このタスクを直せません'; end if;
  update task_checklist_items set done=p_done,
    done_at = case when p_done then now() else null end,
    done_by = case when p_done then current_person_id() else null end
  where id=p_item;
end $$;
revoke execute on function toggle_checklist_item(uuid,boolean) from public, anon;
grant execute on function toggle_checklist_item(uuid,boolean) to authenticated;

-- 一斉タスク：店ごとの完了を押す（その店の管理職だけ）。誰が・いつ・期限内か・任意で写真。
create or replace function complete_store_target(p_task uuid, p_store uuid, p_done boolean, p_photo_path text default null)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare v_due date;
begin
  if not exists (select 1 from tasks where id=p_task and kind='broadcast' and tenant_id=current_tenant_id()) then
    raise exception '一斉タスクが見つかりません'; end if;
  if not manages_store(p_store) then raise exception 'この店の完了を押せるのは店長以上です'; end if;
  if not exists (select 1 from task_targets where task_id=p_task and store_id=p_store) then
    raise exception 'この店は対象ではありません'; end if;
  select due_on into v_due from tasks where id=p_task;
  if p_done then
    update task_targets set status='done', completed_at=now(), completed_by=current_person_id(),
      completed_on_time=(v_due is null or dr_jst_today()<=v_due),
      photo_path=coalesce(nullif(btrim(coalesce(p_photo_path,'')),''), photo_path), updated_at=now()
    where task_id=p_task and store_id=p_store;
  else
    update task_targets set status='todo', completed_at=null, completed_by=null, completed_on_time=null, updated_at=now()
    where task_id=p_task and store_id=p_store;
  end if;
end $$;
revoke execute on function complete_store_target(uuid,uuid,boolean,text) from public, anon;
grant execute on function complete_store_target(uuid,uuid,boolean,text) to authenticated;

-- -------------------------------------------------------------
-- 4. 部署の登録（本部がDO'reS画面で）
-- -------------------------------------------------------------
create or replace function register_department(p_name text, p_sort integer default 0)
returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare v_id uuid;
begin
  if not is_mas() then raise exception '部署を登録できるのは本部だけです'; end if;
  if coalesce(btrim(p_name),'')='' then raise exception '部署名を入れてください'; end if;
  insert into departments (tenant_id, name, sort_order) values (current_tenant_id(), btrim(p_name), coalesce(p_sort,0))
    returning id into v_id;
  return v_id;
end $$;
revoke execute on function register_department(text,integer) from public, anon;
grant execute on function register_department(text,integer) to authenticated;

create or replace function rename_department(p_dept uuid, p_name text, p_sort integer default null)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not is_mas() then raise exception '部署を直せるのは本部だけです'; end if;
  if coalesce(btrim(p_name),'')='' then raise exception '部署名を入れてください'; end if;
  update departments set name=btrim(p_name), sort_order=coalesce(p_sort, sort_order), updated_at=now()
    where id=p_dept and tenant_id=current_tenant_id();
end $$;
revoke execute on function rename_department(uuid,text,integer) from public, anon;
grant execute on function rename_department(uuid,text,integer) to authenticated;

create or replace function set_department_lead(p_dept uuid, p_person uuid, p_on boolean)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not is_mas() then raise exception '部署の責任者を変えられるのは本部だけです'; end if;
  if not exists (select 1 from departments where id=p_dept and tenant_id=current_tenant_id()) then raise exception '部署が見つかりません'; end if;
  if p_on then
    if not exists (select 1 from department_leads where department_id=p_dept and person_id=p_person and end_on is null) then
      insert into department_leads (tenant_id, department_id, person_id) values (current_tenant_id(), p_dept, p_person);
    end if;
  else
    update department_leads set end_on=current_date where department_id=p_dept and person_id=p_person and end_on is null;
  end if;
end $$;
revoke execute on function set_department_lead(uuid,uuid,boolean) from public, anon;
grant execute on function set_department_lead(uuid,uuid,boolean) to authenticated;

-- -------------------------------------------------------------
-- 5. 完了率（期限内に終えた割合）＋ 通知の相手を決める関数（送らない・計画だけ）
-- -------------------------------------------------------------
-- 個人：担当の、期限が範囲に入るタスク（個人/店舗/部署）。見てよい人の分だけ。
create or replace function task_rate_person(p_person uuid, p_from date, p_to date)
returns table (total int, done int, on_time int) language sql stable security definer set search_path = public, pg_temp as $$
  select
    count(*)::int,
    count(*) filter (where t.status='done')::int,
    count(*) filter (where t.status='done' and t.completed_on_time is true)::int
  from tasks t
  where t.tenant_id=current_tenant_id() and t.assignee_person_id=p_person
    and t.kind in ('personal','store','department')
    and t.due_on is not null and t.due_on between p_from and p_to
    and (p_person=current_person_id() or can_see_person(p_person));
$$;
grant execute on function task_rate_person(uuid,date,date) to authenticated;

-- 店舗：その店の店舗タスク＋その店にあてた一斉タスクの完了率。見てよい店だけ。
create or replace function task_rate_store(p_store uuid, p_from date, p_to date)
returns table (total int, done int, on_time int) language sql stable security definer set search_path = public, pg_temp as $$
  with mine as (
    -- 店舗タスク
    select t.status='done' as done, (t.status='done' and t.completed_on_time is true) as ontime
    from tasks t where t.tenant_id=current_tenant_id() and t.kind='store' and t.store_id=p_store
      and t.due_on is not null and t.due_on between p_from and p_to
    union all
    -- その店にあてた一斉タスク（親の期限で数える）
    select tt.status='done', (tt.status='done' and tt.completed_on_time is true)
    from task_targets tt join tasks t on t.id=tt.task_id
    where tt.store_id=p_store and t.tenant_id=current_tenant_id() and t.kind='broadcast'
      and t.due_on is not null and t.due_on between p_from and p_to
  )
  select count(*)::int, count(*) filter (where done)::int, count(*) filter (where ontime)::int
  from mine where can_see_store(p_store);
$$;
grant execute on function task_rate_store(uuid,date,date) to authenticated;

-- 通知の相手を決める（送らない・計画だけ）。段階 due_soon(前日/当日) / overdue(過ぎた) / overdue3(3日超)。
--   個人/店舗/部署の、担当のいるタスク向け。本人＋（過ぎたら作成者）＋（3日超ならエリア長・部署責任者）。
create or replace function task_notify_plan(p_task uuid)
returns table (person_id uuid, stage text, role_label text)
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v_t tasks%rowtype; v_today date := dr_jst_today(); v_stage text;
begin
  select * into v_t from tasks where id=p_task and tenant_id=current_tenant_id();
  if v_t.id is null or v_t.due_on is null or v_t.status='done' or v_t.kind='broadcast' then return; end if;
  if v_t.due_on < v_today - 3 then v_stage := 'overdue3';
  elsif v_t.due_on < v_today then v_stage := 'overdue';
  elsif v_t.due_on <= v_today + 1 then v_stage := 'due_soon';
  else return; end if;

  -- 本人（担当）
  if v_t.assignee_person_id is not null then
    person_id := v_t.assignee_person_id; stage := v_stage; role_label := '本人'; return next;
  end if;
  -- 過ぎた以降：振った人（作成者）
  if v_stage in ('overdue','overdue3') and v_t.created_by is not null and v_t.created_by <> coalesce(v_t.assignee_person_id,'00000000-0000-0000-0000-000000000000') then
    person_id := v_t.created_by; stage := v_stage; role_label := '振った人'; return next;
  end if;
  -- 3日超：エリア長（店舗タスク）・部署責任者（部署タスク）
  if v_stage='overdue3' then
    if v_t.kind='store' and v_t.store_id is not null then
      return query select g.person_id, 'overdue3'::text, 'エリア長'::text
        from role_grants g join stores s on s.id=v_t.store_id
        where g.role='AREA' and g.scope='area' and g.scope_id=s.area_id and g.start_on<=current_date and g.end_on is null and g.tenant_id=current_tenant_id();
    elsif v_t.kind='department' and v_t.department_id is not null then
      return query select dl.person_id, 'overdue3'::text, '部署責任者'::text
        from department_leads dl where dl.department_id=v_t.department_id and dl.end_on is null and dl.tenant_id=current_tenant_id();
    end if;
  end if;
  return;
end $$;
grant execute on function task_notify_plan(uuid) to authenticated;

-- -------------------------------------------------------------
-- 6. RLS（読むだけ。書き込みは関数経由のみ＝直接 insert/update/delete 不可・消せない）
-- -------------------------------------------------------------
alter table tasks                 enable row level security;
alter table task_checklist_items  enable row level security;
alter table task_targets          enable row level security;
alter table task_extensions       enable row level security;
alter table department_leads      enable row level security;

drop policy if exists tasks_sel on tasks;
drop policy if exists tcl_sel on task_checklist_items;
drop policy if exists ttg_sel on task_targets;
drop policy if exists text_sel on task_extensions;
drop policy if exists deptlead_sel on department_leads;

-- タスク：種類ごとの見える範囲（代表確定）
create policy tasks_sel on tasks for select to authenticated using (
  tenant_id=current_tenant_id() and (
    is_mas()
    or (kind='personal'   and (assignee_person_id=current_person_id() or created_by=current_person_id() or can_see_person(assignee_person_id)))
    or (kind='store'      and (manages_store(store_id) or works_store_as_employee(store_id) or assignee_person_id=current_person_id() or created_by=current_person_id()))
    or (kind='department' and (is_department_lead(department_id) or works_dept_as_member(department_id) or assignee_person_id=current_person_id() or created_by=current_person_id()))
    or (kind='broadcast'  and broadcast_store_visible(tasks.id))
  )
);

-- 子表：親タスクが見えるなら見える（親の RLS が範囲を決める）
create policy tcl_sel  on task_checklist_items for select to authenticated
  using (exists (select 1 from tasks t where t.id=task_checklist_items.task_id));
create policy ttg_sel  on task_targets for select to authenticated
  using (exists (select 1 from tasks t where t.id=task_targets.task_id));
create policy text_sel on task_extensions for select to authenticated
  using (exists (select 1 from tasks t where t.id=task_extensions.task_id));

-- 部署の責任者：自社の人は読める（登録・変更は set_department_lead 関数経由のみ）
create policy deptlead_sel on department_leads for select to authenticated
  using (tenant_id=current_tenant_id());

-- -------------------------------------------------------------
-- 7. 完了写真の置き場（Storage: task-photos・非公開・会社ごとにパスで分ける）
--    パスの約束：<tenant_id>/<task_id>/<store_id>/<ファイル>。読めるのは同じ会社の人だけ。
-- -------------------------------------------------------------
insert into storage.buckets (id, name, public) values ('task-photos','task-photos',false)
on conflict (id) do nothing;

drop policy if exists task_photos_sel on storage.objects;
drop policy if exists task_photos_ins on storage.objects;
create policy task_photos_sel on storage.objects for select to authenticated
  using (bucket_id='task-photos' and name like current_tenant_id()::text || '/%');
create policy task_photos_ins on storage.objects for insert to authenticated
  with check (bucket_id='task-photos' and name like current_tenant_id()::text || '/%' and can_use_tasks());
