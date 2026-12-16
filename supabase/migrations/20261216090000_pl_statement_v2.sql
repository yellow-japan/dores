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
