// 本部「予算管理」のデータ読み込み（サーバー専用）。予算は既存 store_budget を流用。
import type { SupabaseClient } from "@supabase/supabase-js";
import { monthStart, jstDate } from "@/lib/store-page";
import { computePl, closeInventoryOf, resolveSales } from "@/lib/pl";
import { fetchAllRows } from "@/lib/fetch-all";

function addMonth(ms: string, n: number): string {
  const [y, m] = ms.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 10);
}
function monthRangeEnd(ms: string): string { return addMonth(ms, 1); }

export type BudgetDb = { store_id: string; sales_budget: number | null; operating_profit_budget: number | null; cost_budget: number | null; labor_budget: number | null; budget_cost_rate: number | null; guests_budget: number | null; avg_spend_budget: number | null; guests_mode: string | null };
export type BudgetRow = {
  store_id: string; name: string; area_id: string | null; canEdit: boolean;
  sales: number | null; profit: number | null; guests: number | null; avgSpend: number | null; guestsMode: "by_aov" | "by_guests";
  costRate: number | null; laborRate: number | null; // ％（0〜100）で入力
  costAmt: number | null; laborAmt: number | null;   // 保存してある原価・人件費の金額（「変更あり」をサーバーと同じ金額で比べる）
  dailyStatus: "未設定" | "設定済み" | "手直しあり";
  editedDays: number;   // 手で直した日の数（休みは closedDays）
  closedDays: number;   // 手で休みにした日の数（定休日は ruleClosedDays）
  ruleClosedDays: number; // 定休日の数
  lastYearSales: number | null; lastYearAvgSpend: number | null;
  prevSales: number | null; prevProfit: number | null; prevGuests: number | null; prevAvgSpend: number | null;
  prevCostRate: number | null; prevLaborRate: number | null;
};
const ratePct = (amt: number | null | undefined, sales: number | null | undefined) =>
  amt != null && sales != null && sales !== 0 ? (Number(amt) / Number(sales)) * 100 : null;

// 保存してある1店の予算 → 入力表の数字（loadBudgetAdmin と保存のあとの返事で同じ形にする）
export type BudgetSaved = Pick<BudgetRow, "store_id" | "sales" | "profit" | "guests" | "avgSpend" | "guestsMode" | "costRate" | "laborRate" | "costAmt" | "laborAmt">;
export function budgetSavedOf(storeId: string, b: BudgetDb | undefined): BudgetSaved {
  return {
    store_id: storeId,
    // numeric は文字列で来ることがあるので数にそろえる
    sales: b?.sales_budget != null ? Number(b.sales_budget) : null, profit: b?.operating_profit_budget != null ? Number(b.operating_profit_budget) : null,
    guests: b?.guests_budget != null ? Number(b.guests_budget) : null,
    avgSpend: b?.avg_spend_budget != null ? Number(b.avg_spend_budget) : null,
    guestsMode: b?.guests_mode === "by_guests" ? "by_guests" : "by_aov",
    costRate: b?.budget_cost_rate != null ? Number(b.budget_cost_rate) * 100 : null,
    laborRate: ratePct(b?.labor_budget, b?.sales_budget),
    costAmt: b?.cost_budget != null ? Number(b.cost_budget) : null, laborAmt: b?.labor_budget != null ? Number(b.labor_budget) : null,
  };
}

export const SEL = "store_id, sales_budget, operating_profit_budget, cost_budget, labor_budget, budget_cost_rate, guests_budget, avg_spend_budget, guests_mode";

