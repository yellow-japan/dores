-- =============================================================
-- DO'reS STEP2（本物データ移行）— 社員番号の履歴・自動採番・昇格・ログインの土台
-- 設計の正本: yellow-brain/07_decisions/2026-11-29-employee-number-and-login.md (approved)
-- 指示書: ~/Downloads/DOreS_指示書_本物のデータを移す.md の STEP 2
--
-- 方針（承認済み）:
--  - 社員 Y00001〜 / アルバイト YA00001〜（数字5桁）。一度付けたら変えない・使い回さない。
--  - 会社ごとに記号（Y/YA）と「次の番号」を持ち、自動で重複なく採番する。
--  - アルバイト→社員は新しい Y を付け、前の番号（YA）は履歴に残す。人(people.id)は同じ。
--  - 今のポータルの番号は「旧番号(legacy)」として履歴に残す。
--  - ログイン: 初回は社員番号が仮パスワード→その場で変更必須。仮PWには期限。忘れたら再設定。
--  - 既に適用済みのマイグレーションは書き換えず、この新しい1本で足す。
-- =============================================================

-- -------------------------------------------------------------
-- 1. people_private にメール・電話を足す（今回入れるのは本名＋メールのみ。電話は列だけ用意）
--    生年月日(birth_date)は既にある。給与/時給は今回対象外。
-- -------------------------------------------------------------
alter table people_private add column if not exists email text;
alter table people_private add column if not exists phone text;
comment on column people_private.email is 'メールアドレス（ログインIDと一致。本人とMASのみ閲覧）';
comment on column people_private.phone is '電話番号（列だけ用意。収集は後日）';

-- 会社の中でメール重複を禁止（空は許可・大文字小文字は無視）
create unique index if not exists people_private_tenant_email_uniq
  on people_private (tenant_id, lower(email)) where email is not null;

-- -------------------------------------------------------------
-- 2. 会社ごとの番号設定＋「次の番号」 code_sequences
-- -------------------------------------------------------------
create table if not exists code_sequences (
  tenant_id  uuid   not null references tenants(id) on delete restrict,
  kind       text   not null check (kind in ('employee','part_time')),
  prefix     text   not null,                 -- 記号（例 Y / YA）
  width      int    not null default 5,        -- 数字の桁（5 → 00001）
  next_seq   bigint not null default 1,        -- 次に使う番号
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (tenant_id, kind)
);
comment on table code_sequences is '会社ごとの社員番号の記号と次番号。採番はこの表を1行ロックして進める（重複・使い回しを防ぐ）';

create trigger trg_code_sequences_updated before update on code_sequences
  for each row execute function set_updated_at();

-- yellow の記号（本物の設定＝マイグレーションで入れる。架空データではない）
insert into code_sequences (tenant_id, kind, prefix, width, next_seq) values
  ('0000ffff-0000-0000-0000-000000000001', 'employee',  'Y',  5, 1),
  ('0000ffff-0000-0000-0000-000000000001', 'part_time', 'YA', 5, 1)
on conflict (tenant_id, kind) do nothing;

