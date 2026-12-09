-- ダイニーの店舗別売上CSVの取り込み（店舗ページの土台）。
--  ・日ごと/店ごとの売上（1店1日1行・入れ直しは上書き）
--  ・ダイニー店名 → DO'reS店 の対応表（本部が作る・知らない店名は保留）
--  ・取り込みの記録（ファイルごと・保留行・結果・カレンダー用）
--  ・会社ごとのDrive設定（フォルダID）
--  ・見える範囲（§6）：アルバイト=不可／トップドリーマー=自店／社員・店長・SV・本部=全店／FC=自社のFC店
--  書き込みは取り込み関数だけ（直接 insert/update/delete は不可）。冪等。

-- 0) ランクに「トップドリーマー（アルバイトリーダー）」の印
alter table ranks add column if not exists is_top_dreamer boolean not null default false;
comment on column ranks.is_top_dreamer is 'このランクはトップドリーマー（アルバイトリーダー）＝自店の売上を見られる';

-- 1) 日ごと・店ごとの売上（税抜）。1店1日1行。
create table if not exists store_daily_sales (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null references tenants(id)   on delete restrict default current_tenant_id(),
  company_id    uuid not null references companies(id) on delete restrict,
  store_id      uuid not null references stores(id)    on delete restrict,
  business_date date not null,
  net_sales     numeric,   -- 売上（税抜）
  guests        integer,   -- 客数
  checkin_rate  numeric,   -- 客チェックイン率（0〜1）
  repeater_rate numeric,   -- リピーター比率（0〜1）
  avg_spend     numeric,   -- 客単価
  sales_target  numeric,   -- 売上目標（今は空のことが多い）
  target_rate   numeric,   -- 目標達成率（0〜1）
  target_diff   numeric,   -- 売上目標差分
  lunch_sales   numeric, lunch_guests  integer, lunch_avg  numeric,
  dinner_sales  numeric, dinner_guests integer, dinner_avg numeric,
  source_file    text,            -- どのファイルから入ったか
  source_file_id text,            -- Driveのファイルid（手動はnull）
  imported_at    timestamptz not null default now(),
  imported_by    uuid references people(id) on delete set null,  -- 自動取り込みはnull
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  unique (tenant_id, store_id, business_date)
);
comment on table store_daily_sales is 'ダイニー日次売上（税抜）。1店1日1行。入れ直しは上書き。書き込みは取り込み関数だけ';
create index if not exists idx_sds_store_date on store_daily_sales (tenant_id, store_id, business_date);
create index if not exists idx_sds_date on store_daily_sales (tenant_id, business_date);
drop trigger if exists trg_sds_updated on store_daily_sales;
create trigger trg_sds_updated before update on store_daily_sales for each row execute function set_updated_at();

-- 2) ダイニー店名 → DO'reS店 の対応表（本部が作る）
create table if not exists dinii_store_map (
  id         uuid primary key default gen_random_uuid(),
  tenant_id  uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  dinii_name text not null,                                 -- 生の店名（CSVの表記のまま）
  store_id   uuid not null references stores(id) on delete restrict,
  created_by uuid references people(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id, dinii_name)
);
comment on table dinii_store_map is 'ダイニーの店名→店の対応表。無い店名の行は取り込まず保留';
drop trigger if exists trg_dsm_updated on dinii_store_map;
create trigger trg_dsm_updated before update on dinii_store_map for each row execute function set_updated_at();

-- 3) 取り込みの記録（ファイルごと）
create table if not exists sales_import_log (
  id             uuid primary key default gen_random_uuid(),
  tenant_id      uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  source_file    text not null,
  source_file_id text,                 -- Driveのファイルid（手動はnull）
  period_from    date, period_to date,
  status         text not null check (status in ('success','partial','failed','skipped')),
  imported_count integer not null default 0,
  held_rows      jsonb not null default '[]'::jsonb,   -- 知らない店名などの保留行
  note           text,
  source         text not null default 'manual' check (source in ('auto','manual','backfill')),
  imported_by    uuid references people(id) on delete set null,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);
comment on table sales_import_log is 'CSV取り込みの記録。ファイルごとに結果・保留行。カレンダーの素';
create index if not exists idx_sil_tenant on sales_import_log (tenant_id, created_at desc);
-- 同じDriveファイルは1行にまとめる（再取り込みは上書き）。手動(file_id無し)は毎回1行。
create unique index if not exists uq_sil_fileid on sales_import_log (tenant_id, source_file_id) where source_file_id is not null;
drop trigger if exists trg_sil_updated on sales_import_log;
create trigger trg_sil_updated before update on sales_import_log for each row execute function set_updated_at();

