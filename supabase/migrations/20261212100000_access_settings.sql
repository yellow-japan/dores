-- DO'reS 配布前の設定 ①「見られる人の設定」(access_settings)。
--  機能/部品/情報ごとに「自店なら◯◯以上／全店なら△△以上 見られる・書ける」を会社ごとに運営が決める。
--  立場レベル：1 アルバイト / 2 トップドリーマー / 3 社員 / 4 店長 / 5 SV＝マネージャー / 6 本部（複数役職は一番上）。
--  初期値＝今の決まりと完全一致（挙動は変えない）。安全の線（個人情報）はコード側で固定＝この設定では広げられない。
--  変えられるのは運営だけ（is_platform_operator＝2段階認証）。冪等・前方追加。

-- 1) 立場レベル（グローバルな一番上）。店/エリア単位の「見られる段階」はここでは MAS だけ全体に効く（LEA/AREAは店単位で各関数の override 枝が見る）。
create or replace function my_access_level()
returns int language sql stable security definer set search_path = public, pg_temp as $$
  select greatest(
    coalesce((
      select max(case g.role when 'MAS' then 6 when 'AREA' then 5 when 'MGR' then 5 when 'LEA' then 4 when 'MEM' then 3 else 0 end)
      from role_grants g
      where g.person_id = current_person_id() and g.end_on is null and g.start_on <= current_date
        and g.role in ('MAS','AREA','MGR','LEA','MEM')), 0),
    case when is_top_dreamer_person() then 2
         when exists (select 1 from role_grants g where g.person_id = current_person_id() and g.end_on is null
                        and g.start_on <= current_date and g.role = 'PART') then 1
         else 0 end,
    coalesce((select max(case o.level when 'MAS' then 6 else 0 end) from access_overrides o
      where o.person_id = current_person_id() and o.starts_on <= current_date
        and (o.expires_on is null or o.expires_on >= current_date)), 0)
  );
$$;
grant execute on function my_access_level() to authenticated;

-- 2) 設定表：key ごとに「自店/全店で 見る・書く のしきい値（立場レベル）」
create table if not exists access_rules (
  tenant_id     uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  key           text not null,         -- store_sales / store_pl / people / daily_report / meeting_store ...
  label         text,                  -- 画面表示用
  see_own_min   int not null,          -- 自店なら この立場以上で見られる（0=誰でも / 99=誰も）
  see_all_min   int not null,          -- 全店なら この立場以上で見られる
  write_own_min int not null default 99,
  write_all_min int not null default 99,
  pii_floor     int not null default 0,-- 安全の線：see_own_min をこれ未満にできない（個人情報は高い値で固定）
  updated_by    uuid references people(id) on delete set null,
  updated_at    timestamptz not null default now(),
  primary key (tenant_id, key)
);
comment on table access_rules is '見られる人の設定。立場レベル 1アルバイト〜6本部。初期値＝現状と一致。運営だけが変更、PII は pii_floor で固定。';

-- コード側の既定値（行が無いときのフォールバック＝現状の挙動）。label と pii_floor も。
create or replace function access_default(p_key text, p_which text)
returns int language sql immutable set search_path = public, pg_temp as $$
  select case p_key
    -- 店舗の数字：自店＝トップドリーマー(2)以上 / 全店＝社員(3)以上（現状どおり）
    when 'store_sales' then case p_which when 'see_own' then 2 when 'see_all' then 3 when 'pii' then 0 else 99 end
    when 'store_pl'    then case p_which when 'see_own' then 2 when 'see_all' then 3 when 'pii' then 0 else 99 end
    -- 人材（他人の情報・日報）：店長(4)以上が自分の範囲で（範囲は can_see_store が見る）。社員(3)未満にはできない＝安全の線。
    when 'people'       then case p_which when 'see_own' then 4 when 'see_all' then 4 when 'pii' then 3 else 99 end
    when 'daily_report' then case p_which when 'see_own' then 4 when 'see_all' then 4 when 'pii' then 3 else 99 end
    -- 店舗ミーティングの全文：社員(3)以上（決まったことだけはアルバイトにも別途）
    when 'meeting_store' then case p_which when 'see_own' then 3 when 'see_all' then 3 when 'pii' then 0 else 99 end
    else case p_which when 'see_own' then 6 when 'see_all' then 6 when 'pii' then 0 else 99 end
  end;
$$;

-- アクセサ：設定行があればそれ、無ければ既定値。pii_floor で下限を固定（設定で広げられない）。
create or replace function access_see_own(p_key text) returns int language sql stable security definer set search_path = public, pg_temp as $$
  select greatest(
    coalesce((select see_own_min from access_rules where tenant_id = current_tenant_id() and key = p_key), access_default(p_key,'see_own')),
    coalesce((select pii_floor   from access_rules where tenant_id = current_tenant_id() and key = p_key), access_default(p_key,'pii')));
$$;
create or replace function access_see_all(p_key text) returns int language sql stable security definer set search_path = public, pg_temp as $$
  select greatest(
    coalesce((select see_all_min from access_rules where tenant_id = current_tenant_id() and key = p_key), access_default(p_key,'see_all')),
    coalesce((select pii_floor   from access_rules where tenant_id = current_tenant_id() and key = p_key), access_default(p_key,'pii')));
$$;
grant execute on function access_default(text,text), access_see_own(text), access_see_all(text) to authenticated;

-- 自店（今の所属店）か
create or replace function is_my_assigned_store(p_store_id uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from assignments a where a.person_id = current_person_id()
    and a.store_id = p_store_id and a.start_on <= current_date and a.end_on is null);
$$;
grant execute on function is_my_assigned_store(uuid) to authenticated;

