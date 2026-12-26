// 店舗PLの計算エンジンと Excel 貼り付け解析（純粋ロジック・サーバー/テスト共用）。
// 仕様書 PL機能_仕様書.md のとおり。売上・客数はダイニー優先、計算科目は読み出し時にここで計算する。

export type PlSection = "売上" | "売上内訳" | "原価" | "人件費" | "販管費" | "指標" | "計";
export type PlInputType = "auto" | "calc" | "fixed" | "manual";

export type PlAccount = {
  key: string;
  name: string;
  section: PlSection;
  input_type: PlInputType;
  is_rate: boolean;   // %（売上比）を出すか
  in_pl: boolean;     // PL表に出すか
  sort_order: number;
  aliases?: string | null;
  paste_store?: boolean; // calc科目でも貼り付け時はExcelの値を保存する（仕入れ高・在庫・各原価率）
};

// 科目マスタの正本（DBの seed と一致）。section で合計の範囲を決める。
export const PL_ACCOUNTS: PlAccount[] = [
  { key: "sales", name: "売上（税抜）", section: "売上", input_type: "auto", is_rate: false, in_pl: true, sort_order: 10 },
  { key: "food_sales", name: "フード売上（税抜）", section: "売上内訳", input_type: "auto", is_rate: false, in_pl: false, sort_order: 11 },
  { key: "drink_sales", name: "ドリンク売上（税抜）", section: "売上内訳", input_type: "auto", is_rate: false, in_pl: false, sort_order: 12 },
  { key: "open_inventory", name: "月初在庫", section: "原価", input_type: "calc", is_rate: false, in_pl: true, sort_order: 20, aliases: "期首在庫", paste_store: true },
  { key: "food_purchase", name: "食材仕入高", section: "原価", input_type: "manual", is_rate: false, in_pl: false, sort_order: 21 },
  { key: "drink_purchase", name: "ドリンク仕入高", section: "原価", input_type: "manual", is_rate: false, in_pl: false, sort_order: 22 },
  { key: "purchase", name: "仕入れ高", section: "原価", input_type: "calc", is_rate: false, in_pl: true, sort_order: 23, aliases: "仕入高,仕入", paste_store: true },
  { key: "close_inventory", name: "月末在庫", section: "原価", input_type: "calc", is_rate: false, in_pl: true, sort_order: 24, aliases: "期末在庫", paste_store: true },
  { key: "cost", name: "原価", section: "原価", input_type: "calc", is_rate: true, in_pl: true, sort_order: 25 },
  { key: "gross_profit", name: "粗利益", section: "計", input_type: "calc", is_rate: true, in_pl: true, sort_order: 30 },
  { key: "salary", name: "社員給与", section: "人件費", input_type: "fixed", is_rate: false, in_pl: true, sort_order: 40 },
  { key: "help_adjust", name: "ヘルプ調整", section: "人件費", input_type: "manual", is_rate: false, in_pl: true, sort_order: 41 },
  { key: "parttime_wage", name: "アルバイト給与", section: "人件費", input_type: "manual", is_rate: false, in_pl: true, sort_order: 42 },
  { key: "timee", name: "タイミー", section: "人件費", input_type: "manual", is_rate: false, in_pl: true, sort_order: 43 },
  { key: "labor_cost", name: "人件費", section: "人件費", input_type: "calc", is_rate: true, in_pl: true, sort_order: 44 },
  { key: "transport", name: "交通費", section: "販管費", input_type: "manual", is_rate: false, in_pl: true, sort_order: 50 },
  { key: "advertising", name: "広告宣伝費", section: "販管費", input_type: "manual", is_rate: true, in_pl: true, sort_order: 51 },
  { key: "recruiting_cost", name: "募集費", section: "販管費", input_type: "manual", is_rate: true, in_pl: true, sort_order: 52 },
  { key: "electricity", name: "電気代", section: "販管費", input_type: "manual", is_rate: false, in_pl: true, sort_order: 53, aliases: "電気" },
  { key: "gas", name: "ガス代", section: "販管費", input_type: "manual", is_rate: false, in_pl: true, sort_order: 54, aliases: "ガス" },
  { key: "water", name: "水道代", section: "販管費", input_type: "manual", is_rate: false, in_pl: true, sort_order: 55, aliases: "水道" },
  // 旧 電気代・ガス代・水道代(utilities)・引当金(allowance) は見本に合わせて非表示（データは残す・貼り付け互換のため別名のみ）
  // utilities は「まとめて入れる」月だけ使う（入れたら電気・ガス・水道は空にする＝二重にならない）。販管費計には入る。
  { key: "utilities", name: "電気・ガス・水道（まとめ）", section: "販管費", input_type: "manual", is_rate: false, in_pl: false, sort_order: 53, aliases: "水道光熱費,電気・ガス・水道,電気代・ガス代・水道代" },
  { key: "allowance", name: "引当金", section: "販管費", input_type: "manual", is_rate: false, in_pl: false, sort_order: 54 },
  { key: "legal_welfare", name: "法定福利費", section: "販管費", input_type: "manual", is_rate: true, in_pl: true, sort_order: 56 },
  { key: "welfare", name: "厚生費", section: "販管費", input_type: "manual", is_rate: false, in_pl: true, sort_order: 57 },
  { key: "depreciation", name: "減価償却費", section: "販管費", input_type: "fixed", is_rate: true, in_pl: true, sort_order: 58 },
  { key: "rent", name: "家賃", section: "販管費", input_type: "fixed", is_rate: true, in_pl: true, sort_order: 59 },
  { key: "repair", name: "修繕費", section: "販管費", input_type: "manual", is_rate: false, in_pl: true, sort_order: 60 },
  { key: "sanitation", name: "衛生管理費", section: "販管費", input_type: "fixed", is_rate: false, in_pl: true, sort_order: 61 },
  { key: "communication", name: "通信費", section: "販管費", input_type: "fixed", is_rate: false, in_pl: true, sort_order: 62 },
  { key: "supplies", name: "備品消耗品費", section: "販管費", input_type: "manual", is_rate: false, in_pl: true, sort_order: 63, aliases: "消耗品費,備品費" },
  { key: "tax_insurance", name: "保険料", section: "販管費", input_type: "manual", is_rate: false, in_pl: true, sort_order: 64, aliases: "租税公課・保険料,租税公課,保険料" },
  { key: "fee", name: "支払手数料", section: "販管費", input_type: "manual", is_rate: false, in_pl: true, sort_order: 65 },
  { key: "royalty", name: "ロイヤリティ", section: "販管費", input_type: "fixed", is_rate: true, in_pl: true, sort_order: 66 },
  { key: "hq_fee", name: "本部費", section: "販管費", input_type: "fixed", is_rate: true, in_pl: true, sort_order: 67 },
  { key: "voucher", name: "金券費", section: "販管費", input_type: "manual", is_rate: true, in_pl: true, sort_order: 68 },
  { key: "other", name: "その他", section: "販管費", input_type: "manual", is_rate: false, in_pl: true, sort_order: 69 },
  { key: "rd", name: "研究開発費", section: "販管費", input_type: "manual", is_rate: false, in_pl: true, sort_order: 70 },
  { key: "sga_total", name: "販管費計", section: "計", input_type: "calc", is_rate: true, in_pl: true, sort_order: 72 },
  { key: "operating_profit", name: "営業利益", section: "計", input_type: "calc", is_rate: true, in_pl: true, sort_order: 74 },
  { key: "guests", name: "客数", section: "指標", input_type: "auto", is_rate: false, in_pl: true, sort_order: 90 },
  { key: "avg_spend", name: "客単価", section: "指標", input_type: "calc", is_rate: false, in_pl: true, sort_order: 91 },
  { key: "food_inventory", name: "食材在庫金額", section: "指標", input_type: "manual", is_rate: false, in_pl: true, sort_order: 92 },
  { key: "drink_inventory", name: "ドリンク在庫金額", section: "指標", input_type: "manual", is_rate: false, in_pl: true, sort_order: 93 },
  { key: "labor_hours", name: "総労働時間", section: "指標", input_type: "manual", is_rate: false, in_pl: true, sort_order: 94, aliases: "労働時間" },
  { key: "sales_per_hour", name: "人時売上", section: "指標", input_type: "calc", is_rate: false, in_pl: true, sort_order: 95 },
  { key: "fl_cost", name: "FLコスト", section: "指標", input_type: "calc", is_rate: true, in_pl: true, sort_order: 96 },
  { key: "food_cost_rate", name: "食材原価率", section: "指標", input_type: "calc", is_rate: false, in_pl: true, sort_order: 97, aliases: "食材原価率(%),フード原価率", paste_store: true },
  { key: "drink_cost_rate", name: "ドリンク原価率", section: "指標", input_type: "calc", is_rate: false, in_pl: true, sort_order: 98, aliases: "ドリンク原価率(%)", paste_store: true },
  { key: "fl_rate", name: "FLコスト率", section: "指標", input_type: "calc", is_rate: false, in_pl: true, sort_order: 99, aliases: "FLコスト率(%),FL率" },
  { key: "labor_per_hour", name: "時間当たり人件費", section: "指標", input_type: "calc", is_rate: false, in_pl: true, sort_order: 100, aliases: "時間あたり人件費,人時人件費" },
  { key: "business_days", name: "営業日数", section: "指標", input_type: "manual", is_rate: false, in_pl: true, sort_order: 101, aliases: "営業日" },
];