export async function loadBudgetAdmin(supabase: SupabaseClient, month: string): Promise<{ rows: BudgetRow[]; areas: { id: string; name: string }[] }> {
  const ms = monthStart(month);
  const prev = addMonth(ms, -1);
  const lyMs = addMonth(ms, -12);
  const [{ data: storesData }, { data: areasData }, { data: bud }, { data: prevBud }, { data: daily }, { data: ly }, { data: editable }] = await Promise.all([
    supabase.from("stores").select("id, name, area_id, operation_type, status").eq("operation_type", "direct").order("store_code"),
    supabase.from("areas").select("id, name").order("name"),
    supabase.from("store_budget").select(SEL).eq("month", ms),
    supabase.from("store_budget").select(SEL).eq("month", prev),
    // 全店×1か月の日ごとの行は1000行をこえうる → 1000行ずつ全部読む（切れて数字が欠けないように）
    fetchAllRows((f, t) => supabase.from("store_budget_daily").select("store_id, is_edited, is_closed, closed_by_rule").gte("business_date", ms).lt("business_date", monthRangeEnd(ms)).order("store_id").order("business_date").order("id").range(f, t)).then((data) => ({ data })),
    fetchAllRows((f, t) => supabase.from("store_daily_sales").select("store_id, net_sales, guests").gte("business_date", lyMs).lt("business_date", monthRangeEnd(lyMs)).order("store_id").order("business_date").order("id").range(f, t)).then((data) => ({ data })),
    supabase.rpc("stores_i_can_edit_budget"),  // 店ごとに can_edit_budget を呼ばず1回で
  ]);
  const stores = (storesData ?? []) as { id: string; name: string; area_id: string | null; status: string }[];
  const editableIds = new Set(((editable ?? []) as { id: string }[]).map((e) => e.id));
  const budMap = new Map(((bud ?? []) as BudgetDb[]).map((b) => [b.store_id, b]));
  const prevMap = new Map(((prevBud ?? []) as BudgetDb[]).map((b) => [b.store_id, b]));
  const dailyByStore = new Map<string, { any: boolean; edited: number; closed: number; rule: number }>();
  for (const d of (daily ?? []) as { store_id: string; is_edited: boolean; is_closed: boolean; closed_by_rule: boolean }[]) {
    const e = dailyByStore.get(d.store_id) ?? { any: false, edited: 0, closed: 0, rule: 0 };
    e.any = true; if (d.is_closed && d.closed_by_rule) e.rule++; else if (d.is_closed) e.closed++; else if (d.is_edited) e.edited++; dailyByStore.set(d.store_id, e);
  }
  const lyByStore = new Map<string, number>();
  const lyGuestsByStore = new Map<string, number>();
  for (const r of (ly ?? []) as { store_id: string; net_sales: number; guests: number | null }[]) {
    lyByStore.set(r.store_id, (lyByStore.get(r.store_id) ?? 0) + (Number(r.net_sales) || 0));
    lyGuestsByStore.set(r.store_id, (lyGuestsByStore.get(r.store_id) ?? 0) + (Number(r.guests) || 0));
  }

  const rows: BudgetRow[] = [];
  for (const s of stores) {
    if (s.status === "closed") continue;
    const b = budMap.get(s.id);
    const pb = prevMap.get(s.id);
    const dl = dailyByStore.get(s.id);
    const lyS = lyByStore.has(s.id) ? lyByStore.get(s.id)! : null;
    const lyG = lyGuestsByStore.get(s.id) ?? 0;
    rows.push({
      ...budgetSavedOf(s.id, b), name: s.name, area_id: s.area_id, canEdit: editableIds.has(s.id),
      dailyStatus: !dl?.any ? "未設定" : dl.edited + dl.closed > 0 ? "手直しあり" : "設定済み",
      editedDays: dl?.edited ?? 0, closedDays: dl?.closed ?? 0, ruleClosedDays: dl?.rule ?? 0,
      lastYearSales: lyS, lastYearAvgSpend: lyS != null && lyG > 0 ? Math.round(lyS / lyG) : null,
      prevSales: pb?.sales_budget ?? null, prevProfit: pb?.operating_profit_budget ?? null, prevGuests: pb?.guests_budget ?? null,
      prevAvgSpend: pb?.avg_spend_budget != null ? Number(pb.avg_spend_budget) : null,
      prevCostRate: pb?.budget_cost_rate != null ? Number(pb.budget_cost_rate) * 100 : null,
      prevLaborRate: ratePct(pb?.labor_budget, pb?.sales_budget),
    });
  }
  return { rows, areas: (areasData ?? []) as { id: string; name: string }[] };
}

// 全社予実（会社全体・店別）。予算＝全店合計、実績＝ダイニー(売上)＋PL(原価/人件費/利益)。
//  売上は「月の予算」と「実績がある日までの日割り予算」（store_budget_daily の合計）の両方を持ち、達成率は日割りでくらべる
//  （店舗ページの着地予想 store_sales_forecast と同じ数え方。月が終わると両方同じ数字）。
//  原価・人件費・利益は PL が月まとめなので月の予算のまま。店ごとの PL も1回でまとめて取る（店の数だけ往復しない）。
export type PvA = { budget: number | null; actual: number | null; budgetToDate?: number | null };
export type CompanyPvaStore = { store_id: string; name: string; sales: PvA; cost: PvA; labor: PvA; profit: PvA; hasPl: boolean; throughDate: string | null };
export type CompanyPva = {
  total: { sales: PvA; cost: PvA; labor: PvA; profit: PvA };
  stores: CompanyPvaStore[];
};