-- 4) 会社ごとのDrive設定（フォルダID）
create table if not exists sales_import_config (
  tenant_id      uuid primary key references tenants(id) on delete cascade,
  drive_folder_id text,
  enabled        boolean not null default false,
  updated_at     timestamptz not null default now()
);
comment on table sales_import_config is '会社ごとのダイニーCSV自動取り込み設定（Driveフォルダ）';

-- -------------------------------------------------------------
-- 判定関数
-- -------------------------------------------------------------
-- 店名を突き合わせ用に正規化（空白・全角空白を除いて小文字化）
create or replace function normalize_store_name(p text)
returns text language sql immutable set search_path = public, pg_temp as $$
  select lower(regexp_replace(coalesce(p,''), '[[:space:]　]+', '', 'g'));
$$;
grant execute on function normalize_store_name(text) to authenticated, service_role;

-- 今トップドリーマー（アルバイト＆最新ランクが top_dreamer）か
create or replace function is_top_dreamer_person()
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select exists (
    select 1 from role_grants g
    where g.person_id = current_person_id() and g.role = 'PART'
      and g.start_on <= current_date and g.end_on is null
  ) and exists (
    select 1 from rank_history rh join ranks r on r.id = rh.rank_id
    where rh.person_id = current_person_id() and r.is_top_dreamer
      and rh.achieved_on = (select max(achieved_on) from rank_history where person_id = current_person_id())
  );
$$;
grant execute on function is_top_dreamer_person() to authenticated;

-- 売上を見てよいか（§6）
create or replace function can_see_sales(p_store_id uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select
    is_mas()
    or exists ( -- 社員(MEM)・店長(LEA)・スーパーバイザー(AREA)＝全店
      select 1 from role_grants g
      where g.person_id = current_person_id() and g.role in ('MEM','LEA','AREA')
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
          and a.start_on <= current_date and a.end_on is null ) );
  -- アルバイト（トップドリーマー以外）はどの枝にも当たらない＝見られない
$$;
grant execute on function can_see_sales(uuid) to authenticated;

-- -------------------------------------------------------------
-- 書き込み関数（取り込み・対応表・設定）
-- -------------------------------------------------------------
-- 取り込み本体。手動/過去分＝本部、自動＝service_role(cron)。1日分(from=to)だけ取り込む。
--  p_rows: [{name, net_sales, guests, checkin_rate, repeater_rate, avg_spend, sales_target,
--            target_rate, target_diff, lunch_sales, lunch_guests, lunch_avg,
--            dinner_sales, dinner_guests, dinner_avg}, ...]（数字は正規化済み・率は0〜1）
create or replace function import_daily_sales(
  p_tenant uuid, p_file_name text, p_file_id text,
  p_period_from date, p_period_to date, p_rows jsonb, p_source text default 'manual'
) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_tenant uuid; v_by uuid; v_role text;
  r jsonb; v_store uuid; v_company uuid;
  v_ok int := 0; v_held jsonb := '[]'::jsonb; v_total int := 0; v_status text; v_note text;
