-- DO'reS 通知：本部が「会社で要らない通知」をオン/オフできる（本部機能）。
--   既定は6種類とも「オン」。本部は必要ないものだけオフにできる。
--   時刻などの細かい設定は従来どおり運営だけ（本部はオン/オフのみ）。

-- 本部(または運営)が、自分の会社の通知種類をオン/オフする。
--   既存の行の時刻は変えない（運営が決めた時刻を保つ）。無ければ既定の時刻で作る。
create or replace function set_notification_enabled(p_type text, p_enabled boolean)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare v_tenant uuid := current_acting_tenant_id();
begin
  if not (is_mas() or is_platform_operator()) then
    raise exception '権限がありません（本部だけ）';
  end if;
  if p_type not in ('daily_missing','task_due','overdue_summary','schedule','notice','report_comment') then
    raise exception '不明な通知の種類です';
  end if;
  insert into notification_settings (tenant_id, type, hour, enabled, updated_by)
    values (v_tenant, p_type, notification_default(p_type, 'hour'), p_enabled, current_person_id())
  on conflict (tenant_id, type) do update
    set enabled = excluded.enabled, updated_by = current_person_id(), updated_at = now();
end $$;
revoke execute on function set_notification_enabled(text, boolean) from public, anon;
grant  execute on function set_notification_enabled(text, boolean) to authenticated;

-- 本部用：自分の会社の通知オン/オフ一覧（6種類・行が無ければ既定ON）。
create or replace function my_company_notification_settings()
returns table(type text, enabled boolean)
language sql security definer set search_path = public, pg_temp as $$
  select t.type, coalesce(s.enabled, true) as enabled
  from (values ('daily_missing'),('task_due'),('overdue_summary'),('schedule'),('notice'),('report_comment')) as t(type)
  left join notification_settings s
    on s.tenant_id = current_acting_tenant_id() and s.type = t.type
  where is_mas() or is_platform_operator();
$$;
grant execute on function my_company_notification_settings() to authenticated;
