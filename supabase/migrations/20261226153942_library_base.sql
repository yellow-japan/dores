-- DO'reS ライブラリー ①（library-1）。代表 2026-12-26。区分DOS。機能 key: library（開発中）。
--  区分（大・小）・ページ（ブロック）・版・読みました・見せる人・文字の検索。
--  見られるかどうかは can_view_library_page() 1つで決め、一覧・ページ・検索・読みましたは全部これを通す（AI も同じ）。
--  作る・直す・区分を変えるのは、①では本部（is_mas）だけ。書き込みは関数だけ（表に直接は書けない）。
--  ②（動画・お知らせ・ひとこと・イチオシ）と③（サービス・練習・クイズ・バイブルの承認・今日のひとつ）は、列を足して使う。

-- ========== 0) 機能の登録（開発中。これより後、段階は変えない） ==========
insert into features (key, name, description, stage, layer, current_version, sort_order, category, parent_key, requires_key) values
  ('library','ライブラリー','レシピ・サービス・バイブルなどを1か所で見る・作る','developing','FUTURE','v1.0',300,'learn',null,null)
on conflict (key) do update set name=excluded.name, description=excluded.description, category=excluded.category;

-- ========== 1) 表 ==========
-- 区分（大区分と小区分。parent_id が null なら大区分）
create table if not exists library_categories (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  parent_id uuid references library_categories(id) on delete restrict,
  name text not null check (char_length(btrim(name)) between 1 and 40),
  sort_order int not null default 0,
  archived boolean not null default false,
  default_audience jsonb not null default '{"who":"all","where":"all"}'::jsonb,
  default_notify boolean not null default true,
  default_template text not null default 'blank' check (default_template in ('recipe','service','bible','blank')),
  created_by uuid references people(id) on delete set null,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create index if not exists libcat_tenant on library_categories (tenant_id, parent_id, sort_order);
comment on table library_categories is 'ライブラリーの区分。parent_id が null なら大区分（レシピ・バイブルなど）、あれば小区分（オムライス・洋食など）';
comment on column library_categories.archived is 'しまう（一覧から消える。中のページは消えない）';
comment on column library_categories.default_audience is '新しいページの「見せる人」の最初の設定（library_pages.audience と同じ形）';
comment on column library_categories.default_notify is '新しく作ったときにお知らせするかの最初の設定（②で使う）';
comment on column library_categories.default_template is '新しいページのひな形の最初の設定（recipe / service / bible / blank）';

-- ページ（いま直している中身＝作業用。公開した中身は library_page_versions に版ごとに残す）
create table if not exists library_pages (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  category_id uuid not null references library_categories(id) on delete restrict,
  template text not null default 'blank' check (template in ('recipe','service','bible','blank')),
  title text not null default '' ,
  summary text not null default '',
  status text not null default 'draft' check (status in ('draft','published','archived')),
  version int not null default 0,
  blocks jsonb not null default '[]'::jsonb,
  plain_text text not null default '',
  tags text[] not null default '{}',
  audience jsonb not null default '{"who":"all","where":"all"}'::jsonb,
  require_read boolean not null default false,
  require_approval boolean not null default false,
  cover_path text,
  dirty boolean not null default true,
  published_at timestamptz,
  created_by uuid references people(id) on delete set null,
  updated_by uuid references people(id) on delete set null,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create index if not exists libpage_tenant on library_pages (tenant_id, category_id, status);
comment on table library_pages is 'ライブラリーのページ。ここは作業用の中身。公開した中身は library_page_versions（版ごと）';
comment on column library_pages.template is 'ひな形（recipe=レシピ / service=サービスの場面 / bible=バイブルの章 / blank=白紙）';
comment on column library_pages.version is '公開した版の番号（0＝まだ公開していない）';
comment on column library_pages.blocks is 'ブロックの並び（見出し・文章・写真・材料・手順・注意・チェック・ポイント・PDF・動画）';
comment on column library_pages.plain_text is '検索・AI 用の文字（blocks から作る）';
comment on column library_pages.tags is 'タグ（料理名・場面・ポジション・業態など）';
comment on column library_pages.audience is '見せる人 {who: all|staff|rank, rank_id, where: all|brands|stores, brand_ids, store_ids}';
comment on column library_pages.require_read is '「読みました」を求める';
comment on column library_pages.require_approval is '代表の承認がいる（③で使う）';
comment on column library_pages.cover_path is '完成写真など、いちばん上の写真（Storage library の中のパス）';
comment on column library_pages.dirty is '公開したあとに直した（まだ公開していない変更がある）';

-- ページと小区分（1ページ2つまで）
create table if not exists library_page_subcategories (
  page_id uuid not null references library_pages(id) on delete cascade,
  category_id uuid not null references library_categories(id) on delete restrict,
  tenant_id uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  primary key (page_id, category_id)
);
comment on table library_page_subcategories is 'ページが入っている小区分（1ページ2つまで）';

create or replace function library_subcat_check() returns trigger language plpgsql set search_path=public,pg_temp as $$
begin
  if (select count(*) from library_page_subcategories where page_id=new.page_id) >= 2 then
    raise exception '小区分は1ページ2つまでです';
  end if;
  if not exists (select 1 from library_categories c join library_pages p on p.id=new.page_id
                 where c.id=new.category_id and c.parent_id=p.category_id) then
    raise exception 'その小区分は、このページの大区分の中にありません';
  end if;
  return new;
end $$;
drop trigger if exists trg_library_subcat_check on library_page_subcategories;
create trigger trg_library_subcat_check before insert on library_page_subcategories for each row execute function library_subcat_check();

-- 公開した版（前の版は消さない）
create table if not exists library_page_versions (
  id uuid primary key default gen_random_uuid(),
  page_id uuid not null references library_pages(id) on delete cascade,
  tenant_id uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  version int not null,
  title text not null, summary text not null default '',
  blocks jsonb not null, plain_text text not null default '', tags text[] not null default '{}',
  cover_path text,
  change_note text,
  published_by uuid references people(id) on delete set null,
  published_at timestamptz not null default now(),
  unique (page_id, version)
);
comment on table library_page_versions is '公開したときのページの中身（版ごと。直して公開すると v2・v3 と増え、前の版は残る）';
comment on column library_page_versions.change_note is '直したときのひとこと（②で使う）';

-- 読みました（だれが・どのページの・どの版を・いつ）
create table if not exists library_reads (
  page_id uuid not null references library_pages(id) on delete cascade,
  person_id uuid not null references people(id) on delete cascade,
  version int not null,
  tenant_id uuid not null references tenants(id) on delete restrict default current_tenant_id(),
  read_at timestamptz not null default now(),
  primary key (page_id, person_id, version)
);
comment on table library_reads is '「読みました」の記録（同じ版は1回だけ）';

-- ========== 2) 見せる人 ==========
-- 本人がアルバイト（PART）か
create or replace function library_i_am_part() returns boolean language sql stable security definer set search_path=public,pg_temp as $$
  select exists (select 1 from role_grants g where g.person_id=current_person_id() and g.role='PART' and g.end_on is null and g.start_on <= current_date)
     and not exists (select 1 from role_grants g where g.person_id=current_person_id() and g.role in ('MEM','LEA','AREA','MGR','MAS') and g.end_on is null and g.start_on <= current_date);
$$;
comment on function library_i_am_part() is '本人がアルバイト（社員の役職を持たない PART）か';

-- 見せる人の決まりに、本人が合うか（本部はいつも合う）
create or replace function library_audience_ok(p_aud jsonb) returns boolean language plpgsql stable security definer set search_path=public,pg_temp as $$
declare v_me uuid := current_person_id(); v_who text := coalesce(p_aud->>'who','all'); v_where text := coalesce(p_aud->>'where','all');
  v_need int; v_need_kind text; v_have int;
begin
  if is_mas() then return true; end if;
  if v_me is null then return false; end if;
  if v_who = 'staff' and library_i_am_part() then return false; end if;
  if v_who = 'rank' then
    select r.sort_order, r.kind into v_need, v_need_kind from ranks r where r.id = nullif(p_aud->>'rank_id','')::uuid;
    if v_need is not null then
      select r.sort_order into v_have from rank_history h join ranks r on r.id=h.rank_id
        where h.person_id=v_me and (v_need_kind is null or r.kind is null or r.kind=v_need_kind)
        order by h.achieved_on desc, h.created_at desc limit 1;
      if v_have is null or v_have < v_need then return false; end if;
    end if;
  end if;
  if v_where = 'stores' then
    if not exists (select 1 from assignments a where a.person_id=v_me and a.end_on is null
                   and a.store_id::text in (select jsonb_array_elements_text(coalesce(p_aud->'store_ids','[]'::jsonb)))) then return false; end if;
  elsif v_where = 'brands' then
    if not exists (select 1 from assignments a join stores s on s.id=a.store_id where a.person_id=v_me and a.end_on is null
                   and s.brand_id::text in (select jsonb_array_elements_text(coalesce(p_aud->'brand_ids','[]'::jsonb)))) then return false; end if;
  end if;
  return true;
end $$;
comment on function library_audience_ok(jsonb) is '「見せる人」の決まり（全員／社員だけ／ランク○以上／店／業態）に本人が合うか';

-- このページを見てよいか（一覧・ページ・検索・読みました・写真は全部これを通す）
create or replace function can_view_library_page(p_page uuid) returns boolean language plpgsql stable security definer set search_path=public,pg_temp as $$
declare p library_pages%rowtype;
begin
  select * into p from library_pages where id=p_page;
  if p.id is null or p.tenant_id <> current_tenant_id() then return false; end if;
  if is_mas() then return true; end if;
  if p.status = 'draft' or p.version = 0 then return p.created_by = current_person_id(); end if;
  if p.status = 'archived' then return false; end if;
  return library_audience_ok(p.audience);
end $$;
comment on function can_view_library_page(uuid) is 'このページを見てよいか。下書きは作った人と本部だけ。公開中は「見せる人」の決まりで決める';
grant execute on function can_view_library_page(uuid) to authenticated;

create or replace function library_can_edit() returns boolean language sql stable security definer set search_path=public,pg_temp as $$
  select is_mas();
$$;
comment on function library_can_edit() is 'ページを作る・直す・区分を変えることができるか（①では本部だけ）';
grant execute on function library_can_edit() to authenticated;

-- RLS（読むだけ。書くのは下の関数だけ）
alter table library_categories enable row level security;
alter table library_pages enable row level security;
alter table library_page_subcategories enable row level security;
alter table library_page_versions enable row level security;
alter table library_reads enable row level security;
drop policy if exists libcat_sel on library_categories;
create policy libcat_sel on library_categories for select to authenticated using (tenant_id = current_tenant_id() and (not archived or is_mas()));
drop policy if exists libpage_sel on library_pages;
create policy libpage_sel on library_pages for select to authenticated using (tenant_id = current_tenant_id() and can_view_library_page(id));
drop policy if exists libsub_sel on library_page_subcategories;
create policy libsub_sel on library_page_subcategories for select to authenticated using (tenant_id = current_tenant_id() and can_view_library_page(page_id));
drop policy if exists libver_sel on library_page_versions;
create policy libver_sel on library_page_versions for select to authenticated using (tenant_id = current_tenant_id() and can_view_library_page(page_id));
drop policy if exists libread_sel on library_reads;
create policy libread_sel on library_reads for select to authenticated using (tenant_id = current_tenant_id() and (person_id = current_person_id() or is_mas()));

-- ========== 3) 文字（plain_text）を作る ==========
-- ブロックの中の文字を全部つなぐ（type・id・path などの記号は入れない）
create or replace function library_blocks_text(p jsonb) returns text language plpgsql immutable set search_path=public,pg_temp as $$
declare r record; out text := '';
begin
  if p is null then return ''; end if;
  if jsonb_typeof(p) = 'string' then return p #>> '{}'; end if;
  if jsonb_typeof(p) = 'number' then return p #>> '{}'; end if;
  if jsonb_typeof(p) = 'array' then
    for r in select value from jsonb_array_elements(p) loop out := out || ' ' || library_blocks_text(r.value); end loop;
  elsif jsonb_typeof(p) = 'object' then
    for r in select key, value from jsonb_each(p) loop
      if r.key not in ('type','id','path','url','level','servings','qty') then out := out || ' ' || library_blocks_text(r.value); end if;
    end loop;
  end if;
  return btrim(regexp_replace(out, '\s+', ' ', 'g'));
