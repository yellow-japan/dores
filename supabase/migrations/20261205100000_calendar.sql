-- =============================================================
-- DO'reS — カレンダー v1（指示書 2026-12-05 / STEP0 代表確定）
--  正本：yellow-brain 06_system/feature-reviews/calendar.md（4. 代表の答え / 5. 新しい形）
--  STEP0 代表確定（2026-12-05）：
--   ・予定を作れるのは 本部(MAS) だけ。
--   ・対象(見える範囲)は「見るたび判定」＝異動に自動追従。
--     ただし 出欠の集計 と 提出期限→タスク化 は、その操作時点の対象者を固定（抜け落ち防止）。
--   ・Notion の予定は移さない（DO'reS に入れ直す）。
--   ・「知らせ(通知)」の準備関数は今回は入れない。
--  要点（タスク v1 と同じ思想）：
--   ・見える範囲は RLS、書くのは関数経由だけ（直接 insert/update/delete 不可）。予定は消せない。
--   ・対象：全員/店/エリア/部署/役職/ランク/個人 を複数行(OR)で。
--   ・役職の「以上」：MAS≧AREA≧LEA≧MEM。PART/FC は「以上」に混ぜず、指定時だけ対象。
--   ・アルバイト：全員/店/エリア/部署 の対象には含む。役職/ランクは条件一致者だけ。
--   ・繰り返しは「ひな形＋例外(override)」。1回だけ変更・中止はその回だけ。
--   ・資料ファイルは Storage(calendar-files)・会社ごと・予定を見てよい人だけ読める（タスク写真と同じ絞り）。
--   ・スマホ連携(iCal)：本人の購読URLは“ハッシュだけ”保存・止める/作り直し可・退職/停止で無効。
--  機能key=calendar（features に登録済み・yellow は hidden のまま＝tenant_features は触らない）。
--  時刻判定は日本時間：既存 dr_jst_today() を使う。冪等。
-- =============================================================

-- -------------------------------------------------------------
-- 1. 表（※関数が参照するので先に作る）
-- -------------------------------------------------------------

