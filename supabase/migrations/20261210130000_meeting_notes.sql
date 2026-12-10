-- 店舗ページ v1：店舗ミーティングシート（meeting_notes）。追加指示書 §3。
--  ・種類ごとに記入・振り返り。種類＝本部が足せる・直せる（ひな形・書ける人・アルバイトへの見せ方）。
--  ・書ける人：社員以上／トップドリーマー以上（種類ごと）。アルバイトへ：見せない／決まったことだけ／全部。
--  ・「次回までにやること」→ 既存の店舗タスク（tasks.source_meeting_id でつなぐ）。
--  ・シートは消せない。直した記録を残す。店だけでなく部署にもつなげられる。
--  判定は DB の関数と RLS で（画面だけで隠さない）。冪等。

-- 1) 種類（ひな形・権限）。本部が会社ごとに設定。
create table if not exists meeting_type (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  code        text not null,
  name        text not null,
  sort_order  integer not null default 0,
  write_scope text not null default 'staff' check (write_scope in ('staff','topdreamer')),  -- 書ける人
  ab_view     text not null default 'none'  check (ab_view in ('none','decisions','all')),  -- アルバイトへの見せ方
  template    jsonb not null default '[]'::jsonb,   -- ひな形 [{key,label}]
  is_active   boolean not null default true,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (tenant_id, code)
);
comment on table meeting_type is 'ミーティングの種類（ひな形・書ける人・アルバイトへの見せ方）。本部が設定';
drop trigger if exists trg_mtype_updated on meeting_type;
create trigger trg_mtype_updated before update on meeting_type for each row execute function set_updated_at();

-- 2) シート本体（消せない）
create table if not exists meeting_note (
  id           uuid primary key default gen_random_uuid(),
  tenant_id    uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  type_id      uuid not null references meeting_type(id) on delete restrict,
  store_id     uuid references stores(id) on delete restrict,
  department_id uuid references departments(id) on delete restrict,
  title        text,
  held_at      timestamptz not null default now(),
  status       text not null default 'draft' check (status in ('draft','final')),
  answers      jsonb not null default '{}'::jsonb,   -- {item_key: 答え}
  decisions    text,                                 -- 決まったこと（アルバイトに「決まったことだけ」見せる用）
  participants jsonb not null default '[]'::jsonb,   -- 参加者 person_id の配列
  created_by   uuid references people(id) on delete set null,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  constraint meeting_note_target_ck check (store_id is not null or department_id is not null)
);
comment on table meeting_note is 'ミーティングシート。店か部署につなぐ。消せない（関数経由のみ）';
create index if not exists idx_mnote_store on meeting_note (tenant_id, store_id, held_at desc);
create index if not exists idx_mnote_type  on meeting_note (tenant_id, type_id, held_at desc);
drop trigger if exists trg_mnote_updated on meeting_note;
create trigger trg_mnote_updated before update on meeting_note for each row execute function set_updated_at();

-- 3) 直した記録
create table if not exists meeting_note_edit (
  id         uuid primary key default gen_random_uuid(),
  tenant_id  uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  note_id    uuid not null references meeting_note(id) on delete cascade,
  edited_by  uuid references people(id) on delete set null,
  edited_at  timestamptz not null default now(),
  snapshot   jsonb not null   -- 直す前の内容（title/answers/decisions/participants/status）
);
comment on table meeting_note_edit is 'ミーティングシートを直した記録（直す前のスナップショット）';
create index if not exists idx_mnedit_note on meeting_note_edit (note_id, edited_at desc);

-- -------------------------------------------------------------
-- 判定関数
-- -------------------------------------------------------------
-- 社員以上か（会社の社員ロール or 本部）
create or replace function is_employee_or_above()
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select is_mas() or exists (
    select 1 from role_grants g
    where g.person_id = current_person_id() and g.role in ('MEM','LEA','AREA')
      and g.start_on <= current_date and g.end_on is null );
$$;
grant execute on function is_employee_or_above() to authenticated;