begin
  v_role := nullif(current_setting('request.jwt.claims', true), '')::json->>'role';
  if v_role = 'service_role' then
    v_tenant := p_tenant; v_by := null;                 -- 自動（cron）
    if p_source <> 'auto' then p_source := 'auto'; end if;
  elsif is_mas() then
    v_tenant := current_tenant_id(); v_by := current_person_id();   -- 本部（手動・過去分）
    if p_tenant is not null and p_tenant <> v_tenant then raise exception 'ほかの会社には取り込めません'; end if;
    if p_source not in ('manual','backfill') then p_source := 'manual'; end if;
  else
    raise exception '権限がありません';
  end if;

  -- 1日分（from=to）でなければ取り込まず記録だけ
  if p_period_from is null or p_period_to is null or p_period_from <> p_period_to then
    v_note := '1日分ではないため取り込みません（合計の数字で日ごとに分けられないため）';
    return log_sales_import(v_tenant, p_file_name, p_file_id, p_period_from, p_period_to, 'skipped', 0, '[]'::jsonb, v_note, p_source, v_by);
  end if;

  for r in select * from jsonb_array_elements(coalesce(p_rows, '[]'::jsonb)) loop
    v_total := v_total + 1;
    select m.store_id into v_store from dinii_store_map m
      where m.tenant_id = v_tenant and normalize_store_name(m.dinii_name) = normalize_store_name(r->>'name')
      limit 1;
    if v_store is null then
      v_held := v_held || jsonb_build_object('name', r->>'name', 'reason', 'unknown_store');
      continue;
    end if;
    select company_id into v_company from stores where id = v_store;

    insert into store_daily_sales (
      tenant_id, company_id, store_id, business_date,
      net_sales, guests, checkin_rate, repeater_rate, avg_spend,
      sales_target, target_rate, target_diff,
      lunch_sales, lunch_guests, lunch_avg, dinner_sales, dinner_guests, dinner_avg,
      source_file, source_file_id, imported_by)
    values (
      v_tenant, v_company, v_store, p_period_from,
      (r->>'net_sales')::numeric, (r->>'guests')::int, (r->>'checkin_rate')::numeric, (r->>'repeater_rate')::numeric, (r->>'avg_spend')::numeric,
      (r->>'sales_target')::numeric, (r->>'target_rate')::numeric, (r->>'target_diff')::numeric,
      (r->>'lunch_sales')::numeric, (r->>'lunch_guests')::int, (r->>'lunch_avg')::numeric,
      (r->>'dinner_sales')::numeric, (r->>'dinner_guests')::int, (r->>'dinner_avg')::numeric,
      p_file_name, p_file_id, v_by)
    on conflict (tenant_id, store_id, business_date) do update set
      company_id=excluded.company_id,
      net_sales=excluded.net_sales, guests=excluded.guests, checkin_rate=excluded.checkin_rate,
      repeater_rate=excluded.repeater_rate, avg_spend=excluded.avg_spend,
      sales_target=excluded.sales_target, target_rate=excluded.target_rate, target_diff=excluded.target_diff,
      lunch_sales=excluded.lunch_sales, lunch_guests=excluded.lunch_guests, lunch_avg=excluded.lunch_avg,
      dinner_sales=excluded.dinner_sales, dinner_guests=excluded.dinner_guests, dinner_avg=excluded.dinner_avg,
      source_file=excluded.source_file, source_file_id=excluded.source_file_id,
      imported_at=now(), imported_by=excluded.imported_by, updated_at=now();
    v_ok := v_ok + 1;
  end loop;

  if v_total = 0 then v_status := 'failed'; v_note := '中身がありませんでした';
  elsif v_ok = 0 then v_status := 'failed'; v_note := '知らない店名ばかりで取り込めませんでした';
  elsif jsonb_array_length(v_held) > 0 then v_status := 'partial'; v_note := '一部の店名が対応表にありません';
  else v_status := 'success'; v_note := null;
  end if;

  return log_sales_import(v_tenant, p_file_name, p_file_id, p_period_from, p_period_to, v_status, v_ok, v_held, v_note, p_source, v_by);
end $$;
grant execute on function import_daily_sales(uuid, text, text, date, date, jsonb, text) to authenticated, service_role;

-- 記録を1行にまとめて書く（Driveファイルは上書き・手動は追加）。内部用。
create or replace function log_sales_import(
  p_tenant uuid, p_file text, p_file_id text, p_from date, p_to date,
  p_status text, p_count int, p_held jsonb, p_note text, p_source text, p_by uuid
) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_id uuid;
begin
  if p_file_id is not null then
    insert into sales_import_log (tenant_id, source_file, source_file_id, period_from, period_to, status, imported_count, held_rows, note, source, imported_by)
    values (p_tenant, p_file, p_file_id, p_from, p_to, p_status, p_count, p_held, p_note, p_source, p_by)
    on conflict (tenant_id, source_file_id) where source_file_id is not null do update set
      source_file=excluded.source_file, period_from=excluded.period_from, period_to=excluded.period_to,
      status=excluded.status, imported_count=excluded.imported_count, held_rows=excluded.held_rows,
      note=excluded.note, source=excluded.source, imported_by=excluded.imported_by, updated_at=now()
    returning id into v_id;
  else
    insert into sales_import_log (tenant_id, source_file, source_file_id, period_from, period_to, status, imported_count, held_rows, note, source, imported_by)
    values (p_tenant, p_file, null, p_from, p_to, p_status, p_count, p_held, p_note, p_source, p_by)
    returning id into v_id;
  end if;
  return jsonb_build_object('status', p_status, 'imported', p_count, 'held', jsonb_array_length(p_held), 'log_id', v_id);
