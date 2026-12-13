-- DO'reS 採用の改善（分析の絞り込み・応募URLの再コピー・止めたURLの削除）。代表決定 2026-12-13。

-- ============================================================
-- A) 応募URL：あとで再コピー（採用部・本部だけ）＋ソフト削除
-- ============================================================
-- url_token は生の値（/apply/<token>）。interview_sessions の select は is_recruiter だけ＝採用部・本部しか読めない。
alter table interview_sessions add column if not exists url_token  text;
alter table interview_sessions add column if not exists deleted_at timestamptz;
alter table interview_sessions add column if not exists deleted_by uuid references people(id) on delete set null;

-- 作成時に生の値も保存（再コピー用）。他は既存と同じ。
create or replace function create_interview_session(p_label text, p_interviewer uuid default null, p_expires_at timestamptz default null, p_max_uses integer default null)
returns text language plpgsql security definer set search_path = public, pg_temp as $$
declare v_raw text; v_hash text;
begin
  if not is_recruiter() then raise exception 'URLを作れるのは採用部か本部だけです'; end if;
  if coalesce(btrim(p_label),'')='' then raise exception 'ラベル（例：12/10 集団面接）を入れてください'; end if;
  v_raw := replace(gen_random_uuid()::text,'-','') || replace(gen_random_uuid()::text,'-','');
  v_hash := encode(sha256(convert_to(v_raw,'UTF8')),'hex');
  insert into interview_sessions (tenant_id, label, interviewer_person_id, token_hash, url_token, expires_at, max_uses, created_by)
    values (current_tenant_id(), btrim(p_label), p_interviewer,
            v_hash, v_raw, coalesce(p_expires_at, now() + interval '7 days'), p_max_uses, current_person_id());
  return v_raw;
end $$;
revoke execute on function create_interview_session(text,uuid,timestamptz,integer) from public, anon;
grant execute on function create_interview_session(text,uuid,timestamptz,integer) to authenticated;

-- 停止したら、保存した生の値は消す（もう使えないので）。
create or replace function revoke_interview_session(p_session uuid)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not is_recruiter() then raise exception 'この操作は採用部か本部だけです'; end if;
  update interview_sessions set revoked_at=now(), url_token=null where id=p_session and tenant_id=current_tenant_id();
end $$;
revoke execute on function revoke_interview_session(uuid) from public, anon;
grant execute on function revoke_interview_session(uuid) to authenticated;

-- 止めた/期限切れのURLを一覧から消す（ソフト削除）。応募者・メモ・分析の数は残す。誰がいつ。
create or replace function delete_interview_session(p_session uuid)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare v_s interview_sessions%rowtype;
begin
  if not is_recruiter() then raise exception 'この操作は採用部か本部だけです'; end if;
  select * into v_s from interview_sessions where id=p_session and tenant_id=current_tenant_id();
  if v_s.id is null then raise exception 'URLが見つかりません'; end if;
  if v_s.deleted_at is not null then return; end if;
  -- 停止か期限切れのものだけ消せる（受付中/受付終了は先に止める）
  if v_s.revoked_at is null and v_s.expires_at >= now() then
    raise exception '受付中・受付終了のURLは、先に「止める」を押してください';
  end if;
  update interview_sessions set deleted_at=now(), deleted_by=current_person_id(), url_token=null where id=p_session;
end $$;
revoke execute on function delete_interview_session(uuid) from public, anon;
grant execute on function delete_interview_session(uuid) to authenticated;

-- 掃除：期限切れ・停止のURLの生の値は消す（1日ごとのバッチにも含める）。
create or replace function recruit_purge_expired()
returns integer language plpgsql security definer set search_path = public, pg_temp as $$
declare v_n int := 0;
begin
  with target as (
    select id from applications
    where status='rejected' and decided_at is not null and decided_at < now() - interval '1 year' and pii_purged_at is null
  )
  delete from application_private where application_id in (select id from target);
  update applications set applicant_name=null, pii_purged_at=now()
    where id in (select id from applications where status='rejected' and decided_at is not null and decided_at < now() - interval '1 year' and pii_purged_at is null);
  get diagnostics v_n = row_count;
  delete from recruit_submit_log where created_at < now() - interval '1 day';
  -- 期限切れ・停止のURLの生の値を消す（もう使えない）
  update interview_sessions set url_token=null
    where url_token is not null and (revoked_at is not null or expires_at < now());
  return v_n;
