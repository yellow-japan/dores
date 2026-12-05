-- =============================================================
-- DO'reS — 完了写真の読み取りを「その一斉タスクを見てよい人だけ」に絞る（2026-12-05）
--  これまで：task-photos は「同じ会社なら誰でも」読めた（tenant プレフィックスだけ）。
--  これから：パス <tenant_id>/<task_id>/<store_id>/… の task_id を見て、
--            その一斉タスクが自分に見えるとき（本部 or 担当/所属する店がある）だけ読める。
--  ・読む(select)だけを絞る。書く(insert)は従来どおり（complete_store_target で店長以上のみ）。
--  ・冪等（何度流しても同じ）。
-- =============================================================

-- パスの2番目(task_id)の一斉タスクが、呼び出した人に見えるか。
-- RLS の相互参照を避けるため security definer（tasks を直接読む）。
create or replace function task_photo_visible(p_name text)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select exists (
    select 1 from tasks t
    where t.kind = 'broadcast'
      and t.tenant_id = current_tenant_id()
      and t.id = (
        case when split_part(p_name, '/', 2) ~ '^[0-9a-fA-F-]{36}$'
             then split_part(p_name, '/', 2)::uuid end)
      and (is_mas() or broadcast_store_visible(t.id))
  );
$$;
grant execute on function task_photo_visible(text) to authenticated;

-- 読み取りポリシーを差し替え（会社プレフィックスは安いフィルタとして残す）
drop policy if exists task_photos_sel on storage.objects;
create policy task_photos_sel on storage.objects for select to authenticated
  using (
    bucket_id = 'task-photos'
    and name like current_tenant_id()::text || '/%'
    and task_photo_visible(name)
  );