// 販管費計に入る科目（人件費は含めない・計算科目は除く・表に出す科目＋まとめの電気・ガス・水道）
export const SGA_KEYS = PL_ACCOUNTS.filter((a) => a.section === "販管費" && a.input_type !== "calc" && (a.in_pl || a.key === "utilities")).map((a) => a.key);
export const LABOR_KEYS = ["salary", "help_adjust", "parttime_wage", "timee"];

export type PlComputeInput = {
  values: Record<string, number | null | undefined>; // 保存された科目の値（manual/fixed/貼り付け上書き）
  sales?: number | null;        // ダイニー月合計 or 上書き（解決済み）
  guests?: number | null;       // 同上
  foodSales?: number | null;    // 内訳（取れれば）
  drinkSales?: number | null;
  prevCloseInventory?: number | null; // 前月の月末在庫（月初在庫のcalc用）
};

export type PlComputed = Record<string, number | null>;

const num = (v: unknown): number | null =>
  v === null || v === undefined || v === "" || Number.isNaN(Number(v)) ? null : Number(v);
const z = (v: number | null): number => (v == null ? 0 : v);

// PLの全科目の金額を計算して返す（calc科目も確定値で埋める）。
export function computePl(input: PlComputeInput): PlComputed {
  const v = input.values || {};
  const out: PlComputed = {};
  for (const a of PL_ACCOUNTS) out[a.key] = num(v[a.key]);

  const sales = num(input.sales ?? v.sales);
  const guests = num(input.guests ?? v.guests);
  const foodSales = num(input.foodSales ?? v.food_sales);
  const drinkSales = num(input.drinkSales ?? v.drink_sales);
  out.sales = sales;
  out.guests = guests;
  out.food_sales = foodSales;
  out.drink_sales = drinkSales;

  // 原価まわり
  const purchase = num(v.purchase) ?? z(num(v.food_purchase)) + z(num(v.drink_purchase));
  const closeInv = num(v.close_inventory) ?? z(num(v.food_inventory)) + z(num(v.drink_inventory));
  const openInv = num(v.open_inventory) ?? input.prevCloseInventory ?? 0;
  out.purchase = purchase;
  out.close_inventory = closeInv;
  out.open_inventory = openInv;
  const cost = z(openInv) + z(purchase) - z(closeInv);
  out.cost = cost;
  out.gross_profit = sales == null ? null : sales - cost;

  // 人件費
  const laborCost = LABOR_KEYS.reduce((s, k) => s + z(num(v[k])), 0);
  out.labor_cost = laborCost;

  // 販管費計（人件費を含まない）
  const sga = SGA_KEYS.reduce((s, k) => s + z(num(v[k])), 0);
  out.sga_total = sga;

  // 営業利益
  out.operating_profit = sales == null ? null : (sales - cost) - laborCost - sga;

  // 指標
  out.avg_spend = guests && guests > 0 && sales != null ? Math.round(sales / guests) : null;
  const laborHours = num(v.labor_hours);
  out.sales_per_hour = laborHours && laborHours > 0 && sales != null ? Math.round(sales / laborHours) : null;
  out.labor_per_hour = laborHours && laborHours > 0 ? Math.round(laborCost / laborHours) : null;
  out.fl_cost = cost + laborCost;
  out.fl_rate = sales && sales > 0 ? (cost + laborCost) / sales : null;

  // 食材/ドリンク原価率：貼り付け値があればそれ、無ければ式で計算（月初在庫は含めない）
  out.food_cost_rate =
    num(v.food_cost_rate) ??
    (foodSales && foodSales > 0 ? (z(num(v.food_purchase)) - z(num(v.food_inventory))) / foodSales : null);
  out.drink_cost_rate =
    num(v.drink_cost_rate) ??
    (drinkSales && drinkSales > 0 ? (z(num(v.drink_purchase)) - z(num(v.drink_inventory))) / drinkSales : null);

  return out;
}

