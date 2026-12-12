-- DO'reS ホーム画面アイコンの未確認バッジ（LINE風）＋通知の受け箱。代表決定 2026-12-12。
--   ・受け箱＝notification_log に url(開く先)・read_at(確認時刻) を足す。
--   ・バッジに数えるのは「確認するもの」＝お知らせ・タスク期限・日報コメント（リマインド/集計は数えない）。
--   ・古い未確認は30日で自動確認。自分の受け箱だけ(RLS)。社員以上（アルバイトは通知が無いので数字も無し）。

alter table notification_log add column if not exists url text;
alter table notification_log add column if not exists read_at timestamptz;
create index if not exists idx_notiflog_unread on notification_log(person_id) where read_at is null;

-- 送信記録（cronが呼ぶ）。url も残す。
drop function if exists mark_notification_sent(uuid,uuid,text,text,text,text);
create or replace function mark_notification_sent(p_tenant uuid, p_person uuid, p_type text, p_ref text, p_title text, p_body text, p_url text default null)
returns void language sql security definer set search_path = public, pg_temp as $$
  insert into notification_log (tenant_id, person_id, type, ref, title, body, url)
  values (p_tenant, p_person, p_type, p_ref, p_title, p_body, p_url)
  on conflict (person_id, type, ref) do nothing;
$$;
revoke execute on function mark_notification_sent(uuid,uuid,text,text,text,text,text) from public, anon, authenticated;
grant  execute on function mark_notification_sent(uuid,uuid,text,text,text,text,text) to service_role;

-- バッジに数える種類（確認するものだけ）
create or replace function notif_badge_types()
returns text[] language sql immutable set search_path = public, pg_temp as $$
  select array['notice','task_due','report_comment']::text[];
$$;

-- 自分の未確認件数（確認する種類・30日以内・未確認）
create or replace function my_unread_count()
returns int language sql stable security definer set search_path = public, pg_temp as $$
  select count(*)::int from notification_log
   where person_id = current_person_id() and read_at is null
     and type = any(notif_badge_types()) and sent_at > now() - interval '30 days';
$$;
grant execute on function my_unread_count() to authenticated;

-- cron用：その人の未確認件数（送信プッシュに入れる）
create or replace function unread_count_for(p_person uuid)
returns int language sql stable security definer set search_path = public, pg_temp as $$
  select count(*)::int from notification_log
   where person_id = p_person and read_at is null
     and type = any(notif_badge_types()) and sent_at > now() - interval '30 days';
$$;
revoke execute on function unread_count_for(uuid) from public, anon, authenticated;
grant  execute on function unread_count_for(uuid) to service_role;

-- 受け箱の一覧（最近の通知・自分の分）
create or replace function my_inbox(p_limit int default 30)
returns table(type text, ref text, title text, body text, url text, sent_at timestamptz, read_at timestamptz)
language sql stable security definer set search_path = public, pg_temp as $$
  select type, ref, title, body, url, sent_at, read_at
    from notification_log
   where person_id = current_person_id()
   order by sent_at desc
   limit greatest(1, least(p_limit, 100));
$$;
grant execute on function my_inbox(int) to authenticated;

-- 1件を確認済みに（本人の分だけ）
create or replace function mark_notification_read(p_type text, p_ref text)
returns void language sql security definer set search_path = public, pg_temp as $$
  update notification_log set read_at = now()
   where person_id = current_person_id() and type = p_type and ref = p_ref and read_at is null;
$$;
grant execute on function mark_notification_read(text,text) to authenticated;

-- すべて確認済みに
create or replace function mark_all_notifications_read()
returns void language sql security definer set search_path = public, pg_temp as $$
  update notification_log set read_at = now()
   where person_id = current_person_id() and read_at is null;
$$;
grant execute on function mark_all_notifications_read() to authenticated;

-- 日報を開いたとき等：種類ごとにまとめて確認済みに（例 report_comment）
create or replace function mark_notifications_read_type(p_type text)
returns void language sql security definer set search_path = public, pg_temp as $$
  update notification_log set read_at = now()
   where person_id = current_person_id() and type = p_type and read_at is null;
$$;
grant execute on function mark_notifications_read_type(text) to authenticated;

-- 古い未確認は30日で自動確認（cronが呼ぶ）
create or replace function auto_read_old_notifications()
returns void language sql security definer set search_path = public, pg_temp as $$
  update notification_log set read_at = now()
   where read_at is null and sent_at < now() - interval '30 days';
$$;
revoke execute on function auto_read_old_notifications() from public, anon, authenticated;
grant  execute on function auto_read_old_notifications() to service_role;

-- 元の画面で確認したら、対応する通知も確認済みに（トリガ）
--  お知らせを読んだ（notice_acks 追加）→ そのお知らせ通知を確認済み
create or replace function trg_ack_read_notif() returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  update notification_log set read_at = now()
   where person_id = new.person_id and type = 'notice' and ref = new.notice_id::text and read_at is null;
  return new;
end $$;
drop trigger if exists ack_read_notif on notice_acks;
create trigger ack_read_notif after insert on notice_acks for each row execute function trg_ack_read_notif();

--  タスクを完了した → そのタスク期限の通知を確認済み
create or replace function trg_task_done_read_notif() returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if new.status = 'done' and coalesce(old.status,'') <> 'done' and new.assignee_person_id is not null then
    update notification_log set read_at = now()
     where person_id = new.assignee_person_id and type = 'task_due' and ref = new.id::text and read_at is null;
  end if;
  return new;
end $$;
drop trigger if exists task_done_read_notif on tasks;
create trigger task_done_read_notif after update on tasks for each row execute function trg_task_done_read_notif();
