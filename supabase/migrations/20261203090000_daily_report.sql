-- =============================================================
-- DO'reS — 日報 v1（指示書 2026-12-02 / STEP1：表と権限・提出率の関数）
--  正本：yellow-brain 06_system/feature-reviews/daily-report.md、代表決定(2026-12-02/03)
--  要点：
--   ・書く人＝雇用区分が社員（現在 employment_history.kind='employee'）。ランクでは決めない。
--   ・1人1日1件。書く/直すは本人だけ。後から提出は設定日数(初期7)まで。日報は消せない。
--   ・純提出かどうか(on_time)は「初めて出したとき」に決めて日報に保存（後で締切を変えても過去は不変）。
--   ・ひな形の項目は消さず active=false にできる。過去の答えは項目とつながったまま残る。
--   ・直した記録は、営業クオリティ＋全答えを丸ごと(jsonb)残す。
--   ・休みの登録も7日以内まで・いつ誰が登録したか記録・店長/エリア長/本部が見られる。休みにして提出率を上げられない。
--   ・提出率は関数で計算（画面で全件数えない）。時刻は日本時間(Asia/Tokyo)で判定。
--   ・Yリーグの期の区切りは会社ごとの設定（未設定なら期を出さず月だけ）。
--  機能key=daily_report（既に features に登録済み・yellow は hidden のまま）。
-- =============================================================

-- -------------------------------------------------------------
-- 0. 便利関数（日本時間）
-- -------------------------------------------------------------
create or replace function dr_jst_today()
returns date language sql stable as $$ select (now() at time zone 'Asia/Tokyo')::date $$;