// その月の月末在庫（貼り付けの合計 → 食材＋ドリンク）。何も無ければ null。次の月の月初在庫に使う。
export function closeInventoryOf(v: Record<string, number | null | undefined>): number | null {
  const c = num(v.close_inventory);
  if (c != null) return c;
  const f = num(v.food_inventory), d = num(v.drink_inventory);
  return f == null && d == null ? null : z(f) + z(d);
}

// 売上・客数をどこから取るか：ダイニーに1日でもあればダイニー。ただし sales_source='manual'（取り込みが月の途中までの月）は帳票の上書き値。
export function resolveSales(
  daily: { sales: number | null; guests: number | null; has: boolean } | null | undefined,
  st: { sales_override: number | null; guests_override: number | null; sales_source?: string | null } | null | undefined,
): { sales: number | null; guests: number | null; source: "daily" | "manual" | "none" } {
  const manual = st?.sales_source === "manual" || !daily?.has;
  if (!manual && daily) return { sales: daily.sales, guests: daily.guests, source: "daily" };
  const sales = st?.sales_override != null ? Number(st.sales_override) : null;
  const guests = st?.guests_override != null ? Number(st.guests_override) : null;
  if (sales == null && guests == null && daily?.has) return { sales: daily.sales, guests: daily.guests, source: "daily" };
  return { sales, guests, source: sales == null && guests == null ? "none" : "manual" };
}

