-- DO'reS PL を手で入れる（過去の分も）。代表 2026-12-26。作業名 pl-manual。
--  ・本部の人が、紙や PDF の PL を見ながら、店×月ごとに速く・まちがえずに入れるためのしくみ。
--  ・保存／確定／確定の解除／前の月のコピー を説明つきの関数（RPC）にまとめる（ジャービスが使える）。
--  ・だれが・いつ・どの月の・どの科目を・何から何に変えたかを pl_change_log に残す（予算の budget_change_log と同じ形）。
--  ・値ごとに「手で入れた／貼り付けた／コピー／自動」を pl_line.created_via に残す（AI が「どの数字を見たか」を示せる）。
--  ・過去の帳票の科目名の「読みかえの表」pl_account_alias（会社ごと・本部が足せる）。
--  ・売上・客数は今までどおりダイニー優先。ただし取り込みが月の途中までしかない月は、
--    pl_statement.sales_source='manual' を選ぶと帳票の数字（sales_override/guests_override）を使う。
--  入れられる人は今の決まりのまま（can_manage_store：本部=全店／SV=担当エリア／店長=自店）。確定の解除は本部だけ。
--  features は変えない。冪等。

-- 1) 列を足す --------------------------------------------------------------
alter table pl_line add column if not exists created_via text not null default 'manual';
alter table pl_line drop constraint if exists pl_line_created_via_check;
alter table pl_line add constraint pl_line_created_via_check check (created_via in ('manual','paste','copy','auto'));
alter table pl_line add column if not exists updated_by uuid references people(id) on delete set null;
comment on column pl_line.created_via is 'その値をどう入れたか：manual 手で入れた／paste Excel貼り付け／copy 前の月のコピー／auto 自動';

alter table pl_statement add column if not exists sales_source text;
alter table pl_statement drop constraint if exists pl_statement_sales_source_check;
alter table pl_statement add constraint pl_statement_sales_source_check check (sales_source is null or sales_source in ('auto','manual'));
comment on column pl_statement.sales_source is '売上・客数をどこから取るか。null/auto＝ダイニー優先（1日も無い月だけ上書き値）／manual＝帳票の上書き値を使う（取り込みが月の途中までの月）';

-- 2) 変更の記録 -------------------------------------------------------------
create table if not exists pl_change_log (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  store_id    uuid not null references stores(id)  on delete restrict,
  month       date not null,
  field       text not null,          -- 科目の key（例 rent）／sales_override／guests_override／sales_source／status
  old_value   numeric,
  new_value   numeric,
  old_text    text,                   -- 状態など文字のとき（draft→confirmed）
  new_text    text,
  created_via text not null default 'manual' check (created_via in ('manual','paste','copy','auto')),
  changed_by  uuid references people(id) on delete set null,
  changed_at  timestamptz not null default now()
);
comment on table pl_change_log is 'PLの変更記録（だれが・いつ・どの店の・どの月の・どの科目を・何から何に・どう入れたか）';
create index if not exists idx_plchg_store on pl_change_log (tenant_id, store_id, month, changed_at desc);

-- 3) 科目の読みかえの表（過去の帳票の名前 → 科目） -------------------------------
create table if not exists pl_account_alias (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  alias       text not null,          -- 帳票に書いてある名前（例 水道光熱費）
  account_key text not null,          -- 読みかえ先の科目 key（例 utilities）
  note        text,
  created_by  uuid references people(id) on delete set null,
  created_at  timestamptz not null default now(),
  unique (tenant_id, alias)
);
comment on table pl_account_alias is 'PLの科目の読みかえ（会社ごと）。過去の帳票で名前や分け方がちがう科目を、どの科目として読むか。貼り付けと手入力の両方で使う。';

-- 4) 入れてよいか（入口を1つにしておく。本部が選んだ人に任せるしくみを足すときはここだけ直す） -----
create or replace function can_edit_pl(p_store uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from stores where id = p_store and tenant_id = current_tenant_id())
     and can_manage_store(p_store);
