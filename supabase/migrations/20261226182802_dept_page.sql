-- DO'reS 部署ページ v1（dept-page）。代表 2026-12-26。区分DOS。機能 key: dept_page（開発中）。
--  店舗ページと同じように部署ページを作る。部署の名前は本部が画面（部署の登録）で入れる＝ここには書かない（公開リポジトリ）。
--  見られるのは、その部署の人・部署の責任者・本部だけ（can_view_department）。部署ページの関数・表は全部これを通す。
--  書けるのは：部署の人と本部＝案を出す・コメント・ミーティングを記録／責任者と本部＝案を決める・見送る・仕事の入口・部署の説明。
--  ミーティングは今のミーティングシート（meeting_note）を部署にも使う（種類「部署ミーティング」）。タスクの関数は変えない（create_task を呼ぶだけ）。

-- ========== 0) 機能の登録（開発中。これより後、段階は変えない） ==========
insert into features (key, name, description, stage, layer, current_version, sort_order, category, parent_key, requires_key) values
  ('dept_page','部署','部署のページ（部署の仕事・やること・部署の案・部署ミーティング・予定）','developing','FUTURE','v1.0',310,'people',null,null)
on conflict (key) do update set name=excluded.name, description=excluded.description, category=excluded.category;

-- ========== 1) 部署の目的（ひとこと） ==========
alter table departments add column if not exists purpose text;
comment on column departments.purpose is '部署の目的（ひとこと）。責任者と本部が書ける';

-- ========== 2) 見られる人 ==========
create or replace function can_view_department(p_dept uuid) returns boolean
language sql stable security definer set search_path=public,pg_temp as $$
  select exists (select 1 from departments d where d.id=p_dept and d.tenant_id=current_tenant_id())
     and (is_mas() or works_dept_as_member(p_dept)
          or exists (select 1 from department_leads dl where dl.department_id=p_dept and dl.person_id=current_person_id()
                     and dl.start_on <= current_date and dl.end_on is null));
$$;
comment on function can_view_department(uuid) is 'その部署を見てよいか（部署に今所属している人・部署の責任者・本部）';
grant execute on function can_view_department(uuid) to authenticated;

-- 責任者か本部（同じ会社の部署だけ）
create or replace function dept_can_manage(p_dept uuid) returns boolean
language sql stable security definer set search_path=public,pg_temp as $$
  select exists (select 1 from departments d where d.id=p_dept and d.tenant_id=current_tenant_id()) and is_department_lead(p_dept);
$$;
comment on function dept_can_manage(uuid) is '部署の責任者か本部か（案を決める・見送る・仕事の入口・部署の説明を変えられる）';
grant execute on function dept_can_manage(uuid) to authenticated;