end $$;
comment on function library_blocks_text(jsonb) is 'ブロックの JSON から、検索・AI 用の文字を作る';

-- ========== 4) 区分（本部だけ） ==========
create or replace function library_save_category(p_id uuid, p_parent uuid, p_name text, p_default_audience jsonb, p_default_notify boolean, p_default_template text)
returns uuid language plpgsql security definer set search_path=public,pg_temp as $$
declare v_id uuid; v_ten uuid := current_tenant_id();
begin
  if not library_can_edit() then raise exception '区分を変えられるのは本部だけです'; end if;
  if p_parent is not null and not exists (select 1 from library_categories where id=p_parent and tenant_id=v_ten and parent_id is null) then
    raise exception '大区分が見つかりません';
  end if;
  if p_id is null then
    insert into library_categories (tenant_id, parent_id, name, sort_order, default_audience, default_notify, default_template, created_by)
      values (v_ten, p_parent, btrim(p_name),
              coalesce((select max(sort_order)+1 from library_categories where tenant_id=v_ten and parent_id is not distinct from p_parent), 1),
              coalesce(p_default_audience, '{"who":"all","where":"all"}'::jsonb), coalesce(p_default_notify, true), coalesce(p_default_template, 'blank'), current_person_id())
    returning id into v_id;
  else
    update library_categories set name=coalesce(nullif(btrim(p_name),''), name),
      default_audience=coalesce(p_default_audience, default_audience), default_notify=coalesce(p_default_notify, default_notify),
      default_template=coalesce(p_default_template, default_template), updated_at=now()
    where id=p_id and tenant_id=v_ten returning id into v_id;
    if v_id is null then raise exception '区分が見つかりません'; end if;
  end if;
  return v_id;