$$;
revoke execute on function can_edit_pl(uuid) from public, anon;
grant execute on function can_edit_pl(uuid) to authenticated;
comment on function can_edit_pl(uuid) is 'その店のPLを入れてよいか（今は can_manage_store と同じ：本部=全店／SV=担当エリア／店長=自店）。';

-- 内部：その会社で使える科目か（会社の科目マスタが無いときは既定＝yellow の科目マスタ。画面のコード既定 PL_ACCOUNTS と同じ）
create or replace function pl_account_ok(p_key text, p_calc_ok boolean default true)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select exists (
    select 1 from pl_account a
    where a.key = p_key
      and a.tenant_id = case when exists (select 1 from pl_account x where x.tenant_id = current_tenant_id())
                             then current_tenant_id() else '0000ffff-0000-0000-0000-000000000001'::uuid end
      and (p_calc_ok or a.input_type <> 'calc' or a.key in ('purchase','open_inventory','close_inventory','food_cost_rate','drink_cost_rate')));
$$;
revoke execute on function pl_account_ok(text,boolean) from public, anon;
grant execute on function pl_account_ok(text,boolean) to authenticated;

-- 内部：1つの値を書いて、変わったときだけ記録する
create or replace function pl_put_line(p_tenant uuid, p_stmt uuid, p_store uuid, p_month date, p_key text, p_amount numeric, p_via text)
returns boolean language plpgsql security definer set search_path = public, pg_temp as $$
declare v_old numeric; v_had boolean;
begin
  select amount, true into v_old, v_had from pl_line where statement_id = p_stmt and account_key = p_key;
  if coalesce(v_had, false) and v_old is not distinct from p_amount then return false; end if;
  if not coalesce(v_had, false) and p_amount is null then return false; end if;
  if p_amount is null then
    delete from pl_line where statement_id = p_stmt and account_key = p_key;
  else
    insert into pl_line (tenant_id, statement_id, account_key, amount, created_via, updated_by)
      values (p_tenant, p_stmt, p_key, p_amount, p_via, current_person_id())
    on conflict (statement_id, account_key) do update set
      amount = excluded.amount, created_via = excluded.created_via, updated_by = excluded.updated_by, updated_at = now();
  end if;
  insert into pl_change_log (tenant_id, store_id, month, field, old_value, new_value, created_via, changed_by)
    values (p_tenant, p_store, p_month, p_key, v_old, p_amount, p_via, current_person_id());
  return true;
end $$;
revoke execute on function pl_put_line(uuid,uuid,uuid,date,text,numeric,text) from public, anon, authenticated;

-- 5) 保存（下書き） ----------------------------------------------------------
--  p_lines = [{key, amount}]。amount が null/空 なら その科目を消す。
--  key は科目マスタの key、または sales_override / guests_override / sales_source（'auto'|'manual'）。
--  確定している月は保存できない（本部が確定を解除してから）。
create or replace function pl_save_lines(p_store uuid, p_month date, p_lines jsonb, p_via text default 'manual')
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_tenant uuid := current_tenant_id();
  v_start date := date_trunc('month', p_month)::date;
  v_via text := case when p_via in ('manual','paste','copy','auto') then p_via else 'manual' end;
  v_stmt uuid; v_status text; l jsonb; v_key text; v_amt numeric; v_cnt int := 0;
  v_old_s numeric; v_old_g integer; v_old_src text; v_src text;