-- ========== 3) 表 ==========
-- 部署の仕事（入口のタイル）
create table if not exists department_shortcuts (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  department_id uuid not null references departments(id) on delete cascade,
  label text not null check (char_length(btrim(label)) between 1 and 30),
  feature_key text,
  href text not null check (href like '/%'),
  sort_order int not null default 0,
  created_by uuid references people(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists dsc_dept on department_shortcuts (department_id, sort_order);
comment on table department_shortcuts is '部署ページの「部署の仕事」の入口（名前・行き先の機能 key と DO''reS の中の URL・並び順）';
comment on column department_shortcuts.feature_key is '行き先の機能（features.key）。使えない機能は「準備中」で押せない。数を出す機能もここで見分ける';

-- 部署の案（ポータルの「部署の仮案」）。消せない
create table if not exists department_ideas (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  department_id uuid not null references departments(id) on delete restrict,
  title text not null check (char_length(btrim(title)) between 1 and 80),
  body text not null default '',
  created_by uuid references people(id) on delete set null,
  created_at timestamptz not null default now(),
  status text not null default 'open' check (status in ('open','decided','passed')),
  decided_by uuid references people(id) on delete set null,
  decided_at timestamptz,
  pass_reason text,
  task_id uuid references tasks(id) on delete set null
);
create index if not exists dide_dept on department_ideas (department_id, status, created_at desc);
comment on table department_ideas is '部署の案（open 話し合い中／decided 決まった／passed 見送り）。消せない。決まったときタスクにできる';
comment on column department_ideas.pass_reason is '見送りの理由（見送るときは必須）';
comment on column department_ideas.task_id is '決まって作った部署タスク';

create table if not exists department_idea_comments (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  idea_id uuid not null references department_ideas(id) on delete restrict,
  body text not null check (char_length(btrim(body)) between 1 and 1000),
  created_by uuid references people(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists dic_idea on department_idea_comments (idea_id, created_at);
comment on table department_idea_comments is '部署の案へのコメント（消せない）';

alter table department_shortcuts enable row level security;
alter table department_ideas enable row level security;
alter table department_idea_comments enable row level security;
drop policy if exists dsc_sel on department_shortcuts;
create policy dsc_sel on department_shortcuts for select to authenticated using (tenant_id=current_tenant_id() and can_view_department(department_id));
drop policy if exists dide_sel on department_ideas;
create policy dide_sel on department_ideas for select to authenticated using (tenant_id=current_tenant_id() and can_view_department(department_id));
drop policy if exists dic_sel on department_idea_comments;
create policy dic_sel on department_idea_comments for select to authenticated using (
  tenant_id=current_tenant_id() and exists (select 1 from department_ideas i where i.id=idea_id and can_view_department(i.department_id)));

-- ========== 4) 部署の一覧・メンバー・説明 ==========
create or replace function my_departments()
returns table(id uuid, name text, sort_order int, is_lead boolean, is_member boolean)
language sql stable security definer set search_path=public,pg_temp as $$
  select d.id, d.name, coalesce(d.sort_order,0),
    exists (select 1 from department_leads dl where dl.department_id=d.id and dl.person_id=current_person_id() and dl.end_on is null),
    works_dept_as_member(d.id)
  from departments d
  where d.tenant_id=current_tenant_id() and can_view_department(d.id)
  order by coalesce(d.sort_order,0), d.name;
$$;
comment on function my_departments() is '自分が見られる部署（所属・責任者の部署。本部は全部）';
revoke execute on function my_departments() from public, anon;
grant execute on function my_departments() to authenticated;

create or replace function dept_members(p_dept uuid)
returns table(person_id uuid, name text, post text, is_lead boolean)
language plpgsql stable security definer set search_path=public,pg_temp as $$
begin
  if not can_view_department(p_dept) then raise exception 'この部署は見られません'; end if;
  return query
  with ids as (
    select a.person_id pid, a.position pos from assignments a
      where a.department_id=p_dept and a.end_on is null and a.start_on <= current_date
    union
    select dl.person_id, null from department_leads dl where dl.department_id=p_dept and dl.end_on is null
  )
  select pe.id, pe.display_name, max(ids.pos),
    exists (select 1 from department_leads dl where dl.department_id=p_dept and dl.person_id=pe.id and dl.end_on is null)
  from ids join people pe on pe.id=ids.pid and pe.employment_status='active'
  group by pe.id, pe.display_name
  order by 4 desc, pe.display_name;
end $$;
comment on function dept_members(uuid) is '部署のメンバー（名前と役職だけ。責任者を先に）';
revoke execute on function dept_members(uuid) from public, anon;
grant execute on function dept_members(uuid) to authenticated;

create or replace function dept_set_purpose(p_dept uuid, p_purpose text)
returns void language plpgsql security definer set search_path=public,pg_temp as $$
begin
  if not dept_can_manage(p_dept) then raise exception '部署の説明を変えられるのは責任者と本部だけです'; end if;
  if char_length(coalesce(p_purpose,'')) > 200 then raise exception '目的は200文字までにしてください'; end if;
  update departments set purpose=nullif(btrim(coalesce(p_purpose,'')),''), updated_at=now() where id=p_dept;
end $$;
comment on function dept_set_purpose(uuid,text) is '部署の目的（ひとこと）を変える（責任者と本部）';
revoke execute on function dept_set_purpose(uuid,text) from public, anon;
grant execute on function dept_set_purpose(uuid,text) to authenticated;

-- 本部：部署のメンバーにする／外す（所属＝assignments に部署の行。店の所属はそのまま）
create or replace function set_department_member(p_dept uuid, p_person uuid, p_on boolean, p_position text default null)
returns void language plpgsql security definer set search_path=public,pg_temp as $$
begin
  if not is_mas() then raise exception '部署のメンバーを変えられるのは本部だけです'; end if;
  if not exists (select 1 from departments where id=p_dept and tenant_id=current_tenant_id()) then raise exception '部署が見つかりません'; end if;
  if not exists (select 1 from people where id=p_person and tenant_id=current_tenant_id()) then raise exception '人が見つかりません'; end if;
  if p_on then
    if exists (select 1 from assignments where person_id=p_person and department_id=p_dept and end_on is null) then
      update assignments set position=coalesce(nullif(btrim(coalesce(p_position,'')),''), position) where person_id=p_person and department_id=p_dept and end_on is null;
    else
      insert into assignments (tenant_id, person_id, department_id, assignment_type, start_on, position)
        values (current_tenant_id(), p_person, p_dept,
                case when exists (select 1 from assignments a where a.person_id=p_person and a.end_on is null and a.assignment_type='primary') then 'concurrent' else 'primary' end,
                current_date, nullif(btrim(coalesce(p_position,'')),''));
    end if;
  else
    update assignments set end_on=current_date - 1 where person_id=p_person and department_id=p_dept and end_on is null;
  end if;
end $$;
comment on function set_department_member(uuid,uuid,boolean,text) is '本部：部署のメンバーにする／外す（店の所属は変えない。外すと昨日までの所属になる）';
revoke execute on function set_department_member(uuid,uuid,boolean,text) from public, anon;
grant execute on function set_department_member(uuid,uuid,boolean,text) to authenticated;

-- ========== 5) 部署の仕事（入口） ==========
create or replace function dept_add_shortcut(p_dept uuid, p_label text, p_feature text, p_href text)
returns uuid language plpgsql security definer set search_path=public,pg_temp as $$
declare v_id uuid;
begin
  if not dept_can_manage(p_dept) then raise exception '部署の仕事の入口を変えられるのは責任者と本部だけです'; end if;
  if coalesce(p_href,'') not like '/%' or p_href like '//%' then raise exception '行き先は DO''reS の中の画面（/ から始まる）にしてください'; end if;
  insert into department_shortcuts (tenant_id, department_id, label, feature_key, href, sort_order, created_by)
    values (current_tenant_id(), p_dept, btrim(p_label), nullif(btrim(coalesce(p_feature,'')),''), btrim(p_href),
            coalesce((select max(sort_order)+1 from department_shortcuts where department_id=p_dept), 1), current_person_id())
  returning id into v_id;
  return v_id;
end $$;
comment on function dept_add_shortcut(uuid,text,text,text) is '部署の仕事の入口を足す（責任者と本部）。行き先は DO''reS の中の URL';
revoke execute on function dept_add_shortcut(uuid,text,text,text) from public, anon;
grant execute on function dept_add_shortcut(uuid,text,text,text) to authenticated;

create or replace function dept_remove_shortcut(p_id uuid)
returns void language plpgsql security definer set search_path=public,pg_temp as $$
declare v_dept uuid;
begin
  select department_id into v_dept from department_shortcuts where id=p_id;
  if v_dept is null or not dept_can_manage(v_dept) then raise exception '部署の仕事の入口を変えられるのは責任者と本部だけです'; end if;
  delete from department_shortcuts where id=p_id;
end $$;
comment on function dept_remove_shortcut(uuid) is '部署の仕事の入口を外す（責任者と本部）';
revoke execute on function dept_remove_shortcut(uuid) from public, anon;
grant execute on function dept_remove_shortcut(uuid) to authenticated;

create or replace function dept_move_shortcut(p_id uuid, p_dir int)
returns void language plpgsql security definer set search_path=public,pg_temp as $$
declare c department_shortcuts%rowtype; o department_shortcuts%rowtype;
begin
  select * into c from department_shortcuts where id=p_id;
  if c.id is null or not dept_can_manage(c.department_id) then raise exception '部署の仕事の入口を変えられるのは責任者と本部だけです'; end if;
  if p_dir < 0 then
    select * into o from department_shortcuts where department_id=c.department_id and (sort_order, id) < (c.sort_order, c.id) order by sort_order desc, id desc limit 1;
  else
    select * into o from department_shortcuts where department_id=c.department_id and (sort_order, id) > (c.sort_order, c.id) order by sort_order, id limit 1;
  end if;
  if o.id is null then return; end if;
  update department_shortcuts set sort_order = case when id=c.id then o.sort_order else c.sort_order end where id in (c.id, o.id);
  if c.sort_order = o.sort_order then update department_shortcuts set sort_order = sort_order + p_dir where id=c.id; end if;
end $$;
comment on function dept_move_shortcut(uuid,int) is '部署の仕事の入口を1つ上（-1）・下（+1）に動かす（責任者と本部）';
revoke execute on function dept_move_shortcut(uuid,int) from public, anon;
grant execute on function dept_move_shortcut(uuid,int) to authenticated;

-- ========== 6) やること（部署のタスク） ==========
--  印：overdue 期限切れ／today 今日まで／review 確かめ待ち（チェックリストが全部済みで、まだ完了にしていない）／upcoming これから
create or replace function dept_task_todo(p_dept uuid, p_limit int default 5)
returns table(id uuid, title text, due_on date, status text, assignee text, mark text, checklist_done int, checklist_total int)
language plpgsql stable security definer set search_path=public,pg_temp as $$
declare v_today date := (now() at time zone 'Asia/Tokyo')::date;
begin
  if not can_view_department(p_dept) then raise exception 'この部署は見られません'; end if;
  return query
  with t as (
    select tk.id, tk.title, tk.due_on, tk.status, pe.display_name an,
      (select count(*) from task_checklist_items c where c.task_id=tk.id and c.done)::int cd,
      (select count(*) from task_checklist_items c where c.task_id=tk.id)::int ct
    from tasks tk left join people pe on pe.id=tk.assignee_person_id
    where tk.tenant_id=current_tenant_id() and tk.kind='department' and tk.department_id=p_dept and tk.status <> 'done'
  )
  select t.id, t.title, t.due_on, t.status, t.an,
    case when t.due_on < v_today then 'overdue' when t.due_on = v_today then 'today'
         when t.ct > 0 and t.cd = t.ct then 'review' else 'upcoming' end,
    t.cd, t.ct
  from t order by t.due_on nulls last, t.title
  limit greatest(1, least(coalesce(p_limit,5), 50));
end $$;
comment on function dept_task_todo(uuid,int) is '部署のタスク（終わっていないもの）を期限が近い順に。印＝期限切れ・今日まで・確かめ待ち（手順が全部済み）・これから';
revoke execute on function dept_task_todo(uuid,int) from public, anon;
grant execute on function dept_task_todo(uuid,int) to authenticated;

-- ========== 7) 部署の案 ==========
create or replace function dept_add_idea(p_dept uuid, p_title text, p_body text)
returns uuid language plpgsql security definer set search_path=public,pg_temp as $$
declare v_id uuid;
begin
  if not can_view_department(p_dept) then raise exception '案を出せるのは部署の人と本部だけです'; end if;
  if coalesce(btrim(p_title),'') = '' then raise exception 'タイトルを入れてください'; end if;
  insert into department_ideas (tenant_id, department_id, title, body, created_by)
    values (current_tenant_id(), p_dept, btrim(p_title), coalesce(btrim(p_body),''), current_person_id())
  returning id into v_id;
  return v_id;