end $$;
comment on function library_save_category(uuid,uuid,text,jsonb,boolean,text) is '区分を足す・直す（本部だけ）。p_id が null なら足す。p_parent があれば小区分';
revoke execute on function library_save_category(uuid,uuid,text,jsonb,boolean,text) from public, anon;
grant execute on function library_save_category(uuid,uuid,text,jsonb,boolean,text) to authenticated;

create or replace function library_archive_category(p_id uuid, p_archived boolean)
returns void language plpgsql security definer set search_path=public,pg_temp as $$
begin
  if not library_can_edit() then raise exception '区分を変えられるのは本部だけです'; end if;
  update library_categories set archived=coalesce(p_archived,true), updated_at=now() where id=p_id and tenant_id=current_tenant_id();
  if not found then raise exception '区分が見つかりません'; end if;
end $$;
comment on function library_archive_category(uuid,boolean) is '区分をしまう／もどす（本部だけ）。中のページは消えない';
revoke execute on function library_archive_category(uuid,boolean) from public, anon;
grant execute on function library_archive_category(uuid,boolean) to authenticated;

create or replace function library_move_category(p_id uuid, p_dir int)
returns void language plpgsql security definer set search_path=public,pg_temp as $$
declare c library_categories%rowtype; o library_categories%rowtype;
begin
  if not library_can_edit() then raise exception '区分を変えられるのは本部だけです'; end if;
  select * into c from library_categories where id=p_id and tenant_id=current_tenant_id();
  if c.id is null then raise exception '区分が見つかりません'; end if;
  if p_dir < 0 then
    select * into o from library_categories where tenant_id=c.tenant_id and parent_id is not distinct from c.parent_id and not archived
      and (sort_order, id) < (c.sort_order, c.id) order by sort_order desc, id desc limit 1;
  else
    select * into o from library_categories where tenant_id=c.tenant_id and parent_id is not distinct from c.parent_id and not archived
      and (sort_order, id) > (c.sort_order, c.id) order by sort_order, id limit 1;
  end if;
  if o.id is null then return; end if;
  update library_categories set sort_order = case when id=c.id then o.sort_order else c.sort_order end, updated_at=now() where id in (c.id, o.id);
  if c.sort_order = o.sort_order then update library_categories set sort_order = sort_order + p_dir where id=c.id; end if;