begin
  if not can_edit_pl(p_store) then raise exception 'このお店のPLを入れる権限がありません'; end if;
  select id, status, sales_override, guests_override, sales_source into v_stmt, v_status, v_old_s, v_old_g, v_old_src
    from pl_statement where tenant_id = v_tenant and store_id = p_store and month = v_start;
  if v_status = 'confirmed' then raise exception 'この月は確定しています。直すときは本部に確定の解除をたのんでください'; end if;
  if v_stmt is null then
    insert into pl_statement (tenant_id, store_id, month, status, updated_by)
      values (v_tenant, p_store, v_start, 'draft', current_person_id()) returning id into v_stmt;
    insert into pl_change_log (tenant_id, store_id, month, field, old_text, new_text, created_via, changed_by)
      values (v_tenant, p_store, v_start, 'status', null, 'draft', v_via, current_person_id());
  end if;

  for l in select * from jsonb_array_elements(coalesce(p_lines, '[]'::jsonb)) loop
    v_key := l->>'key';
    continue when v_key is null;
    if v_key = 'sales_source' then
      v_src := nullif(coalesce(l->>'amount', l->>'value'), '');
      if v_src is not null and v_src not in ('auto','manual') then raise exception '売上のとり方が正しくありません'; end if;
      if v_src is distinct from v_old_src then
        update pl_statement set sales_source = v_src where id = v_stmt;
        insert into pl_change_log (tenant_id, store_id, month, field, old_text, new_text, created_via, changed_by)
          values (v_tenant, p_store, v_start, 'sales_source', v_old_src, v_src, v_via, current_person_id());
        v_old_src := v_src;
        v_cnt := v_cnt + 1;
      end if;
      continue;
    end if;
    v_amt := nullif(l->>'amount', '')::numeric;
    if v_key = 'sales_override' then
      if v_amt is distinct from v_old_s then
        update pl_statement set sales_override = v_amt where id = v_stmt;
        insert into pl_change_log (tenant_id, store_id, month, field, old_value, new_value, created_via, changed_by)
          values (v_tenant, p_store, v_start, v_key, v_old_s, v_amt, v_via, current_person_id());
        v_old_s := v_amt;
        v_cnt := v_cnt + 1;
      end if;
    elsif v_key = 'guests_override' then
      if v_amt is distinct from v_old_g then
        update pl_statement set guests_override = v_amt::integer where id = v_stmt;
        insert into pl_change_log (tenant_id, store_id, month, field, old_value, new_value, created_via, changed_by)
          values (v_tenant, p_store, v_start, v_key, v_old_g, v_amt, v_via, current_person_id());
        v_old_g := v_amt::integer;
        v_cnt := v_cnt + 1;
      end if;
    else
      if not pl_account_ok(v_key) then
        raise exception 'その科目はありません：%', v_key;
      end if;
      if pl_put_line(v_tenant, v_stmt, p_store, v_start, v_key, v_amt, v_via) then v_cnt := v_cnt + 1; end if;
    end if;
  end loop;

  update pl_statement set updated_by = current_person_id(), updated_at = now() where id = v_stmt;
  return jsonb_build_object('statement_id', v_stmt, 'status', 'draft', 'changed', v_cnt);
end $$;
revoke execute on function pl_save_lines(uuid,date,jsonb,text) from public, anon;
grant execute on function pl_save_lines(uuid,date,jsonb,text) to authenticated;
comment on function pl_save_lines(uuid,date,jsonb,text) is
  'PLを下書きで保存する。p_lines=[{key,amount}]（amount が空ならその科目を消す。key は科目、または sales_override/guests_override/sales_source）。p_via=manual/paste/copy。変わった科目だけ pl_change_log に残す。確定している月は保存できない。入れられる人＝can_edit_pl。';

