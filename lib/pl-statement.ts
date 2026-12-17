// PL帳票（店×月）の3列（前年実績／前月実績／当月実績）を組み立てるサーバーヘルパ。
// 売上・客数はダイニー優先（store_daily_sales 月合計）、無ければ pl_statement の上書き値。
// 総労働時間は「手入力/Excel(pl_line) → 実績(打刻 actual_hours) → 予定(シフト labor_hours)」の順。
import type { SupabaseClient } from "@supabase/supabase-js";
import { computePl, PL_ACCOUNTS, type PlComputed } from "@/lib/pl";

export type LaborSource = "excel" | "actual" | "plan" | "none";
export type PlColumn = {
  month: string;                 // YYYY-MM-01
  computed: PlComputed;
  sales: number | null;
  guests: number | null;
  status: "draft" | "confirmed" | null;
  laborSource: LaborSource;      // 総労働時間をどこから取ったか
  planHours: number | null;      // 予定（シフト）合計
  actualHours: number | null;    // 実績（打刻）合計
  salesYoY: number | null;       // 売上の前年同月比（例 1.247）
  guestsDiff: number | null;     // 客数の前年同月差
  avgSpendDiff: number | null;   // 客単価の前年同月差
};
export type PlStatementData = { cur: PlColumn; prev: PlColumn; prevYear: PlColumn };

export function monthShift(ms: string, n: number): string {
  const d = new Date(ms + "T00:00:00Z");
  d.setUTCMonth(d.getUTCMonth() + n);
  return d.toISOString().slice(0, 8) + "01";
}
const monthEnd = (ms: string) => { const d = new Date(monthShift(ms, 1) + "T00:00:00Z"); d.setUTCDate(0); return d.toISOString().slice(0, 10); };
const z = (v: number | null) => (v == null ? 0 : v);

