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