export async function loadCompanyPva(supabase: SupabaseClient, month: string): Promise<CompanyPva> {
  const ms = monthStart(month);
  const me = addMonth(ms, 1);
  const today = jstDate();
  const [{ data: storesData }, { data: bud }, { data: sales }, { data: daily }, { data: sts }] = await Promise.all([
    supabase.from("stores").select("id, name, operation_type, status").eq("operation_type", "direct").order("store_code"),
    supabase.from("store_budget").select(SEL).eq("month", ms),
    fetchAllRows((f, t) => supabase.from("store_daily_sales").select("store_id, business_date, net_sales, guests").gte("business_date", ms).lt("business_date", me).order("store_id").order("business_date").order("id").range(f, t)).then((data) => ({ data })),
    fetchAllRows((f, t) => supabase.from("store_budget_daily").select("store_id, business_date, amount").gte("business_date", ms).lt("business_date", me).order("store_id").order("business_date").order("id").range(f, t)).then((data) => ({ data })),
    supabase.from("pl_statement").select("id, store_id, month, status, sales_override, guests_override, sales_source").in("month", [ms, addMonth(ms, -1)]),
  ]);
  type St = { id: string; store_id: string; month: string; sales_override: number | null; guests_override: number | null; sales_source: string | null };
  const allSts = (sts ?? []) as St[];
  const statements = allSts.filter((x) => x.month === ms);
  const prevStMap = new Map(allSts.filter((x) => x.month !== ms).map((x) => [x.store_id, x]));
  const { data: lines } = allSts.length
    ? { data: await fetchAllRows((f, t) => supabase.from("pl_line").select("statement_id, account_key, amount").in("statement_id", allSts.map((x) => x.id)).order("statement_id").order("account_key").range(f, t)) }
    : { data: [] };
  const linesBy = new Map<string, Record<string, number | null>>();
  for (const l of (lines ?? []) as { statement_id: string; account_key: string; amount: number }[]) {
    const m = linesBy.get(l.statement_id) ?? {}; m[l.account_key] = l.amount; linesBy.set(l.statement_id, m);
  }
  const stMap = new Map(statements.map((x) => [x.store_id, x]));
  const stores = ((storesData ?? []) as { id: string; name: string; status: string }[]).filter((s) => s.status !== "closed");
  const budMap = new Map(((bud ?? []) as BudgetDb[]).map((b) => [b.store_id, b]));
  type Day = { store_id: string; business_date: string; net_sales: number | null; guests: number | null };
  const salesBy = new Map<string, Day[]>();
  for (const r of (sales ?? []) as Day[]) salesBy.set(r.store_id, [...(salesBy.get(r.store_id) ?? []), r]);
  const dailyBy = new Map<string, { business_date: string; amount: number }[]>();
  for (const r of (daily ?? []) as { store_id: string; business_date: string; amount: number }[]) dailyBy.set(r.store_id, [...(dailyBy.get(r.store_id) ?? []), r]);
  const monthOver = me <= today;   // 過ぎた月

  const rows: CompanyPvaStore[] = [];
  for (const s of stores) {
    const b = budMap.get(s.id);
    const days = salesBy.get(s.id) ?? [];
    const withSales = days.filter((d) => d.net_sales != null && d.business_date <= today);
    const actualSales = days.length ? days.reduce((a, d) => a + (Number(d.net_sales) || 0), 0) : null;
    // 実績がある日まで（過ぎた月は月末まで）
    const through = monthOver ? addDays(me, -1) : withSales.length ? withSales.map((d) => d.business_date).sort().at(-1)! : null;
    const dl = dailyBy.get(s.id) ?? [];
    const budgetToDate = through ? dl.filter((d) => d.business_date <= through).reduce((a, d) => a + (Number(d.amount) || 0), 0) : (dl.length ? 0 : null);
    // PL（月）：売上・客数はダイニーが1日でもあればダイニー
    const st = stMap.get(s.id);
    const resolved = st ? resolveSales({ sales: actualSales, guests: days.reduce((a, d) => a + (Number(d.guests) || 0), 0), has: days.length > 0 }, st) : null;
    const prevSt = prevStMap.get(s.id);
    const pl = st && resolved ? computePl({
      values: linesBy.get(st.id) ?? {},
      sales: resolved.sales,
      guests: resolved.guests,
      prevCloseInventory: prevSt ? closeInventoryOf(linesBy.get(prevSt.id) ?? {}) : null,
    }) : null;
    const hasPl = pl != null;
    const rateOf = (v: number | null | undefined) => (pl && v != null && pl.sales ? v / pl.sales : null);
    const costRate = rateOf(pl?.cost), laborRate = rateOf(pl?.labor_cost);
    rows.push({
      store_id: s.id, name: s.name, hasPl, throughDate: through,
      sales: { budget: b?.sales_budget ?? null, actual: actualSales, budgetToDate: dl.length ? budgetToDate : null },
      cost: { budget: b?.cost_budget ?? null, actual: costRate != null && actualSales != null ? Math.round(costRate * actualSales) : null },
      labor: { budget: b?.labor_budget ?? null, actual: laborRate != null && actualSales != null ? Math.round(laborRate * actualSales) : null },
      profit: { budget: b?.operating_profit_budget ?? null, actual: hasPl ? pl!.operating_profit ?? null : null },
    });
  }
  const sum = (f: (r: CompanyPvaStore) => PvA, k: "budget" | "actual" | "budgetToDate") => {
    const vals = rows.map((r) => f(r)[k]).filter((v): v is number => v != null);
    return vals.length ? vals.reduce((a, b) => a + b, 0) : null;
  };
  const tot = (f: (r: CompanyPvaStore) => PvA): PvA => ({ budget: sum(f, "budget"), actual: sum(f, "actual"), budgetToDate: sum(f, "budgetToDate") });
  return {
    total: { sales: tot((r) => r.sales), cost: tot((r) => r.cost), labor: tot((r) => r.labor), profit: tot((r) => r.profit) },
    stores: rows,
  };
}
function addDays(ymd: string, n: number): string {
  return new Date(new Date(ymd + "T00:00:00Z").getTime() + n * 86400000).toISOString().slice(0, 10);
}