end $$;
revoke execute on function log_sales_import(uuid,text,text,date,date,text,int,jsonb,text,text,uuid) from public, anon;
grant execute on function log_sales_import(uuid,text,text,date,date,text,int,jsonb,text,text,uuid) to authenticated, service_role;

-- 対応表：本部が作る・直す
create or replace function set_dinii_store_map(p_name text, p_store uuid)
returns boolean language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not is_mas() then raise exception '権限がありません'; end if;
  if not exists (select 1 from stores where id=p_store and tenant_id=current_tenant_id()) then
    raise exception 'その店は見つかりません'; end if;
  insert into dinii_store_map (tenant_id, dinii_name, store_id, created_by)
    values (current_tenant_id(), btrim(p_name), p_store, current_person_id())
  on conflict (tenant_id, dinii_name) do update set store_id=excluded.store_id, updated_at=now();
  return true;
end $$;
revoke execute on function set_dinii_store_map(text,uuid) from public, anon;
grant execute on function set_dinii_store_map(text,uuid) to authenticated;

create or replace function remove_dinii_store_map(p_name text)
returns boolean language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not is_mas() then raise exception '権限がありません'; end if;
  delete from dinii_store_map where tenant_id=current_tenant_id() and dinii_name=btrim(p_name);
  return found;
end $$;
revoke execute on function remove_dinii_store_map(text) from public, anon;
grant execute on function remove_dinii_store_map(text) to authenticated;

-- 自動取り込みの設定（フォルダID）。本部が設定。
create or replace function set_sales_import_config(p_folder text, p_enabled boolean)
returns boolean language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not is_mas() then raise exception '権限がありません'; end if;
  insert into sales_import_config (tenant_id, drive_folder_id, enabled, updated_at)
    values (current_tenant_id(), nullif(btrim(p_folder),''), coalesce(p_enabled,false), now())
  on conflict (tenant_id) do update set drive_folder_id=excluded.drive_folder_id, enabled=excluded.enabled, updated_at=now();
  return true;
end $$;
revoke execute on function set_sales_import_config(text,boolean) from public, anon;
grant execute on function set_sales_import_config(text,boolean) to authenticated;

-- cron 用：自動取り込みが有効な会社の一覧（service_role だけ）
create or replace function sales_import_targets()
returns table (tenant_id uuid, drive_folder_id text)
language sql security definer set search_path = public, pg_temp as $$
  select c.tenant_id, c.drive_folder_id from sales_import_config c
  where c.enabled and c.drive_folder_id is not null;
$$;
revoke execute on function sales_import_targets() from public, anon, authenticated;
grant execute on function sales_import_targets() to service_role;

-- cron 用：このDriveファイルはもう取り込み済み（成功/スキップ）か（service_role）
create or replace function sales_file_done(p_tenant uuid, p_file_id text)
returns boolean language sql security definer set search_path = public, pg_temp as $$
  select exists (select 1 from sales_import_log
    where tenant_id=p_tenant and source_file_id=p_file_id and status in ('success','skipped'));
$$;
revoke execute on function sales_file_done(uuid,text) from public, anon, authenticated;
grant execute on function sales_file_done(uuid,text) to service_role;

-- -------------------------------------------------------------
-- RLS
-- -------------------------------------------------------------
alter table store_daily_sales  enable row level security;
alter table dinii_store_map    enable row level security;
alter table sales_import_log   enable row level security;
alter table sales_import_config enable row level security;

drop policy if exists sds_sel on store_daily_sales;
create policy sds_sel on store_daily_sales for select to authenticated
  using (tenant_id = current_tenant_id() and can_see_sales(store_id));

drop policy if exists dsm_sel on dinii_store_map;
create policy dsm_sel on dinii_store_map for select to authenticated
  using (tenant_id = current_tenant_id() and is_mas());

drop policy if exists sil_sel on sales_import_log;
create policy sil_sel on sales_import_log for select to authenticated
  using (tenant_id = current_tenant_id() and is_mas());

drop policy if exists sic_sel on sales_import_config;
create policy sic_sel on sales_import_config for select to authenticated
  using (tenant_id = current_tenant_id() and is_mas());
-- 書き込みは上の関数（SECURITY DEFINER）だけ。直接の insert/update/delete ポリシーは作らない。