end $$;
comment on function dept_add_idea(uuid,text,text) is '部署の案を出す（部署の人・責任者・本部）';
revoke execute on function dept_add_idea(uuid,text,text) from public, anon;
grant execute on function dept_add_idea(uuid,text,text) to authenticated;

create or replace function dept_comment_idea(p_idea uuid, p_body text)
returns uuid language plpgsql security definer set search_path=public,pg_temp as $$
declare v_dept uuid; v_id uuid;
begin
  select department_id into v_dept from department_ideas where id=p_idea and tenant_id=current_tenant_id();
  if v_dept is null or not can_view_department(v_dept) then raise exception 'コメントできるのは部署の人と本部だけです'; end if;
  if coalesce(btrim(p_body),'') = '' then raise exception 'コメントを入れてください'; end if;
  insert into department_idea_comments (tenant_id, idea_id, body, created_by) values (current_tenant_id(), p_idea, btrim(p_body), current_person_id())
  returning id into v_id;
  return v_id;
end $$;
comment on function dept_comment_idea(uuid,text) is '部署の案にコメントする（部署の人・責任者・本部）';
revoke execute on function dept_comment_idea(uuid,text) from public, anon;
grant execute on function dept_comment_idea(uuid,text) to authenticated;

-- 決める（責任者と本部）。p_make_task=true なら部署タスクを作ってつなぐ（create_task を呼ぶ）
create or replace function dept_decide_idea(p_idea uuid, p_make_task boolean default false, p_due date default null, p_assignee uuid default null)
returns uuid language plpgsql security definer set search_path=public,pg_temp as $$
declare i department_ideas%rowtype; v_task uuid;
begin
  select * into i from department_ideas where id=p_idea and tenant_id=current_tenant_id();
  if i.id is null or not dept_can_manage(i.department_id) then raise exception '案を決められるのは責任者と本部だけです'; end if;
  if i.status <> 'open' then raise exception 'この案はもう決まっています'; end if;
  if coalesce(p_make_task,false) then
    v_task := create_task('department', i.title, nullif(i.body,''), p_due, p_assignee, null, i.department_id);
  end if;
  update department_ideas set status='decided', decided_by=current_person_id(), decided_at=now(), task_id=v_task where id=i.id;
  return v_task;