-- 3) 売上・KPI を見てよいか → 設定(store_sales)を読む形に差し替え（既定は現状と完全一致）
create or replace function can_see_sales(p_store_id uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select
    (my_access_level() >= access_see_all('store_sales'))                               -- 全店
    or (my_access_level() >= access_see_own('store_sales') and is_my_assigned_store(p_store_id)) -- 自店
    or exists ( -- FC（FCオーナー）＝自社のFC店
      select 1 from role_grants g join stores s on s.id = p_store_id
      where g.person_id = current_person_id() and g.role = 'FC' and g.scope = 'company'
        and g.scope_id = s.company_id and s.operation_type = 'fc'
        and g.start_on <= current_date and g.end_on is null )
    or exists ( -- 見られる段階（期限内）
      select 1 from access_overrides o join stores s on s.id = p_store_id
      where o.person_id = current_person_id() and o.starts_on <= current_date
        and (o.expires_on is null or o.expires_on >= current_date)
        and ( o.level = 'MAS'
           or (o.level = 'AREA' and o.scope = 'area'  and o.scope_id = s.area_id)
           or (o.level = 'LEA'  and o.scope = 'store' and o.scope_id = p_store_id) ) );
$$;

-- 4) 人を見てよいか → 「people」のしきい値を読む（範囲は can_see_store）。本部・本人は常に。
create or replace function can_see_person(p_person_id uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select
    is_mas()
    or p_person_id = current_person_id()
    or ( (my_access_level() >= access_see_own('people') or has_active_override())
         and exists (
           select 1 from assignments a
           where a.person_id = p_person_id and a.store_id is not null
             and a.start_on <= current_date and a.end_on is null
             and can_see_store(a.store_id) ) );
$$;

-- 5) RLS：設定は 本部・運営が見られる／変えられるのは運営だけ。記録を残す。
alter table access_rules enable row level security;
drop policy if exists access_rules_sel on access_rules;
create policy access_rules_sel on access_rules for select to authenticated
  using (tenant_id = current_tenant_id() and (is_mas() or is_platform_operator()));
drop policy if exists access_rules_write on access_rules;
create policy access_rules_write on access_rules for all to authenticated
  using (is_platform_operator()) with check (is_platform_operator());

create table if not exists access_admin_log (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  key text not null, field text not null, old_value text, new_value text,
  changed_by uuid references people(id) on delete set null,
  changed_at timestamptz not null default now()
);
alter table access_admin_log enable row level security;
drop policy if exists access_admin_log_sel on access_admin_log;
create policy access_admin_log_sel on access_admin_log for select to authenticated
  using (tenant_id = current_tenant_id() and (is_mas() or is_platform_operator()));

-- 運営が設定を変える（本部スイッチでなく運営だけ・2段階認証）。PII の下限は守る。記録。
create or replace function set_access_rule(
  p_tenant uuid, p_key text, p_label text,
  p_see_own int, p_see_all int, p_write_own int default 99, p_write_all int default 99
) returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare v_floor int := access_default(p_key, 'pii'); v_old record;
begin
  if not is_platform_operator() then raise exception '権限がありません（運営だけが変えられます）'; end if;
  if p_see_own < v_floor then raise exception '安全の線より下げられません（この項目は立場%以上が必要）', v_floor; end if;
  select see_own_min, see_all_min into v_old from access_rules where tenant_id = p_tenant and key = p_key;
  insert into access_rules (tenant_id, key, label, see_own_min, see_all_min, write_own_min, write_all_min, pii_floor, updated_by)
    values (p_tenant, p_key, p_label, greatest(p_see_own, v_floor), p_see_all, p_write_own, p_write_all, v_floor, current_person_id())
  on conflict (tenant_id, key) do update set
    label = excluded.label, see_own_min = excluded.see_own_min, see_all_min = excluded.see_all_min,
    write_own_min = excluded.write_own_min, write_all_min = excluded.write_all_min, updated_by = current_person_id(), updated_at = now();
  insert into access_admin_log (tenant_id, key, field, old_value, new_value, changed_by)
    values (p_tenant, p_key, '見られる立場',
      coalesce('自店'||v_old.see_own_min||'/全店'||v_old.see_all_min,'（既定）'),
      '自店'||greatest(p_see_own,v_floor)||'/全店'||p_see_all, current_person_id());
end $$;
revoke execute on function set_access_rule(uuid,text,text,int,int,int,int) from public, anon;
grant  execute on function set_access_rule(uuid,text,text,int,int,int,int) to authenticated;

-- 運営が会社を選んで設定を読む（acting 無しでも／運営だけ）
create or replace function access_rules_for(p_tenant uuid)
returns table(key text, label text, see_own_min int, see_all_min int, pii_floor int)
language sql stable security definer set search_path = public, pg_temp as $$
  select r.key, r.label, r.see_own_min, r.see_all_min, r.pii_floor
  from access_rules r
  where is_platform_operator() and r.tenant_id = p_tenant
  order by r.key;
$$;
grant execute on function access_rules_for(uuid) to authenticated;

-- 6) 初期値を yellow に登録（現状と一致）。他社は行が無くても access_default で同じ挙動。
insert into access_rules (tenant_id, key, label, see_own_min, see_all_min, pii_floor) values
  ('0000ffff-0000-0000-0000-000000000001','store_sales','店舗の売上・KPI', 2,3,0),
  ('0000ffff-0000-0000-0000-000000000001','store_pl','店舗のPL',           2,3,0),
  ('0000ffff-0000-0000-0000-000000000001','people','人材（人・他人の日報）',4,4,3),
  ('0000ffff-0000-0000-0000-000000000001','daily_report','日報の閲覧',      4,4,3),
  ('0000ffff-0000-0000-0000-000000000001','meeting_store','店舗ミーティング全文',3,3,0)
on conflict (tenant_id, key) do nothing;