end $$;
comment on function library_move_category(uuid,int) is '区分の並びを1つ上（-1）・下（+1）に動かす（本部だけ）';
revoke execute on function library_move_category(uuid,int) from public, anon;
grant execute on function library_move_category(uuid,int) to authenticated;

-- 区分の一覧（見られるページの数つき）
create or replace function library_categories_list(p_include_archived boolean default false)
returns table(id uuid, parent_id uuid, name text, sort_order int, archived boolean, default_audience jsonb, default_notify boolean, default_template text, page_count int)
language sql stable security definer set search_path=public,pg_temp as $$
  select c.id, c.parent_id, c.name, c.sort_order, c.archived, c.default_audience, c.default_notify, c.default_template,
    (select count(*)::int from library_pages p
      where (p.category_id=c.id or exists (select 1 from library_page_subcategories s where s.page_id=p.id and s.category_id=c.id))
        and p.status='published' and can_view_library_page(p.id))
  from library_categories c
  where c.tenant_id=current_tenant_id() and (not c.archived or (coalesce(p_include_archived,false) and is_mas()))
  order by c.parent_id nulls first, c.sort_order, c.name;
$$;
comment on function library_categories_list(boolean) is '区分の一覧（大区分→小区分の順）と、見られる公開ページの数';
revoke execute on function library_categories_list(boolean) from public, anon;
grant execute on function library_categories_list(boolean) to authenticated;

