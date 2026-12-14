-- DO'reS 売上CSV取り込み：取り込んだファイルの「移した先」を記録。代表決定 2026-12-14。
--   取り込み後に Drive 上で 成功系→「処理済み」/ 失敗→「要確認」へ移す（親の付け替え）。
--   移動はルート(API)側で行い、ここは記録だけ。移動に失敗しても取り込みは成功のまま。

alter table sales_import_log add column if not exists moved_to text;
comment on column sales_import_log.moved_to is '取り込み後にDriveで移した先：処理済み / 要確認 / 移動できませんでした / null(未移動)';

-- 移した先を記録（Driveファイルidで該当行に書く）。service_role(自動) と 本部(手動) が使う。
create or replace function set_sales_import_moved(p_tenant uuid, p_file_id text, p_moved text)
returns boolean language plpgsql security definer set search_path = public, pg_temp as $$
declare v_tenant uuid; v_role text;
begin
  v_role := nullif(current_setting('request.jwt.claims', true), '')::json->>'role';
  if v_role = 'service_role' then
    v_tenant := p_tenant;
  elsif is_mas() then
    v_tenant := current_tenant_id();
  else
    raise exception '権限がありません';
  end if;
  if p_file_id is null then return false; end if;
  update sales_import_log set moved_to = p_moved, updated_at = now()
    where tenant_id = v_tenant and source_file_id = p_file_id;
  return found;
end $$;
revoke execute on function set_sales_import_moved(uuid, text, text) from public, anon;
grant execute on function set_sales_import_moved(uuid, text, text) to authenticated, service_role;
