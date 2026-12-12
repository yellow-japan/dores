-- DO'reS 配布前③「スマホの通知」(notifications)。Web Push（PWA）。
--  6種類：日報の書き忘れ/タスクの期限/期限切れのまとめ/お知らせ/予定/日報へのコメント。
--  時刻・ON/OFFは会社ごとに運営が設定（初期＝指示書の表）。本人は種類ごとに切れる。送った記録で二重送信を防ぐ。
--  鍵(VAPID)はVercel環境変数（サーバーだけ）。冪等・前方追加。

-- 機能として登録（会社ごとに出し分け）
insert into features (key, name, description, stage, layer, current_version, sort_order, category) values
  ('notifications','スマホの通知','ホーム画面に追加したスマホにWeb Pushで届ける','planning','FUTURE','v1.0',240,'daily')
on conflict (key) do update set name=excluded.name, description=excluded.description;

-- 端末の購読（1人が複数端末OK）。本人が「通知を受け取る」を押すと入る。
create table if not exists push_subscriptions (
  id         uuid primary key default gen_random_uuid(),
  tenant_id  uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  person_id  uuid not null references people(id)  on delete restrict,
  endpoint   text not null unique,
  p256dh     text not null,
  auth       text not null,
  user_agent text,
  created_at timestamptz not null default now(),
  last_ok_at timestamptz
);
create index if not exists idx_push_person on push_subscriptions(person_id);

-- 会社ごとの通知設定（種類・時刻(JST)・ON/OFF）。初期＝指示書の表。
create table if not exists notification_settings (
  tenant_id  uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  type       text not null,
  hour       int,                 -- JSTの時刻（決まった時刻に送る種類だけ。出来事で送る種類は null）
  enabled    boolean not null default true,
  updated_by uuid references people(id) on delete set null,
  updated_at timestamptz not null default now(),
  primary key (tenant_id, type)
);

-- 本人の種類ごとのON/OFF（切れる）
create table if not exists notification_prefs (
  person_id uuid not null references people(id) on delete restrict,
  type      text not null,
  enabled   boolean not null default true,
  updated_at timestamptz not null default now(),
  primary key (person_id, type)
);

-- 送った記録（二重送信を防ぐ）。ref＝日付やお知らせID等で1回だけ。
create table if not exists notification_log (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  person_id uuid not null references people(id) on delete restrict,
  type text not null,
  ref  text not null,
  title text, body text,
  sent_at timestamptz not null default now(),
  unique (person_id, type, ref)
);
create index if not exists idx_notiflog_tenant on notification_log(tenant_id, sent_at desc);

-- 種類の既定の時刻・ON（指示書の表）。行が無いときのフォールバック。
create or replace function notification_default(p_type text, p_which text)
returns int language sql immutable set search_path = public, pg_temp as $$
  select case p_type
    when 'daily_missing'   then case p_which when 'hour' then 23 else 1 end   -- 23時（締めの2時間前）
    when 'task_due'        then case p_which when 'hour' then 9  else 1 end
    when 'overdue_summary' then case p_which when 'hour' then 9  else 1 end
    when 'schedule'        then case p_which when 'hour' then 18 else 1 end   -- 前日18時
    when 'notice'          then case p_which when 'hour' then -1 else 1 end   -- 出たとき（時刻なし）
    when 'report_comment'  then case p_which when 'hour' then -1 else 1 end
    else case p_which when 'hour' then -1 else 1 end
  end;  -- which='on' は 1=ON
$$;
grant execute on function notification_default(text,text) to authenticated;

-- 初期値を yellow に登録（指示書の表）
insert into notification_settings (tenant_id, type, hour, enabled) values
  ('0000ffff-0000-0000-0000-000000000001','daily_missing',  23, true),
  ('0000ffff-0000-0000-0000-000000000001','task_due',        9, true),
  ('0000ffff-0000-0000-0000-000000000001','overdue_summary', 9, true),
  ('0000ffff-0000-0000-0000-000000000001','schedule',       18, true),
  ('0000ffff-0000-0000-0000-000000000001','notice',         -1, true),
  ('0000ffff-0000-0000-0000-000000000001','report_comment', -1, true)
