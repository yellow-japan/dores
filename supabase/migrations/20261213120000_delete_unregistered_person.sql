-- DO'reS 登録前の人を「削除」できるようにする（本部だけ）。代表決定 2026-12-13。
--   ・対象は「まだログイン登録していない人」(auth_user_id is null) だけ。登録済みは退職を使う。
--   ・日報・タスク・売上の入力・応募からの採用など、その人のデータが何も無ければ完全に消す（招待・登録リンクも消える）。
--   ・何かデータがあるときは消さず「データがあるので削除できません。退職にしてください」。
--   ・記録は「消した人のIDと日時だけ」。名前など個人情報は残さない（人物IDも残さない＝消えるので）。

-- 1) 削除の記録（個人情報なし）。消した人(本部)のIDと日時だけ。
create table if not exists person_deletions (
  id         uuid primary key default gen_random_uuid(),
  tenant_id  uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  deleted_by uuid references people(id) on delete set null,
  deleted_at timestamptz not null default now()
);
comment on table person_deletions is '登録前の人を削除した記録。個人情報は残さない（消した人のIDと日時だけ）。';
alter table person_deletions enable row level security;
drop policy if exists person_deletions_sel on person_deletions;
create policy person_deletions_sel on person_deletions for select to authenticated
  using (tenant_id = current_tenant_id() and (is_mas() or is_platform_operator()));
-- 書き込みは下の RPC(definer) からのみ。

-- 2) 登録前の人を削除（本部だけ）。データがあれば断る。構造の行は消してから本人を消す。
create or replace function delete_unregistered_person(p_person uuid)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare v_tenant uuid := current_acting_tenant_id();
begin
  if not is_mas() then raise exception '削除できるのは本部だけです'; end if;
  if not exists (select 1 from people where id = p_person and tenant_id = v_tenant) then
    raise exception 'この会社の人ではありません'; end if;
  if (select auth_user_id from people where id = p_person) is not null then
    raise exception 'この人はログイン登録済みです。削除はできません（退職を使ってください）';
  end if;

  -- データがある人は消さない（代表例：日報・タスク・売上の入力・応募からの採用）。
  if exists (select 1 from daily_reports     where person_id = p_person)
     or exists (select 1 from tasks          where assignee_person_id = p_person)
     or exists (select 1 from store_daily_sales where imported_by = p_person)
     or exists (select 1 from applications   where hired_person_id = p_person)
  then
    raise exception 'データがあるので削除できません。退職にしてください';
  end if;

  -- ここから削除。構造（追加や立場で自動でできる行）を消してから本人を消す。
  -- 想定外の参照(on delete restrict)が残っていたら FK 違反になるので、同じ案内に変える。
  -- （この begin..exception はセーブポイント＝途中まで消えた分も巻き戻る。部分削除は起きない。）
  begin
    delete from people_admin_log     where person_id = p_person;
    delete from registration_invites where person_id = p_person;  -- 招待・登録リンクを無効化（＝消す）
    delete from access_overrides     where person_id = p_person;
    delete from notification_prefs   where person_id = p_person;
    delete from rank_history         where person_id = p_person;
    delete from role_grants          where person_id = p_person;
    delete from assignments          where person_id = p_person;
    delete from employment_history   where person_id = p_person;
    delete from person_codes         where person_id = p_person;
    delete from people_private        where person_id = p_person;
    delete from people_school         where person_id = p_person;
    delete from people               where id = p_person;
  exception when foreign_key_violation then
    raise exception 'データがあるので削除できません。退職にしてください';
  end;

  insert into person_deletions (tenant_id, deleted_by) values (v_tenant, current_person_id());
end $$;
revoke execute on function delete_unregistered_person(uuid) from public, anon;
grant  execute on function delete_unregistered_person(uuid) to authenticated;
