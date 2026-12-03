-- =============================================================
-- 【DEV 専用・手で流す】テスト用アカウント一式（本部・エリア長・店長・一般社員）＋localhost対応
--  目的：dores-dev の画面確認用。本番には入れない（migrations/ ではなく tests/）。
--  使い方：
--   1) 先に Supabase の Authentication → Users → Add user で、下の4つのメールを
--      パスワード付き・Auto Confirm User で作る：
--        t-mas@yellow.test   （本部 MAS）
--        t-area@yellow.test  （エリア長 AREA・テストエリア1）
--        t-lea@yellow.test   （店長 LEA・テスト店舗1）
--        t-mem@yellow.test   （一般社員・テスト店舗1）
--   2) この SQL を SQL Editor で1回 Run（会社/店舗/人/役割/所属を用意し、メールで auth に連結）。
--      ※ 冪等（何度流しても増えません）。auth ユーザーを作る前に流しても、あとで作って再 Run すれば連結されます。
-- =============================================================
do $$
declare
  t      uuid := '0000ffff-0000-0000-0000-000000000001'; -- yellow テナント（dev/prod 共通の固定ID）
  v_comp uuid; v_brand uuid; v_a1 uuid; v_a2 uuid; v_s1 uuid; v_s2 uuid;
  p_mas uuid; p_area uuid; p_lea uuid; p_mem uuid; p_other uuid;
