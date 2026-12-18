-- DO'reS アルバイトの提出の時間の「終わり」を 23:30 にする。代表 2026-12-18。区分DOS。
--  既定を 23:30(1410) に。これまで 23:00(1380) のままの店も 23:30 にそろえる。
alter table shift_store_setting alter column part_end set default 1410;
update shift_store_setting set part_end = 1410 where part_end = 1380;