end $$;
comment on function dept_decide_idea(uuid,boolean,date,uuid) is '部署の案を「決まった」にする（責任者と本部）。タスクにするなら部署タスクを作って案とつなぐ。返り値はタスクの id';
revoke execute on function dept_decide_idea(uuid,boolean,date,uuid) from public, anon;
grant execute on function dept_decide_idea(uuid,boolean,date,uuid) to authenticated;

create or replace function dept_pass_idea(p_idea uuid, p_reason text)
returns void language plpgsql security definer set search_path=public,pg_temp as $$
declare i department_ideas%rowtype;
begin
  select * into i from department_ideas where id=p_idea and tenant_id=current_tenant_id();
  if i.id is null or not dept_can_manage(i.department_id) then raise exception '案を見送れるのは責任者と本部だけです'; end if;
  if i.status <> 'open' then raise exception 'この案はもう決まっています'; end if;
  if coalesce(btrim(p_reason),'') = '' then raise exception '見送りの理由を入れてください'; end if;
  update department_ideas set status='passed', decided_by=current_person_id(), decided_at=now(), pass_reason=btrim(p_reason) where id=i.id;
end $$;
comment on function dept_pass_idea(uuid,text) is '部署の案を見送る（責任者と本部・理由は必須）';
revoke execute on function dept_pass_idea(uuid,text) from public, anon;
grant execute on function dept_pass_idea(uuid,text) to authenticated;