// 年間ビュー：縦＝店舗、横＝月（1〜12月）。各セルに予算の各項目。
export type YearCell = { sales: number | null; cost: number | null; labor: number | null; profit: number | null };
export type BudgetYear = { year: number; stores: { id: string; name: string }[]; data: Record<string, Record<number, YearCell>> };

export async function loadBudgetYear(supabase: SupabaseClient, year: number): Promise<BudgetYear> {
  const start = `${year}-01-01`;
  const end = `${year + 1}-01-01`;
  const [{ data: storesData }, { data: bud }] = await Promise.all([
    supabase.from("stores").select("id, name, operation_type, status").eq("operation_type", "direct").order("store_code"),
    fetchAllRows((f, t) => supabase.from("store_budget").select(SEL + ", month").gte("month", start).lt("month", end).order("store_id").order("month").order("id").range(f, t)).then((data) => ({ data })),
  ]);
  const stores = ((storesData ?? []) as { id: string; name: string; status: string }[]).filter((s) => s.status !== "closed").map((s) => ({ id: s.id, name: s.name }));
  const data: Record<string, Record<number, YearCell>> = {};
  for (const b of (bud ?? []) as unknown as (BudgetDb & { month: string })[]) {
    const m = Number(b.month.slice(5, 7));
    (data[b.store_id] ??= {})[m] = { sales: b.sales_budget ?? null, cost: b.cost_budget ?? null, labor: b.labor_budget ?? null, profit: b.operating_profit_budget ?? null };
  }
  return { year, stores, data };
}

export type BudgetChange = { store_id: string; storeName: string; month: string; field: string; old_value: number | null; new_value: number | null; changed_at: string };
export async function loadBudgetChangeLog(supabase: SupabaseClient, limit = 50): Promise<BudgetChange[]> {
  const { data } = await supabase.from("budget_change_log").select("store_id, month, field, old_value, new_value, changed_at").order("changed_at", { ascending: false }).limit(limit);
  const rows = (data ?? []) as { store_id: string; month: string; field: string; old_value: number | null; new_value: number | null; changed_at: string }[];
  const ids = [...new Set(rows.map((r) => r.store_id))];
  const nameMap = new Map<string, string>();
  if (ids.length) {
    const { data: st } = await supabase.from("stores").select("id, name").in("id", ids);
    for (const s of (st ?? []) as { id: string; name: string }[]) nameMap.set(s.id, s.name);
  }
  return rows.map((r) => ({ ...r, storeName: nameMap.get(r.store_id) ?? "—" }));
}
