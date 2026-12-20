// 本部「予算管理」のデータ読み込み（サーバー専用）。予算は既存 store_budget を流用。
import type { SupabaseClient } from "@supabase/supabase-js";
import { monthStart, loadPlQuick } from "@/lib/store-page";

function addMonth(ms: string, n: number): string {
  const [y, m] = ms.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 10);
}
function monthRangeEnd(ms: string): string { return addMonth(ms, 1); }

type BudgetDb = { store_id: string; sales_budget: number | null; operating_profit_budget: number | null; cost_budget: number | null; labor_budget: number | null; budget_cost_rate: number | null; guests_budget: number | null; avg_spend_budget: number | null; guests_mode: string | null };
export type BudgetRow = {
  store_id: string; name: string; area_id: string | null; canEdit: boolean;
  sales: number | null; profit: number | null; guests: number | null; avgSpend: number | null; guestsMode: "by_aov" | "by_guests";
  costRate: number | null; laborRate: number | null; // ％（0〜100）で入力
  dailyStatus: "未設定" | "設定済み" | "手直しあり";
  editedDays: number;   // 手で直した日・休みの日の数
  lastYearSales: number | null; lastYearAvgSpend: number | null;
  prevSales: number | null; prevProfit: number | null; prevGuests: number | null; prevAvgSpend: number | null;
  prevCostRate: number | null; prevLaborRate: number | null;
};
const ratePct = (amt: number | null | undefined, sales: number | null | undefined) =>
  amt != null && sales != null && sales !== 0 ? (Number(amt) / Number(sales)) * 100 : null;

const SEL = "store_id, sales_budget, operating_profit_budget, cost_budget, labor_budget, budget_cost_rate, guests_budget, avg_spend_budget, guests_mode";

