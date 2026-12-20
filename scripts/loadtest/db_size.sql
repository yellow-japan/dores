-- dores-dev の SQL エディタで実行（入れる前と後に1回ずつ）。DBの大きさを見る。
-- 無料プランの上限は 500MB。1年ぶんの見込みが 400MB 以下なら1年分、超えるなら3か月分のまま。
select pg_size_pretty(pg_database_size(current_database())) as db_size,
       pg_database_size(current_database())                 as db_size_bytes;

-- 参考：大きい表 上位20（データ＋索引）
select relname as table,
       pg_size_pretty(pg_total_relation_size(c.oid)) as total,
       pg_size_pretty(pg_relation_size(c.oid))       as data_only
from pg_class c join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public' and c.relkind = 'r'
order by pg_total_relation_size(c.oid) desc
limit 20;
