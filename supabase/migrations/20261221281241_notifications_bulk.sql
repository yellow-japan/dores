-- DO'reS 通知の cron を大人数でも60秒に収める：まとめて処理する関数。代表 2026-12-21。区分CORE。
--  これまで cron は1人ずつ「未読数を引く／送信記録を書く」を往復していた → まとめて1回に。

-- 未読数（バッジ用）を複数人まとめて
create or replace function unread_counts_for(p_persons uuid[])
returns table(person_id uuid, n int)
language sql stable security definer set search_path = public, pg_temp as $$
  select nl.person_id, count(*)::int
    from notification_log nl
   where nl.person_id = any(p_persons) and nl.read_at is null
     and nl.type = any(notif_badge_types()) and nl.sent_at > now() - interval '30 days'
   group by nl.person_id;
$$;
revoke execute on function unread_counts_for(uuid[]) from public, anon;
grant execute on function unread_counts_for(uuid[]) to service_role;

-- 送信記録をまとめて（p_rows = [{tenant,person,type,ref,title,body,url}...]）。入った件数を返す。
create or replace function mark_notifications_sent_bulk(p_rows jsonb)
returns int language plpgsql security definer set search_path = public, pg_temp as $$
declare n int;
begin
  insert into notification_log (tenant_id, person_id, type, ref, title, body, url)
  select (x->>'tenant')::uuid, (x->>'person')::uuid, x->>'type', x->>'ref', x->>'title', x->>'body', nullif(x->>'url','')
    from jsonb_array_elements(coalesce(p_rows,'[]'::jsonb)) x
  on conflict (person_id, type, ref) do nothing;
  get diagnostics n = row_count;
  return n;
end $$;
revoke execute on function mark_notifications_sent_bulk(jsonb) from public, anon;
grant execute on function mark_notifications_sent_bulk(jsonb) to service_role;