export async function loadBudgetAdmin(supabase: SupabaseClient, month: string): Promise<{ rows: BudgetRow[]; areas: { id: string; name: string }[] }> {
  const ms = monthStart(month);
  const prev = addMonth(ms, -1);
  const lyMs = addMonth(ms, -12);
  const [{ data: storesData }, { data: areasData }, { data: bud }, { data: prevBud }, { data: daily }, { data: ly }] = await Promise.all([
    supabase.from("stores").select("id, name, area_id, operation_type, status").eq("operation_type", "direct").order("store_code"),
    supabase.from("areas").select("id, name").order("name"),
    supabase.from("store_budget").select(SEL).eq("month", ms),
    supabase.from("store_budget").select(SEL).eq("month", prev),
    supabase.from("store_budget_daily").select("store_id, is_edited, is_closed").gte("business_date", ms).lt("business_date", monthRangeEnd(ms)),
    supabase.from("store_daily_sales").select("store_id, net_sales, guests").gte("business_date", lyMs).lt("business_date", monthRangeEnd(lyMs)),
  ]);
  const stores = (storesData ?? []) as { id: string; name: string; area_id: string | null; status: string }[];
  const budMap = new Map(((bud ?? []) as BudgetDb[]).map((b) => [b.store_id, b]));
  const prevMap = new Map(((prevBud ?? []) as BudgetDb[]).map((b) => [b.store_id, b]));
  const dailyByStore = new Map<string, { any: boolean; edited: number }>();
  for (const d of (daily ?? []) as { store_id: string; is_edited: boolean; is_closed: boolean }[]) {
    const e = dailyByStore.get(d.store_id) ?? { any: false, edited: 0 };
    e.any = true; if (d.is_edited || d.is_closed) e.edited++; dailyByStore.set(d.store_id, e);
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
    const { data: canEdit } = await supabase.rpc("can_edit_budget", { p_store_id: s.id });
    const b = budMap.get(s.id);
    const pb = prevMap.get(s.id);
    const dl = dailyByStore.get(s.id);
    const lyS = lyByStore.has(s.id) ? lyByStore.get(s.id)! : null;
    const lyG = lyGuestsByStore.get(s.id) ?? 0;
    rows.push({
      store_id: s.id, name: s.name, area_id: s.area_id, canEdit: canEdit === true,
      sales: b?.sales_budget ?? null, profit: b?.operating_profit_budget ?? null, guests: b?.guests_budget ?? null,
      avgSpend: b?.avg_spend_budget != null ? Number(b.avg_spend_budget) : null,
      guestsMode: b?.guests_mode === "by_guests" ? "by_guests" : "by_aov",
      costRate: b?.budget_cost_rate != null ? Number(b.budget_cost_rate) * 100 : null,
      laborRate: ratePct(b?.labor_budget, b?.sales_budget),
      dailyStatus: !dl?.any ? "未設定" : dl.edited > 0 ? "手直しあり" : "設定済み",
      editedDays: dl?.edited ?? 0,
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
export type PvA = { budget: number | null; actual: number | null };
export type CompanyPvaStore = { store_id: string; name: string; sales: PvA; cost: PvA; labor: PvA; profit: PvA; hasPl: boolean };
export type CompanyPva = {
  total: { sales: PvA; cost: PvA; labor: PvA; profit: PvA };
  stores: CompanyPvaStore[];
};

export async function loadCompanyPva(supabase: SupabaseClient, month: string): Promise<CompanyPva> {
  const ms = monthStart(month);
  const [{ data: storesData }, { data: bud }, { data: sales }] = await Promise.all([
    supabase.from("stores").select("id, name, operation_type, status").eq("operation_type", "direct").order("store_code"),
    supabase.from("store_budget").select(SEL).eq("month", ms),
    supabase.from("store_daily_sales").select("store_id, net_sales").gte("business_date", ms).lt("business_date", monthRangeEnd(ms)),
  ]);
  const stores = ((storesData ?? []) as { id: string; name: string; status: string }[]).filter((s) => s.status !== "closed");
  const budMap = new Map(((bud ?? []) as BudgetDb[]).map((b) => [b.store_id, b]));
  const salesByStore = new Map<string, number>();
  for (const r of (sales ?? []) as { store_id: string; net_sales: number }[]) salesByStore.set(r.store_id, (salesByStore.get(r.store_id) ?? 0) + (Number(r.net_sales) || 0));

  const rows: CompanyPvaStore[] = [];
  for (const s of stores) {
    const b = budMap.get(s.id);
    const actualSales = salesByStore.has(s.id) ? salesByStore.get(s.id)! : null;
    const pl = await loadPlQuick(supabase, s.id, ms);
    const hasPl = pl.hasData;
    const actCost = hasPl && pl.costRate != null && actualSales != null ? Math.round(pl.costRate * actualSales) : null;
    const actLabor = hasPl && pl.laborRate != null && actualSales != null ? Math.round(pl.laborRate * actualSales) : null;
    const actProfit = hasPl ? pl.operatingProfit ?? null : null;
    rows.push({
      store_id: s.id, name: s.name, hasPl,
      sales: { budget: b?.sales_budget ?? null, actual: actualSales },
      cost: { budget: b?.cost_budget ?? null, actual: actCost },
      labor: { budget: b?.labor_budget ?? null, actual: actLabor },
      profit: { budget: b?.operating_profit_budget ?? null, actual: actProfit },
    });
  }
  const sum = (f: (r: CompanyPvaStore) => PvA, k: "budget" | "actual") => {
    const vals = rows.map((r) => f(r)[k]).filter((v): v is number => v != null);
    return vals.length ? vals.reduce((a, b) => a + b, 0) : null;
  };
  const tot = (f: (r: CompanyPvaStore) => PvA): PvA => ({ budget: sum(f, "budget"), actual: sum(f, "actual") });
  return {
    total: { sales: tot((r) => r.sales), cost: tot((r) => r.cost), labor: tot((r) => r.labor), profit: tot((r) => r.profit) },
    stores: rows,
  };
}

// 年間ビュー：縦＝店舗、横＝月（1〜12月）。各セルに予算の各項目。
export type YearCell = { sales: number | null; cost: number | null; labor: number | null; profit: number | null };
export type BudgetYear = { year: number; stores: { id: string; name: string }[]; data: Record<string, Record<number, YearCell>> };

export async function loadBudgetYear(supabase: SupabaseClient, year: number): Promise<BudgetYear> {
  const start = `${year}-01-01`;
  const end = `${year + 1}-01-01`;
  const [{ data: storesData }, { data: bud }] = await Promise.all([
    supabase.from("stores").select("id, name, operation_type, status").eq("operation_type", "direct").order("store_code"),
    supabase.from("store_budget").select(SEL + ", month").gte("month", start).lt("month", end),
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
