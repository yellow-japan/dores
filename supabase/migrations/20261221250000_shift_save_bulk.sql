-- DO'reS シフト：まとめて登録（③半月の表でマスを複数えらんで一度に入れる/希望どおり/消す）。代表 2026-12-20。区分DOS。
--  ・移る人のガード（移る日からは前の店に店舗勤務を入れられない）も、まとめて登録に入れる＝違反するマスは飛ばして件数で返す。
--  ・公開後に変えたら、その人・その日に印（shift_change_log＝オレンジ●／通知のもと）。1人1通は通知のcronがまとめる。
--  ・1回で最大500マス。1つのトランザクション。

-- shift_save_person_day を作り直し（240000の内容＋公開後は変更ログを残す）。メモ・移る人のガードは維持。
create or replace function shift_save_person_day(p_store uuid, p_date date, p_person uuid, p_blocks jsonb)
returns void language plpgsql security definer set search_path=public,pg_temp as $$
declare r record; v_name text; v_kind text; v_ten uuid := current_tenant_id(); v_prev int; v_pid uuid := shift_period_ensure(p_store, p_date); v_correct uuid; v_status text;
begin
  if not can_manage_store_staff(p_store) then raise exception 'シフトを組めるのは店長以上・SV・本部だけです'; end if;
  v_correct := shift_submit_store(p_person, p_date);
  if v_correct is not null and v_correct <> p_store
     and exists (select 1 from jsonb_array_elements(coalesce(p_blocks,'[]'::jsonb)) x
                 where coalesce(nullif(x->>'store_id',''),p_store::text) = p_store::text) then
    raise exception 'この日は % に移る予定です。ヘルプなら移る先の店を選んでください', (select name from stores where id=v_correct);
  end if;
  select display_name into v_name from people where id=p_person;
  v_kind := case when exists(select 1 from employment_history e where e.person_id=p_person and e.kind='employee' and e.end_on is null) then 'staff' else 'part' end;
  v_prev := -1;
  for r in select (x->>'start')::int s, (x->>'end')::int e from jsonb_array_elements(coalesce(p_blocks,'[]'::jsonb)) x order by (x->>'start')::int loop
    if r.e <= r.s then raise exception '時間を入れてください'; end if;
    if r.s < v_prev then raise exception '時間が重なっています'; end if;
    v_prev := r.e;
  end loop;
  delete from shifts where store_id=p_store and business_date=p_date and person_id=p_person;
  insert into shifts (tenant_id, store_id, business_date, person_id, name, segments, work, kind, period_id, by_request)
    select v_ten, p_store, p_date, p_person, v_name,
      jsonb_agg(jsonb_build_object('start',(x->>'start')::int,'end',(x->>'end')::int,'memo',nullif(x->>'memo','')) order by (x->>'start')::int),
      coalesce(x->>'work','store'), v_kind, v_pid, bool_or(coalesce((x->>'by_request')::boolean,false))
    from jsonb_array_elements(coalesce(p_blocks,'[]'::jsonb)) x
    where coalesce(nullif(x->>'store_id',''),p_store::text) = p_store::text
    group by coalesce(x->>'work','store');
  delete from labor_help where from_store=p_store and business_date=p_date and person_id=p_person;
  insert into labor_help (tenant_id, business_date, from_store, to_store, person_id, name, kind, segments)
    select v_ten, p_date, p_store, (x->>'store_id')::uuid, p_person, v_name, v_kind,
      jsonb_agg(jsonb_build_object('start',(x->>'start')::int,'end',(x->>'end')::int,'memo',nullif(x->>'memo','')) order by (x->>'start')::int)
    from jsonb_array_elements(coalesce(p_blocks,'[]'::jsonb)) x
    where nullif(x->>'store_id','') is not null and (x->>'store_id') <> p_store::text
    group by (x->>'store_id')::uuid;
  perform shift_sync_labor(p_store, p_date);
  for r in select distinct (x->>'store_id')::uuid ts from jsonb_array_elements(coalesce(p_blocks,'[]'::jsonb)) x
      where nullif(x->>'store_id','') is not null and (x->>'store_id') <> p_store::text loop
    perform labor_recompute(r.ts, p_date);
  end loop;
  -- 公開後に変えたら印（通知のもと）
  select status into v_status from shift_periods where id=v_pid;
  if v_status in ('published','locked') then
    insert into shift_change_log (store_id, business_date, actor, action, person_id)
      values (p_store, p_date, current_person_id(), 'edit', p_person);
  end if;