-- ========== 5) ページを作る・直す・公開する（本部だけ） ==========
create or replace function library_save_page(p_id uuid, p_category uuid, p_template text, p_title text, p_summary text, p_blocks jsonb,
  p_tags text[], p_audience jsonb, p_require_read boolean, p_require_approval boolean, p_subcategories uuid[], p_cover_path text)
returns uuid language plpgsql security definer set search_path=public,pg_temp as $$
declare v_ten uuid := current_tenant_id(); v_id uuid; c library_categories%rowtype; v_tags text[];
begin
  if not library_can_edit() then raise exception 'ページを作る・直すのは本部だけです'; end if;
  select * into c from library_categories where id=p_category and tenant_id=v_ten and parent_id is null;
  if c.id is null then raise exception '大区分をえらんでください'; end if;
  if coalesce(array_length(p_subcategories,1),0) > 2 then raise exception '小区分は1ページ2つまでです'; end if;
  if p_blocks is not null and jsonb_typeof(p_blocks) <> 'array' then raise exception 'ブロックの形がおかしいです'; end if;
  select coalesce(array_agg(distinct btrim(t)) filter (where btrim(t) <> ''), '{}') into v_tags from unnest(coalesce(p_tags,'{}')) t;
  if p_id is null then
    insert into library_pages (tenant_id, category_id, template, title, summary, blocks, plain_text, tags, audience, require_read, require_approval, cover_path, created_by, updated_by)
      values (v_ten, c.id, coalesce(p_template, c.default_template), coalesce(p_title,''), coalesce(p_summary,''), coalesce(p_blocks,'[]'::jsonb),
              library_blocks_text(coalesce(p_blocks,'[]'::jsonb)), v_tags, coalesce(p_audience, c.default_audience),
              coalesce(p_require_read,false), coalesce(p_require_approval,false), p_cover_path, current_person_id(), current_person_id())
    returning id into v_id;
  else
    update library_pages set category_id=c.id, template=coalesce(p_template, template), title=coalesce(p_title, title), summary=coalesce(p_summary, summary),
      blocks=coalesce(p_blocks, blocks), plain_text=library_blocks_text(coalesce(p_blocks, blocks)), tags=v_tags,
      audience=coalesce(p_audience, audience), require_read=coalesce(p_require_read, require_read), require_approval=coalesce(p_require_approval, require_approval),
      cover_path=p_cover_path, dirty=true, updated_by=current_person_id(), updated_at=now()
    where id=p_id and tenant_id=v_ten and status <> 'archived' returning id into v_id;
    if v_id is null then raise exception 'ページが見つかりません'; end if;
  end if;
  delete from library_page_subcategories where page_id=v_id;
  insert into library_page_subcategories (page_id, category_id, tenant_id)
    select v_id, s, v_ten from (select distinct unnest(coalesce(p_subcategories,'{}')) s) x;
  return v_id;
end $$;
comment on function library_save_page(uuid,uuid,text,text,text,jsonb,text[],jsonb,boolean,boolean,uuid[],text) is
  'ページを作る（p_id が null）・下書きを保存する（本部だけ）。公開している中身は変わらない（公開は library_publish_page）';
revoke execute on function library_save_page(uuid,uuid,text,text,text,jsonb,text[],jsonb,boolean,boolean,uuid[],text) from public, anon;
grant execute on function library_save_page(uuid,uuid,text,text,text,jsonb,text[],jsonb,boolean,boolean,uuid[],text) to authenticated;

