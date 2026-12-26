-- DO'reS 採用した子を、ニックネームで登録して、その名前で出す（recruit-nickname）。代表 2026-12-26。区分DOS。
--  採用するときにニックネームを決める → people.display_name ＝ニックネーム、本名（応募の氏名）は people_private.legal_name（空のときだけ）。
--  applications.hired_nickname に「どのニックネームで採用したか」を残す（1年で消す決まりの対象外＝ニックネームは消さない）。
--  すでに本名のまま入っている人は、本部が1人ずつ直せる（記録は people_admin_log）。
--  古いアプリから p_nickname なしで呼ばれても、今までどおり動く（default null）。

alter table applications add column if not exists hired_nickname text;
comment on column applications.hired_nickname is '採用したときに決めたニックネーム（DO''reS ではこの名前で出る）。1年で消す対象ではない';

-- ニックネームの形を整える（前後の空白を取る・1〜12文字）。null や空は null
create or replace function recruit_clean_nickname(p_nickname text) returns text language plpgsql immutable set search_path=public,pg_temp as $$
declare v text := nullif(btrim(coalesce(p_nickname,'')), '');
begin
  if v is null then return null; end if;
  if char_length(v) > 12 then raise exception 'ニックネームは12文字までにしてください'; end if;
  return v;
end $$;
comment on function recruit_clean_nickname(text) is 'ニックネームの前後の空白を取り、1〜12文字か確かめる';

-- 同じ店に同じニックネームの人がいるか（注意を出すだけ。採用は止めない）
create or replace function recruit_nickname_conflicts(p_app uuid, p_nickname text)
returns jsonb language plpgsql stable security definer set search_path=public,pg_temp as $$
declare v_store uuid; v_name text := nullif(btrim(coalesce(p_nickname,'')),''); v_store_name text; n int;
begin
  if not is_recruiter() then raise exception '採用部か本部だけです'; end if;
  select store_id into v_store from applications where id=p_app and tenant_id=current_tenant_id();
  if v_store is null or v_name is null then return jsonb_build_object('count', 0); end if;
  select name into v_store_name from stores where id=v_store;
  select count(*) into n from people p join assignments a on a.person_id=p.id and a.end_on is null and a.store_id=v_store
    where p.tenant_id=current_tenant_id() and p.employment_status='active' and lower(btrim(p.display_name)) = lower(v_name);
  return jsonb_build_object('count', n, 'store_name', v_store_name, 'nickname', v_name);
end $$;
comment on function recruit_nickname_conflicts(uuid,text) is '採用する店に、同じニックネームの在籍の人が何人いるか（注意を出すため。止めない）';
revoke execute on function recruit_nickname_conflicts(uuid,text) from public, anon;
grant execute on function recruit_nickname_conflicts(uuid,text) to authenticated;

-- 採用（名簿に入れる）：ニックネームを足す。前の1つ引数の形は消して、こちら1つにする（古い呼び方もそのまま動く）
drop function if exists hire_applicant(uuid);
create or replace function hire_applicant(p_app uuid, p_nickname text default null)
returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_app applications%rowtype; v_person uuid; v_name text; v_legal text; v_nick text := recruit_clean_nickname(p_nickname);
  v_prefix text; v_width int; v_seq bigint; v_code text;
