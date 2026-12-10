-- 店舗ページ v1：店舗PL（今のポータルの「店舗PL」を引き継ぐ）。仕様書 PL機能_仕様書.md のとおり。
--  ・科目マスタ（コードを直さず足せる）／月次PL（1店×1月）／科目ごとの値／取込ログ
--  ・売上・客数はダイニー(store_daily_sales)の月合計を優先。無い月だけ上書き値を使う。
--  ・計算(calc)科目は読み出し時に計算（lib/pl.ts）。保存は manual/fixed と貼り付け上書き値だけ。
--  入力：店長以上（店長=自店／SV=担当エリア／本部=全店）。確定解除は本部だけ。
--  閲覧：can_see_sales を流用（FC店は lib 側で一覧から除外）。冪等。

-- 1) 科目マスタ（会社ごと）
create table if not exists pl_account (
  id         uuid primary key default gen_random_uuid(),
  tenant_id  uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  key        text not null,                 -- 内部キー（例 rent）
  name       text not null,                 -- 表示名（例 家賃）
  section    text not null,                 -- 売上/売上内訳/原価/人件費/販管費/指標/計
  input_type text not null check (input_type in ('auto','calc','fixed','manual')),
  is_rate    boolean not null default false, -- %（売上比）を出すか
  in_pl      boolean not null default true,  -- PL表に出すか（フード/ドリンク売上・仕入は指標計算用で非表示）
  sort_order integer not null default 0,
  aliases    text,                           -- 貼り付け照合の別表記（カンマ区切り）
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id, key)
);
comment on table pl_account is 'PLの科目マスタ。コードを直さず足せる。input_type=auto(ダイニー)/calc(計算)/fixed(前月引継)/manual(手入力)';
create index if not exists idx_plac_tenant_sort on pl_account (tenant_id, sort_order);
drop trigger if exists trg_plac_updated on pl_account;
create trigger trg_plac_updated before update on pl_account for each row execute function set_updated_at();

-- 2) 月次PL（1店×1月）
create table if not exists pl_statement (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  store_id      uuid not null references stores(id)  on delete restrict,
  month         date not null,                 -- その月の1日
  status        text not null default 'draft' check (status in ('draft','confirmed')),
  sales_override  numeric,                      -- ダイニーが無い月だけ使う売上
  guests_override integer,                      -- 同・客数
  note          text,
  confirmed_by  uuid references people(id) on delete set null,
  confirmed_at  timestamptz,
  updated_by    uuid references people(id) on delete set null,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  unique (tenant_id, store_id, month)
);
comment on table pl_statement is '店×月のPL。下書き/確定。売上・客数はダイニー優先、無い月だけ上書き値';
create index if not exists idx_plst_store_month on pl_statement (tenant_id, store_id, month);
drop trigger if exists trg_plst_updated on pl_statement;
create trigger trg_plst_updated before update on pl_statement for each row execute function set_updated_at();

-- 3) 科目ごとの値（manual/fixed と 貼り付け上書き値）。calc科目は保存しない（読み出し時に計算）。
create table if not exists pl_line (
  id           uuid primary key default gen_random_uuid(),
  tenant_id    uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  statement_id uuid not null references pl_statement(id) on delete cascade,
  account_key  text not null,
  amount       numeric,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  unique (statement_id, account_key)
);
comment on table pl_line is 'PLの科目ごとの値（手入力・前月引継・貼り付け上書き）';
drop trigger if exists trg_plln_updated on pl_line;
create trigger trg_plln_updated before update on pl_line for each row execute function set_updated_at();

-- 4) 取込ログ（貼り付け）
create table if not exists pl_import_log (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  store_id    uuid references stores(id) on delete set null,
  month       date,
  matched     integer not null default 0,
  unmatched   jsonb not null default '[]'::jsonb,   -- 未対応の科目名
  warnings    jsonb not null default '[]'::jsonb,   -- 店名/月の食い違い・ダイニー未取得日・ズレ
  imported_by uuid references people(id) on delete set null,
  created_at  timestamptz not null default now()
);
comment on table pl_import_log is 'PL貼り付け取込の記録（照合数・未対応科目・警告）';
create index if not exists idx_plim_tenant on pl_import_log (tenant_id, created_at desc);