create or replace function library_publish_page(p_id uuid, p_change_note text default null)
returns int language plpgsql security definer set search_path=public,pg_temp as $$
declare p library_pages%rowtype; v int;
begin
  if not library_can_edit() then raise exception '公開できるのは本部だけです'; end if;
  select * into p from library_pages where id=p_id and tenant_id=current_tenant_id() for update;
  if p.id is null then raise exception 'ページが見つかりません'; end if;
  if btrim(p.title) = '' then raise exception 'タイトルを入れてください'; end if;
  v := p.version + 1;
  insert into library_page_versions (page_id, tenant_id, version, title, summary, blocks, plain_text, tags, cover_path, change_note, published_by)
    values (p.id, p.tenant_id, v, p.title, p.summary, p.blocks, p.plain_text, p.tags, p.cover_path, nullif(btrim(coalesce(p_change_note,'')),''), current_person_id());
  update library_pages set version=v, status='published', dirty=false, published_at=now(), updated_at=now() where id=p.id;
  return v;
end $$;
comment on function library_publish_page(uuid,text) is 'ページを公開する（本部だけ）。版が1つ増え、前の版は残る。返り値は新しい版の番号';
revoke execute on function library_publish_page(uuid,text) from public, anon;
grant execute on function library_publish_page(uuid,text) to authenticated;

create or replace function library_archive_page(p_id uuid, p_archived boolean default true)
returns void language plpgsql security definer set search_path=public,pg_temp as $$
begin
  if not library_can_edit() then raise exception 'しまえるのは本部だけです'; end if;
  update library_pages set status = case when coalesce(p_archived,true) then 'archived' when version > 0 then 'published' else 'draft' end, updated_at=now()
    where id=p_id and tenant_id=current_tenant_id();
  if not found then raise exception 'ページが見つかりません'; end if;
end $$;
comment on function library_archive_page(uuid,boolean) is 'ページをしまう／もどす（本部だけ）。消さない';
revoke execute on function library_archive_page(uuid,boolean) from public, anon;
grant execute on function library_archive_page(uuid,boolean) to authenticated;

-- ========== 6) 見る（一覧・ページ・検索・まだ読んでいない） ==========
-- 一覧（公開中で見られるもの。本部は下書きも p_drafts=true で出せる）。中身は公開した最新の版。
create or replace function library_list_pages(p_category uuid default null, p_sub uuid default null, p_query text default null, p_drafts boolean default false, p_limit int default 100)
returns table(id uuid, category_id uuid, template text, title text, summary text, tags text[], sub_ids uuid[], sub_names text[],
              version int, status text, dirty boolean, published_at timestamptz, cover_path text, require_read boolean, read_at timestamptz, updated_at timestamptz)