create or replace function dept_ideas(p_dept uuid, p_status text default null)
returns table(id uuid, title text, body text, status text, created_by_name text, created_at timestamptz, decided_by_name text, decided_at timestamptz,
              pass_reason text, task_id uuid, task_status text, comments jsonb)
language plpgsql stable security definer set search_path=public,pg_temp as $$
begin
  if not can_view_department(p_dept) then raise exception 'この部署は見られません'; end if;
  return query
  select i.id, i.title, i.body, i.status, cb.display_name, i.created_at, db.display_name, i.decided_at, i.pass_reason, i.task_id, tk.status,
    coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'body', c.body, 'by', pc.display_name, 'at', c.created_at) order by c.created_at)
              from department_idea_comments c left join people pc on pc.id=c.created_by where c.idea_id=i.id), '[]'::jsonb)
  from department_ideas i
  left join people cb on cb.id=i.created_by left join people db on db.id=i.decided_by left join tasks tk on tk.id=i.task_id
  where i.department_id=p_dept and (p_status is null or i.status=p_status)
  order by coalesce(i.decided_at, i.created_at) desc;
end $$;
comment on function dept_ideas(uuid,text) is '部署の案の一覧（状態でしぼれる。コメントつき）';
revoke execute on function dept_ideas(uuid,text) from public, anon;
grant execute on function dept_ideas(uuid,text) to authenticated;

