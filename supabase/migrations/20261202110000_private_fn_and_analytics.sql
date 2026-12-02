-- =============================================================
-- DO'reS — 人材ページ（1回目）の追加（指示書 2026-12-02・追加）
--  追加1：個人情報は「開いたときにだけ」取りに行き、記録と同時に返す。
--    get_person_private(p_target)＝記録を1行書いてから本名/フリガナ/メール/電話/生年月日を返す。
--    画面は最初に people_private を読まない。パネルを開いたとき（開いたままで開いたときも）この関数を呼ぶ。
--  追加2：「人材分析」を機能として登録（people_analytics・計画中・層FUTURE仮・まとまり=人と育成）。
--  ・適用済みマイグレーションは変更せず、この新しい1本で足す。冪等。
--  ※ people_private を本部(MAS)が直接 select できる今のポリシー(people_private_sel)は、
--    「勝手に変えない」ため、このマイグレーションでは変更しない（代表に提案）。
-- =============================================================

-- -------------------------------------------------------------
-- 追加1：見る＋記録を1つにした関数
-- -------------------------------------------------------------
create or replace function get_person_private(p_target uuid)
returns table (
  legal_name      text,
  legal_name_kana text,
  email           text,
  phone           text,
  birth_date      date
)
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_viewer uuid;
begin
  v_viewer := current_person_id();
  -- 本部(MAS)で、かつ見てよい人だけ。だめなら例外（中身は一切返さない）。
  if v_viewer is null or not is_mas() then
    raise exception 'not allowed';
  end if;
  if not can_see_person(p_target) then
    raise exception 'cannot see this person';
  end if;

  -- 先に記録（開いた＝見たとみなす）
  insert into private_access_log (tenant_id, viewer_person_id, target_person_id, panel)
    values (current_tenant_id(), v_viewer, p_target, '個人情報');

  -- そのあと中身を返す（無ければ0行）
  return query
    select pp.legal_name, pp.legal_name_kana, pp.email, pp.phone, pp.birth_date
    from people_private pp
    where pp.person_id = p_target;
end $$;
revoke execute on function get_person_private(uuid) from public;
revoke execute on function get_person_private(uuid) from anon;
grant  execute on function get_person_private(uuid) to authenticated;

comment on function get_person_private(uuid) is
  '個人情報を「開いたときにだけ」取得する。本部(MAS)かつ見てよい人のときだけ、private_access_log に1行記録してから本名/フリガナ/メール/電話/生年月日を返す。それ以外は例外。';

-- -------------------------------------------------------------
-- 追加2：「人材分析」を機能として登録（トリガーで全会社に hidden 行）
-- -------------------------------------------------------------
insert into features (key, name, description, stage, layer, current_version, sort_order, category) values
  ('people_analytics','人材分析','本部向けの人材の分析（社員・アルバイト・店舗）','planning','FUTURE','v1.0',24,'people')
on conflict (key) do nothing;