end $$;
revoke execute on function recruit_purge_expired() from public, anon;
grant execute on function recruit_purge_expired() to authenticated, service_role;

-- ============================================================
-- B) 分析：絞り込み（期間・エリア・店・面接官）× 切り口（月/エリア/店/面接官/入口）
-- ============================================================
-- どの切り口でも同じ列：応募・合格・不合格・判定待ち・3か月在籍（対象＝入社3か月が経った採用者）。
-- 面接官は interviewer_id（プルダウン）で数える。無い過去分は decided_by（押した人）で数える。
-- エリアは応募者が選んだ店のエリア。0件グループは返らない（＝元から応募がある集計のみ）。
create or replace function recruit_analytics(
  p_from date, p_to date,
  p_area uuid default null, p_store uuid default null, p_interviewer uuid default null,
  p_group text default 'month'
)
returns table(gkey text, label text, applied int, hired int, rejected int, pending int, stay3_elig int, stay3_stay int)
language sql stable security definer set search_path = public, pg_temp as $$
  with base as (
    select a.status, a.interview_on, a.store_id, a.source_id, a.interviewer_id,
           s.area_id, s.name store_name, ar.name area_name, rs.name source_name,
           to_char(a.interview_on,'YYYY-MM') ym,
           coalesce(iv.display_name, dec.display_name, '面接官未設定') iv_name,
           coalesce(a.interviewer_id::text, 'dec:'||coalesce(a.decided_by::text,'none')) iv_key,
           ph.joined_on, ph.left_on
    from applications a
    left join stores s on s.id=a.store_id
    left join areas ar on ar.id=s.area_id
    left join recruit_sources rs on rs.id=a.source_id
    left join interviewers iv on iv.id=a.interviewer_id
    left join people dec on dec.id=a.decided_by
    left join people ph on ph.id=a.hired_person_id
    where a.tenant_id=current_tenant_id() and is_recruiter()
      and a.interview_on between p_from and p_to
      and (p_area  is null or s.area_id=p_area)
      and (p_store is null or a.store_id=p_store)
      and (p_interviewer is null or a.interviewer_id=p_interviewer)
  ),
  k as (
    select *,
      case p_group
        when 'month'       then ym
        when 'area'        then coalesce(area_id::text,'none')
        when 'store'       then coalesce(store_id::text,'none')
        when 'interviewer' then iv_key
        when 'source'      then coalesce(source_id::text,'none')
        else ym end as gkey,
      case p_group
        when 'month'       then ym
        when 'area'        then coalesce(area_name,'（エリアなし）')
        when 'store'       then coalesce(store_name,'（店なし）')
        when 'interviewer' then iv_name
        when 'source'      then coalesce(source_name,'（入口なし）')
        else ym end as glabel
    from base
  )
  select gkey, max(glabel),
    count(*)::int,
    count(*) filter (where status='hired')::int,
    count(*) filter (where status='rejected')::int,
    count(*) filter (where status='applied')::int,
    count(*) filter (where status='hired' and joined_on is not null and joined_on + interval '3 months' <= current_date)::int,
    count(*) filter (where status='hired' and joined_on is not null and joined_on + interval '3 months' <= current_date
                       and (left_on is null or left_on > joined_on + interval '3 months'))::int
  from k
  group by gkey;
$$;
grant execute on function recruit_analytics(date,date,uuid,uuid,uuid,text) to authenticated;

-- 絞り込みの選択肢（採用部・本部だけ）。エリア・店・面接官。
create or replace function recruit_filter_options()
returns jsonb language sql stable security definer set search_path = public, pg_temp as $$
  select case when not is_recruiter() then jsonb_build_object('areas','[]'::jsonb,'stores','[]'::jsonb,'interviewers','[]'::jsonb)
  else jsonb_build_object(
    'areas', coalesce((select jsonb_agg(jsonb_build_object('id',id,'name',name) order by name)
                       from areas where tenant_id=current_tenant_id()),'[]'::jsonb),
    'stores', coalesce((select jsonb_agg(jsonb_build_object('id',id,'name',name,'area_id',area_id) order by store_code)
                        from stores where tenant_id=current_tenant_id() and status<>'closed'),'[]'::jsonb),
    'interviewers', coalesce((select jsonb_agg(jsonb_build_object('id',id,'name',display_name) order by sort_order, display_name)
                             from interviewers where tenant_id=current_tenant_id() and active),'[]'::jsonb)
  ) end;
$$;
grant execute on function recruit_filter_options() to authenticated;
