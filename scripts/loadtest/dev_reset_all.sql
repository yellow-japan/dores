-- ⚠ dores-dev を「今の全マイグレーション入り」に作り直す（devで1回実行）。public を作り直す＝devの中身は消えます。
-- 安全装置：people が100人超なら本番の可能性として中止。

do $$ begin
  if to_regclass('public.people') is not null and (select count(*) from public.people) > 100 then
    raise exception '中止：public.people に100人以上。本番の可能性があります。';
  end if;
end $$;

drop schema if exists public cascade;
create schema public;
grant usage on schema public to postgres, anon, authenticated, service_role;
grant all on schema public to postgres, service_role;
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
alter default privileges in schema public grant all on functions to anon, authenticated, service_role;

-- storage.objects は残るので、アプリのポリシーを一旦消して作り直せるように。
drop policy if exists branding_insert on storage.objects;
drop policy if exists branding_read on storage.objects;
drop policy if exists branding_update on storage.objects;
drop policy if exists calendar_files_ins on storage.objects;
drop policy if exists calendar_files_sel on storage.objects;
drop policy if exists pwa_icons_ins on storage.objects;
drop policy if exists pwa_icons_upd on storage.objects;
drop policy if exists task_photos_ins on storage.objects;
drop policy if exists task_photos_sel on storage.objects;


-- ===== 20261123050605_master_schema.sql =====
-- =============================================================
-- DO'reS 共通マスター スキーマ（STEP2）
-- 設計の正本: yellow-brain/06_system/master-data-design.md (status: approved)
--
-- 原則:
--  - ID は自動採番 (uuid)。人が読むコード（店舗コード・社員番号）は別列
--  - すべての表に created_at / updated_at（updated_at は自動更新）
--  - 削除しない設計：状態の列で表す。外部キーは on delete restrict
--  - 区分・状態は CHECK 制約で値を限定
--  - 「今の所属」「今の権限」は終了日が空のものをビューで取得
--
-- 本マイグレーションの範囲: 表・制約・索引・updated_atトリガ・current_*ビュー。
-- RLS（行レベル権限）・判定関数・テストデータは STEP3 で別途作成する。
-- =============================================================

create extension if not exists pgcrypto;

-- updated_at を自動更新する共通トリガ関数
create or replace function set_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

-- -------------------------------------------------------------
-- 1. 法人 companies
-- -------------------------------------------------------------
create table companies (
  id           uuid primary key default gen_random_uuid(),
  name         text not null,
  company_type text not null check (company_type in ('own','group','fc_partner')),
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
comment on table  companies is '法人';
comment on column companies.company_type is '区分: own=自社 / group=グループ会社 / fc_partner=FC加盟法人';

-- -------------------------------------------------------------
-- 2. 業態（ブランド） brands
-- -------------------------------------------------------------
create table brands (
  id         uuid primary key default gen_random_uuid(),
  name       text not null,
  status     text not null default 'active' check (status in ('active','developing','closed')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
comment on table  brands is '業態（ブランド）';
comment on column brands.status is '状態: active=運営中 / developing=開発中 / closed=終了';

-- -------------------------------------------------------------
-- 3. エリア areas（上位エリアで階層化）
-- -------------------------------------------------------------
create table areas (
  id             uuid primary key default gen_random_uuid(),
  name           text not null,
  parent_area_id uuid references areas(id) on delete restrict,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);
comment on table  areas is 'エリア';
comment on column areas.parent_area_id is '上位エリア（国→地方→エリア のように階層化。最上位は null）';

-- -------------------------------------------------------------
-- 4. 部署 departments
-- -------------------------------------------------------------
create table departments (
  id         uuid primary key default gen_random_uuid(),
  name       text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
comment on table departments is '部署（店舗に属さない所属先）';

-- -------------------------------------------------------------
-- 5. ランク ranks（段階は後から自由に増減できる形）
-- -------------------------------------------------------------
create table ranks (
  id         uuid primary key default gen_random_uuid(),
  name       text not null,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
comment on table  ranks is 'ランク（教育制度で確定。並び順で段階を表す）';
comment on column ranks.sort_order is '並び順（小さいほど下位。段階の増減に対応）';

-- -------------------------------------------------------------
-- 6. 店舗 stores
-- -------------------------------------------------------------
create table stores (
  id             uuid primary key default gen_random_uuid(),
  store_code     text not null unique,
  name           text not null,
  brand_id       uuid not null references brands(id)    on delete restrict,
  area_id        uuid          references areas(id)     on delete restrict,
  company_id     uuid not null references companies(id) on delete restrict,
  operation_type text not null check (operation_type in ('direct','fc')),
  status         text not null default 'open' check (status in ('preparing','open','suspended','closed')),
  opened_on      date,
  closed_on      date,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);
comment on table  stores is '店舗';
comment on column stores.store_code     is '人が読む店舗コード（例 Y001）';
comment on column stores.area_id        is 'エリア（任意）';
comment on column stores.company_id     is '運営法人（直営=自社 / FC=加盟法人）';
comment on column stores.operation_type is '運営形態: direct=直営 / fc=FC';
comment on column stores.status         is '状態: preparing=開店準備中 / open=営業中 / suspended=休業中 / closed=閉店';

-- -------------------------------------------------------------
-- 7. 店舗の外部連携ID store_external_ids
--    （現行の「店舗名マッピング」を置き換え）
-- -------------------------------------------------------------
create table store_external_ids (
  id          uuid primary key default gen_random_uuid(),
  store_id    uuid not null references stores(id) on delete restrict,
  provider    text not null check (provider in ('dinii','google_place','instagram','other')),
  external_id text not null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (store_id, provider)
);
comment on table  store_external_ids is '店舗の外部連携ID（ダイニー店舗名 / Google Place ID / InstagramアカウントID など）';
comment on column store_external_ids.provider is '連携先: dinii / google_place / instagram / other';

-- -------------------------------------------------------------
-- 8. 人 people（社員・アルバイト・FCスタッフを同じ「人」で管理）
-- -------------------------------------------------------------
create table people (
  id                uuid primary key default gen_random_uuid(),
  employee_code     text not null unique,
  display_name      text not null,
  employment_status text not null default 'active' check (employment_status in ('active','leave','resigned')),
  joined_on         date,
  left_on           date,
  resignation_type  text check (resignation_type in ('graduation','unavoidable','values_gap','involuntary')),
  auth_user_id      uuid unique references auth.users(id) on delete set null,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);
comment on table  people is '人（社員・アルバイト・FCスタッフ共通。雇用区分は employment_history で履歴管理）';
comment on column people.employee_code     is '人が読む社員番号';
comment on column people.display_name      is '表示名・ニックネーム';
comment on column people.employment_status is '在籍状態: active=在籍 / leave=休職 / resigned=退職';
comment on column people.resignation_type  is '退職分類: graduation=卒業 / unavoidable=やむなし / values_gap=価値観相違 / involuntary=非自発';
comment on column people.auth_user_id      is 'ログインアカウント（Supabase Auth のユーザーID。削除時は null に）';

-- -------------------------------------------------------------
-- 9. 雇用区分の履歴 employment_history
-- -------------------------------------------------------------
create table employment_history (
  id         uuid primary key default gen_random_uuid(),
  person_id  uuid not null references people(id) on delete restrict,
  kind       text not null check (kind in ('employee','part_time','contractor','fc_staff')),
  start_on   date not null,
  end_on     date,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
comment on table  employment_history is '雇用区分の履歴（アルバイト→社員 などの変化を1本の人としてつなぐ）';
comment on column employment_history.kind   is '雇用区分: employee=社員 / part_time=アルバイト / contractor=業務委託 / fc_staff=FCスタッフ';
comment on column employment_history.end_on is '終了日。空＝現在の雇用区分';

-- -------------------------------------------------------------
-- 10. 個人情報 people_private（1対1・厳しい権限はSTEP3のRLSで）
-- -------------------------------------------------------------
create table people_private (
  person_id      uuid primary key references people(id) on delete restrict,
  legal_name     text,
  contact        text,
  birth_date     date,
  monthly_salary numeric(12,2),
  hourly_wage    numeric(10,2),
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);
comment on table people_private is '個人情報（本名・連絡先・生年月日・給与/時給）。本人とMASだけが見られる（RLSはSTEP3）';

-- -------------------------------------------------------------
-- 11. 所属履歴 assignments（店舗 または 部署 のどちらか一方）
-- -------------------------------------------------------------
create table assignments (
  id              uuid primary key default gen_random_uuid(),
  person_id       uuid not null references people(id) on delete restrict,
  store_id        uuid references stores(id)      on delete restrict,
  department_id   uuid references departments(id) on delete restrict,
  position        text,
  assignment_type text not null default 'primary' check (assignment_type in ('primary','concurrent')),
  start_on        date not null,
  end_on          date,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  constraint assignments_target_one check ((store_id is not null)::int + (department_id is not null)::int = 1)
);
comment on table  assignments is '所属履歴（異動・ヘルプ・兼務を表す）';
comment on column assignments.position        is '役職（店長／副店長／一般 など）';
comment on column assignments.assignment_type is 'primary=主所属 / concurrent=兼務';
comment on column assignments.end_on          is '終了日。空＝現在の所属';
comment on constraint assignments_target_one on assignments is '所属先は店舗か部署のどちらか一方（両方・両方空は不可）';

-- -------------------------------------------------------------
-- 12. 権限 role_grants（役割 × 範囲）
-- -------------------------------------------------------------
create table role_grants (
  id         uuid primary key default gen_random_uuid(),
  person_id  uuid not null references people(id) on delete restrict,
  role       text not null check (role  in ('MAS','AREA','LEA','MEM','PART','FC')),
  scope      text not null check (scope in ('all','area','store','department','company')),
  scope_id   uuid,
  start_on   date not null,
  end_on     date,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((scope = 'all' and scope_id is null) or (scope <> 'all' and scope_id is not null))
);
comment on table  role_grants is '権限（役割×範囲）。期限付きで付与し、異動で切り替える';
comment on column role_grants.role     is '役割: MAS=本部管理者 / AREA=エリア長 / LEA=店長 / MEM=社員 / PART=アルバイト / FC=FCオーナー';
comment on column role_grants.scope    is '範囲: all=全社 / area=エリア / store=店舗 / department=部署 / company=法人';
comment on column role_grants.scope_id is '範囲のID（area/store/department/company のID。scope=all のときは null。多態のためFKは張らない）';

-- -------------------------------------------------------------
-- 13. ランク履歴 rank_history
-- -------------------------------------------------------------
create table rank_history (
  id          uuid primary key default gen_random_uuid(),
  person_id   uuid not null references people(id) on delete restrict,
  rank_id     uuid not null references ranks(id)  on delete restrict,
  achieved_on date not null,
  basis       text,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
comment on table  rank_history is 'ランク履歴';
comment on column rank_history.basis is '根拠（後でクエスト・試験の結果IDとつなぐ）';

-- -------------------------------------------------------------
-- 索引（外部キー・絞り込み用）
-- -------------------------------------------------------------
create index idx_areas_parent             on areas(parent_area_id);
create index idx_stores_brand             on stores(brand_id);
create index idx_stores_area              on stores(area_id);
create index idx_stores_company           on stores(company_id);
create index idx_store_ext_store          on store_external_ids(store_id);
create index idx_people_auth_user         on people(auth_user_id);
create index idx_employment_person        on employment_history(person_id);
create index idx_assignments_person       on assignments(person_id);
create index idx_assignments_store        on assignments(store_id);
create index idx_assignments_department   on assignments(department_id);
create index idx_role_grants_person       on role_grants(person_id);
create index idx_role_grants_scope        on role_grants(scope, scope_id);
create index idx_rank_history_person      on rank_history(person_id);
create index idx_rank_history_rank        on rank_history(rank_id);

-- -------------------------------------------------------------
-- updated_at 自動更新トリガ（全表）
-- -------------------------------------------------------------
create trigger trg_companies_updated          before update on companies          for each row execute function set_updated_at();
create trigger trg_brands_updated             before update on brands             for each row execute function set_updated_at();
create trigger trg_areas_updated              before update on areas              for each row execute function set_updated_at();
create trigger trg_departments_updated        before update on departments        for each row execute function set_updated_at();
create trigger trg_ranks_updated              before update on ranks              for each row execute function set_updated_at();
create trigger trg_stores_updated             before update on stores             for each row execute function set_updated_at();
create trigger trg_store_external_ids_updated before update on store_external_ids for each row execute function set_updated_at();
create trigger trg_people_updated             before update on people             for each row execute function set_updated_at();
create trigger trg_employment_history_updated before update on employment_history for each row execute function set_updated_at();
create trigger trg_people_private_updated     before update on people_private     for each row execute function set_updated_at();
create trigger trg_assignments_updated        before update on assignments        for each row execute function set_updated_at();
create trigger trg_role_grants_updated        before update on role_grants        for each row execute function set_updated_at();
create trigger trg_rank_history_updated       before update on rank_history       for each row execute function set_updated_at();

-- -------------------------------------------------------------
-- 「今」を取り出すビュー（終了日が空＝現在）
-- security_invoker=on：STEP3でRLSを有効にしたとき、閲覧者の権限で絞られるようにする
-- -------------------------------------------------------------
create view current_assignments with (security_invoker = on) as
  select * from assignments where end_on is null;
comment on view current_assignments is '現在の所属（end_on が空）';

create view current_role_grants with (security_invoker = on) as
  select * from role_grants where end_on is null;
comment on view current_role_grants is '現在の権限（end_on が空）';


-- ===== 20261123053940_rls_and_policies.sql =====
-- =============================================================
-- DO'reS STEP3 — 権限（RLS）と判定関数
-- 設計の正本: yellow-brain/06_system/master-data-design.md (status: approved)
--
-- 方針:
--  - 全表で RLS を有効にする。ログインしていない人(anon)はどの表も見えない
--    （ポリシーは全て to authenticated。anon には何も許可しない）
--  - 判定関数は security definer + search_path 固定 で、RLSの再帰（ループ）を防ぐ
--    （関数の所有者=postgres は RLS を素通りして内部クエリを実行できる）
--  - 「今の権限／所属」は end_on が空 かつ start_on <= 今日 で判定する
--  - 書き込み（insert/update/delete）は当面 MAS だけ
-- =============================================================

-- -------------------------------------------------------------
-- 判定用の関数（security definer・search_path固定でループ防止）
-- -------------------------------------------------------------

-- ログイン中ユーザーに対応する people.id
create or replace function current_person_id()
returns uuid language sql stable security definer set search_path = public, pg_temp as $$
  select id from people where auth_user_id = auth.uid();
$$;

-- 本部管理者（MAS・全社）か
create or replace function is_mas()
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select exists (
    select 1 from role_grants g
    where g.person_id = current_person_id()
      and g.role = 'MAS' and g.scope = 'all'
      and g.start_on <= current_date and g.end_on is null
  );
$$;

-- その店舗を見てよいか
--   MAS=全店 / LEA=担当店舗 / AREA=担当エリアの全店 / FC=自社のFC店 / MEM・PART=自分の所属店舗
create or replace function can_see_store(p_store_id uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select
    is_mas()
    or exists ( -- LEA（店長）: 店舗付与
      select 1 from role_grants g
      where g.person_id = current_person_id() and g.role = 'LEA' and g.scope = 'store'
        and g.scope_id = p_store_id and g.start_on <= current_date and g.end_on is null )
    or exists ( -- AREA（エリア長）: エリア付与 → そのエリアの店舗
      select 1 from role_grants g join stores s on s.id = p_store_id
      where g.person_id = current_person_id() and g.role = 'AREA' and g.scope = 'area'
        and g.scope_id = s.area_id and g.start_on <= current_date and g.end_on is null )
    or exists ( -- FC（FCオーナー）: 法人付与 → 自社のFC店
      select 1 from role_grants g join stores s on s.id = p_store_id
      where g.person_id = current_person_id() and g.role = 'FC' and g.scope = 'company'
        and g.scope_id = s.company_id and s.operation_type = 'fc'
        and g.start_on <= current_date and g.end_on is null )
    or exists ( -- MEM・PART: 現在の所属店舗
      select 1 from assignments a
      where a.person_id = current_person_id() and a.store_id = p_store_id
        and a.start_on <= current_date and a.end_on is null );
$$;

-- その人（名簿）を見てよいか
--   本人は常に見られる。MASは全員。管理職(AREA/LEA)は、見てよい店舗に現在所属している人を見られる。
--   MEM・PART（社員・アルバイト）は管理職権限が無いので、自分だけ（名簿で他人は見えない）。
create or replace function can_see_person(p_person_id uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select
    is_mas()
    or p_person_id = current_person_id()
    or exists (
      select 1
      from assignments a
      join role_grants g on g.person_id = current_person_id()
      where a.person_id = p_person_id and a.store_id is not null
        and a.start_on <= current_date and a.end_on is null
        and g.role in ('AREA','LEA')
        and g.start_on <= current_date and g.end_on is null
        and can_see_store(a.store_id) );
$$;

grant execute on function current_person_id(), is_mas(), can_see_store(uuid), can_see_person(uuid) to authenticated;

-- -------------------------------------------------------------
-- RLS 有効化（全表）
-- -------------------------------------------------------------
alter table companies          enable row level security;
alter table brands             enable row level security;
alter table areas              enable row level security;
alter table departments        enable row level security;
alter table ranks              enable row level security;
alter table stores             enable row level security;
alter table store_external_ids enable row level security;
alter table people             enable row level security;
alter table employment_history enable row level security;
alter table people_private     enable row level security;
alter table assignments        enable row level security;
alter table role_grants        enable row level security;
alter table rank_history       enable row level security;

-- -------------------------------------------------------------
-- ポリシー
--   *_sel  … 閲覧（to authenticated のみ。anonは対象外＝見えない）
--   *_write… 書き込みは MAS だけ（for all + is_mas()）。
--            for all の USING は SELECT にもOR合成されるが、MASは全閲覧でよいので問題ない
-- -------------------------------------------------------------

-- マスター参照表（法人・業態・エリア・部署・ランク）: ログイン者は閲覧可、書き込みはMAS
create policy companies_sel   on companies   for select to authenticated using (true);
create policy companies_write on companies   for all    to authenticated using (is_mas()) with check (is_mas());
create policy brands_sel      on brands       for select to authenticated using (true);
create policy brands_write    on brands       for all    to authenticated using (is_mas()) with check (is_mas());
create policy areas_sel       on areas        for select to authenticated using (true);
create policy areas_write     on areas        for all    to authenticated using (is_mas()) with check (is_mas());
create policy departments_sel on departments  for select to authenticated using (true);
create policy departments_write on departments for all   to authenticated using (is_mas()) with check (is_mas());
create policy ranks_sel       on ranks        for select to authenticated using (true);
create policy ranks_write     on ranks        for all    to authenticated using (is_mas()) with check (is_mas());

-- 店舗: can_see_store で絞る
create policy stores_sel   on stores for select to authenticated using (can_see_store(id));
create policy stores_write on stores for all    to authenticated using (is_mas()) with check (is_mas());

-- 店舗の外部連携ID: その店舗が見えるなら見える
create policy store_ext_sel   on store_external_ids for select to authenticated using (can_see_store(store_id));
create policy store_ext_write on store_external_ids for all    to authenticated using (is_mas()) with check (is_mas());

-- 人: 見てよい店舗に所属している人だけ（＋本人・MAS）
create policy people_sel   on people for select to authenticated using (can_see_person(id));
create policy people_write on people for all    to authenticated using (is_mas()) with check (is_mas());

-- 雇用区分の履歴: その人が見えるなら見える
create policy emp_hist_sel   on employment_history for select to authenticated using (can_see_person(person_id));
create policy emp_hist_write on employment_history for all    to authenticated using (is_mas()) with check (is_mas());

-- 個人情報: 本人と MAS だけ（店長でも見られない）
create policy people_private_sel   on people_private for select to authenticated using (is_mas() or person_id = current_person_id());
create policy people_private_write on people_private for all    to authenticated using (is_mas()) with check (is_mas());

-- 所属履歴: その人が見えるなら見える
create policy assignments_sel   on assignments for select to authenticated using (can_see_person(person_id));
create policy assignments_write on assignments for all    to authenticated using (is_mas()) with check (is_mas());

-- 権限: 本人と MAS だけ（権限情報は機微なため）
create policy role_grants_sel   on role_grants for select to authenticated using (is_mas() or person_id = current_person_id());
create policy role_grants_write on role_grants for all    to authenticated using (is_mas()) with check (is_mas());

-- ランク履歴: その人が見えるなら見える
create policy rank_hist_sel   on rank_history for select to authenticated using (can_see_person(person_id));
create policy rank_hist_write on rank_history for all    to authenticated using (is_mas()) with check (is_mas());

-- -------------------------------------------------------------
-- current_* ビューを更新：start_on <= 今日 も条件に加える（未来日付の予約は「今」ではない）
-- -------------------------------------------------------------
create or replace view current_assignments with (security_invoker = on) as
  select * from assignments where end_on is null and start_on <= current_date;

create or replace view current_role_grants with (security_invoker = on) as
  select * from role_grants where end_on is null and start_on <= current_date;


-- ===== 20261123074431_notices_feature.sql =====
-- =============================================================
-- DO'reS STEP1(お知らせ) — 設定・お知らせの表・権限(RLS)・Storage
--
-- 方針（指示書＋追加4点）:
--  - 新しい表は最初から RLS 有効。判定関数は security definer + search_path 固定。
--  - 追加1: エリア宛ては「その下の階層のエリアの店舗」も対象に含める（area階層を上にたどる）。
--  - 追加2: app_settings は1行だけ（2行目を作れない仕組み）。
--  - 追加3: 新しい表は MAS でも行削除不可（DELETEポリシーを作らない。終了は状態で表す）。
--  - 追加4: 新しい判定関数は anon（未ログイン）から呼べない（public/anonのEXECUTEを剥奪）。
--
-- 順序: 表 → 判定関数 → RLS/ポリシー → Storage
-- =============================================================

-- -------------------------------------------------------------
-- 設定 app_settings（1行だけ・追加2）
-- -------------------------------------------------------------
create table app_settings (
  id                     integer primary key default 1,
  company_display_name   text not null default 'yellow.inc',
  background_image_path  text,                 -- Supabase Storage のパス。空ならアプリ側で同梱の初期画像を使う
  created_at             timestamptz not null default now(),
  updated_at             timestamptz not null default now(),
  constraint app_settings_single_row check (id = 1)   -- id は常に1 → PKと合わせて2行目を作れない
);
comment on table app_settings is '全体設定（会社表示名・背景画像）。常に1行だけ（id=1固定）';
comment on column app_settings.background_image_path is 'Storage(brandingバケット)内のパス。空ならアプリが同梱の初期画像を使う';

-- -------------------------------------------------------------
-- お知らせ本体 notices
-- -------------------------------------------------------------
create table notices (
  id           uuid primary key default gen_random_uuid(),
  title        text not null,
  body         text not null,
  is_important boolean not null default false,
  status       text not null default 'draft' check (status in ('draft','published','closed')),
  published_at timestamptz,
  created_by   uuid references people(id) on delete restrict,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
comment on table notices is 'お知らせ本体。status: draft=下書き / published=公開 / closed=終了（削除はしない）';

-- お知らせの対象（組み合わせ可・削除せず active で状態管理）
create table notice_targets (
  id          uuid primary key default gen_random_uuid(),
  notice_id   uuid not null references notices(id) on delete restrict,
  target_type text not null check (target_type in ('all','rank','store','area','person')),
  target_id   uuid,
  active      boolean not null default true,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  constraint notice_targets_id_check check (
    (target_type = 'all' and target_id is null) or
    (target_type <> 'all' and target_id is not null)
  )
);
comment on table notice_targets is 'お知らせの対象。全員/ランク/店舗/エリア/個人を複数組み合わせ可。対象の取消は active=false（行は消さない）';

-- 確認（「確認しました」）。1人1回・取消不可・他人不可
create table notice_acks (
  id         uuid primary key default gen_random_uuid(),
  notice_id  uuid not null references notices(id) on delete restrict,
  person_id  uuid not null references people(id) on delete restrict,
  acked_at   timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (notice_id, person_id)
);
comment on table notice_acks is 'お知らせ確認。1人1回（unique）。取消・他人分は不可（DELETE/UPDATEポリシーを作らない）';

-- 索引
create index idx_notice_targets_notice on notice_targets(notice_id);
create index idx_notice_targets_type   on notice_targets(target_type, target_id);
create index idx_notice_acks_notice    on notice_acks(notice_id);
create index idx_notice_acks_person    on notice_acks(person_id);
create index idx_notices_status        on notices(status);

-- updated_at トリガ（既存の set_updated_at を利用）
create trigger trg_app_settings_updated  before update on app_settings  for each row execute function set_updated_at();
create trigger trg_notices_updated        before update on notices        for each row execute function set_updated_at();
create trigger trg_notice_targets_updated before update on notice_targets for each row execute function set_updated_at();
create trigger trg_notice_acks_updated    before update on notice_acks    for each row execute function set_updated_at();

-- -------------------------------------------------------------
-- 判定用の関数（表の後に定義。security definer・search_path固定・anon不可）
-- -------------------------------------------------------------

-- 現在のランク（rank_history の最新）
create or replace function current_rank_id()
returns uuid language sql stable security definer set search_path = public, pg_temp as $$
  select rank_id from rank_history
  where person_id = current_person_id()
  order by achieved_on desc, created_at desc
  limit 1;
$$;

-- 自分の「現在の所属店舗のエリア」と、その上位エリア全部（階層を上にたどる）
create or replace function my_area_ids()
returns setof uuid language sql stable security definer set search_path = public, pg_temp as $$
  with recursive anc(area_id) as (
    select s.area_id
      from assignments a
      join stores s on s.id = a.store_id
     where a.person_id = current_person_id() and a.store_id is not null
       and a.start_on <= current_date and a.end_on is null
       and s.area_id is not null
    union
    select ar.parent_area_id
      from anc join areas ar on ar.id = anc.area_id
     where ar.parent_area_id is not null
  )
  select distinct area_id from anc;
$$;

-- 自分が、そのお知らせの対象に入っているか（対象の組み合わせを満たすか）
create or replace function notice_is_target(p_notice uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select exists (
    select 1 from notice_targets t
    where t.notice_id = p_notice and t.active
      and (
        t.target_type = 'all'
        or (t.target_type = 'person' and t.target_id = current_person_id())
        or (t.target_type = 'rank'   and t.target_id = current_rank_id())
        or (t.target_type = 'store'  and t.target_id in (
              select a.store_id from assignments a
              where a.person_id = current_person_id() and a.store_id is not null
                and a.start_on <= current_date and a.end_on is null))
        or (t.target_type = 'area'   and t.target_id in (select my_area_ids()))
      )
  );
$$;

-- anon(未ログイン)・public から呼べないようにする（追加4）。authenticated だけ許可。
revoke execute on function current_rank_id(), my_area_ids(), notice_is_target(uuid) from public;
grant  execute on function current_rank_id(), my_area_ids(), notice_is_target(uuid) to authenticated;

-- -------------------------------------------------------------
-- RLS 有効化（最初から）
-- -------------------------------------------------------------
alter table app_settings   enable row level security;
alter table notices        enable row level security;
alter table notice_targets enable row level security;
alter table notice_acks    enable row level security;

-- app_settings: 読み取りはログイン者全員、作成/更新は MAS。削除ポリシーは作らない。
create policy app_settings_sel on app_settings for select to authenticated using (true);
create policy app_settings_ins on app_settings for insert to authenticated with check (is_mas());
create policy app_settings_upd on app_settings for update to authenticated using (is_mas()) with check (is_mas());

-- notices: 閲覧は「MAS（下書き含む全部）」or「公開中かつ自分が対象」。作成/更新は MAS。削除ポリシーなし。
create policy notices_sel on notices for select to authenticated
  using ( is_mas() or (status = 'published' and notice_is_target(id)) );
create policy notices_ins on notices for insert to authenticated with check (is_mas());
create policy notices_upd on notices for update to authenticated using (is_mas()) with check (is_mas());

-- notice_targets: 閲覧/作成/更新は MAS のみ（対象情報は本部管理）。削除ポリシーなし。
create policy notice_targets_sel on notice_targets for select to authenticated using (is_mas());
create policy notice_targets_ins on notice_targets for insert to authenticated with check (is_mas());
create policy notice_targets_upd on notice_targets for update to authenticated using (is_mas()) with check (is_mas());

-- notice_acks:
--   閲覧: MAS=全部 / 本人=自分 / 管理職= can_see_person で見てよい人の分
--   作成: 本人の分だけ、かつ「自分に見えている公開中のお知らせ」だけ
--   更新/削除ポリシーは作らない（取消不可・他人不可）
create policy notice_acks_sel on notice_acks for select to authenticated
  using ( is_mas() or person_id = current_person_id() or can_see_person(person_id) );
create policy notice_acks_ins on notice_acks for insert to authenticated
  with check (
    person_id = current_person_id()
    and exists (
      select 1 from notices n
      where n.id = notice_id and n.status = 'published' and notice_is_target(n.id)
    )
  );

-- -------------------------------------------------------------
-- Storage: 背景画像のバケット（非公開）＋権限
-- -------------------------------------------------------------
insert into storage.buckets (id, name, public)
values ('branding', 'branding', false)
on conflict (id) do nothing;

-- 閲覧（ダウンロード）はログイン者、アップロード/差し替えは MAS。削除ポリシーは作らない。
create policy branding_read   on storage.objects for select to authenticated using (bucket_id = 'branding');
create policy branding_insert on storage.objects for insert to authenticated with check (bucket_id = 'branding' and is_mas());
create policy branding_update on storage.objects for update to authenticated using (bucket_id = 'branding' and is_mas()) with check (bucket_id = 'branding' and is_mas());


-- ===== 20261123080714_notices_fixes.sql =====
-- =============================================================
-- DO'reS お知らせ STEP1 追加修正
--  1. 新しい判定関数を anon からも明示的に実行不可にする
--     （Supabaseは初期設定で anon に EXECUTE を付けるため、public の revoke だけでは残る）
--  2. notice_acks.acked_at は、本人が値を指定しても必ず now() にする（トリガー）
-- =============================================================

-- 1. anon から明示的に EXECUTE を剥奪
revoke execute on function current_rank_id()       from anon;
revoke execute on function my_area_ids()           from anon;
revoke execute on function notice_is_target(uuid)  from anon;

-- 2. 確認日時は常にサーバー時刻 now()（クライアント指定値は無視）
create or replace function force_acked_at_now()
returns trigger language plpgsql as $$
begin
  new.acked_at := now();
  return new;
end $$;

create trigger trg_notice_acks_force_acked_at
  before insert on notice_acks
  for each row execute function force_acked_at_now();


-- ===== 20261123091126_app_settings_anon_read.sql =====
-- ログイン画面（未ログイン=anon）でも会社名を表示できるように、
-- app_settings を anon にも読み取り許可する。
-- app_settings は「会社表示名」と「背景画像の場所」だけで機微情報は無い。
-- 書き込みは引き続き MAS のみ（変更なし）。
create policy app_settings_sel_anon on app_settings for select to anon using (true);


-- ===== 20261123093302_notices_status_fn.sql =====
-- =============================================================
-- お知らせの「対象者」を展開する関数（確認状況の集計に使う）
--   全員 / 個人 / ランク（現在ランク）/ 店舗（現在所属）/ エリア（配下エリアも含む）
--   security definer（横断的に読む）・anon不可。返すのは person_id の集合。
--   ※ 実際に誰の分を見せるかは、呼び出し側で people/notice_acks の RLS により絞られる。
-- =============================================================
create or replace function notice_target_person_ids(p_notice uuid)
returns setof uuid language sql stable security definer set search_path = public, pg_temp as $$
  -- 全員
  select p.id
  from people p
  where exists (
    select 1 from notice_targets t
    where t.notice_id = p_notice and t.active and t.target_type = 'all'
  )
  union
  -- 個人
  select t.target_id
  from notice_targets t
  where t.notice_id = p_notice and t.active and t.target_type = 'person' and t.target_id is not null
  union
  -- ランク（現在のランク＝rank_history の最新）
  select p.id
  from people p
  join lateral (
    select rh.rank_id from rank_history rh
    where rh.person_id = p.id
    order by rh.achieved_on desc, rh.created_at desc
    limit 1
  ) cr on true
  where exists (
    select 1 from notice_targets t
    where t.notice_id = p_notice and t.active and t.target_type = 'rank' and t.target_id = cr.rank_id
  )
  union
  -- 店舗（現在の所属）
  select a.person_id
  from assignments a
  where a.store_id is not null and a.start_on <= current_date and a.end_on is null
    and exists (
      select 1 from notice_targets t
      where t.notice_id = p_notice and t.active and t.target_type = 'store' and t.target_id = a.store_id
    )
  union
  -- エリア（対象エリア＋その配下エリア）に属する店舗の現在所属
  select a.person_id
  from assignments a
  join stores s on s.id = a.store_id
  where a.store_id is not null and a.start_on <= current_date and a.end_on is null
    and s.area_id in (
      with recursive desc_areas(id) as (
        select t.target_id
        from notice_targets t
        where t.notice_id = p_notice and t.active and t.target_type = 'area' and t.target_id is not null
        union
        select ar.id
        from areas ar
        join desc_areas d on ar.parent_area_id = d.id
      )
      select id from desc_areas
    );
$$;

revoke execute on function notice_target_person_ids(uuid) from public;
revoke execute on function notice_target_person_ids(uuid) from anon;
grant  execute on function notice_target_person_ids(uuid) to authenticated;


-- ===== 20261123095651_notices_status_fn_guard.sql =====
-- =============================================================
-- notice_target_person_ids を、MAS・管理職(エリア長/店長)以外が呼んだら
-- 何も返さないように作り直す（二重の安全策）。
--   呼び出し側(確認状況ページ)でも制限しているが、関数自体でも制限する。
-- =============================================================
create or replace function notice_target_person_ids(p_notice uuid)
returns setof uuid language sql stable security definer set search_path = public, pg_temp as $$
  select pid
  from (
    -- 全員
    select p.id as pid
    from people p
    where exists (
      select 1 from notice_targets t
      where t.notice_id = p_notice and t.active and t.target_type = 'all'
    )
    union
    -- 個人
    select t.target_id
    from notice_targets t
    where t.notice_id = p_notice and t.active and t.target_type = 'person' and t.target_id is not null
    union
    -- ランク（現在のランク）
    select p.id
    from people p
    join lateral (
      select rh.rank_id from rank_history rh
      where rh.person_id = p.id
      order by rh.achieved_on desc, rh.created_at desc
      limit 1
    ) cr on true
    where exists (
      select 1 from notice_targets t
      where t.notice_id = p_notice and t.active and t.target_type = 'rank' and t.target_id = cr.rank_id
    )
    union
    -- 店舗（現在の所属）
    select a.person_id
    from assignments a
    where a.store_id is not null and a.start_on <= current_date and a.end_on is null
      and exists (
        select 1 from notice_targets t
        where t.notice_id = p_notice and t.active and t.target_type = 'store' and t.target_id = a.store_id
      )
    union
    -- エリア（対象エリア＋配下エリア）に属する店舗の現在所属
    select a.person_id
    from assignments a
    join stores s on s.id = a.store_id
    where a.store_id is not null and a.start_on <= current_date and a.end_on is null
      and s.area_id in (
        with recursive desc_areas(id) as (
          select t.target_id
          from notice_targets t
          where t.notice_id = p_notice and t.active and t.target_type = 'area' and t.target_id is not null
          union
          select ar.id from areas ar join desc_areas d on ar.parent_area_id = d.id
        )
        select id from desc_areas
      )
  ) ids
  -- 呼び出した人が MAS・管理職(AREA/LEA)のときだけ返す。それ以外は0件。
  where exists (
    select 1 from role_grants g
    where g.person_id = current_person_id()
      and g.role in ('MAS', 'AREA', 'LEA')
      and g.start_on <= current_date and g.end_on is null
  );
$$;

revoke execute on function notice_target_person_ids(uuid) from public;
revoke execute on function notice_target_person_ids(uuid) from anon;
grant  execute on function notice_target_person_ids(uuid) to authenticated;


-- ===== 20261126120000_tenants_and_rls.sql =====
-- =============================================================
-- DO'reS STEP1(会社ごとに分ける) — テナント(会社)の表・tenant_id・権限(RLS)
-- 設計の正本: yellow-brain/07_decisions/2026-11-23-dores-multi-company-structure.md (approved)
--
-- 方針（代表承認済みの設計）:
--  - DO'reS の下は「会社(テナント)」ごとに完全に分ける。
--  - すべての業務表に tenant_id（必須）を足し、RLS に「自分のテナントだけ」を必ず加える。
--    → 画面にバグがあっても、他社データは絶対に返らない（DB側で止める）。
--  - 新しい判定関数 current_tenant_id()（ログイン中の人の会社）を追加。
--  - 既に適用済みのマイグレーションは書き換えず、この新しい1本で足す。
--  - 既存の架空データはすべて「yellow」テナントのものにする（安全な順で backfill → NOT NULL）。
--  - tenant_id は insert 時に current_tenant_id() を既定値にし、書き込みは自テナントだけに制限。
-- =============================================================

-- -------------------------------------------------------------
-- 1. テナント（会社）の表 tenants
-- -------------------------------------------------------------
create table tenants (
  id                    uuid primary key default gen_random_uuid(),
  slug                  text not null unique,                 -- URLに使う短い名前（例 yellow）
  display_name          text not null,                        -- 会社名の表示（例 yellow.inc）
  icon_path             text,                                 -- ホーム画面アイコン（Storage）
  favicon_path          text,                                 -- タブのマーク（Storage）
  background_image_path text,                                 -- 背景イラスト（Storage）
  status                text not null default 'active'
                          check (status in ('active','preparing','suspended')),
  created_at            timestamptz not null default now(),
  updated_at           timestamptz not null default now()
);
comment on table  tenants is 'テナント＝DO''reS を使う会社。DO''reS の直下はこの会社ごとに完全に分かれる';
comment on column tenants.slug   is 'URLに使う短い名前（例 yellow）。会社をまたいで一意';
comment on column tenants.status is '状態: active=稼働中 / preparing=準備中 / suspended=停止';

create trigger trg_tenants_updated before update on tenants for each row execute function set_updated_at();

-- -------------------------------------------------------------
-- 2. yellow テナント（既存データの入れ物）。app_settings の内容をここに移す。
--    固定ID 0000ffff-...-0001。app_settings 表自体は「移行済み・不使用」で残す（削除しない）。
-- -------------------------------------------------------------
insert into tenants (id, slug, display_name, background_image_path, status)
values (
  '0000ffff-0000-0000-0000-000000000001',
  'yellow',
  coalesce((select company_display_name  from app_settings where id = 1), 'yellow.inc'),
  (select background_image_path from app_settings where id = 1),
  'active'
)
on conflict (id) do nothing;

comment on table app_settings is '【移行済み・不使用】会社名・背景は tenants へ移行。削除せず残す。新しいコードは tenants を読む';

-- -------------------------------------------------------------
-- 3. 全業務表に tenant_id を足す（nullで追加 → yellowで埋める → NOT NULL）
--    対象: 共通マスター13表 ＋ お知らせ3表。app_settings は移行済みのため対象外。
--    ※ 既定値(current_tenant_id())は、関数を作ったあと(手順5)で設定する。
-- -------------------------------------------------------------
do $$
declare
  t    text;
  yid  constant text := '0000ffff-0000-0000-0000-000000000001';
  tbls constant text[] := array[
    'companies','brands','areas','departments','ranks','stores','store_external_ids',
    'people','employment_history','people_private','assignments','role_grants','rank_history',
    'notices','notice_targets','notice_acks'
  ];
begin
  foreach t in array tbls loop
    execute format('alter table %I add column tenant_id uuid references tenants(id) on delete restrict', t);
    execute format('update %I set tenant_id = %L where tenant_id is null', t, yid);
    execute format('alter table %I alter column tenant_id set not null', t);
    execute format('create index %I on %I(tenant_id)', 'idx_'||t||'_tenant', t);
  end loop;
end $$;

-- -------------------------------------------------------------
-- 4. 人が読むコードは「会社の中で一意」に変える（別の会社が同じコードを使える）
-- -------------------------------------------------------------
alter table stores drop constraint if exists stores_store_code_key;
alter table stores add  constraint stores_tenant_store_code_key unique (tenant_id, store_code);

alter table people drop constraint if exists people_employee_code_key;
alter table people add  constraint people_tenant_employee_code_key unique (tenant_id, employee_code);

-- -------------------------------------------------------------
-- 5. 判定関数 current_tenant_id()（ログイン中の人の会社）
--    security definer + search_path固定。anon/public からは呼べない。
-- -------------------------------------------------------------
create or replace function current_tenant_id()
returns uuid language sql stable security definer set search_path = public, pg_temp as $$
  select tenant_id from people where auth_user_id = auth.uid();
$$;

revoke execute on function current_tenant_id() from public;
revoke execute on function current_tenant_id() from anon;
grant  execute on function current_tenant_id() to authenticated;

-- 既定値: insert で tenant_id を省くと、自分の会社が入る（書き込みは手順7で自テナントに限定）
do $$
declare
  t    text;
  tbls constant text[] := array[
    'companies','brands','areas','departments','ranks','stores','store_external_ids',
    'people','employment_history','people_private','assignments','role_grants','rank_history',
    'notices','notice_targets','notice_acks'
  ];
begin
  foreach t in array tbls loop
    execute format('alter table %I alter column tenant_id set default current_tenant_id()', t);
  end loop;
end $$;

-- -------------------------------------------------------------
-- 6. tenants の RLS
--    ログイン者は「自分の会社の行」だけ見える。書き込みは DO'reS運営(STEP2)・マイグレーションで行う。
-- -------------------------------------------------------------
alter table tenants enable row level security;
create policy tenants_sel on tenants for select to authenticated using (id = current_tenant_id());

-- -------------------------------------------------------------
-- 7. 既存ポリシーを「自分のテナントだけ」を足して作り直す
--    （適用済みマイグレーションは触らず、ここで drop → create する）
--    読み取り: 先頭に tenant_id = current_tenant_id() を AND
--    書き込み: using/with check の両方に tenant_id = current_tenant_id() を AND（他社行は作れない・触れない）
-- -------------------------------------------------------------

-- マスター参照表（法人・業態・エリア・部署・ランク）
drop policy if exists companies_sel   on companies;
drop policy if exists companies_write on companies;
create policy companies_sel   on companies for select to authenticated using (tenant_id = current_tenant_id());
create policy companies_write on companies for all    to authenticated using (tenant_id = current_tenant_id() and is_mas()) with check (tenant_id = current_tenant_id() and is_mas());

drop policy if exists brands_sel   on brands;
drop policy if exists brands_write on brands;
create policy brands_sel   on brands for select to authenticated using (tenant_id = current_tenant_id());
create policy brands_write on brands for all    to authenticated using (tenant_id = current_tenant_id() and is_mas()) with check (tenant_id = current_tenant_id() and is_mas());

drop policy if exists areas_sel   on areas;
drop policy if exists areas_write on areas;
create policy areas_sel   on areas for select to authenticated using (tenant_id = current_tenant_id());
create policy areas_write on areas for all    to authenticated using (tenant_id = current_tenant_id() and is_mas()) with check (tenant_id = current_tenant_id() and is_mas());

drop policy if exists departments_sel   on departments;
drop policy if exists departments_write on departments;
create policy departments_sel   on departments for select to authenticated using (tenant_id = current_tenant_id());
create policy departments_write on departments for all    to authenticated using (tenant_id = current_tenant_id() and is_mas()) with check (tenant_id = current_tenant_id() and is_mas());

drop policy if exists ranks_sel   on ranks;
drop policy if exists ranks_write on ranks;
create policy ranks_sel   on ranks for select to authenticated using (tenant_id = current_tenant_id());
create policy ranks_write on ranks for all    to authenticated using (tenant_id = current_tenant_id() and is_mas()) with check (tenant_id = current_tenant_id() and is_mas());

-- 店舗
drop policy if exists stores_sel   on stores;
drop policy if exists stores_write on stores;
create policy stores_sel   on stores for select to authenticated using (tenant_id = current_tenant_id() and can_see_store(id));
create policy stores_write on stores for all    to authenticated using (tenant_id = current_tenant_id() and is_mas()) with check (tenant_id = current_tenant_id() and is_mas());

-- 店舗の外部連携ID
drop policy if exists store_ext_sel   on store_external_ids;
drop policy if exists store_ext_write on store_external_ids;
create policy store_ext_sel   on store_external_ids for select to authenticated using (tenant_id = current_tenant_id() and can_see_store(store_id));
create policy store_ext_write on store_external_ids for all    to authenticated using (tenant_id = current_tenant_id() and is_mas()) with check (tenant_id = current_tenant_id() and is_mas());

-- 人
drop policy if exists people_sel   on people;
drop policy if exists people_write on people;
create policy people_sel   on people for select to authenticated using (tenant_id = current_tenant_id() and can_see_person(id));
create policy people_write on people for all    to authenticated using (tenant_id = current_tenant_id() and is_mas()) with check (tenant_id = current_tenant_id() and is_mas());

-- 雇用区分の履歴
drop policy if exists emp_hist_sel   on employment_history;
drop policy if exists emp_hist_write on employment_history;
create policy emp_hist_sel   on employment_history for select to authenticated using (tenant_id = current_tenant_id() and can_see_person(person_id));
create policy emp_hist_write on employment_history for all    to authenticated using (tenant_id = current_tenant_id() and is_mas()) with check (tenant_id = current_tenant_id() and is_mas());

-- 個人情報: 本人と MAS だけ（＋自テナント）
drop policy if exists people_private_sel   on people_private;
drop policy if exists people_private_write on people_private;
create policy people_private_sel   on people_private for select to authenticated using (tenant_id = current_tenant_id() and (is_mas() or person_id = current_person_id()));
create policy people_private_write on people_private for all    to authenticated using (tenant_id = current_tenant_id() and is_mas()) with check (tenant_id = current_tenant_id() and is_mas());

-- 所属履歴
drop policy if exists assignments_sel   on assignments;
drop policy if exists assignments_write on assignments;
create policy assignments_sel   on assignments for select to authenticated using (tenant_id = current_tenant_id() and can_see_person(person_id));
create policy assignments_write on assignments for all    to authenticated using (tenant_id = current_tenant_id() and is_mas()) with check (tenant_id = current_tenant_id() and is_mas());

-- 権限: 本人と MAS だけ（＋自テナント）
drop policy if exists role_grants_sel   on role_grants;
drop policy if exists role_grants_write on role_grants;
create policy role_grants_sel   on role_grants for select to authenticated using (tenant_id = current_tenant_id() and (is_mas() or person_id = current_person_id()));
create policy role_grants_write on role_grants for all    to authenticated using (tenant_id = current_tenant_id() and is_mas()) with check (tenant_id = current_tenant_id() and is_mas());

-- ランク履歴
drop policy if exists rank_hist_sel   on rank_history;
drop policy if exists rank_hist_write on rank_history;
create policy rank_hist_sel   on rank_history for select to authenticated using (tenant_id = current_tenant_id() and can_see_person(person_id));
create policy rank_hist_write on rank_history for all    to authenticated using (tenant_id = current_tenant_id() and is_mas()) with check (tenant_id = current_tenant_id() and is_mas());

-- お知らせ本体
drop policy if exists notices_sel on notices;
drop policy if exists notices_ins on notices;
drop policy if exists notices_upd on notices;
create policy notices_sel on notices for select to authenticated
  using ( tenant_id = current_tenant_id() and ( is_mas() or (status = 'published' and notice_is_target(id)) ) );
create policy notices_ins on notices for insert to authenticated
  with check ( tenant_id = current_tenant_id() and is_mas() );
create policy notices_upd on notices for update to authenticated
  using ( tenant_id = current_tenant_id() and is_mas() ) with check ( tenant_id = current_tenant_id() and is_mas() );

-- お知らせの対象
drop policy if exists notice_targets_sel on notice_targets;
drop policy if exists notice_targets_ins on notice_targets;
drop policy if exists notice_targets_upd on notice_targets;
create policy notice_targets_sel on notice_targets for select to authenticated using ( tenant_id = current_tenant_id() and is_mas() );
create policy notice_targets_ins on notice_targets for insert to authenticated with check ( tenant_id = current_tenant_id() and is_mas() );
create policy notice_targets_upd on notice_targets for update to authenticated using ( tenant_id = current_tenant_id() and is_mas() ) with check ( tenant_id = current_tenant_id() and is_mas() );

-- お知らせ確認
drop policy if exists notice_acks_sel on notice_acks;
drop policy if exists notice_acks_ins on notice_acks;
create policy notice_acks_sel on notice_acks for select to authenticated
  using ( tenant_id = current_tenant_id() and ( is_mas() or person_id = current_person_id() or can_see_person(person_id) ) );
create policy notice_acks_ins on notice_acks for insert to authenticated
  with check (
    tenant_id = current_tenant_id()
    and person_id = current_person_id()
    and exists (
      select 1 from notices n
      where n.id = notice_id and n.tenant_id = current_tenant_id()
        and n.status = 'published' and notice_is_target(n.id)
    )
  );

-- -------------------------------------------------------------
-- 8. 対象者展開の関数も「自分の会社だけ」にする（他社の人を数えない）
--    ・返す人は current_tenant_id() の people だけ
--    ・お知らせが自分の会社のものでなければ0件
--    ・MAS・管理職(AREA/LEA)以外が呼んだら0件（既存の安全策は維持）
-- -------------------------------------------------------------
create or replace function notice_target_person_ids(p_notice uuid)
returns setof uuid language sql stable security definer set search_path = public, pg_temp as $$
  select pp.id
  from (
    -- 全員
    select p.id as pid
    from people p
    where exists (
      select 1 from notice_targets t
      where t.notice_id = p_notice and t.active and t.target_type = 'all'
    )
    union
    -- 個人
    select t.target_id
    from notice_targets t
    where t.notice_id = p_notice and t.active and t.target_type = 'person' and t.target_id is not null
    union
    -- ランク（現在のランク）
    select p.id
    from people p
    join lateral (
      select rh.rank_id from rank_history rh
      where rh.person_id = p.id
      order by rh.achieved_on desc, rh.created_at desc
      limit 1
    ) cr on true
    where exists (
      select 1 from notice_targets t
      where t.notice_id = p_notice and t.active and t.target_type = 'rank' and t.target_id = cr.rank_id
    )
    union
    -- 店舗（現在の所属）
    select a.person_id
    from assignments a
    where a.store_id is not null and a.start_on <= current_date and a.end_on is null
      and exists (
        select 1 from notice_targets t
        where t.notice_id = p_notice and t.active and t.target_type = 'store' and t.target_id = a.store_id
      )
    union
    -- エリア（対象エリア＋配下エリア）に属する店舗の現在所属
    select a.person_id
    from assignments a
    join stores s on s.id = a.store_id
    where a.store_id is not null and a.start_on <= current_date and a.end_on is null
      and s.area_id in (
        with recursive desc_areas(id) as (
          select t.target_id
          from notice_targets t
          where t.notice_id = p_notice and t.active and t.target_type = 'area' and t.target_id is not null
          union
          select ar.id from areas ar join desc_areas d on ar.parent_area_id = d.id
        )
        select id from desc_areas
      )
  ) ids
  -- 返す人は自分の会社の people だけに限定（他社の人は数えない）
  join people pp on pp.id = ids.pid and pp.tenant_id = current_tenant_id()
  -- お知らせが自分の会社のもので、呼んだ人が MAS・管理職(AREA/LEA)のときだけ返す
  where exists (select 1 from notices n where n.id = p_notice and n.tenant_id = current_tenant_id())
    and exists (
      select 1 from role_grants g
      where g.person_id = current_person_id()
        and g.role in ('MAS', 'AREA', 'LEA')
        and g.start_on <= current_date and g.end_on is null
    );
$$;

revoke execute on function notice_target_person_ids(uuid) from public;
revoke execute on function notice_target_person_ids(uuid) from anon;
grant  execute on function notice_target_person_ids(uuid) to authenticated;


-- ===== 20261126130000_platform_access.sql =====
-- =============================================================
-- DO'reS STEP2(運営の入口) — 所属以外の会社に入るための「1つの仕組み」
-- 設計: yellow-brain/07_decisions/2026-11-23-dores-multi-company-structure.md (approved)
--       ＋ 追加指示(追加1〜5)。STEP0回答: 運営は「見る＋設定変更」のみ／1ログイン=1会社の1人／
--          個人情報は会社MASの期限付き許可の間だけ。
--
-- 方針:
--  - 「所属以外の企業に入る許可」を1つの表 company_access_grants で表す。
--    種類 access_kind で 運営サポート(ops_support) と コンサル担当(consultant) を区別。
--  - 今回“動かす”のは ops_support だけ。consultant は表・種類・テストの準備のみ（access_kinds.enabled=false で未有効）。
--  - 入った会社だけが見える: current_acting_tenant_id()。有効な許可が無ければ必ず自分の会社に戻る（DBで保証）。
--  - 入った記録 company_access_sessions / 操作記録 company_access_actions。
--  - 個人情報(people_private)は、入っただけでは見えない。会社MASの期限付き許可(private_access_grants)の間だけ。
--  - 運営は業務データを書き換えない（書き込みは今までどおり自分の会社のMASだけ）。会社の設定(tenants行)だけ運営が変更可。
--  - 既存の適用済みマイグレーションは変更しない。SELECTポリシーは作り直す（他社混在を防ぐため write は for all をやめ ins/upd/del に分割）。
-- =============================================================

-- -------------------------------------------------------------
-- 1. 入る許可の種類 access_kinds（運営サポート／コンサル担当）。enabled で有効/準備中を切替。
-- -------------------------------------------------------------
create table access_kinds (
  kind       text primary key,
  label      text not null,
  enabled    boolean not null default false,   -- true=いま動く / false=準備だけ
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
comment on table access_kinds is '所属以外の会社に入る許可の種類。enabled=true の種類だけが実際に入れる（運営サポートのみ有効）';
create trigger trg_access_kinds_updated before update on access_kinds for each row execute function set_updated_at();

insert into access_kinds (kind, label, enabled, sort_order) values
  ('ops_support','運営サポート', true , 1),
  ('consultant' ,'コンサル担当', false, 2)
on conflict (kind) do nothing;

-- -------------------------------------------------------------
-- 2. DO'reS運営スタッフ platform_admins（許可を作る・会社設定を変える権限を持つ人）
-- -------------------------------------------------------------
create table platform_admins (
  person_id  uuid primary key references people(id) on delete restrict,
  note       text,
  created_at timestamptz not null default now()
);
comment on table platform_admins is 'DO''reS運営スタッフ（最初は代表のみ）。会社に入る許可の発行・会社設定の変更ができる';

-- -------------------------------------------------------------
-- 3. 所属以外の会社に入る許可 company_access_grants（運営サポート/コンサル共通の1つの仕組み）
-- -------------------------------------------------------------
create table company_access_grants (
  id               uuid primary key default gen_random_uuid(),
  person_id        uuid not null references people(id) on delete restrict,
  target_tenant_id uuid not null references tenants(id) on delete restrict,
  access_kind      text not null references access_kinds(kind) on delete restrict,
  reason           text,
  granted_by       uuid references people(id) on delete set null,
  status           text not null default 'active' check (status in ('active','revoked')),
  start_on         date not null default current_date,
  end_on           date,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);
comment on table company_access_grants is '所属以外の会社に入る許可。種類(access_kind)で運営サポート/コンサルを区別。有効な種類のものだけ実際に入れる';
create index idx_cag_person on company_access_grants(person_id);
create index idx_cag_target on company_access_grants(target_tenant_id);
create trigger trg_cag_updated before update on company_access_grants for each row execute function set_updated_at();

-- 「所属以外のみ」: 自分の所属会社には許可を作れない
create or replace function check_access_grant_not_home()
returns trigger language plpgsql as $$
begin
  if exists (select 1 from people p where p.id = new.person_id and p.tenant_id = new.target_tenant_id) then
    raise exception '所属している会社には入る許可を作れません（所属以外のみ）';
  end if;
  return new;
end $$;
create trigger trg_cag_not_home before insert or update on company_access_grants
  for each row execute function check_access_grant_not_home();

-- -------------------------------------------------------------
-- 4. 個人情報の期限付き許可 private_access_grants（会社MASが発行）
-- -------------------------------------------------------------
create table private_access_grants (
  id               uuid primary key default gen_random_uuid(),
  person_id        uuid not null references people(id) on delete restrict,   -- 見られるようになる運営スタッフ
  target_tenant_id uuid not null references tenants(id) on delete restrict,  -- どの会社の個人情報か
  granted_by       uuid references people(id) on delete set null,            -- 許可した会社MAS
  status           text not null default 'active' check (status in ('active','revoked')),
  start_on         date not null default current_date,
  end_on           date,                                                     -- 空=無期限（通常は期限を入れる）
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);
comment on table private_access_grants is '個人情報(people_private)を運営スタッフに見せる許可。会社MASが期限付きで発行。期限切れで自動的に見えなくなる';
create index idx_pag_person on private_access_grants(person_id);
create index idx_pag_target on private_access_grants(target_tenant_id);
create trigger trg_pag_updated before update on private_access_grants for each row execute function set_updated_at();

-- -------------------------------------------------------------
-- 5. 入った記録 / 操作記録
-- -------------------------------------------------------------
create table company_access_sessions (
  id               uuid primary key default gen_random_uuid(),
  person_id        uuid not null references people(id) on delete restrict,
  target_tenant_id uuid not null references tenants(id) on delete restrict,
  reason           text,
  entered_at       timestamptz not null default now(),
  exited_at        timestamptz,
  created_at       timestamptz not null default now()
);
comment on table company_access_sessions is 'DO''reS運営が会社に入った記録（入った時刻・出た時刻・理由）';
create index idx_cas_person on company_access_sessions(person_id);
create index idx_cas_target on company_access_sessions(target_tenant_id);

create table company_access_actions (
  id               uuid primary key default gen_random_uuid(),
  person_id        uuid not null references people(id) on delete restrict,
  target_tenant_id uuid not null references tenants(id) on delete restrict,
  action           text not null,
  detail           text,
  at               timestamptz not null default now()
);
comment on table company_access_actions is 'DO''reS運営が会社の中で行った操作の記録';
create index idx_caa_person on company_access_actions(person_id);
create index idx_caa_target on company_access_actions(target_tenant_id);

-- -------------------------------------------------------------
-- 6. 判定関数（security definer・search_path固定・anon不可）
-- -------------------------------------------------------------

create or replace function is_platform_admin()
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from platform_admins pa where pa.person_id = current_person_id());
$$;

-- 有効(enabled)な種類の、今有効な許可があるか（＝その会社に入れるか）
create or replace function can_enter_tenant(p_target uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select exists (
    select 1
    from company_access_grants g
    join access_kinds k on k.kind = g.access_kind and k.enabled
    where g.person_id = current_person_id()
      and g.target_tenant_id = p_target
      and g.status = 'active'
      and g.start_on <= current_date and (g.end_on is null or g.end_on >= current_date)
  );
$$;

-- その会社の個人情報を見る許可が今あるか
create or replace function has_private_access(p_target uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select exists (
    select 1
    from private_access_grants pg
    where pg.person_id = current_person_id()
      and pg.target_tenant_id = p_target
      and pg.status = 'active'
      and pg.start_on <= current_date and (pg.end_on is null or pg.end_on >= current_date)
  );
$$;

-- 今「どの会社として」動いているか。
--   request.acting_tenant（アプリが「入る」で設定）が指す会社に、有効な許可があればその会社。
--   無ければ必ず自分の所属会社に戻る（DBで保証：画面が何を言っても、許可が無ければ他社にはならない）。
create or replace function current_acting_tenant_id()
returns uuid language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(
    (
      select t.id
      from tenants t
      where t.id = nullif(current_setting('request.acting_tenant', true), '')::uuid
        and can_enter_tenant(t.id)
      limit 1
    ),
    current_tenant_id()
  );
$$;

-- いま所属以外の会社に入っているか
create or replace function is_acting_cross_tenant()
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select current_acting_tenant_id() is distinct from current_tenant_id();
$$;

revoke execute on function is_platform_admin(), can_enter_tenant(uuid), has_private_access(uuid), current_acting_tenant_id(), is_acting_cross_tenant() from public;
revoke execute on function is_platform_admin(), can_enter_tenant(uuid), has_private_access(uuid), current_acting_tenant_id(), is_acting_cross_tenant() from anon;
grant  execute on function is_platform_admin(), can_enter_tenant(uuid), has_private_access(uuid), current_acting_tenant_id(), is_acting_cross_tenant() to authenticated;

-- -------------------------------------------------------------
-- 7. 新しい表の RLS
-- -------------------------------------------------------------
alter table access_kinds           enable row level security;
alter table platform_admins        enable row level security;
alter table company_access_grants  enable row level security;
alter table private_access_grants  enable row level security;
alter table company_access_sessions enable row level security;
alter table company_access_actions  enable row level security;

-- access_kinds: カタログ。ログイン者は読める。変更は運営のみ。
create policy access_kinds_sel on access_kinds for select to authenticated using (true);
create policy access_kinds_upd on access_kinds for update to authenticated using (is_platform_admin()) with check (is_platform_admin());

-- platform_admins: 運営スタッフ名簿。運営 or 本人が見える。追加・変更は運営のみ。
create policy platform_admins_sel on platform_admins for select to authenticated using (is_platform_admin() or person_id = current_person_id());
create policy platform_admins_ins on platform_admins for insert to authenticated with check (is_platform_admin());
create policy platform_admins_del on platform_admins for delete to authenticated using (is_platform_admin());

-- company_access_grants: 本人 or 運営が見える。発行・変更は運営のみ。
create policy cag_sel on company_access_grants for select to authenticated using (person_id = current_person_id() or is_platform_admin());
create policy cag_ins on company_access_grants for insert to authenticated with check (is_platform_admin());
create policy cag_upd on company_access_grants for update to authenticated using (is_platform_admin()) with check (is_platform_admin());

-- private_access_grants: 本人(運営) or 運営 or 発行した会社のMAS が見える。発行は対象会社のMAS。取消は運営 or 対象会社MAS。
create policy pag_sel on private_access_grants for select to authenticated
  using (person_id = current_person_id() or is_platform_admin() or (is_mas() and current_tenant_id() = target_tenant_id));
create policy pag_ins on private_access_grants for insert to authenticated
  with check (is_mas() and current_tenant_id() = target_tenant_id);
create policy pag_upd on private_access_grants for update to authenticated
  using (is_platform_admin() or (is_mas() and current_tenant_id() = target_tenant_id))
  with check (is_platform_admin() or (is_mas() and current_tenant_id() = target_tenant_id));

-- 入った記録: 本人 or 運営が見える。作成は「入れる会社」に対して本人のみ。出た時刻の更新は本人。
create policy cas_sel on company_access_sessions for select to authenticated using (person_id = current_person_id() or is_platform_admin());
create policy cas_ins on company_access_sessions for insert to authenticated with check (person_id = current_person_id() and can_enter_tenant(target_tenant_id));
create policy cas_upd on company_access_sessions for update to authenticated using (person_id = current_person_id()) with check (person_id = current_person_id());

-- 操作記録: 本人 or 運営が見える。作成は本人のみ。
create policy caa_sel on company_access_actions for select to authenticated using (person_id = current_person_id() or is_platform_admin());
create policy caa_ins on company_access_actions for insert to authenticated with check (person_id = current_person_id());

-- -------------------------------------------------------------
-- 8. 業務表の SELECT ポリシーを「今いる会社(acting)」基準に作り直す
--    ・自分の会社にいるとき: 今までどおり（can_see_* で絞る）
--    ・所属以外に入っているとき(is_acting_cross_tenant): その会社の中は一通り見える（運営サポートの閲覧）
--    ・個人情報だけは例外: 入っていても「期限付き許可」が無ければ見えない
-- -------------------------------------------------------------
drop policy if exists companies_sel   on companies;
create policy companies_sel   on companies   for select to authenticated using (tenant_id = current_acting_tenant_id());
drop policy if exists brands_sel      on brands;
create policy brands_sel      on brands      for select to authenticated using (tenant_id = current_acting_tenant_id());
drop policy if exists areas_sel       on areas;
create policy areas_sel       on areas       for select to authenticated using (tenant_id = current_acting_tenant_id());
drop policy if exists departments_sel on departments;
create policy departments_sel on departments for select to authenticated using (tenant_id = current_acting_tenant_id());
drop policy if exists ranks_sel       on ranks;
create policy ranks_sel       on ranks       for select to authenticated using (tenant_id = current_acting_tenant_id());

drop policy if exists stores_sel on stores;
create policy stores_sel on stores for select to authenticated
  using (tenant_id = current_acting_tenant_id() and (is_acting_cross_tenant() or can_see_store(id)));

drop policy if exists store_ext_sel on store_external_ids;
create policy store_ext_sel on store_external_ids for select to authenticated
  using (tenant_id = current_acting_tenant_id() and (is_acting_cross_tenant() or can_see_store(store_id)));

drop policy if exists people_sel on people;
create policy people_sel on people for select to authenticated
  using (tenant_id = current_acting_tenant_id() and (is_acting_cross_tenant() or can_see_person(id)));

drop policy if exists emp_hist_sel on employment_history;
create policy emp_hist_sel on employment_history for select to authenticated
  using (tenant_id = current_acting_tenant_id() and (is_acting_cross_tenant() or can_see_person(person_id)));

-- 個人情報: 自分の会社では本人/MAS。所属以外に入っているときは「期限付き許可」がある間だけ。
drop policy if exists people_private_sel on people_private;
create policy people_private_sel on people_private for select to authenticated
  using (
    tenant_id = current_acting_tenant_id()
    and (
      (not is_acting_cross_tenant() and (is_mas() or person_id = current_person_id()))
      or
      (is_acting_cross_tenant() and has_private_access(current_acting_tenant_id()))
    )
  );

drop policy if exists assignments_sel on assignments;
create policy assignments_sel on assignments for select to authenticated
  using (tenant_id = current_acting_tenant_id() and (is_acting_cross_tenant() or can_see_person(person_id)));

drop policy if exists role_grants_sel on role_grants;
create policy role_grants_sel on role_grants for select to authenticated
  using (tenant_id = current_acting_tenant_id() and (is_acting_cross_tenant() or is_mas() or person_id = current_person_id()));

drop policy if exists rank_hist_sel on rank_history;
create policy rank_hist_sel on rank_history for select to authenticated
  using (tenant_id = current_acting_tenant_id() and (is_acting_cross_tenant() or can_see_person(person_id)));

drop policy if exists notices_sel on notices;
create policy notices_sel on notices for select to authenticated
  using (tenant_id = current_acting_tenant_id() and (is_acting_cross_tenant() or is_mas() or (status = 'published' and notice_is_target(id))));

drop policy if exists notice_targets_sel on notice_targets;
create policy notice_targets_sel on notice_targets for select to authenticated
  using (tenant_id = current_acting_tenant_id() and (is_acting_cross_tenant() or is_mas()));

drop policy if exists notice_acks_sel on notice_acks;
create policy notice_acks_sel on notice_acks for select to authenticated
  using (tenant_id = current_acting_tenant_id() and (is_acting_cross_tenant() or is_mas() or person_id = current_person_id() or can_see_person(person_id)));

-- -------------------------------------------------------------
-- 9. 業務表の write（STEP1は for all）を ins/upd/del に分割する
--    （for all の USING は SELECT にも効き、運営が他社に入ったとき自分の会社の行がSELECTに混ざるため）
--    書き込みは今までどおり「自分の会社の MAS だけ」。運営は他社の業務データを書き換えられない。
-- -------------------------------------------------------------
do $$
declare rec record;
begin
  for rec in
    select * from (values
      ('companies','companies_write'),
      ('brands','brands_write'),
      ('areas','areas_write'),
      ('departments','departments_write'),
      ('ranks','ranks_write'),
      ('stores','stores_write'),
      ('store_external_ids','store_ext_write'),
      ('people','people_write'),
      ('employment_history','emp_hist_write'),
      ('people_private','people_private_write'),
      ('assignments','assignments_write'),
      ('role_grants','role_grants_write'),
      ('rank_history','rank_hist_write')
    ) as v(tbl, oldname)
  loop
    execute format('drop policy if exists %I on %I', rec.oldname, rec.tbl);
    execute format('create policy %I on %I for insert to authenticated with check (tenant_id = current_tenant_id() and is_mas())', rec.tbl||'_ins', rec.tbl);
    execute format('create policy %I on %I for update to authenticated using (tenant_id = current_tenant_id() and is_mas()) with check (tenant_id = current_tenant_id() and is_mas())', rec.tbl||'_upd', rec.tbl);
    execute format('create policy %I on %I for delete to authenticated using (tenant_id = current_tenant_id() and is_mas())', rec.tbl||'_del', rec.tbl);
  end loop;
end $$;

-- -------------------------------------------------------------
-- 10. tenants: 運営は会社一覧を見られる＋入っている会社の設定を変更できる
-- -------------------------------------------------------------
drop policy if exists tenants_sel on tenants;
create policy tenants_sel on tenants for select to authenticated
  using (id = current_tenant_id() or id = current_acting_tenant_id() or is_platform_admin());
-- 会社設定(会社名・アイコン・背景)の変更は、運営が「入っている会社」に対してのみ
create policy tenants_upd on tenants for update to authenticated
  using (id = current_acting_tenant_id() and is_platform_admin())
  with check (id = current_acting_tenant_id() and is_platform_admin());


-- ===== 20261126140000_platform_session_and_no_delete.sql =====
-- =============================================================
-- DO'reS STEP2 追加修正（代表レビュー2点）
--   1. 所属以外の会社として動けるのは「入った記録(company_access_sessions)が開いていて、
--      出ていない・入ってから8時間以内」のときだけにする。
--      （許可があるだけ・画面が指定しただけでは動かない。記録を開かず入ろうとしたら自社に戻る）
--   2. 業務の表（共通マスター13表など）の削除ポリシー(_del)を作らない。
--      承認済みの設計どおり「削除しない（状態で表す）」。MASでも削除できない。
--
--   ※ 適用済みマイグレーションは変更せず、この新しい1本で直す。
-- =============================================================

-- -------------------------------------------------------------
-- 1. current_acting_tenant_id(): 「開いている・新しい入室記録」が必要
--    条件: 本人の company_access_sessions で、request.acting_tenant と一致し、
--          exited_at が空（出ていない）、entered_at が8時間以内、かつ今も入れる許可(can_enter_tenant)。
--    どれか欠ければ必ず自分の所属会社に戻る（DBで保証）。
-- -------------------------------------------------------------
create or replace function current_acting_tenant_id()
returns uuid language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(
    (
      select s.target_tenant_id
      from company_access_sessions s
      where s.person_id = current_person_id()
        and s.target_tenant_id = nullif(current_setting('request.acting_tenant', true), '')::uuid
        and s.exited_at is null
        and s.entered_at >= now() - interval '8 hours'
        and can_enter_tenant(s.target_tenant_id)
      order by s.entered_at desc
      limit 1
    ),
    current_tenant_id()
  );
$$;
comment on function current_acting_tenant_id() is
  '今どの会社として動いているか。開いている入室記録(8時間以内)＋有効な許可があるときだけその会社。無ければ自分の所属会社。';

-- -------------------------------------------------------------
-- 2. 業務13表の削除ポリシー(_del)を削除 → 誰も（MASでも）削除できない（削除しない設計）
-- -------------------------------------------------------------
do $$
declare
  t    text;
  tbls constant text[] := array[
    'companies','brands','areas','departments','ranks','stores','store_external_ids',
    'people','employment_history','people_private','assignments','role_grants','rank_history'
  ];
begin
  foreach t in array tbls loop
    execute format('drop policy if exists %I on %I', t||'_del', t);
  end loop;
end $$;


-- ===== 20261126150000_features.sql =====
-- =============================================================
-- DO'reS STEP3 — 機能の表示（使える/準備中/出さない）＋ 開発と反映
-- 設計: 追加3（開発と反映：段階・バージョン・会社ごとの反映）＋ 追加6（THINKING/DOING/FUTUREの層・仮）。
--
-- 方針:
--  - 機能カタログ features（key・名前・段階・層・今のバージョン・ひとこと）。
--  - 会社ごとの機能の状態 tenant_features（使える/準備中/出さない＋この会社が使えるバージョン）。
--  - 「準備中/出さない」は画面で隠すだけでなく DB側でも遮断（お知らせを例に notices の閲覧に条件追加）。
--  - 反映は tenant_features を更新することで会社ごとに順番に届ける。記録は feature_reflections。
--  - 追加6: 層 feature_layers(THINKING/DOING/FUTURE) は「仮」で、あとで自由に変えられる（表にする）。
--  - 変更(反映・状態切替)は DO'reS運営(platform_admin)だけ。
--  - 適用済みマイグレーションは変更せず、この新しい1本で足す。yellowの機能設定は本番互換のためここで入れる。
-- =============================================================

-- -------------------------------------------------------------
-- 1. 層 feature_layers（追加6・THINKING/DOING/FUTURE。仮＝あとで変えられる表）
-- -------------------------------------------------------------
create table feature_layers (
  layer      text primary key,
  label      text not null,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
comment on table feature_layers is '機能のロードマップの層（仮）。THINKING/DOING/FUTURE。あとで自由に増減・改名できる';
create trigger trg_feature_layers_updated before update on feature_layers for each row execute function set_updated_at();

insert into feature_layers (layer, label, sort_order) values
  ('THINKING','構想中（THINKING）',1),
  ('DOING','開発・運用中（DOING）',2),
  ('FUTURE','将来（FUTURE）',3)
on conflict (layer) do nothing;

-- -------------------------------------------------------------
-- 2. 機能カタログ features
--    段階 stage: planning=計画中 / developing=開発中 / testing=テスト中 / done=完成
-- -------------------------------------------------------------
create table features (
  key             text primary key,
  name            text not null,
  description     text,
  stage           text not null default 'planning' check (stage in ('planning','developing','testing','done')),
  layer           text references feature_layers(layer) on delete set null,
  current_version text not null default 'v1.0',
  sort_order      integer not null default 0,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
comment on table features is '機能カタログ。段階(計画中〜完成)・層(THINKING/DOING/FUTURE)・今のバージョン・ひとこと';
comment on column features.stage is '段階: planning=計画中 / developing=開発中 / testing=テスト中 / done=完成';
create trigger trg_features_updated before update on features for each row execute function set_updated_at();

-- 本物の機能（お知らせ）。yellowで稼働中。完成・DOING・v1.1。
insert into features (key, name, description, stage, layer, current_version, sort_order) values
  ('notices','お知らせ','全社・店舗・個人へのお知らせと確認','done','DOING','v1.1',1)
on conflict (key) do nothing;

-- -------------------------------------------------------------
-- 3. 会社ごとの機能の状態 tenant_features
--    state: available=使える / preparing=準備中 / hidden=出さない
--    enabled_version: この会社が今使えるバージョン（反映で更新）
-- -------------------------------------------------------------
create table tenant_features (
  tenant_id       uuid not null references tenants(id) on delete restrict,
  feature_key     text not null references features(key) on delete restrict,
  state           text not null default 'preparing' check (state in ('available','preparing','hidden')),
  enabled_version text,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  primary key (tenant_id, feature_key)
);
comment on table tenant_features is '会社ごとの機能の状態（使える/準備中/出さない）＋その会社が使えるバージョン';
comment on column tenant_features.state is 'available=使える / preparing=準備中 / hidden=出さない';
create trigger trg_tenant_features_updated before update on tenant_features for each row execute function set_updated_at();

-- yellow はお知らせを「使える」・最新 v1.1（本番互換。これが無いと現行アプリのお知らせが止まるため migration で入れる）
insert into tenant_features (tenant_id, feature_key, state, enabled_version) values
  ('0000ffff-0000-0000-0000-000000000001','notices','available','v1.1')
on conflict (tenant_id, feature_key) do nothing;

-- -------------------------------------------------------------
-- 4. 反映の記録 feature_reflections（会社ごとにどのバージョンを届けたか。元に戻せるよう履歴を残す）
-- -------------------------------------------------------------
create table feature_reflections (
  id           uuid primary key default gen_random_uuid(),
  tenant_id    uuid not null references tenants(id) on delete restrict,
  feature_key  text not null references features(key) on delete restrict,
  from_version text,
  to_version   text,
  reflected_by uuid references people(id) on delete set null,
  note         text,
  at           timestamptz not null default now()
);
comment on table feature_reflections is '機能の反映の記録（会社・機能・前後のバージョン・実施者）。履歴として残し、元に戻すときも1行足す';
create index idx_freflect_tenant on feature_reflections(tenant_id);

-- -------------------------------------------------------------
-- 5. 判定関数（security definer・anon不可）
-- -------------------------------------------------------------
-- その会社でその機能が「使える」か
create or replace function feature_available(p_tenant uuid, p_key text)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select exists (
    select 1 from tenant_features tf
    where tf.tenant_id = p_tenant and tf.feature_key = p_key and tf.state = 'available'
  );
$$;

-- その会社でその機能が使える「今のバージョン」
create or replace function feature_enabled_version(p_tenant uuid, p_key text)
returns text language sql stable security definer set search_path = public, pg_temp as $$
  select enabled_version from tenant_features
  where tenant_id = p_tenant and feature_key = p_key;
$$;

revoke execute on function feature_available(uuid,text), feature_enabled_version(uuid,text) from public;
revoke execute on function feature_available(uuid,text), feature_enabled_version(uuid,text) from anon;
grant  execute on function feature_available(uuid,text), feature_enabled_version(uuid,text) to authenticated;

-- -------------------------------------------------------------
-- 6. 新しい表の RLS
-- -------------------------------------------------------------
alter table feature_layers      enable row level security;
alter table features            enable row level security;
alter table tenant_features     enable row level security;
alter table feature_reflections enable row level security;

-- カタログ（層・機能）はログイン者が読める。変更は運営のみ。
create policy feature_layers_sel on feature_layers for select to authenticated using (true);
create policy feature_layers_ins on feature_layers for insert to authenticated with check (is_platform_admin());
create policy feature_layers_upd on feature_layers for update to authenticated using (is_platform_admin()) with check (is_platform_admin());

create policy features_sel on features for select to authenticated using (true);
create policy features_ins on features for insert to authenticated with check (is_platform_admin());
create policy features_upd on features for update to authenticated using (is_platform_admin()) with check (is_platform_admin());

-- 会社ごとの状態は、その会社(自社/入っている会社) or 運営が見える。変更(反映・切替)は運営のみ。
create policy tenant_features_sel on tenant_features for select to authenticated
  using (tenant_id = current_tenant_id() or tenant_id = current_acting_tenant_id() or is_platform_admin());
create policy tenant_features_ins on tenant_features for insert to authenticated with check (is_platform_admin());
create policy tenant_features_upd on tenant_features for update to authenticated using (is_platform_admin()) with check (is_platform_admin());

-- 反映の記録は、運営 or その会社のMAS が見える。作成は運営のみ。
create policy freflect_sel on feature_reflections for select to authenticated
  using (is_platform_admin() or (is_mas() and current_tenant_id() = tenant_id));
create policy freflect_ins on feature_reflections for insert to authenticated with check (is_platform_admin());

-- -------------------------------------------------------------
-- 7. お知らせの閲覧に「この会社でお知らせが使えるなら」を追加（DBで遮断）
--    準備中/出さない の会社では、URL直打ちでも notices は0件。
-- -------------------------------------------------------------
drop policy if exists notices_sel on notices;
create policy notices_sel on notices for select to authenticated
  using (
    tenant_id = current_acting_tenant_id()
    and feature_available(current_acting_tenant_id(), 'notices')
    and (is_acting_cross_tenant() or is_mas() or (status = 'published' and notice_is_target(id)))
  );


-- ===== 20261126160000_feature_layers_fix.sql =====
-- =============================================================
-- DO'reS STEP3 追加修正（代表レビュー4点）
-- 正本: yellow-brain 08_ideas/dores-system-concept.md「機能の分類案（仮）」
--
-- 1. 層(feature_layers)は「開発の進み具合」ではなく機能の“分類”。表示名・説明を直す。
--    THINKING=考える・学ぶ / DOING=行動する / FUTURE=未来をつくる。進み具合は features.stage。
-- 2. 「土台」の層を足し、「どの会社にも必ず入る層」の印(required)を層の表に持たせる。
-- 3. 層ごとにまとめて導入する操作（例:ある会社のDOINGを全部「使える」に）を用意。運営だけ・記録に残す。
-- 4. 層の追加・改名・機能の層の付け替えも記録に残す。
--
-- ※ 適用済みマイグレーションは変更せず、この新しい1本で直す。
-- =============================================================

-- -------------------------------------------------------------
-- 1 & 2. feature_layers に説明・必須印を追加し、分類として整える
-- -------------------------------------------------------------
alter table feature_layers add column if not exists description text;
alter table feature_layers add column if not exists required boolean not null default false;
comment on column feature_layers.required is 'どの会社にも必ず入る層（土台）の印。trueは常に必要';

-- 層は「分類」。開発の進み具合(stage)とは別。
update feature_layers set label='考える・学ぶ（THINKING）', description='考え方をそろえる・知る・学ぶ', sort_order=1 where layer='THINKING';
update feature_layers set label='行動する（DOING）',      description='毎日の現場の行動',          sort_order=2 where layer='DOING';
update feature_layers set label='未来をつくる（FUTURE）',  description='数字で振り返り、次を決める',  sort_order=3 where layer='FUTURE';

-- 土台（どの会社にも必ず入る共通部分：ログイン・名簿・権限・設定・運営の入口）
insert into feature_layers (layer, label, description, sort_order, required) values
  ('FOUNDATION','土台（共通）','どの会社にも必ず入る共通部分（ログイン・名簿・権限・設定・DO''reS運営の入口）', 0, true)
on conflict (layer) do update set
  label=excluded.label, description=excluded.description, sort_order=excluded.sort_order, required=excluded.required;

-- -------------------------------------------------------------
-- お知らせは分類上「THINKING（考える・学ぶ）」。STEP3で DOING にしていたのを直す。
-- 見本のシフトは分類上「DOING（行動する）」に揃える（既存dev互換のため、ここで直す）。
-- （層の付け替え記録トリガを作る“前”に直すので、これらの修正自体はログに残さない）
-- -------------------------------------------------------------
update features set layer='THINKING' where key='notices';
update features set layer='DOING'    where key='shifts';   -- 見本機能（無ければ0件）

-- -------------------------------------------------------------
-- 4. 運営の操作を残す記録表 feature_admin_log（層の追加・改名・付け替え・一括導入）
-- -------------------------------------------------------------
create table feature_admin_log (
  id          uuid primary key default gen_random_uuid(),
  action      text not null,              -- layer_add / layer_rename / layer_update / feature_layer_change / layer_apply
  tenant_id   uuid references tenants(id) on delete set null,
  layer       text,
  feature_key text,
  detail      text,
  changed_by  uuid references people(id) on delete set null,
  at          timestamptz not null default now()
);
comment on table feature_admin_log is 'DO''reS運営の機能設定の操作記録（層の追加・改名・付け替え・一括導入）';
create index idx_feature_admin_log_at on feature_admin_log(at);

alter table feature_admin_log enable row level security;
-- 閲覧は運営のみ。書き込みは security definer の関数・トリガ経由だけ（直接insertポリシーは作らない）。
create policy feature_admin_log_sel on feature_admin_log for select to authenticated using (is_platform_admin());

-- -------------------------------------------------------------
-- 3. 層ごとにまとめて導入する操作（運営のみ・記録に残す）
--    例: platform_apply_layer(B社, 'DOING', 'available') で B社の DOING 機能を全部「使える」に。
-- -------------------------------------------------------------
create or replace function platform_apply_layer(p_tenant uuid, p_layer text, p_state text)
returns integer language plpgsql security definer set search_path = public, pg_temp as $$
declare cnt int;
begin
  if not is_platform_admin() then
    raise exception 'この操作はDO''reS運営のみ実行できます';
  end if;
  if p_state not in ('available','preparing','hidden') then
    raise exception '状態が不正です（available/preparing/hidden）';
  end if;

  with upd as (
    insert into tenant_features (tenant_id, feature_key, state)
    select p_tenant, f.key, p_state
    from features f
    where f.layer = p_layer
    on conflict (tenant_id, feature_key) do update set state = excluded.state
    returning 1
  )
  select count(*) into cnt from upd;

  insert into feature_admin_log(action, tenant_id, layer, detail, changed_by)
    values ('layer_apply', p_tenant, p_layer, 'state='||p_state||' / '||cnt||'件', current_person_id());

  return cnt;
end $$;

revoke execute on function platform_apply_layer(uuid,text,text) from public;
revoke execute on function platform_apply_layer(uuid,text,text) from anon;
grant  execute on function platform_apply_layer(uuid,text,text) to authenticated;

-- -------------------------------------------------------------
-- 4. 記録トリガ: 層の追加・改名、機能の層の付け替え
--    （security definer で、変更した本人 current_person_id() を記録）
-- -------------------------------------------------------------
create or replace function log_feature_layer_change()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if tg_op = 'INSERT' then
    insert into feature_admin_log(action, layer, detail, changed_by)
      values ('layer_add', new.layer, 'label='||coalesce(new.label,''), current_person_id());
  elsif tg_op = 'UPDATE' then
    insert into feature_admin_log(action, layer, detail, changed_by)
      values (case when new.label is distinct from old.label then 'layer_rename' else 'layer_update' end,
              new.layer, coalesce(old.label,'')||' -> '||coalesce(new.label,''), current_person_id());
  end if;
  return new;
end $$;
create trigger trg_feature_layers_log after insert or update on feature_layers
  for each row execute function log_feature_layer_change();

create or replace function log_feature_reassign()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if new.layer is distinct from old.layer then
    insert into feature_admin_log(action, feature_key, layer, detail, changed_by)
      values ('feature_layer_change', new.key, new.layer,
              coalesce(old.layer,'(なし)')||' -> '||coalesce(new.layer,'(なし)'), current_person_id());
  end if;
  return new;
end $$;
create trigger trg_features_layer_log after update of layer on features
  for each row execute function log_feature_reassign();


-- ===== 20261127090000_hostnames_and_web_acting.sql =====
-- =============================================================
-- DO'reS STEP5 — URL↔テナントの対応をデータ化（追加7）＋ 運営がWebで会社に入って見られるように
--
-- 1. tenant_hostnames：どのURL(ホスト名)がどの会社か/DO'reS運営かを「データ」で持つ。
--    プログラムに直接書かない。登録のないURLは入口を出さない（ログインさせない）。
-- 2. current_acting_tenant_id()：Webでは request.acting_tenant を渡せないので、
--    「開いている入室記録（exited_at空・8時間以内・有効な許可）」から今の会社を決める方式に変更。
--    → 運営が「入る」で入室記録を作れば、その間はその会社として中を見られる（帯つき）。
-- 3. 補助関数：my_person()（acting中でも自分の名前を取れる）、host_branding()（未ログインでも
--    そのURLの会社名・背景を1件だけ返す＝一覧は晒さない）。
--
-- ※ 適用済みマイグレーションは変更せず、この新しい1本で足す。
-- =============================================================

-- -------------------------------------------------------------
-- 1. URL↔テナントの対応 tenant_hostnames
-- -------------------------------------------------------------
create table tenant_hostnames (
  hostname   text primary key,
  kind       text not null check (kind in ('platform','tenant')),
  tenant_id  uuid references tenants(id) on delete restrict,
  created_at timestamptz not null default now(),
  constraint tenant_hostnames_kind_tenant check (
    (kind = 'platform' and tenant_id is null) or
    (kind = 'tenant'   and tenant_id is not null)
  )
);
comment on table tenant_hostnames is 'URL(ホスト名)→DO''reS運営 or 会社(テナント) の対応。プログラムに書かずデータで持つ（追加7）';

-- 登録（代表がVercelに付けた3つ＋開発用localhost）
insert into tenant_hostnames (hostname, kind, tenant_id) values
  ('dores-home.vercel.app',  'platform', null),
  ('yellow-dores.vercel.app','tenant',  '0000ffff-0000-0000-0000-000000000001'),
  ('dores-ruby.vercel.app',  'tenant',  '0000ffff-0000-0000-0000-000000000001'),
  ('localhost:3000',         'tenant',  '0000ffff-0000-0000-0000-000000000001'),
  ('localhost',              'tenant',  '0000ffff-0000-0000-0000-000000000001')
on conflict (hostname) do nothing;

-- 対応表は未ログインでも読めてよい（会社名の表示判定に使う）。書き込みは運営・マイグレーションで。
alter table tenant_hostnames enable row level security;
create policy tenant_hostnames_sel_anon on tenant_hostnames for select to anon using (true);
create policy tenant_hostnames_sel_auth on tenant_hostnames for select to authenticated using (true);

-- -------------------------------------------------------------
-- 2. current_acting_tenant_id()：開いている入室記録から今の会社を決める（GUC不要）
--    条件：本人の company_access_sessions で exited_at空・entered_at が8時間以内・今も入れる許可。
--    無ければ必ず自分の所属会社。
-- -------------------------------------------------------------
create or replace function current_acting_tenant_id()
returns uuid language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(
    (
      select s.target_tenant_id
      from company_access_sessions s
      where s.person_id = current_person_id()
        and s.exited_at is null
        and s.entered_at >= now() - interval '8 hours'
        and can_enter_tenant(s.target_tenant_id)
      order by s.entered_at desc
      limit 1
    ),
    current_tenant_id()
  );
$$;
comment on function current_acting_tenant_id() is
  '今どの会社として動いているか。開いている入室記録(8時間以内)＋有効な許可があればその会社、無ければ所属会社。';

-- -------------------------------------------------------------
-- 3a. my_person()：ログイン中の本人(id・表示名)。acting が他社でも自分を取れる（RLSを跨ぐ）。
-- -------------------------------------------------------------
create or replace function my_person()
returns table(id uuid, display_name text)
language sql stable security definer set search_path = public, pg_temp as $$
  select p.id, p.display_name from people p where p.auth_user_id = auth.uid();
$$;
revoke execute on function my_person() from public;
revoke execute on function my_person() from anon;
grant  execute on function my_person() to authenticated;

-- -------------------------------------------------------------
-- 3b. host_branding()：そのURL(ホスト名)の種別と会社名・背景を「1件だけ」返す。
--     未ログイン(anon)でも呼べる。会社一覧は晒さない（該当ホストの1件のみ）。
--     未登録ホストは0件（＝入口を出さない）。
-- -------------------------------------------------------------
create or replace function host_branding(p_host text)
returns table(kind text, tenant_id uuid, slug text, display_name text, background_image_path text)
language sql stable security definer set search_path = public, pg_temp as $$
  select th.kind, th.tenant_id, t.slug, t.display_name, t.background_image_path
  from tenant_hostnames th
  left join tenants t on t.id = th.tenant_id
  where th.hostname = lower(p_host);
$$;
grant execute on function host_branding(text) to anon;
grant execute on function host_branding(text) to authenticated;


-- ===== 20261129090000_add_dores_app_hostnames.sql =====
-- =============================================================
-- DO'reS — 独自ドメイン dores.app を tenant_hostnames に追加
--
-- 代表が dores.app を取得し、Vercel の dores プロジェクトに
--   dores.app / www.dores.app / yellow.dores.app / *.dores.app を追加。
--   （www.dores.app は dores.app へ308転送＝アプリには届かないので登録不要）
--
-- ここでやること：URL↔テナントの対応データに
--   dores.app        → DO'reS運営（黒いホーム）
--   yellow.dores.app → yellow.inc（会社）
-- を足す。vercel.app の名前（dores-home / yellow-dores / dores-ruby）は
-- しばらく残すので消さない。
--
-- ※ 適用済みマイグレーションは変更せず、この新しい1本で足す。
-- =============================================================

insert into tenant_hostnames (hostname, kind, tenant_id) values
  ('dores.app',        'platform', null),
  ('yellow.dores.app', 'tenant',  '0000ffff-0000-0000-0000-000000000001')
on conflict (hostname) do nothing;


-- ===== 20261201090000_codes_and_login.sql =====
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


-- ===== 20261201100000_registration_invites.sql =====
-- =============================================================
-- DO'reS STEP2 追加 — 利用開始を「本人専用の登録リンク」に
-- 決定の正本: yellow-brain/07_decisions/2026-12-01-registration-invite-link.md (approved)
--
-- 方針（承認済み）:
--  - 仮パスワード(社員番号)方式はやめる。全員、本人専用リンクから自分で登録。
--  - リンクの合言葉(トークン)は推測不能。DBにはハッシュ(sha256)だけ保存。
--  - 1回だけ使える・作り直したら古いのは無効・期限14日。
--  - 出せる人: MAS=全員 / LEA=自店 / AREA=担当エリア。登録済みには出せない。出す/使う/取り消すは記録に残る。
--  - 登録前(anon)の画面は、合言葉が正しいときだけ「ニックネーム＋店舗名」だけを返す。
--  - 既に適用済みのマイグレーションは書き換えず、この新しい1本で足す。
--  - トークンのハッシュはアプリ側(Node/WebCrypto)で作る→SQLはpgcrypto不要。
-- =============================================================

-- -------------------------------------------------------------
-- 1. 登録リンクの表
-- -------------------------------------------------------------
create table registration_invites (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null references tenants(id) on delete restrict,
  person_id   uuid not null references people(id)  on delete restrict,
  token_hash  text not null,                 -- トークンのsha256(hex)。平文は保存しない
  status      text not null default 'active' check (status in ('active','used','revoked','expired')),
  created_by  uuid references people(id) on delete set null,
  created_at  timestamptz not null default now(),
  expires_at  timestamptz not null,
  used_at     timestamptz,
  updated_at  timestamptz not null default now()
);
comment on table registration_invites is '本人専用の登録リンク。1回だけ有効・ハッシュ保存・履歴は消さずstatusで管理';

create trigger trg_registration_invites_updated before update on registration_invites
  for each row execute function set_updated_at();

create unique index registration_invites_token_hash_uniq on registration_invites(token_hash);
create index idx_registration_invites_tenant on registration_invites(tenant_id);
create index idx_registration_invites_person on registration_invites(person_id);
-- 1人につき有効なリンクは1つだけ（作り直すと前のは revoked にする運用）
create unique index registration_invites_one_active on registration_invites(person_id) where status = 'active';

-- -------------------------------------------------------------
-- 2. リンクを出す issue_registration_invite(person, token_hash)
--    認可: can_see_person（MAS=全員 / LEA・AREA=自分の見える人）かつ 未登録のみ。
--    古い active は revoked に。14日期限。戻り値: invite id。
-- -------------------------------------------------------------
create or replace function issue_registration_invite(p_person uuid, p_token_hash text)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_tenant uuid;
  v_auth   uuid;
  v_id     uuid;
begin
  if current_person_id() is null then
    raise exception 'issue_registration_invite: ログインが必要です';
  end if;
  if not can_see_person(p_person) then
    raise exception 'issue_registration_invite: この人にリンクを出す権限がありません';
  end if;

  select tenant_id, auth_user_id into v_tenant, v_auth from people where id = p_person;
  if v_tenant is null then
    raise exception 'issue_registration_invite: 対象の人が見つかりません';
  end if;
  if v_auth is not null then
    raise exception 'issue_registration_invite: この人はすでに登録済みです';
  end if;
  if v_tenant <> current_tenant_id() then
    raise exception 'issue_registration_invite: 会社が違います';
  end if;

  -- 古い有効リンクは無効化（作り直し）
  update registration_invites
     set status = 'revoked'
   where person_id = p_person and status = 'active';

  insert into registration_invites (tenant_id, person_id, token_hash, created_by, expires_at)
  values (v_tenant, p_person, p_token_hash, current_person_id(), now() + interval '14 days')
  returning id into v_id;

  return v_id;
end;
$$;

revoke execute on function issue_registration_invite(uuid, text) from public;
revoke execute on function issue_registration_invite(uuid, text) from anon;
grant  execute on function issue_registration_invite(uuid, text) to authenticated;

-- -------------------------------------------------------------
-- 3. リンクを取り消す revoke_registration_invites(person)
-- -------------------------------------------------------------
create or replace function revoke_registration_invites(p_person uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if current_person_id() is null or not can_see_person(p_person) then
    raise exception 'revoke_registration_invites: 権限がありません';
  end if;
  update registration_invites
     set status = 'revoked'
   where person_id = p_person and status = 'active';
end;
$$;

revoke execute on function revoke_registration_invites(uuid) from public;
revoke execute on function revoke_registration_invites(uuid) from anon;
grant  execute on function revoke_registration_invites(uuid) to authenticated;

-- -------------------------------------------------------------
-- 4. 登録画面を開く start_registration(token_hash) … anon から呼べる
--    合言葉が正しく有効なときだけ「ニックネーム＋店舗名」を返す。他は状態だけ。
--    返す state: ok / used / revoked / expired / invalid
-- -------------------------------------------------------------
create or replace function start_registration(p_token_hash text)
returns table(display_name text, store_name text, state text)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_person  uuid;
  v_status  text;
  v_expires timestamptz;
begin
  select person_id, status, expires_at into v_person, v_status, v_expires
  from registration_invites where token_hash = p_token_hash;

  if not found then
    return query select null::text, null::text, 'invalid'::text; return;
  end if;
  if v_status = 'used' then
    return query select null::text, null::text, 'used'::text; return;
  end if;
  if v_status = 'revoked' then
    return query select null::text, null::text, 'revoked'::text; return;
  end if;
  if v_status = 'active' and v_expires <= now() then
    return query select null::text, null::text, 'expired'::text; return;
  end if;
  if v_status <> 'active' then
    return query select null::text, null::text, 'invalid'::text; return;
  end if;

  -- 有効: その人のニックネームと現在の店舗名だけ返す
  return query
    select p.display_name,
           (select s.name from assignments a join stores s on s.id = a.store_id
             where a.person_id = v_person and a.store_id is not null and a.end_on is null
             order by a.start_on desc limit 1),
           'ok'::text
    from people p where p.id = v_person;
end;
$$;

revoke execute on function start_registration(text) from public;
grant  execute on function start_registration(text) to anon;
grant  execute on function start_registration(text) to authenticated;

-- -------------------------------------------------------------
-- 5. 登録を完了する complete_registration(token_hash, phone, birth)
--    前提: メール確認コード(OTP)が済み auth.uid() がある。
--    メールは auth.users の確認済みメールを使う（本人確認済み）。
--    会社内メール重複は禁止。people と auth を結び、people_private に保存、リンクを used に。
-- -------------------------------------------------------------
create or replace function complete_registration(p_token_hash text, p_phone text, p_birth date)
returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid    uuid := auth.uid();
  v_email  text;
  v_person uuid;
  v_tenant uuid;
  v_status text;
  v_expires timestamptz;
  v_already uuid;
begin
  if v_uid is null then
    raise exception 'complete_registration: 本人確認(メール)が済んでいません';
  end if;
  select email into v_email from auth.users where id = v_uid;
  if v_email is null then
    raise exception 'complete_registration: メールが取得できません';
  end if;

  select person_id, tenant_id, status, expires_at
    into v_person, v_tenant, v_status, v_expires
  from registration_invites where token_hash = p_token_hash
  for update;

  if not found then raise exception 'complete_registration: リンクが無効です'; end if;
  if v_status <> 'active' then raise exception 'complete_registration: リンクは使用済み/無効です'; end if;
  if v_expires <= now() then raise exception 'complete_registration: リンクの期限が切れています'; end if;

  -- 対象が未登録か
  select auth_user_id into v_already from people where id = v_person;
  if v_already is not null then raise exception 'complete_registration: すでに登録済みです'; end if;

  -- このメールが同じ auth に紐づくか、会社内で重複していないか
  if exists (
    select 1 from people_private
     where tenant_id = v_tenant and lower(email) = lower(v_email)
  ) then
    raise exception 'complete_registration: このメールアドレスは会社内ですでに使われています';
  end if;

  -- 名簿とアカウントを結ぶ
  update people set auth_user_id = v_uid where id = v_person;

  -- 個人情報（本人とMASだけ閲覧）
  insert into people_private (person_id, tenant_id, email, phone, birth_date)
  values (v_person, v_tenant, v_email, nullif(p_phone,''), p_birth)
  on conflict (person_id) do update
    set email = excluded.email, phone = excluded.phone, birth_date = excluded.birth_date;

  -- リンクを使用済みに
  update registration_invites
     set status = 'used', used_at = now()
   where token_hash = p_token_hash;

  return 'ok';
end;
$$;

revoke execute on function complete_registration(text, text, date) from public;
revoke execute on function complete_registration(text, text, date) from anon;
grant  execute on function complete_registration(text, text, date) to authenticated;

-- -------------------------------------------------------------
-- 6. RLS（他社は見えない。閲覧は人と同じ範囲、変更は関数経由＝MASのみ直接）
-- -------------------------------------------------------------
alter table registration_invites enable row level security;

create policy reg_invites_sel on registration_invites for select to authenticated
  using (tenant_id = current_tenant_id() and can_see_person(person_id));
create policy reg_invites_write on registration_invites for all to authenticated
  using (tenant_id = current_tenant_id() and is_mas())
  with check (tenant_id = current_tenant_id() and is_mas());


-- ===== 20261201110000_import_functions.sql =====
-- =============================================================
-- DO'reS STEP3 — 取り込み用の関数（名簿だけ・アカウントは作らない・冪等）
-- 指示書: ~/Downloads/DOreS_指示書_本物のデータを移す.md / _追加.md の STEP3
--
-- 方針:
--  - 取り込みは service_role（取り込みの道具）だけが呼ぶ。authenticated/anon からは呼べない。
--  - 冪等: 店舗は dinii の外部ID、人は「旧番号(id)＋由来(社員/アルバイト)」で重複を防ぐ。
--  - 番号(Y/YA)は assign_person_code で採番（呼ぶ順＝旧番号順は呼び出し側で並べる）。
--  - 氏名は display_name と legal_name の両方に（本名の別列が無いため・代表決定2026-12-01）。
--  - 入社日は取り込まない（データがほぼ空・後日収集）。メールも取り込まない（登録で本人入力）。
--  - アカウント(auth)は作らない。people.auth_user_id は null のまま（登録リンクで本人が連結）。
-- =============================================================

-- dinii 外部IDで冪等にできるよう一意化（会社内）
create unique index if not exists store_external_ids_tenant_provider_ext_uniq
  on store_external_ids (tenant_id, provider, external_id);

-- 会社・ブランド・エリアを名前で用意（会社内で冪等）
create or replace function import_ensure_company(p_tenant uuid, p_name text, p_type text)
returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare v uuid; begin
  select id into v from companies where tenant_id=p_tenant and name=p_name limit 1;
  if v is not null then return v; end if;
  insert into companies (tenant_id, name, company_type) values (p_tenant, p_name, p_type) returning id into v;
  return v;
end; $$;

create or replace function import_ensure_brand(p_tenant uuid, p_name text)
returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare v uuid; begin
  select id into v from brands where tenant_id=p_tenant and name=p_name limit 1;
  if v is not null then return v; end if;
  insert into brands (tenant_id, name) values (p_tenant, p_name) returning id into v;
  return v;
end; $$;

create or replace function import_ensure_area(p_tenant uuid, p_name text)
returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare v uuid; begin
  if p_name is null or length(trim(p_name))=0 then return null; end if;
  select id into v from areas where tenant_id=p_tenant and name=p_name limit 1;
  if v is not null then return v; end if;
  insert into areas (tenant_id, name) values (p_tenant, p_name) returning id into v;
  return v;
end; $$;

-- 店舗を取り込む（dinii外部IDで冪等）。戻り値: store_id
create or replace function import_store(
  p_tenant uuid, p_dinii text, p_name text, p_area text,
  p_operation text default 'direct', p_company_name text default '自社', p_company_type text default 'own',
  p_brand_name text default 'yellow'
) returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare v_store uuid; v_comp uuid; v_brand uuid; v_area uuid; v_seq int; v_code text; begin
  -- 既存（dinii一致）なら名前・エリアを更新して返す
  select s.id into v_store from store_external_ids x join stores s on s.id=x.store_id
   where x.tenant_id=p_tenant and x.provider='dinii' and x.external_id=p_dinii limit 1;
  v_comp  := import_ensure_company(p_tenant, p_company_name, p_company_type);
  v_brand := import_ensure_brand(p_tenant, p_brand_name);
  v_area  := import_ensure_area(p_tenant, p_area);
  if v_store is not null then
    update stores set name=p_name, area_id=v_area, operation_type=p_operation, company_id=v_comp, brand_id=v_brand
     where id=v_store;
    return v_store;
  end if;
  -- 新規: 空いている店舗コード S001.. を採番
  select count(*)+1 into v_seq from stores where tenant_id=p_tenant;
  loop
    v_code := 'S' || lpad(v_seq::text, 3, '0');
    exit when not exists (select 1 from stores where tenant_id=p_tenant and store_code=v_code);
    v_seq := v_seq + 1;
  end loop;
  insert into stores (tenant_id, store_code, name, brand_id, area_id, company_id, operation_type, status)
  values (p_tenant, v_code, p_name, v_brand, v_area, v_comp, p_operation, 'open') returning id into v_store;
  insert into store_external_ids (tenant_id, store_id, provider, external_id) values (p_tenant, v_store, 'dinii', p_dinii);
  return v_store;
end; $$;

-- 人を取り込む（旧番号(id)＋由来(kind)で冪等）。アカウントは作らない。戻り値: person_id
--   p_kind: 'employee'（社員）/ 'part_time'（アルバイト）
--   p_status: 'active' / 'leave' / 'resigned'
create or replace function import_person(
  p_tenant uuid, p_legacy text, p_kind text, p_name text,
  p_status text default 'active', p_left_on date default null, p_store_dinii text default null
) returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare v_person uuid; v_store uuid; begin
  if p_kind not in ('employee','part_time') then raise exception 'import_person: kind'; end if;
  -- 冪等: 旧番号＋由来が既にあれば、その人を返す（二重に作らない）
  select person_id into v_person from person_codes
   where tenant_id=p_tenant and kind='legacy' and code=p_legacy and note=p_kind limit 1;
  if v_person is not null then
    update people set display_name=p_name, employment_status=p_status, left_on=p_left_on where id=v_person;
    return v_person;
  end if;

  insert into people (tenant_id, employee_code, display_name, employment_status, left_on)
  values (p_tenant, 'TMP-'||p_kind||'-'||p_legacy, p_name, p_status, p_left_on) returning id into v_person;

  perform assign_person_code(p_tenant, v_person, p_kind);          -- Y/YA を採番
  insert into person_codes (tenant_id, person_id, code, kind, status, start_on, note)  -- 旧番号(由来つき)
    values (p_tenant, v_person, p_legacy, 'legacy', 'past', current_date, p_kind);

  insert into people_private (person_id, tenant_id, legal_name)     -- 本名＝氏名（決定）
    values (v_person, p_tenant, p_name) on conflict (person_id) do update set legal_name=excluded.legal_name;

  insert into employment_history (person_id, tenant_id, kind, start_on) values (v_person, p_tenant, p_kind, current_date);

  if p_store_dinii is not null then
    select s.id into v_store from store_external_ids x join stores s on s.id=x.store_id
     where x.tenant_id=p_tenant and x.provider='dinii' and x.external_id=p_store_dinii limit 1;
    if v_store is not null then
      insert into assignments (tenant_id, person_id, store_id, assignment_type, start_on)
      values (p_tenant, v_person, v_store, 'primary', current_date);
    end if;
  end if;
  return v_person;
end; $$;

-- 役割を付与（店長=LEA/自店、SV=AREA/その店のエリア）。旧番号で人を特定。冪等。
create or replace function import_role(p_tenant uuid, p_person_legacy text, p_role text, p_store_dinii text)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare v_person uuid; v_store uuid; v_area uuid; begin
  if p_role not in ('LEA','AREA') then raise exception 'import_role: role'; end if;
  select person_id into v_person from person_codes
   where tenant_id=p_tenant and kind='legacy' and code=p_person_legacy and note='employee' limit 1;
  select s.id, s.area_id into v_store, v_area from store_external_ids x join stores s on s.id=x.store_id
   where x.tenant_id=p_tenant and x.provider='dinii' and x.external_id=p_store_dinii limit 1;
  if v_person is null or v_store is null then return; end if;

  if p_role='LEA' then
    if not exists (select 1 from role_grants where person_id=v_person and role='LEA' and scope='store' and scope_id=v_store and end_on is null) then
      insert into role_grants (tenant_id, person_id, role, scope, scope_id, start_on) values (p_tenant, v_person, 'LEA','store', v_store, current_date);
    end if;
  else
    if v_area is null then return; end if;
    if not exists (select 1 from role_grants where person_id=v_person and role='AREA' and scope='area' and scope_id=v_area and end_on is null) then
      insert into role_grants (tenant_id, person_id, role, scope, scope_id, start_on) values (p_tenant, v_person, 'AREA','area', v_area, current_date);
    end if;
  end if;
end; $$;

-- 取り込み関数は service_role（取り込みの道具）だけ
do $$
declare fn text;
begin
  foreach fn in array array[
    'import_ensure_company(uuid,text,text)','import_ensure_brand(uuid,text)','import_ensure_area(uuid,text)',
    'import_store(uuid,text,text,text,text,text,text,text)','import_person(uuid,text,text,text,text,date,text)',
    'import_role(uuid,text,text,text)'
  ] loop
    execute format('revoke execute on function %s from public', fn);
    execute format('revoke execute on function %s from anon', fn);
    execute format('revoke execute on function %s from authenticated', fn);
    execute format('grant execute on function %s to service_role', fn);
  end loop;
end $$;


-- ===== 20261201120000_platform_mfa_and_kana.sql =====
-- =============================================================
-- DO'reS STEP5 — ①登録に本名・フリガナ ②運営(dores.app)に2段階認証(AAL2)＋予備コード
-- 決定: 利用開始は登録リンク(2026-12-01) の延長。運営操作はMFA済みのみ・DB側でも確認。
--  - 既に適用済みのマイグレーションは書き換えず、この新しい1本で足す。
--  - TOTP本体は Supabase Auth の MFA（AAL2）を使う。DB側は JWT の aal を見て制限。
--  - 予備コードは平文を保存せず、ハッシュ(sha256)で保存・1回だけ・紛失時の復旧窓(15分)。
-- =============================================================

-- -------------------------------------------------------------
-- ① 本名フリガナ（本人とMASだけ。表示は従来どおりニックネーム）
-- -------------------------------------------------------------
alter table people_private add column if not exists legal_name_kana text;
comment on column people_private.legal_name_kana is '本名のフリガナ（本人とMASのみ）';

-- 登録完了を「本名・フリガナも本人入力で上書き」する版に差し替え
drop function if exists complete_registration(text, text, date);
create or replace function complete_registration(
  p_token_hash text, p_phone text, p_birth date, p_legal_name text, p_legal_name_kana text
) returns text
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := auth.uid(); v_email text; v_person uuid; v_tenant uuid; v_status text; v_expires timestamptz; v_already uuid;
begin
  if v_uid is null then raise exception 'complete_registration: 本人確認(メール)が済んでいません'; end if;
  select email into v_email from auth.users where id = v_uid;
  if v_email is null then raise exception 'complete_registration: メールが取得できません'; end if;

  select person_id, tenant_id, status, expires_at into v_person, v_tenant, v_status, v_expires
  from registration_invites where token_hash = p_token_hash for update;
  if not found then raise exception 'complete_registration: リンクが無効です'; end if;
  if v_status <> 'active' then raise exception 'complete_registration: リンクは使用済み/無効です'; end if;
  if v_expires <= now() then raise exception 'complete_registration: リンクの期限が切れています'; end if;

  select auth_user_id into v_already from people where id = v_person;
  if v_already is not null then raise exception 'complete_registration: すでに登録済みです'; end if;

  if exists (select 1 from people_private where tenant_id = v_tenant and lower(email) = lower(v_email)) then
    raise exception 'complete_registration: このメールアドレスは会社内ですでに使われています';
  end if;

  update people set auth_user_id = v_uid where id = v_person;

  insert into people_private (person_id, tenant_id, email, phone, birth_date, legal_name, legal_name_kana)
  values (v_person, v_tenant, v_email, nullif(p_phone,''), p_birth, nullif(p_legal_name,''), nullif(p_legal_name_kana,''))
  on conflict (person_id) do update set
    email = excluded.email, phone = excluded.phone, birth_date = excluded.birth_date,
    legal_name = coalesce(excluded.legal_name, people_private.legal_name),
    legal_name_kana = coalesce(excluded.legal_name_kana, people_private.legal_name_kana);

  update registration_invites set status = 'used', used_at = now() where token_hash = p_token_hash;
  return 'ok';
end; $$;
revoke execute on function complete_registration(text,text,date,text,text) from public;
revoke execute on function complete_registration(text,text,date,text,text) from anon;
grant  execute on function complete_registration(text,text,date,text,text) to authenticated;

-- -------------------------------------------------------------
-- ② 運営の2段階認証（AAL2）＋予備コード
-- -------------------------------------------------------------
-- いまのセッションの認証レベル（aal1=パスワードのみ / aal2=MFA済み）
create or replace function current_aal() returns text language sql stable set search_path = public, pg_temp as $$
  select coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'aal', 'aal1')
$$;
grant execute on function current_aal() to authenticated, anon;

-- 紛失時の復旧窓
alter table platform_admins add column if not exists mfa_recovery_until timestamptz;

-- 予備コード（ハッシュ保存・1回だけ）
create table if not exists platform_backup_codes (
  id         uuid primary key default gen_random_uuid(),
  person_id  uuid not null references people(id) on delete cascade,
  code_hash  text not null,
  used_at    timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists idx_pbc_person on platform_backup_codes(person_id);
alter table platform_backup_codes enable row level security;
create policy pbc_sel on platform_backup_codes for select to authenticated using (person_id = current_person_id());
-- 書き込みは関数経由のみ（直接insert/updateのポリシーは作らない＝既定で拒否）

-- 運営判定に「MFA済み（aal2）または復旧窓」を必須化。これで運営操作すべてがMFA必須になる。
--   （通常ユーザーの各ポリシーは別条件で通るため影響なし）
create or replace function is_platform_admin()
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from platform_admins pa where pa.person_id = current_person_id())
     and (
       current_aal() = 'aal2'
       or exists (select 1 from platform_admins pa
                  where pa.person_id = current_person_id()
                    and pa.mfa_recovery_until is not null and pa.mfa_recovery_until > now())
     );
$$;

-- 予備コードを（再）設定：運営本人が MFA済み(aal2) のときだけ
create or replace function set_backup_codes(p_hashes text[])
returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not exists (select 1 from platform_admins where person_id = current_person_id()) or current_aal() <> 'aal2' then
    raise exception 'set_backup_codes: 2段階認証が必要です';
  end if;
  delete from platform_backup_codes where person_id = current_person_id();
  insert into platform_backup_codes (person_id, code_hash)
  select current_person_id(), x from unnest(p_hashes) as x where x is not null and length(x) > 0;
end; $$;
revoke execute on function set_backup_codes(text[]) from public, anon;
grant  execute on function set_backup_codes(text[]) to authenticated;

-- 予備コードで復旧：認証アプリが無い時（aal1）でも、正しい予備コード1つで15分の運営復旧窓
create or replace function redeem_backup_code(p_code_hash text)
returns boolean language plpgsql security definer set search_path = public, pg_temp as $$
declare v_id uuid;
begin
  if not exists (select 1 from platform_admins where person_id = current_person_id()) then
    raise exception 'redeem_backup_code: 運営ではありません';
  end if;
  select id into v_id from platform_backup_codes
   where person_id = current_person_id() and code_hash = p_code_hash and used_at is null limit 1;
  if v_id is null then return false; end if;
  update platform_backup_codes set used_at = now() where id = v_id;
  update platform_admins set mfa_recovery_until = now() + interval '15 minutes' where person_id = current_person_id();
  return true;
end; $$;
revoke execute on function redeem_backup_code(text) from public, anon;
grant  execute on function redeem_backup_code(text) to authenticated;


-- ===== 20261201130000_import_person_sync.sql =====
-- =============================================================
-- DO'reS STEP5 — 取り込みの再実行で「入社・退職・異動」を反映（消さず状態で表す）
--  import_person を差し替え（同じ引数＝create or replace）。
--   ・新規：従来どおり（採番・旧番号・本名=氏名・雇用履歴・所属）。
--   ・既存：display_name/在籍状況/退社日を更新。
--       退職なら現所属を終了(end_on)。異動なら現在の主所属店舗と違えば閉じて付け替え。
--       people_private.legal_name は触らない（本人が登録で上書きした本名を消さない）。
-- =============================================================
create or replace function import_person(
  p_tenant uuid, p_legacy text, p_kind text, p_name text,
  p_status text default 'active', p_left_on date default null, p_store_dinii text default null
) returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare v_person uuid; v_store uuid; v_cur_store uuid; begin
  if p_kind not in ('employee','part_time') then raise exception 'import_person: kind'; end if;

  -- 対象店舗（dinii一致）
  if p_store_dinii is not null then
    select s.id into v_store from store_external_ids x join stores s on s.id=x.store_id
     where x.tenant_id=p_tenant and x.provider='dinii' and x.external_id=p_store_dinii limit 1;
  end if;

  -- 冪等キー: 旧番号＋由来
  select person_id into v_person from person_codes
   where tenant_id=p_tenant and kind='legacy' and code=p_legacy and note=p_kind limit 1;

  if v_person is not null then
    -- 既存：変化を反映（本名は触らない）
    update people set display_name=p_name, employment_status=p_status, left_on=p_left_on where id=v_person;
    if p_status='resigned' then
      update assignments set end_on=current_date where person_id=v_person and end_on is null;
    elsif v_store is not null then
      select store_id into v_cur_store from assignments
       where person_id=v_person and store_id is not null and end_on is null order by start_on desc limit 1;
      if v_cur_store is distinct from v_store then
        update assignments set end_on=current_date where person_id=v_person and store_id is not null and end_on is null;
        insert into assignments (tenant_id,person_id,store_id,assignment_type,start_on)
        values (p_tenant,v_person,v_store,'primary',current_date);
      end if;
    end if;
    return v_person;
  end if;

  -- 新規
  insert into people (tenant_id, employee_code, display_name, employment_status, left_on)
  values (p_tenant, 'TMP-'||p_kind||'-'||p_legacy, p_name, p_status, p_left_on) returning id into v_person;
  perform assign_person_code(p_tenant, v_person, p_kind);
  insert into person_codes (tenant_id, person_id, code, kind, status, start_on, note)
    values (p_tenant, v_person, p_legacy, 'legacy', 'past', current_date, p_kind);
  insert into people_private (person_id, tenant_id, legal_name)
    values (v_person, p_tenant, p_name) on conflict (person_id) do update set legal_name=excluded.legal_name;
  insert into employment_history (person_id, tenant_id, kind, start_on) values (v_person, p_tenant, p_kind, current_date);
  if v_store is not null then
    insert into assignments (tenant_id, person_id, store_id, assignment_type, start_on)
    values (p_tenant, v_person, v_store, 'primary', current_date);
  end if;
  return v_person;
end; $$;

revoke execute on function import_person(uuid,text,text,text,text,date,text) from public, anon, authenticated;
grant  execute on function import_person(uuid,text,text,text,text,date,text) to service_role;


-- ===== 20261201140000_platform_mfa_fix.sql =====
-- =============================================================
-- DO'reS STEP5 修正 — 運営2段階認証を「ループしない正しい形」に
--  問題: 20261201120000 で is_platform_admin() に aal2 を必須化したところ、
--        運営ページ(/platform)の「運営でなければ / へ」リダイレクトと往復して無限ループになった。
--  方針:
--   ・is_platform_admin() は「運営メンバーかどうか」だけに戻す（＝ページは見られる・ループしない）。
--   ・is_platform_operator() を新設＝「運営メンバー かつ（aal2 または 復旧窓）」。
--   ・運営の『操作（書き込み）』ポリシーだけを is_platform_operator() に差し替え（DB側で2段階認証を必須化）。
--   ・『閲覧（select）』は is_platform_admin()（メンバー）のままでよい。
--  （prod では応急SQLで is_platform_admin を既にメンバーのみへ戻している。このmigrationで整合させる）
-- =============================================================

-- 運営メンバーかどうか（2段階認証は見ない）
create or replace function is_platform_admin()
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from platform_admins pa where pa.person_id = current_person_id());
$$;

-- 運営『操作』の資格＝メンバー かつ（aal2 or 復旧窓）
create or replace function is_platform_operator()
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from platform_admins pa where pa.person_id = current_person_id())
     and (
       current_aal() = 'aal2'
       or exists (select 1 from platform_admins pa
                  where pa.person_id = current_person_id()
                    and pa.mfa_recovery_until is not null and pa.mfa_recovery_until > now())
     );
$$;
revoke execute on function is_platform_operator() from public, anon;
grant  execute on function is_platform_operator() to authenticated;

-- ---- 運営『操作』ポリシーを is_platform_operator() に差し替え ----
-- access_kinds
drop policy if exists access_kinds_upd on access_kinds;
create policy access_kinds_upd on access_kinds for update to authenticated
  using (is_platform_operator()) with check (is_platform_operator());

-- platform_admins（運営スタッフの追加・削除）
drop policy if exists platform_admins_ins on platform_admins;
create policy platform_admins_ins on platform_admins for insert to authenticated with check (is_platform_operator());
drop policy if exists platform_admins_del on platform_admins;
create policy platform_admins_del on platform_admins for delete to authenticated using (is_platform_operator());

-- company_access_grants（会社に入る許可の発行・変更）
drop policy if exists cag_ins on company_access_grants;
create policy cag_ins on company_access_grants for insert to authenticated with check (is_platform_operator());
drop policy if exists cag_upd on company_access_grants;
create policy cag_upd on company_access_grants for update to authenticated
  using (is_platform_operator()) with check (is_platform_operator());

-- private_access_grants（個人情報アクセス許可の変更。対象会社MASは従来どおり）
drop policy if exists pag_upd on private_access_grants;
create policy pag_upd on private_access_grants for update to authenticated
  using (is_platform_operator() or (is_mas() and current_tenant_id() = target_tenant_id))
  with check (is_platform_operator() or (is_mas() and current_tenant_id() = target_tenant_id));

-- tenants（運営が入っている会社の設定変更）
drop policy if exists tenants_upd on tenants;
create policy tenants_upd on tenants for update to authenticated
  using (id = current_acting_tenant_id() and is_platform_operator())
  with check (id = current_acting_tenant_id() and is_platform_operator());

-- features / feature_layers / tenant_features / feature_reflections（機能の開発・反映）
drop policy if exists feature_layers_ins on feature_layers;
create policy feature_layers_ins on feature_layers for insert to authenticated with check (is_platform_operator());
drop policy if exists feature_layers_upd on feature_layers;
create policy feature_layers_upd on feature_layers for update to authenticated
  using (is_platform_operator()) with check (is_platform_operator());
drop policy if exists features_ins on features;
create policy features_ins on features for insert to authenticated with check (is_platform_operator());
drop policy if exists features_upd on features;
create policy features_upd on features for update to authenticated
  using (is_platform_operator()) with check (is_platform_operator());
drop policy if exists tenant_features_ins on tenant_features;
create policy tenant_features_ins on tenant_features for insert to authenticated with check (is_platform_operator());
drop policy if exists tenant_features_upd on tenant_features;
create policy tenant_features_upd on tenant_features for update to authenticated
  using (is_platform_operator()) with check (is_platform_operator());
drop policy if exists freflect_ins on feature_reflections;
create policy freflect_ins on feature_reflections for insert to authenticated with check (is_platform_operator());


-- ===== 20261201150000_platform_mfa_acting.sql =====
-- =============================================================
-- DO'reS STEP5 追加 — 運営の「他社に入る」「他社として読む」も2段階認証(aal2)必須に
--  ・入室記録の作成(cas_ins) に is_platform_operator() を追加。
--  ・current_acting_tenant_id()（今どの会社として動いているか）を、
--    2段階認証済み(is_platform_operator)のときだけ対象会社を返すよう変更。
--    → 他社データの閲覧RLSは tenant_id = current_acting_tenant_id() で判定しているので、
--      aal1 では対象会社にならず（自社に戻る）＝他社データは読めない。
-- =============================================================

-- 「今どの会社として動いているか」：開いている入室記録＋有効な許可＋【2段階認証済み】のときだけ対象会社
create or replace function current_acting_tenant_id()
returns uuid language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(
    (
      select s.target_tenant_id
      from company_access_sessions s
      where s.person_id = current_person_id()
        and s.target_tenant_id = nullif(current_setting('request.acting_tenant', true), '')::uuid
        and s.exited_at is null
        and s.entered_at >= now() - interval '8 hours'
        and can_enter_tenant(s.target_tenant_id)
        and is_platform_operator()
      order by s.entered_at desc
      limit 1
    ),
    current_tenant_id()
  );
$$;
comment on function current_acting_tenant_id() is
  '今どの会社として動いているか。開いている入室記録(8時間以内)＋有効な許可＋2段階認証(aal2)のときだけその会社。無ければ自分の所属会社。';

-- 他社に入る（入室記録の作成）も2段階認証必須
drop policy if exists cas_ins on company_access_sessions;
create policy cas_ins on company_access_sessions for insert to authenticated
  with check (
    person_id = current_person_id()
    and can_enter_tenant(target_tenant_id)
    and is_platform_operator()
  );


-- ===== 20261202090000_dev_features.sql =====
-- =============================================================
-- DO'reS — 「開発と反映」に会社に届ける単位の機能を登録（指示書 2026-12-02）
--  STEP1: 予定機能7件を登録（v1.0・指定の段階/層）。全機能×全会社に tenant_features(hidden) を用意。
--  STEP2: 機能を足したら全会社に hidden／会社を作ったら全機能に hidden を自動化（トリガー）。
--  STEP3の記録: 機能の追加・名前変更・段階変更を feature_admin_log に記録（層付け替えは既存トリガー）。
--  ・適用済みマイグレーションは変更せず、この新しい1本で足す。冪等（何度流しても同じ）。
--  ・層は「仮」（代表が画面で付け替える）。
-- =============================================================

-- -------------------------------------------------------------
-- STEP2: tenant_features を自動で揃えるトリガー（先に作る）
-- -------------------------------------------------------------
-- 機能を足したら、全会社に hidden の行を作る
create or replace function ensure_tenant_features_for_feature()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  insert into tenant_features (tenant_id, feature_key, state, enabled_version)
  select t.id, new.key, 'hidden', null from tenants t
  on conflict (tenant_id, feature_key) do nothing;
  return new;
end $$;
drop trigger if exists trg_feature_ins_tenant_features on features;
create trigger trg_feature_ins_tenant_features after insert on features
  for each row execute function ensure_tenant_features_for_feature();

-- 会社を作ったら、全機能に hidden の行を作る（会社作成の経路に関係なく漏れなし）
create or replace function ensure_tenant_features_for_tenant()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  insert into tenant_features (tenant_id, feature_key, state, enabled_version)
  select new.id, f.key, 'hidden', null from features f
  on conflict (tenant_id, feature_key) do nothing;
  return new;
end $$;
drop trigger if exists trg_tenant_ins_tenant_features on tenants;
create trigger trg_tenant_ins_tenant_features after insert on tenants
  for each row execute function ensure_tenant_features_for_tenant();

-- -------------------------------------------------------------
-- STEP1: 予定機能7件を登録（上の trg で自動的に全会社へ hidden 行が作られる）
--   段階 stage: planning=計画中 / developing=開発中、層 layer: 仮
-- -------------------------------------------------------------
insert into features (key, name, description, stage, layer, current_version, sort_order) values
  ('daily_report','日報','営業クオリティ5段階・25時締め・純提出率と結果の提出率','developing','DOING','v1.0',2),
  ('people'      ,'人材','店舗→一覧→個人。人材力・ランク・登録リンク'          ,'developing','FUTURE','v1.0',3),
  ('tasks'       ,'タスク','期限と担当のあるやること'                          ,'planning' ,'DOING','v1.0',4),
  ('calendar'    ,'カレンダー','予定の共有'                                    ,'planning' ,'DOING','v1.0',5),
  ('recruiting'  ,'採用','面接アンケート→採用→名簿→登録リンク'               ,'planning' ,'DOING','v1.0',6),
  ('timecard'    ,'タイムカード','各店専用の端末で打刻'                        ,'planning' ,'DOING','v1.0',8)
on conflict (key) do nothing;

-- shifts（dev に見本がある場合は値を更新。無ければ作る）
insert into features (key, name, description, stage, layer, current_version, sort_order) values
  ('shifts','シフト','シフト提出と確定','planning','DOING','v1.0',7)
on conflict (key) do update set
  name            = excluded.name,
  description     = excluded.description,
  stage           = excluded.stage,
  layer           = excluded.layer,
  current_version = excluded.current_version,
  sort_order      = excluded.sort_order;

-- 念のため：全7機能×全会社に hidden 行（on conflict do nothing。shifts更新経路でも漏れない）
insert into tenant_features (tenant_id, feature_key, state, enabled_version)
select t.id, f.key, 'hidden', null
from tenants t cross join features f
where f.key in ('daily_report','people','tasks','calendar','recruiting','shifts','timecard')
on conflict (tenant_id, feature_key) do nothing;

-- -------------------------------------------------------------
-- STEP3の記録: 機能の追加・名前変更・段階変更を記録（層の付け替えは既存 trg_features_layer_log）
--   ※ 上の seed を記録に残さないよう、トリガーは seed のあとに作る。
-- -------------------------------------------------------------
create or replace function log_feature_admin()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if tg_op = 'INSERT' then
    insert into feature_admin_log(action, feature_key, detail, changed_by)
      values ('feature_add', new.key, 'name='||coalesce(new.name,''), current_person_id());
  elsif tg_op = 'UPDATE' then
    if new.name is distinct from old.name then
      insert into feature_admin_log(action, feature_key, detail, changed_by)
        values ('feature_rename', new.key, coalesce(old.name,'')||' -> '||coalesce(new.name,''), current_person_id());
    end if;
    if new.stage is distinct from old.stage then
      insert into feature_admin_log(action, feature_key, detail, changed_by)
        values ('feature_stage_change', new.key, coalesce(old.stage,'')||' -> '||coalesce(new.stage,''), current_person_id());
    end if;
  end if;
  return new;
end $$;
drop trigger if exists trg_features_admin_log on features;
create trigger trg_features_admin_log after insert or update on features
  for each row execute function log_feature_admin();


-- ===== 20261202100000_people_widgets.sql =====
-- =============================================================
-- DO'reS — 人材ページの改善と「部品を会社ごとに選ぶ」STEP1（指示書 2026-12-02・1回目）
--  1. 人材ページの部品用の機能を4件追加（計画中・v1.0・層は仮）。既存トリガーで全会社に hidden 行が自動でできる。
--  2. 機能の「まとまり（グループ）」欄を足す（機能一覧 /apps の並び。運営が画面で選ぶ）。
--  3. 個人情報(people_private)を開いた記録 private_access_log（誰が・いつ・誰の分を・どのパネルを）。
--     書き込みは関数経由だけ・読めるのは本部(MAS)だけ・削除できない。
--  ・適用済みマイグレーションは変更せず、この新しい1本で足す。冪等（何度流しても同じ）。
-- =============================================================

-- -------------------------------------------------------------
-- 2. 機能のまとまり feature_categories（機能一覧のグループ。運営カタログ・全社共通）
-- -------------------------------------------------------------
create table if not exists feature_categories (
  code       text primary key,
  label      text not null,
  sort_order integer not null default 0,
  created_at timestamptz not null default now()
);
comment on table feature_categories is '機能一覧（/apps）のまとまり。毎日つかう／人と育成／お店と数字／考える・学ぶ 等。運営が「開発と反映」で機能ごとに選ぶ';

insert into feature_categories (code, label, sort_order) values
  ('daily','毎日つかう',1),
  ('people','人と育成',2),
  ('store','お店と数字',3),
  ('learn','考える・学ぶ',4)
on conflict (code) do update set label = excluded.label, sort_order = excluded.sort_order;

alter table features add column if not exists category text references feature_categories(code) on delete set null;
comment on column features.category is '機能一覧のまとまり（feature_categories.code）。未設定なら一覧では「その他」';

-- 既に登録済みの機能に、まとまりを付ける（空のものだけ）
update features set category = 'daily'  where key in ('notices','daily_report','tasks','calendar','shifts','timecard') and category is null;
update features set category = 'people' where key in ('people','recruiting') and category is null;

-- feature_categories の RLS（読みは全員・変更は運営の2段階認証のみ）
alter table feature_categories enable row level security;
drop policy if exists fcat_sel on feature_categories;
drop policy if exists fcat_ins on feature_categories;
drop policy if exists fcat_upd on feature_categories;
create policy fcat_sel on feature_categories for select to authenticated using (true);
create policy fcat_ins on feature_categories for insert to authenticated with check (is_platform_operator());
create policy fcat_upd on feature_categories for update to authenticated using (is_platform_operator()) with check (is_platform_operator());

-- -------------------------------------------------------------
-- 1. 人材ページの部品用の機能を追加（層は仮。トリガーで全会社に hidden 行）
--    skill_radar=能力のバランス / quests=クエスト / interview_sheet=面談シート / store_page=店舗ページ
-- -------------------------------------------------------------
insert into features (key, name, description, stage, layer, current_version, sort_order, category) values
  ('store_page'     ,'店舗ページ'  ,'店舗の売上・KPI・所属一覧'                ,'planning','FUTURE' ,'v1.0',20,'store'),
  ('skill_radar'    ,'能力のバランス','ランクの基準に対する6軸（または3軸）のバランス','planning','FUTURE' ,'v1.0',21,'people'),
  ('interview_sheet','面談シート'  ,'本部・エリア長が使う面談の記録'            ,'planning','FUTURE' ,'v1.0',22,'people'),
  ('quests'         ,'クエスト'    ,'現場で教えて申請→本部チェックで合格'        ,'planning','THINKING','v1.0',23,'people')
on conflict (key) do nothing;

-- -------------------------------------------------------------
-- 3. 個人情報を開いた記録 private_access_log
-- -------------------------------------------------------------
create table if not exists private_access_log (
  id               uuid primary key default gen_random_uuid(),
  tenant_id        uuid not null references tenants(id)  on delete restrict,
  viewer_person_id uuid not null references people(id)   on delete restrict,
  target_person_id uuid not null references people(id)   on delete restrict,
  panel            text not null default '個人情報',
  viewed_at        timestamptz not null default now()
);
comment on table private_access_log is '個人情報(people_private)を開いた記録。誰が・いつ・誰の分を・どのパネルを。書き込みは log_private_view 関数だけ・読めるのは本部(MAS)だけ・削除できない';
create index if not exists idx_pal_target on private_access_log (tenant_id, target_person_id, viewed_at desc);
create index if not exists idx_pal_viewer on private_access_log (tenant_id, viewer_person_id, viewed_at desc);

-- 記録を残す関数（本部(MAS)が、見てよい人の個人情報を開いたときだけ）
create or replace function log_private_view(p_target uuid, p_panel text default '個人情報')
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_viewer uuid;
  v_tenant uuid;
begin
  v_viewer := current_person_id();
  if v_viewer is null or not is_mas() then
    raise exception 'not allowed';
  end if;
  if not can_see_person(p_target) then
    raise exception 'cannot see this person';
  end if;
  v_tenant := current_tenant_id();
  insert into private_access_log (tenant_id, viewer_person_id, target_person_id, panel)
    values (v_tenant, v_viewer, p_target, coalesce(nullif(p_panel,''),'個人情報'));
end $$;
revoke execute on function log_private_view(uuid, text) from public;
revoke execute on function log_private_view(uuid, text) from anon;
grant  execute on function log_private_view(uuid, text) to authenticated;

-- RLS：読めるのは本部(MAS)だけ（自社のぶん）。insert/update/delete ポリシーは作らない
--   → 直接の書き込み・書き換え・削除は誰もできない（記録は log_private_view 関数経由だけ）。
alter table private_access_log enable row level security;
drop policy if exists pal_sel on private_access_log;
create policy pal_sel on private_access_log for select to authenticated
  using (is_mas() and tenant_id = current_tenant_id());


-- ===== 20261202110000_private_fn_and_analytics.sql =====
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


-- ===== 20261202120000_close_private_read.sql =====
-- =============================================================
-- DO'reS — 個人情報の読み口を閉じる（指示書 2026-12-02・追加2／代表決定）
--  本部(MAS)は people_private を「直接」select できない＝必ず get_person_private を通す（記録が残る）。
--  本人（person_id = current_person_id()）は従来どおり自分の分を直接読める（「わたしの情報」用）。
--  会社をまたぐ運営(acting)の条件（期限付き許可 has_private_access）は、今のポリシーと同じに保つ。
--  ※ 取り込み(service_role)と security definer の関数(get_person_private・complete_registration)は
--    RLS の影響を受けないので、そのまま動く。
--  ・適用済みマイグレーションは変えず、この新しい1本で作り直す。冪等。
-- =============================================================

drop policy if exists people_private_sel on people_private;
create policy people_private_sel on people_private for select to authenticated
  using (
    tenant_id = current_acting_tenant_id()
    and (
      (not is_acting_cross_tenant() and person_id = current_person_id())
      or
      (is_acting_cross_tenant() and has_private_access(current_acting_tenant_id()))
    )
  );


-- ===== 20261203090000_daily_report.sql =====
-- =============================================================
-- DO'reS — 日報 v1（指示書 2026-12-02 / STEP1：表と権限・提出率の関数）
--  正本：yellow-brain 06_system/feature-reviews/daily-report.md、代表決定(2026-12-02/03)
--  要点：
--   ・書く人＝雇用区分が社員（現在 employment_history.kind='employee'）。ランクでは決めない。
--   ・1人1日1件。書く/直すは本人だけ。後から提出は設定日数(初期7)まで。日報は消せない。
--   ・純提出かどうか(on_time)は「初めて出したとき」に決めて日報に保存（後で締切を変えても過去は不変）。
--   ・ひな形の項目は消さず active=false にできる。過去の答えは項目とつながったまま残る。
--   ・直した記録は、営業クオリティ＋全答えを丸ごと(jsonb)残す。
--   ・休みの登録も7日以内まで・いつ誰が登録したか記録・店長/エリア長/本部が見られる。休みにして提出率を上げられない。
--   ・提出率は関数で計算（画面で全件数えない）。時刻は日本時間(Asia/Tokyo)で判定。
--   ・Yリーグの期の区切りは会社ごとの設定（未設定なら期を出さず月だけ）。
--  機能key=daily_report（既に features に登録済み・yellow は hidden のまま）。
-- =============================================================

-- -------------------------------------------------------------
-- 0. 便利関数（日本時間）
-- -------------------------------------------------------------
create or replace function dr_jst_today()
returns date language sql stable as $$ select (now() at time zone 'Asia/Tokyo')::date $$;

-- 書ける人か（雇用区分が社員）。ランクは見ない。
create or replace function is_report_writer(p_person uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select exists (
    select 1 from employment_history e
    where e.person_id = p_person and e.kind = 'employee' and e.end_on is null
  );
$$;
grant execute on function dr_jst_today(), is_report_writer(uuid) to authenticated;

-- -------------------------------------------------------------
-- 1. 設定（会社ごと）
-- -------------------------------------------------------------
create table if not exists daily_report_settings (
  tenant_id            uuid primary key references tenants(id) on delete restrict,
  started_on           date,                       -- 日報を始めた日（提出率の起点。null=まだ数えない）
  deadline_hour        integer not null default 25, -- 締切（25=翌日1時・JST）
  backfill_days        integer not null default 7,  -- 何日前まで書ける/休み登録できる
  yleague_start_date   date,                        -- Yリーグ第1期の始まり（null=期を出さない）
  yleague_period_months integer not null default 4,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now()
);
comment on table daily_report_settings is '日報の会社ごと設定（締切・後から提出の日数・起点・Yリーグの期）';

-- 会社を作ったら設定行を自動で作る＋既存会社に用意
create or replace function dr_ensure_settings_for_tenant()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  insert into daily_report_settings (tenant_id) values (new.id) on conflict (tenant_id) do nothing;
  return new;
end $$;
drop trigger if exists trg_tenant_dr_settings on tenants;
create trigger trg_tenant_dr_settings after insert on tenants
  for each row execute function dr_ensure_settings_for_tenant();
insert into daily_report_settings (tenant_id) select id from tenants on conflict (tenant_id) do nothing;

-- -------------------------------------------------------------
-- 2. ひな形の項目（消さず active=false にできる）
-- -------------------------------------------------------------
create table if not exists daily_report_items (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null references tenants(id) on delete restrict,
  item_key      text not null,                        -- 'good' / 'improve' / 'tomorrow' / 任意
  label         text not null,
  input_type    text not null default 'textarea' check (input_type in ('text','textarea')),
  required      boolean not null default false,
  required_if_low boolean not null default false,     -- 営業クオリティ2以下のとき必須（改善用）
  sort_order    integer not null default 0,
  min_rank_sort integer,                               -- どのランク(sort_order)以上で出すか。null=全員
  active        boolean not null default true,         -- 使わない=false（消さない）
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
comment on table daily_report_items is '日報のひな形の項目。消さず active=false にできる。min_rank_sort=どのランク以上で出すか(null=全員)';
create index if not exists idx_dri_tenant on daily_report_items (tenant_id, sort_order);

-- 全員共通の3項目（営業クオリティは日報の列。ここは文章の3つ）を会社ごとに用意
create or replace function dr_seed_items_for_tenant(p_tenant uuid)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  insert into daily_report_items (tenant_id, item_key, label, input_type, required, required_if_low, sort_order, min_rank_sort)
  select p_tenant, v.k, v.l, 'textarea', v.req, v.rlow, v.so, null
  from (values
    ('good','良かったこと', false, false, 1),
    ('improve','改善すること', false, true, 2),
    ('tomorrow','明日やること', false, false, 3)
  ) as v(k,l,req,rlow,so)
  where not exists (select 1 from daily_report_items i where i.tenant_id=p_tenant and i.item_key=v.k);
end $$;
create or replace function dr_ensure_items_for_tenant()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin perform dr_seed_items_for_tenant(new.id); return new; end $$;
drop trigger if exists trg_tenant_dr_items on tenants;
create trigger trg_tenant_dr_items after insert on tenants
  for each row execute function dr_ensure_items_for_tenant();
do $$ declare t record; begin for t in select id from tenants loop perform dr_seed_items_for_tenant(t.id); end loop; end $$;

-- -------------------------------------------------------------
-- 3. 休みの登録
-- -------------------------------------------------------------
create table if not exists daily_report_days_off (
  id         uuid primary key default gen_random_uuid(),
  tenant_id  uuid not null references tenants(id) on delete restrict,
  person_id  uuid not null references people(id)  on delete restrict,
  off_date   date not null,
  created_by uuid references people(id),
  created_at timestamptz not null default now(),
  unique (tenant_id, person_id, off_date)
);
comment on table daily_report_days_off is '休みの登録（書くべき日から外す）。後から提出と同じ日数まで・誰がいつ登録したか記録';

-- -------------------------------------------------------------
-- 4. 日報（1人1日1件）
-- -------------------------------------------------------------
create table if not exists daily_reports (
  id                uuid primary key default gen_random_uuid(),
  tenant_id         uuid not null references tenants(id) on delete restrict,
  person_id         uuid not null references people(id)  on delete restrict,
  store_id          uuid references stores(id)           on delete restrict,
  report_date       date not null,
  status            text not null default 'draft' check (status in ('draft','submitted')),
  quality           integer check (quality between 1 and 5),
  on_time           boolean,                 -- 純提出か（初回提出時に確定・あとで締切を変えても不変）
  first_submitted_at timestamptz,            -- 初めて出した時刻
  last_edited_at    timestamptz,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  unique (tenant_id, person_id, report_date)
);
comment on table daily_reports is '日報（1人1日1件）。on_time=純提出かを初回提出時に確定して保存。日報は消せない';
create index if not exists idx_dr_person on daily_reports (tenant_id, person_id, report_date);
create index if not exists idx_dr_store  on daily_reports (tenant_id, store_id, report_date);

-- 答え（項目ごと）
create table if not exists daily_report_answers (
  id         uuid primary key default gen_random_uuid(),
  report_id  uuid not null references daily_reports(id)      on delete restrict,
  item_id    uuid not null references daily_report_items(id) on delete restrict,
  value_text text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (report_id, item_id)
);
comment on table daily_report_answers is '日報の答え（ひな形の項目ごと）。項目は消えないので過去の答えはつながったまま残る';

-- 直した記録（営業クオリティ＋全答えを丸ごと）
create table if not exists daily_report_revisions (
  id         uuid primary key default gen_random_uuid(),
  report_id  uuid not null references daily_reports(id) on delete restrict,
  edited_by  uuid references people(id),
  edited_at  timestamptz not null default now(),
  snapshot   jsonb not null                 -- {status,quality,answers:[{item_id,value}...]} の丸ごと（直す前）
);
comment on table daily_report_revisions is '日報を直した記録。直す前の営業クオリティと全答えを丸ごと残す';

-- コメント・既読
create table if not exists daily_report_comments (
  id         uuid primary key default gen_random_uuid(),
  tenant_id  uuid not null references tenants(id)        on delete restrict,
  report_id  uuid not null references daily_reports(id)  on delete restrict,
  author_person_id uuid not null references people(id)   on delete restrict,
  body       text not null,
  created_at timestamptz not null default now()
);
create index if not exists idx_drc_report on daily_report_comments (report_id, created_at);

create table if not exists daily_report_reads (
  report_id uuid not null references daily_reports(id) on delete restrict,
  reader_person_id uuid not null references people(id) on delete restrict,
  read_at   timestamptz not null default now(),
  primary key (report_id, reader_person_id)
);
comment on table daily_report_reads is '日報の既読（誰が開いたか）。書いた本人は誰が読んだか分かる';

-- -------------------------------------------------------------
-- 5. 書く・休みの登録（ルールを DB で守るため関数経由）
-- -------------------------------------------------------------
-- 締切の時刻（JSTの instant）
create or replace function dr_deadline(p_tenant uuid, p_date date)
returns timestamptz language sql stable security definer set search_path = public, pg_temp as $$
  select (p_date::timestamp + (interval '1 hour' * coalesce((select deadline_hour from daily_report_settings where tenant_id=p_tenant),25)))
         at time zone 'Asia/Tokyo';
$$;

-- 日報を保存（下書き or 提出）。1人1日1件・本人だけ・窓の中だけ・休みの日は不可・2以下は改善必須。
create or replace function save_daily_report(
  p_report_date date,
  p_quality integer,
  p_answers jsonb,          -- {"<item_id>":"値", ...}
  p_submit boolean
) returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_person uuid := current_person_id();
  v_tenant uuid := current_tenant_id();
  v_backfill int; v_started date; v_today date := dr_jst_today();
  v_store uuid; v_report daily_reports%rowtype; v_rid uuid;
  v_improve_item uuid; v_improve_val text;
  k text; v text;
begin
  if v_person is null or not is_report_writer(v_person) then raise exception '日報を書けるのは社員だけです'; end if;
  select backfill_days, started_on into v_backfill, v_started from daily_report_settings where tenant_id=v_tenant;
  v_backfill := coalesce(v_backfill,7);
  -- 窓：未来はダメ／今日からbackfill日前まで／起点より前はダメ
  if p_report_date > v_today then raise exception '未来の日付には書けません'; end if;
  if p_report_date < v_today - v_backfill then raise exception '% 日より前は書けません', v_backfill; end if;
  if v_started is not null and p_report_date < v_started then raise exception '日報の開始日より前は書けません'; end if;
  -- 休みの日は書けない
  if exists (select 1 from daily_report_days_off where tenant_id=v_tenant and person_id=v_person and off_date=p_report_date) then
    raise exception 'この日は休みに登録されています'; end if;
  -- 2以下で提出するなら「改善すること」必須
  if p_submit and p_quality is not null and p_quality <= 2 then
    select id into v_improve_item from daily_report_items where tenant_id=v_tenant and item_key='improve' and active limit 1;
    v_improve_val := p_answers->>(v_improve_item::text);
    if v_improve_item is not null and coalesce(btrim(v_improve_val),'')='' then
      raise exception '営業クオリティが2以下のときは「改善すること」を書いてください'; end if;
  end if;
  -- 現在の所属店舗
  select store_id into v_store from assignments
   where person_id=v_person and store_id is not null and end_on is null
   order by case when assignment_type='primary' then 0 else 1 end limit 1;

  select * into v_report from daily_reports where tenant_id=v_tenant and person_id=v_person and report_date=p_report_date;
  if v_report.id is null then
    insert into daily_reports (tenant_id, person_id, store_id, report_date, status, quality, last_edited_at)
      values (v_tenant, v_person, v_store, p_report_date, case when p_submit then 'submitted' else 'draft' end, p_quality, now())
      returning id into v_rid;
  else
    v_rid := v_report.id;
    -- すでに提出済みを直すなら、直す前を丸ごと記録
    if v_report.status='submitted' then
      insert into daily_report_revisions (report_id, edited_by, snapshot)
      values (v_rid, v_person, jsonb_build_object(
        'status', v_report.status, 'quality', v_report.quality,
        'answers', coalesce((select jsonb_agg(jsonb_build_object('item_id',a.item_id,'value',a.value_text)) from daily_report_answers a where a.report_id=v_rid),'[]'::jsonb)));
    end if;
    update daily_reports set
      quality = p_quality,
      store_id = coalesce(v_store, store_id),
      status = case when p_submit then 'submitted' else status end,
      last_edited_at = now(),
      updated_at = now()
    where id=v_rid;
  end if;

  -- 初めて提出するときだけ：純提出(on_time)を確定して保存（以後は不変）
  if p_submit and v_report.first_submitted_at is null and (v_report.id is null or v_report.first_submitted_at is null) then
    update daily_reports set first_submitted_at = now(),
      on_time = (now() <= dr_deadline(v_tenant, p_report_date))
    where id=v_rid and first_submitted_at is null;
  end if;

  -- 答えを保存（項目ごと upsert）
  if p_answers is not null then
    for k, v in select * from jsonb_each_text(p_answers) loop
      if exists (select 1 from daily_report_items i where i.id=k::uuid and i.tenant_id=v_tenant) then
        insert into daily_report_answers (report_id, item_id, value_text) values (v_rid, k::uuid, v)
        on conflict (report_id, item_id) do update set value_text=excluded.value_text, updated_at=now();
      end if;
    end loop;
  end if;
  return v_rid;
end $$;
revoke execute on function save_daily_report(date,integer,jsonb,boolean) from public, anon;
grant execute on function save_daily_report(date,integer,jsonb,boolean) to authenticated;

-- 休みの登録（本人・窓の中・誰がいつを記録）。すでに日報がある日は休みにできない。
create or replace function register_day_off(p_date date, p_on boolean)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare v_person uuid := current_person_id(); v_tenant uuid := current_tenant_id();
        v_backfill int; v_today date := dr_jst_today();
begin
  if v_person is null or not is_report_writer(v_person) then raise exception '社員だけが使えます'; end if;
  select coalesce(backfill_days,7) into v_backfill from daily_report_settings where tenant_id=v_tenant;
  if p_on then
    if p_date > v_today then raise exception '未来は登録できません'; end if;
    if p_date < v_today - v_backfill then raise exception '% 日より前は登録できません', v_backfill; end if;
    if exists (select 1 from daily_reports where tenant_id=v_tenant and person_id=v_person and report_date=p_date and status='submitted') then
      raise exception 'この日はすでに日報を出しています'; end if;
    insert into daily_report_days_off (tenant_id, person_id, off_date, created_by)
      values (v_tenant, v_person, p_date, v_person) on conflict (tenant_id,person_id,off_date) do nothing;
  else
    delete from daily_report_days_off where tenant_id=v_tenant and person_id=v_person and off_date=p_date;
  end if;
end $$;
revoke execute on function register_day_off(date,boolean) from public, anon;
grant execute on function register_day_off(date,boolean) to authenticated;

-- -------------------------------------------------------------
-- 6. 提出率（関数で計算・画面で全件数えない）
--    書くべき日 ＝ 起点以降・今日まで・所属があり・休みでない日
--    純 ＝ そのうち on_time の日報がある日 ／ 結果 ＝ 提出済みの日報がある日
-- -------------------------------------------------------------
create or replace function daily_report_rates(p_person uuid, p_from date, p_to date)
returns table (should_days int, pure_days int, result_days int) language sql stable security definer set search_path = public, pg_temp as $$
  -- 見てよい人の分だけ返す（本人 or 店長=自店/エリア長=担当/本部=全員）。それ以外は0行。
  with s as (select started_on from daily_report_settings where tenant_id=current_tenant_id()),
  days as (
    select d::date as d
    from generate_series(greatest(p_from, coalesce((select started_on from s), p_from)),
                         least(p_to, dr_jst_today()), interval '1 day') g(d)
  ),
  should as (
    select dd.d from days dd
    where exists (
      select 1 from assignments a where a.person_id=p_person and a.store_id is not null
        and a.start_on <= dd.d and (a.end_on is null or a.end_on >= dd.d))
    and not exists (
      select 1 from daily_report_days_off o where o.person_id=p_person and o.off_date=dd.d and o.tenant_id=current_tenant_id())
  )
  select
    (select count(*) from should)::int,
    (select count(*) from should sh join daily_reports r on r.person_id=p_person and r.report_date=sh.d and r.tenant_id=current_tenant_id() and r.on_time is true)::int,
    (select count(*) from should sh join daily_reports r on r.person_id=p_person and r.report_date=sh.d and r.tenant_id=current_tenant_id() and r.status='submitted')::int
  where (p_person = current_person_id() or can_see_person(p_person));
$$;
grant execute on function daily_report_rates(uuid,date,date) to authenticated;

-- 範囲ぶんの提出率を1クエリで（本部=全社/エリア長=担当/店長=自店・見てよい社員だけ）
create or replace function daily_report_rates_scope(p_from date, p_to date, p_store uuid default null)
returns table (person_id uuid, display_name text, store_name text, should_days int, pure_days int, result_days int)
language sql stable security definer set search_path = public, pg_temp as $$
  with days as (
    select d::date as d from generate_series(
      greatest(p_from, coalesce((select started_on from daily_report_settings where tenant_id=current_tenant_id()), p_from)),
      least(p_to, dr_jst_today()), interval '1 day') g(d)
  ),
  ppl as (
    select distinct on (p.id) p.id, p.display_name, s.name as store_name
    from people p
    join employment_history e on e.person_id=p.id and e.kind='employee' and e.end_on is null
    join assignments a on a.person_id=p.id and a.store_id is not null and a.end_on is null
    join stores s on s.id=a.store_id
    where p.tenant_id=current_tenant_id() and p.employment_status<>'resigned'
      and can_see_person(p.id) and (p_store is null or a.store_id=p_store)
    order by p.id, case when a.assignment_type='primary' then 0 else 1 end
  ),
  should as (
    select pp.id pid, dd.d
    from ppl pp cross join days dd
    where exists (select 1 from assignments a where a.person_id=pp.id and a.store_id is not null and a.start_on<=dd.d and (a.end_on is null or a.end_on>=dd.d))
      and not exists (select 1 from daily_report_days_off o where o.person_id=pp.id and o.off_date=dd.d and o.tenant_id=current_tenant_id())
  )
  select pp.id, pp.display_name, pp.store_name,
    (select count(*) from should sh where sh.pid=pp.id)::int,
    (select count(*) from should sh join daily_reports r on r.person_id=pp.id and r.report_date=sh.d and r.tenant_id=current_tenant_id() and r.on_time is true where sh.pid=pp.id)::int,
    (select count(*) from should sh join daily_reports r on r.person_id=pp.id and r.report_date=sh.d and r.tenant_id=current_tenant_id() and r.status='submitted' where sh.pid=pp.id)::int
  from ppl pp
  order by pp.store_name nulls last, pp.display_name;
$$;
grant execute on function daily_report_rates_scope(date,date,uuid) to authenticated;

-- ある日に「まだ出ていない」社員（書くべきなのに提出なし・見てよい範囲だけ）
create or replace function daily_report_not_submitted(p_date date, p_store uuid default null)
returns table (person_id uuid, display_name text, store_name text)
language sql stable security definer set search_path = public, pg_temp as $$
  select distinct on (p.id) p.id, p.display_name, s.name
  from people p
  join employment_history e on e.person_id=p.id and e.kind='employee' and e.end_on is null
  join assignments a on a.person_id=p.id and a.store_id is not null and a.end_on is null and a.start_on<=p_date
  join stores s on s.id=a.store_id
  where p.tenant_id=current_tenant_id() and p.employment_status<>'resigned'
    and can_see_person(p.id) and (p_store is null or a.store_id=p_store)
    and p_date >= coalesce((select started_on from daily_report_settings where tenant_id=current_tenant_id()), p_date)
    and not exists (select 1 from daily_report_days_off o where o.person_id=p.id and o.off_date=p_date and o.tenant_id=current_tenant_id())
    and not exists (select 1 from daily_reports r where r.person_id=p.id and r.report_date=p_date and r.tenant_id=current_tenant_id() and r.status='submitted')
  order by p.id, s.name;
$$;
grant execute on function daily_report_not_submitted(date,uuid) to authenticated;

-- -------------------------------------------------------------
-- 7. RLS
-- -------------------------------------------------------------
alter table daily_report_settings   enable row level security;
alter table daily_report_items       enable row level security;
alter table daily_report_days_off    enable row level security;
alter table daily_reports            enable row level security;
alter table daily_report_answers     enable row level security;
alter table daily_report_revisions   enable row level security;
alter table daily_report_comments    enable row level security;
alter table daily_report_reads       enable row level security;

-- 冪等のため既存ポリシーを落としてから作る
drop policy if exists drs_sel on daily_report_settings;
drop policy if exists drs_upd on daily_report_settings;
drop policy if exists dri_sel on daily_report_items;
drop policy if exists dri_ins on daily_report_items;
drop policy if exists dri_upd on daily_report_items;
drop policy if exists dro_sel on daily_report_days_off;
drop policy if exists dr_sel  on daily_reports;
drop policy if exists dra_sel on daily_report_answers;
drop policy if exists drv_sel on daily_report_revisions;
drop policy if exists drc_sel on daily_report_comments;
drop policy if exists drc_ins on daily_report_comments;
drop policy if exists drc_del on daily_report_comments;
drop policy if exists drr_sel on daily_report_reads;
drop policy if exists drr_ins on daily_report_reads;

-- 設定：会社の人は読める・変更は本部(MAS)のみ
create policy drs_sel on daily_report_settings for select to authenticated using (tenant_id = current_tenant_id());
create policy drs_upd on daily_report_settings for update to authenticated using (tenant_id=current_tenant_id() and is_mas()) with check (tenant_id=current_tenant_id() and is_mas());

-- ひな形：会社の人は読める・変更は本部のみ（消さず active 切替）
create policy dri_sel on daily_report_items for select to authenticated using (tenant_id = current_tenant_id());
create policy dri_ins on daily_report_items for insert to authenticated with check (tenant_id=current_tenant_id() and is_mas());
create policy dri_upd on daily_report_items for update to authenticated using (tenant_id=current_tenant_id() and is_mas()) with check (tenant_id=current_tenant_id() and is_mas());

-- 休み：本人と、見てよい管理者(店長/エリア長/本部)が読める。書き込みは register_day_off 経由のみ（直接ポリシー無し）
create policy dro_sel on daily_report_days_off for select to authenticated
  using (tenant_id=current_tenant_id() and (person_id=current_person_id() or can_see_person(person_id)));

-- 日報：本人と、見てよい管理者が読める。書き込みは save_daily_report 経由のみ（直接ポリシー無し＝消せない・直接書けない）
create policy dr_sel on daily_reports for select to authenticated
  using (tenant_id=current_tenant_id() and (person_id=current_person_id() or can_see_person(person_id)));

-- 答え：その日報が読めるなら読める。書き込みは関数経由のみ
create policy dra_sel on daily_report_answers for select to authenticated
  using (exists (select 1 from daily_reports r where r.id=report_id));

-- 直した記録：その日報が読めるなら読める（作成は関数経由のみ）
create policy drv_sel on daily_report_revisions for select to authenticated
  using (exists (select 1 from daily_reports r where r.id=report_id));

-- コメント：読める人が読める・書ける。消すのは書いた本人か本部
create policy drc_sel on daily_report_comments for select to authenticated
  using (tenant_id=current_tenant_id() and exists (select 1 from daily_reports r where r.id=report_id));
create policy drc_ins on daily_report_comments for insert to authenticated
  with check (tenant_id=current_tenant_id() and author_person_id=current_person_id()
    and exists (select 1 from daily_reports r where r.id=report_id));
create policy drc_del on daily_report_comments for delete to authenticated
  using (tenant_id=current_tenant_id() and (author_person_id=current_person_id() or is_mas()));

-- 既読：その日報が読めるなら、自分の既読を付けられる・読める
create policy drr_sel on daily_report_reads for select to authenticated
  using (exists (select 1 from daily_reports r where r.id=report_id));
create policy drr_ins on daily_report_reads for insert to authenticated
  with check (reader_person_id=current_person_id() and exists (select 1 from daily_reports r where r.id=report_id));


-- ===== 20261203100000_daily_report_worked_store.sql =====
-- =============================================================
-- DO'reS — 日報 v1 追加（代表 2026-12-03）
--  ① 記入欄に「働いた店舗」を入れる（助っ人など、所属と違う店で働いた日も記録できる）。
--     save_daily_report に p_store_id を足す（指定が無ければ今までどおり所属店）。
--  ② 記入欄に「業務内容」を足す（全員共通の項目）。
--  ③ 「働いた店舗」の担当（店長=その店/エリア長=その店のエリア/本部）は、
--     所属が違っても その社員の日報を読めるようにする（dr_sel に can_see_store を足す）。
--  ・適用済みは触らず、この新しい1本で足す。冪等。
-- =============================================================

-- ① 働いた店舗の選択肢（社員が選べるよう、自社の店を返す。所属以外も選べる）
create or replace function daily_report_stores()
returns table (id uuid, name text) language sql stable security definer set search_path = public, pg_temp as $$
  select s.id, s.name from stores s
  where s.tenant_id = current_tenant_id() and s.status <> 'closed'
  order by s.name;
$$;
grant execute on function daily_report_stores() to authenticated;

-- ② 業務内容を全員共通に足す（既存の会社に・新しい会社はseed関数で）
create or replace function dr_seed_items_for_tenant(p_tenant uuid)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  insert into daily_report_items (tenant_id, item_key, label, input_type, required, required_if_low, sort_order, min_rank_sort)
  select p_tenant, v.k, v.l, v.ty, v.req, v.rlow, v.so, null
  from (values
    ('work','業務内容','textarea', false, false, 0),
    ('good','良かったこと','textarea', false, false, 1),
    ('improve','改善すること','textarea', false, true, 2),
    ('tomorrow','明日やること','textarea', false, false, 3)
  ) as v(k,l,ty,req,rlow,so)
  where not exists (select 1 from daily_report_items i where i.tenant_id=p_tenant and i.item_key=v.k);
end $$;
do $$ declare t record; begin for t in select id from tenants loop perform dr_seed_items_for_tenant(t.id); end loop; end $$;

-- ① 書く関数を作り直し（p_store_id を追加・指定が無ければ所属店）。旧4引数は落とす。
drop function if exists save_daily_report(date, integer, jsonb, boolean);
create or replace function save_daily_report(
  p_report_date date,
  p_quality integer,
  p_answers jsonb,
  p_submit boolean,
  p_store_id uuid default null
) returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_person uuid := current_person_id();
  v_tenant uuid := current_tenant_id();
  v_backfill int; v_started date; v_today date := dr_jst_today();
  v_store uuid; v_report daily_reports%rowtype; v_rid uuid;
  v_improve_item uuid; v_improve_val text;
  k text; v text;
begin
  if v_person is null or not is_report_writer(v_person) then raise exception '日報を書けるのは社員だけです'; end if;
  select backfill_days, started_on into v_backfill, v_started from daily_report_settings where tenant_id=v_tenant;
  v_backfill := coalesce(v_backfill,7);
  if p_report_date > v_today then raise exception '未来の日付には書けません'; end if;
  if p_report_date < v_today - v_backfill then raise exception '% 日より前は書けません', v_backfill; end if;
  if v_started is not null and p_report_date < v_started then raise exception '日報の開始日より前は書けません'; end if;
  if exists (select 1 from daily_report_days_off where tenant_id=v_tenant and person_id=v_person and off_date=p_report_date) then
    raise exception 'この日は休みに登録されています'; end if;
  if p_submit and p_quality is not null and p_quality <= 2 then
    select id into v_improve_item from daily_report_items where tenant_id=v_tenant and item_key='improve' and active limit 1;
    v_improve_val := p_answers->>(v_improve_item::text);
    if v_improve_item is not null and coalesce(btrim(v_improve_val),'')='' then
      raise exception '営業クオリティが2以下のときは「改善すること」を書いてください'; end if;
  end if;
  -- 働いた店舗：指定があれば自社の店だけ採用、無ければ所属店
  if p_store_id is not null and exists (select 1 from stores where id=p_store_id and tenant_id=v_tenant) then
    v_store := p_store_id;
  else
    select store_id into v_store from assignments
     where person_id=v_person and store_id is not null and end_on is null
     order by case when assignment_type='primary' then 0 else 1 end limit 1;
  end if;

  select * into v_report from daily_reports where tenant_id=v_tenant and person_id=v_person and report_date=p_report_date;
  if v_report.id is null then
    insert into daily_reports (tenant_id, person_id, store_id, report_date, status, quality, last_edited_at)
      values (v_tenant, v_person, v_store, p_report_date, case when p_submit then 'submitted' else 'draft' end, p_quality, now())
      returning id into v_rid;
  else
    v_rid := v_report.id;
    if v_report.status='submitted' then
      insert into daily_report_revisions (report_id, edited_by, snapshot)
      values (v_rid, v_person, jsonb_build_object(
        'status', v_report.status, 'quality', v_report.quality, 'store_id', v_report.store_id,
        'answers', coalesce((select jsonb_agg(jsonb_build_object('item_id',a.item_id,'value',a.value_text)) from daily_report_answers a where a.report_id=v_rid),'[]'::jsonb)));
    end if;
    update daily_reports set
      quality = p_quality,
      store_id = v_store,
      status = case when p_submit then 'submitted' else status end,
      last_edited_at = now(), updated_at = now()
    where id=v_rid;
  end if;

  if p_submit and (v_report.id is null or v_report.first_submitted_at is null) then
    update daily_reports set first_submitted_at = now(),
      on_time = (now() <= dr_deadline(v_tenant, p_report_date))
    where id=v_rid and first_submitted_at is null;
  end if;

  if p_answers is not null then
    for k, v in select * from jsonb_each_text(p_answers) loop
      if exists (select 1 from daily_report_items i where i.id=k::uuid and i.tenant_id=v_tenant) then
        insert into daily_report_answers (report_id, item_id, value_text) values (v_rid, k::uuid, v)
        on conflict (report_id, item_id) do update set value_text=excluded.value_text, updated_at=now();
      end if;
    end loop;
  end if;
  return v_rid;
end $$;
revoke execute on function save_daily_report(date,integer,jsonb,boolean,uuid) from public, anon;
grant execute on function save_daily_report(date,integer,jsonb,boolean,uuid) to authenticated;

-- 「その店の担当（管理職）」か＝is_mas / 店長(その店) / エリア長(その店のエリア) / FC(自社FC店)。
--   ※ 一般社員・アルバイトの「自分の所属店」は含めない（can_see_store との違い）。
create or replace function manages_store(p_store_id uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select
    is_mas()
    or exists (select 1 from role_grants g
       where g.person_id=current_person_id() and g.role='LEA' and g.scope='store'
         and g.scope_id=p_store_id and g.start_on<=current_date and g.end_on is null)
    or exists (select 1 from role_grants g join stores s on s.id=p_store_id
       where g.person_id=current_person_id() and g.role='AREA' and g.scope='area'
         and g.scope_id=s.area_id and g.start_on<=current_date and g.end_on is null)
    or exists (select 1 from role_grants g join stores s on s.id=p_store_id
       where g.person_id=current_person_id() and g.role='FC' and g.scope='company'
         and g.scope_id=s.company_id and s.operation_type='fc' and g.start_on<=current_date and g.end_on is null);
$$;
grant execute on function manages_store(uuid) to authenticated;

-- ③ 読む範囲を広げる：本人／見てよい人（所属）／働いた店舗の担当（管理職）
drop policy if exists dr_sel on daily_reports;
create policy dr_sel on daily_reports for select to authenticated
  using (tenant_id=current_tenant_id() and (person_id=current_person_id() or can_see_person(person_id) or (store_id is not null and manages_store(store_id))));


-- ===== 20261204090000_tasks.sql =====
-- =============================================================
-- DO'reS — タスク v1（指示書 2026-12-03 / STEP0 代表確定）
--  正本：yellow-brain 06_system/feature-reviews/tasks.md、代表決定(2026-12-03)
--  要点：
--   ・タスクは4種類：個人 / 店舗 / 部署 / 全店一斉。
--   ・作れる人：店舗=店長以上(manages_store) / 部署=部署の責任者or本部 / 一斉=本部(MAS)だけ / 個人=社員本人（担当は社員）。
--   ・見える範囲（代表確定）：
--       店舗タスク … その店の担当(店長/エリア長/本部) ＋ その店の社員（アルバイトは見られない）
--       部署タスク … 本部 ＋ その部署の責任者 ＋ その部署の社員
--       個人タスク … 担当本人・作成者 ＋ 人を見られる人(can_see_person＝本部/担当エリア/自店の社員の管理者)
--       一斉タスク … 本部は全店。各店の担当・社員は自店の分。アルバイトは見られない。
--   ・チェックリスト（小さな手順）・期限の延長は理由必須で記録・完了は誰がいつ＋期限内か(on_time)を凍結。
--   ・一斉は店ごとに完了を押す（誰が・いつ・任意で完了写真）。本部は全店の完了/未完了を見られる。
--   ・消さない：delete ポリシーを作らない。書く/直す/完了/延長/部署登録は関数経由だけ（直接 insert/update/delete 不可）。
--   ・完了率（期限内に終えた割合）を関数で返す（個人・店舗）。KPI組込みは関数を用意するだけ。
--   ・将来の準備（代表確定）：source_meeting_id（ミーティング発の空欄）/ source_notice_id（お知らせ発）/ 通知の相手を決める関数。
--  機能key=tasks（既に features に登録済み・yellow は hidden のまま）。
--  時刻は日本時間(JST)で判定。既存の dr_jst_today() を使う。適用済みは触らず、この1本で足す。冪等。
-- =============================================================

-- -------------------------------------------------------------
-- 0. 部署に「並び順」を足す ＋ 部署の責任者 department_leads
-- -------------------------------------------------------------
alter table departments add column if not exists sort_order integer not null default 0;

create table if not exists department_leads (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null references tenants(id)     on delete restrict default current_tenant_id(),
  department_id uuid not null references departments(id) on delete restrict,
  person_id     uuid not null references people(id)      on delete restrict,
  start_on      date not null default current_date,
  end_on        date,
  created_at    timestamptz not null default now()
);
comment on table department_leads is '部署の責任者（本部がDO''reS画面で登録。複数可・履歴で残す。end_on 空＝現任）';
create index if not exists idx_deptlead_dept on department_leads (tenant_id, department_id);
create index if not exists idx_deptlead_person on department_leads (tenant_id, person_id);

-- -------------------------------------------------------------
-- 1. 表（※関数が参照するので先に作る）
-- -------------------------------------------------------------
create table if not exists tasks (
  id                 uuid primary key default gen_random_uuid(),
  tenant_id          uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  kind               text not null check (kind in ('personal','store','department','broadcast')),
  title              text not null,
  body               text,
  due_on             date,
  status             text not null default 'todo' check (status in ('todo','doing','done')),
  assignee_person_id uuid references people(id)      on delete restrict,
  store_id           uuid references stores(id)      on delete restrict,
  department_id      uuid references departments(id) on delete restrict,
  created_by         uuid references people(id)      on delete set null,
  completed_at       timestamptz,
  completed_by       uuid references people(id)      on delete set null,
  completed_on_time  boolean,
  source_meeting_id  uuid,                                    -- 将来：どのミーティングで生まれたか（今は空欄）
  source_notice_id   uuid references notices(id)     on delete set null,  -- お知らせ発の一斉タスク
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  constraint tasks_target_ck check (
       (kind='store'      and store_id is not null and department_id is null)
    or (kind='department' and department_id is not null and store_id is null)
    or (kind='personal'   and store_id is null and department_id is null and assignee_person_id is not null)
    or (kind='broadcast'  and store_id is null and department_id is null and assignee_person_id is null)
  )
);
comment on table tasks is 'タスク（個人/店舗/部署/一斉）。消せない。書く/直すは関数経由だけ。一斉の完了は task_targets で店ごとに持つ';
create index if not exists idx_tasks_tenant     on tasks (tenant_id);
create index if not exists idx_tasks_assignee   on tasks (tenant_id, assignee_person_id);
create index if not exists idx_tasks_store       on tasks (tenant_id, store_id);
create index if not exists idx_tasks_department  on tasks (tenant_id, department_id);
create index if not exists idx_tasks_due         on tasks (tenant_id, due_on);
drop trigger if exists trg_tasks_updated on tasks;
create trigger trg_tasks_updated before update on tasks for each row execute function set_updated_at();

create table if not exists task_checklist_items (
  id         uuid primary key default gen_random_uuid(),
  tenant_id  uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  task_id    uuid not null references tasks(id)   on delete restrict,
  label      text not null,
  done       boolean not null default false,
  done_at    timestamptz,
  done_by    uuid references people(id) on delete set null,
  sort_order integer not null default 0,
  created_at timestamptz not null default now()
);
comment on table task_checklist_items is 'タスクの中の小さな手順（チェックリスト）。どこまで進んだか分かる';
create index if not exists idx_tcl_task on task_checklist_items (task_id, sort_order);

create table if not exists task_targets (
  id                uuid primary key default gen_random_uuid(),
  tenant_id         uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  task_id           uuid not null references tasks(id)   on delete restrict,
  store_id          uuid not null references stores(id)  on delete restrict,
  status            text not null default 'todo' check (status in ('todo','done')),
  completed_at      timestamptz,
  completed_by      uuid references people(id) on delete set null,
  completed_on_time boolean,
  photo_path        text,                                  -- 完了写真（Storage: task-photos）。任意
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  unique (task_id, store_id)
);
comment on table task_targets is '一斉タスクの店ごとの完了。誰が・いつ押したか・任意で完了写真';
create index if not exists idx_ttg_task  on task_targets (task_id);
create index if not exists idx_ttg_store on task_targets (tenant_id, store_id);
drop trigger if exists trg_task_targets_updated on task_targets;
create trigger trg_task_targets_updated before update on task_targets for each row execute function set_updated_at();

create table if not exists task_extensions (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  task_id     uuid not null references tasks(id)   on delete restrict,
  from_due    date,
  to_due      date,
  reason      text not null,
  extended_by uuid references people(id) on delete set null,
  at          timestamptz not null default now()
);
comment on table task_extensions is '期限の延長の記録（理由を一言必須）。延長した人・いつ';
create index if not exists idx_text_task on task_extensions (task_id, at);

-- -------------------------------------------------------------
-- 2. 判定関数（security definer・anon不可）
-- -------------------------------------------------------------
-- タスクを使える人か（社員。本部は常に可）
create or replace function can_use_tasks()
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select is_mas() or exists (
    select 1 from employment_history e
    where e.person_id = current_person_id() and e.kind='employee' and e.end_on is null);
$$;

-- その人が「現在 社員」か（担当にできるのは社員だけ＝アルバイトにタスクは振らない）
create or replace function is_employee_now(p_person uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select exists (
    select 1 from employment_history e
    where e.person_id = p_person and e.kind='employee' and e.end_on is null);
$$;

-- その店に「社員として現在所属」しているか（アルバイトの自店は含めない＝店舗タスクの閲覧用）
create or replace function works_store_as_employee(p_store uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select exists (
    select 1 from assignments a
    join employment_history e on e.person_id=a.person_id and e.kind='employee' and e.end_on is null
    where a.person_id=current_person_id() and a.store_id=p_store
      and a.start_on<=current_date and a.end_on is null);
$$;

-- その部署に現在所属しているか（部署タスクの閲覧用）
create or replace function works_dept_as_member(p_dept uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select exists (
    select 1 from assignments a
    where a.person_id=current_person_id() and a.department_id=p_dept
      and a.start_on<=current_date and a.end_on is null);
$$;

-- その部署の責任者か（本部は常に可）
create or replace function is_department_lead(p_dept uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select is_mas() or exists (
    select 1 from department_leads dl
    where dl.person_id=current_person_id() and dl.department_id=p_dept
      and dl.start_on<=current_date and dl.end_on is null);
$$;

-- 一斉タスクが、その人の担当/所属する店の分として見えるか（RLSの相互参照を避けるため definer）
create or replace function broadcast_store_visible(p_task uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select exists (
    select 1 from task_targets tt
    where tt.task_id=p_task and (manages_store(tt.store_id) or works_store_as_employee(tt.store_id)));
$$;

-- そのタスクを直せる人か（本部 / 作成者 / 担当 / 店舗=管理職 / 部署=責任者）
create or replace function can_edit_task(p_task uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select exists (
    select 1 from tasks t
    where t.id=p_task and t.tenant_id=current_tenant_id() and (
      is_mas() or t.created_by=current_person_id() or t.assignee_person_id=current_person_id()
      or (t.kind='store' and manages_store(t.store_id))
      or (t.kind='department' and is_department_lead(t.department_id))
      or (t.kind='broadcast' and is_mas())
    ));
$$;

grant execute on function can_use_tasks(), is_employee_now(uuid), works_store_as_employee(uuid),
  works_dept_as_member(uuid), is_department_lead(uuid), broadcast_store_visible(uuid), can_edit_task(uuid)
  to authenticated;

-- -------------------------------------------------------------
-- 3. 書く・直す・完了・延長（ルールをDBで守るため関数経由）
-- -------------------------------------------------------------
-- タスクを作る。種類ごとに「作れる人」を関数内で必ず確認する。
--   p_checklist … ["手順1","手順2"] の形。p_target_stores … 一斉の対象店（null＝自社の開いている全店）
create or replace function create_task(
  p_kind text,
  p_title text,
  p_body text default null,
  p_due date default null,
  p_assignee uuid default null,
  p_store uuid default null,
  p_department uuid default null,
  p_checklist jsonb default '[]'::jsonb,
  p_target_stores uuid[] default null,
  p_source_meeting uuid default null,
  p_source_notice uuid default null
) returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_me uuid := current_person_id();
  v_tenant uuid := current_tenant_id();
  v_assignee uuid := p_assignee;
  v_id uuid; v_label text; v_i int := 0; v_s uuid;
begin
  if v_me is null or not can_use_tasks() then raise exception 'タスクを使えるのは社員です'; end if;
  if coalesce(btrim(p_title),'')='' then raise exception 'タイトルを入れてください'; end if;

  if p_kind='personal' then
    v_assignee := coalesce(v_assignee, v_me);
    if not is_employee_now(v_assignee) then raise exception '担当にできるのは社員です'; end if;
  elsif p_kind='store' then
    if p_store is null or not exists (select 1 from stores where id=p_store and tenant_id=v_tenant) then raise exception '店舗を指定してください'; end if;
    if not manages_store(p_store) then raise exception '店舗タスクを作れるのは店長以上です'; end if;
    if v_assignee is not null and not is_employee_now(v_assignee) then raise exception '担当にできるのは社員です'; end if;
  elsif p_kind='department' then
    if p_department is null or not exists (select 1 from departments where id=p_department and tenant_id=v_tenant) then raise exception '部署を指定してください'; end if;
    if not is_department_lead(p_department) then raise exception '部署タスクを作れるのは部署の責任者か本部です'; end if;
    if v_assignee is not null and not is_employee_now(v_assignee) then raise exception '担当にできるのは社員です'; end if;
  elsif p_kind='broadcast' then
    if not is_mas() then raise exception '全店一斉タスクを作れるのは本部だけです'; end if;
    v_assignee := null;
  else
    raise exception 'タスクの種類が不正です';
  end if;

  insert into tasks (tenant_id, kind, title, body, due_on, assignee_person_id, store_id, department_id,
                     created_by, source_meeting_id, source_notice_id)
  values (v_tenant, p_kind, btrim(p_title), nullif(btrim(coalesce(p_body,'')),''), p_due,
          case when p_kind='broadcast' then null else v_assignee end,
          case when p_kind='store' then p_store else null end,
          case when p_kind='department' then p_department else null end,
          v_me, p_source_meeting, p_source_notice)
  returning id into v_id;

  -- 一斉：対象店に未完了の行を用意（指定なしは自社の閉店以外すべて）
  if p_kind='broadcast' then
    if p_target_stores is null or array_length(p_target_stores,1) is null then
      insert into task_targets (tenant_id, task_id, store_id)
        select v_tenant, v_id, s.id from stores s where s.tenant_id=v_tenant and s.status<>'closed';
    else
      foreach v_s in array p_target_stores loop
        if exists (select 1 from stores where id=v_s and tenant_id=v_tenant) then
          insert into task_targets (tenant_id, task_id, store_id) values (v_tenant, v_id, v_s)
          on conflict (task_id, store_id) do nothing;
        end if;
      end loop;
    end if;
  end if;

  -- チェックリスト
  if p_checklist is not null then
    for v_label in select jsonb_array_elements_text(p_checklist) loop
      if coalesce(btrim(v_label),'')<>'' then
        insert into task_checklist_items (tenant_id, task_id, label, sort_order) values (v_tenant, v_id, btrim(v_label), v_i);
        v_i := v_i + 1;
      end if;
    end loop;
  end if;

  return v_id;
end $$;
revoke execute on function create_task(text,text,text,date,uuid,uuid,uuid,jsonb,uuid[],uuid,uuid) from public, anon;
grant execute on function create_task(text,text,text,date,uuid,uuid,uuid,jsonb,uuid[],uuid,uuid) to authenticated;

-- タイトル・メモ・担当を直す（直せる人だけ）
create or replace function update_task(p_task uuid, p_title text, p_body text, p_assignee uuid default null)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare v_kind text;
begin
  if not can_edit_task(p_task) then raise exception 'このタスクを直せません'; end if;
  select kind into v_kind from tasks where id=p_task;
  if coalesce(btrim(p_title),'')='' then raise exception 'タイトルを入れてください'; end if;
  if p_assignee is not null and not is_employee_now(p_assignee) then raise exception '担当にできるのは社員です'; end if;
  update tasks set
    title = btrim(p_title),
    body = nullif(btrim(coalesce(p_body,'')),''),
    assignee_person_id = case when v_kind='broadcast' then null else coalesce(p_assignee, assignee_person_id) end,
    updated_at = now()
  where id=p_task;
end $$;
revoke execute on function update_task(uuid,text,text,uuid) from public, anon;
grant execute on function update_task(uuid,text,text,uuid) to authenticated;

-- 状態（未着手/進行中/完了）を変える。完了にしたとき 誰が・いつ・期限内か を初回だけ凍結。
--   一斉は店ごとなので対象外（complete_store_target を使う）。
create or replace function set_task_status(p_task uuid, p_status text)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare v_t tasks%rowtype;
begin
  if p_status not in ('todo','doing','done') then raise exception '状態が不正です'; end if;
  if not can_edit_task(p_task) then raise exception 'このタスクを直せません'; end if;
  select * into v_t from tasks where id=p_task;
  if v_t.kind='broadcast' then raise exception '一斉タスクは店ごとに完了します'; end if;
  if p_status='done' and v_t.completed_at is null then
    update tasks set status='done',
      completed_at=now(), completed_by=current_person_id(),
      completed_on_time = (v_t.due_on is null or dr_jst_today() <= v_t.due_on),
      updated_at=now()
    where id=p_task;
  else
    update tasks set status=p_status, updated_at=now() where id=p_task;
  end if;
end $$;
revoke execute on function set_task_status(uuid,text) from public, anon;
grant execute on function set_task_status(uuid,text) to authenticated;

-- 期限の延長（理由必須・記録を残す）
create or replace function extend_task_due(p_task uuid, p_new_due date, p_reason text)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare v_old date;
begin
  if not can_edit_task(p_task) then raise exception 'このタスクを直せません'; end if;
  if coalesce(btrim(p_reason),'')='' then raise exception '延長の理由を一言書いてください'; end if;
  select due_on into v_old from tasks where id=p_task;
  insert into task_extensions (tenant_id, task_id, from_due, to_due, reason, extended_by)
    values (current_tenant_id(), p_task, v_old, p_new_due, btrim(p_reason), current_person_id());
  update tasks set due_on=p_new_due, updated_at=now() where id=p_task;
end $$;
revoke execute on function extend_task_due(uuid,date,text) from public, anon;
grant execute on function extend_task_due(uuid,date,text) to authenticated;

-- チェックリスト：足す・チェックを付け外し（直せる人だけ）
create or replace function add_checklist_item(p_task uuid, p_label text)
returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare v_id uuid; v_next int;
begin
  if not can_edit_task(p_task) then raise exception 'このタスクを直せません'; end if;
  if coalesce(btrim(p_label),'')='' then raise exception '手順を入れてください'; end if;
  select coalesce(max(sort_order)+1,0) into v_next from task_checklist_items where task_id=p_task;
  insert into task_checklist_items (tenant_id, task_id, label, sort_order)
    values (current_tenant_id(), p_task, btrim(p_label), v_next) returning id into v_id;
  return v_id;
end $$;
revoke execute on function add_checklist_item(uuid,text) from public, anon;
grant execute on function add_checklist_item(uuid,text) to authenticated;

create or replace function toggle_checklist_item(p_item uuid, p_done boolean)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare v_task uuid;
begin
  select task_id into v_task from task_checklist_items where id=p_item;
  if v_task is null then raise exception '手順が見つかりません'; end if;
  if not can_edit_task(v_task) then raise exception 'このタスクを直せません'; end if;
  update task_checklist_items set done=p_done,
    done_at = case when p_done then now() else null end,
    done_by = case when p_done then current_person_id() else null end
  where id=p_item;
end $$;
revoke execute on function toggle_checklist_item(uuid,boolean) from public, anon;
grant execute on function toggle_checklist_item(uuid,boolean) to authenticated;

-- 一斉タスク：店ごとの完了を押す（その店の管理職だけ）。誰が・いつ・期限内か・任意で写真。
create or replace function complete_store_target(p_task uuid, p_store uuid, p_done boolean, p_photo_path text default null)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare v_due date;
begin
  if not exists (select 1 from tasks where id=p_task and kind='broadcast' and tenant_id=current_tenant_id()) then
    raise exception '一斉タスクが見つかりません'; end if;
  if not manages_store(p_store) then raise exception 'この店の完了を押せるのは店長以上です'; end if;
  if not exists (select 1 from task_targets where task_id=p_task and store_id=p_store) then
    raise exception 'この店は対象ではありません'; end if;
  select due_on into v_due from tasks where id=p_task;
  if p_done then
    update task_targets set status='done', completed_at=now(), completed_by=current_person_id(),
      completed_on_time=(v_due is null or dr_jst_today()<=v_due),
      photo_path=coalesce(nullif(btrim(coalesce(p_photo_path,'')),''), photo_path), updated_at=now()
    where task_id=p_task and store_id=p_store;
  else
    update task_targets set status='todo', completed_at=null, completed_by=null, completed_on_time=null, updated_at=now()
    where task_id=p_task and store_id=p_store;
  end if;
end $$;
revoke execute on function complete_store_target(uuid,uuid,boolean,text) from public, anon;
grant execute on function complete_store_target(uuid,uuid,boolean,text) to authenticated;

-- -------------------------------------------------------------
-- 4. 部署の登録（本部がDO'reS画面で）
-- -------------------------------------------------------------
create or replace function register_department(p_name text, p_sort integer default 0)
returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare v_id uuid;
begin
  if not is_mas() then raise exception '部署を登録できるのは本部だけです'; end if;
  if coalesce(btrim(p_name),'')='' then raise exception '部署名を入れてください'; end if;
  insert into departments (tenant_id, name, sort_order) values (current_tenant_id(), btrim(p_name), coalesce(p_sort,0))
    returning id into v_id;
  return v_id;
end $$;
revoke execute on function register_department(text,integer) from public, anon;
grant execute on function register_department(text,integer) to authenticated;

create or replace function rename_department(p_dept uuid, p_name text, p_sort integer default null)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not is_mas() then raise exception '部署を直せるのは本部だけです'; end if;
  if coalesce(btrim(p_name),'')='' then raise exception '部署名を入れてください'; end if;
  update departments set name=btrim(p_name), sort_order=coalesce(p_sort, sort_order), updated_at=now()
    where id=p_dept and tenant_id=current_tenant_id();
end $$;
revoke execute on function rename_department(uuid,text,integer) from public, anon;
grant execute on function rename_department(uuid,text,integer) to authenticated;

create or replace function set_department_lead(p_dept uuid, p_person uuid, p_on boolean)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not is_mas() then raise exception '部署の責任者を変えられるのは本部だけです'; end if;
  if not exists (select 1 from departments where id=p_dept and tenant_id=current_tenant_id()) then raise exception '部署が見つかりません'; end if;
  if p_on then
    if not exists (select 1 from department_leads where department_id=p_dept and person_id=p_person and end_on is null) then
      insert into department_leads (tenant_id, department_id, person_id) values (current_tenant_id(), p_dept, p_person);
    end if;
  else
    update department_leads set end_on=current_date where department_id=p_dept and person_id=p_person and end_on is null;
  end if;
end $$;
revoke execute on function set_department_lead(uuid,uuid,boolean) from public, anon;
grant execute on function set_department_lead(uuid,uuid,boolean) to authenticated;

-- -------------------------------------------------------------
-- 5. 完了率（期限内に終えた割合）＋ 通知の相手を決める関数（送らない・計画だけ）
-- -------------------------------------------------------------
-- 個人：担当の、期限が範囲に入るタスク（個人/店舗/部署）。見てよい人の分だけ。
create or replace function task_rate_person(p_person uuid, p_from date, p_to date)
returns table (total int, done int, on_time int) language sql stable security definer set search_path = public, pg_temp as $$
  select
    count(*)::int,
    count(*) filter (where t.status='done')::int,
    count(*) filter (where t.status='done' and t.completed_on_time is true)::int
  from tasks t
  where t.tenant_id=current_tenant_id() and t.assignee_person_id=p_person
    and t.kind in ('personal','store','department')
    and t.due_on is not null and t.due_on between p_from and p_to
    and (p_person=current_person_id() or can_see_person(p_person));
$$;
grant execute on function task_rate_person(uuid,date,date) to authenticated;

-- 店舗：その店の店舗タスク＋その店にあてた一斉タスクの完了率。見てよい店だけ。
create or replace function task_rate_store(p_store uuid, p_from date, p_to date)
returns table (total int, done int, on_time int) language sql stable security definer set search_path = public, pg_temp as $$
  with mine as (
    -- 店舗タスク
    select t.status='done' as done, (t.status='done' and t.completed_on_time is true) as ontime
    from tasks t where t.tenant_id=current_tenant_id() and t.kind='store' and t.store_id=p_store
      and t.due_on is not null and t.due_on between p_from and p_to
    union all
    -- その店にあてた一斉タスク（親の期限で数える）
    select tt.status='done', (tt.status='done' and tt.completed_on_time is true)
    from task_targets tt join tasks t on t.id=tt.task_id
    where tt.store_id=p_store and t.tenant_id=current_tenant_id() and t.kind='broadcast'
      and t.due_on is not null and t.due_on between p_from and p_to
  )
  select count(*)::int, count(*) filter (where done)::int, count(*) filter (where ontime)::int
  from mine where can_see_store(p_store);
$$;
grant execute on function task_rate_store(uuid,date,date) to authenticated;

-- 通知の相手を決める（送らない・計画だけ）。段階 due_soon(前日/当日) / overdue(過ぎた) / overdue3(3日超)。
--   個人/店舗/部署の、担当のいるタスク向け。本人＋（過ぎたら作成者）＋（3日超ならエリア長・部署責任者）。
create or replace function task_notify_plan(p_task uuid)
returns table (person_id uuid, stage text, role_label text)
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v_t tasks%rowtype; v_today date := dr_jst_today(); v_stage text;
begin
  select * into v_t from tasks where id=p_task and tenant_id=current_tenant_id();
  if v_t.id is null or v_t.due_on is null or v_t.status='done' or v_t.kind='broadcast' then return; end if;
  if v_t.due_on < v_today - 3 then v_stage := 'overdue3';
  elsif v_t.due_on < v_today then v_stage := 'overdue';
  elsif v_t.due_on <= v_today + 1 then v_stage := 'due_soon';
  else return; end if;

  -- 本人（担当）
  if v_t.assignee_person_id is not null then
    person_id := v_t.assignee_person_id; stage := v_stage; role_label := '本人'; return next;
  end if;
  -- 過ぎた以降：振った人（作成者）
  if v_stage in ('overdue','overdue3') and v_t.created_by is not null and v_t.created_by <> coalesce(v_t.assignee_person_id,'00000000-0000-0000-0000-000000000000') then
    person_id := v_t.created_by; stage := v_stage; role_label := '振った人'; return next;
  end if;
  -- 3日超：エリア長（店舗タスク）・部署責任者（部署タスク）
  if v_stage='overdue3' then
    if v_t.kind='store' and v_t.store_id is not null then
      return query select g.person_id, 'overdue3'::text, 'エリア長'::text
        from role_grants g join stores s on s.id=v_t.store_id
        where g.role='AREA' and g.scope='area' and g.scope_id=s.area_id and g.start_on<=current_date and g.end_on is null and g.tenant_id=current_tenant_id();
    elsif v_t.kind='department' and v_t.department_id is not null then
      return query select dl.person_id, 'overdue3'::text, '部署責任者'::text
        from department_leads dl where dl.department_id=v_t.department_id and dl.end_on is null and dl.tenant_id=current_tenant_id();
    end if;
  end if;
  return;
end $$;
grant execute on function task_notify_plan(uuid) to authenticated;

-- -------------------------------------------------------------
-- 6. RLS（読むだけ。書き込みは関数経由のみ＝直接 insert/update/delete 不可・消せない）
-- -------------------------------------------------------------
alter table tasks                 enable row level security;
alter table task_checklist_items  enable row level security;
alter table task_targets          enable row level security;
alter table task_extensions       enable row level security;
alter table department_leads      enable row level security;

drop policy if exists tasks_sel on tasks;
drop policy if exists tcl_sel on task_checklist_items;
drop policy if exists ttg_sel on task_targets;
drop policy if exists text_sel on task_extensions;
drop policy if exists deptlead_sel on department_leads;

-- タスク：種類ごとの見える範囲（代表確定）
create policy tasks_sel on tasks for select to authenticated using (
  tenant_id=current_tenant_id() and (
    is_mas()
    or (kind='personal'   and (assignee_person_id=current_person_id() or created_by=current_person_id() or can_see_person(assignee_person_id)))
    or (kind='store'      and (manages_store(store_id) or works_store_as_employee(store_id) or assignee_person_id=current_person_id() or created_by=current_person_id()))
    or (kind='department' and (is_department_lead(department_id) or works_dept_as_member(department_id) or assignee_person_id=current_person_id() or created_by=current_person_id()))
    or (kind='broadcast'  and broadcast_store_visible(tasks.id))
  )
);

-- 子表：親タスクが見えるなら見える（親の RLS が範囲を決める）
create policy tcl_sel  on task_checklist_items for select to authenticated
  using (exists (select 1 from tasks t where t.id=task_checklist_items.task_id));
create policy ttg_sel  on task_targets for select to authenticated
  using (exists (select 1 from tasks t where t.id=task_targets.task_id));
create policy text_sel on task_extensions for select to authenticated
  using (exists (select 1 from tasks t where t.id=task_extensions.task_id));

-- 部署の責任者：自社の人は読める（登録・変更は set_department_lead 関数経由のみ）
create policy deptlead_sel on department_leads for select to authenticated
  using (tenant_id=current_tenant_id());

-- -------------------------------------------------------------
-- 7. 完了写真の置き場（Storage: task-photos・非公開・会社ごとにパスで分ける）
--    パスの約束：<tenant_id>/<task_id>/<store_id>/<ファイル>。読めるのは同じ会社の人だけ。
-- -------------------------------------------------------------
insert into storage.buckets (id, name, public) values ('task-photos','task-photos',false)
on conflict (id) do nothing;

drop policy if exists task_photos_sel on storage.objects;
drop policy if exists task_photos_ins on storage.objects;
create policy task_photos_sel on storage.objects for select to authenticated
  using (bucket_id='task-photos' and name like current_tenant_id()::text || '/%');
create policy task_photos_ins on storage.objects for insert to authenticated
  with check (bucket_id='task-photos' and name like current_tenant_id()::text || '/%' and can_use_tasks());


-- ===== 20261204100000_feature_stage_done.sql =====
-- =============================================================
-- DO'reS — 機能カタログの「段階」を実態に合わせる（2026-12-04）
--  ・タスク(tasks) v1 が完成したので stage=done（完成）・層 DOING に。
--  ・日報(daily_report) も v1 稼働中なので done に揃える。
--  ・これはカタログ(features)の表示（計画中/開発中/テスト中/完成）だけ。
--    会社ごとの「使える/準備中/出さない」(tenant_features)は変えない＝yellow は hidden のまま。
--  ・冪等（何度流しても同じ）。
-- =============================================================
update features set stage='done', layer='DOING', current_version='v1.0'
  where key in ('tasks','daily_report');


-- ===== 20261205090000_task_photos_visibility.sql =====
-- =============================================================
-- DO'reS — 完了写真の読み取りを「その一斉タスクを見てよい人だけ」に絞る（2026-12-05）
--  これまで：task-photos は「同じ会社なら誰でも」読めた（tenant プレフィックスだけ）。
--  これから：パス <tenant_id>/<task_id>/<store_id>/… の task_id を見て、
--            その一斉タスクが自分に見えるとき（本部 or 担当/所属する店がある）だけ読める。
--  ・読む(select)だけを絞る。書く(insert)は従来どおり（complete_store_target で店長以上のみ）。
--  ・冪等（何度流しても同じ）。
-- =============================================================

-- パスの2番目(task_id)の一斉タスクが、呼び出した人に見えるか。
-- RLS の相互参照を避けるため security definer（tasks を直接読む）。
create or replace function task_photo_visible(p_name text)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select exists (
    select 1 from tasks t
    where t.kind = 'broadcast'
      and t.tenant_id = current_tenant_id()
      and t.id = (
        case when split_part(p_name, '/', 2) ~ '^[0-9a-fA-F-]{36}$'
             then split_part(p_name, '/', 2)::uuid end)
      and (is_mas() or broadcast_store_visible(t.id))
  );
$$;
grant execute on function task_photo_visible(text) to authenticated;

-- 読み取りポリシーを差し替え（会社プレフィックスは安いフィルタとして残す）
drop policy if exists task_photos_sel on storage.objects;
create policy task_photos_sel on storage.objects for select to authenticated
  using (
    bucket_id = 'task-photos'
    and name like current_tenant_id()::text || '/%'
    and task_photo_visible(name)
  );


-- ===== 20261205100000_calendar.sql =====
-- =============================================================
-- DO'reS — カレンダー v1（指示書 2026-12-05 / STEP0 代表確定）
--  正本：yellow-brain 06_system/feature-reviews/calendar.md（4. 代表の答え / 5. 新しい形）
--  STEP0 代表確定（2026-12-05）：
--   ・予定を作れるのは 本部(MAS) だけ。
--   ・対象(見える範囲)は「見るたび判定」＝異動に自動追従。
--     ただし 出欠の集計 と 提出期限→タスク化 は、その操作時点の対象者を固定（抜け落ち防止）。
--   ・Notion の予定は移さない（DO'reS に入れ直す）。
--   ・「知らせ(通知)」の準備関数は今回は入れない。
--  要点（タスク v1 と同じ思想）：
--   ・見える範囲は RLS、書くのは関数経由だけ（直接 insert/update/delete 不可）。予定は消せない。
--   ・対象：全員/店/エリア/部署/役職/ランク/個人 を複数行(OR)で。
--   ・役職の「以上」：MAS≧AREA≧LEA≧MEM。PART/FC は「以上」に混ぜず、指定時だけ対象。
--   ・アルバイト：全員/店/エリア/部署 の対象には含む。役職/ランクは条件一致者だけ。
--   ・繰り返しは「ひな形＋例外(override)」。1回だけ変更・中止はその回だけ。
--   ・資料ファイルは Storage(calendar-files)・会社ごと・予定を見てよい人だけ読める（タスク写真と同じ絞り）。
--   ・スマホ連携(iCal)：本人の購読URLは“ハッシュだけ”保存・止める/作り直し可・退職/停止で無効。
--  機能key=calendar（features に登録済み・yellow は hidden のまま＝tenant_features は触らない）。
--  時刻判定は日本時間：既存 dr_jst_today() を使う。冪等。
-- =============================================================

-- -------------------------------------------------------------
-- 1. 表（※関数が参照するので先に作る）
-- -------------------------------------------------------------

-- 予定の種類と色（会社ごと・本部が増やせる）
create table if not exists calendar_event_types (
  id         uuid primary key default gen_random_uuid(),
  tenant_id  uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  name       text not null,
  color      text not null default '#64748b',   -- 表示色（hex）
  sort_order integer not null default 0,
  is_active  boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
comment on table calendar_event_types is '予定の種類と色（会社ごと・本部が増やせる）。消さず is_active で止める';
create index if not exists idx_caltype_tenant on calendar_event_types (tenant_id, sort_order);
drop trigger if exists trg_caltype_updated on calendar_event_types;
create trigger trg_caltype_updated before update on calendar_event_types for each row execute function set_updated_at();

-- 予定の本体（消せない）
create table if not exists calendar_events (
  id                 uuid primary key default gen_random_uuid(),
  tenant_id          uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  type_id            uuid references calendar_event_types(id) on delete restrict,
  title              text not null,
  body               text,                                   -- メモ
  location_text      text,                                   -- 場所（表示用）
  location_url       text,                                   -- 地図を開くリンク
  meeting_url        text,                                   -- オンライン会議URL
  starts_at          timestamptz not null,
  ends_at            timestamptz,
  all_day            boolean not null default false,
  status             text not null default 'scheduled' check (status in ('scheduled','changed','cancelled')),
  take_attendance    boolean not null default false,
  -- 繰り返し（ひな形）。freq=none は単発
  recur_freq         text not null default 'none' check (recur_freq in ('none','weekly','monthly')),
  recur_interval     integer not null default 1,             -- N週/Nか月ごと
  recur_weekday      integer check (recur_weekday between 0 and 6),   -- 毎週：曜日(0=日)
  recur_monthday     integer check (recur_monthday between 1 and 31), -- 毎月：◯日
  recur_nth          integer check (recur_nth between -1 and 5),      -- 毎月：第◯（-1=最終）
  recur_month_weekday integer check (recur_month_weekday between 0 and 6), -- 毎月：第◯[曜日]
  recur_until        date,                                   -- いつまで繰り返すか
  recur_count        integer,                                -- 何回繰り返すか
  meeting_note_id    uuid,                                   -- 将来：ミーティングノートへのつなぎ（今は空）
  created_by         uuid references people(id) on delete set null,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now()
);
comment on table calendar_events is 'カレンダーの予定（ひな形）。消せない。書く/直すは関数経由だけ。繰り返しの例外は calendar_overrides';
create index if not exists idx_calev_tenant on calendar_events (tenant_id, starts_at);
drop trigger if exists trg_calev_updated on calendar_events;
create trigger trg_calev_updated before update on calendar_events for each row execute function set_updated_at();

-- 対象（1予定に複数行＝OR）
create table if not exists calendar_targets (
  id         uuid primary key default gen_random_uuid(),
  tenant_id  uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  event_id   uuid not null references calendar_events(id) on delete restrict,
  kind       text not null check (kind in ('all','store','area','department','role','rank','person')),
  ref_id     uuid,                                           -- store/area/department/person/rank の対象ID
  role_code  text check (role_code in ('MAS','AREA','LEA','MEM','PART','FC')),
  at_least   boolean not null default false,                 -- 役職/ランクの「以上」
  created_at timestamptz not null default now()
);
comment on table calendar_targets is '予定の対象（全員/店/エリア/部署/役職/ランク/個人。複数行はOR）。見るたび判定に使う';
create index if not exists idx_caltgt_event on calendar_targets (event_id);

-- 繰り返しの例外（その回だけ変更・中止）
create table if not exists calendar_overrides (
  id               uuid primary key default gen_random_uuid(),
  tenant_id        uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  event_id         uuid not null references calendar_events(id) on delete restrict,
  occurrence_date  date not null,                            -- 例外にするその回（JSTの開始日）
  cancelled        boolean not null default false,
  new_starts_at    timestamptz,
  new_ends_at      timestamptz,
  new_location_text text,
  new_location_url  text,
  new_meeting_url   text,
  note             text,
  changed_by       uuid references people(id) on delete set null,
  changed_at       timestamptz not null default now(),
  unique (event_id, occurrence_date)
);
comment on table calendar_overrides is '繰り返しの例外。その回だけ日時/場所を変える・中止する';
create index if not exists idx_calovr_event on calendar_overrides (event_id, occurrence_date);

-- 出欠（回ごと・人ごと。未応答＝「まだ」）
create table if not exists calendar_attendance (
  id              uuid primary key default gen_random_uuid(),
  tenant_id       uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  event_id        uuid not null references calendar_events(id) on delete restrict,
  occurrence_date date not null,
  person_id       uuid not null references people(id) on delete restrict,
  status          text not null check (status in ('yes','no')),
  reason          text,
  responded_at    timestamptz not null default now(),
  unique (event_id, occurrence_date, person_id)
);
comment on table calendar_attendance is '出欠（出る/出ない＋理由任意）。行が無い＝まだ';
create index if not exists idx_calatt_event on calendar_attendance (event_id, occurrence_date);

-- 資料（ファイル or リンク）
create table if not exists calendar_attachments (
  id           uuid primary key default gen_random_uuid(),
  tenant_id    uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  event_id     uuid not null references calendar_events(id) on delete restrict,
  kind         text not null check (kind in ('file','link')),
  title        text not null,
  url          text,                                         -- link のとき
  storage_path text,                                         -- file のとき（calendar-files 内）
  created_by   uuid references people(id) on delete set null,
  created_at   timestamptz not null default now()
);
comment on table calendar_attachments is '予定の資料。file は Storage(calendar-files)・予定を見てよい人だけ読める';
create index if not exists idx_calatt2_event on calendar_attachments (event_id);

-- 変更の記録（いつ・誰が・何を）
create table if not exists calendar_changes (
  id              uuid primary key default gen_random_uuid(),
  tenant_id       uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  event_id        uuid not null references calendar_events(id) on delete restrict,
  occurrence_date date,                                      -- null=ひな形全体の変更
  field           text not null,
  detail          text,
  changed_by      uuid references people(id) on delete set null,
  at              timestamptz not null default now()
);
comment on table calendar_changes is '予定の変更・中止の記録';
create index if not exists idx_calchg_event on calendar_changes (event_id, at);

-- 提出期限→タスクのつながり（二度押しでも重複しない）
create table if not exists calendar_event_tasks (
  id              uuid primary key default gen_random_uuid(),
  tenant_id       uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  event_id        uuid not null references calendar_events(id) on delete restrict,
  occurrence_date date not null,
  person_id       uuid not null references people(id) on delete restrict,
  task_id         uuid not null references tasks(id) on delete restrict,
  created_at      timestamptz not null default now(),
  unique (event_id, occurrence_date, person_id)
);
comment on table calendar_event_tasks is '予定の回×対象者→作った個人タスク。重複作成を防ぐ';
create index if not exists idx_calevtask_event on calendar_event_tasks (event_id, occurrence_date);

-- スマホ連携（iCal）：本人ごとの購読URL。元の値は保存せずハッシュだけ
create table if not exists calendar_ical_tokens (
  id           uuid primary key default gen_random_uuid(),
  tenant_id    uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  person_id    uuid not null references people(id) on delete restrict,
  token_hash   text not null unique,                         -- sha256(raw) の16進。生値は保存しない
  created_at   timestamptz not null default now(),
  revoked_at   timestamptz,
  last_used_at timestamptz
);
comment on table calendar_ical_tokens is 'iCal購読URLの鍵（ハッシュのみ）。止める=revoked_at、作り直し=新規発行で旧を無効';
create index if not exists idx_calical_person on calendar_ical_tokens (tenant_id, person_id);

-- タスクに「どの予定から生まれたか」を足す
alter table tasks add column if not exists source_event_id uuid references calendar_events(id) on delete set null;

-- -------------------------------------------------------------
-- 2. 判定関数（security definer・anon不可）
-- -------------------------------------------------------------

-- 役職のはしご（大きいほど上位）。PART/FC は 0（「以上」には混ぜない）
create or replace function role_rank(p_role text)
returns integer language sql immutable as $$
  select case p_role when 'MAS' then 4 when 'AREA' then 3 when 'LEA' then 2 when 'MEM' then 1 else 0 end;
$$;

-- カレンダーを作れる人（STEP0：本部(MAS)だけ）
create or replace function can_manage_calendar()
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select is_mas();
$$;

-- その人の最新ランクの並び順（小さいほど下位。無ければ null）
create or replace function person_rank_sort(p_person uuid)
returns integer language sql stable security definer set search_path = public, pg_temp as $$
  select r.sort_order
  from rank_history rh join ranks r on r.id=rh.rank_id
  where rh.person_id=p_person
  order by rh.achieved_on desc, rh.created_at desc
  limit 1;
$$;

-- その予定が「今ログインしている人」に見えるか（本部/作成者/対象いずれか）。見るたび判定。
create or replace function calendar_event_visible(p_event uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select is_mas()
    or exists (select 1 from calendar_events e where e.id=p_event and e.created_by=current_person_id())
    or exists (
      select 1 from calendar_targets t where t.event_id=p_event and (
        t.kind='all'
        or (t.kind='person' and t.ref_id=current_person_id())
        or (t.kind='store' and exists (
              select 1 from assignments a where a.person_id=current_person_id() and a.store_id=t.ref_id
                and a.start_on<=current_date and (a.end_on is null or a.end_on>=current_date)))
        or (t.kind='area' and exists (
              select 1 from assignments a join stores s on s.id=a.store_id
              where a.person_id=current_person_id() and s.area_id=t.ref_id
                and a.start_on<=current_date and (a.end_on is null or a.end_on>=current_date)))
        or (t.kind='department' and exists (
              select 1 from assignments a where a.person_id=current_person_id() and a.department_id=t.ref_id
                and a.start_on<=current_date and (a.end_on is null or a.end_on>=current_date)))
        or (t.kind='role' and exists (
              select 1 from role_grants g where g.person_id=current_person_id()
                and g.start_on<=current_date and (g.end_on is null or g.end_on>=current_date)
                and ((t.at_least and role_rank(g.role) >= role_rank(t.role_code)) or (not t.at_least and g.role=t.role_code))))
        or (t.kind='rank' and exists (
              select 1 from ranks tr
              where tr.id=t.ref_id and person_rank_sort(current_person_id()) is not null
                and ((t.at_least and person_rank_sort(current_person_id()) >= tr.sort_order)
                     or (not t.at_least and person_rank_sort(current_person_id()) = tr.sort_order))))
      )
    );
$$;

-- その予定の対象者（在籍中の人）。本部/作成者だけが呼べる（出欠一覧・タスク化で使う＝その時点で固定）。
create or replace function calendar_target_people(p_event uuid)
returns setof uuid language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if not (can_manage_calendar() or exists (select 1 from calendar_events e where e.id=p_event and e.created_by=current_person_id())) then
    raise exception '対象者の一覧を見られるのは本部か作成者だけです';
  end if;
  return query
    select p.id from people p
    where p.tenant_id=current_tenant_id() and p.employment_status<>'resigned'
      and exists (
        select 1 from calendar_targets t where t.event_id=p_event and (
          t.kind='all'
          or (t.kind='person' and t.ref_id=p.id)
          or (t.kind='store' and exists (select 1 from assignments a where a.person_id=p.id and a.store_id=t.ref_id and a.start_on<=current_date and (a.end_on is null or a.end_on>=current_date)))
          or (t.kind='area' and exists (select 1 from assignments a join stores s on s.id=a.store_id where a.person_id=p.id and s.area_id=t.ref_id and a.start_on<=current_date and (a.end_on is null or a.end_on>=current_date)))
          or (t.kind='department' and exists (select 1 from assignments a where a.person_id=p.id and a.department_id=t.ref_id and a.start_on<=current_date and (a.end_on is null or a.end_on>=current_date)))
          or (t.kind='role' and exists (select 1 from role_grants g where g.person_id=p.id and g.start_on<=current_date and (g.end_on is null or g.end_on>=current_date) and ((t.at_least and role_rank(g.role)>=role_rank(t.role_code)) or (not t.at_least and g.role=t.role_code))))
          or (t.kind='rank' and exists (select 1 from ranks tr where tr.id=t.ref_id and person_rank_sort(p.id) is not null and ((t.at_least and person_rank_sort(p.id)>=tr.sort_order) or (not t.at_least and person_rank_sort(p.id)=tr.sort_order))))
        )
      );
end $$;

-- その予定の資料ファイルを読めるか（Storage用）。パス <tenant>/<event>/… の event を見てよい人だけ。
create or replace function calendar_file_visible(p_name text)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select exists (
    select 1 from calendar_events e
    where e.tenant_id=current_tenant_id()
      and e.id = (case when split_part(p_name,'/',2) ~ '^[0-9a-fA-F-]{36}$' then split_part(p_name,'/',2)::uuid end)
      and calendar_event_visible(e.id)
  );
$$;

grant execute on function role_rank(text), can_manage_calendar(), person_rank_sort(uuid),
  calendar_event_visible(uuid), calendar_target_people(uuid), calendar_file_visible(text) to authenticated;

-- -------------------------------------------------------------
-- 3. 種類と色（本部が足す・止める。読むのは全員）
-- -------------------------------------------------------------
-- 既定の種類をまだ無ければ入れる（本部が最初に開いたとき）
create or replace function calendar_seed_default_types()
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare v_tenant uuid := current_tenant_id();
begin
  if not can_manage_calendar() then raise exception '予定の種類を用意できるのは本部だけです'; end if;
  if exists (select 1 from calendar_event_types where tenant_id=v_tenant) then return; end if;
  insert into calendar_event_types (tenant_id, name, color, sort_order) values
    (v_tenant,'会社行事','#2563eb',1),
    (v_tenant,'ミーティング','#059669',2),
    (v_tenant,'提出期限','#dc2626',3),
    (v_tenant,'研修','#7c3aed',4),
    (v_tenant,'店舗イベント','#d97706',5),
    (v_tenant,'新店オープン','#db2777',6);
end $$;
revoke execute on function calendar_seed_default_types() from public, anon;
grant execute on function calendar_seed_default_types() to authenticated;

create or replace function add_event_type(p_name text, p_color text default '#64748b')
returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare v_id uuid; v_n int;
begin
  if not can_manage_calendar() then raise exception '予定の種類を足せるのは本部だけです'; end if;
  if coalesce(btrim(p_name),'')='' then raise exception '名前を入れてください'; end if;
  select coalesce(max(sort_order),0)+1 into v_n from calendar_event_types where tenant_id=current_tenant_id();
  insert into calendar_event_types (tenant_id, name, color, sort_order)
    values (current_tenant_id(), btrim(p_name), coalesce(nullif(btrim(p_color),''),'#64748b'), v_n)
    returning id into v_id;
  return v_id;
end $$;
revoke execute on function add_event_type(text,text) from public, anon;
grant execute on function add_event_type(text,text) to authenticated;

create or replace function update_event_type(p_type uuid, p_name text, p_color text, p_active boolean default true)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not can_manage_calendar() then raise exception '予定の種類を直せるのは本部だけです'; end if;
  update calendar_event_types set
    name = coalesce(nullif(btrim(p_name),''), name),
    color = coalesce(nullif(btrim(p_color),''), color),
    is_active = p_active, updated_at = now()
  where id=p_type and tenant_id=current_tenant_id();
end $$;
revoke execute on function update_event_type(uuid,text,text,boolean) from public, anon;
grant execute on function update_event_type(uuid,text,text,boolean) to authenticated;

-- -------------------------------------------------------------
-- 4. 予定を作る・直す・中止する・例外（本部だけ・関数経由）
-- -------------------------------------------------------------
-- 対象(jsonb配列)を入れ直す内部処理
create or replace function calendar_apply_targets(p_event uuid, p_targets jsonb)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare v jsonb; v_kind text; v_ref uuid; v_role text; v_least boolean;
begin
  delete from calendar_targets where event_id=p_event;
  if p_targets is null then return; end if;
  for v in select jsonb_array_elements(p_targets) loop
    v_kind := v->>'kind';
    v_ref  := nullif(v->>'ref_id','')::uuid;
    v_role := nullif(v->>'role_code','');
    v_least := coalesce((v->>'at_least')::boolean, false);
    if v_kind not in ('all','store','area','department','role','rank','person') then raise exception '対象の種類が不正です: %', v_kind; end if;
    if v_kind in ('store','area','department','person','rank') and v_ref is null then raise exception '対象(%)のIDがありません', v_kind; end if;
    if v_kind='role' and v_role is null then raise exception '役職の対象がありません'; end if;
    insert into calendar_targets (tenant_id, event_id, kind, ref_id, role_code, at_least)
      values (current_tenant_id(), p_event, v_kind, v_ref, v_role, v_least);
  end loop;
end $$;

create or replace function create_event(
  p_type uuid,
  p_title text,
  p_starts timestamptz,
  p_ends timestamptz default null,
  p_all_day boolean default false,
  p_body text default null,
  p_location_text text default null,
  p_location_url text default null,
  p_meeting_url text default null,
  p_take_attendance boolean default false,
  p_recur jsonb default null,
  p_targets jsonb default '[]'::jsonb
) returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare v_id uuid; v_tenant uuid := current_tenant_id();
begin
  if not can_manage_calendar() then raise exception '予定を作れるのは本部だけです'; end if;
  if coalesce(btrim(p_title),'')='' then raise exception 'タイトルを入れてください'; end if;
  if p_starts is null then raise exception '開始日時を入れてください'; end if;
  if p_type is not null and not exists (select 1 from calendar_event_types where id=p_type and tenant_id=v_tenant) then raise exception '予定の種類が不正です'; end if;

  insert into calendar_events (tenant_id, type_id, title, body, location_text, location_url, meeting_url,
      starts_at, ends_at, all_day, take_attendance,
      recur_freq, recur_interval, recur_weekday, recur_monthday, recur_nth, recur_month_weekday, recur_until, recur_count,
      created_by)
  values (v_tenant, p_type, btrim(p_title), nullif(btrim(coalesce(p_body,'')),''),
      nullif(btrim(coalesce(p_location_text,'')),''), nullif(btrim(coalesce(p_location_url,'')),''), nullif(btrim(coalesce(p_meeting_url,'')),''),
      p_starts, p_ends, coalesce(p_all_day,false), coalesce(p_take_attendance,false),
      coalesce(p_recur->>'freq','none'),
      coalesce((p_recur->>'interval')::int,1),
      nullif(p_recur->>'weekday','')::int,
      nullif(p_recur->>'monthday','')::int,
      nullif(p_recur->>'nth','')::int,
      nullif(p_recur->>'month_weekday','')::int,
      nullif(p_recur->>'until','')::date,
      nullif(p_recur->>'count','')::int,
      current_person_id())
  returning id into v_id;

  perform calendar_apply_targets(v_id, p_targets);
  return v_id;
end $$;
revoke execute on function create_event(uuid,text,timestamptz,timestamptz,boolean,text,text,text,text,boolean,jsonb,jsonb) from public, anon;
grant execute on function create_event(uuid,text,timestamptz,timestamptz,boolean,text,text,text,text,boolean,jsonb,jsonb) to authenticated;

-- 予定の中身を直す（日時・場所が変わったら「変更あり」にして記録）
create or replace function update_event(
  p_event uuid,
  p_type uuid,
  p_title text,
  p_starts timestamptz,
  p_ends timestamptz,
  p_all_day boolean,
  p_body text,
  p_location_text text,
  p_location_url text,
  p_meeting_url text,
  p_take_attendance boolean
) returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare v_old calendar_events%rowtype; v_changed boolean := false;
begin
  if not can_manage_calendar() then raise exception '予定を直せるのは本部だけです'; end if;
  select * into v_old from calendar_events where id=p_event and tenant_id=current_tenant_id();
  if v_old.id is null then raise exception '予定が見つかりません'; end if;
  if coalesce(btrim(p_title),'')='' then raise exception 'タイトルを入れてください'; end if;
  if v_old.starts_at is distinct from p_starts or v_old.ends_at is distinct from p_ends
     or coalesce(v_old.location_text,'') is distinct from coalesce(nullif(btrim(coalesce(p_location_text,'')),''),'')
     or coalesce(v_old.location_url,'') is distinct from coalesce(nullif(btrim(coalesce(p_location_url,'')),''),'') then
    v_changed := true;
  end if;
  update calendar_events set
    type_id = p_type, title = btrim(p_title),
    body = nullif(btrim(coalesce(p_body,'')),''),
    location_text = nullif(btrim(coalesce(p_location_text,'')),''),
    location_url = nullif(btrim(coalesce(p_location_url,'')),''),
    meeting_url = nullif(btrim(coalesce(p_meeting_url,'')),''),
    starts_at = p_starts, ends_at = p_ends, all_day = coalesce(p_all_day,false),
    take_attendance = coalesce(p_take_attendance,false),
    status = case when status='cancelled' then 'cancelled' when v_changed then 'changed' else status end,
    updated_at = now()
  where id=p_event;
  if v_changed then
    insert into calendar_changes (tenant_id, event_id, field, detail, changed_by)
      values (current_tenant_id(), p_event, '日時・場所', '予定の日時または場所が変更されました', current_person_id());
  end if;
end $$;
revoke execute on function update_event(uuid,uuid,text,timestamptz,timestamptz,boolean,text,text,text,text,boolean) from public, anon;
grant execute on function update_event(uuid,uuid,text,timestamptz,timestamptz,boolean,text,text,text,text,boolean) to authenticated;

-- 対象を入れ直す（本部）
create or replace function set_event_targets(p_event uuid, p_targets jsonb)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not can_manage_calendar() then raise exception '対象を直せるのは本部だけです'; end if;
  if not exists (select 1 from calendar_events where id=p_event and tenant_id=current_tenant_id()) then raise exception '予定が見つかりません'; end if;
  perform calendar_apply_targets(p_event, p_targets);
end $$;
revoke execute on function set_event_targets(uuid,jsonb) from public, anon;
grant execute on function set_event_targets(uuid,jsonb) to authenticated;

-- 予定を中止（消さずに残す）
create or replace function cancel_event(p_event uuid, p_reason text default null)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not can_manage_calendar() then raise exception '予定を中止できるのは本部だけです'; end if;
  update calendar_events set status='cancelled', updated_at=now()
    where id=p_event and tenant_id=current_tenant_id();
  if not found then raise exception '予定が見つかりません'; end if;
  insert into calendar_changes (tenant_id, event_id, field, detail, changed_by)
    values (current_tenant_id(), p_event, '中止', nullif(btrim(coalesce(p_reason,'')),''), current_person_id());
end $$;
revoke execute on function cancel_event(uuid,text) from public, anon;
grant execute on function cancel_event(uuid,text) to authenticated;

-- 繰り返しの1回だけ 変更/中止
create or replace function override_occurrence(
  p_event uuid, p_occurrence_date date,
  p_cancel boolean default false,
  p_new_starts timestamptz default null, p_new_ends timestamptz default null,
  p_new_location_text text default null, p_new_location_url text default null, p_new_meeting_url text default null,
  p_note text default null
) returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not can_manage_calendar() then raise exception 'この操作ができるのは本部だけです'; end if;
  if not exists (select 1 from calendar_events where id=p_event and tenant_id=current_tenant_id()) then raise exception '予定が見つかりません'; end if;
  insert into calendar_overrides (tenant_id, event_id, occurrence_date, cancelled, new_starts_at, new_ends_at,
      new_location_text, new_location_url, new_meeting_url, note, changed_by)
    values (current_tenant_id(), p_event, p_occurrence_date, coalesce(p_cancel,false), p_new_starts, p_new_ends,
      nullif(btrim(coalesce(p_new_location_text,'')),''), nullif(btrim(coalesce(p_new_location_url,'')),''), nullif(btrim(coalesce(p_new_meeting_url,'')),''),
      nullif(btrim(coalesce(p_note,'')),''), current_person_id())
  on conflict (event_id, occurrence_date) do update set
    cancelled=excluded.cancelled, new_starts_at=excluded.new_starts_at, new_ends_at=excluded.new_ends_at,
    new_location_text=excluded.new_location_text, new_location_url=excluded.new_location_url, new_meeting_url=excluded.new_meeting_url,
    note=excluded.note, changed_by=excluded.changed_by, changed_at=now();
  insert into calendar_changes (tenant_id, event_id, occurrence_date, field, detail, changed_by)
    values (current_tenant_id(), p_event, p_occurrence_date, case when p_cancel then 'その回を中止' else 'その回を変更' end, nullif(btrim(coalesce(p_note,'')),''), current_person_id());
end $$;
revoke execute on function override_occurrence(uuid,date,boolean,timestamptz,timestamptz,text,text,text,text) from public, anon;
grant execute on function override_occurrence(uuid,date,boolean,timestamptz,timestamptz,text,text,text,text) to authenticated;

-- 資料を足す（本部）
create or replace function add_event_attachment(p_event uuid, p_kind text, p_title text, p_url text default null, p_path text default null)
returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare v_id uuid;
begin
  if not can_manage_calendar() then raise exception '資料を足せるのは本部だけです'; end if;
  if p_kind not in ('file','link') then raise exception '資料の種類が不正です'; end if;
  if coalesce(btrim(p_title),'')='' then raise exception '資料の名前を入れてください'; end if;
  if p_kind='link' and coalesce(btrim(coalesce(p_url,'')),'')='' then raise exception 'リンクのURLを入れてください'; end if;
  if p_kind='file' and coalesce(btrim(coalesce(p_path,'')),'')='' then raise exception 'ファイルの置き場がありません'; end if;
  insert into calendar_attachments (tenant_id, event_id, kind, title, url, storage_path, created_by)
    values (current_tenant_id(), p_event, p_kind, btrim(p_title), nullif(btrim(coalesce(p_url,'')),''), nullif(btrim(coalesce(p_path,'')),''), current_person_id())
    returning id into v_id;
  return v_id;
end $$;
revoke execute on function add_event_attachment(uuid,text,text,text,text) from public, anon;
grant execute on function add_event_attachment(uuid,text,text,text,text) to authenticated;

-- -------------------------------------------------------------
-- 5. 出欠（対象者が返事。本部/作成者が一覧を見る）
-- -------------------------------------------------------------
create or replace function respond_attendance(p_event uuid, p_occurrence_date date, p_status text, p_reason text default null)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare v_me uuid := current_person_id();
begin
  if v_me is null then raise exception 'ログインしてください'; end if;
  if p_status not in ('yes','no') then raise exception '出欠が不正です'; end if;
  if not exists (select 1 from calendar_events e where e.id=p_event and e.take_attendance) then raise exception 'この予定は出欠をとりません'; end if;
  if not calendar_event_visible(p_event) then raise exception 'この予定の対象ではありません'; end if;
  insert into calendar_attendance (tenant_id, event_id, occurrence_date, person_id, status, reason)
    values (current_tenant_id(), p_event, p_occurrence_date, v_me, p_status, nullif(btrim(coalesce(p_reason,'')),''))
  on conflict (event_id, occurrence_date, person_id) do update set
    status=excluded.status, reason=excluded.reason, responded_at=now();
end $$;
revoke execute on function respond_attendance(uuid,date,text,text) from public, anon;
grant execute on function respond_attendance(uuid,date,text,text) to authenticated;

-- -------------------------------------------------------------
-- 6. 提出期限→タスク化（対象者のうち社員に個人タスク。二度押しでも重複しない）
-- -------------------------------------------------------------
create or replace function calendar_make_tasks(p_event uuid, p_occurrence_date date)
returns integer language plpgsql security definer set search_path = public, pg_temp as $$
declare v_ev calendar_events%rowtype; v_p uuid; v_task uuid; v_made int := 0; v_title text;
begin
  if not can_manage_calendar() then raise exception 'タスク化できるのは本部だけです'; end if;
  select * into v_ev from calendar_events where id=p_event and tenant_id=current_tenant_id();
  if v_ev.id is null then raise exception '予定が見つかりません'; end if;
  v_title := '【提出】'||v_ev.title;
  for v_p in select ct.id from calendar_target_people(p_event) ct(id) loop
    -- 既に作ってあれば飛ばす（重複しない）
    if exists (select 1 from calendar_event_tasks where event_id=p_event and occurrence_date=p_occurrence_date and person_id=v_p) then
      continue;
    end if;
    -- アルバイトはタスクを持てない（v1）。社員だけ作る
    if not is_employee_now(v_p) then continue; end if;
    insert into tasks (tenant_id, kind, title, due_on, assignee_person_id, created_by, source_event_id)
      values (current_tenant_id(), 'personal', v_title, p_occurrence_date, v_p, current_person_id(), p_event)
      returning id into v_task;
    insert into calendar_event_tasks (tenant_id, event_id, occurrence_date, person_id, task_id)
      values (current_tenant_id(), p_event, p_occurrence_date, v_p, v_task)
      on conflict (event_id, occurrence_date, person_id) do nothing;
    v_made := v_made + 1;
  end loop;
  return v_made;
end $$;
revoke execute on function calendar_make_tasks(uuid,date) from public, anon;
grant execute on function calendar_make_tasks(uuid,date) to authenticated;

-- -------------------------------------------------------------
-- 7. iCal（本人の購読URL。ハッシュのみ保存・止める/作り直し・退職で無効）
-- -------------------------------------------------------------
-- 発行：生のトークンを1回だけ返す。既存は無効にする（＝作り直し）
create or replace function issue_ical_token()
returns text language plpgsql security definer set search_path = public, pg_temp as $$
declare v_me uuid := current_person_id(); v_raw text; v_hash text;
begin
  if v_me is null then raise exception 'ログインしてください'; end if;
  update calendar_ical_tokens set revoked_at=now() where person_id=v_me and revoked_at is null;
  v_raw := replace(gen_random_uuid()::text,'-','') || replace(gen_random_uuid()::text,'-','');
  v_hash := encode(sha256(convert_to(v_raw,'UTF8')),'hex');
  insert into calendar_ical_tokens (tenant_id, person_id, token_hash) values (current_tenant_id(), v_me, v_hash);
  return v_raw;
end $$;
revoke execute on function issue_ical_token() from public, anon;
grant execute on function issue_ical_token() to authenticated;

create or replace function revoke_ical_token()
returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if current_person_id() is null then raise exception 'ログインしてください'; end if;
  update calendar_ical_tokens set revoked_at=now() where person_id=current_person_id() and revoked_at is null;
end $$;
revoke execute on function revoke_ical_token() from public, anon;
grant execute on function revoke_ical_token() to authenticated;

-- iCal本文のためのデータ。サーバ(API route)が service_role で呼ぶ。
--  トークン有効＆本人が在籍のときだけ、その人が見てよい予定(ひな形＋例外)を返す。メモ・資料は返さない。
create or replace function ical_feed(p_token_hash text)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare v_tok calendar_ical_tokens%rowtype; v_person people%rowtype; v_events jsonb; v_overrides jsonb;
begin
  select * into v_tok from calendar_ical_tokens where token_hash=p_token_hash and revoked_at is null;
  if v_tok.id is null then return null; end if;
  select * into v_person from people where id=v_tok.person_id;
  if v_person.id is null or v_person.employment_status='resigned' then return null; end if;

  update calendar_ical_tokens set last_used_at=now() where id=v_tok.id;

  -- その人が対象の予定（中止含む＝カレンダー側で「中止」を出せるように）。メモ/資料は出さない。
  select coalesce(jsonb_agg(to_jsonb(x)),'[]'::jsonb) into v_events from (
    select e.id, e.title, e.location_text, e.starts_at, e.ends_at, e.all_day, e.status,
           e.recur_freq, e.recur_interval, e.recur_weekday, e.recur_monthday, e.recur_nth, e.recur_month_weekday, e.recur_until, e.recur_count,
           ty.name as type_name
    from calendar_events e left join calendar_event_types ty on ty.id=e.type_id
    where e.tenant_id=v_tok.tenant_id
      and (
        is_target_for_person(e.id, v_person.id)
      )
  ) x;

  select coalesce(jsonb_agg(to_jsonb(o)),'[]'::jsonb) into v_overrides from (
    select ov.event_id, ov.occurrence_date, ov.cancelled, ov.new_starts_at, ov.new_ends_at, ov.new_location_text
    from calendar_overrides ov join calendar_events e on e.id=ov.event_id
    where e.tenant_id=v_tok.tenant_id and is_target_for_person(e.id, v_person.id)
  ) o;

  return jsonb_build_object('person_name', v_person.display_name, 'events', v_events, 'overrides', v_overrides);
end $$;
-- iCalのURLはログイン無し（Apple/Google のサーバ）から叩かれるため anon から呼べる。
-- definer＋トークン検証なので、正しい購読URL(=合言葉)を知る人の分だけ返る。service_role キーは使わない。
grant execute on function ical_feed(text) to anon, authenticated;

-- ある予定が、ある人（指定）に見えるか。iCal/集計の内部用。
create or replace function is_target_for_person(p_event uuid, p_person uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from calendar_events e where e.id=p_event and e.created_by=p_person)
    or exists (
      select 1 from calendar_targets t where t.event_id=p_event and (
        t.kind='all'
        or (t.kind='person' and t.ref_id=p_person)
        or (t.kind='store' and exists (select 1 from assignments a where a.person_id=p_person and a.store_id=t.ref_id and a.start_on<=current_date and (a.end_on is null or a.end_on>=current_date)))
        or (t.kind='area' and exists (select 1 from assignments a join stores s on s.id=a.store_id where a.person_id=p_person and s.area_id=t.ref_id and a.start_on<=current_date and (a.end_on is null or a.end_on>=current_date)))
        or (t.kind='department' and exists (select 1 from assignments a where a.person_id=p_person and a.department_id=t.ref_id and a.start_on<=current_date and (a.end_on is null or a.end_on>=current_date)))
        or (t.kind='role' and exists (select 1 from role_grants g where g.person_id=p_person and g.start_on<=current_date and (g.end_on is null or g.end_on>=current_date) and ((t.at_least and role_rank(g.role)>=role_rank(t.role_code)) or (not t.at_least and g.role=t.role_code))))
        or (t.kind='rank' and exists (select 1 from ranks tr where tr.id=t.ref_id and person_rank_sort(p_person) is not null and ((t.at_least and person_rank_sort(p_person)>=tr.sort_order) or (not t.at_least and person_rank_sort(p_person)=tr.sort_order))))
      )
    );
$$;
grant execute on function is_target_for_person(uuid,uuid) to authenticated, service_role;

-- -------------------------------------------------------------
-- 8. RLS（select だけ。書く/消すは関数経由。予定は消せない）
-- -------------------------------------------------------------
alter table calendar_event_types enable row level security;
alter table calendar_events      enable row level security;
alter table calendar_targets     enable row level security;
alter table calendar_overrides   enable row level security;
alter table calendar_attendance  enable row level security;
alter table calendar_attachments enable row level security;
alter table calendar_changes     enable row level security;
alter table calendar_event_tasks enable row level security;
alter table calendar_ical_tokens enable row level security;

drop policy if exists caltype_sel on calendar_event_types;
drop policy if exists calev_sel on calendar_events;
drop policy if exists caltgt_sel on calendar_targets;
drop policy if exists calovr_sel on calendar_overrides;
drop policy if exists calatt_sel on calendar_attendance;
drop policy if exists calatc_sel on calendar_attachments;
drop policy if exists calchg_sel on calendar_changes;
drop policy if exists calevtask_sel on calendar_event_tasks;
drop policy if exists calical_sel on calendar_ical_tokens;

-- 種類は自社の全員が読める（色・名前の表示用）
create policy caltype_sel on calendar_event_types for select to authenticated
  using (tenant_id=current_tenant_id());

-- 予定：見るたび判定（本部/作成者/対象）
create policy calev_sel on calendar_events for select to authenticated
  using (tenant_id=current_tenant_id() and calendar_event_visible(id));

-- 子表：親の予定が見えるなら見える
create policy caltgt_sel on calendar_targets for select to authenticated
  using (exists (select 1 from calendar_events e where e.id=calendar_targets.event_id));
create policy calovr_sel on calendar_overrides for select to authenticated
  using (exists (select 1 from calendar_events e where e.id=calendar_overrides.event_id));
create policy calatc_sel on calendar_attachments for select to authenticated
  using (exists (select 1 from calendar_events e where e.id=calendar_attachments.event_id));
create policy calchg_sel on calendar_changes for select to authenticated
  using (exists (select 1 from calendar_events e where e.id=calendar_changes.event_id));
create policy calevtask_sel on calendar_event_tasks for select to authenticated
  using (exists (select 1 from calendar_events e where e.id=calendar_event_tasks.event_id));

-- 出欠：本部・作成者は全員分、ほかは自分の分だけ
create policy calatt_sel on calendar_attendance for select to authenticated
  using (
    person_id=current_person_id()
    or exists (select 1 from calendar_events e where e.id=calendar_attendance.event_id and (is_mas() or e.created_by=current_person_id()))
  );

-- iCalの鍵：本人だけ（ハッシュしか入っていない）
create policy calical_sel on calendar_ical_tokens for select to authenticated
  using (person_id=current_person_id());

-- -------------------------------------------------------------
-- 9. 資料ファイルの置き場（Storage: calendar-files・会社ごと・見てよい人だけ）
--    パスの約束：<tenant_id>/<event_id>/<ファイル>
-- -------------------------------------------------------------
insert into storage.buckets (id, name, public) values ('calendar-files','calendar-files',false)
on conflict (id) do nothing;

drop policy if exists calendar_files_sel on storage.objects;
drop policy if exists calendar_files_ins on storage.objects;
create policy calendar_files_sel on storage.objects for select to authenticated
  using (bucket_id='calendar-files' and name like current_tenant_id()::text || '/%' and calendar_file_visible(name));
create policy calendar_files_ins on storage.objects for insert to authenticated
  with check (bucket_id='calendar-files' and name like current_tenant_id()::text || '/%' and can_manage_calendar());


-- ===== 20261205110000_recruiting.sql =====
-- =============================================================
-- DO'reS — アルバイト採用 v1（指示書 2026-12-05 / STEP0 代表確定）
--  正本：yellow-brain 06_system/feature-reviews/recruiting.md（3-1 / 4）
--  STEP0 代表確定（2026-12-05）：
--   ・応募URL＝「集団面接の1つのURL」。応募者がフォームで希望店を選ぶ（店で分かれる）。応募情報は一箇所に。
--     1回使い切りではなく“期限つきの共有URL”＋使いすぎ対策（最大件数）。
--   ・応募者情報を見られるのは 採用部 と 本部 だけ（店長は見られない）。
--   ・判定は 採用／不採用 の2つだけ（保留なし）。
--   ・不採用から1年で 氏名・連絡先・回答を消す（分析の記録は残す）。過去データは移さない。
--  要点（タスク/カレンダーと同じ思想）：
--   ・見える範囲は RLS、書くのは関数経由だけ。応募の個人情報は厳重（連絡先・回答は関数経由＝開いたら記録）。
--   ・採用で people にアルバイト名簿＋YA番号＋所属店舗。二度押しでも1人。取り込みの採番とぶつからない。
--   ・登録リンクは既存 issue_registration_invite を再利用（人材ページで発行）。
--   ・分析（応募数/採用率/面接官別/継続率）は DB 関数で（画面で全件数えない）。
--  機能key=recruiting（features 登録済み・yellow は hidden のまま＝tenant_features は触らない）。
--  時刻は日本時間：既存 dr_jst_today() を使う。冪等。
-- =============================================================

-- -------------------------------------------------------------
-- 0. 採用部フラグ（本部が部署を「採用部」に指定）
-- -------------------------------------------------------------
alter table departments add column if not exists is_recruiting boolean not null default false;

-- -------------------------------------------------------------
-- 1. 表（※関数が参照するので先に作る）
-- -------------------------------------------------------------
-- 応募の入口（Indeed/バイトル/紹介/店頭/その他）。本部が増やせる・分析の集計軸
create table if not exists recruit_sources (
  id         uuid primary key default gen_random_uuid(),
  tenant_id  uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  name       text not null,
  sort_order integer not null default 0,
  is_active  boolean not null default true,
  created_at timestamptz not null default now()
);
comment on table recruit_sources is '応募の入口マスタ（会社ごと・本部が増やせる）';
create index if not exists idx_recsrc_tenant on recruit_sources (tenant_id, sort_order);

-- 面接セッション（集団面接の共有URL。鍵はハッシュのみ・期限つき・使いすぎ対策）
create table if not exists interview_sessions (
  id                    uuid primary key default gen_random_uuid(),
  tenant_id             uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  label                 text not null,                         -- 例「12/10 集団面接」
  interviewer_person_id uuid references people(id) on delete set null,
  token_hash            text not null unique,                  -- sha256(raw) の16進。生値は保存しない
  expires_at            timestamptz not null,
  max_uses              integer,                               -- 使える回数の上限（null=無制限）
  used_count            integer not null default 0,
  revoked_at            timestamptz,
  created_by            uuid references people(id) on delete set null,
  created_at            timestamptz not null default now()
);
comment on table interview_sessions is '集団面接の応募URL（期限つき・共有）。鍵はハッシュのみ';
create index if not exists idx_ivs_tenant on interview_sessions (tenant_id);

-- 応募（分析に残す面＝個人情報は最小限。氏名は1年で消す対象）
create table if not exists applications (
  id              uuid primary key default gen_random_uuid(),
  tenant_id       uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  session_id      uuid references interview_sessions(id) on delete set null,
  store_id        uuid references stores(id) on delete set null,     -- 希望店（応募者が選ぶ）
  source_id       uuid references recruit_sources(id) on delete set null,
  applicant_name  text,                                              -- 氏名（1年で消す）
  status          text not null default 'applied' check (status in ('applied','hired','rejected')),
  interview_on    date not null default dr_jst_today(),
  decided_by      uuid references people(id) on delete set null,     -- 合否を押した面接官
  decided_at      timestamptz,
  hired_person_id uuid references people(id) on delete set null,     -- 採用で紐づく名簿
  pii_purged_at   timestamptz,                                       -- 個人情報を消した日時
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
comment on table applications is '応募（分析に残す面）。氏名は1年で消す。連絡先・回答は application_private に分ける';
create index if not exists idx_app_tenant on applications (tenant_id, interview_on);
create index if not exists idx_app_store on applications (tenant_id, store_id);
create index if not exists idx_app_decider on applications (tenant_id, decided_by);
drop trigger if exists trg_app_updated on applications;
create trigger trg_app_updated before update on applications for each row execute function set_updated_at();

-- 応募の個人情報（連絡先・年齢・アンケート回答）。直接読めない＝get_application 経由だけ＝開いたら記録
create table if not exists application_private (
  application_id uuid primary key references applications(id) on delete restrict,
  tenant_id      uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  contact        text,
  age            integer,
  answers        jsonb not null default '{}'::jsonb,            -- 週何回/時間帯/シフト/平日/土日祝/日曜固定/頑張ったこと/20問 など
  created_at     timestamptz not null default now()
);
comment on table application_private is '応募の個人情報（連絡先・年齢・回答）。読み口を閉じる＝関数経由だけ・開いたら記録。1年で削除';

-- 応募者情報を開いた記録
create table if not exists recruit_access_logs (
  id              uuid primary key default gen_random_uuid(),
  tenant_id       uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  application_id  uuid not null references applications(id) on delete restrict,
  viewer_person_id uuid references people(id) on delete set null,
  at              timestamptz not null default now()
);
comment on table recruit_access_logs is '応募者の個人情報を開いた記録（誰が・いつ・どの応募）';
create index if not exists idx_reclog_app on recruit_access_logs (application_id, at);

-- -------------------------------------------------------------
-- 2. 判定関数
-- -------------------------------------------------------------
-- 採用部か（その部署に所属 or 本部）。採用の権限の土台
create or replace function is_recruiter()
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select is_mas() or exists (
    select 1 from assignments a join departments d on d.id=a.department_id
    where a.person_id=current_person_id() and d.is_recruiting
      and a.start_on<=current_date and (a.end_on is null or a.end_on>=current_date));
$$;
grant execute on function is_recruiter() to authenticated;

-- -------------------------------------------------------------
-- 3. 入口マスタ・採用部指定（本部）
-- -------------------------------------------------------------
create or replace function recruit_seed_sources()
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare v_tenant uuid := current_tenant_id();
begin
  if not is_mas() then raise exception '入口を用意できるのは本部だけです'; end if;
  if exists (select 1 from recruit_sources where tenant_id=v_tenant) then return; end if;
  insert into recruit_sources (tenant_id, name, sort_order) values
    (v_tenant,'Indeed',1),(v_tenant,'バイトル',2),(v_tenant,'紹介',3),(v_tenant,'店頭',4),(v_tenant,'その他',5);
end $$;
revoke execute on function recruit_seed_sources() from public, anon;
grant execute on function recruit_seed_sources() to authenticated;

create or replace function add_recruit_source(p_name text)
returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare v_id uuid; v_n int;
begin
  if not is_mas() then raise exception '入口を足せるのは本部だけです'; end if;
  if coalesce(btrim(p_name),'')='' then raise exception '名前を入れてください'; end if;
  select coalesce(max(sort_order),0)+1 into v_n from recruit_sources where tenant_id=current_tenant_id();
  insert into recruit_sources (tenant_id, name, sort_order) values (current_tenant_id(), btrim(p_name), v_n) returning id into v_id;
  return v_id;
end $$;
revoke execute on function add_recruit_source(text) from public, anon;
grant execute on function add_recruit_source(text) to authenticated;

-- 部署を「採用部」にする/外す（本部）
create or replace function set_department_recruiting(p_dept uuid, p_on boolean)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not is_mas() then raise exception '採用部の指定は本部だけです'; end if;
  update departments set is_recruiting = coalesce(p_on,false) where id=p_dept;
end $$;
revoke execute on function set_department_recruiting(uuid,boolean) from public, anon;
grant execute on function set_department_recruiting(uuid,boolean) to authenticated;

-- -------------------------------------------------------------
-- 4. 面接セッション（URLを作る・止める）
-- -------------------------------------------------------------
create or replace function create_interview_session(p_label text, p_interviewer uuid default null, p_expires_at timestamptz default null, p_max_uses integer default null)
returns text language plpgsql security definer set search_path = public, pg_temp as $$
declare v_raw text; v_hash text;
begin
  if not is_recruiter() then raise exception 'URLを作れるのは採用部か本部だけです'; end if;
  if coalesce(btrim(p_label),'')='' then raise exception 'ラベル（例：12/10 集団面接）を入れてください'; end if;
  v_raw := replace(gen_random_uuid()::text,'-','') || replace(gen_random_uuid()::text,'-','');
  v_hash := encode(sha256(convert_to(v_raw,'UTF8')),'hex');
  insert into interview_sessions (tenant_id, label, interviewer_person_id, token_hash, expires_at, max_uses, created_by)
    values (current_tenant_id(), btrim(p_label), p_interviewer,
            v_hash, coalesce(p_expires_at, now() + interval '7 days'), p_max_uses, current_person_id());
  return v_raw;
end $$;
revoke execute on function create_interview_session(text,uuid,timestamptz,integer) from public, anon;
grant execute on function create_interview_session(text,uuid,timestamptz,integer) to authenticated;

create or replace function revoke_interview_session(p_session uuid)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not is_recruiter() then raise exception 'この操作は採用部か本部だけです'; end if;
  update interview_sessions set revoked_at=now() where id=p_session and tenant_id=current_tenant_id();
end $$;
revoke execute on function revoke_interview_session(uuid) from public, anon;
grant execute on function revoke_interview_session(uuid) to authenticated;

-- -------------------------------------------------------------
-- 5. 応募フォーム（ログインなし・匿名）
-- -------------------------------------------------------------
-- フォームの選択肢（店・入口）。有効なURLのときだけ返す。anon から呼べる。
create or replace function apply_form_meta(p_token text)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare v_s interview_sessions%rowtype; v_stores jsonb; v_sources jsonb;
begin
  select * into v_s from interview_sessions where token_hash=encode(sha256(convert_to(p_token,'UTF8')),'hex');
  if v_s.id is null or v_s.revoked_at is not null or v_s.expires_at < now()
     or (v_s.max_uses is not null and v_s.used_count >= v_s.max_uses) then
    return jsonb_build_object('valid', false);
  end if;
  select coalesce(jsonb_agg(jsonb_build_object('id',id,'name',name) order by name),'[]'::jsonb) into v_stores
    from stores where tenant_id=v_s.tenant_id and status<>'closed';
  select coalesce(jsonb_agg(jsonb_build_object('id',id,'name',name) order by sort_order),'[]'::jsonb) into v_sources
    from recruit_sources where tenant_id=v_s.tenant_id and is_active;
  return jsonb_build_object('valid', true, 'label', v_s.label, 'stores', v_stores, 'sources', v_sources);
end $$;
grant execute on function apply_form_meta(text) to anon, authenticated;

-- 応募を送る（匿名）。有効なURLのときだけ・書き込みは関数経由だけ。答えた人は何も読めない。
create or replace function submit_application(p_token text, p_payload jsonb)
returns boolean language plpgsql security definer set search_path = public, pg_temp as $$
declare v_s interview_sessions%rowtype; v_app uuid; v_store uuid; v_source uuid; v_name text;
begin
  select * into v_s from interview_sessions where token_hash=encode(sha256(convert_to(p_token,'UTF8')),'hex') for update;
  if v_s.id is null or v_s.revoked_at is not null or v_s.expires_at < now()
     or (v_s.max_uses is not null and v_s.used_count >= v_s.max_uses) then
    raise exception 'この応募URLは使えません（期限切れ・停止・上限）';
  end if;
  v_name := btrim(coalesce(p_payload->>'name',''));
  if v_name='' then raise exception 'お名前を入れてください'; end if;
  v_store  := nullif(p_payload->>'store_id','')::uuid;
  v_source := nullif(p_payload->>'source_id','')::uuid;
  if v_store is not null and not exists (select 1 from stores where id=v_store and tenant_id=v_s.tenant_id) then v_store := null; end if;
  if v_source is not null and not exists (select 1 from recruit_sources where id=v_source and tenant_id=v_s.tenant_id) then v_source := null; end if;

  insert into applications (tenant_id, session_id, store_id, source_id, applicant_name)
    values (v_s.tenant_id, v_s.id, v_store, v_source, v_name) returning id into v_app;
  insert into application_private (application_id, tenant_id, contact, age, answers)
    values (v_app, v_s.tenant_id,
            nullif(btrim(coalesce(p_payload->>'contact','')),''),
            nullif(p_payload->>'age','')::int,
            coalesce(p_payload->'answers','{}'::jsonb));
  update interview_sessions set used_count = used_count + 1 where id=v_s.id;
  return true;
end $$;
grant execute on function submit_application(text,jsonb) to anon, authenticated;

-- -------------------------------------------------------------
-- 6. 応募者の中身（開いたら記録）・合否
-- -------------------------------------------------------------
-- 連絡先・年齢・回答を返す（採用部・本部だけ）。開いた記録を残す。
create or replace function get_application(p_app uuid)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare v_t uuid; v_priv application_private%rowtype;
begin
  if not is_recruiter() then raise exception '応募者の情報を見られるのは採用部か本部だけです'; end if;
  select tenant_id into v_t from applications where id=p_app;
  if v_t is null or v_t<>current_tenant_id() then raise exception '応募が見つかりません'; end if;
  insert into recruit_access_logs (tenant_id, application_id, viewer_person_id)
    values (current_tenant_id(), p_app, current_person_id());
  select * into v_priv from application_private where application_id=p_app;
  if v_priv.application_id is null then
    return jsonb_build_object('purged', true);
  end if;
  return jsonb_build_object('purged', false, 'contact', v_priv.contact, 'age', v_priv.age, 'answers', v_priv.answers);
end $$;
revoke execute on function get_application(uuid) from public, anon;
grant execute on function get_application(uuid) to authenticated;

-- 不採用にする（採用部・本部）。誰が・いつ。
create or replace function reject_application(p_app uuid)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not is_recruiter() then raise exception '合否を押せるのは採用部か本部だけです'; end if;
  update applications set status='rejected', decided_by=current_person_id(), decided_at=now(), updated_at=now()
    where id=p_app and tenant_id=current_tenant_id() and status<>'hired';
  if not found then raise exception '応募が見つからないか、すでに採用済みです'; end if;
end $$;
revoke execute on function reject_application(uuid) from public, anon;
grant execute on function reject_application(uuid) to authenticated;

-- 採用する（採用部・本部）。名簿＋YA番号＋所属店舗を作る。二度押しでも1人。
create or replace function hire_applicant(p_app uuid)
returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_app applications%rowtype; v_person uuid; v_name text;
  v_prefix text; v_width int; v_seq bigint; v_code text;
begin
  if not is_recruiter() then raise exception '採用を押せるのは採用部か本部だけです'; end if;
  select * into v_app from applications where id=p_app and tenant_id=current_tenant_id();
  if v_app.id is null then raise exception '応募が見つかりません'; end if;
  if v_app.hired_person_id is not null then return v_app.hired_person_id; end if;   -- 二度押し＝既存を返す

  v_name := coalesce(nullif(btrim(coalesce(v_app.applicant_name,'')),''), 'アルバイト');

  -- 名簿（アルバイト）を作る
  insert into people (tenant_id, employee_code, display_name, employment_status, joined_on)
    values (current_tenant_id(), 'TMP-'||substr(gen_random_uuid()::text,1,8), v_name, 'active', dr_jst_today())
    returning id into v_person;
  insert into employment_history (tenant_id, person_id, kind, start_on)
    values (current_tenant_id(), v_person, 'part_time', dr_jst_today());
  if v_app.store_id is not null then
    insert into assignments (tenant_id, person_id, store_id, assignment_type, start_on)
      values (current_tenant_id(), v_person, v_app.store_id, 'primary', dr_jst_today());
  end if;

  -- YA番号を採番（assign_person_code と同じロジックを内蔵＝採用部でも採用できるように・取り込みと衝突しない）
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

  -- 応募を採用にして名簿と紐づける
  update applications set status='hired', decided_by=current_person_id(), decided_at=now(), hired_person_id=v_person, updated_at=now()
    where id=p_app;
  return v_person;
end $$;
revoke execute on function hire_applicant(uuid) from public, anon;
grant execute on function hire_applicant(uuid) to authenticated;

-- -------------------------------------------------------------
-- 7. 1年たった不採用の個人情報を消す（毎日動かす）
-- -------------------------------------------------------------
create or replace function recruit_purge_expired()
returns integer language plpgsql security definer set search_path = public, pg_temp as $$
declare v_n int := 0;
begin
  -- 不採用から1年たった応募の 連絡先・年齢・回答 を削除し、氏名を消す。分析の記録（店/入口/面接官/結果/日付）は残す。
  with target as (
    select id from applications
    where status='rejected' and decided_at is not null and decided_at < now() - interval '1 year' and pii_purged_at is null
  )
  delete from application_private where application_id in (select id from target);
  update applications set applicant_name=null, pii_purged_at=now()
    where id in (select id from applications where status='rejected' and decided_at is not null and decided_at < now() - interval '1 year' and pii_purged_at is null);
  get diagnostics v_n = row_count;
  return v_n;
end $$;
revoke execute on function recruit_purge_expired() from public, anon;
grant execute on function recruit_purge_expired() to authenticated, service_role;

-- 毎日の実行（pg_cron があるときだけ登録。無ければスキップ＝pglite/未設定でもエラーにしない）
do $$ begin
  if exists (select 1 from pg_extension where extname='pg_cron') then
    perform cron.schedule('recruit-purge-daily','30 18 * * *','select recruit_purge_expired();');
  end if;
end $$;

-- -------------------------------------------------------------
-- 8. 分析（DB関数で集計。画面で全件数えない）
-- -------------------------------------------------------------
-- 月×店×入口 の 応募数・採用数（エリアは店から引ける）
create or replace function recruit_funnel(p_from date, p_to date)
returns table(ym text, store_id uuid, store_name text, area_id uuid, area_name text, source_id uuid, source_name text, applied int, hired int)
language sql stable security definer set search_path = public, pg_temp as $$
  select to_char(a.interview_on,'YYYY-MM') ym,
         a.store_id, s.name, s.area_id, ar.name,
         a.source_id, rs.name,
         count(*)::int applied,
         count(*) filter (where a.status='hired')::int hired
  from applications a
  left join stores s on s.id=a.store_id
  left join areas ar on ar.id=s.area_id
  left join recruit_sources rs on rs.id=a.source_id
  where a.tenant_id=current_tenant_id() and is_recruiter()
    and a.interview_on between p_from and p_to
  group by 1,2,3,4,5,6,7;
$$;
grant execute on function recruit_funnel(date,date) to authenticated;

-- 面接官ごとの 採用率・不採用率
create or replace function recruiter_rates(p_from date, p_to date)
returns table(interviewer_id uuid, interviewer_name text, decided int, hired int, rejected int)
language sql stable security definer set search_path = public, pg_temp as $$
  select a.decided_by, p.display_name,
         count(*)::int,
         count(*) filter (where a.status='hired')::int,
         count(*) filter (where a.status='rejected')::int
  from applications a join people p on p.id=a.decided_by
  where a.tenant_id=current_tenant_id() and is_recruiter()
    and a.decided_by is not null and a.decided_at::date between p_from and p_to
  group by 1,2;
$$;
grant execute on function recruiter_rates(date,date) to authenticated;

-- 面接官ごとの継続率（1/3/6か月。採用で紐づいた名簿の入社・退職から）
create or replace function recruiter_retention()
returns table(interviewer_id uuid, interviewer_name text, hired int,
              elig1 int, stay1 int, elig3 int, stay3 int, elig6 int, stay6 int)
language sql stable security definer set search_path = public, pg_temp as $$
  with h as (
    select a.decided_by as iv, pe.joined_on, pe.left_on, pe.employment_status
    from applications a
    join people pe on pe.id=a.hired_person_id
    where a.tenant_id=current_tenant_id() and is_recruiter() and a.status='hired' and pe.joined_on is not null
  )
  select iv, (select display_name from people where id=h.iv),
    count(*)::int,
    count(*) filter (where joined_on + interval '1 month' <= current_date)::int,
    count(*) filter (where joined_on + interval '1 month' <= current_date and (left_on is null or left_on > joined_on + interval '1 month'))::int,
    count(*) filter (where joined_on + interval '3 month' <= current_date)::int,
    count(*) filter (where joined_on + interval '3 month' <= current_date and (left_on is null or left_on > joined_on + interval '3 month'))::int,
    count(*) filter (where joined_on + interval '6 month' <= current_date)::int,
    count(*) filter (where joined_on + interval '6 month' <= current_date and (left_on is null or left_on > joined_on + interval '6 month'))::int
  from h group by iv;
$$;
grant execute on function recruiter_retention() to authenticated;

-- -------------------------------------------------------------
-- 9. RLS（select だけ。書く/消すは関数経由。応募は消さない）
-- -------------------------------------------------------------
alter table recruit_sources     enable row level security;
alter table interview_sessions  enable row level security;
alter table applications        enable row level security;
alter table application_private enable row level security;
alter table recruit_access_logs enable row level security;

drop policy if exists recsrc_sel on recruit_sources;
drop policy if exists ivs_sel on interview_sessions;
drop policy if exists app_sel on applications;
drop policy if exists reclog_sel on recruit_access_logs;

-- 入口マスタ：自社の採用部・本部が読む（フォームは apply_form_meta 経由）
create policy recsrc_sel on recruit_sources for select to authenticated
  using (tenant_id=current_tenant_id() and is_recruiter());
-- 面接セッション：採用部・本部
create policy ivs_sel on interview_sessions for select to authenticated
  using (tenant_id=current_tenant_id() and is_recruiter());
-- 応募（分析に残す面＝氏名まで）：採用部・本部だけ
create policy app_sel on applications for select to authenticated
  using (tenant_id=current_tenant_id() and is_recruiter());
-- 開いた記録：採用部・本部
create policy reclog_sel on recruit_access_logs for select to authenticated
  using (tenant_id=current_tenant_id() and is_recruiter());
-- application_private は select ポリシーを作らない＝直接読めない（get_application 経由だけ）

-- -------------------------------------------------------------
-- 10. 機能カタログの段階を「完成」に（表示だけ。会社ごとの出し分け＝tenant_features は触らない）
-- -------------------------------------------------------------
update features set stage='done', current_version='v1.0' where key='recruiting';


-- ===== 20261206090000_recruiting_interview_notes.sql =====
-- =============================================================
-- DO'reS — 採用 追加：面接メモ ＋ 学年を名簿へ ＋ 店舗の学年内訳（2026-12-06）
--  代表の追加要望（2026-12-06）：
--   ・応募が来たら、その子のところに面接メモを打ち込める：
--       学校 / 何年生 / 出身 / 住まい / お店まで何分 / 今までのバイト / 所感 / 星(1〜5)
--   ・採用したら店舗の所属になるので、その店で「大学何年生が何人いるか」を見られるようにする。
--  方針：面接メモは応募の個人情報扱い（application_private に足す＝開いたら記録・1年で消える）。
--        採用時に 学校・学年 を名簿(people_school)へ引き継ぎ、あとで更新もできる。店舗の内訳は関数で集計。
--  冪等。
-- =============================================================

-- -------------------------------------------------------------
-- 1. 面接メモの列（応募の個人情報に足す）
-- -------------------------------------------------------------
alter table application_private add column if not exists school           text;
alter table application_private add column if not exists school_year      text;
alter table application_private add column if not exists origin           text;
alter table application_private add column if not exists residence        text;
alter table application_private add column if not exists minutes_to_store integer;
alter table application_private add column if not exists past_jobs        text;
alter table application_private add column if not exists impression       text;
alter table application_private add column if not exists stars            integer;

-- 面接メモを保存（採用部・本部）。星は1〜5に丸める。
create or replace function save_interview_notes(p_app uuid, p_notes jsonb)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not is_recruiter() then raise exception '面接メモを書けるのは採用部か本部だけです'; end if;
  if not exists (select 1 from applications where id=p_app and tenant_id=current_tenant_id()) then raise exception '応募が見つかりません'; end if;
  update application_private set
    school           = nullif(btrim(coalesce(p_notes->>'school','')),''),
    school_year      = nullif(btrim(coalesce(p_notes->>'school_year','')),''),
    origin           = nullif(btrim(coalesce(p_notes->>'origin','')),''),
    residence        = nullif(btrim(coalesce(p_notes->>'residence','')),''),
    minutes_to_store = nullif(p_notes->>'minutes','')::int,
    past_jobs        = nullif(btrim(coalesce(p_notes->>'past_jobs','')),''),
    impression       = nullif(btrim(coalesce(p_notes->>'impression','')),''),
    stars            = case when nullif(p_notes->>'stars','') is null then null
                            else least(5, greatest(1, (p_notes->>'stars')::int)) end
  where application_id=p_app;
  if not found then raise exception 'この応募の情報は編集できません（保存期間切れの可能性）'; end if;
end $$;
revoke execute on function save_interview_notes(uuid,jsonb) from public, anon;
grant execute on function save_interview_notes(uuid,jsonb) to authenticated;

-- get_application を作り直し（面接メモも返す・開いたら記録は従来どおり）
create or replace function get_application(p_app uuid)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare v_t uuid; v_priv application_private%rowtype;
begin
  if not is_recruiter() then raise exception '応募者の情報を見られるのは採用部か本部だけです'; end if;
  select tenant_id into v_t from applications where id=p_app;
  if v_t is null or v_t<>current_tenant_id() then raise exception '応募が見つかりません'; end if;
  insert into recruit_access_logs (tenant_id, application_id, viewer_person_id)
    values (current_tenant_id(), p_app, current_person_id());
  select * into v_priv from application_private where application_id=p_app;
  if v_priv.application_id is null then
    return jsonb_build_object('purged', true);
  end if;
  return jsonb_build_object('purged', false,
    'contact', v_priv.contact, 'age', v_priv.age, 'answers', v_priv.answers,
    'school', v_priv.school, 'school_year', v_priv.school_year, 'origin', v_priv.origin,
    'residence', v_priv.residence, 'minutes_to_store', v_priv.minutes_to_store,
    'past_jobs', v_priv.past_jobs, 'impression', v_priv.impression, 'stars', v_priv.stars);
end $$;
revoke execute on function get_application(uuid) from public, anon;
grant execute on function get_application(uuid) to authenticated;

-- -------------------------------------------------------------
-- 2. 名簿の学校・学年（採用で引き継ぐ・あとで更新可）
-- -------------------------------------------------------------
create table if not exists people_school (
  person_id   uuid primary key references people(id) on delete restrict,
  tenant_id   uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  school      text,
  school_year text,                                  -- 例「大学2年」「高校3年」「社会人」
  updated_by  uuid references people(id) on delete set null,
  updated_at  timestamptz not null default now()
);
comment on table people_school is '名簿の学校・学年（採用で引き継ぎ・店舗の学年内訳に使う。学年は進級で更新する）';
create index if not exists idx_pschool_tenant on people_school (tenant_id);

alter table people_school enable row level security;
drop policy if exists pschool_sel on people_school;
create policy pschool_sel on people_school for select to authenticated
  using (tenant_id=current_tenant_id() and (can_see_person(person_id) or is_recruiter()));

-- 学校・学年を更新（本部・採用部・その人の店の管理者）
create or replace function set_person_school(p_person uuid, p_school text, p_year text)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not (is_mas() or is_recruiter() or exists (
            select 1 from assignments a where a.person_id=p_person and a.store_id is not null
              and manages_store(a.store_id) and a.start_on<=current_date and (a.end_on is null or a.end_on>=current_date)))
  then raise exception '学年を更新できるのは本部・採用部・その店の管理者です'; end if;
  insert into people_school (person_id, tenant_id, school, school_year, updated_by)
    values (p_person, current_tenant_id(), nullif(btrim(coalesce(p_school,'')),''), nullif(btrim(coalesce(p_year,'')),''), current_person_id())
  on conflict (person_id) do update set
    school=excluded.school, school_year=excluded.school_year, updated_by=excluded.updated_by, updated_at=now();
end $$;
revoke execute on function set_person_school(uuid,text,text) from public, anon;
grant execute on function set_person_school(uuid,text,text) to authenticated;

-- -------------------------------------------------------------
-- 3. 採用で 学校・学年 を名簿へ引き継ぐ（hire_applicant を作り直し）
-- -------------------------------------------------------------
create or replace function hire_applicant(p_app uuid)
returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_app applications%rowtype; v_person uuid; v_name text;
  v_prefix text; v_width int; v_seq bigint; v_code text;
begin
  if not is_recruiter() then raise exception '採用を押せるのは採用部か本部だけです'; end if;
  select * into v_app from applications where id=p_app and tenant_id=current_tenant_id();
  if v_app.id is null then raise exception '応募が見つかりません'; end if;
  if v_app.hired_person_id is not null then return v_app.hired_person_id; end if;

  v_name := coalesce(nullif(btrim(coalesce(v_app.applicant_name,'')),''), 'アルバイト');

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

  -- 面接メモの 学校・学年 を名簿へ引き継ぐ
  insert into people_school (person_id, tenant_id, school, school_year, updated_by)
    select v_person, current_tenant_id(), ap.school, ap.school_year, current_person_id()
    from application_private ap
    where ap.application_id=p_app and (ap.school is not null or ap.school_year is not null)
  on conflict (person_id) do update set school=excluded.school, school_year=excluded.school_year, updated_at=now();

  update applications set status='hired', decided_by=current_person_id(), decided_at=now(), hired_person_id=v_person, updated_at=now()
    where id=p_app;
  return v_person;
end $$;
revoke execute on function hire_applicant(uuid) from public, anon;
grant execute on function hire_applicant(uuid) to authenticated;

-- -------------------------------------------------------------
-- 4. 店舗の学年の内訳（在籍の人を学年ごとに数える）
-- -------------------------------------------------------------
create or replace function store_school_breakdown(p_store uuid)
returns table(school_year text, cnt int)
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(nullif(btrim(coalesce(ps.school_year,'')),''), '未登録') as school_year, count(*)::int
  from assignments a
  join people pe on pe.id=a.person_id and pe.employment_status<>'resigned'
  left join people_school ps on ps.person_id=a.person_id
  where a.store_id=p_store and a.start_on<=current_date and (a.end_on is null or a.end_on>=current_date)
    and (is_mas() or manages_store(p_store) or is_recruiter())
  group by 1
  order by 1;
$$;
grant execute on function store_school_breakdown(uuid) to authenticated;


-- ===== 20261207090000_pwa.sql =====
-- =============================================================
-- DO'reS — PWA（ホーム画面に追加）(指示書 2026-12-07 / STEP0 代表確定)
--  目的：アプリストアに出さず、iPhone/Android のホーム画面に会社ごとのアプリとして置く。
--        URL(ホスト)から会社を判定し、名前・アイコン・色を会社ごとに出す（既存 host_branding の考え方）。
--  STEP0 代表確定（2026-12-07）：
--   ・案内（ホーム画面に追加）はログイン後の画面だけに出す。
--   ・yellow のアイコンはリポジトリに同梱して今すぐ出す（運営の設定画面からStorage差し替えも可）。
--  この移行で足すもの：
--   ・tenants に theme_color / background_color（起動画面・テーマ色。既定は今の暗い見た目）。
--   ・公開バケット pwa-icons（アイコンは公開情報。OSが認証なしで読むため公開）。運営だけ書ける。
--   ・host_pwa(host)：manifest 用に 種別・会社名・アイコンの置き場・色を1件返す（anon可）。
--   ・set_tenant_icon_path()：運営がアイコンの置き場(=アップロード済み)を記録する。
--  冪等。
-- =============================================================

-- 1. テーマ色・背景色（既定は今の暗い見た目に合わせる）
alter table tenants add column if not exists theme_color      text not null default '#171717';
alter table tenants add column if not exists background_color text not null default '#171717';

-- 2. 公開バケット pwa-icons（アイコン＝公開情報。OSが認証なしで取得する）
insert into storage.buckets (id, name, public) values ('pwa-icons','pwa-icons',true)
on conflict (id) do nothing;

-- 読みは公開（公開バケット）。書き（差し替え）は運営だけ。
drop policy if exists pwa_icons_ins on storage.objects;
drop policy if exists pwa_icons_upd on storage.objects;
create policy pwa_icons_ins on storage.objects for insert to authenticated
  with check (bucket_id='pwa-icons' and is_platform_admin());
create policy pwa_icons_upd on storage.objects for update to authenticated
  using (bucket_id='pwa-icons' and is_platform_admin())
  with check (bucket_id='pwa-icons' and is_platform_admin());

-- 3. manifest 用：そのホストの 種別・会社名・アイコン置き場・色（anon可・該当1件のみ）
create or replace function host_pwa(p_host text)
returns table(kind text, tenant_id uuid, slug text, display_name text, icon_path text, theme_color text, background_color text)
language sql stable security definer set search_path = public, pg_temp as $$
  select th.kind, th.tenant_id, t.slug, t.display_name, t.icon_path,
         coalesce(t.theme_color,'#171717'), coalesce(t.background_color,'#171717')
  from tenant_hostnames th
  left join tenants t on t.id = th.tenant_id
  where th.hostname = lower(p_host);
$$;
grant execute on function host_pwa(text) to anon, authenticated;

-- 4. 運営：アイコンをアップロードしたら置き場を記録（icon_path=テナントID）／外すと null
create or replace function set_tenant_icon_path(p_tenant uuid, p_path text)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not is_platform_admin() then raise exception 'アイコンを設定できるのは運営だけです'; end if;
  update tenants set icon_path = nullif(btrim(coalesce(p_path,'')),''), updated_at = now() where id = p_tenant;
end $$;
revoke execute on function set_tenant_icon_path(uuid,text) from public, anon;
grant execute on function set_tenant_icon_path(uuid,text) to authenticated;


-- ===== 20261208090000_recruiting_url_guard.sql =====
-- 採用の応募URL：件数の上限で止める方式をやめ、「受付の開け閉め」＋「ゆるい連打対策」にする。
--  ねらい：集団面接で20〜30人が同じWi-Fiから一斉に送っても止めない。1台から何十回もの明らかな連打だけ止める。
--  ・受付中/受付終了（面接官が切替。面接の時間だけ開ける＝いたずらはほぼ防げる）
--  ・同じ回線(IP)：10分で50件まで ／ 1台の端末：10分で10回まで（超えたら一時的に断る）
--  ・記録は IP と 端末ID の「ハッシュだけ」（生のIPや個人情報は持たない・1日で自動削除）
-- すべて冪等。書き込みは関数経由だけ（直接 insert/update/delete 不可）。

-- 1) 受付の開け閉め列（既定＝受付中）
alter table interview_sessions add column if not exists is_open boolean not null default true;
comment on column interview_sessions.is_open is '受付中(true)/受付終了(false)。面接官が切替。応募は受付中のときだけ送れる';

-- 2) 連打対策のログ（ハッシュだけ・個人情報なし・1日で消す）
create table if not exists recruit_submit_log (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid references tenants(id) on delete cascade,
  session_id  uuid references interview_sessions(id) on delete set null,
  ip_hash     text,   -- sha256(生IP)の16進。生IPは保存しない
  device_hash text,   -- sha256(端末が持つランダムID)の16進
  created_at  timestamptz not null default now()
);
comment on table recruit_submit_log is '応募送信のゆるい連打対策用。IP/端末のハッシュのみ・1日で自動削除';
create index if not exists idx_rsl_ip     on recruit_submit_log (ip_hash, created_at);
create index if not exists idx_rsl_device on recruit_submit_log (device_hash, created_at);
create index if not exists idx_rsl_created on recruit_submit_log (created_at);
alter table recruit_submit_log enable row level security;  -- 直接の読み書きは不可（定義関数だけが触る）

-- 3) 受付中/受付終了の切替（採用部と本部だけ＝is_recruiter）
create or replace function set_interview_session_open(p_session uuid, p_open boolean)
returns boolean language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not is_recruiter() then raise exception '権限がありません'; end if;
  update interview_sessions set is_open = p_open
    where id = p_session and tenant_id = current_tenant_id();
  return found;
end $$;
revoke execute on function set_interview_session_open(uuid, boolean) from public, anon;
grant execute on function set_interview_session_open(uuid, boolean) to authenticated;

-- 4) 応募フォームのメタ：上限ではなく「受付中か」で見る
create or replace function apply_form_meta(p_token text)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare v_s interview_sessions%rowtype; v_stores jsonb; v_sources jsonb;
begin
  select * into v_s from interview_sessions where token_hash=encode(sha256(convert_to(p_token,'UTF8')),'hex');
  if v_s.id is null or v_s.revoked_at is not null or v_s.expires_at < now() or not v_s.is_open then
    return jsonb_build_object('valid', false);
  end if;
  select coalesce(jsonb_agg(jsonb_build_object('id',id,'name',name) order by name),'[]'::jsonb) into v_stores
    from stores where tenant_id=v_s.tenant_id and status<>'closed';
  select coalesce(jsonb_agg(jsonb_build_object('id',id,'name',name) order by sort_order),'[]'::jsonb) into v_sources
    from recruit_sources where tenant_id=v_s.tenant_id and is_active;
  return jsonb_build_object('valid', true, 'label', v_s.label, 'stores', v_stores, 'sources', v_sources);
end $$;
grant execute on function apply_form_meta(text) to anon, authenticated;

-- 5) 応募を送る（匿名）。受付中のときだけ・ゆるい連打対策つき。
--    件数の上限(max_uses)では止めない。IP/端末のハッシュで「明らかな連打」だけ一時的に断る。
--    旧2引数版は廃止し、IP/端末を受け取る版に置き換える（送信はサーバー経由 /api/apply から呼ぶ）。
drop function if exists submit_application(text, jsonb);
create or replace function submit_application(p_token text, p_payload jsonb, p_ip text default null, p_device text default null)
returns boolean language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_s interview_sessions%rowtype; v_app uuid; v_store uuid; v_source uuid; v_name text;
  v_ip   text := case when nullif(btrim(coalesce(p_ip,'')),'')     is null then null else encode(sha256(convert_to(p_ip,'UTF8')),'hex')     end;
  v_dev  text := case when nullif(btrim(coalesce(p_device,'')),'') is null then null else encode(sha256(convert_to(p_device,'UTF8')),'hex') end;
  v_ipn  int;  v_devn int;
  IP_LIMIT  constant int := 50;  -- 同じ回線：10分で50件まで（集団面接でも止めない）
  DEV_LIMIT constant int := 10;  -- 1台の端末：10分で10回まで（超える＝明らかな連打）
begin
  select * into v_s from interview_sessions where token_hash=encode(sha256(convert_to(p_token,'UTF8')),'hex') for update;
  if v_s.id is null or v_s.revoked_at is not null or v_s.expires_at < now() then
    raise exception 'この応募URLは使えません（期限切れ・停止）';
  end if;
  if not v_s.is_open then
    raise exception 'ただいま受付を終了しています。面接の担当者にご確認ください。';
  end if;

  -- ゆるい連打対策（直近10分）。IP/端末が分かるときだけ見る。
  if v_ip is not null then
    select count(*) into v_ipn from recruit_submit_log where ip_hash=v_ip and created_at > now() - interval '10 minutes';
    if v_ipn >= IP_LIMIT then raise exception '送信が混み合っています。少し時間をおいてもう一度お試しください。'; end if;
  end if;
  if v_dev is not null then
    select count(*) into v_devn from recruit_submit_log where device_hash=v_dev and created_at > now() - interval '10 minutes';
    if v_devn >= DEV_LIMIT then raise exception '送信が混み合っています。少し時間をおいてもう一度お試しください。'; end if;
  end if;

  v_name := btrim(coalesce(p_payload->>'name',''));
  if v_name='' then raise exception 'お名前を入れてください'; end if;
  v_store  := nullif(p_payload->>'store_id','')::uuid;
  v_source := nullif(p_payload->>'source_id','')::uuid;
  if v_store is not null and not exists (select 1 from stores where id=v_store and tenant_id=v_s.tenant_id) then v_store := null; end if;
  if v_source is not null and not exists (select 1 from recruit_sources where id=v_source and tenant_id=v_s.tenant_id) then v_source := null; end if;

  insert into applications (tenant_id, session_id, store_id, source_id, applicant_name)
    values (v_s.tenant_id, v_s.id, v_store, v_source, v_name) returning id into v_app;
  insert into application_private (application_id, tenant_id, contact, age, answers)
    values (v_app, v_s.tenant_id,
            nullif(btrim(coalesce(p_payload->>'contact','')),''),
            nullif(p_payload->>'age','')::int,
            coalesce(p_payload->'answers','{}'::jsonb));

  -- 送信ログ（ハッシュのみ）＋古いログ掃除（1日より前）
  insert into recruit_submit_log (tenant_id, session_id, ip_hash, device_hash) values (v_s.tenant_id, v_s.id, v_ip, v_dev);
  delete from recruit_submit_log where created_at < now() - interval '1 day';

  update interview_sessions set used_count = used_count + 1 where id=v_s.id;  -- 「何人応募したか」の表示用
  return true;
end $$;
grant execute on function submit_application(text, jsonb, text, text) to anon, authenticated;

-- 6) 日々の掃除にログの掃除も足す（不採用1年＋送信ログ1日）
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
  return v_n;
end $$;
revoke execute on function recruit_purge_expired() from public, anon;
grant execute on function recruit_purge_expired() to authenticated, service_role;


-- ===== 20261208100000_recruit_purge_undecided.sql =====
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


-- ===== 20261209090000_store_sales.sql =====
-- ダイニーの店舗別売上CSVの取り込み（店舗ページの土台）。
--  ・日ごと/店ごとの売上（1店1日1行・入れ直しは上書き）
--  ・ダイニー店名 → DO'reS店 の対応表（本部が作る・知らない店名は保留）
--  ・取り込みの記録（ファイルごと・保留行・結果・カレンダー用）
--  ・会社ごとのDrive設定（フォルダID）
--  ・見える範囲（§6）：アルバイト=不可／トップドリーマー=自店／社員・店長・SV・本部=全店／FC=自社のFC店
--  書き込みは取り込み関数だけ（直接 insert/update/delete は不可）。冪等。

-- 0) ランクに「トップドリーマー（アルバイトリーダー）」の印
alter table ranks add column if not exists is_top_dreamer boolean not null default false;
comment on column ranks.is_top_dreamer is 'このランクはトップドリーマー（アルバイトリーダー）＝自店の売上を見られる';

-- 1) 日ごと・店ごとの売上（税抜）。1店1日1行。
create table if not exists store_daily_sales (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null references tenants(id)   on delete restrict default current_tenant_id(),
  company_id    uuid not null references companies(id) on delete restrict,
  store_id      uuid not null references stores(id)    on delete restrict,
  business_date date not null,
  net_sales     numeric,   -- 売上（税抜）
  guests        integer,   -- 客数
  checkin_rate  numeric,   -- 客チェックイン率（0〜1）
  repeater_rate numeric,   -- リピーター比率（0〜1）
  avg_spend     numeric,   -- 客単価
  sales_target  numeric,   -- 売上目標（今は空のことが多い）
  target_rate   numeric,   -- 目標達成率（0〜1）
  target_diff   numeric,   -- 売上目標差分
  lunch_sales   numeric, lunch_guests  integer, lunch_avg  numeric,
  dinner_sales  numeric, dinner_guests integer, dinner_avg numeric,
  source_file    text,            -- どのファイルから入ったか
  source_file_id text,            -- Driveのファイルid（手動はnull）
  imported_at    timestamptz not null default now(),
  imported_by    uuid references people(id) on delete set null,  -- 自動取り込みはnull
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  unique (tenant_id, store_id, business_date)
);
comment on table store_daily_sales is 'ダイニー日次売上（税抜）。1店1日1行。入れ直しは上書き。書き込みは取り込み関数だけ';
create index if not exists idx_sds_store_date on store_daily_sales (tenant_id, store_id, business_date);
create index if not exists idx_sds_date on store_daily_sales (tenant_id, business_date);
drop trigger if exists trg_sds_updated on store_daily_sales;
create trigger trg_sds_updated before update on store_daily_sales for each row execute function set_updated_at();

-- 2) ダイニー店名 → DO'reS店 の対応表（本部が作る）
create table if not exists dinii_store_map (
  id         uuid primary key default gen_random_uuid(),
  tenant_id  uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  dinii_name text not null,                                 -- 生の店名（CSVの表記のまま）
  store_id   uuid not null references stores(id) on delete restrict,
  created_by uuid references people(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id, dinii_name)
);
comment on table dinii_store_map is 'ダイニーの店名→店の対応表。無い店名の行は取り込まず保留';
drop trigger if exists trg_dsm_updated on dinii_store_map;
create trigger trg_dsm_updated before update on dinii_store_map for each row execute function set_updated_at();

-- 3) 取り込みの記録（ファイルごと）
create table if not exists sales_import_log (
  id             uuid primary key default gen_random_uuid(),
  tenant_id      uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  source_file    text not null,
  source_file_id text,                 -- Driveのファイルid（手動はnull）
  period_from    date, period_to date,
  status         text not null check (status in ('success','partial','failed','skipped')),
  imported_count integer not null default 0,
  held_rows      jsonb not null default '[]'::jsonb,   -- 知らない店名などの保留行
  note           text,
  source         text not null default 'manual' check (source in ('auto','manual','backfill')),
  imported_by    uuid references people(id) on delete set null,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);
comment on table sales_import_log is 'CSV取り込みの記録。ファイルごとに結果・保留行。カレンダーの素';
create index if not exists idx_sil_tenant on sales_import_log (tenant_id, created_at desc);
-- 同じDriveファイルは1行にまとめる（再取り込みは上書き）。手動(file_id無し)は毎回1行。
create unique index if not exists uq_sil_fileid on sales_import_log (tenant_id, source_file_id) where source_file_id is not null;
drop trigger if exists trg_sil_updated on sales_import_log;
create trigger trg_sil_updated before update on sales_import_log for each row execute function set_updated_at();

-- 4) 会社ごとのDrive設定（フォルダID）
create table if not exists sales_import_config (
  tenant_id      uuid primary key references tenants(id) on delete cascade,
  drive_folder_id text,
  enabled        boolean not null default false,
  updated_at     timestamptz not null default now()
);
comment on table sales_import_config is '会社ごとのダイニーCSV自動取り込み設定（Driveフォルダ）';

-- -------------------------------------------------------------
-- 判定関数
-- -------------------------------------------------------------
-- 店名を突き合わせ用に正規化（空白・全角空白を除いて小文字化）
create or replace function normalize_store_name(p text)
returns text language sql immutable set search_path = public, pg_temp as $$
  select lower(regexp_replace(coalesce(p,''), '[[:space:]　]+', '', 'g'));
$$;
grant execute on function normalize_store_name(text) to authenticated, service_role;

-- 今トップドリーマー（アルバイト＆最新ランクが top_dreamer）か
create or replace function is_top_dreamer_person()
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select exists (
    select 1 from role_grants g
    where g.person_id = current_person_id() and g.role = 'PART'
      and g.start_on <= current_date and g.end_on is null
  ) and exists (
    select 1 from rank_history rh join ranks r on r.id = rh.rank_id
    where rh.person_id = current_person_id() and r.is_top_dreamer
      and rh.achieved_on = (select max(achieved_on) from rank_history where person_id = current_person_id())
  );
$$;
grant execute on function is_top_dreamer_person() to authenticated;

-- 売上を見てよいか（§6）
create or replace function can_see_sales(p_store_id uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select
    is_mas()
    or exists ( -- 社員(MEM)・店長(LEA)・スーパーバイザー(AREA)＝全店
      select 1 from role_grants g
      where g.person_id = current_person_id() and g.role in ('MEM','LEA','AREA')
        and g.start_on <= current_date and g.end_on is null )
    or exists ( -- FC（FCオーナー）＝自社のFC店
      select 1 from role_grants g join stores s on s.id = p_store_id
      where g.person_id = current_person_id() and g.role = 'FC' and g.scope = 'company'
        and g.scope_id = s.company_id and s.operation_type = 'fc'
        and g.start_on <= current_date and g.end_on is null )
    or ( -- トップドリーマー＝自店だけ
      is_top_dreamer_person() and exists (
        select 1 from assignments a
        where a.person_id = current_person_id() and a.store_id = p_store_id
          and a.start_on <= current_date and a.end_on is null ) );
  -- アルバイト（トップドリーマー以外）はどの枝にも当たらない＝見られない
$$;
grant execute on function can_see_sales(uuid) to authenticated;

-- -------------------------------------------------------------
-- 書き込み関数（取り込み・対応表・設定）
-- -------------------------------------------------------------
-- 取り込み本体。手動/過去分＝本部、自動＝service_role(cron)。1日分(from=to)だけ取り込む。
--  p_rows: [{name, net_sales, guests, checkin_rate, repeater_rate, avg_spend, sales_target,
--            target_rate, target_diff, lunch_sales, lunch_guests, lunch_avg,
--            dinner_sales, dinner_guests, dinner_avg}, ...]（数字は正規化済み・率は0〜1）
create or replace function import_daily_sales(
  p_tenant uuid, p_file_name text, p_file_id text,
  p_period_from date, p_period_to date, p_rows jsonb, p_source text default 'manual'
) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_tenant uuid; v_by uuid; v_role text;
  r jsonb; v_store uuid; v_company uuid;
  v_ok int := 0; v_held jsonb := '[]'::jsonb; v_total int := 0; v_status text; v_note text;
begin
  v_role := nullif(current_setting('request.jwt.claims', true), '')::json->>'role';
  if v_role = 'service_role' then
    v_tenant := p_tenant; v_by := null;                 -- 自動（cron）
    if p_source <> 'auto' then p_source := 'auto'; end if;
  elsif is_mas() then
    v_tenant := current_tenant_id(); v_by := current_person_id();   -- 本部（手動・過去分）
    if p_tenant is not null and p_tenant <> v_tenant then raise exception 'ほかの会社には取り込めません'; end if;
    if p_source not in ('manual','backfill') then p_source := 'manual'; end if;
  else
    raise exception '権限がありません';
  end if;

  -- 1日分（from=to）でなければ取り込まず記録だけ
  if p_period_from is null or p_period_to is null or p_period_from <> p_period_to then
    v_note := '1日分ではないため取り込みません（合計の数字で日ごとに分けられないため）';
    return log_sales_import(v_tenant, p_file_name, p_file_id, p_period_from, p_period_to, 'skipped', 0, '[]'::jsonb, v_note, p_source, v_by);
  end if;

  for r in select * from jsonb_array_elements(coalesce(p_rows, '[]'::jsonb)) loop
    v_total := v_total + 1;
    select m.store_id into v_store from dinii_store_map m
      where m.tenant_id = v_tenant and normalize_store_name(m.dinii_name) = normalize_store_name(r->>'name')
      limit 1;
    if v_store is null then
      v_held := v_held || jsonb_build_object('name', r->>'name', 'reason', 'unknown_store');
      continue;
    end if;
    select company_id into v_company from stores where id = v_store;

    insert into store_daily_sales (
      tenant_id, company_id, store_id, business_date,
      net_sales, guests, checkin_rate, repeater_rate, avg_spend,
      sales_target, target_rate, target_diff,
      lunch_sales, lunch_guests, lunch_avg, dinner_sales, dinner_guests, dinner_avg,
      source_file, source_file_id, imported_by)
    values (
      v_tenant, v_company, v_store, p_period_from,
      (r->>'net_sales')::numeric, (r->>'guests')::int, (r->>'checkin_rate')::numeric, (r->>'repeater_rate')::numeric, (r->>'avg_spend')::numeric,
      (r->>'sales_target')::numeric, (r->>'target_rate')::numeric, (r->>'target_diff')::numeric,
      (r->>'lunch_sales')::numeric, (r->>'lunch_guests')::int, (r->>'lunch_avg')::numeric,
      (r->>'dinner_sales')::numeric, (r->>'dinner_guests')::int, (r->>'dinner_avg')::numeric,
      p_file_name, p_file_id, v_by)
    on conflict (tenant_id, store_id, business_date) do update set
      company_id=excluded.company_id,
      net_sales=excluded.net_sales, guests=excluded.guests, checkin_rate=excluded.checkin_rate,
      repeater_rate=excluded.repeater_rate, avg_spend=excluded.avg_spend,
      sales_target=excluded.sales_target, target_rate=excluded.target_rate, target_diff=excluded.target_diff,
      lunch_sales=excluded.lunch_sales, lunch_guests=excluded.lunch_guests, lunch_avg=excluded.lunch_avg,
      dinner_sales=excluded.dinner_sales, dinner_guests=excluded.dinner_guests, dinner_avg=excluded.dinner_avg,
      source_file=excluded.source_file, source_file_id=excluded.source_file_id,
      imported_at=now(), imported_by=excluded.imported_by, updated_at=now();
    v_ok := v_ok + 1;
  end loop;

  if v_total = 0 then v_status := 'failed'; v_note := '中身がありませんでした';
  elsif v_ok = 0 then v_status := 'failed'; v_note := '知らない店名ばかりで取り込めませんでした';
  elsif jsonb_array_length(v_held) > 0 then v_status := 'partial'; v_note := '一部の店名が対応表にありません';
  else v_status := 'success'; v_note := null;
  end if;

  return log_sales_import(v_tenant, p_file_name, p_file_id, p_period_from, p_period_to, v_status, v_ok, v_held, v_note, p_source, v_by);
end $$;
grant execute on function import_daily_sales(uuid, text, text, date, date, jsonb, text) to authenticated, service_role;

-- 記録を1行にまとめて書く（Driveファイルは上書き・手動は追加）。内部用。
create or replace function log_sales_import(
  p_tenant uuid, p_file text, p_file_id text, p_from date, p_to date,
  p_status text, p_count int, p_held jsonb, p_note text, p_source text, p_by uuid
) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_id uuid;
begin
  if p_file_id is not null then
    insert into sales_import_log (tenant_id, source_file, source_file_id, period_from, period_to, status, imported_count, held_rows, note, source, imported_by)
    values (p_tenant, p_file, p_file_id, p_from, p_to, p_status, p_count, p_held, p_note, p_source, p_by)
    on conflict (tenant_id, source_file_id) where source_file_id is not null do update set
      source_file=excluded.source_file, period_from=excluded.period_from, period_to=excluded.period_to,
      status=excluded.status, imported_count=excluded.imported_count, held_rows=excluded.held_rows,
      note=excluded.note, source=excluded.source, imported_by=excluded.imported_by, updated_at=now()
    returning id into v_id;
  else
    insert into sales_import_log (tenant_id, source_file, source_file_id, period_from, period_to, status, imported_count, held_rows, note, source, imported_by)
    values (p_tenant, p_file, null, p_from, p_to, p_status, p_count, p_held, p_note, p_source, p_by)
    returning id into v_id;
  end if;
  return jsonb_build_object('status', p_status, 'imported', p_count, 'held', jsonb_array_length(p_held), 'log_id', v_id);
end $$;
revoke execute on function log_sales_import(uuid,text,text,date,date,text,int,jsonb,text,text,uuid) from public, anon;
grant execute on function log_sales_import(uuid,text,text,date,date,text,int,jsonb,text,text,uuid) to authenticated, service_role;

-- 対応表：本部が作る・直す
create or replace function set_dinii_store_map(p_name text, p_store uuid)
returns boolean language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not is_mas() then raise exception '権限がありません'; end if;
  if not exists (select 1 from stores where id=p_store and tenant_id=current_tenant_id()) then
    raise exception 'その店は見つかりません'; end if;
  insert into dinii_store_map (tenant_id, dinii_name, store_id, created_by)
    values (current_tenant_id(), btrim(p_name), p_store, current_person_id())
  on conflict (tenant_id, dinii_name) do update set store_id=excluded.store_id, updated_at=now();
  return true;
end $$;
revoke execute on function set_dinii_store_map(text,uuid) from public, anon;
grant execute on function set_dinii_store_map(text,uuid) to authenticated;

create or replace function remove_dinii_store_map(p_name text)
returns boolean language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not is_mas() then raise exception '権限がありません'; end if;
  delete from dinii_store_map where tenant_id=current_tenant_id() and dinii_name=btrim(p_name);
  return found;
end $$;
revoke execute on function remove_dinii_store_map(text) from public, anon;
grant execute on function remove_dinii_store_map(text) to authenticated;

-- 自動取り込みの設定（フォルダID）。本部が設定。
create or replace function set_sales_import_config(p_folder text, p_enabled boolean)
returns boolean language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not is_mas() then raise exception '権限がありません'; end if;
  insert into sales_import_config (tenant_id, drive_folder_id, enabled, updated_at)
    values (current_tenant_id(), nullif(btrim(p_folder),''), coalesce(p_enabled,false), now())
  on conflict (tenant_id) do update set drive_folder_id=excluded.drive_folder_id, enabled=excluded.enabled, updated_at=now();
  return true;
end $$;
revoke execute on function set_sales_import_config(text,boolean) from public, anon;
grant execute on function set_sales_import_config(text,boolean) to authenticated;

-- cron 用：自動取り込みが有効な会社の一覧（service_role だけ）
create or replace function sales_import_targets()
returns table (tenant_id uuid, drive_folder_id text)
language sql security definer set search_path = public, pg_temp as $$
  select c.tenant_id, c.drive_folder_id from sales_import_config c
  where c.enabled and c.drive_folder_id is not null;
$$;
revoke execute on function sales_import_targets() from public, anon, authenticated;
grant execute on function sales_import_targets() to service_role;

-- cron 用：このDriveファイルはもう取り込み済み（成功/スキップ）か（service_role）
create or replace function sales_file_done(p_tenant uuid, p_file_id text)
returns boolean language sql security definer set search_path = public, pg_temp as $$
  select exists (select 1 from sales_import_log
    where tenant_id=p_tenant and source_file_id=p_file_id and status in ('success','skipped'));
$$;
revoke execute on function sales_file_done(uuid,text) from public, anon, authenticated;
grant execute on function sales_file_done(uuid,text) to service_role;

-- -------------------------------------------------------------
-- RLS
-- -------------------------------------------------------------
alter table store_daily_sales  enable row level security;
alter table dinii_store_map    enable row level security;
alter table sales_import_log   enable row level security;
alter table sales_import_config enable row level security;

drop policy if exists sds_sel on store_daily_sales;
create policy sds_sel on store_daily_sales for select to authenticated
  using (tenant_id = current_tenant_id() and can_see_sales(store_id));

drop policy if exists dsm_sel on dinii_store_map;
create policy dsm_sel on dinii_store_map for select to authenticated
  using (tenant_id = current_tenant_id() and is_mas());

drop policy if exists sil_sel on sales_import_log;
create policy sil_sel on sales_import_log for select to authenticated
  using (tenant_id = current_tenant_id() and is_mas());

drop policy if exists sic_sel on sales_import_config;
create policy sic_sel on sales_import_config for select to authenticated
  using (tenant_id = current_tenant_id() and is_mas());
-- 書き込みは上の関数（SECURITY DEFINER）だけ。直接の insert/update/delete ポリシーは作らない。


-- ===== 20261210090000_store_budget.sql =====
-- 店舗ページ v1：予算と目標売上（2本立て。代表 2026-12-10）。
--  ① 予算（本部が決める）：店×月の売上予算・営業利益予算・予算原価率・客数予算。入力=本部（SVは本部スイッチONのとき担当店）。Yリーグの計算に使う。
--  ② 目標売上（店が決める）：店×月の目標売上。入力=店長（自店）。Yリーグには使わない。
--  日割り：月の数字を曜日の重みで日に割る。祝日は土日と同じ重みを初期値に。重みは本部と店長(自店)が設定。
--          予算の日割り手直し=本部、目標の日割り手直し=店長。直した日は印、合計とのズレは表示。
--  書き込みは関数だけ。閲覧は can_see_sales を流用。冪等。

-- 0) 祝日（全社共通）
create table if not exists holidays (
  holiday_date date primary key,
  name text
);
comment on table holidays is '日本の祝日（全社共通）。予算・目標の日割りで祝日の重みを使う日';

-- 1) 予算（本部が決める。店×月）
create table if not exists store_budget (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  store_id      uuid not null references stores(id)  on delete restrict,
  month         date not null,
  sales_budget           numeric,
  operating_profit_budget numeric,
  budget_cost_rate       numeric,   -- 0〜1
  guests_budget          integer,
  updated_by    uuid references people(id) on delete set null,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  unique (tenant_id, store_id, month)
);
comment on table store_budget is '店×月の予算（本部が決める）。Yリーグの予算達成率・原価率差に使う';
create index if not exists idx_sbdg_store_month on store_budget (tenant_id, store_id, month);
drop trigger if exists trg_sbdg_updated on store_budget;
create trigger trg_sbdg_updated before update on store_budget for each row execute function set_updated_at();

-- 2) 目標売上（店が決める。店×月）
create table if not exists store_target (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  store_id      uuid not null references stores(id)  on delete restrict,
  month         date not null,
  target_sales  numeric,
  updated_by    uuid references people(id) on delete set null,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  unique (tenant_id, store_id, month)
);
comment on table store_target is '店×月の目標売上（店長が決める）。予算とは別・Yリーグには使わない';
create index if not exists idx_stgt_store_month on store_target (tenant_id, store_id, month);
drop trigger if exists trg_stgt_updated on store_target;
create trigger trg_stgt_updated before update on store_target for each row execute function set_updated_at();

-- 3) 曜日の重み（店ごと・予算と目標で共通）。weekday 0=日〜6=土、7=祝日。無ければ1。
create table if not exists store_budget_weekday (
  id         uuid primary key default gen_random_uuid(),
  tenant_id  uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  store_id   uuid not null references stores(id)  on delete restrict,
  weekday    smallint not null check (weekday between 0 and 7),
  weight     numeric not null default 1,
  updated_at timestamptz not null default now(),
  unique (tenant_id, store_id, weekday)
);
comment on table store_budget_weekday is '店ごとの曜日の重み（0=日〜6=土、7=祝日）。予算・目標の日割り共通。無い曜日は1';

-- 4) 日別（予算）
create table if not exists store_budget_daily (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  store_id      uuid not null references stores(id)  on delete restrict,
  business_date date not null,
  amount        numeric not null default 0,
  is_edited     boolean not null default false,
  is_closed     boolean not null default false,
  updated_by    uuid references people(id) on delete set null,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  unique (tenant_id, store_id, business_date)
);
comment on table store_budget_daily is '日別予算（本部が手直し可）';
create index if not exists idx_sbdd_store_date on store_budget_daily (tenant_id, store_id, business_date);
drop trigger if exists trg_sbdd_updated on store_budget_daily;
create trigger trg_sbdd_updated before update on store_budget_daily for each row execute function set_updated_at();

-- 5) 日別（目標）
create table if not exists store_target_daily (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  store_id      uuid not null references stores(id)  on delete restrict,
  business_date date not null,
  amount        numeric not null default 0,
  is_edited     boolean not null default false,
  is_closed     boolean not null default false,
  updated_by    uuid references people(id) on delete set null,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  unique (tenant_id, store_id, business_date)
);
comment on table store_target_daily is '日別目標売上（店長が手直し可）';
create index if not exists idx_stdd_store_date on store_target_daily (tenant_id, store_id, business_date);
drop trigger if exists trg_stdd_updated on store_target_daily;
create trigger trg_stdd_updated before update on store_target_daily for each row execute function set_updated_at();

-- 6) 店舗ページの会社設定（SVの予算入力スイッチ。初期OFF）
create table if not exists store_page_config (
  tenant_id       uuid primary key references tenants(id) on delete cascade,
  allow_sv_budget boolean not null default false,  -- SVも担当店の予算を入力できる
  updated_at      timestamptz not null default now()
);
comment on table store_page_config is '店舗ページの会社ごと設定（SVの予算入力可否など）';

-- -------------------------------------------------------------
-- 判定関数
-- -------------------------------------------------------------
-- 店を管理（PLの入力）してよいか：本部=全店／SV(AREA)=担当エリア／店長(LEA)=自店
create or replace function can_manage_store(p_store_id uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select
    is_mas()
    or exists (
      select 1 from role_grants g join stores s on s.id = p_store_id
      where g.person_id = current_person_id() and g.role = 'AREA' and g.scope = 'area'
        and g.scope_id = s.area_id and g.start_on <= current_date and g.end_on is null )
    or exists (
      select 1 from role_grants g
      where g.person_id = current_person_id() and g.role = 'LEA'
        and g.start_on <= current_date and g.end_on is null
        and ( (g.scope = 'store' and g.scope_id = p_store_id)
           or exists (select 1 from assignments a
               where a.person_id = current_person_id() and a.store_id = p_store_id
                 and a.start_on <= current_date and a.end_on is null) ) );
$$;
grant execute on function can_manage_store(uuid) to authenticated;

-- 店長(LEA)が自店か（内部ヘルパー相当）。目標・重みの判定に使う。
create or replace function is_store_leader(p_store_id uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select exists (
    select 1 from role_grants g
    where g.person_id = current_person_id() and g.role = 'LEA'
      and g.start_on <= current_date and g.end_on is null
      and ( (g.scope = 'store' and g.scope_id = p_store_id)
         or exists (select 1 from assignments a
             where a.person_id = current_person_id() and a.store_id = p_store_id
               and a.start_on <= current_date and a.end_on is null) ) );
$$;
grant execute on function is_store_leader(uuid) to authenticated;

-- 予算を入力してよいか：本部＝全店／SV＝会社スイッチONのとき担当エリア（店長は不可）
create or replace function can_edit_budget(p_store_id uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select
    is_mas()
    or ( coalesce((select allow_sv_budget from store_page_config where tenant_id = current_tenant_id()), false)
         and exists (
           select 1 from role_grants g join stores s on s.id = p_store_id
           where g.person_id = current_person_id() and g.role = 'AREA' and g.scope = 'area'
             and g.scope_id = s.area_id and g.start_on <= current_date and g.end_on is null ) );
$$;
grant execute on function can_edit_budget(uuid) to authenticated;

-- 目標売上を入力してよいか：店長＝自店（本部も可）
create or replace function can_edit_target(p_store_id uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select is_mas() or is_store_leader(p_store_id);
$$;
grant execute on function can_edit_target(uuid) to authenticated;

-- 曜日の重みを設定してよいか：本部と店長(自店)
create or replace function can_edit_weights(p_store_id uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select is_mas() or is_store_leader(p_store_id);
$$;
grant execute on function can_edit_weights(uuid) to authenticated;

-- ある店・ある日の曜日重み（祝日は7）。無ければ1。
create or replace function budget_day_weight(p_store uuid, p_date date)
returns numeric language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(
    (select w.weight from store_budget_weekday w
      where w.store_id = p_store
        and w.weekday = case when exists (select 1 from holidays h where h.holiday_date = p_date)
                             then 7 else extract(dow from p_date)::int end),
    1);
$$;
grant execute on function budget_day_weight(uuid, date) to authenticated;

-- -------------------------------------------------------------
-- 日別の配分（予算・目標で共通ロジック。手直し日は上書きしない）
-- -------------------------------------------------------------
create or replace function rebuild_budget_daily(p_store uuid, p_month date)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_tenant uuid := current_tenant_id();
  v_start date := date_trunc('month', p_month)::date;
  v_end   date := (date_trunc('month', p_month) + interval '1 month' - interval '1 day')::date;
  v_amt numeric; v_total_w numeric; d date; v_w numeric;
begin
  select sales_budget into v_amt from store_budget where tenant_id=v_tenant and store_id=p_store and month=v_start;
  v_amt := coalesce(v_amt, 0);
  select coalesce(sum(budget_day_weight(p_store, g::date)),0) into v_total_w
    from generate_series(v_start, v_end, interval '1 day') g;
  d := v_start;
  while d <= v_end loop
    if not exists (select 1 from store_budget_daily where tenant_id=v_tenant and store_id=p_store and business_date=d and is_edited) then
      v_w := budget_day_weight(p_store, d);
      insert into store_budget_daily (tenant_id, store_id, business_date, amount, is_edited, is_closed)
        values (v_tenant, p_store, d, case when v_total_w>0 then round(v_amt*v_w/v_total_w) else 0 end, false, false)
      on conflict (tenant_id, store_id, business_date) do update set amount=excluded.amount, is_edited=false, is_closed=false, updated_at=now();
    end if;
    d := d + 1;
  end loop;
end $$;
revoke execute on function rebuild_budget_daily(uuid, date) from public, anon;
grant execute on function rebuild_budget_daily(uuid, date) to authenticated;

create or replace function rebuild_target_daily(p_store uuid, p_month date)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_tenant uuid := current_tenant_id();
  v_start date := date_trunc('month', p_month)::date;
  v_end   date := (date_trunc('month', p_month) + interval '1 month' - interval '1 day')::date;
  v_amt numeric; v_total_w numeric; d date; v_w numeric;
begin
  select target_sales into v_amt from store_target where tenant_id=v_tenant and store_id=p_store and month=v_start;
  v_amt := coalesce(v_amt, 0);
  select coalesce(sum(budget_day_weight(p_store, g::date)),0) into v_total_w
    from generate_series(v_start, v_end, interval '1 day') g;
  d := v_start;
  while d <= v_end loop
    if not exists (select 1 from store_target_daily where tenant_id=v_tenant and store_id=p_store and business_date=d and is_edited) then
      v_w := budget_day_weight(p_store, d);
      insert into store_target_daily (tenant_id, store_id, business_date, amount, is_edited, is_closed)
        values (v_tenant, p_store, d, case when v_total_w>0 then round(v_amt*v_w/v_total_w) else 0 end, false, false)
      on conflict (tenant_id, store_id, business_date) do update set amount=excluded.amount, is_edited=false, is_closed=false, updated_at=now();
    end if;
    d := d + 1;
  end loop;
end $$;
revoke execute on function rebuild_target_daily(uuid, date) from public, anon;
grant execute on function rebuild_target_daily(uuid, date) to authenticated;

-- -------------------------------------------------------------
-- 書き込み関数
-- -------------------------------------------------------------
-- 予算を保存（本部／SVスイッチ）
create or replace function set_store_budget(
  p_store uuid, p_month date, p_sales numeric, p_profit numeric, p_cost_rate numeric, p_guests integer
) returns boolean language plpgsql security definer set search_path = public, pg_temp as $$
declare v_start date := date_trunc('month', p_month)::date;
begin
  if not can_edit_budget(p_store) then raise exception '権限がありません'; end if;
  if not exists (select 1 from stores where id=p_store and tenant_id=current_tenant_id()) then raise exception 'その店は見つかりません'; end if;
  insert into store_budget (tenant_id, store_id, month, sales_budget, operating_profit_budget, budget_cost_rate, guests_budget, updated_by)
    values (current_tenant_id(), p_store, v_start, p_sales, p_profit, p_cost_rate, p_guests, current_person_id())
  on conflict (tenant_id, store_id, month) do update set
    sales_budget=excluded.sales_budget, operating_profit_budget=excluded.operating_profit_budget,
    budget_cost_rate=excluded.budget_cost_rate, guests_budget=excluded.guests_budget,
    updated_by=excluded.updated_by, updated_at=now();
  perform rebuild_budget_daily(p_store, v_start);
  return true;
end $$;
revoke execute on function set_store_budget(uuid,date,numeric,numeric,numeric,integer) from public, anon;
grant execute on function set_store_budget(uuid,date,numeric,numeric,numeric,integer) to authenticated;

-- 目標売上を保存（店長／本部）
create or replace function set_store_target(p_store uuid, p_month date, p_target numeric)
returns boolean language plpgsql security definer set search_path = public, pg_temp as $$
declare v_start date := date_trunc('month', p_month)::date;
begin
  if not can_edit_target(p_store) then raise exception '権限がありません'; end if;
  if not exists (select 1 from stores where id=p_store and tenant_id=current_tenant_id()) then raise exception 'その店は見つかりません'; end if;
  insert into store_target (tenant_id, store_id, month, target_sales, updated_by)
    values (current_tenant_id(), p_store, v_start, p_target, current_person_id())
  on conflict (tenant_id, store_id, month) do update set target_sales=excluded.target_sales, updated_by=excluded.updated_by, updated_at=now();
  perform rebuild_target_daily(p_store, v_start);
  return true;
end $$;
revoke execute on function set_store_target(uuid,date,numeric) from public, anon;
grant execute on function set_store_target(uuid,date,numeric) to authenticated;

-- 曜日の重みを保存（本部・店長）。予算と目標の両方を配分し直す。
create or replace function set_budget_weekday(p_store uuid, p_weekday smallint, p_weight numeric)
returns boolean language plpgsql security definer set search_path = public, pg_temp as $$
declare m date;
begin
  if not can_edit_weights(p_store) then raise exception '権限がありません'; end if;
  if p_weekday < 0 or p_weekday > 7 then raise exception '曜日が不正です'; end if;
  insert into store_budget_weekday (tenant_id, store_id, weekday, weight)
    values (current_tenant_id(), p_store, p_weekday, greatest(coalesce(p_weight,1),0))
  on conflict (tenant_id, store_id, weekday) do update set weight=excluded.weight, updated_at=now();
  for m in select month from store_budget where tenant_id=current_tenant_id() and store_id=p_store loop
    perform rebuild_budget_daily(p_store, m);
  end loop;
  for m in select month from store_target where tenant_id=current_tenant_id() and store_id=p_store loop
    perform rebuild_target_daily(p_store, m);
  end loop;
  return true;
end $$;
revoke execute on function set_budget_weekday(uuid,smallint,numeric) from public, anon;
grant execute on function set_budget_weekday(uuid,smallint,numeric) to authenticated;

-- 日別予算を手で直す（本部）
create or replace function set_budget_daily(p_store uuid, p_date date, p_amount numeric, p_closed boolean default false)
returns boolean language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not can_edit_budget(p_store) then raise exception '権限がありません'; end if;
  insert into store_budget_daily (tenant_id, store_id, business_date, amount, is_edited, is_closed, updated_by)
    values (current_tenant_id(), p_store, p_date, case when p_closed then 0 else coalesce(p_amount,0) end, true, coalesce(p_closed,false), current_person_id())
  on conflict (tenant_id, store_id, business_date) do update set
    amount=case when excluded.is_closed then 0 else excluded.amount end, is_edited=true, is_closed=excluded.is_closed, updated_by=excluded.updated_by, updated_at=now();
  return true;
end $$;
revoke execute on function set_budget_daily(uuid,date,numeric,boolean) from public, anon;
grant execute on function set_budget_daily(uuid,date,numeric,boolean) to authenticated;

-- 日別目標を手で直す（店長）
create or replace function set_target_daily(p_store uuid, p_date date, p_amount numeric, p_closed boolean default false)
returns boolean language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not can_edit_target(p_store) then raise exception '権限がありません'; end if;
  insert into store_target_daily (tenant_id, store_id, business_date, amount, is_edited, is_closed, updated_by)
    values (current_tenant_id(), p_store, p_date, case when p_closed then 0 else coalesce(p_amount,0) end, true, coalesce(p_closed,false), current_person_id())
  on conflict (tenant_id, store_id, business_date) do update set
    amount=case when excluded.is_closed then 0 else excluded.amount end, is_edited=true, is_closed=excluded.is_closed, updated_by=excluded.updated_by, updated_at=now();
  return true;
end $$;
revoke execute on function set_target_daily(uuid,date,numeric,boolean) from public, anon;
grant execute on function set_target_daily(uuid,date,numeric,boolean) to authenticated;

-- 日別を自動配分に戻す
create or replace function reset_budget_daily(p_store uuid, p_date date)
returns boolean language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not can_edit_budget(p_store) then raise exception '権限がありません'; end if;
  update store_budget_daily set is_edited=false, is_closed=false where tenant_id=current_tenant_id() and store_id=p_store and business_date=p_date;
  perform rebuild_budget_daily(p_store, p_date);
  return true;
end $$;
revoke execute on function reset_budget_daily(uuid,date) from public, anon;
grant execute on function reset_budget_daily(uuid,date) to authenticated;

create or replace function reset_target_daily(p_store uuid, p_date date)
returns boolean language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not can_edit_target(p_store) then raise exception '権限がありません'; end if;
  update store_target_daily set is_edited=false, is_closed=false where tenant_id=current_tenant_id() and store_id=p_store and business_date=p_date;
  perform rebuild_target_daily(p_store, p_date);
  return true;
end $$;
revoke execute on function reset_target_daily(uuid,date) from public, anon;
grant execute on function reset_target_daily(uuid,date) to authenticated;

-- 会社設定（SVの予算入力スイッチ）。本部だけ。
create or replace function set_store_page_config(p_allow_sv_budget boolean)
returns boolean language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not is_mas() then raise exception '権限がありません'; end if;
  insert into store_page_config (tenant_id, allow_sv_budget, updated_at)
    values (current_tenant_id(), coalesce(p_allow_sv_budget,false), now())
  on conflict (tenant_id) do update set allow_sv_budget=excluded.allow_sv_budget, updated_at=now();
  return true;
end $$;
revoke execute on function set_store_page_config(boolean) from public, anon;
grant execute on function set_store_page_config(boolean) to authenticated;

-- -------------------------------------------------------------
-- RLS（閲覧は can_see_sales。祝日は全員読める。書き込みは関数だけ）
-- -------------------------------------------------------------
alter table holidays             enable row level security;
alter table store_budget         enable row level security;
alter table store_target         enable row level security;
alter table store_budget_weekday enable row level security;
alter table store_budget_daily   enable row level security;
alter table store_target_daily   enable row level security;
alter table store_page_config    enable row level security;

drop policy if exists hol_sel on holidays;
create policy hol_sel on holidays for select to authenticated using (true);
drop policy if exists sbdg_sel on store_budget;
create policy sbdg_sel on store_budget for select to authenticated using (tenant_id=current_tenant_id() and can_see_sales(store_id));
drop policy if exists stgt_sel on store_target;
create policy stgt_sel on store_target for select to authenticated using (tenant_id=current_tenant_id() and can_see_sales(store_id));
drop policy if exists sbwk_sel on store_budget_weekday;
create policy sbwk_sel on store_budget_weekday for select to authenticated using (tenant_id=current_tenant_id() and can_see_sales(store_id));
drop policy if exists sbdd_sel on store_budget_daily;
create policy sbdd_sel on store_budget_daily for select to authenticated using (tenant_id=current_tenant_id() and can_see_sales(store_id));
drop policy if exists stdd_sel on store_target_daily;
create policy stdd_sel on store_target_daily for select to authenticated using (tenant_id=current_tenant_id() and can_see_sales(store_id));
drop policy if exists spc_sel on store_page_config;
create policy spc_sel on store_page_config for select to authenticated using (tenant_id=current_tenant_id());

-- 祝日の初期データ（2026〜2027・日本の祝日）。冪等。
insert into holidays (holiday_date, name) values
  ('2026-01-01','元日'),('2026-01-12','成人の日'),('2026-02-11','建国記念の日'),
  ('2026-02-23','天皇誕生日'),('2026-03-20','春分の日'),('2026-04-29','昭和の日'),
  ('2026-05-03','憲法記念日'),('2026-05-04','みどりの日'),('2026-05-05','こどもの日'),
  ('2026-05-06','振替休日'),('2026-07-20','海の日'),('2026-08-11','山の日'),
  ('2026-09-21','敬老の日'),('2026-09-22','国民の休日'),('2026-09-23','秋分の日'),
  ('2026-10-12','スポーツの日'),('2026-11-03','文化の日'),('2026-11-23','勤労感謝の日'),
  ('2027-01-01','元日'),('2027-01-11','成人の日'),('2027-02-11','建国記念の日'),
  ('2027-02-23','天皇誕生日'),('2027-03-21','春分の日'),('2027-03-22','振替休日'),
  ('2027-04-29','昭和の日'),('2027-05-03','憲法記念日'),('2027-05-04','みどりの日'),
  ('2027-05-05','こどもの日'),('2027-07-19','海の日'),('2027-08-11','山の日'),
  ('2027-09-20','敬老の日'),('2027-09-23','秋分の日'),('2027-10-11','スポーツの日'),
  ('2027-11-03','文化の日'),('2027-11-23','勤労感謝の日')
on conflict (holiday_date) do nothing;


-- ===== 20261210100000_store_pl.sql =====
-- 店舗ページ v1：店舗PL（今のポータルの「店舗PL」を引き継ぐ）。仕様書 PL機能_仕様書.md のとおり。
--  ・科目マスタ（コードを直さず足せる）／月次PL（1店×1月）／科目ごとの値／取込ログ
--  ・売上・客数はダイニー(store_daily_sales)の月合計を優先。無い月だけ上書き値を使う。
--  ・計算(calc)科目は読み出し時に計算（lib/pl.ts）。保存は manual/fixed と貼り付け上書き値だけ。
--  入力：店長以上（店長=自店／SV=担当エリア／本部=全店）。確定解除は本部だけ。
--  閲覧：can_see_sales を流用（FC店は lib 側で一覧から除外）。冪等。

-- 1) 科目マスタ（会社ごと）
create table if not exists pl_account (
  id         uuid primary key default gen_random_uuid(),
  tenant_id  uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  key        text not null,                 -- 内部キー（例 rent）
  name       text not null,                 -- 表示名（例 家賃）
  section    text not null,                 -- 売上/売上内訳/原価/人件費/販管費/指標/計
  input_type text not null check (input_type in ('auto','calc','fixed','manual')),
  is_rate    boolean not null default false, -- %（売上比）を出すか
  in_pl      boolean not null default true,  -- PL表に出すか（フード/ドリンク売上・仕入は指標計算用で非表示）
  sort_order integer not null default 0,
  aliases    text,                           -- 貼り付け照合の別表記（カンマ区切り）
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id, key)
);
comment on table pl_account is 'PLの科目マスタ。コードを直さず足せる。input_type=auto(ダイニー)/calc(計算)/fixed(前月引継)/manual(手入力)';
create index if not exists idx_plac_tenant_sort on pl_account (tenant_id, sort_order);
drop trigger if exists trg_plac_updated on pl_account;
create trigger trg_plac_updated before update on pl_account for each row execute function set_updated_at();

-- 2) 月次PL（1店×1月）
create table if not exists pl_statement (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  store_id      uuid not null references stores(id)  on delete restrict,
  month         date not null,                 -- その月の1日
  status        text not null default 'draft' check (status in ('draft','confirmed')),
  sales_override  numeric,                      -- ダイニーが無い月だけ使う売上
  guests_override integer,                      -- 同・客数
  note          text,
  confirmed_by  uuid references people(id) on delete set null,
  confirmed_at  timestamptz,
  updated_by    uuid references people(id) on delete set null,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  unique (tenant_id, store_id, month)
);
comment on table pl_statement is '店×月のPL。下書き/確定。売上・客数はダイニー優先、無い月だけ上書き値';
create index if not exists idx_plst_store_month on pl_statement (tenant_id, store_id, month);
drop trigger if exists trg_plst_updated on pl_statement;
create trigger trg_plst_updated before update on pl_statement for each row execute function set_updated_at();

-- 3) 科目ごとの値（manual/fixed と 貼り付け上書き値）。calc科目は保存しない（読み出し時に計算）。
create table if not exists pl_line (
  id           uuid primary key default gen_random_uuid(),
  tenant_id    uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  statement_id uuid not null references pl_statement(id) on delete cascade,
  account_key  text not null,
  amount       numeric,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  unique (statement_id, account_key)
);
comment on table pl_line is 'PLの科目ごとの値（手入力・前月引継・貼り付け上書き）';
drop trigger if exists trg_plln_updated on pl_line;
create trigger trg_plln_updated before update on pl_line for each row execute function set_updated_at();

-- 4) 取込ログ（貼り付け）
create table if not exists pl_import_log (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  store_id    uuid references stores(id) on delete set null,
  month       date,
  matched     integer not null default 0,
  unmatched   jsonb not null default '[]'::jsonb,   -- 未対応の科目名
  warnings    jsonb not null default '[]'::jsonb,   -- 店名/月の食い違い・ダイニー未取得日・ズレ
  imported_by uuid references people(id) on delete set null,
  created_at  timestamptz not null default now()
);
comment on table pl_import_log is 'PL貼り付け取込の記録（照合数・未対応科目・警告）';
create index if not exists idx_plim_tenant on pl_import_log (tenant_id, created_at desc);

-- -------------------------------------------------------------
-- 書き込み関数
-- -------------------------------------------------------------
-- PLを保存。p_lines=[{key,amount}]（manual/fixed と 貼り付け上書き値：仕入れ高の合計・各原価率）。
--  calc科目(原価・粗利益・人件費・営業利益 等)は渡さない（読み出し時に計算）。
create or replace function save_pl(
  p_store uuid, p_month date, p_lines jsonb, p_status text default 'draft',
  p_sales_override numeric default null, p_guests_override integer default null
) returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_tenant uuid := current_tenant_id();
  v_start date := date_trunc('month', p_month)::date;
  v_stmt uuid; v_status text; l jsonb; v_cnt int := 0;
begin
  if not can_manage_store(p_store) then raise exception '権限がありません'; end if;
  if not exists (select 1 from stores where id = p_store and tenant_id = v_tenant) then
    raise exception 'その店は見つかりません'; end if;
  v_status := case when p_status = 'confirmed' then 'confirmed' else 'draft' end;

  insert into pl_statement (tenant_id, store_id, month, status, sales_override, guests_override, updated_by,
                            confirmed_by, confirmed_at)
    values (v_tenant, p_store, v_start, v_status, p_sales_override, p_guests_override, current_person_id(),
            case when v_status='confirmed' then current_person_id() end,
            case when v_status='confirmed' then now() end)
  on conflict (tenant_id, store_id, month) do update set
    status = excluded.status, sales_override = excluded.sales_override, guests_override = excluded.guests_override,
    updated_by = excluded.updated_by,
    confirmed_by = case when excluded.status='confirmed' then current_person_id() else null end,
    confirmed_at = case when excluded.status='confirmed' then now() else null end,
    updated_at = now()
  returning id into v_stmt;

  -- 科目の値を入れ直す（渡された科目だけ上書き・それ以外は残す）
  for l in select * from jsonb_array_elements(coalesce(p_lines, '[]'::jsonb)) loop
    if l ? 'key' then
      insert into pl_line (tenant_id, statement_id, account_key, amount)
        values (v_tenant, v_stmt, l->>'key', nullif(l->>'amount','')::numeric)
      on conflict (statement_id, account_key) do update set amount = excluded.amount, updated_at = now();
      v_cnt := v_cnt + 1;
    end if;
  end loop;

  return jsonb_build_object('statement_id', v_stmt, 'status', v_status, 'lines', v_cnt);
end $$;
revoke execute on function save_pl(uuid,date,jsonb,text,numeric,integer) from public, anon;
grant execute on function save_pl(uuid,date,jsonb,text,numeric,integer) to authenticated;

-- 取込ログを書く
create or replace function log_pl_import(p_store uuid, p_month date, p_matched int, p_unmatched jsonb, p_warnings jsonb)
returns boolean language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not can_manage_store(p_store) then raise exception '権限がありません'; end if;
  insert into pl_import_log (tenant_id, store_id, month, matched, unmatched, warnings, imported_by)
    values (current_tenant_id(), p_store, date_trunc('month',p_month)::date, p_matched,
            coalesce(p_unmatched,'[]'::jsonb), coalesce(p_warnings,'[]'::jsonb), current_person_id());
  return true;
end $$;
revoke execute on function log_pl_import(uuid,date,int,jsonb,jsonb) from public, anon;
grant execute on function log_pl_import(uuid,date,int,jsonb,jsonb) to authenticated;

-- 確定／確定解除
create or replace function set_pl_status(p_store uuid, p_month date, p_status text)
returns boolean language plpgsql security definer set search_path = public, pg_temp as $$
declare v_start date := date_trunc('month', p_month)::date;
begin
  if p_status = 'confirmed' then
    if not can_manage_store(p_store) then raise exception '権限がありません'; end if;
  else
    -- 確定解除は本部だけ
    if not is_mas() then raise exception '確定を解除できるのは本部だけです'; end if;
  end if;
  update pl_statement set
    status = case when p_status='confirmed' then 'confirmed' else 'draft' end,
    confirmed_by = case when p_status='confirmed' then current_person_id() else null end,
    confirmed_at = case when p_status='confirmed' then now() else null end,
    updated_by = current_person_id(), updated_at = now()
  where tenant_id = current_tenant_id() and store_id = p_store and month = v_start;
  return found;
end $$;
revoke execute on function set_pl_status(uuid,date,text) from public, anon;
grant execute on function set_pl_status(uuid,date,text) to authenticated;

-- 科目マスタを足す・直す（本部だけ）
create or replace function set_pl_account(
  p_key text, p_name text, p_section text, p_input_type text,
  p_is_rate boolean, p_in_pl boolean, p_sort int, p_aliases text
) returns boolean language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not is_mas() then raise exception '権限がありません'; end if;
  insert into pl_account (tenant_id, key, name, section, input_type, is_rate, in_pl, sort_order, aliases)
    values (current_tenant_id(), p_key, p_name, p_section, p_input_type, coalesce(p_is_rate,false), coalesce(p_in_pl,true), coalesce(p_sort,0), p_aliases)
  on conflict (tenant_id, key) do update set
    name=excluded.name, section=excluded.section, input_type=excluded.input_type,
    is_rate=excluded.is_rate, in_pl=excluded.in_pl, sort_order=excluded.sort_order, aliases=excluded.aliases, updated_at=now();
  return true;
end $$;
revoke execute on function set_pl_account(text,text,text,text,boolean,boolean,int,text) from public, anon;
grant execute on function set_pl_account(text,text,text,text,boolean,boolean,int,text) to authenticated;

-- -------------------------------------------------------------
-- RLS
-- -------------------------------------------------------------
alter table pl_account    enable row level security;
alter table pl_statement  enable row level security;
alter table pl_line       enable row level security;
alter table pl_import_log enable row level security;

drop policy if exists plac_sel on pl_account;
create policy plac_sel on pl_account for select to authenticated
  using (tenant_id = current_tenant_id());

drop policy if exists plst_sel on pl_statement;
create policy plst_sel on pl_statement for select to authenticated
  using (tenant_id = current_tenant_id() and can_see_sales(store_id));

drop policy if exists plln_sel on pl_line;
create policy plln_sel on pl_line for select to authenticated
  using (tenant_id = current_tenant_id()
     and exists (select 1 from pl_statement s where s.id = statement_id and can_see_sales(s.store_id)));

drop policy if exists plim_sel on pl_import_log;
create policy plim_sel on pl_import_log for select to authenticated
  using (tenant_id = current_tenant_id() and is_mas());
-- 書き込みは上の関数（SECURITY DEFINER）だけ。

-- -------------------------------------------------------------
-- 科目マスタの初期データ（yellowテナント）。仕様書 1-2 のとおり。冪等。
-- -------------------------------------------------------------
insert into pl_account (tenant_id, key, name, section, input_type, is_rate, in_pl, sort_order, aliases) values
  ('0000ffff-0000-0000-0000-000000000001','sales','売上（税抜）','売上','auto',false,true,10,null),
  ('0000ffff-0000-0000-0000-000000000001','food_sales','フード売上（税抜）','売上内訳','auto',false,false,11,null),
  ('0000ffff-0000-0000-0000-000000000001','drink_sales','ドリンク売上（税抜）','売上内訳','auto',false,false,12,null),
  ('0000ffff-0000-0000-0000-000000000001','open_inventory','月初在庫','原価','calc',false,true,20,'期首在庫'),
  ('0000ffff-0000-0000-0000-000000000001','food_purchase','食材仕入高','原価','manual',false,false,21,null),
  ('0000ffff-0000-0000-0000-000000000001','drink_purchase','ドリンク仕入高','原価','manual',false,false,22,null),
  ('0000ffff-0000-0000-0000-000000000001','purchase','仕入れ高','原価','calc',false,true,23,'仕入高,仕入'),
  ('0000ffff-0000-0000-0000-000000000001','close_inventory','月末在庫','原価','calc',false,true,24,'期末在庫'),
  ('0000ffff-0000-0000-0000-000000000001','cost','原価','原価','calc',true,true,25,null),
  ('0000ffff-0000-0000-0000-000000000001','gross_profit','粗利益','計','calc',true,true,30,null),
  ('0000ffff-0000-0000-0000-000000000001','salary','社員給与','人件費','fixed',false,true,40,null),
  ('0000ffff-0000-0000-0000-000000000001','help_adjust','ヘルプ調整','人件費','manual',false,true,41,null),
  ('0000ffff-0000-0000-0000-000000000001','parttime_wage','アルバイト給与','人件費','manual',false,true,42,null),
  ('0000ffff-0000-0000-0000-000000000001','timee','タイミー','人件費','manual',false,true,43,null),
  ('0000ffff-0000-0000-0000-000000000001','labor_cost','人件費','人件費','calc',true,true,44,null),
  ('0000ffff-0000-0000-0000-000000000001','transport','交通費','販管費','manual',false,true,50,null),
  ('0000ffff-0000-0000-0000-000000000001','advertising','広告宣伝費','販管費','manual',true,true,51,null),
  ('0000ffff-0000-0000-0000-000000000001','recruiting_cost','募集費','販管費','manual',true,true,52,null),
  ('0000ffff-0000-0000-0000-000000000001','utilities','電気代・ガス代・水道代','販管費','manual',false,true,53,null),
  ('0000ffff-0000-0000-0000-000000000001','allowance','引当金','販管費','manual',false,true,54,null),
  ('0000ffff-0000-0000-0000-000000000001','legal_welfare','法定福利費','販管費','manual',true,true,55,null),
  ('0000ffff-0000-0000-0000-000000000001','welfare','厚生費','販管費','manual',false,true,56,null),
  ('0000ffff-0000-0000-0000-000000000001','depreciation','減価償却費','販管費','fixed',true,true,57,null),
  ('0000ffff-0000-0000-0000-000000000001','rent','家賃','販管費','fixed',true,true,58,null),
  ('0000ffff-0000-0000-0000-000000000001','repair','修繕費','販管費','manual',false,true,59,null),
  ('0000ffff-0000-0000-0000-000000000001','sanitation','衛生管理費','販管費','fixed',false,true,60,null),
  ('0000ffff-0000-0000-0000-000000000001','communication','通信費','販管費','fixed',false,true,61,null),
  ('0000ffff-0000-0000-0000-000000000001','supplies','備品消耗品費','販管費','manual',false,true,62,'消耗品費,備品費'),
  ('0000ffff-0000-0000-0000-000000000001','tax_insurance','租税公課・保険料','販管費','manual',false,true,63,null),
  ('0000ffff-0000-0000-0000-000000000001','fee','支払手数料','販管費','manual',false,true,64,null),
  ('0000ffff-0000-0000-0000-000000000001','royalty','ロイヤリティ','販管費','fixed',true,true,65,null),
  ('0000ffff-0000-0000-0000-000000000001','hq_fee','本部費','販管費','fixed',true,true,66,null),
  ('0000ffff-0000-0000-0000-000000000001','voucher','金券費','販管費','manual',true,true,67,null),
  ('0000ffff-0000-0000-0000-000000000001','other','その他','販管費','manual',false,true,68,null),
  ('0000ffff-0000-0000-0000-000000000001','rd','研究開発費','販管費','manual',false,true,69,null),
  ('0000ffff-0000-0000-0000-000000000001','sga_total','販管費計','計','calc',true,true,70,null),
  ('0000ffff-0000-0000-0000-000000000001','operating_profit','営業利益','計','calc',true,true,80,null),
  ('0000ffff-0000-0000-0000-000000000001','guests','客数','指標','auto',false,true,90,null),
  ('0000ffff-0000-0000-0000-000000000001','avg_spend','客単価','指標','calc',false,true,91,null),
  ('0000ffff-0000-0000-0000-000000000001','food_inventory','食材在庫金額','指標','manual',false,true,92,null),
  ('0000ffff-0000-0000-0000-000000000001','drink_inventory','ドリンク在庫金額','指標','manual',false,true,93,null),
  ('0000ffff-0000-0000-0000-000000000001','labor_hours','総労働時間','指標','manual',false,true,94,'労働時間'),
  ('0000ffff-0000-0000-0000-000000000001','sales_per_hour','人時売上','指標','calc',false,true,95,null),
  ('0000ffff-0000-0000-0000-000000000001','fl_cost','FLコスト','指標','calc',true,true,96,null),
  ('0000ffff-0000-0000-0000-000000000001','food_cost_rate','食材原価率','指標','calc',false,true,97,'食材原価率(%),フード原価率'),
  ('0000ffff-0000-0000-0000-000000000001','drink_cost_rate','ドリンク原価率','指標','calc',false,true,98,'ドリンク原価率(%)'),
  ('0000ffff-0000-0000-0000-000000000001','fl_rate','FLコスト率','指標','calc',false,true,99,'FLコスト率(%),FL率'),
  ('0000ffff-0000-0000-0000-000000000001','labor_per_hour','時間当たり人件費','指標','calc',false,true,100,'時間あたり人件費,人時人件費'),
  ('0000ffff-0000-0000-0000-000000000001','business_days','営業日数','指標','manual',false,true,101,'営業日')
on conflict (tenant_id, key) do nothing;


-- ===== 20261210110000_y_league.sql =====
-- 店舗ページ v1：Yリーグ（200点）。配点・基準・解放段階を設定テーブルで持ち、本部が画面で変えられる。
--  ・期（シーズン）＝4か月。1月/5月/9月始まり（設定で変えられる）。
--  ・5分類（売上20/利益40/営業クオリティ40/組織50/顧客満足度50）＋項目＋基準バンド。
--  ・解放の段階（5段階）。未解放は🔒。点数は解放した項目だけで出す。
--  ・期の途中で配点を変えても、その期は期初の設定で計算する＝設定は「期ごと」に持つ。
--  ・基準はすべて status:review の暫定値（承認後に数値だけ直す）。変更は記録に残す。
--  点数そのものの計算は lib/y-league.ts（読み出し時）。ここは設定と記録と置き場所。冪等。

-- 1) 期（シーズン）
create table if not exists y_league_season (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  name        text not null,
  start_month date not null,     -- 期の最初の月（1日）
  end_month   date not null,     -- 期の最後の月（1日）
  is_current  boolean not null default false,
  created_at  timestamptz not null default now(),
  unique (tenant_id, start_month)
);
comment on table y_league_season is 'Yリーグの期（4か月・1/5/9月始まり）。設定は期ごとに固定';

-- 2) 5分類（期ごと）
create table if not exists y_league_category (
  id         uuid primary key default gen_random_uuid(),
  tenant_id  uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  season_id  uuid not null references y_league_season(id) on delete cascade,
  code       text not null,
  name       text not null,
  max_points numeric not null,
  sort_order integer not null default 0,
  unique (season_id, code)
);
comment on table y_league_category is 'Yリーグの5分類（期ごと・配点）';

-- 3) 項目（期ごと）
create table if not exists y_league_item (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  season_id     uuid not null references y_league_season(id) on delete cascade,
  category_code text not null,
  code          text not null,
  name          text not null,
  max_points    numeric not null,
  auto          boolean not null default false,  -- v1で自動採点できるか
  metric_key    text,                            -- 自動採点の指標キー
  unlock_stage  text not null default '未解放'
                check (unlock_stage in ('未解放','計測開始','店舗公開・試験運用','正式KPI','Yリーグ連携')),
  sort_order    integer not null default 0,
  unique (season_id, code)
);
comment on table y_league_item is 'Yリーグの項目（期ごと・配点・解放段階）。解放＝正式KPI/Yリーグ連携で点数に入る';

-- 4) 点数の基準バンド（期ごと・項目ごと）。raw値が [lower, upper) に入れば points。
create table if not exists y_league_threshold (
  id         uuid primary key default gen_random_uuid(),
  tenant_id  uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  season_id  uuid not null references y_league_season(id) on delete cascade,
  item_code  text not null,
  lower      numeric,       -- 下限（null=-∞）。この値以上
  upper      numeric,       -- 上限（null=+∞）。この値未満
  points     numeric not null,
  sort_order integer not null default 0
);
comment on table y_league_threshold is 'Yリーグの点数バンド（raw値→点）。本部が変えられる';
create index if not exists idx_ylth on y_league_threshold (season_id, item_code, sort_order);

-- 5) 点数の置き場所（スナップショット。v1は読み出し時に計算、ここは将来の保存用）
create table if not exists y_league_score (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  store_id    uuid not null references stores(id) on delete restrict,
  season_id   uuid not null references y_league_season(id) on delete cascade,
  item_code   text not null,
  raw_value   numeric,
  points      numeric,
  computed_at timestamptz not null default now(),
  unique (tenant_id, store_id, season_id, item_code)
);
comment on table y_league_score is 'Yリーグの点数（店×期×項目）。v1は読み出し時に計算。将来のスナップショット用';

-- 6) 変更の記録
create table if not exists y_league_change_log (
  id         uuid primary key default gen_random_uuid(),
  tenant_id  uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  changed_by uuid references people(id) on delete set null,
  changed_at timestamptz not null default now(),
  summary    text not null,
  detail     jsonb
);
comment on table y_league_change_log is 'Yリーグの基準・配点・解放段階の変更記録';
create index if not exists idx_ylchg on y_league_change_log (tenant_id, changed_at desc);

-- -------------------------------------------------------------
-- 期に初期設定（5分類・項目・基準バンド）を入れる。内部用・冪等。
-- -------------------------------------------------------------
create or replace function seed_y_league_season_for(p_tenant uuid, p_season uuid)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare v_tenant uuid := p_tenant;
begin
  -- 分類
  insert into y_league_category (tenant_id, season_id, code, name, max_points, sort_order) values
    (v_tenant,p_season,'sales','売上',20,1),
    (v_tenant,p_season,'profit','利益',40,2),
    (v_tenant,p_season,'quality','営業クオリティ',40,3),
    (v_tenant,p_season,'organization','組織',50,4),
    (v_tenant,p_season,'customer','顧客満足度',50,5)
  on conflict (season_id, code) do nothing;

  -- 項目（v1自動＝売上/利益の5項目は正式KPI、それ以外は未解放🔒）
  insert into y_league_item (tenant_id, season_id, category_code, code, name, max_points, auto, metric_key, unlock_stage, sort_order) values
    (v_tenant,p_season,'sales','sales_yoy','売上 昨対',10,true,'sales_yoy','正式KPI',1),
    (v_tenant,p_season,'sales','sales_budget','売上 予算達成率',10,true,'sales_budget_rate','正式KPI',2),
    (v_tenant,p_season,'profit','op_profit_budget','営業利益 予算達成率',10,true,'profit_budget_rate','正式KPI',1),
    (v_tenant,p_season,'profit','cost_rate','原価率',15,true,'cost_rate_diff','正式KPI',2),
    (v_tenant,p_season,'profit','sph','人時売上',15,true,'sales_per_hour','正式KPI',3),
    (v_tenant,p_season,'quality','qsca_q','Q（クオリティ）',10,false,null,'未解放',1),
    (v_tenant,p_season,'quality','qsca_s','S（サービス）',10,false,null,'未解放',2),
    (v_tenant,p_season,'quality','qsca_c','C（クレンリネス）',10,false,null,'未解放',3),
    (v_tenant,p_season,'quality','qsca_a','A（アトモスフィア）',10,false,null,'未解放',4),
    (v_tenant,p_season,'organization','people_power','現在の人材力',15,false,null,'未解放',1),
    (v_tenant,p_season,'organization','growth','成長力',15,false,null,'未解放',2),
    (v_tenant,p_season,'organization','forum','キャストフォーラム',20,false,null,'未解放',3),
    (v_tenant,p_season,'customer','g_rating','Google口コミ評価',10,false,null,'未解放',1),
    (v_tenant,p_season,'customer','g_rate','Google口コミ獲得率',10,false,null,'未解放',2),
    (v_tenant,p_season,'customer','cs','お客様満足度',15,false,null,'未解放',3),
    (v_tenant,p_season,'customer','revisit','再来店意欲',15,false,null,'未解放',4)
  on conflict (season_id, code) do nothing;

  -- 基準バンド（暫定値）。既にあれば入れ直さない。
  if not exists (select 1 from y_league_threshold where season_id = p_season) then
    -- 率系（昨対・予算達成率・営業利益予算達成率）10点
    insert into y_league_threshold (tenant_id, season_id, item_code, lower, upper, points, sort_order)
    select v_tenant, p_season, code, lower, upper, points, so
    from (values ('sales_yoy'),('sales_budget'),('op_profit_budget')) as it(code)
    cross join (values
      (null::numeric, 0.98::numeric, 0::numeric, 1),
      (0.98, 1.00, 1, 2),
      (1.00, 1.05, 5, 3),
      (1.05, 1.10, 7, 4),
      (1.10, null, 10, 5)
    ) as b(lower, upper, points, so);

    -- 原価率（予算原価率との差＝ポイント。低いほど良い）15点
    insert into y_league_threshold (tenant_id, season_id, item_code, lower, upper, points, sort_order) values
      (v_tenant,p_season,'cost_rate',null,0.0000001,15,1),
      (v_tenant,p_season,'cost_rate',0.0000001,0.5,12,2),
      (v_tenant,p_season,'cost_rate',0.5,1,9,3),
      (v_tenant,p_season,'cost_rate',1,1.5,6,4),
      (v_tenant,p_season,'cost_rate',1.5,2,3,5),
      (v_tenant,p_season,'cost_rate',2,null,0,6);

    -- 人時売上（円）15点
    insert into y_league_threshold (tenant_id, season_id, item_code, lower, upper, points, sort_order) values
      (v_tenant,p_season,'sph',null,5000,0,1),
      (v_tenant,p_season,'sph',5000,5500,3,2),
      (v_tenant,p_season,'sph',5500,6000,6,3),
      (v_tenant,p_season,'sph',6000,6500,9,4),
      (v_tenant,p_season,'sph',6500,7000,12,5),
      (v_tenant,p_season,'sph',7000,null,15,6);
  end if;
end $$;
revoke execute on function seed_y_league_season_for(uuid,uuid) from public, anon;
grant execute on function seed_y_league_season_for(uuid,uuid) to authenticated, service_role;

-- 当会社に初期設定を入れる（current_tenant_id を使う薄いラッパー）
create or replace function seed_y_league_defaults(p_season uuid)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  perform seed_y_league_season_for(current_tenant_id(), p_season);
end $$;
revoke execute on function seed_y_league_defaults(uuid) from public, anon;
grant execute on function seed_y_league_defaults(uuid) to authenticated;

-- 期を作る（本部）。初期設定も入れる。make_current=true なら当期にする。
create or replace function create_y_league_season(p_name text, p_start date, p_end date, p_make_current boolean default false)
returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare v_id uuid; v_tenant uuid := current_tenant_id();
begin
  if not is_mas() then raise exception '権限がありません'; end if;
  insert into y_league_season (tenant_id, name, start_month, end_month, is_current)
    values (v_tenant, p_name, date_trunc('month',p_start)::date, date_trunc('month',p_end)::date, coalesce(p_make_current,false))
  on conflict (tenant_id, start_month) do update set name=excluded.name, end_month=excluded.end_month
  returning id into v_id;
  if coalesce(p_make_current,false) then
    update y_league_season set is_current = (id = v_id) where tenant_id = v_tenant;
  end if;
  perform seed_y_league_defaults(v_id);
  return v_id;
end $$;
revoke execute on function create_y_league_season(text,date,date,boolean) from public, anon;
grant execute on function create_y_league_season(text,date,date,boolean) to authenticated;

-- 変更を記録する。内部用。
create or replace function log_y_league_change(p_summary text, p_detail jsonb)
returns void language sql security definer set search_path = public, pg_temp as $$
  insert into y_league_change_log (tenant_id, changed_by, summary, detail)
    values (current_tenant_id(), current_person_id(), p_summary, p_detail);
$$;
revoke execute on function log_y_league_change(text,jsonb) from public, anon;
grant execute on function log_y_league_change(text,jsonb) to authenticated;

-- 項目の解放段階・配点を変える（本部）。記録に残す。
create or replace function set_y_league_item(p_season uuid, p_code text, p_stage text, p_points numeric)
returns boolean language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not is_mas() then raise exception '権限がありません'; end if;
  update y_league_item set
    unlock_stage = coalesce(p_stage, unlock_stage),
    max_points   = coalesce(p_points, max_points)
  where tenant_id = current_tenant_id() and season_id = p_season and code = p_code;
  if not found then raise exception 'その項目は見つかりません'; end if;
  perform log_y_league_change('項目を変更: '||p_code, jsonb_build_object('season',p_season,'code',p_code,'stage',p_stage,'points',p_points));
  return true;
end $$;
revoke execute on function set_y_league_item(uuid,text,text,numeric) from public, anon;
grant execute on function set_y_league_item(uuid,text,text,numeric) to authenticated;

-- 基準バンドを入れ直す（本部）。項目まるごと置き換え。記録に残す。
create or replace function set_y_league_thresholds(p_season uuid, p_code text, p_bands jsonb)
returns boolean language plpgsql security definer set search_path = public, pg_temp as $$
declare b jsonb; i int := 0;
begin
  if not is_mas() then raise exception '権限がありません'; end if;
  delete from y_league_threshold where tenant_id = current_tenant_id() and season_id = p_season and item_code = p_code;
  for b in select * from jsonb_array_elements(coalesce(p_bands,'[]'::jsonb)) loop
    i := i + 1;
    insert into y_league_threshold (tenant_id, season_id, item_code, lower, upper, points, sort_order)
      values (current_tenant_id(), p_season, p_code,
              nullif(b->>'lower','')::numeric, nullif(b->>'upper','')::numeric, (b->>'points')::numeric, i);
  end loop;
  perform log_y_league_change('基準を変更: '||p_code, jsonb_build_object('season',p_season,'code',p_code,'bands',p_bands));
  return true;
end $$;
revoke execute on function set_y_league_thresholds(uuid,text,jsonb) from public, anon;
grant execute on function set_y_league_thresholds(uuid,text,jsonb) to authenticated;

-- -------------------------------------------------------------
-- RLS（設定は会社の人は読める・変更は本部だけ関数経由。変更記録は本部だけ）
-- -------------------------------------------------------------
alter table y_league_season    enable row level security;
alter table y_league_category  enable row level security;
alter table y_league_item      enable row level security;
alter table y_league_threshold enable row level security;
alter table y_league_score     enable row level security;
alter table y_league_change_log enable row level security;

drop policy if exists yls_sel on y_league_season;
create policy yls_sel on y_league_season for select to authenticated using (tenant_id = current_tenant_id());
drop policy if exists ylc_sel on y_league_category;
create policy ylc_sel on y_league_category for select to authenticated using (tenant_id = current_tenant_id());
drop policy if exists yli_sel on y_league_item;
create policy yli_sel on y_league_item for select to authenticated using (tenant_id = current_tenant_id());
drop policy if exists ylt_sel on y_league_threshold;
create policy ylt_sel on y_league_threshold for select to authenticated using (tenant_id = current_tenant_id());
drop policy if exists ylsc_sel on y_league_score;
create policy ylsc_sel on y_league_score for select to authenticated using (tenant_id = current_tenant_id() and can_see_sales(store_id));
drop policy if exists ylchg_sel on y_league_change_log;
create policy ylchg_sel on y_league_change_log for select to authenticated using (tenant_id = current_tenant_id() and is_mas());

-- -------------------------------------------------------------
-- 期の初期データ（yellow）。当期＝今日(2026-12)を含む 2026-09〜2026-12、次期も作る。
-- -------------------------------------------------------------
do $$
declare v_tenant uuid := '0000ffff-0000-0000-0000-000000000001'; s uuid;
begin
  perform set_config('request.jwt.claims', json_build_object('role','service_role')::text, true);
  -- seed系関数は current_tenant_id() を使うので、直接 insert してから seed を呼ぶ
  if not exists (select 1 from y_league_season where tenant_id = v_tenant and start_month = '2026-09-01') then
    insert into y_league_season (tenant_id, name, start_month, end_month, is_current)
      values (v_tenant,'2026年 9〜12月期','2026-09-01','2026-12-01',true) returning id into s;
    perform seed_y_league_season_for(v_tenant, s);
  end if;
  if not exists (select 1 from y_league_season where tenant_id = v_tenant and start_month = '2027-01-01') then
    insert into y_league_season (tenant_id, name, start_month, end_month, is_current)
      values (v_tenant,'2027年 1〜4月期','2027-01-01','2027-04-01',false) returning id into s;
    perform seed_y_league_season_for(v_tenant, s);
  end if;
end $$;


-- ===== 20261210120000_store_page_components.sql =====
-- 店舗ページ v1：部品ごとの出し分け（指示書 2-6）。
--  ・features に parent_key（親の機能）と requires_key（元になる機能・カンマ区切りでどれか1つ）を足す。
--  ・店舗ページの部品を store_page の子として登録（「開発と反映」では親の下にまとまる）。
--  ・「アルバイト所属一覧」「店舗の人材力」「ミーティングシート」は独立した機能として登録（店舗ページにも出す）。
--  新しい機能は全社に hidden で用意される（既存トリガー）。yellow は代表がONにするまで hidden。冪等。

alter table features add column if not exists parent_key   text;  -- 親の機能（部品のとき）
alter table features add column if not exists requires_key text;  -- 元になる機能（カンマ区切り＝どれか1つが available ならOK）
comment on column features.parent_key is '部品のとき、親の機能キー（例 store_page）。開発と反映で親の下にまとめて表示';
comment on column features.requires_key is 'この部品が使う元の機能（カンマ区切り。どれか1つ available ならOK）';

-- 店舗ページの部品（store_page の子）
insert into features (key, name, description, stage, layer, current_version, sort_order, category, parent_key, requires_key) values
  ('store_forecast','今月の着地見込み','いちばん上に出す着地見込み（予算比）','planning','FUTURE','v1.0',201,'store','store_page',null),
  ('store_sales_daily','昨日までの売上','今日タブ：昨日までの売上・予算比','planning','FUTURE','v1.0',202,'store','store_page',null),
  ('store_today_tasks','今日のタスク・予定','今日タブ：タスク・期限切れ・予定','planning','FUTURE','v1.0',203,'store','store_page','tasks,calendar'),
  ('store_daily_report','昨日の日報','今日タブ：昨日の日報','planning','FUTURE','v1.0',204,'store','store_page','daily_report'),
  ('store_sales_week','今週の売上','今週タブ：曜日ごとの売上（予算比・前年比）','planning','FUTURE','v1.0',205,'store','store_page',null),
  ('store_week_kpi','今週の数字','今週タブ：客数・客単価・ランチ/ディナー・提出率・完了率','planning','FUTURE','v1.0',206,'store','store_page',null),
  ('store_budget','予算（本部）と日割り','今月タブ：本部が決める予算の設定と日割り','planning','FUTURE','v1.0',207,'store','store_page',null),
  ('store_target','目標売上（店）と日割り','今月タブ：店長が決める目標売上と日割り','planning','FUTURE','v1.0',208,'store','store_page',null),
  ('store_sales_calendar','売上カレンダー','今月タブ：日ごとの売上カレンダー','planning','FUTURE','v1.0',209,'store','store_page',null),
  ('store_pl','PL（損益）','今月タブ：PLの速報・3列・貼り付け','planning','FUTURE','v1.0',210,'store','store_page',null),
  ('store_yleague','Yリーグ','今月タブ：Yリーグ（200点）','planning','FUTURE','v1.0',211,'store','store_page',null)
on conflict (key) do update set
  name=excluded.name, description=excluded.description, category=excluded.category, layer=excluded.layer,
  parent_key=excluded.parent_key, requires_key=excluded.requires_key, sort_order=excluded.sort_order;

-- 独立した機能（店舗ページの人材・会議タブにも出す）。層は親（store_page=FUTURE）と同じ表示に。
insert into features (key, name, description, stage, layer, current_version, sort_order, category, parent_key, requires_key) values
  ('store_staff_list','アルバイト所属一覧','その店の在籍アルバイト一覧（名簿・所属から）','planning','FUTURE','v1.0',212,'store',null,null),
  ('store_people_power','店舗の人材力','店の人材力の平均・ランク構成（点数は準備中）','planning','FUTURE','v1.0',213,'store',null,null),
  ('meeting_notes','店舗ミーティングシート','種類ごとに記入・振り返り。次回までにやることをタスク化','planning','FUTURE','v1.0',214,'store',null,'tasks')
on conflict (key) do update set
  name=excluded.name, description=excluded.description, category=excluded.category, layer=excluded.layer,
  parent_key=excluded.parent_key, requires_key=excluded.requires_key, sort_order=excluded.sort_order;


-- ===== 20261210130000_meeting_notes.sql =====
-- 店舗ページ v1：店舗ミーティングシート（meeting_notes）。追加指示書 §3。
--  ・種類ごとに記入・振り返り。種類＝本部が足せる・直せる（ひな形・書ける人・アルバイトへの見せ方）。
--  ・書ける人：社員以上／トップドリーマー以上（種類ごと）。アルバイトへ：見せない／決まったことだけ／全部。
--  ・「次回までにやること」→ 既存の店舗タスク（tasks.source_meeting_id でつなぐ）。
--  ・シートは消せない。直した記録を残す。店だけでなく部署にもつなげられる。
--  判定は DB の関数と RLS で（画面だけで隠さない）。冪等。

-- 1) 種類（ひな形・権限）。本部が会社ごとに設定。
create table if not exists meeting_type (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  code        text not null,
  name        text not null,
  sort_order  integer not null default 0,
  write_scope text not null default 'staff' check (write_scope in ('staff','topdreamer')),  -- 書ける人
  ab_view     text not null default 'none'  check (ab_view in ('none','decisions','all')),  -- アルバイトへの見せ方
  template    jsonb not null default '[]'::jsonb,   -- ひな形 [{key,label}]
  is_active   boolean not null default true,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (tenant_id, code)
);
comment on table meeting_type is 'ミーティングの種類（ひな形・書ける人・アルバイトへの見せ方）。本部が設定';
drop trigger if exists trg_mtype_updated on meeting_type;
create trigger trg_mtype_updated before update on meeting_type for each row execute function set_updated_at();

-- 2) シート本体（消せない）
create table if not exists meeting_note (
  id           uuid primary key default gen_random_uuid(),
  tenant_id    uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  type_id      uuid not null references meeting_type(id) on delete restrict,
  store_id     uuid references stores(id) on delete restrict,
  department_id uuid references departments(id) on delete restrict,
  title        text,
  held_at      timestamptz not null default now(),
  status       text not null default 'draft' check (status in ('draft','final')),
  answers      jsonb not null default '{}'::jsonb,   -- {item_key: 答え}
  decisions    text,                                 -- 決まったこと（アルバイトに「決まったことだけ」見せる用）
  participants jsonb not null default '[]'::jsonb,   -- 参加者 person_id の配列
  created_by   uuid references people(id) on delete set null,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  constraint meeting_note_target_ck check (store_id is not null or department_id is not null)
);
comment on table meeting_note is 'ミーティングシート。店か部署につなぐ。消せない（関数経由のみ）';
create index if not exists idx_mnote_store on meeting_note (tenant_id, store_id, held_at desc);
create index if not exists idx_mnote_type  on meeting_note (tenant_id, type_id, held_at desc);
drop trigger if exists trg_mnote_updated on meeting_note;
create trigger trg_mnote_updated before update on meeting_note for each row execute function set_updated_at();

-- 3) 直した記録
create table if not exists meeting_note_edit (
  id         uuid primary key default gen_random_uuid(),
  tenant_id  uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  note_id    uuid not null references meeting_note(id) on delete cascade,
  edited_by  uuid references people(id) on delete set null,
  edited_at  timestamptz not null default now(),
  snapshot   jsonb not null   -- 直す前の内容（title/answers/decisions/participants/status）
);
comment on table meeting_note_edit is 'ミーティングシートを直した記録（直す前のスナップショット）';
create index if not exists idx_mnedit_note on meeting_note_edit (note_id, edited_at desc);

-- -------------------------------------------------------------
-- 判定関数
-- -------------------------------------------------------------
-- 社員以上か（会社の社員ロール or 本部）
create or replace function is_employee_or_above()
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select is_mas() or exists (
    select 1 from role_grants g
    where g.person_id = current_person_id() and g.role in ('MEM','LEA','AREA')
      and g.start_on <= current_date and g.end_on is null );
$$;
grant execute on function is_employee_or_above() to authenticated;

-- この種類・この店にミーティングを書いてよいか
create or replace function can_write_meeting(p_type uuid, p_store uuid, p_dept uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select
    case (select write_scope from meeting_type where id = p_type and tenant_id = current_tenant_id())
      when 'staff' then
        is_employee_or_above()
        and ( p_store is null or can_see_sales(p_store) )
      when 'topdreamer' then
        ( is_employee_or_above() or is_top_dreamer_person() )
        and ( p_store is null or can_see_sales(p_store) )
      else false
    end;
$$;
grant execute on function can_write_meeting(uuid,uuid,uuid) to authenticated;

-- そのシートを見てよいか（RLS用）：社員以上は can_see_sales、アルバイトは種類が all のとき自店だけ全文
create or replace function can_view_meeting_note(p_store uuid, p_dept uuid, p_type uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select
    ( p_store is not null and (
        can_see_sales(p_store)
        or ( exists (select 1 from meeting_type t where t.id = p_type and t.ab_view = 'all')
             and exists (select 1 from assignments a
                   where a.person_id = current_person_id() and a.store_id = p_store
                     and a.start_on <= current_date and a.end_on is null) )
      ) )
    or ( p_dept is not null and (is_mas() or works_dept_as_member(p_dept)) );
$$;
grant execute on function can_view_meeting_note(uuid,uuid,uuid) to authenticated;

-- -------------------------------------------------------------
-- 書き込み関数
-- -------------------------------------------------------------
-- 種類を足す・直す（本部）
create or replace function set_meeting_type(
  p_code text, p_name text, p_sort int, p_write_scope text, p_ab_view text, p_template jsonb, p_active boolean
) returns boolean language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not is_mas() then raise exception '権限がありません'; end if;
  insert into meeting_type (tenant_id, code, name, sort_order, write_scope, ab_view, template, is_active)
    values (current_tenant_id(), p_code, p_name, coalesce(p_sort,0),
            coalesce(p_write_scope,'staff'), coalesce(p_ab_view,'none'),
            coalesce(p_template,'[]'::jsonb), coalesce(p_active,true))
  on conflict (tenant_id, code) do update set
    name=excluded.name, sort_order=excluded.sort_order, write_scope=excluded.write_scope,
    ab_view=excluded.ab_view, template=excluded.template, is_active=excluded.is_active, updated_at=now();
  return true;
end $$;
revoke execute on function set_meeting_type(text,text,int,text,text,jsonb,boolean) from public, anon;
grant execute on function set_meeting_type(text,text,int,text,text,jsonb,boolean) to authenticated;

-- シートを保存（新規/更新）。更新のときは直す前を記録。消す関数は作らない（消せない）。
create or replace function save_meeting_note(
  p_id uuid, p_type uuid, p_store uuid, p_dept uuid, p_title text, p_held_at timestamptz,
  p_status text, p_answers jsonb, p_decisions text, p_participants jsonb
) returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare v_id uuid; v_old meeting_note%rowtype;
begin
  if p_store is null and p_dept is null then raise exception '店か部署を指定してください'; end if;
  if not can_write_meeting(p_type, p_store, p_dept) then raise exception '権限がありません'; end if;

  if p_id is not null then
    select * into v_old from meeting_note where id = p_id and tenant_id = current_tenant_id();
    if not found then raise exception 'そのシートは見つかりません'; end if;
    -- 直す前を記録
    insert into meeting_note_edit (tenant_id, note_id, edited_by, snapshot)
      values (current_tenant_id(), p_id, current_person_id(),
              jsonb_build_object('title',v_old.title,'answers',v_old.answers,'decisions',v_old.decisions,
                                 'participants',v_old.participants,'status',v_old.status,'held_at',v_old.held_at));
    update meeting_note set
      type_id=p_type, store_id=p_store, department_id=p_dept, title=p_title,
      held_at=coalesce(p_held_at, held_at), status=case when p_status='final' then 'final' else 'draft' end,
      answers=coalesce(p_answers,'{}'::jsonb), decisions=p_decisions, participants=coalesce(p_participants,'[]'::jsonb),
      updated_at=now()
    where id=p_id returning id into v_id;
  else
    insert into meeting_note (tenant_id, type_id, store_id, department_id, title, held_at, status, answers, decisions, participants, created_by)
      values (current_tenant_id(), p_type, p_store, p_dept, p_title, coalesce(p_held_at,now()),
              case when p_status='final' then 'final' else 'draft' end,
              coalesce(p_answers,'{}'::jsonb), p_decisions, coalesce(p_participants,'[]'::jsonb), current_person_id())
    returning id into v_id;
  end if;
  return v_id;
end $$;
revoke execute on function save_meeting_note(uuid,uuid,uuid,uuid,text,timestamptz,text,jsonb,text,jsonb) from public, anon;
grant execute on function save_meeting_note(uuid,uuid,uuid,uuid,text,timestamptz,text,jsonb,text,jsonb) to authenticated;

-- アルバイト向け：この店の「決まったこと」だけ（ab_view が all/decisions の種類）
create or replace function meeting_decisions(p_store uuid)
returns table (note_id uuid, type_name text, held_at timestamptz, decisions text)
language sql stable security definer set search_path = public, pg_temp as $$
  select mn.id, mt.name, mn.held_at, mn.decisions
  from meeting_note mn join meeting_type mt on mt.id = mn.type_id
  where mn.tenant_id = current_tenant_id() and mn.store_id = p_store
    and mn.status = 'final' and mt.ab_view in ('all','decisions')
    and ( can_see_sales(p_store)
       or exists (select 1 from assignments a where a.person_id=current_person_id() and a.store_id=p_store
                   and a.start_on<=current_date and a.end_on is null) )
  order by mn.held_at desc;
$$;
grant execute on function meeting_decisions(uuid) to authenticated;

-- -------------------------------------------------------------
-- RLS
-- -------------------------------------------------------------
alter table meeting_type      enable row level security;
alter table meeting_note      enable row level security;
alter table meeting_note_edit enable row level security;

drop policy if exists mtype_sel on meeting_type;
create policy mtype_sel on meeting_type for select to authenticated using (tenant_id = current_tenant_id());

drop policy if exists mnote_sel on meeting_note;
create policy mnote_sel on meeting_note for select to authenticated
  using (tenant_id = current_tenant_id() and can_view_meeting_note(store_id, department_id, type_id));

drop policy if exists mnedit_sel on meeting_note_edit;
create policy mnedit_sel on meeting_note_edit for select to authenticated
  using (tenant_id = current_tenant_id()
     and exists (select 1 from meeting_note mn where mn.id = note_id
          and can_view_meeting_note(mn.store_id, mn.department_id, mn.type_id)));
-- 書き込みは関数（SECURITY DEFINER）だけ。削除ポリシーは作らない＝消せない。

-- -------------------------------------------------------------
-- 種類の初期データ（yellow）。初期値は代表案（2026-12-10）。冪等。
-- -------------------------------------------------------------
insert into meeting_type (tenant_id, code, name, sort_order, write_scope, ab_view, template) values
  ('0000ffff-0000-0000-0000-000000000001','pre_shift','営業前ミーティング',1,'topdreamer','all',
   '[{"key":"goal","label":"今日の目標"},{"key":"reservation","label":"予約状況"},{"key":"caution","label":"注意点"}]'::jsonb),
  ('0000ffff-0000-0000-0000-000000000001','post_shift','営業後ミーティング',2,'topdreamer','all',
   '[{"key":"review","label":"振り返り"},{"key":"good","label":"良かった点"},{"key":"handover","label":"明日への申し送り"}]'::jsonb),
  ('0000ffff-0000-0000-0000-000000000001','store_meeting','店舗ミーティング',3,'staff','decisions',
   '[{"key":"agenda","label":"議題"},{"key":"talked","label":"話したこと"},{"key":"decided","label":"決まったこと"},{"key":"todo","label":"次回までにやること"}]'::jsonb),
  ('0000ffff-0000-0000-0000-000000000001','cast_forum','キャストフォーラム',4,'staff','decisions',
   '[{"key":"agenda","label":"議題"},{"key":"talked","label":"話したこと"},{"key":"decided","label":"決まったこと"},{"key":"todo","label":"次回までにやること"}]'::jsonb),
  ('0000ffff-0000-0000-0000-000000000001','staff_meeting','社員ミーティング',5,'staff','none',
   '[{"key":"agenda","label":"議題"},{"key":"talked","label":"話したこと"},{"key":"decided","label":"決まったこと"},{"key":"todo","label":"次回までにやること"}]'::jsonb)
on conflict (tenant_id, code) do nothing;


-- ===== 20261210140000_tenant_feature_order.sql =====
-- 店舗ページ v1：部品の並び順を会社ごとに変えられるように（ホームの部品と同じ考え方）。
--  tenant_features に sort_order を足す（null＝features の既定の並び）。
--  更新は既存の tenant_features の書き込みポリシー（運営だけ）で行う。冪等。
alter table tenant_features add column if not exists sort_order integer;
comment on column tenant_features.sort_order is '会社ごとの部品の並び順（null＝featuresの既定 sort_order）。店舗ページの部品で使う';


-- ===== 20261210150000_budget_admin.sql =====
-- DO'reS：本部の「予算管理」（budget_admin・FUTURE の独立機能）。
--  予算データは既存 store_budget を流用。全店まとめ入力の画面＋変更の記録を足す。
--  入力は本部（SVは本部スイッチONで担当エリア）＝既存 can_edit_budget に合わせる。冪等。

-- 1) 機能を登録（FUTURE・お店と数字・全社 hidden）
insert into features (key, name, description, stage, layer, current_version, sort_order, category, parent_key, requires_key) values
  ('budget_admin','予算管理（本部）','全店の予算をまとめて入れる（本部）','planning','FUTURE','v1.0',220,'store',null,null)
on conflict (key) do update set
  name=excluded.name, description=excluded.description, layer=excluded.layer, category=excluded.category,
  parent_key=excluded.parent_key, requires_key=excluded.requires_key, sort_order=excluded.sort_order;

-- 2) 変更の記録（誰が・いつ・どの店・どの月・いくら→いくら）
create table if not exists budget_change_log (
  id         uuid primary key default gen_random_uuid(),
  tenant_id  uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  store_id   uuid not null references stores(id)  on delete restrict,
  month      date not null,
  field      text not null,            -- 売上予算／営業利益予算／予算原価率／客数予算
  old_value  numeric,
  new_value  numeric,
  changed_by uuid references people(id) on delete set null,
  changed_at timestamptz not null default now()
);
comment on table budget_change_log is '予算の変更記録（本部）。期の途中の変更はYリーグに影響する旨を画面で出す';
create index if not exists idx_bchg on budget_change_log (tenant_id, changed_at desc);
create index if not exists idx_bchg_store on budget_change_log (tenant_id, store_id, month);

-- 3) 本部まとめ入力：予算を保存（変更記録つき・日割りの作り直し方を選べる）
--   p_full_rebuild=true なら手直しした日も消して全部配分し直す。既定は手直しを残す。
create or replace function save_budget_admin(
  p_store uuid, p_month date, p_sales numeric, p_profit numeric, p_cost_rate numeric, p_guests integer,
  p_full_rebuild boolean default false
) returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_tenant uuid := current_tenant_id();
  v_start date := date_trunc('month', p_month)::date;
  v_old record; v_changed int := 0;
begin
  if not can_edit_budget(p_store) then raise exception '権限がありません'; end if;
  if not exists (select 1 from stores where id = p_store and tenant_id = v_tenant) then raise exception 'その店は見つかりません'; end if;

  select sales_budget, operating_profit_budget, budget_cost_rate, guests_budget
    into v_old from store_budget where tenant_id = v_tenant and store_id = p_store and month = v_start;

  -- 変更記録（変わった項目だけ）
  if coalesce(v_old.sales_budget, -1) is distinct from coalesce(p_sales, -1) then
    insert into budget_change_log (tenant_id, store_id, month, field, old_value, new_value, changed_by)
      values (v_tenant, p_store, v_start, '売上予算', v_old.sales_budget, p_sales, current_person_id()); v_changed := v_changed + 1;
  end if;
  if coalesce(v_old.operating_profit_budget, -1) is distinct from coalesce(p_profit, -1) then
    insert into budget_change_log (tenant_id, store_id, month, field, old_value, new_value, changed_by)
      values (v_tenant, p_store, v_start, '営業利益予算', v_old.operating_profit_budget, p_profit, current_person_id()); v_changed := v_changed + 1;
  end if;
  if coalesce(v_old.budget_cost_rate, -1) is distinct from coalesce(p_cost_rate, -1) then
    insert into budget_change_log (tenant_id, store_id, month, field, old_value, new_value, changed_by)
      values (v_tenant, p_store, v_start, '予算原価率', v_old.budget_cost_rate, p_cost_rate, current_person_id()); v_changed := v_changed + 1;
  end if;
  if coalesce(v_old.guests_budget, -1) is distinct from coalesce(p_guests, -1) then
    insert into budget_change_log (tenant_id, store_id, month, field, old_value, new_value, changed_by)
      values (v_tenant, p_store, v_start, '客数予算', v_old.guests_budget, p_guests, current_person_id()); v_changed := v_changed + 1;
  end if;

  -- 全部作り直すときは、その月の手直しフラグを消す
  if p_full_rebuild then
    update store_budget_daily set is_edited = false, is_closed = false
      where tenant_id = v_tenant and store_id = p_store
        and business_date >= v_start and business_date < (v_start + interval '1 month');
  end if;

  insert into store_budget (tenant_id, store_id, month, sales_budget, operating_profit_budget, budget_cost_rate, guests_budget, updated_by)
    values (v_tenant, p_store, v_start, p_sales, p_profit, p_cost_rate, p_guests, current_person_id())
  on conflict (tenant_id, store_id, month) do update set
    sales_budget=excluded.sales_budget, operating_profit_budget=excluded.operating_profit_budget,
    budget_cost_rate=excluded.budget_cost_rate, guests_budget=excluded.guests_budget,
    updated_by=excluded.updated_by, updated_at=now();
  perform rebuild_budget_daily(p_store, v_start);

  return jsonb_build_object('changed', v_changed);
end $$;
revoke execute on function save_budget_admin(uuid,date,numeric,numeric,numeric,integer,boolean) from public, anon;
grant execute on function save_budget_admin(uuid,date,numeric,numeric,numeric,integer,boolean) to authenticated;

-- 4) RLS：変更記録は本部だけ読める
alter table budget_change_log enable row level security;
drop policy if exists bchg_sel on budget_change_log;
create policy bchg_sel on budget_change_log for select to authenticated
  using (tenant_id = current_tenant_id() and is_mas());
-- 書き込みは save_budget_admin（SECURITY DEFINER）だけ。


-- ===== 20261210160000_budget_cost_labor.sql =====
-- DO'reS 予算管理：予算に「原価予算・人件費予算」を足す（売上・原価・人件費・利益の金額で入れる）。
--  予算原価率(%)は「原価予算 ÷ 売上予算」で自動計算して budget_cost_rate に保存（Yリーグの原価率差に使う）。
--  save_budget_admin を新しい引数に作り直す（原価率の手入力は廃止）。冪等。

alter table store_budget add column if not exists cost_budget  numeric;  -- 原価予算
alter table store_budget add column if not exists labor_budget numeric;  -- 人件費予算
comment on column store_budget.cost_budget  is '原価予算（金額）。budget_cost_rate は 原価予算÷売上予算 で自動';
comment on column store_budget.labor_budget is '人件費予算（金額）';

-- 旧 save_budget_admin（原価率を手入力する版）を置き換え
drop function if exists save_budget_admin(uuid, date, numeric, numeric, numeric, integer, boolean);

create or replace function save_budget_admin(
  p_store uuid, p_month date, p_sales numeric, p_profit numeric, p_cost numeric, p_labor numeric, p_guests integer,
  p_full_rebuild boolean default false
) returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_tenant uuid := current_tenant_id();
  v_start date := date_trunc('month', p_month)::date;
  v_old record; v_changed int := 0;
  v_rate numeric;
begin
  if not can_edit_budget(p_store) then raise exception '権限がありません'; end if;
  if not exists (select 1 from stores where id = p_store and tenant_id = v_tenant) then raise exception 'その店は見つかりません'; end if;

  -- 予算原価率＝原価予算÷売上予算（自動）
  v_rate := case when p_sales is not null and p_sales <> 0 and p_cost is not null then p_cost / p_sales else null end;

  select sales_budget, operating_profit_budget, cost_budget, labor_budget, guests_budget
    into v_old from store_budget where tenant_id = v_tenant and store_id = p_store and month = v_start;

  -- 変更記録（変わった項目だけ）
  if coalesce(v_old.sales_budget, -1) is distinct from coalesce(p_sales, -1) then
    insert into budget_change_log (tenant_id, store_id, month, field, old_value, new_value, changed_by)
      values (v_tenant, p_store, v_start, '売上予算', v_old.sales_budget, p_sales, current_person_id()); v_changed := v_changed + 1; end if;
  if coalesce(v_old.cost_budget, -1) is distinct from coalesce(p_cost, -1) then
    insert into budget_change_log (tenant_id, store_id, month, field, old_value, new_value, changed_by)
      values (v_tenant, p_store, v_start, '原価予算', v_old.cost_budget, p_cost, current_person_id()); v_changed := v_changed + 1; end if;
  if coalesce(v_old.labor_budget, -1) is distinct from coalesce(p_labor, -1) then
    insert into budget_change_log (tenant_id, store_id, month, field, old_value, new_value, changed_by)
      values (v_tenant, p_store, v_start, '人件費予算', v_old.labor_budget, p_labor, current_person_id()); v_changed := v_changed + 1; end if;
  if coalesce(v_old.operating_profit_budget, -1) is distinct from coalesce(p_profit, -1) then
    insert into budget_change_log (tenant_id, store_id, month, field, old_value, new_value, changed_by)
      values (v_tenant, p_store, v_start, '営業利益予算', v_old.operating_profit_budget, p_profit, current_person_id()); v_changed := v_changed + 1; end if;
  if coalesce(v_old.guests_budget, -1) is distinct from coalesce(p_guests, -1) then
    insert into budget_change_log (tenant_id, store_id, month, field, old_value, new_value, changed_by)
      values (v_tenant, p_store, v_start, '客数予算', v_old.guests_budget, p_guests, current_person_id()); v_changed := v_changed + 1; end if;

  if p_full_rebuild then
    update store_budget_daily set is_edited = false, is_closed = false
      where tenant_id = v_tenant and store_id = p_store
        and business_date >= v_start and business_date < (v_start + interval '1 month');
  end if;

  insert into store_budget (tenant_id, store_id, month, sales_budget, operating_profit_budget, cost_budget, labor_budget, budget_cost_rate, guests_budget, updated_by)
    values (v_tenant, p_store, v_start, p_sales, p_profit, p_cost, p_labor, v_rate, p_guests, current_person_id())
  on conflict (tenant_id, store_id, month) do update set
    sales_budget=excluded.sales_budget, operating_profit_budget=excluded.operating_profit_budget,
    cost_budget=excluded.cost_budget, labor_budget=excluded.labor_budget, budget_cost_rate=excluded.budget_cost_rate,
    guests_budget=excluded.guests_budget, updated_by=excluded.updated_by, updated_at=now();
  perform rebuild_budget_daily(p_store, v_start);

  return jsonb_build_object('changed', v_changed);
end $$;
revoke execute on function save_budget_admin(uuid,date,numeric,numeric,numeric,numeric,integer,boolean) from public, anon;
grant execute on function save_budget_admin(uuid,date,numeric,numeric,numeric,numeric,integer,boolean) to authenticated;


-- ===== 20261210170000_budget_pct.sql =====
-- DO'reS 予算管理：原価・人件費の予算入力を「％」にする（代表 2026-12-11）。
--  save_budget_admin の第5・第6引数を「原価率・人件費率（0〜1）」に変更（引数の数・型は同じなので置き換えのみ）。
--  金額は 売上予算×率 で自動計算して cost_budget / labor_budget に保存。budget_cost_rate＝原価率。冪等。

-- 引数名を変える（p_cost/p_labor → p_cost_rate/p_labor_rate）ので、create or replace では置けない。一度 drop する。
drop function if exists save_budget_admin(uuid,date,numeric,numeric,numeric,numeric,integer,boolean);

create or replace function save_budget_admin(
  p_store uuid, p_month date, p_sales numeric, p_profit numeric, p_cost_rate numeric, p_labor_rate numeric, p_guests integer,
  p_full_rebuild boolean default false
) returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_tenant uuid := current_tenant_id();
  v_start date := date_trunc('month', p_month)::date;
  v_old record; v_changed int := 0;
  v_cost numeric; v_labor numeric;
begin
  if not can_edit_budget(p_store) then raise exception '権限がありません'; end if;
  if not exists (select 1 from stores where id = p_store and tenant_id = v_tenant) then raise exception 'その店は見つかりません'; end if;

  -- 率×売上で金額を計算（売上が無ければ金額は空）
  v_cost  := case when p_sales is not null and p_cost_rate  is not null then round(p_sales * p_cost_rate)  else null end;
  v_labor := case when p_sales is not null and p_labor_rate is not null then round(p_sales * p_labor_rate) else null end;

  select sales_budget, operating_profit_budget, cost_budget, labor_budget, guests_budget
    into v_old from store_budget where tenant_id = v_tenant and store_id = p_store and month = v_start;

  -- 変更記録（変わった項目だけ・金額で記録）
  if coalesce(v_old.sales_budget, -1) is distinct from coalesce(p_sales, -1) then
    insert into budget_change_log (tenant_id, store_id, month, field, old_value, new_value, changed_by)
      values (v_tenant, p_store, v_start, '売上予算', v_old.sales_budget, p_sales, current_person_id()); v_changed := v_changed + 1; end if;
  if coalesce(v_old.cost_budget, -1) is distinct from coalesce(v_cost, -1) then
    insert into budget_change_log (tenant_id, store_id, month, field, old_value, new_value, changed_by)
      values (v_tenant, p_store, v_start, '原価予算', v_old.cost_budget, v_cost, current_person_id()); v_changed := v_changed + 1; end if;
  if coalesce(v_old.labor_budget, -1) is distinct from coalesce(v_labor, -1) then
    insert into budget_change_log (tenant_id, store_id, month, field, old_value, new_value, changed_by)
      values (v_tenant, p_store, v_start, '人件費予算', v_old.labor_budget, v_labor, current_person_id()); v_changed := v_changed + 1; end if;
  if coalesce(v_old.operating_profit_budget, -1) is distinct from coalesce(p_profit, -1) then
    insert into budget_change_log (tenant_id, store_id, month, field, old_value, new_value, changed_by)
      values (v_tenant, p_store, v_start, '営業利益予算', v_old.operating_profit_budget, p_profit, current_person_id()); v_changed := v_changed + 1; end if;
  if coalesce(v_old.guests_budget, -1) is distinct from coalesce(p_guests, -1) then
    insert into budget_change_log (tenant_id, store_id, month, field, old_value, new_value, changed_by)
      values (v_tenant, p_store, v_start, '客数予算', v_old.guests_budget, p_guests, current_person_id()); v_changed := v_changed + 1; end if;

  if p_full_rebuild then
    update store_budget_daily set is_edited = false, is_closed = false
      where tenant_id = v_tenant and store_id = p_store
        and business_date >= v_start and business_date < (v_start + interval '1 month');
  end if;

  insert into store_budget (tenant_id, store_id, month, sales_budget, operating_profit_budget, cost_budget, labor_budget, budget_cost_rate, guests_budget, updated_by)
    values (v_tenant, p_store, v_start, p_sales, p_profit, v_cost, v_labor, p_cost_rate, p_guests, current_person_id())
  on conflict (tenant_id, store_id, month) do update set
    sales_budget=excluded.sales_budget, operating_profit_budget=excluded.operating_profit_budget,
    cost_budget=excluded.cost_budget, labor_budget=excluded.labor_budget, budget_cost_rate=excluded.budget_cost_rate,
    guests_budget=excluded.guests_budget, updated_by=excluded.updated_by, updated_at=now();
  perform rebuild_budget_daily(p_store, v_start);

  return jsonb_build_object('changed', v_changed);
end $$;
revoke execute on function save_budget_admin(uuid,date,numeric,numeric,numeric,numeric,integer,boolean) from public, anon;
grant execute on function save_budget_admin(uuid,date,numeric,numeric,numeric,numeric,integer,boolean) to authenticated;


-- ===== 20261211090000_people_positions.sql =====
-- DO'reS 人材ページ 追加3：本部が「立場」（区分・役職・ランク・所属）を画面から設定できるようにする。
--  いまの「見られる範囲」は role_grants（区分/役職）・assignments（所属）・rank_history（ランク）で決まる。
--  この3つを本部(MAS)だけが直せる書き込みRPCを足す（SECURITY DEFINER）。変更は people_admin_log に残す。
--  区分＝role_grants の 1本：アルバイト=PART / 社員(役職なし)=MEM / 店長=LEA / スーパーバイザー=AREA / 本部=MAS。
--  役職の画面表示だけ日本語（店長/スーパーバイザー/本部）。中のデータ(LEA/AREA/MAS)は変えない＝既存判定を壊さない。
--  トップドリーマーは「ランクと別の手動の印」(people.is_top_dreamer)。冪等。

-- 1) ランクに「区分」列（社員用/アルバイト用、空=共通）。区分に合うランクだけ選択肢に出すため。
alter table ranks add column if not exists kind text;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'ranks_kind_chk') then
    alter table ranks add constraint ranks_kind_chk check (kind is null or kind in ('part','employee'));
  end if;
end $$;
comment on column ranks.kind is '社員用(employee)/アルバイト用(part)/共通(null)。立場カードで区分に合うものだけ出す。';

-- 2) トップドリーマーの手動の印（人ごと）。ランクとは切り離す。
alter table people add column if not exists is_top_dreamer boolean not null default false;
comment on column people.is_top_dreamer is '手動の印：アルバイトで自店の売上を見せたい人（トップドリーマー）。ランクとは別。';

-- 3) is_top_dreamer_person() を「PART（アルバイト）＋手動の印」で判定するよう変更（ランク連動をやめる）。
create or replace function is_top_dreamer_person()
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select exists (
    select 1 from role_grants g
    where g.person_id = current_person_id() and g.role = 'PART'
      and g.start_on <= current_date and g.end_on is null
  ) and exists (
    select 1 from people p where p.id = current_person_id() and p.is_top_dreamer
  );
$$;
grant execute on function is_top_dreamer_person() to authenticated;

-- 4) ランク履歴に「誰が変えたか」。
alter table rank_history add column if not exists changed_by uuid references people(id) on delete set null;

-- 5) 立場の変更記録（誰が・いつ・項目・前→後・理由）
create table if not exists people_admin_log (
  id         uuid primary key default gen_random_uuid(),
  tenant_id  uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  person_id  uuid not null references people(id)  on delete restrict,   -- 変えられた人
  field      text not null,            -- 区分／役職／ランク／主所属／兼務／トップドリーマー
  old_value  text,
  new_value  text,
  reason     text,
  changed_by uuid references people(id) on delete set null,             -- 変えた人（本部）
  changed_at timestamptz not null default now()
);
comment on table people_admin_log is '立場（区分・役職・ランク・所属）の変更記録。本部だけが読める。書き込みは setter 関数だけ。';
create index if not exists idx_padm on people_admin_log (tenant_id, person_id, changed_at desc);

alter table people_admin_log enable row level security;
drop policy if exists padm_sel on people_admin_log;
create policy padm_sel on people_admin_log for select to authenticated
  using (tenant_id = current_tenant_id() and is_mas());

-- 6) 立場を1人分まとめて設定（本部だけ）。null の項目は「変えない」。すぐ見える範囲に効く。
--    区分＋役職 → role_grants 1本（PART/MEM/LEA/AREA/MAS）に反映。古い付与は end_on で終わらせ履歴を残す。
--    所属は主所属(primary)1つ＋兼務(concurrent)複数。異動は end_on で終わらせ新規行。
--    ランクは変わったとき rank_history に1行追加。トップドリーマーは people.is_top_dreamer。
create or replace function set_person_position(
  p_person            uuid,
  p_kind              text    default null,   -- 'employee' | 'part'（null=変えない）
  p_role              text    default null,   -- 'none' | 'LEA' | 'AREA' | 'MAS'（null=変えない）
  p_role_scope_id     uuid    default null,   -- LEA=店ID / AREA=エリアID（役職に合わせて使う）
  p_primary_store     uuid    default null,   -- 主所属の店（null=変えない）
  p_concurrent_stores uuid[]  default null,   -- 兼務の店の集合（null=変えない・'{}'=無し）
  p_rank              uuid    default null,   -- ランクID（null=変えない）
  p_is_top_dreamer    boolean default null,   -- トップドリーマーの印（null=変えない）
  p_effective_on      date    default null,   -- いつから（null=今日）
  p_reason            text    default null    -- 理由（記録に残す）
) returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_tenant uuid := current_tenant_id();
  v_actor  uuid := current_person_id();
  v_eff    date := coalesce(p_effective_on, current_date);
  v_changed int := 0;
  -- 今の立場
  v_cur_role text; v_cur_scope text; v_cur_scope_id uuid;
  v_cur_kind text; v_cur_primary uuid; v_cur_rank uuid; v_cur_td boolean;
  -- 変更後
  v_kind text; v_role text; v_new_role text; v_new_scope text; v_new_scope_id uuid;
  v_primary uuid; v_cur record; v_sid uuid;
  v_role_label jsonb := jsonb_build_object('PART','アルバイト','MEM','社員','LEA','店長','AREA','スーパーバイザー','MAS','本部');
begin
  if not is_mas() then raise exception '権限がありません（本部だけが立場を変えられます）'; end if;
  if not exists (select 1 from people where id = p_person and tenant_id = v_tenant) then
    raise exception 'その人は見つかりません'; end if;
  if p_kind is not null and p_kind not in ('employee','part') then raise exception '区分が不正です'; end if;
  if p_role is not null and p_role not in ('none','LEA','AREA','MAS') then raise exception '役職が不正です'; end if;

  -- 今の「立場の付与」（役職/区分の1本）
  select role, scope, scope_id into v_cur_role, v_cur_scope, v_cur_scope_id
    from role_grants
    where person_id = p_person and end_on is null and role in ('MAS','AREA','LEA','MEM','PART')
    order by start_on desc limit 1;
  v_cur_kind := case when v_cur_role = 'PART' then 'part'
                     when v_cur_role is not null then 'employee' else null end;
  -- 今の主所属
  select store_id into v_cur_primary from assignments
    where person_id = p_person and end_on is null and assignment_type = 'primary' and store_id is not null
    order by start_on desc limit 1;
  -- 今のランク・トップドリーマー
  select rank_id into v_cur_rank from rank_history
    where person_id = p_person order by achieved_on desc, created_at desc limit 1;
  select is_top_dreamer into v_cur_td from people where id = p_person;

  -- 変更後の区分・役職を決める（null は現状を引き継ぐ）
  v_kind := coalesce(p_kind, v_cur_kind, 'employee');
  v_role := coalesce(p_role, case when v_cur_role in ('LEA','AREA','MAS') then v_cur_role else 'none' end);
  v_primary := coalesce(p_primary_store, v_cur_primary);

  -- 区分＋役職 → role_grants 1本
  if v_kind = 'part' then
    v_new_role := 'PART'; v_new_scope := 'store'; v_new_scope_id := v_primary;
  elsif v_role = 'LEA' then
    v_new_role := 'LEA';  v_new_scope := 'store'; v_new_scope_id := coalesce(p_role_scope_id, v_primary);
  elsif v_role = 'AREA' then
    v_new_role := 'AREA'; v_new_scope := 'area';  v_new_scope_id := p_role_scope_id;
  elsif v_role = 'MAS' then
    v_new_role := 'MAS';  v_new_scope := 'all';   v_new_scope_id := null;
  else
    v_new_role := 'MEM';  v_new_scope := 'store'; v_new_scope_id := v_primary;
  end if;
  if v_new_scope = 'store' and v_new_scope_id is null then raise exception '所属の店が決まっていません'; end if;
  if v_new_scope = 'area'  and v_new_scope_id is null then raise exception 'スーパーバイザーの担当エリアを選んでください'; end if;

  -- 立場の付与を入れ替え（変わったときだけ）
  if (v_cur_role is distinct from v_new_role)
     or (v_cur_scope is distinct from v_new_scope)
     or (v_cur_scope_id is distinct from v_new_scope_id) then
    update role_grants set end_on = v_eff, updated_at = now()
      where person_id = p_person and end_on is null and role in ('MAS','AREA','LEA','MEM','PART');
    insert into role_grants (tenant_id, person_id, role, scope, scope_id, start_on)
      values (v_tenant, p_person, v_new_role, v_new_scope, v_new_scope_id, v_eff);
    -- 区分が変わった記録
    if v_cur_kind is distinct from v_kind then
      insert into people_admin_log (tenant_id, person_id, field, old_value, new_value, reason, changed_by)
        values (v_tenant, p_person, '区分',
                case v_cur_kind when 'part' then 'アルバイト' when 'employee' then '社員' else null end,
                case v_kind     when 'part' then 'アルバイト' else '社員' end, p_reason, v_actor);
      v_changed := v_changed + 1;
    end if;
    -- 役職が変わった記録（表示は日本語。なし=役職なし）
    if coalesce(v_cur_role,'') is distinct from v_new_role then
      insert into people_admin_log (tenant_id, person_id, field, old_value, new_value, reason, changed_by)
        values (v_tenant, p_person, '役職',
                coalesce(v_role_label->>v_cur_role, 'なし'),
                case when v_new_role in ('MEM','PART') then 'なし' else v_role_label->>v_new_role end,
                p_reason, v_actor);
      v_changed := v_changed + 1;
    end if;
  end if;

  -- 雇用区分の履歴（employment_history）も実態に合わせる
  if v_cur_kind is distinct from v_kind then
    update employment_history set end_on = v_eff, updated_at = now()
      where person_id = p_person and end_on is null;
    insert into employment_history (tenant_id, person_id, kind, start_on)
      values (v_tenant, p_person, case when v_kind = 'part' then 'part_time' else 'employee' end, v_eff);
  end if;

  -- 主所属（異動は履歴を残す）
  if p_primary_store is not null and p_primary_store is distinct from v_cur_primary then
    update assignments set end_on = v_eff, updated_at = now()
      where person_id = p_person and end_on is null and assignment_type = 'primary';
    insert into assignments (tenant_id, person_id, store_id, assignment_type, start_on)
      values (v_tenant, p_person, p_primary_store, 'primary', v_eff);
    insert into people_admin_log (tenant_id, person_id, field, old_value, new_value, reason, changed_by)
      values (v_tenant, p_person, '主所属',
              (select name from stores where id = v_cur_primary),
              (select name from stores where id = p_primary_store), p_reason, v_actor);
    v_changed := v_changed + 1;
  end if;

  -- 兼務（集合で指定。null=変えない / '{}'=全部やめる）
  if p_concurrent_stores is not null then
    -- 指定に無い今の兼務を終わらせる
    update assignments set end_on = v_eff, updated_at = now()
      where person_id = p_person and end_on is null and assignment_type = 'concurrent'
        and store_id is not null and not (store_id = any(p_concurrent_stores));
    -- 新しく足す兼務（まだ無いものだけ。主所属と同じ店は入れない）
    foreach v_sid in array p_concurrent_stores loop
      if v_sid is distinct from v_primary
         and not exists (select 1 from assignments where person_id = p_person and store_id = v_sid
                           and assignment_type = 'concurrent' and end_on is null) then
        insert into assignments (tenant_id, person_id, store_id, assignment_type, start_on)
          values (v_tenant, p_person, v_sid, 'concurrent', v_eff);
        insert into people_admin_log (tenant_id, person_id, field, old_value, new_value, reason, changed_by)
          values (v_tenant, p_person, '兼務', null, (select name from stores where id = v_sid), p_reason, v_actor);
        v_changed := v_changed + 1;
      end if;
    end loop;
  end if;

  -- ランク（変わったとき履歴に1行）
  if p_rank is not null and p_rank is distinct from v_cur_rank then
    if not exists (select 1 from ranks where id = p_rank and tenant_id = v_tenant) then
      raise exception 'そのランクは見つかりません'; end if;
    insert into rank_history (tenant_id, person_id, rank_id, achieved_on, basis, changed_by)
      values (v_tenant, p_person, p_rank, v_eff, p_reason, v_actor);
    insert into people_admin_log (tenant_id, person_id, field, old_value, new_value, reason, changed_by)
      values (v_tenant, p_person, 'ランク',
              (select name from ranks where id = v_cur_rank),
              (select name from ranks where id = p_rank), p_reason, v_actor);
    v_changed := v_changed + 1;
  end if;

  -- トップドリーマーの印
  if p_is_top_dreamer is not null and p_is_top_dreamer is distinct from coalesce(v_cur_td, false) then
    update people set is_top_dreamer = p_is_top_dreamer, updated_at = now() where id = p_person;
    insert into people_admin_log (tenant_id, person_id, field, old_value, new_value, reason, changed_by)
      values (v_tenant, p_person, 'トップドリーマー',
              case when coalesce(v_cur_td,false) then 'はい' else 'いいえ' end,
              case when p_is_top_dreamer then 'はい' else 'いいえ' end, p_reason, v_actor);
    v_changed := v_changed + 1;
  end if;

  return jsonb_build_object('changed', v_changed);
end $$;
revoke execute on function set_person_position(uuid,text,text,uuid,uuid,uuid[],uuid,boolean,date,text) from public, anon;
grant  execute on function set_person_position(uuid,text,text,uuid,uuid,uuid[],uuid,boolean,date,text) to authenticated;

-- 7) まとめて設定（複数人に同じ値を適用。本部だけ）。各人に set_person_position を順に呼ぶ。
create or replace function set_people_positions_bulk(
  p_people            uuid[],
  p_kind              text    default null,
  p_role              text    default null,
  p_role_scope_id     uuid    default null,
  p_primary_store     uuid    default null,
  p_concurrent_stores uuid[]  default null,
  p_rank              uuid    default null,
  p_is_top_dreamer    boolean default null,
  p_effective_on      date    default null,
  p_reason            text    default null
) returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare v_pid uuid; v_people int := 0; v_changed int := 0; v_res jsonb;
begin
  if not is_mas() then raise exception '権限がありません（本部だけが立場を変えられます）'; end if;
  foreach v_pid in array p_people loop
    v_res := set_person_position(v_pid, p_kind, p_role, p_role_scope_id, p_primary_store,
                                 p_concurrent_stores, p_rank, p_is_top_dreamer, p_effective_on, p_reason);
    v_people := v_people + 1;
    v_changed := v_changed + coalesce((v_res->>'changed')::int, 0);
  end loop;
  return jsonb_build_object('people', v_people, 'changed', v_changed);
end $$;
revoke execute on function set_people_positions_bulk(uuid[],text,text,uuid,uuid,uuid[],uuid,boolean,date,text) from public, anon;
grant  execute on function set_people_positions_bulk(uuid[],text,text,uuid,uuid,uuid[],uuid,boolean,date,text) to authenticated;


-- ===== 20261211100000_people_positions_v2.sql =====
-- DO'reS 人材ページ 追加3（続き）：
--  1) 新役職「マネージャー」(MGR)＝スーパーバイザー(AREA)と全く同じ扱い（見る＋予算編集）。担当はエリアでも店でも、いくつでも。
--  2) 役職を複数持てる（例：本部＋SV）。見える範囲は OR＝自動で一番上に合う。判定用に person_top_role()。
--  3) 人ごとの「見られる段階」(access_overrides)：役職と別に本部が一時的に見える範囲を広げる。期限つき＝過ぎたら自動で戻る。
--     個人情報(get_person_private=is_mas必須)・応募者(is_recruiter)の線は広げない。
--  冪等・前方追加のみ。既存のデータ・判定は壊さない。

-- =============================================================
-- 1) role に 'MGR' を追加
-- =============================================================
do $$ declare c text; begin
  select conname into c from pg_constraint
   where conrelid = 'role_grants'::regclass and contype = 'c' and pg_get_constraintdef(oid) like '%MAS%';
  if c is not null then execute 'alter table role_grants drop constraint ' || quote_ident(c); end if;
end $$;
alter table role_grants add constraint role_grants_role_check
  check (role in ('MAS','AREA','LEA','MEM','PART','FC','MGR'));

-- =============================================================
-- 2) 見られる段階（人ごとの一時的な昇格）。本部だけが設定。期限つき。
-- =============================================================
create table if not exists access_overrides (
  id         uuid primary key default gen_random_uuid(),
  tenant_id  uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  person_id  uuid not null references people(id)  on delete restrict,
  level      text not null check (level in ('LEA','AREA','MAS')),   -- 店長と同じ / SV・マネージャーと同じ / 本部と同じ
  scope      text not null check (scope in ('all','area','store')),
  scope_id   uuid,                                                   -- store(level=LEA) / area(level=AREA) / null(level=MAS)
  reason     text,
  starts_on  date not null default current_date,
  expires_on date,                                                   -- null=無期限。過ぎたら無効（関数が日付で判定＝自動で戻る）
  granted_by uuid references people(id) on delete set null,
  created_at timestamptz not null default now(),
  check ((scope = 'all' and scope_id is null) or (scope <> 'all' and scope_id is not null))
);
comment on table access_overrides is '人ごとの「見られる段階」。役職と別に本部が一時的に見える範囲を広げる。期限切れは自動で無効。個人情報・応募者は対象外。';
create index if not exists idx_aovr on access_overrides (tenant_id, person_id);

alter table access_overrides enable row level security;
drop policy if exists aovr_sel on access_overrides;
create policy aovr_sel on access_overrides for select to authenticated
  using (tenant_id = current_tenant_id() and (is_mas() or person_id = current_person_id()));
-- 書き込みは set_person_position / set_access_override（SECURITY DEFINER）だけ。

-- いま有効な override があるか（期限内）
create or replace function has_active_override()
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select exists (
    select 1 from access_overrides o
    where o.person_id = current_person_id()
      and o.starts_on <= current_date
      and (o.expires_on is null or o.expires_on >= current_date) );
$$;
grant execute on function has_active_override() to authenticated;

-- 人材を見る側か（本部・店長・SV・マネージャー、または有効な見られる段階を持つ）
create or replace function is_people_manager()
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select exists (
    select 1 from role_grants g
    where g.person_id = current_person_id() and g.role in ('MAS','AREA','LEA','MGR')
      and g.start_on <= current_date and g.end_on is null
  ) or has_active_override();
$$;
grant execute on function is_people_manager() to authenticated;

-- その人の一番上の役職（本部>SV=マネージャー>店長>社員>アルバイト）。表示・判定用。
create or replace function person_top_role(p_person uuid)
returns text language sql stable security definer set search_path = public, pg_temp as $$
  select role from role_grants
   where person_id = p_person and end_on is null and role in ('MAS','AREA','MGR','LEA','MEM','PART')
   order by case role when 'MAS' then 5 when 'AREA' then 4 when 'MGR' then 4 when 'LEA' then 3 when 'MEM' then 2 else 1 end desc
   limit 1;
$$;
grant execute on function person_top_role(uuid) to authenticated;

-- =============================================================
-- 3) 見える範囲の判定を MGR＋見られる段階に対応（AREA と同じ扱いで追加）
-- =============================================================
-- 店を見てよいか
create or replace function can_see_store(p_store_id uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select
    is_mas()
    or exists ( -- LEA（店長）: 店舗付与
      select 1 from role_grants g
      where g.person_id = current_person_id() and g.role = 'LEA' and g.scope = 'store'
        and g.scope_id = p_store_id and g.start_on <= current_date and g.end_on is null )
    or exists ( -- AREA/MGR（SV・マネージャー）: エリア付与 → そのエリアの店舗
      select 1 from role_grants g join stores s on s.id = p_store_id
      where g.person_id = current_person_id() and g.role in ('AREA','MGR') and g.scope = 'area'
        and g.scope_id = s.area_id and g.start_on <= current_date and g.end_on is null )
    or exists ( -- MGR（マネージャー）: 店舗付与 → その店
      select 1 from role_grants g
      where g.person_id = current_person_id() and g.role = 'MGR' and g.scope = 'store'
        and g.scope_id = p_store_id and g.start_on <= current_date and g.end_on is null )
    or exists ( -- FC（FCオーナー）: 法人付与 → 自社のFC店
      select 1 from role_grants g join stores s on s.id = p_store_id
      where g.person_id = current_person_id() and g.role = 'FC' and g.scope = 'company'
        and g.scope_id = s.company_id and s.operation_type = 'fc'
        and g.start_on <= current_date and g.end_on is null )
    or exists ( -- MEM・PART: 現在の所属店舗
      select 1 from assignments a
      where a.person_id = current_person_id() and a.store_id = p_store_id
        and a.start_on <= current_date and a.end_on is null )
    or exists ( -- 見られる段階（期限内）
      select 1 from access_overrides o join stores s on s.id = p_store_id
      where o.person_id = current_person_id() and o.starts_on <= current_date
        and (o.expires_on is null or o.expires_on >= current_date)
        and ( o.level = 'MAS'
           or (o.level = 'AREA' and o.scope = 'area'  and o.scope_id = s.area_id)
           or (o.level = 'LEA'  and o.scope = 'store' and o.scope_id = p_store_id) ) );
$$;

-- 売上を見てよいか（§6）＋ MGR・見られる段階
create or replace function can_see_sales(p_store_id uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select
    is_mas()
    or exists ( -- 社員(MEM)・店長(LEA)・SV(AREA)・マネージャー(MGR)＝全店
      select 1 from role_grants g
      where g.person_id = current_person_id() and g.role in ('MEM','LEA','AREA','MGR')
        and g.start_on <= current_date and g.end_on is null )
    or exists ( -- FC（FCオーナー）＝自社のFC店
      select 1 from role_grants g join stores s on s.id = p_store_id
      where g.person_id = current_person_id() and g.role = 'FC' and g.scope = 'company'
        and g.scope_id = s.company_id and s.operation_type = 'fc'
        and g.start_on <= current_date and g.end_on is null )
    or ( -- トップドリーマー＝自店だけ
      is_top_dreamer_person() and exists (
        select 1 from assignments a
        where a.person_id = current_person_id() and a.store_id = p_store_id
          and a.start_on <= current_date and a.end_on is null ) )
    or exists ( -- 見られる段階（期限内）
      select 1 from access_overrides o join stores s on s.id = p_store_id
      where o.person_id = current_person_id() and o.starts_on <= current_date
        and (o.expires_on is null or o.expires_on >= current_date)
        and ( o.level = 'MAS'
           or (o.level = 'AREA' and o.scope = 'area'  and o.scope_id = s.area_id)
           or (o.level = 'LEA'  and o.scope = 'store' and o.scope_id = p_store_id) ) );
$$;

-- 人を見てよいか：本部 / 本人 / （人材を見る側 かつ その人の所属店を見られる）
create or replace function can_see_person(p_person_id uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select
    is_mas()
    or p_person_id = current_person_id()
    or ( is_people_manager() and exists (
         select 1 from assignments a
         where a.person_id = p_person_id and a.store_id is not null
           and a.start_on <= current_date and a.end_on is null
           and can_see_store(a.store_id) ) );
$$;

-- 予算を入力してよいか：本部 / （本部スイッチON かつ 担当エリアの SV・マネージャー）
create or replace function can_edit_budget(p_store_id uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select
    is_mas()
    or ( coalesce((select allow_sv_budget from store_page_config where tenant_id = current_tenant_id()), false)
         and exists (
           select 1 from role_grants g join stores s on s.id = p_store_id
           where g.person_id = current_person_id() and g.role in ('AREA','MGR') and g.scope = 'area'
             and g.scope_id = s.area_id and g.start_on <= current_date and g.end_on is null ) );
$$;

-- =============================================================
-- 4) 立場の設定（本部だけ）。役職を複数（jsonb）＋ 見られる段階。null=変えない。
--    p_roles 例： '[{"role":"LEA"},{"role":"AREA","scope_id":"<area>"},{"role":"MGR","scope":"store","scope_id":"<store>"}]'
--      role=MAS→全社 / LEA→store(未指定は主所属) / AREA→area / MGR→area|store（scopeで指定・既定area）
-- =============================================================
drop function if exists set_person_position(uuid,text,text,uuid,uuid,uuid[],uuid,boolean,date,text);

create or replace function set_person_position(
  p_person            uuid,
  p_kind              text    default null,   -- 'employee' | 'part'
  p_roles             jsonb   default null,   -- 役職の集合（null=変えない / '[]'=役職なし）
  p_primary_store     uuid    default null,
  p_concurrent_stores uuid[]  default null,
  p_rank              uuid    default null,
  p_is_top_dreamer    boolean default null,
  p_override_level    text    default null,   -- null=変えない / 'none'=解除 / 'LEA'|'AREA'|'MAS'
  p_override_scope_ids uuid[] default null,   -- LEA=店の集合 / AREA=エリアの集合 / MAS=不要
  p_override_expires  date    default null,   -- いつまで（null=無期限）
  p_effective_on      date    default null,
  p_reason            text    default null
) returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_tenant uuid := current_tenant_id();
  v_actor  uuid := current_person_id();
  v_eff    date := coalesce(p_effective_on, current_date);
  v_changed int := 0;
  v_cur_kind text; v_cur_primary uuid; v_cur_rank uuid; v_cur_td boolean;
  v_kind text; v_primary uuid;
  v_current_roles jsonb; v_roleset jsonb := '[]'::jsonb; v_desired jsonb;
  v_obj jsonb; v_role text; v_sc text; v_scid uuid;
  v_old_roles text; v_new_roles text; v_sid uuid;
  v_role_label jsonb := jsonb_build_object('PART','アルバイト','MEM','社員','LEA','店長','AREA','スーパーバイザー','MGR','マネージャー','MAS','本部');
  v_ovr_old text; v_ovr_new text;
begin
  if not is_mas() then raise exception '権限がありません（本部だけが立場を変えられます）'; end if;
  if not exists (select 1 from people where id = p_person and tenant_id = v_tenant) then
    raise exception 'その人は見つかりません'; end if;
  if p_kind is not null and p_kind not in ('employee','part') then raise exception '区分が不正です'; end if;

  -- 今の区分・主所属・ランク・トップドリーマー
  select case when exists (select 1 from role_grants where person_id=p_person and end_on is null and role='PART')
              then 'part'
              when exists (select 1 from role_grants where person_id=p_person and end_on is null and role in ('MEM','LEA','AREA','MGR','MAS'))
              then 'employee' else null end
    into v_cur_kind;
  select store_id into v_cur_primary from assignments
    where person_id=p_person and end_on is null and assignment_type='primary' and store_id is not null
    order by start_on desc limit 1;
  select rank_id into v_cur_rank from rank_history where person_id=p_person order by achieved_on desc, created_at desc limit 1;
  select is_top_dreamer into v_cur_td from people where id=p_person;

  v_kind := coalesce(p_kind, v_cur_kind, 'employee');
  v_primary := coalesce(p_primary_store, v_cur_primary);

  -- 立場（区分＋役職）を直すのは kind か roles のどちらかが来たとき
  if p_kind is not null or p_roles is not null then
    -- いまの役職（jsonb）
    select coalesce(jsonb_agg(jsonb_build_object('role',role,'scope',scope,'scope_id',scope_id)),'[]'::jsonb)
      into v_current_roles from role_grants
      where person_id=p_person and end_on is null and role in ('LEA','AREA','MGR','MAS');

    -- 役職の集合を正規化（アルバイトは役職なし）
    if v_kind <> 'part' then
      for v_obj in select value from jsonb_array_elements(coalesce(p_roles, v_current_roles)) loop
        v_role := v_obj->>'role';
        if v_role = 'MAS' then v_sc := 'all'; v_scid := null;
        elsif v_role = 'LEA' then v_sc := 'store'; v_scid := coalesce(nullif(v_obj->>'scope_id','')::uuid, v_primary);
        elsif v_role = 'AREA' then v_sc := 'area'; v_scid := nullif(v_obj->>'scope_id','')::uuid;
        elsif v_role = 'MGR' then v_sc := coalesce(nullif(v_obj->>'scope',''), 'area'); v_scid := nullif(v_obj->>'scope_id','')::uuid;
        else continue; end if;
        if v_sc <> 'all' and v_scid is null then raise exception '役職の担当（店／エリア）を選んでください'; end if;
        v_roleset := v_roleset || jsonb_build_array(jsonb_build_object('role',v_role,'scope',v_sc,'scope_id',v_scid));
      end loop;
    end if;

    -- 望む付与の集合（区分＋役職＝role_grants）
    if v_kind = 'part' then
      if v_primary is null then raise exception '所属の店が決まっていません'; end if;
      v_desired := jsonb_build_array(jsonb_build_object('role','PART','scope','store','scope_id',v_primary));
    elsif v_roleset = '[]'::jsonb then
      if v_primary is null then raise exception '所属の店が決まっていません'; end if;
      v_desired := jsonb_build_array(jsonb_build_object('role','MEM','scope','store','scope_id',v_primary));
    else
      v_desired := v_roleset;
    end if;

    -- 記録用に 変更前の役職ラベル
    select string_agg(v_role_label->>role, '・' order by role) into v_old_roles
      from role_grants where person_id=p_person and end_on is null and role in ('LEA','AREA','MGR','MAS');

    -- いまの付与のうち、望む集合に無いものを終わらせる
    update role_grants g set end_on = v_eff, updated_at = now()
     where g.person_id = p_person and g.end_on is null and g.role in ('MAS','AREA','LEA','MEM','PART','MGR')
       and not exists (
         select 1 from jsonb_to_recordset(v_desired) as d(role text, scope text, scope_id uuid)
         where d.role = g.role and d.scope = g.scope
           and coalesce(d.scope_id,'00000000-0000-0000-0000-000000000000') = coalesce(g.scope_id,'00000000-0000-0000-0000-000000000000') );
    -- 望む集合のうち、まだ無いものを足す
    insert into role_grants (tenant_id, person_id, role, scope, scope_id, start_on)
      select v_tenant, p_person, d.role, d.scope, d.scope_id, v_eff
      from jsonb_to_recordset(v_desired) as d(role text, scope text, scope_id uuid)
      where not exists (
        select 1 from role_grants g where g.person_id = p_person and g.end_on is null
          and g.role = d.role and g.scope = d.scope
          and coalesce(g.scope_id,'00000000-0000-0000-0000-000000000000') = coalesce(d.scope_id,'00000000-0000-0000-0000-000000000000') );

    -- 記録（区分）
    if v_cur_kind is distinct from v_kind then
      insert into people_admin_log (tenant_id, person_id, field, old_value, new_value, reason, changed_by)
        values (v_tenant, p_person, '区分',
                case v_cur_kind when 'part' then 'アルバイト' when 'employee' then '社員' else null end,
                case v_kind when 'part' then 'アルバイト' else '社員' end, p_reason, v_actor);
      v_changed := v_changed + 1;
    end if;
    -- 記録（役職・複数）
    select string_agg(v_role_label->>role, '・' order by role) into v_new_roles
      from role_grants where person_id=p_person and end_on is null and role in ('LEA','AREA','MGR','MAS');
    if coalesce(v_old_roles,'') is distinct from coalesce(v_new_roles,'') then
      insert into people_admin_log (tenant_id, person_id, field, old_value, new_value, reason, changed_by)
        values (v_tenant, p_person, '役職', coalesce(v_old_roles,'なし'), coalesce(v_new_roles,'なし'), p_reason, v_actor);
      v_changed := v_changed + 1;
    end if;

    -- 雇用区分の履歴
    if v_cur_kind is distinct from v_kind then
      update employment_history set end_on = v_eff, updated_at = now()
        where person_id = p_person and end_on is null;
      insert into employment_history (tenant_id, person_id, kind, start_on)
        values (v_tenant, p_person, case when v_kind='part' then 'part_time' else 'employee' end, v_eff);
    end if;
  end if;

  -- 主所属（異動は履歴を残す）
  if p_primary_store is not null and p_primary_store is distinct from v_cur_primary then
    update assignments set end_on = v_eff, updated_at = now()
      where person_id = p_person and end_on is null and assignment_type = 'primary';
    insert into assignments (tenant_id, person_id, store_id, assignment_type, start_on)
      values (v_tenant, p_person, p_primary_store, 'primary', v_eff);
    insert into people_admin_log (tenant_id, person_id, field, old_value, new_value, reason, changed_by)
      values (v_tenant, p_person, '主所属',
              (select name from stores where id = v_cur_primary),
              (select name from stores where id = p_primary_store), p_reason, v_actor);
    v_changed := v_changed + 1;
  end if;

  -- 兼務（集合で指定。null=変えない / '{}'=全部やめる）
  if p_concurrent_stores is not null then
    update assignments set end_on = v_eff, updated_at = now()
      where person_id = p_person and end_on is null and assignment_type = 'concurrent'
        and store_id is not null and not (store_id = any(p_concurrent_stores));
    foreach v_sid in array p_concurrent_stores loop
      if v_sid is distinct from v_primary
         and not exists (select 1 from assignments where person_id = p_person and store_id = v_sid
                           and assignment_type = 'concurrent' and end_on is null) then
        insert into assignments (tenant_id, person_id, store_id, assignment_type, start_on)
          values (v_tenant, p_person, v_sid, 'concurrent', v_eff);
        insert into people_admin_log (tenant_id, person_id, field, old_value, new_value, reason, changed_by)
          values (v_tenant, p_person, '兼務', null, (select name from stores where id = v_sid), p_reason, v_actor);
        v_changed := v_changed + 1;
      end if;
    end loop;
  end if;

  -- ランク（変わったとき履歴に1行）
  if p_rank is not null and p_rank is distinct from v_cur_rank then
    if not exists (select 1 from ranks where id = p_rank and tenant_id = v_tenant) then
      raise exception 'そのランクは見つかりません'; end if;
    insert into rank_history (tenant_id, person_id, rank_id, achieved_on, basis, changed_by)
      values (v_tenant, p_person, p_rank, v_eff, p_reason, v_actor);
    insert into people_admin_log (tenant_id, person_id, field, old_value, new_value, reason, changed_by)
      values (v_tenant, p_person, 'ランク',
              (select name from ranks where id = v_cur_rank),
              (select name from ranks where id = p_rank), p_reason, v_actor);
    v_changed := v_changed + 1;
  end if;

  -- トップドリーマーの印
  if p_is_top_dreamer is not null and p_is_top_dreamer is distinct from coalesce(v_cur_td, false) then
    update people set is_top_dreamer = p_is_top_dreamer, updated_at = now() where id = p_person;
    insert into people_admin_log (tenant_id, person_id, field, old_value, new_value, reason, changed_by)
      values (v_tenant, p_person, 'トップドリーマー',
              case when coalesce(v_cur_td,false) then 'はい' else 'いいえ' end,
              case when p_is_top_dreamer then 'はい' else 'いいえ' end, p_reason, v_actor);
    v_changed := v_changed + 1;
  end if;

  -- 見られる段階（人ごと・期限つき）
  if p_override_level is not null then
    if p_override_level not in ('none','LEA','AREA','MAS') then raise exception '見られる段階が不正です'; end if;
    -- 変更前のまとめ
    select case when count(*)=0 then 'なし'
                else max(case level when 'MAS' then '本部と同じ' when 'AREA' then 'SV・マネージャーと同じ' else '店長と同じ' end)
                     || coalesce(' 〜' || max(expires_on::text), '') end
      into v_ovr_old from access_overrides
      where person_id=p_person and starts_on<=current_date and (expires_on is null or expires_on>=current_date);

    delete from access_overrides where person_id = p_person;  -- いまの段階を消して入れ替え
    if p_override_level = 'MAS' then
      insert into access_overrides (tenant_id, person_id, level, scope, scope_id, reason, starts_on, expires_on, granted_by)
        values (v_tenant, p_person, 'MAS', 'all', null, p_reason, v_eff, p_override_expires, v_actor);
    elsif p_override_level in ('LEA','AREA') then
      foreach v_sid in array coalesce(p_override_scope_ids, '{}'::uuid[]) loop
        insert into access_overrides (tenant_id, person_id, level, scope, scope_id, reason, starts_on, expires_on, granted_by)
          values (v_tenant, p_person, p_override_level,
                  case when p_override_level='LEA' then 'store' else 'area' end, v_sid,
                  p_reason, v_eff, p_override_expires, v_actor);
      end loop;
    end if;

    v_ovr_new := case p_override_level
                   when 'none' then 'なし' when 'MAS' then '本部と同じ'
                   when 'AREA' then 'SV・マネージャーと同じ' else '店長と同じ' end
                 || coalesce(' 〜' || p_override_expires::text, '');
    if coalesce(v_ovr_old,'なし') is distinct from v_ovr_new then
      insert into people_admin_log (tenant_id, person_id, field, old_value, new_value, reason, changed_by)
        values (v_tenant, p_person, '見られる段階', v_ovr_old, v_ovr_new, p_reason, v_actor);
      v_changed := v_changed + 1;
    end if;
  end if;

  return jsonb_build_object('changed', v_changed);
end $$;
revoke execute on function set_person_position(uuid,text,jsonb,uuid,uuid[],uuid,boolean,text,uuid[],date,date,text) from public, anon;
grant  execute on function set_person_position(uuid,text,jsonb,uuid,uuid[],uuid,boolean,text,uuid[],date,date,text) to authenticated;

-- まとめて設定（複数人に同じ値）
drop function if exists set_people_positions_bulk(uuid[],text,text,uuid,uuid,uuid[],uuid,boolean,date,text);

create or replace function set_people_positions_bulk(
  p_people            uuid[],
  p_kind              text    default null,
  p_roles             jsonb   default null,
  p_primary_store     uuid    default null,
  p_concurrent_stores uuid[]  default null,
  p_rank              uuid    default null,
  p_is_top_dreamer    boolean default null,
  p_override_level    text    default null,
  p_override_scope_ids uuid[] default null,
  p_override_expires  date    default null,
  p_effective_on      date    default null,
  p_reason            text    default null
) returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare v_pid uuid; v_people int := 0; v_changed int := 0; v_res jsonb;
begin
  if not is_mas() then raise exception '権限がありません（本部だけが立場を変えられます）'; end if;
  foreach v_pid in array p_people loop
    v_res := set_person_position(v_pid, p_kind, p_roles, p_primary_store, p_concurrent_stores,
                                 p_rank, p_is_top_dreamer, p_override_level, p_override_scope_ids,
                                 p_override_expires, p_effective_on, p_reason);
    v_people := v_people + 1;
    v_changed := v_changed + coalesce((v_res->>'changed')::int, 0);
  end loop;
  return jsonb_build_object('people', v_people, 'changed', v_changed);
end $$;
revoke execute on function set_people_positions_bulk(uuid[],text,jsonb,uuid,uuid[],uuid,boolean,text,uuid[],date,date,text) from public, anon;
grant  execute on function set_people_positions_bulk(uuid[],text,jsonb,uuid,uuid[],uuid,boolean,text,uuid[],date,date,text) to authenticated;

-- =============================================================
-- 5) ランク「マネージャー」→「マスター」（役職マネージャーと区別）。順番・基準は変えない。
-- =============================================================
update ranks set name = 'マスター', updated_at = now() where name = 'マネージャー';


-- ===== 20261211110000_people_positions_v3.sql =====
-- DO'reS 人材ページ 追加3（続き3）：
--  スーパーバイザー(AREA)・マネージャー(MGR) が「エリアも店舗も複数」担当できるようにする。
--  （例：東京にいて博多のSV、SVとしてFC店の担当）。店指定の AREA/MGR はその店（FC含む）を見られる＋予算も触れる。
--  役職の複数持ちは既に role_grants 複数行で対応済み。ここでは AREA に店指定を許し、判定に店指定の枝を足すだけ。冪等。

-- 店を見てよいか（AREA/MGR の店指定を追加）
create or replace function can_see_store(p_store_id uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select
    is_mas()
    or exists ( -- LEA（店長）: 店舗付与
      select 1 from role_grants g
      where g.person_id = current_person_id() and g.role = 'LEA' and g.scope = 'store'
        and g.scope_id = p_store_id and g.start_on <= current_date and g.end_on is null )
    or exists ( -- AREA/MGR（SV・マネージャー）: エリア付与 → そのエリアの店舗
      select 1 from role_grants g join stores s on s.id = p_store_id
      where g.person_id = current_person_id() and g.role in ('AREA','MGR') and g.scope = 'area'
        and g.scope_id = s.area_id and g.start_on <= current_date and g.end_on is null )
    or exists ( -- AREA/MGR（SV・マネージャー）: 店舗付与 → その店（FC店など・エリア外もOK）
      select 1 from role_grants g
      where g.person_id = current_person_id() and g.role in ('AREA','MGR') and g.scope = 'store'
        and g.scope_id = p_store_id and g.start_on <= current_date and g.end_on is null )
    or exists ( -- FC（FCオーナー）: 法人付与 → 自社のFC店
      select 1 from role_grants g join stores s on s.id = p_store_id
      where g.person_id = current_person_id() and g.role = 'FC' and g.scope = 'company'
        and g.scope_id = s.company_id and s.operation_type = 'fc'
        and g.start_on <= current_date and g.end_on is null )
    or exists ( -- MEM・PART: 現在の所属店舗
      select 1 from assignments a
      where a.person_id = current_person_id() and a.store_id = p_store_id
        and a.start_on <= current_date and a.end_on is null )
    or exists ( -- 見られる段階（期限内）
      select 1 from access_overrides o join stores s on s.id = p_store_id
      where o.person_id = current_person_id() and o.starts_on <= current_date
        and (o.expires_on is null or o.expires_on >= current_date)
        and ( o.level = 'MAS'
           or (o.level = 'AREA' and o.scope = 'area'  and o.scope_id = s.area_id)
           or (o.level = 'LEA'  and o.scope = 'store' and o.scope_id = p_store_id) ) );
$$;

-- 予算を入力してよいか（AREA/MGR の店指定も追加）
create or replace function can_edit_budget(p_store_id uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select
    is_mas()
    or ( coalesce((select allow_sv_budget from store_page_config where tenant_id = current_tenant_id()), false)
         and (
           exists ( -- 担当エリアの SV・マネージャー
             select 1 from role_grants g join stores s on s.id = p_store_id
             where g.person_id = current_person_id() and g.role in ('AREA','MGR') and g.scope = 'area'
               and g.scope_id = s.area_id and g.start_on <= current_date and g.end_on is null )
           or exists ( -- 店指定の SV・マネージャー（FC店など）
             select 1 from role_grants g
             where g.person_id = current_person_id() and g.role in ('AREA','MGR') and g.scope = 'store'
               and g.scope_id = p_store_id and g.start_on <= current_date and g.end_on is null ) ) );
$$;

-- 立場の設定：AREA も店指定(scope)を使えるように（MGR と同じ扱い）。シグネチャは変えない。
create or replace function set_person_position(
  p_person            uuid,
  p_kind              text    default null,
  p_roles             jsonb   default null,
  p_primary_store     uuid    default null,
  p_concurrent_stores uuid[]  default null,
  p_rank              uuid    default null,
  p_is_top_dreamer    boolean default null,
  p_override_level    text    default null,
  p_override_scope_ids uuid[] default null,
  p_override_expires  date    default null,
  p_effective_on      date    default null,
  p_reason            text    default null
) returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_tenant uuid := current_tenant_id();
  v_actor  uuid := current_person_id();
  v_eff    date := coalesce(p_effective_on, current_date);
  v_changed int := 0;
  v_cur_kind text; v_cur_primary uuid; v_cur_rank uuid; v_cur_td boolean;
  v_kind text; v_primary uuid;
  v_current_roles jsonb; v_roleset jsonb := '[]'::jsonb; v_desired jsonb;
  v_obj jsonb; v_role text; v_sc text; v_scid uuid;
  v_old_roles text; v_new_roles text; v_sid uuid;
  v_role_label jsonb := jsonb_build_object('PART','アルバイト','MEM','社員','LEA','店長','AREA','スーパーバイザー','MGR','マネージャー','MAS','本部');
  v_ovr_old text; v_ovr_new text;
begin
  if not is_mas() then raise exception '権限がありません（本部だけが立場を変えられます）'; end if;
  if not exists (select 1 from people where id = p_person and tenant_id = v_tenant) then
    raise exception 'その人は見つかりません'; end if;
  if p_kind is not null and p_kind not in ('employee','part') then raise exception '区分が不正です'; end if;

  select case when exists (select 1 from role_grants where person_id=p_person and end_on is null and role='PART')
              then 'part'
              when exists (select 1 from role_grants where person_id=p_person and end_on is null and role in ('MEM','LEA','AREA','MGR','MAS'))
              then 'employee' else null end
    into v_cur_kind;
  select store_id into v_cur_primary from assignments
    where person_id=p_person and end_on is null and assignment_type='primary' and store_id is not null
    order by start_on desc limit 1;
  select rank_id into v_cur_rank from rank_history where person_id=p_person order by achieved_on desc, created_at desc limit 1;
  select is_top_dreamer into v_cur_td from people where id=p_person;

  v_kind := coalesce(p_kind, v_cur_kind, 'employee');
  v_primary := coalesce(p_primary_store, v_cur_primary);

  if p_kind is not null or p_roles is not null then
    select coalesce(jsonb_agg(jsonb_build_object('role',role,'scope',scope,'scope_id',scope_id)),'[]'::jsonb)
      into v_current_roles from role_grants
      where person_id=p_person and end_on is null and role in ('LEA','AREA','MGR','MAS');

    if v_kind <> 'part' then
      for v_obj in select value from jsonb_array_elements(coalesce(p_roles, v_current_roles)) loop
        v_role := v_obj->>'role';
        if v_role = 'MAS' then v_sc := 'all'; v_scid := null;
        elsif v_role = 'LEA' then v_sc := 'store'; v_scid := coalesce(nullif(v_obj->>'scope_id','')::uuid, v_primary);
        elsif v_role in ('AREA','MGR') then v_sc := coalesce(nullif(v_obj->>'scope',''), 'area'); v_scid := nullif(v_obj->>'scope_id','')::uuid;
        else continue; end if;
        if v_sc <> 'all' and v_scid is null then raise exception '役職の担当（店／エリア）を選んでください'; end if;
        v_roleset := v_roleset || jsonb_build_array(jsonb_build_object('role',v_role,'scope',v_sc,'scope_id',v_scid));
      end loop;
    end if;

    if v_kind = 'part' then
      if v_primary is null then raise exception '所属の店が決まっていません'; end if;
      v_desired := jsonb_build_array(jsonb_build_object('role','PART','scope','store','scope_id',v_primary));
    elsif v_roleset = '[]'::jsonb then
      if v_primary is null then raise exception '所属の店が決まっていません'; end if;
      v_desired := jsonb_build_array(jsonb_build_object('role','MEM','scope','store','scope_id',v_primary));
    else
      v_desired := v_roleset;
    end if;

    select string_agg(v_role_label->>role, '・' order by role) into v_old_roles
      from role_grants where person_id=p_person and end_on is null and role in ('LEA','AREA','MGR','MAS');

    update role_grants g set end_on = v_eff, updated_at = now()
     where g.person_id = p_person and g.end_on is null and g.role in ('MAS','AREA','LEA','MEM','PART','MGR')
       and not exists (
         select 1 from jsonb_to_recordset(v_desired) as d(role text, scope text, scope_id uuid)
         where d.role = g.role and d.scope = g.scope
           and coalesce(d.scope_id,'00000000-0000-0000-0000-000000000000') = coalesce(g.scope_id,'00000000-0000-0000-0000-000000000000') );
    insert into role_grants (tenant_id, person_id, role, scope, scope_id, start_on)
      select v_tenant, p_person, d.role, d.scope, d.scope_id, v_eff
      from jsonb_to_recordset(v_desired) as d(role text, scope text, scope_id uuid)
      where not exists (
        select 1 from role_grants g where g.person_id = p_person and g.end_on is null
          and g.role = d.role and g.scope = d.scope
          and coalesce(g.scope_id,'00000000-0000-0000-0000-000000000000') = coalesce(d.scope_id,'00000000-0000-0000-0000-000000000000') );

    if v_cur_kind is distinct from v_kind then
      insert into people_admin_log (tenant_id, person_id, field, old_value, new_value, reason, changed_by)
        values (v_tenant, p_person, '区分',
                case v_cur_kind when 'part' then 'アルバイト' when 'employee' then '社員' else null end,
                case v_kind when 'part' then 'アルバイト' else '社員' end, p_reason, v_actor);
      v_changed := v_changed + 1;
    end if;
    select string_agg(v_role_label->>role, '・' order by role) into v_new_roles
      from role_grants where person_id=p_person and end_on is null and role in ('LEA','AREA','MGR','MAS');
    if coalesce(v_old_roles,'') is distinct from coalesce(v_new_roles,'') then
      insert into people_admin_log (tenant_id, person_id, field, old_value, new_value, reason, changed_by)
        values (v_tenant, p_person, '役職', coalesce(v_old_roles,'なし'), coalesce(v_new_roles,'なし'), p_reason, v_actor);
      v_changed := v_changed + 1;
    end if;

    if v_cur_kind is distinct from v_kind then
      update employment_history set end_on = v_eff, updated_at = now()
        where person_id = p_person and end_on is null;
      insert into employment_history (tenant_id, person_id, kind, start_on)
        values (v_tenant, p_person, case when v_kind='part' then 'part_time' else 'employee' end, v_eff);
    end if;
  end if;

  if p_primary_store is not null and p_primary_store is distinct from v_cur_primary then
    update assignments set end_on = v_eff, updated_at = now()
      where person_id = p_person and end_on is null and assignment_type = 'primary';
    insert into assignments (tenant_id, person_id, store_id, assignment_type, start_on)
      values (v_tenant, p_person, p_primary_store, 'primary', v_eff);
    insert into people_admin_log (tenant_id, person_id, field, old_value, new_value, reason, changed_by)
      values (v_tenant, p_person, '主所属',
              (select name from stores where id = v_cur_primary),
              (select name from stores where id = p_primary_store), p_reason, v_actor);
    v_changed := v_changed + 1;
  end if;

  if p_concurrent_stores is not null then
    update assignments set end_on = v_eff, updated_at = now()
      where person_id = p_person and end_on is null and assignment_type = 'concurrent'
        and store_id is not null and not (store_id = any(p_concurrent_stores));
    foreach v_sid in array p_concurrent_stores loop
      if v_sid is distinct from v_primary
         and not exists (select 1 from assignments where person_id = p_person and store_id = v_sid
                           and assignment_type = 'concurrent' and end_on is null) then
        insert into assignments (tenant_id, person_id, store_id, assignment_type, start_on)
          values (v_tenant, p_person, v_sid, 'concurrent', v_eff);
        insert into people_admin_log (tenant_id, person_id, field, old_value, new_value, reason, changed_by)
          values (v_tenant, p_person, '兼務', null, (select name from stores where id = v_sid), p_reason, v_actor);
        v_changed := v_changed + 1;
      end if;
    end loop;
  end if;

  if p_rank is not null and p_rank is distinct from v_cur_rank then
    if not exists (select 1 from ranks where id = p_rank and tenant_id = v_tenant) then
      raise exception 'そのランクは見つかりません'; end if;
    insert into rank_history (tenant_id, person_id, rank_id, achieved_on, basis, changed_by)
      values (v_tenant, p_person, p_rank, v_eff, p_reason, v_actor);
    insert into people_admin_log (tenant_id, person_id, field, old_value, new_value, reason, changed_by)
      values (v_tenant, p_person, 'ランク',
              (select name from ranks where id = v_cur_rank),
              (select name from ranks where id = p_rank), p_reason, v_actor);
    v_changed := v_changed + 1;
  end if;

  if p_is_top_dreamer is not null and p_is_top_dreamer is distinct from coalesce(v_cur_td, false) then
    update people set is_top_dreamer = p_is_top_dreamer, updated_at = now() where id = p_person;
    insert into people_admin_log (tenant_id, person_id, field, old_value, new_value, reason, changed_by)
      values (v_tenant, p_person, 'トップドリーマー',
              case when coalesce(v_cur_td,false) then 'はい' else 'いいえ' end,
              case when p_is_top_dreamer then 'はい' else 'いいえ' end, p_reason, v_actor);
    v_changed := v_changed + 1;
  end if;

  if p_override_level is not null then
    if p_override_level not in ('none','LEA','AREA','MAS') then raise exception '見られる段階が不正です'; end if;
    select case when count(*)=0 then 'なし'
                else max(case level when 'MAS' then '本部と同じ' when 'AREA' then 'SV・マネージャーと同じ' else '店長と同じ' end)
                     || coalesce(' 〜' || max(expires_on::text), '') end
      into v_ovr_old from access_overrides
      where person_id=p_person and starts_on<=current_date and (expires_on is null or expires_on>=current_date);

    delete from access_overrides where person_id = p_person;
    if p_override_level = 'MAS' then
      insert into access_overrides (tenant_id, person_id, level, scope, scope_id, reason, starts_on, expires_on, granted_by)
        values (v_tenant, p_person, 'MAS', 'all', null, p_reason, v_eff, p_override_expires, v_actor);
    elsif p_override_level in ('LEA','AREA') then
      foreach v_sid in array coalesce(p_override_scope_ids, '{}'::uuid[]) loop
        insert into access_overrides (tenant_id, person_id, level, scope, scope_id, reason, starts_on, expires_on, granted_by)
          values (v_tenant, p_person, p_override_level,
                  case when p_override_level='LEA' then 'store' else 'area' end, v_sid,
                  p_reason, v_eff, p_override_expires, v_actor);
      end loop;
    end if;

    v_ovr_new := case p_override_level
                   when 'none' then 'なし' when 'MAS' then '本部と同じ'
                   when 'AREA' then 'SV・マネージャーと同じ' else '店長と同じ' end
                 || coalesce(' 〜' || p_override_expires::text, '');
    if coalesce(v_ovr_old,'なし') is distinct from v_ovr_new then
      insert into people_admin_log (tenant_id, person_id, field, old_value, new_value, reason, changed_by)
        values (v_tenant, p_person, '見られる段階', v_ovr_old, v_ovr_new, p_reason, v_actor);
      v_changed := v_changed + 1;
    end if;
  end if;

  return jsonb_build_object('changed', v_changed);
end $$;


-- ===== 20261212090000_add_person.sql =====
-- DO'reS 人材ページ「人を追加」（本部）。
--  これから人が増える入口は基本「採用」。それまでのつなぎ＋採用を通らない人（中途の役員・異動）のために、
--  本部が人材ページから直接 人を追加できるようにする。
--  採番は既存 assign_person_code（Y/YA の次の空き）、立場は追加3の set_person_position、記録は people_admin_log を再利用。
--  個人情報（本名・電話・生年月日）は入れない＝本人が登録リンクから入れる。冪等（関数の作り直しのみ）。

-- 1人追加（本部だけ）。将来の採用の「採用」ボタンもこの関数を呼ぶ想定（名簿に入れる共通の入口）。
create or replace function add_person(
  p_name              text,
  p_employee_code     text    default null,   -- 空なら自動採番
  p_kind              text    default 'employee', -- 'employee' | 'part'
  p_primary_store     uuid    default null,   -- 主所属（必須）
  p_concurrent_stores uuid[]  default null,   -- 兼務（任意）
  p_roles             jsonb   default null,   -- 役職の集合（追加3と同じ形）
  p_rank              uuid    default null,
  p_is_top_dreamer    boolean default null,
  p_joined_on         date    default null,   -- 入社日（空なら今日）
  p_reason            text    default null
) returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_tenant uuid := current_tenant_id();
  v_actor  uuid := current_person_id();
  v_person uuid;
  v_code   text;
  v_code_kind text := case when p_kind = 'part' then 'part_time' else 'employee' end;
  v_joined date := coalesce(p_joined_on, current_date);
  v_input_code text := nullif(trim(coalesce(p_employee_code,'')), '');
begin
  if not is_mas() then raise exception '権限がありません（本部だけが人を追加できます）'; end if;
  if coalesce(trim(p_name),'') = '' then raise exception '名前（ニックネーム）を入れてください'; end if;
  if p_kind not in ('employee','part') then raise exception '区分が不正です'; end if;
  if p_primary_store is null then raise exception '主所属の店を選んでください'; end if;
  if not exists (select 1 from stores where id = p_primary_store and tenant_id = v_tenant) then
    raise exception 'その店は見つかりません'; end if;

  -- 社員番号の手入力があれば重複チェック（people・person_codes 両方）
  if v_input_code is not null then
    if exists (select 1 from people where tenant_id = v_tenant and employee_code = v_input_code)
       or exists (select 1 from person_codes where tenant_id = v_tenant and code = v_input_code and kind in ('employee','part_time')) then
      raise exception 'その社員番号はすでに使われています（%）', v_input_code;
    end if;
  end if;

  -- people を作成（本名などは入れない）。自動採番のときは一時コードで入れてから assign_person_code で上書き。
  insert into people (tenant_id, employee_code, display_name, employment_status, joined_on)
    values (v_tenant, coalesce(v_input_code, 'TMP-' || gen_random_uuid()::text), trim(p_name), 'active', v_joined)
    returning id into v_person;

  -- 社員番号を確定
  if v_input_code is not null then
    v_code := v_input_code;
    insert into person_codes (tenant_id, person_id, code, kind, status, start_on)
      values (v_tenant, v_person, v_code, v_code_kind, 'current', v_joined);
  else
    v_code := assign_person_code(v_tenant, v_person, v_code_kind);  -- Y/YA の次の空き
  end if;

  -- 立場（区分・役職・所属・ランク・トップドリーマー・雇用履歴）＝追加3の関数をそのまま
  perform set_person_position(
    v_person, p_kind, p_roles, p_primary_store, p_concurrent_stores,
    p_rank, p_is_top_dreamer, null, null, null, v_joined, coalesce(p_reason, '新規追加'));

  -- 追加の記録（誰が・いつ・誰を）
  insert into people_admin_log (tenant_id, person_id, field, old_value, new_value, reason, changed_by)
    values (v_tenant, v_person, '追加', null, trim(p_name) || '（' || v_code || '）', p_reason, v_actor);

  return jsonb_build_object('person_id', v_person, 'employee_code', v_code);
end $$;
revoke execute on function add_person(text,text,text,uuid,uuid[],jsonb,uuid,boolean,date,text) from public, anon;
grant  execute on function add_person(text,text,text,uuid,uuid[],jsonb,uuid,boolean,date,text) to authenticated;

-- 類似の人（同じエリア＋同じニックネーム）を返す（追加前の「同じ人では？」警告用）。本部だけ。
create or replace function similar_people(p_name text, p_primary_store uuid)
returns table (id uuid, display_name text, employee_code text, store_name text)
language sql stable security definer set search_path = public, pg_temp as $$
  select p.id, p.display_name, p.employee_code, s.name
  from people p
  join assignments a on a.person_id = p.id and a.assignment_type = 'primary' and a.end_on is null and a.store_id is not null
  join stores s on s.id = a.store_id
  where is_mas()
    and p.tenant_id = current_tenant_id()
    and p.employment_status <> 'resigned'
    and lower(trim(p.display_name)) = lower(trim(p_name))
    and s.area_id is not distinct from (select area_id from stores where id = p_primary_store);
$$;
grant execute on function similar_people(text, uuid) to authenticated;


-- ===== 20261212100000_access_settings.sql =====
-- DO'reS 配布前の設定 ①「見られる人の設定」(access_settings)。
--  機能/部品/情報ごとに「自店なら◯◯以上／全店なら△△以上 見られる・書ける」を会社ごとに運営が決める。
--  立場レベル：1 アルバイト / 2 トップドリーマー / 3 社員 / 4 店長 / 5 SV＝マネージャー / 6 本部（複数役職は一番上）。
--  初期値＝今の決まりと完全一致（挙動は変えない）。安全の線（個人情報）はコード側で固定＝この設定では広げられない。
--  変えられるのは運営だけ（is_platform_operator＝2段階認証）。冪等・前方追加。

-- 1) 立場レベル（グローバルな一番上）。店/エリア単位の「見られる段階」はここでは MAS だけ全体に効く（LEA/AREAは店単位で各関数の override 枝が見る）。
create or replace function my_access_level()
returns int language sql stable security definer set search_path = public, pg_temp as $$
  select greatest(
    coalesce((
      select max(case g.role when 'MAS' then 6 when 'AREA' then 5 when 'MGR' then 5 when 'LEA' then 4 when 'MEM' then 3 else 0 end)
      from role_grants g
      where g.person_id = current_person_id() and g.end_on is null and g.start_on <= current_date
        and g.role in ('MAS','AREA','MGR','LEA','MEM')), 0),
    case when is_top_dreamer_person() then 2
         when exists (select 1 from role_grants g where g.person_id = current_person_id() and g.end_on is null
                        and g.start_on <= current_date and g.role = 'PART') then 1
         else 0 end,
    coalesce((select max(case o.level when 'MAS' then 6 else 0 end) from access_overrides o
      where o.person_id = current_person_id() and o.starts_on <= current_date
        and (o.expires_on is null or o.expires_on >= current_date)), 0)
  );
$$;
grant execute on function my_access_level() to authenticated;

-- 2) 設定表：key ごとに「自店/全店で 見る・書く のしきい値（立場レベル）」
create table if not exists access_rules (
  tenant_id     uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  key           text not null,         -- store_sales / store_pl / people / daily_report / meeting_store ...
  label         text,                  -- 画面表示用
  see_own_min   int not null,          -- 自店なら この立場以上で見られる（0=誰でも / 99=誰も）
  see_all_min   int not null,          -- 全店なら この立場以上で見られる
  write_own_min int not null default 99,
  write_all_min int not null default 99,
  pii_floor     int not null default 0,-- 安全の線：see_own_min をこれ未満にできない（個人情報は高い値で固定）
  updated_by    uuid references people(id) on delete set null,
  updated_at    timestamptz not null default now(),
  primary key (tenant_id, key)
);
comment on table access_rules is '見られる人の設定。立場レベル 1アルバイト〜6本部。初期値＝現状と一致。運営だけが変更、PII は pii_floor で固定。';

-- コード側の既定値（行が無いときのフォールバック＝現状の挙動）。label と pii_floor も。
create or replace function access_default(p_key text, p_which text)
returns int language sql immutable set search_path = public, pg_temp as $$
  select case p_key
    -- 店舗の数字：自店＝トップドリーマー(2)以上 / 全店＝社員(3)以上（現状どおり）
    when 'store_sales' then case p_which when 'see_own' then 2 when 'see_all' then 3 when 'pii' then 0 else 99 end
    when 'store_pl'    then case p_which when 'see_own' then 2 when 'see_all' then 3 when 'pii' then 0 else 99 end
    -- 人材（他人の情報・日報）：店長(4)以上が自分の範囲で（範囲は can_see_store が見る）。社員(3)未満にはできない＝安全の線。
    when 'people'       then case p_which when 'see_own' then 4 when 'see_all' then 4 when 'pii' then 3 else 99 end
    when 'daily_report' then case p_which when 'see_own' then 4 when 'see_all' then 4 when 'pii' then 3 else 99 end
    -- 店舗ミーティングの全文：社員(3)以上（決まったことだけはアルバイトにも別途）
    when 'meeting_store' then case p_which when 'see_own' then 3 when 'see_all' then 3 when 'pii' then 0 else 99 end
    else case p_which when 'see_own' then 6 when 'see_all' then 6 when 'pii' then 0 else 99 end
  end;
$$;

-- アクセサ：設定行があればそれ、無ければ既定値。pii_floor で下限を固定（設定で広げられない）。
create or replace function access_see_own(p_key text) returns int language sql stable security definer set search_path = public, pg_temp as $$
  select greatest(
    coalesce((select see_own_min from access_rules where tenant_id = current_tenant_id() and key = p_key), access_default(p_key,'see_own')),
    coalesce((select pii_floor   from access_rules where tenant_id = current_tenant_id() and key = p_key), access_default(p_key,'pii')));
$$;
create or replace function access_see_all(p_key text) returns int language sql stable security definer set search_path = public, pg_temp as $$
  select greatest(
    coalesce((select see_all_min from access_rules where tenant_id = current_tenant_id() and key = p_key), access_default(p_key,'see_all')),
    coalesce((select pii_floor   from access_rules where tenant_id = current_tenant_id() and key = p_key), access_default(p_key,'pii')));
$$;
grant execute on function access_default(text,text), access_see_own(text), access_see_all(text) to authenticated;

-- 自店（今の所属店）か
create or replace function is_my_assigned_store(p_store_id uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from assignments a where a.person_id = current_person_id()
    and a.store_id = p_store_id and a.start_on <= current_date and a.end_on is null);
$$;
grant execute on function is_my_assigned_store(uuid) to authenticated;

-- 3) 売上・KPI を見てよいか → 設定(store_sales)を読む形に差し替え（既定は現状と完全一致）
create or replace function can_see_sales(p_store_id uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select
    (my_access_level() >= access_see_all('store_sales'))                               -- 全店
    or (my_access_level() >= access_see_own('store_sales') and is_my_assigned_store(p_store_id)) -- 自店
    or exists ( -- FC（FCオーナー）＝自社のFC店
      select 1 from role_grants g join stores s on s.id = p_store_id
      where g.person_id = current_person_id() and g.role = 'FC' and g.scope = 'company'
        and g.scope_id = s.company_id and s.operation_type = 'fc'
        and g.start_on <= current_date and g.end_on is null )
    or exists ( -- 見られる段階（期限内）
      select 1 from access_overrides o join stores s on s.id = p_store_id
      where o.person_id = current_person_id() and o.starts_on <= current_date
        and (o.expires_on is null or o.expires_on >= current_date)
        and ( o.level = 'MAS'
           or (o.level = 'AREA' and o.scope = 'area'  and o.scope_id = s.area_id)
           or (o.level = 'LEA'  and o.scope = 'store' and o.scope_id = p_store_id) ) );
$$;

-- 4) 人を見てよいか → 「people」のしきい値を読む（範囲は can_see_store）。本部・本人は常に。
create or replace function can_see_person(p_person_id uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select
    is_mas()
    or p_person_id = current_person_id()
    or ( (my_access_level() >= access_see_own('people') or has_active_override())
         and exists (
           select 1 from assignments a
           where a.person_id = p_person_id and a.store_id is not null
             and a.start_on <= current_date and a.end_on is null
             and can_see_store(a.store_id) ) );
$$;

-- 5) RLS：設定は 本部・運営が見られる／変えられるのは運営だけ。記録を残す。
alter table access_rules enable row level security;
drop policy if exists access_rules_sel on access_rules;
create policy access_rules_sel on access_rules for select to authenticated
  using (tenant_id = current_tenant_id() and (is_mas() or is_platform_operator()));
drop policy if exists access_rules_write on access_rules;
create policy access_rules_write on access_rules for all to authenticated
  using (is_platform_operator()) with check (is_platform_operator());

create table if not exists access_admin_log (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  key text not null, field text not null, old_value text, new_value text,
  changed_by uuid references people(id) on delete set null,
  changed_at timestamptz not null default now()
);
alter table access_admin_log enable row level security;
drop policy if exists access_admin_log_sel on access_admin_log;
create policy access_admin_log_sel on access_admin_log for select to authenticated
  using (tenant_id = current_tenant_id() and (is_mas() or is_platform_operator()));

-- 運営が設定を変える（本部スイッチでなく運営だけ・2段階認証）。PII の下限は守る。記録。
create or replace function set_access_rule(
  p_tenant uuid, p_key text, p_label text,
  p_see_own int, p_see_all int, p_write_own int default 99, p_write_all int default 99
) returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare v_floor int := access_default(p_key, 'pii'); v_old record;
begin
  if not is_platform_operator() then raise exception '権限がありません（運営だけが変えられます）'; end if;
  if p_see_own < v_floor then raise exception '安全の線より下げられません（この項目は立場%以上が必要）', v_floor; end if;
  select see_own_min, see_all_min into v_old from access_rules where tenant_id = p_tenant and key = p_key;
  insert into access_rules (tenant_id, key, label, see_own_min, see_all_min, write_own_min, write_all_min, pii_floor, updated_by)
    values (p_tenant, p_key, p_label, greatest(p_see_own, v_floor), p_see_all, p_write_own, p_write_all, v_floor, current_person_id())
  on conflict (tenant_id, key) do update set
    label = excluded.label, see_own_min = excluded.see_own_min, see_all_min = excluded.see_all_min,
    write_own_min = excluded.write_own_min, write_all_min = excluded.write_all_min, updated_by = current_person_id(), updated_at = now();
  insert into access_admin_log (tenant_id, key, field, old_value, new_value, changed_by)
    values (p_tenant, p_key, '見られる立場',
      coalesce('自店'||v_old.see_own_min||'/全店'||v_old.see_all_min,'（既定）'),
      '自店'||greatest(p_see_own,v_floor)||'/全店'||p_see_all, current_person_id());
end $$;
revoke execute on function set_access_rule(uuid,text,text,int,int,int,int) from public, anon;
grant  execute on function set_access_rule(uuid,text,text,int,int,int,int) to authenticated;

-- 運営が会社を選んで設定を読む（acting 無しでも／運営だけ）
create or replace function access_rules_for(p_tenant uuid)
returns table(key text, label text, see_own_min int, see_all_min int, pii_floor int)
language sql stable security definer set search_path = public, pg_temp as $$
  select r.key, r.label, r.see_own_min, r.see_all_min, r.pii_floor
  from access_rules r
  where is_platform_operator() and r.tenant_id = p_tenant
  order by r.key;
$$;
grant execute on function access_rules_for(uuid) to authenticated;

-- 6) 初期値を yellow に登録（現状と一致）。他社は行が無くても access_default で同じ挙動。
insert into access_rules (tenant_id, key, label, see_own_min, see_all_min, pii_floor) values
  ('0000ffff-0000-0000-0000-000000000001','store_sales','店舗の売上・KPI', 2,3,0),
  ('0000ffff-0000-0000-0000-000000000001','store_pl','店舗のPL',           2,3,0),
  ('0000ffff-0000-0000-0000-000000000001','people','人材（人・他人の日報）',4,4,3),
  ('0000ffff-0000-0000-0000-000000000001','daily_report','日報の閲覧',      4,4,3),
  ('0000ffff-0000-0000-0000-000000000001','meeting_store','店舗ミーティング全文',3,3,0)
on conflict (tenant_id, key) do nothing;


-- ===== 20261212110000_home_widgets.sql =====
-- DO'reS 配布前の設定 ②「ホームのウィジェット」(home_widgets)。
--  会社ごと・立場ごと（1アルバイト〜6本部）に、ホームに置く部品・大きさ(小中大)・並び順を運営が決める。
--  初期並び＝今の出し分けのまま（部品の表示は従来どおり「使える機能＋立場」でも絞られる）。本人は並べ替え不可(v1)。冪等・前方追加。

create table if not exists home_layout (
  tenant_id  uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  level      int  not null check (level between 1 and 6),   -- 1アルバイト/2トップドリーマー/3社員/4店長/5SV・マネージャー/6本部
  widget_key text not null,                                 -- notices/calendar/myStore/shift/task/dailyReport/myPeoplePower
  size       text not null default 'small' check (size in ('small','medium','large')),
  sort_order int  not null default 0,
  enabled    boolean not null default true,
  updated_by uuid references people(id) on delete set null,
  updated_at timestamptz not null default now(),
  primary key (tenant_id, level, widget_key)
);
comment on table home_layout is 'ホームのウィジェットの並び。会社ごと・立場ごと。無ければ home_default_layout（＝今の出し分け）。運営だけが変更。';

-- 既定の並び（行が無いとき＝今の出し分けのまま）
create or replace function home_default_layout()
returns jsonb language sql immutable set search_path = public, pg_temp as $$
  select jsonb_build_array(
    jsonb_build_object('widget_key','notices',      'size','large','sort_order',1,'enabled',true),
    jsonb_build_object('widget_key','calendar',     'size','small','sort_order',2,'enabled',true),
    jsonb_build_object('widget_key','myStore',      'size','small','sort_order',3,'enabled',true),
    jsonb_build_object('widget_key','shift',        'size','small','sort_order',4,'enabled',true),
    jsonb_build_object('widget_key','task',         'size','small','sort_order',5,'enabled',true),
    jsonb_build_object('widget_key','dailyReport',  'size','large','sort_order',6,'enabled',true),
    jsonb_build_object('widget_key','myPeoplePower','size','large','sort_order',7,'enabled',true)
  );
$$;
grant execute on function home_default_layout() to authenticated;

-- 本人のホームの並び（自分の立場の設定・無ければ既定）
create or replace function my_home_layout()
returns jsonb language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(
    (select jsonb_agg(jsonb_build_object('widget_key',widget_key,'size',size,'sort_order',sort_order,'enabled',enabled) order by sort_order)
     from home_layout
     where tenant_id = current_acting_tenant_id()
       and level = least(greatest(my_access_level(),1),6)),
    home_default_layout());
$$;
grant execute on function my_home_layout() to authenticated;

-- RLS：設定は 本部・運営が読める／変えるのは運営だけ
alter table home_layout enable row level security;
drop policy if exists home_layout_sel on home_layout;
create policy home_layout_sel on home_layout for select to authenticated
  using (tenant_id = current_acting_tenant_id() and (is_mas() or is_platform_operator()));
drop policy if exists home_layout_write on home_layout;
create policy home_layout_write on home_layout for all to authenticated
  using (is_platform_operator()) with check (is_platform_operator());

-- 運営が会社を選んで読む（acting無しでも／運営だけ）
create or replace function home_layout_for(p_tenant uuid, p_level int)
returns jsonb language sql stable security definer set search_path = public, pg_temp as $$
  select case when not is_platform_operator() then null else coalesce(
    (select jsonb_agg(jsonb_build_object('widget_key',widget_key,'size',size,'sort_order',sort_order,'enabled',enabled) order by sort_order)
     from home_layout where tenant_id = p_tenant and level = p_level),
    home_default_layout()) end;
$$;
grant execute on function home_layout_for(uuid,int) to authenticated;

-- 運営が立場ごとの並びを保存（その立場の行を入れ替え・運営だけ・記録）
create or replace function set_home_layout(p_tenant uuid, p_level int, p_items jsonb)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare v_obj jsonb;
begin
  if not is_platform_operator() then raise exception '権限がありません（運営だけが変えられます）'; end if;
  if p_level < 1 or p_level > 6 then raise exception '立場が不正です'; end if;
  delete from home_layout where tenant_id = p_tenant and level = p_level;
  for v_obj in select value from jsonb_array_elements(p_items) loop
    insert into home_layout (tenant_id, level, widget_key, size, sort_order, enabled, updated_by)
      values (p_tenant, p_level, v_obj->>'widget_key',
              coalesce(v_obj->>'size','small'),
              coalesce((v_obj->>'sort_order')::int, 0),
              coalesce((v_obj->>'enabled')::boolean, true), current_person_id());
  end loop;
  insert into access_admin_log (tenant_id, key, field, old_value, new_value, changed_by)
    values (p_tenant, 'home:'||p_level, 'ホームの並び', null, (select count(*)::text from home_layout where tenant_id=p_tenant and level=p_level)||'部品', current_person_id());
end $$;
revoke execute on function set_home_layout(uuid,int,jsonb) from public, anon;
grant  execute on function set_home_layout(uuid,int,jsonb) to authenticated;


-- ===== 20261212120000_home_widgets_more.sql =====
-- DO'reS 配布前②追補：ホームのウィジェットに「他の機能」も選べるように（機能リンクの部品を追加）。
--  既定は OFF（今の見た目は変えない）。運営が立場ごとに ON にして並べられる。冪等。
--  使える機能＋立場で従来どおり絞られる（ONでも使えない/見られない人には出ない）。

create or replace function home_default_layout()
returns jsonb language sql immutable set search_path = public, pg_temp as $$
  select jsonb_build_array(
    -- これまでの7部品（既定ON・今の出し分けのまま）
    jsonb_build_object('widget_key','notices',      'size','large','sort_order',1,'enabled',true),
    jsonb_build_object('widget_key','calendar',     'size','small','sort_order',2,'enabled',true),
    jsonb_build_object('widget_key','myStore',      'size','small','sort_order',3,'enabled',true),
    jsonb_build_object('widget_key','shift',        'size','small','sort_order',4,'enabled',true),
    jsonb_build_object('widget_key','task',         'size','small','sort_order',5,'enabled',true),
    jsonb_build_object('widget_key','dailyReport',  'size','large','sort_order',6,'enabled',true),
    jsonb_build_object('widget_key','myPeoplePower','size','large','sort_order',7,'enabled',true),
    -- 追加：ほかの機能へのリンク部品（既定OFF・運営が選んでON）
    jsonb_build_object('widget_key','apps',           'size','small','sort_order',8, 'enabled',false),
    jsonb_build_object('widget_key','store',          'size','small','sort_order',9, 'enabled',false),
    jsonb_build_object('widget_key','people',         'size','small','sort_order',10,'enabled',false),
    jsonb_build_object('widget_key','recruiting',     'size','small','sort_order',11,'enabled',false),
    jsonb_build_object('widget_key','peopleAnalytics','size','small','sort_order',12,'enabled',false)
  );
$$;


-- ===== 20261212130000_notifications.sql =====
-- DO'reS 配布前③「スマホの通知」(notifications)。Web Push（PWA）。
--  6種類：日報の書き忘れ/タスクの期限/期限切れのまとめ/お知らせ/予定/日報へのコメント。
--  時刻・ON/OFFは会社ごとに運営が設定（初期＝指示書の表）。本人は種類ごとに切れる。送った記録で二重送信を防ぐ。
--  鍵(VAPID)はVercel環境変数（サーバーだけ）。冪等・前方追加。

-- 機能として登録（会社ごとに出し分け）
insert into features (key, name, description, stage, layer, current_version, sort_order, category) values
  ('notifications','スマホの通知','ホーム画面に追加したスマホにWeb Pushで届ける','planning','FUTURE','v1.0',240,'daily')
on conflict (key) do update set name=excluded.name, description=excluded.description;

-- 端末の購読（1人が複数端末OK）。本人が「通知を受け取る」を押すと入る。
create table if not exists push_subscriptions (
  id         uuid primary key default gen_random_uuid(),
  tenant_id  uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  person_id  uuid not null references people(id)  on delete restrict,
  endpoint   text not null unique,
  p256dh     text not null,
  auth       text not null,
  user_agent text,
  created_at timestamptz not null default now(),
  last_ok_at timestamptz
);
create index if not exists idx_push_person on push_subscriptions(person_id);

-- 会社ごとの通知設定（種類・時刻(JST)・ON/OFF）。初期＝指示書の表。
create table if not exists notification_settings (
  tenant_id  uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  type       text not null,
  hour       int,                 -- JSTの時刻（決まった時刻に送る種類だけ。出来事で送る種類は null）
  enabled    boolean not null default true,
  updated_by uuid references people(id) on delete set null,
  updated_at timestamptz not null default now(),
  primary key (tenant_id, type)
);

-- 本人の種類ごとのON/OFF（切れる）
create table if not exists notification_prefs (
  person_id uuid not null references people(id) on delete restrict,
  type      text not null,
  enabled   boolean not null default true,
  updated_at timestamptz not null default now(),
  primary key (person_id, type)
);

-- 送った記録（二重送信を防ぐ）。ref＝日付やお知らせID等で1回だけ。
create table if not exists notification_log (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  person_id uuid not null references people(id) on delete restrict,
  type text not null,
  ref  text not null,
  title text, body text,
  sent_at timestamptz not null default now(),
  unique (person_id, type, ref)
);
create index if not exists idx_notiflog_tenant on notification_log(tenant_id, sent_at desc);

-- 種類の既定の時刻・ON（指示書の表）。行が無いときのフォールバック。
create or replace function notification_default(p_type text, p_which text)
returns int language sql immutable set search_path = public, pg_temp as $$
  select case p_type
    when 'daily_missing'   then case p_which when 'hour' then 23 else 1 end   -- 23時（締めの2時間前）
    when 'task_due'        then case p_which when 'hour' then 9  else 1 end
    when 'overdue_summary' then case p_which when 'hour' then 9  else 1 end
    when 'schedule'        then case p_which when 'hour' then 18 else 1 end   -- 前日18時
    when 'notice'          then case p_which when 'hour' then -1 else 1 end   -- 出たとき（時刻なし）
    when 'report_comment'  then case p_which when 'hour' then -1 else 1 end
    else case p_which when 'hour' then -1 else 1 end
  end;  -- which='on' は 1=ON
$$;
grant execute on function notification_default(text,text) to authenticated;

-- 初期値を yellow に登録（指示書の表）
insert into notification_settings (tenant_id, type, hour, enabled) values
  ('0000ffff-0000-0000-0000-000000000001','daily_missing',  23, true),
  ('0000ffff-0000-0000-0000-000000000001','task_due',        9, true),
  ('0000ffff-0000-0000-0000-000000000001','overdue_summary', 9, true),
  ('0000ffff-0000-0000-0000-000000000001','schedule',       18, true),
  ('0000ffff-0000-0000-0000-000000000001','notice',         -1, true),
  ('0000ffff-0000-0000-0000-000000000001','report_comment', -1, true)
on conflict (tenant_id, type) do nothing;

-- -------- 本人が使うRPC --------
-- 購読を保存（「通知を受け取る」を押したとき）。本人の分だけ。
create or replace function save_push_subscription(p_endpoint text, p_p256dh text, p_auth text, p_ua text default null)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare v_me uuid := current_person_id();
begin
  if v_me is null then raise exception 'ログインが必要です'; end if;
  insert into push_subscriptions (tenant_id, person_id, endpoint, p256dh, auth, user_agent)
    values (current_tenant_id(), v_me, p_endpoint, p_p256dh, p_auth, p_ua)
  on conflict (endpoint) do update set person_id = excluded.person_id, p256dh = excluded.p256dh, auth = excluded.auth, user_agent = excluded.user_agent;
end $$;
grant execute on function save_push_subscription(text,text,text,text) to authenticated;

create or replace function delete_push_subscription(p_endpoint text)
returns void language sql security definer set search_path = public, pg_temp as $$
  delete from push_subscriptions where endpoint = p_endpoint and person_id = current_person_id();
$$;
grant execute on function delete_push_subscription(text) to authenticated;

-- 本人の通知ON/OFF（6種類・無ければ既定ON）
create or replace function my_notification_prefs()
returns table(type text, enabled boolean) language sql stable security definer set search_path = public, pg_temp as $$
  select t.type, coalesce(p.enabled, true) as enabled
  from (values ('daily_missing'),('task_due'),('overdue_summary'),('schedule'),('notice'),('report_comment')) as t(type)
  left join notification_prefs p on p.person_id = current_person_id() and p.type = t.type;
$$;
grant execute on function my_notification_prefs() to authenticated;

create or replace function set_notification_pref(p_type text, p_enabled boolean)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if current_person_id() is null then raise exception 'ログインが必要です'; end if;
  insert into notification_prefs (person_id, type, enabled) values (current_person_id(), p_type, p_enabled)
  on conflict (person_id, type) do update set enabled = excluded.enabled, updated_at = now();
end $$;
grant execute on function set_notification_pref(text,boolean) to authenticated;

-- -------- 運営の設定RPC --------
create or replace function notification_settings_for(p_tenant uuid)
returns table(type text, hour int, enabled boolean) language sql stable security definer set search_path = public, pg_temp as $$
  select s.type, s.hour, s.enabled from notification_settings s
  where is_platform_operator() and s.tenant_id = p_tenant order by s.type;
$$;
grant execute on function notification_settings_for(uuid) to authenticated;

create or replace function set_notification_setting(p_tenant uuid, p_type text, p_hour int, p_enabled boolean)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not is_platform_operator() then raise exception '権限がありません（運営だけ）'; end if;
  insert into notification_settings (tenant_id, type, hour, enabled, updated_by)
    values (p_tenant, p_type, p_hour, p_enabled, current_person_id())
  on conflict (tenant_id, type) do update set hour = excluded.hour, enabled = excluded.enabled, updated_by = current_person_id(), updated_at = now();
end $$;
revoke execute on function set_notification_setting(uuid,text,int,boolean) from public, anon;
grant  execute on function set_notification_setting(uuid,text,int,boolean) to authenticated;

-- -------- RLS --------
alter table push_subscriptions   enable row level security;
alter table notification_settings enable row level security;
alter table notification_prefs   enable row level security;
alter table notification_log     enable row level security;
-- 購読・設定・ログは本人/本部/運営だけ読む。書き込みはRPC(definer)経由。
drop policy if exists push_sub_sel on push_subscriptions;
create policy push_sub_sel on push_subscriptions for select to authenticated using (person_id = current_person_id() or is_platform_operator());
drop policy if exists notif_set_sel on notification_settings;
create policy notif_set_sel on notification_settings for select to authenticated using (tenant_id = current_acting_tenant_id() and (is_mas() or is_platform_operator()));
drop policy if exists notif_pref_sel on notification_prefs;
create policy notif_pref_sel on notification_prefs for select to authenticated using (person_id = current_person_id());
drop policy if exists notif_log_sel on notification_log;
create policy notif_log_sel on notification_log for select to authenticated using (person_id = current_person_id() or is_platform_operator());


-- ===== 20261212140000_notifications_due.sql =====
-- DO'reS 配布前③B：通知の「いま送る分」を出す関数（cronが呼ぶ）。
--  6種類。決まった時刻の種類は設定の時刻＝今の時刻のときだけ。出来事の種類は直近36hで未送信のもの。
--  夜中0〜7時は送らない（イベントは翌朝に回る＝36h窓＋未送信で拾う）。本人がOFFにした種類は出さない。二重送信は notification_log で防ぐ。
--  service_role（cron）だけが呼べる。冪等。

create or replace function notifications_due(p_now timestamptz default now())
returns table(tenant_id uuid, person_id uuid, type text, ref text, title text, body text, url text)
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  v_jts timestamp := (p_now at time zone 'Asia/Tokyo');
  v_d date := v_jts::date;
  v_h int := extract(hour from v_jts)::int;
  v_tom date := v_d + 1;
  v_yes date := v_d - 1;
begin
  if v_h < 7 then return; end if;  -- 夜中は送らない

  return query
  with cand(tenant_id, person_id, type, ref, title, body, url) as (
    -- 1) 日報の書き忘れ（決まった時刻）：社員で今日の日報が無い・休みでない
    select p.tenant_id, p.id, 'daily_missing'::text, v_d::text,
      '日報の書き忘れ'::text, '今日の日報がまだです（締切 25時）'::text, '/'::text
    from people p
    join notification_settings s on s.tenant_id = p.tenant_id and s.type='daily_missing' and s.enabled and s.hour = v_h
    where p.employment_status='active'
      and exists (select 1 from role_grants g where g.person_id=p.id and g.end_on is null and g.start_on<=v_d and g.role in ('MEM','LEA','AREA','MGR','MAS'))
      and not exists (select 1 from daily_reports r where r.person_id=p.id and r.report_date=v_d)
      and not exists (select 1 from daily_report_days_off o where o.person_id=p.id and o.off_date=v_d)

    union all
    -- 2) タスクの期限（決まった時刻）：個人タスクで今日期限 or 昨日期限で未完了 → 担当者
    select t.tenant_id, t.assignee_person_id, 'task_due', t.id::text,
      'タスクの期限', t.title || '（' || case when t.due_on=v_d then '今日が期限' else '期限切れ' end || '）', '/tasks'
    from tasks t
    join notification_settings s on s.tenant_id = t.tenant_id and s.type='task_due' and s.enabled and s.hour = v_h
    where t.kind='personal' and t.assignee_person_id is not null and t.status<>'done'
      and (t.due_on = v_d or t.due_on = v_yes)

    union all
    -- 3) 期限切れのまとめ（決まった時刻）：店長・SV・本部に 範囲の期限切れ件数
    select m.tenant_id, m.person_id, 'overdue_summary', v_d::text,
      '期限切れのまとめ', '期限切れのタスクが ' || m.cnt || '件あります', '/tasks/overdue'
    from (
      select g.tenant_id, g.person_id, count(distinct t.id) as cnt
      from role_grants g
      join tasks t on t.tenant_id=g.tenant_id and t.status<>'done' and t.due_on < v_d and t.store_id is not null
      join stores st on st.id = t.store_id
      where g.end_on is null and g.start_on<=v_d
        and ( g.role='MAS'
           or (g.role='LEA' and g.scope='store' and g.scope_id=t.store_id)
           or (g.role in ('AREA','MGR') and g.scope='area' and g.scope_id=st.area_id)
           or (g.role in ('AREA','MGR') and g.scope='store' and g.scope_id=t.store_id) )
      group by g.tenant_id, g.person_id
    ) m
    join notification_settings s on s.tenant_id = m.tenant_id and s.type='overdue_summary' and s.enabled and s.hour = v_h
    where m.cnt > 0

    union all
    -- 4) お知らせ（出来事）：公開済み（直近36h）→ 対象者
    select n.tenant_id, r.pid, 'notice', n.id::text, 'お知らせ', n.title, '/notices'
    from notices n
    join notification_settings s on s.tenant_id = n.tenant_id and s.type='notice' and s.enabled
    cross join lateral (
      select distinct pid from (
        select p.id as pid from notice_targets nt join people p on p.tenant_id=n.tenant_id and p.employment_status='active'
          where nt.notice_id=n.id and nt.active and nt.target_type='all'
        union select nt.target_id from notice_targets nt where nt.notice_id=n.id and nt.active and nt.target_type='person'
        union select a.person_id from notice_targets nt join assignments a on a.store_id=nt.target_id and a.end_on is null
          where nt.notice_id=n.id and nt.active and nt.target_type='store'
        union select a.person_id from notice_targets nt join stores st on st.area_id=nt.target_id
            join assignments a on a.store_id=st.id and a.end_on is null
          where nt.notice_id=n.id and nt.active and nt.target_type='area'
        union select rh.person_id from notice_targets nt join rank_history rh on rh.rank_id=nt.target_id
          where nt.notice_id=n.id and nt.active and nt.target_type='rank'
            and rh.achieved_on=(select max(achieved_on) from rank_history r2 where r2.person_id=rh.person_id)
      ) u(pid)
    ) r
    where n.status='published' and n.published_at is not null and n.published_at >= p_now - interval '36 hours'

    union all
    -- 5) 予定（決まった時刻・前日）：明日の単発イベント → 対象者（v1は all/person/store/area）
    select e.tenant_id, r.pid, 'schedule', e.id::text || ':' || v_tom::text, '予定', e.title || '（明日）', '/calendar'
    from calendar_events e
    join notification_settings s on s.tenant_id = e.tenant_id and s.type='schedule' and s.enabled and s.hour = v_h
    cross join lateral (
      select distinct pid from (
        select p.id from calendar_targets ct join people p on p.tenant_id=e.tenant_id and p.employment_status='active'
          where ct.event_id=e.id and ct.kind='all'
        union select ct.ref_id from calendar_targets ct where ct.event_id=e.id and ct.kind='person'
        union select a.person_id from calendar_targets ct join assignments a on a.store_id=ct.ref_id and a.end_on is null
          where ct.event_id=e.id and ct.kind='store'
        union select a.person_id from calendar_targets ct join stores st on st.area_id=ct.ref_id
            join assignments a on a.store_id=st.id and a.end_on is null
          where ct.event_id=e.id and ct.kind='area'
      ) u(pid)
    ) r(pid)
    where e.recur_freq='none' and e.status<>'cancelled'
      and (e.starts_at at time zone 'Asia/Tokyo')::date = v_tom

    union all
    -- 6) 日報へのコメント（出来事）：直近36h → 日報の書き手（本人以外から）
    select c.tenant_id, dr.person_id, 'report_comment', c.id::text, '日報へのコメント', '日報にコメントがつきました', '/report'
    from daily_report_comments c
    join daily_reports dr on dr.id = c.report_id
    join notification_settings s on s.tenant_id = c.tenant_id and s.type='report_comment' and s.enabled
    where c.author_person_id <> dr.person_id and c.created_at >= p_now - interval '36 hours'
  )
  select c.tenant_id, c.person_id, c.type, c.ref, c.title, c.body, c.url
  from cand c
  where c.person_id is not null
    and not exists (select 1 from notification_log l where l.person_id=c.person_id and l.type=c.type and l.ref=c.ref)
    and coalesce((select pr.enabled from notification_prefs pr where pr.person_id=c.person_id and pr.type=c.type), true);
end $$;
revoke execute on function notifications_due(timestamptz) from public, anon, authenticated;
grant  execute on function notifications_due(timestamptz) to service_role;

-- cron が送信後に記録（二重送信防止）。service_role だけ。
create or replace function mark_notification_sent(p_tenant uuid, p_person uuid, p_type text, p_ref text, p_title text, p_body text)
returns void language sql security definer set search_path = public, pg_temp as $$
  insert into notification_log (tenant_id, person_id, type, ref, title, body)
  values (p_tenant, p_person, p_type, p_ref, p_title, p_body)
  on conflict (person_id, type, ref) do nothing;
$$;
revoke execute on function mark_notification_sent(uuid,uuid,text,text,text,text) from public, anon, authenticated;
grant  execute on function mark_notification_sent(uuid,uuid,text,text,text,text) to service_role;


-- ===== 20261212150000_nickname.sql =====
-- DO'reS: 個人ページの表示名「あだ名(nickname)」。
--   個人ページ(わたし)の名前に使う。無ければ今まで通り display_name。
alter table public.people add column if not exists nickname text;
comment on column public.people.nickname is 'あだ名。個人ページ(わたし)の表示名に使う（無ければ display_name）。';


-- ===== 20261212160000_notification_hq_toggle.sql =====
-- DO'reS 通知：本部が「会社で要らない通知」をオン/オフできる（本部機能）。
--   既定は6種類とも「オン」。本部は必要ないものだけオフにできる。
--   時刻などの細かい設定は従来どおり運営だけ（本部はオン/オフのみ）。

-- 本部(または運営)が、自分の会社の通知種類をオン/オフする。
--   既存の行の時刻は変えない（運営が決めた時刻を保つ）。無ければ既定の時刻で作る。
create or replace function set_notification_enabled(p_type text, p_enabled boolean)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare v_tenant uuid := current_acting_tenant_id();
begin
  if not (is_mas() or is_platform_operator()) then
    raise exception '権限がありません（本部だけ）';
  end if;
  if p_type not in ('daily_missing','task_due','overdue_summary','schedule','notice','report_comment') then
    raise exception '不明な通知の種類です';
  end if;
  insert into notification_settings (tenant_id, type, hour, enabled, updated_by)
    values (v_tenant, p_type, notification_default(p_type, 'hour'), p_enabled, current_person_id())
  on conflict (tenant_id, type) do update
    set enabled = excluded.enabled, updated_by = current_person_id(), updated_at = now();
end $$;
revoke execute on function set_notification_enabled(text, boolean) from public, anon;
grant  execute on function set_notification_enabled(text, boolean) to authenticated;

-- 本部用：自分の会社の通知オン/オフ一覧（6種類・行が無ければ既定ON）。
create or replace function my_company_notification_settings()
returns table(type text, enabled boolean)
language sql security definer set search_path = public, pg_temp as $$
  select t.type, coalesce(s.enabled, true) as enabled
  from (values ('daily_missing'),('task_due'),('overdue_summary'),('schedule'),('notice'),('report_comment')) as t(type)
  left join notification_settings s
    on s.tenant_id = current_acting_tenant_id() and s.type = t.type
  where is_mas() or is_platform_operator();
$$;
grant execute on function my_company_notification_settings() to authenticated;


-- ===== 20261212170000_notifications_v2.sql =====
-- DO'reS 通知の方針変更（代表決定 2026-12-12）
--   ・本人の種類ごとON/OFF（notification_prefs）は使わない（全部オン扱い）。
--   ・区分アルバイト（PART）には通知を送らない。
--   ・会社ごとのON/OFF（本部）は従来どおり有効。

-- 区分アルバイト(PART)か（本人指定）
create or replace function is_part_person(p_person uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select exists (
    select 1 from role_grants g
    where g.person_id = p_person and g.end_on is null and g.start_on <= current_date and g.role = 'PART'
  );
$$;
grant execute on function is_part_person(uuid) to authenticated, service_role;

-- 自分が区分アルバイトか（画面の出し分け用）
create or replace function am_i_part()
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select is_part_person(current_person_id());
$$;
grant execute on function am_i_part() to authenticated;

-- 「いま送る分」v2：本人OFFは見ない／区分アルバイト(PART)は全種類から外す
create or replace function notifications_due(p_now timestamptz default now())
returns table(tenant_id uuid, person_id uuid, type text, ref text, title text, body text, url text)
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  v_jts timestamp := (p_now at time zone 'Asia/Tokyo');
  v_d date := v_jts::date;
  v_h int := extract(hour from v_jts)::int;
  v_tom date := v_d + 1;
  v_yes date := v_d - 1;
begin
  if v_h < 7 then return; end if;  -- 夜中は送らない

  return query
  with cand(tenant_id, person_id, type, ref, title, body, url) as (
    -- 1) 日報の書き忘れ（決まった時刻）：社員で今日の日報が無い・休みでない
    select p.tenant_id, p.id, 'daily_missing'::text, v_d::text,
      '日報の書き忘れ'::text, '今日の日報がまだです（締切 25時）'::text, '/'::text
    from people p
    join notification_settings s on s.tenant_id = p.tenant_id and s.type='daily_missing' and s.enabled and s.hour = v_h
    where p.employment_status='active'
      and exists (select 1 from role_grants g where g.person_id=p.id and g.end_on is null and g.start_on<=v_d and g.role in ('MEM','LEA','AREA','MGR','MAS'))
      and not exists (select 1 from daily_reports r where r.person_id=p.id and r.report_date=v_d)
      and not exists (select 1 from daily_report_days_off o where o.person_id=p.id and o.off_date=v_d)

    union all
    -- 2) タスクの期限（決まった時刻）：個人タスクで今日期限 or 昨日期限で未完了 → 担当者
    select t.tenant_id, t.assignee_person_id, 'task_due', t.id::text,
      'タスクの期限', t.title || '（' || case when t.due_on=v_d then '今日が期限' else '期限切れ' end || '）', '/tasks'
    from tasks t
    join notification_settings s on s.tenant_id = t.tenant_id and s.type='task_due' and s.enabled and s.hour = v_h
    where t.kind='personal' and t.assignee_person_id is not null and t.status<>'done'
      and (t.due_on = v_d or t.due_on = v_yes)

    union all
    -- 3) 期限切れのまとめ（決まった時刻）：店長・SV・本部に 範囲の期限切れ件数
    select m.tenant_id, m.person_id, 'overdue_summary', v_d::text,
      '期限切れのまとめ', '期限切れのタスクが ' || m.cnt || '件あります', '/tasks/overdue'
    from (
      select g.tenant_id, g.person_id, count(distinct t.id) as cnt
      from role_grants g
      join tasks t on t.tenant_id=g.tenant_id and t.status<>'done' and t.due_on < v_d and t.store_id is not null
      join stores st on st.id = t.store_id
      where g.end_on is null and g.start_on<=v_d
        and ( g.role='MAS'
           or (g.role='LEA' and g.scope='store' and g.scope_id=t.store_id)
           or (g.role in ('AREA','MGR') and g.scope='area' and g.scope_id=st.area_id)
           or (g.role in ('AREA','MGR') and g.scope='store' and g.scope_id=t.store_id) )
      group by g.tenant_id, g.person_id
    ) m
    join notification_settings s on s.tenant_id = m.tenant_id and s.type='overdue_summary' and s.enabled and s.hour = v_h
    where m.cnt > 0

    union all
    -- 4) お知らせ（出来事）：公開済み（直近36h）→ 対象者
    select n.tenant_id, r.pid, 'notice', n.id::text, 'お知らせ', n.title, '/notices'
    from notices n
    join notification_settings s on s.tenant_id = n.tenant_id and s.type='notice' and s.enabled
    cross join lateral (
      select distinct pid from (
        select p.id as pid from notice_targets nt join people p on p.tenant_id=n.tenant_id and p.employment_status='active'
          where nt.notice_id=n.id and nt.active and nt.target_type='all'
        union select nt.target_id from notice_targets nt where nt.notice_id=n.id and nt.active and nt.target_type='person'
        union select a.person_id from notice_targets nt join assignments a on a.store_id=nt.target_id and a.end_on is null
          where nt.notice_id=n.id and nt.active and nt.target_type='store'
        union select a.person_id from notice_targets nt join stores st on st.area_id=nt.target_id
            join assignments a on a.store_id=st.id and a.end_on is null
          where nt.notice_id=n.id and nt.active and nt.target_type='area'
        union select rh.person_id from notice_targets nt join rank_history rh on rh.rank_id=nt.target_id
          where nt.notice_id=n.id and nt.active and nt.target_type='rank'
            and rh.achieved_on=(select max(achieved_on) from rank_history r2 where r2.person_id=rh.person_id)
      ) u(pid)
    ) r
    where n.status='published' and n.published_at is not null and n.published_at >= p_now - interval '36 hours'

    union all
    -- 5) 予定（決まった時刻・前日）：明日の単発イベント → 対象者（v1は all/person/store/area）
    select e.tenant_id, r.pid, 'schedule', e.id::text || ':' || v_tom::text, '予定', e.title || '（明日）', '/calendar'
    from calendar_events e
    join notification_settings s on s.tenant_id = e.tenant_id and s.type='schedule' and s.enabled and s.hour = v_h
    cross join lateral (
      select distinct pid from (
        select p.id from calendar_targets ct join people p on p.tenant_id=e.tenant_id and p.employment_status='active'
          where ct.event_id=e.id and ct.kind='all'
        union select ct.ref_id from calendar_targets ct where ct.event_id=e.id and ct.kind='person'
        union select a.person_id from calendar_targets ct join assignments a on a.store_id=ct.ref_id and a.end_on is null
          where ct.event_id=e.id and ct.kind='store'
        union select a.person_id from calendar_targets ct join stores st on st.area_id=ct.ref_id
            join assignments a on a.store_id=st.id and a.end_on is null
          where ct.event_id=e.id and ct.kind='area'
      ) u(pid)
    ) r(pid)
    where e.recur_freq='none' and e.status<>'cancelled'
      and (e.starts_at at time zone 'Asia/Tokyo')::date = v_tom

    union all
    -- 6) 日報へのコメント（出来事）：直近36h → 日報の書き手（本人以外から）
    select c.tenant_id, dr.person_id, 'report_comment', c.id::text, '日報へのコメント', '日報にコメントがつきました', '/report'
    from daily_report_comments c
    join daily_reports dr on dr.id = c.report_id
    join notification_settings s on s.tenant_id = c.tenant_id and s.type='report_comment' and s.enabled
    where c.author_person_id <> dr.person_id and c.created_at >= p_now - interval '36 hours'
  )
  select c.tenant_id, c.person_id, c.type, c.ref, c.title, c.body, c.url
  from cand c
  where c.person_id is not null
    -- 二重送信を防ぐ
    and not exists (select 1 from notification_log l where l.person_id=c.person_id and l.type=c.type and l.ref=c.ref)
    -- 区分アルバイト(PART)には送らない（本人OFF=notification_prefs は見ない＝全部オン扱い）
    and not exists (select 1 from role_grants g where g.person_id=c.person_id and g.end_on is null and g.start_on<=v_d and g.role='PART');
end $$;
revoke execute on function notifications_due(timestamptz) from public, anon, authenticated;
grant  execute on function notifications_due(timestamptz) to service_role;


-- ===== 20261212180000_notification_test_send.sql =====
-- DO'reS 通知：本部の「テスト通知を送る」。相手を選べる（全員／店ごと／人を選ぶ）。
--   区分アルバイト(PART)は対象にしない。本部だけ。
--   送信先の一覧（名前・購読済みか）を返す。実際の送信はサーバー側(web-push)で行う。

create or replace function notification_test_recipients(
  p_kind       text,
  p_store      uuid default null,
  p_person_ids uuid[] default null
)
returns table(person_id uuid, display_name text, subscribed boolean)
language sql stable security definer set search_path = public, pg_temp as $$
  select pe.id,
         coalesce(nullif(btrim(pe.nickname), ''), pe.display_name) as display_name,
         exists (select 1 from push_subscriptions s where s.person_id = pe.id) as subscribed
  from people pe
  where is_mas()                                   -- 本部だけ（それ以外は0件）
    and pe.tenant_id = current_acting_tenant_id()
    and pe.employment_status = 'active'
    and not is_part_person(pe.id)                   -- アルバイトは対象にしない
    and (
          p_kind = 'all'
       or (p_kind = 'store'  and exists (select 1 from assignments a
             where a.person_id = pe.id and a.end_on is null and a.store_id = p_store))
       or (p_kind = 'people' and pe.id = any (coalesce(p_person_ids, '{}'::uuid[])))
    )
  order by pe.employee_code;
$$;
grant execute on function notification_test_recipients(text, uuid, uuid[]) to authenticated;


-- ===== 20261212190000_resign_part.sql =====
-- DO'reS 店舗ページから アルバイトを退職にする（店長以上）。代表決定 2026-12-12。
--   ・対象は区分アルバイト(PART)だけ。社員の退職は本部が人材ページで（別）。
--   ・押せる人：店長(自店)・SV/マネージャー(担当の店/エリア)・本部(全店)・見られる段階=店長の人。
--   ・退職日は今日/過去=その場で確定、未来=退職予定（当日の翌日にcronで自動反映）。
--   ・保存で所属/役職/区分/トップドリーマーを退職日で終了（履歴は残す）。個人情報は消さない。
--   ・本部だけ「退職を取り消す」。記録を残す。

-- 1) 理由(5つ) → 退職分類(文化分析用)の対応
create or replace function resign_type_of(p_reason text)
returns text language sql immutable set search_path = public, pg_temp as $$
  select case p_reason
    when 'gakugyo' then 'graduation'    -- 学業・就職 → 卒業
    when 'tenkyo'  then 'unavoidable'   -- 転居     → やむなし
    when 'renraku' then 'involuntary'   -- 連絡取れない → 非自発
    when 'jiko'    then 'values_gap'    -- 自己都合  → 価値観相違
    else 'unavoidable'                  -- その他    → やむなし
  end;
$$;

-- 2) この店のスタッフを「退職」にしてよい立場か（店長以上。MEM/PART本人やFCは含めない）
create or replace function can_manage_store_staff(p_store_id uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select
    is_mas()
    or exists ( -- 店長：その店
      select 1 from role_grants g
      where g.person_id = current_person_id() and g.role = 'LEA' and g.scope = 'store'
        and g.scope_id = p_store_id and g.start_on <= current_date and g.end_on is null )
    or exists ( -- SV/マネージャー：その店のエリア
      select 1 from role_grants g join stores s on s.id = p_store_id
      where g.person_id = current_person_id() and g.role in ('AREA','MGR') and g.scope = 'area'
        and g.scope_id = s.area_id and g.start_on <= current_date and g.end_on is null )
    or exists ( -- SV/マネージャー：店指定
      select 1 from role_grants g
      where g.person_id = current_person_id() and g.role in ('AREA','MGR') and g.scope = 'store'
        and g.scope_id = p_store_id and g.start_on <= current_date and g.end_on is null )
    or exists ( -- 見られる段階（期限内）が店長以上
      select 1 from access_overrides o join stores s on s.id = p_store_id
      where o.person_id = current_person_id() and o.starts_on <= current_date
        and (o.expires_on is null or o.expires_on >= current_date)
        and ( o.level = 'MAS'
           or (o.level = 'AREA' and o.scope = 'area'  and o.scope_id = s.area_id)
           or (o.level = 'LEA'  and o.scope = 'store' and o.scope_id = p_store_id) ) );
$$;
grant execute on function can_manage_store_staff(uuid) to authenticated;

-- 3) 退職の記録＆予約（取り消し用に終了行も保存）
create table if not exists resignations (
  id             uuid primary key default gen_random_uuid(),
  tenant_id      uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  person_id      uuid not null references people(id) on delete restrict,
  left_on        date not null,
  reason         text not null check (reason in ('jiko','gakugyo','tenkyo','renraku','sonota')),
  resignation_type text check (resignation_type in ('graduation','unavoidable','values_gap','involuntary')),
  note           text,
  store_ctx      uuid references stores(id) on delete set null,   -- どの店から操作したか
  created_by     uuid references people(id) on delete set null,
  created_at     timestamptz not null default now(),
  applied_at     timestamptz,                                     -- 反映済み（null＝退職予定で未反映）
  ended          jsonb,                                           -- 反映時に終了させた行（取り消し用）
  cancelled_at   timestamptz,
  cancelled_by   uuid references people(id) on delete set null
);
-- 1人につき有効な退職は1件（取り消したものは除く）
create unique index if not exists resignations_one_active on resignations(person_id) where cancelled_at is null;
create index if not exists idx_resignations_pending on resignations(left_on) where applied_at is null and cancelled_at is null;

alter table resignations enable row level security;
drop policy if exists resign_sel on resignations;
create policy resign_sel on resignations for select to authenticated
  using (tenant_id = current_acting_tenant_id() and (is_mas() or (store_ctx is not null and can_manage_store_staff(store_ctx))));
-- 書き込みはRPC(definer)経由のみ

-- 4) 反映（内部）：所属・役職・区分・トップドリーマーを退職日で終了し、在籍を退職にする
create or replace function _apply_resignation(p_id uuid)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare
  r resignations%rowtype;
  v_asg uuid[]; v_roles uuid[]; v_emp uuid[]; v_td boolean;
begin
  select * into r from resignations where id = p_id and applied_at is null and cancelled_at is null;
  if not found then return; end if;

  select coalesce(array_agg(id),'{}') into v_asg   from assignments        where person_id = r.person_id and end_on is null;
  select coalesce(array_agg(id),'{}') into v_roles from role_grants        where person_id = r.person_id and end_on is null;
  select coalesce(array_agg(id),'{}') into v_emp   from employment_history where person_id = r.person_id and end_on is null;
  select is_top_dreamer into v_td from people where id = r.person_id;

  update assignments        set end_on = r.left_on, updated_at = now() where id = any(v_asg);
  update role_grants        set end_on = r.left_on, updated_at = now() where id = any(v_roles);
  update employment_history set end_on = r.left_on, updated_at = now() where id = any(v_emp);
  update people set employment_status = 'resigned', left_on = r.left_on,
                    resignation_type = r.resignation_type, is_top_dreamer = false, updated_at = now()
    where id = r.person_id;

  update resignations set applied_at = now(),
    ended = jsonb_build_object('assignments', to_jsonb(v_asg), 'role_grants', to_jsonb(v_roles),
                               'employment_history', to_jsonb(v_emp), 'was_top_dreamer', coalesce(v_td,false))
    where id = r.id;
end $$;
revoke execute on function _apply_resignation(uuid) from public, anon, authenticated;

-- 5) 店長以上が「退職にする」（予約＝未来日もOK）
create or replace function resign_part_person(p_person uuid, p_store uuid, p_left_on date, p_reason text, p_note text default null)
returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare v_id uuid; v_tenant uuid := current_acting_tenant_id();
begin
  if not can_manage_store_staff(p_store) then raise exception '権限がありません（店長以上）'; end if;
  if p_reason not in ('jiko','gakugyo','tenkyo','renraku','sonota') then raise exception '理由が不正です'; end if;
  if p_left_on is null then raise exception '退職日を入れてください'; end if;
  -- 対象はアルバイト(PART)・在籍中・その店に所属
  if not is_part_person(p_person) then raise exception 'アルバイトだけが対象です'; end if;
  if (select employment_status from people where id = p_person) <> 'active' then raise exception '在籍中の人だけです'; end if;
  if not exists (select 1 from assignments a where a.person_id = p_person and a.store_id = p_store and a.end_on is null) then
    raise exception 'その人はこの店に所属していません';
  end if;

  insert into resignations (tenant_id, person_id, left_on, reason, resignation_type, note, store_ctx, created_by)
    values (v_tenant, p_person, p_left_on, p_reason, resign_type_of(p_reason), nullif(btrim(coalesce(p_note,'')),''), p_store, current_person_id())
    returning id into v_id;

  insert into people_admin_log (tenant_id, person_id, field, old_value, new_value, reason, changed_by)
    values (v_tenant, p_person, '退職', '在籍', p_left_on::text || '付け', p_reason || coalesce('：'||nullif(btrim(coalesce(p_note,'')),''),''), current_person_id());

  -- 今日/過去ならその場で反映。未来なら予約（cronが当日の翌日に反映）。
  if p_left_on <= current_date then perform _apply_resignation(v_id); end if;
  return v_id;
end $$;
revoke execute on function resign_part_person(uuid,uuid,date,text,text) from public, anon;
grant  execute on function resign_part_person(uuid,uuid,date,text,text) to authenticated;

-- 6) 予約の自動反映（cron・毎日）。退職日を過ぎた（＝翌日以降）未反映を反映。
create or replace function apply_due_resignations()
returns int language plpgsql security definer set search_path = public, pg_temp as $$
declare rec record; n int := 0;
begin
  for rec in select id from resignations where applied_at is null and cancelled_at is null and left_on < current_date loop
    perform _apply_resignation(rec.id); n := n + 1;
  end loop;
  return n;
end $$;
revoke execute on function apply_due_resignations() from public, anon, authenticated;
grant  execute on function apply_due_resignations() to service_role;

-- 7) 本部だけ「退職を取り消す」。反映済みなら終了した行を元に戻す。
create or replace function cancel_resignation(p_person uuid)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare r resignations%rowtype; v_asg uuid[]; v_roles uuid[]; v_emp uuid[]; v_td boolean;
begin
  if not is_mas() then raise exception '取り消せるのは本部だけです'; end if;
  select * into r from resignations where person_id = p_person and cancelled_at is null
    order by created_at desc limit 1;
  if not found then raise exception '取り消す退職がありません'; end if;

  if r.applied_at is not null then
    -- 反映済み：終了させた行を元に戻す
    select array(select jsonb_array_elements_text(r.ended->'assignments'))::uuid[] into v_asg;
    select array(select jsonb_array_elements_text(r.ended->'role_grants'))::uuid[] into v_roles;
    select array(select jsonb_array_elements_text(r.ended->'employment_history'))::uuid[] into v_emp;
    v_td := coalesce((r.ended->>'was_top_dreamer')::boolean, false);
    update assignments        set end_on = null, updated_at = now() where id = any(v_asg);
    update role_grants        set end_on = null, updated_at = now() where id = any(v_roles);
    update employment_history set end_on = null, updated_at = now() where id = any(v_emp);
    update people set employment_status = 'active', left_on = null, resignation_type = null,
                      is_top_dreamer = v_td, updated_at = now()
      where id = p_person;
  end if;

  update resignations set cancelled_at = now(), cancelled_by = current_person_id() where id = r.id;

  insert into people_admin_log (tenant_id, person_id, field, old_value, new_value, reason, changed_by)
    values (r.tenant_id, p_person, '退職取消', r.left_on::text || '付け退職', '在籍にもどす', null, current_person_id());
end $$;
revoke execute on function cancel_resignation(uuid) from public, anon;
grant  execute on function cancel_resignation(uuid) to authenticated;

-- 8) 退職予定（未反映の有効な退職）を取る：画面の「退職予定」バッジ用
create or replace function pending_resignation(p_person uuid)
returns date language sql stable security definer set search_path = public, pg_temp as $$
  select left_on from resignations
   where person_id = p_person and applied_at is null and cancelled_at is null
   order by created_at desc limit 1;
$$;
grant execute on function pending_resignation(uuid) to authenticated;


-- ===== 20261212200000_notification_inbox.sql =====
-- DO'reS ホーム画面アイコンの未確認バッジ（LINE風）＋通知の受け箱。代表決定 2026-12-12。
--   ・受け箱＝notification_log に url(開く先)・read_at(確認時刻) を足す。
--   ・バッジに数えるのは「確認するもの」＝お知らせ・タスク期限・日報コメント（リマインド/集計は数えない）。
--   ・古い未確認は30日で自動確認。自分の受け箱だけ(RLS)。社員以上（アルバイトは通知が無いので数字も無し）。

alter table notification_log add column if not exists url text;
alter table notification_log add column if not exists read_at timestamptz;
create index if not exists idx_notiflog_unread on notification_log(person_id) where read_at is null;

-- 送信記録（cronが呼ぶ）。url も残す。
drop function if exists mark_notification_sent(uuid,uuid,text,text,text,text);
create or replace function mark_notification_sent(p_tenant uuid, p_person uuid, p_type text, p_ref text, p_title text, p_body text, p_url text default null)
returns void language sql security definer set search_path = public, pg_temp as $$
  insert into notification_log (tenant_id, person_id, type, ref, title, body, url)
  values (p_tenant, p_person, p_type, p_ref, p_title, p_body, p_url)
  on conflict (person_id, type, ref) do nothing;
$$;
revoke execute on function mark_notification_sent(uuid,uuid,text,text,text,text,text) from public, anon, authenticated;
grant  execute on function mark_notification_sent(uuid,uuid,text,text,text,text,text) to service_role;

-- バッジに数える種類（確認するものだけ）
create or replace function notif_badge_types()
returns text[] language sql immutable set search_path = public, pg_temp as $$
  select array['notice','task_due','report_comment']::text[];
$$;

-- 自分の未確認件数（確認する種類・30日以内・未確認）
create or replace function my_unread_count()
returns int language sql stable security definer set search_path = public, pg_temp as $$
  select count(*)::int from notification_log
   where person_id = current_person_id() and read_at is null
     and type = any(notif_badge_types()) and sent_at > now() - interval '30 days';
$$;
grant execute on function my_unread_count() to authenticated;

-- cron用：その人の未確認件数（送信プッシュに入れる）
create or replace function unread_count_for(p_person uuid)
returns int language sql stable security definer set search_path = public, pg_temp as $$
  select count(*)::int from notification_log
   where person_id = p_person and read_at is null
     and type = any(notif_badge_types()) and sent_at > now() - interval '30 days';
$$;
revoke execute on function unread_count_for(uuid) from public, anon, authenticated;
grant  execute on function unread_count_for(uuid) to service_role;

-- 受け箱の一覧（最近の通知・自分の分）
create or replace function my_inbox(p_limit int default 30)
returns table(type text, ref text, title text, body text, url text, sent_at timestamptz, read_at timestamptz)
language sql stable security definer set search_path = public, pg_temp as $$
  select type, ref, title, body, url, sent_at, read_at
    from notification_log
   where person_id = current_person_id()
   order by sent_at desc
   limit greatest(1, least(p_limit, 100));
$$;
grant execute on function my_inbox(int) to authenticated;

-- 1件を確認済みに（本人の分だけ）
create or replace function mark_notification_read(p_type text, p_ref text)
returns void language sql security definer set search_path = public, pg_temp as $$
  update notification_log set read_at = now()
   where person_id = current_person_id() and type = p_type and ref = p_ref and read_at is null;
$$;
grant execute on function mark_notification_read(text,text) to authenticated;

-- すべて確認済みに
create or replace function mark_all_notifications_read()
returns void language sql security definer set search_path = public, pg_temp as $$
  update notification_log set read_at = now()
   where person_id = current_person_id() and read_at is null;
$$;
grant execute on function mark_all_notifications_read() to authenticated;

-- 日報を開いたとき等：種類ごとにまとめて確認済みに（例 report_comment）
create or replace function mark_notifications_read_type(p_type text)
returns void language sql security definer set search_path = public, pg_temp as $$
  update notification_log set read_at = now()
   where person_id = current_person_id() and type = p_type and read_at is null;
$$;
grant execute on function mark_notifications_read_type(text) to authenticated;

-- 古い未確認は30日で自動確認（cronが呼ぶ）
create or replace function auto_read_old_notifications()
returns void language sql security definer set search_path = public, pg_temp as $$
  update notification_log set read_at = now()
   where read_at is null and sent_at < now() - interval '30 days';
$$;
revoke execute on function auto_read_old_notifications() from public, anon, authenticated;
grant  execute on function auto_read_old_notifications() to service_role;

-- 元の画面で確認したら、対応する通知も確認済みに（トリガ）
--  お知らせを読んだ（notice_acks 追加）→ そのお知らせ通知を確認済み
create or replace function trg_ack_read_notif() returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  update notification_log set read_at = now()
   where person_id = new.person_id and type = 'notice' and ref = new.notice_id::text and read_at is null;
  return new;
end $$;
drop trigger if exists ack_read_notif on notice_acks;
create trigger ack_read_notif after insert on notice_acks for each row execute function trg_ack_read_notif();

--  タスクを完了した → そのタスク期限の通知を確認済み
create or replace function trg_task_done_read_notif() returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if new.status = 'done' and coalesce(old.status,'') <> 'done' and new.assignee_person_id is not null then
    update notification_log set read_at = now()
     where person_id = new.assignee_person_id and type = 'task_due' and ref = new.id::text and read_at is null;
  end if;
  return new;
end $$;
drop trigger if exists task_done_read_notif on tasks;
create trigger task_done_read_notif after update on tasks for each row execute function trg_task_done_read_notif();


-- ===== 20261212210000_store_forecast.sql =====
-- DO'reS 店舗ページ 着地予想（今のペース）。代表決定 2026-12-12。
--   着地予想＝実績(昨日まで)＋残り日の予想売上。
--   1日の予想＝直近4週の同じ曜日の平均（祝日は日曜扱い）。足りなければ 前年同月同曜日→日割り予算。
--   定休日(日割り予算0)は0。客数も同じ。過去の月は確定の実績（予想なし）。

create or replace function store_sales_forecast(p_store uuid, p_month date)
returns table(
  month date, budget numeric, target numeric,
  actual_sales numeric, actual_guests numeric, budget_to_date numeric, through_date date,
  forecast_sales numeric, forecast_guests numeric, forecast_aov numeric,
  budget_forecast numeric, prev_year_sales numeric,
  remaining_days int, needed_daily numeric, method text
) language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  v_ms date := date_trunc('month', p_month)::date;
  v_me date := (date_trunc('month', p_month) + interval '1 month - 1 day')::date;
  v_today date := (now() at time zone 'Asia/Tokyo')::date;
  v_yesterday date := v_today - 1;
  v_through date;
  v_actual_s numeric := 0; v_actual_g numeric := 0;
  v_fore_s numeric; v_fore_g numeric;
  v_budget numeric; v_target numeric; v_prevy numeric;
  v_budget_remain numeric := 0; v_remdays int := 0; v_bud_td numeric := 0;
  d date; v_dow int; v_amt numeric; v_pred_s numeric; v_pred_g numeric; v_cnt int;
  v_n_prev int := 0; v_n_bud int := 0;
begin
  if not can_see_sales(p_store) then return; end if;

  if v_yesterday >= v_me then v_through := v_me;           -- 過ぎた月：全部が実績
  elsif v_yesterday < v_ms then v_through := v_ms - 1;     -- これからの月：実績なし
  else v_through := v_yesterday; end if;                   -- 今月：昨日まで

  select sales_budget into v_budget from store_budget where store_id = p_store and store_budget.month = v_ms;
  select target_sales into v_target from store_target where store_id = p_store and store_target.month = v_ms;
  select coalesce(sum(net_sales),0), coalesce(sum(guests),0) into v_actual_s, v_actual_g
    from store_daily_sales where store_id = p_store and business_date between v_ms and v_through;
  select coalesce(sum(net_sales),0) into v_prevy
    from store_daily_sales where store_id = p_store
      and business_date between (v_ms - interval '1 year')::date and (v_me - interval '1 year')::date;
  select coalesce(sum(amount),0) into v_bud_td
    from store_budget_daily where store_id = p_store and business_date between v_ms and v_through;

  v_fore_s := v_actual_s; v_fore_g := v_actual_g;

  if v_through < v_me then
    for d in select generate_series(v_through + 1, v_me, interval '1 day')::date loop
      select amount into v_amt from store_budget_daily where store_id = p_store and business_date = d;
      v_budget_remain := v_budget_remain + coalesce(v_amt, 0);
      if coalesce(v_amt, 0) = 0 then continue; end if;      -- 定休/非営業は0
      v_remdays := v_remdays + 1;
      v_dow := case when exists (select 1 from holidays h where h.holiday_date = d) then 0 else extract(dow from d)::int end;

      -- 直近4週の同（実効）曜日。祝日は日曜(0)としてまとめる
      select avg(net_sales), avg(guests), count(*) into v_pred_s, v_pred_g, v_cnt from (
        select net_sales, guests from store_daily_sales s
        where s.store_id = p_store and s.business_date <= v_through and s.net_sales is not null
          and (case when exists (select 1 from holidays h where h.holiday_date = s.business_date) then 0 else extract(dow from s.business_date)::int end) = v_dow
        order by s.business_date desc limit 4
      ) t;

      if coalesce(v_cnt,0) < 1 then
        -- 前年同月の同曜日
        select avg(net_sales), avg(guests), count(*) into v_pred_s, v_pred_g, v_cnt from store_daily_sales s
        where s.store_id = p_store
          and s.business_date between (v_ms - interval '1 year')::date and (v_me - interval '1 year')::date
          and s.net_sales is not null
          and (case when exists (select 1 from holidays h where h.holiday_date = s.business_date) then 0 else extract(dow from s.business_date)::int end) = v_dow;
        if coalesce(v_cnt,0) >= 1 then v_n_prev := v_n_prev + 1;
        else v_pred_s := v_amt; v_pred_g := null; v_n_bud := v_n_bud + 1; end if;
      end if;

      v_fore_s := v_fore_s + coalesce(v_pred_s, 0);
      v_fore_g := v_fore_g + coalesce(v_pred_g, 0);
    end loop;
  end if;

  return query select
    v_ms, v_budget, v_target,
    v_actual_s, v_actual_g, v_bud_td, v_through,
    round(v_fore_s), round(v_fore_g),
    case when v_fore_g > 0 then round(v_fore_s / v_fore_g) else null end,
    round(v_actual_s + v_budget_remain), nullif(v_prevy, 0),
    v_remdays,
    case when v_budget is not null and v_budget > v_actual_s and v_remdays > 0 then round((v_budget - v_actual_s) / v_remdays) else 0 end,
    case when v_n_bud > 0 then 'budget' when v_n_prev > 0 then 'prevyear' else 'recent' end;
end $$;
grant execute on function store_sales_forecast(uuid, date) to authenticated;


-- ===== 20261212220000_turnover.sql =====
-- DO'reS 毎月の退職率。代表決定 2026-12-12。
--   退職率＝その月の退職者 ÷ 月初の在籍（%）。社員/アルバイト別。早期=入社3か月以内。
--   理由の内訳（退職の5理由）・平均在籍期間。退職日が無い人は率から除外。名前は出さない。
--   見られる範囲は人材と同じ（can_see_store）。計算はDB側。

-- 店舗の feature 子部品（新機能は全社 hidden で用意される＝yellowもhidden）
insert into features (key, name, description, stage, layer, current_version, sort_order, category, parent_key, requires_key) values
  ('store_turnover','退職率','今月/先月の退職率・12か月の推移・理由の内訳（社員/アルバイト別・名前は出さない）','planning','FUTURE','v1.0',215,'store','store_page',null)
on conflict (key) do update set name=excluded.name, description=excluded.description, category=excluded.category,
  layer=excluded.layer, parent_key=excluded.parent_key, requires_key=excluded.requires_key, sort_order=excluded.sort_order;

-- 1店・1か月・1区分の 在籍/退職/早期/在籍日数合計
create or replace function turnover_at(p_store uuid, p_ms date, p_kind text)
returns table(denom int, leavers int, early int, tenure_sum numeric)
language sql stable security definer set search_path = public, pg_temp as $$
  with me as (select (date_trunc('month', p_ms) + interval '1 month - 1 day')::date d)
  select
    (select count(distinct p.id)::int from people p
       where p.joined_on is not null and p.joined_on <= p_ms and (p.left_on is null or p.left_on >= p_ms)
         and exists (select 1 from assignments a where a.person_id=p.id and a.store_id=p_store and a.start_on<=p_ms and (a.end_on is null or a.end_on>=p_ms))
         and exists (select 1 from employment_history e where e.person_id=p.id and e.kind=p_kind and e.start_on<=p_ms and (e.end_on is null or e.end_on>=p_ms))),
    (select count(distinct p.id)::int from people p, me
       where p.employment_status='resigned' and p.left_on between p_ms and me.d
         and exists (select 1 from assignments a where a.person_id=p.id and a.store_id=p_store and a.start_on<=p.left_on and (a.end_on is null or a.end_on>=p.left_on))
         and exists (select 1 from employment_history e where e.person_id=p.id and e.kind=p_kind and e.start_on<=p.left_on and (e.end_on is null or e.end_on>=p.left_on))),
    (select count(distinct p.id)::int from people p, me
       where p.employment_status='resigned' and p.left_on between p_ms and me.d and p.joined_on is not null and (p.left_on - p.joined_on) <= 90
         and exists (select 1 from assignments a where a.person_id=p.id and a.store_id=p_store and a.start_on<=p.left_on and (a.end_on is null or a.end_on>=p.left_on))
         and exists (select 1 from employment_history e where e.person_id=p.id and e.kind=p_kind and e.start_on<=p.left_on and (e.end_on is null or e.end_on>=p.left_on))),
    (select coalesce(sum(p.left_on - p.joined_on),0)::numeric from people p, me
       where p.employment_status='resigned' and p.left_on between p_ms and me.d and p.joined_on is not null
         and exists (select 1 from assignments a where a.person_id=p.id and a.store_id=p_store and a.start_on<=p.left_on and (a.end_on is null or a.end_on>=p.left_on))
         and exists (select 1 from employment_history e where e.person_id=p.id and e.kind=p_kind and e.start_on<=p.left_on and (e.end_on is null or e.end_on>=p.left_on)));
$$;
grant execute on function turnover_at(uuid, date, text) to authenticated;

-- 店の12か月推移（区分別）。見られる範囲は人材と同じ。
create or replace function store_turnover_series(p_store uuid, p_months int default 12)
returns table(month date, kind text, denom int, leavers int, early int, avg_tenure numeric, rate numeric)
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v_cur date := date_trunc('month', (now() at time zone 'Asia/Tokyo')::date)::date; i int; k text; v record; m date;
begin
  if not can_see_store(p_store) then return; end if;
  i := p_months - 1;
  while i >= 0 loop
    m := (v_cur - (i || ' months')::interval)::date;
    foreach k in array array['employee','part_time'] loop
      select * into v from turnover_at(p_store, m, k);
      month := m; kind := k; denom := v.denom; leavers := v.leavers; early := v.early;
      avg_tenure := case when v.leavers > 0 then round(v.tenure_sum / v.leavers) else null end;
      rate := case when v.denom > 0 then round((v.leavers::numeric / v.denom) * 100, 1) else null end;
      return next;
    end loop;
    i := i - 1;
  end loop;
end $$;
grant execute on function store_turnover_series(uuid, int) to authenticated;

-- 店の理由の内訳（期間）。resignations.reason（無ければ unknown）。
create or replace function store_turnover_reasons(p_store uuid, p_from date, p_to date)
returns table(reason text, cnt int)
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(r.reason, 'unknown') as reason, count(*)::int
  from people p
  left join lateral (
    select reason from resignations rr where rr.person_id = p.id and rr.cancelled_at is null order by created_at desc limit 1
  ) r on true
  where can_see_store(p_store) and p.employment_status='resigned' and p.left_on between p_from and p_to
    and exists (select 1 from assignments a where a.person_id=p.id and a.store_id=p_store and a.start_on<=p.left_on and (a.end_on is null or a.end_on>=p.left_on))
  group by coalesce(r.reason, 'unknown');
$$;
grant execute on function store_turnover_reasons(uuid, date, date) to authenticated;

-- 人材分析：全社/エリア/店の12か月推移（区分指定）。見られる店だけ合算。
create or replace function turnover_series_scope(p_scope text, p_scope_id uuid, p_kind text, p_months int default 12)
returns table(month date, denom int, leavers int, rate numeric)
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v_cur date := date_trunc('month', (now() at time zone 'Asia/Tokyo')::date)::date; i int; m date; v_d int; v_l int; s record; t record;
begin
  i := p_months - 1;
  while i >= 0 loop
    m := (v_cur - (i || ' months')::interval)::date; v_d := 0; v_l := 0;
    for s in select st.id from stores st where st.tenant_id = current_acting_tenant_id()
       and (p_scope='all' or (p_scope='area' and st.area_id=p_scope_id) or (p_scope='store' and st.id=p_scope_id))
       and can_see_store(st.id) loop
      select * into t from turnover_at(s.id, m, p_kind);
      v_d := v_d + coalesce(t.denom,0); v_l := v_l + coalesce(t.leavers,0);
    end loop;
    month := m; denom := v_d; leavers := v_l; rate := case when v_d>0 then round((v_l::numeric/v_d)*100,1) else null end;
    return next;
    i := i - 1;
  end loop;
end $$;
grant execute on function turnover_series_scope(text, uuid, text, int) to authenticated;

-- 人材分析：店の並び（高い順）。ある月・区分。
create or replace function turnover_ranking(p_scope text, p_scope_id uuid, p_kind text, p_month date)
returns table(store_id uuid, store_name text, denom int, leavers int, rate numeric)
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare s record; t record;
begin
  for s in select st.id, st.name from stores st where st.tenant_id = current_acting_tenant_id()
     and (p_scope='all' or (p_scope='area' and st.area_id=p_scope_id) or (p_scope='store' and st.id=p_scope_id))
     and can_see_store(st.id) loop
    select * into t from turnover_at(s.id, p_month, p_kind);
    store_id := s.id; store_name := s.name; denom := t.denom; leavers := t.leavers;
    rate := case when t.denom>0 then round((t.leavers::numeric/t.denom)*100,1) else null end;
    return next;
  end loop;
end $$;
grant execute on function turnover_ranking(text, uuid, text, date) to authenticated;


-- ===== 20261212230000_daily_report_template.sql =====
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


-- ===== 20261213090000_sales_overview.sql =====
-- DO'reS 売上管理（全店の数字を一覧）。代表決定 2026-12-13。
--   店舗ページと同じ着地予想関数を使う。人時売上・仕入れ原価率はPLを使わず、店×日の置き場から計算（無ければ準備中）。
--   見られる店だけ（can_see_sales）。合計にも見られない店は入れない。

-- 機能（新機能は全社hidden＝yellowもhidden）
insert into features (key, name, description, stage, layer, current_version, sort_order, category, parent_key, requires_key) values
  ('sales_overview','売上管理','全店の数字を一覧で見る（前日・累計・着地予想・客数・客単価ほか）','planning','FUTURE','v1.0',230,'store',null,null)
on conflict (key) do update set name=excluded.name, description=excluded.description, category=excluded.category,
  layer=excluded.layer, parent_key=excluded.parent_key, requires_key=excluded.requires_key, sort_order=excluded.sort_order;

-- 置き場①：店×日の総労働時間（今後シフト・タイムカードが入れる）
create table if not exists store_labor_daily (
  tenant_id     uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  store_id      uuid not null references stores(id)  on delete restrict,
  business_date date not null,
  labor_hours   numeric,
  updated_at    timestamptz not null default now(),
  primary key (store_id, business_date)
);
comment on table store_labor_daily is '店×日の総労働時間の置き場（人時売上用）。今後シフト・タイムカードが入れる';

-- 置き場②：店×日の仕入れ（今後インフォマート取込が入れる）
create table if not exists store_purchase_daily (
  tenant_id     uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  store_id      uuid not null references stores(id)  on delete restrict,
  business_date date not null,
  food          numeric,
  drink         numeric,
  updated_at    timestamptz not null default now(),
  primary key (store_id, business_date)
);
comment on table store_purchase_daily is '店×日の仕入れ(食材・ドリンク)の置き場（仕入れ原価率用）。今後インフォマート取込が入れる';

alter table store_labor_daily    enable row level security;
alter table store_purchase_daily enable row level security;
drop policy if exists sld_sel on store_labor_daily;
create policy sld_sel on store_labor_daily for select to authenticated using (can_see_sales(store_id));
drop policy if exists sld_wr on store_labor_daily;
create policy sld_wr on store_labor_daily for all to authenticated using (tenant_id=current_tenant_id() and is_mas()) with check (tenant_id=current_tenant_id() and is_mas());
drop policy if exists spd_sel on store_purchase_daily;
create policy spd_sel on store_purchase_daily for select to authenticated using (can_see_sales(store_id));
drop policy if exists spd_wr on store_purchase_daily;
create policy spd_wr on store_purchase_daily for all to authenticated using (tenant_id=current_tenant_id() and is_mas()) with check (tenant_id=current_tenant_id() and is_mas());

-- 色分けの基準（本部が変えられる）
create table if not exists sales_overview_config (
  tenant_id   uuid primary key references tenants(id) on delete restrict default current_tenant_id(),
  budget_good numeric not null default 1.0,   -- これ以上=緑
  budget_bad  numeric not null default 0.95,  -- これ未満=赤
  updated_by  uuid references people(id) on delete set null,
  updated_at  timestamptz not null default now()
);
-- 読み書きは関数(SECURITY DEFINER)経由のみ。直接アクセスは防ぐ（RLS有効・ポリシーなし）。
alter table sales_overview_config enable row level security;
create or replace function sales_overview_config_for()
returns table(budget_good numeric, budget_bad numeric)
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(c.budget_good,1.0), coalesce(c.budget_bad,0.95)
  from (select 1) one
  left join sales_overview_config c on c.tenant_id = current_acting_tenant_id();
$$;
grant execute on function sales_overview_config_for() to authenticated;
create or replace function set_sales_overview_config(p_good numeric, p_bad numeric)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not is_mas() then raise exception '変えられるのは本部だけです'; end if;
  insert into sales_overview_config (tenant_id, budget_good, budget_bad, updated_by)
    values (current_acting_tenant_id(), p_good, p_bad, current_person_id())
  on conflict (tenant_id) do update set budget_good=excluded.budget_good, budget_bad=excluded.budget_bad,
    updated_by=current_person_id(), updated_at=now();
end $$;
revoke execute on function set_sales_overview_config(numeric,numeric) from public, anon;
grant  execute on function set_sales_overview_config(numeric,numeric) to authenticated;

-- 全店まとめて（見られる店だけ）。1回で計算。
create or replace function sales_overview(p_date date)
returns table(
  store_id uuid, store_name text, area_id uuid, area_name text,
  day_sales numeric, day_budget numeric, day_budget_rate numeric, day_prevyear numeric, day_prevyear_rate numeric,
  mtd_sales numeric, mtd_budget numeric, mtd_budget_rate numeric,
  forecast_sales numeric, forecast_budget_rate numeric, forecast_target_rate numeric, month_budget numeric, month_target numeric,
  day_guests int, mtd_guests int, day_aov numeric, mtd_aov numeric,
  day_labor numeric, mtd_labor numeric, day_sph numeric, mtd_sph numeric,
  day_food numeric, day_drink numeric, mtd_purchase numeric, day_cost_rate numeric, mtd_cost_rate numeric,
  budget_cost_rate numeric
) language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  v_ms date := date_trunc('month', p_date)::date;
  v_py date := p_date - 364;  -- 前年の同じ曜日
  s record; f record;
  v_dsales numeric; v_dguests int; v_dbud numeric; v_py_sales numeric;
  v_msales numeric; v_mguests int; v_mbud numeric;
  v_dlab numeric; v_mlab numeric; v_dfood numeric; v_ddrink numeric; v_mpur numeric; v_bcr numeric;
begin
  for s in select st.id, st.name, st.area_id, a.name as area_name
             from stores st left join areas a on a.id = st.area_id
            where st.tenant_id = current_acting_tenant_id() and st.status <> 'closed' and can_see_sales(st.id)
            order by st.area_id, st.store_code loop
    select sd.net_sales, sd.guests into v_dsales, v_dguests from store_daily_sales sd where sd.store_id=s.id and sd.business_date=p_date;
    select bd.amount into v_dbud from store_budget_daily bd where bd.store_id=s.id and bd.business_date=p_date;
    select sd.net_sales into v_py_sales from store_daily_sales sd where sd.store_id=s.id and sd.business_date=v_py;
    select coalesce(sum(sd.net_sales),0), coalesce(sum(sd.guests),0) into v_msales, v_mguests
      from store_daily_sales sd where sd.store_id=s.id and sd.business_date between v_ms and p_date;
    select coalesce(sum(bd.amount),0) into v_mbud from store_budget_daily bd where bd.store_id=s.id and bd.business_date between v_ms and p_date;
    select ld.labor_hours into v_dlab from store_labor_daily ld where ld.store_id=s.id and ld.business_date=p_date;
    select coalesce(sum(ld.labor_hours),0) into v_mlab from store_labor_daily ld where ld.store_id=s.id and ld.business_date between v_ms and p_date;
    select pd.food, pd.drink into v_dfood, v_ddrink from store_purchase_daily pd where pd.store_id=s.id and pd.business_date=p_date;
    select coalesce(sum(coalesce(pd.food,0)+coalesce(pd.drink,0)),0) into v_mpur from store_purchase_daily pd where pd.store_id=s.id and pd.business_date between v_ms and p_date;
    select bg.budget_cost_rate into v_bcr from store_budget bg where bg.store_id=s.id and bg.month=v_ms;
    -- 着地予想（店舗ページと同じ関数）
    select * into f from store_sales_forecast(s.id, v_ms);

    store_id := s.id; store_name := s.name; area_id := s.area_id; area_name := s.area_name;
    day_sales := v_dsales; day_budget := v_dbud;
    day_budget_rate := case when v_dbud>0 then v_dsales/v_dbud else null end;
    day_prevyear := v_py_sales; day_prevyear_rate := case when v_py_sales>0 then v_dsales/v_py_sales else null end;
    mtd_sales := v_msales; mtd_budget := v_mbud; mtd_budget_rate := case when v_mbud>0 then v_msales/v_mbud else null end;
    forecast_sales := f.forecast_sales;
    forecast_budget_rate := case when f.budget>0 then f.forecast_sales/f.budget else null end;
    forecast_target_rate := case when f.target>0 then f.forecast_sales/f.target else null end;
    month_budget := f.budget; month_target := f.target;
    day_guests := v_dguests; mtd_guests := v_mguests;
    day_aov := case when v_dguests>0 then round(v_dsales/v_dguests) else null end;
    mtd_aov := case when v_mguests>0 then round(v_msales/v_mguests) else null end;
    day_labor := v_dlab; mtd_labor := nullif(v_mlab,0);
    day_sph := case when coalesce(v_dlab,0)>0 then round(v_dsales/v_dlab) else null end;
    mtd_sph := case when coalesce(v_mlab,0)>0 then round(v_msales/v_mlab) else null end;
    day_food := v_dfood; day_drink := v_ddrink;
    mtd_purchase := nullif(v_mpur,0);
    day_cost_rate := case when coalesce(v_dsales,0)>0 and (coalesce(v_dfood,0)+coalesce(v_ddrink,0))>0 then (coalesce(v_dfood,0)+coalesce(v_ddrink,0))/v_dsales else null end;
    mtd_cost_rate := case when v_msales>0 and v_mpur>0 then v_mpur/v_msales else null end;
    budget_cost_rate := v_bcr;
    return next;

    v_dsales:=null; v_dguests:=null; v_dbud:=null; v_py_sales:=null; v_dlab:=null; v_dfood:=null; v_ddrink:=null; v_bcr:=null;
  end loop;
end $$;
grant execute on function sales_overview(date) to authenticated;


-- ===== 20261213100000_interviewers.sql =====
-- DO'reS 採用：面接官をプルダウンで選ぶ。代表決定 2026-12-13。
--   面接官マスター（本部/採用部が登録・並べ替え・休止）。合否に必須。分析は選んだ面接官で。
--   実名はコード/マイグレに書かない（代表が画面から入れる）。社員名簿とのつなぎは任意(person_id)。

-- 面接官マスター
create table if not exists interviewers (
  id           uuid primary key default gen_random_uuid(),
  tenant_id    uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  display_name text not null,
  sort_order   int not null default 0,
  active       boolean not null default true,   -- 休止=false
  person_id    uuid references people(id) on delete set null,  -- 社員名簿とのつなぎ（任意）
  created_by   uuid references people(id) on delete set null,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
create index if not exists idx_interviewers_tenant on interviewers (tenant_id, sort_order);

-- 応募に「選んだ面接官」
alter table applications add column if not exists interviewer_id uuid references interviewers(id) on delete set null;

-- 誰がいつ面接官を直したか
create table if not exists interviewer_change_log (
  id             uuid primary key default gen_random_uuid(),
  tenant_id      uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  application_id uuid not null references applications(id) on delete cascade,
  interviewer_id uuid references interviewers(id) on delete set null,
  changed_by     uuid references people(id) on delete set null,
  changed_at     timestamptz not null default now()
);
create index if not exists idx_ivchg on interviewer_change_log (tenant_id, application_id, changed_at desc);

alter table interviewers          enable row level security;
alter table interviewer_change_log enable row level security;
drop policy if exists iv_sel on interviewers;
create policy iv_sel on interviewers for select to authenticated using (tenant_id=current_tenant_id() and is_recruiter());
drop policy if exists ivchg_sel on interviewer_change_log;
create policy ivchg_sel on interviewer_change_log for select to authenticated using (tenant_id=current_tenant_id() and is_recruiter());

-- 一覧（既定は休止を除く）。採用部・本部。
create or replace function list_interviewers(p_include_inactive boolean default false)
returns table(id uuid, display_name text, sort_order int, active boolean, person_id uuid)
language sql stable security definer set search_path = public, pg_temp as $$
  select i.id, i.display_name, i.sort_order, i.active, i.person_id
  from interviewers i
  where i.tenant_id=current_acting_tenant_id() and is_recruiter()
    and (p_include_inactive or i.active)
  order by i.sort_order, i.display_name;
$$;
grant execute on function list_interviewers(boolean) to authenticated;

-- 追加・編集（名前/並び/休止/社員つなぎ）。採用部・本部。
create or replace function save_interviewer(p_id uuid, p_name text, p_active boolean, p_sort int, p_person uuid default null)
returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare v_id uuid;
begin
  if not is_recruiter() then raise exception '面接官を設定できるのは採用部か本部だけです'; end if;
  if nullif(btrim(coalesce(p_name,'')),'') is null then raise exception '名前を入れてください'; end if;
  if p_id is null then
    insert into interviewers (tenant_id, display_name, sort_order, active, person_id, created_by)
      values (current_acting_tenant_id(), btrim(p_name), coalesce(p_sort,0), coalesce(p_active,true), p_person, current_person_id())
      returning id into v_id;
  else
    update interviewers set display_name=btrim(p_name), sort_order=coalesce(p_sort,sort_order),
      active=coalesce(p_active,active), person_id=p_person, updated_at=now()
      where id=p_id and tenant_id=current_acting_tenant_id() returning id into v_id;
    if v_id is null then raise exception '面接官が見つかりません'; end if;
  end if;
  return v_id;
end $$;
revoke execute on function save_interviewer(uuid,text,boolean,int,uuid) from public, anon;
grant  execute on function save_interviewer(uuid,text,boolean,int,uuid) to authenticated;

-- 応募の面接官を直す（記録に残す）。採用部・本部。
create or replace function set_application_interviewer(p_app uuid, p_interviewer uuid)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not is_recruiter() then raise exception '面接官を直せるのは採用部か本部だけです'; end if;
  if p_interviewer is not null and not exists (select 1 from interviewers i where i.id=p_interviewer and i.tenant_id=current_tenant_id()) then
    raise exception '面接官が正しくありません';
  end if;
  update applications set interviewer_id=p_interviewer, updated_at=now()
    where id=p_app and tenant_id=current_tenant_id();
  if not found then raise exception '応募が見つかりません'; end if;
  insert into interviewer_change_log (tenant_id, application_id, interviewer_id, changed_by)
    values (current_tenant_id(), p_app, p_interviewer, current_person_id());
end $$;
revoke execute on function set_application_interviewer(uuid,uuid) from public, anon;
grant  execute on function set_application_interviewer(uuid,uuid) to authenticated;

-- 合否（面接官 必須）。既存の hire/reject を使い、面接官を保存＋記録。
create or replace function decide_application(p_app uuid, p_outcome text, p_interviewer uuid)
returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare v_person uuid;
begin
  if not is_recruiter() then raise exception '合否を押せるのは採用部か本部だけです'; end if;
  if p_interviewer is null then raise exception '面接官を選んでください'; end if;
  if not exists (select 1 from interviewers i where i.id=p_interviewer and i.tenant_id=current_tenant_id() and i.active) then
    raise exception '面接官が正しくありません（休止/不明）'; end if;
  if p_outcome='hired' then v_person := hire_applicant(p_app);
  elsif p_outcome='rejected' then perform reject_application(p_app);
  else raise exception '合否が不正です'; end if;
  update applications set interviewer_id=p_interviewer, updated_at=now() where id=p_app and tenant_id=current_tenant_id();
  insert into interviewer_change_log (tenant_id, application_id, interviewer_id, changed_by)
    values (current_tenant_id(), p_app, p_interviewer, current_person_id());
  return v_person;
end $$;
revoke execute on function decide_application(uuid,text,uuid) from public, anon;
grant  execute on function decide_application(uuid,text,uuid) to authenticated;

-- 分析v2：選んだ面接官で集計。面接官未設定の応募は「面接官未設定」でまとめる。
create or replace function recruiter_rates(p_from date, p_to date)
returns table(interviewer_id uuid, interviewer_name text, decided int, hired int, rejected int)
language sql stable security definer set search_path = public, pg_temp as $$
  select a.interviewer_id, coalesce(iv.display_name, '面接官未設定'),
         count(*)::int,
         count(*) filter (where a.status='hired')::int,
         count(*) filter (where a.status='rejected')::int
  from applications a
  left join interviewers iv on iv.id = a.interviewer_id
  where a.tenant_id=current_tenant_id() and is_recruiter()
    and a.decided_at is not null and a.decided_at::date between p_from and p_to
  group by a.interviewer_id, coalesce(iv.display_name, '面接官未設定');
$$;
grant execute on function recruiter_rates(date,date) to authenticated;

create or replace function recruiter_retention()
returns table(interviewer_id uuid, interviewer_name text, hired int,
              elig1 int, stay1 int, elig3 int, stay3 int, elig6 int, stay6 int)
language sql stable security definer set search_path = public, pg_temp as $$
  with h as (
    select a.interviewer_id as iv, pe.joined_on, pe.left_on
    from applications a
    join people pe on pe.id=a.hired_person_id
    where a.tenant_id=current_tenant_id() and is_recruiter() and a.status='hired' and pe.joined_on is not null
  )
  select h.iv, coalesce((select display_name from interviewers where id=h.iv), '面接官未設定'),
    count(*)::int,
    count(*) filter (where joined_on + interval '1 month' <= current_date)::int,
    count(*) filter (where joined_on + interval '1 month' <= current_date and (left_on is null or left_on > joined_on + interval '1 month'))::int,
    count(*) filter (where joined_on + interval '3 month' <= current_date)::int,
    count(*) filter (where joined_on + interval '3 month' <= current_date and (left_on is null or left_on > joined_on + interval '3 month'))::int,
    count(*) filter (where joined_on + interval '6 month' <= current_date)::int,
    count(*) filter (where joined_on + interval '6 month' <= current_date and (left_on is null or left_on > joined_on + interval '6 month'))::int
  from h group by h.iv;
$$;
grant execute on function recruiter_retention() to authenticated;


-- ===== 20261213110000_resign_staff.sql =====
-- DO'reS 人材ページから 社員を退職にする（本部だけ）。代表決定 2026-12-13。
--   ・アルバイト退職（20261212190000_resign_part）の仕組み（resignations・予約・cron・取消・記録）を使い回す。
--   ・押せるのは本部(is_mas())だけ。対象は区分が社員（PART以外）・在籍中・この会社の人。
--   ・店舗の縛りなし（store_ctx は null）。本部は全社員が対象。
--   ・退職日が今日/過去＝その場で確定、未来＝退職予定（今の cron が当日の翌日に反映）。
--   ・保存で 所属・役職(role_grants)・区分・見られる段階(access_overrides)・雇用履歴・トップドリーマーを退職日で終了。履歴は残す。個人情報は消さない。
--   ・取消は今の cancel_resignation（本部だけ）がそのまま社員にも効く。見られる段階も元に戻す。

-- 1) 反映（内部）を拡張：見られる段階(access_overrides)も退職日で終了し、取消用に元の期限を保存。
--    （既存のアルバイト退職にも効くが、退職者が override で見えたままになる穴をふさぐだけで挙動は正しくなる。）
create or replace function _apply_resignation(p_id uuid)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare
  r resignations%rowtype;
  v_asg uuid[]; v_roles uuid[]; v_emp uuid[]; v_td boolean; v_ov jsonb;
begin
  select * into r from resignations where id = p_id and applied_at is null and cancelled_at is null;
  if not found then return; end if;

  select coalesce(array_agg(id),'{}') into v_asg   from assignments        where person_id = r.person_id and end_on is null;
  select coalesce(array_agg(id),'{}') into v_roles from role_grants        where person_id = r.person_id and end_on is null;
  select coalesce(array_agg(id),'{}') into v_emp   from employment_history where person_id = r.person_id and end_on is null;
  select is_top_dreamer into v_td from people where id = r.person_id;
  -- 退職日より後まで効く「見られる段階」を拾って、退職日で切る（元の期限は取消用に保存）
  select coalesce(jsonb_agg(jsonb_build_object('id', o.id, 'prev', o.expires_on)), '[]'::jsonb) into v_ov
    from access_overrides o
    where o.person_id = r.person_id and (o.expires_on is null or o.expires_on > r.left_on);

  update assignments        set end_on = r.left_on, updated_at = now() where id = any(v_asg);
  update role_grants        set end_on = r.left_on, updated_at = now() where id = any(v_roles);
  update employment_history set end_on = r.left_on, updated_at = now() where id = any(v_emp);
  update access_overrides   set expires_on = r.left_on
    where person_id = r.person_id and (expires_on is null or expires_on > r.left_on);
  update people set employment_status = 'resigned', left_on = r.left_on,
                    resignation_type = r.resignation_type, is_top_dreamer = false, updated_at = now()
    where id = r.person_id;

  update resignations set applied_at = now(),
    ended = jsonb_build_object('assignments', to_jsonb(v_asg), 'role_grants', to_jsonb(v_roles),
                               'employment_history', to_jsonb(v_emp), 'was_top_dreamer', coalesce(v_td,false),
                               'access_overrides', v_ov)
    where id = r.id;
end $$;
revoke execute on function _apply_resignation(uuid) from public, anon, authenticated;

-- 2) 取り消しを拡張：見られる段階(access_overrides)の期限も元に戻す。
create or replace function cancel_resignation(p_person uuid)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare r resignations%rowtype; v_asg uuid[]; v_roles uuid[]; v_emp uuid[]; v_td boolean;
begin
  if not is_mas() then raise exception '取り消せるのは本部だけです'; end if;
  select * into r from resignations where person_id = p_person and cancelled_at is null
    order by created_at desc limit 1;
  if not found then raise exception '取り消す退職がありません'; end if;

  if r.applied_at is not null then
    -- 反映済み：終了させた行を元に戻す
    select array(select jsonb_array_elements_text(r.ended->'assignments'))::uuid[] into v_asg;
    select array(select jsonb_array_elements_text(r.ended->'role_grants'))::uuid[] into v_roles;
    select array(select jsonb_array_elements_text(r.ended->'employment_history'))::uuid[] into v_emp;
    v_td := coalesce((r.ended->>'was_top_dreamer')::boolean, false);
    update assignments        set end_on = null, updated_at = now() where id = any(v_asg);
    update role_grants        set end_on = null, updated_at = now() where id = any(v_roles);
    update employment_history set end_on = null, updated_at = now() where id = any(v_emp);
    -- 見られる段階は元の期限（null＝無期限／日付）に戻す。古い退職行（access_overrides 無し）は空＝何もしない。
    update access_overrides o set expires_on = nullif(e->>'prev','')::date
      from jsonb_array_elements(coalesce(r.ended->'access_overrides', '[]'::jsonb)) e
      where o.id = (e->>'id')::uuid;
    update people set employment_status = 'active', left_on = null, resignation_type = null,
                      is_top_dreamer = v_td, updated_at = now()
      where id = p_person;
  end if;

  update resignations set cancelled_at = now(), cancelled_by = current_person_id() where id = r.id;

  insert into people_admin_log (tenant_id, person_id, field, old_value, new_value, reason, changed_by)
    values (r.tenant_id, p_person, '退職取消', r.left_on::text || '付け退職', '在籍にもどす', null, current_person_id());
end $$;
revoke execute on function cancel_resignation(uuid) from public, anon;
grant  execute on function cancel_resignation(uuid) to authenticated;

-- 3) 本部が社員を「退職にする」（店舗の縛りなし・予約＝未来日もOK）。
create or replace function resign_staff_person(p_person uuid, p_left_on date, p_reason text, p_note text default null)
returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare v_id uuid; v_tenant uuid := current_acting_tenant_id();
begin
  if not is_mas() then raise exception '社員の退職は本部だけができます'; end if;
  if p_reason not in ('jiko','gakugyo','tenkyo','renraku','sonota') then raise exception '理由が不正です'; end if;
  if p_left_on is null then raise exception '退職日を入れてください'; end if;
  -- この会社の人か
  if not exists (select 1 from people where id = p_person and tenant_id = v_tenant) then
    raise exception 'この会社の人ではありません';
  end if;
  -- 対象は社員（アルバイトは店舗ページから）
  if is_part_person(p_person) then raise exception 'この人はアルバイトです。アルバイトは店舗ページから退職にします'; end if;
  if (select employment_status from people where id = p_person) <> 'active' then raise exception '在籍中の人だけです'; end if;

  insert into resignations (tenant_id, person_id, left_on, reason, resignation_type, note, store_ctx, created_by)
    values (v_tenant, p_person, p_left_on, p_reason, resign_type_of(p_reason), nullif(btrim(coalesce(p_note,'')),''), null, current_person_id())
    returning id into v_id;

  insert into people_admin_log (tenant_id, person_id, field, old_value, new_value, reason, changed_by)
    values (v_tenant, p_person, '退職', '在籍', p_left_on::text || '付け', p_reason || coalesce('：'||nullif(btrim(coalesce(p_note,'')),''),''), current_person_id());

  -- 今日/過去ならその場で反映。未来なら予約（cronが当日の翌日に反映）。
  if p_left_on <= current_date then perform _apply_resignation(v_id); end if;
  return v_id;
end $$;
revoke execute on function resign_staff_person(uuid,date,text,text) from public, anon;
grant  execute on function resign_staff_person(uuid,date,text,text) to authenticated;

-- 4) 退職の確認画面に出す「注意」。今その人が持っている役職を文章にする（本部だけ）。
--    例：「○○店の店長です。退職すると店長がいなくなります」
create or replace function resign_role_warnings(p_person uuid)
returns text[] language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(array_agg(txt order by ord), '{}')
  from (
    select case g.role
      when 'MAS'  then 'この人は本部です。'
      when 'AREA' then 'この人は' || coalesce(a.name, '担当エリア') || 'のスーパーバイザーです。退職するといなくなります。'
      when 'MGR'  then 'この人は' || coalesce(a.name, s.name, '担当') || 'のマネージャーです。退職するといなくなります。'
      when 'LEA'  then 'この人は' || coalesce(s.name, '担当店') || 'の店長です。退職すると店長がいなくなります。'
      when 'FC'   then 'この人はFCオーナーです。'
    end as txt,
    case g.role when 'MAS' then 0 when 'AREA' then 1 when 'MGR' then 2 when 'LEA' then 3 else 4 end as ord
    from role_grants g
    left join stores s on s.id = g.scope_id and g.scope = 'store'
    left join areas  a on a.id = g.scope_id and g.scope = 'area'
    where is_mas()
      and g.person_id = p_person and g.end_on is null and g.start_on <= current_date
      and g.role in ('MAS','AREA','MGR','LEA','FC')
  ) x where x.txt is not null;
$$;
grant execute on function resign_role_warnings(uuid) to authenticated;


-- ===== 20261213120000_delete_unregistered_person.sql =====
-- DO'reS 登録前の人を「削除」できるようにする（本部だけ）。代表決定 2026-12-13。
--   ・対象は「まだログイン登録していない人」(auth_user_id is null) だけ。登録済みは退職を使う。
--   ・日報・タスク・売上の入力・応募からの採用など、その人のデータが何も無ければ完全に消す（招待・登録リンクも消える）。
--   ・何かデータがあるときは消さず「データがあるので削除できません。退職にしてください」。
--   ・記録は「消した人のIDと日時だけ」。名前など個人情報は残さない（人物IDも残さない＝消えるので）。

-- 1) 削除の記録（個人情報なし）。消した人(本部)のIDと日時だけ。
create table if not exists person_deletions (
  id         uuid primary key default gen_random_uuid(),
  tenant_id  uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  deleted_by uuid references people(id) on delete set null,
  deleted_at timestamptz not null default now()
);
comment on table person_deletions is '登録前の人を削除した記録。個人情報は残さない（消した人のIDと日時だけ）。';
alter table person_deletions enable row level security;
drop policy if exists person_deletions_sel on person_deletions;
create policy person_deletions_sel on person_deletions for select to authenticated
  using (tenant_id = current_tenant_id() and (is_mas() or is_platform_operator()));
-- 書き込みは下の RPC(definer) からのみ。

-- 2) 登録前の人を削除（本部だけ）。データがあれば断る。構造の行は消してから本人を消す。
create or replace function delete_unregistered_person(p_person uuid)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare v_tenant uuid := current_acting_tenant_id();
begin
  if not is_mas() then raise exception '削除できるのは本部だけです'; end if;
  if not exists (select 1 from people where id = p_person and tenant_id = v_tenant) then
    raise exception 'この会社の人ではありません'; end if;
  if (select auth_user_id from people where id = p_person) is not null then
    raise exception 'この人はログイン登録済みです。削除はできません（退職を使ってください）';
  end if;

  -- データがある人は消さない（代表例：日報・タスク・売上の入力・応募からの採用）。
  if exists (select 1 from daily_reports     where person_id = p_person)
     or exists (select 1 from tasks          where assignee_person_id = p_person)
     or exists (select 1 from store_daily_sales where imported_by = p_person)
     or exists (select 1 from applications   where hired_person_id = p_person)
  then
    raise exception 'データがあるので削除できません。退職にしてください';
  end if;

  -- ここから削除。構造（追加や立場で自動でできる行）を消してから本人を消す。
  -- 想定外の参照(on delete restrict)が残っていたら FK 違反になるので、同じ案内に変える。
  -- （この begin..exception はセーブポイント＝途中まで消えた分も巻き戻る。部分削除は起きない。）
  begin
    delete from people_admin_log     where person_id = p_person;
    delete from registration_invites where person_id = p_person;  -- 招待・登録リンクを無効化（＝消す）
    delete from access_overrides     where person_id = p_person;
    delete from notification_prefs   where person_id = p_person;
    delete from rank_history         where person_id = p_person;
    delete from role_grants          where person_id = p_person;
    delete from assignments          where person_id = p_person;
    delete from employment_history   where person_id = p_person;
    delete from person_codes         where person_id = p_person;
    delete from people_private        where person_id = p_person;
    delete from people_school         where person_id = p_person;
    delete from people               where id = p_person;
  exception when foreign_key_violation then
    raise exception 'データがあるので削除できません。退職にしてください';
  end;

  insert into person_deletions (tenant_id, deleted_by) values (v_tenant, current_person_id());
end $$;
revoke execute on function delete_unregistered_person(uuid) from public, anon;
grant  execute on function delete_unregistered_person(uuid) to authenticated;


-- ===== 20261213130000_delete_person_v2.sql =====
-- DO'reS 登録前の人の削除 v2（本部だけ）。代表決定 2026-12-13。
--   v1(20261213120000) では「店長など自動でできた関連行(例:カレンダー対象・お知らせ既読・部門リード)」が
--   残っていると FK で止まり、データが無い人まで消せなかった。
--   v2：本当のデータ（日報・タスク・売上の入力・採用など）だけで止める。
--       それ以外の“関連”は本人と一緒に消す。止まった理由も具体的に出す。

-- 記録テーブル（v1 未適用でも動くように再掲・冪等）。個人情報は残さない。
create table if not exists person_deletions (
  id         uuid primary key default gen_random_uuid(),
  tenant_id  uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  deleted_by uuid references people(id) on delete set null,
  deleted_at timestamptz not null default now()
);
alter table person_deletions enable row level security;
drop policy if exists person_deletions_sel on person_deletions;
create policy person_deletions_sel on person_deletions for select to authenticated
  using (tenant_id = current_tenant_id() and (is_mas() or is_platform_operator()));

create or replace function delete_unregistered_person(p_person uuid)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare v_tenant uuid := current_acting_tenant_id(); v_reason text; v_con text;
begin
  if not is_mas() then raise exception '削除できるのは本部だけです'; end if;
  if not exists (select 1 from people where id = p_person and tenant_id = v_tenant) then
    raise exception 'この会社の人ではありません'; end if;
  if (select auth_user_id from people where id = p_person) is not null then
    raise exception 'この人はログイン登録済みです。削除はできません（退職を使ってください）';
  end if;

  -- 本当のデータがあれば消さない（止まった理由を具体的に出す）。
  v_reason := case
    when exists (select 1 from daily_reports          where person_id = p_person)        then '日報'
    when exists (select 1 from daily_report_comments  where author_person_id = p_person) then '日報のコメント'
    when exists (select 1 from daily_report_days_off  where person_id = p_person)        then '日報の休み登録'
    when exists (select 1 from tasks                  where assignee_person_id = p_person) then '担当タスク'
    when exists (select 1 from notices                where created_by = p_person)        then '作成したお知らせ'
    when exists (select 1 from store_daily_sales      where imported_by = p_person)       then '入力した売上'
    when exists (select 1 from applications           where hired_person_id = p_person)   then '採用（応募）からの登録'
    else null end;
  if v_reason is not null then
    raise exception 'データ（%）があるので削除できません。退職にしてください', v_reason;
  end if;

  -- ここから削除。自動でできた“関連”は本人と一緒に消す。想定外の restrict が残れば FK 違反→同じ案内（巻き戻る）。
  begin
    -- 立場・構造
    delete from department_leads       where person_id = p_person;
    delete from access_overrides       where person_id = p_person;
    delete from rank_history           where person_id = p_person;
    delete from role_grants            where person_id = p_person;
    delete from assignments            where person_id = p_person;
    delete from employment_history     where person_id = p_person;
    delete from person_codes           where person_id = p_person;
    delete from people_private         where person_id = p_person;
    delete from people_school          where person_id = p_person;
    -- 招待・登録リンク
    delete from registration_invites   where person_id = p_person;
    -- 通知・お知らせ
    delete from notification_prefs     where person_id = p_person;
    delete from notification_log       where person_id = p_person;
    delete from push_subscriptions     where person_id = p_person;
    delete from notice_acks            where person_id = p_person;
    -- カレンダー
    delete from calendar_attendance    where person_id = p_person;
    delete from calendar_event_tasks   where person_id = p_person;
    delete from calendar_ical_tokens   where person_id = p_person;
    -- 日報の既読
    delete from daily_report_reads     where reader_person_id = p_person;
    -- 個人情報アクセス（運営向け記録）
    delete from private_access_log     where viewer_person_id = p_person or target_person_id = p_person;
    delete from private_access_grants  where person_id = p_person;
    -- 会社間アクセス・運営（登録前の人は通常持たないが念のため）
    delete from company_access_actions  where person_id = p_person;
    delete from company_access_sessions where person_id = p_person;
    delete from company_access_grants   where person_id = p_person;
    delete from platform_backup_codes   where person_id = p_person;
    delete from platform_admins         where person_id = p_person;
    -- 退職の予約（通常は無い）
    delete from resignations           where person_id = p_person;
    -- 記録（本人ぶん）
    delete from people_admin_log       where person_id = p_person;
    -- 本人
    delete from people                 where id = p_person;
  exception when foreign_key_violation then
    -- どの関連が残って止まったかを出す（想定外のテーブルを次で消せるように）。
    get stacked diagnostics v_con = constraint_name;
    raise exception 'データがあるので削除できません。退職にしてください（残り：%）', coalesce(v_con, '不明');
  end;

  insert into person_deletions (tenant_id, deleted_by) values (v_tenant, current_person_id());
end $$;
revoke execute on function delete_unregistered_person(uuid) from public, anon;
grant  execute on function delete_unregistered_person(uuid) to authenticated;


-- ===== 20261213140000_recruiting_improve.sql =====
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


-- ===== 20261214090000_forecast_v2.sql =====
-- DO'reS 着地予想 v2（不具合修正＋予想の順番変更）。代表決定 2026-12-14。
--  直すこと：
--   ① 予算未入力の月でも着地予想を出す。残りの日を飛ばす「定休」は「予算が入っていて、その日が0」のときだけ。
--   ② 残りの日の予想順：①直近4週の同曜日平均 → ②前年同月の同曜日平均 → ③今月これまでの1日平均（実績合計÷売上がある日数）。
--      日割り予算は予想に使わない。客数も同じ順（③は今月の1日平均客数）。
--   ③ 実績は「昨日まで」ではなく「売上が入っている最後の日まで」。最後の日より後は残りの日として予想。
--   ④ 「確定」は過ぎた月だけ（今月は残り0日でも「着地予想」）。is_closed を返す。
--   ⑤ 今月の実績が1日も無いときだけ forecast は null（予想なし）。

-- 戻り値の列が増える（is_closed）ので一度 drop してから作り直す。
drop function if exists store_sales_forecast(uuid, date);
create function store_sales_forecast(p_store uuid, p_month date)
returns table(
  month date, budget numeric, target numeric,
  actual_sales numeric, actual_guests numeric, budget_to_date numeric, through_date date,
  forecast_sales numeric, forecast_guests numeric, forecast_aov numeric,
  budget_forecast numeric, prev_year_sales numeric,
  remaining_days int, needed_daily numeric, method text, is_closed boolean
) language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  v_ms date := date_trunc('month', p_month)::date;
  v_me date := (date_trunc('month', p_month) + interval '1 month - 1 day')::date;
  v_today date := (now() at time zone 'Asia/Tokyo')::date;
  v_cur_ms date := date_trunc('month', v_today)::date;
  v_through date;
  v_is_closed boolean := false;
  v_actual_s numeric := 0; v_actual_g numeric := 0; v_sales_days int := 0;
  v_mavg_s numeric; v_mavg_g numeric;
  v_fore_s numeric; v_fore_g numeric;
  v_budget numeric; v_target numeric; v_prevy numeric;
  v_budget_remain numeric := 0; v_remdays int := 0; v_bud_td numeric := 0;
  v_has_bud boolean := false;
  d date; v_dow int; v_amt numeric; v_pred_s numeric; v_pred_g numeric; v_cnt int;
  v_n_prev int := 0; v_n_month int := 0;
begin
  if not can_see_sales(p_store) then return; end if;

  -- 実績の最終日（through）：過ぎた月＝月末まで / これからの月＝実績なし / 今月＝売上が入っている最後の日
  if v_ms < v_cur_ms then
    v_is_closed := true; v_through := v_me;
  elsif v_ms > v_cur_ms then
    v_through := v_ms - 1;  -- これからの月
  else
    select max(business_date) into v_through from store_daily_sales
      where store_id = p_store and business_date between v_ms and least(v_today, v_me) and net_sales is not null;
    if v_through is null then v_through := v_ms - 1; end if;  -- 今月まだ1日も無い
  end if;

  select sales_budget into v_budget from store_budget  where store_id = p_store and store_budget.month = v_ms;
  select target_sales into v_target from store_target  where store_id = p_store and store_target.month = v_ms;
  select exists (select 1 from store_budget_daily where store_id = p_store and business_date between v_ms and v_me) into v_has_bud;

  if v_through >= v_ms then
    select coalesce(sum(net_sales),0), coalesce(sum(guests),0),
           count(*) filter (where net_sales is not null)
      into v_actual_s, v_actual_g, v_sales_days
      from store_daily_sales where store_id = p_store and business_date between v_ms and v_through;
  end if;
  select coalesce(sum(amount),0) into v_bud_td
    from store_budget_daily where store_id = p_store and business_date between v_ms and v_through;
  select coalesce(sum(net_sales),0) into v_prevy
    from store_daily_sales where store_id = p_store
      and business_date between (v_ms - interval '1 year')::date and (v_me - interval '1 year')::date;

  v_mavg_s := case when v_sales_days > 0 then v_actual_s / v_sales_days else null end;
  v_mavg_g := case when v_sales_days > 0 then v_actual_g / v_sales_days else null end;

  if v_is_closed then
    v_fore_s := v_actual_s; v_fore_g := v_actual_g;              -- 過ぎた月＝確定
  elsif v_sales_days = 0 then
    v_fore_s := null; v_fore_g := null;                         -- 今月まだ実績なし＝予想なし
  else
    v_fore_s := v_actual_s; v_fore_g := v_actual_g;
    for d in select generate_series(v_through + 1, v_me, interval '1 day')::date loop
      select amount into v_amt from store_budget_daily where store_id = p_store and business_date = d;
      v_budget_remain := v_budget_remain + coalesce(v_amt, 0);
      -- 定休で飛ばすのは「予算が入っていて、その日が0」のときだけ。予算未入力の月は全部営業日。
      if v_has_bud and v_amt = 0 then continue; end if;
      v_remdays := v_remdays + 1;
      v_dow := case when exists (select 1 from holidays h where h.holiday_date = d) then 0 else extract(dow from d)::int end;

      -- ① 直近4週の同（実効）曜日。祝日は日曜(0)にまとめる。
      select avg(net_sales), avg(guests), count(*) into v_pred_s, v_pred_g, v_cnt from (
        select net_sales, guests from store_daily_sales s
        where s.store_id = p_store and s.business_date <= v_through and s.net_sales is not null
          and (case when exists (select 1 from holidays h where h.holiday_date = s.business_date) then 0 else extract(dow from s.business_date)::int end) = v_dow
        order by s.business_date desc limit 4
      ) t;

      if coalesce(v_cnt,0) < 1 then
        -- ② 前年同月の同曜日
        select avg(net_sales), avg(guests), count(*) into v_pred_s, v_pred_g, v_cnt from store_daily_sales s
        where s.store_id = p_store
          and s.business_date between (v_ms - interval '1 year')::date and (v_me - interval '1 year')::date
          and s.net_sales is not null
          and (case when exists (select 1 from holidays h where h.holiday_date = s.business_date) then 0 else extract(dow from s.business_date)::int end) = v_dow;
        if coalesce(v_cnt,0) >= 1 then v_n_prev := v_n_prev + 1;
        else
          -- ③ 今月これまでの1日平均（売上・客数）
          v_pred_s := v_mavg_s; v_pred_g := v_mavg_g; v_n_month := v_n_month + 1;
        end if;
      end if;

      v_fore_s := v_fore_s + coalesce(v_pred_s, 0);
      v_fore_g := v_fore_g + coalesce(v_pred_g, 0);
    end loop;
  end if;

  return query select
    v_ms, v_budget, v_target,
    v_actual_s, v_actual_g, v_bud_td, v_through,
    case when v_fore_s is null then null else round(v_fore_s) end,
    case when v_fore_g is null then null else round(v_fore_g) end,
    case when coalesce(v_fore_g,0) > 0 then round(v_fore_s / v_fore_g) else null end,
    round(v_actual_s + v_budget_remain), nullif(v_prevy, 0),
    v_remdays,
    case when v_budget is not null and v_budget > v_actual_s and v_remdays > 0 then round((v_budget - v_actual_s) / v_remdays) else 0 end,
    case when v_n_month > 0 then 'monthavg' when v_n_prev > 0 then 'prevyear' else 'recent' end,
    v_is_closed;
end $$;
grant execute on function store_sales_forecast(uuid, date) to authenticated;


-- ===== 20261214100000_sales_import_moved.sql =====
-- DO'reS 売上CSV取り込み：取り込んだファイルの「移した先」を記録。代表決定 2026-12-14。
--   取り込み後に Drive 上で 成功系→「処理済み」/ 失敗→「要確認」へ移す（親の付け替え）。
--   移動はルート(API)側で行い、ここは記録だけ。移動に失敗しても取り込みは成功のまま。

alter table sales_import_log add column if not exists moved_to text;
comment on column sales_import_log.moved_to is '取り込み後にDriveで移した先：処理済み / 要確認 / 移動できませんでした / null(未移動)';

-- 移した先を記録（Driveファイルidで該当行に書く）。service_role(自動) と 本部(手動) が使う。
create or replace function set_sales_import_moved(p_tenant uuid, p_file_id text, p_moved text)
returns boolean language plpgsql security definer set search_path = public, pg_temp as $$
declare v_tenant uuid; v_role text;
begin
  v_role := nullif(current_setting('request.jwt.claims', true), '')::json->>'role';
  if v_role = 'service_role' then
    v_tenant := p_tenant;
  elsif is_mas() then
    v_tenant := current_tenant_id();
  else
    raise exception '権限がありません';
  end if;
  if p_file_id is null then return false; end if;
  update sales_import_log set moved_to = p_moved, updated_at = now()
    where tenant_id = v_tenant and source_file_id = p_file_id;
  return found;
end $$;
revoke execute on function set_sales_import_moved(uuid, text, text) from public, anon;
grant execute on function set_sales_import_moved(uuid, text, text) to authenticated, service_role;


-- ===== 20261214110000_store_status.sql =====
-- DO'reS 店の状態（準備中/営業中/休業/閉店）とオープン日を本部が画面で変える。代表決定 2026-12-14。
--   ・本物の店名や状態はマイグレーションで書き換えない（代表が画面で設定）。
--   ・変えた記録（誰がいつ・前後）を残す。

-- 変更の記録
create table if not exists store_status_log (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  store_id    uuid not null references stores(id) on delete cascade,
  old_status  text, new_status text,
  old_opened  date, new_opened date,
  changed_by  uuid references people(id) on delete set null,
  changed_at  timestamptz not null default now()
);
create index if not exists idx_store_status_log on store_status_log (tenant_id, store_id, changed_at desc);
alter table store_status_log enable row level security;
drop policy if exists ssl_sel on store_status_log;
create policy ssl_sel on store_status_log for select to authenticated
  using (tenant_id = current_tenant_id() and is_mas());

-- 本部が店の状態・オープン日を変える
create or replace function set_store_status(p_store uuid, p_status text, p_opened_on date)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare v_old_status text; v_old_opened date;
begin
  if not is_mas() then raise exception '店の状態を変えられるのは本部だけです'; end if;
  if p_status not in ('preparing','open','suspended','closed') then raise exception '状態が正しくありません'; end if;
  select status, opened_on into v_old_status, v_old_opened
    from stores where id = p_store and tenant_id = current_tenant_id();
  if v_old_status is null then raise exception '店が見つかりません'; end if;

  update stores set status = p_status, opened_on = p_opened_on, updated_at = now()
    where id = p_store and tenant_id = current_tenant_id();

  if v_old_status is distinct from p_status or v_old_opened is distinct from p_opened_on then
    insert into store_status_log (tenant_id, store_id, old_status, new_status, old_opened, new_opened, changed_by)
      values (current_tenant_id(), p_store, v_old_status, p_status, v_old_opened, p_opened_on, current_person_id());
  end if;
end $$;
revoke execute on function set_store_status(uuid, text, date) from public, anon;
grant  execute on function set_store_status(uuid, text, date) to authenticated;

-- 本部の設定画面用：店の一覧（状態・オープン日つき）。本部だけ。
create or replace function stores_for_status()
returns table(store_id uuid, store_name text, area_id uuid, area_name text, status text, opened_on date, store_code text)
language sql stable security definer set search_path = public, pg_temp as $$
  select st.id, st.name, st.area_id, a.name, st.status, st.opened_on, st.store_code
  from stores st left join areas a on a.id = st.area_id
  where st.tenant_id = current_tenant_id() and is_mas()
  order by st.area_id, st.store_code;
$$;
grant execute on function stores_for_status() to authenticated;

-- 全店一覧で「オープン前」を分けられるよう、sales_overview に status を足す（列が増えるので作り直す）。
drop function if exists sales_overview(date);
create function sales_overview(p_date date)
returns table(
  store_id uuid, store_name text, area_id uuid, area_name text, store_status text,
  day_sales numeric, day_budget numeric, day_budget_rate numeric, day_prevyear numeric, day_prevyear_rate numeric,
  mtd_sales numeric, mtd_budget numeric, mtd_budget_rate numeric,
  forecast_sales numeric, forecast_budget_rate numeric, forecast_target_rate numeric, month_budget numeric, month_target numeric,
  day_guests int, mtd_guests int, day_aov numeric, mtd_aov numeric,
  day_labor numeric, mtd_labor numeric, day_sph numeric, mtd_sph numeric,
  day_food numeric, day_drink numeric, mtd_purchase numeric, day_cost_rate numeric, mtd_cost_rate numeric,
  budget_cost_rate numeric
) language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  v_ms date := date_trunc('month', p_date)::date;
  v_py date := p_date - 364;
  s record; f record;
  v_dsales numeric; v_dguests int; v_dbud numeric; v_py_sales numeric;
  v_msales numeric; v_mguests int; v_mbud numeric;
  v_dlab numeric; v_mlab numeric; v_dfood numeric; v_ddrink numeric; v_mpur numeric; v_bcr numeric;
begin
  for s in select st.id, st.name, st.area_id, a.name as area_name, st.status
             from stores st left join areas a on a.id = st.area_id
            where st.tenant_id = current_acting_tenant_id() and st.status <> 'closed' and can_see_sales(st.id)
            order by st.area_id, st.store_code loop
    select sd.net_sales, sd.guests into v_dsales, v_dguests from store_daily_sales sd where sd.store_id=s.id and sd.business_date=p_date;
    select bd.amount into v_dbud from store_budget_daily bd where bd.store_id=s.id and bd.business_date=p_date;
    select sd.net_sales into v_py_sales from store_daily_sales sd where sd.store_id=s.id and sd.business_date=v_py;
    select coalesce(sum(sd.net_sales),0), coalesce(sum(sd.guests),0) into v_msales, v_mguests
      from store_daily_sales sd where sd.store_id=s.id and sd.business_date between v_ms and p_date;
    select coalesce(sum(bd.amount),0) into v_mbud from store_budget_daily bd where bd.store_id=s.id and bd.business_date between v_ms and p_date;
    select ld.labor_hours into v_dlab from store_labor_daily ld where ld.store_id=s.id and ld.business_date=p_date;
    select coalesce(sum(ld.labor_hours),0) into v_mlab from store_labor_daily ld where ld.store_id=s.id and ld.business_date between v_ms and p_date;
    select pd.food, pd.drink into v_dfood, v_ddrink from store_purchase_daily pd where pd.store_id=s.id and pd.business_date=p_date;
    select coalesce(sum(coalesce(pd.food,0)+coalesce(pd.drink,0)),0) into v_mpur from store_purchase_daily pd where pd.store_id=s.id and pd.business_date between v_ms and p_date;
    select bg.budget_cost_rate into v_bcr from store_budget bg where bg.store_id=s.id and bg.month=v_ms;
    select * into f from store_sales_forecast(s.id, v_ms);

    store_id := s.id; store_name := s.name; area_id := s.area_id; area_name := s.area_name; store_status := s.status;
    day_sales := v_dsales; day_budget := v_dbud;
    day_budget_rate := case when v_dbud>0 then v_dsales/v_dbud else null end;
    day_prevyear := v_py_sales; day_prevyear_rate := case when v_py_sales>0 then v_dsales/v_py_sales else null end;
    mtd_sales := v_msales; mtd_budget := v_mbud; mtd_budget_rate := case when v_mbud>0 then v_msales/v_mbud else null end;
    forecast_sales := f.forecast_sales;
    forecast_budget_rate := case when f.budget>0 then f.forecast_sales/f.budget else null end;
    forecast_target_rate := case when f.target>0 then f.forecast_sales/f.target else null end;
    month_budget := f.budget; month_target := f.target;
    day_guests := v_dguests; mtd_guests := v_mguests;
    day_aov := case when v_dguests>0 then round(v_dsales/v_dguests) else null end;
    mtd_aov := case when v_mguests>0 then round(v_msales/v_mguests) else null end;
    day_labor := v_dlab; mtd_labor := nullif(v_mlab,0);
    day_sph := case when coalesce(v_dlab,0)>0 then round(v_dsales/v_dlab) else null end;
    mtd_sph := case when coalesce(v_mlab,0)>0 then round(v_msales/v_mlab) else null end;
    day_food := v_dfood; day_drink := v_ddrink;
    mtd_purchase := nullif(v_mpur,0);
    day_cost_rate := case when coalesce(v_dsales,0)>0 and (coalesce(v_dfood,0)+coalesce(v_ddrink,0))>0 then (coalesce(v_dfood,0)+coalesce(v_ddrink,0))/v_dsales else null end;
    mtd_cost_rate := case when v_msales>0 and v_mpur>0 then v_mpur/v_msales else null end;
    budget_cost_rate := v_bcr;
    return next;

    v_dsales:=null; v_dguests:=null; v_dbud:=null; v_py_sales:=null; v_dlab:=null; v_dfood:=null; v_ddrink:=null; v_bcr:=null;
  end loop;
end $$;
grant execute on function sales_overview(date) to authenticated;


-- ===== 20261214120000_meeting_v2.sql =====
-- DO'reS 店舗ミーティングシートの改善 v2。代表決定 2026-12-14。
--  ・参加者欄をやめる（participants 列は残すが使わない）。
--  ・自動の数字（保存時の値をシートに残す）。見られない人には出さない。
--  ・やること→店舗タスク、次の回で進み具合。営業後の引き継ぎ→翌日の営業前の上に。
--  ・本部/SV/マネージャーのコメント→書いた人に通知（受信箱）。
--  ・既定ひな形（本部が画面で入れ直せる）。記入済み/まだの一覧。

-- 保存時の自動の数字（スナップショット）
alter table meeting_note add column if not exists metrics jsonb not null default '{}'::jsonb;

-- 1) 自動の数字（can_see_sales が無い人には出さない）。p_asof＝そのシートの日付。
create or replace function meeting_metrics(p_store uuid, p_asof date)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  v_y date := p_asof - 1;                               -- 昨日
  v_ms date := date_trunc('month', p_asof)::date;       -- 今月
  v_lm date := (date_trunc('month', p_asof) - interval '1 month')::date;  -- 先月頭
  v_lme date := (date_trunc('month', p_asof) - interval '1 day')::date;   -- 先月末
  v_lpy_s date := (v_lm - interval '1 year')::date; v_lpy_e date := (v_lme - interval '1 year')::date;
  f record;
  v_ys numeric; v_yg int;
  v_la numeric; v_lb numeric; v_lpy numeric; v_lg int;
  v_den_e int; v_lv_e int; v_den_p int; v_lv_p int; v_den int; v_lv int;
begin
  if not can_see_sales(p_store) then return jsonb_build_object('visible', false); end if;

  select net_sales, guests into v_ys, v_yg from store_daily_sales where store_id=p_store and business_date=v_y;
  select * into f from store_sales_forecast(p_store, v_ms);

  select coalesce(sum(net_sales),0), coalesce(sum(guests),0) into v_la, v_lg
    from store_daily_sales where store_id=p_store and business_date between v_lm and v_lme;
  select sales_budget into v_lb from store_budget where store_id=p_store and store_budget.month=v_lm;
  select coalesce(sum(net_sales),0) into v_lpy
    from store_daily_sales where store_id=p_store and business_date between v_lpy_s and v_lpy_e;
  -- 先月の退職率（社員＋アルバイト合算）
  select denom, leavers into v_den_e, v_lv_e from turnover_at(p_store, v_lm, 'employee');
  select denom, leavers into v_den_p, v_lv_p from turnover_at(p_store, v_lm, 'part_time');
  v_den := coalesce(v_den_e,0)+coalesce(v_den_p,0); v_lv := coalesce(v_lv_e,0)+coalesce(v_lv_p,0);

  return jsonb_build_object(
    'visible', true,
    'y_date', v_y, 'y_sales', v_ys, 'y_guests', v_yg,
    'y_aov', case when coalesce(v_yg,0)>0 then round(v_ys/v_yg) else null end,
    'm_actual', f.actual_sales, 'm_forecast', f.forecast_sales,
    'm_budget_rate', case when coalesce(f.budget,0)>0 then round((f.forecast_sales/f.budget)*100) else null end,
    'm_needed_daily', nullif(f.needed_daily,0), 'm_through', f.through_date,
    'l_month', to_char(v_lm,'YYYY-MM'),
    'l_actual', v_la,
    'l_budget_rate', case when coalesce(v_lb,0)>0 then round((v_la/v_lb)*100) else null end,
    'l_prevyear_rate', case when coalesce(v_lpy,0)>0 then round((v_la/v_lpy)*100) else null end,
    'l_guests', v_lg, 'l_aov', case when coalesce(v_lg,0)>0 then round(v_la/v_lg) else null end,
    'l_turnover_rate', case when v_den>0 then round((v_lv::numeric/v_den)*100,1) else null end
  );
end $$;
grant execute on function meeting_metrics(uuid, date) to authenticated;

-- 2) 保存（metrics も残す）。参加者は残すが既定空。
drop function if exists save_meeting_note(uuid,uuid,uuid,uuid,text,timestamptz,text,jsonb,text,jsonb);
create function save_meeting_note(
  p_id uuid, p_type uuid, p_store uuid, p_dept uuid, p_title text, p_held_at timestamptz,
  p_status text, p_answers jsonb, p_decisions text, p_participants jsonb, p_metrics jsonb default '{}'::jsonb
) returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare v_id uuid; v_old meeting_note%rowtype;
begin
  if p_store is null and p_dept is null then raise exception '店か部署を指定してください'; end if;
  if not can_write_meeting(p_type, p_store, p_dept) then raise exception '権限がありません'; end if;

  if p_id is not null then
    select * into v_old from meeting_note where id = p_id and tenant_id = current_tenant_id();
    if not found then raise exception 'そのシートは見つかりません'; end if;
    insert into meeting_note_edit (tenant_id, note_id, edited_by, snapshot)
      values (current_tenant_id(), p_id, current_person_id(),
              jsonb_build_object('title',v_old.title,'answers',v_old.answers,'decisions',v_old.decisions,
                                 'participants',v_old.participants,'status',v_old.status,'held_at',v_old.held_at,'metrics',v_old.metrics));
    update meeting_note set
      type_id=p_type, store_id=p_store, department_id=p_dept, title=p_title,
      held_at=coalesce(p_held_at, held_at), status=case when p_status='final' then 'final' else 'draft' end,
      answers=coalesce(p_answers,'{}'::jsonb), decisions=p_decisions,
      metrics=case when p_metrics is null or p_metrics='{}'::jsonb then v_old.metrics else p_metrics end,
      updated_at=now()
    where id=p_id returning id into v_id;
  else
    insert into meeting_note (tenant_id, type_id, store_id, department_id, title, held_at, status, answers, decisions, participants, metrics, created_by)
      values (current_tenant_id(), p_type, p_store, p_dept, p_title, coalesce(p_held_at,now()),
              case when p_status='final' then 'final' else 'draft' end,
              coalesce(p_answers,'{}'::jsonb), p_decisions, '[]'::jsonb, coalesce(p_metrics,'{}'::jsonb), current_person_id())
    returning id into v_id;
  end if;
  return v_id;
end $$;
revoke execute on function save_meeting_note(uuid,uuid,uuid,uuid,text,timestamptz,text,jsonb,text,jsonb,jsonb) from public, anon;
grant execute on function save_meeting_note(uuid,uuid,uuid,uuid,text,timestamptz,text,jsonb,text,jsonb,jsonb) to authenticated;

-- 3) やること→店舗タスク（ミーティングを書ける人なら作れる＝can_write_meeting を満たす）。
create or replace function add_meeting_todo(p_note uuid, p_text text, p_assignee uuid, p_due date)
returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare v_note meeting_note%rowtype; v_id uuid; v_comp uuid;
begin
  select * into v_note from meeting_note where id=p_note and tenant_id=current_tenant_id();
  if not found then raise exception 'シートが見つかりません'; end if;
  if v_note.store_id is null then raise exception '店のミーティングだけタスクにできます'; end if;
  if not can_write_meeting(v_note.type_id, v_note.store_id, v_note.department_id) then raise exception '権限がありません'; end if;
  if coalesce(btrim(p_text),'')='' then raise exception 'やることを入れてください'; end if;
  if p_assignee is not null and not is_employee_now(p_assignee) then
    -- 担当は店の人なら誰でも可（アルバイト含む）。is_employee_now でなくても所属していればOK。
    if not exists (select 1 from assignments a where a.person_id=p_assignee and a.store_id=v_note.store_id and a.end_on is null) then
      raise exception '担当はその店の人から選んでください';
    end if;
  end if;
  insert into tasks (tenant_id, kind, title, due_on, assignee_person_id, store_id, created_by, source_meeting_id)
    values (current_tenant_id(), 'store', btrim(p_text), p_due, p_assignee, v_note.store_id, current_person_id(), p_note)
    returning id into v_id;
  return v_id;
end $$;
revoke execute on function add_meeting_todo(uuid,text,uuid,date) from public, anon;
grant execute on function add_meeting_todo(uuid,text,uuid,date) to authenticated;

-- 4) 前回のやることの進み具合（同じ店・同じ種類の直近の確定シートのタスク）。
create or replace function meeting_prev_progress(p_store uuid, p_type uuid)
returns table(task_id uuid, title text, status text, due_on date, overdue boolean, assignee text, note_held timestamptz)
language sql stable security definer set search_path = public, pg_temp as $$
  with prev as (
    select id, held_at from meeting_note
    where tenant_id=current_tenant_id() and store_id=p_store and type_id=p_type and status='final'
    order by held_at desc limit 1
  )
  select t.id, t.title, t.status, t.due_on,
         (t.status<>'done' and t.due_on is not null and t.due_on < (now() at time zone 'Asia/Tokyo')::date),
         pe.display_name, p.held_at
  from prev p join tasks t on t.source_meeting_id = p.id
  left join people pe on pe.id = t.assignee_person_id
  where can_see_sales(p_store)
  order by t.status, t.due_on nulls last;
$$;
grant execute on function meeting_prev_progress(uuid, uuid) to authenticated;

-- 5) 営業後の「明日に引き継ぐこと」→ 翌日の営業前の上に。直近(過去36時間)の営業後(final)の handover。
create or replace function meeting_handover(p_store uuid)
returns table(held_at timestamptz, handover text)
language sql stable security definer set search_path = public, pg_temp as $$
  select mn.held_at, mn.answers->>'handover'
  from meeting_note mn join meeting_type mt on mt.id=mn.type_id
  where mn.tenant_id=current_tenant_id() and mn.store_id=p_store and mt.code='post_shift'
    and mn.status='final' and can_see_sales(p_store)
    and coalesce(nullif(btrim(mn.answers->>'handover'),''),'') <> ''
    and mn.held_at >= now() - interval '36 hours'
  order by mn.held_at desc limit 1;
$$;
grant execute on function meeting_handover(uuid) to authenticated;

-- 6) 前回の内容を呼び出す（同じ店・同じ種類の直近の確定シートの答え）。
create or replace function meeting_prev_answers(p_store uuid, p_type uuid)
returns jsonb language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(answers,'{}'::jsonb) from meeting_note
  where tenant_id=current_tenant_id() and store_id=p_store and type_id=p_type and status='final'
    and can_view_meeting_note(store_id, department_id, type_id)
  order by held_at desc limit 1;
$$;
grant execute on function meeting_prev_answers(uuid, uuid) to authenticated;

-- 7) コメント（本部・SV・マネージャー）＋ 書いた人に通知（受信箱）。
create table if not exists meeting_note_comment (
  id         uuid primary key default gen_random_uuid(),
  tenant_id  uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  note_id    uuid not null references meeting_note(id) on delete cascade,
  body       text not null,
  author_person_id uuid references people(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists idx_mncomment on meeting_note_comment (tenant_id, note_id, created_at);
alter table meeting_note_comment enable row level security;
drop policy if exists mnc_sel on meeting_note_comment;
create policy mnc_sel on meeting_note_comment for select to authenticated
  using (tenant_id=current_tenant_id()
     and exists (select 1 from meeting_note mn where mn.id=note_id and can_view_meeting_note(mn.store_id, mn.department_id, mn.type_id)));

-- コメントできるのは 本部・SV・マネージャー（my_access_level>=5）
create or replace function add_meeting_comment(p_note uuid, p_body text)
returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare v_note meeting_note%rowtype; v_id uuid;
begin
  if my_access_level() < 5 then raise exception 'コメントできるのは本部・SV・マネージャーだけです'; end if;
  select * into v_note from meeting_note where id=p_note and tenant_id=current_tenant_id();
  if not found then raise exception 'シートが見つかりません'; end if;
  if coalesce(btrim(p_body),'')='' then raise exception 'コメントを入れてください'; end if;

  insert into meeting_note_comment (tenant_id, note_id, body, author_person_id)
    values (current_tenant_id(), p_note, btrim(p_body), current_person_id()) returning id into v_id;

  -- 書いた人に通知（受信箱）。自分のコメントには通知しない。アルバイトは書けない人なので対象外。
  if v_note.created_by is not null and v_note.created_by <> current_person_id() then
    insert into notification_log (tenant_id, person_id, type, ref, title, body)
      values (current_tenant_id(), v_note.created_by, 'meeting_comment', v_id::text,
              'ミーティングにコメント', 'あなたのミーティングシートにコメントがつきました')
    on conflict (person_id, type, ref) do nothing;
  end if;
  return v_id;
end $$;
revoke execute on function add_meeting_comment(uuid,text) from public, anon;
grant execute on function add_meeting_comment(uuid,text) to authenticated;

-- 受信箱のバッジに meeting_comment を足す
create or replace function notif_badge_types()
returns text[] language sql immutable set search_path = public, pg_temp as $$
  select array['notice','task_due','report_comment','meeting_comment']::text[];
$$;

-- 8) 記入済み/まだ（全店一覧の印）。今日の営業前/営業後、今月の店舗ミーティング。見られる店だけ。
create or replace function store_meeting_status(p_date date)
returns table(store_id uuid, pre_done boolean, post_done boolean, month_store_done boolean)
language sql stable security definer set search_path = public, pg_temp as $$
  select st.id,
    exists (select 1 from meeting_note mn join meeting_type mt on mt.id=mn.type_id
            where mn.store_id=st.id and mt.code='pre_shift' and mn.status='final'
              and (mn.held_at at time zone 'Asia/Tokyo')::date = p_date),
    exists (select 1 from meeting_note mn join meeting_type mt on mt.id=mn.type_id
            where mn.store_id=st.id and mt.code='post_shift' and mn.status='final'
              and (mn.held_at at time zone 'Asia/Tokyo')::date = p_date),
    exists (select 1 from meeting_note mn join meeting_type mt on mt.id=mn.type_id
            where mn.store_id=st.id and mt.code='store_meeting' and mn.status='final'
              and date_trunc('month',(mn.held_at at time zone 'Asia/Tokyo')::date) = date_trunc('month', p_date))
  from stores st
  where st.tenant_id=current_acting_tenant_id() and st.status<>'closed' and can_see_sales(st.id);
$$;
grant execute on function store_meeting_status(date) to authenticated;

-- 9) 既定のひな形に入れ直す（本部）。項目に型(type)を付ける。本物の店名は書かない。
--    type: short(短文)/long(長文)/select(選択)/money(金額)/todo(やること)/auto(自動の数字)
create or replace function reset_meeting_templates()
returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not is_mas() then raise exception '本部だけが入れ直せます'; end if;

  perform set_meeting_type('pre_shift','営業前ミーティング',1,'topdreamer','all',
    jsonb_build_array(
      jsonb_build_object('key','auto_pre','label','今の数字','type','auto','metrics', jsonb_build_array('y_sales','m_forecast','m_budget_rate','m_needed_daily')),
      jsonb_build_object('key','goal','label','今日の目標売上','type','money','default_metric','m_needed_daily'),
      jsonb_build_object('key','focus','label','今日いちばん意識すること','type','short'),
      jsonb_build_object('key','reservation','label','予約・団体・注意点','type','long'),
      jsonb_build_object('key','share','label','共有すること','type','long')
    ), true);

  perform set_meeting_type('post_shift','営業後ミーティング',2,'topdreamer','all',
    jsonb_build_array(
      jsonb_build_object('key','goal_hit','label','今日の目標に届いたか','type','select','options', jsonb_build_array('届いた','届かなかった')),
      jsonb_build_object('key','goal_note','label','ひとこと','type','short'),
      jsonb_build_object('key','good','label','良かったこと（チームとして）','type','long'),
      jsonb_build_object('key','fix','label','直すこと（チームとして）','type','long'),
      jsonb_build_object('key','handover','label','明日に引き継ぐこと','type','long')
    ), true);

  perform set_meeting_type('store_meeting','店舗ミーティング（月1）',3,'staff','decisions',
    jsonb_build_array(
      jsonb_build_object('key','auto_month','label','先月の数字','type','auto','metrics', jsonb_build_array('l_actual','l_budget_rate','l_prevyear_rate','l_guests','l_aov','l_turnover_rate')),
      jsonb_build_object('key','review','label','先月の振り返り（良かったこと／課題）','type','long'),
      jsonb_build_object('key','theme','label','今月の目標とテーマ','type','long'),
      jsonb_build_object('key','todo','label','取り組み（3つまで）','type','todo'),
      jsonb_build_object('key','people','label','人のこと（採用・育成）','type','long'),
      jsonb_build_object('key','to_hq','label','本部への相談','type','long')
    ), true);
end $$;
revoke execute on function reset_meeting_templates() from public, anon;
grant execute on function reset_meeting_templates() to authenticated;


-- ===== 20261215090000_budget_avg_spend.sql =====
-- DO'reS 予算管理：客単価（予算）を足して客数を自動計算。代表決定 2026-12-14。
--  ・客数 ＝ 売上予算 ÷ 客単価（四捨五入）。客単価を入れたら客数が出る。
--  ・客数を手で直したら客単価を逆算（売上 ÷ 客数）。どちらを手入力したかを guests_mode に残す。
--  ・既存の guests_budget はそのまま使う。日割り客数は「日割り売上 ÷ 客単価」で読み側が計算。

alter table store_budget add column if not exists avg_spend_budget numeric;                 -- 客単価（予算）
alter table store_budget add column if not exists guests_mode text;                         -- 'by_aov'(客単価優先) / 'by_guests'(客数優先)

-- save_budget_admin に 客単価・モード を足す（引数が増えるので作り直す）
drop function if exists save_budget_admin(uuid,date,numeric,numeric,numeric,numeric,integer,boolean);
create function save_budget_admin(
  p_store uuid, p_month date, p_sales numeric, p_profit numeric, p_cost_rate numeric, p_labor_rate numeric,
  p_guests integer, p_avg_spend numeric, p_guests_mode text default 'by_aov', p_full_rebuild boolean default false
) returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_tenant uuid := current_tenant_id();
  v_start date := date_trunc('month', p_month)::date;
  v_old record; v_changed int := 0;
  v_cost numeric; v_labor numeric;
  v_guests integer := p_guests; v_aov numeric := p_avg_spend; v_mode text := coalesce(p_guests_mode,'by_aov');
begin
  if not can_edit_budget(p_store) then raise exception '権限がありません'; end if;
  if not exists (select 1 from stores where id = p_store and tenant_id = v_tenant) then raise exception 'その店は見つかりません'; end if;

  -- 客数と客単価は片方から計算（手入力した方を正とする）
  if v_mode = 'by_guests' then
    if p_sales is not null and coalesce(v_guests,0) > 0 then v_aov := round(p_sales / v_guests);
    else v_aov := p_avg_spend; end if;
  else -- by_aov
    if p_sales is not null and coalesce(v_aov,0) > 0 then v_guests := round(p_sales / v_aov);
    else v_guests := p_guests; end if;
  end if;

  v_cost  := case when p_sales is not null and p_cost_rate  is not null then round(p_sales * p_cost_rate)  else null end;
  v_labor := case when p_sales is not null and p_labor_rate is not null then round(p_sales * p_labor_rate) else null end;

  select sales_budget, operating_profit_budget, cost_budget, labor_budget, guests_budget, avg_spend_budget
    into v_old from store_budget where tenant_id = v_tenant and store_id = p_store and month = v_start;

  if coalesce(v_old.sales_budget, -1) is distinct from coalesce(p_sales, -1) then
    insert into budget_change_log (tenant_id, store_id, month, field, old_value, new_value, changed_by)
      values (v_tenant, p_store, v_start, '売上予算', v_old.sales_budget, p_sales, current_person_id()); v_changed := v_changed + 1; end if;
  if coalesce(v_old.cost_budget, -1) is distinct from coalesce(v_cost, -1) then
    insert into budget_change_log (tenant_id, store_id, month, field, old_value, new_value, changed_by)
      values (v_tenant, p_store, v_start, '原価予算', v_old.cost_budget, v_cost, current_person_id()); v_changed := v_changed + 1; end if;
  if coalesce(v_old.labor_budget, -1) is distinct from coalesce(v_labor, -1) then
    insert into budget_change_log (tenant_id, store_id, month, field, old_value, new_value, changed_by)
      values (v_tenant, p_store, v_start, '人件費予算', v_old.labor_budget, v_labor, current_person_id()); v_changed := v_changed + 1; end if;
  if coalesce(v_old.operating_profit_budget, -1) is distinct from coalesce(p_profit, -1) then
    insert into budget_change_log (tenant_id, store_id, month, field, old_value, new_value, changed_by)
      values (v_tenant, p_store, v_start, '営業利益予算', v_old.operating_profit_budget, p_profit, current_person_id()); v_changed := v_changed + 1; end if;
  if coalesce(v_old.guests_budget, -1) is distinct from coalesce(v_guests, -1) then
    insert into budget_change_log (tenant_id, store_id, month, field, old_value, new_value, changed_by)
      values (v_tenant, p_store, v_start, '客数予算', v_old.guests_budget, v_guests, current_person_id()); v_changed := v_changed + 1; end if;
  if coalesce(v_old.avg_spend_budget, -1) is distinct from coalesce(v_aov, -1) then
    insert into budget_change_log (tenant_id, store_id, month, field, old_value, new_value, changed_by)
      values (v_tenant, p_store, v_start, '客単価予算', v_old.avg_spend_budget, v_aov, current_person_id()); v_changed := v_changed + 1; end if;

  if p_full_rebuild then
    update store_budget_daily set is_edited = false, is_closed = false
      where tenant_id = v_tenant and store_id = p_store
        and business_date >= v_start and business_date < (v_start + interval '1 month');
  end if;

  insert into store_budget (tenant_id, store_id, month, sales_budget, operating_profit_budget, cost_budget, labor_budget, budget_cost_rate, guests_budget, avg_spend_budget, guests_mode, updated_by)
    values (v_tenant, p_store, v_start, p_sales, p_profit, v_cost, v_labor, p_cost_rate, v_guests, v_aov, v_mode, current_person_id())
  on conflict (tenant_id, store_id, month) do update set
    sales_budget=excluded.sales_budget, operating_profit_budget=excluded.operating_profit_budget,
    cost_budget=excluded.cost_budget, labor_budget=excluded.labor_budget, budget_cost_rate=excluded.budget_cost_rate,
    guests_budget=excluded.guests_budget, avg_spend_budget=excluded.avg_spend_budget, guests_mode=excluded.guests_mode,
    updated_by=excluded.updated_by, updated_at=now();
  perform rebuild_budget_daily(p_store, v_start);

  return jsonb_build_object('changed', v_changed, 'guests', v_guests, 'avg_spend', v_aov);
end $$;
revoke execute on function save_budget_admin(uuid,date,numeric,numeric,numeric,numeric,integer,numeric,text,boolean) from public, anon;
grant execute on function save_budget_admin(uuid,date,numeric,numeric,numeric,numeric,integer,numeric,text,boolean) to authenticated;

-- ミーティングの「今の数字」で客数・客単価の予算比も見られるように（keyを足すだけ）
create or replace function meeting_metrics(p_store uuid, p_asof date)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  v_y date := p_asof - 1;
  v_ms date := date_trunc('month', p_asof)::date;
  v_lm date := (date_trunc('month', p_asof) - interval '1 month')::date;
  v_lme date := (date_trunc('month', p_asof) - interval '1 day')::date;
  v_lpy_s date := (v_lm - interval '1 year')::date; v_lpy_e date := (v_lme - interval '1 year')::date;
  f record;
  v_ys numeric; v_yg int;
  v_la numeric; v_lb numeric; v_lpy numeric; v_lg int;
  v_den_e int; v_lv_e int; v_den_p int; v_lv_p int; v_den int; v_lv int;
  v_gb int; v_ab numeric;
begin
  if not can_see_sales(p_store) then return jsonb_build_object('visible', false); end if;

  select net_sales, guests into v_ys, v_yg from store_daily_sales where store_id=p_store and business_date=v_y;
  select * into f from store_sales_forecast(p_store, v_ms);
  select guests_budget, avg_spend_budget into v_gb, v_ab from store_budget where store_id=p_store and store_budget.month=v_ms;

  select coalesce(sum(net_sales),0), coalesce(sum(guests),0) into v_la, v_lg
    from store_daily_sales where store_id=p_store and business_date between v_lm and v_lme;
  select sales_budget into v_lb from store_budget where store_id=p_store and store_budget.month=v_lm;
  select coalesce(sum(net_sales),0) into v_lpy
    from store_daily_sales where store_id=p_store and business_date between v_lpy_s and v_lpy_e;
  select denom, leavers into v_den_e, v_lv_e from turnover_at(p_store, v_lm, 'employee');
  select denom, leavers into v_den_p, v_lv_p from turnover_at(p_store, v_lm, 'part_time');
  v_den := coalesce(v_den_e,0)+coalesce(v_den_p,0); v_lv := coalesce(v_lv_e,0)+coalesce(v_lv_p,0);

  return jsonb_build_object(
    'visible', true,
    'y_date', v_y, 'y_sales', v_ys, 'y_guests', v_yg,
    'y_aov', case when coalesce(v_yg,0)>0 then round(v_ys/v_yg) else null end,
    'm_actual', f.actual_sales, 'm_forecast', f.forecast_sales,
    'm_budget_rate', case when coalesce(f.budget,0)>0 then round((f.forecast_sales/f.budget)*100) else null end,
    'm_needed_daily', nullif(f.needed_daily,0), 'm_through', f.through_date,
    'm_guests', f.forecast_guests, 'm_aov', f.forecast_aov,
    'm_guest_budget_rate', case when coalesce(v_gb,0)>0 and f.forecast_guests is not null then round((f.forecast_guests/v_gb)*100) else null end,
    'm_aov_budget_rate',  case when coalesce(v_ab,0)>0 and f.forecast_aov is not null   then round((f.forecast_aov/v_ab)*100) else null end,
    'l_month', to_char(v_lm,'YYYY-MM'),
    'l_actual', v_la,
    'l_budget_rate', case when coalesce(v_lb,0)>0 then round((v_la/v_lb)*100) else null end,
    'l_prevyear_rate', case when coalesce(v_lpy,0)>0 then round((v_la/v_lpy)*100) else null end,
    'l_guests', v_lg, 'l_aov', case when coalesce(v_lg,0)>0 then round(v_la/v_lg) else null end,
    'l_turnover_rate', case when v_den>0 then round((v_lv::numeric/v_den)*100,1) else null end
  );
end $$;
grant execute on function meeting_metrics(uuid, date) to authenticated;


-- ===== 20261215100000_labor_sim.sql =====
-- DO'reS 人時売上シミュレーター v1（土台：置き場・店の設定・計算エンジン・機能登録）。代表決定 2026-12-14〜15。
--  計算ルールはポータル(GAS)の人件費シミュレーターを正とする：
--   深夜割増 1.25（22:00-翌5:00）／24時こえOK（26:00=1560分）／15分単位／休憩6h超で60分（シフトの空きが足りれば引かない=中抜け）
--   同じ人の重なりは二重に数えない／社員費＝月給×人数×係数÷営業日数（1日割り・フラット）。個人の時給は持たない。
--  結果は store_labor_daily（総労働時間・人件費）に入れ、売上管理・全店一覧の人時売上はここから出す。

-- store_labor_daily に人件費を足す（売上管理で用意済み・総労働時間はある）
alter table store_labor_daily add column if not exists labor_cost numeric;

-- 1) 機能を登録（お店と数字・段階=開発中。新機能トリガで全社 hidden＝yellowも出さない）
insert into features (key, name, description, stage, layer, current_version, sort_order, category, parent_key, requires_key) values
  ('labor_sim','人時売上シミュレーター','シフトと売上から人時売上・総労働時間・人件費・人件費率を出す','developing','FUTURE','v1.0',240,'store',null,null)
on conflict (key) do update set name=excluded.name, description=excluded.description, category=excluded.category,
  layer=excluded.layer, parent_key=excluded.parent_key, requires_key=excluded.requires_key, sort_order=excluded.sort_order;

-- 2) 店の設定（本部・店長以上が直せる）。個人の給与は持たない。
create table if not exists labor_store_setting (
  tenant_id        uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  store_id         uuid primary key references stores(id) on delete cascade,
  part_wage_weekday numeric not null default 1100,  -- アルバイト平均時給（平日）
  part_wage_weekend numeric not null default 1200,  -- アルバイト平均時給（土日祝）
  night_mult        numeric not null default 1.25,  -- 深夜割増（22-5時）
  staff_monthly     numeric,                        -- 社員の平均月給
  staff_count       integer,                        -- 社員の人数
  staff_coef        numeric not null default 1.0,   -- 社員費係数
  part_coef         numeric not null default 1.0,   -- アルバイト費係数
  break_threshold_h numeric not null default 6,     -- この時間を超えたら休憩
  break_minutes     integer not null default 60,    -- 休憩（分）
  open_min          integer not null default 600,   -- 営業開始（分・10:00）
  close_min         integer not null default 1380,  -- 営業終了（分・23:00。翌日は+1440）
  biz_days          integer not null default 26,    -- 月の営業日数（社員費の1日割り用）
  updated_by        uuid references people(id) on delete set null,
  updated_at        timestamptz not null default now()
);
alter table labor_store_setting enable row level security;
drop policy if exists lss_sel on labor_store_setting;
create policy lss_sel on labor_store_setting for select to authenticated using (tenant_id=current_tenant_id() and can_see_sales(store_id));

create or replace function set_labor_store_setting(
  p_store uuid, p_wd numeric, p_we numeric, p_night numeric, p_staff_monthly numeric, p_staff_count integer,
  p_staff_coef numeric, p_part_coef numeric, p_break_h numeric, p_break_min integer, p_open integer, p_close integer, p_biz_days integer
) returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not can_manage_store_staff(p_store) then raise exception '設定を直せるのは店長以上・SV・本部だけです'; end if;
  insert into labor_store_setting (tenant_id, store_id, part_wage_weekday, part_wage_weekend, night_mult, staff_monthly, staff_count,
    staff_coef, part_coef, break_threshold_h, break_minutes, open_min, close_min, biz_days, updated_by)
    values (current_tenant_id(), p_store, coalesce(p_wd,1100), coalesce(p_we,1200), coalesce(p_night,1.25), p_staff_monthly, p_staff_count,
      coalesce(p_staff_coef,1.0), coalesce(p_part_coef,1.0), coalesce(p_break_h,6), coalesce(p_break_min,60),
      coalesce(p_open,600), coalesce(p_close,1380), coalesce(p_biz_days,26), current_person_id())
  on conflict (store_id) do update set
    part_wage_weekday=excluded.part_wage_weekday, part_wage_weekend=excluded.part_wage_weekend, night_mult=excluded.night_mult,
    staff_monthly=excluded.staff_monthly, staff_count=excluded.staff_count, staff_coef=excluded.staff_coef, part_coef=excluded.part_coef,
    break_threshold_h=excluded.break_threshold_h, break_minutes=excluded.break_minutes, open_min=excluded.open_min, close_min=excluded.close_min,
    biz_days=excluded.biz_days, updated_by=current_person_id(), updated_at=now();
end $$;
revoke execute on function set_labor_store_setting(uuid,numeric,numeric,numeric,numeric,integer,numeric,numeric,numeric,integer,integer,integer,integer) from public, anon;
grant execute on function set_labor_store_setting(uuid,numeric,numeric,numeric,numeric,integer,numeric,numeric,numeric,integer,integer,integer,integer) to authenticated;

-- 3) シフトの置き場（店×日）。中抜け＝1人が複数行。入れ方：rakushifu_paste / manual / 将来 dores_shift。
create table if not exists labor_plan (
  tenant_id     uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  store_id      uuid not null references stores(id) on delete restrict,
  business_date date not null,
  input_method  text not null default 'manual' check (input_method in ('manual','rakushifu_paste','dores_shift')),
  lines         jsonb not null default '[]'::jsonb,  -- [{person_id?,name,kind:part|staff|helpin,start,end,brk,position?,from_store?}]（start/endは分・24時超可）
  help_out      jsonb not null default '[]'::jsonb,  -- 外した他店ヘルプの記録
  sales_mode    text not null default 'target' check (sales_mode in ('target','budget','recent','actual','manual')),
  manual_sales  numeric,
  total_hours   numeric, labor_cost numeric, part_cost numeric, staff_cost numeric,
  warnings      jsonb not null default '[]'::jsonb,
  created_by    uuid references people(id) on delete set null,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  primary key (store_id, business_date)
);
alter table labor_plan enable row level security;
drop policy if exists lp_sel on labor_plan;
create policy lp_sel on labor_plan for select to authenticated using (tenant_id=current_tenant_id() and can_see_sales(store_id));

-- 4) 計算エンジン：シフト行から 総労働時間・人件費・警告 を出す（純計算・保存しない）。
create or replace function labor_compute(p_store uuid, p_date date, p_lines jsonb)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  s labor_store_setting%rowtype;
  v_weekend boolean; v_wage numeric;
  v_total_min numeric := 0; v_part_cost numeric := 0; v_staff_cost numeric := 0;
  v_warn jsonb := '[]'::jsonb;
  pk text; rec record;
begin
  select * into s from labor_store_setting where store_id = p_store;
  if not found then
    s.part_wage_weekday := 1100; s.part_wage_weekend := 1200; s.night_mult := 1.25;
    s.staff_coef := 1.0; s.part_coef := 1.0; s.break_threshold_h := 6; s.break_minutes := 60;
    s.staff_monthly := null; s.staff_count := null; s.biz_days := 26;
  end if;
  v_weekend := extract(dow from p_date)::int in (0,6) or exists (select 1 from holidays h where h.holiday_date = p_date);
  v_wage := (case when v_weekend then s.part_wage_weekend else s.part_wage_weekday end) * coalesce(s.part_coef,1.0);

  -- 人ごとに：勤務分(重なりは1回)・深夜分・休憩控除・重なり/休憩の警告
  for rec in
    with lines as (
      select row_number() over () rn,
             coalesce(l->>'person_id', l->>'name') as pkey,
             coalesce(l->>'name','') as nm,
             coalesce(l->>'kind','part') as kind,
             (l->>'start')::int as st, (l->>'end')::int as en
      from jsonb_array_elements(p_lines) l
    ),
    mins as ( -- 人ごとに覆っている「分」(重なり除去)
      select pkey, nm, kind, g as m
      from lines, generate_series(st, en - 1) g
    ),
    per as (
      select pkey, max(nm) nm, max(kind) kind,
             count(distinct m) worked,
             count(distinct m) filter (where (m % 1440) >= 1320 or (m % 1440) < 300) night,
             min(m) mn, max(m) mx,
             sum(case when true then 0 else 0 end) z
      from mins group by pkey
    ),
    raw as ( select pkey, sum(en-st) raw_min from lines group by pkey )
    select p.pkey, p.nm, p.kind, p.worked, p.night, p.mn, p.mx, r.raw_min
    from per p join raw r on r.pkey = p.pkey
  loop
    declare v_span int := rec.mx - rec.mn + 1; v_gap int; v_req int; v_taken int; v_deduct int; v_net numeric;
    begin
      v_gap := v_span - rec.worked;
      v_req := case when rec.worked > s.break_threshold_h*60 then s.break_minutes else 0 end;
      v_taken := least(v_gap, v_req);
      v_deduct := v_req - v_taken;      -- 空き(中抜け)で足りていれば引かない
      v_net := rec.worked - v_deduct;

      v_total_min := v_total_min + v_net;

      if rec.kind in ('part','helpin') then
        -- 通常分＋深夜割増分（深夜は休憩で減らさない簡便版）
        v_part_cost := v_part_cost + v_wage * (v_net/60.0) + v_wage * (coalesce(s.night_mult,1.25)-1) * (rec.night/60.0);
      end if;

      -- 警告：休憩が足りない（基準超なのに実質休憩0）／重なり（生の合計＞勤務分）
      if rec.worked > s.break_threshold_h*60 and v_deduct = 0 and v_gap < v_req then
        v_warn := v_warn || jsonb_build_object('person', rec.nm, 'type', 'break');
      end if;
      if rec.raw_min > rec.worked then
        v_warn := v_warn || jsonb_build_object('person', rec.nm, 'type', 'overlap');
      end if;
    end;
  end loop;

  -- 社員費（1日割り・フラット）
  if coalesce(s.staff_monthly,0) > 0 and coalesce(s.staff_count,0) > 0 and coalesce(s.biz_days,0) > 0 then
    v_staff_cost := round(s.staff_monthly * s.staff_count * coalesce(s.staff_coef,1.0) / s.biz_days);
  end if;
  v_part_cost := round(v_part_cost);

  return jsonb_build_object(
    'total_hours', round((v_total_min/60.0)::numeric, 2),
    'part_cost', v_part_cost, 'staff_cost', v_staff_cost, 'labor_cost', v_part_cost + v_staff_cost,
    'warnings', v_warn
  );
end $$;
grant execute on function labor_compute(uuid, date, jsonb) to authenticated;

-- 5) 売上 A/B/C/実際（日ごと）。A=目標 B=予算 C=直近4週同曜日平均 実際=ダイニー。
create or replace function labor_day_sales(p_store uuid, p_date date)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v_t numeric; v_b numeric; v_c numeric; v_a numeric; v_dow int;
begin
  if not can_see_sales(p_store) then return jsonb_build_object('visible', false); end if;
  select amount into v_t from store_target_daily where store_id=p_store and business_date=p_date;
  select amount into v_b from store_budget_daily where store_id=p_store and business_date=p_date;
  select net_sales into v_a from store_daily_sales where store_id=p_store and business_date=p_date;
  v_dow := case when exists (select 1 from holidays h where h.holiday_date=p_date) then 0 else extract(dow from p_date)::int end;
  select avg(net_sales) into v_c from (
    select net_sales from store_daily_sales s
    where s.store_id=p_store and s.business_date < p_date and s.net_sales is not null
      and (case when exists (select 1 from holidays h where h.holiday_date=s.business_date) then 0 else extract(dow from s.business_date)::int end) = v_dow
    order by s.business_date desc limit 4) q;
  return jsonb_build_object('visible', true, 'target', v_t, 'budget', v_b, 'recent', round(v_c), 'actual', v_a);
end $$;
grant execute on function labor_day_sales(uuid, date) to authenticated;

-- 6) 保存：計算して labor_plan に入れ、store_labor_daily（総労働時間・人件費）にも反映。
create or replace function save_labor_plan(
  p_store uuid, p_date date, p_lines jsonb, p_input_method text, p_help_out jsonb,
  p_sales_mode text, p_manual_sales numeric
) returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare v_calc jsonb;
begin
  if not can_manage_store_staff(p_store) then raise exception 'シフトを直せるのは店長以上・SV・本部だけです'; end if;
  v_calc := labor_compute(p_store, p_date, coalesce(p_lines,'[]'::jsonb));

  insert into labor_plan (tenant_id, store_id, business_date, input_method, lines, help_out, sales_mode, manual_sales,
    total_hours, labor_cost, part_cost, staff_cost, warnings, created_by)
    values (current_tenant_id(), p_store, p_date,
      coalesce(p_input_method,'manual'), coalesce(p_lines,'[]'::jsonb), coalesce(p_help_out,'[]'::jsonb),
      coalesce(p_sales_mode,'target'), p_manual_sales,
      (v_calc->>'total_hours')::numeric, (v_calc->>'labor_cost')::numeric, (v_calc->>'part_cost')::numeric, (v_calc->>'staff_cost')::numeric,
      v_calc->'warnings', current_person_id())
  on conflict (store_id, business_date) do update set
    input_method=excluded.input_method, lines=excluded.lines, help_out=excluded.help_out,
    sales_mode=excluded.sales_mode, manual_sales=excluded.manual_sales,
    total_hours=excluded.total_hours, labor_cost=excluded.labor_cost, part_cost=excluded.part_cost, staff_cost=excluded.staff_cost,
    warnings=excluded.warnings, updated_at=now();

  -- 売上管理の置き場へ（全店一覧の人時売上の元）
  insert into store_labor_daily (tenant_id, store_id, business_date, labor_hours, labor_cost)
    values (current_tenant_id(), p_store, p_date, (v_calc->>'total_hours')::numeric, (v_calc->>'labor_cost')::numeric)
  on conflict (store_id, business_date) do update set labor_hours=excluded.labor_hours, labor_cost=excluded.labor_cost, updated_at=now();

  return v_calc;
end $$;
revoke execute on function save_labor_plan(uuid,date,jsonb,text,jsonb,text,numeric) from public, anon;
grant execute on function save_labor_plan(uuid,date,jsonb,text,jsonb,text,numeric) to authenticated;


-- ===== 20261215110000_labor_name_map.sql =====
-- DO'reS 人時売上シミュ：らくしふの名前の対応（表示名→DO'reSの人）。一度決めたら覚える。代表決定 2026-12-15。
create table if not exists labor_name_map (
  tenant_id    uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  display_name text not null,                               -- らくしふの表示名
  person_id    uuid references people(id) on delete cascade, -- DO'reSの人（null=ヘルプ受入など紐づけない）
  updated_by   uuid references people(id) on delete set null,
  updated_at   timestamptz not null default now(),
  primary key (tenant_id, display_name)
);
alter table labor_name_map enable row level security;
drop policy if exists lnm_sel on labor_name_map;
create policy lnm_sel on labor_name_map for select to authenticated using (tenant_id = current_tenant_id() and is_employee_or_above());

create or replace function set_labor_name_map(p_display text, p_person uuid)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not is_employee_or_above() then raise exception '権限がありません'; end if;
  if coalesce(btrim(p_display),'')='' then raise exception '名前を入れてください'; end if;
  insert into labor_name_map (tenant_id, display_name, person_id, updated_by)
    values (current_tenant_id(), btrim(p_display), p_person, current_person_id())
  on conflict (tenant_id, display_name) do update set person_id=excluded.person_id, updated_by=current_person_id(), updated_at=now();
end $$;
revoke execute on function set_labor_name_map(text,uuid) from public, anon;
grant execute on function set_labor_name_map(text,uuid) to authenticated;


-- ===== 20261215120000_labor_sim_toplevel.sql =====
-- DO'reS 人時売上シミュ：labor_sim を「店舗ページの部品」から「独立した機能」に変える。代表決定 2026-12-15。
-- 理由：機能一覧（/apps）は parent_key のある機能を出さない（親の部品として扱う）ため、
--       parent_key='store_page' のままだと「使える」にしても機能一覧に出なかった。
--       人時売上シミュは自前の画面(/labor)を持つ独立機能なので、お店と数字(store)カテゴリの
--       トップレベル機能にする。店舗ページの入口ボタンは親不要になっても出る（componentAvailable）。
-- tenant_features の「使える(available)」状態はそのまま残る（key は変えないため）。
update features
   set parent_key = null,
       category   = 'store'
 where key = 'labor_sim';


-- ===== 20261215130000_bg_dim.sql =====
-- DO'reS: 「わたし」設定「背景のイラストを薄くする」。本人が自分でオン/オフできる。代表決定 2026-12-15。
-- オンのとき、どの画面でも背景イラストを暗くぼかして、文字・表・グラフを読みやすくする。
alter table public.people add column if not exists bg_dim boolean not null default false;
comment on column public.people.bg_dim is '背景のイラストを薄くする（本人設定）。true=全画面で背景を暗くぼかす。';

-- 本人が自分の設定だけを変える RPC（他人の設定は変えられない）。
create or replace function set_bg_dim(p_on boolean)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if current_person_id() is null then raise exception 'ログインが必要です'; end if;
  update public.people set bg_dim = coalesce(p_on, false) where id = current_person_id();
end $$;
revoke execute on function set_bg_dim(boolean) from public, anon;
grant execute on function set_bg_dim(boolean) to authenticated;


-- ===== 20261215140000_labor_setting_hq_only.sql =====
-- DO'reS 人時売上シミュ：店の設定（平均時給・社員の月給/人数・係数・休憩・営業時間）を直せるのは本部だけにする。
-- 店長・SV・マネージャーは見るだけ（SELECTのRLS lss_sel は can_see_sales のまま＝閲覧可）。代表決定 2026-12-15。
-- 直し＝SECURITY DEFINER 関数の判定を can_manage_store_staff（店長以上・SV・本部）→ is_mas（本部）に変更。
create or replace function set_labor_store_setting(
  p_store uuid, p_wd numeric, p_we numeric, p_night numeric, p_staff_monthly numeric, p_staff_count integer,
  p_staff_coef numeric, p_part_coef numeric, p_break_h numeric, p_break_min integer, p_open integer, p_close integer, p_biz_days integer
) returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not is_mas() then raise exception '店の設定を直せるのは本部だけです'; end if;
  insert into labor_store_setting (tenant_id, store_id, part_wage_weekday, part_wage_weekend, night_mult, staff_monthly, staff_count,
    staff_coef, part_coef, break_threshold_h, break_minutes, open_min, close_min, biz_days, updated_by)
    values (current_tenant_id(), p_store, coalesce(p_wd,1100), coalesce(p_we,1200), coalesce(p_night,1.25), p_staff_monthly, p_staff_count,
      coalesce(p_staff_coef,1.0), coalesce(p_part_coef,1.0), coalesce(p_break_h,6), coalesce(p_break_min,60),
      coalesce(p_open,600), coalesce(p_close,1380), coalesce(p_biz_days,26), current_person_id())
  on conflict (store_id) do update set
    part_wage_weekday=excluded.part_wage_weekday, part_wage_weekend=excluded.part_wage_weekend, night_mult=excluded.night_mult,
    staff_monthly=excluded.staff_monthly, staff_count=excluded.staff_count, staff_coef=excluded.staff_coef, part_coef=excluded.part_coef,
    break_threshold_h=excluded.break_threshold_h, break_minutes=excluded.break_minutes, open_min=excluded.open_min, close_min=excluded.close_min,
    biz_days=excluded.biz_days, updated_by=current_person_id(), updated_at=now();
end $$;
revoke execute on function set_labor_store_setting(uuid,numeric,numeric,numeric,numeric,integer,numeric,numeric,numeric,integer,integer,integer,integer) from public, anon;
grant execute on function set_labor_store_setting(uuid,numeric,numeric,numeric,numeric,integer,numeric,numeric,numeric,integer,integer,integer,integer) to authenticated;


-- ===== 20261215150000_labor_compute_gid.sql =====
-- DO'reS 人時売上シミュ：重なり・休憩の判定を「名前」ではなく「行（gid＝人ID/行ID）」単位にする。代表決定 2026-12-15。
-- これまで coalesce(person_id, name) でまとめていたため、「名前なし」の行どうしが同じ人に合体し、
-- 勤務分の重複除去や重なり警告が誤っていた。lines の各要素に入れた gid でまとめる（無ければ従来どおり person_id→name）。
create or replace function labor_compute(p_store uuid, p_date date, p_lines jsonb)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  s labor_store_setting%rowtype;
  v_weekend boolean; v_wage numeric;
  v_total_min numeric := 0; v_part_cost numeric := 0; v_staff_cost numeric := 0;
  v_warn jsonb := '[]'::jsonb;
  rec record;
begin
  select * into s from labor_store_setting where store_id = p_store;
  if not found then
    s.part_wage_weekday := 1100; s.part_wage_weekend := 1200; s.night_mult := 1.25;
    s.staff_coef := 1.0; s.part_coef := 1.0; s.break_threshold_h := 6; s.break_minutes := 60;
    s.staff_monthly := null; s.staff_count := null; s.biz_days := 26;
  end if;
  v_weekend := extract(dow from p_date)::int in (0,6) or exists (select 1 from holidays h where h.holiday_date = p_date);
  v_wage := (case when v_weekend then s.part_wage_weekend else s.part_wage_weekday end) * coalesce(s.part_coef,1.0);

  -- 行(gid)ごとに：勤務分(重なりは1回)・深夜分・休憩控除・重なり/休憩の警告
  for rec in
    with lines as (
      select coalesce(l->>'gid', l->>'person_id', l->>'name') as pkey,
             coalesce(l->>'name','') as nm,
             coalesce(l->>'kind','part') as kind,
             (l->>'start')::int as st, (l->>'end')::int as en
      from jsonb_array_elements(p_lines) l
    ),
    mins as ( -- gidごとに覆っている「分」(重なり除去)
      select pkey, g as m
      from lines, generate_series(st, en - 1) g
    ),
    per as (
      select pkey, count(distinct m) worked,
             count(distinct m) filter (where (m % 1440) >= 1320 or (m % 1440) < 300) night,
             min(m) mn, max(m) mx
      from mins group by pkey
    ),
    raw as ( select pkey, max(nm) nm, max(kind) kind, sum(en-st) raw_min from lines group by pkey )
    select p.pkey, r.nm, r.kind, p.worked, p.night, p.mn, p.mx, r.raw_min
    from per p join raw r on r.pkey = p.pkey
  loop
    declare v_span int := rec.mx - rec.mn + 1; v_gap int; v_req int; v_taken int; v_deduct int; v_net numeric;
    begin
      v_gap := v_span - rec.worked;
      v_req := case when rec.worked > s.break_threshold_h*60 then s.break_minutes else 0 end;
      v_taken := least(v_gap, v_req);
      v_deduct := v_req - v_taken;      -- 空き(中抜け)で足りていれば引かない
      v_net := rec.worked - v_deduct;

      v_total_min := v_total_min + v_net;

      if rec.kind in ('part','helpin') then
        v_part_cost := v_part_cost + v_wage * (v_net/60.0) + v_wage * (coalesce(s.night_mult,1.25)-1) * (rec.night/60.0);
      end if;

      if rec.worked > s.break_threshold_h*60 and v_deduct = 0 and v_gap < v_req then
        v_warn := v_warn || jsonb_build_object('person', rec.nm, 'gid', rec.pkey, 'type', 'break');
      end if;
      if rec.raw_min > rec.worked then
        v_warn := v_warn || jsonb_build_object('person', rec.nm, 'gid', rec.pkey, 'type', 'overlap');
      end if;
    end;
  end loop;

  if coalesce(s.staff_monthly,0) > 0 and coalesce(s.staff_count,0) > 0 and coalesce(s.biz_days,0) > 0 then
    v_staff_cost := round(s.staff_monthly * s.staff_count * coalesce(s.staff_coef,1.0) / s.biz_days);
  end if;
  v_part_cost := round(v_part_cost);

  return jsonb_build_object(
    'total_hours', round((v_total_min/60.0)::numeric, 2),
    'part_cost', v_part_cost, 'staff_cost', v_staff_cost, 'labor_cost', v_part_cost + v_staff_cost,
    'warnings', v_warn
  );
end $$;
grant execute on function labor_compute(uuid, date, jsonb) to authenticated;


-- ===== 20261215160000_labor_wage_history.sql =====
-- DO'reS 人時売上シミュ：アルバイトの平均時給を「適用開始日つきの履歴」にする。区分＝DOS共通、値＝会社/店ごと。代表決定 2026-12-15。
--  ・時給＝(適用開始日, 平日, 土日祝) の組。店ごとに何件でも。計算はその日に有効な時給（その日以前で一番新しい開始日）を使う。
--  ・過去の日の計算は、前の時給のまま変わらない。変えられるのは本部だけ。履歴は消さず残す（直した記録も labor_wage_log に残す）。

-- 1) 時給の履歴
create table if not exists labor_wage (
  tenant_id         uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  store_id          uuid not null references stores(id) on delete cascade,
  effective_from    date not null,                 -- 適用開始日（この日から有効）
  part_wage_weekday numeric not null,              -- 平日の平均時給
  part_wage_weekend numeric not null,              -- 土日祝の平均時給
  created_by        uuid references people(id) on delete set null,
  created_at        timestamptz not null default now(),
  updated_by        uuid references people(id) on delete set null,
  updated_at        timestamptz not null default now(),
  primary key (store_id, effective_from)
);
alter table labor_wage enable row level security;
drop policy if exists lw_sel on labor_wage;
create policy lw_sel on labor_wage for select to authenticated using (tenant_id = current_tenant_id() and can_see_sales(store_id));

-- 2) 時給の変更記録（足す・直す・消す）
create table if not exists labor_wage_log (
  id             bigint generated always as identity primary key,
  tenant_id      uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  store_id       uuid not null references stores(id) on delete cascade,
  effective_from date not null,
  action         text not null check (action in ('insert','update','delete')),
  old_weekday numeric, old_weekend numeric, new_weekday numeric, new_weekend numeric,
  changed_by     uuid references people(id) on delete set null,
  changed_at     timestamptz not null default now()
);
alter table labor_wage_log enable row level security;
drop policy if exists lwlog_sel on labor_wage_log;
create policy lwlog_sel on labor_wage_log for select to authenticated using (tenant_id = current_tenant_id() and (is_mas() or can_see_sales(store_id)));

-- 3) 既存の時給（labor_store_setting）を履歴の初期値として引き継ぐ（はるか昔の開始日で1件）。
--    これで「今までの時給」はそのまま・過去の日も変わらない。
insert into labor_wage (tenant_id, store_id, effective_from, part_wage_weekday, part_wage_weekend, created_by)
  select s.tenant_id, s.store_id, date '2000-01-01', s.part_wage_weekday, s.part_wage_weekend, s.updated_by
  from labor_store_setting s
  on conflict (store_id, effective_from) do nothing;

-- 4) 1店の時給を足す/直す（本部だけ）。開始日が同じなら上書き。変更はログに残す。
create or replace function set_labor_wage(p_store uuid, p_effective date, p_weekday numeric, p_weekend numeric)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare v_old_wd numeric; v_old_we numeric; v_found boolean;
begin
  if not is_mas() then raise exception '時給を変えられるのは本部だけです'; end if;
  if p_effective is null then raise exception '適用開始日を入れてください'; end if;
  if coalesce(p_weekday,0) <= 0 or coalesce(p_weekend,0) <= 0 then raise exception '平日・土日祝の時給を入れてください'; end if;
  if not exists (select 1 from stores where id = p_store and tenant_id = current_tenant_id()) then raise exception 'その店は見つかりません'; end if;

  select part_wage_weekday, part_wage_weekend into v_old_wd, v_old_we from labor_wage where store_id = p_store and effective_from = p_effective;
  v_found := found;
  insert into labor_wage (tenant_id, store_id, effective_from, part_wage_weekday, part_wage_weekend, created_by, updated_by)
    values (current_tenant_id(), p_store, p_effective, p_weekday, p_weekend, current_person_id(), current_person_id())
  on conflict (store_id, effective_from) do update set
    part_wage_weekday = excluded.part_wage_weekday, part_wage_weekend = excluded.part_wage_weekend,
    updated_by = current_person_id(), updated_at = now();

  insert into labor_wage_log (tenant_id, store_id, effective_from, action, old_weekday, old_weekend, new_weekday, new_weekend, changed_by)
    values (current_tenant_id(), p_store, p_effective, case when v_found then 'update' else 'insert' end,
            v_old_wd, v_old_we, p_weekday, p_weekend, current_person_id());
end $$;
revoke execute on function set_labor_wage(uuid,date,numeric,numeric) from public, anon;
grant execute on function set_labor_wage(uuid,date,numeric,numeric) to authenticated;

-- 5) 全店まとめて登録（本部だけ）。会社の全店に同じ開始日・時給を入れる（店ごとの上書きは set_labor_wage で）。
create or replace function set_labor_wage_all(p_effective date, p_weekday numeric, p_weekend numeric)
returns integer language plpgsql security definer set search_path = public, pg_temp as $$
declare r record; v_n integer := 0;
begin
  if not is_mas() then raise exception '時給を変えられるのは本部だけです'; end if;
  for r in select id from stores where tenant_id = current_tenant_id() loop
    perform set_labor_wage(r.id, p_effective, p_weekday, p_weekend);
    v_n := v_n + 1;
  end loop;
  return v_n;
end $$;
revoke execute on function set_labor_wage_all(date,numeric,numeric) from public, anon;
grant execute on function set_labor_wage_all(date,numeric,numeric) to authenticated;

-- 6) 時給を消す（本部だけ・未来の開始日だけ）。履歴は残す方針なので、過去・当日は消せない。消した記録はログに残す。
create or replace function delete_labor_wage(p_store uuid, p_effective date)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare v_wd numeric; v_we numeric; v_today date := (now() at time zone 'Asia/Tokyo')::date;
begin
  if not is_mas() then raise exception '時給を変えられるのは本部だけです'; end if;
  if p_effective <= v_today then raise exception '消せるのは未来の開始日の時給だけです'; end if;
  select part_wage_weekday, part_wage_weekend into v_wd, v_we from labor_wage where store_id = p_store and effective_from = p_effective;
  if not found then return; end if;
  delete from labor_wage where store_id = p_store and effective_from = p_effective;
  insert into labor_wage_log (tenant_id, store_id, effective_from, action, old_weekday, old_weekend, changed_by)
    values (current_tenant_id(), p_store, p_effective, 'delete', v_wd, v_we, current_person_id());
end $$;
revoke execute on function delete_labor_wage(uuid,date) from public, anon;
grant execute on function delete_labor_wage(uuid,date) to authenticated;

-- 7) labor_compute：時給はその日に有効な履歴（effective_from <= 日付の最新）を使う。無ければ labor_store_setting→既定。
create or replace function labor_compute(p_store uuid, p_date date, p_lines jsonb)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  s labor_store_setting%rowtype;
  v_weekend boolean; v_wage numeric; v_wd numeric; v_we numeric;
  v_total_min numeric := 0; v_part_cost numeric := 0; v_staff_cost numeric := 0;
  v_warn jsonb := '[]'::jsonb;
  rec record;
begin
  select * into s from labor_store_setting where store_id = p_store;
  if not found then
    s.part_wage_weekday := 1100; s.part_wage_weekend := 1200; s.night_mult := 1.25;
    s.staff_coef := 1.0; s.part_coef := 1.0; s.break_threshold_h := 6; s.break_minutes := 60;
    s.staff_monthly := null; s.staff_count := null; s.biz_days := 26;
  end if;
  v_weekend := extract(dow from p_date)::int in (0,6) or exists (select 1 from holidays h where h.holiday_date = p_date);

  -- その日に有効な時給（履歴）→無ければ設定→既定
  select part_wage_weekday, part_wage_weekend into v_wd, v_we
    from labor_wage where store_id = p_store and effective_from <= p_date
    order by effective_from desc limit 1;
  if not found then v_wd := coalesce(s.part_wage_weekday, 1100); v_we := coalesce(s.part_wage_weekend, 1200); end if;
  v_wage := (case when v_weekend then v_we else v_wd end) * coalesce(s.part_coef, 1.0);

  for rec in
    with lines as (
      select coalesce(l->>'gid', l->>'person_id', l->>'name') as pkey,
             coalesce(l->>'name','') as nm, coalesce(l->>'kind','part') as kind,
             (l->>'start')::int as st, (l->>'end')::int as en
      from jsonb_array_elements(p_lines) l
    ),
    mins as ( select pkey, g as m from lines, generate_series(st, en - 1) g ),
    per as (
      select pkey, count(distinct m) worked,
             count(distinct m) filter (where (m % 1440) >= 1320 or (m % 1440) < 300) night,
             min(m) mn, max(m) mx
      from mins group by pkey
    ),
    raw as ( select pkey, max(nm) nm, max(kind) kind, sum(en-st) raw_min from lines group by pkey )
    select p.pkey, r.nm, r.kind, p.worked, p.night, p.mn, p.mx, r.raw_min
    from per p join raw r on r.pkey = p.pkey
  loop
    declare v_span int := rec.mx - rec.mn + 1; v_gap int; v_req int; v_taken int; v_deduct int; v_net numeric;
    begin
      v_gap := v_span - rec.worked;
      v_req := case when rec.worked > s.break_threshold_h*60 then s.break_minutes else 0 end;
      v_taken := least(v_gap, v_req);
      v_deduct := v_req - v_taken;
      v_net := rec.worked - v_deduct;
      v_total_min := v_total_min + v_net;
      if rec.kind in ('part','helpin') then
        v_part_cost := v_part_cost + v_wage * (v_net/60.0) + v_wage * (coalesce(s.night_mult,1.25)-1) * (rec.night/60.0);
      end if;
      if rec.worked > s.break_threshold_h*60 and v_deduct = 0 and v_gap < v_req then
        v_warn := v_warn || jsonb_build_object('person', rec.nm, 'gid', rec.pkey, 'type', 'break');
      end if;
      if rec.raw_min > rec.worked then
        v_warn := v_warn || jsonb_build_object('person', rec.nm, 'gid', rec.pkey, 'type', 'overlap');
      end if;
    end;
  end loop;

  if coalesce(s.staff_monthly,0) > 0 and coalesce(s.staff_count,0) > 0 and coalesce(s.biz_days,0) > 0 then
    v_staff_cost := round(s.staff_monthly * s.staff_count * coalesce(s.staff_coef,1.0) / s.biz_days);
  end if;
  v_part_cost := round(v_part_cost);

  return jsonb_build_object(
    'total_hours', round((v_total_min/60.0)::numeric, 2),
    'part_cost', v_part_cost, 'staff_cost', v_staff_cost, 'labor_cost', v_part_cost + v_staff_cost,
    'warnings', v_warn, 'wage_weekday', v_wd, 'wage_weekend', v_we
  );
end $$;
grant execute on function labor_compute(uuid, date, jsonb) to authenticated;


-- ===== 20261216090000_pl_statement_v2.sql =====
-- DO'reS PL帳票v2：科目マスタを見本(yellow表参道 2026年11月)に合わせる／総労働時間の実績列／「PL」機能の登録。代表 2026-12-16。
-- 区分：DOS共通。科目の並び・名前は会社ごとの設定(YOS)。ここでは既定(yellow=tenant 0000ffff-…1)を見本に合わせる。
do $$
declare Y uuid := '0000ffff-0000-0000-0000-000000000001';
begin
  -- 1) 電気代・ガス代・水道代をそれぞれ分ける（旧 utilities は表に出さない＝データは残す）
  update pl_account set in_pl = false where tenant_id = Y and key = 'utilities';
  insert into pl_account (tenant_id, key, name, section, input_type, is_rate, in_pl, sort_order, aliases) values
    (Y,'electricity','電気代','販管費','manual',false,true,53,'電気'),
    (Y,'gas','ガス代','販管費','manual',false,true,54,'ガス'),
    (Y,'water','水道代','販管費','manual',false,true,55,'水道,水道光熱費')
  on conflict (tenant_id, key) do update set name=excluded.name, section=excluded.section, input_type=excluded.input_type,
    is_rate=excluded.is_rate, in_pl=excluded.in_pl, sort_order=excluded.sort_order, aliases=excluded.aliases;

  -- 2) 引当金は見本に無い→表に出さない（データは残す）
  update pl_account set in_pl = false where tenant_id = Y and key = 'allowance';

  -- 3) 租税公課・保険料 → 「保険料」に（見本は保険料のみ）。別名に旧名も残す
  update pl_account set name = '保険料', aliases = '租税公課・保険料,租税公課,保険料' where tenant_id = Y and key = 'tax_insurance';

  -- 4) 販管費の並びを見本の順に整える
  update pl_account set sort_order = 56 where tenant_id = Y and key = 'legal_welfare';
  update pl_account set sort_order = 57 where tenant_id = Y and key = 'welfare';
  update pl_account set sort_order = 58 where tenant_id = Y and key = 'depreciation';
  update pl_account set sort_order = 59 where tenant_id = Y and key = 'rent';
  update pl_account set sort_order = 60 where tenant_id = Y and key = 'repair';
  update pl_account set sort_order = 61 where tenant_id = Y and key = 'sanitation';
  update pl_account set sort_order = 62 where tenant_id = Y and key = 'communication';
  update pl_account set sort_order = 63 where tenant_id = Y and key = 'supplies';
  update pl_account set sort_order = 64 where tenant_id = Y and key = 'tax_insurance'; -- 保険料
  update pl_account set sort_order = 65 where tenant_id = Y and key = 'fee';
  update pl_account set sort_order = 66 where tenant_id = Y and key = 'royalty';
  update pl_account set sort_order = 67 where tenant_id = Y and key = 'hq_fee';
  update pl_account set sort_order = 68 where tenant_id = Y and key = 'voucher';
  update pl_account set sort_order = 69 where tenant_id = Y and key = 'other';
  update pl_account set sort_order = 70 where tenant_id = Y and key = 'rd';
  update pl_account set sort_order = 72 where tenant_id = Y and key = 'sga_total';
  update pl_account set sort_order = 74 where tenant_id = Y and key = 'operating_profit';
end $$;

-- 5) 総労働時間の実績（打刻）列。今は予定(labor_hours)だけ。タイムカードができたら actual_hours に入る。
alter table store_labor_daily add column if not exists actual_hours numeric;
comment on column store_labor_daily.actual_hours is '実労働時間（打刻の合計）。将来の DO''reS タイムカードが入れる。予定=labor_hours と別。';

-- 6) 「PL」機能（PLだけを見る）。お店と数字カテゴリのトップレベル。段階=開発中。yellowは最初「出さない」(トリガでhidden)。
insert into features (key, name, description, stage, layer, current_version, sort_order, category, parent_key, requires_key) values
  ('pl','PL','月次の損益計算書（店×月の帳票・全店一覧）','developing','FUTURE','v1.0',250,'store',null,null)
on conflict (key) do update set name=excluded.name, description=excluded.description, category=excluded.category, parent_key=excluded.parent_key;


-- ===== 20261217090000_labor_timee.sql =====
-- DO'reS 人時売上シミュ：タイミーを別区分で登録。費用＝時給×時間×(1+手数料率)。時給・手数料は店の設定（本部）で開始日つきの履歴。代表 2026-12-17。
-- 区分＝DOS共通、値＝会社/店ごと(YOS)。保存は can_manage_store_staff（本部/SV/店長）、設定変更は本部だけ(is_mas)。

-- 1) タイミーの時給・手数料率の履歴（アルバイト時給 labor_wage と同じ仕組み）
create table if not exists labor_timee_setting (
  tenant_id      uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  store_id       uuid not null references stores(id) on delete cascade,
  effective_from date not null,
  hourly         numeric not null,                 -- タイミーの時給
  fee_rate       numeric not null default 0.30,    -- 手数料率（既定30%）
  created_by     uuid references people(id) on delete set null,
  created_at     timestamptz not null default now(),
  updated_by     uuid references people(id) on delete set null,
  updated_at     timestamptz not null default now(),
  primary key (store_id, effective_from)
);
alter table labor_timee_setting enable row level security;
drop policy if exists lts_sel on labor_timee_setting;
create policy lts_sel on labor_timee_setting for select to authenticated using (tenant_id = current_tenant_id() and can_see_sales(store_id));

-- 2) 日の置き場にタイミー費を別に持つ（PLの「タイミー」行の月合計の元）
alter table store_labor_daily add column if not exists timee_cost numeric;
comment on column store_labor_daily.timee_cost is 'その日のタイミー費（時給×時間×(1+手数料率)）。PLのタイミー行の参考に使う。';

-- 3) 本部だけ：タイミー設定を足す/直す（開始日つき・同じ開始日は上書き）
create or replace function set_labor_timee(p_store uuid, p_effective date, p_hourly numeric, p_fee numeric)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not is_mas() then raise exception 'タイミーの設定を変えられるのは本部だけです'; end if;
  if p_effective is null then raise exception '適用開始日を入れてください'; end if;
  if coalesce(p_hourly,0) <= 0 then raise exception 'タイミーの時給を入れてください'; end if;
  if not exists (select 1 from stores where id = p_store and tenant_id = current_tenant_id()) then raise exception 'その店は見つかりません'; end if;
  insert into labor_timee_setting (tenant_id, store_id, effective_from, hourly, fee_rate, created_by, updated_by)
    values (current_tenant_id(), p_store, p_effective, p_hourly, coalesce(p_fee,0.30), current_person_id(), current_person_id())
  on conflict (store_id, effective_from) do update set hourly=excluded.hourly, fee_rate=excluded.fee_rate, updated_by=current_person_id(), updated_at=now();
end $$;
revoke execute on function set_labor_timee(uuid,date,numeric,numeric) from public, anon;
grant execute on function set_labor_timee(uuid,date,numeric,numeric) to authenticated;

-- 4) 本部だけ：全店まとめて
create or replace function set_labor_timee_all(p_effective date, p_hourly numeric, p_fee numeric)
returns integer language plpgsql security definer set search_path = public, pg_temp as $$
declare r record; v_n integer := 0;
begin
  if not is_mas() then raise exception 'タイミーの設定を変えられるのは本部だけです'; end if;
  for r in select id from stores where tenant_id = current_tenant_id() loop
    perform set_labor_timee(r.id, p_effective, p_hourly, p_fee); v_n := v_n + 1;
  end loop;
  return v_n;
end $$;
revoke execute on function set_labor_timee_all(date,numeric,numeric) from public, anon;
grant execute on function set_labor_timee_all(date,numeric,numeric) to authenticated;

-- 5) 本部だけ：未来の開始日のものだけ消せる
create or replace function delete_labor_timee(p_store uuid, p_effective date)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare v_today date := (now() at time zone 'Asia/Tokyo')::date;
begin
  if not is_mas() then raise exception 'タイミーの設定を変えられるのは本部だけです'; end if;
  if p_effective <= v_today then raise exception '消せるのは未来の開始日の設定だけです'; end if;
  delete from labor_timee_setting where store_id = p_store and effective_from = p_effective;
end $$;
revoke execute on function delete_labor_timee(uuid,date) from public, anon;
grant execute on function delete_labor_timee(uuid,date) to authenticated;

-- 6) labor_compute：タイミー費を別に計算（時給×時間×(1+手数料率)）。時間は総労働時間・人時売上に入る。
create or replace function labor_compute(p_store uuid, p_date date, p_lines jsonb)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  s labor_store_setting%rowtype;
  v_weekend boolean; v_wage numeric; v_wd numeric; v_we numeric;
  v_tw numeric; v_tf numeric;
  v_total_min numeric := 0; v_part_cost numeric := 0; v_staff_cost numeric := 0; v_timee_cost numeric := 0;
  v_warn jsonb := '[]'::jsonb; rec record;
begin
  select * into s from labor_store_setting where store_id = p_store;
  if not found then
    s.part_wage_weekday := 1100; s.part_wage_weekend := 1200; s.night_mult := 1.25;
    s.staff_coef := 1.0; s.part_coef := 1.0; s.break_threshold_h := 6; s.break_minutes := 60;
    s.staff_monthly := null; s.staff_count := null; s.biz_days := 26;
  end if;
  v_weekend := extract(dow from p_date)::int in (0,6) or exists (select 1 from holidays h where h.holiday_date = p_date);

  select part_wage_weekday, part_wage_weekend into v_wd, v_we
    from labor_wage where store_id = p_store and effective_from <= p_date order by effective_from desc limit 1;
  if not found then v_wd := coalesce(s.part_wage_weekday, 1100); v_we := coalesce(s.part_wage_weekend, 1200); end if;
  v_wage := (case when v_weekend then v_we else v_wd end) * coalesce(s.part_coef, 1.0);

  select hourly, fee_rate into v_tw, v_tf
    from labor_timee_setting where store_id = p_store and effective_from <= p_date order by effective_from desc limit 1;
  if not found then v_tw := null; v_tf := 0.30; end if;

  for rec in
    with lines as (
      select coalesce(l->>'gid', l->>'person_id', l->>'name') as pkey,
             coalesce(l->>'name','') as nm, coalesce(l->>'kind','part') as kind,
             (l->>'start')::int as st, (l->>'end')::int as en
      from jsonb_array_elements(p_lines) l
    ),
    mins as ( select pkey, g as m from lines, generate_series(st, en - 1) g ),
    per as (
      select pkey, count(distinct m) worked,
             count(distinct m) filter (where (m % 1440) >= 1320 or (m % 1440) < 300) night,
             min(m) mn, max(m) mx
      from mins group by pkey
    ),
    raw as ( select pkey, max(nm) nm, max(kind) kind, sum(en-st) raw_min from lines group by pkey )
    select p.pkey, r.nm, r.kind, p.worked, p.night, p.mn, p.mx, r.raw_min
    from per p join raw r on r.pkey = p.pkey
  loop
    declare v_span int := rec.mx - rec.mn + 1; v_gap int; v_req int; v_taken int; v_deduct int; v_net numeric;
    begin
      v_gap := v_span - rec.worked;
      v_req := case when rec.worked > s.break_threshold_h*60 then s.break_minutes else 0 end;
      v_taken := least(v_gap, v_req);
      v_deduct := v_req - v_taken;
      v_net := rec.worked - v_deduct;
      v_total_min := v_total_min + v_net;
      if rec.kind in ('part','helpin') then
        v_part_cost := v_part_cost + v_wage * (v_net/60.0) + v_wage * (coalesce(s.night_mult,1.25)-1) * (rec.night/60.0);
      elsif rec.kind = 'timee' and v_tw is not null then
        v_timee_cost := v_timee_cost + v_tw * (v_net/60.0) * (1 + coalesce(v_tf,0.30));
      end if;
      if rec.worked > s.break_threshold_h*60 and v_deduct = 0 and v_gap < v_req then
        v_warn := v_warn || jsonb_build_object('person', rec.nm, 'gid', rec.pkey, 'type', 'break');
      end if;
      if rec.raw_min > rec.worked then
        v_warn := v_warn || jsonb_build_object('person', rec.nm, 'gid', rec.pkey, 'type', 'overlap');
      end if;
    end;
  end loop;

  if coalesce(s.staff_monthly,0) > 0 and coalesce(s.staff_count,0) > 0 and coalesce(s.biz_days,0) > 0 then
    v_staff_cost := round(s.staff_monthly * s.staff_count * coalesce(s.staff_coef,1.0) / s.biz_days);
  end if;
  v_part_cost := round(v_part_cost); v_timee_cost := round(v_timee_cost);

  return jsonb_build_object(
    'total_hours', round((v_total_min/60.0)::numeric, 2),
    'part_cost', v_part_cost, 'staff_cost', v_staff_cost, 'timee_cost', v_timee_cost,
    'labor_cost', v_part_cost + v_staff_cost + v_timee_cost,
    'warnings', v_warn, 'wage_weekday', v_wd, 'wage_weekend', v_we
  );
end $$;
grant execute on function labor_compute(uuid, date, jsonb) to authenticated;

-- 7) save_labor_plan：タイミー費も日の置き場に保存
create or replace function save_labor_plan(
  p_store uuid, p_date date, p_lines jsonb, p_input_method text, p_help_out jsonb,
  p_sales_mode text, p_manual_sales numeric
) returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare v_calc jsonb;
begin
  if not can_manage_store_staff(p_store) then raise exception 'シフトを直せるのは店長以上・SV・本部だけです'; end if;
  v_calc := labor_compute(p_store, p_date, coalesce(p_lines,'[]'::jsonb));

  insert into labor_plan (tenant_id, store_id, business_date, input_method, lines, help_out, sales_mode, manual_sales,
    total_hours, labor_cost, part_cost, staff_cost, warnings, created_by)
    values (current_tenant_id(), p_store, p_date,
      coalesce(p_input_method,'manual'), coalesce(p_lines,'[]'::jsonb), coalesce(p_help_out,'[]'::jsonb),
      coalesce(p_sales_mode,'target'), p_manual_sales,
      (v_calc->>'total_hours')::numeric, (v_calc->>'labor_cost')::numeric, (v_calc->>'part_cost')::numeric, (v_calc->>'staff_cost')::numeric,
      v_calc->'warnings', current_person_id())
  on conflict (store_id, business_date) do update set
    input_method=excluded.input_method, lines=excluded.lines, help_out=excluded.help_out,
    sales_mode=excluded.sales_mode, manual_sales=excluded.manual_sales,
    total_hours=excluded.total_hours, labor_cost=excluded.labor_cost, part_cost=excluded.part_cost, staff_cost=excluded.staff_cost,
    warnings=excluded.warnings, updated_at=now();

  insert into store_labor_daily (tenant_id, store_id, business_date, labor_hours, labor_cost, timee_cost)
    values (current_tenant_id(), p_store, p_date, (v_calc->>'total_hours')::numeric, (v_calc->>'labor_cost')::numeric, (v_calc->>'timee_cost')::numeric)
  on conflict (store_id, business_date) do update set labor_hours=excluded.labor_hours, labor_cost=excluded.labor_cost, timee_cost=excluded.timee_cost, updated_at=now();

  return v_calc;
end $$;
revoke execute on function save_labor_plan(uuid,date,jsonb,text,jsonb,text,numeric) from public, anon;
grant execute on function save_labor_plan(uuid,date,jsonb,text,jsonb,text,numeric) to authenticated;


-- ===== 20261218090000_labor_help_markers.sql =====
-- DO'reS 人時売上シミュ ②店舗勤務だけ＋③ヘルプの行き来（らくしふの印から自動連動）。代表 2026-12-17。
--  ②：らくしふのセルの [印]（例 [イエ本部] [Ye渋谷]）で、よその勤務の時間をこの店の計算から外す。
--     「外す言葉」（本部/MTG/研修/面接など）は店の設定（本部）に持つ。
--  ③：会社の「印→店」対応表（本部）。印＝他店なら、その時間をこの店から外して、行き先の店のその日に「ヘルプ受入」で自動追加。
--     費用：アルバイト→受けた店の時給。社員→時間だけ受けた店に入り費用は元の店（受けた店は0）。
--  区分＝DOS共通、値＝会社/店ごと(YOS)。設定変更は本部だけ(is_mas)。

-- 1) 店の設定に「外す言葉」を足す（本部が決める。印にこの語が入っていたら、どこへも回さず外すだけ）
alter table labor_store_setting add column if not exists rk_exclude_words text[] not null default array['本部','MTG','研修','面接'];
comment on column labor_store_setting.rk_exclude_words is 'らくしふの印にこの語が入っていたら、ヘルプに回さず計算から外す（本部・MTG等）。本部が設定。';

create or replace function set_labor_exclude_words(p_store uuid, p_words text[])
returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not is_mas() then raise exception '外す言葉を変えられるのは本部だけです'; end if;
  insert into labor_store_setting (tenant_id, store_id, rk_exclude_words, updated_by)
    values (current_tenant_id(), p_store, coalesce(p_words, '{}'), current_person_id())
  on conflict (store_id) do update set rk_exclude_words = coalesce(p_words, '{}'), updated_by = current_person_id(), updated_at = now();
end $$;
revoke execute on function set_labor_exclude_words(uuid, text[]) from public, anon;
grant execute on function set_labor_exclude_words(uuid, text[]) to authenticated;

-- 2) 会社の「らくしふの印 → 店」対応表（本部が決める）。store_id=null は「店ではない」（本部・研修など＝外すだけ）。
create table if not exists labor_rk_marker (
  tenant_id  uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  marker_key text not null,                           -- 印の比較用キー（全角正規化＋空白除去）
  marker     text not null,                           -- 表示用の元の印
  store_id   uuid references stores(id) on delete cascade,  -- 行き先の店（null=店ではない＝外すだけ）
  created_by uuid references people(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_by uuid references people(id) on delete set null,
  updated_at timestamptz not null default now(),
  primary key (tenant_id, marker_key)
);
alter table labor_rk_marker enable row level security;
drop policy if exists lrm_sel on labor_rk_marker;
-- 数字が見られる人（店長・SV・本部）は会社の対応表を読める（他店へ回す判定に使うため）
create policy lrm_sel on labor_rk_marker for select to authenticated using (tenant_id = current_tenant_id());

create or replace function set_labor_rk_marker(p_key text, p_marker text, p_store uuid)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not is_mas() then raise exception '印の対応を変えられるのは本部だけです'; end if;
  if coalesce(btrim(p_key),'') = '' then raise exception '印が空です'; end if;
  if p_store is not null and not exists (select 1 from stores where id = p_store and tenant_id = current_tenant_id()) then
    raise exception 'その店は見つかりません'; end if;
  insert into labor_rk_marker (tenant_id, marker_key, marker, store_id, created_by, updated_by)
    values (current_tenant_id(), p_key, coalesce(nullif(btrim(p_marker),''), p_key), p_store, current_person_id(), current_person_id())
  on conflict (tenant_id, marker_key) do update set marker = excluded.marker, store_id = excluded.store_id, updated_by = current_person_id(), updated_at = now();
end $$;
revoke execute on function set_labor_rk_marker(text, text, uuid) from public, anon;
grant execute on function set_labor_rk_marker(text, text, uuid) to authenticated;

create or replace function delete_labor_rk_marker(p_key text)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not is_mas() then raise exception '印の対応を変えられるのは本部だけです'; end if;
  delete from labor_rk_marker where tenant_id = current_tenant_id() and marker_key = p_key;
end $$;
revoke execute on function delete_labor_rk_marker(text) from public, anon;
grant execute on function delete_labor_rk_marker(text) to authenticated;

-- 3) ヘルプを相手の店へ反映する（元の店 p_from が自分のシフトを保存するたびに呼ぶ）。
--    p_help = [{to_store, person_id?, name, kind('part'|'staff'|'timee'), start, end}]
--    相手店のその日の labor_plan に source='help:元店' の行を作り直す（前の分は消す→二重にならない）。
--    kind: 社員(staff)→helpstaff（時間だけ・費用0）、それ以外→helpin（受けた店の時給）。
create or replace function labor_sync_help(p_from uuid, p_date date, p_help jsonb)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_tag text := 'help:' || p_from::text;
  v_ten uuid := current_tenant_id();
  ts uuid; v_keep jsonb; v_add jsonb; v_lines jsonb; v_calc jsonb; v_exists boolean;
begin
  if not can_manage_store_staff(p_from) then raise exception 'ヘルプを反映できるのは店長以上・SV・本部だけです'; end if;
  -- 影響する相手店＝今回の行き先 ∪ 前回この店から入っていた店
  for ts in
    select distinct x from (
      select (h->>'to_store')::uuid x from jsonb_array_elements(coalesce(p_help,'[]'::jsonb)) h where h->>'to_store' is not null
      union
      select lp.store_id from labor_plan lp where lp.business_date = p_date and lp.tenant_id = v_ten
        and exists (select 1 from jsonb_array_elements(lp.lines) l where l->>'source' = v_tag)
    ) q where x is not null and x <> p_from
  loop
    -- 相手店の既存行から「この元店からのヘルプ」を除く
    select coalesce(jsonb_agg(l), '[]'::jsonb) into v_keep
      from labor_plan lp, jsonb_array_elements(lp.lines) l
      where lp.store_id = ts and lp.business_date = p_date and lp.tenant_id = v_ten and coalesce(l->>'source','') <> v_tag;
    v_keep := coalesce(v_keep, '[]'::jsonb);
    -- 今回のヘルプ行（この店 ts 向け）
    select coalesce(jsonb_agg(jsonb_build_object(
             'gid', coalesce(h->>'person_id', 'help:'||p_from::text||':'||(h->>'name')),
             'person_id', h->>'person_id',
             'name', coalesce(h->>'name',''),
             'kind', case when h->>'kind' = 'staff' then 'helpstaff' else 'helpin' end,
             'start', (h->>'start')::int, 'end', (h->>'end')::int,
             'from_store', p_from::text, 'source', v_tag
           )), '[]'::jsonb) into v_add
      from jsonb_array_elements(coalesce(p_help,'[]'::jsonb)) h
      where (h->>'to_store')::uuid = ts;
    v_lines := v_keep || coalesce(v_add, '[]'::jsonb);
    v_calc := labor_compute(ts, p_date, v_lines);

    select exists(select 1 from labor_plan where store_id = ts and business_date = p_date) into v_exists;
    if v_exists then
      update labor_plan set lines = v_lines,
        total_hours = (v_calc->>'total_hours')::numeric, labor_cost = (v_calc->>'labor_cost')::numeric,
        part_cost = (v_calc->>'part_cost')::numeric, staff_cost = (v_calc->>'staff_cost')::numeric,
        warnings = v_calc->'warnings', updated_at = now()
      where store_id = ts and business_date = p_date;
    else
      insert into labor_plan (tenant_id, store_id, business_date, input_method, lines, help_out, sales_mode, manual_sales,
        total_hours, labor_cost, part_cost, staff_cost, warnings, created_by)
      values (v_ten, ts, p_date, 'manual', v_lines, '[]'::jsonb, 'target', null,
        (v_calc->>'total_hours')::numeric, (v_calc->>'labor_cost')::numeric, (v_calc->>'part_cost')::numeric, (v_calc->>'staff_cost')::numeric,
        v_calc->'warnings', current_person_id());
    end if;

    insert into store_labor_daily (tenant_id, store_id, business_date, labor_hours, labor_cost, timee_cost)
      values (v_ten, ts, p_date, (v_calc->>'total_hours')::numeric, (v_calc->>'labor_cost')::numeric, (v_calc->>'timee_cost')::numeric)
    on conflict (store_id, business_date) do update set labor_hours=excluded.labor_hours, labor_cost=excluded.labor_cost, timee_cost=excluded.timee_cost, updated_at=now();
  end loop;
end $$;
revoke execute on function labor_sync_help(uuid, date, jsonb) from public, anon;
grant execute on function labor_sync_help(uuid, date, jsonb) to authenticated;

-- 4) save_labor_plan：保存のたびに help_out を相手店へ反映する。自分の lines は「この店の勤務だけ」（外した分は入れない）。
create or replace function save_labor_plan(
  p_store uuid, p_date date, p_lines jsonb, p_input_method text, p_help_out jsonb,
  p_sales_mode text, p_manual_sales numeric
) returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare v_calc jsonb;
begin
  if not can_manage_store_staff(p_store) then raise exception 'シフトを直せるのは店長以上・SV・本部だけです'; end if;
  v_calc := labor_compute(p_store, p_date, coalesce(p_lines,'[]'::jsonb));

  insert into labor_plan (tenant_id, store_id, business_date, input_method, lines, help_out, sales_mode, manual_sales,
    total_hours, labor_cost, part_cost, staff_cost, warnings, created_by)
    values (current_tenant_id(), p_store, p_date,
      coalesce(p_input_method,'manual'), coalesce(p_lines,'[]'::jsonb), coalesce(p_help_out,'[]'::jsonb),
      coalesce(p_sales_mode,'target'), p_manual_sales,
      (v_calc->>'total_hours')::numeric, (v_calc->>'labor_cost')::numeric, (v_calc->>'part_cost')::numeric, (v_calc->>'staff_cost')::numeric,
      v_calc->'warnings', current_person_id())
  on conflict (store_id, business_date) do update set
    input_method=excluded.input_method, lines=excluded.lines, help_out=excluded.help_out,
    sales_mode=excluded.sales_mode, manual_sales=excluded.manual_sales,
    total_hours=excluded.total_hours, labor_cost=excluded.labor_cost, part_cost=excluded.part_cost, staff_cost=excluded.staff_cost,
    warnings=excluded.warnings, updated_at=now();

  insert into store_labor_daily (tenant_id, store_id, business_date, labor_hours, labor_cost, timee_cost)
    values (current_tenant_id(), p_store, p_date, (v_calc->>'total_hours')::numeric, (v_calc->>'labor_cost')::numeric, (v_calc->>'timee_cost')::numeric)
  on conflict (store_id, business_date) do update set labor_hours=excluded.labor_hours, labor_cost=excluded.labor_cost, timee_cost=excluded.timee_cost, updated_at=now();

  -- ③ ヘルプを相手店へ自動反映（外した他店ぶん）
  perform labor_sync_help(p_store, p_date, coalesce(p_help_out,'[]'::jsonb));

  return v_calc;
end $$;
revoke execute on function save_labor_plan(uuid,date,jsonb,text,jsonb,text,numeric) from public, anon;
grant execute on function save_labor_plan(uuid,date,jsonb,text,jsonb,text,numeric) to authenticated;


-- ===== 20261219090000_labor_work_types.sql =====
-- DO'reS 人時売上シミュ：仕事の種類（店舗勤務／ミーティング／採用／会議）。代表 2026-12-19。
--  人時売上の「時間」は店舗勤務だけ。ミーティング・採用・会議は人件費には入れるが人時売上の時間には入れない。
--  休憩は店舗勤務から先に引く（足りない分だけ、ミーティング→採用→会議から）。
--  らくしふの印の種類語（MTG/面接 等）で自動振り分け。区分＝CORE、値＝店ごと(YOS)。種類語の変更は本部だけ。

-- 1) 店の設定に「種類の言葉」。既定：ミーティング=MTG/ミーティング、採用=面接/採用、会議=会議。
alter table labor_store_setting add column if not exists rk_work_words jsonb not null
  default '{"meeting":["MTG","ミーティング"],"recruit":["面接","採用"],"conference":["会議"]}'::jsonb;
comment on column labor_store_setting.rk_work_words is 'らくしふの印がこの言葉なら、その種類の勤務として取り込む（人件費に入る・人時売上の時間には入らない）。本部が設定。';

-- 2) 「外す言葉」の既定から MTG・面接 を外す（本部・研修だけ）。既存の店からも MTG・面接 を取り除く（種類へ移ったため）。
alter table labor_store_setting alter column rk_exclude_words set default array['本部','研修'];
update labor_store_setting
  set rk_exclude_words = coalesce((select array_agg(w) from unnest(rk_exclude_words) w where w not in ('MTG','面接')), '{}')
  where rk_exclude_words && array['MTG','面接'];

-- 3) 本部だけ：種類の言葉を設定
create or replace function set_labor_work_words(p_store uuid, p_words jsonb)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not is_mas() then raise exception '種類の言葉を変えられるのは本部だけです'; end if;
  insert into labor_store_setting (tenant_id, store_id, rk_work_words, updated_by)
    values (current_tenant_id(), p_store, coalesce(p_words, '{}'::jsonb), current_person_id())
  on conflict (store_id) do update set rk_work_words = coalesce(p_words, '{}'::jsonb), updated_by = current_person_id(), updated_at = now();
end $$;
revoke execute on function set_labor_work_words(uuid, jsonb) from public, anon;
grant execute on function set_labor_work_words(uuid, jsonb) to authenticated;

-- 4) 計算エンジン：work（仕事の種類）で時間を分ける。人件費は全部、人時売上の時間は店舗勤務だけ。休憩は店舗から先に。
create or replace function labor_compute(p_store uuid, p_date date, p_lines jsonb)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  s labor_store_setting%rowtype;
  v_weekend boolean; v_wage numeric; v_wd numeric; v_we numeric;
  v_tw numeric; v_tf numeric;
  v_total_min numeric := 0; v_part_cost numeric := 0; v_staff_cost numeric := 0; v_timee_cost numeric := 0;
  v_store_min numeric := 0; v_meet_min numeric := 0; v_rec_min numeric := 0; v_conf_min numeric := 0;
  v_warn jsonb := '[]'::jsonb; rec record;
begin
  select * into s from labor_store_setting where store_id = p_store;
  if not found then
    s.part_wage_weekday := 1100; s.part_wage_weekend := 1200; s.night_mult := 1.25;
    s.staff_coef := 1.0; s.part_coef := 1.0; s.break_threshold_h := 6; s.break_minutes := 60;
    s.staff_monthly := null; s.staff_count := null; s.biz_days := 26;
  end if;
  v_weekend := extract(dow from p_date)::int in (0,6) or exists (select 1 from holidays h where h.holiday_date = p_date);

  select part_wage_weekday, part_wage_weekend into v_wd, v_we
    from labor_wage where store_id = p_store and effective_from <= p_date order by effective_from desc limit 1;
  if not found then v_wd := coalesce(s.part_wage_weekday, 1100); v_we := coalesce(s.part_wage_weekend, 1200); end if;
  v_wage := (case when v_weekend then v_we else v_wd end) * coalesce(s.part_coef, 1.0);

  select hourly, fee_rate into v_tw, v_tf
    from labor_timee_setting where store_id = p_store and effective_from <= p_date order by effective_from desc limit 1;
  if not found then v_tw := null; v_tf := 0.30; end if;

  for rec in
    with lines as (
      select coalesce(l->>'gid', l->>'person_id', l->>'name') as pkey,
             coalesce(l->>'name','') as nm, coalesce(l->>'kind','part') as kind,
             coalesce(l->>'work','store') as work,
             (l->>'start')::int as st, (l->>'end')::int as en
      from jsonb_array_elements(p_lines) l
    ),
    mins as ( select pkey, g as m, work from lines, generate_series(st, en - 1) g ),
    mins2 as ( -- 1分ごとに仕事の種類を1つ決める（store>meeting>recruit>conference 優先）
      select pkey, m,
        case when bool_or(work='store') then 'store'
             when bool_or(work='meeting') then 'meeting'
             when bool_or(work='recruit') then 'recruit'
             when bool_or(work='conference') then 'conference'
             else 'store' end as work
      from mins group by pkey, m
    ),
    per as (
      select pkey, count(*) worked,
             count(*) filter (where (m % 1440) >= 1320 or (m % 1440) < 300) night,
             min(m) mn, max(m) mx,
             count(*) filter (where work='store') store_min,
             count(*) filter (where work='meeting') meet_min,
             count(*) filter (where work='recruit') rec_min,
             count(*) filter (where work='conference') conf_min
      from mins2 group by pkey
    ),
    raw as ( select pkey, max(nm) nm, max(kind) kind, sum(en-st) raw_min from lines group by pkey )
    select p.pkey, r.nm, r.kind, p.worked, p.night, p.mn, p.mx, r.raw_min, p.store_min, p.meet_min, p.rec_min, p.conf_min
    from per p join raw r on r.pkey = p.pkey
  loop
    declare v_span int := rec.mx - rec.mn + 1; v_gap int; v_req int; v_taken int; v_deduct int; v_net numeric;
            v_d int; v_sn int; v_mn int; v_rn int; v_cn int; v_t int;
    begin
      v_gap := v_span - rec.worked;
      v_req := case when rec.worked > s.break_threshold_h*60 then s.break_minutes else 0 end;
      v_taken := least(v_gap, v_req);
      v_deduct := v_req - v_taken;
      v_net := rec.worked - v_deduct;
      v_total_min := v_total_min + v_net;
      -- 休憩を店舗→ミーティング→採用→会議の順に引く
      v_d := v_deduct; v_sn := rec.store_min; v_mn := rec.meet_min; v_rn := rec.rec_min; v_cn := rec.conf_min;
      v_t := least(v_d, v_sn); v_sn := v_sn - v_t; v_d := v_d - v_t;
      v_t := least(v_d, v_mn); v_mn := v_mn - v_t; v_d := v_d - v_t;
      v_t := least(v_d, v_rn); v_rn := v_rn - v_t; v_d := v_d - v_t;
      v_t := least(v_d, v_cn); v_cn := v_cn - v_t; v_d := v_d - v_t;
      v_store_min := v_store_min + v_sn; v_meet_min := v_meet_min + v_mn; v_rec_min := v_rec_min + v_rn; v_conf_min := v_conf_min + v_cn;
      if rec.kind in ('part','helpin') then
        v_part_cost := v_part_cost + v_wage * (v_net/60.0) + v_wage * (coalesce(s.night_mult,1.25)-1) * (rec.night/60.0);
      elsif rec.kind = 'timee' and v_tw is not null then
        v_timee_cost := v_timee_cost + v_tw * (v_net/60.0) * (1 + coalesce(v_tf,0.30));
      end if;
      if rec.worked > s.break_threshold_h*60 and v_deduct = 0 and v_gap < v_req then
        v_warn := v_warn || jsonb_build_object('person', rec.nm, 'gid', rec.pkey, 'type', 'break');
      end if;
      if rec.raw_min > rec.worked then
        v_warn := v_warn || jsonb_build_object('person', rec.nm, 'gid', rec.pkey, 'type', 'overlap');
      end if;
    end;
  end loop;

  if coalesce(s.staff_monthly,0) > 0 and coalesce(s.staff_count,0) > 0 and coalesce(s.biz_days,0) > 0 then
    v_staff_cost := round(s.staff_monthly * s.staff_count * coalesce(s.staff_coef,1.0) / s.biz_days);
  end if;
  v_part_cost := round(v_part_cost); v_timee_cost := round(v_timee_cost);

  return jsonb_build_object(
    'total_hours', round((v_total_min/60.0)::numeric, 2),
    'store_hours', round((v_store_min/60.0)::numeric, 2),
    'other_hours', jsonb_build_object('meeting', round((v_meet_min/60.0)::numeric,2), 'recruit', round((v_rec_min/60.0)::numeric,2), 'conference', round((v_conf_min/60.0)::numeric,2)),
    'part_cost', v_part_cost, 'staff_cost', v_staff_cost, 'timee_cost', v_timee_cost,
    'labor_cost', v_part_cost + v_staff_cost + v_timee_cost,
    'warnings', v_warn, 'wage_weekday', v_wd, 'wage_weekend', v_we
  );
end $$;
grant execute on function labor_compute(uuid, date, jsonb) to authenticated;

-- 5) 保存：人時売上の「時間」は店舗勤務だけ（store_hours）を labor_plan.total_hours と store_labor_daily.labor_hours に入れる。
create or replace function save_labor_plan(
  p_store uuid, p_date date, p_lines jsonb, p_input_method text, p_help_out jsonb,
  p_sales_mode text, p_manual_sales numeric
) returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare v_calc jsonb;
begin
  if not can_manage_store_staff(p_store) then raise exception 'シフトを直せるのは店長以上・SV・本部だけです'; end if;
  v_calc := labor_compute(p_store, p_date, coalesce(p_lines,'[]'::jsonb));

  insert into labor_plan (tenant_id, store_id, business_date, input_method, lines, help_out, sales_mode, manual_sales,
    total_hours, labor_cost, part_cost, staff_cost, warnings, created_by)
    values (current_tenant_id(), p_store, p_date,
      coalesce(p_input_method,'manual'), coalesce(p_lines,'[]'::jsonb), coalesce(p_help_out,'[]'::jsonb),
      coalesce(p_sales_mode,'target'), p_manual_sales,
      (v_calc->>'store_hours')::numeric, (v_calc->>'labor_cost')::numeric, (v_calc->>'part_cost')::numeric, (v_calc->>'staff_cost')::numeric,
      v_calc->'warnings', current_person_id())
  on conflict (store_id, business_date) do update set
    input_method=excluded.input_method, lines=excluded.lines, help_out=excluded.help_out,
    sales_mode=excluded.sales_mode, manual_sales=excluded.manual_sales,
    total_hours=excluded.total_hours, labor_cost=excluded.labor_cost, part_cost=excluded.part_cost, staff_cost=excluded.staff_cost,
    warnings=excluded.warnings, updated_at=now();

  insert into store_labor_daily (tenant_id, store_id, business_date, labor_hours, labor_cost, timee_cost)
    values (current_tenant_id(), p_store, p_date, (v_calc->>'store_hours')::numeric, (v_calc->>'labor_cost')::numeric, (v_calc->>'timee_cost')::numeric)
  on conflict (store_id, business_date) do update set labor_hours=excluded.labor_hours, labor_cost=excluded.labor_cost, timee_cost=excluded.timee_cost, updated_at=now();

  perform labor_sync_help(p_store, p_date, coalesce(p_help_out,'[]'::jsonb));
  return v_calc;
end $$;
revoke execute on function save_labor_plan(uuid,date,jsonb,text,jsonb,text,numeric) from public, anon;
grant execute on function save_labor_plan(uuid,date,jsonb,text,jsonb,text,numeric) to authenticated;

-- 6) ヘルプ反映も店舗勤務の時間（store_hours）で保存する（ヘルプは店舗勤務なので store_hours=total だが整合のため合わせる）。
create or replace function labor_sync_help(p_from uuid, p_date date, p_help jsonb)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_tag text := 'help:' || p_from::text;
  v_ten uuid := current_tenant_id();
  ts uuid; v_keep jsonb; v_add jsonb; v_lines jsonb; v_calc jsonb; v_exists boolean;
begin
  if not can_manage_store_staff(p_from) then raise exception 'ヘルプを反映できるのは店長以上・SV・本部だけです'; end if;
  for ts in
    select distinct x from (
      select (h->>'to_store')::uuid x from jsonb_array_elements(coalesce(p_help,'[]'::jsonb)) h where h->>'to_store' is not null
      union
      select lp.store_id from labor_plan lp where lp.business_date = p_date and lp.tenant_id = v_ten
        and exists (select 1 from jsonb_array_elements(lp.lines) l where l->>'source' = v_tag)
    ) q where x is not null and x <> p_from
  loop
    select coalesce(jsonb_agg(l), '[]'::jsonb) into v_keep
      from labor_plan lp, jsonb_array_elements(lp.lines) l
      where lp.store_id = ts and lp.business_date = p_date and lp.tenant_id = v_ten and coalesce(l->>'source','') <> v_tag;
    v_keep := coalesce(v_keep, '[]'::jsonb);
    select coalesce(jsonb_agg(jsonb_build_object(
             'gid', coalesce(h->>'person_id', 'help:'||p_from::text||':'||(h->>'name')),
             'person_id', h->>'person_id', 'name', coalesce(h->>'name',''),
             'kind', case when h->>'kind' = 'staff' then 'helpstaff' else 'helpin' end,
             'start', (h->>'start')::int, 'end', (h->>'end')::int,
             'work', 'store', 'from_store', p_from::text, 'source', v_tag
           )), '[]'::jsonb) into v_add
      from jsonb_array_elements(coalesce(p_help,'[]'::jsonb)) h
      where (h->>'to_store')::uuid = ts;
    v_lines := v_keep || coalesce(v_add, '[]'::jsonb);
    v_calc := labor_compute(ts, p_date, v_lines);

    select exists(select 1 from labor_plan where store_id = ts and business_date = p_date) into v_exists;
    if v_exists then
      update labor_plan set lines = v_lines,
        total_hours = (v_calc->>'store_hours')::numeric, labor_cost = (v_calc->>'labor_cost')::numeric,
        part_cost = (v_calc->>'part_cost')::numeric, staff_cost = (v_calc->>'staff_cost')::numeric,
        warnings = v_calc->'warnings', updated_at = now()
      where store_id = ts and business_date = p_date;
    else
      insert into labor_plan (tenant_id, store_id, business_date, input_method, lines, help_out, sales_mode, manual_sales,
        total_hours, labor_cost, part_cost, staff_cost, warnings, created_by)
      values (v_ten, ts, p_date, 'manual', v_lines, '[]'::jsonb, 'target', null,
        (v_calc->>'store_hours')::numeric, (v_calc->>'labor_cost')::numeric, (v_calc->>'part_cost')::numeric, (v_calc->>'staff_cost')::numeric,
        v_calc->'warnings', current_person_id());
    end if;

    insert into store_labor_daily (tenant_id, store_id, business_date, labor_hours, labor_cost, timee_cost)
      values (v_ten, ts, p_date, (v_calc->>'store_hours')::numeric, (v_calc->>'labor_cost')::numeric, (v_calc->>'timee_cost')::numeric)
    on conflict (store_id, business_date) do update set labor_hours=excluded.labor_hours, labor_cost=excluded.labor_cost, timee_cost=excluded.timee_cost, updated_at=now();
  end loop;
end $$;
revoke execute on function labor_sync_help(uuid, date, jsonb) from public, anon;
grant execute on function labor_sync_help(uuid, date, jsonb) to authenticated;


-- ===== 20261219100000_store_add_and_sph.sql =====
-- DO'reS 店舗の追加（本部）＋店舗ページ用の人時売上まとめ。代表 2026-12-19。
--  ・add_store：本部だけが店舗を足せる（店名・エリア・直営/FC・状態）。採用の店舗選択には stores を見るので自動で出る。
--  ・store_sph_month：月の人時売上（予測＝目標/直近4週同曜日平均、実績＝その日までの実売上）。labor_plan.total_hours＝店舗勤務時間。

-- 1) 本部だけ：店舗を足す（dinii連携は後から。重複コードは避けて採番）
create or replace function add_store(p_name text, p_area text, p_operation text default 'direct', p_status text default 'preparing')
returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare v_tenant uuid := current_tenant_id(); v_store uuid; v_comp uuid; v_brand uuid; v_area uuid; v_seq int; v_code text;
begin
  if not is_mas() then raise exception '店舗を追加できるのは本部だけです'; end if;
  if coalesce(btrim(p_name),'') = '' then raise exception '店名を入れてください'; end if;
  if p_operation not in ('direct','fc') then raise exception '直営かFCを選んでください'; end if;
  if p_status not in ('preparing','open') then p_status := 'preparing'; end if;
  v_comp  := import_ensure_company(v_tenant, case when p_operation='fc' then 'FCパートナー' else '自社' end, case when p_operation='fc' then 'fc_partner' else 'own' end);
  v_brand := import_ensure_brand(v_tenant, 'yellow');
  v_area  := import_ensure_area(v_tenant, nullif(btrim(p_area),''));
  select count(*)+1 into v_seq from stores where tenant_id = v_tenant;
  loop
    v_code := 'S' || lpad(v_seq::text, 3, '0');
    exit when not exists (select 1 from stores where tenant_id = v_tenant and store_code = v_code);
    v_seq := v_seq + 1;
  end loop;
  insert into stores (tenant_id, store_code, name, brand_id, area_id, company_id, operation_type, status)
    values (v_tenant, v_code, btrim(p_name), v_brand, v_area, v_comp, p_operation, p_status)
    returning id into v_store;
  return v_store;
end $$;
revoke execute on function add_store(text, text, text, text) from public, anon;
grant execute on function add_store(text, text, text, text) to authenticated;

-- 2) 月の人時売上まとめ（店舗ページのカード用）。シフト(labor_plan)がある日だけを母数にする。
--    予測：目標売上/直近4週同曜日平均 を Σ ÷ Σ店舗勤務時間。実績：その日までの実売上 Σ ÷ Σ店舗勤務時間。
create or replace function store_sph_month(p_store uuid, p_ms date, p_me date, p_today date)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  rec record; v_dow int; v_c numeric; v_a numeric; v_t numeric;
  s_plan numeric := 0; s_target numeric := 0; s_recent numeric := 0;
  s_actual numeric := 0; s_plan_actual numeric := 0; n_days int := 0; n_actual int := 0;
begin
  if not can_see_sales(p_store) then return jsonb_build_object('visible', false); end if;
  for rec in
    select business_date, coalesce(total_hours,0) as h from labor_plan
    where store_id = p_store and business_date between p_ms and p_me and coalesce(total_hours,0) > 0
  loop
    s_plan := s_plan + rec.h; n_days := n_days + 1;
    select amount into v_t from store_target_daily where store_id = p_store and business_date = rec.business_date;
    s_target := s_target + coalesce(v_t, 0);
    v_dow := case when exists (select 1 from holidays h where h.holiday_date = rec.business_date) then 0 else extract(dow from rec.business_date)::int end;
    select avg(net_sales) into v_c from (
      select net_sales from store_daily_sales s
      where s.store_id = p_store and s.business_date < rec.business_date and s.net_sales is not null
        and (case when exists (select 1 from holidays h where h.holiday_date = s.business_date) then 0 else extract(dow from s.business_date)::int end) = v_dow
      order by s.business_date desc limit 4) q;
    s_recent := s_recent + coalesce(v_c, 0);
    if rec.business_date <= p_today then
      select net_sales into v_a from store_daily_sales where store_id = p_store and business_date = rec.business_date;
      if v_a is not null then s_actual := s_actual + v_a; s_plan_actual := s_plan_actual + rec.h; n_actual := n_actual + 1; end if;
    end if;
  end loop;
  return jsonb_build_object(
    'visible', true,
    'plan_hours', round(s_plan, 2), 'days', n_days,
    'target_sales', round(s_target), 'recent_sales', round(s_recent),
    'actual_sales', round(s_actual), 'actual_hours', round(s_plan_actual, 2), 'days_actual', n_actual,
    'sph_target', case when s_plan > 0 then round(s_target / s_plan) else null end,
    'sph_recent', case when s_plan > 0 then round(s_recent / s_plan) else null end,
    'sph_actual', case when s_plan_actual > 0 then round(s_actual / s_plan_actual) else null end
  );
end $$;
grant execute on function store_sph_month(uuid, date, date, date) to authenticated;


-- ===== 20261219110000_roster_sync.sql =====
-- DO'reS ポータル名簿の自動取り込み（設定表・記録表）。代表 2026-12-19。区分YOS（イエロー専用）。
--  読むのはポータルのスプレッドシート（Sheets API・サービスアカウント）だけ。反映は既存の import_store/person/role（service_role）。
--  設定・記録を見られる/変えられるのは本部(MAS)だけ。記録に氏名は入れない（旧番号だけ）。

-- 1) 会社ごとの設定（1行）
create table if not exists roster_sync_config (
  tenant_id      uuid primary key references tenants(id) on delete cascade default current_tenant_id(),
  spreadsheet_id text,
  sheet_store    text not null default '店舗',
  sheet_emp      text not null default '社員',
  sheet_part     text not null default 'アルバイト',
  enabled        boolean not null default false,
  updated_by     uuid references people(id) on delete set null,
  updated_at     timestamptz not null default now()
);
alter table roster_sync_config enable row level security;
drop policy if exists rsc_sel on roster_sync_config;
create policy rsc_sel on roster_sync_config for select to authenticated using (tenant_id = current_tenant_id() and is_mas());

create or replace function set_roster_sync_config(p_spreadsheet text, p_store text, p_emp text, p_part text, p_enabled boolean)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not is_mas() then raise exception '名簿取り込みの設定を変えられるのは本部だけです'; end if;
  insert into roster_sync_config (tenant_id, spreadsheet_id, sheet_store, sheet_emp, sheet_part, enabled, updated_by)
    values (current_tenant_id(), nullif(btrim(p_spreadsheet),''), coalesce(nullif(btrim(p_store),''),'店舗'),
            coalesce(nullif(btrim(p_emp),''),'社員'), coalesce(nullif(btrim(p_part),''),'アルバイト'),
            coalesce(p_enabled,false), current_person_id())
  on conflict (tenant_id) do update set
    spreadsheet_id=excluded.spreadsheet_id, sheet_store=excluded.sheet_store, sheet_emp=excluded.sheet_emp,
    sheet_part=excluded.sheet_part, enabled=excluded.enabled, updated_by=current_person_id(), updated_at=now();
end $$;
revoke execute on function set_roster_sync_config(text,text,text,text,boolean) from public, anon;
grant execute on function set_roster_sync_config(text,text,text,text,boolean) to authenticated;

-- 2) 取り込みの記録（件数と要確認。氏名は入れない＝旧番号だけ。画面で旧番号から引いて出す）
create table if not exists roster_sync_runs (
  id           uuid primary key default gen_random_uuid(),
  tenant_id    uuid not null references tenants(id) on delete cascade default current_tenant_id(),
  started_at   timestamptz not null default now(),
  finished_at  timestamptz,
  source       text not null default 'manual' check (source in ('cron','manual')),
  run_by       uuid references people(id) on delete set null,
  dry          boolean not null default false,
  added        integer not null default 0,
  resigned     integer not null default 0,
  transferred  integer not null default 0,
  roles        integer not null default 0,
  review       integer not null default 0,
  review_items jsonb not null default '[]'::jsonb,  -- [{type, legacy, reason}]（氏名なし）
  error        text
);
alter table roster_sync_runs enable row level security;
drop policy if exists rsr_sel on roster_sync_runs;
create policy rsr_sel on roster_sync_runs for select to authenticated using (tenant_id = current_tenant_id() and is_mas());
-- 書き込みは service_role（サーバーの取り込み処理）だけ＝RLSを素通り。authenticated からの直接書き込みは許可しない。

-- 3) 機能登録（本部の道具。段階は代表が「開発と反映」で決める）
insert into features (key, name, description, stage, layer, current_version, sort_order, category, parent_key, requires_key) values
  ('roster_sync','名簿の取り込み','ポータルの従業員名簿をDO''reSへ自動で反映（追加・退職・異動）','developing','FUTURE','v1.0',260,'store',null,null)
on conflict (key) do update set name=excluded.name, description=excluded.description, category=excluded.category,
  layer=excluded.layer, parent_key=excluded.parent_key, requires_key=excluded.requires_key, sort_order=excluded.sort_order;


-- ===== 20261220090000_labor_help_table.sql =====
-- DO'reS 人時売上シミュ：ヘルプを「1件ずつの記録」labor_help にして、出す店・もらう店の両方から見て直せる。代表 2026-12-20。
--  人時売上の時間＝もらった店だけ。出した店は表示だけ（時間・費用に入れない）。社員は時間だけ・費用0（従来どおり）。
--  片方の店で直すと、両方の店のその日の集計を計算し直す。公開リポジトリなので氏名・店名はコードに書かない。

-- 1) ヘルプ1件＝1人の1日
create table if not exists labor_help (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  business_date date not null,
  from_store    uuid not null references stores(id) on delete cascade,  -- 出した店
  to_store      uuid not null references stores(id) on delete cascade,  -- もらった店
  person_id     uuid references people(id) on delete set null,          -- 名簿の人（なしも可＝タイミー等）
  name          text not null,
  kind          text not null default 'part' check (kind in ('part','staff','timee')),
  segments      jsonb not null default '[]'::jsonb,                      -- [{start,end}]（分）
  work          text not null default 'store',
  source        text not null default 'manual_from' check (source in ('manual_from','manual_to','rakushifu')),
  created_by    uuid references people(id) on delete set null,
  updated_by    uuid references people(id) on delete set null,
  updated_by_store uuid references stores(id) on delete set null,       -- どちらの店の画面で直したか
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create unique index if not exists labor_help_uniq on labor_help (business_date, from_store, to_store, coalesce(person_id::text, name));
create index if not exists labor_help_to on labor_help (to_store, business_date);
create index if not exists labor_help_from on labor_help (from_store, business_date);
alter table labor_help enable row level security;
drop policy if exists lh_sel on labor_help;
create policy lh_sel on labor_help for select to authenticated using (
  tenant_id = current_tenant_id() and (can_manage_store_staff(from_store) or can_manage_store_staff(to_store)));

-- 2) 変更の記録（消しても残す）
create table if not exists labor_help_log (
  id         uuid primary key default gen_random_uuid(),
  tenant_id  uuid not null default current_tenant_id(),
  help_id    uuid,
  business_date date,
  from_store uuid, to_store uuid,
  action     text not null check (action in ('insert','update','delete')),
  actor      uuid references people(id) on delete set null,
  actor_store uuid references stores(id) on delete set null,
  before     jsonb, after jsonb,
  at         timestamptz not null default now()
);
alter table labor_help_log enable row level security;
drop policy if exists lhl_sel on labor_help_log;
create policy lhl_sel on labor_help_log for select to authenticated using (
  tenant_id = current_tenant_id() and (can_manage_store_staff(from_store) or can_manage_store_staff(to_store)));

-- 3) 店×日の集計を「自分の勤務＋もらったヘルプ」で計算し直して保存（labor_plan の lines は自分の勤務だけ。help: の古い行は捨てる）
create or replace function labor_recompute(p_store uuid, p_date date)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare v_own jsonb; v_help jsonb; v_lines jsonb; v_calc jsonb; v_exists boolean; v_ten uuid;
begin
  select tenant_id into v_ten from stores where id = p_store; -- current_tenant_id() は移行時(owner実行)に null になり得るため店から引く
  select coalesce(jsonb_agg(l), '[]'::jsonb) into v_own
    from labor_plan lp, jsonb_array_elements(lp.lines) l
    where lp.store_id = p_store and lp.business_date = p_date and coalesce(l->>'source','') not like 'help:%';
  v_own := coalesce(v_own, '[]'::jsonb);
  select coalesce(jsonb_agg(jsonb_build_object(
           'gid', coalesce(h.person_id::text, 'help:'||h.id::text),
           'person_id', h.person_id, 'name', h.name,
           'kind', case when h.kind='staff' then 'helpstaff' else 'helpin' end,
           'work','store', 'start', (s->>'start')::int, 'end', (s->>'end')::int,
           'from_store', h.from_store::text, 'source', 'help:'||h.from_store::text)), '[]'::jsonb) into v_help
    from labor_help h, jsonb_array_elements(h.segments) s
    where h.to_store = p_store and h.business_date = p_date;
  v_lines := v_own || coalesce(v_help, '[]'::jsonb);
  v_calc := labor_compute(p_store, p_date, v_lines);

  select exists(select 1 from labor_plan where store_id=p_store and business_date=p_date) into v_exists;
  if v_exists then
    update labor_plan set lines = v_own,
      total_hours=(v_calc->>'store_hours')::numeric, labor_cost=(v_calc->>'labor_cost')::numeric,
      part_cost=(v_calc->>'part_cost')::numeric, staff_cost=(v_calc->>'staff_cost')::numeric,
      warnings=v_calc->'warnings', updated_at=now()
    where store_id=p_store and business_date=p_date;
  elsif coalesce(jsonb_array_length(v_help),0) > 0 then
    insert into labor_plan (tenant_id, store_id, business_date, input_method, lines, help_out, sales_mode, manual_sales,
      total_hours, labor_cost, part_cost, staff_cost, warnings, created_by)
      values (v_ten, p_store, p_date, 'manual', '[]'::jsonb, '[]'::jsonb, 'target', null,
        (v_calc->>'store_hours')::numeric, (v_calc->>'labor_cost')::numeric, (v_calc->>'part_cost')::numeric, (v_calc->>'staff_cost')::numeric,
        v_calc->'warnings', current_person_id());
  end if;

  insert into store_labor_daily (tenant_id, store_id, business_date, labor_hours, labor_cost, timee_cost)
    values (v_ten, p_store, p_date, (v_calc->>'store_hours')::numeric, (v_calc->>'labor_cost')::numeric, (v_calc->>'timee_cost')::numeric)
  on conflict (store_id, business_date) do update set labor_hours=excluded.labor_hours, labor_cost=excluded.labor_cost, timee_cost=excluded.timee_cost, updated_at=now();
end $$;
grant execute on function labor_recompute(uuid, date) to authenticated;

-- 4) ヘルプを足す/直す（出す店・もらう店のどちらかを管理できる人）。p_actor_store＝直した画面の店。
create or replace function labor_help_upsert(
  p_id uuid, p_date date, p_from uuid, p_to uuid, p_person uuid, p_name text, p_kind text, p_segments jsonb, p_source text, p_actor_store uuid
) returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare v_id uuid; v_before jsonb; v_act text; v_name text;
begin
  if not (can_manage_store_staff(p_from) or can_manage_store_staff(p_to)) then raise exception 'ヘルプを直せるのは、出す店かもらう店の店長以上・SV・本部だけです'; end if;
  if p_from = p_to then raise exception '出す店ともらう店が同じです'; end if;
  if p_kind not in ('part','staff','timee') then raise exception 'kind'; end if;
  v_name := coalesce(nullif(btrim(p_name),''), 'ヘルプ');
  if p_id is not null then
    select to_jsonb(h) into v_before from labor_help h where id = p_id and tenant_id = current_tenant_id();
    update labor_help set business_date=p_date, from_store=p_from, to_store=p_to, person_id=p_person, name=v_name,
      kind=p_kind, segments=coalesce(p_segments,'[]'::jsonb), source=coalesce(p_source,'manual_from'),
      updated_by=current_person_id(), updated_by_store=p_actor_store, updated_at=now()
    where id = p_id and tenant_id = current_tenant_id() returning id into v_id;
    v_act := 'update';
  else
    insert into labor_help (tenant_id, business_date, from_store, to_store, person_id, name, kind, segments, work, source, created_by, updated_by, updated_by_store)
      values (current_tenant_id(), p_date, p_from, p_to, p_person, v_name, p_kind, coalesce(p_segments,'[]'::jsonb), 'store', coalesce(p_source,'manual_from'), current_person_id(), current_person_id(), p_actor_store)
    on conflict (business_date, from_store, to_store, coalesce(person_id::text, name)) do update set
      kind=excluded.kind, segments=excluded.segments, source=excluded.source, name=excluded.name,
      updated_by=current_person_id(), updated_by_store=p_actor_store, updated_at=now()
    returning id into v_id;
    v_act := 'insert';
  end if;
  insert into labor_help_log (help_id, business_date, from_store, to_store, action, actor, actor_store, before, after)
    values (v_id, p_date, p_from, p_to, v_act, current_person_id(), p_actor_store, v_before, (select to_jsonb(h) from labor_help h where id=v_id));
  perform labor_recompute(p_from, p_date);
  perform labor_recompute(p_to, p_date);
  return v_id;
end $$;
revoke execute on function labor_help_upsert(uuid,date,uuid,uuid,uuid,text,text,jsonb,text,uuid) from public, anon;
grant execute on function labor_help_upsert(uuid,date,uuid,uuid,uuid,text,text,jsonb,text,uuid) to authenticated;

create or replace function labor_help_delete(p_id uuid, p_actor_store uuid)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare h labor_help%rowtype;
begin
  select * into h from labor_help where id = p_id and tenant_id = current_tenant_id();
  if not found then return; end if;
  if not (can_manage_store_staff(h.from_store) or can_manage_store_staff(h.to_store)) then raise exception 'ヘルプを消せるのは、出す店かもらう店の店長以上・SV・本部だけです'; end if;
  insert into labor_help_log (help_id, business_date, from_store, to_store, action, actor, actor_store, before, after)
    values (h.id, h.business_date, h.from_store, h.to_store, 'delete', current_person_id(), p_actor_store, to_jsonb(h), null);
  delete from labor_help where id = p_id;
  perform labor_recompute(h.from_store, h.business_date);
  perform labor_recompute(h.to_store, h.business_date);
end $$;
revoke execute on function labor_help_delete(uuid,uuid) from public, anon;
grant execute on function labor_help_delete(uuid,uuid) to authenticated;

-- 5) ヘルプの人を選ぶ候補（会社の在籍中・ニックネーム/区分/所属店だけ。本名・連絡先は出さない）
create or replace function help_candidates(p_store uuid)
returns table(person_id uuid, name text, kind text, store_name text)
language plpgsql security definer set search_path = public, pg_temp as $$
#variable_conflict use_column
begin
  if not (is_mas() or exists (select 1 from role_grants rg where rg.person_id=current_person_id() and rg.role in ('LEA','AREA','MGR') and rg.end_on is null)) then
    raise exception '権限がありません'; end if;
  return query
    select a.person_id, p.display_name,
      (select eh.kind from employment_history eh where eh.person_id=a.person_id order by eh.start_on desc nulls last limit 1),
      st.name
    from assignments a
    join people p on p.id=a.person_id and p.tenant_id=current_tenant_id() and p.employment_status='active'
    join stores st on st.id=a.store_id
    where a.store_id=p_store and a.end_on is null
    order by p.display_name;
end $$;
revoke execute on function help_candidates(uuid) from public, anon;
grant execute on function help_candidates(uuid) to authenticated;

-- 6) save_labor_plan：自分の勤務だけ lines に。集計は「自分＋もらったヘルプ」。ヘルプの連動は labor_help 側がやるので sync_help は呼ばない。
create or replace function save_labor_plan(
  p_store uuid, p_date date, p_lines jsonb, p_input_method text, p_help_out jsonb,
  p_sales_mode text, p_manual_sales numeric
) returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare v_own jsonb; v_help jsonb; v_calc jsonb;
begin
  if not can_manage_store_staff(p_store) then raise exception 'シフトを直せるのは店長以上・SV・本部だけです'; end if;
  -- 渡された行から help: を除く（自分の勤務だけ）
  select coalesce(jsonb_agg(l), '[]'::jsonb) into v_own from jsonb_array_elements(coalesce(p_lines,'[]'::jsonb)) l where coalesce(l->>'source','') not like 'help:%';
  -- もらったヘルプを足して集計
  select coalesce(jsonb_agg(jsonb_build_object(
           'gid', coalesce(h.person_id::text, 'help:'||h.id::text), 'person_id', h.person_id, 'name', h.name,
           'kind', case when h.kind='staff' then 'helpstaff' else 'helpin' end,
           'work','store','start',(s->>'start')::int,'end',(s->>'end')::int,'source','help:'||h.from_store::text)), '[]'::jsonb) into v_help
    from labor_help h, jsonb_array_elements(h.segments) s where h.to_store=p_store and h.business_date=p_date;
  v_calc := labor_compute(p_store, p_date, v_own || coalesce(v_help,'[]'::jsonb));

  insert into labor_plan (tenant_id, store_id, business_date, input_method, lines, help_out, sales_mode, manual_sales,
    total_hours, labor_cost, part_cost, staff_cost, warnings, created_by)
    values (current_tenant_id(), p_store, p_date, coalesce(p_input_method,'manual'), v_own, '[]'::jsonb,
      coalesce(p_sales_mode,'target'), p_manual_sales,
      (v_calc->>'store_hours')::numeric, (v_calc->>'labor_cost')::numeric, (v_calc->>'part_cost')::numeric, (v_calc->>'staff_cost')::numeric,
      v_calc->'warnings', current_person_id())
  on conflict (store_id, business_date) do update set
    input_method=excluded.input_method, lines=excluded.lines, sales_mode=excluded.sales_mode, manual_sales=excluded.manual_sales,
    total_hours=excluded.total_hours, labor_cost=excluded.labor_cost, part_cost=excluded.part_cost, staff_cost=excluded.staff_cost,
    warnings=excluded.warnings, updated_at=now();

  insert into store_labor_daily (tenant_id, store_id, business_date, labor_hours, labor_cost, timee_cost)
    values (current_tenant_id(), p_store, p_date, (v_calc->>'store_hours')::numeric, (v_calc->>'labor_cost')::numeric, (v_calc->>'timee_cost')::numeric)
  on conflict (store_id, business_date) do update set labor_hours=excluded.labor_hours, labor_cost=excluded.labor_cost, timee_cost=excluded.timee_cost, updated_at=now();
  return v_calc;
end $$;
revoke execute on function save_labor_plan(uuid,date,jsonb,text,jsonb,text,numeric) from public, anon;
grant execute on function save_labor_plan(uuid,date,jsonb,text,jsonb,text,numeric) to authenticated;

-- 7) 既存データ移行：labor_plan.help_out → labor_help（名前も時間もない行は移さない）。もらう店の help: 行は捨てる。両店を再計算。
do $$
declare lp record; it jsonb; v_to uuid; v_name text; v_kind text; v_st int; v_en int; v_skip int := 0; v_moved int := 0;
  v_affect text[] := array[]::text[]; v_k text;
begin
  for lp in select store_id, business_date, help_out, tenant_id from labor_plan where jsonb_array_length(coalesce(help_out,'[]'::jsonb)) > 0 loop
    for it in select value from jsonb_array_elements(lp.help_out) loop
      v_to := nullif(it->>'to_store','')::uuid;
      v_name := btrim(coalesce(it->>'name',''));
      v_st := (it->>'start')::int; v_en := (it->>'end')::int;
      v_kind := coalesce(it->>'kind','part'); if v_kind not in ('part','staff','timee') then v_kind := 'part'; end if;
      if v_to is null then v_skip := v_skip + 1; continue; end if;
      if v_name = '' and (v_st is null or v_en is null or v_en <= v_st) then v_skip := v_skip + 1; continue; end if; -- 名前も時間もない
      if v_name = '' then v_name := 'ヘルプ'; end if;
      insert into labor_help (tenant_id, business_date, from_store, to_store, person_id, name, kind, segments, work, source, created_by, updated_by, updated_by_store)
        values (lp.tenant_id, lp.business_date, lp.store_id, v_to, nullif(it->>'person_id','')::uuid, v_name, v_kind,
          jsonb_build_array(jsonb_build_object('start', v_st, 'end', v_en)), 'store', 'manual_from', null, null, lp.store_id)
      on conflict (business_date, from_store, to_store, coalesce(person_id::text, name)) do update set
        segments = labor_help.segments || excluded.segments;
      v_moved := v_moved + 1;
      v_affect := v_affect || (lp.store_id::text || '|' || lp.business_date::text);
      v_affect := v_affect || (v_to::text || '|' || lp.business_date::text);
    end loop;
  end loop;
  -- もらう店の help: 行を捨てる＆help_outを空に
  update labor_plan set lines = coalesce((select jsonb_agg(l) from jsonb_array_elements(lines) l where coalesce(l->>'source','') not like 'help:%'), '[]'::jsonb)
    where exists (select 1 from jsonb_array_elements(lines) l where coalesce(l->>'source','') like 'help:%');
  update labor_plan set help_out = '[]'::jsonb where jsonb_array_length(coalesce(help_out,'[]'::jsonb)) > 0;
  -- 影響した店×日を再計算
  for v_k in select distinct unnest(v_affect) loop
    perform labor_recompute(split_part(v_k,'|',1)::uuid, split_part(v_k,'|',2)::date);
  end loop;
  raise notice 'labor_help 移行: % 件 / 見送り(名前も時間もない等): % 件', v_moved, v_skip;
end $$;


-- ===== 20261220100000_recruit_type_check.sql =====
-- DO'reS アルバイト採用「イエロータイプ診断」。代表 2026-12-17。区分YOS（会社ごとに出す/出さない）。
--  応募アンケートに20問。面接官はタイプ(☀太陽/🤝サポーター/👀気配り/🔥チャレンジ/🌱コツコツ/🌈バランス)を見る。
--  本人には結果を見せない。タイプで不採用にしない。判定はサーバー(/api/apply)で計算し直して保存。

-- 1) 分析用：メインタイプの1語（個人情報でない＝purgeで消さない）
alter table applications add column if not exists type_main text;

-- 2) 採用後：名簿の人にタイプを引き継ぐ（本人には見せない）
create table if not exists person_type_check (
  person_id    uuid primary key references people(id) on delete cascade,
  tenant_id    uuid not null references tenants(id) on delete cascade default current_tenant_id(),
  main         text[] not null default '{}',
  sub          text,
  balance      boolean not null default false,
  version      text not null default 'v1',
  diagnosed_at timestamptz not null default now()
);
alter table person_type_check enable row level security;
drop policy if exists ptc_sel on person_type_check;
-- 見られるのは本部／その人の店を管理できる人（店長・エリア）。本人には見せない（本人判定を入れない）。
create policy ptc_sel on person_type_check for select to authenticated using (
  tenant_id = current_tenant_id() and (
    is_mas() or exists (
      select 1 from assignments a where a.person_id = person_type_check.person_id and a.end_on is null and can_manage_store_staff(a.store_id))));

-- 3) 機能登録（会社ごとに出す/出さない。段階は代表が決める）
insert into features (key, name, description, stage, layer, current_version, sort_order, category, parent_key, requires_key) values
  ('recruit_type_check','タイプ診断','アルバイト採用アンケートのタイプ診断（面接・育成の参考。合否には使わない）','developing','FUTURE','v1.0',270,'store',null,null)
on conflict (key) do update set name=excluded.name, description=excluded.description, category=excluded.category,
  layer=excluded.layer, parent_key=excluded.parent_key, requires_key=excluded.requires_key, sort_order=excluded.sort_order;

-- 4) 応募フォームのメタに「タイプ診断を出すか」を足す（会社の機能が available のときだけ）
create or replace function apply_form_meta(p_token text)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare v_s interview_sessions%rowtype; v_stores jsonb; v_sources jsonb; v_tc boolean;
begin
  select * into v_s from interview_sessions where token_hash=encode(sha256(convert_to(p_token,'UTF8')),'hex');
  if v_s.id is null or v_s.revoked_at is not null or v_s.expires_at < now() or not v_s.is_open then
    return jsonb_build_object('valid', false);
  end if;
  select coalesce(jsonb_agg(jsonb_build_object('id',id,'name',name) order by name),'[]'::jsonb) into v_stores
    from stores where tenant_id=v_s.tenant_id and status<>'closed';
  select coalesce(jsonb_agg(jsonb_build_object('id',id,'name',name) order by sort_order),'[]'::jsonb) into v_sources
    from recruit_sources where tenant_id=v_s.tenant_id and is_active;
  select exists(select 1 from tenant_features where tenant_id=v_s.tenant_id and feature_key='recruit_type_check' and state='available') into v_tc;
  return jsonb_build_object('valid', true, 'label', v_s.label, 'stores', v_stores, 'sources', v_sources, 'type_check', v_tc);
end $$;
grant execute on function apply_form_meta(text) to anon, authenticated;

-- 5) submit_application：回答に入っている type_check.result（/api/apply がサーバーで計算し直した値）から type_main を保存
create or replace function submit_application(p_token text, p_payload jsonb, p_ip text default null, p_device text default null)
returns boolean language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_s interview_sessions%rowtype; v_app uuid; v_store uuid; v_source uuid; v_name text; v_tm text; v_tc jsonb;
  v_ip   text := case when nullif(btrim(coalesce(p_ip,'')),'')     is null then null else encode(sha256(convert_to(p_ip,'UTF8')),'hex')     end;
  v_dev  text := case when nullif(btrim(coalesce(p_device,'')),'') is null then null else encode(sha256(convert_to(p_device,'UTF8')),'hex') end;
  v_ipn  int;  v_devn int;
  IP_LIMIT  constant int := 50;
  DEV_LIMIT constant int := 10;
begin
  select * into v_s from interview_sessions where token_hash=encode(sha256(convert_to(p_token,'UTF8')),'hex') for update;
  if v_s.id is null or v_s.revoked_at is not null or v_s.expires_at < now() then
    raise exception 'この応募URLは使えません（期限切れ・停止）'; end if;
  if not v_s.is_open then raise exception 'ただいま受付を終了しています。面接の担当者にご確認ください。'; end if;
  if v_ip is not null then
    select count(*) into v_ipn from recruit_submit_log where ip_hash=v_ip and created_at > now() - interval '10 minutes';
    if v_ipn >= IP_LIMIT then raise exception '送信が混み合っています。少し時間をおいてもう一度お試しください。'; end if; end if;
  if v_dev is not null then
    select count(*) into v_devn from recruit_submit_log where device_hash=v_dev and created_at > now() - interval '10 minutes';
    if v_devn >= DEV_LIMIT then raise exception '送信が混み合っています。少し時間をおいてもう一度お試しください。'; end if; end if;

  v_name := btrim(coalesce(p_payload->>'name',''));
  if v_name='' then raise exception 'お名前を入れてください'; end if;
  v_store  := nullif(p_payload->>'store_id','')::uuid;
  v_source := nullif(p_payload->>'source_id','')::uuid;
  if v_store is not null and not exists (select 1 from stores where id=v_store and tenant_id=v_s.tenant_id) then v_store := null; end if;
  if v_source is not null and not exists (select 1 from recruit_sources where id=v_source and tenant_id=v_s.tenant_id) then v_source := null; end if;

  v_tc := p_payload->'answers'->'type_check'->'result';
  if v_tc is not null then
    v_tm := case when coalesce((v_tc->>'balance')::boolean, false) then 'balance' else (v_tc->'main'->>0) end;
  end if;

  insert into applications (tenant_id, session_id, store_id, source_id, applicant_name, type_main)
    values (v_s.tenant_id, v_s.id, v_store, v_source, v_name, v_tm) returning id into v_app;
  insert into application_private (application_id, tenant_id, contact, age, answers)
    values (v_app, v_s.tenant_id, nullif(btrim(coalesce(p_payload->>'contact','')),''), nullif(p_payload->>'age','')::int, coalesce(p_payload->'answers','{}'::jsonb));

  insert into recruit_submit_log (tenant_id, session_id, ip_hash, device_hash) values (v_s.tenant_id, v_s.id, v_ip, v_dev);
  delete from recruit_submit_log where created_at < now() - interval '1 day';
  update interview_sessions set used_count = used_count + 1 where id=v_s.id;
  return true;
end $$;
grant execute on function submit_application(text,jsonb,text,text) to anon, authenticated;

-- 6) 採用したら名簿にタイプを引き継ぐ（トリガー。application_private の type_check.result から）
create or replace function recruit_copy_type_on_hire()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
declare v_r jsonb; v_main text[]; v_sub text; v_bal boolean; v_ver text;
begin
  if new.status='hired' and new.hired_person_id is not null and (old.status is distinct from 'hired') then
    select ap.answers->'type_check'->'result' into v_r from application_private ap where ap.application_id=new.id;
    if v_r is not null then
      select array(select jsonb_array_elements_text(coalesce(v_r->'main','[]'::jsonb))) into v_main;
      v_sub := v_r->>'sub'; v_bal := coalesce((v_r->>'balance')::boolean,false);
      select coalesce(ap.answers->'type_check'->>'version','v1') into v_ver from application_private ap where ap.application_id=new.id;
      insert into person_type_check (person_id, tenant_id, main, sub, balance, version)
        values (new.hired_person_id, new.tenant_id, coalesce(v_main,'{}'), v_sub, v_bal, coalesce(v_ver,'v1'))
      on conflict (person_id) do update set main=excluded.main, sub=excluded.sub, balance=excluded.balance, version=excluded.version, diagnosed_at=now();
    end if;
  end if;
  return new;
end $$;
drop trigger if exists trg_recruit_copy_type on applications;
create trigger trg_recruit_copy_type after update on applications for each row execute function recruit_copy_type_on_hire();


-- ===== 20261221090000_shifts.sql =====
-- DO'reS シフト v1（半月ごと）。区分DOS。代表 2026-12-21。
--  流れ：アルバイトが入れる日だけ希望→締切→店長がシミュレーター画面で組む→公開。社員は休み希望を半月1日。
--  締切既定：1〜15日分＝前月20日／16〜末日分＝当月5日。時間帯既定：ランチ11:00-14:00・ディナー18:00-23:00。店ごとに変更可。
--  shifts から labor_plan・store_labor_daily（予定）を自動生成。ヘルプは labor_help。人件費・時給はアルバイトに出さない。

-- 便利：今の人が店に所属しているか
create or replace function shift_is_member(p_store uuid) returns boolean language sql stable security definer set search_path=public,pg_temp as $$
  select exists (select 1 from assignments a where a.person_id=current_person_id() and a.store_id=p_store and a.end_on is null);
$$;
grant execute on function shift_is_member(uuid) to authenticated;

-- 0) 店のシフト設定（時間帯・締切日）
create table if not exists shift_store_setting (
  store_id uuid primary key references stores(id) on delete cascade,
  tenant_id uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  lunch_start int not null default 660, lunch_end int not null default 840,
  dinner_start int not null default 1080, dinner_end int not null default 1380,
  deadline_a_day int not null default 20, -- 1〜15日分の締切（前月の何日）
  deadline_b_day int not null default 5,  -- 16〜末日分の締切（当月の何日）
  use_shifts boolean not null default false, -- この店でシフト機能を使う（ON＝シミュレーターがシフト画面）
  updated_by uuid references people(id) on delete set null, updated_at timestamptz not null default now()
);
alter table shift_store_setting enable row level security;
drop policy if exists sss_sel on shift_store_setting;
create policy sss_sel on shift_store_setting for select to authenticated using (tenant_id=current_tenant_id() and (shift_is_member(store_id) or can_see_sales(store_id)));
create or replace function set_shift_store_setting(p_store uuid, p_ls int, p_le int, p_ds int, p_de int, p_da int, p_db int, p_use boolean)
returns void language plpgsql security definer set search_path=public,pg_temp as $$
begin
  if not can_manage_store_staff(p_store) then raise exception 'シフトの設定は店長以上・SV・本部だけです'; end if;
  insert into shift_store_setting (store_id, tenant_id, lunch_start, lunch_end, dinner_start, dinner_end, deadline_a_day, deadline_b_day, use_shifts, updated_by)
    values (p_store, current_tenant_id(), coalesce(p_ls,660), coalesce(p_le,840), coalesce(p_ds,1080), coalesce(p_de,1380), coalesce(p_da,20), coalesce(p_db,5), coalesce(p_use,false), current_person_id())
  on conflict (store_id) do update set lunch_start=excluded.lunch_start, lunch_end=excluded.lunch_end, dinner_start=excluded.dinner_start, dinner_end=excluded.dinner_end,
    deadline_a_day=excluded.deadline_a_day, deadline_b_day=excluded.deadline_b_day, use_shifts=excluded.use_shifts, updated_by=current_person_id(), updated_at=now();
end $$;
revoke execute on function set_shift_store_setting(uuid,int,int,int,int,int,int,boolean) from public, anon;
grant execute on function set_shift_store_setting(uuid,int,int,int,int,int,int,boolean) to authenticated;

-- 1) 必要人数（店×平日/土日祝×ランチ/ディナー）
create table if not exists shift_need (
  store_id uuid not null references stores(id) on delete cascade,
  tenant_id uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  dow_kind text not null check (dow_kind in ('weekday','holiday')),
  slot text not null check (slot in ('lunch','dinner')),
  need_count int not null default 0,
  primary key (store_id, dow_kind, slot)
);
alter table shift_need enable row level security;
drop policy if exists sn_sel on shift_need;
create policy sn_sel on shift_need for select to authenticated using (tenant_id=current_tenant_id() and (shift_is_member(store_id) or can_see_sales(store_id)));
create or replace function set_shift_need(p_store uuid, p_dow text, p_slot text, p_count int)
returns void language plpgsql security definer set search_path=public,pg_temp as $$
begin
  if not can_manage_store_staff(p_store) then raise exception '必要人数は店長以上・SV・本部だけです'; end if;
  insert into shift_need (store_id, tenant_id, dow_kind, slot, need_count) values (p_store, current_tenant_id(), p_dow, p_slot, greatest(0,coalesce(p_count,0)))
  on conflict (store_id, dow_kind, slot) do update set need_count=excluded.need_count;
end $$;
revoke execute on function set_shift_need(uuid,text,text,int) from public, anon;
grant execute on function set_shift_need(uuid,text,text,int) to authenticated;

-- 2) 半月の期間
create table if not exists shift_periods (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  store_id uuid not null references stores(id) on delete cascade,
  start_on date not null, end_on date not null, submit_deadline date,
  status text not null default 'collecting' check (status in ('collecting','building','published','locked')),
  created_by uuid references people(id) on delete set null, created_at timestamptz not null default now(),
  unique (store_id, start_on)
);
alter table shift_periods enable row level security;
drop policy if exists sp_sel on shift_periods;
create policy sp_sel on shift_periods for select to authenticated using (tenant_id=current_tenant_id() and (shift_is_member(store_id) or can_see_sales(store_id)));

-- その日の半月期間を取得（無ければ作る）。設定の締切日から submit_deadline を計算。店の所属者か管理者が呼べる。
create or replace function shift_period_ensure(p_store uuid, p_date date)
returns uuid language plpgsql security definer set search_path=public,pg_temp as $$
declare v_id uuid; v_s date; v_e date; v_dl date; v_da int := 20; v_db int := 5; v_first boolean;
begin
  if not (shift_is_member(p_store) or can_see_sales(p_store)) then raise exception '権限がありません'; end if;
  select deadline_a_day, deadline_b_day into v_da, v_db from shift_store_setting where store_id=p_store;
  v_da := coalesce(v_da,20); v_db := coalesce(v_db,5);
  v_first := extract(day from p_date)::int <= 15;
  if v_first then
    v_s := date_trunc('month', p_date)::date;
    v_e := v_s + 14;
    v_dl := (date_trunc('month', p_date) - interval '1 month')::date + (least(v_da, extract(day from (date_trunc('month', p_date)::date - 1))::int) - 1);
  else
    v_s := date_trunc('month', p_date)::date + 15;
    v_e := (date_trunc('month', p_date) + interval '1 month')::date - 1;
    v_dl := date_trunc('month', p_date)::date + (least(v_db, extract(day from ((date_trunc('month',p_date)+interval '1 month')::date - 1))::int) - 1);
  end if;
  select id into v_id from shift_periods where store_id=p_store and start_on=v_s;
  if v_id is null then
    insert into shift_periods (tenant_id, store_id, start_on, end_on, submit_deadline, created_by)
      values (current_tenant_id(), p_store, v_s, v_e, v_dl, current_person_id()) returning id into v_id;
  end if;
  return v_id;
end $$;
revoke execute on function shift_period_ensure(uuid,date) from public, anon;
grant execute on function shift_period_ensure(uuid,date) to authenticated;

-- 3) 希望（人×日。入れる日だけ）
create table if not exists shift_requests (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  period_id uuid not null references shift_periods(id) on delete cascade,
  store_id uuid not null references stores(id) on delete cascade,
  person_id uuid not null references people(id) on delete cascade,
  business_date date not null, start_min int not null, end_min int not null, memo text,
  help_ok boolean not null default false, help_stores uuid[] not null default '{}',
  submitted_at timestamptz not null default now(),
  unique (person_id, business_date)
);
alter table shift_requests enable row level security;
drop policy if exists sr_sel on shift_requests;
create policy sr_sel on shift_requests for select to authenticated using (
  tenant_id=current_tenant_id() and (person_id=current_person_id() or can_manage_store_staff(store_id)));
-- ④「ヘルプに来られる人」：help_ok で p_store を選んだ人の、その日の希望（関数経由＝RLS素通り）
create or replace function shift_help_candidates(p_store uuid, p_date date)
returns table(person_id uuid, name text, start_min int, end_min int, from_store uuid, from_store_name text)
language plpgsql security definer set search_path=public,pg_temp as $$
begin
  if not can_manage_store_staff(p_store) then raise exception '権限がありません'; end if;
  return query
    select sr.person_id, pe.display_name, sr.start_min, sr.end_min, sr.store_id, st.name
    from shift_requests sr join people pe on pe.id=sr.person_id join stores st on st.id=sr.store_id
    where sr.tenant_id=current_tenant_id() and sr.business_date=p_date and sr.help_ok and p_store = any(sr.help_stores) and sr.store_id<>p_store;
end $$;
revoke execute on function shift_help_candidates(uuid,date) from public, anon;
grant execute on function shift_help_candidates(uuid,date) to authenticated;

-- 日ごとの希望人数（ランチ/ディナー）と必要人数。件数だけ（氏名は返さない）＝アルバイトにも出せる。
create or replace function shift_day_counts(p_store uuid, p_start date, p_end date)
returns table(business_date date, lunch int, dinner int, need_lunch int, need_dinner int)
language plpgsql stable security definer set search_path=public,pg_temp as $$
declare s shift_store_setting%rowtype;
begin
  if not (shift_is_member(p_store) or can_see_sales(p_store)) then raise exception '権限がありません'; end if;
  select * into s from shift_store_setting where store_id=p_store;
  if not found then s.lunch_start:=660; s.lunch_end:=840; s.dinner_start:=1080; s.dinner_end:=1380; end if;
  return query
  with days as (select d::date bd from generate_series(p_start, p_end, interval '1 day') d),
  req as (
    select sr.business_date bd,
      count(*) filter (where sr.start_min < s.lunch_end and sr.end_min > s.lunch_start) lc,
      count(*) filter (where sr.start_min < s.dinner_end and sr.end_min > s.dinner_start) dc
    from shift_requests sr where sr.store_id=p_store and sr.business_date between p_start and p_end group by sr.business_date
  )
  select days.bd,
    coalesce(req.lc,0)::int, coalesce(req.dc,0)::int,
    coalesce((select need_count from shift_need n where n.store_id=p_store and n.slot='lunch'
      and n.dow_kind = case when extract(dow from days.bd)::int in (0,6) or exists(select 1 from holidays h where h.holiday_date=days.bd) then 'holiday' else 'weekday' end),0)::int,
    coalesce((select need_count from shift_need n where n.store_id=p_store and n.slot='dinner'
      and n.dow_kind = case when extract(dow from days.bd)::int in (0,6) or exists(select 1 from holidays h where h.holiday_date=days.bd) then 'holiday' else 'weekday' end),0)::int
  from days left join req on req.bd=days.bd order by days.bd;
end $$;
revoke execute on function shift_day_counts(uuid,date,date) from public, anon;
grant execute on function shift_day_counts(uuid,date,date) to authenticated;

-- 希望を入れる/直す。本人は締切前のみ・自店所属。店長以上は相手を指定していつでも。
create or replace function shift_request_upsert(p_store uuid, p_date date, p_person uuid, p_start int, p_end int, p_memo text, p_help_ok boolean, p_help_stores uuid[])
returns uuid language plpgsql security definer set search_path=public,pg_temp as $$
declare v_pid uuid := shift_period_ensure(p_store, p_date); v_dl date; v_id uuid; v_self boolean;
begin
  v_self := (p_person = current_person_id());
  if v_self then
    if not shift_is_member(p_store) then raise exception 'この店に所属していません'; end if;
    select submit_deadline into v_dl from shift_periods where id=v_pid;
    if v_dl is not null and (now() at time zone 'Asia/Tokyo')::date > v_dl then raise exception '締切を過ぎています。店長にご相談ください'; end if;
  else
    if not can_manage_store_staff(p_store) then raise exception '他の人の希望を直せるのは店長以上・SV・本部だけです'; end if;
  end if;
  if coalesce(p_end,0) <= coalesce(p_start,0) then raise exception '時間を入れてください'; end if;
  insert into shift_requests (tenant_id, period_id, store_id, person_id, business_date, start_min, end_min, memo, help_ok, help_stores)
    values (current_tenant_id(), v_pid, p_store, p_person, p_date, p_start, p_end, nullif(btrim(coalesce(p_memo,'')),''), coalesce(p_help_ok,false), coalesce(p_help_stores,'{}'))
  on conflict (person_id, business_date) do update set store_id=excluded.store_id, period_id=excluded.period_id, start_min=excluded.start_min, end_min=excluded.end_min,
    memo=excluded.memo, help_ok=excluded.help_ok, help_stores=excluded.help_stores, submitted_at=now()
  returning id into v_id;
  return v_id;
end $$;
revoke execute on function shift_request_upsert(uuid,date,uuid,int,int,text,boolean,uuid[]) from public, anon;
grant execute on function shift_request_upsert(uuid,date,uuid,int,int,text,boolean,uuid[]) to authenticated;

create or replace function shift_request_delete(p_store uuid, p_date date, p_person uuid)
returns void language plpgsql security definer set search_path=public,pg_temp as $$
declare v_dl date;
begin
  if p_person = current_person_id() then
    select submit_deadline into v_dl from shift_periods sp join shift_requests sr on sr.period_id=sp.id where sr.person_id=p_person and sr.business_date=p_date;
    if v_dl is not null and (now() at time zone 'Asia/Tokyo')::date > v_dl then raise exception '締切を過ぎています'; end if;
  elsif not can_manage_store_staff(p_store) then raise exception '権限がありません'; end if;
  delete from shift_requests where person_id=p_person and business_date=p_date;
end $$;
revoke execute on function shift_request_delete(uuid,date,uuid) from public, anon;
grant execute on function shift_request_delete(uuid,date,uuid) to authenticated;

-- 4) 社員の休み希望（半月1日まで）
create table if not exists shift_day_off (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  period_id uuid not null references shift_periods(id) on delete cascade,
  store_id uuid not null references stores(id) on delete cascade,
  person_id uuid not null references people(id) on delete cascade,
  business_date date not null,
  unique (period_id, person_id)
);
alter table shift_day_off enable row level security;
drop policy if exists sdo_sel on shift_day_off;
create policy sdo_sel on shift_day_off for select to authenticated using (tenant_id=current_tenant_id() and (person_id=current_person_id() or can_manage_store_staff(store_id)));
-- 押す＝その日に設定（半月1日なので入れかわる）。同じ日をもう一度＝取り消し。
create or replace function shift_day_off_set(p_store uuid, p_date date)
returns void language plpgsql security definer set search_path=public,pg_temp as $$
declare v_pid uuid := shift_period_ensure(p_store, p_date); v_cur date; v_dl date;
begin
  if not shift_is_member(p_store) then raise exception 'この店に所属していません'; end if;
  select submit_deadline into v_dl from shift_periods where id=v_pid;
  if v_dl is not null and (now() at time zone 'Asia/Tokyo')::date > v_dl then raise exception '締切を過ぎています'; end if;
  select business_date into v_cur from shift_day_off where period_id=v_pid and person_id=current_person_id();
  if v_cur = p_date then delete from shift_day_off where period_id=v_pid and person_id=current_person_id(); return; end if;
  insert into shift_day_off (tenant_id, period_id, store_id, person_id, business_date)
    values (current_tenant_id(), v_pid, p_store, current_person_id(), p_date)
  on conflict (period_id, person_id) do update set business_date=excluded.business_date, store_id=excluded.store_id;
end $$;
revoke execute on function shift_day_off_set(uuid,date) from public, anon;
grant execute on function shift_day_off_set(uuid,date) to authenticated;

-- 5) 出勤のお願い
create table if not exists shift_asks (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  store_id uuid not null references stores(id) on delete cascade,
  business_date date not null, start_min int, end_min int, message text,
  person_id uuid not null references people(id) on delete cascade,
  status text not null default 'sent' check (status in ('sent','yes','no')),
  created_by uuid references people(id) on delete set null, created_at timestamptz not null default now(), replied_at timestamptz
);
alter table shift_asks enable row level security;
drop policy if exists sa_sel on shift_asks;
create policy sa_sel on shift_asks for select to authenticated using (tenant_id=current_tenant_id() and (person_id=current_person_id() or can_manage_store_staff(store_id)));
create or replace function shift_ask_send(p_store uuid, p_date date, p_start int, p_end int, p_message text, p_persons uuid[])
returns int language plpgsql security definer set search_path=public,pg_temp as $$
declare v_n int := 0; v_p uuid;
begin
  if not can_manage_store_staff(p_store) then raise exception '出勤のお願いは店長以上・SV・本部だけです'; end if;
  foreach v_p in array coalesce(p_persons,'{}') loop
    insert into shift_asks (tenant_id, store_id, business_date, start_min, end_min, message, person_id, created_by)
      values (current_tenant_id(), p_store, p_date, p_start, p_end, nullif(btrim(coalesce(p_message,'')),''), v_p, current_person_id());
    v_n := v_n + 1;
  end loop;
  return v_n;
end $$;
revoke execute on function shift_ask_send(uuid,date,int,int,text,uuid[]) from public, anon;
grant execute on function shift_ask_send(uuid,date,int,int,text,uuid[]) to authenticated;
create or replace function shift_ask_reply(p_id uuid, p_yes boolean)
returns void language plpgsql security definer set search_path=public,pg_temp as $$
begin
  update shift_asks set status = case when p_yes then 'yes' else 'no' end, replied_at=now()
    where id=p_id and person_id=current_person_id();
  if not found then raise exception 'お願いが見つかりません'; end if;
end $$;
revoke execute on function shift_ask_reply(uuid,boolean) from public, anon;
grant execute on function shift_ask_reply(uuid,boolean) to authenticated;

-- 6) 確定シフト
create table if not exists shifts (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  store_id uuid not null references stores(id) on delete cascade,
  business_date date not null, person_id uuid references people(id) on delete set null, name text not null,
  segments jsonb not null default '[]'::jsonb, work text not null default 'store', kind text not null default 'part',
  period_id uuid references shift_periods(id) on delete set null, version int not null default 1,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create index if not exists shifts_store_date on shifts (store_id, business_date);
alter table shifts enable row level security;
drop policy if exists sh_sel on shifts;
-- 公開済み期間は店の所属者に見える（全員分・名前だけ）。作成中は管理者だけ。
create policy sh_sel on shifts for select to authenticated using (
  tenant_id=current_tenant_id() and (
    can_manage_store_staff(store_id)
    or (shift_is_member(store_id) and exists (select 1 from shift_periods sp where sp.id=shifts.period_id and sp.status in ('published','locked')))));

create table if not exists shift_change_log (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null default current_tenant_id(),
  store_id uuid, business_date date, actor uuid references people(id) on delete set null, action text, before jsonb, after jsonb, at timestamptz not null default now()
);
alter table shift_change_log enable row level security;
drop policy if exists shl_sel on shift_change_log;
create policy shl_sel on shift_change_log for select to authenticated using (tenant_id=current_tenant_id() and can_manage_store_staff(store_id));

-- 7) shifts → labor_plan 生成（予定の時間）。shift_save_day から呼ぶ。
create or replace function shift_sync_labor(p_store uuid, p_date date)
returns void language plpgsql security definer set search_path=public,pg_temp as $$
declare v_lines jsonb;
begin
  select coalesce(jsonb_agg(l), '[]'::jsonb) into v_lines from (
    select jsonb_build_object('gid', coalesce(s.person_id::text, 'sh:'||s.id::text), 'person_id', s.person_id, 'name', s.name,
             'kind', s.kind, 'work', s.work, 'start', (seg->>'start')::int, 'end', (seg->>'end')::int) l
    from shifts s, jsonb_array_elements(s.segments) seg
    where s.store_id=p_store and s.business_date=p_date
  ) q;
  insert into labor_plan (tenant_id, store_id, business_date, input_method, lines, help_out, sales_mode, manual_sales, total_hours, labor_cost, part_cost, staff_cost, warnings, created_by)
    values (current_tenant_id(), p_store, p_date, 'dores_shift', v_lines, '[]'::jsonb, 'target', null, 0,0,0,0,'[]'::jsonb, current_person_id())
  on conflict (store_id, business_date) do update set input_method='dores_shift', lines=v_lines, updated_at=now();
  perform labor_recompute(p_store, p_date); -- 自分の勤務＋もらうヘルプで集計し直す
end $$;
grant execute on function shift_sync_labor(uuid, date) to authenticated;

-- 店長が1日分のシフトを保存（シミュレーター画面から）。p_lines=[{person_id,name,kind,work,segments:[{start,end}]}]
create or replace function shift_save_day(p_store uuid, p_date date, p_rows jsonb)
returns void language plpgsql security definer set search_path=public,pg_temp as $$
declare v_pid uuid := shift_period_ensure(p_store, p_date); r jsonb;
begin
  if not can_manage_store_staff(p_store) then raise exception 'シフトを組めるのは店長以上・SV・本部だけです'; end if;
  delete from shifts where store_id=p_store and business_date=p_date;
  for r in select value from jsonb_array_elements(coalesce(p_rows,'[]'::jsonb)) loop
    if jsonb_array_length(coalesce(r->'segments','[]'::jsonb)) = 0 then continue; end if;
    insert into shifts (tenant_id, store_id, business_date, person_id, name, segments, work, kind, period_id)
      values (current_tenant_id(), p_store, p_date, nullif(r->>'person_id','')::uuid, coalesce(r->>'name','（名前なし）'),
              r->'segments', coalesce(r->>'work','store'), coalesce(r->>'kind','part'), v_pid);
  end loop;
  perform shift_sync_labor(p_store, p_date);
end $$;
revoke execute on function shift_save_day(uuid,date,jsonb) from public, anon;
grant execute on function shift_save_day(uuid,date,jsonb) to authenticated;

-- 公開（半月）。status→published。公開後の変更はログ＋通知（通知は画面側/別途）。
create or replace function shift_publish(p_period uuid)
returns void language plpgsql security definer set search_path=public,pg_temp as $$
declare v_store uuid;
begin
  select store_id into v_store from shift_periods where id=p_period and tenant_id=current_tenant_id();
  if v_store is null then raise exception '期間が見つかりません'; end if;
  if not can_manage_store_staff(v_store) then raise exception '公開できるのは店長以上・SV・本部だけです'; end if;
  update shift_periods set status='published' where id=p_period;
  insert into shift_change_log (store_id, business_date, actor, action, after) values (v_store, null, current_person_id(), 'publish', jsonb_build_object('period', p_period));
end $$;
revoke execute on function shift_publish(uuid) from public, anon;
grant execute on function shift_publish(uuid) to authenticated;

-- 8) 機能の登録（stageは変えない＝既存の段階を尊重）
insert into features (key, name, description, stage, layer, current_version, sort_order, category, parent_key, requires_key) values
  ('shifts','シフト','半月ごとのシフト希望・作成・公開（らくしふと同じ流れ）','developing','FUTURE','v1.0',280,'store',null,null),
  ('timecard','タイムカード','お店のiPadで打刻し、実働時間をPL・Yリーグに反映','developing','FUTURE','v1.0',290,'store',null,null)
on conflict (key) do update set name=excluded.name, description=excluded.description, category=excluded.category,
  layer=excluded.layer, parent_key=excluded.parent_key, requires_key=excluded.requires_key, sort_order=excluded.sort_order;


-- ===== 20261221100000_daily_report_exempt.sql =====
-- DO'reS 日報を書かない人（代表・会長など）の設定。区分DOS。代表 2026-12-18。
--  役割は増やさず、人ごとの設定 daily_report_exempt。通知・提出率・まだの一覧・ホーム催促から外す。書こうと思えば書ける。変えられるのは本部だけ。

-- 1) 列
alter table people add column if not exists daily_report_exempt boolean not null default false;
comment on column people.daily_report_exempt is '日報を書かない人（代表・会長など）。通知・提出率・まだの一覧から外す。書くことはできる。';

-- 2) 本部だけが切り替え（変更は people_admin_log に記録）
create or replace function set_daily_report_exempt(p_person uuid, p_exempt boolean)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare v_old boolean;
begin
  if not is_mas() then raise exception '変えられるのは本部だけです'; end if;
  select daily_report_exempt into v_old from people where id=p_person and tenant_id=current_tenant_id();
  if v_old is null then raise exception 'その人は見つかりません'; end if;
  if v_old is distinct from coalesce(p_exempt,false) then
    update people set daily_report_exempt=coalesce(p_exempt,false) where id=p_person;
    insert into people_admin_log (tenant_id, person_id, field, old_value, new_value, reason, changed_by)
      values (current_tenant_id(), p_person, 'daily_report_exempt', v_old::text, coalesce(p_exempt,false)::text, '日報を書かない設定', current_person_id());
  end if;
end $$;
revoke execute on function set_daily_report_exempt(uuid, boolean) from public, anon;
grant execute on function set_daily_report_exempt(uuid, boolean) to authenticated;

-- 3) 提出率（1人）：exempt の人は should を0に（分母に入れない）
create or replace function daily_report_rates(p_person uuid, p_from date, p_to date)
returns table (should_days int, pure_days int, result_days int) language sql stable security definer set search_path = public, pg_temp as $$
  with s as (select started_on from daily_report_settings where tenant_id=current_tenant_id()),
  days as (
    select d::date as d
    from generate_series(greatest(p_from, coalesce((select started_on from s), p_from)),
                         least(p_to, dr_jst_today()), interval '1 day') g(d)
  ),
  should as (
    select dd.d from days dd
    where not exists (select 1 from people pe where pe.id=p_person and pe.daily_report_exempt)  -- 書かない人は分母に入れない
    and exists (
      select 1 from assignments a where a.person_id=p_person and a.store_id is not null
        and a.start_on <= dd.d and (a.end_on is null or a.end_on >= dd.d))
    and not exists (
      select 1 from daily_report_days_off o where o.person_id=p_person and o.off_date=dd.d and o.tenant_id=current_tenant_id())
  )
  select
    (select count(*) from should)::int,
    (select count(*) from should sh join daily_reports r on r.person_id=p_person and r.report_date=sh.d and r.tenant_id=current_tenant_id() and r.on_time is true)::int,
    (select count(*) from should sh join daily_reports r on r.person_id=p_person and r.report_date=sh.d and r.tenant_id=current_tenant_id() and r.status='submitted')::int
  where (p_person = current_person_id() or can_see_person(p_person));
$$;
grant execute on function daily_report_rates(uuid,date,date) to authenticated;

-- 4) 提出率（範囲）：exempt を一覧（分母）から外す
create or replace function daily_report_rates_scope(p_from date, p_to date, p_store uuid default null)
returns table (person_id uuid, display_name text, store_name text, should_days int, pure_days int, result_days int)
language sql stable security definer set search_path = public, pg_temp as $$
  with days as (
    select d::date as d from generate_series(
      greatest(p_from, coalesce((select started_on from daily_report_settings where tenant_id=current_tenant_id()), p_from)),
      least(p_to, dr_jst_today()), interval '1 day') g(d)
  ),
  ppl as (
    select distinct on (p.id) p.id, p.display_name, s.name as store_name
    from people p
    join employment_history e on e.person_id=p.id and e.kind='employee' and e.end_on is null
    join assignments a on a.person_id=p.id and a.store_id is not null and a.end_on is null
    join stores s on s.id=a.store_id
    where p.tenant_id=current_tenant_id() and p.employment_status<>'resigned' and not p.daily_report_exempt
      and can_see_person(p.id) and (p_store is null or a.store_id=p_store)
    order by p.id, case when a.assignment_type='primary' then 0 else 1 end
  ),
  should as (
    select pp.id pid, dd.d
    from ppl pp cross join days dd
    where exists (select 1 from assignments a where a.person_id=pp.id and a.store_id is not null and a.start_on<=dd.d and (a.end_on is null or a.end_on>=dd.d))
      and not exists (select 1 from daily_report_days_off o where o.person_id=pp.id and o.off_date=dd.d and o.tenant_id=current_tenant_id())
  )
  select pp.id, pp.display_name, pp.store_name,
    (select count(*) from should sh where sh.pid=pp.id)::int,
    (select count(*) from should sh join daily_reports r on r.person_id=pp.id and r.report_date=sh.d and r.tenant_id=current_tenant_id() and r.on_time is true where sh.pid=pp.id)::int,
    (select count(*) from should sh join daily_reports r on r.person_id=pp.id and r.report_date=sh.d and r.tenant_id=current_tenant_id() and r.status='submitted' where sh.pid=pp.id)::int
  from ppl pp
  order by pp.store_name nulls last, pp.display_name;
$$;
grant execute on function daily_report_rates_scope(date,date,uuid) to authenticated;

-- 5) まだ出していない人：exempt を外す
create or replace function daily_report_not_submitted(p_date date, p_store uuid default null)
returns table (person_id uuid, display_name text, store_name text)
language sql stable security definer set search_path = public, pg_temp as $$
  select distinct on (p.id) p.id, p.display_name, s.name
  from people p
  join employment_history e on e.person_id=p.id and e.kind='employee' and e.end_on is null
  join assignments a on a.person_id=p.id and a.store_id is not null and a.end_on is null and a.start_on<=p_date
  join stores s on s.id=a.store_id
  where p.tenant_id=current_tenant_id() and p.employment_status<>'resigned' and not p.daily_report_exempt
    and can_see_person(p.id) and (p_store is null or a.store_id=p_store)
    and p_date >= coalesce((select started_on from daily_report_settings where tenant_id=current_tenant_id()), p_date)
    and not exists (select 1 from daily_report_days_off o where o.person_id=p.id and o.off_date=p_date and o.tenant_id=current_tenant_id())
    and not exists (select 1 from daily_reports r where r.person_id=p.id and r.report_date=p_date and r.tenant_id=current_tenant_id() and r.status='submitted')
  order by p.id, s.name;
$$;
grant execute on function daily_report_not_submitted(date,uuid) to authenticated;

-- 6) 書き忘れ通知から exempt を外す（notifications_due の最後のフィルタに追加）
create or replace function notifications_due(p_now timestamptz default now())
returns table(tenant_id uuid, person_id uuid, type text, ref text, title text, body text, url text)
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  v_jts timestamp := (p_now at time zone 'Asia/Tokyo');
  v_d date := v_jts::date;
  v_h int := extract(hour from v_jts)::int;
  v_tom date := v_d + 1;
  v_yes date := v_d - 1;
begin
  if v_h < 7 then return; end if;
  return query
  with cand(tenant_id, person_id, type, ref, title, body, url) as (
    select p.tenant_id, p.id, 'daily_missing'::text, v_d::text,
      '日報の書き忘れ'::text, '今日の日報がまだです（締切 25時）'::text, '/'::text
    from people p
    join notification_settings s on s.tenant_id = p.tenant_id and s.type='daily_missing' and s.enabled and s.hour = v_h
    where p.employment_status='active'
      and exists (select 1 from role_grants g where g.person_id=p.id and g.end_on is null and g.start_on<=v_d and g.role in ('MEM','LEA','AREA','MGR','MAS'))
      and not exists (select 1 from daily_reports r where r.person_id=p.id and r.report_date=v_d)
      and not exists (select 1 from daily_report_days_off o where o.person_id=p.id and o.off_date=v_d)
    union all
    select t.tenant_id, t.assignee_person_id, 'task_due', t.id::text,
      'タスクの期限', t.title || '（' || case when t.due_on=v_d then '今日が期限' else '期限切れ' end || '）', '/tasks'
    from tasks t
    join notification_settings s on s.tenant_id = t.tenant_id and s.type='task_due' and s.enabled and s.hour = v_h
    where t.kind='personal' and t.assignee_person_id is not null and t.status<>'done'
      and (t.due_on = v_d or t.due_on = v_yes)
    union all
    select m.tenant_id, m.person_id, 'overdue_summary', v_d::text,
      '期限切れのまとめ', '期限切れのタスクが ' || m.cnt || '件あります', '/tasks/overdue'
    from (
      select g.tenant_id, g.person_id, count(distinct t.id) as cnt
      from role_grants g
      join tasks t on t.tenant_id=g.tenant_id and t.status<>'done' and t.due_on < v_d and t.store_id is not null
      join stores st on st.id = t.store_id
      where g.end_on is null and g.start_on<=v_d
        and ( g.role='MAS'
           or (g.role='LEA' and g.scope='store' and g.scope_id=t.store_id)
           or (g.role in ('AREA','MGR') and g.scope='area' and g.scope_id=st.area_id)
           or (g.role in ('AREA','MGR') and g.scope='store' and g.scope_id=t.store_id) )
      group by g.tenant_id, g.person_id
    ) m
    join notification_settings s on s.tenant_id = m.tenant_id and s.type='overdue_summary' and s.enabled and s.hour = v_h
    where m.cnt > 0
    union all
    select n.tenant_id, r.pid, 'notice', n.id::text, 'お知らせ', n.title, '/notices'
    from notices n
    join notification_settings s on s.tenant_id = n.tenant_id and s.type='notice' and s.enabled
    cross join lateral (
      select distinct pid from (
        select p.id as pid from notice_targets nt join people p on p.tenant_id=n.tenant_id and p.employment_status='active'
          where nt.notice_id=n.id and nt.active and nt.target_type='all'
        union select nt.target_id from notice_targets nt where nt.notice_id=n.id and nt.active and nt.target_type='person'
        union select a.person_id from notice_targets nt join assignments a on a.store_id=nt.target_id and a.end_on is null
          where nt.notice_id=n.id and nt.active and nt.target_type='store'
        union select a.person_id from notice_targets nt join stores st on st.area_id=nt.target_id
            join assignments a on a.store_id=st.id and a.end_on is null
          where nt.notice_id=n.id and nt.active and nt.target_type='area'
        union select rh.person_id from notice_targets nt join rank_history rh on rh.rank_id=nt.target_id
          where nt.notice_id=n.id and nt.active and nt.target_type='rank'
            and rh.achieved_on=(select max(achieved_on) from rank_history r2 where r2.person_id=rh.person_id)
      ) u(pid)
    ) r
    where n.status='published' and n.published_at is not null and n.published_at >= p_now - interval '36 hours'
    union all
    select e.tenant_id, r.pid, 'schedule', e.id::text || ':' || v_tom::text, '予定', e.title || '（明日）', '/calendar'
    from calendar_events e
    join notification_settings s on s.tenant_id = e.tenant_id and s.type='schedule' and s.enabled and s.hour = v_h
    cross join lateral (
      select distinct pid from (
        select p.id from calendar_targets ct join people p on p.tenant_id=e.tenant_id and p.employment_status='active'
          where ct.event_id=e.id and ct.kind='all'
        union select ct.ref_id from calendar_targets ct where ct.event_id=e.id and ct.kind='person'
        union select a.person_id from calendar_targets ct join assignments a on a.store_id=ct.ref_id and a.end_on is null
          where ct.event_id=e.id and ct.kind='store'
        union select a.person_id from calendar_targets ct join stores st on st.area_id=ct.ref_id
            join assignments a on a.store_id=st.id and a.end_on is null
          where ct.event_id=e.id and ct.kind='area'
      ) u(pid)
    ) r(pid)
    where e.recur_freq='none' and e.status<>'cancelled'
      and (e.starts_at at time zone 'Asia/Tokyo')::date = v_tom
    union all
    select c.tenant_id, dr.person_id, 'report_comment', c.id::text, '日報へのコメント', '日報にコメントがつきました', '/report'
    from daily_report_comments c
    join daily_reports dr on dr.id = c.report_id
    join notification_settings s on s.tenant_id = c.tenant_id and s.type='report_comment' and s.enabled
    where c.author_person_id <> dr.person_id and c.created_at >= p_now - interval '36 hours'
  )
  select c.tenant_id, c.person_id, c.type, c.ref, c.title, c.body, c.url
  from cand c
  where c.person_id is not null
    and not exists (select 1 from notification_log l where l.person_id=c.person_id and l.type=c.type and l.ref=c.ref)
    and not exists (select 1 from role_grants g where g.person_id=c.person_id and g.end_on is null and g.start_on<=v_d and g.role='PART')
    -- 日報を書かない人（代表など）には「書き忘れ」を送らない
    and not (c.type='daily_missing' and exists (select 1 from people pp where pp.id=c.person_id and pp.daily_report_exempt));
end $$;
revoke execute on function notifications_due(timestamptz) from public, anon, authenticated;
grant  execute on function notifications_due(timestamptz) to service_role;


-- ===== 20261221110000_shift_notifications.sql =====
-- DO'reS シフトの通知。代表 2026-12-18。区分DOS。
--  shift_deadline（締切の2日前・前日に、まだ出していない人へ）と shift_changed（公開後に変わったとき本人へ）。
--  シフトはアルバイト向けなので、この2種類だけはアルバイト(PART)にも届ける（ほかの通知は従来どおり社員だけ）。

-- 1) 公開後の変更を本人ごとに記録できるよう person_id を足す
alter table shift_change_log add column if not exists person_id uuid references people(id) on delete cascade;

-- 2) shift_save_day：公開中(published/locked)の日を直したら、関わる人ごとに変更ログを残す（＝通知のもと）
create or replace function shift_save_day(p_store uuid, p_date date, p_rows jsonb)
returns void language plpgsql security definer set search_path=public,pg_temp as $$
declare v_pid uuid := shift_period_ensure(p_store, p_date); r jsonb; v_status text; v_old uuid[]; v_p uuid;
begin
  if not can_manage_store_staff(p_store) then raise exception 'シフトを組めるのは店長以上・SV・本部だけです'; end if;
  select status into v_status from shift_periods where id=v_pid;
  select array_agg(distinct person_id) into v_old from shifts where store_id=p_store and business_date=p_date and person_id is not null;
  delete from shifts where store_id=p_store and business_date=p_date;
  for r in select value from jsonb_array_elements(coalesce(p_rows,'[]'::jsonb)) loop
    if jsonb_array_length(coalesce(r->'segments','[]'::jsonb)) = 0 then continue; end if;
    insert into shifts (tenant_id, store_id, business_date, person_id, name, segments, work, kind, period_id)
      values (current_tenant_id(), p_store, p_date, nullif(r->>'person_id','')::uuid, coalesce(r->>'name','（名前なし）'),
              r->'segments', coalesce(r->>'work','store'), coalesce(r->>'kind','part'), v_pid);
  end loop;
  perform shift_sync_labor(p_store, p_date);
  if v_status in ('published','locked') then
    for v_p in
      select distinct pid from (
        select unnest(coalesce(v_old,'{}'::uuid[])) pid
        union
        select person_id from shifts where store_id=p_store and business_date=p_date and person_id is not null
      ) u(pid) where pid is not null
    loop
      insert into shift_change_log (store_id, business_date, actor, action, person_id)
        values (p_store, p_date, current_person_id(), 'edit', v_p);
    end loop;
  end if;
end $$;
revoke execute on function shift_save_day(uuid,date,jsonb) from public, anon;
grant execute on function shift_save_day(uuid,date,jsonb) to authenticated;

-- 3) 通知の種類を2つ足す（本部トグル・既定時刻・本人プレフ・初期値）
create or replace function notification_default(p_type text, p_which text)
returns int language sql immutable set search_path = public, pg_temp as $$
  select case p_type
    when 'daily_missing'   then case p_which when 'hour' then 23 else 1 end
    when 'task_due'        then case p_which when 'hour' then 9  else 1 end
    when 'overdue_summary' then case p_which when 'hour' then 9  else 1 end
    when 'schedule'        then case p_which when 'hour' then 18 else 1 end
    when 'notice'          then case p_which when 'hour' then -1 else 1 end
    when 'report_comment'  then case p_which when 'hour' then -1 else 1 end
    when 'shift_deadline'  then case p_which when 'hour' then 18 else 1 end  -- 締切の前日・2日前の18時
    when 'shift_changed'   then case p_which when 'hour' then -1 else 1 end  -- 変わったとき（時刻なし）
    else case p_which when 'hour' then -1 else 1 end
  end;
$$;
grant execute on function notification_default(text,text) to authenticated;

create or replace function set_notification_enabled(p_type text, p_enabled boolean)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare v_tenant uuid := current_acting_tenant_id();
begin
  if not (is_mas() or is_platform_operator()) then raise exception '権限がありません（本部だけ）'; end if;
  if p_type not in ('daily_missing','task_due','overdue_summary','schedule','notice','report_comment','shift_deadline','shift_changed') then
    raise exception '不明な通知の種類です';
  end if;
  insert into notification_settings (tenant_id, type, hour, enabled, updated_by)
    values (v_tenant, p_type, notification_default(p_type, 'hour'), p_enabled, current_person_id())
  on conflict (tenant_id, type) do update
    set enabled = excluded.enabled, updated_by = current_person_id(), updated_at = now();
end $$;
revoke execute on function set_notification_enabled(text, boolean) from public, anon;
grant  execute on function set_notification_enabled(text, boolean) to authenticated;

create or replace function my_company_notification_settings()
returns table(type text, enabled boolean)
language sql security definer set search_path = public, pg_temp as $$
  select t.type, coalesce(s.enabled, true) as enabled
  from (values ('daily_missing'),('task_due'),('overdue_summary'),('schedule'),('notice'),('report_comment'),('shift_deadline'),('shift_changed')) as t(type)
  left join notification_settings s
    on s.tenant_id = current_acting_tenant_id() and s.type = t.type
  where is_mas() or is_platform_operator();
$$;
grant execute on function my_company_notification_settings() to authenticated;

create or replace function my_notification_prefs()
returns table(type text, enabled boolean) language sql stable security definer set search_path = public, pg_temp as $$
  select t.type, coalesce(p.enabled, true) as enabled
  from (values ('daily_missing'),('task_due'),('overdue_summary'),('schedule'),('notice'),('report_comment'),('shift_deadline'),('shift_changed')) as t(type)
  left join notification_prefs p on p.person_id = current_person_id() and p.type = t.type;
$$;
grant execute on function my_notification_prefs() to authenticated;

-- 初期値（yellow）。既にあれば触らない。
insert into notification_settings (tenant_id, type, hour, enabled) values
  ('0000ffff-0000-0000-0000-000000000001','shift_deadline', 18, true),
  ('0000ffff-0000-0000-0000-000000000001','shift_changed',  -1, true)
on conflict (tenant_id, type) do nothing;

-- 4) notifications_due：shift_deadline・shift_changed を足す。shift_* はアルバイト(PART)にも届ける。
--    （直前の 20261221100000 の内容に、2ブロック追加＋最後のPART除外を shift_* だけ素通りに）
create or replace function notifications_due(p_now timestamptz default now())
returns table(tenant_id uuid, person_id uuid, type text, ref text, title text, body text, url text)
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  v_jts timestamp := (p_now at time zone 'Asia/Tokyo');
  v_d date := v_jts::date;
  v_h int := extract(hour from v_jts)::int;
  v_tom date := v_d + 1;
  v_yes date := v_d - 1;
begin
  if v_h < 7 then return; end if;
  return query
  with cand(tenant_id, person_id, type, ref, title, body, url) as (
    select p.tenant_id, p.id, 'daily_missing'::text, v_d::text,
      '日報の書き忘れ'::text, '今日の日報がまだです（締切 25時）'::text, '/'::text
    from people p
    join notification_settings s on s.tenant_id = p.tenant_id and s.type='daily_missing' and s.enabled and s.hour = v_h
    where p.employment_status='active'
      and exists (select 1 from role_grants g where g.person_id=p.id and g.end_on is null and g.start_on<=v_d and g.role in ('MEM','LEA','AREA','MGR','MAS'))
      and not exists (select 1 from daily_reports r where r.person_id=p.id and r.report_date=v_d)
      and not exists (select 1 from daily_report_days_off o where o.person_id=p.id and o.off_date=v_d)
    union all
    select t.tenant_id, t.assignee_person_id, 'task_due', t.id::text,
      'タスクの期限', t.title || '（' || case when t.due_on=v_d then '今日が期限' else '期限切れ' end || '）', '/tasks'
    from tasks t
    join notification_settings s on s.tenant_id = t.tenant_id and s.type='task_due' and s.enabled and s.hour = v_h
    where t.kind='personal' and t.assignee_person_id is not null and t.status<>'done'
      and (t.due_on = v_d or t.due_on = v_yes)
    union all
    select m.tenant_id, m.person_id, 'overdue_summary', v_d::text,
      '期限切れのまとめ', '期限切れのタスクが ' || m.cnt || '件あります', '/tasks/overdue'
    from (
      select g.tenant_id, g.person_id, count(distinct t.id) as cnt
      from role_grants g
      join tasks t on t.tenant_id=g.tenant_id and t.status<>'done' and t.due_on < v_d and t.store_id is not null
      join stores st on st.id = t.store_id
      where g.end_on is null and g.start_on<=v_d
        and ( g.role='MAS'
           or (g.role='LEA' and g.scope='store' and g.scope_id=t.store_id)
           or (g.role in ('AREA','MGR') and g.scope='area' and g.scope_id=st.area_id)
           or (g.role in ('AREA','MGR') and g.scope='store' and g.scope_id=t.store_id) )
      group by g.tenant_id, g.person_id
    ) m
    join notification_settings s on s.tenant_id = m.tenant_id and s.type='overdue_summary' and s.enabled and s.hour = v_h
    where m.cnt > 0
    union all
    select n.tenant_id, r.pid, 'notice', n.id::text, 'お知らせ', n.title, '/notices'
    from notices n
    join notification_settings s on s.tenant_id = n.tenant_id and s.type='notice' and s.enabled
    cross join lateral (
      select distinct pid from (
        select p.id as pid from notice_targets nt join people p on p.tenant_id=n.tenant_id and p.employment_status='active'
          where nt.notice_id=n.id and nt.active and nt.target_type='all'
        union select nt.target_id from notice_targets nt where nt.notice_id=n.id and nt.active and nt.target_type='person'
        union select a.person_id from notice_targets nt join assignments a on a.store_id=nt.target_id and a.end_on is null
          where nt.notice_id=n.id and nt.active and nt.target_type='store'
        union select a.person_id from notice_targets nt join stores st on st.area_id=nt.target_id
            join assignments a on a.store_id=st.id and a.end_on is null
          where nt.notice_id=n.id and nt.active and nt.target_type='area'
        union select rh.person_id from notice_targets nt join rank_history rh on rh.rank_id=nt.target_id
          where nt.notice_id=n.id and nt.active and nt.target_type='rank'
            and rh.achieved_on=(select max(achieved_on) from rank_history r2 where r2.person_id=rh.person_id)
      ) u(pid)
    ) r
    where n.status='published' and n.published_at is not null and n.published_at >= p_now - interval '36 hours'
    union all
    select e.tenant_id, r.pid, 'schedule', e.id::text || ':' || v_tom::text, '予定', e.title || '（明日）', '/calendar'
    from calendar_events e
    join notification_settings s on s.tenant_id = e.tenant_id and s.type='schedule' and s.enabled and s.hour = v_h
    cross join lateral (
      select distinct pid from (
        select p.id from calendar_targets ct join people p on p.tenant_id=e.tenant_id and p.employment_status='active'
          where ct.event_id=e.id and ct.kind='all'
        union select ct.ref_id from calendar_targets ct where ct.event_id=e.id and ct.kind='person'
        union select a.person_id from calendar_targets ct join assignments a on a.store_id=ct.ref_id and a.end_on is null
          where ct.event_id=e.id and ct.kind='store'
        union select a.person_id from calendar_targets ct join stores st on st.area_id=ct.ref_id
            join assignments a on a.store_id=st.id and a.end_on is null
          where ct.event_id=e.id and ct.kind='area'
      ) u(pid)
    ) r(pid)
    where e.recur_freq='none' and e.status<>'cancelled'
      and (e.starts_at at time zone 'Asia/Tokyo')::date = v_tom
    union all
    select c.tenant_id, dr.person_id, 'report_comment', c.id::text, '日報へのコメント', '日報にコメントがつきました', '/report'
    from daily_report_comments c
    join daily_reports dr on dr.id = c.report_id
    join notification_settings s on s.tenant_id = c.tenant_id and s.type='report_comment' and s.enabled
    where c.author_person_id <> dr.person_id and c.created_at >= p_now - interval '36 hours'
    union all
    -- シフトの締切リマインド（2日前・前日に、まだ出していない人へ）
    select sp.tenant_id, a.person_id, 'shift_deadline', sp.id::text || ':' || v_d::text,
      'シフトの提出', 'シフトの締切が近づいています（締切 ' || to_char(sp.submit_deadline,'MM/DD') || '）', '/shift'
    from shift_periods sp
    join notification_settings s on s.tenant_id = sp.tenant_id and s.type='shift_deadline' and s.enabled and s.hour = v_h
    join assignments a on a.store_id = sp.store_id and a.end_on is null
    join people p on p.id = a.person_id and p.employment_status='active'
    where sp.status='collecting' and sp.submit_deadline in (v_d + 1, v_d + 2)
      and not exists (select 1 from shift_requests r where r.period_id=sp.id and r.person_id=a.person_id)
      and not exists (select 1 from shift_day_off o where o.period_id=sp.id and o.person_id=a.person_id)
    union all
    -- 公開後の変更（本人へ）
    select cl.tenant_id, cl.person_id, 'shift_changed', cl.id::text,
      'シフトの変更', '公開中のシフトが変わりました（' || to_char(cl.business_date,'MM/DD') || '）', '/shift'
    from shift_change_log cl
    join notification_settings s on s.tenant_id = cl.tenant_id and s.type='shift_changed' and s.enabled
    where cl.action='edit' and cl.person_id is not null and cl.at >= p_now - interval '36 hours'
  )
  select c.tenant_id, c.person_id, c.type, c.ref, c.title, c.body, c.url
  from cand c
  where c.person_id is not null
    and not exists (select 1 from notification_log l where l.person_id=c.person_id and l.type=c.type and l.ref=c.ref)
    -- アルバイト(PART)には shift_* だけ届ける（ほかは従来どおり社員だけ）
    and (c.type in ('shift_deadline','shift_changed')
         or not exists (select 1 from role_grants g where g.person_id=c.person_id and g.end_on is null and g.start_on<=v_d and g.role='PART'))
    -- 日報を書かない人（代表など）には「書き忘れ」を送らない
    and not (c.type='daily_missing' and exists (select 1 from people pp where pp.id=c.person_id and pp.daily_report_exempt));
end $$;
revoke execute on function notifications_due(timestamptz) from public, anon, authenticated;
grant  execute on function notifications_due(timestamptz) to service_role;


-- ===== 20261221120000_timecard.sql =====
-- DO'reS タイムカード v1（STEP B）。区分DOS。代表 2026-12-18。機能 key: timecard。
--  お店のiPadで打刻（端末ごとの鍵＋本人の4桁暗証番号）。店長があとから直せる（記録が残る）。
--  実働時間を store_labor_daily.actual_hours に入れて PL・Yリーグの人時売上（実際の時間）につなぐ。
--  暗証番号・端末の鍵はハッシュで保存（そのままは持たない）。打刻の時刻はサーバーの時刻を正とする。

-- 0) 端末（iPad）。鍵はハッシュで保存し、発行時だけ本体に渡す。
create table if not exists timecard_devices (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  store_id uuid not null references stores(id) on delete cascade,
  label text not null default '',
  token_hash text not null,
  registered_by uuid references people(id) on delete set null,
  created_at timestamptz not null default now(), last_used_at timestamptz, revoked_at timestamptz
);
create index if not exists tcd_store on timecard_devices (store_id);
alter table timecard_devices enable row level security;
drop policy if exists tcd_sel on timecard_devices;
create policy tcd_sel on timecard_devices for select to authenticated using (tenant_id=current_tenant_id() and can_manage_store_staff(store_id));

-- 1) 暗証番号（本人ごと・ハッシュ）。初回は店長が仮番号→本人が変える。
create table if not exists timecard_pins (
  person_id uuid primary key references people(id) on delete cascade,
  tenant_id uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  pin_hash text not null,
  must_change boolean not null default false,
  fail_count int not null default 0, locked_until timestamptz,
  updated_at timestamptz not null default now()
);
alter table timecard_pins enable row level security; -- 本人の判定はRPC経由（ここでは誰にも素の行は見せない）
drop policy if exists tcp_sel on timecard_pins;
create policy tcp_sel on timecard_pins for select to authenticated using (false);

-- 2) 打刻の生データ
create table if not exists timecard_punches (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  store_id uuid not null references stores(id) on delete cascade,
  person_id uuid not null references people(id) on delete cascade,
  business_date date not null,
  kind text not null check (kind in ('in','break_in','break_out','out')),
  punched_at timestamptz not null default now(),
  device_id uuid references timecard_devices(id) on delete set null,
  source text not null default 'device' check (source in ('device','manager_fix')),
  voided boolean not null default false,
  created_by uuid references people(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists tcp_pd on timecard_punches (person_id, business_date);
create index if not exists tcp_sd on timecard_punches (store_id, business_date);
alter table timecard_punches enable row level security;
drop policy if exists tcpu_sel on timecard_punches;
-- 本人は自分の打刻、店長以上は店の打刻
create policy tcpu_sel on timecard_punches for select to authenticated using (
  tenant_id=current_tenant_id() and (person_id=current_person_id() or can_manage_store_staff(store_id)));

-- 3) 日ごとのまとめ（打刻から作る）
create table if not exists timecard_days (
  tenant_id uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  store_id uuid not null references stores(id) on delete cascade,
  person_id uuid not null references people(id) on delete cascade,
  business_date date not null,
  in_at timestamptz, out_at timestamptz, break_min int not null default 0,
  work_min int not null default 0, night_min int not null default 0,
  updated_at timestamptz not null default now(),
  primary key (person_id, business_date, store_id)
);
alter table timecard_days enable row level security;
drop policy if exists tcday_sel on timecard_days;
create policy tcday_sel on timecard_days for select to authenticated using (
  tenant_id=current_tenant_id() and (person_id=current_person_id() or can_manage_store_staff(store_id)));

-- 4) 店長が直した記録
create table if not exists timecard_fix_log (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null default current_tenant_id(),
  store_id uuid, person_id uuid, business_date date, actor uuid references people(id) on delete set null,
  reason text, before jsonb, after jsonb, at timestamptz not null default now()
);
alter table timecard_fix_log enable row level security;
drop policy if exists tcfl_sel on timecard_fix_log;
create policy tcfl_sel on timecard_fix_log for select to authenticated using (tenant_id=current_tenant_id() and can_manage_store_staff(store_id));

-- 5) 月の締め（店×月）。締めたら本部しか直せない。
create table if not exists timecard_month_close (
  store_id uuid not null references stores(id) on delete cascade,
  tenant_id uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  month date not null, -- 月初
  closed_at timestamptz not null default now(), closed_by uuid references people(id) on delete set null,
  primary key (store_id, month)
);
alter table timecard_month_close enable row level security;
drop policy if exists tcmc_sel on timecard_month_close;
create policy tcmc_sel on timecard_month_close for select to authenticated using (tenant_id=current_tenant_id() and can_manage_store_staff(store_id));

-- ========== 便利関数 ==========
-- 打刻時刻→その打刻が属する営業日（朝5時くぎり：5時より前は前の日）
create or replace function tc_business_date(p_at timestamptz) returns date language sql immutable set search_path=public,pg_temp as $$
  select case when extract(hour from (p_at at time zone 'Asia/Tokyo')) < 5
    then ((p_at at time zone 'Asia/Tokyo')::date - 1) else (p_at at time zone 'Asia/Tokyo')::date end;
$$;

-- 営業日00:00(JST)からの分
create or replace function tc_min_of(p_date date, p_at timestamptz) returns int language sql immutable set search_path=public,pg_temp as $$
  select (extract(epoch from (p_at - (p_date::timestamp at time zone 'Asia/Tokyo')))/60)::int;
$$;

-- 2つの区間[a,b)と[c,d)の重なり分
create or replace function tc_overlap(a int, b int, c int, d int) returns int language sql immutable set search_path=public,pg_temp as $$
  select greatest(0, least(b,d) - greatest(a,c));
$$;

-- 日のまとめを打刻から作り直す（＋ store_labor_daily.actual_hours を更新）
create or replace function timecard_recompute_day(p_person uuid, p_date date, p_store uuid)
returns void language plpgsql security definer set search_path=public,pg_temp as $$
declare r record; v_open int; v_work int := 0; v_night int := 0; v_in timestamptz; v_out timestamptz; v_ten uuid;
  v_first boolean := true; v_m int; v_seg_s int; v_act numeric;
begin
  v_ten := (select tenant_id from stores where id=p_store);
  for r in
    select kind, punched_at from timecard_punches
    where person_id=p_person and business_date=p_date and store_id=p_store and not voided
    order by punched_at
  loop
    if r.kind='in' and v_first then v_in := r.punched_at; v_first := false; end if;
    if r.kind='out' then v_out := r.punched_at; end if;
    v_m := tc_min_of(p_date, r.punched_at);
    if r.kind in ('in','break_out') then v_open := v_m;
    elsif r.kind in ('break_in','out') and v_open is not null then
      v_work := v_work + greatest(0, v_m - v_open);
      -- 夜間 22:00(1320)〜翌5:00(1740)
      v_night := v_night + tc_overlap(v_open, v_m, 1320, 1740);
      v_open := null;
    end if;
  end loop;

  if v_in is null and v_out is null and v_work=0 then
    delete from timecard_days where person_id=p_person and business_date=p_date and store_id=p_store;
  else
    insert into timecard_days (tenant_id, store_id, person_id, business_date, in_at, out_at, break_min, work_min, night_min, updated_at)
      values (v_ten, p_store, p_person, p_date, v_in, v_out,
              greatest(0, case when v_in is not null and v_out is not null then (extract(epoch from (v_out - v_in))/60)::int - v_work else 0 end),
              v_work, v_night, now())
    on conflict (person_id, business_date, store_id) do update set in_at=excluded.in_at, out_at=excluded.out_at,
      break_min=excluded.break_min, work_min=excluded.work_min, night_min=excluded.night_min, updated_at=now();
  end if;

  -- 店の実働時間（打刻）をその日ぶん合計して store_labor_daily.actual_hours に入れる
  select coalesce(sum(work_min),0)/60.0 into v_act from timecard_days where store_id=p_store and business_date=p_date;
  update store_labor_daily set actual_hours=v_act where store_id=p_store and business_date=p_date;
  if not found then
    insert into store_labor_daily (tenant_id, store_id, business_date, actual_hours) values (v_ten, p_store, p_date, v_act)
    on conflict (store_id, business_date) do update set actual_hours=excluded.actual_hours;
  end if;
end $$;
grant execute on function timecard_recompute_day(uuid,date,uuid) to authenticated, service_role;

-- ========== 暗証番号 ==========
create or replace function set_my_timecard_pin(p_pin text)
returns void language plpgsql security definer set search_path=public,pg_temp as $$
declare v_me uuid := current_person_id();
begin
  if v_me is null then raise exception 'ログインが必要です'; end if;
  if p_pin !~ '^[0-9]{4}$' then raise exception '暗証番号は数字4桁です'; end if;
  insert into timecard_pins (person_id, tenant_id, pin_hash, must_change, fail_count, locked_until, updated_at)
    values (v_me, current_tenant_id(), encode(sha256(convert_to(p_pin||':'||v_me::text,'UTF8')),'hex'), false, 0, null, now())
  on conflict (person_id) do update set pin_hash=excluded.pin_hash, must_change=false, fail_count=0, locked_until=null, updated_at=now();
end $$;
revoke execute on function set_my_timecard_pin(text) from public, anon;
grant execute on function set_my_timecard_pin(text) to authenticated;

-- 店長が仮の暗証番号を出す（本人が次に変える）
create or replace function set_temp_timecard_pin(p_person uuid, p_pin text)
returns void language plpgsql security definer set search_path=public,pg_temp as $$
declare v_store uuid;
begin
  if p_pin !~ '^[0-9]{4}$' then raise exception '暗証番号は数字4桁です'; end if;
  select store_id into v_store from assignments where person_id=p_person and end_on is null and store_id is not null limit 1;
  if v_store is null or not can_manage_store_staff(v_store) then raise exception '仮番号を出せるのは店長以上・SV・本部だけです'; end if;
  insert into timecard_pins (person_id, tenant_id, pin_hash, must_change, fail_count, locked_until, updated_at)
    values (p_person, current_tenant_id(), encode(sha256(convert_to(p_pin||':'||p_person::text,'UTF8')),'hex'), true, 0, null, now())
  on conflict (person_id) do update set pin_hash=excluded.pin_hash, must_change=true, fail_count=0, locked_until=null, updated_at=now();
end $$;
revoke execute on function set_temp_timecard_pin(uuid,text) from public, anon;
grant execute on function set_temp_timecard_pin(uuid,text) to authenticated;

-- ========== 端末（iPad） ==========
-- 端末を登録（鍵を発行して1回だけ返す。ハッシュだけ保存）
create or replace function register_timecard_device(p_store uuid, p_label text)
returns text language plpgsql security definer set search_path=public,pg_temp as $$
declare v_token text;
begin
  if not can_manage_store_staff(p_store) then raise exception '端末の登録は店長以上・SV・本部だけです'; end if;
  v_token := replace(gen_random_uuid()::text,'-','') || replace(gen_random_uuid()::text,'-','');
  insert into timecard_devices (tenant_id, store_id, label, token_hash, registered_by)
    values (current_tenant_id(), p_store, coalesce(nullif(btrim(p_label),''),'iPad'), encode(sha256(convert_to(v_token,'UTF8')),'hex'), current_person_id());
  return v_token;
end $$;
revoke execute on function register_timecard_device(uuid,text) from public, anon;
grant execute on function register_timecard_device(uuid,text) to authenticated;

create or replace function revoke_timecard_device(p_id uuid)
returns void language plpgsql security definer set search_path=public,pg_temp as $$
declare v_store uuid;
begin
  select store_id into v_store from timecard_devices where id=p_id;
  if v_store is null or not can_manage_store_staff(v_store) then raise exception '権限がありません'; end if;
  update timecard_devices set revoked_at=now() where id=p_id;
end $$;
revoke execute on function revoke_timecard_device(uuid) from public, anon;
grant execute on function revoke_timecard_device(uuid) to authenticated;

-- iPad：鍵で店と「今日の人」を取る（今日シフトのある人を上に）。ログイン不要（anon）。
create or replace function timecard_roster(p_token text)
returns table(person_id uuid, name text, has_shift boolean) language plpgsql security definer set search_path=public,pg_temp as $$
declare v_store uuid; v_ten uuid; v_today date;
begin
  select store_id, tenant_id into v_store, v_ten from timecard_devices where token_hash=encode(sha256(convert_to(coalesce(p_token,''),'UTF8')),'hex') and revoked_at is null;
  if v_store is null then raise exception 'この端末は使えません'; end if;
  update timecard_devices set last_used_at=now() where token_hash=encode(sha256(convert_to(p_token,'UTF8')),'hex');
  v_today := tc_business_date(now());
  return query
    select a.person_id, pe.display_name,
      exists(select 1 from shifts s where s.store_id=v_store and s.business_date=v_today and s.person_id=a.person_id) as has_shift
    from assignments a join people pe on pe.id=a.person_id
    where a.store_id=v_store and a.end_on is null and pe.employment_status='active' and pe.tenant_id=v_ten
    order by has_shift desc, pe.display_name;
end $$;
revoke execute on function timecard_roster(text) from public;
grant execute on function timecard_roster(text) to anon, authenticated;

-- iPad：打刻（鍵＋本人＋暗証番号）。ログイン不要（anon）。サーバーの時刻を正とする。
create or replace function timecard_punch(p_token text, p_person uuid, p_pin text, p_kind text)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare v_dev uuid; v_store uuid; v_ten uuid; v_h text; v_lock timestamptz; v_fail int; v_name text; v_date date; v_at timestamptz := now();
begin
  select id, store_id, tenant_id into v_dev, v_store, v_ten from timecard_devices where token_hash=encode(sha256(convert_to(coalesce(p_token,''),'UTF8')),'hex') and revoked_at is null;
  if v_dev is null then raise exception 'この端末は使えません'; end if;
  if p_kind not in ('in','break_in','break_out','out') then raise exception '打刻の種類が不明です'; end if;
  if not exists (select 1 from assignments where person_id=p_person and store_id=v_store and end_on is null) then raise exception 'この店の人ではありません'; end if;
  select pin_hash, locked_until, fail_count into v_h, v_lock, v_fail from timecard_pins where person_id=p_person;
  if v_h is null then raise exception '暗証番号がまだ決まっていません。店長にご相談ください'; end if;
  if v_lock is not null and v_lock > now() then raise exception '少し待ってからもう一度お試しください'; end if;
  if v_h <> encode(sha256(convert_to(coalesce(p_pin,'')||':'||p_person::text,'UTF8')),'hex') then
    update timecard_pins set fail_count=fail_count+1, locked_until=case when fail_count+1>=5 then now()+interval '1 minute' else null end where person_id=p_person;
    raise exception '暗証番号がちがいます';
  end if;
  update timecard_pins set fail_count=0, locked_until=null where person_id=p_person;
  v_date := tc_business_date(v_at);
  insert into timecard_punches (tenant_id, store_id, person_id, business_date, kind, punched_at, device_id, source, created_by)
    values (v_ten, v_store, p_person, v_date, p_kind, v_at, v_dev, 'device', p_person);
  perform timecard_recompute_day(p_person, v_date, v_store);
  select display_name into v_name from people where id=p_person;
  return jsonb_build_object('ok', true, 'name', v_name, 'kind', p_kind, 'at', to_char(v_at at time zone 'Asia/Tokyo','HH24:MI'));
end $$;
revoke execute on function timecard_punch(text,uuid,text,text) from public;
grant execute on function timecard_punch(text,uuid,text,text) to anon, authenticated;

-- ========== 店長の修正・締め ==========
-- 月が締まっているか
create or replace function tc_is_closed(p_store uuid, p_date date) returns boolean language sql stable security definer set search_path=public,pg_temp as $$
  select exists(select 1 from timecard_month_close where store_id=p_store and month=date_trunc('month',p_date)::date);
$$;
grant execute on function tc_is_closed(uuid,date) to authenticated;

-- 店長が1日の出勤・退勤・休憩を直す（打刻を置き換える）。締めた月は本部だけ。
create or replace function timecard_fix_day(p_person uuid, p_date date, p_store uuid, p_in timestamptz, p_out timestamptz, p_break_min int, p_reason text)
returns void language plpgsql security definer set search_path=public,pg_temp as $$
declare v_before jsonb;
begin
  if not can_manage_store_staff(p_store) then raise exception '直せるのは店長以上・SV・本部だけです'; end if;
  if tc_is_closed(p_store, p_date) and not is_mas() then raise exception '締めた月は本部だけが直せます'; end if;
  select to_jsonb(d) into v_before from timecard_days d where person_id=p_person and business_date=p_date and store_id=p_store;
  -- 既存の打刻を「直し」で置き換える（元のは voided）
  update timecard_punches set voided=true where person_id=p_person and business_date=p_date and store_id=p_store and not voided;
  if p_in is not null then
    insert into timecard_punches (tenant_id, store_id, person_id, business_date, kind, punched_at, source, created_by)
      values (current_tenant_id(), p_store, p_person, p_date, 'in', p_in, 'manager_fix', current_person_id());
  end if;
  if p_in is not null and coalesce(p_break_min,0) > 0 and p_out is not null then
    -- 休憩は真ん中に1回入れる（分数だけ合わせる）
    insert into timecard_punches (tenant_id, store_id, person_id, business_date, kind, punched_at, source, created_by)
      values (current_tenant_id(), p_store, p_person, p_date, 'break_in', p_in + ((p_out - p_in)/2) - (make_interval(mins => p_break_min)/2), 'manager_fix', current_person_id()),
             (current_tenant_id(), p_store, p_person, p_date, 'break_out', p_in + ((p_out - p_in)/2) + (make_interval(mins => p_break_min)/2), 'manager_fix', current_person_id());
  end if;
  if p_out is not null then
    insert into timecard_punches (tenant_id, store_id, person_id, business_date, kind, punched_at, source, created_by)
      values (current_tenant_id(), p_store, p_person, p_date, 'out', p_out, 'manager_fix', current_person_id());
  end if;
  perform timecard_recompute_day(p_person, p_date, p_store);
  insert into timecard_fix_log (tenant_id, store_id, person_id, business_date, actor, reason, before, after)
    select current_tenant_id(), p_store, p_person, p_date, current_person_id(), p_reason, v_before, to_jsonb(d)
    from timecard_days d where person_id=p_person and business_date=p_date and store_id=p_store;
end $$;
revoke execute on function timecard_fix_day(uuid,date,uuid,timestamptz,timestamptz,int,text) from public, anon;
grant execute on function timecard_fix_day(uuid,date,uuid,timestamptz,timestamptz,int,text) to authenticated;

create or replace function timecard_close_month(p_store uuid, p_month date, p_close boolean)
returns void language plpgsql security definer set search_path=public,pg_temp as $$
begin
  if not can_manage_store_staff(p_store) then raise exception '締めは店長以上・SV・本部だけです'; end if;
  if p_close then
    insert into timecard_month_close (store_id, tenant_id, month, closed_by) values (p_store, current_tenant_id(), date_trunc('month',p_month)::date, current_person_id())
    on conflict (store_id, month) do nothing;
  else
    if not is_mas() then raise exception '締めをもどせるのは本部だけです'; end if;
    delete from timecard_month_close where store_id=p_store and month=date_trunc('month',p_month)::date;
  end if;
end $$;
revoke execute on function timecard_close_month(uuid,date,boolean) from public, anon;
grant execute on function timecard_close_month(uuid,date,boolean) to authenticated;

-- 書き出し（給与計算用）：番号・ニックネーム・日・出勤・退勤・休憩・実働・深夜
create or replace function timecard_export(p_store uuid, p_from date, p_to date)
returns table(employee_code text, name text, business_date date, in_at text, out_at text, break_min int, work_min int, night_min int)
language plpgsql stable security definer set search_path=public,pg_temp as $$
begin
  if not can_manage_store_staff(p_store) then raise exception '書き出しは店長以上・SV・本部だけです'; end if;
  return query
    select pe.employee_code, pe.display_name, d.business_date,
      to_char(d.in_at at time zone 'Asia/Tokyo','HH24:MI'), to_char(d.out_at at time zone 'Asia/Tokyo','HH24:MI'),
      d.break_min, d.work_min, d.night_min
    from timecard_days d join people pe on pe.id=d.person_id
    where d.store_id=p_store and d.business_date between p_from and p_to
    order by pe.display_name, d.business_date;
end $$;
revoke execute on function timecard_export(uuid,date,date) from public, anon;
grant execute on function timecard_export(uuid,date,date) to authenticated;

-- 機能は登録ずみ（20261221090000 で timecard を insert）。stage は代表が決める。


-- ===== 20261221130000_shift_per_store.sql =====
-- DO'reS シフト・タイムカードを「店ごと」に使い始められるように。区分DOS。代表 2026-12-18。
--  会社で「使える」＋店のスイッチ（use_shifts / use_timecard）の両方オンのときだけ出す。
--  出勤のお願い（shift_ask）の通知を追加（アルバイトにも届ける）。

-- 1) 店の設定にタイムカードのスイッチを足す
alter table shift_store_setting add column if not exists use_timecard boolean not null default false;

-- 2) 店の設定の保存（use_timecard も含める）。古い8引数版は落として9引数版に。
drop function if exists set_shift_store_setting(uuid,int,int,int,int,int,int,boolean);
create or replace function set_shift_store_setting(p_store uuid, p_ls int, p_le int, p_ds int, p_de int, p_da int, p_db int, p_use boolean, p_use_tc boolean)
returns void language plpgsql security definer set search_path=public,pg_temp as $$
begin
  if not can_manage_store_staff(p_store) then raise exception 'シフトの設定は店長以上・SV・本部だけです'; end if;
  insert into shift_store_setting (store_id, tenant_id, lunch_start, lunch_end, dinner_start, dinner_end, deadline_a_day, deadline_b_day, use_shifts, use_timecard, updated_by)
    values (p_store, current_tenant_id(), coalesce(p_ls,660), coalesce(p_le,840), coalesce(p_ds,1080), coalesce(p_de,1380), coalesce(p_da,20), coalesce(p_db,5), coalesce(p_use,false), coalesce(p_use_tc,false), current_person_id())
  on conflict (store_id) do update set lunch_start=excluded.lunch_start, lunch_end=excluded.lunch_end, dinner_start=excluded.dinner_start, dinner_end=excluded.dinner_end,
    deadline_a_day=excluded.deadline_a_day, deadline_b_day=excluded.deadline_b_day, use_shifts=excluded.use_shifts, use_timecard=excluded.use_timecard, updated_by=current_person_id(), updated_at=now();
end $$;
revoke execute on function set_shift_store_setting(uuid,int,int,int,int,int,int,boolean,boolean) from public, anon;
grant execute on function set_shift_store_setting(uuid,int,int,int,int,int,int,boolean,boolean) to authenticated;

-- 3) 通知の種類に shift_ask（出勤のお願い）を追加
create or replace function notification_default(p_type text, p_which text)
returns int language sql immutable set search_path = public, pg_temp as $$
  select case p_type
    when 'daily_missing'   then case p_which when 'hour' then 23 else 1 end
    when 'task_due'        then case p_which when 'hour' then 9  else 1 end
    when 'overdue_summary' then case p_which when 'hour' then 9  else 1 end
    when 'schedule'        then case p_which when 'hour' then 18 else 1 end
    when 'notice'          then case p_which when 'hour' then -1 else 1 end
    when 'report_comment'  then case p_which when 'hour' then -1 else 1 end
    when 'shift_deadline'  then case p_which when 'hour' then 18 else 1 end
    when 'shift_changed'   then case p_which when 'hour' then -1 else 1 end
    when 'shift_ask'       then case p_which when 'hour' then -1 else 1 end
    else case p_which when 'hour' then -1 else 1 end
  end;
$$;
grant execute on function notification_default(text,text) to authenticated;

create or replace function set_notification_enabled(p_type text, p_enabled boolean)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare v_tenant uuid := current_acting_tenant_id();
begin
  if not (is_mas() or is_platform_operator()) then raise exception '権限がありません（本部だけ）'; end if;
  if p_type not in ('daily_missing','task_due','overdue_summary','schedule','notice','report_comment','shift_deadline','shift_changed','shift_ask') then
    raise exception '不明な通知の種類です';
  end if;
  insert into notification_settings (tenant_id, type, hour, enabled, updated_by)
    values (v_tenant, p_type, notification_default(p_type, 'hour'), p_enabled, current_person_id())
  on conflict (tenant_id, type) do update
    set enabled = excluded.enabled, updated_by = current_person_id(), updated_at = now();
end $$;
revoke execute on function set_notification_enabled(text, boolean) from public, anon;
grant  execute on function set_notification_enabled(text, boolean) to authenticated;

create or replace function my_company_notification_settings()
returns table(type text, enabled boolean) language sql security definer set search_path = public, pg_temp as $$
  select t.type, coalesce(s.enabled, true) as enabled
  from (values ('daily_missing'),('task_due'),('overdue_summary'),('schedule'),('notice'),('report_comment'),('shift_deadline'),('shift_changed'),('shift_ask')) as t(type)
  left join notification_settings s on s.tenant_id = current_acting_tenant_id() and s.type = t.type
  where is_mas() or is_platform_operator();
$$;
grant execute on function my_company_notification_settings() to authenticated;

create or replace function my_notification_prefs()
returns table(type text, enabled boolean) language sql stable security definer set search_path = public, pg_temp as $$
  select t.type, coalesce(p.enabled, true) as enabled
  from (values ('daily_missing'),('task_due'),('overdue_summary'),('schedule'),('notice'),('report_comment'),('shift_deadline'),('shift_changed'),('shift_ask')) as t(type)
  left join notification_prefs p on p.person_id = current_person_id() and p.type = t.type;
$$;
grant execute on function my_notification_prefs() to authenticated;

insert into notification_settings (tenant_id, type, hour, enabled) values
  ('0000ffff-0000-0000-0000-000000000001','shift_ask', -1, true)
on conflict (tenant_id, type) do nothing;

-- 4) notifications_due：shift_* は店の use_shifts もオンのときだけ。shift_ask を追加。shift_* はアルバイトにも届ける。
create or replace function notifications_due(p_now timestamptz default now())
returns table(tenant_id uuid, person_id uuid, type text, ref text, title text, body text, url text)
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  v_jts timestamp := (p_now at time zone 'Asia/Tokyo');
  v_d date := v_jts::date;
  v_h int := extract(hour from v_jts)::int;
  v_tom date := v_d + 1;
  v_yes date := v_d - 1;
begin
  if v_h < 7 then return; end if;
  return query
  with cand(tenant_id, person_id, type, ref, title, body, url) as (
    select p.tenant_id, p.id, 'daily_missing'::text, v_d::text,
      '日報の書き忘れ'::text, '今日の日報がまだです（締切 25時）'::text, '/'::text
    from people p
    join notification_settings s on s.tenant_id = p.tenant_id and s.type='daily_missing' and s.enabled and s.hour = v_h
    where p.employment_status='active'
      and exists (select 1 from role_grants g where g.person_id=p.id and g.end_on is null and g.start_on<=v_d and g.role in ('MEM','LEA','AREA','MGR','MAS'))
      and not exists (select 1 from daily_reports r where r.person_id=p.id and r.report_date=v_d)
      and not exists (select 1 from daily_report_days_off o where o.person_id=p.id and o.off_date=v_d)
    union all
    select t.tenant_id, t.assignee_person_id, 'task_due', t.id::text,
      'タスクの期限', t.title || '（' || case when t.due_on=v_d then '今日が期限' else '期限切れ' end || '）', '/tasks'
    from tasks t
    join notification_settings s on s.tenant_id = t.tenant_id and s.type='task_due' and s.enabled and s.hour = v_h
    where t.kind='personal' and t.assignee_person_id is not null and t.status<>'done'
      and (t.due_on = v_d or t.due_on = v_yes)
    union all
    select m.tenant_id, m.person_id, 'overdue_summary', v_d::text,
      '期限切れのまとめ', '期限切れのタスクが ' || m.cnt || '件あります', '/tasks/overdue'
    from (
      select g.tenant_id, g.person_id, count(distinct t.id) as cnt
      from role_grants g
      join tasks t on t.tenant_id=g.tenant_id and t.status<>'done' and t.due_on < v_d and t.store_id is not null
      join stores st on st.id = t.store_id
      where g.end_on is null and g.start_on<=v_d
        and ( g.role='MAS'
           or (g.role='LEA' and g.scope='store' and g.scope_id=t.store_id)
           or (g.role in ('AREA','MGR') and g.scope='area' and g.scope_id=st.area_id)
           or (g.role in ('AREA','MGR') and g.scope='store' and g.scope_id=t.store_id) )
      group by g.tenant_id, g.person_id
    ) m
    join notification_settings s on s.tenant_id = m.tenant_id and s.type='overdue_summary' and s.enabled and s.hour = v_h
    where m.cnt > 0
    union all
    select n.tenant_id, r.pid, 'notice', n.id::text, 'お知らせ', n.title, '/notices'
    from notices n
    join notification_settings s on s.tenant_id = n.tenant_id and s.type='notice' and s.enabled
    cross join lateral (
      select distinct pid from (
        select p.id as pid from notice_targets nt join people p on p.tenant_id=n.tenant_id and p.employment_status='active'
          where nt.notice_id=n.id and nt.active and nt.target_type='all'
        union select nt.target_id from notice_targets nt where nt.notice_id=n.id and nt.active and nt.target_type='person'
        union select a.person_id from notice_targets nt join assignments a on a.store_id=nt.target_id and a.end_on is null
          where nt.notice_id=n.id and nt.active and nt.target_type='store'
        union select a.person_id from notice_targets nt join stores st on st.area_id=nt.target_id
            join assignments a on a.store_id=st.id and a.end_on is null
          where nt.notice_id=n.id and nt.active and nt.target_type='area'
        union select rh.person_id from notice_targets nt join rank_history rh on rh.rank_id=nt.target_id
          where nt.notice_id=n.id and nt.active and nt.target_type='rank'
            and rh.achieved_on=(select max(achieved_on) from rank_history r2 where r2.person_id=rh.person_id)
      ) u(pid)
    ) r
    where n.status='published' and n.published_at is not null and n.published_at >= p_now - interval '36 hours'
    union all
    select e.tenant_id, r.pid, 'schedule', e.id::text || ':' || v_tom::text, '予定', e.title || '（明日）', '/calendar'
    from calendar_events e
    join notification_settings s on s.tenant_id = e.tenant_id and s.type='schedule' and s.enabled and s.hour = v_h
    cross join lateral (
      select distinct pid from (
        select p.id from calendar_targets ct join people p on p.tenant_id=e.tenant_id and p.employment_status='active'
          where ct.event_id=e.id and ct.kind='all'
        union select ct.ref_id from calendar_targets ct where ct.event_id=e.id and ct.kind='person'
        union select a.person_id from calendar_targets ct join assignments a on a.store_id=ct.ref_id and a.end_on is null
          where ct.event_id=e.id and ct.kind='store'
        union select a.person_id from calendar_targets ct join stores st on st.area_id=ct.ref_id
            join assignments a on a.store_id=st.id and a.end_on is null
          where ct.event_id=e.id and ct.kind='area'
      ) u(pid)
    ) r(pid)
    where e.recur_freq='none' and e.status<>'cancelled'
      and (e.starts_at at time zone 'Asia/Tokyo')::date = v_tom
    union all
    select c.tenant_id, dr.person_id, 'report_comment', c.id::text, '日報へのコメント', '日報にコメントがつきました', '/report'
    from daily_report_comments c
    join daily_reports dr on dr.id = c.report_id
    join notification_settings s on s.tenant_id = c.tenant_id and s.type='report_comment' and s.enabled
    where c.author_person_id <> dr.person_id and c.created_at >= p_now - interval '36 hours'
    union all
    -- シフトの締切リマインド（店の use_shifts オンのときだけ・2日前/前日・未提出者）
    select sp.tenant_id, a.person_id, 'shift_deadline', sp.id::text || ':' || v_d::text,
      'シフトの提出', 'シフトの締切が近づいています（締切 ' || to_char(sp.submit_deadline,'MM/DD') || '）', '/shift'
    from shift_periods sp
    join shift_store_setting ss on ss.store_id = sp.store_id and ss.use_shifts
    join notification_settings s on s.tenant_id = sp.tenant_id and s.type='shift_deadline' and s.enabled and s.hour = v_h
    join assignments a on a.store_id = sp.store_id and a.end_on is null
    join people p on p.id = a.person_id and p.employment_status='active'
    where sp.status='collecting' and sp.submit_deadline in (v_d + 1, v_d + 2)
      and not exists (select 1 from shift_requests r where r.period_id=sp.id and r.person_id=a.person_id)
      and not exists (select 1 from shift_day_off o where o.period_id=sp.id and o.person_id=a.person_id)
    union all
    -- 公開後の変更（店の use_shifts オンのときだけ・本人へ）
    select cl.tenant_id, cl.person_id, 'shift_changed', cl.id::text,
      'シフトの変更', '公開中のシフトが変わりました（' || to_char(cl.business_date,'MM/DD') || '）', '/shift'
    from shift_change_log cl
    join shift_store_setting ss on ss.store_id = cl.store_id and ss.use_shifts
    join notification_settings s on s.tenant_id = cl.tenant_id and s.type='shift_changed' and s.enabled
    where cl.action='edit' and cl.person_id is not null and cl.at >= p_now - interval '36 hours'
    union all
    -- 出勤のお願い（店の use_shifts オンのときだけ・本人へ）
    select ask.tenant_id, ask.person_id, 'shift_ask', ask.id::text,
      '店長から出勤のお願い',
      to_char(ask.business_date,'MM/DD') || coalesce('　' || to_char((ask.start_min||' minutes')::interval, 'HH24:MI') || '〜' || to_char((ask.end_min||' minutes')::interval,'HH24:MI'), ''),
      '/shift'
    from shift_asks ask
    join shift_store_setting ss on ss.store_id = ask.store_id and ss.use_shifts
    join notification_settings s on s.tenant_id = ask.tenant_id and s.type='shift_ask' and s.enabled
    where ask.status='sent' and ask.created_at >= p_now - interval '36 hours'
  )
  select c.tenant_id, c.person_id, c.type, c.ref, c.title, c.body, c.url
  from cand c
  where c.person_id is not null
    and not exists (select 1 from notification_log l where l.person_id=c.person_id and l.type=c.type and l.ref=c.ref)
    -- アルバイト(PART)には shift_* だけ届ける（ほかは従来どおり社員だけ）
    and (c.type in ('shift_deadline','shift_changed','shift_ask')
         or not exists (select 1 from role_grants g where g.person_id=c.person_id and g.end_on is null and g.start_on<=v_d and g.role='PART'))
    -- 日報を書かない人（代表など）には「書き忘れ」を送らない
    and not (c.type='daily_missing' and exists (select 1 from people pp where pp.id=c.person_id and pp.daily_report_exempt));
end $$;
revoke execute on function notifications_due(timestamptz) from public, anon, authenticated;
grant  execute on function notifications_due(timestamptz) to service_role;


-- ===== 20261221140000_shifts_improve2.sql =====
-- DO'reS シフトの改善②。区分DOS。代表 2026-12-18。
--  A提出の区切り / B提出の時間ルール / Cお願いで短い時間 / D代わり探し / E必要人数の上書き・F募集 / G公開前チェック。
--  生年月日・年齢は数字で出さない（18歳未満の印だけ）。アルバイトに時給・人件費・他人の出勤回数は出さない。

-- ========== A. 提出の区切り ==========
create table if not exists shift_submissions (
  period_id uuid not null references shift_periods(id) on delete cascade,
  person_id uuid not null references people(id) on delete cascade,
  store_id uuid not null references stores(id) on delete cascade,
  tenant_id uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  status text not null default 'draft' check (status in ('draft','submitted','none')),
  submitted_at timestamptz, note text, updated_at timestamptz not null default now(),
  primary key (period_id, person_id)
);
alter table shift_submissions enable row level security;
drop policy if exists ssub_sel on shift_submissions;
create policy ssub_sel on shift_submissions for select to authenticated using (tenant_id=current_tenant_id() and (person_id=current_person_id() or can_manage_store_staff(store_id)));

-- 希望を変えたら「途中(draft)」に戻す（内部util）
create or replace function shift_mark_draft(p_store uuid, p_date date, p_person uuid)
returns void language plpgsql security definer set search_path=public,pg_temp as $$
declare v_pid uuid := shift_period_ensure(p_store, p_date);
begin
  insert into shift_submissions (period_id, person_id, store_id, tenant_id, status)
    values (v_pid, p_person, p_store, current_tenant_id(), 'draft')
  on conflict (period_id, person_id) do update set status='draft', submitted_at=null, updated_at=now();
end $$;

-- 提出する（本人）。締切までは直せる＝直すと draft に戻るので再提出が要る。
create or replace function shift_submit(p_store uuid, p_date date)
returns void language plpgsql security definer set search_path=public,pg_temp as $$
declare v_pid uuid := shift_period_ensure(p_store, p_date); v_dl date;
begin
  if not shift_is_member(p_store) then raise exception 'この店に所属していません'; end if;
  select submit_deadline into v_dl from shift_periods where id=v_pid;
  if v_dl is not null and (now() at time zone 'Asia/Tokyo')::date > v_dl then raise exception '締切を過ぎています'; end if;
  insert into shift_submissions (period_id, person_id, store_id, tenant_id, status, submitted_at)
    values (v_pid, current_person_id(), p_store, current_tenant_id(), 'submitted', now())
  on conflict (period_id, person_id) do update set status='submitted', submitted_at=now(), updated_at=now();
end $$;
revoke execute on function shift_submit(uuid,date) from public, anon; grant execute on function shift_submit(uuid,date) to authenticated;

-- 今回は入れる日なし（本人）：希望を消して none
create or replace function shift_submit_none(p_store uuid, p_date date)
returns void language plpgsql security definer set search_path=public,pg_temp as $$
declare v_pid uuid := shift_period_ensure(p_store, p_date); v_dl date;
begin
  if not shift_is_member(p_store) then raise exception 'この店に所属していません'; end if;
  select submit_deadline into v_dl from shift_periods where id=v_pid;
  if v_dl is not null and (now() at time zone 'Asia/Tokyo')::date > v_dl then raise exception '締切を過ぎています'; end if;
  delete from shift_requests where person_id=current_person_id() and period_id=v_pid;
  delete from shift_day_off where person_id=current_person_id() and period_id=v_pid;
  insert into shift_submissions (period_id, person_id, store_id, tenant_id, status, submitted_at)
    values (v_pid, current_person_id(), p_store, current_tenant_id(), 'none', now())
  on conflict (period_id, person_id) do update set status='none', submitted_at=now(), updated_at=now();
end $$;
revoke execute on function shift_submit_none(uuid,date) from public, anon; grant execute on function shift_submit_none(uuid,date) to authenticated;

-- 店長の②まとめ：提出済み/途中/まだ/入れる日なし の人数と一覧
create or replace function shift_submission_status(p_store uuid, p_period uuid)
returns table(person_id uuid, name text, is_employee boolean, status text) language plpgsql stable security definer set search_path=public,pg_temp as $$
begin
  if not can_manage_store_staff(p_store) then raise exception '権限がありません'; end if;
  return query
    select a.person_id, pe.display_name,
      exists(select 1 from role_grants g where g.person_id=a.person_id and g.end_on is null and g.role in ('MEM','LEA','AREA','MGR','MAS')) as is_employee,
      coalesce(ss.status,'todo') as status
    from assignments a join people pe on pe.id=a.person_id
    left join shift_submissions ss on ss.period_id=p_period and ss.person_id=a.person_id
    where a.store_id=p_store and a.end_on is null and pe.employment_status='active'
    order by pe.display_name;
end $$;
revoke execute on function shift_submission_status(uuid,uuid) from public, anon; grant execute on function shift_submission_status(uuid,uuid) to authenticated;

-- ========== B. アルバイトの提出の時間ルール ==========
alter table shift_store_setting add column if not exists part_rule_on boolean not null default false;
alter table shift_store_setting add column if not exists part_starts int[] not null default '{600,630}'; -- 10:00,10:30
alter table shift_store_setting add column if not exists part_end int not null default 1380;            -- 23:00
create or replace function set_shift_part_rule(p_store uuid, p_on boolean, p_starts int[], p_end int)
returns void language plpgsql security definer set search_path=public,pg_temp as $$
begin
  if not can_manage_store_staff(p_store) then raise exception 'シフトの設定は店長以上・SV・本部だけです'; end if;
  insert into shift_store_setting (store_id, tenant_id, part_rule_on, part_starts, part_end)
    values (p_store, current_tenant_id(), coalesce(p_on,false), coalesce(p_starts,'{600,630}'), coalesce(p_end,1380))
  on conflict (store_id) do update set part_rule_on=coalesce(p_on,false), part_starts=coalesce(p_starts,'{600,630}'), part_end=coalesce(p_end,1380), updated_at=now();
end $$;
revoke execute on function set_shift_part_rule(uuid,boolean,int[],int) from public, anon; grant execute on function set_shift_part_rule(uuid,boolean,int[],int) to authenticated;

-- ========== C. お店のお願いで短い時間（確定シフトに印） ==========
alter table shifts add column if not exists by_request boolean not null default false;
alter table shifts add column if not exists request_note text;

-- ========== E. 日ごとの必要人数の上書き ==========
create table if not exists shift_need_override (
  store_id uuid not null references stores(id) on delete cascade,
  tenant_id uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  business_date date not null, slot text not null check (slot in ('lunch','dinner')),
  need_count int not null default 0, reason text,
  primary key (store_id, business_date, slot)
);
alter table shift_need_override enable row level security;
drop policy if exists sno_sel on shift_need_override;
create policy sno_sel on shift_need_override for select to authenticated using (tenant_id=current_tenant_id() and (shift_is_member(store_id) or can_see_sales(store_id)));
create or replace function set_shift_need_override(p_store uuid, p_date date, p_slot text, p_count int, p_reason text)
returns void language plpgsql security definer set search_path=public,pg_temp as $$
begin
  if not can_manage_store_staff(p_store) then raise exception '必要人数の上書きは店長以上・SV・本部だけです'; end if;
  if p_count is null or p_count < 0 then
    delete from shift_need_override where store_id=p_store and business_date=p_date and slot=p_slot; return;
  end if;
  insert into shift_need_override (store_id, tenant_id, business_date, slot, need_count, reason)
    values (p_store, current_tenant_id(), p_date, p_slot, p_count, nullif(btrim(coalesce(p_reason,'')),''))
  on conflict (store_id, business_date, slot) do update set need_count=excluded.need_count, reason=excluded.reason;
end $$;
revoke execute on function set_shift_need_override(uuid,date,text,int,text) from public, anon; grant execute on function set_shift_need_override(uuid,date,text,int,text) to authenticated;

-- 必要人数（上書き優先）を返す util
create or replace function shift_need_for(p_store uuid, p_date date, p_slot text) returns int language sql stable security definer set search_path=public,pg_temp as $$
  select coalesce(
    (select need_count from shift_need_override o where o.store_id=p_store and o.business_date=p_date and o.slot=p_slot),
    (select need_count from shift_need n where n.store_id=p_store and n.slot=p_slot
      and n.dow_kind = case when extract(dow from p_date)::int in (0,6) or exists(select 1 from holidays h where h.holiday_date=p_date) then 'holiday' else 'weekday' end),
    0);
$$;
grant execute on function shift_need_for(uuid,date,text) to authenticated;

-- 日ごとの件数：必要人数は上書き優先に
create or replace function shift_day_counts(p_store uuid, p_start date, p_end date)
returns table(business_date date, lunch int, dinner int, need_lunch int, need_dinner int)
language plpgsql stable security definer set search_path=public,pg_temp as $$
declare s shift_store_setting%rowtype;
begin
  if not (shift_is_member(p_store) or can_see_sales(p_store)) then raise exception '権限がありません'; end if;
  select * into s from shift_store_setting where store_id=p_store;
  if not found then s.lunch_start:=660; s.lunch_end:=840; s.dinner_start:=1080; s.dinner_end:=1380; end if;
  return query
  with days as (select d::date bd from generate_series(p_start, p_end, interval '1 day') d),
  req as (
    select sr.business_date bd,
      count(*) filter (where sr.start_min < s.lunch_end and sr.end_min > s.lunch_start) lc,
      count(*) filter (where sr.start_min < s.dinner_end and sr.end_min > s.dinner_start) dc
    from shift_requests sr where sr.store_id=p_store and sr.business_date between p_start and p_end group by sr.business_date
  )
  select days.bd, coalesce(req.lc,0)::int, coalesce(req.dc,0)::int,
    shift_need_for(p_store, days.bd, 'lunch'), shift_need_for(p_store, days.bd, 'dinner')
  from days left join req on req.bd=days.bd order by days.bd;
end $$;
revoke execute on function shift_day_counts(uuid,date,date) from public, anon; grant execute on function shift_day_counts(uuid,date,date) to authenticated;

-- ========== F. この時間だけでも募集 ==========
create table if not exists shift_wants (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references stores(id) on delete cascade,
  tenant_id uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  business_date date not null, start_min int not null, end_min int not null, count int not null default 1,
  message text, status text not null default 'open' check (status in ('open','filled','closed')),
  created_by uuid references people(id) on delete set null, created_at timestamptz not null default now()
);
create index if not exists sw_store_date on shift_wants (store_id, business_date);
alter table shift_wants enable row level security;
drop policy if exists sw_sel on shift_wants;
create policy sw_sel on shift_wants for select to authenticated using (tenant_id=current_tenant_id() and (shift_is_member(store_id) or can_manage_store_staff(store_id)));
create table if not exists shift_want_applicants (
  want_id uuid not null references shift_wants(id) on delete cascade,
  person_id uuid not null references people(id) on delete cascade,
  tenant_id uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  applied_at timestamptz not null default now(), primary key (want_id, person_id)
);
alter table shift_want_applicants enable row level security;
drop policy if exists swa_sel on shift_want_applicants;
create policy swa_sel on shift_want_applicants for select to authenticated using (
  tenant_id=current_tenant_id() and (person_id=current_person_id() or exists(select 1 from shift_wants w where w.id=want_id and can_manage_store_staff(w.store_id))));

create or replace function shift_want_create(p_store uuid, p_date date, p_start int, p_end int, p_count int, p_message text)
returns uuid language plpgsql security definer set search_path=public,pg_temp as $$
declare v_id uuid;
begin
  if not can_manage_store_staff(p_store) then raise exception '募集は店長以上・SV・本部だけです'; end if;
  insert into shift_wants (store_id, tenant_id, business_date, start_min, end_min, count, message, created_by)
    values (p_store, current_tenant_id(), p_date, p_start, p_end, greatest(1,coalesce(p_count,1)), nullif(btrim(coalesce(p_message,'')),''), current_person_id())
  returning id into v_id; return v_id;
end $$;
revoke execute on function shift_want_create(uuid,date,int,int,int,text) from public, anon; grant execute on function shift_want_create(uuid,date,int,int,int,text) to authenticated;

-- 本人が応募：募集の時間で希望を入れる（時間ルールの例外）＋応募を記録
create or replace function shift_want_apply(p_want uuid)
returns void language plpgsql security definer set search_path=public,pg_temp as $$
declare w shift_wants%rowtype; v_pid uuid;
begin
  select * into w from shift_wants where id=p_want and tenant_id=current_tenant_id();
  if w.id is null then raise exception '募集が見つかりません'; end if;
  if w.status<>'open' then raise exception 'この募集は終わりました'; end if;
  if not shift_is_member(w.store_id) then raise exception 'この店に所属していません'; end if;
  v_pid := shift_period_ensure(w.store_id, w.business_date);
  insert into shift_want_applicants (want_id, person_id, tenant_id) values (p_want, current_person_id(), current_tenant_id())
    on conflict do nothing;
  insert into shift_requests (tenant_id, period_id, store_id, person_id, business_date, start_min, end_min, memo)
    values (current_tenant_id(), v_pid, w.store_id, current_person_id(), w.business_date, w.start_min, w.end_min, '募集に応募')
  on conflict (person_id, business_date) do update set start_min=excluded.start_min, end_min=excluded.end_min, memo='募集に応募', submitted_at=now();
end $$;
revoke execute on function shift_want_apply(uuid) from public, anon; grant execute on function shift_want_apply(uuid) to authenticated;

create or replace function shift_want_close(p_want uuid, p_status text)
returns void language plpgsql security definer set search_path=public,pg_temp as $$
declare w shift_wants%rowtype;
begin
  select * into w from shift_wants where id=p_want;
  if w.id is null or not can_manage_store_staff(w.store_id) then raise exception '権限がありません'; end if;
  update shift_wants set status = case when p_status in ('filled','closed','open') then p_status else 'closed' end where id=p_want;
end $$;
revoke execute on function shift_want_close(uuid,text) from public, anon; grant execute on function shift_want_close(uuid,text) to authenticated;

-- ========== D. 代わり探し・お願いの group と closed ==========
alter table shift_asks drop constraint if exists shift_asks_status_check;
alter table shift_asks add constraint shift_asks_status_check check (status in ('sent','yes','no','closed'));
alter table shift_asks add column if not exists group_id uuid;

-- 代わり候補：希望者（未配置）→ヘルプ可能→その他 の順。出勤回数・その週の時間・18歳未満の印つき。
create or replace function shift_cover_candidates(p_store uuid, p_date date, p_start int, p_end int)
returns table(person_id uuid, name text, rank int, month_count int, week_hours numeric, under18 boolean)
language plpgsql stable security definer set search_path=public,pg_temp as $$
#variable_conflict use_column
declare v_ms date := date_trunc('month',p_date)::date; v_me date := (date_trunc('month',p_date)+interval '1 month')::date - 1;
  v_ws date := p_date - ((extract(dow from p_date)::int + 6) % 7); -- 月曜
begin
  if not can_manage_store_staff(p_store) then raise exception '権限がありません'; end if;
  return query
  with cand as (
    -- 1) その日に希望を出していて、まだ入っていない人
    select sr.person_id, 1 as rk from shift_requests sr
      where sr.store_id=p_store and sr.business_date=p_date
        and sr.start_min < p_end and sr.end_min > p_start
        and not exists (select 1 from shifts sh where sh.store_id=p_store and sh.business_date=p_date and sh.person_id=sr.person_id)
    union
    -- 2) ほかの店でヘルプ可能にしてこの店を選んでいる人
    select sr.person_id, 2 from shift_requests sr
      where sr.business_date=p_date and sr.help_ok and p_store = any(sr.help_stores) and sr.store_id<>p_store
    union
    -- 3) その他この店のアルバイト（その日の希望なし）
    select a.person_id, 3 from assignments a
      where a.store_id=p_store and a.end_on is null
        and exists (select 1 from role_grants g where g.person_id=a.person_id and g.end_on is null and g.role='PART')
        and not exists (select 1 from shift_requests sr where sr.store_id=p_store and sr.business_date=p_date and sr.person_id=a.person_id)
        and not exists (select 1 from shifts sh where sh.store_id=p_store and sh.business_date=p_date and sh.person_id=a.person_id)
  ), best as (select person_id, min(rk) rk from cand group by person_id)
  select b.person_id, pe.display_name, b.rk,
    (select count(*) from shifts s2 where s2.person_id=b.person_id and s2.business_date between v_ms and v_me and s2.work='store')::int,
    coalesce((select sum((seg->>'end')::int - (seg->>'start')::int) from shifts s3, jsonb_array_elements(s3.segments) seg
       where s3.person_id=b.person_id and s3.business_date between v_ws and v_ws+6),0)/60.0,
    exists(select 1 from people_private pp where pp.person_id=b.person_id and pp.birth_date is not null and pp.birth_date > (p_date - interval '18 years'))
  from best b join people pe on pe.id=b.person_id
  order by b.rk, pe.display_name;
end $$;
revoke execute on function shift_cover_candidates(uuid,date,int,int) from public, anon; grant execute on function shift_cover_candidates(uuid,date,int,int) to authenticated;

-- 出勤のお願いを送る（group をつけて、まとめて送れる）。返り値は group_id。
drop function if exists shift_ask_send(uuid,date,int,int,text,uuid[]);
create or replace function shift_ask_send(p_store uuid, p_date date, p_start int, p_end int, p_message text, p_persons uuid[])
returns uuid language plpgsql security definer set search_path=public,pg_temp as $$
declare v_g uuid := gen_random_uuid(); v_p uuid;
begin
  if not can_manage_store_staff(p_store) then raise exception '出勤のお願いは店長以上・SV・本部だけです'; end if;
  foreach v_p in array coalesce(p_persons,'{}') loop
    insert into shift_asks (tenant_id, store_id, business_date, start_min, end_min, message, person_id, created_by, group_id)
      values (current_tenant_id(), p_store, p_date, p_start, p_end, nullif(btrim(coalesce(p_message,'')),''), v_p, current_person_id(), v_g);
  end loop;
  return v_g;
end $$;
revoke execute on function shift_ask_send(uuid,date,int,int,text,uuid[]) from public, anon; grant execute on function shift_ask_send(uuid,date,int,int,text,uuid[]) to authenticated;

-- 1人決まったら、同じお願いのほかの人を「もう決まりました(closed)」に
create or replace function shift_ask_close_siblings(p_id uuid)
returns void language plpgsql security definer set search_path=public,pg_temp as $$
declare v_g uuid; v_store uuid;
begin
  select group_id, store_id into v_g, v_store from shift_asks where id=p_id;
  if v_store is null or not can_manage_store_staff(v_store) then raise exception '権限がありません'; end if;
  if v_g is null then return; end if;
  update shift_asks set status='closed' where group_id=v_g and id<>p_id and status='sent';
end $$;
revoke execute on function shift_ask_close_siblings(uuid) from public, anon; grant execute on function shift_ask_close_siblings(uuid) to authenticated;

-- ========== C(続き). shift_save_day に by_request/request_note を持たせる ==========
create or replace function shift_save_day(p_store uuid, p_date date, p_rows jsonb)
returns void language plpgsql security definer set search_path=public,pg_temp as $$
declare v_pid uuid := shift_period_ensure(p_store, p_date); r jsonb; v_status text; v_old uuid[]; v_p uuid;
begin
  if not can_manage_store_staff(p_store) then raise exception 'シフトを組めるのは店長以上・SV・本部だけです'; end if;
  select status into v_status from shift_periods where id=v_pid;
  select array_agg(distinct person_id) into v_old from shifts where store_id=p_store and business_date=p_date and person_id is not null;
  delete from shifts where store_id=p_store and business_date=p_date;
  for r in select value from jsonb_array_elements(coalesce(p_rows,'[]'::jsonb)) loop
    if jsonb_array_length(coalesce(r->'segments','[]'::jsonb)) = 0 then continue; end if;
    insert into shifts (tenant_id, store_id, business_date, person_id, name, segments, work, kind, period_id, by_request, request_note)
      values (current_tenant_id(), p_store, p_date, nullif(r->>'person_id','')::uuid, coalesce(r->>'name','（名前なし）'),
              r->'segments', coalesce(r->>'work','store'), coalesce(r->>'kind','part'), v_pid,
              coalesce((r->>'by_request')::boolean,false), nullif(r->>'request_note',''));
  end loop;
  perform shift_sync_labor(p_store, p_date);
  if v_status in ('published','locked') then
    for v_p in select distinct pid from (select unnest(coalesce(v_old,'{}'::uuid[])) pid union select person_id from shifts where store_id=p_store and business_date=p_date and person_id is not null) u(pid) where pid is not null loop
      insert into shift_change_log (store_id, business_date, actor, action, person_id) values (p_store, p_date, current_person_id(), 'edit', v_p);
    end loop;
  end if;
end $$;
revoke execute on function shift_save_day(uuid,date,jsonb) from public, anon; grant execute on function shift_save_day(uuid,date,jsonb) to authenticated;

-- ========== A(続き). 希望を変えたら draft に戻す（upsert/delete/day_off を作り直し） ==========
create or replace function shift_request_upsert(p_store uuid, p_date date, p_person uuid, p_start int, p_end int, p_memo text, p_help_ok boolean, p_help_stores uuid[])
returns uuid language plpgsql security definer set search_path=public,pg_temp as $$
declare v_pid uuid := shift_period_ensure(p_store, p_date); v_dl date; v_id uuid; v_self boolean; s shift_store_setting%rowtype; v_part boolean;
begin
  v_self := (p_person = current_person_id());
  if v_self then
    if not shift_is_member(p_store) then raise exception 'この店に所属していません'; end if;
    select submit_deadline into v_dl from shift_periods where id=v_pid;
    if v_dl is not null and (now() at time zone 'Asia/Tokyo')::date > v_dl then raise exception '締切を過ぎています。店長にご相談ください'; end if;
    -- B: アルバイトの提出の時間ルール（本人が出すときだけ）
    select * into s from shift_store_setting where store_id=p_store;
    v_part := exists(select 1 from role_grants g where g.person_id=p_person and g.end_on is null and g.role='PART');
    if found and s.part_rule_on and v_part then
      if not (p_start = any(s.part_starts) and p_end = s.part_end) then
        raise exception 'このお店は決まった時間で出します（終わりは %:%）', (s.part_end/60), lpad((s.part_end%60)::text,2,'0');
      end if;
    end if;
  else
    if not can_manage_store_staff(p_store) then raise exception '他の人の希望を直せるのは店長以上・SV・本部だけです'; end if;
  end if;
  if coalesce(p_end,0) <= coalesce(p_start,0) then raise exception '時間を入れてください'; end if;
  insert into shift_requests (tenant_id, period_id, store_id, person_id, business_date, start_min, end_min, memo, help_ok, help_stores)
    values (current_tenant_id(), v_pid, p_store, p_person, p_date, p_start, p_end, nullif(btrim(coalesce(p_memo,'')),''), coalesce(p_help_ok,false), coalesce(p_help_stores,'{}'))
  on conflict (person_id, business_date) do update set store_id=excluded.store_id, period_id=excluded.period_id, start_min=excluded.start_min, end_min=excluded.end_min,
    memo=excluded.memo, help_ok=excluded.help_ok, help_stores=excluded.help_stores, submitted_at=now()
  returning id into v_id;
  if v_self then perform shift_mark_draft(p_store, p_date, p_person); end if;
  return v_id;
end $$;
revoke execute on function shift_request_upsert(uuid,date,uuid,int,int,text,boolean,uuid[]) from public, anon; grant execute on function shift_request_upsert(uuid,date,uuid,int,int,text,boolean,uuid[]) to authenticated;

create or replace function shift_day_off_set(p_store uuid, p_date date)
returns void language plpgsql security definer set search_path=public,pg_temp as $$
declare v_pid uuid := shift_period_ensure(p_store, p_date); v_cur date; v_dl date;
begin
  if not shift_is_member(p_store) then raise exception 'この店に所属していません'; end if;
  select submit_deadline into v_dl from shift_periods where id=v_pid;
  if v_dl is not null and (now() at time zone 'Asia/Tokyo')::date > v_dl then raise exception '締切を過ぎています'; end if;
  select business_date into v_cur from shift_day_off where period_id=v_pid and person_id=current_person_id();
  if v_cur = p_date then delete from shift_day_off where period_id=v_pid and person_id=current_person_id();
  else
    insert into shift_day_off (tenant_id, period_id, store_id, person_id, business_date)
      values (current_tenant_id(), v_pid, p_store, current_person_id(), p_date)
    on conflict (period_id, person_id) do update set business_date=excluded.business_date, store_id=excluded.store_id;
  end if;
  perform shift_mark_draft(p_store, p_date, current_person_id());
end $$;
revoke execute on function shift_day_off_set(uuid,date) from public, anon; grant execute on function shift_day_off_set(uuid,date) to authenticated;

-- ========== A(続き). 締切リマインドは submitted/none の人には送らない ==========
-- notifications_due の shift_deadline の条件を「提出が未(submitted/none でない)」に。full 再定義。
create or replace function notifications_due(p_now timestamptz default now())
returns table(tenant_id uuid, person_id uuid, type text, ref text, title text, body text, url text)
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  v_jts timestamp := (p_now at time zone 'Asia/Tokyo'); v_d date := v_jts::date; v_h int := extract(hour from v_jts)::int; v_tom date := v_d + 1; v_yes date := v_d - 1;
begin
  if v_h < 7 then return; end if;
  return query
  with cand(tenant_id, person_id, type, ref, title, body, url) as (
    select p.tenant_id, p.id, 'daily_missing'::text, v_d::text, '日報の書き忘れ'::text, '今日の日報がまだです（締切 25時）'::text, '/'::text
    from people p
    join notification_settings s on s.tenant_id = p.tenant_id and s.type='daily_missing' and s.enabled and s.hour = v_h
    where p.employment_status='active'
      and exists (select 1 from role_grants g where g.person_id=p.id and g.end_on is null and g.start_on<=v_d and g.role in ('MEM','LEA','AREA','MGR','MAS'))
      and not exists (select 1 from daily_reports r where r.person_id=p.id and r.report_date=v_d)
      and not exists (select 1 from daily_report_days_off o where o.person_id=p.id and o.off_date=v_d)
    union all
    select t.tenant_id, t.assignee_person_id, 'task_due', t.id::text, 'タスクの期限', t.title || '（' || case when t.due_on=v_d then '今日が期限' else '期限切れ' end || '）', '/tasks'
    from tasks t join notification_settings s on s.tenant_id = t.tenant_id and s.type='task_due' and s.enabled and s.hour = v_h
    where t.kind='personal' and t.assignee_person_id is not null and t.status<>'done' and (t.due_on = v_d or t.due_on = v_yes)
    union all
    select m.tenant_id, m.person_id, 'overdue_summary', v_d::text, '期限切れのまとめ', '期限切れのタスクが ' || m.cnt || '件あります', '/tasks/overdue'
    from (
      select g.tenant_id, g.person_id, count(distinct t.id) as cnt from role_grants g
      join tasks t on t.tenant_id=g.tenant_id and t.status<>'done' and t.due_on < v_d and t.store_id is not null
      join stores st on st.id = t.store_id
      where g.end_on is null and g.start_on<=v_d
        and ( g.role='MAS' or (g.role='LEA' and g.scope='store' and g.scope_id=t.store_id)
           or (g.role in ('AREA','MGR') and g.scope='area' and g.scope_id=st.area_id)
           or (g.role in ('AREA','MGR') and g.scope='store' and g.scope_id=t.store_id) )
      group by g.tenant_id, g.person_id
    ) m join notification_settings s on s.tenant_id = m.tenant_id and s.type='overdue_summary' and s.enabled and s.hour = v_h
    where m.cnt > 0
    union all
    select n.tenant_id, r.pid, 'notice', n.id::text, 'お知らせ', n.title, '/notices'
    from notices n join notification_settings s on s.tenant_id = n.tenant_id and s.type='notice' and s.enabled
    cross join lateral (
      select distinct pid from (
        select p.id as pid from notice_targets nt join people p on p.tenant_id=n.tenant_id and p.employment_status='active' where nt.notice_id=n.id and nt.active and nt.target_type='all'
        union select nt.target_id from notice_targets nt where nt.notice_id=n.id and nt.active and nt.target_type='person'
        union select a.person_id from notice_targets nt join assignments a on a.store_id=nt.target_id and a.end_on is null where nt.notice_id=n.id and nt.active and nt.target_type='store'
        union select a.person_id from notice_targets nt join stores st on st.area_id=nt.target_id join assignments a on a.store_id=st.id and a.end_on is null where nt.notice_id=n.id and nt.active and nt.target_type='area'
        union select rh.person_id from notice_targets nt join rank_history rh on rh.rank_id=nt.target_id where nt.notice_id=n.id and nt.active and nt.target_type='rank' and rh.achieved_on=(select max(achieved_on) from rank_history r2 where r2.person_id=rh.person_id)
      ) u(pid)
    ) r
    where n.status='published' and n.published_at is not null and n.published_at >= p_now - interval '36 hours'
    union all
    select e.tenant_id, r.pid, 'schedule', e.id::text || ':' || v_tom::text, '予定', e.title || '（明日）', '/calendar'
    from calendar_events e join notification_settings s on s.tenant_id = e.tenant_id and s.type='schedule' and s.enabled and s.hour = v_h
    cross join lateral (
      select distinct pid from (
        select p.id from calendar_targets ct join people p on p.tenant_id=e.tenant_id and p.employment_status='active' where ct.event_id=e.id and ct.kind='all'
        union select ct.ref_id from calendar_targets ct where ct.event_id=e.id and ct.kind='person'
        union select a.person_id from calendar_targets ct join assignments a on a.store_id=ct.ref_id and a.end_on is null where ct.event_id=e.id and ct.kind='store'
        union select a.person_id from calendar_targets ct join stores st on st.area_id=ct.ref_id join assignments a on a.store_id=st.id and a.end_on is null where ct.event_id=e.id and ct.kind='area'
      ) u(pid)
    ) r(pid)
    where e.recur_freq='none' and e.status<>'cancelled' and (e.starts_at at time zone 'Asia/Tokyo')::date = v_tom
    union all
    select c.tenant_id, dr.person_id, 'report_comment', c.id::text, '日報へのコメント', '日報にコメントがつきました', '/report'
    from daily_report_comments c join daily_reports dr on dr.id = c.report_id
    join notification_settings s on s.tenant_id = c.tenant_id and s.type='report_comment' and s.enabled
    where c.author_person_id <> dr.person_id and c.created_at >= p_now - interval '36 hours'
    union all
    -- シフトの締切リマインド（店 use_shifts・2日前/前日・まだ提出していない人＝submitted/none でない）
    select sp.tenant_id, a.person_id, 'shift_deadline', sp.id::text || ':' || v_d::text,
      'シフトの提出', 'シフトの締切が近づいています（締切 ' || to_char(sp.submit_deadline,'MM/DD') || '）', '/shift'
    from shift_periods sp
    join shift_store_setting ss on ss.store_id = sp.store_id and ss.use_shifts
    join notification_settings s on s.tenant_id = sp.tenant_id and s.type='shift_deadline' and s.enabled and s.hour = v_h
    join assignments a on a.store_id = sp.store_id and a.end_on is null
    join people p on p.id = a.person_id and p.employment_status='active'
    where sp.status='collecting' and sp.submit_deadline in (v_d + 1, v_d + 2)
      and not exists (select 1 from shift_submissions su where su.period_id=sp.id and su.person_id=a.person_id and su.status in ('submitted','none'))
    union all
    select cl.tenant_id, cl.person_id, 'shift_changed', cl.id::text, 'シフトの変更', '公開中のシフトが変わりました（' || to_char(cl.business_date,'MM/DD') || '）', '/shift'
    from shift_change_log cl join shift_store_setting ss on ss.store_id = cl.store_id and ss.use_shifts
    join notification_settings s on s.tenant_id = cl.tenant_id and s.type='shift_changed' and s.enabled
    where cl.action='edit' and cl.person_id is not null and cl.at >= p_now - interval '36 hours'
    union all
    select ask.tenant_id, ask.person_id, 'shift_ask', ask.id::text, '店長から出勤のお願い',
      to_char(ask.business_date,'MM/DD') || coalesce('　' || to_char((ask.start_min||' minutes')::interval, 'HH24:MI') || '〜' || to_char((ask.end_min||' minutes')::interval,'HH24:MI'), ''), '/shift'
    from shift_asks ask join shift_store_setting ss on ss.store_id = ask.store_id and ss.use_shifts
    join notification_settings s on s.tenant_id = ask.tenant_id and s.type='shift_ask' and s.enabled
    where ask.status='sent' and ask.created_at >= p_now - interval '36 hours'
  )
  select c.tenant_id, c.person_id, c.type, c.ref, c.title, c.body, c.url
  from cand c
  where c.person_id is not null
    and not exists (select 1 from notification_log l where l.person_id=c.person_id and l.type=c.type and l.ref=c.ref)
    and (c.type in ('shift_deadline','shift_changed','shift_ask')
         or not exists (select 1 from role_grants g where g.person_id=c.person_id and g.end_on is null and g.start_on<=v_d and g.role='PART'))
    and not (c.type='daily_missing' and exists (select 1 from people pp where pp.id=c.person_id and pp.daily_report_exempt));
end $$;
revoke execute on function notifications_due(timestamptz) from public, anon, authenticated;
grant  execute on function notifications_due(timestamptz) to service_role;

-- ========== G. 公開前チェック・18歳未満の印 ==========
-- 店の18歳未満の人（印だけ・年齢は返さない）
create or replace function shift_minors(p_store uuid) returns table(person_id uuid) language plpgsql stable security definer set search_path=public,pg_temp as $$
begin
  if not can_manage_store_staff(p_store) then raise exception '権限がありません'; end if;
  return query
    select distinct a.person_id from assignments a join people_private pp on pp.person_id=a.person_id
    where a.store_id=p_store and a.end_on is null and pp.birth_date is not null and pp.birth_date > (current_date - interval '18 years');
end $$;
revoke execute on function shift_minors(uuid) from public, anon; grant execute on function shift_minors(uuid) to authenticated;

-- 公開前チェック（この半月）。kind: understaffed/dayoff_conflict/minor_night/overwork/no_birthday/by_request
create or replace function shift_publish_check(p_period uuid)
returns table(kind text, business_date date, detail text) language plpgsql stable security definer set search_path=public,pg_temp as $$
#variable_conflict use_column
declare v_store uuid; v_s date; v_e date;
begin
  select store_id, start_on, end_on into v_store, v_s, v_e from shift_periods where id=p_period;
  if v_store is null or not can_manage_store_staff(v_store) then raise exception '権限がありません'; end if;
  return query
  -- 1) 人数がたりない時間（組んだ人数＜必要人数・上書き込み）
  with d as (select gs::date bd from generate_series(v_s, v_e, interval '1 day') gs),
  st as (select * from shift_store_setting where store_id=v_store)
  select 'understaffed'::text, d.bd,
    (case when slot='lunch' then 'ランチ' else 'ディナー' end || ' 組み ' || cnt || '／必要 ' || needc)::text
  from d cross join lateral (values ('lunch'),('dinner')) sl(slot)
  cross join lateral (
    select (select count(distinct sh.person_id) from shifts sh, st where sh.store_id=v_store and sh.business_date=d.bd and sh.work='store'
              and ((sl.slot='lunch' and exists(select 1 from jsonb_array_elements(sh.segments) g where (g->>'start')::int<st.lunch_end and (g->>'end')::int>st.lunch_start))
                or (sl.slot='dinner' and exists(select 1 from jsonb_array_elements(sh.segments) g where (g->>'start')::int<st.dinner_end and (g->>'end')::int>st.dinner_start)))) cnt,
           shift_need_for(v_store, d.bd, sl.slot) needc
  ) x
  where needc > 0 and cnt < needc
  union all
  -- 2) 社員の休み希望の日にシフトがある
  select 'dayoff_conflict', o.business_date, (pe.display_name || ' は休み希望の日に入っています')::text
  from shift_day_off o join shifts sh on sh.store_id=v_store and sh.business_date=o.business_date and sh.person_id=o.person_id and sh.work='store'
  join people pe on pe.id=o.person_id
  where o.store_id=v_store and o.business_date between v_s and v_e
  union all
  -- 3) 18歳未満が22時以降（生年月日がある人だけ）
  select 'minor_night', sh.business_date, (pe.display_name || ' が22時以降に入っています（18歳未満）')::text
  from shifts sh join people_private pp on pp.person_id=sh.person_id join people pe on pe.id=sh.person_id
  where sh.store_id=v_store and sh.business_date between v_s and v_e and sh.work='store'
    and pp.birth_date is not null and pp.birth_date > (sh.business_date - interval '18 years')
    and exists(select 1 from jsonb_array_elements(sh.segments) g where (g->>'end')::int > 1320 or (g->>'start')::int < 300)
  union all
  -- 4) 働きすぎ：休憩なしで6時間超の日（週40h・6連勤は detail に大まかに）
  select 'overwork', sh.business_date, (pe.display_name || ' が1日6時間を大きくこえています')::text
  from shifts sh join people pe on pe.id=sh.person_id
  where sh.store_id=v_store and sh.business_date between v_s and v_e and sh.work='store'
    and (select sum((g->>'end')::int-(g->>'start')::int) from jsonb_array_elements(sh.segments) g) > 600
  union all
  -- 5) 生年月日が無い人（18歳未満の判定ができない）
  select 'no_birthday', null::date, (pe.display_name)::text
  from (select distinct person_id from shifts where store_id=v_store and business_date between v_s and v_e and person_id is not null) sp
  join people pe on pe.id=sp.person_id
  where not exists(select 1 from people_private pp where pp.person_id=sp.person_id and pp.birth_date is not null)
  union all
  -- (おまけ) お願いで短い時間
  select 'by_request', sh.business_date, (pe.display_name || ' はお願いで短い時間です')::text
  from shifts sh join people pe on pe.id=sh.person_id
  where sh.store_id=v_store and sh.business_date between v_s and v_e and sh.by_request;
end $$;
revoke execute on function shift_publish_check(uuid) from public, anon; grant execute on function shift_publish_check(uuid) to authenticated;


-- ===== 20261221150000_part_end_2330.sql =====
-- DO'reS アルバイトの提出の時間の「終わり」を 23:30 にする。代表 2026-12-18。区分DOS。
--  既定を 23:30(1410) に。これまで 23:00(1380) のままの店も 23:30 にそろえる。
alter table shift_store_setting alter column part_end set default 1410;
update shift_store_setting set part_end = 1410 where part_end = 1380;


-- ===== 20261221160000_hs_alert.sql =====
-- DO'reS 公開前チェック：働きすぎ（簡易版）をやめ、高校生（15〜18歳）のアラートに替える。代表 2026-12-18。
--  年齢は数字で出さない（「高校生」の印だけ）。生年月日は people_private にある人だけ判定。
create or replace function shift_publish_check(p_period uuid)
returns table(kind text, business_date date, detail text) language plpgsql stable security definer set search_path=public,pg_temp as $$
#variable_conflict use_column
declare v_store uuid; v_s date; v_e date;
begin
  select store_id, start_on, end_on into v_store, v_s, v_e from shift_periods where id=p_period;
  if v_store is null or not can_manage_store_staff(v_store) then raise exception '権限がありません'; end if;
  return query
  -- 1) 人数がたりない時間（組んだ人数＜必要人数・上書き込み）
  with d as (select gs::date bd from generate_series(v_s, v_e, interval '1 day') gs),
  st as (select * from shift_store_setting where store_id=v_store)
  select 'understaffed'::text, d.bd,
    (case when slot='lunch' then 'ランチ' else 'ディナー' end || ' 組み ' || cnt || '／必要 ' || needc)::text
  from d cross join lateral (values ('lunch'),('dinner')) sl(slot)
  cross join lateral (
    select (select count(distinct sh.person_id) from shifts sh, st where sh.store_id=v_store and sh.business_date=d.bd and sh.work='store'
              and ((sl.slot='lunch' and exists(select 1 from jsonb_array_elements(sh.segments) g where (g->>'start')::int<st.lunch_end and (g->>'end')::int>st.lunch_start))
                or (sl.slot='dinner' and exists(select 1 from jsonb_array_elements(sh.segments) g where (g->>'start')::int<st.dinner_end and (g->>'end')::int>st.dinner_start)))) cnt,
           shift_need_for(v_store, d.bd, sl.slot) needc
  ) x
  where needc > 0 and cnt < needc
  union all
  -- 2) 社員の休み希望の日にシフトがある
  select 'dayoff_conflict', o.business_date, (pe.display_name || ' は休み希望の日に入っています')::text
  from shift_day_off o join shifts sh on sh.store_id=v_store and sh.business_date=o.business_date and sh.person_id=o.person_id and sh.work='store'
  join people pe on pe.id=o.person_id
  where o.store_id=v_store and o.business_date between v_s and v_e
  union all
  -- 3) 18歳未満が22時以降（生年月日がある人だけ）
  select 'minor_night', sh.business_date, (pe.display_name || ' が22時以降に入っています（18歳未満）')::text
  from shifts sh join people_private pp on pp.person_id=sh.person_id join people pe on pe.id=sh.person_id
  where sh.store_id=v_store and sh.business_date between v_s and v_e and sh.work='store'
    and pp.birth_date is not null and pp.birth_date > (sh.business_date - interval '18 years')
    and exists(select 1 from jsonb_array_elements(sh.segments) g where (g->>'end')::int > 1320 or (g->>'start')::int < 300)
  union all
  -- 4) 高校生（15〜18歳）がシフトに入っている日（勤務時間・深夜に注意）
  select 'highschool', sh.business_date, (pe.display_name || ' は高校生です（勤務時間に注意）')::text
  from shifts sh join people_private pp on pp.person_id=sh.person_id join people pe on pe.id=sh.person_id
  where sh.store_id=v_store and sh.business_date between v_s and v_e and sh.work='store'
    and pp.birth_date is not null
    and pp.birth_date >  (sh.business_date - interval '18 years')
    and pp.birth_date <= (sh.business_date - interval '15 years')
  union all
  -- 5) 生年月日が無い人（18歳未満か分からない）
  select 'no_birthday', null::date, (pe.display_name)::text
  from (select distinct person_id from shifts where store_id=v_store and business_date between v_s and v_e and person_id is not null) sp
  join people pe on pe.id=sp.person_id
  where not exists(select 1 from people_private pp where pp.person_id=sp.person_id and pp.birth_date is not null)
  union all
  -- (おまけ) お願いで短い時間
  select 'by_request', sh.business_date, (pe.display_name || ' はお願いで短い時間です')::text
  from shifts sh join people pe on pe.id=sh.person_id
  where sh.store_id=v_store and sh.business_date between v_s and v_e and sh.by_request;
end $$;
revoke execute on function shift_publish_check(uuid) from public, anon; grant execute on function shift_publish_check(uuid) to authenticated;


-- ===== 20261221170000_shift_company_rule.sql =====
-- DO'reS アルバイトの提出の時間ルールを「会社ごと」に・「含んでいればOK」に。代表 2026-12-18。区分DOS。
--  会社で 開始の候補（例 10:00・10:30）と 終わり（例 23:00）を決める。
--  判定：始まり <= 開始候補のいちばん遅いもの かつ 終わり >= 決めた終わり（＝その時間軸を含んでいればOK）。
--  店ごとの part_rule_on/part_starts/part_end は使わなくする（列は残す）。

create table if not exists shift_company_setting (
  tenant_id uuid primary key references tenants(id) on delete cascade default current_tenant_id(),
  part_rule_on boolean not null default false,
  part_starts int[] not null default '{600,630}',   -- 10:00, 10:30
  part_end int not null default 1380,                -- 23:00
  updated_by uuid references people(id) on delete set null, updated_at timestamptz not null default now()
);
alter table shift_company_setting enable row level security;
drop policy if exists scs_sel on shift_company_setting;
create policy scs_sel on shift_company_setting for select to authenticated using (tenant_id = current_tenant_id());

-- 本部だけが会社のルールを決める
create or replace function set_shift_company_rule(p_on boolean, p_starts int[], p_end int)
returns void language plpgsql security definer set search_path=public,pg_temp as $$
begin
  if not is_mas() then raise exception '会社のルールを変えられるのは本部だけです'; end if;
  insert into shift_company_setting (tenant_id, part_rule_on, part_starts, part_end, updated_by)
    values (current_tenant_id(), coalesce(p_on,false), coalesce(p_starts,'{600,630}'), coalesce(p_end,1380), current_person_id())
  on conflict (tenant_id) do update set part_rule_on=coalesce(p_on,false), part_starts=coalesce(p_starts,'{600,630}'), part_end=coalesce(p_end,1380), updated_by=current_person_id(), updated_at=now();
end $$;
revoke execute on function set_shift_company_rule(boolean,int[],int) from public, anon; grant execute on function set_shift_company_rule(boolean,int[],int) to authenticated;

-- 会社のルールを読む（画面用・自分の会社）
create or replace function my_shift_company_rule()
returns table(part_rule_on boolean, part_starts int[], part_end int) language sql stable security definer set search_path=public,pg_temp as $$
  select coalesce(c.part_rule_on,false), coalesce(c.part_starts,'{600,630}'), coalesce(c.part_end,1380)
  from (select current_tenant_id() t) q left join shift_company_setting c on c.tenant_id=q.t;
$$;
grant execute on function my_shift_company_rule() to authenticated;

-- 判定を「会社ごと・含んでいればOK」に（本人がアルバイトで出すときだけ）
create or replace function shift_request_upsert(p_store uuid, p_date date, p_person uuid, p_start int, p_end int, p_memo text, p_help_ok boolean, p_help_stores uuid[])
returns uuid language plpgsql security definer set search_path=public,pg_temp as $$
declare v_pid uuid := shift_period_ensure(p_store, p_date); v_dl date; v_id uuid; v_self boolean; c shift_company_setting%rowtype; v_part boolean; v_maxstart int;
begin
  v_self := (p_person = current_person_id());
  if v_self then
    if not shift_is_member(p_store) then raise exception 'この店に所属していません'; end if;
    select submit_deadline into v_dl from shift_periods where id=v_pid;
    if v_dl is not null and (now() at time zone 'Asia/Tokyo')::date > v_dl then raise exception '締切を過ぎています。店長にご相談ください'; end if;
    -- 会社のルール（含んでいればOK）。アルバイト本人のときだけ。
    select * into c from shift_company_setting where tenant_id=current_tenant_id();
    v_part := exists(select 1 from role_grants g where g.person_id=p_person and g.end_on is null and g.role='PART');
    if found and c.part_rule_on and v_part then
      v_maxstart := (select max(x) from unnest(c.part_starts) x);
      if not (p_start <= v_maxstart and p_end >= c.part_end) then
        raise exception 'このお店は % から % まで を含む時間で出してください',
          (select string_agg(to_char((x || ' minutes')::interval,'HH24:MI'), ' か ' order by x) from unnest(c.part_starts) x),
          to_char((c.part_end || ' minutes')::interval,'HH24:MI');
      end if;
    end if;
  else
    if not can_manage_store_staff(p_store) then raise exception '他の人の希望を直せるのは店長以上・SV・本部だけです'; end if;
  end if;
  if coalesce(p_end,0) <= coalesce(p_start,0) then raise exception '時間を入れてください'; end if;
  insert into shift_requests (tenant_id, period_id, store_id, person_id, business_date, start_min, end_min, memo, help_ok, help_stores)
    values (current_tenant_id(), v_pid, p_store, p_person, p_date, p_start, p_end, nullif(btrim(coalesce(p_memo,'')),''), coalesce(p_help_ok,false), coalesce(p_help_stores,'{}'))
  on conflict (person_id, business_date) do update set store_id=excluded.store_id, period_id=excluded.period_id, start_min=excluded.start_min, end_min=excluded.end_min,
    memo=excluded.memo, help_ok=excluded.help_ok, help_stores=excluded.help_stores, submitted_at=now()
  returning id into v_id;
  if v_self then perform shift_mark_draft(p_store, p_date, p_person); end if;
  return v_id;
end $$;
revoke execute on function shift_request_upsert(uuid,date,uuid,int,int,text,boolean,uuid[]) from public, anon; grant execute on function shift_request_upsert(uuid,date,uuid,int,int,text,boolean,uuid[]) to authenticated;


-- ===== 20261221180000_shifts_improve1.sql =====
-- DO'reS シフトの改善①：公開の通知・出勤回数（人ごと・店の平均）。代表 2026-12-18。区分DOS。
--  ほか（お店全体のシフト・ヘルプの日の表示）は画面側。中抜け・③の inline 編集・1か月表は後回し。

-- #1 公開の通知 shift_published -----------------------------------------------
alter table shift_periods add column if not exists published_at timestamptz;

create or replace function shift_publish(p_period uuid)
returns void language plpgsql security definer set search_path=public,pg_temp as $$
declare v_store uuid;
begin
  select store_id into v_store from shift_periods where id=p_period and tenant_id=current_tenant_id();
  if v_store is null then raise exception '期間が見つかりません'; end if;
  if not can_manage_store_staff(v_store) then raise exception '公開できるのは店長以上・SV・本部だけです'; end if;
  update shift_periods set status='published', published_at=coalesce(published_at, now()) where id=p_period;
  insert into shift_change_log (store_id, business_date, actor, action, after) values (v_store, null, current_person_id(), 'publish', jsonb_build_object('period', p_period));
end $$;
revoke execute on function shift_publish(uuid) from public, anon; grant execute on function shift_publish(uuid) to authenticated;

-- 通知の種類に shift_published を足す
create or replace function notification_default(p_type text, p_which text)
returns int language sql immutable set search_path = public, pg_temp as $$
  select case p_type
    when 'daily_missing' then case p_which when 'hour' then 23 else 1 end
    when 'task_due' then case p_which when 'hour' then 9 else 1 end
    when 'overdue_summary' then case p_which when 'hour' then 9 else 1 end
    when 'schedule' then case p_which when 'hour' then 18 else 1 end
    when 'notice' then case p_which when 'hour' then -1 else 1 end
    when 'report_comment' then case p_which when 'hour' then -1 else 1 end
    when 'shift_deadline' then case p_which when 'hour' then 18 else 1 end
    when 'shift_changed' then case p_which when 'hour' then -1 else 1 end
    when 'shift_ask' then case p_which when 'hour' then -1 else 1 end
    when 'shift_published' then case p_which when 'hour' then -1 else 1 end
    else case p_which when 'hour' then -1 else 1 end
  end;
$$;
grant execute on function notification_default(text,text) to authenticated;

create or replace function set_notification_enabled(p_type text, p_enabled boolean)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare v_tenant uuid := current_acting_tenant_id();
begin
  if not (is_mas() or is_platform_operator()) then raise exception '権限がありません（本部だけ）'; end if;
  if p_type not in ('daily_missing','task_due','overdue_summary','schedule','notice','report_comment','shift_deadline','shift_changed','shift_ask','shift_published') then
    raise exception '不明な通知の種類です';
  end if;
  insert into notification_settings (tenant_id, type, hour, enabled, updated_by)
    values (v_tenant, p_type, notification_default(p_type, 'hour'), p_enabled, current_person_id())
  on conflict (tenant_id, type) do update set enabled = excluded.enabled, updated_by = current_person_id(), updated_at = now();
end $$;
revoke execute on function set_notification_enabled(text, boolean) from public, anon; grant execute on function set_notification_enabled(text, boolean) to authenticated;

create or replace function my_company_notification_settings()
returns table(type text, enabled boolean) language sql security definer set search_path = public, pg_temp as $$
  select t.type, coalesce(s.enabled, true) from (values ('daily_missing'),('task_due'),('overdue_summary'),('schedule'),('notice'),('report_comment'),('shift_deadline'),('shift_changed'),('shift_ask'),('shift_published')) as t(type)
  left join notification_settings s on s.tenant_id = current_acting_tenant_id() and s.type = t.type
  where is_mas() or is_platform_operator();
$$;
grant execute on function my_company_notification_settings() to authenticated;

create or replace function my_notification_prefs()
returns table(type text, enabled boolean) language sql stable security definer set search_path = public, pg_temp as $$
  select t.type, coalesce(p.enabled, true) from (values ('daily_missing'),('task_due'),('overdue_summary'),('schedule'),('notice'),('report_comment'),('shift_deadline'),('shift_changed'),('shift_ask'),('shift_published')) as t(type)
  left join notification_prefs p on p.person_id = current_person_id() and p.type = t.type;
$$;
grant execute on function my_notification_prefs() to authenticated;

insert into notification_settings (tenant_id, type, hour, enabled) values ('0000ffff-0000-0000-0000-000000000001','shift_published', -1, true)
on conflict (tenant_id, type) do nothing;

-- #7 出勤回数 -----------------------------------------------------------------
-- 人ごと（その店の社員以上だけ見られる）。planned＝その月に店舗勤務シフト or この店から出したヘルプがある日数。actual＝打刻日数。
create or replace function shift_attendance_counts(p_store uuid, p_month date)
returns table(person_id uuid, name text, planned int, actual int) language plpgsql stable security definer set search_path=public,pg_temp as $$
#variable_conflict use_column
declare v_ms date := date_trunc('month',p_month)::date; v_me date := (date_trunc('month',p_month)+interval '1 month')::date - 1;
begin
  if not can_manage_store_staff(p_store) then raise exception '出勤回数は店長以上・SV・本部だけです'; end if;
  return query
  with ppl as (
    select distinct a.person_id from assignments a where a.store_id=p_store and a.end_on is null
    union select sh.person_id from shifts sh where sh.store_id=p_store and sh.business_date between v_ms and v_me and sh.person_id is not null
  )
  select pp.person_id, pe.display_name,
    (select count(distinct bd) from (
       select sh.business_date bd from shifts sh where sh.store_id=p_store and sh.person_id=pp.person_id and sh.work='store' and sh.business_date between v_ms and v_me
       union select lh.business_date from labor_help lh where lh.from_store=p_store and lh.person_id=pp.person_id and lh.business_date between v_ms and v_me
    ) d)::int,
    (select count(distinct td.business_date) from timecard_days td where td.store_id=p_store and td.person_id=pp.person_id and td.business_date between v_ms and v_me and td.work_min > 0)::int
  from ppl pp join people pe on pe.id=pp.person_id
  order by pe.display_name;
end $$;
revoke execute on function shift_attendance_counts(uuid,date) from public, anon; grant execute on function shift_attendance_counts(uuid,date) to authenticated;

-- 店ごとのアルバイト平均出勤回数（見られる店だけ）。1回以上出たアルバイトの平均。
create or replace function shift_attendance_by_store(p_month date)
returns table(store_id uuid, name text, avg_planned numeric, ppl int) language plpgsql stable security definer set search_path=public,pg_temp as $$
#variable_conflict use_column
declare v_ms date := date_trunc('month',p_month)::date; v_me date := (date_trunc('month',p_month)+interval '1 month')::date - 1;
begin
  return query
  select s.id, s.name, coalesce(round(avg(x.cnt),1),0), count(*)::int
  from stores s
  join lateral (
    select a.person_id, (
      select count(distinct bd) from (
        select sh.business_date bd from shifts sh where sh.store_id=s.id and sh.person_id=a.person_id and sh.work='store' and sh.business_date between v_ms and v_me
        union select lh.business_date from labor_help lh where lh.from_store=s.id and lh.person_id=a.person_id and lh.business_date between v_ms and v_me
      ) d) cnt
    from assignments a
    where a.store_id=s.id and a.end_on is null
      and exists(select 1 from role_grants g where g.person_id=a.person_id and g.end_on is null and g.role='PART')
  ) x on x.cnt > 0
  where s.status<>'closed' and can_see_sales(s.id)
  group by s.id, s.name
  order by s.name;
end $$;
revoke execute on function shift_attendance_by_store(date) from public, anon; grant execute on function shift_attendance_by_store(date) to authenticated;

-- #1 notifications_due に shift_published を追加（アルバイトにも）
create or replace function notifications_due(p_now timestamptz default now())
returns table(tenant_id uuid, person_id uuid, type text, ref text, title text, body text, url text)
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  v_jts timestamp := (p_now at time zone 'Asia/Tokyo'); v_d date := v_jts::date; v_h int := extract(hour from v_jts)::int; v_tom date := v_d + 1; v_yes date := v_d - 1;
begin
  if v_h < 7 then return; end if;
  return query
  with cand(tenant_id, person_id, type, ref, title, body, url) as (
    select p.tenant_id, p.id, 'daily_missing'::text, v_d::text, '日報の書き忘れ'::text, '今日の日報がまだです（締切 25時）'::text, '/'::text
    from people p
    join notification_settings s on s.tenant_id = p.tenant_id and s.type='daily_missing' and s.enabled and s.hour = v_h
    where p.employment_status='active'
      and exists (select 1 from role_grants g where g.person_id=p.id and g.end_on is null and g.start_on<=v_d and g.role in ('MEM','LEA','AREA','MGR','MAS'))
      and not exists (select 1 from daily_reports r where r.person_id=p.id and r.report_date=v_d)
      and not exists (select 1 from daily_report_days_off o where o.person_id=p.id and o.off_date=v_d)
    union all
    select t.tenant_id, t.assignee_person_id, 'task_due', t.id::text, 'タスクの期限', t.title || '（' || case when t.due_on=v_d then '今日が期限' else '期限切れ' end || '）', '/tasks'
    from tasks t join notification_settings s on s.tenant_id = t.tenant_id and s.type='task_due' and s.enabled and s.hour = v_h
    where t.kind='personal' and t.assignee_person_id is not null and t.status<>'done' and (t.due_on = v_d or t.due_on = v_yes)
    union all
    select m.tenant_id, m.person_id, 'overdue_summary', v_d::text, '期限切れのまとめ', '期限切れのタスクが ' || m.cnt || '件あります', '/tasks/overdue'
    from (
      select g.tenant_id, g.person_id, count(distinct t.id) as cnt from role_grants g
      join tasks t on t.tenant_id=g.tenant_id and t.status<>'done' and t.due_on < v_d and t.store_id is not null
      join stores st on st.id = t.store_id
      where g.end_on is null and g.start_on<=v_d
        and ( g.role='MAS' or (g.role='LEA' and g.scope='store' and g.scope_id=t.store_id)
           or (g.role in ('AREA','MGR') and g.scope='area' and g.scope_id=st.area_id)
           or (g.role in ('AREA','MGR') and g.scope='store' and g.scope_id=t.store_id) )
      group by g.tenant_id, g.person_id
    ) m join notification_settings s on s.tenant_id = m.tenant_id and s.type='overdue_summary' and s.enabled and s.hour = v_h
    where m.cnt > 0
    union all
    select n.tenant_id, r.pid, 'notice', n.id::text, 'お知らせ', n.title, '/notices'
    from notices n join notification_settings s on s.tenant_id = n.tenant_id and s.type='notice' and s.enabled
    cross join lateral (
      select distinct pid from (
        select p.id as pid from notice_targets nt join people p on p.tenant_id=n.tenant_id and p.employment_status='active' where nt.notice_id=n.id and nt.active and nt.target_type='all'
        union select nt.target_id from notice_targets nt where nt.notice_id=n.id and nt.active and nt.target_type='person'
        union select a.person_id from notice_targets nt join assignments a on a.store_id=nt.target_id and a.end_on is null where nt.notice_id=n.id and nt.active and nt.target_type='store'
        union select a.person_id from notice_targets nt join stores st on st.area_id=nt.target_id join assignments a on a.store_id=st.id and a.end_on is null where nt.notice_id=n.id and nt.active and nt.target_type='area'
        union select rh.person_id from notice_targets nt join rank_history rh on rh.rank_id=nt.target_id where nt.notice_id=n.id and nt.active and nt.target_type='rank' and rh.achieved_on=(select max(achieved_on) from rank_history r2 where r2.person_id=rh.person_id)
      ) u(pid)
    ) r
    where n.status='published' and n.published_at is not null and n.published_at >= p_now - interval '36 hours'
    union all
    select e.tenant_id, r.pid, 'schedule', e.id::text || ':' || v_tom::text, '予定', e.title || '（明日）', '/calendar'
    from calendar_events e join notification_settings s on s.tenant_id = e.tenant_id and s.type='schedule' and s.enabled and s.hour = v_h
    cross join lateral (
      select distinct pid from (
        select p.id from calendar_targets ct join people p on p.tenant_id=e.tenant_id and p.employment_status='active' where ct.event_id=e.id and ct.kind='all'
        union select ct.ref_id from calendar_targets ct where ct.event_id=e.id and ct.kind='person'
        union select a.person_id from calendar_targets ct join assignments a on a.store_id=ct.ref_id and a.end_on is null where ct.event_id=e.id and ct.kind='store'
        union select a.person_id from calendar_targets ct join stores st on st.area_id=ct.ref_id join assignments a on a.store_id=st.id and a.end_on is null where ct.event_id=e.id and ct.kind='area'
      ) u(pid)
    ) r(pid)
    where e.recur_freq='none' and e.status<>'cancelled' and (e.starts_at at time zone 'Asia/Tokyo')::date = v_tom
    union all
    select c.tenant_id, dr.person_id, 'report_comment', c.id::text, '日報へのコメント', '日報にコメントがつきました', '/report'
    from daily_report_comments c join daily_reports dr on dr.id = c.report_id
    join notification_settings s on s.tenant_id = c.tenant_id and s.type='report_comment' and s.enabled
    where c.author_person_id <> dr.person_id and c.created_at >= p_now - interval '36 hours'
    union all
    -- シフトの締切リマインド（店 use_shifts・2日前/前日・まだ提出していない人＝submitted/none でない）
    select sp.tenant_id, a.person_id, 'shift_deadline', sp.id::text || ':' || v_d::text,
      'シフトの提出', 'シフトの締切が近づいています（締切 ' || to_char(sp.submit_deadline,'MM/DD') || '）', '/shift'
    from shift_periods sp
    join shift_store_setting ss on ss.store_id = sp.store_id and ss.use_shifts
    join notification_settings s on s.tenant_id = sp.tenant_id and s.type='shift_deadline' and s.enabled and s.hour = v_h
    join assignments a on a.store_id = sp.store_id and a.end_on is null
    join people p on p.id = a.person_id and p.employment_status='active'
    where sp.status='collecting' and sp.submit_deadline in (v_d + 1, v_d + 2)
      and not exists (select 1 from shift_submissions su where su.period_id=sp.id and su.person_id=a.person_id and su.status in ('submitted','none'))
    union all
    select cl.tenant_id, cl.person_id, 'shift_changed', cl.id::text, 'シフトの変更', '公開中のシフトが変わりました（' || to_char(cl.business_date,'MM/DD') || '）', '/shift'
    from shift_change_log cl join shift_store_setting ss on ss.store_id = cl.store_id and ss.use_shifts
    join notification_settings s on s.tenant_id = cl.tenant_id and s.type='shift_changed' and s.enabled
    where cl.action='edit' and cl.person_id is not null and cl.at >= p_now - interval '36 hours'
    union all
    select ask.tenant_id, ask.person_id, 'shift_ask', ask.id::text, '店長から出勤のお願い',
      to_char(ask.business_date,'MM/DD') || coalesce('　' || to_char((ask.start_min||' minutes')::interval, 'HH24:MI') || '〜' || to_char((ask.end_min||' minutes')::interval,'HH24:MI'), ''), '/shift'
    from shift_asks ask join shift_store_setting ss on ss.store_id = ask.store_id and ss.use_shifts
    join notification_settings s on s.tenant_id = ask.tenant_id and s.type='shift_ask' and s.enabled
    where ask.status='sent' and ask.created_at >= p_now - interval '36 hours'
    union all
    -- シフトができました（公開・店 use_shifts・その半月にシフトがある人／ヘルプで来る人）
    select sp.tenant_id, pp.pid, 'shift_published', sp.id::text,
      'シフトができました', to_char(sp.start_on,'MM/DD') || '〜' || to_char(sp.end_on,'MM/DD') || ' のシフトができました', '/shift'
    from shift_periods sp
    join shift_store_setting ss on ss.store_id = sp.store_id and ss.use_shifts
    join notification_settings s on s.tenant_id = sp.tenant_id and s.type='shift_published' and s.enabled
    cross join lateral (
      select distinct pid from (
        select sh.person_id pid from shifts sh where sh.store_id=sp.store_id and sh.period_id=sp.id and sh.person_id is not null
        union
        select lh.person_id from labor_help lh where lh.to_store=sp.store_id and lh.business_date between sp.start_on and sp.end_on and lh.person_id is not null
      ) u(pid)
    ) pp
    where sp.published_at is not null and sp.published_at >= p_now - interval '36 hours'
  )
  select c.tenant_id, c.person_id, c.type, c.ref, c.title, c.body, c.url
  from cand c
  where c.person_id is not null
    and not exists (select 1 from notification_log l where l.person_id=c.person_id and l.type=c.type and l.ref=c.ref)
    and (c.type in ('shift_deadline','shift_changed','shift_ask','shift_published')
         or not exists (select 1 from role_grants g where g.person_id=c.person_id and g.end_on is null and g.start_on<=v_d and g.role='PART'))
    and not (c.type='daily_missing' and exists (select 1 from people pp where pp.id=c.person_id and pp.daily_report_exempt));
end $$;
revoke execute on function notifications_due(timestamptz) from public, anon, authenticated;
grant  execute on function notifications_due(timestamptz) to service_role;



-- ===== 20261221190000_shift_deadline_edit.sql =====
-- DO'reS 半月の締切を画面から変えられるように。代表 2026-12-19。区分DOS。
--  公開前（collecting/building）だけ・店長以上・記録を残す。延ばしたぶんは締切リマインド(shift_deadline)が拾う。
create or replace function shift_period_set_deadline(p_period uuid, p_date date)
returns void language plpgsql security definer set search_path=public,pg_temp as $$
declare v_store uuid; v_status text; v_old date;
begin
  select store_id, status, submit_deadline into v_store, v_status, v_old from shift_periods where id=p_period and tenant_id=current_tenant_id();
  if v_store is null then raise exception '期間が見つかりません'; end if;
  if not can_manage_store_staff(v_store) then raise exception '締切を変えられるのは店長以上・SV・本部だけです'; end if;
  if v_status not in ('collecting','building') then raise exception '公開したあとの締切は変えられません'; end if;
  update shift_periods set submit_deadline=p_date where id=p_period;
  insert into shift_change_log (store_id, business_date, actor, action, before, after)
    values (v_store, null, current_person_id(), 'deadline', jsonb_build_object('deadline', v_old), jsonb_build_object('deadline', p_date));
end $$;
revoke execute on function shift_period_set_deadline(uuid,date) from public, anon;
grant execute on function shift_period_set_deadline(uuid,date) to authenticated;


-- ===== 20261221200000_shift_work_types_and_blocks.sql =====
-- DO'reS シフト：時間ブロックごとに「店（所属/ヘルプ先）」と「種類（営業/MTG/採用…）」。代表 2026-12-19。区分DOS。
--  会社ごとの種類 shift_work_types。1人1日のブロックをまとめて保存 shift_save_person_day（自店=shifts・他店=labor_help）。

-- 会社ごとの仕事の種類
create table if not exists shift_work_types (
  tenant_id uuid not null references tenants(id) on delete cascade default current_tenant_id(),
  key text not null,
  label text not null,
  color text not null default 'emerald',
  counts_sph boolean not null default false, -- 人時売上の時間に入れる（営業だけ true）
  counts_labor boolean not null default true, -- 人件費に入れる
  sort_order int not null default 100,
  hidden boolean not null default false,
  primary key (tenant_id, key)
);
alter table shift_work_types enable row level security;
drop policy if exists swt_sel on shift_work_types;
create policy swt_sel on shift_work_types for select to authenticated using (tenant_id = current_tenant_id());

-- 既定（yellow）：営業（人時売上に入れる）／ミーティング・採用・会議・研修（人件費のみ）
insert into shift_work_types (tenant_id, key, label, color, counts_sph, counts_labor, sort_order) values
  ('0000ffff-0000-0000-0000-000000000001','store','営業','emerald',true,true,10),
  ('0000ffff-0000-0000-0000-000000000001','meeting','ミーティング','violet',false,true,20),
  ('0000ffff-0000-0000-0000-000000000001','recruit','採用','sky',false,true,30),
  ('0000ffff-0000-0000-0000-000000000001','conference','会議','amber',false,true,40),
  ('0000ffff-0000-0000-0000-000000000001','training','研修','rose',false,true,50)
on conflict (tenant_id, key) do nothing;

create or replace function my_shift_work_types()
returns table(key text, label text, color text, counts_sph boolean, counts_labor boolean, sort_order int, hidden boolean)
language sql stable security definer set search_path=public,pg_temp as $$
  select key, label, color, counts_sph, counts_labor, sort_order, hidden from shift_work_types
  where tenant_id = current_tenant_id() order by sort_order, label;
$$;
grant execute on function my_shift_work_types() to authenticated;

-- 本部だけ：種類を足す/直す/隠す
create or replace function set_shift_work_type(p_key text, p_label text, p_color text, p_counts_sph boolean, p_counts_labor boolean, p_sort int, p_hidden boolean)
returns void language plpgsql security definer set search_path=public,pg_temp as $$
begin
  if not is_mas() then raise exception '種類を変えられるのは本部だけです'; end if;
  if p_key !~ '^[a-z0-9_]{1,24}$' then raise exception 'キーは英小文字・数字・_ だけです'; end if;
  insert into shift_work_types (tenant_id, key, label, color, counts_sph, counts_labor, sort_order, hidden)
    values (current_tenant_id(), p_key, coalesce(nullif(btrim(p_label),''),p_key), coalesce(p_color,'slate'), coalesce(p_counts_sph,false), coalesce(p_counts_labor,true), coalesce(p_sort,100), coalesce(p_hidden,false))
  on conflict (tenant_id, key) do update set label=excluded.label, color=excluded.color, counts_sph=excluded.counts_sph, counts_labor=excluded.counts_labor, sort_order=excluded.sort_order, hidden=excluded.hidden;
end $$;
revoke execute on function set_shift_work_type(text,text,text,boolean,boolean,int,boolean) from public, anon;
grant execute on function set_shift_work_type(text,text,text,boolean,boolean,int,boolean) to authenticated;

-- 1人・1日のブロックをまとめて保存。p_blocks=[{start,end,store_id,work,memo,by_request}]
--  store_id が自店＝shifts／ほかの店＝labor_help。両方の店の予定・人件費を作り直す。
create or replace function shift_save_person_day(p_store uuid, p_date date, p_person uuid, p_blocks jsonb)
returns void language plpgsql security definer set search_path=public,pg_temp as $$
declare r record; v_name text; v_kind text; v_ten uuid := current_tenant_id(); v_prev int; v_pid uuid := shift_period_ensure(p_store, p_date);
begin
  if not can_manage_store_staff(p_store) then raise exception 'シフトを組めるのは店長以上・SV・本部だけです'; end if;
  select display_name into v_name from people where id=p_person;
  v_kind := case when exists(select 1 from employment_history e where e.person_id=p_person and e.kind='employee' and e.end_on is null) then 'staff' else 'part' end;
  -- 重なりチェック（店をまたいでも）
  v_prev := -1;
  for r in select (x->>'start')::int s, (x->>'end')::int e from jsonb_array_elements(coalesce(p_blocks,'[]'::jsonb)) x order by (x->>'start')::int loop
    if r.e <= r.s then raise exception '時間を入れてください'; end if;
    if r.s < v_prev then raise exception '時間が重なっています'; end if;
    v_prev := r.e;
  end loop;
  -- 自店のシフト（この人・この日）を入れ直す。種類ごとに1行。
  delete from shifts where store_id=p_store and business_date=p_date and person_id=p_person;
  insert into shifts (tenant_id, store_id, business_date, person_id, name, segments, work, kind, period_id, by_request)
    select v_ten, p_store, p_date, p_person, v_name,
      jsonb_agg(jsonb_build_object('start',(x->>'start')::int,'end',(x->>'end')::int) order by (x->>'start')::int),
      coalesce(x->>'work','store'), v_kind, v_pid, bool_or(coalesce((x->>'by_request')::boolean,false))
    from jsonb_array_elements(coalesce(p_blocks,'[]'::jsonb)) x
    where coalesce(nullif(x->>'store_id',''),p_store::text) = p_store::text
    group by coalesce(x->>'work','store');
  -- ほかの店へのヘルプ（この人・この日・この店発）を入れ直す。店ごとに1行。
  delete from labor_help where from_store=p_store and business_date=p_date and person_id=p_person;
  insert into labor_help (tenant_id, business_date, from_store, to_store, person_id, name, kind, segments)
    select v_ten, p_date, p_store, (x->>'store_id')::uuid, p_person, v_name, v_kind,
      jsonb_agg(jsonb_build_object('start',(x->>'start')::int,'end',(x->>'end')::int) order by (x->>'start')::int)
    from jsonb_array_elements(coalesce(p_blocks,'[]'::jsonb)) x
    where nullif(x->>'store_id','') is not null and (x->>'store_id') <> p_store::text
    group by (x->>'store_id')::uuid;
  -- 予定・人件費を両方の店で作り直す
  perform shift_sync_labor(p_store, p_date);
  for r in select distinct (x->>'store_id')::uuid ts from jsonb_array_elements(coalesce(p_blocks,'[]'::jsonb)) x
      where nullif(x->>'store_id','') is not null and (x->>'store_id') <> p_store::text loop
    perform labor_recompute(r.ts, p_date);
  end loop;
end $$;
revoke execute on function shift_save_person_day(uuid,date,uuid,jsonb) from public, anon;
grant execute on function shift_save_person_day(uuid,date,uuid,jsonb) to authenticated;


-- ===== 20261221210000_shift_use_and_order.sql =====
-- DO'reS シフト：use_* が保存で勝手にオフに戻る不具合の修正＋名前の並び順の保存。代表 2026-12-19。区分DOS。

-- オン/オフを最後に変えた人・日時（管理画面に出す）
alter table shift_store_setting add column if not exists use_updated_by uuid references people(id) on delete set null;
alter table shift_store_setting add column if not exists use_updated_at timestamptz;

-- 設定の保存：null の項目は「今の値のまま」。必要人数・時間帯の保存では use_*（null）を送らない＝オンのまま。
create or replace function set_shift_store_setting(p_store uuid, p_ls int, p_le int, p_ds int, p_de int, p_da int, p_db int, p_use boolean default null, p_use_tc boolean default null)
returns void language plpgsql security definer set search_path=public,pg_temp as $$
declare cur shift_store_setting%rowtype;
begin
  if not can_manage_store_staff(p_store) then raise exception 'シフトの設定は店長以上・SV・本部だけです'; end if;
  select * into cur from shift_store_setting where store_id=p_store;
  insert into shift_store_setting (store_id, tenant_id, lunch_start, lunch_end, dinner_start, dinner_end, deadline_a_day, deadline_b_day, use_shifts, use_timecard, updated_by, use_updated_by, use_updated_at)
    values (p_store, current_tenant_id(),
      coalesce(p_ls, cur.lunch_start, 660), coalesce(p_le, cur.lunch_end, 840), coalesce(p_ds, cur.dinner_start, 1080), coalesce(p_de, cur.dinner_end, 1380),
      coalesce(p_da, cur.deadline_a_day, 20), coalesce(p_db, cur.deadline_b_day, 5),
      coalesce(p_use, cur.use_shifts, false), coalesce(p_use_tc, cur.use_timecard, false), current_person_id(),
      case when p_use is not null and p_use is distinct from cur.use_shifts then current_person_id() else cur.use_updated_by end,
      case when p_use is not null and p_use is distinct from cur.use_shifts then now() else cur.use_updated_at end)
  on conflict (store_id) do update set
    lunch_start=excluded.lunch_start, lunch_end=excluded.lunch_end, dinner_start=excluded.dinner_start, dinner_end=excluded.dinner_end,
    deadline_a_day=excluded.deadline_a_day, deadline_b_day=excluded.deadline_b_day,
    use_shifts=excluded.use_shifts, use_timecard=excluded.use_timecard, updated_by=current_person_id(), updated_at=now(),
    use_updated_by=excluded.use_updated_by, use_updated_at=excluded.use_updated_at;
end $$;
revoke execute on function set_shift_store_setting(uuid,int,int,int,int,int,int,boolean,boolean) from public, anon;
grant execute on function set_shift_store_setting(uuid,int,int,int,int,int,int,boolean,boolean) to authenticated;

-- 名前の並び順（店ごと・店長以上が保存）
create table if not exists shift_member_order (
  store_id uuid not null references stores(id) on delete cascade,
  person_id uuid not null references people(id) on delete cascade,
  tenant_id uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  sort_order int not null default 0,
  primary key (store_id, person_id)
);
alter table shift_member_order enable row level security;
drop policy if exists smo_sel on shift_member_order;
create policy smo_sel on shift_member_order for select to authenticated using (tenant_id=current_tenant_id() and (shift_is_member(store_id) or can_see_sales(store_id)));

create or replace function set_shift_member_order(p_store uuid, p_person_ids uuid[])
returns void language plpgsql security definer set search_path=public,pg_temp as $$
begin
  if not can_manage_store_staff(p_store) then raise exception '並び替えは店長以上・SV・本部だけです'; end if;
  delete from shift_member_order where store_id=p_store;
  insert into shift_member_order (store_id, tenant_id, person_id, sort_order)
    select p_store, current_tenant_id(), pid, ord from unnest(p_person_ids) with ordinality as t(pid, ord);
end $$;
revoke execute on function set_shift_member_order(uuid,uuid[]) from public, anon;
grant execute on function set_shift_member_order(uuid,uuid[]) to authenticated;


-- ===== 20261221220000_shift_memos.sql =====
-- DO'reS シフト：コマ（時間ブロック）ごとのメモ＋日ごとのメモ。代表 2026-12-19。区分DOS。

-- 日ごとのメモ（店×日）
create table if not exists shift_day_notes (
  store_id uuid not null references stores(id) on delete cascade,
  business_date date not null,
  tenant_id uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  note text,
  updated_by uuid references people(id) on delete set null, updated_at timestamptz not null default now(),
  primary key (store_id, business_date)
);
alter table shift_day_notes enable row level security;
drop policy if exists sdn_sel on shift_day_notes;
create policy sdn_sel on shift_day_notes for select to authenticated using (tenant_id=current_tenant_id() and (shift_is_member(store_id) or can_see_sales(store_id)));
create or replace function set_shift_day_note(p_store uuid, p_date date, p_note text)
returns void language plpgsql security definer set search_path=public,pg_temp as $$
begin
  if not can_manage_store_staff(p_store) then raise exception 'メモは店長以上・SV・本部だけです'; end if;
  if nullif(btrim(coalesce(p_note,'')),'') is null then delete from shift_day_notes where store_id=p_store and business_date=p_date; return; end if;
  insert into shift_day_notes (store_id, business_date, tenant_id, note, updated_by)
    values (p_store, p_date, current_tenant_id(), btrim(p_note), current_person_id())
  on conflict (store_id, business_date) do update set note=excluded.note, updated_by=current_person_id(), updated_at=now();
end $$;
revoke execute on function set_shift_day_note(uuid,date,text) from public, anon;
grant execute on function set_shift_day_note(uuid,date,text) to authenticated;

-- コマごとのメモ：segments の各要素に memo を持たせる（shift_save_person_day を作り直し）
create or replace function shift_save_person_day(p_store uuid, p_date date, p_person uuid, p_blocks jsonb)
returns void language plpgsql security definer set search_path=public,pg_temp as $$
declare r record; v_name text; v_kind text; v_ten uuid := current_tenant_id(); v_prev int; v_pid uuid := shift_period_ensure(p_store, p_date);
begin
  if not can_manage_store_staff(p_store) then raise exception 'シフトを組めるのは店長以上・SV・本部だけです'; end if;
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
end $$;
revoke execute on function shift_save_person_day(uuid,date,uuid,jsonb) from public, anon;
grant execute on function shift_save_person_day(uuid,date,uuid,jsonb) to authenticated;


-- ===== 20261221230000_part_transfer_reserve.sql =====
-- DO'reS アルバイトの所属変更（予約つき）＋シフト提出先の切り替え。代表 2026-12-19。区分DOS。
--  ・店舗ページ「アルバイト所属一覧」から、店長以上(自店/先の店)・SV/マネージャー・本部が所属を変える/予約する。
--  ・予約は別表(assignment_reservations)に持ち、effective_on が来たら cron / 画面オープンで切り替える（冪等）。
--  ・シフトの提出先は「その日の所属の店」。予約先がシフト未使用なら今の店のまま（店長の画面に注記）。
--  ・提出済みの希望は消さず予約先に移す。対象はアルバイト(PART)・在籍中・同じ会社の店のみ。
--  ・個人情報は出さない／アルバイトに時給・人件費・他人の出勤回数は出さない。

-- =============================================================
-- 1) 予約の表
-- =============================================================
create table if not exists assignment_reservations (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  person_id     uuid not null references people(id) on delete restrict,
  from_store_id uuid references stores(id) on delete set null,
  to_store_id   uuid not null references stores(id) on delete restrict,
  effective_on  date not null,                                   -- この日から新しい店
  status        text not null default 'pending' check (status in ('pending','applied','canceled')),
  reason        text,
  created_by    uuid references people(id) on delete set null,
  created_at    timestamptz not null default now(),
  applied_at    timestamptz,
  canceled_at   timestamptz,
  canceled_by   uuid references people(id) on delete set null
);
-- 1人につき予約(pending)は1件まで
create unique index if not exists asgres_one_pending on assignment_reservations(person_id) where status = 'pending';
create index if not exists idx_asgres_due on assignment_reservations(effective_on) where status = 'pending';
create index if not exists idx_asgres_to on assignment_reservations(to_store_id) where status = 'pending';

alter table assignment_reservations enable row level security;
drop policy if exists asgres_sel on assignment_reservations;
create policy asgres_sel on assignment_reservations for select to authenticated
  using (tenant_id = current_tenant_id()
    and (is_mas() or person_id = current_person_id()
      or (from_store_id is not null and can_manage_store_staff(from_store_id))
      or can_manage_store_staff(to_store_id)));
-- 書き込みはRPC(definer)経由のみ

-- =============================================================
-- 2) 便利関数
-- =============================================================
-- 店がシフト機能を使っているか
create or replace function shift_store_uses(p_store uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce((select use_shifts from shift_store_setting where store_id = p_store), false);
$$;
grant execute on function shift_store_uses(uuid) to authenticated;

-- 今の主所属の店
create or replace function current_primary_store(p_person uuid)
returns uuid language sql stable security definer set search_path = public, pg_temp as $$
  select store_id from assignments
   where person_id = p_person and assignment_type = 'primary' and end_on is null and store_id is not null
   order by start_on desc limit 1;
$$;
grant execute on function current_primary_store(uuid) to authenticated;

-- その人の予約（pending）をJSONで（画面のバッジ用）。無ければ null。
create or replace function pending_transfer(p_person uuid)
returns jsonb language sql stable security definer set search_path = public, pg_temp as $$
  select jsonb_build_object(
      'id', r.id, 'to', r.to_store_id, 'to_name', s.name,
      'from', r.from_store_id, 'on', r.effective_on, 'uses_shifts', coalesce(ss.use_shifts,false))
    from assignment_reservations r
    join stores s on s.id = r.to_store_id
    left join shift_store_setting ss on ss.store_id = r.to_store_id
   where r.person_id = p_person and r.status = 'pending'
   order by r.created_at desc limit 1;
$$;
grant execute on function pending_transfer(uuid) to authenticated;

-- この店に「移ってくる予定の人」（店長以上だけ）。移る先の店の一覧に薄く出す用。
create or replace function incoming_transfers(p_store uuid)
returns table(reservation_id uuid, person_id uuid, name text, from_store_name text, effective_on date)
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if not can_manage_store_staff(p_store) then raise exception '権限がありません'; end if;
  return query
    select r.id, r.person_id, pe.display_name, fs.name, r.effective_on
      from assignment_reservations r
      join people pe on pe.id = r.person_id
      left join stores fs on fs.id = r.from_store_id
     where r.to_store_id = p_store and r.status = 'pending'
     order by r.effective_on, pe.display_name;
end $$;
grant execute on function incoming_transfers(uuid) to authenticated;

-- その人・その日に「提出すべき店」。予約先(シフト使用)が effective_on 以降なら予約先、ふだんは今の主所属。
create or replace function shift_submit_store(p_person uuid, p_date date)
returns uuid language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(
    (select r.to_store_id from assignment_reservations r
      where r.person_id = p_person and r.status = 'pending'
        and r.effective_on <= p_date and shift_store_uses(r.to_store_id)
      order by r.effective_on desc limit 1),
    current_primary_store(p_person));
$$;
grant execute on function shift_submit_store(uuid, date) to authenticated;

-- 本人・期間の「提出の計画」：日ごとにどの店へ出すか（提出画面・店長の表で使う）。
create or replace function shift_submit_plan(p_person uuid, p_start date, p_end date)
returns table(business_date date, store_id uuid, store_name text, uses_shifts boolean)
language sql stable security definer set search_path = public, pg_temp as $$
  select d::date,
         shift_submit_store(p_person, d::date) as sid,
         (select name from stores where id = shift_submit_store(p_person, d::date)),
         shift_store_uses(shift_submit_store(p_person, d::date))
    from generate_series(p_start, p_end, interval '1 day') d;
$$;
grant execute on function shift_submit_plan(uuid, date, date) to authenticated;

-- 内部：ガードなしで半月期間IDを返す（予約先の期間を作るときに使う）。shift_period_ensure と同じ日付計算。
create or replace function _shift_period_id(p_store uuid, p_date date)
returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare v_id uuid; v_s date; v_e date; v_dl date; v_da int := 20; v_db int := 5; v_first boolean;
begin
  select deadline_a_day, deadline_b_day into v_da, v_db from shift_store_setting where store_id = p_store;
  v_da := coalesce(v_da,20); v_db := coalesce(v_db,5);
  v_first := extract(day from p_date)::int <= 15;
  if v_first then
    v_s := date_trunc('month', p_date)::date; v_e := v_s + 14;
    v_dl := (date_trunc('month', p_date) - interval '1 month')::date + (least(v_da, extract(day from (date_trunc('month', p_date)::date - 1))::int) - 1);
  else
    v_s := date_trunc('month', p_date)::date + 15;
    v_e := (date_trunc('month', p_date) + interval '1 month')::date - 1;
    v_dl := date_trunc('month', p_date)::date + (least(v_db, extract(day from ((date_trunc('month',p_date)+interval '1 month')::date - 1))::int) - 1);
  end if;
  select id into v_id from shift_periods where store_id = p_store and start_on = v_s;
  if v_id is null then
    insert into shift_periods (tenant_id, store_id, start_on, end_on, submit_deadline, created_by)
      values (current_tenant_id(), p_store, v_s, v_e, v_dl, current_person_id()) returning id into v_id;
  end if;
  return v_id;
end $$;
revoke execute on function _shift_period_id(uuid,date) from public, anon, authenticated;

-- 内部：出した希望を、effective_on 以降の日だけ from→to へ移す（予約先がシフト使用のとき）。本人に記録。
create or replace function _move_requests(p_person uuid, p_from uuid, p_to uuid, p_eff date, p_back boolean default false)
returns int language plpgsql security definer set search_path = public, pg_temp as $$
declare rec record; n int := 0; v_src uuid := case when p_back then p_to else p_from end; v_dst uuid := case when p_back then p_from else p_to end;
begin
  if v_dst is null or not shift_store_uses(v_dst) then return 0; end if;
  for rec in select id, business_date from shift_requests
      where person_id = p_person and store_id = v_src and business_date >= p_eff loop
    update shift_requests set store_id = v_dst, period_id = _shift_period_id(v_dst, rec.business_date), submitted_at = now()
      where id = rec.id;
    n := n + 1;
  end loop;
  -- 休み希望は期間ごと1件なので、effective以降だけの切り分けは難しい→移さない（店長の画面に注記）
  return n;
end $$;
revoke execute on function _move_requests(uuid,uuid,uuid,date,boolean) from public, anon, authenticated;

-- =============================================================
-- 3) 反映（内部）：主所属とPART付与を effective_on で切り替える
-- =============================================================
create or replace function _apply_part_transfer(p_id uuid)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare r assignment_reservations%rowtype; v_from uuid;
begin
  select * into r from assignment_reservations where id = p_id and status = 'pending';
  if not found then return; end if;
  v_from := coalesce(r.from_store_id, current_primary_store(r.person_id));

  -- 主所属：今の行を effective で終え、予約先を start=effective で入れる
  update assignments set end_on = r.effective_on, updated_at = now()
    where person_id = r.person_id and assignment_type = 'primary' and end_on is null;
  insert into assignments (tenant_id, person_id, store_id, assignment_type, start_on)
    values (r.tenant_id, r.person_id, r.to_store_id, 'primary', r.effective_on);

  -- PART付与：scope_id を予約先へ（終えて入れ直す）
  update role_grants set end_on = r.effective_on, updated_at = now()
    where person_id = r.person_id and end_on is null and role = 'PART';
  insert into role_grants (tenant_id, person_id, role, scope, scope_id, start_on)
    select r.tenant_id, r.person_id, 'PART', 'store', r.to_store_id, r.effective_on
    where not exists (select 1 from role_grants g where g.person_id = r.person_id and g.end_on is null and g.role='PART' and g.scope_id = r.to_store_id);

  update assignment_reservations set status = 'applied', applied_at = now() where id = r.id;

  insert into people_admin_log (tenant_id, person_id, field, old_value, new_value, reason, changed_by)
    values (r.tenant_id, r.person_id, '主所属',
            (select name from stores where id = v_from),
            (select name from stores where id = r.to_store_id),
            coalesce(r.reason,'') || '（予約の反映）', r.created_by);
end $$;
revoke execute on function _apply_part_transfer(uuid) from public, anon, authenticated;

-- =============================================================
-- 4) 予約する / 今すぐ変える / 取り消す / 自動反映
-- =============================================================
-- 予約（effective_on は明日以降。今日以前なら今すぐ反映）
create or replace function part_transfer_reserve(p_person uuid, p_to_store uuid, p_effective_on date, p_reason text default null)
returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare v_id uuid; v_tenant uuid := current_acting_tenant_id(); v_from uuid; v_eff date := p_effective_on; v_moved int;
begin
  if not is_part_person(p_person) then raise exception 'アルバイトだけが対象です'; end if;
  if (select employment_status from people where id = p_person) <> 'active' then raise exception '在籍中の人だけです'; end if;
  v_from := current_primary_store(p_person);
  if v_from is null then raise exception '今の所属の店が分かりません'; end if;
  if not (can_manage_store_staff(v_from) or can_manage_store_staff(p_to_store)) then raise exception '権限がありません（店長以上）'; end if;
  if p_to_store = v_from then raise exception 'いまと同じ店です'; end if;
  if (select company_id from stores where id = p_to_store) is distinct from (select company_id from stores where id = v_from) then
    raise exception '同じ会社の店だけに移せます'; end if;
  if v_eff is null then raise exception 'いつからかを選んでください'; end if;
  if exists (select 1 from assignment_reservations where person_id = p_person and status = 'pending') then
    raise exception 'すでに所属変更の予約があります。先に取り消してください'; end if;

  insert into assignment_reservations (tenant_id, person_id, from_store_id, to_store_id, effective_on, reason, created_by)
    values (v_tenant, p_person, v_from, p_to_store, v_eff, nullif(btrim(coalesce(p_reason,'')),''), current_person_id())
    returning id into v_id;

  insert into people_admin_log (tenant_id, person_id, field, old_value, new_value, reason, changed_by)
    values (v_tenant, p_person, '所属変更の予約',
            (select name from stores where id = v_from),
            (select name from stores where id = p_to_store) || '（' || v_eff::text || 'から）',
            nullif(btrim(coalesce(p_reason,'')),''), current_person_id());

  -- 出した希望を予約先に移す（予約先がシフト使用のとき）＋本人に通知を記録
  v_moved := _move_requests(p_person, v_from, p_to_store, v_eff, false);
  if v_moved > 0 then
    insert into notification_log (tenant_id, person_id, type, ref, title, body)
      values (v_tenant, p_person, 'shift_moved', v_id::text, 'シフトの提出先が変わりました',
              (select name from stores where id = p_to_store) || ' に提出します（' || v_eff::text || 'から）')
    on conflict (person_id, type, ref) do nothing;
  end if;

  if v_eff <= current_date then perform _apply_part_transfer(v_id); end if;
  return v_id;
end $$;
revoke execute on function part_transfer_reserve(uuid,uuid,date,text) from public, anon;
grant execute on function part_transfer_reserve(uuid,uuid,date,text) to authenticated;

-- 今すぐ変える（今日から）
create or replace function part_transfer_now(p_person uuid, p_to_store uuid, p_reason text default null)
returns uuid language sql security definer set search_path = public, pg_temp as $$
  select part_transfer_reserve(p_person, p_to_store, current_date, p_reason);
$$;
revoke execute on function part_transfer_now(uuid,uuid,text) from public, anon;
grant execute on function part_transfer_now(uuid,uuid,text) to authenticated;

-- 取り消す（まだ反映していない予約だけ）。移した希望はもとに戻す。
create or replace function part_transfer_cancel(p_reservation uuid)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare r assignment_reservations%rowtype;
begin
  select * into r from assignment_reservations where id = p_reservation;
  if not found then raise exception '予約が見つかりません'; end if;
  if r.status <> 'pending' then raise exception 'この予約はもう取り消せません'; end if;
  if not (is_mas() or (r.from_store_id is not null and can_manage_store_staff(r.from_store_id)) or can_manage_store_staff(r.to_store_id)) then
    raise exception '権限がありません（店長以上）'; end if;

  perform _move_requests(r.person_id, r.from_store_id, r.to_store_id, r.effective_on, true);
  update assignment_reservations set status = 'canceled', canceled_at = now(), canceled_by = current_person_id() where id = r.id;
  insert into people_admin_log (tenant_id, person_id, field, old_value, new_value, reason, changed_by)
    values (r.tenant_id, r.person_id, '所属変更の予約', r.effective_on::text || 'から移る予約', '取り消し', null, current_person_id());
end $$;
revoke execute on function part_transfer_cancel(uuid) from public, anon;
grant execute on function part_transfer_cancel(uuid) to authenticated;

-- 予約の自動反映（cron・毎朝。画面オープンでも呼べる＝冪等）。effective_on<=今日 の pending を反映。
create or replace function apply_part_transfers()
returns int language plpgsql security definer set search_path = public, pg_temp as $$
declare rec record; n int := 0;
begin
  for rec in select id from assignment_reservations where status = 'pending' and effective_on <= current_date loop
    perform _apply_part_transfer(rec.id); n := n + 1;
  end loop;
  return n;
end $$;
revoke execute on function apply_part_transfers() from public, anon;
grant execute on function apply_part_transfers() to authenticated, service_role;

-- =============================================================
-- 5) シフト提出を予約先対応に（本人は「その日の提出先」にだけ出せる）
-- =============================================================
-- 本人のその日の提出が p_store で正しいか（所属 or 予約先）＋予約で別の店に移る日は今の店に出せない
create or replace function _shift_submit_guard(p_store uuid, p_date date)
returns void language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if exists (select 1 from assignment_reservations r
      where r.person_id = current_person_id() and r.status = 'pending'
        and r.effective_on <= p_date and shift_store_uses(r.to_store_id) and r.to_store_id <> p_store) then
    raise exception 'この日からは移る先の店に提出します';
  end if;
  if not (shift_is_member(p_store)
      or exists (select 1 from assignment_reservations r
          where r.person_id = current_person_id() and r.status = 'pending'
            and r.effective_on <= p_date and r.to_store_id = p_store)) then
    raise exception 'この店に所属していません';
  end if;
end $$;
revoke execute on function _shift_submit_guard(uuid,date) from public, anon, authenticated;

-- 希望の登録を予約先対応に作り直す（本人の所属チェックを予約先対応に。会社の時間ルール・draft戻しは従来どおり）
create or replace function shift_request_upsert(p_store uuid, p_date date, p_person uuid, p_start int, p_end int, p_memo text, p_help_ok boolean, p_help_stores uuid[])
returns uuid language plpgsql security definer set search_path=public,pg_temp as $$
declare v_pid uuid; v_dl date; v_id uuid; v_self boolean; c shift_company_setting%rowtype; v_part boolean; v_maxstart int;
begin
  v_self := (p_person = current_person_id());
  if v_self then
    perform _shift_submit_guard(p_store, p_date);
    v_pid := _shift_period_id(p_store, p_date);
    select submit_deadline into v_dl from shift_periods where id=v_pid;
    if v_dl is not null and (now() at time zone 'Asia/Tokyo')::date > v_dl then raise exception '締切を過ぎています。店長にご相談ください'; end if;
    -- 会社のルール（含んでいればOK）。アルバイト本人のときだけ。
    select * into c from shift_company_setting where tenant_id=current_tenant_id();
    v_part := exists(select 1 from role_grants g where g.person_id=p_person and g.end_on is null and g.role='PART');
    if found and c.part_rule_on and v_part then
      v_maxstart := (select max(x) from unnest(c.part_starts) x);
      if not (p_start <= v_maxstart and p_end >= c.part_end) then
        raise exception 'このお店は % から % まで を含む時間で出してください',
          (select string_agg(to_char((x || ' minutes')::interval,'HH24:MI'), ' か ' order by x) from unnest(c.part_starts) x),
          to_char((c.part_end || ' minutes')::interval,'HH24:MI');
      end if;
    end if;
  else
    if not can_manage_store_staff(p_store) then raise exception '他の人の希望を直せるのは店長以上・SV・本部だけです'; end if;
    v_pid := shift_period_ensure(p_store, p_date);
  end if;
  if coalesce(p_end,0) <= coalesce(p_start,0) then raise exception '時間を入れてください'; end if;
  insert into shift_requests (tenant_id, period_id, store_id, person_id, business_date, start_min, end_min, memo, help_ok, help_stores)
    values (current_tenant_id(), v_pid, p_store, p_person, p_date, p_start, p_end, nullif(btrim(coalesce(p_memo,'')),''), coalesce(p_help_ok,false), coalesce(p_help_stores,'{}'))
  on conflict (person_id, business_date) do update set store_id=excluded.store_id, period_id=excluded.period_id, start_min=excluded.start_min, end_min=excluded.end_min,
    memo=excluded.memo, help_ok=excluded.help_ok, help_stores=excluded.help_stores, submitted_at=now()
  returning id into v_id;
  -- 自分の希望を入れ直したら「途中(draft)」に戻す（予約先の期間でも動くよう、ガードなしで直接）
  if v_self then
    insert into shift_submissions (period_id, person_id, store_id, tenant_id, status)
      values (v_pid, p_person, p_store, current_tenant_id(), 'draft')
    on conflict (period_id, person_id) do update set status='draft', submitted_at=null, updated_at=now();
  end if;
  return v_id;
end $$;
revoke execute on function shift_request_upsert(uuid,date,uuid,int,int,text,boolean,uuid[]) from public, anon;
grant execute on function shift_request_upsert(uuid,date,uuid,int,int,text,boolean,uuid[]) to authenticated;

-- 提出（本人）を予約先対応に
create or replace function shift_submit(p_store uuid, p_date date)
returns void language plpgsql security definer set search_path=public,pg_temp as $$
declare v_pid uuid; v_dl date;
begin
  perform _shift_submit_guard(p_store, p_date);
  v_pid := _shift_period_id(p_store, p_date);
  select submit_deadline into v_dl from shift_periods where id=v_pid;
  if v_dl is not null and (now() at time zone 'Asia/Tokyo')::date > v_dl then raise exception '締切を過ぎています'; end if;
  insert into shift_submissions (period_id, person_id, store_id, tenant_id, status, submitted_at)
    values (v_pid, current_person_id(), p_store, current_tenant_id(), 'submitted', now())
  on conflict (period_id, person_id) do update set status='submitted', submitted_at=now(), updated_at=now();
end $$;
revoke execute on function shift_submit(uuid,date) from public, anon; grant execute on function shift_submit(uuid,date) to authenticated;

-- 入れる日なし（本人）を予約先対応に
create or replace function shift_submit_none(p_store uuid, p_date date)
returns void language plpgsql security definer set search_path=public,pg_temp as $$
declare v_pid uuid; v_dl date;
begin
  perform _shift_submit_guard(p_store, p_date);
  v_pid := _shift_period_id(p_store, p_date);
  select submit_deadline into v_dl from shift_periods where id=v_pid;
  if v_dl is not null and (now() at time zone 'Asia/Tokyo')::date > v_dl then raise exception '締切を過ぎています'; end if;
  delete from shift_requests where person_id=current_person_id() and period_id=v_pid;
  delete from shift_day_off where person_id=current_person_id() and period_id=v_pid;
  insert into shift_submissions (period_id, person_id, store_id, tenant_id, status, submitted_at)
    values (v_pid, current_person_id(), p_store, current_tenant_id(), 'none', now())
  on conflict (period_id, person_id) do update set status='none', submitted_at=now(), updated_at=now();
end $$;
revoke execute on function shift_submit_none(uuid,date) from public, anon; grant execute on function shift_submit_none(uuid,date) to authenticated;

-- 休み希望（社員）も予約先対応に
create or replace function shift_day_off_set(p_store uuid, p_date date)
returns void language plpgsql security definer set search_path=public,pg_temp as $$
declare v_pid uuid; v_cur date; v_dl date;
begin
  perform _shift_submit_guard(p_store, p_date);
  v_pid := _shift_period_id(p_store, p_date);
  select submit_deadline into v_dl from shift_periods where id=v_pid;
  if v_dl is not null and (now() at time zone 'Asia/Tokyo')::date > v_dl then raise exception '締切を過ぎています'; end if;
  select business_date into v_cur from shift_day_off where period_id=v_pid and person_id=current_person_id();
  if v_cur = p_date then delete from shift_day_off where period_id=v_pid and person_id=current_person_id(); return; end if;
  insert into shift_day_off (tenant_id, period_id, store_id, person_id, business_date)
    values (current_tenant_id(), v_pid, p_store, current_person_id(), p_date)
  on conflict (period_id, person_id) do update set business_date=excluded.business_date, store_id=excluded.store_id;
end $$;
revoke execute on function shift_day_off_set(uuid,date) from public, anon; grant execute on function shift_day_off_set(uuid,date) to authenticated;


-- ===== 20261221240000_shift_coverage_and_transfer_fix.sql =====
-- DO'reS シフト：人数の数え方（同時にいる最少）＋所属変更（異動）予約の抜け直し。代表 2026-12-20。区分DOS。
--  A) 「少しでも重なる人」を全部数える → 15分ごとに区切って「同時にいる人数の最少」で数える。店の時間帯設定を使う。
--  B) 予約の抜け：提出済みの引き継ぎ・前の日の提出先・店長側のガード・組みずみシフトの扱い。

-- =============================================================
-- A. 人数の数え方（組んだ数・希望の数を、ランチ/ディナーの時間帯で「同時最少/最多」）
-- =============================================================
-- 内部：ある店・日・区分(built=組んだ／wish=希望)・時間帯[ws,we) の 15分ごとの同時人数の 最少/最多
create or replace function _cov_minmax(p_store uuid, p_date date, p_src text, p_ws int, p_we int, out mn int, out mx int)
returns record language sql stable security definer set search_path=public,pg_temp as $$
  with seg as (
    -- 組んだ：その店の店舗勤務シフト ＋ 来ているヘルプ（to_store=この店）。よそへ出るヘルプ(from_store)は含まない。
    select (e->>'start')::int s, (e->>'end')::int en
      from shifts sh, jsonb_array_elements(sh.segments) e
      where p_src='built' and sh.store_id=p_store and sh.work='store' and sh.business_date=p_date
    union all
    select (e->>'start')::int, (e->>'end')::int
      from labor_help lh, jsonb_array_elements(lh.segments) e
      where p_src='built' and lh.to_store=p_store and lh.business_date=p_date
    union all
    -- 希望
    select sr.start_min, sr.end_min from shift_requests sr
      where p_src='wish' and sr.store_id=p_store and sr.business_date=p_date
  ),
  grid as (select g from generate_series(p_ws, greatest(p_ws, p_we-15), 15) g where p_we > p_ws),
  cov as (select (select count(*) from seg where seg.s <= grid.g and seg.en > grid.g)::int c from grid)
  select coalesce(min(c),0)::int, coalesce(max(c),0)::int from cov;
$$;
revoke execute on function _cov_minmax(uuid,date,text,int,int) from public, anon;
grant execute on function _cov_minmax(uuid,date,text,int,int) to authenticated;

-- 日ごとの人数（組んだ・希望それぞれ 最少/最多）＋必要人数。店の時間帯設定（ランチ/ディナー）で数える。
create or replace function shift_day_coverage(p_store uuid, p_start date, p_end date)
returns table(business_date date,
  built_lunch_min int, built_lunch_max int, built_dinner_min int, built_dinner_max int,
  wish_lunch_min int, wish_lunch_max int, wish_dinner_min int, wish_dinner_max int,
  need_lunch int, need_dinner int)
language plpgsql stable security definer set search_path=public,pg_temp as $$
declare s shift_store_setting%rowtype;
begin
  if not (shift_is_member(p_store) or can_see_sales(p_store)) then raise exception '権限がありません'; end if;
  select * into s from shift_store_setting where store_id=p_store;
  if not found then s.lunch_start:=660; s.lunch_end:=840; s.dinner_start:=1080; s.dinner_end:=1380; end if;
  return query
  select d.bd::date,
    bl.mn, bl.mx, bdn.mn, bdn.mx, wl.mn, wl.mx, wdn.mn, wdn.mx,
    shift_need_for(p_store, d.bd::date, 'lunch'), shift_need_for(p_store, d.bd::date, 'dinner')
  from generate_series(p_start, p_end, interval '1 day') d(bd)
    cross join lateral _cov_minmax(p_store, d.bd::date, 'built', s.lunch_start,  s.lunch_end)  bl
    cross join lateral _cov_minmax(p_store, d.bd::date, 'built', s.dinner_start, s.dinner_end) bdn
    cross join lateral _cov_minmax(p_store, d.bd::date, 'wish',  s.lunch_start,  s.lunch_end)  wl
    cross join lateral _cov_minmax(p_store, d.bd::date, 'wish',  s.dinner_start, s.dinner_end) wdn
  order by d.bd;
end $$;
revoke execute on function shift_day_coverage(uuid,date,date) from public, anon;
grant execute on function shift_day_coverage(uuid,date,date) to authenticated;

-- =============================================================
-- B-3. その日の主所属（反映ずみの異動でも、移る日より前は前の店）
-- =============================================================
create or replace function primary_store_on(p_person uuid, p_date date)
returns uuid language sql stable security definer set search_path=public,pg_temp as $$
  select store_id from assignments
   where person_id=p_person and assignment_type='primary' and store_id is not null
     and start_on <= p_date and (end_on is null or end_on > p_date)
   order by start_on desc limit 1;
$$;
grant execute on function primary_store_on(uuid,date) to authenticated;

-- shift_submit_store を primary_store_on 基準に（予約先がシフト使用なら予約先・それ以外はその日の主所属）
create or replace function shift_submit_store(p_person uuid, p_date date)
returns uuid language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(
    (select r.to_store_id from assignment_reservations r
      where r.person_id = p_person and r.status = 'pending'
        and r.effective_on <= p_date and shift_store_uses(r.to_store_id)
      order by r.effective_on desc limit 1),
    primary_store_on(p_person, p_date),
    current_primary_store(p_person));
$$;
grant execute on function shift_submit_store(uuid, date) to authenticated;

-- =============================================================
-- B-2. 希望を移すとき、提出の状態も新しい店の期間に引き継ぐ（取り消しは逆＋前店の記録を消す）
-- =============================================================
create or replace function _move_requests(p_person uuid, p_from uuid, p_to uuid, p_eff date, p_back boolean default false)
returns int language plpgsql security definer set search_path = public, pg_temp as $$
declare rec record; n int := 0; v_src uuid; v_dst uuid; v_pid_src uuid; v_pid_dst uuid; v_status text; v_dates date[];
begin
  v_src := case when p_back then p_to else p_from end;
  v_dst := case when p_back then p_from else p_to end;
  if v_dst is null or not shift_store_uses(v_dst) then return 0; end if;
  -- 移す対象の日
  select coalesce(array_agg(business_date), '{}') into v_dates from shift_requests where person_id=p_person and store_id=v_src and business_date >= p_eff;
  for rec in select id, business_date from shift_requests where person_id=p_person and store_id=v_src and business_date >= p_eff loop
    v_pid_dst := _shift_period_id(v_dst, rec.business_date);
    update shift_requests set store_id=v_dst, period_id=v_pid_dst, submitted_at=now() where id=rec.id;
    n := n + 1;
  end loop;
  -- 提出の状態（submitted/draft/none）を、関わった期間ごとに引き継ぐ
  for rec in select distinct business_date bd from unnest(v_dates) business_date loop
    v_pid_src := _shift_period_id(v_src, rec.bd);
    v_pid_dst := _shift_period_id(v_dst, rec.bd);
    select status into v_status from shift_submissions where period_id=v_pid_src and person_id=p_person;
    if v_status is not null then
      insert into shift_submissions (period_id, person_id, store_id, tenant_id, status, submitted_at)
        values (v_pid_dst, p_person, v_dst, current_tenant_id(), v_status, now())
      on conflict (period_id, person_id) do update set status=excluded.status, submitted_at=now(), updated_at=now();
      if p_back then delete from shift_submissions where period_id=v_pid_src and person_id=p_person; end if;
    end if;
  end loop;
  return n;
end $$;
revoke execute on function _move_requests(uuid,uuid,uuid,date,boolean) from public, anon, authenticated;

-- =============================================================
-- B-5. 予約のとき、前の店で移る日以降に組んだ店舗勤務シフトの扱い（消す／ヘルプで残す）
-- =============================================================
-- 件数を見る（モーダルの確認用）
create or replace function transfer_floor_shift_days(p_person uuid, p_from uuid, p_eff date)
returns int language sql stable security definer set search_path=public,pg_temp as $$
  select count(distinct business_date)::int from shifts
   where person_id=p_person and store_id=p_from and work='store' and business_date >= p_eff;
$$;
grant execute on function transfer_floor_shift_days(uuid,uuid,date) to authenticated;

-- 内部：予約時に、前店の移る日以降の店舗勤務シフトを 消す or ヘルプ(from=予約先,to=前店)として残す
create or replace function _handle_existing_shifts(p_person uuid, p_from uuid, p_to uuid, p_eff date, p_keep boolean)
returns void language plpgsql security definer set search_path=public,pg_temp as $$
declare rec record; v_ten uuid := current_tenant_id();
begin
  if not shift_store_uses(p_to) then return; end if;
  if p_keep then
    insert into labor_help (tenant_id, business_date, from_store, to_store, person_id, name, kind, segments)
      select v_ten, sh.business_date, p_to, p_from, p_person, sh.name, sh.kind, sh.segments
        from shifts sh where sh.person_id=p_person and sh.store_id=p_from and sh.work='store' and sh.business_date >= p_eff;
  end if;
  for rec in select distinct business_date from shifts where person_id=p_person and store_id=p_from and work='store' and business_date >= p_eff loop
    delete from shifts where person_id=p_person and store_id=p_from and work='store' and business_date=rec.business_date;
    perform shift_sync_labor(p_from, rec.business_date);
  end loop;
end $$;
revoke execute on function _handle_existing_shifts(uuid,uuid,uuid,date,boolean) from public, anon, authenticated;

-- 旧シグネチャ（230000）を落としてから作り直す（p_keep を足すので）
drop function if exists part_transfer_reserve(uuid,uuid,date,text);
drop function if exists part_transfer_now(uuid,uuid,text);

-- 予約する（p_keep：前店の組みずみシフトを true=ヘルプで残す / false=消す）
create or replace function part_transfer_reserve(p_person uuid, p_to_store uuid, p_effective_on date, p_reason text default null, p_keep boolean default false)
returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare v_id uuid; v_tenant uuid := current_acting_tenant_id(); v_from uuid; v_eff date := p_effective_on; v_moved int;
begin
  if not is_part_person(p_person) then raise exception 'アルバイトだけが対象です'; end if;
  if (select employment_status from people where id = p_person) <> 'active' then raise exception '在籍中の人だけです'; end if;
  v_from := current_primary_store(p_person);
  if v_from is null then raise exception '今の所属の店が分かりません'; end if;
  if not (can_manage_store_staff(v_from) or can_manage_store_staff(p_to_store)) then raise exception '権限がありません（店長以上）'; end if;
  if p_to_store = v_from then raise exception 'いまと同じ店です'; end if;
  if (select company_id from stores where id = p_to_store) is distinct from (select company_id from stores where id = v_from) then
    raise exception '同じ会社の店だけに移せます'; end if;
  if v_eff is null then raise exception 'いつからかを選んでください'; end if;
  if exists (select 1 from assignment_reservations where person_id = p_person and status = 'pending') then
    raise exception 'すでに所属変更の予約があります。先に取り消してください'; end if;

  insert into assignment_reservations (tenant_id, person_id, from_store_id, to_store_id, effective_on, reason, created_by)
    values (v_tenant, p_person, v_from, p_to_store, v_eff, nullif(btrim(coalesce(p_reason,'')),''), current_person_id())
    returning id into v_id;

  insert into people_admin_log (tenant_id, person_id, field, old_value, new_value, reason, changed_by)
    values (v_tenant, p_person, '所属変更の予約',
            (select name from stores where id = v_from),
            (select name from stores where id = p_to_store) || '（' || v_eff::text || 'から）',
            nullif(btrim(coalesce(p_reason,'')),''), current_person_id());

  -- 前の店で移る日以降に組んだシフトの扱い（消す／ヘルプで残す）
  perform _handle_existing_shifts(p_person, v_from, p_to_store, v_eff, p_keep);

  -- 出した希望を予約先に移す（予約先がシフト使用のとき）＋本人に通知を記録
  v_moved := _move_requests(p_person, v_from, p_to_store, v_eff, false);
  if v_moved > 0 then
    insert into notification_log (tenant_id, person_id, type, ref, title, body)
      values (v_tenant, p_person, 'shift_moved', v_id::text, 'シフトの提出先が変わりました',
              (select name from stores where id = p_to_store) || ' に提出します（' || v_eff::text || 'から）')
    on conflict (person_id, type, ref) do nothing;
  end if;

  if v_eff <= current_date then perform _apply_part_transfer(v_id); end if;
  return v_id;
end $$;
revoke execute on function part_transfer_reserve(uuid,uuid,date,text,boolean) from public, anon;
grant execute on function part_transfer_reserve(uuid,uuid,date,text,boolean) to authenticated;

create or replace function part_transfer_now(p_person uuid, p_to_store uuid, p_reason text default null, p_keep boolean default false)
returns uuid language sql security definer set search_path = public, pg_temp as $$
  select part_transfer_reserve(p_person, p_to_store, current_date, p_reason, p_keep);
$$;
revoke execute on function part_transfer_now(uuid,uuid,text,boolean) from public, anon;
grant execute on function part_transfer_now(uuid,uuid,text,boolean) to authenticated;

-- =============================================================
-- B-4. 店長側のガード：その日の提出先が別の店なら、この店の店舗勤務は入れられない（ヘルプはOK）
-- =============================================================
-- 希望の登録（本人＝予約先ガード・会社ルール・draft戻し。本人以外＝店長のガードを追加）
create or replace function shift_request_upsert(p_store uuid, p_date date, p_person uuid, p_start int, p_end int, p_memo text, p_help_ok boolean, p_help_stores uuid[])
returns uuid language plpgsql security definer set search_path=public,pg_temp as $$
declare v_pid uuid; v_dl date; v_id uuid; v_self boolean; c shift_company_setting%rowtype; v_part boolean; v_maxstart int; v_correct uuid;
begin
  v_self := (p_person = current_person_id());
  if v_self then
    perform _shift_submit_guard(p_store, p_date);
    v_pid := _shift_period_id(p_store, p_date);
    select submit_deadline into v_dl from shift_periods where id=v_pid;
    if v_dl is not null and (now() at time zone 'Asia/Tokyo')::date > v_dl then raise exception '締切を過ぎています。店長にご相談ください'; end if;
    select * into c from shift_company_setting where tenant_id=current_tenant_id();
    v_part := exists(select 1 from role_grants g where g.person_id=p_person and g.end_on is null and g.role='PART');
    if found and c.part_rule_on and v_part then
      v_maxstart := (select max(x) from unnest(c.part_starts) x);
      if not (p_start <= v_maxstart and p_end >= c.part_end) then
        raise exception 'このお店は % から % まで を含む時間で出してください',
          (select string_agg(to_char((x || ' minutes')::interval,'HH24:MI'), ' か ' order by x) from unnest(c.part_starts) x),
          to_char((c.part_end || ' minutes')::interval,'HH24:MI');
      end if;
    end if;
  else
    if not can_manage_store_staff(p_store) then raise exception '他の人の希望を直せるのは店長以上・SV・本部だけです'; end if;
    v_correct := shift_submit_store(p_person, p_date);
    if v_correct is not null and v_correct <> p_store then
      raise exception 'この日は % に移る予定です', (select name from stores where id=v_correct); end if;
    v_pid := shift_period_ensure(p_store, p_date);
  end if;
  if coalesce(p_end,0) <= coalesce(p_start,0) then raise exception '時間を入れてください'; end if;
  insert into shift_requests (tenant_id, period_id, store_id, person_id, business_date, start_min, end_min, memo, help_ok, help_stores)
    values (current_tenant_id(), v_pid, p_store, p_person, p_date, p_start, p_end, nullif(btrim(coalesce(p_memo,'')),''), coalesce(p_help_ok,false), coalesce(p_help_stores,'{}'))
  on conflict (person_id, business_date) do update set store_id=excluded.store_id, period_id=excluded.period_id, start_min=excluded.start_min, end_min=excluded.end_min,
    memo=excluded.memo, help_ok=excluded.help_ok, help_stores=excluded.help_stores, submitted_at=now()
  returning id into v_id;
  if v_self then
    insert into shift_submissions (period_id, person_id, store_id, tenant_id, status)
      values (v_pid, p_person, p_store, current_tenant_id(), 'draft')
    on conflict (period_id, person_id) do update set status='draft', submitted_at=null, updated_at=now();
  end if;
  return v_id;
end $$;
revoke execute on function shift_request_upsert(uuid,date,uuid,int,int,text,boolean,uuid[]) from public, anon;
grant execute on function shift_request_upsert(uuid,date,uuid,int,int,text,boolean,uuid[]) to authenticated;

-- シフトを組む：その日の提出先が別の店なら、この店の店舗勤務は入れられない（ヘルプ＝よその店指定はOK）。メモ対応は維持。
create or replace function shift_save_person_day(p_store uuid, p_date date, p_person uuid, p_blocks jsonb)
returns void language plpgsql security definer set search_path=public,pg_temp as $$
declare r record; v_name text; v_kind text; v_ten uuid := current_tenant_id(); v_prev int; v_pid uuid := shift_period_ensure(p_store, p_date); v_correct uuid;
begin
  if not can_manage_store_staff(p_store) then raise exception 'シフトを組めるのは店長以上・SV・本部だけです'; end if;
  -- 所属変更：この日の提出先が別の店なら、この店の店舗勤務は入れられない（ヘルプなら先の店を選ぶ）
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
end $$;
revoke execute on function shift_save_person_day(uuid,date,uuid,jsonb) from public, anon;
grant execute on function shift_save_person_day(uuid,date,uuid,jsonb) to authenticated;


-- ===== 20261221250000_shift_save_bulk.sql =====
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


-- ===== 20261221260000_budget_daily_edit.sql =====
-- 予算・目標を日ごとに直せるように（カレンダー）。代表 2026-12-20。冪等。
--  割り振りの決まり（rebuild_budget_daily / rebuild_target_daily を作り直す）：
--   1. 休みの日（is_closed）＝0円
--   2. 手で直した日（is_edited）＝その金額のまま
--   3. 残り＝月の金額−手で直した日の合計。休みでも手直しでもない日に、曜日の重みで割る
--   4. 端数は積み上げて丸める（最後の日でそろう）＝日の合計＝月の金額ぴったり
--   5. 残りがマイナス＝保存させない（エラー）
--  予算で休みにした日は目標でも休み（closed_by_budget の印。店長は外せない・外せるのは本部＝予算側）。
--  月の予算を保存し直しても手直し・休みはそのまま（save_budget_admin の「全部作り直す」のときだけ消す＝従来どおり）。

alter table store_target_daily add column if not exists closed_by_budget boolean not null default false;
comment on column store_target_daily.closed_by_budget is '予算で休みにした日なので目標も休み（本部が予算側で外すまで外せない）';

-- -------------------------------------------------------------
-- 割り振りの計算だけ（書き込まない）。p_skip の日は除き、p_rem を重みで割る。
-- 積み上げ丸め：各日＝round(残り×累積重み/総重み)−前日までの分。合計は必ず p_rem。
-- 重みが全部0なら均等に割る。
-- -------------------------------------------------------------
create or replace function daily_alloc(p_store uuid, p_start date, p_end date, p_rem numeric, p_skip date[])
returns table (business_date date, amount numeric)
language sql stable security definer set search_path = public, pg_temp as $$
  with d as (
    select g::date as dt, budget_day_weight(p_store, g::date) as w
    from generate_series(p_start, p_end, interval '1 day') g
    where not (g::date = any(coalesce(p_skip, '{}'::date[])))
  ), t as (
    select coalesce(sum(w), 0) as tw, count(*) as n from d
  ), c as (
    select d.dt,
      case when t.tw > 0 then sum(d.w) over (order by d.dt) / t.tw
           else (row_number() over (order by d.dt))::numeric / nullif(t.n, 0) end as cum
    from d, t
  ), r as (
    select dt, round(p_rem * cum) as upto from c
  )
  select dt, upto - coalesce(lag(upto) over (order by dt), 0) from r;
$$;
revoke execute on function daily_alloc(uuid, date, date, numeric, date[]) from public, anon;
grant execute on function daily_alloc(uuid, date, date, numeric, date[]) to authenticated;

-- -------------------------------------------------------------
-- 予算の日割り
-- -------------------------------------------------------------
create or replace function rebuild_budget_daily(p_store uuid, p_month date)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_tenant uuid := current_tenant_id();
  v_start date := date_trunc('month', p_month)::date;
  v_end   date := (date_trunc('month', p_month) + interval '1 month' - interval '1 day')::date;
  v_amt numeric; v_edited numeric; v_skip date[]; v_auto int;
begin
  select sales_budget into v_amt from store_budget where tenant_id=v_tenant and store_id=p_store and month=v_start;
  v_amt := coalesce(v_amt, 0);

  update store_budget_daily set amount = 0
    where tenant_id=v_tenant and store_id=p_store and business_date between v_start and v_end and is_closed and amount <> 0;
  select coalesce(sum(amount) filter (where is_edited and not is_closed), 0),
         coalesce(array_agg(business_date) filter (where is_edited or is_closed), '{}')
    into v_edited, v_skip
    from store_budget_daily where tenant_id=v_tenant and store_id=p_store and business_date between v_start and v_end;

  if v_amt - v_edited < 0 then raise exception '直した日の合計が月の予算をこえています'; end if;
  v_auto := (v_end - v_start + 1) - cardinality(v_skip);
  if v_auto = 0 and v_amt - v_edited <> 0 then
    raise exception '自動で割る日がありません（直した日の合計を月の予算に合わせてください）';
  end if;

  insert into store_budget_daily (tenant_id, store_id, business_date, amount, is_edited, is_closed)
    select v_tenant, p_store, a.business_date, a.amount, false, false
    from daily_alloc(p_store, v_start, v_end, v_amt - v_edited, v_skip) a
  on conflict (tenant_id, store_id, business_date) do update set amount=excluded.amount, is_edited=false, is_closed=false, updated_at=now();

  -- 予算の休みを目標にもそろえる（目標の月があるときだけ）
  perform rebuild_target_daily(p_store, v_start);
end $$;
revoke execute on function rebuild_budget_daily(uuid, date) from public, anon;
grant execute on function rebuild_budget_daily(uuid, date) to authenticated;

-- -------------------------------------------------------------
-- 目標の日割り（予算で休みの日は目標でも休み）
-- -------------------------------------------------------------
create or replace function rebuild_target_daily(p_store uuid, p_month date)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_tenant uuid := current_tenant_id();
  v_start date := date_trunc('month', p_month)::date;
  v_end   date := (date_trunc('month', p_month) + interval '1 month' - interval '1 day')::date;
  v_amt numeric; v_edited numeric; v_skip date[]; v_auto int;
begin
  -- 目標の月が無ければ何も作らない（「目標なし」のまま）
  if not exists (select 1 from store_target where tenant_id=v_tenant and store_id=p_store and month=v_start) then return; end if;
  select target_sales into v_amt from store_target where tenant_id=v_tenant and store_id=p_store and month=v_start;
  v_amt := coalesce(v_amt, 0);

  -- 予算で休み → 目標も休み
  insert into store_target_daily (tenant_id, store_id, business_date, amount, is_edited, is_closed, closed_by_budget)
    select v_tenant, p_store, b.business_date, 0, false, true, true
    from store_budget_daily b
    where b.tenant_id=v_tenant and b.store_id=p_store and b.business_date between v_start and v_end and b.is_closed
  on conflict (tenant_id, store_id, business_date) do update set amount=0, is_edited=false, is_closed=true, closed_by_budget=true, updated_at=now();
  -- 予算の休みが外れた → 目標も自動にもどす
  update store_target_daily t set is_closed=false, closed_by_budget=false, updated_at=now()
    where t.tenant_id=v_tenant and t.store_id=p_store and t.business_date between v_start and v_end and t.closed_by_budget
      and not exists (select 1 from store_budget_daily b
        where b.tenant_id=v_tenant and b.store_id=p_store and b.business_date=t.business_date and b.is_closed);

  update store_target_daily set amount = 0
    where tenant_id=v_tenant and store_id=p_store and business_date between v_start and v_end and is_closed and amount <> 0;
  select coalesce(sum(amount) filter (where is_edited and not is_closed), 0),
         coalesce(array_agg(business_date) filter (where is_edited or is_closed), '{}')
    into v_edited, v_skip
    from store_target_daily where tenant_id=v_tenant and store_id=p_store and business_date between v_start and v_end;

  if v_amt - v_edited < 0 then raise exception '直した日の合計が月の目標をこえています'; end if;
  v_auto := (v_end - v_start + 1) - cardinality(v_skip);
  if v_auto = 0 and v_amt - v_edited <> 0 then
    raise exception '自動で割る日がありません（直した日の合計を月の目標に合わせてください）';
  end if;

  insert into store_target_daily (tenant_id, store_id, business_date, amount, is_edited, is_closed, closed_by_budget)
    select v_tenant, p_store, a.business_date, a.amount, false, false, false
    from daily_alloc(p_store, v_start, v_end, v_amt - v_edited, v_skip) a
  on conflict (tenant_id, store_id, business_date) do update set amount=excluded.amount, is_edited=false, is_closed=false, closed_by_budget=false, updated_at=now();
end $$;
revoke execute on function rebuild_target_daily(uuid, date) from public, anon;
grant execute on function rebuild_target_daily(uuid, date) to authenticated;

-- -------------------------------------------------------------
-- 予算の日を直す（本部）。p_closed=true で休み（0円）。同じ月を割り振り直す。
-- -------------------------------------------------------------
create or replace function set_budget_day(p_store uuid, p_date date, p_amount numeric, p_closed boolean default false)
returns boolean language plpgsql security definer set search_path = public, pg_temp as $$
declare v_closed boolean := coalesce(p_closed, false);
begin
  if not can_edit_budget(p_store) then raise exception '権限がありません'; end if;
  if not exists (select 1 from stores where id=p_store and tenant_id=current_tenant_id()) then raise exception 'その店は見つかりません'; end if;
  if p_date is null then raise exception '日付がありません'; end if;
  if not v_closed then
    if p_amount is null or p_amount < 0 then raise exception '金額は0円以上で入れてください'; end if;
    if not exists (select 1 from store_budget where tenant_id=current_tenant_id() and store_id=p_store
                     and month=date_trunc('month', p_date)::date and sales_budget is not null) then
      raise exception '先に月の予算を保存してください';
    end if;
  end if;
  insert into store_budget_daily (tenant_id, store_id, business_date, amount, is_edited, is_closed, updated_by)
    values (current_tenant_id(), p_store, p_date, case when v_closed then 0 else round(p_amount) end, not v_closed, v_closed, current_person_id())
  on conflict (tenant_id, store_id, business_date) do update set
    amount=excluded.amount, is_edited=excluded.is_edited, is_closed=excluded.is_closed, updated_by=excluded.updated_by, updated_at=now();
  perform rebuild_budget_daily(p_store, p_date);
  return true;
end $$;
revoke execute on function set_budget_day(uuid,date,numeric,boolean) from public, anon;
grant execute on function set_budget_day(uuid,date,numeric,boolean) to authenticated;

create or replace function reset_budget_day(p_store uuid, p_date date)
returns boolean language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not can_edit_budget(p_store) then raise exception '権限がありません'; end if;
  update store_budget_daily set is_edited=false, is_closed=false, updated_by=current_person_id()
    where tenant_id=current_tenant_id() and store_id=p_store and business_date=p_date;
  perform rebuild_budget_daily(p_store, p_date);
  return true;
end $$;
revoke execute on function reset_budget_day(uuid,date) from public, anon;
grant execute on function reset_budget_day(uuid,date) to authenticated;

-- 月の手直し・休みを全部やめて自動にもどす（予算）
create or replace function reset_budget_month(p_store uuid, p_month date)
returns boolean language plpgsql security definer set search_path = public, pg_temp as $$
declare v_start date := date_trunc('month', p_month)::date;
begin
  if not can_edit_budget(p_store) then raise exception '権限がありません'; end if;
  update store_budget_daily set is_edited=false, is_closed=false, updated_by=current_person_id()
    where tenant_id=current_tenant_id() and store_id=p_store
      and business_date >= v_start and business_date < (v_start + interval '1 month');
  perform rebuild_budget_daily(p_store, v_start);
  return true;
end $$;
revoke execute on function reset_budget_month(uuid,date) from public, anon;
grant execute on function reset_budget_month(uuid,date) to authenticated;

-- -------------------------------------------------------------
-- 目標の日を直す（店長・本部）。予算で休みの日は直せない。
-- -------------------------------------------------------------
create or replace function set_target_day(p_store uuid, p_date date, p_amount numeric, p_closed boolean default false)
returns boolean language plpgsql security definer set search_path = public, pg_temp as $$
declare v_closed boolean := coalesce(p_closed, false);
begin
  if not can_edit_target(p_store) then raise exception '権限がありません'; end if;
  if not exists (select 1 from stores where id=p_store and tenant_id=current_tenant_id()) then raise exception 'その店は見つかりません'; end if;
  if p_date is null then raise exception '日付がありません'; end if;
  if exists (select 1 from store_budget_daily where tenant_id=current_tenant_id() and store_id=p_store and business_date=p_date and is_closed) then
    raise exception '本部が予算で休みにした日です（目標でも休み）';
  end if;
  if not exists (select 1 from store_target where tenant_id=current_tenant_id() and store_id=p_store
                   and month=date_trunc('month', p_date)::date and target_sales is not null) then
    raise exception '先に月の目標を保存してください';
  end if;
  if not v_closed and (p_amount is null or p_amount < 0) then raise exception '金額は0円以上で入れてください'; end if;
  insert into store_target_daily (tenant_id, store_id, business_date, amount, is_edited, is_closed, closed_by_budget, updated_by)
    values (current_tenant_id(), p_store, p_date, case when v_closed then 0 else round(p_amount) end, not v_closed, v_closed, false, current_person_id())
  on conflict (tenant_id, store_id, business_date) do update set
    amount=excluded.amount, is_edited=excluded.is_edited, is_closed=excluded.is_closed, closed_by_budget=false,
    updated_by=excluded.updated_by, updated_at=now();
  perform rebuild_target_daily(p_store, p_date);
  return true;
end $$;
revoke execute on function set_target_day(uuid,date,numeric,boolean) from public, anon;
grant execute on function set_target_day(uuid,date,numeric,boolean) to authenticated;

create or replace function reset_target_day(p_store uuid, p_date date)
returns boolean language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not can_edit_target(p_store) then raise exception '権限がありません'; end if;
  if exists (select 1 from store_budget_daily where tenant_id=current_tenant_id() and store_id=p_store and business_date=p_date and is_closed) then
    raise exception '本部が予算で休みにした日です（目標でも休み）';
  end if;
  update store_target_daily set is_edited=false, is_closed=false, closed_by_budget=false, updated_by=current_person_id()
    where tenant_id=current_tenant_id() and store_id=p_store and business_date=p_date;
  perform rebuild_target_daily(p_store, p_date);
  return true;
end $$;
revoke execute on function reset_target_day(uuid,date) from public, anon;
grant execute on function reset_target_day(uuid,date) to authenticated;

-- 月の手直し・休みを全部やめて自動にもどす（目標。予算の休みは残る）
create or replace function reset_target_month(p_store uuid, p_month date)
returns boolean language plpgsql security definer set search_path = public, pg_temp as $$
declare v_start date := date_trunc('month', p_month)::date;
begin
  if not can_edit_target(p_store) then raise exception '権限がありません'; end if;
  update store_target_daily set is_edited=false, is_closed=false, closed_by_budget=false, updated_by=current_person_id()
    where tenant_id=current_tenant_id() and store_id=p_store
      and business_date >= v_start and business_date < (v_start + interval '1 month');
  perform rebuild_target_daily(p_store, v_start);
  return true;
end $$;
revoke execute on function reset_target_month(uuid,date) from public, anon;
grant execute on function reset_target_month(uuid,date) to authenticated;

-- -------------------------------------------------------------
-- 旧い関数は新しい決まりに合わせる（中身を新関数へ）
-- -------------------------------------------------------------
create or replace function set_budget_daily(p_store uuid, p_date date, p_amount numeric, p_closed boolean default false)
returns boolean language sql security definer set search_path = public, pg_temp as $$
  select set_budget_day(p_store, p_date, p_amount, p_closed);
$$;
create or replace function set_target_daily(p_store uuid, p_date date, p_amount numeric, p_closed boolean default false)
returns boolean language sql security definer set search_path = public, pg_temp as $$
  select set_target_day(p_store, p_date, p_amount, p_closed);
$$;
create or replace function reset_budget_daily(p_store uuid, p_date date)
returns boolean language sql security definer set search_path = public, pg_temp as $$
  select reset_budget_day(p_store, p_date);
$$;
create or replace function reset_target_daily(p_store uuid, p_date date)
returns boolean language sql security definer set search_path = public, pg_temp as $$
  select reset_target_day(p_store, p_date);
$$;