on conflict (tenant_id, type) do nothing;

-- -------- 本人が使うRPC --------
-- 購読を保存（「通知を受け取る」を押したとき）。本人の分だけ。
create or replace function save_push_subscription(p_endpoint text, p_p256dh text, p_auth text, p_ua text default null)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare v_me uuid := current_person_id();
begin
  if v_me is null then raise exception 'ログインが必要です'; end if;
  insert into push_subscriptions (tenant_id, person_id, endpoint, p256dh, auth, user_agent)
    values (current_tenant_id(), v_me, p_endpoint, p_p256dh, p_auth, p_ua)
  on conflict (endpoint) do update set person_id = excluded.person_id, p256dh = excluded.p256dh, auth = excluded.auth, user_agent = excluded.user_agent;
end $$;
grant execute on function save_push_subscription(text,text,text,text) to authenticated;

create or replace function delete_push_subscription(p_endpoint text)
returns void language sql security definer set search_path = public, pg_temp as $$
  delete from push_subscriptions where endpoint = p_endpoint and person_id = current_person_id();
$$;
grant execute on function delete_push_subscription(text) to authenticated;

-- 本人の通知ON/OFF（6種類・無ければ既定ON）
create or replace function my_notification_prefs()
returns table(type text, enabled boolean) language sql stable security definer set search_path = public, pg_temp as $$
  select t.type, coalesce(p.enabled, true) as enabled
  from (values ('daily_missing'),('task_due'),('overdue_summary'),('schedule'),('notice'),('report_comment')) as t(type)
  left join notification_prefs p on p.person_id = current_person_id() and p.type = t.type;
$$;
grant execute on function my_notification_prefs() to authenticated;

create or replace function set_notification_pref(p_type text, p_enabled boolean)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if current_person_id() is null then raise exception 'ログインが必要です'; end if;
  insert into notification_prefs (person_id, type, enabled) values (current_person_id(), p_type, p_enabled)
  on conflict (person_id, type) do update set enabled = excluded.enabled, updated_at = now();
end $$;
grant execute on function set_notification_pref(text,boolean) to authenticated;

-- -------- 運営の設定RPC --------
create or replace function notification_settings_for(p_tenant uuid)
returns table(type text, hour int, enabled boolean) language sql stable security definer set search_path = public, pg_temp as $$
  select s.type, s.hour, s.enabled from notification_settings s
  where is_platform_operator() and s.tenant_id = p_tenant order by s.type;
$$;
grant execute on function notification_settings_for(uuid) to authenticated;

create or replace function set_notification_setting(p_tenant uuid, p_type text, p_hour int, p_enabled boolean)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not is_platform_operator() then raise exception '権限がありません（運営だけ）'; end if;
  insert into notification_settings (tenant_id, type, hour, enabled, updated_by)
    values (p_tenant, p_type, p_hour, p_enabled, current_person_id())
  on conflict (tenant_id, type) do update set hour = excluded.hour, enabled = excluded.enabled, updated_by = current_person_id(), updated_at = now();
end $$;
revoke execute on function set_notification_setting(uuid,text,int,boolean) from public, anon;
grant  execute on function set_notification_setting(uuid,text,int,boolean) to authenticated;

-- -------- RLS --------
alter table push_subscriptions   enable row level security;
alter table notification_settings enable row level security;
alter table notification_prefs   enable row level security;
alter table notification_log     enable row level security;
-- 購読・設定・ログは本人/本部/運営だけ読む。書き込みはRPC(definer)経由。
drop policy if exists push_sub_sel on push_subscriptions;
create policy push_sub_sel on push_subscriptions for select to authenticated using (person_id = current_person_id() or is_platform_operator());
drop policy if exists notif_set_sel on notification_settings;
create policy notif_set_sel on notification_settings for select to authenticated using (tenant_id = current_acting_tenant_id() and (is_mas() or is_platform_operator()));
drop policy if exists notif_pref_sel on notification_prefs;
create policy notif_pref_sel on notification_prefs for select to authenticated using (person_id = current_person_id());
drop policy if exists notif_log_sel on notification_log;
create policy notif_log_sel on notification_log for select to authenticated using (person_id = current_person_id() or is_platform_operator());