language plpgsql stable security definer set search_path=public,pg_temp as $$
declare v_q text := nullif(btrim(coalesce(p_query,'')),''); v_like text;
begin
  if v_q is not null then v_like := '%' || replace(replace(replace(v_q,'\','\\'),'%','\%'),'_','\_') || '%'; end if;
  return query
  select p.id, p.category_id, p.template,
    coalesce(v.title, p.title), coalesce(v.summary, p.summary), coalesce(v.tags, p.tags),
    coalesce((select array_agg(s.category_id order by c.sort_order) from library_page_subcategories s join library_categories c on c.id=s.category_id where s.page_id=p.id), '{}'),
    coalesce((select array_agg(c.name order by c.sort_order) from library_page_subcategories s join library_categories c on c.id=s.category_id where s.page_id=p.id), '{}'),
    p.version, p.status, p.dirty, p.published_at, coalesce(v.cover_path, p.cover_path), p.require_read,
    (select r.read_at from library_reads r where r.page_id=p.id and r.person_id=current_person_id() and r.version=p.version),
    p.updated_at
  from library_pages p
  left join library_page_versions v on v.page_id=p.id and v.version=p.version
  where p.tenant_id=current_tenant_id()
    and (p.status='published' or (coalesce(p_drafts,false) and is_mas() and p.status='draft'))
    and (p_category is null or p.category_id=p_category)
    and (p_sub is null or exists (select 1 from library_page_subcategories s where s.page_id=p.id and s.category_id=p_sub))
    and (v_like is null or coalesce(v.title, p.title) ilike v_like or coalesce(v.plain_text, p.plain_text) ilike v_like
         or exists (select 1 from unnest(coalesce(v.tags, p.tags)) t where t ilike v_like)
         or exists (select 1 from library_page_subcategories s join library_categories c on c.id=s.category_id where s.page_id=p.id and c.name ilike v_like))
    and can_view_library_page(p.id)
  order by coalesce(p.published_at, p.updated_at) desc
  limit greatest(1, least(coalesce(p_limit,100), 500));
end $$;
comment on function library_list_pages(uuid,uuid,text,boolean,int) is
  'ページの一覧・検索（文字）。大区分・小区分でしぼれる。見られるものだけ。タイトル・タグ・小区分の名前・plain_text を探す';
revoke execute on function library_list_pages(uuid,uuid,text,boolean,int) from public, anon;
grant execute on function library_list_pages(uuid,uuid,text,boolean,int) to authenticated;

-- 文字で探す（AI 用の名前）
create or replace function library_search(p_query text, p_limit int default 30)
returns table(id uuid, title text, summary text, tags text[], category_id uuid, version int, snippet text)
language sql stable security definer set search_path=public,pg_temp as $$
  select l.id, l.title, l.summary, l.tags, l.category_id, l.version,
    (select left(coalesce(v.plain_text,''), 160) from library_page_versions v where v.page_id=l.id and v.version=l.version)
  from library_list_pages(null, null, p_query, false, p_limit) l
  where char_length(btrim(coalesce(p_query,''))) >= 1;
$$;
comment on function library_search(text,int) is 'ライブラリーを文字で探す（見られる公開ページだけ）。はじめの160文字を snippet で返す';
revoke execute on function library_search(text,int) from public, anon;
grant execute on function library_search(text,int) to authenticated;

-- 1ページ（公開した最新の版。下書き・まだ公開していない直しは p_draft=true で、本部・作った人だけ）
create or replace function library_get_page(p_id uuid, p_draft boolean default false)
returns jsonb language plpgsql stable security definer set search_path=public,pg_temp as $$
declare p library_pages%rowtype; v library_page_versions%rowtype; r timestamptz; j jsonb;
begin
  if not can_view_library_page(p_id) then return null; end if;
  select * into p from library_pages where id=p_id;
  select * into v from library_page_versions where page_id=p.id and version=p.version;
  select read_at into r from library_reads where page_id=p.id and person_id=current_person_id() and version=p.version;
  j := jsonb_build_object('id', p.id, 'category_id', p.category_id, 'template', p.template, 'status', p.status, 'version', p.version, 'dirty', p.dirty,
    'audience', p.audience, 'require_read', p.require_read, 'require_approval', p.require_approval,
    'published_at', p.published_at, 'updated_at', p.updated_at, 'read_at', r, 'can_edit', library_can_edit(),
    'category_name', (select name from library_categories where id=p.category_id),
    'subcategories', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name) order by c.sort_order) from library_page_subcategories s join library_categories c on c.id=s.category_id where s.page_id=p.id), '[]'::jsonb),
    'created_by_name', (select display_name from people where id=p.created_by),
    'updated_by_name', (select display_name from people where id=coalesce(v.published_by, p.updated_by)));
  if (coalesce(p_draft,false) and (library_can_edit() or p.created_by=current_person_id())) or v.id is null then
    return j || jsonb_build_object('title', p.title, 'summary', p.summary, 'blocks', p.blocks, 'tags', to_jsonb(p.tags), 'cover_path', p.cover_path, 'is_draft', true);
  end if;
  return j || jsonb_build_object('title', v.title, 'summary', v.summary, 'blocks', v.blocks, 'tags', to_jsonb(v.tags), 'cover_path', v.cover_path,
    'change_note', v.change_note, 'is_draft', false);
end $$;
comment on function library_get_page(uuid,boolean) is '1ページの中身（公開した最新の版）。見られないページは null。p_draft=true で本部は作業中の中身';
revoke execute on function library_get_page(uuid,boolean) from public, anon;
grant execute on function library_get_page(uuid,boolean) to authenticated;

-- 版の一覧
create or replace function library_page_versions_list(p_id uuid)
returns table(version int, title text, change_note text, published_at timestamptz, published_by_name text)
language sql stable security definer set search_path=public,pg_temp as $$
  select v.version, v.title, v.change_note, v.published_at, pe.display_name
  from library_page_versions v left join people pe on pe.id=v.published_by
  where v.page_id=p_id and can_view_library_page(p_id) order by v.version desc;
$$;
comment on function library_page_versions_list(uuid) is 'ページの版の一覧（新しい順）';
revoke execute on function library_page_versions_list(uuid) from public, anon;
grant execute on function library_page_versions_list(uuid) to authenticated;

