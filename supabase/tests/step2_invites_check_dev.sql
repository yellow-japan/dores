-- =============================================================
-- DO'reS STEP2 追加「本人専用の登録リンク」確認 — dores-dev の SQL Editor に貼って1回 Run
--   ・自己完結（テスト会社ZZを作る）＋最後に自動ロールバック（devは変えない）
--   ・擬似ログイン：role と request.jwt.claims(sub) を切り替える（パスワード不要）
--   ・確認：店長は自店のみ／他店不可、合言葉が正しい時だけニックネーム+店舗（本名は出ない）、
--           合言葉違いは何も出ない、作り直しで旧無効、登録完了で名簿連結、1回だけ、再登録不可
-- =============================================================
begin;
do $$
declare
  t    uuid := gen_random_uuid();
  comp uuid := gen_random_uuid(); brand uuid := gen_random_uuid();
  s1   uuid := gen_random_uuid(); s2 uuid := gen_random_uuid();
  u_lea uuid := gen_random_uuid(); u_mas uuid := gen_random_uuid(); u_t1 uuid := gen_random_uuid();
  lea  uuid := gen_random_uuid(); mas uuid := gen_random_uuid(); t1 uuid := gen_random_uuid(); t2 uuid := gen_random_uuid();
  rec  record; st text; iid uuid;
begin
  insert into auth.users (id,email) values (u_lea,'lea@ex.com'),(u_mas,'mas@ex.com'),(u_t1,'t1@example.com');
  insert into tenants (id,slug,display_name,status) values (t,'zz-'||substr(t::text,1,8),'テスト会社ZZ','active');
  insert into companies (id,tenant_id,name,company_type) values (comp,t,'自社','own');
  insert into brands (id,tenant_id,name) values (brand,t,'ブランド');
  insert into stores (id,tenant_id,store_code,name,brand_id,company_id,operation_type) values
    (s1,t,'S1','みなと店',brand,comp,'direct'),(s2,t,'S2','やま店',brand,comp,'direct');
  insert into people (id,tenant_id,employee_code,display_name,employment_status,auth_user_id) values
    (lea,t,'L1','店長ニック','active',u_lea),(mas,t,'M1','本部ニック','active',u_mas),
    (t1,t,'T1','たろちゃん','active',null),(t2,t,'T2','はなちゃん','active',null);
  insert into people_private (person_id,tenant_id,legal_name) values (t1,t,'山田太郎');
  insert into assignments (tenant_id,person_id,store_id,position,assignment_type,start_on) values
    (t,t1,s1,'一般','primary',current_date),(t,t2,s2,'一般','primary',current_date),(t,lea,s1,'店長','primary',current_date);
  insert into role_grants (tenant_id,person_id,role,scope,scope_id,start_on) values
    (t,lea,'LEA','store',s1,current_date),(t,mas,'MAS','all',null,current_date);

  -- 店長としてログイン
  perform set_config('role','none',true); perform set_config('role','authenticated',true);
  perform set_config('request.jwt.claims', json_build_object('sub',u_lea,'role','authenticated')::text, true);
  iid := issue_registration_invite(t1,'hashA'); if iid is null then raise exception 'FAIL 自店に出せない'; end if;
  begin
    perform issue_registration_invite(t2,'hashX'); raise exception 'FAIL 他店に出せた';
  exception when others then if sqlerrm like 'FAIL%' then raise; end if; end;

  -- anon（未ログイン）
  perform set_config('role','none',true); perform set_config('role','anon',true); perform set_config('request.jwt.claims','',true);
  select * into rec from start_registration('hashA');
  if rec.display_name<>'たろちゃん' or rec.store_name<>'みなと店' or rec.state<>'ok' then raise exception 'FAIL 登録画面表示: %',rec; end if;
  select * into rec from start_registration('nope');
  if rec.state<>'invalid' or rec.display_name is not null then raise exception 'FAIL 合言葉違いで漏れ'; end if;

  -- 作り直しで旧リンク無効
  perform set_config('role','none',true); perform set_config('role','authenticated',true);
  perform set_config('request.jwt.claims', json_build_object('sub',u_lea,'role','authenticated')::text, true);
  perform issue_registration_invite(t1,'hashA2');
  perform set_config('role','none',true); perform set_config('role','anon',true); perform set_config('request.jwt.claims','',true);
  if (select state from start_registration('hashA'))<>'revoked' then raise exception 'FAIL 作り直しで旧が無効化されない'; end if;

  -- 本人が登録完了（メールOTP済み＝sub=u_t1）
  perform set_config('role','none',true); perform set_config('role','authenticated',true);
  perform set_config('request.jwt.claims', json_build_object('sub',u_t1,'role','authenticated')::text, true);
  st := complete_registration('hashA2','09011112222','2000-01-01','山田太郎','ヤマダタロウ'); if st<>'ok' then raise exception 'FAIL 登録完了: %',st; end if;
  if (select auth_user_id from people where id=t1)<>u_t1 then raise exception 'FAIL 名簿連結'; end if;
  if (select email from people_private where person_id=t1)<>'t1@example.com' then raise exception 'FAIL メール保存'; end if;
  if (select status from registration_invites where token_hash='hashA2')<>'used' then raise exception 'FAIL used化'; end if;
  begin
    perform complete_registration('hashA2','0','2000-01-01','x','x'); raise exception 'FAIL 使用済みで再登録できた';
  exception when others then if sqlerrm like 'FAIL%' then raise; end if; end;

  perform set_config('role','none',true);
  raise notice '==== STEP2 invites check: ALL PASS ====';
end $$;
rollback;
