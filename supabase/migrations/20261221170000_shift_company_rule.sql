-- DO'reS アルバイトの提出の時間ルールを「会社ごと」に・「含んでいればOK」に。代表 2026-12-18。区分DOS。
--  会社で 開始の候補（例 10:00・10:30）と 終わり（例 23:00）を決める。
--  判定：始まり <= 開始候補のいちばん遅いもの かつ 終わり >= 決めた終わり（＝その時間軸を含んでいればOK）。
--  店ごとの part_rule_on/part_starts/part_end は使わなくする（列は残す）。

create table if not exists shift_company_setting (
  tenant_id uuid primary key references tenants(id) on delete cascade default current_tenant_id(),
  part_rule_on boolean not null default false,
  part_starts int[] not null default '{600,630}',   -- 10:00, 10:30
  part_end int not null default 1380,                -- 23:00
  updated_by uuid references people(id) on delete set null, updated_at timestamptz not null default now()
);
alter table shift_company_setting enable row level security;
drop policy if exists scs_sel on shift_company_setting;
create policy scs_sel on shift_company_setting for select to authenticated using (tenant_id = current_tenant_id());

-- 本部だけが会社のルールを決める
create or replace function set_shift_company_rule(p_on boolean, p_starts int[], p_end int)
returns void language plpgsql security definer set search_path=public,pg_temp as $$
begin
  if not is_mas() then raise exception '会社のルールを変えられるのは本部だけです'; end if;
  insert into shift_company_setting (tenant_id, part_rule_on, part_starts, part_end, updated_by)
    values (current_tenant_id(), coalesce(p_on,false), coalesce(p_starts,'{600,630}'), coalesce(p_end,1380), current_person_id())
  on conflict (tenant_id) do update set part_rule_on=coalesce(p_on,false), part_starts=coalesce(p_starts,'{600,630}'), part_end=coalesce(p_end,1380), updated_by=current_person_id(), updated_at=now();
end $$;
revoke execute on function set_shift_company_rule(boolean,int[],int) from public, anon; grant execute on function set_shift_company_rule(boolean,int[],int) to authenticated;

-- 会社のルールを読む（画面用・自分の会社）
create or replace function my_shift_company_rule()
returns table(part_rule_on boolean, part_starts int[], part_end int) language sql stable security definer set search_path=public,pg_temp as $$
  select coalesce(c.part_rule_on,false), coalesce(c.part_starts,'{600,630}'), coalesce(c.part_end,1380)
  from (select current_tenant_id() t) q left join shift_company_setting c on c.tenant_id=q.t;
$$;
grant execute on function my_shift_company_rule() to authenticated;

-- 判定を「会社ごと・含んでいればOK」に（本人がアルバイトで出すときだけ）
create or replace function shift_request_upsert(p_store uuid, p_date date, p_person uuid, p_start int, p_end int, p_memo text, p_help_ok boolean, p_help_stores uuid[])
returns uuid language plpgsql security definer set search_path=public,pg_temp as $$
declare v_pid uuid := shift_period_ensure(p_store, p_date); v_dl date; v_id uuid; v_self boolean; c shift_company_setting%rowtype; v_part boolean; v_maxstart int;
begin
  v_self := (p_person = current_person_id());
  if v_self then
    if not shift_is_member(p_store) then raise exception 'この店に所属していません'; end if;
    select submit_deadline into v_dl from shift_periods where id=v_pid;
    if v_dl is not null and (now() at time zone 'Asia/Tokyo')::date > v_dl then raise exception '締切を過ぎています。店長にご相談ください'; end if;
    -- 会社のルール（含んでいればOK）。アルバイト本人のときだけ。
    select * into c from shift_company_setting where tenant_id=current_tenant_id();
    v_part := exists(select 1 from role_grants g where g.person_id=p_person and g.end_on is null and g.role='PART');
    if found and c.part_rule_on and v_part then
      v_maxstart := (select max(x) from unnest(c.part_starts) x);
      if not (p_start <= v_maxstart and p_end >= c.part_end) then
        raise exception 'このお店は % から % まで を含む時間で出してください',
          (select string_agg(to_char((x || ' minutes')::interval,'HH24:MI'), ' か ' order by x) from unnest(c.part_starts) x),
          to_char((c.part_end || ' minutes')::interval,'HH24:MI');
      end if;
    end if;
  else
    if not can_manage_store_staff(p_store) then raise exception '他の人の希望を直せるのは店長以上・SV・本部だけです'; end if;
  end if;
  if coalesce(p_end,0) <= coalesce(p_start,0) then raise exception '時間を入れてください'; end if;
  insert into shift_requests (tenant_id, period_id, store_id, person_id, business_date, start_min, end_min, memo, help_ok, help_stores)
    values (current_tenant_id(), v_pid, p_store, p_person, p_date, p_start, p_end, nullif(btrim(coalesce(p_memo,'')),''), coalesce(p_help_ok,false), coalesce(p_help_stores,'{}'))
  on conflict (person_id, business_date) do update set store_id=excluded.store_id, period_id=excluded.period_id, start_min=excluded.start_min, end_min=excluded.end_min,
    memo=excluded.memo, help_ok=excluded.help_ok, help_stores=excluded.help_stores, submitted_at=now()
  returning id into v_id;
  if v_self then perform shift_mark_draft(p_store, p_date, p_person); end if;
  return v_id;
end $$;
revoke execute on function shift_request_upsert(uuid,date,uuid,int,int,text,boolean,uuid[]) from public, anon; grant execute on function shift_request_upsert(uuid,date,uuid,int,int,text,boolean,uuid[]) to authenticated;
