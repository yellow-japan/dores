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