-- 6) 確定／確定の解除（記録つきに差しかえ） --------------------------------------
create or replace function set_pl_status(p_store uuid, p_month date, p_status text)
returns boolean language plpgsql security definer set search_path = public, pg_temp as $$
declare v_start date := date_trunc('month', p_month)::date; v_old text; v_new text;
begin
  if p_status = 'confirmed' then
    if not can_edit_pl(p_store) then raise exception '権限がありません'; end if;
  else
    if not is_mas() then raise exception '確定を解除できるのは本部だけです'; end if;
    if not exists (select 1 from stores where id = p_store and tenant_id = current_tenant_id()) then
      raise exception 'その店は見つかりません'; end if;
  end if;
  v_new := case when p_status = 'confirmed' then 'confirmed' else 'draft' end;
  select status into v_old from pl_statement where tenant_id = current_tenant_id() and store_id = p_store and month = v_start;
  if v_old is null then
    if v_new = 'draft' then return false; end if;
    raise exception 'まだ何も入っていない月は確定できません';
  end if;
  update pl_statement set
    status = v_new,
    confirmed_by = case when v_new='confirmed' then current_person_id() else null end,
    confirmed_at = case when v_new='confirmed' then now() else null end,
    updated_by = current_person_id(), updated_at = now()
  where tenant_id = current_tenant_id() and store_id = p_store and month = v_start;
  if v_old is distinct from v_new then
    insert into pl_change_log (tenant_id, store_id, month, field, old_text, new_text, changed_by)
      values (current_tenant_id(), p_store, v_start, 'status', v_old, v_new, current_person_id());
  end if;
  return true;
end $$;
revoke execute on function set_pl_status(uuid,date,text) from public, anon;
grant execute on function set_pl_status(uuid,date,text) to authenticated;
comment on function set_pl_status(uuid,date,text) is
  'PLを確定する（p_status=confirmed・入れられる人）／確定を解除する（draft・本部だけ）。変えたら pl_change_log に残す。';

-- 7) 前の月をまるごとコピー（売上・客数・在庫はコピーしない） ----------------------
create or replace function pl_copy_prev_month(p_store uuid, p_month date)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_tenant uuid := current_tenant_id();
  v_start date := date_trunc('month', p_month)::date;
  v_prev uuid; l jsonb := '[]'::jsonb;
begin
  if not can_edit_pl(p_store) then raise exception 'このお店のPLを入れる権限がありません'; end if;
  select id into v_prev from pl_statement where tenant_id = v_tenant and store_id = p_store and month = (v_start - interval '1 month')::date;
  if v_prev is null then raise exception '前の月のPLがありません'; end if;
  select coalesce(jsonb_agg(jsonb_build_object('key', account_key, 'amount', amount)), '[]'::jsonb) into l
    from pl_line
   where statement_id = v_prev
     and account_key not in ('sales','guests','food_sales','drink_sales',
                             'open_inventory','close_inventory','food_inventory','drink_inventory',
                             'food_cost_rate','drink_cost_rate','fl_rate','labor_per_hour','business_days','labor_hours');
  return pl_save_lines(p_store, v_start, l, 'copy') || jsonb_build_object('copied', jsonb_array_length(l));
end $$;
revoke execute on function pl_copy_prev_month(uuid,date) from public, anon;
grant execute on function pl_copy_prev_month(uuid,date) to authenticated;
comment on function pl_copy_prev_month(uuid,date) is
  '前の月のPLの科目をこの月にコピーする（下書き）。売上・客数・フード/ドリンク売上・在庫・営業日数・労働時間・率はコピーしない。記録は created_via=copy。';

-- 8) 1店×1月の入力に要るものを1回で返す（画面とジャービス用） -----------------------
create or replace function pl_entry_load(p_store uuid, p_month date)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  v_tenant uuid := current_tenant_id();
  v_start date := date_trunc('month', p_month)::date;
  v_prev date := (date_trunc('month', p_month) - interval '1 month')::date;
  v_end date := (date_trunc('month', p_month) + interval '1 month')::date;
  r jsonb;