-- -------------------------------------------------------------
-- 書き込み関数
-- -------------------------------------------------------------
-- PLを保存。p_lines=[{key,amount}]（manual/fixed と 貼り付け上書き値：仕入れ高の合計・各原価率）。
--  calc科目(原価・粗利益・人件費・営業利益 等)は渡さない（読み出し時に計算）。
create or replace function save_pl(
  p_store uuid, p_month date, p_lines jsonb, p_status text default 'draft',
  p_sales_override numeric default null, p_guests_override integer default null
) returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_tenant uuid := current_tenant_id();
  v_start date := date_trunc('month', p_month)::date;
  v_stmt uuid; v_status text; l jsonb; v_cnt int := 0;
begin
  if not can_manage_store(p_store) then raise exception '権限がありません'; end if;
  if not exists (select 1 from stores where id = p_store and tenant_id = v_tenant) then
    raise exception 'その店は見つかりません'; end if;
  v_status := case when p_status = 'confirmed' then 'confirmed' else 'draft' end;

  insert into pl_statement (tenant_id, store_id, month, status, sales_override, guests_override, updated_by,
                            confirmed_by, confirmed_at)
    values (v_tenant, p_store, v_start, v_status, p_sales_override, p_guests_override, current_person_id(),
            case when v_status='confirmed' then current_person_id() end,
            case when v_status='confirmed' then now() end)
  on conflict (tenant_id, store_id, month) do update set
    status = excluded.status, sales_override = excluded.sales_override, guests_override = excluded.guests_override,
    updated_by = excluded.updated_by,
    confirmed_by = case when excluded.status='confirmed' then current_person_id() else null end,
    confirmed_at = case when excluded.status='confirmed' then now() else null end,
    updated_at = now()
  returning id into v_stmt;

  -- 科目の値を入れ直す（渡された科目だけ上書き・それ以外は残す）
  for l in select * from jsonb_array_elements(coalesce(p_lines, '[]'::jsonb)) loop
    if l ? 'key' then
      insert into pl_line (tenant_id, statement_id, account_key, amount)
        values (v_tenant, v_stmt, l->>'key', nullif(l->>'amount','')::numeric)
      on conflict (statement_id, account_key) do update set amount = excluded.amount, updated_at = now();
      v_cnt := v_cnt + 1;
    end if;
  end loop;

  return jsonb_build_object('statement_id', v_stmt, 'status', v_status, 'lines', v_cnt);
end $$;
revoke execute on function save_pl(uuid,date,jsonb,text,numeric,integer) from public, anon;
grant execute on function save_pl(uuid,date,jsonb,text,numeric,integer) to authenticated;

-- 取込ログを書く
create or replace function log_pl_import(p_store uuid, p_month date, p_matched int, p_unmatched jsonb, p_warnings jsonb)
returns boolean language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not can_manage_store(p_store) then raise exception '権限がありません'; end if;
  insert into pl_import_log (tenant_id, store_id, month, matched, unmatched, warnings, imported_by)
    values (current_tenant_id(), p_store, date_trunc('month',p_month)::date, p_matched,
            coalesce(p_unmatched,'[]'::jsonb), coalesce(p_warnings,'[]'::jsonb), current_person_id());
  return true;
end $$;
revoke execute on function log_pl_import(uuid,date,int,jsonb,jsonb) from public, anon;
grant execute on function log_pl_import(uuid,date,int,jsonb,jsonb) to authenticated;

-- 確定／確定解除
create or replace function set_pl_status(p_store uuid, p_month date, p_status text)
returns boolean language plpgsql security definer set search_path = public, pg_temp as $$
declare v_start date := date_trunc('month', p_month)::date;
begin
  if p_status = 'confirmed' then
    if not can_manage_store(p_store) then raise exception '権限がありません'; end if;
  else
    -- 確定解除は本部だけ
    if not is_mas() then raise exception '確定を解除できるのは本部だけです'; end if;
  end if;
  update pl_statement set
    status = case when p_status='confirmed' then 'confirmed' else 'draft' end,
    confirmed_by = case when p_status='confirmed' then current_person_id() else null end,
    confirmed_at = case when p_status='confirmed' then now() else null end,
    updated_by = current_person_id(), updated_at = now()
  where tenant_id = current_tenant_id() and store_id = p_store and month = v_start;
  return found;
end $$;
revoke execute on function set_pl_status(uuid,date,text) from public, anon;
grant execute on function set_pl_status(uuid,date,text) to authenticated;