-- この種類・この店にミーティングを書いてよいか
create or replace function can_write_meeting(p_type uuid, p_store uuid, p_dept uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select
    case (select write_scope from meeting_type where id = p_type and tenant_id = current_tenant_id())
      when 'staff' then
        is_employee_or_above()
        and ( p_store is null or can_see_sales(p_store) )
      when 'topdreamer' then
        ( is_employee_or_above() or is_top_dreamer_person() )
        and ( p_store is null or can_see_sales(p_store) )
      else false
    end;
$$;
grant execute on function can_write_meeting(uuid,uuid,uuid) to authenticated;

-- そのシートを見てよいか（RLS用）：社員以上は can_see_sales、アルバイトは種類が all のとき自店だけ全文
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
    or ( p_dept is not null and (is_mas() or works_dept_as_member(p_dept)) );
$$;
grant execute on function can_view_meeting_note(uuid,uuid,uuid) to authenticated;

-- -------------------------------------------------------------
-- 書き込み関数
-- -------------------------------------------------------------
-- 種類を足す・直す（本部）
create or replace function set_meeting_type(
  p_code text, p_name text, p_sort int, p_write_scope text, p_ab_view text, p_template jsonb, p_active boolean
) returns boolean language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not is_mas() then raise exception '権限がありません'; end if;
  insert into meeting_type (tenant_id, code, name, sort_order, write_scope, ab_view, template, is_active)
    values (current_tenant_id(), p_code, p_name, coalesce(p_sort,0),
            coalesce(p_write_scope,'staff'), coalesce(p_ab_view,'none'),
            coalesce(p_template,'[]'::jsonb), coalesce(p_active,true))
  on conflict (tenant_id, code) do update set
    name=excluded.name, sort_order=excluded.sort_order, write_scope=excluded.write_scope,
    ab_view=excluded.ab_view, template=excluded.template, is_active=excluded.is_active, updated_at=now();
  return true;
end $$;
revoke execute on function set_meeting_type(text,text,int,text,text,jsonb,boolean) from public, anon;
grant execute on function set_meeting_type(text,text,int,text,text,jsonb,boolean) to authenticated;

-- シートを保存（新規/更新）。更新のときは直す前を記録。消す関数は作らない（消せない）。
create or replace function save_meeting_note(
  p_id uuid, p_type uuid, p_store uuid, p_dept uuid, p_title text, p_held_at timestamptz,
  p_status text, p_answers jsonb, p_decisions text, p_participants jsonb
) returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare v_id uuid; v_old meeting_note%rowtype;
begin
  if p_store is null and p_dept is null then raise exception '店か部署を指定してください'; end if;
  if not can_write_meeting(p_type, p_store, p_dept) then raise exception '権限がありません'; end if;

  if p_id is not null then
    select * into v_old from meeting_note where id = p_id and tenant_id = current_tenant_id();
    if not found then raise exception 'そのシートは見つかりません'; end if;
    -- 直す前を記録
    insert into meeting_note_edit (tenant_id, note_id, edited_by, snapshot)
      values (current_tenant_id(), p_id, current_person_id(),
              jsonb_build_object('title',v_old.title,'answers',v_old.answers,'decisions',v_old.decisions,
                                 'participants',v_old.participants,'status',v_old.status,'held_at',v_old.held_at));
    update meeting_note set
      type_id=p_type, store_id=p_store, department_id=p_dept, title=p_title,
      held_at=coalesce(p_held_at, held_at), status=case when p_status='final' then 'final' else 'draft' end,
      answers=coalesce(p_answers,'{}'::jsonb), decisions=p_decisions, participants=coalesce(p_participants,'[]'::jsonb),
      updated_at=now()
    where id=p_id returning id into v_id;
  else
    insert into meeting_note (tenant_id, type_id, store_id, department_id, title, held_at, status, answers, decisions, participants, created_by)
      values (current_tenant_id(), p_type, p_store, p_dept, p_title, coalesce(p_held_at,now()),
              case when p_status='final' then 'final' else 'draft' end,
              coalesce(p_answers,'{}'::jsonb), p_decisions, coalesce(p_participants,'[]'::jsonb), current_person_id())
    returning id into v_id;
  end if;
  return v_id;
end $$;
revoke execute on function save_meeting_note(uuid,uuid,uuid,uuid,text,timestamptz,text,jsonb,text,jsonb) from public, anon;
grant execute on function save_meeting_note(uuid,uuid,uuid,uuid,text,timestamptz,text,jsonb,text,jsonb) to authenticated;

-- アルバイト向け：この店の「決まったこと」だけ（ab_view が all/decisions の種類）
create or replace function meeting_decisions(p_store uuid)
returns table (note_id uuid, type_name text, held_at timestamptz, decisions text)
language sql stable security definer set search_path = public, pg_temp as $$
  select mn.id, mt.name, mn.held_at, mn.decisions
  from meeting_note mn join meeting_type mt on mt.id = mn.type_id
  where mn.tenant_id = current_tenant_id() and mn.store_id = p_store
    and mn.status = 'final' and mt.ab_view in ('all','decisions')
    and ( can_see_sales(p_store)
       or exists (select 1 from assignments a where a.person_id=current_person_id() and a.store_id=p_store
                   and a.start_on<=current_date and a.end_on is null) )
  order by mn.held_at desc;
$$;
grant execute on function meeting_decisions(uuid) to authenticated;

-- -------------------------------------------------------------
-- RLS
-- -------------------------------------------------------------
alter table meeting_type      enable row level security;
alter table meeting_note      enable row level security;
alter table meeting_note_edit enable row level security;

drop policy if exists mtype_sel on meeting_type;
create policy mtype_sel on meeting_type for select to authenticated using (tenant_id = current_tenant_id());

drop policy if exists mnote_sel on meeting_note;
create policy mnote_sel on meeting_note for select to authenticated
  using (tenant_id = current_tenant_id() and can_view_meeting_note(store_id, department_id, type_id));

drop policy if exists mnedit_sel on meeting_note_edit;
create policy mnedit_sel on meeting_note_edit for select to authenticated
  using (tenant_id = current_tenant_id()
     and exists (select 1 from meeting_note mn where mn.id = note_id
          and can_view_meeting_note(mn.store_id, mn.department_id, mn.type_id)));
-- 書き込みは関数（SECURITY DEFINER）だけ。削除ポリシーは作らない＝消せない。

-- -------------------------------------------------------------
-- 種類の初期データ（yellow）。初期値は代表案（2026-12-10）。冪等。
-- -------------------------------------------------------------
insert into meeting_type (tenant_id, code, name, sort_order, write_scope, ab_view, template) values
  ('0000ffff-0000-0000-0000-000000000001','pre_shift','営業前ミーティング',1,'topdreamer','all',
   '[{"key":"goal","label":"今日の目標"},{"key":"reservation","label":"予約状況"},{"key":"caution","label":"注意点"}]'::jsonb),
  ('0000ffff-0000-0000-0000-000000000001','post_shift','営業後ミーティング',2,'topdreamer','all',
   '[{"key":"review","label":"振り返り"},{"key":"good","label":"良かった点"},{"key":"handover","label":"明日への申し送り"}]'::jsonb),
  ('0000ffff-0000-0000-0000-000000000001','store_meeting','店舗ミーティング',3,'staff','decisions',
   '[{"key":"agenda","label":"議題"},{"key":"talked","label":"話したこと"},{"key":"decided","label":"決まったこと"},{"key":"todo","label":"次回までにやること"}]'::jsonb),
  ('0000ffff-0000-0000-0000-000000000001','cast_forum','キャストフォーラム',4,'staff','decisions',
   '[{"key":"agenda","label":"議題"},{"key":"talked","label":"話したこと"},{"key":"decided","label":"決まったこと"},{"key":"todo","label":"次回までにやること"}]'::jsonb),
  ('0000ffff-0000-0000-0000-000000000001','staff_meeting','社員ミーティング',5,'staff','none',
   '[{"key":"agenda","label":"議題"},{"key":"talked","label":"話したこと"},{"key":"decided","label":"決まったこと"},{"key":"todo","label":"次回までにやること"}]'::jsonb)
on conflict (tenant_id, code) do nothing;