begin
  if not can_edit_pl(p_store) then raise exception 'このお店のPLを入れる権限がありません'; end if;
  select jsonb_build_object(
    'store', (select jsonb_build_object('id', s.id, 'name', s.name, 'operation_type', s.operation_type) from stores s where s.id = p_store),
    'month', v_start,
    'days_in_month', (v_end - v_start),
    'statement', (select jsonb_build_object('status', st.status, 'sales_override', st.sales_override, 'guests_override', st.guests_override,
                    'sales_source', st.sales_source, 'updated_at', st.updated_at, 'confirmed_at', st.confirmed_at)
                  from pl_statement st where st.tenant_id = v_tenant and st.store_id = p_store and st.month = v_start),
    'lines', (select coalesce(jsonb_object_agg(l.account_key, jsonb_build_object('amount', l.amount, 'via', l.created_via)), '{}'::jsonb)
              from pl_statement st join pl_line l on l.statement_id = st.id
              where st.tenant_id = v_tenant and st.store_id = p_store and st.month = v_start),
    'prev_exists', exists (select 1 from pl_statement st where st.tenant_id = v_tenant and st.store_id = p_store and st.month = v_prev),
    'prev_lines', (select coalesce(jsonb_object_agg(l.account_key, l.amount), '{}'::jsonb)
              from pl_statement st join pl_line l on l.statement_id = st.id
              where st.tenant_id = v_tenant and st.store_id = p_store and st.month = v_prev),
    'daily', (select jsonb_build_object('days', count(*) filter (where d.net_sales is not null),
                     'sales', sum(d.net_sales), 'guests', sum(d.guests))
              from store_daily_sales d where d.tenant_id = v_tenant and d.store_id = p_store
               and d.business_date >= v_start and d.business_date < v_end),
    'labor', (select jsonb_build_object('plan_hours', sum(x.labor_hours), 'actual_hours', sum(x.actual_hours))
              from store_labor_daily x where x.store_id = p_store and x.business_date >= v_start and x.business_date < v_end),
    'history', (select coalesce(jsonb_agg(h order by h.changed_at desc), '[]'::jsonb) from (
                  select c.field, c.old_value, c.new_value, c.old_text, c.new_text, c.created_via, c.changed_at,
                         (select p.display_name from people p where p.id = c.changed_by) as changed_by_name
                  from pl_change_log c where c.tenant_id = v_tenant and c.store_id = p_store and c.month = v_start
                  order by c.changed_at desc limit 30) h)
  ) into r;
  return r;
end $$;
revoke execute on function pl_entry_load(uuid,date) from public, anon;
grant execute on function pl_entry_load(uuid,date) to authenticated;
comment on function pl_entry_load(uuid,date) is
  '1店×1月のPL入力の材料：今の値（科目ごとにどう入れたか）・前の月の値（固定費と月初在庫に使う）・ダイニーの取り込み日数と合計・労働時間・変更の記録（新しい順30件）。入れられる人だけ。';

-- 9) 入力状況の一覧（入れられる店 × 月）。1回の JSON で返す（1000行の上限にかからない）。 -------
create or replace function pl_entry_status(p_from date, p_to date, p_fc boolean default false)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  v_tenant uuid := current_tenant_id();
  v_from date := date_trunc('month', p_from)::date;
  v_to date := date_trunc('month', p_to)::date;
begin
  if v_to < v_from or v_to > (v_from + interval '60 months')::date then raise exception '月の範囲が正しくありません'; end if;
  return (
    with st as (
      select s.id, s.name, s.store_code, s.operation_type, s.status, s.area_id, a.name as area_name
      from stores s left join areas a on a.id = s.area_id
      where s.tenant_id = v_tenant and (p_fc or s.operation_type = 'direct') and can_edit_pl(s.id)
    )
    select jsonb_build_object(
      'stores', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'name', name, 'code', store_code, 'operation_type', operation_type,
                  'status', status, 'area_id', area_id, 'area_name', coalesce(area_name, 'エリア未設定'))
                  order by area_name nulls last, store_code, name) from st), '[]'::jsonb),
      'cells', coalesce((select jsonb_agg(jsonb_build_object('store_id', p.store_id, 'month', p.month, 'status', p.status))
                  from pl_statement p where p.tenant_id = v_tenant and p.store_id in (select id from st)
                   and p.month between v_from and v_to), '[]'::jsonb)
    ));
