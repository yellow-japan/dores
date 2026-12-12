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
