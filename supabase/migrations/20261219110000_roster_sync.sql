-- DO'reS ポータル名簿の自動取り込み（設定表・記録表）。代表 2026-12-19。区分YOS（イエロー専用）。
--  読むのはポータルのスプレッドシート（Sheets API・サービスアカウント）だけ。反映は既存の import_store/person/role（service_role）。
--  設定・記録を見られる/変えられるのは本部(MAS)だけ。記録に氏名は入れない（旧番号だけ）。

-- 1) 会社ごとの設定（1行）
create table if not exists roster_sync_config (
  tenant_id      uuid primary key references tenants(id) on delete cascade default current_tenant_id(),
  spreadsheet_id text,
  sheet_store    text not null default '店舗',
  sheet_emp      text not null default '社員',
  sheet_part     text not null default 'アルバイト',
  enabled        boolean not null default false,
  updated_by     uuid references people(id) on delete set null,
  updated_at     timestamptz not null default now()
);
alter table roster_sync_config enable row level security;
drop policy if exists rsc_sel on roster_sync_config;
create policy rsc_sel on roster_sync_config for select to authenticated using (tenant_id = current_tenant_id() and is_mas());

create or replace function set_roster_sync_config(p_spreadsheet text, p_store text, p_emp text, p_part text, p_enabled boolean)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not is_mas() then raise exception '名簿取り込みの設定を変えられるのは本部だけです'; end if;
  insert into roster_sync_config (tenant_id, spreadsheet_id, sheet_store, sheet_emp, sheet_part, enabled, updated_by)
    values (current_tenant_id(), nullif(btrim(p_spreadsheet),''), coalesce(nullif(btrim(p_store),''),'店舗'),
            coalesce(nullif(btrim(p_emp),''),'社員'), coalesce(nullif(btrim(p_part),''),'アルバイト'),
            coalesce(p_enabled,false), current_person_id())
  on conflict (tenant_id) do update set
    spreadsheet_id=excluded.spreadsheet_id, sheet_store=excluded.sheet_store, sheet_emp=excluded.sheet_emp,
    sheet_part=excluded.sheet_part, enabled=excluded.enabled, updated_by=current_person_id(), updated_at=now();
end $$;
revoke execute on function set_roster_sync_config(text,text,text,text,boolean) from public, anon;
grant execute on function set_roster_sync_config(text,text,text,text,boolean) to authenticated;

-- 2) 取り込みの記録（件数と要確認。氏名は入れない＝旧番号だけ。画面で旧番号から引いて出す）
create table if not exists roster_sync_runs (
  id           uuid primary key default gen_random_uuid(),
  tenant_id    uuid not null references tenants(id) on delete cascade default current_tenant_id(),
  started_at   timestamptz not null default now(),
  finished_at  timestamptz,
  source       text not null default 'manual' check (source in ('cron','manual')),
  run_by       uuid references people(id) on delete set null,
  dry          boolean not null default false,
  added        integer not null default 0,
  resigned     integer not null default 0,
  transferred  integer not null default 0,
  roles        integer not null default 0,
  review       integer not null default 0,
  review_items jsonb not null default '[]'::jsonb,  -- [{type, legacy, reason}]（氏名なし）
  error        text
);
alter table roster_sync_runs enable row level security;
drop policy if exists rsr_sel on roster_sync_runs;
create policy rsr_sel on roster_sync_runs for select to authenticated using (tenant_id = current_tenant_id() and is_mas());
-- 書き込みは service_role（サーバーの取り込み処理）だけ＝RLSを素通り。authenticated からの直接書き込みは許可しない。

-- 3) 機能登録（本部の道具。段階は代表が「開発と反映」で決める）
insert into features (key, name, description, stage, layer, current_version, sort_order, category, parent_key, requires_key) values
  ('roster_sync','名簿の取り込み','ポータルの従業員名簿をDO''reSへ自動で反映（追加・退職・異動）','developing','FUTURE','v1.0',260,'store',null,null)
on conflict (key) do update set name=excluded.name, description=excluded.description, category=excluded.category,
  layer=excluded.layer, parent_key=excluded.parent_key, requires_key=excluded.requires_key, sort_order=excluded.sort_order;