begin
  if not is_recruiter() then raise exception '採用を押せるのは採用部か本部だけです'; end if;
  select * into v_app from applications where id=p_app and tenant_id=current_tenant_id();
  if v_app.id is null then raise exception '応募が見つかりません'; end if;
  if v_app.hired_person_id is not null then return v_app.hired_person_id; end if;

  v_legal := nullif(btrim(coalesce(v_app.applicant_name,'')),'');
  -- 名簿に出す名前：ニックネーム（なければ今までどおり応募の氏名）
  v_name := coalesce(v_nick, v_legal, 'アルバイト');

  insert into people (tenant_id, employee_code, display_name, employment_status, joined_on)
    values (current_tenant_id(), 'TMP-'||substr(gen_random_uuid()::text,1,8), v_name, 'active', dr_jst_today())
    returning id into v_person;
  insert into employment_history (tenant_id, person_id, kind, start_on)
    values (current_tenant_id(), v_person, 'part_time', dr_jst_today());
  if v_app.store_id is not null then
    insert into assignments (tenant_id, person_id, store_id, assignment_type, start_on)
      values (current_tenant_id(), v_person, v_app.store_id, 'primary', dr_jst_today());
  end if;

  select prefix, width, next_seq into v_prefix, v_width, v_seq
    from code_sequences where tenant_id=current_tenant_id() and kind='part_time' for update;
  if not found then raise exception 'アルバイトの番号設定(code_sequences)がありません'; end if;
  loop
    v_code := v_prefix || lpad(v_seq::text, v_width, '0');
    v_seq := v_seq + 1;
    exit when not exists (select 1 from people where tenant_id=current_tenant_id() and employee_code=v_code)
         and not exists (select 1 from person_codes where tenant_id=current_tenant_id() and code=v_code and kind in ('employee','part_time'));
  end loop;
  update code_sequences set next_seq=v_seq where tenant_id=current_tenant_id() and kind='part_time';
  insert into person_codes (tenant_id, person_id, code, kind, status, start_on)
    values (current_tenant_id(), v_person, v_code, 'part_time', 'current', dr_jst_today());
  update people set employee_code=v_code where id=v_person;

  -- ニックネームで入れたときは、本名（応募の氏名）を個人情報へ（空のときだけ）
  if v_nick is not null and v_legal is not null then
    insert into people_private (person_id, tenant_id, legal_name) values (v_person, current_tenant_id(), v_legal)
    on conflict (person_id) do update set legal_name = coalesce(nullif(btrim(coalesce(people_private.legal_name,'')),''), excluded.legal_name), updated_at=now();
  end if;

  -- 面接メモの 学校・学年 を名簿へ引き継ぐ
  insert into people_school (person_id, tenant_id, school, school_year, updated_by)
    select v_person, current_tenant_id(), ap.school, ap.school_year, current_person_id()
    from application_private ap
    where ap.application_id=p_app and (ap.school is not null or ap.school_year is not null)
  on conflict (person_id) do update set school=excluded.school, school_year=excluded.school_year, updated_at=now();

  update applications set status='hired', decided_by=current_person_id(), decided_at=now(), hired_person_id=v_person,
    hired_nickname=v_nick, updated_at=now()
    where id=p_app;
  return v_person;
end $$;
comment on function hire_applicant(uuid,text) is '採用して名簿に入れる（YA番号・所属店）。p_nickname があれば名簿の名前はニックネーム、本名は people_private へ';
revoke execute on function hire_applicant(uuid,text) from public, anon;
grant execute on function hire_applicant(uuid,text) to authenticated;

-- 合否：ニックネームを足す（古い3つの引数の呼び方もそのまま動く）
drop function if exists decide_application(uuid,text,uuid);
create or replace function decide_application(p_app uuid, p_outcome text, p_interviewer uuid, p_nickname text default null)
returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare v_person uuid;
begin
  if not is_recruiter() then raise exception '合否を押せるのは採用部か本部だけです'; end if;
  if p_interviewer is null then raise exception '面接官を選んでください'; end if;
  if not exists (select 1 from interviewers i where i.id=p_interviewer and i.tenant_id=current_tenant_id() and i.active) then
    raise exception '面接官が正しくありません（休止/不明）'; end if;
  if p_outcome='hired' then v_person := hire_applicant(p_app, p_nickname);
  elsif p_outcome='rejected' then perform reject_application(p_app);
  else raise exception '合否が不正です'; end if;
  update applications set interviewer_id=p_interviewer, updated_at=now() where id=p_app and tenant_id=current_tenant_id();
  insert into interviewer_change_log (tenant_id, application_id, interviewer_id, changed_by)
    values (current_tenant_id(), p_app, p_interviewer, current_person_id());
  return v_person;