-- ========== 8) 部署ミーティング（meeting_note を部署にも使う） ==========
-- 部署ミーティングの種類（なければ作る）
create or replace function dept_meeting_type_id() returns uuid
language plpgsql security definer set search_path=public,pg_temp as $$
declare v_id uuid;
begin
  select id into v_id from meeting_type where tenant_id=current_tenant_id() and code='dept_meeting';
  if v_id is null then
    insert into meeting_type (tenant_id, code, name, sort_order, write_scope, ab_view, template)
      values (current_tenant_id(), 'dept_meeting', '部署ミーティング', 90, 'staff', 'none',
              '[{"key":"talk","label":"話したこと"},{"key":"todo","label":"次回までにやること","type":"todo"}]'::jsonb)
    on conflict (tenant_id, code) do nothing
    returning id into v_id;
    if v_id is null then select id into v_id from meeting_type where tenant_id=current_tenant_id() and code='dept_meeting'; end if;
  end if;
  return v_id;
end $$;
comment on function dept_meeting_type_id() is '部署ミーティングの種類の id（会社になければ作る）';
revoke execute on function dept_meeting_type_id() from public, anon;
grant execute on function dept_meeting_type_id() to authenticated;

-- 書いてよいか：部署のミーティングは「その部署を見られる人」（店のときは今までどおり）
create or replace function can_write_meeting(p_type uuid, p_store uuid, p_dept uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select case
    when p_store is null and p_dept is not null then
      exists (select 1 from meeting_type where id = p_type and tenant_id = current_tenant_id()) and can_view_department(p_dept)
    else case (select write_scope from meeting_type where id = p_type and tenant_id = current_tenant_id())
      when 'staff' then is_employee_or_above() and ( p_store is null or can_see_sales(p_store) )
      when 'topdreamer' then ( is_employee_or_above() or is_top_dreamer_person() ) and ( p_store is null or can_see_sales(p_store) )
      else false end
  end;
$$;
grant execute on function can_write_meeting(uuid,uuid,uuid) to authenticated;

-- 見てよいか：部署のシートは「その部署を見られる人」（責任者も入る）。店のときは今までどおり
create or replace function can_view_meeting_note(p_store uuid, p_dept uuid, p_type uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select
    ( p_store is not null and (
        can_see_sales(p_store)
        or ( exists (select 1 from meeting_type t where t.id = p_type and t.ab_view = 'all')
             and exists (select 1 from assignments a
                   where a.person_id = current_person_id() and a.store_id = p_store
                     and a.start_on <= current_date and a.end_on is null) )
      ) )
    or ( p_store is null and p_dept is not null and can_view_department(p_dept) );
$$;
grant execute on function can_view_meeting_note(uuid,uuid,uuid) to authenticated;

-- 次回までにやること → タスク：部署のシートなら部署タスク（作れるのは責任者と本部＝create_task の決まりのまま）
create or replace function add_meeting_todo(p_note uuid, p_text text, p_assignee uuid, p_due date)
returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare v_note meeting_note%rowtype; v_id uuid;
begin
  select * into v_note from meeting_note where id=p_note and tenant_id=current_tenant_id();
  if not found then raise exception 'シートが見つかりません'; end if;
  if not can_write_meeting(v_note.type_id, v_note.store_id, v_note.department_id) then raise exception '権限がありません'; end if;
  if coalesce(btrim(p_text),'')='' then raise exception 'やることを入れてください'; end if;
  if v_note.store_id is null then
    -- 部署のミーティング：部署タスクにする（create_task が「責任者か本部」を確かめる）
    return create_task('department', btrim(p_text), null, p_due, p_assignee, null, v_note.department_id, '[]'::jsonb, null, p_note);
  end if;
  if p_assignee is not null and not is_employee_now(p_assignee) then
    if not exists (select 1 from assignments a where a.person_id=p_assignee and a.store_id=v_note.store_id and a.end_on is null) then
      raise exception '担当はその店の人から選んでください';
    end if;
  end if;
  insert into tasks (tenant_id, kind, title, due_on, assignee_person_id, store_id, created_by, source_meeting_id)
    values (current_tenant_id(), 'store', btrim(p_text), p_due, p_assignee, v_note.store_id, current_person_id(), p_note)
    returning id into v_id;
  return v_id;
end $$;
revoke execute on function add_meeting_todo(uuid,text,uuid,date) from public, anon;
grant execute on function add_meeting_todo(uuid,text,uuid,date) to authenticated;

-- 部署ページ用：前回の部署ミーティング（決まったこと・作ったタスク〇件／△件完了・次回の日時）
create or replace function dept_meeting_summary(p_dept uuid)
returns jsonb language plpgsql stable security definer set search_path=public,pg_temp as $$
declare n meeting_note%rowtype;
begin
  if not can_view_department(p_dept) then raise exception 'この部署は見られません'; end if;
  select * into n from meeting_note where department_id=p_dept and store_id is null and tenant_id=current_tenant_id()
    order by (status='final') desc, held_at desc limit 1;
  if n.id is null then return null; end if;
  return jsonb_build_object('id', n.id, 'held_at', n.held_at, 'status', n.status, 'decisions', n.decisions,
    'next_at', nullif(n.answers->>'next_at',''),
    'tasks', (select count(*) from tasks t where t.source_meeting_id=n.id),
    'tasks_done', (select count(*) from tasks t where t.source_meeting_id=n.id and t.status='done'));
end $$;
comment on function dept_meeting_summary(uuid) is '前回の部署ミーティング（決まったこと・作ったタスクの数と完了の数・次回の日時）';
revoke execute on function dept_meeting_summary(uuid) from public, anon;
grant execute on function dept_meeting_summary(uuid) to authenticated;

-- ========== 9) 部署の予定（カレンダーの対象＝この部署） ==========
create or replace function dept_upcoming_events(p_dept uuid, p_limit int default 2)
returns table(id uuid, title text, starts_at timestamptz, all_day boolean, recur_freq text, location_text text)
language plpgsql stable security definer set search_path=public,pg_temp as $$
begin
  if not can_view_department(p_dept) then raise exception 'この部署は見られません'; end if;
  return query
  select e.id, e.title, e.starts_at, e.all_day, e.recur_freq, e.location_text
  from calendar_events e
  where e.tenant_id=current_tenant_id() and e.status <> 'cancelled'
    and exists (select 1 from calendar_targets t where t.event_id=e.id and t.kind='department' and t.ref_id=p_dept)
    and (e.starts_at >= now() - interval '2 hours' or (e.recur_freq <> 'none' and (e.recur_until is null or e.recur_until >= current_date)))
  order by case when e.starts_at >= now() - interval '2 hours' then 0 else 1 end, e.starts_at
  limit greatest(1, least(coalesce(p_limit,2), 20));
end $$;
comment on function dept_upcoming_events(uuid,int) is 'カレンダーの「対象＝この部署」の予定（これから。くり返しの予定も）';
revoke execute on function dept_upcoming_events(uuid,int) from public, anon;
grant execute on function dept_upcoming_events(uuid,int) to authenticated;

-- ========== 10) 部署ページを1回で ==========
--  部署の仕事のタイルに出す数：recruiting＝面接待ち（応募中）／dept_ideas＝話し合い中の案／tasks＝部署のやること。ほかは数なし。
create or replace function dept_page_summary(p_dept uuid)
returns jsonb language plpgsql stable security definer set search_path=public,pg_temp as $$
declare d departments%rowtype; v jsonb;
begin
  if not can_view_department(p_dept) then raise exception 'この部署は見られません'; end if;
  select * into d from departments where id=p_dept;
  v := jsonb_build_object(
    'id', d.id, 'name', d.name, 'purpose', d.purpose, 'can_manage', dept_can_manage(p_dept),
    'leads', coalesce((select jsonb_agg(pe.display_name order by pe.display_name) from department_leads dl join people pe on pe.id=dl.person_id
                       where dl.department_id=p_dept and dl.end_on is null), '[]'::jsonb),
    'member_count', (select count(*) from dept_members(p_dept)),
    'shortcuts', coalesce((select jsonb_agg(jsonb_build_object('id', s.id, 'label', s.label, 'feature_key', s.feature_key, 'href', s.href,
        'count', case s.feature_key
          when 'recruiting' then case when is_recruiter() then (select count(*) from applications a where a.tenant_id=current_tenant_id() and a.status='applied') end
          when 'dept_ideas' then (select count(*) from department_ideas i where i.department_id=p_dept and i.status='open')
          when 'tasks' then (select count(*) from tasks t where t.kind='department' and t.department_id=p_dept and t.status <> 'done')
          else null end,
        'count_label', case s.feature_key when 'recruiting' then '面接待ち' when 'dept_ideas' then '話し合い中' when 'tasks' then 'やること' else null end)
        order by s.sort_order, s.id) from department_shortcuts s where s.department_id=p_dept), '[]'::jsonb),
    'todo', coalesce((select jsonb_agg(to_jsonb(t)) from dept_task_todo(p_dept, 5) t), '[]'::jsonb),
    'idea_counts', jsonb_build_object(
      'open', (select count(*) from department_ideas where department_id=p_dept and status='open'),
      'decided', (select count(*) from department_ideas where department_id=p_dept and status='decided'),
      'passed', (select count(*) from department_ideas where department_id=p_dept and status='passed')),
    'meeting', dept_meeting_summary(p_dept),
    'events', coalesce((select jsonb_agg(to_jsonb(e)) from dept_upcoming_events(p_dept, 2) e), '[]'::jsonb));
  return v;
end $$;
comment on function dept_page_summary(uuid) is '部署ページの中身を1回で（部署の名前と目的・責任者・メンバー数・部署の仕事と数・やること5件・案の数・前回のミーティング・予定2件）';
revoke execute on function dept_page_summary(uuid) from public, anon;
grant execute on function dept_page_summary(uuid) to authenticated;