-- -------------------------------------------------------------
-- 3. 番号の履歴 person_codes（旧番号・過去の番号・現在の番号をすべて残す）
-- -------------------------------------------------------------
create table if not exists person_codes (
  id         uuid primary key default gen_random_uuid(),
  tenant_id  uuid not null references tenants(id) on delete restrict,
  person_id  uuid not null references people(id)  on delete restrict,
  code       text not null,
  kind       text not null check (kind in ('employee','part_time','legacy')),  -- 社員/アルバイト/旧番号
  status     text not null default 'current' check (status in ('current','past')),
  start_on   date not null default current_date,
  end_on     date,
  note       text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
comment on table  person_codes is '人の番号の履歴。kind: employee=社員番号 / part_time=アルバイト番号 / legacy=旧ポータル番号';
comment on column person_codes.status is 'current=今の番号 / past=過去の番号（辞めた・昇格で置き換わった等）';

create trigger trg_person_codes_updated before update on person_codes
  for each row execute function set_updated_at();

create index if not exists idx_person_codes_tenant  on person_codes(tenant_id);
create index if not exists idx_person_codes_person  on person_codes(person_id);

-- 新しく発行する番号（社員/アルバイト）は会社の中で一意＝使い回さない。旧番号(legacy)は対象外。
create unique index if not exists person_codes_tenant_newcode_uniq
  on person_codes (tenant_id, code) where kind in ('employee','part_time');

-- 現在の番号は1人につき1つだけ
create unique index if not exists person_codes_one_current
  on person_codes (person_id) where status = 'current';

-- -------------------------------------------------------------
-- 4. ログインの土台: 仮パスワードの状態を people に持たせる
--    （本物のパスワードは Supabase Auth 側。ここは「変更が必要か」と「仮PWの期限」）
-- -------------------------------------------------------------
alter table people add column if not exists must_change_password    boolean     not null default false;
alter table people add column if not exists temp_password_expires_at timestamptz;
comment on column people.must_change_password    is 'true=初回の仮パスワード。変更するまで他画面に進めない';
comment on column people.temp_password_expires_at is '仮パスワードの有効期限。過ぎたら仮PWでは入れず再設定が必要';

-- -------------------------------------------------------------
-- 5. 採番関数 assign_person_code(tenant, person, kind)
--    - code_sequences を1行ロックして次番号を決める（同時実行でも重複しない）
--    - 既存の current 番号があれば past にする
--    - person_codes に current を追加し、people.employee_code を更新
--    - 既存コード（代表 Y00000 等の手動分や legacy）と衝突したら番号を飛ばす
--    戻り値: 付けた番号
-- -------------------------------------------------------------
create or replace function assign_person_code(p_tenant uuid, p_person uuid, p_kind text)
returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_prefix text;
  v_width  int;
  v_seq    bigint;
  v_code   text;
begin
  if p_kind not in ('employee','part_time') then
    raise exception 'assign_person_code: kind must be employee or part_time (got %)', p_kind;
  end if;

  -- ログイン中のユーザーが呼ぶ場合は MAS のみ許可（取り込み道具は service_role＝auth.uid()無しで通す）
  if auth.uid() is not null and not is_mas() then
    raise exception 'assign_person_code: not allowed';
  end if;

  -- 会社の番号設定を1行ロック
  select prefix, width, next_seq into v_prefix, v_width, v_seq
  from code_sequences
  where tenant_id = p_tenant and kind = p_kind
  for update;

  if not found then
    raise exception 'assign_person_code: code_sequences が未設定 (tenant=%, kind=%)', p_tenant, p_kind;
  end if;

  -- 空いている番号になるまで進める（既存のpeople.employee_code / 新番号履歴と衝突回避）
  loop
    v_code := v_prefix || lpad(v_seq::text, v_width, '0');
    v_seq  := v_seq + 1;
    exit when not exists (
      select 1 from people where tenant_id = p_tenant and employee_code = v_code
    ) and not exists (
      select 1 from person_codes
      where tenant_id = p_tenant and code = v_code and kind in ('employee','part_time')
    );
  end loop;

  update code_sequences set next_seq = v_seq
  where tenant_id = p_tenant and kind = p_kind;

  -- 既存の現在番号を過去にする
  update person_codes
    set status = 'past', end_on = current_date
  where person_id = p_person and status = 'current';

  -- 新しい現在番号を記録
  insert into person_codes (tenant_id, person_id, code, kind, status, start_on)
  values (p_tenant, p_person, v_code, p_kind, 'current', current_date);

  -- 人が読む番号を更新
  update people set employee_code = v_code where id = p_person;

  return v_code;
end;
$$;

revoke execute on function assign_person_code(uuid, uuid, text) from public;
revoke execute on function assign_person_code(uuid, uuid, text) from anon;
grant  execute on function assign_person_code(uuid, uuid, text) to authenticated;

-- -------------------------------------------------------------
-- 6. 旧番号(legacy)を記録する関数（取り込み時に使う）
-- -------------------------------------------------------------
create or replace function add_legacy_code(p_tenant uuid, p_person uuid, p_code text)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if auth.uid() is not null and not is_mas() then
    raise exception 'add_legacy_code: not allowed';
  end if;
  if p_code is null or length(trim(p_code)) = 0 then
    return;
  end if;
  insert into person_codes (tenant_id, person_id, code, kind, status, start_on, note)
  values (p_tenant, p_person, p_code, 'legacy', 'past', current_date, '旧ポータル番号');
end;
$$;

revoke execute on function add_legacy_code(uuid, uuid, text) from public;
revoke execute on function add_legacy_code(uuid, uuid, text) from anon;
grant  execute on function add_legacy_code(uuid, uuid, text) to authenticated;

-- -------------------------------------------------------------
-- 7. アルバイト→社員 昇格 promote_to_employee(person)
--    - 新しい Y 番号を付ける（前の YA は person_codes に past で残る）
--    - 雇用区分の履歴を part_time 終了→employee 開始 に更新
--    - people.id は変えない＝日報・人材力・ランク等はそのままつながる
-- -------------------------------------------------------------
create or replace function promote_to_employee(p_person uuid)
returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_tenant uuid;
  v_code   text;
begin
  if auth.uid() is not null and not is_mas() then
    raise exception 'promote_to_employee: not allowed';
  end if;

  select tenant_id into v_tenant from people where id = p_person;
  if v_tenant is null then
    raise exception 'promote_to_employee: person not found';
  end if;

  -- 現在のアルバイト雇用を終了
  update employment_history
     set end_on = current_date
   where person_id = p_person and kind = 'part_time' and end_on is null;

  -- 社員雇用を開始
  insert into employment_history (person_id, tenant_id, kind, start_on)
  values (p_person, v_tenant, 'employee', current_date);

  -- 新しい社員番号を採番（前のYAは自動で past に）
  v_code := assign_person_code(v_tenant, p_person, 'employee');
  return v_code;
end;
$$;

revoke execute on function promote_to_employee(uuid) from public;
revoke execute on function promote_to_employee(uuid) from anon;
grant  execute on function promote_to_employee(uuid) to authenticated;

-- -------------------------------------------------------------
-- 8. 本人がパスワード変更を完了したことを記録する関数
--    （本人が自分の people 行の must_change_password を下ろす。MAS権限は不要）
-- -------------------------------------------------------------
create or replace function complete_password_change()
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if current_person_id() is null then
    raise exception 'complete_password_change: ログインしていません';
  end if;
  update people
     set must_change_password = false,
         temp_password_expires_at = null
   where id = current_person_id();
end;
$$;

revoke execute on function complete_password_change() from public;
revoke execute on function complete_password_change() from anon;
grant  execute on function complete_password_change() to authenticated;

-- -------------------------------------------------------------
-- 9. RLS（他社は絶対に見えない＋役割に応じた閲覧/変更）
-- -------------------------------------------------------------
alter table code_sequences enable row level security;
alter table person_codes   enable row level security;

-- 番号設定: MASだけ（自テナント）
create policy code_seq_sel   on code_sequences for select to authenticated
  using (tenant_id = current_tenant_id() and is_mas());
create policy code_seq_write on code_sequences for all to authenticated
  using (tenant_id = current_tenant_id() and is_mas())
  with check (tenant_id = current_tenant_id() and is_mas());

-- 番号履歴: 見られる範囲は人と同じ(can_see_person)。変更はMASのみ
create policy person_codes_sel   on person_codes for select to authenticated
  using (tenant_id = current_tenant_id() and can_see_person(person_id));
create policy person_codes_write on person_codes for all to authenticated
  using (tenant_id = current_tenant_id() and is_mas())
  with check (tenant_id = current_tenant_id() and is_mas());

-- 削除は全体方針どおり不可（no-delete トリガーがある表に合わせ、ここも削除は作らない）
-- （person_codes / code_sequences は update/insert のみ想定。履歴は status で管理）
