-- DO'reS 登録前の人の削除 v2（本部だけ）。代表決定 2026-12-13。
--   v1(20261213120000) では「店長など自動でできた関連行(例:カレンダー対象・お知らせ既読・部門リード)」が
--   残っていると FK で止まり、データが無い人まで消せなかった。
--   v2：本当のデータ（日報・タスク・売上の入力・採用など）だけで止める。
--       それ以外の“関連”は本人と一緒に消す。止まった理由も具体的に出す。

-- 記録テーブル（v1 未適用でも動くように再掲・冪等）。個人情報は残さない。
create table if not exists person_deletions (
  id         uuid primary key default gen_random_uuid(),
  tenant_id  uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  deleted_by uuid references people(id) on delete set null,
  deleted_at timestamptz not null default now()
);
alter table person_deletions enable row level security;
drop policy if exists person_deletions_sel on person_deletions;
create policy person_deletions_sel on person_deletions for select to authenticated
  using (tenant_id = current_tenant_id() and (is_mas() or is_platform_operator()));

create or replace function delete_unregistered_person(p_person uuid)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare v_tenant uuid := current_acting_tenant_id(); v_reason text; v_con text;
begin
  if not is_mas() then raise exception '削除できるのは本部だけです'; end if;
  if not exists (select 1 from people where id = p_person and tenant_id = v_tenant) then
    raise exception 'この会社の人ではありません'; end if;
  if (select auth_user_id from people where id = p_person) is not null then
    raise exception 'この人はログイン登録済みです。削除はできません（退職を使ってください）';
  end if;

  -- 本当のデータがあれば消さない（止まった理由を具体的に出す）。
  v_reason := case
    when exists (select 1 from daily_reports          where person_id = p_person)        then '日報'
    when exists (select 1 from daily_report_comments  where author_person_id = p_person) then '日報のコメント'
    when exists (select 1 from daily_report_days_off  where person_id = p_person)        then '日報の休み登録'
    when exists (select 1 from tasks                  where assignee_person_id = p_person) then '担当タスク'
    when exists (select 1 from notices                where created_by = p_person)        then '作成したお知らせ'
    when exists (select 1 from store_daily_sales      where imported_by = p_person)       then '入力した売上'
    when exists (select 1 from applications           where hired_person_id = p_person)   then '採用（応募）からの登録'
    else null end;
  if v_reason is not null then
    raise exception 'データ（%）があるので削除できません。退職にしてください', v_reason;
  end if;

  -- ここから削除。自動でできた“関連”は本人と一緒に消す。想定外の restrict が残れば FK 違反→同じ案内（巻き戻る）。
  begin
    -- 立場・構造
    delete from department_leads       where person_id = p_person;
    delete from access_overrides       where person_id = p_person;
    delete from rank_history           where person_id = p_person;
    delete from role_grants            where person_id = p_person;
    delete from assignments            where person_id = p_person;
    delete from employment_history     where person_id = p_person;
    delete from person_codes           where person_id = p_person;
    delete from people_private         where person_id = p_person;
    delete from people_school          where person_id = p_person;
    -- 招待・登録リンク
    delete from registration_invites   where person_id = p_person;
    -- 通知・お知らせ
    delete from notification_prefs     where person_id = p_person;
    delete from notification_log       where person_id = p_person;
    delete from push_subscriptions     where person_id = p_person;
    delete from notice_acks            where person_id = p_person;
    -- カレンダー
    delete from calendar_attendance    where person_id = p_person;
    delete from calendar_event_tasks   where person_id = p_person;
    delete from calendar_ical_tokens   where person_id = p_person;
    -- 日報の既読
    delete from daily_report_reads     where reader_person_id = p_person;
    -- 個人情報アクセス（運営向け記録）
    delete from private_access_log     where viewer_person_id = p_person or target_person_id = p_person;
    delete from private_access_grants  where person_id = p_person;
    -- 会社間アクセス・運営（登録前の人は通常持たないが念のため）
    delete from company_access_actions  where person_id = p_person;
    delete from company_access_sessions where person_id = p_person;
    delete from company_access_grants   where person_id = p_person;
    delete from platform_backup_codes   where person_id = p_person;
    delete from platform_admins         where person_id = p_person;
    -- 退職の予約（通常は無い）
    delete from resignations           where person_id = p_person;
    -- 記録（本人ぶん）
    delete from people_admin_log       where person_id = p_person;
    -- 本人
    delete from people                 where id = p_person;
  exception when foreign_key_violation then
    -- どの関連が残って止まったかを出す（想定外のテーブルを次で消せるように）。
    get stacked diagnostics v_con = constraint_name;
    raise exception 'データがあるので削除できません。退職にしてください（残り：%）', coalesce(v_con, '不明');
  end;

  insert into person_deletions (tenant_id, deleted_by) values (v_tenant, current_person_id());
end $$;
revoke execute on function delete_unregistered_person(uuid) from public, anon;
grant  execute on function delete_unregistered_person(uuid) to authenticated;