// 売上比（%）。is_rate 科目の表示用。売上が0/無しなら null。
export function rateOfSales(amount: number | null, sales: number | null): number | null {
  if (amount == null || !sales || sales === 0) return null;
  return amount / sales;
}

// ------------------------------------------------------------------
// Excel 貼り付けの解析（行番号でなく科目名で照合）
// ------------------------------------------------------------------
const toHalfWidth = (s: string) =>
  s.replace(/[！-～]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0)).replace(/　/g, " ");

// 科目名の正規化：全角→半角・空白除去・（%）除去・小文字化
export function normName(s: string): string {
  return toHalfWidth(s || "")
    .replace(/[\s]/g, "")
    .replace(/\(%\)/g, "")
    .replace(/（%）/g, "")
    .toLowerCase();
}

// 値の正規化：カンマ・円・名・h・日・%を除去。▲△- はマイナス。% は率(/100)。
export function parseNumberCell(raw: string): { value: number; isRate: boolean } | null {
  if (raw == null) return null;
  let s = toHalfWidth(String(raw)).trim();
  if (s === "" || s === "—" || s === "-") return null;
  const isRate = /%/.test(s);
  let neg = false;
  if (/^[▲△-]/.test(s)) neg = true;
  s = s.replace(/[▲△]/g, "").replace(/[,，]/g, "").replace(/[円名日hH%\s]/g, "").replace(/^-/, "");
  if (s === "" || Number.isNaN(Number(s))) return null;
  let value = Number(s);
  if (neg) value = -value;
  if (isRate) value = value / 100;
  return { value, isRate };
}