-- 科目マスタを足す・直す（本部だけ）
create or replace function set_pl_account(
  p_key text, p_name text, p_section text, p_input_type text,
  p_is_rate boolean, p_in_pl boolean, p_sort int, p_aliases text
) returns boolean language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not is_mas() then raise exception '権限がありません'; end if;
  insert into pl_account (tenant_id, key, name, section, input_type, is_rate, in_pl, sort_order, aliases)
    values (current_tenant_id(), p_key, p_name, p_section, p_input_type, coalesce(p_is_rate,false), coalesce(p_in_pl,true), coalesce(p_sort,0), p_aliases)
  on conflict (tenant_id, key) do update set
    name=excluded.name, section=excluded.section, input_type=excluded.input_type,
    is_rate=excluded.is_rate, in_pl=excluded.in_pl, sort_order=excluded.sort_order, aliases=excluded.aliases, updated_at=now();
  return true;
end $$;
revoke execute on function set_pl_account(text,text,text,text,boolean,boolean,int,text) from public, anon;
grant execute on function set_pl_account(text,text,text,text,boolean,boolean,int,text) to authenticated;

-- -------------------------------------------------------------
-- RLS
-- -------------------------------------------------------------
alter table pl_account    enable row level security;
alter table pl_statement  enable row level security;
alter table pl_line       enable row level security;
alter table pl_import_log enable row level security;

drop policy if exists plac_sel on pl_account;
create policy plac_sel on pl_account for select to authenticated
  using (tenant_id = current_tenant_id());

drop policy if exists plst_sel on pl_statement;
create policy plst_sel on pl_statement for select to authenticated
  using (tenant_id = current_tenant_id() and can_see_sales(store_id));

drop policy if exists plln_sel on pl_line;
create policy plln_sel on pl_line for select to authenticated
  using (tenant_id = current_tenant_id()
     and exists (select 1 from pl_statement s where s.id = statement_id and can_see_sales(s.store_id)));

drop policy if exists plim_sel on pl_import_log;
create policy plim_sel on pl_import_log for select to authenticated
  using (tenant_id = current_tenant_id() and is_mas());
-- 書き込みは上の関数（SECURITY DEFINER）だけ。

