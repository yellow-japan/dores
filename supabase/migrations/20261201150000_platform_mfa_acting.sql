-- =============================================================
-- DO'reS STEP5 追加 — 運営の「他社に入る」「他社として読む」も2段階認証(aal2)必須に
--  ・入室記録の作成(cas_ins) に is_platform_operator() を追加。
--  ・current_acting_tenant_id()（今どの会社として動いているか）を、
--    2段階認証済み(is_platform_operator)のときだけ対象会社を返すよう変更。
--    → 他社データの閲覧RLSは tenant_id = current_acting_tenant_id() で判定しているので、
--      aal1 では対象会社にならず（自社に戻る）＝他社データは読めない。
-- =============================================================

-- 「今どの会社として動いているか」：開いている入室記録＋有効な許可＋【2段階認証済み】のときだけ対象会社
create or replace function current_acting_tenant_id()
returns uuid language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(
    (
      select s.target_tenant_id
      from company_access_sessions s
      where s.person_id = current_person_id()
        and s.target_tenant_id = nullif(current_setting('request.acting_tenant', true), '')::uuid
        and s.exited_at is null
        and s.entered_at >= now() - interval '8 hours'
        and can_enter_tenant(s.target_tenant_id)
        and is_platform_operator()
      order by s.entered_at desc
      limit 1
    ),
    current_tenant_id()
  );
$$;
comment on function current_acting_tenant_id() is
  '今どの会社として動いているか。開いている入室記録(8時間以内)＋有効な許可＋2段階認証(aal2)のときだけその会社。無ければ自分の所属会社。';

-- 他社に入る（入室記録の作成）も2段階認証必須
drop policy if exists cas_ins on company_access_sessions;
create policy cas_ins on company_access_sessions for insert to authenticated
  with check (
    person_id = current_person_id()
    and can_enter_tenant(target_tenant_id)
    and is_platform_operator()
  );
