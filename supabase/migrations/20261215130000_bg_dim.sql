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
