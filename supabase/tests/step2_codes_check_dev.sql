-- =============================================================
-- DO'reS STEP2「番号とログインの土台」確認 — dores-dev の SQL Editor に貼って1回 Run
--   ・自己完結（テスト用の会社を作って試す）＋最後に自動ロールバック（devのデータは変えない）
--   ・採番・昇格・使い回し禁止・現在番号1つ・旧番号・メール重複・仮PW列 を確認
--   ・service_role（postgres）で実行＝auth.uid()無し＝取り込み相当
-- =============================================================
begin;
do $$
declare
  t  uuid := gen_random_uuid();
  pa uuid; pb uuid; pc uuid; pd uuid; pe uuid;
  c  text;
begin
  insert into tenants (id, slug, display_name, status)
  values (t, 'zz-test-'||substr(t::text,1,8), 'テスト会社ZZ', 'active');
  insert into code_sequences (tenant_id, kind, prefix, width, next_seq)
  values (t,'employee','Y',5,1),(t,'part_time','YA',5,1);

  insert into people (tenant_id, employee_code, display_name, employment_status) values (t,'TMP1','太郎','active') returning id into pa;
  insert into people (tenant_id, employee_code, display_name, employment_status) values (t,'TMP2','花子','active') returning id into pb;
  insert into people (tenant_id, employee_code, display_name, employment_status) values (t,'TMP3','次郎','active') returning id into pc;
  insert into employment_history (person_id, tenant_id, kind, start_on) values (pa,t,'part_time',current_date);

  -- 採番（アルバイト／社員）
  c := assign_person_code(t, pa, 'part_time'); if c<>'YA00001' then raise exception 'FAIL 採番pt1: %', c; end if;
  c := assign_person_code(t, pb, 'part_time'); if c<>'YA00002' then raise exception 'FAIL 採番pt2: %', c; end if;
  c := assign_person_code(t, pc, 'employee');  if c<>'Y00001'  then raise exception 'FAIL 採番emp1: %', c; end if;

  -- 昇格（YA→Y、前番号past、雇用履歴、人は同じ）
  c := promote_to_employee(pa); if c<>'Y00002' then raise exception 'FAIL 昇格: %', c; end if;
  if (select employee_code from people where id=pa)<>'Y00002' then raise exception 'FAIL 昇格後の番号'; end if;
  if not exists (select 1 from person_codes where person_id=pa and code='YA00001' and status='past') then raise exception 'FAIL 前YAがpastでない'; end if;
  if (select count(*) from person_codes where person_id=pa and status='current')<>1 then raise exception 'FAIL 現在番号が1つでない'; end if;
  if not exists (select 1 from employment_history where person_id=pa and kind='part_time' and end_on is not null) then raise exception 'FAIL pt未終了'; end if;
  if not exists (select 1 from employment_history where person_id=pa and kind='employee' and end_on is null) then raise exception 'FAIL emp未開始'; end if;

  -- 既存コードとの衝突回避
  insert into people (tenant_id, employee_code, display_name, employment_status) values (t,'Y00003','三郎','active') returning id into pd;
  insert into people (tenant_id, employee_code, display_name, employment_status) values (t,'TMP5','四郎','active') returning id into pe;
  c := assign_person_code(t, pe, 'employee'); if c<>'Y00004' then raise exception 'FAIL 衝突回避: %', c; end if;

  -- 使い回し禁止（新番号の重複insertは失敗する）
  begin
    insert into person_codes (tenant_id,person_id,code,kind,status,start_on) values (t,pc,'YA00001','part_time','past',current_date);
    raise exception 'FAIL 新番号の使い回しが許された';
  exception when unique_violation then null; end;

  -- 現在番号は1人1つ
  begin
    insert into person_codes (tenant_id,person_id,code,kind,status,start_on) values (t,pa,'Y09999','employee','current',current_date);
    raise exception 'FAIL 二重currentが許された';
  exception when unique_violation then null; end;

  -- 旧番号(legacy)
  perform add_legacy_code(t, pa, 'OLD-123');
  if not exists (select 1 from person_codes where person_id=pa and kind='legacy' and code='OLD-123' and status='past') then raise exception 'FAIL legacy記録'; end if;

  -- メール重複禁止（会社内・大文字小文字無視）
  insert into people_private (person_id,tenant_id,legal_name,email) values (pa,t,'山田太郎','taro@example.com');
  begin
    insert into people_private (person_id,tenant_id,legal_name,email) values (pc,t,'別人','TARO@example.com');
    raise exception 'FAIL メール重複が許された';
  exception when unique_violation then null; end;

  -- 仮PWの列
  if (select count(*) from information_schema.columns
      where table_name='people' and column_name in ('must_change_password','temp_password_expires_at'))<>2
    then raise exception 'FAIL 仮PW列が無い'; end if;

  raise notice '==== STEP2 codes/login check: ALL PASS ====';
end $$;
rollback;
