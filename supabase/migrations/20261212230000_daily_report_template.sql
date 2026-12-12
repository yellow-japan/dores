-- DO'reS 日報のひな形（初期項目）の見直し。代表決定 2026-12-12。
--   全員／リーダー以上／マスター・店長 の3段。店長は役職で判定（ランクがマスターでなくても出す）。
--   「業務内容」→「今日やったこと」にリネーム。本部は従来どおり画面から直せる。

-- 出す役職（LEA=店長以上の役職なら、ランクに関わらず出す）
alter table daily_report_items add column if not exists min_role text;
comment on column daily_report_items.min_role is '出す役職。LEA=店長以上の役職(LEA/AREA/MGR/MAS)なら、ランクに関わらず出す';

-- 「業務内容」→「今日やったこと」
update daily_report_items set label='今日やったこと', updated_at=now() where item_key='work' and label='業務内容';

-- ひな形の全項目（新しい会社に。段はランク名で決める・そのランクが無ければ 999999＝ランクでは出さない）
create or replace function dr_seed_items_for_tenant(p_tenant uuid)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  insert into daily_report_items (tenant_id, item_key, label, input_type, required, required_if_low, sort_order, min_rank_sort, min_role)
  select p_tenant, v.k, v.l, 'textarea', v.req, v.rlow, v.so,
    case when v.rank_name is null then null
         else coalesce((select sort_order from ranks r where r.tenant_id=p_tenant and r.name=v.rank_name limit 1), 999999) end,
    v.role
  from (values
    ('work','今日やったこと', false, false, 0, null::text, null::text),
    ('good','良かったこと', false, false, 1, null, null),
    ('improve','改善すること', false, true, 2, null, null),
    ('tomorrow','明日やること', false, false, 3, null, null),
    ('coaching','スタッフへの声かけ・育成（誰に・何を）', false, false, 10, 'リーダー', null),
    ('learned','学んだこと・挑戦したこと', false, false, 11, 'リーダー', null),
    ('numbers_review','数字の振り返りと打ち手', false, false, 20, 'マスター', 'LEA'),
    ('to_hq','本部への相談・共有', false, false, 21, 'マスター', 'LEA')
  ) as v(k,l,req,rlow,so,rank_name,role)
  where not exists (select 1 from daily_report_items i where i.tenant_id=p_tenant and i.item_key=v.k);
end $$;

-- 既存の会社に不足分を足す
do $$ declare t record; begin for t in select id from tenants loop perform dr_seed_items_for_tenant(t.id); end loop; end $$;

-- 本人のランク＋役職で出す項目を返す
create or replace function daily_items_for_me()
returns table(id uuid, item_key text, label text, input_type text, required boolean, required_if_low boolean, sort_order int, min_rank_sort int, min_role text)
language sql stable security definer set search_path = public, pg_temp as $$
  with mr as (
    select coalesce((select r.sort_order from rank_history rh join ranks r on r.id=rh.rank_id
       where rh.person_id=current_person_id() order by rh.achieved_on desc, rh.created_at desc limit 1), 0) as s
  ), ml as (
    select exists (select 1 from role_grants g where g.person_id=current_person_id() and g.end_on is null
       and g.start_on<=current_date and g.role in ('LEA','AREA','MGR','MAS')) as is_lea
  )
  select i.id, i.item_key, i.label, i.input_type, i.required, i.required_if_low, i.sort_order, i.min_rank_sort, i.min_role
  from daily_report_items i, mr, ml
  where i.tenant_id = current_tenant_id() and i.active
    and ( i.min_rank_sort is null or mr.s >= i.min_rank_sort or (i.min_role = 'LEA' and ml.is_lea) )
  order by i.sort_order;
$$;
grant execute on function daily_items_for_me() to authenticated;
