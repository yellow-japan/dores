-- 1年削除の対象を広げる：不採用だけでなく「判定しないまま1年たった応募（面接に来なかった人など）」も
-- 氏名・連絡先・回答を消す。分析の数字（店/入口/結果/日付）は残す。採用(hired)＝名簿になった人は対象外。
--  ・rejected：合否を押した日(decided_at)から1年（従来どおり）
--  ・applied （未判定）：応募日(created_at)から1年（今回追加）
-- 冪等（create or replace）。送信ログの1日掃除もそのまま含む。

create or replace function recruit_purge_expired()
returns integer language plpgsql security definer set search_path = public, pg_temp as $$
declare v_n int := 0;
begin
  -- 消す対象：まだ個人情報が残っていて、次のどちらか
  --   ・不採用が確定して1年たった
  --   ・判定されないまま（応募のまま）応募日から1年たった
  with target as (
    select id from applications
    where pii_purged_at is null and (
      (status='rejected' and decided_at is not null and decided_at < now() - interval '1 year')
      or (status='applied' and created_at < now() - interval '1 year')
    )
  )
  delete from application_private where application_id in (select id from target);

  update applications set applicant_name=null, pii_purged_at=now()
    where pii_purged_at is null and (
      (status='rejected' and decided_at is not null and decided_at < now() - interval '1 year')
      or (status='applied' and created_at < now() - interval '1 year')
    );
  get diagnostics v_n = row_count;

  -- 送信ログ（連打対策）の掃除：1日より前は消す
  delete from recruit_submit_log where created_at < now() - interval '1 day';
  return v_n;
end $$;
revoke execute on function recruit_purge_expired() from public, anon;
grant execute on function recruit_purge_expired() to authenticated, service_role;