-- 読みました（同じ版は1回だけ）
create or replace function library_mark_read(p_id uuid)
returns timestamptz language plpgsql security definer set search_path=public,pg_temp as $$
declare p library_pages%rowtype; v_me uuid := current_person_id(); r timestamptz;
begin
  if v_me is null then raise exception 'ログインが必要です'; end if;
  if not can_view_library_page(p_id) then raise exception 'このページは見られません'; end if;
  select * into p from library_pages where id=p_id;
  if p.status <> 'published' then raise exception '公開しているページだけ「読みました」にできます'; end if;
  insert into library_reads (page_id, person_id, version, tenant_id) values (p.id, v_me, p.version, p.tenant_id)
  on conflict (page_id, person_id, version) do nothing;
  select read_at into r from library_reads where page_id=p.id and person_id=v_me and version=p.version;
  return r;
end $$;
comment on function library_mark_read(uuid) is '「読みました」にする（今の版で1回だけ記録）。返り値は読んだ日時';
revoke execute on function library_mark_read(uuid) from public, anon;
grant execute on function library_mark_read(uuid) to authenticated;

-- まだ読んでいないもの（読みましたを求める・見られる・今の版をまだ読んでいない）
create or replace function library_unread(p_limit int default 20)
returns table(id uuid, title text, version int, category_id uuid, published_at timestamptz)
language sql stable security definer set search_path=public,pg_temp as $$
  select l.id, l.title, l.version, l.category_id, l.published_at
  from library_list_pages(null, null, null, false, 500) l
  where l.require_read and l.read_at is null
  order by l.published_at desc nulls last
  limit greatest(1, least(coalesce(p_limit,20), 200));
$$;
comment on function library_unread(int) is '本人がまだ「読みました」にしていないページ（読みましたを求めるものだけ）';
revoke execute on function library_unread(int) from public, anon;
grant execute on function library_unread(int) to authenticated;

-- ========== 7) 写真の置き場（Storage: library・非公開） ==========
--  パスの約束：<tenant_id>/<page_id>/<ファイル>。見られるのは、そのページを見てよい人だけ。入れる・消すのは本部だけ。
insert into storage.buckets (id, name, public) values ('library','library',false) on conflict (id) do nothing;
drop policy if exists library_files_sel on storage.objects;
drop policy if exists library_files_ins on storage.objects;
drop policy if exists library_files_del on storage.objects;
create policy library_files_sel on storage.objects for select to authenticated
  using (bucket_id='library' and split_part(name,'/',1) = current_tenant_id()::text
         and split_part(name,'/',2) ~ '^[0-9a-f-]{36}$' and can_view_library_page(split_part(name,'/',2)::uuid));
create policy library_files_ins on storage.objects for insert to authenticated
  with check (bucket_id='library' and split_part(name,'/',1) = current_tenant_id()::text and library_can_edit());
create policy library_files_del on storage.objects for delete to authenticated
  using (bucket_id='library' and split_part(name,'/',1) = current_tenant_id()::text and library_can_edit());

-- ========== 8) 最初の区分（yellow だけ。ほかの会社には入れない。もうあれば入れない） ==========
do $$
declare y uuid := '0000ffff-0000-0000-0000-000000000001'; v_recipe uuid; i int := 0; r record;
begin
  if not exists (select 1 from tenants where id=y) then return; end if;
  if exists (select 1 from library_categories where tenant_id=y) then return; end if;
  for r in select * from (values
      ('レシピ', 'recipe', '{"who":"all","where":"all"}', true),
      ('バイブル', 'bible', '{"who":"all","where":"all"}', true),
      ('サービス', 'service', '{"who":"all","where":"all"}', true),
      ('空気づくり', 'blank', '{"who":"all","where":"all"}', true),
      ('チームワーク', 'blank', '{"who":"all","where":"all"}', true),
      ('経営', 'blank', '{"who":"staff","where":"all"}', false),
      ('動画', 'blank', '{"who":"all","where":"all"}', false)) t(name, tpl, aud, notify)
  loop
    i := i + 1;
    insert into library_categories (tenant_id, parent_id, name, sort_order, default_audience, default_notify, default_template)
      values (y, null, r.name, i, r.aud::jsonb, r.notify, r.tpl) returning id into v_recipe;
    if r.name = 'レシピ' then
      insert into library_categories (tenant_id, parent_id, name, sort_order, default_template)
        select y, v_recipe, s.n, s.o, 'recipe' from (values ('オムライス',1),('洋食',2),('仕込み',3),('ソース',4),('ドリンク',5)) s(n,o);
    end if;
  end loop;
end $$;
