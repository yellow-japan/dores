-- DO'reS 通知：本部の「テスト通知を送る」。相手を選べる（全員／店ごと／人を選ぶ）。
--   区分アルバイト(PART)は対象にしない。本部だけ。
--   送信先の一覧（名前・購読済みか）を返す。実際の送信はサーバー側(web-push)で行う。

create or replace function notification_test_recipients(
  p_kind       text,
  p_store      uuid default null,
  p_person_ids uuid[] default null
)
returns table(person_id uuid, display_name text, subscribed boolean)
language sql stable security definer set search_path = public, pg_temp as $$
  select pe.id,
         coalesce(nullif(btrim(pe.nickname), ''), pe.display_name) as display_name,
         exists (select 1 from push_subscriptions s where s.person_id = pe.id) as subscribed
  from people pe
  where is_mas()                                   -- 本部だけ（それ以外は0件）
    and pe.tenant_id = current_acting_tenant_id()
    and pe.employment_status = 'active'
    and not is_part_person(pe.id)                   -- アルバイトは対象にしない
    and (
          p_kind = 'all'
       or (p_kind = 'store'  and exists (select 1 from assignments a
             where a.person_id = pe.id and a.end_on is null and a.store_id = p_store))
       or (p_kind = 'people' and pe.id = any (coalesce(p_person_ids, '{}'::uuid[])))
    )
  order by pe.employee_code;
$$;
grant execute on function notification_test_recipients(text, uuid, uuid[]) to authenticated;