end $$;
revoke execute on function pl_entry_status(date,date,boolean) from public, anon;
grant execute on function pl_entry_status(date,date,boolean) to authenticated;
comment on function pl_entry_status(date,date,boolean) is
  'PLの入力状況：入れられる店（エリア順・FCは p_fc のときだけ）と、その範囲の月の状態（draft 下書き／confirmed 確定。無い月は未入力）。';

-- 10) 読みかえの表を足す／外す（本部） ------------------------------------------
create or replace function set_pl_alias(p_alias text, p_key text, p_note text default null)
returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare v_id uuid; v_alias text := btrim(coalesce(p_alias, ''));
begin
  if not is_mas() then raise exception '読みかえを変えられるのは本部だけです'; end if;
  if v_alias = '' then raise exception '帳票の名前を入れてください'; end if;
  if not pl_account_ok(p_key, false) then
    raise exception 'その科目には読みかえられません';
  end if;
  insert into pl_account_alias (tenant_id, alias, account_key, note, created_by)
    values (current_tenant_id(), v_alias, p_key, p_note, current_person_id())
  on conflict (tenant_id, alias) do update set account_key = excluded.account_key, note = excluded.note
  returning id into v_id;
  return v_id;
end $$;
revoke execute on function set_pl_alias(text,text,text) from public, anon;
grant execute on function set_pl_alias(text,text,text) to authenticated;
comment on function set_pl_alias(text,text,text) is 'PLの科目の読みかえを足す・直す（本部）。帳票の名前 p_alias を科目 p_key として読む。';

create or replace function remove_pl_alias(p_id uuid)
returns boolean language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not is_mas() then raise exception '読みかえを変えられるのは本部だけです'; end if;
  delete from pl_account_alias where id = p_id and tenant_id = current_tenant_id();
  return found;
end $$;
revoke execute on function remove_pl_alias(uuid) from public, anon;
grant execute on function remove_pl_alias(uuid) to authenticated;
comment on function remove_pl_alias(uuid) is 'PLの科目の読みかえを外す（本部）。';

-- 11) RLS ---------------------------------------------------------------
alter table pl_change_log enable row level security;
alter table pl_account_alias enable row level security;
drop policy if exists plchg_sel on pl_change_log;
create policy plchg_sel on pl_change_log for select to authenticated
  using (tenant_id = (select current_tenant_id()) and store_id in (select my_visible_sales_store_ids()));
drop policy if exists plal_sel on pl_account_alias;
create policy plal_sel on pl_account_alias for select to authenticated
  using (tenant_id = (select current_tenant_id()));
-- 書き込みは上の関数（SECURITY DEFINER）だけ。

-- 12) 既定の読みかえ（yellow）。「電気・ガス・水道」をまとめて書いた帳票は utilities（まとめ）に読む。
--     水道光熱費 は、いままで水道代の別名だったが、まとめの名前なので utilities に読みかえる。
update pl_account set aliases = '水道'
 where tenant_id = '0000ffff-0000-0000-0000-000000000001' and key = 'water' and aliases = '水道,水道光熱費';
update pl_account set name = '電気・ガス・水道（まとめ）'
 where tenant_id = '0000ffff-0000-0000-0000-000000000001' and key = 'utilities' and name = '電気代・ガス代・水道代';
insert into pl_account_alias (tenant_id, alias, account_key, note) values
  ('0000ffff-0000-0000-0000-000000000001', '水道光熱費', 'utilities', '電気・ガス・水道をまとめて書いた月'),
  ('0000ffff-0000-0000-0000-000000000001', '電気・ガス・水道', 'utilities', '電気・ガス・水道をまとめて書いた月'),
  ('0000ffff-0000-0000-0000-000000000001', '電気代・ガス代・水道代', 'utilities', '電気・ガス・水道をまとめて書いた月'),
  ('0000ffff-0000-0000-0000-000000000001', '租税公課・保険料', 'tax_insurance', '租税公課と保険料をまとめて書いた月'),
  ('0000ffff-0000-0000-0000-000000000001', '租税公課', 'tax_insurance', null)
on conflict (tenant_id, alias) do nothing;