-- -------------------------------------------------------------
-- 科目マスタの初期データ（yellowテナント）。仕様書 1-2 のとおり。冪等。
-- -------------------------------------------------------------
insert into pl_account (tenant_id, key, name, section, input_type, is_rate, in_pl, sort_order, aliases) values
  ('0000ffff-0000-0000-0000-000000000001','sales','売上（税抜）','売上','auto',false,true,10,null),
  ('0000ffff-0000-0000-0000-000000000001','food_sales','フード売上（税抜）','売上内訳','auto',false,false,11,null),
  ('0000ffff-0000-0000-0000-000000000001','drink_sales','ドリンク売上（税抜）','売上内訳','auto',false,false,12,null),
  ('0000ffff-0000-0000-0000-000000000001','open_inventory','月初在庫','原価','calc',false,true,20,'期首在庫'),
  ('0000ffff-0000-0000-0000-000000000001','food_purchase','食材仕入高','原価','manual',false,false,21,null),
  ('0000ffff-0000-0000-0000-000000000001','drink_purchase','ドリンク仕入高','原価','manual',false,false,22,null),
  ('0000ffff-0000-0000-0000-000000000001','purchase','仕入れ高','原価','calc',false,true,23,'仕入高,仕入'),
  ('0000ffff-0000-0000-0000-000000000001','close_inventory','月末在庫','原価','calc',false,true,24,'期末在庫'),
  ('0000ffff-0000-0000-0000-000000000001','cost','原価','原価','calc',true,true,25,null),
  ('0000ffff-0000-0000-0000-000000000001','gross_profit','粗利益','計','calc',true,true,30,null),
  ('0000ffff-0000-0000-0000-000000000001','salary','社員給与','人件費','fixed',false,true,40,null),
  ('0000ffff-0000-0000-0000-000000000001','help_adjust','ヘルプ調整','人件費','manual',false,true,41,null),
  ('0000ffff-0000-0000-0000-000000000001','parttime_wage','アルバイト給与','人件費','manual',false,true,42,null),
  ('0000ffff-0000-0000-0000-000000000001','timee','タイミー','人件費','manual',false,true,43,null),
  ('0000ffff-0000-0000-0000-000000000001','labor_cost','人件費','人件費','calc',true,true,44,null),
  ('0000ffff-0000-0000-0000-000000000001','transport','交通費','販管費','manual',false,true,50,null),
  ('0000ffff-0000-0000-0000-000000000001','advertising','広告宣伝費','販管費','manual',true,true,51,null),
  ('0000ffff-0000-0000-0000-000000000001','recruiting_cost','募集費','販管費','manual',true,true,52,null),
  ('0000ffff-0000-0000-0000-000000000001','utilities','電気代・ガス代・水道代','販管費','manual',false,true,53,null),
  ('0000ffff-0000-0000-0000-000000000001','allowance','引当金','販管費','manual',false,true,54,null),
  ('0000ffff-0000-0000-0000-000000000001','legal_welfare','法定福利費','販管費','manual',true,true,55,null),
  ('0000ffff-0000-0000-0000-000000000001','welfare','厚生費','販管費','manual',false,true,56,null),
  ('0000ffff-0000-0000-0000-000000000001','depreciation','減価償却費','販管費','fixed',true,true,57,null),
  ('0000ffff-0000-0000-0000-000000000001','rent','家賃','販管費','fixed',true,true,58,null),
  ('0000ffff-0000-0000-0000-000000000001','repair','修繕費','販管費','manual',false,true,59,null),
  ('0000ffff-0000-0000-0000-000000000001','sanitation','衛生管理費','販管費','fixed',false,true,60,null),
  ('0000ffff-0000-0000-0000-000000000001','communication','通信費','販管費','fixed',false,true,61,null),
  ('0000ffff-0000-0000-0000-000000000001','supplies','備品消耗品費','販管費','manual',false,true,62,'消耗品費,備品費'),
  ('0000ffff-0000-0000-0000-000000000001','tax_insurance','租税公課・保険料','販管費','manual',false,true,63,null),
  ('0000ffff-0000-0000-0000-000000000001','fee','支払手数料','販管費','manual',false,true,64,null),
  ('0000ffff-0000-0000-0000-000000000001','royalty','ロイヤリティ','販管費','fixed',true,true,65,null),
  ('0000ffff-0000-0000-0000-000000000001','hq_fee','本部費','販管費','fixed',true,true,66,null),
  ('0000ffff-0000-0000-0000-000000000001','voucher','金券費','販管費','manual',true,true,67,null),
  ('0000ffff-0000-0000-0000-000000000001','other','その他','販管費','manual',false,true,68,null),
  ('0000ffff-0000-0000-0000-000000000001','rd','研究開発費','販管費','manual',false,true,69,null),
  ('0000ffff-0000-0000-0000-000000000001','sga_total','販管費計','計','calc',true,true,70,null),
  ('0000ffff-0000-0000-0000-000000000001','operating_profit','営業利益','計','calc',true,true,80,null),
  ('0000ffff-0000-0000-0000-000000000001','guests','客数','指標','auto',false,true,90,null),
  ('0000ffff-0000-0000-0000-000000000001','avg_spend','客単価','指標','calc',false,true,91,null),
  ('0000ffff-0000-0000-0000-000000000001','food_inventory','食材在庫金額','指標','manual',false,true,92,null),
  ('0000ffff-0000-0000-0000-000000000001','drink_inventory','ドリンク在庫金額','指標','manual',false,true,93,null),
  ('0000ffff-0000-0000-0000-000000000001','labor_hours','総労働時間','指標','manual',false,true,94,'労働時間'),
  ('0000ffff-0000-0000-0000-000000000001','sales_per_hour','人時売上','指標','calc',false,true,95,null),
  ('0000ffff-0000-0000-0000-000000000001','fl_cost','FLコスト','指標','calc',true,true,96,null),
  ('0000ffff-0000-0000-0000-000000000001','food_cost_rate','食材原価率','指標','calc',false,true,97,'食材原価率(%),フード原価率'),
  ('0000ffff-0000-0000-0000-000000000001','drink_cost_rate','ドリンク原価率','指標','calc',false,true,98,'ドリンク原価率(%)'),
  ('0000ffff-0000-0000-0000-000000000001','fl_rate','FLコスト率','指標','calc',false,true,99,'FLコスト率(%),FL率'),
  ('0000ffff-0000-0000-0000-000000000001','labor_per_hour','時間当たり人件費','指標','calc',false,true,100,'時間あたり人件費,人時人件費'),
  ('0000ffff-0000-0000-0000-000000000001','business_days','営業日数','指標','manual',false,true,101,'営業日')
on conflict (tenant_id, key) do nothing;