end $$;
revoke execute on function shift_save_person_day(uuid,date,uuid,jsonb) from public, anon;
grant execute on function shift_save_person_day(uuid,date,uuid,jsonb) to authenticated;

-- まとめて登録。p_cells=[{"person":uuid,"date":"YYYY-MM-DD"}...]、p_blocks=時間の内容（setのとき）、p_mode='set'|'request'|'clear'
create or replace function shift_save_bulk(p_store uuid, p_cells jsonb, p_blocks jsonb, p_mode text)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare c record; v_person uuid; v_date date; v_done int := 0; v_blocked int := 0; v_skipped int := 0; v_own boolean; v_correct uuid;
  v_rq record; v_blk jsonb;
begin
  if not can_manage_store_staff(p_store) then raise exception 'まとめて登録は店長以上・SV・本部だけです'; end if;
  if p_mode not in ('set','request','clear') then raise exception 'モードが不正です'; end if;
  if jsonb_array_length(coalesce(p_cells,'[]'::jsonb)) > 500 then raise exception '一度に入れられるのは500マスまでです'; end if;
  -- set のとき、この店の店舗勤務を含むか（＝移る人のガードの対象か）
  v_own := (p_mode = 'request') or (p_mode = 'set' and exists (
    select 1 from jsonb_array_elements(coalesce(p_blocks,'[]'::jsonb)) x
    where coalesce(nullif(x->>'store_id',''),p_store::text) = p_store::text));

  for c in select (e->>'person')::uuid pr, (e->>'date')::date dt from jsonb_array_elements(coalesce(p_cells,'[]'::jsonb)) e loop
    v_person := c.pr; v_date := c.dt;
    if v_person is null or v_date is null then continue; end if;

    if p_mode = 'clear' then
      perform shift_save_person_day(p_store, v_date, v_person, '[]'::jsonb);
      v_done := v_done + 1;
      continue;
    end if;

    -- 移る人のガード：この日の提出先が別の店なら、この店の店舗勤務は入れない（飛ばす）
    if v_own then
      v_correct := shift_submit_store(v_person, v_date);
      if v_correct is not null and v_correct <> p_store then v_blocked := v_blocked + 1; continue; end if;
    end if;

    if p_mode = 'set' then
      perform shift_save_person_day(p_store, v_date, v_person, p_blocks);
      v_done := v_done + 1;
    else -- request：本人の希望どおりに店舗勤務を入れる。希望が無い日は飛ばす
      select start_min, end_min into v_rq from shift_requests where person_id=v_person and business_date=v_date;
      if not found then v_skipped := v_skipped + 1; continue; end if;
      v_blk := jsonb_build_array(jsonb_build_object('start', v_rq.start_min, 'end', v_rq.end_min, 'store_id', p_store::text, 'work', 'store', 'by_request', true));
      perform shift_save_person_day(p_store, v_date, v_person, v_blk);
      v_done := v_done + 1;
    end if;
  end loop;

  return jsonb_build_object('done', v_done, 'blocked', v_blocked, 'skipped', v_skipped);
end $$;
revoke execute on function shift_save_bulk(uuid,jsonb,jsonb,text) from public, anon;
grant execute on function shift_save_bulk(uuid,jsonb,jsonb,text) to authenticated;