begin
  -- 会社・ブランド・エリア・店舗（無ければ作る）
  select id into v_comp from companies where tenant_id=t and name='テスト用自社' limit 1;
  if v_comp is null then insert into companies(tenant_id,name,company_type) values(t,'テスト用自社','own') returning id into v_comp; end if;
  select id into v_brand from brands where tenant_id=t and name='テスト用ブランド' limit 1;
  if v_brand is null then insert into brands(tenant_id,name) values(t,'テスト用ブランド') returning id into v_brand; end if;
  select id into v_a1 from areas where tenant_id=t and name='テストエリア1' limit 1;
  if v_a1 is null then insert into areas(tenant_id,name) values(t,'テストエリア1') returning id into v_a1; end if;
  select id into v_a2 from areas where tenant_id=t and name='テストエリア2' limit 1;
  if v_a2 is null then insert into areas(tenant_id,name) values(t,'テストエリア2') returning id into v_a2; end if;
  select id into v_s1 from stores where tenant_id=t and store_code='TEST-S1' limit 1;
  if v_s1 is null then insert into stores(tenant_id,store_code,name,brand_id,area_id,company_id,operation_type,status)
     values(t,'TEST-S1','テスト店舗1',v_brand,v_a1,v_comp,'direct','open') returning id into v_s1; end if;
  select id into v_s2 from stores where tenant_id=t and store_code='TEST-S2' limit 1;
  if v_s2 is null then insert into stores(tenant_id,store_code,name,brand_id,area_id,company_id,operation_type,status)
     values(t,'TEST-S2','テスト店舗2',v_brand,v_a2,v_comp,'direct','open') returning id into v_s2; end if;

  -- 人（employee_code で冪等）
  select id into p_mas  from people where employee_code='Y90001';
  if p_mas  is null then insert into people(tenant_id,employee_code,display_name,employment_status,joined_on) values(t,'Y90001','テスト本部','active',current_date-400) returning id into p_mas;  end if;
  select id into p_area from people where employee_code='Y90002';
  if p_area is null then insert into people(tenant_id,employee_code,display_name,employment_status,joined_on) values(t,'Y90002','テストエリア長','active',current_date-400) returning id into p_area; end if;
  select id into p_lea  from people where employee_code='Y90003';
  if p_lea  is null then insert into people(tenant_id,employee_code,display_name,employment_status,joined_on) values(t,'Y90003','テスト店長','active',current_date-300) returning id into p_lea;  end if;
  select id into p_mem  from people where employee_code='Y90004';
  if p_mem  is null then insert into people(tenant_id,employee_code,display_name,employment_status,joined_on) values(t,'Y90004','テスト社員','active',current_date-100) returning id into p_mem;  end if;
  select id into p_other from people where employee_code='YA90001';
  if p_other is null then insert into people(tenant_id,employee_code,display_name,employment_status,joined_on) values(t,'YA90001','テスト他店アルバイト','active',current_date-50) returning id into p_other; end if;

  -- 個人情報（メール＝ログイン用。本名も入れておく）
  insert into people_private(tenant_id,person_id,legal_name,email) values
    (t,p_mas ,'テスト 本部' ,'t-mas@yellow.test'),
    (t,p_area,'テスト エリア長','t-area@yellow.test'),
    (t,p_lea ,'テスト 店長' ,'t-lea@yellow.test'),
    (t,p_mem ,'テスト 社員' ,'t-mem@yellow.test')
  on conflict (person_id) do update set legal_name=excluded.legal_name, email=excluded.email;

  -- 雇用区分（全員「社員」として。日報を書けるように＝is_report_writer=true）
  if not exists(select 1 from employment_history where person_id=p_mas  and end_on is null) then insert into employment_history(tenant_id,person_id,kind,start_on) values(t,p_mas ,'employee',current_date-400); end if;
  if not exists(select 1 from employment_history where person_id=p_area and end_on is null) then insert into employment_history(tenant_id,person_id,kind,start_on) values(t,p_area,'employee',current_date-400); end if;
  if not exists(select 1 from employment_history where person_id=p_lea  and end_on is null) then insert into employment_history(tenant_id,person_id,kind,start_on) values(t,p_lea ,'employee',current_date-300); end if;
  if not exists(select 1 from employment_history where person_id=p_mem  and end_on is null) then insert into employment_history(tenant_id,person_id,kind,start_on) values(t,p_mem ,'employee',current_date-100); end if;

  -- 役割（無ければ付ける）
  if not exists(select 1 from role_grants where person_id=p_mas  and role='MAS'  and end_on is null) then insert into role_grants(tenant_id,person_id,role,scope,start_on)          values(t,p_mas ,'MAS' ,'all'  ,current_date); end if;
  if not exists(select 1 from role_grants where person_id=p_area and role='AREA' and end_on is null) then insert into role_grants(tenant_id,person_id,role,scope,scope_id,start_on) values(t,p_area,'AREA','area' ,v_a1,current_date); end if;
  if not exists(select 1 from role_grants where person_id=p_lea  and role='LEA'  and end_on is null) then insert into role_grants(tenant_id,person_id,role,scope,scope_id,start_on) values(t,p_lea ,'LEA' ,'store',v_s1,current_date); end if;

  -- 所属（店長・社員→テスト店舗1、他店アルバイト→テスト店舗2）
  if not exists(select 1 from assignments where person_id=p_lea  and store_id=v_s1 and end_on is null) then insert into assignments(tenant_id,person_id,store_id,assignment_type,position,start_on) values(t,p_lea ,v_s1,'primary','店長',current_date); end if;
  if not exists(select 1 from assignments where person_id=p_mem  and store_id=v_s1 and end_on is null) then insert into assignments(tenant_id,person_id,store_id,assignment_type,start_on)         values(t,p_mem ,v_s1,'primary',current_date); end if;
  if not exists(select 1 from assignments where person_id=p_other and store_id=v_s2 and end_on is null) then insert into assignments(tenant_id,person_id,store_id,assignment_type,start_on)         values(t,p_other,v_s2,'primary',current_date); end if;

  -- Supabase で作った auth ユーザー（メール一致）に連結
  update people pp set auth_user_id = u.id
  from auth.users u
  join people_private ppr on lower(ppr.email)=lower(u.email)
  where pp.id = ppr.person_id
    and u.email in ('t-mas@yellow.test','t-area@yellow.test','t-lea@yellow.test','t-mem@yellow.test')
    and pp.auth_user_id is distinct from u.id;

  -- localhost 対応（念のため・すでにあれば何もしない）
  insert into tenant_hostnames(hostname,kind,tenant_id) values
    ('localhost:3000','tenant',t),('localhost','tenant',t) on conflict (hostname) do nothing;

  raise notice 'テストアカウント用意OK（連結された人数は Authentication でユーザーを作った数に依存）';
end $$;