export async function buildPlStatement(supabase: SupabaseClient, storeId: string, month: string): Promise<PlStatementData> {
  const cur = month, prev = monthShift(month, -1), prevYear = monthShift(month, -12);
  // 月次売上・客数に必要な月（各列＋その前年）
  const needMonths = [cur, prev, prevYear, monthShift(prev, -12), monthShift(prevYear, -12)];
  const lo = needMonths.reduce((a, b) => (a < b ? a : b));
  const dailyLo = lo, dailyHi = monthEnd(cur);

  // 日次売上（範囲まとめて）→ 月合計
  const { data: daily } = await supabase.from("store_daily_sales")
    .select("business_date, net_sales, guests").eq("store_id", storeId)
    .gte("business_date", dailyLo).lte("business_date", dailyHi);
  const dailyByMonth = new Map<string, { sales: number; guests: number; has: boolean }>();
  for (const r of (daily ?? []) as { business_date: string; net_sales: number | null; guests: number | null }[]) {
    const mk = r.business_date.slice(0, 8) + "01";
    const e = dailyByMonth.get(mk) ?? { sales: 0, guests: 0, has: false };
    if (r.net_sales != null) { e.sales += Number(r.net_sales); e.has = true; }
    if (r.guests != null) e.guests += Number(r.guests);
    dailyByMonth.set(mk, e);
  }

  // pl_statement + pl_line（各列＋open_inventory用に前月ぶん）
  const stMonths = [...new Set([cur, prev, prevYear, monthShift(cur, -1), monthShift(prev, -1), monthShift(prevYear, -1)])];
  const { data: stmts } = await supabase.from("pl_statement")
    .select("id, month, status, sales_override, guests_override").eq("store_id", storeId).in("month", stMonths);
  const stmtRows = (stmts ?? []) as { id: string; month: string; status: "draft" | "confirmed"; sales_override: number | null; guests_override: number | null }[];
  const ids = stmtRows.map((s) => s.id);
  const { data: lines } = ids.length
    ? await supabase.from("pl_line").select("statement_id, account_key, amount").in("statement_id", ids)
    : { data: [] as { statement_id: string; account_key: string; amount: number }[] };
  const linesByStmt = new Map<string, Record<string, number>>();
  for (const l of (lines ?? []) as { statement_id: string; account_key: string; amount: number }[]) {
    const m = linesByStmt.get(l.statement_id) ?? {};
    m[l.account_key] = Number(l.amount);
    linesByStmt.set(l.statement_id, m);
  }
  const stmtByMonth = new Map(stmtRows.map((s) => [s.month, s]));
  const valuesOf = (m: string): Record<string, number> => { const s = stmtByMonth.get(m); return s ? linesByStmt.get(s.id) ?? {} : {}; };

  // 労働時間（店×日）：月ごとの 予定(labor_hours)・実績(actual_hours) 合計
  const { data: sld } = await supabase.from("store_labor_daily")
    .select("business_date, labor_hours, actual_hours, timee_cost").eq("store_id", storeId)
    .gte("business_date", dailyLo).lte("business_date", dailyHi);
  const laborByMonth = new Map<string, { plan: number | null; actual: number | null; timee: number | null }>();
  for (const r of (sld ?? []) as { business_date: string; labor_hours: number | null; actual_hours: number | null; timee_cost: number | null }[]) {
    const mk = r.business_date.slice(0, 8) + "01";
    const e = laborByMonth.get(mk) ?? { plan: null, actual: null, timee: null };
    if (r.labor_hours != null) e.plan = z(e.plan) + Number(r.labor_hours);
    if (r.actual_hours != null) e.actual = z(e.actual) + Number(r.actual_hours);
    if (r.timee_cost != null) e.timee = z(e.timee) + Number(r.timee_cost);
    laborByMonth.set(mk, e);
  }

  const salesOf = (m: string): number | null => {
    const d = dailyByMonth.get(m);
    if (d?.has) return d.sales;
    const s = stmtByMonth.get(m); return s?.sales_override != null ? Number(s.sales_override) : null;
  };
  const guestsOf = (m: string): number | null => {
    const d = dailyByMonth.get(m);
    if (d?.has) return d.guests;
    const s = stmtByMonth.get(m); return s?.guests_override != null ? Number(s.guests_override) : null;
  };

  function col(m: string): PlColumn {
    const vals = { ...valuesOf(m) };
    const sales = salesOf(m), guests = guestsOf(m);
    // 総労働時間：Excel/手入力(pl_line) → 実績(打刻) → 予定(シフト)
    const lab = laborByMonth.get(m) ?? { plan: null, actual: null, timee: null };
    // タイミー費：手入力(pl_line)があれば優先、無ければシミュの日別合計を参考に
    if (vals.timee == null && lab.timee != null) vals.timee = Math.round(lab.timee);
    const excelHours = vals.labor_hours != null ? Number(vals.labor_hours) : null;
    let laborSource: LaborSource = "none";
    let usedHours: number | null = null;
    if (excelHours != null && excelHours > 0) { usedHours = excelHours; laborSource = "excel"; }
    else if (lab.actual != null && lab.actual > 0) { usedHours = Math.round(lab.actual * 100) / 100; laborSource = "actual"; }
    else if (lab.plan != null && lab.plan > 0) { usedHours = Math.round(lab.plan * 100) / 100; laborSource = "plan"; }
    if (usedHours != null) vals.labor_hours = usedHours;
    const prevClose = valuesOf(monthShift(m, -1)).close_inventory ?? null;
    const computed = computePl({ values: vals, sales, guests, foodSales: vals.food_sales ?? null, drinkSales: vals.drink_sales ?? null, prevCloseInventory: prevClose });
    const s = stmtByMonth.get(m);
    const yrSales = salesOf(monthShift(m, -12));
    const yrGuests = guestsOf(monthShift(m, -12));
    const yrAvg = yrGuests && yrGuests > 0 && yrSales != null ? Math.round(yrSales / yrGuests) : null;
    return {
      month: m, computed, sales, guests, status: s?.status ?? null,
      laborSource, planHours: lab.plan, actualHours: lab.actual,
      salesYoY: sales != null && yrSales && yrSales > 0 ? sales / yrSales : null,
      guestsDiff: guests != null && yrGuests != null ? guests - yrGuests : null,
      avgSpendDiff: computed.avg_spend != null && yrAvg != null ? computed.avg_spend - yrAvg : null,
    };
  }

  return { cur: col(cur), prev: col(prev), prevYear: col(prevYear) };
}