-- 予定の種類と色（会社ごと・本部が増やせる）
create table if not exists calendar_event_types (
  id         uuid primary key default gen_random_uuid(),
  tenant_id  uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  name       text not null,
  color      text not null default '#64748b',   -- 表示色（hex）
  sort_order integer not null default 0,
  is_active  boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
comment on table calendar_event_types is '予定の種類と色（会社ごと・本部が増やせる）。消さず is_active で止める';
create index if not exists idx_caltype_tenant on calendar_event_types (tenant_id, sort_order);
drop trigger if exists trg_caltype_updated on calendar_event_types;
create trigger trg_caltype_updated before update on calendar_event_types for each row execute function set_updated_at();

-- 予定の本体（消せない）
create table if not exists calendar_events (
  id                 uuid primary key default gen_random_uuid(),
  tenant_id          uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  type_id            uuid references calendar_event_types(id) on delete restrict,
  title              text not null,
  body               text,                                   -- メモ
  location_text      text,                                   -- 場所（表示用）
  location_url       text,                                   -- 地図を開くリンク
  meeting_url        text,                                   -- オンライン会議URL
  starts_at          timestamptz not null,
  ends_at            timestamptz,
  all_day            boolean not null default false,
  status             text not null default 'scheduled' check (status in ('scheduled','changed','cancelled')),
  take_attendance    boolean not null default false,
  -- 繰り返し（ひな形）。freq=none は単発
  recur_freq         text not null default 'none' check (recur_freq in ('none','weekly','monthly')),
  recur_interval     integer not null default 1,             -- N週/Nか月ごと
  recur_weekday      integer check (recur_weekday between 0 and 6),   -- 毎週：曜日(0=日)
  recur_monthday     integer check (recur_monthday between 1 and 31), -- 毎月：◯日
  recur_nth          integer check (recur_nth between -1 and 5),      -- 毎月：第◯（-1=最終）
  recur_month_weekday integer check (recur_month_weekday between 0 and 6), -- 毎月：第◯[曜日]
  recur_until        date,                                   -- いつまで繰り返すか
  recur_count        integer,                                -- 何回繰り返すか
  meeting_note_id    uuid,                                   -- 将来：ミーティングノートへのつなぎ（今は空）
  created_by         uuid references people(id) on delete set null,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now()
);
comment on table calendar_events is 'カレンダーの予定（ひな形）。消せない。書く/直すは関数経由だけ。繰り返しの例外は calendar_overrides';
create index if not exists idx_calev_tenant on calendar_events (tenant_id, starts_at);
drop trigger if exists trg_calev_updated on calendar_events;
create trigger trg_calev_updated before update on calendar_events for each row execute function set_updated_at();

-- 対象（1予定に複数行＝OR）
create table if not exists calendar_targets (
  id         uuid primary key default gen_random_uuid(),
  tenant_id  uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  event_id   uuid not null references calendar_events(id) on delete restrict,
  kind       text not null check (kind in ('all','store','area','department','role','rank','person')),
  ref_id     uuid,                                           -- store/area/department/person/rank の対象ID
  role_code  text check (role_code in ('MAS','AREA','LEA','MEM','PART','FC')),
  at_least   boolean not null default false,                 -- 役職/ランクの「以上」
  created_at timestamptz not null default now()
);
comment on table calendar_targets is '予定の対象（全員/店/エリア/部署/役職/ランク/個人。複数行はOR）。見るたび判定に使う';
create index if not exists idx_caltgt_event on calendar_targets (event_id);

-- 繰り返しの例外（その回だけ変更・中止）
create table if not exists calendar_overrides (
  id               uuid primary key default gen_random_uuid(),
  tenant_id        uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  event_id         uuid not null references calendar_events(id) on delete restrict,
  occurrence_date  date not null,                            -- 例外にするその回（JSTの開始日）
  cancelled        boolean not null default false,
  new_starts_at    timestamptz,
  new_ends_at      timestamptz,
  new_location_text text,
  new_location_url  text,
  new_meeting_url   text,
  note             text,
  changed_by       uuid references people(id) on delete set null,
  changed_at       timestamptz not null default now(),
  unique (event_id, occurrence_date)
);
comment on table calendar_overrides is '繰り返しの例外。その回だけ日時/場所を変える・中止する';
create index if not exists idx_calovr_event on calendar_overrides (event_id, occurrence_date);

-- 出欠（回ごと・人ごと。未応答＝「まだ」）
create table if not exists calendar_attendance (
  id              uuid primary key default gen_random_uuid(),
  tenant_id       uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  event_id        uuid not null references calendar_events(id) on delete restrict,
  occurrence_date date not null,
  person_id       uuid not null references people(id) on delete restrict,
  status          text not null check (status in ('yes','no')),
  reason          text,
  responded_at    timestamptz not null default now(),
  unique (event_id, occurrence_date, person_id)
);
comment on table calendar_attendance is '出欠（出る/出ない＋理由任意）。行が無い＝まだ';
create index if not exists idx_calatt_event on calendar_attendance (event_id, occurrence_date);

-- 資料（ファイル or リンク）
create table if not exists calendar_attachments (
  id           uuid primary key default gen_random_uuid(),
  tenant_id    uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  event_id     uuid not null references calendar_events(id) on delete restrict,
  kind         text not null check (kind in ('file','link')),
  title        text not null,
  url          text,                                         -- link のとき
  storage_path text,                                         -- file のとき（calendar-files 内）
  created_by   uuid references people(id) on delete set null,
  created_at   timestamptz not null default now()
);
comment on table calendar_attachments is '予定の資料。file は Storage(calendar-files)・予定を見てよい人だけ読める';
create index if not exists idx_calatt2_event on calendar_attachments (event_id);

-- 変更の記録（いつ・誰が・何を）
create table if not exists calendar_changes (
  id              uuid primary key default gen_random_uuid(),
  tenant_id       uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  event_id        uuid not null references calendar_events(id) on delete restrict,
  occurrence_date date,                                      -- null=ひな形全体の変更
  field           text not null,
  detail          text,
  changed_by      uuid references people(id) on delete set null,
  at              timestamptz not null default now()
);
comment on table calendar_changes is '予定の変更・中止の記録';
create index if not exists idx_calchg_event on calendar_changes (event_id, at);

-- 提出期限→タスクのつながり（二度押しでも重複しない）
create table if not exists calendar_event_tasks (
  id              uuid primary key default gen_random_uuid(),
  tenant_id       uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  event_id        uuid not null references calendar_events(id) on delete restrict,
  occurrence_date date not null,
  person_id       uuid not null references people(id) on delete restrict,
  task_id         uuid not null references tasks(id) on delete restrict,
  created_at      timestamptz not null default now(),
  unique (event_id, occurrence_date, person_id)
);
comment on table calendar_event_tasks is '予定の回×対象者→作った個人タスク。重複作成を防ぐ';
create index if not exists idx_calevtask_event on calendar_event_tasks (event_id, occurrence_date);

-- スマホ連携（iCal）：本人ごとの購読URL。元の値は保存せずハッシュだけ
create table if not exists calendar_ical_tokens (
  id           uuid primary key default gen_random_uuid(),
  tenant_id    uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  person_id    uuid not null references people(id) on delete restrict,
  token_hash   text not null unique,                         -- sha256(raw) の16進。生値は保存しない
  created_at   timestamptz not null default now(),
  revoked_at   timestamptz,
  last_used_at timestamptz
);
comment on table calendar_ical_tokens is 'iCal購読URLの鍵（ハッシュのみ）。止める=revoked_at、作り直し=新規発行で旧を無効';
create index if not exists idx_calical_person on calendar_ical_tokens (tenant_id, person_id);

-- タスクに「どの予定から生まれたか」を足す
alter table tasks add column if not exists source_event_id uuid references calendar_events(id) on delete set null;

-- -------------------------------------------------------------
-- 2. 判定関数（security definer・anon不可）
-- -------------------------------------------------------------

-- 役職のはしご（大きいほど上位）。PART/FC は 0（「以上」には混ぜない）
create or replace function role_rank(p_role text)
returns integer language sql immutable as $$
  select case p_role when 'MAS' then 4 when 'AREA' then 3 when 'LEA' then 2 when 'MEM' then 1 else 0 end;
$$;

-- カレンダーを作れる人（STEP0：本部(MAS)だけ）
create or replace function can_manage_calendar()
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select is_mas();
$$;

-- その人の最新ランクの並び順（小さいほど下位。無ければ null）
create or replace function person_rank_sort(p_person uuid)
returns integer language sql stable security definer set search_path = public, pg_temp as $$
  select r.sort_order
  from rank_history rh join ranks r on r.id=rh.rank_id
  where rh.person_id=p_person
  order by rh.achieved_on desc, rh.created_at desc
  limit 1;
$$;

-- その予定が「今ログインしている人」に見えるか（本部/作成者/対象いずれか）。見るたび判定。
create or replace function calendar_event_visible(p_event uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select is_mas()
    or exists (select 1 from calendar_events e where e.id=p_event and e.created_by=current_person_id())
    or exists (
      select 1 from calendar_targets t where t.event_id=p_event and (
        t.kind='all'
        or (t.kind='person' and t.ref_id=current_person_id())
        or (t.kind='store' and exists (
              select 1 from assignments a where a.person_id=current_person_id() and a.store_id=t.ref_id
                and a.start_on<=current_date and (a.end_on is null or a.end_on>=current_date)))
        or (t.kind='area' and exists (
              select 1 from assignments a join stores s on s.id=a.store_id
              where a.person_id=current_person_id() and s.area_id=t.ref_id
                and a.start_on<=current_date and (a.end_on is null or a.end_on>=current_date)))
        or (t.kind='department' and exists (
              select 1 from assignments a where a.person_id=current_person_id() and a.department_id=t.ref_id
                and a.start_on<=current_date and (a.end_on is null or a.end_on>=current_date)))
        or (t.kind='role' and exists (
              select 1 from role_grants g where g.person_id=current_person_id()
                and g.start_on<=current_date and (g.end_on is null or g.end_on>=current_date)
                and ((t.at_least and role_rank(g.role) >= role_rank(t.role_code)) or (not t.at_least and g.role=t.role_code))))
        or (t.kind='rank' and exists (
              select 1 from ranks tr
              where tr.id=t.ref_id and person_rank_sort(current_person_id()) is not null
                and ((t.at_least and person_rank_sort(current_person_id()) >= tr.sort_order)
                     or (not t.at_least and person_rank_sort(current_person_id()) = tr.sort_order))))
      )
    );
$$;

-- その予定の対象者（在籍中の人）。本部/作成者だけが呼べる（出欠一覧・タスク化で使う＝その時点で固定）。
create or replace function calendar_target_people(p_event uuid)
returns setof uuid language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if not (can_manage_calendar() or exists (select 1 from calendar_events e where e.id=p_event and e.created_by=current_person_id())) then
    raise exception '対象者の一覧を見られるのは本部か作成者だけです';
  end if;
  return query
    select p.id from people p
    where p.tenant_id=current_tenant_id() and p.employment_status<>'resigned'
      and exists (
        select 1 from calendar_targets t where t.event_id=p_event and (
          t.kind='all'
          or (t.kind='person' and t.ref_id=p.id)
          or (t.kind='store' and exists (select 1 from assignments a where a.person_id=p.id and a.store_id=t.ref_id and a.start_on<=current_date and (a.end_on is null or a.end_on>=current_date)))
          or (t.kind='area' and exists (select 1 from assignments a join stores s on s.id=a.store_id where a.person_id=p.id and s.area_id=t.ref_id and a.start_on<=current_date and (a.end_on is null or a.end_on>=current_date)))
          or (t.kind='department' and exists (select 1 from assignments a where a.person_id=p.id and a.department_id=t.ref_id and a.start_on<=current_date and (a.end_on is null or a.end_on>=current_date)))
          or (t.kind='role' and exists (select 1 from role_grants g where g.person_id=p.id and g.start_on<=current_date and (g.end_on is null or g.end_on>=current_date) and ((t.at_least and role_rank(g.role)>=role_rank(t.role_code)) or (not t.at_least and g.role=t.role_code))))
          or (t.kind='rank' and exists (select 1 from ranks tr where tr.id=t.ref_id and person_rank_sort(p.id) is not null and ((t.at_least and person_rank_sort(p.id)>=tr.sort_order) or (not t.at_least and person_rank_sort(p.id)=tr.sort_order))))
        )
      );
end $$;

-- その予定の資料ファイルを読めるか（Storage用）。パス <tenant>/<event>/… の event を見てよい人だけ。
create or replace function calendar_file_visible(p_name text)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select exists (
    select 1 from calendar_events e
    where e.tenant_id=current_tenant_id()
      and e.id = (case when split_part(p_name,'/',2) ~ '^[0-9a-fA-F-]{36}$' then split_part(p_name,'/',2)::uuid end)
      and calendar_event_visible(e.id)
  );
$$;

grant execute on function role_rank(text), can_manage_calendar(), person_rank_sort(uuid),
  calendar_event_visible(uuid), calendar_target_people(uuid), calendar_file_visible(text) to authenticated;

-- -------------------------------------------------------------
-- 3. 種類と色（本部が足す・止める。読むのは全員）
-- -------------------------------------------------------------
-- 既定の種類をまだ無ければ入れる（本部が最初に開いたとき）
create or replace function calendar_seed_default_types()
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare v_tenant uuid := current_tenant_id();
begin
  if not can_manage_calendar() then raise exception '予定の種類を用意できるのは本部だけです'; end if;
  if exists (select 1 from calendar_event_types where tenant_id=v_tenant) then return; end if;
  insert into calendar_event_types (tenant_id, name, color, sort_order) values
    (v_tenant,'会社行事','#2563eb',1),
    (v_tenant,'ミーティング','#059669',2),
    (v_tenant,'提出期限','#dc2626',3),
    (v_tenant,'研修','#7c3aed',4),
    (v_tenant,'店舗イベント','#d97706',5),
    (v_tenant,'新店オープン','#db2777',6);
end $$;
revoke execute on function calendar_seed_default_types() from public, anon;
grant execute on function calendar_seed_default_types() to authenticated;

create or replace function add_event_type(p_name text, p_color text default '#64748b')
returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare v_id uuid; v_n int;
begin
  if not can_manage_calendar() then raise exception '予定の種類を足せるのは本部だけです'; end if;
  if coalesce(btrim(p_name),'')='' then raise exception '名前を入れてください'; end if;
  select coalesce(max(sort_order),0)+1 into v_n from calendar_event_types where tenant_id=current_tenant_id();
  insert into calendar_event_types (tenant_id, name, color, sort_order)
    values (current_tenant_id(), btrim(p_name), coalesce(nullif(btrim(p_color),''),'#64748b'), v_n)
    returning id into v_id;
  return v_id;
end $$;
revoke execute on function add_event_type(text,text) from public, anon;
grant execute on function add_event_type(text,text) to authenticated;

create or replace function update_event_type(p_type uuid, p_name text, p_color text, p_active boolean default true)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not can_manage_calendar() then raise exception '予定の種類を直せるのは本部だけです'; end if;
  update calendar_event_types set
    name = coalesce(nullif(btrim(p_name),''), name),
    color = coalesce(nullif(btrim(p_color),''), color),
    is_active = p_active, updated_at = now()
  where id=p_type and tenant_id=current_tenant_id();
end $$;
revoke execute on function update_event_type(uuid,text,text,boolean) from public, anon;
grant execute on function update_event_type(uuid,text,text,boolean) to authenticated;

-- -------------------------------------------------------------
-- 4. 予定を作る・直す・中止する・例外（本部だけ・関数経由）
-- -------------------------------------------------------------
-- 対象(jsonb配列)を入れ直す内部処理
create or replace function calendar_apply_targets(p_event uuid, p_targets jsonb)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare v jsonb; v_kind text; v_ref uuid; v_role text; v_least boolean;
begin
  delete from calendar_targets where event_id=p_event;
  if p_targets is null then return; end if;
  for v in select jsonb_array_elements(p_targets) loop
    v_kind := v->>'kind';
    v_ref  := nullif(v->>'ref_id','')::uuid;
    v_role := nullif(v->>'role_code','');
    v_least := coalesce((v->>'at_least')::boolean, false);
    if v_kind not in ('all','store','area','department','role','rank','person') then raise exception '対象の種類が不正です: %', v_kind; end if;
    if v_kind in ('store','area','department','person','rank') and v_ref is null then raise exception '対象(%)のIDがありません', v_kind; end if;
    if v_kind='role' and v_role is null then raise exception '役職の対象がありません'; end if;
    insert into calendar_targets (tenant_id, event_id, kind, ref_id, role_code, at_least)
      values (current_tenant_id(), p_event, v_kind, v_ref, v_role, v_least);
  end loop;
end $$;

create or replace function create_event(
  p_type uuid,
  p_title text,
  p_starts timestamptz,
  p_ends timestamptz default null,
  p_all_day boolean default false,
  p_body text default null,
  p_location_text text default null,
  p_location_url text default null,
  p_meeting_url text default null,
  p_take_attendance boolean default false,
  p_recur jsonb default null,
  p_targets jsonb default '[]'::jsonb
) returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare v_id uuid; v_tenant uuid := current_tenant_id();
begin
  if not can_manage_calendar() then raise exception '予定を作れるのは本部だけです'; end if;
  if coalesce(btrim(p_title),'')='' then raise exception 'タイトルを入れてください'; end if;
  if p_starts is null then raise exception '開始日時を入れてください'; end if;
  if p_type is not null and not exists (select 1 from calendar_event_types where id=p_type and tenant_id=v_tenant) then raise exception '予定の種類が不正です'; end if;

  insert into calendar_events (tenant_id, type_id, title, body, location_text, location_url, meeting_url,
      starts_at, ends_at, all_day, take_attendance,
      recur_freq, recur_interval, recur_weekday, recur_monthday, recur_nth, recur_month_weekday, recur_until, recur_count,
      created_by)
  values (v_tenant, p_type, btrim(p_title), nullif(btrim(coalesce(p_body,'')),''),
      nullif(btrim(coalesce(p_location_text,'')),''), nullif(btrim(coalesce(p_location_url,'')),''), nullif(btrim(coalesce(p_meeting_url,'')),''),
      p_starts, p_ends, coalesce(p_all_day,false), coalesce(p_take_attendance,false),
      coalesce(p_recur->>'freq','none'),
      coalesce((p_recur->>'interval')::int,1),
      nullif(p_recur->>'weekday','')::int,
      nullif(p_recur->>'monthday','')::int,
      nullif(p_recur->>'nth','')::int,
      nullif(p_recur->>'month_weekday','')::int,
      nullif(p_recur->>'until','')::date,
      nullif(p_recur->>'count','')::int,
      current_person_id())
  returning id into v_id;

  perform calendar_apply_targets(v_id, p_targets);
  return v_id;
end $$;
revoke execute on function create_event(uuid,text,timestamptz,timestamptz,boolean,text,text,text,text,boolean,jsonb,jsonb) from public, anon;
grant execute on function create_event(uuid,text,timestamptz,timestamptz,boolean,text,text,text,text,boolean,jsonb,jsonb) to authenticated;

-- 予定の中身を直す（日時・場所が変わったら「変更あり」にして記録）
create or replace function update_event(
  p_event uuid,
  p_type uuid,
  p_title text,
  p_starts timestamptz,
  p_ends timestamptz,
  p_all_day boolean,
  p_body text,
  p_location_text text,
  p_location_url text,
  p_meeting_url text,
  p_take_attendance boolean
) returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare v_old calendar_events%rowtype; v_changed boolean := false;
begin
  if not can_manage_calendar() then raise exception '予定を直せるのは本部だけです'; end if;
  select * into v_old from calendar_events where id=p_event and tenant_id=current_tenant_id();
  if v_old.id is null then raise exception '予定が見つかりません'; end if;
  if coalesce(btrim(p_title),'')='' then raise exception 'タイトルを入れてください'; end if;
  if v_old.starts_at is distinct from p_starts or v_old.ends_at is distinct from p_ends
     or coalesce(v_old.location_text,'') is distinct from coalesce(nullif(btrim(coalesce(p_location_text,'')),''),'')
     or coalesce(v_old.location_url,'') is distinct from coalesce(nullif(btrim(coalesce(p_location_url,'')),''),'') then
    v_changed := true;
  end if;
  update calendar_events set
    type_id = p_type, title = btrim(p_title),
    body = nullif(btrim(coalesce(p_body,'')),''),
    location_text = nullif(btrim(coalesce(p_location_text,'')),''),
    location_url = nullif(btrim(coalesce(p_location_url,'')),''),
    meeting_url = nullif(btrim(coalesce(p_meeting_url,'')),''),
    starts_at = p_starts, ends_at = p_ends, all_day = coalesce(p_all_day,false),
    take_attendance = coalesce(p_take_attendance,false),
    status = case when status='cancelled' then 'cancelled' when v_changed then 'changed' else status end,
    updated_at = now()
  where id=p_event;
  if v_changed then
    insert into calendar_changes (tenant_id, event_id, field, detail, changed_by)
      values (current_tenant_id(), p_event, '日時・場所', '予定の日時または場所が変更されました', current_person_id());
  end if;
end $$;
revoke execute on function update_event(uuid,uuid,text,timestamptz,timestamptz,boolean,text,text,text,text,boolean) from public, anon;
grant execute on function update_event(uuid,uuid,text,timestamptz,timestamptz,boolean,text,text,text,text,boolean) to authenticated;

-- 対象を入れ直す（本部）
create or replace function set_event_targets(p_event uuid, p_targets jsonb)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not can_manage_calendar() then raise exception '対象を直せるのは本部だけです'; end if;
  if not exists (select 1 from calendar_events where id=p_event and tenant_id=current_tenant_id()) then raise exception '予定が見つかりません'; end if;
  perform calendar_apply_targets(p_event, p_targets);
end $$;
revoke execute on function set_event_targets(uuid,jsonb) from public, anon;
grant execute on function set_event_targets(uuid,jsonb) to authenticated;

-- 予定を中止（消さずに残す）
create or replace function cancel_event(p_event uuid, p_reason text default null)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not can_manage_calendar() then raise exception '予定を中止できるのは本部だけです'; end if;
  update calendar_events set status='cancelled', updated_at=now()
    where id=p_event and tenant_id=current_tenant_id();
  if not found then raise exception '予定が見つかりません'; end if;
  insert into calendar_changes (tenant_id, event_id, field, detail, changed_by)
    values (current_tenant_id(), p_event, '中止', nullif(btrim(coalesce(p_reason,'')),''), current_person_id());
end $$;
revoke execute on function cancel_event(uuid,text) from public, anon;
grant execute on function cancel_event(uuid,text) to authenticated;

-- 繰り返しの1回だけ 変更/中止
create or replace function override_occurrence(
  p_event uuid, p_occurrence_date date,
  p_cancel boolean default false,
  p_new_starts timestamptz default null, p_new_ends timestamptz default null,
  p_new_location_text text default null, p_new_location_url text default null, p_new_meeting_url text default null,
  p_note text default null
) returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not can_manage_calendar() then raise exception 'この操作ができるのは本部だけです'; end if;
  if not exists (select 1 from calendar_events where id=p_event and tenant_id=current_tenant_id()) then raise exception '予定が見つかりません'; end if;
  insert into calendar_overrides (tenant_id, event_id, occurrence_date, cancelled, new_starts_at, new_ends_at,
      new_location_text, new_location_url, new_meeting_url, note, changed_by)
    values (current_tenant_id(), p_event, p_occurrence_date, coalesce(p_cancel,false), p_new_starts, p_new_ends,
      nullif(btrim(coalesce(p_new_location_text,'')),''), nullif(btrim(coalesce(p_new_location_url,'')),''), nullif(btrim(coalesce(p_new_meeting_url,'')),''),
      nullif(btrim(coalesce(p_note,'')),''), current_person_id())
  on conflict (event_id, occurrence_date) do update set
    cancelled=excluded.cancelled, new_starts_at=excluded.new_starts_at, new_ends_at=excluded.new_ends_at,
    new_location_text=excluded.new_location_text, new_location_url=excluded.new_location_url, new_meeting_url=excluded.new_meeting_url,
    note=excluded.note, changed_by=excluded.changed_by, changed_at=now();
  insert into calendar_changes (tenant_id, event_id, occurrence_date, field, detail, changed_by)
    values (current_tenant_id(), p_event, p_occurrence_date, case when p_cancel then 'その回を中止' else 'その回を変更' end, nullif(btrim(coalesce(p_note,'')),''), current_person_id());
end $$;
revoke execute on function override_occurrence(uuid,date,boolean,timestamptz,timestamptz,text,text,text,text) from public, anon;
grant execute on function override_occurrence(uuid,date,boolean,timestamptz,timestamptz,text,text,text,text) to authenticated;

-- 資料を足す（本部）
create or replace function add_event_attachment(p_event uuid, p_kind text, p_title text, p_url text default null, p_path text default null)
returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare v_id uuid;
begin
  if not can_manage_calendar() then raise exception '資料を足せるのは本部だけです'; end if;
  if p_kind not in ('file','link') then raise exception '資料の種類が不正です'; end if;
  if coalesce(btrim(p_title),'')='' then raise exception '資料の名前を入れてください'; end if;
  if p_kind='link' and coalesce(btrim(coalesce(p_url,'')),'')='' then raise exception 'リンクのURLを入れてください'; end if;
  if p_kind='file' and coalesce(btrim(coalesce(p_path,'')),'')='' then raise exception 'ファイルの置き場がありません'; end if;
  insert into calendar_attachments (tenant_id, event_id, kind, title, url, storage_path, created_by)
    values (current_tenant_id(), p_event, p_kind, btrim(p_title), nullif(btrim(coalesce(p_url,'')),''), nullif(btrim(coalesce(p_path,'')),''), current_person_id())
    returning id into v_id;
  return v_id;
end $$;
revoke execute on function add_event_attachment(uuid,text,text,text,text) from public, anon;
grant execute on function add_event_attachment(uuid,text,text,text,text) to authenticated;

-- -------------------------------------------------------------
-- 5. 出欠（対象者が返事。本部/作成者が一覧を見る）
-- -------------------------------------------------------------
create or replace function respond_attendance(p_event uuid, p_occurrence_date date, p_status text, p_reason text default null)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare v_me uuid := current_person_id();
begin
  if v_me is null then raise exception 'ログインしてください'; end if;
  if p_status not in ('yes','no') then raise exception '出欠が不正です'; end if;
  if not exists (select 1 from calendar_events e where e.id=p_event and e.take_attendance) then raise exception 'この予定は出欠をとりません'; end if;
  if not calendar_event_visible(p_event) then raise exception 'この予定の対象ではありません'; end if;
  insert into calendar_attendance (tenant_id, event_id, occurrence_date, person_id, status, reason)
    values (current_tenant_id(), p_event, p_occurrence_date, v_me, p_status, nullif(btrim(coalesce(p_reason,'')),''))
  on conflict (event_id, occurrence_date, person_id) do update set
    status=excluded.status, reason=excluded.reason, responded_at=now();
end $$;
revoke execute on function respond_attendance(uuid,date,text,text) from public, anon;
grant execute on function respond_attendance(uuid,date,text,text) to authenticated;

-- -------------------------------------------------------------
-- 6. 提出期限→タスク化（対象者のうち社員に個人タスク。二度押しでも重複しない）
-- -------------------------------------------------------------
create or replace function calendar_make_tasks(p_event uuid, p_occurrence_date date)
returns integer language plpgsql security definer set search_path = public, pg_temp as $$
declare v_ev calendar_events%rowtype; v_p uuid; v_task uuid; v_made int := 0; v_title text;
begin
  if not can_manage_calendar() then raise exception 'タスク化できるのは本部だけです'; end if;
  select * into v_ev from calendar_events where id=p_event and tenant_id=current_tenant_id();
  if v_ev.id is null then raise exception '予定が見つかりません'; end if;
  v_title := '【提出】'||v_ev.title;
  for v_p in select ct.id from calendar_target_people(p_event) ct(id) loop
    -- 既に作ってあれば飛ばす（重複しない）
    if exists (select 1 from calendar_event_tasks where event_id=p_event and occurrence_date=p_occurrence_date and person_id=v_p) then
      continue;
    end if;
    -- アルバイトはタスクを持てない（v1）。社員だけ作る
    if not is_employee_now(v_p) then continue; end if;
    insert into tasks (tenant_id, kind, title, due_on, assignee_person_id, created_by, source_event_id)
      values (current_tenant_id(), 'personal', v_title, p_occurrence_date, v_p, current_person_id(), p_event)
      returning id into v_task;
    insert into calendar_event_tasks (tenant_id, event_id, occurrence_date, person_id, task_id)
      values (current_tenant_id(), p_event, p_occurrence_date, v_p, v_task)
      on conflict (event_id, occurrence_date, person_id) do nothing;
    v_made := v_made + 1;
  end loop;
  return v_made;
end $$;
revoke execute on function calendar_make_tasks(uuid,date) from public, anon;
grant execute on function calendar_make_tasks(uuid,date) to authenticated;

-- -------------------------------------------------------------
-- 7. iCal（本人の購読URL。ハッシュのみ保存・止める/作り直し・退職で無効）
-- -------------------------------------------------------------
-- 発行：生のトークンを1回だけ返す。既存は無効にする（＝作り直し）
create or replace function issue_ical_token()
returns text language plpgsql security definer set search_path = public, pg_temp as $$
declare v_me uuid := current_person_id(); v_raw text; v_hash text;
begin
  if v_me is null then raise exception 'ログインしてください'; end if;
  update calendar_ical_tokens set revoked_at=now() where person_id=v_me and revoked_at is null;
  v_raw := replace(gen_random_uuid()::text,'-','') || replace(gen_random_uuid()::text,'-','');
  v_hash := encode(sha256(convert_to(v_raw,'UTF8')),'hex');
  insert into calendar_ical_tokens (tenant_id, person_id, token_hash) values (current_tenant_id(), v_me, v_hash);
  return v_raw;
end $$;
revoke execute on function issue_ical_token() from public, anon;
grant execute on function issue_ical_token() to authenticated;

create or replace function revoke_ical_token()
returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if current_person_id() is null then raise exception 'ログインしてください'; end if;
  update calendar_ical_tokens set revoked_at=now() where person_id=current_person_id() and revoked_at is null;
end $$;
revoke execute on function revoke_ical_token() from public, anon;
grant execute on function revoke_ical_token() to authenticated;

-- iCal本文のためのデータ。サーバ(API route)が service_role で呼ぶ。
--  トークン有効＆本人が在籍のときだけ、その人が見てよい予定(ひな形＋例外)を返す。メモ・資料は返さない。
create or replace function ical_feed(p_token_hash text)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare v_tok calendar_ical_tokens%rowtype; v_person people%rowtype; v_events jsonb; v_overrides jsonb;
begin
  select * into v_tok from calendar_ical_tokens where token_hash=p_token_hash and revoked_at is null;
  if v_tok.id is null then return null; end if;
  select * into v_person from people where id=v_tok.person_id;
  if v_person.id is null or v_person.employment_status='resigned' then return null; end if;

  update calendar_ical_tokens set last_used_at=now() where id=v_tok.id;

  -- その人が対象の予定（中止含む＝カレンダー側で「中止」を出せるように）。メモ/資料は出さない。
  select coalesce(jsonb_agg(to_jsonb(x)),'[]'::jsonb) into v_events from (
    select e.id, e.title, e.location_text, e.starts_at, e.ends_at, e.all_day, e.status,
           e.recur_freq, e.recur_interval, e.recur_weekday, e.recur_monthday, e.recur_nth, e.recur_month_weekday, e.recur_until, e.recur_count,
           ty.name as type_name
    from calendar_events e left join calendar_event_types ty on ty.id=e.type_id
    where e.tenant_id=v_tok.tenant_id
      and (
        is_target_for_person(e.id, v_person.id)
      )
  ) x;

  select coalesce(jsonb_agg(to_jsonb(o)),'[]'::jsonb) into v_overrides from (
    select ov.event_id, ov.occurrence_date, ov.cancelled, ov.new_starts_at, ov.new_ends_at, ov.new_location_text
    from calendar_overrides ov join calendar_events e on e.id=ov.event_id
    where e.tenant_id=v_tok.tenant_id and is_target_for_person(e.id, v_person.id)
  ) o;

  return jsonb_build_object('person_name', v_person.display_name, 'events', v_events, 'overrides', v_overrides);
end $$;
-- iCalのURLはログイン無し（Apple/Google のサーバ）から叩かれるため anon から呼べる。
-- definer＋トークン検証なので、正しい購読URL(=合言葉)を知る人の分だけ返る。service_role キーは使わない。
grant execute on function ical_feed(text) to anon, authenticated;

-- ある予定が、ある人（指定）に見えるか。iCal/集計の内部用。
create or replace function is_target_for_person(p_event uuid, p_person uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from calendar_events e where e.id=p_event and e.created_by=p_person)
    or exists (
      select 1 from calendar_targets t where t.event_id=p_event and (
        t.kind='all'
        or (t.kind='person' and t.ref_id=p_person)
        or (t.kind='store' and exists (select 1 from assignments a where a.person_id=p_person and a.store_id=t.ref_id and a.start_on<=current_date and (a.end_on is null or a.end_on>=current_date)))
        or (t.kind='area' and exists (select 1 from assignments a join stores s on s.id=a.store_id where a.person_id=p_person and s.area_id=t.ref_id and a.start_on<=current_date and (a.end_on is null or a.end_on>=current_date)))
        or (t.kind='department' and exists (select 1 from assignments a where a.person_id=p_person and a.department_id=t.ref_id and a.start_on<=current_date and (a.end_on is null or a.end_on>=current_date)))
        or (t.kind='role' and exists (select 1 from role_grants g where g.person_id=p_person and g.start_on<=current_date and (g.end_on is null or g.end_on>=current_date) and ((t.at_least and role_rank(g.role)>=role_rank(t.role_code)) or (not t.at_least and g.role=t.role_code))))
        or (t.kind='rank' and exists (select 1 from ranks tr where tr.id=t.ref_id and person_rank_sort(p_person) is not null and ((t.at_least and person_rank_sort(p_person)>=tr.sort_order) or (not t.at_least and person_rank_sort(p_person)=tr.sort_order))))
      )
    );
$$;
grant execute on function is_target_for_person(uuid,uuid) to authenticated, service_role;

-- -------------------------------------------------------------
-- 8. RLS（select だけ。書く/消すは関数経由。予定は消せない）
-- -------------------------------------------------------------
alter table calendar_event_types enable row level security;
alter table calendar_events      enable row level security;
alter table calendar_targets     enable row level security;
alter table calendar_overrides   enable row level security;
alter table calendar_attendance  enable row level security;
alter table calendar_attachments enable row level security;
alter table calendar_changes     enable row level security;
alter table calendar_event_tasks enable row level security;
alter table calendar_ical_tokens enable row level security;

drop policy if exists caltype_sel on calendar_event_types;
drop policy if exists calev_sel on calendar_events;
drop policy if exists caltgt_sel on calendar_targets;
drop policy if exists calovr_sel on calendar_overrides;
drop policy if exists calatt_sel on calendar_attendance;
drop policy if exists calatc_sel on calendar_attachments;
drop policy if exists calchg_sel on calendar_changes;
drop policy if exists calevtask_sel on calendar_event_tasks;
drop policy if exists calical_sel on calendar_ical_tokens;

-- 種類は自社の全員が読める（色・名前の表示用）
create policy caltype_sel on calendar_event_types for select to authenticated
  using (tenant_id=current_tenant_id());

-- 予定：見るたび判定（本部/作成者/対象）
create policy calev_sel on calendar_events for select to authenticated
  using (tenant_id=current_tenant_id() and calendar_event_visible(id));

-- 子表：親の予定が見えるなら見える
create policy caltgt_sel on calendar_targets for select to authenticated
  using (exists (select 1 from calendar_events e where e.id=calendar_targets.event_id));
create policy calovr_sel on calendar_overrides for select to authenticated
  using (exists (select 1 from calendar_events e where e.id=calendar_overrides.event_id));
create policy calatc_sel on calendar_attachments for select to authenticated
  using (exists (select 1 from calendar_events e where e.id=calendar_attachments.event_id));
create policy calchg_sel on calendar_changes for select to authenticated
  using (exists (select 1 from calendar_events e where e.id=calendar_changes.event_id));
create policy calevtask_sel on calendar_event_tasks for select to authenticated
  using (exists (select 1 from calendar_events e where e.id=calendar_event_tasks.event_id));

-- 出欠：本部・作成者は全員分、ほかは自分の分だけ
create policy calatt_sel on calendar_attendance for select to authenticated
  using (
    person_id=current_person_id()
    or exists (select 1 from calendar_events e where e.id=calendar_attendance.event_id and (is_mas() or e.created_by=current_person_id()))
  );

-- iCalの鍵：本人だけ（ハッシュしか入っていない）
create policy calical_sel on calendar_ical_tokens for select to authenticated
  using (person_id=current_person_id());

-- -------------------------------------------------------------
-- 9. 資料ファイルの置き場（Storage: calendar-files・会社ごと・見てよい人だけ）
--    パスの約束：<tenant_id>/<event_id>/<ファイル>
-- -------------------------------------------------------------
insert into storage.buckets (id, name, public) values ('calendar-files','calendar-files',false)
on conflict (id) do nothing;

drop policy if exists calendar_files_sel on storage.objects;
drop policy if exists calendar_files_ins on storage.objects;
create policy calendar_files_sel on storage.objects for select to authenticated
  using (bucket_id='calendar-files' and name like current_tenant_id()::text || '/%' and calendar_file_visible(name));
create policy calendar_files_ins on storage.objects for insert to authenticated
  with check (bucket_id='calendar-files' and name like current_tenant_id()::text || '/%' and can_manage_calendar());
