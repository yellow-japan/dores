-- 画面の枠（app/(main)/layout.tsx）の下準備を1回にまとめる（速さと見やすさ v2・2026-12-26）
--   いままで：本人・会社名・店の名前・背景を薄く・アルバイトか・タスクが使えるか・シフト/打刻・運営の入室 を約10回の順番待ちで聞いていた。
--   これから：my_shell_context() 1回で返す。判定は今ある関数（am_i_part・can_use_tasks・current_*）をそのまま呼ぶ＝答えは同じ。
--   security definer なので表の読み取り制限(RLS)は効かない → かならず「自分（auth.uid()）」の分だけを返す。

create or replace function my_shell_context()
returns table(
  person_id uuid,
  display_name text,
  store_name text,
  bg_dim boolean,
  is_part boolean,
  can_use_tasks boolean,
  shift_store_id uuid,
  use_shifts boolean,
  use_timecard boolean,
  home_tenant_id uuid,
  acting_tenant_id uuid,
  company_name text,
  background_image_path text,
  ops_session_id uuid,
  ops_company_name text
)
language sql stable security definer set search_path = public, pg_temp as $$
  with me as (
    select p.id, p.display_name, p.bg_dim from people p where p.auth_user_id = auth.uid()
  ),
  t as (
    select current_tenant_id() as home, current_acting_tenant_id() as acting
  ),
  -- 店の名前：今の主所属の店（lib/data.ts getStoreName と同じ条件）
  st as (
    select s.name from me
    join assignments a on a.person_id = me.id and a.end_on is null and a.assignment_type = 'primary' and a.store_id is not null
    join stores s on s.id = a.store_id
    limit 1
  ),
  -- シフト/打刻：今の所属の店（lib/shift-store.ts myStoreShiftFlags と同じ条件。主所属を先に）
  sh as (
    select a.store_id from me
    join assignments a on a.person_id = me.id and a.end_on is null and a.store_id is not null
    order by (a.assignment_type = 'primary') desc
    limit 1
  ),
  -- 運営の入室：自分の入室記録だけ（ほかの運営の人の入室は出さない）。いちばん新しい開いている1件。
  ops as (
    select s.id, s.target_tenant_id, tn.display_name
    from me
    join company_access_sessions s on s.person_id = me.id and s.exited_at is null
    left join tenants tn on tn.id = s.target_tenant_id
    order by s.entered_at desc
    limit 1
  )
  select
    me.id,
    me.display_name,
    (select name from st),
    coalesce(me.bg_dim, false),
    case when me.id is null then false else coalesce(am_i_part(), false) end,
    case when me.id is null then false else coalesce(can_use_tasks(), false) end,
    (select store_id from sh),
    coalesce((select ss.use_shifts from shift_store_setting ss where ss.store_id = (select store_id from sh)), false),
    coalesce((select ss.use_timecard from shift_store_setting ss where ss.store_id = (select store_id from sh)), false),
    t.home,
    t.acting,
    (select tn.display_name from tenants tn where tn.id = t.acting),
    (select tn.background_image_path from tenants tn where tn.id = t.acting),
    -- 所属以外の会社に入っている間だけ帯を出す（layout のこれまでの条件と同じ）
    (select o.id from ops o where t.home is not null and o.target_tenant_id <> t.home),
    (select o.display_name from ops o where t.home is not null and o.target_tenant_id <> t.home)
  from t
  left join me on true;
$$;
revoke execute on function my_shell_context() from public;
revoke execute on function my_shell_context() from anon;
grant  execute on function my_shell_context() to authenticated;
comment on function my_shell_context() is
  '画面の枠に要る「自分の」情報を1回で返す：本人・主所属の店名・背景を薄く・アルバイトか・タスクが使えるか・シフト/打刻（所属の店）・所属の会社と今見ている会社（会社名・背景）・運営の入室（自分の入室だけ・所属以外の会社のとき）。判定は今ある関数を呼ぶので答えは同じ。';