// 帳票の表示順（見本の並び）。区分合計は band。％は is_rate（売上比）。売上は前年同月比(カッコ)。
export const PL_MAIN_ORDER: { key: string; band?: boolean; indent?: boolean }[] = [
  { key: "sales", band: true },
  { key: "cost", band: true }, { key: "open_inventory", indent: true }, { key: "purchase", indent: true }, { key: "close_inventory", indent: true },
  { key: "gross_profit", band: true },
  { key: "labor_cost", band: true }, { key: "salary", indent: true }, { key: "help_adjust", indent: true }, { key: "parttime_wage", indent: true }, { key: "timee", indent: true },
  { key: "transport" }, { key: "advertising" }, { key: "recruiting_cost" }, { key: "electricity" }, { key: "gas" }, { key: "water" },
  { key: "legal_welfare" }, { key: "welfare" }, { key: "depreciation" }, { key: "rent" }, { key: "repair" }, { key: "sanitation" },
  { key: "communication" }, { key: "supplies" }, { key: "tax_insurance" }, { key: "fee" }, { key: "royalty" }, { key: "hq_fee" },
  { key: "voucher" }, { key: "other" }, { key: "rd" },
  { key: "sga_total", band: true }, { key: "operating_profit", band: true },
];
// 下の表（指標）。guests/avg_spend は「差」列、在庫は独自%、総労働/人時/FLコスト。
export const PL_BOTTOM_ORDER = ["guests", "avg_spend", "food_inventory", "drink_inventory", "labor_hours", "sales_per_hour", "fl_cost"];

export const ACC_BY_KEY = new Map(PL_ACCOUNTS.map((a) => [a.key, a]));

// 全店合計の1列を作る：金額は合算、客単価・人時売上・時間当たり人件費・率は合算後に計算し直す。
const PER_UNIT = new Set(["avg_spend", "sales_per_hour", "labor_per_hour", "food_cost_rate", "drink_cost_rate", "fl_rate"]);
export function aggregateColumn(cols: PlColumn[], month: string): PlColumn {
  const sum = (f: (c: PlColumn) => number | null) => { let any = false, s = 0; for (const c of cols) { const v = f(c); if (v != null) { any = true; s += v; } } return any ? s : null; };
  const sales = sum((c) => c.sales), guests = sum((c) => c.guests);
  const computed: PlComputed = {};
  for (const a of PL_ACCOUNTS) computed[a.key] = PER_UNIT.has(a.key) ? null : sum((c) => c.computed[a.key] ?? null);
  const hours = computed.labor_hours;
  computed.avg_spend = guests && guests > 0 && sales != null ? Math.round(sales / guests) : null;
  computed.sales_per_hour = hours && hours > 0 && sales != null ? Math.round(sales / hours) : null;
  computed.labor_per_hour = hours && hours > 0 ? Math.round(z(computed.labor_cost) / hours) : null;
  computed.fl_rate = sales && sales > 0 ? z(computed.fl_cost) / sales : null;
  return {
    month, computed, sales, guests, status: null, laborSource: "none",
    planHours: sum((c) => c.planHours), actualHours: sum((c) => c.actualHours),
    salesYoY: null, guestsDiff: null, avgSpendDiff: null,
  };
}
// 3列まとめて全店合算（売上前年比・客数差は合算どうしで計算）
export function aggregateStatement(list: PlStatementData[], month: string): PlStatementData {
  const cur = aggregateColumn(list.map((d) => d.cur), month);
  const prev = aggregateColumn(list.map((d) => d.prev), monthShift(month, -1));
  const prevYear = aggregateColumn(list.map((d) => d.prevYear), monthShift(month, -12));
  const yoy = (a: PlColumn, b: PlColumn) => (a.sales != null && b.sales && b.sales > 0 ? a.sales / b.sales : null);
  cur.salesYoY = yoy(cur, prevYear);
  cur.guestsDiff = cur.guests != null && prevYear.guests != null ? cur.guests - prevYear.guests : null;
  cur.avgSpendDiff = cur.computed.avg_spend != null && prevYear.computed.avg_spend != null ? cur.computed.avg_spend - prevYear.computed.avg_spend : null;
  prev.salesYoY = null; // 前月列は各店の前年同月比の合算が定義しづらいので省略
  return { cur, prev, prevYear };
}