-- 書ける人か（雇用区分が社員）。ランクは見ない。
create or replace function is_report_writer(p_person uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select exists (
    select 1 from employment_history e
    where e.person_id = p_person and e.kind = 'employee' and e.end_on is null
  );
$$;
grant execute on function dr_jst_today(), is_report_writer(uuid) to authenticated;

-- -------------------------------------------------------------
-- 1. 設定（会社ごと）
-- -------------------------------------------------------------
create table if not exists daily_report_settings (
  tenant_id            uuid primary key references tenants(id) on delete restrict,
  started_on           date,                       -- 日報を始めた日（提出率の起点。null=まだ数えない）
  deadline_hour        integer not null default 25, -- 締切（25=翌日1時・JST）
  backfill_days        integer not null default 7,  -- 何日前まで書ける/休み登録できる
  yleague_start_date   date,                        -- Yリーグ第1期の始まり（null=期を出さない）
  yleague_period_months integer not null default 4,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now()
);
comment on table daily_report_settings is '日報の会社ごと設定（締切・後から提出の日数・起点・Yリーグの期）';

-- 会社を作ったら設定行を自動で作る＋既存会社に用意
create or replace function dr_ensure_settings_for_tenant()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  insert into daily_report_settings (tenant_id) values (new.id) on conflict (tenant_id) do nothing;
  return new;
end $$;
drop trigger if exists trg_tenant_dr_settings on tenants;
create trigger trg_tenant_dr_settings after insert on tenants
  for each row execute function dr_ensure_settings_for_tenant();
insert into daily_report_settings (tenant_id) select id from tenants on conflict (tenant_id) do nothing;

-- -------------------------------------------------------------
-- 2. ひな形の項目（消さず active=false にできる）
-- -------------------------------------------------------------
create table if not exists daily_report_items (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null references tenants(id) on delete restrict,
  item_key      text not null,                        -- 'good' / 'improve' / 'tomorrow' / 任意
  label         text not null,
  input_type    text not null default 'textarea' check (input_type in ('text','textarea')),
  required      boolean not null default false,
  required_if_low boolean not null default false,     -- 営業クオリティ2以下のとき必須（改善用）
  sort_order    integer not null default 0,
  min_rank_sort integer,                               -- どのランク(sort_order)以上で出すか。null=全員
  active        boolean not null default true,         -- 使わない=false（消さない）
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
comment on table daily_report_items is '日報のひな形の項目。消さず active=false にできる。min_rank_sort=どのランク以上で出すか(null=全員)';
create index if not exists idx_dri_tenant on daily_report_items (tenant_id, sort_order);

-- 全員共通の3項目（営業クオリティは日報の列。ここは文章の3つ）を会社ごとに用意
create or replace function dr_seed_items_for_tenant(p_tenant uuid)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  insert into daily_report_items (tenant_id, item_key, label, input_type, required, required_if_low, sort_order, min_rank_sort)
  select p_tenant, v.k, v.l, 'textarea', v.req, v.rlow, v.so, null
  from (values
    ('good','良かったこと', false, false, 1),
    ('improve','改善すること', false, true, 2),
    ('tomorrow','明日やること', false, false, 3)
  ) as v(k,l,req,rlow,so)
  where not exists (select 1 from daily_report_items i where i.tenant_id=p_tenant and i.item_key=v.k);
end $$;
create or replace function dr_ensure_items_for_tenant()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin perform dr_seed_items_for_tenant(new.id); return new; end $$;
drop trigger if exists trg_tenant_dr_items on tenants;
create trigger trg_tenant_dr_items after insert on tenants
  for each row execute function dr_ensure_items_for_tenant();
do $$ declare t record; begin for t in select id from tenants loop perform dr_seed_items_for_tenant(t.id); end loop; end $$;

-- -------------------------------------------------------------
-- 3. 休みの登録
-- -------------------------------------------------------------
create table if not exists daily_report_days_off (
  id         uuid primary key default gen_random_uuid(),
  tenant_id  uuid not null references tenants(id) on delete restrict,
  person_id  uuid not null references people(id)  on delete restrict,
  off_date   date not null,
  created_by uuid references people(id),
  created_at timestamptz not null default now(),
  unique (tenant_id, person_id, off_date)
);
comment on table daily_report_days_off is '休みの登録（書くべき日から外す）。後から提出と同じ日数まで・誰がいつ登録したか記録';

-- -------------------------------------------------------------
-- 4. 日報（1人1日1件）
-- -------------------------------------------------------------
create table if not exists daily_reports (
  id                uuid primary key default gen_random_uuid(),
  tenant_id         uuid not null references tenants(id) on delete restrict,
  person_id         uuid not null references people(id)  on delete restrict,
  store_id          uuid references stores(id)           on delete restrict,
  report_date       date not null,
  status            text not null default 'draft' check (status in ('draft','submitted')),
  quality           integer check (quality between 1 and 5),
  on_time           boolean,                 -- 純提出か（初回提出時に確定・あとで締切を変えても不変）
  first_submitted_at timestamptz,            -- 初めて出した時刻
  last_edited_at    timestamptz,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  unique (tenant_id, person_id, report_date)
);
comment on table daily_reports is '日報（1人1日1件）。on_time=純提出かを初回提出時に確定して保存。日報は消せない';
create index if not exists idx_dr_person on daily_reports (tenant_id, person_id, report_date);
create index if not exists idx_dr_store  on daily_reports (tenant_id, store_id, report_date);

-- 答え（項目ごと）
create table if not exists daily_report_answers (
  id         uuid primary key default gen_random_uuid(),
  report_id  uuid not null references daily_reports(id)      on delete restrict,
  item_id    uuid not null references daily_report_items(id) on delete restrict,
  value_text text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (report_id, item_id)
);
comment on table daily_report_answers is '日報の答え（ひな形の項目ごと）。項目は消えないので過去の答えはつながったまま残る';

-- 直した記録（営業クオリティ＋全答えを丸ごと）
create table if not exists daily_report_revisions (
  id         uuid primary key default gen_random_uuid(),
  report_id  uuid not null references daily_reports(id) on delete restrict,
  edited_by  uuid references people(id),
  edited_at  timestamptz not null default now(),
  snapshot   jsonb not null                 -- {status,quality,answers:[{item_id,value}...]} の丸ごと（直す前）
);
comment on table daily_report_revisions is '日報を直した記録。直す前の営業クオリティと全答えを丸ごと残す';

-- コメント・既読
create table if not exists daily_report_comments (
  id         uuid primary key default gen_random_uuid(),
  tenant_id  uuid not null references tenants(id)        on delete restrict,
  report_id  uuid not null references daily_reports(id)  on delete restrict,
  author_person_id uuid not null references people(id)   on delete restrict,
  body       text not null,
  created_at timestamptz not null default now()
);
create index if not exists idx_drc_report on daily_report_comments (report_id, created_at);

create table if not exists daily_report_reads (
  report_id uuid not null references daily_reports(id) on delete restrict,
  reader_person_id uuid not null references people(id) on delete restrict,
  read_at   timestamptz not null default now(),
  primary key (report_id, reader_person_id)
);
comment on table daily_report_reads is '日報の既読（誰が開いたか）。書いた本人は誰が読んだか分かる';

-- -------------------------------------------------------------
-- 5. 書く・休みの登録（ルールを DB で守るため関数経由）
-- -------------------------------------------------------------
-- 締切の時刻（JSTの instant）
create or replace function dr_deadline(p_tenant uuid, p_date date)
returns timestamptz language sql stable security definer set search_path = public, pg_temp as $$
  select (p_date::timestamp + (interval '1 hour' * coalesce((select deadline_hour from daily_report_settings where tenant_id=p_tenant),25)))
         at time zone 'Asia/Tokyo';
$$;

-- 日報を保存（下書き or 提出）。1人1日1件・本人だけ・窓の中だけ・休みの日は不可・2以下は改善必須。
create or replace function save_daily_report(
  p_report_date date,
  p_quality integer,
  p_answers jsonb,          -- {"<item_id>":"値", ...}
  p_submit boolean
) returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_person uuid := current_person_id();
  v_tenant uuid := current_tenant_id();
  v_backfill int; v_started date; v_today date := dr_jst_today();
  v_store uuid; v_report daily_reports%rowtype; v_rid uuid;
  v_improve_item uuid; v_improve_val text;
  k text; v text;
begin
  if v_person is null or not is_report_writer(v_person) then raise exception '日報を書けるのは社員だけです'; end if;
  select backfill_days, started_on into v_backfill, v_started from daily_report_settings where tenant_id=v_tenant;
  v_backfill := coalesce(v_backfill,7);
  -- 窓：未来はダメ／今日からbackfill日前まで／起点より前はダメ
  if p_report_date > v_today then raise exception '未来の日付には書けません'; end if;
  if p_report_date < v_today - v_backfill then raise exception '% 日より前は書けません', v_backfill; end if;
  if v_started is not null and p_report_date < v_started then raise exception '日報の開始日より前は書けません'; end if;
  -- 休みの日は書けない
  if exists (select 1 from daily_report_days_off where tenant_id=v_tenant and person_id=v_person and off_date=p_report_date) then
    raise exception 'この日は休みに登録されています'; end if;
  -- 2以下で提出するなら「改善すること」必須
  if p_submit and p_quality is not null and p_quality <= 2 then
    select id into v_improve_item from daily_report_items where tenant_id=v_tenant and item_key='improve' and active limit 1;
    v_improve_val := p_answers->>(v_improve_item::text);
    if v_improve_item is not null and coalesce(btrim(v_improve_val),'')='' then
      raise exception '営業クオリティが2以下のときは「改善すること」を書いてください'; end if;
  end if;
  -- 現在の所属店舗
  select store_id into v_store from assignments
   where person_id=v_person and store_id is not null and end_on is null
   order by case when assignment_type='primary' then 0 else 1 end limit 1;

  select * into v_report from daily_reports where tenant_id=v_tenant and person_id=v_person and report_date=p_report_date;
  if v_report.id is null then
    insert into daily_reports (tenant_id, person_id, store_id, report_date, status, quality, last_edited_at)
      values (v_tenant, v_person, v_store, p_report_date, case when p_submit then 'submitted' else 'draft' end, p_quality, now())
      returning id into v_rid;
  else
    v_rid := v_report.id;
    -- すでに提出済みを直すなら、直す前を丸ごと記録
    if v_report.status='submitted' then
      insert into daily_report_revisions (report_id, edited_by, snapshot)
      values (v_rid, v_person, jsonb_build_object(
        'status', v_report.status, 'quality', v_report.quality,
        'answers', coalesce((select jsonb_agg(jsonb_build_object('item_id',a.item_id,'value',a.value_text)) from daily_report_answers a where a.report_id=v_rid),'[]'::jsonb)));
    end if;
    update daily_reports set
      quality = p_quality,
      store_id = coalesce(v_store, store_id),
      status = case when p_submit then 'submitted' else status end,
      last_edited_at = now(),
      updated_at = now()
    where id=v_rid;
  end if;

  -- 初めて提出するときだけ：純提出(on_time)を確定して保存（以後は不変）
  if p_submit and v_report.first_submitted_at is null and (v_report.id is null or v_report.first_submitted_at is null) then
    update daily_reports set first_submitted_at = now(),
      on_time = (now() <= dr_deadline(v_tenant, p_report_date))
    where id=v_rid and first_submitted_at is null;
  end if;

  -- 答えを保存（項目ごと upsert）
  if p_answers is not null then
    for k, v in select * from jsonb_each_text(p_answers) loop
      if exists (select 1 from daily_report_items i where i.id=k::uuid and i.tenant_id=v_tenant) then
        insert into daily_report_answers (report_id, item_id, value_text) values (v_rid, k::uuid, v)
        on conflict (report_id, item_id) do update set value_text=excluded.value_text, updated_at=now();
      end if;
    end loop;
  end if;
  return v_rid;
end $$;
revoke execute on function save_daily_report(date,integer,jsonb,boolean) from public, anon;
grant execute on function save_daily_report(date,integer,jsonb,boolean) to authenticated;

-- 休みの登録（本人・窓の中・誰がいつを記録）。すでに日報がある日は休みにできない。
create or replace function register_day_off(p_date date, p_on boolean)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare v_person uuid := current_person_id(); v_tenant uuid := current_tenant_id();
        v_backfill int; v_today date := dr_jst_today();
begin
  if v_person is null or not is_report_writer(v_person) then raise exception '社員だけが使えます'; end if;
  select coalesce(backfill_days,7) into v_backfill from daily_report_settings where tenant_id=v_tenant;
  if p_on then
    if p_date > v_today then raise exception '未来は登録できません'; end if;
    if p_date < v_today - v_backfill then raise exception '% 日より前は登録できません', v_backfill; end if;
    if exists (select 1 from daily_reports where tenant_id=v_tenant and person_id=v_person and report_date=p_date and status='submitted') then
      raise exception 'この日はすでに日報を出しています'; end if;
    insert into daily_report_days_off (tenant_id, person_id, off_date, created_by)
      values (v_tenant, v_person, p_date, v_person) on conflict (tenant_id,person_id,off_date) do nothing;
  else
    delete from daily_report_days_off where tenant_id=v_tenant and person_id=v_person and off_date=p_date;
  end if;
end $$;
revoke execute on function register_day_off(date,boolean) from public, anon;
grant execute on function register_day_off(date,boolean) to authenticated;

-- -------------------------------------------------------------
-- 6. 提出率（関数で計算・画面で全件数えない）
--    書くべき日 ＝ 起点以降・今日まで・所属があり・休みでない日
--    純 ＝ そのうち on_time の日報がある日 ／ 結果 ＝ 提出済みの日報がある日
-- -------------------------------------------------------------
create or replace function daily_report_rates(p_person uuid, p_from date, p_to date)
returns table (should_days int, pure_days int, result_days int) language sql stable security definer set search_path = public, pg_temp as $$
  -- 見てよい人の分だけ返す（本人 or 店長=自店/エリア長=担当/本部=全員）。それ以外は0行。
  with s as (select started_on from daily_report_settings where tenant_id=current_tenant_id()),
  days as (
    select d::date as d
    from generate_series(greatest(p_from, coalesce((select started_on from s), p_from)),
                         least(p_to, dr_jst_today()), interval '1 day') g(d)
  ),
  should as (
    select dd.d from days dd
    where exists (
      select 1 from assignments a where a.person_id=p_person and a.store_id is not null
        and a.start_on <= dd.d and (a.end_on is null or a.end_on >= dd.d))
    and not exists (
      select 1 from daily_report_days_off o where o.person_id=p_person and o.off_date=dd.d and o.tenant_id=current_tenant_id())
  )
  select
    (select count(*) from should)::int,
    (select count(*) from should sh join daily_reports r on r.person_id=p_person and r.report_date=sh.d and r.tenant_id=current_tenant_id() and r.on_time is true)::int,
    (select count(*) from should sh join daily_reports r on r.person_id=p_person and r.report_date=sh.d and r.tenant_id=current_tenant_id() and r.status='submitted')::int
  where (p_person = current_person_id() or can_see_person(p_person));
$$;
grant execute on function daily_report_rates(uuid,date,date) to authenticated;

-- 範囲ぶんの提出率を1クエリで（本部=全社/エリア長=担当/店長=自店・見てよい社員だけ）
create or replace function daily_report_rates_scope(p_from date, p_to date, p_store uuid default null)
returns table (person_id uuid, display_name text, store_name text, should_days int, pure_days int, result_days int)
language sql stable security definer set search_path = public, pg_temp as $$
  with days as (
    select d::date as d from generate_series(
      greatest(p_from, coalesce((select started_on from daily_report_settings where tenant_id=current_tenant_id()), p_from)),
      least(p_to, dr_jst_today()), interval '1 day') g(d)
  ),
  ppl as (
    select distinct on (p.id) p.id, p.display_name, s.name as store_name
    from people p
    join employment_history e on e.person_id=p.id and e.kind='employee' and e.end_on is null
    join assignments a on a.person_id=p.id and a.store_id is not null and a.end_on is null
    join stores s on s.id=a.store_id
    where p.tenant_id=current_tenant_id() and p.employment_status<>'resigned'
      and can_see_person(p.id) and (p_store is null or a.store_id=p_store)
    order by p.id, case when a.assignment_type='primary' then 0 else 1 end
  ),
  should as (
    select pp.id pid, dd.d
    from ppl pp cross join days dd
    where exists (select 1 from assignments a where a.person_id=pp.id and a.store_id is not null and a.start_on<=dd.d and (a.end_on is null or a.end_on>=dd.d))
      and not exists (select 1 from daily_report_days_off o where o.person_id=pp.id and o.off_date=dd.d and o.tenant_id=current_tenant_id())
  )
  select pp.id, pp.display_name, pp.store_name,
    (select count(*) from should sh where sh.pid=pp.id)::int,
    (select count(*) from should sh join daily_reports r on r.person_id=pp.id and r.report_date=sh.d and r.tenant_id=current_tenant_id() and r.on_time is true where sh.pid=pp.id)::int,
    (select count(*) from should sh join daily_reports r on r.person_id=pp.id and r.report_date=sh.d and r.tenant_id=current_tenant_id() and r.status='submitted' where sh.pid=pp.id)::int
  from ppl pp
  order by pp.store_name nulls last, pp.display_name;
$$;
grant execute on function daily_report_rates_scope(date,date,uuid) to authenticated;

-- ある日に「まだ出ていない」社員（書くべきなのに提出なし・見てよい範囲だけ）
create or replace function daily_report_not_submitted(p_date date, p_store uuid default null)
returns table (person_id uuid, display_name text, store_name text)
language sql stable security definer set search_path = public, pg_temp as $$
  select distinct on (p.id) p.id, p.display_name, s.name
  from people p
  join employment_history e on e.person_id=p.id and e.kind='employee' and e.end_on is null
  join assignments a on a.person_id=p.id and a.store_id is not null and a.end_on is null and a.start_on<=p_date
  join stores s on s.id=a.store_id
  where p.tenant_id=current_tenant_id() and p.employment_status<>'resigned'
    and can_see_person(p.id) and (p_store is null or a.store_id=p_store)
    and p_date >= coalesce((select started_on from daily_report_settings where tenant_id=current_tenant_id()), p_date)
    and not exists (select 1 from daily_report_days_off o where o.person_id=p.id and o.off_date=p_date and o.tenant_id=current_tenant_id())
    and not exists (select 1 from daily_reports r where r.person_id=p.id and r.report_date=p_date and r.tenant_id=current_tenant_id() and r.status='submitted')
  order by p.id, s.name;
$$;
grant execute on function daily_report_not_submitted(date,uuid) to authenticated;

-- -------------------------------------------------------------
-- 7. RLS
-- -------------------------------------------------------------
alter table daily_report_settings   enable row level security;
alter table daily_report_items       enable row level security;
alter table daily_report_days_off    enable row level security;
alter table daily_reports            enable row level security;
alter table daily_report_answers     enable row level security;
alter table daily_report_revisions   enable row level security;
alter table daily_report_comments    enable row level security;
alter table daily_report_reads       enable row level security;

-- 冪等のため既存ポリシーを落としてから作る
drop policy if exists drs_sel on daily_report_settings;
drop policy if exists drs_upd on daily_report_settings;
drop policy if exists dri_sel on daily_report_items;
drop policy if exists dri_ins on daily_report_items;
drop policy if exists dri_upd on daily_report_items;
drop policy if exists dro_sel on daily_report_days_off;
drop policy if exists dr_sel  on daily_reports;
drop policy if exists dra_sel on daily_report_answers;
drop policy if exists drv_sel on daily_report_revisions;
drop policy if exists drc_sel on daily_report_comments;
drop policy if exists drc_ins on daily_report_comments;
drop policy if exists drc_del on daily_report_comments;
drop policy if exists drr_sel on daily_report_reads;
drop policy if exists drr_ins on daily_report_reads;

-- 設定：会社の人は読める・変更は本部(MAS)のみ
create policy drs_sel on daily_report_settings for select to authenticated using (tenant_id = current_tenant_id());
create policy drs_upd on daily_report_settings for update to authenticated using (tenant_id=current_tenant_id() and is_mas()) with check (tenant_id=current_tenant_id() and is_mas());

-- ひな形：会社の人は読める・変更は本部のみ（消さず active 切替）
create policy dri_sel on daily_report_items for select to authenticated using (tenant_id = current_tenant_id());
create policy dri_ins on daily_report_items for insert to authenticated with check (tenant_id=current_tenant_id() and is_mas());
create policy dri_upd on daily_report_items for update to authenticated using (tenant_id=current_tenant_id() and is_mas()) with check (tenant_id=current_tenant_id() and is_mas());

-- 休み：本人と、見てよい管理者(店長/エリア長/本部)が読める。書き込みは register_day_off 経由のみ（直接ポリシー無し）
create policy dro_sel on daily_report_days_off for select to authenticated
  using (tenant_id=current_tenant_id() and (person_id=current_person_id() or can_see_person(person_id)));

-- 日報：本人と、見てよい管理者が読める。書き込みは save_daily_report 経由のみ（直接ポリシー無し＝消せない・直接書けない）
create policy dr_sel on daily_reports for select to authenticated
  using (tenant_id=current_tenant_id() and (person_id=current_person_id() or can_see_person(person_id)));

-- 答え：その日報が読めるなら読める。書き込みは関数経由のみ
create policy dra_sel on daily_report_answers for select to authenticated
  using (exists (select 1 from daily_reports r where r.id=report_id));

-- 直した記録：その日報が読めるなら読める（作成は関数経由のみ）
create policy drv_sel on daily_report_revisions for select to authenticated
  using (exists (select 1 from daily_reports r where r.id=report_id));

-- コメント：読める人が読める・書ける。消すのは書いた本人か本部
create policy drc_sel on daily_report_comments for select to authenticated
  using (tenant_id=current_tenant_id() and exists (select 1 from daily_reports r where r.id=report_id));
create policy drc_ins on daily_report_comments for insert to authenticated
  with check (tenant_id=current_tenant_id() and author_person_id=current_person_id()
    and exists (select 1 from daily_reports r where r.id=report_id));
create policy drc_del on daily_report_comments for delete to authenticated
  using (tenant_id=current_tenant_id() and (author_person_id=current_person_id() or is_mas()));

-- 既読：その日報が読めるなら、自分の既読を付けられる・読める
create policy drr_sel on daily_report_reads for select to authenticated
  using (exists (select 1 from daily_reports r where r.id=report_id));
create policy drr_ins on daily_report_reads for insert to authenticated
  with check (reader_person_id=current_person_id() and exists (select 1 from daily_reports r where r.id=report_id));
