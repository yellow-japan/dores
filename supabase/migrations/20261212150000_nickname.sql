-- DO'reS: 個人ページの表示名「あだ名(nickname)」。
--   個人ページ(わたし)の名前に使う。無ければ今まで通り display_name。
alter table public.people add column if not exists nickname text;
comment on column public.people.nickname is 'あだ名。個人ページ(わたし)の表示名に使う（無ければ display_name）。';
