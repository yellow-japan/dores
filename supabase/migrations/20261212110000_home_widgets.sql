-- DO'reS 配布前の設定 ②「ホームのウィジェット」(home_widgets)。
--  会社ごと・立場ごと（1アルバイト〜6本部）に、ホームに置く部品・大きさ(小中大)・並び順を運営が決める。
--  初期並び＝今の出し分けのまま（部品の表示は従来どおり「使える機能＋立場」でも絞られる）。本人は並べ替え不可(v1)。冪等・前方追加。

create table if not exists home_layout (
  tenant_id  uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  level      int  not null check (level between 1 and 6),   -- 1アルバイト/2トップドリーマー/3社員/4店長/5SV・マネージャー/6本部
  widget_key text not null,                                 -- notices/calendar/myStore/shift/task/dailyReport/myPeoplePower
  size       text not null default 'small' check (size in ('small','medium','large')),
  sort_order int  not null default 0,
  enabled    boolean not null default true,
  updated_by uuid references people(id) on delete set null,
  updated_at timestamptz not null default now(),
  primary key (tenant_id, level, widget_key)
);
comment on table home_layout is 'ホームのウィジェットの並び。会社ごと・立場ごと。無ければ home_default_layout（＝今の出し分け）。運営だけが変更。';

-- 既定の並び（行が無いとき＝今の出し分けのまま）
create or replace function home_default_layout()
returns jsonb language sql immutable set search_path = public, pg_temp as $$
  select jsonb_build_array(
    jsonb_build_object('widget_key','notices',      'size','large','sort_order',1,'enabled',true),
    jsonb_build_object('widget_key','calendar',     'size','small','sort_order',2,'enabled',true),
    jsonb_build_object('widget_key','myStore',      'size','small','sort_order',3,'enabled',true),
    jsonb_build_object('widget_key','shift',        'size','small','sort_order',4,'enabled',true),
    jsonb_build_object('widget_key','task',         'size','small','sort_order',5,'enabled',true),
    jsonb_build_object('widget_key','dailyReport',  'size','large','sort_order',6,'enabled',true),
    jsonb_build_object('widget_key','myPeoplePower','size','large','sort_order',7,'enabled',true)
  );
$$;
grant execute on function home_default_layout() to authenticated;

-- 本人のホームの並び（自分の立場の設定・無ければ既定）
create or replace function my_home_layout()
returns jsonb language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(
    (select jsonb_agg(jsonb_build_object('widget_key',widget_key,'size',size,'sort_order',sort_order,'enabled',enabled) order by sort_order)
     from home_layout
     where tenant_id = current_acting_tenant_id()
       and level = least(greatest(my_access_level(),1),6)),
    home_default_layout());
$$;
grant execute on function my_home_layout() to authenticated;

-- RLS：設定は 本部・運営が読める／変えるのは運営だけ
alter table home_layout enable row level security;
drop policy if exists home_layout_sel on home_layout;
create policy home_layout_sel on home_layout for select to authenticated
  using (tenant_id = current_acting_tenant_id() and (is_mas() or is_platform_operator()));
drop policy if exists home_layout_write on home_layout;
create policy home_layout_write on home_layout for all to authenticated
  using (is_platform_operator()) with check (is_platform_operator());

-- 運営が会社を選んで読む（acting無しでも／運営だけ）
create or replace function home_layout_for(p_tenant uuid, p_level int)
returns jsonb language sql stable security definer set search_path = public, pg_temp as $$
  select case when not is_platform_operator() then null else coalesce(
    (select jsonb_agg(jsonb_build_object('widget_key',widget_key,'size',size,'sort_order',sort_order,'enabled',enabled) order by sort_order)
     from home_layout where tenant_id = p_tenant and level = p_level),
    home_default_layout()) end;
$$;
grant execute on function home_layout_for(uuid,int) to authenticated;

-- 運営が立場ごとの並びを保存（その立場の行を入れ替え・運営だけ・記録）
create or replace function set_home_layout(p_tenant uuid, p_level int, p_items jsonb)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare v_obj jsonb;
begin
  if not is_platform_operator() then raise exception '権限がありません（運営だけが変えられます）'; end if;
  if p_level < 1 or p_level > 6 then raise exception '立場が不正です'; end if;
  delete from home_layout where tenant_id = p_tenant and level = p_level;
  for v_obj in select value from jsonb_array_elements(p_items) loop
    insert into home_layout (tenant_id, level, widget_key, size, sort_order, enabled, updated_by)
      values (p_tenant, p_level, v_obj->>'widget_key',
              coalesce(v_obj->>'size','small'),
              coalesce((v_obj->>'sort_order')::int, 0),
              coalesce((v_obj->>'enabled')::boolean, true), current_person_id());
  end loop;
  insert into access_admin_log (tenant_id, key, field, old_value, new_value, changed_by)
    values (p_tenant, 'home:'||p_level, 'ホームの並び', null, (select count(*)::text from home_layout where tenant_id=p_tenant and level=p_level)||'部品', current_person_id());
end $$;
revoke execute on function set_home_layout(uuid,int,jsonb) from public, anon;
grant  execute on function set_home_layout(uuid,int,jsonb) to authenticated;