end $$;
comment on function decide_application(uuid,text,uuid,text) is '合否を決める（面接官は必須）。採用ならニックネーム（p_nickname）で名簿に入れる';
revoke execute on function decide_application(uuid,text,uuid,text) from public, anon;
grant  execute on function decide_application(uuid,text,uuid,text) to authenticated;

-- 本部だけ：採用から入って、名前がまだ応募のときの氏名のままの人
create or replace function recruit_legal_name_people()
returns table(person_id uuid, application_id uuid, display_name text, employee_code text, store_name text, hired_on date)
language plpgsql stable security definer set search_path=public,pg_temp as $$
begin
  if not is_mas() then raise exception 'この一覧は本部だけが見られます'; end if;
  return query
  select p.id, a.id, p.display_name, p.employee_code, s.name, (a.decided_at at time zone 'Asia/Tokyo')::date
  from applications a
  join people p on p.id=a.hired_person_id
  left join stores s on s.id=a.store_id
  where a.tenant_id=current_tenant_id() and a.status='hired' and p.employment_status <> 'merged'
    and a.applicant_name is not null and btrim(p.display_name) = btrim(a.applicant_name)
  order by a.decided_at desc nulls last;
end $$;
comment on function recruit_legal_name_people() is '本部だけ：採用から入って、名簿の名前が応募のときの氏名（本名）のままの人';
revoke execute on function recruit_legal_name_people() from public, anon;
grant execute on function recruit_legal_name_people() to authenticated;

-- 本部だけ：1人ずつニックネームに直す（本名は people_private へ・空のときだけ。記録を残す）
create or replace function recruit_set_hired_nickname(p_person uuid, p_nickname text)
returns void language plpgsql security definer set search_path=public,pg_temp as $$
declare v_nick text := recruit_clean_nickname(p_nickname); p people%rowtype; v_app applications%rowtype;
begin
  if not is_mas() then raise exception 'ニックネームを直せるのは本部だけです'; end if;
  if v_nick is null then raise exception 'ニックネームを入れてください'; end if;
  select * into p from people where id=p_person and tenant_id=current_tenant_id();
  if p.id is null then raise exception '人が見つかりません'; end if;
  select * into v_app from applications where hired_person_id=p.id and tenant_id=current_tenant_id() and status='hired' order by decided_at desc limit 1;
  if v_app.id is null then raise exception '採用から入った人ではありません'; end if;
  -- 本名を個人情報へ（空のときだけ）
  if nullif(btrim(coalesce(v_app.applicant_name,'')),'') is not null then
    insert into people_private (person_id, tenant_id, legal_name) values (p.id, p.tenant_id, btrim(v_app.applicant_name))
    on conflict (person_id) do update set legal_name = coalesce(nullif(btrim(coalesce(people_private.legal_name,'')),''), excluded.legal_name), updated_at=now();
  end if;
  update people set display_name=v_nick, updated_at=now() where id=p.id;
  update applications set hired_nickname=v_nick, updated_at=now() where id=v_app.id;
  -- 記録（本名そのものは記録に書かない）
  insert into people_admin_log (tenant_id, person_id, field, old_value, new_value, reason, changed_by)
    values (p.tenant_id, p.id, 'ニックネーム', '（応募のときの氏名）', v_nick, '採用で本名のまま入っていたのを直した', current_person_id());
end $$;
comment on function recruit_set_hired_nickname(uuid,text) is '本部だけ：採用から入った人の名簿の名前をニックネームに直す（本名は people_private へ移す・記録を残す）';
revoke execute on function recruit_set_hired_nickname(uuid,text) from public, anon;
grant execute on function recruit_set_hired_nickname(uuid,text) to authenticated;