export type PlParseResult = {
  storeHint: string | null;   // 1行目から読んだ店名
  monthHint: string | null;   // 1行目から読んだ月（YYYY-MM）
  matched: Record<string, number>; // key -> 値（貼り付けで取れた値）
  unmatched: string[];        // 照合できなかった科目名
};

// A1〜D50 のタブ区切りテキストを解析。accounts は科目マスタ（名前＋別名で照合）。
// extraAliases は会社ごとの「読みかえの表」(pl_account_alias)。科目マスタの別名より優先する。
export function parsePlPaste(text: string, accounts: PlAccount[] = PL_ACCOUNTS, extraAliases: { alias: string; account_key: string }[] = []): PlParseResult {
  const byName = new Map<string, string>(); // normName -> key
  for (const a of accounts) {
    byName.set(normName(a.name), a.key);
    for (const al of (a.aliases || "").split(",").map((x) => x.trim()).filter(Boolean)) {
      byName.set(normName(al), a.key);
    }
  }
  for (const x of extraAliases) if (x.alias?.trim()) byName.set(normName(x.alias), x.account_key);
  const lines = (text || "").replace(/\r/g, "").split("\n");
  const matched: Record<string, number> = {};
  const unmatched: string[] = [];
  let storeHint: string | null = null;
  let monthHint: string | null = null;

  lines.forEach((line, idx) => {
    const cells = line.split("\t");
    const nonEmpty = cells.map((c) => c.trim()).filter((c) => c !== "");
    if (nonEmpty.length === 0) return;

    if (idx === 0) {
      // 例「3月 yellow渋谷」から月・店名
      const head = toHalfWidth(nonEmpty.join(" "));
      const m = head.match(/(\d{1,2})\s*月/);
      if (m) monthHint = String(m[1]).padStart(2, "0");
      const sm = head.match(/(yellow[^\s0-9]*|Yellow[^\s0-9]*)/);
      if (sm) storeHint = sm[1];
    }

    const nameRaw = nonEmpty[0];
    // 右側で最初に数値として読めるセル
    let valCell: { value: number; isRate: boolean } | null = null;
    for (let i = 1; i < cells.length; i++) {
      const pn = parseNumberCell(cells[i]);
      if (pn) { valCell = pn; break; }
    }
    if (valCell == null) return; // 見出し行など
    const key = byName.get(normName(nameRaw));
    if (!key) { unmatched.push(nameRaw); return; }
    matched[key] = valCell.value;
  });

  return { storeHint, monthHint, matched, unmatched };
}

// 貼り付け結果から、保存する科目の値（manual/fixed と paste_store の calc科目だけ）を作る。
export function pasteValuesToSave(matched: Record<string, number>, accounts: PlAccount[] = PL_ACCOUNTS): { key: string; amount: number }[] {
  const keep = new Set(accounts.filter((a) => a.input_type === "manual" || a.input_type === "fixed" || a.paste_store).map((a) => a.key));
  return Object.entries(matched)
    .filter(([k]) => keep.has(k))
    .map(([key, amount]) => ({ key, amount }));
}
