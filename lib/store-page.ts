// 店舗ページのデータ読み込み（サーバー専用）。RLS/関数で見える範囲は守られる。
// 数字が無いところは null を返し、画面で「まだデータがありません」を出す。
import type { SupabaseClient } from "@supabase/supabase-js";
import { computePl, closeInventoryOf, resolveSales, PL_ACCOUNTS, type PlComputed } from "@/lib/pl";
import {
  computeYLeague, type YCategory, type YItem, type YBand, type YMetrics, type YLeagueResult,
} from "@/lib/y-league";

// ---- 日付（JST）----
export function jstDate(offsetDays = 0): string {
  const now = new Date();
  const jst = new Date(now.getTime() + 9 * 3600 * 1000 + offsetDays * 86400000);
  return jst.toISOString().slice(0, 10);
}
export function monthStart(ymd: string): string {
  return ymd.slice(0, 7) + "-01";
}
function addMonth(monthStartYmd: string, n: number): string {
  const [y, m] = monthStartYmd.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + n, 1));
  return d.toISOString().slice(0, 10);
}
export function shiftMonth(ms: string, n: number): string {
  const [y, m] = ms.slice(0, 7).split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + n, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-01`;
}
export function monthEnd(monthStartYmd: string): string {
  const next = addMonth(monthStartYmd, 1);
  const d = new Date(new Date(next + "T00:00:00Z").getTime() - 86400000);
  return d.toISOString().slice(0, 10);
}
const sumBy = <T>(rows: T[], f: (r: T) => number | null | undefined): number =>
  rows.reduce((s, r) => s + (Number(f(r)) || 0), 0);
const ratio = (a: number | null, b: number | null): number | null =>
  a == null || !b || b === 0 ? null : a / b;

export type StoreRef = { id: string; name: string; area_id: string | null; status?: string };

// 見てよい店（can_see_sales が通る直営・FC）。切り替え用。
//  以前は「全店を取ってから店ごとに can_see_sales を1件ずつ」で、店の数だけ往復していた（20店なら20往復）。
//  いまは stores_i_can_see_sales() が同じ判定を1回で返す（往復1本）。
export async function getViewableStores(supabase: SupabaseClient): Promise<StoreRef[]> {
  const { data } = await supabase.rpc("stores_i_can_see_sales");
  const stores = (data ?? []) as { id: string; name: string; area_id: string | null; status: string }[];
  return stores.map((s) => ({ id: s.id, name: s.name, area_id: s.area_id, status: s.status }));
}

// エリア一覧（本部の店舗選びのプルダウン用）
export async function getAreas(supabase: SupabaseClient): Promise<{ id: string; name: string }[]> {
  const { data } = await supabase.from("areas").select("id, name").order("name");
  return ((data ?? []) as { id: string; name: string }[]);
}

// 本人の担当店舗（主所属・現在）のID。個人ページの既定にする。
export async function getPrimaryStoreId(supabase: SupabaseClient, meId: string): Promise<string | null> {
  const { data } = await supabase.from("assignments").select("store_id")
    .eq("person_id", meId).is("end_on", null).eq("assignment_type", "primary").not("store_id", "is", null).limit(1).maybeSingle();
  return (data?.store_id as string | undefined) ?? null;
}

// ---- 共通：今月の着地見込み（予算比・目標比）----
export type Forecast = {
  month: string;
  budget: number | null;
  target: number | null;
  actualToDate: number | null;   // 昨日までの実績
  actualGuests: number | null;   // 昨日までの客数
  budgetToDate: number | null;   // 昨日までの日割り予算
  dailyBudgetRate: number | null;// 実績/日割り予算（Yリーグ・達成率で使う実績ベース）
  forecast: number | null;       // 着地予想（今のペース）＝実績＋残り日の予想売上
  forecastGuests: number | null; // 客数の着地予想
  forecastAov: number | null;    // 客単価（着地予想）
  budgetForecast: number | null; // 「予算どおりなら」＝実績＋残りの日割り予算
  prevYearSales: number | null;  // 前年同月の実績
  budgetRate: number | null;     // 着地予想/予算
  targetRate: number | null;     // 着地予想/目標
  prevYearRate: number | null;   // 着地予想/前年
  remainingDays: number;         // 残りの営業日数
  neededDaily: number | null;    // 予算に届く必要日販
  method: "recent" | "prevyear" | "monthavg"; // 予想に使った主なもと（③＝今月の平均）
  throughDate: string;           // 実績が入っている最後の日
  isClosed: boolean;             // 過ぎた月＝確定（今月は残り0日でも着地予想）
  guestBudgetRate: number | null; // 着地客数 / 客数予算
  aovBudgetRate: number | null;   // 着地客単価 / 客単価予算
};

export async function loadForecast(supabase: SupabaseClient, storeId: string, ms = monthStart(jstDate())): Promise<Forecast> {
  const [{ data }, { data: bRow }] = await Promise.all([
    supabase.rpc("store_sales_forecast", { p_store: storeId, p_month: ms }),
    supabase.from("store_budget").select("guests_budget, avg_spend_budget").eq("store_id", storeId).eq("month", ms).maybeSingle(),
  ]);
  const gBudget = (bRow as { guests_budget: number | null } | null)?.guests_budget ?? null;
  const aBudget = (bRow as { avg_spend_budget: number | null } | null)?.avg_spend_budget ?? null;
  const r = (Array.isArray(data) ? data[0] : null) as {
    month: string; budget: number | null; target: number | null;
    actual_sales: number | null; actual_guests: number | null; budget_to_date: number | null; through_date: string;
    forecast_sales: number | null; forecast_guests: number | null; forecast_aov: number | null;
    budget_forecast: number | null; prev_year_sales: number | null;
    remaining_days: number | null; needed_daily: number | null; method: string; is_closed: boolean | null;
  } | null;
  const num = (x: number | null | undefined) => (x == null ? null : Number(x));
  const forecast = num(r?.forecast_sales);
  const budget = num(r?.budget);
  const target = num(r?.target);
  const prevY = num(r?.prev_year_sales);
  return {
    month: ms,
    budget, target,
    actualToDate: num(r?.actual_sales),
    actualGuests: num(r?.actual_guests),
    budgetToDate: num(r?.budget_to_date),
    dailyBudgetRate: ratio(num(r?.actual_sales), num(r?.budget_to_date)),
    forecast,
    forecastGuests: num(r?.forecast_guests),
    forecastAov: num(r?.forecast_aov),
    budgetForecast: num(r?.budget_forecast),
    prevYearSales: prevY,
    budgetRate: ratio(forecast, budget),
    targetRate: ratio(forecast, target),
    prevYearRate: ratio(forecast, prevY),
    remainingDays: Number(r?.remaining_days ?? 0),
    neededDaily: num(r?.needed_daily),
    method: (r?.method as "recent" | "prevyear" | "monthavg") ?? "recent",
    throughDate: r?.through_date ?? jstDate(-1),
    isClosed: r?.is_closed === true,
    guestBudgetRate: ratio(num(r?.forecast_guests), gBudget != null ? Number(gBudget) : null),
    aovBudgetRate: ratio(num(r?.forecast_aov), aBudget != null ? Number(aBudget) : null),
  };
}

// ---- 今日タブ ----
export type TodayData = {
  yesterday: string;
  yData: { net_sales: number | null; guests: number | null } | null;
  yBudget: number | null; yTarget: number | null;
  yBudgetRate: number | null; yTargetRate: number | null;
  todayBudget: number | null;
  tasks: { overdue: number; dueToday: number } | null;
  report: { quality: number | null; submitted: number } | null;
};

export async function loadToday(
  supabase: SupabaseClient, storeId: string,
  show: { tasks: boolean; report: boolean },
): Promise<TodayData> {
  const yesterday = jstDate(-1);
  const today = jstDate();
  const [{ data: yRow }, { data: yBud }, { data: yTgt }, { data: tBud }] = await Promise.all([
    supabase.from("store_daily_sales").select("net_sales, guests").eq("store_id", storeId).eq("business_date", yesterday).maybeSingle(),
    supabase.from("store_budget_daily").select("amount").eq("store_id", storeId).eq("business_date", yesterday).maybeSingle(),
    supabase.from("store_target_daily").select("amount").eq("store_id", storeId).eq("business_date", yesterday).maybeSingle(),
    supabase.from("store_budget_daily").select("amount").eq("store_id", storeId).eq("business_date", today).maybeSingle(),
  ]);
  const yData = yRow ? { net_sales: yRow.net_sales ?? null, guests: yRow.guests ?? null } : null;
  const yBudget = yBud?.amount ?? null;
  const yTarget = yTgt?.amount ?? null;

  let tasks: TodayData["tasks"] = null;
  if (show.tasks) {
    const { data: t } = await supabase.from("tasks").select("due_on, status").eq("store_id", storeId).neq("status", "done");
    const rows = (t ?? []) as { due_on: string | null; status: string }[];
    tasks = {
      overdue: rows.filter((r) => r.due_on && r.due_on < today).length,
      dueToday: rows.filter((r) => r.due_on === today).length,
    };
  }
  let report: TodayData["report"] = null;
  if (show.report) {
    const { data: r } = await supabase.from("daily_reports").select("quality, status")
      .eq("store_id", storeId).eq("report_date", yesterday).eq("status", "submitted");
    const rows = (r ?? []) as { quality: number | null; status: string }[];
    if (rows.length) {
      const qs = rows.map((x) => x.quality).filter((x): x is number => x != null);
      report = { quality: qs.length ? Math.round((qs.reduce((a, b) => a + b, 0) / qs.length) * 10) / 10 : null, submitted: rows.length };
    }
  }
  return {
    yesterday, yData, yBudget, yTarget,
    yBudgetRate: ratio(yData?.net_sales ?? null, yBudget), yTargetRate: ratio(yData?.net_sales ?? null, yTarget),
    todayBudget: tBud?.amount ?? null, tasks, report,
  };
}

// ---- 今週タブ ----
export type WeekData = {
  weekStart: string;
  days: { date: string; dow: number; sales: number | null; budget: number | null; lastYear: number | null }[];
  budgetRate: number | null; lastYearRate: number | null;
  guests: number | null; avgSpend: number | null;
  lunchSales: number | null; dinnerSales: number | null;
  taskDoneRate: number | null; overdue: number | null;
};

function weekStartMon(ymd: string): string {
  const d = new Date(ymd + "T00:00:00Z");
  const dow = d.getUTCDay(); // 0=Sun
  const diff = dow === 0 ? -6 : 1 - dow;
  return new Date(d.getTime() + diff * 86400000).toISOString().slice(0, 10);
}

export async function loadWeek(
  supabase: SupabaseClient, storeId: string, show: { tasks: boolean },
): Promise<WeekData> {
  const ws = weekStartMon(jstDate());
  const we = new Date(new Date(ws + "T00:00:00Z").getTime() + 6 * 86400000).toISOString().slice(0, 10);
  const lyWs = new Date(new Date(ws + "T00:00:00Z").getTime() - 364 * 86400000).toISOString().slice(0, 10);
  const lyWe = new Date(new Date(we + "T00:00:00Z").getTime() - 364 * 86400000).toISOString().slice(0, 10);
  const [{ data: sales }, { data: bud }, { data: ly }] = await Promise.all([
    supabase.from("store_daily_sales").select("business_date, net_sales, guests, avg_spend, lunch_sales, dinner_sales")
      .eq("store_id", storeId).gte("business_date", ws).lte("business_date", we),
    supabase.from("store_budget_daily").select("business_date, amount").eq("store_id", storeId).gte("business_date", ws).lte("business_date", we),
    supabase.from("store_daily_sales").select("business_date, net_sales").eq("store_id", storeId).gte("business_date", lyWs).lte("business_date", lyWe),
  ]);
  const sRows = (sales ?? []) as { business_date: string; net_sales: number; guests: number; avg_spend: number; lunch_sales: number; dinner_sales: number }[];
  const bRows = (bud ?? []) as { business_date: string; amount: number }[];
  const lyRows = (ly ?? []) as { business_date: string; net_sales: number }[];
  const days = Array.from({ length: 7 }, (_, i) => {
    const date = new Date(new Date(ws + "T00:00:00Z").getTime() + i * 86400000).toISOString().slice(0, 10);
    const lyDate = new Date(new Date(date + "T00:00:00Z").getTime() - 364 * 86400000).toISOString().slice(0, 10);
    const dow = (i + 1) % 7; // Mon=1..Sun=0
    return {
      date, dow,
      sales: sRows.find((r) => r.business_date === date)?.net_sales ?? null,
      budget: bRows.find((r) => r.business_date === date)?.amount ?? null,
      lastYear: lyRows.find((r) => r.business_date === lyDate)?.net_sales ?? null,
    };
  });
  const wkSales = sumBy(sRows, (r) => r.net_sales);
  const wkBudget = sumBy(bRows.filter((b) => sRows.some((s) => s.business_date === b.business_date)), (r) => r.amount);
  const wkGuests = sumBy(sRows, (r) => r.guests);
  const wkLy = sumBy(lyRows, (r) => r.net_sales);
  let taskDoneRate: number | null = null, overdue: number | null = null;
  if (show.tasks) {
    const { data: t } = await supabase.from("tasks").select("status, due_on").eq("store_id", storeId);
    const rows = (t ?? []) as { status: string; due_on: string | null }[];
    if (rows.length) {
      taskDoneRate = rows.filter((r) => r.status === "done").length / rows.length;
      overdue = rows.filter((r) => r.status !== "done" && r.due_on && r.due_on < jstDate()).length;
    }
  }
  return {
    weekStart: ws, days,
    budgetRate: ratio(wkSales || null, wkBudget || null), lastYearRate: ratio(wkSales || null, wkLy || null),
    guests: sRows.length ? wkGuests : null, avgSpend: wkGuests ? Math.round(wkSales / wkGuests) : null,
    lunchSales: sRows.length ? sumBy(sRows, (r) => r.lunch_sales) : null,
    dinnerSales: sRows.length ? sumBy(sRows, (r) => r.dinner_sales) : null,
    taskDoneRate, overdue,
  };
}

// ---- 今月タブ：PL速報 ----
export type PlQuick = {
  hasData: boolean; status: "draft" | "confirmed" | null;
  costRate: number | null; laborRate: number | null; flRate: number | null;
  operatingProfit: number | null; budgetCostRate: number | null;
};

async function monthlyDiniiTotals(supabase: SupabaseClient, storeId: string, ms: string) {
  const { data } = await supabase.from("store_daily_sales").select("net_sales, guests")
    .eq("store_id", storeId).gte("business_date", ms).lte("business_date", monthEnd(ms));
  const rows = (data ?? []) as { net_sales: number; guests: number }[];
  return { sales: rows.length ? sumBy(rows, (r) => r.net_sales) : null, guests: rows.length ? sumBy(rows, (r) => r.guests) : null, days: rows.length };
}

async function loadPlComputed(supabase: SupabaseClient, storeId: string, ms: string): Promise<{ pl: PlComputed; status: "draft" | "confirmed" } | null> {
  const { data: sts } = await supabase.from("pl_statement").select("id, month, status, sales_override, guests_override, sales_source")
    .eq("store_id", storeId).in("month", [ms, addMonth(ms, -1)]);
  const st = ((sts ?? []) as { id: string; month: string }[]).find((x) => x.month === ms);
  if (!st) return null;
  const prevSt = ((sts ?? []) as { id: string; month: string }[]).find((x) => x.month !== ms);
  const { data: lines } = await supabase.from("pl_line").select("statement_id, account_key, amount").in("statement_id", [st.id, ...(prevSt ? [prevSt.id] : [])]);
  const values: Record<string, number | null> = {};
  const prevValues: Record<string, number | null> = {};
  for (const l of (lines ?? []) as { statement_id: string; account_key: string; amount: number }[]) (l.statement_id === st.id ? values : prevValues)[l.account_key] = l.amount;
  const dinii = await monthlyDiniiTotals(supabase, storeId, ms);
  const s = st as unknown as { status: "draft" | "confirmed"; sales_override: number | null; guests_override: number | null; sales_source: string | null };
  const resolved = resolveSales({ sales: dinii.sales, guests: dinii.guests, has: dinii.days > 0 }, s);
  const pl = computePl({ values, sales: resolved.sales, guests: resolved.guests, prevCloseInventory: closeInventoryOf(prevValues) });
  return { pl, status: s.status };
}

export async function loadPlQuick(supabase: SupabaseClient, storeId: string, ms = monthStart(jstDate())): Promise<PlQuick> {
  const res = await loadPlComputed(supabase, storeId, ms);
  const { data: bud } = await supabase.from("store_budget").select("budget_cost_rate").eq("store_id", storeId).eq("month", ms).maybeSingle();
  const budgetCostRate = bud?.budget_cost_rate ?? null;
  if (!res) return { hasData: false, status: null, costRate: null, laborRate: null, flRate: null, operatingProfit: null, budgetCostRate };
  const { pl } = res;
  const sales = pl.sales;
  return {
    hasData: true, status: res.status,
    costRate: ratio(pl.cost, sales), laborRate: ratio(pl.labor_cost, sales), flRate: pl.fl_rate ?? null,
    operatingProfit: pl.operating_profit ?? null, budgetCostRate,
  };
}

// ---- 今月タブ：予算達成・前年比 ----
export type MonthSummary = { achievement: number | null; forecastRate: number | null; lastYearRate: number | null };
export async function loadMonthSummary(supabase: SupabaseClient, storeId: string, fc: Forecast): Promise<MonthSummary> {
  const ms = fc.month;
  const lyMs = addMonth(ms, -12);
  const { data: ly } = await supabase.from("store_daily_sales").select("business_date, net_sales")
    .eq("store_id", storeId).gte("business_date", lyMs).lte("business_date", monthEnd(lyMs));
  const lyRows = (ly ?? []) as { business_date: string; net_sales: number }[];
  // 前年の同じ日数までで比べる（昨日まで）
  const dayNum = Number(fc.throughDate.slice(8, 10));
  const lyToDate = lyRows.length ? sumBy(lyRows.filter((r) => Number(r.business_date.slice(8, 10)) <= dayNum), (r) => r.net_sales) : null;
  return {
    achievement: fc.dailyBudgetRate,
    forecastRate: fc.budgetRate,
    lastYearRate: ratio(fc.actualToDate, lyToDate),
  };
}

// ---- 今月タブ：Yリーグ ----
export async function loadYLeagueCard(supabase: SupabaseClient, storeId: string, ms = monthStart(jstDate())): Promise<YLeagueResult | null> {
  // 選んだ月が入っている期（なければ現在の期）
  const { data: seasonByMonth } = await supabase.from("y_league_season").select("id")
    .lte("start_month", ms).order("start_month", { ascending: false }).limit(1).maybeSingle();
  const season = seasonByMonth ?? (await supabase.from("y_league_season").select("id").eq("is_current", true).maybeSingle()).data;
  if (!season) return null;
  const seasonId = (season as { id: string }).id;
  const [{ data: cats }, { data: items }, { data: thr }] = await Promise.all([
    supabase.from("y_league_category").select("code, name, max_points, sort_order").eq("season_id", seasonId),
    supabase.from("y_league_item").select("category_code, code, name, max_points, auto, metric_key, unlock_stage, sort_order").eq("season_id", seasonId),
    supabase.from("y_league_threshold").select("item_code, lower, upper, points, sort_order").eq("season_id", seasonId).order("sort_order"),
  ]);
  const categories = (cats ?? []) as YCategory[];
  const yItems = (items ?? []) as YItem[];
  const thresholdsByItem: Record<string, YBand[]> = {};
  for (const t of (thr ?? []) as (YBand & { item_code: string })[]) {
    (thresholdsByItem[t.item_code] ??= []).push({ lower: t.lower, upper: t.upper, points: t.points });
  }
  // 指標（選んだ月ベース）
  const fc = await loadForecast(supabase, storeId, ms);
  const lyMs = addMonth(ms, -12);
  const { data: ly } = await supabase.from("store_daily_sales").select("business_date, net_sales").eq("store_id", storeId).gte("business_date", lyMs).lte("business_date", monthEnd(lyMs));
  const lyRows = (ly ?? []) as { business_date: string; net_sales: number }[];
  const dayNum = Number(fc.throughDate.slice(8, 10));
  const lyToDate = lyRows.length ? sumBy(lyRows.filter((r) => Number(r.business_date.slice(8, 10)) <= dayNum), (r) => r.net_sales) : null;
  const plq = await loadPlQuick(supabase, storeId, ms);
  const { data: bud } = await supabase.from("store_budget").select("operating_profit_budget").eq("store_id", storeId).eq("month", ms).maybeSingle();
  const profitBudget = bud?.operating_profit_budget ?? null;
  const plFull = await loadPlComputed(supabase, storeId, ms);
  const metrics: YMetrics = {
    sales_yoy: ratio(fc.actualToDate, lyToDate),
    sales_budget_rate: fc.dailyBudgetRate,
    // 営業利益の予算が0や赤字の月は0点（raw=0 → 0点バンド）
    profit_budget_rate: profitBudget && profitBudget > 0 ? ratio(plq.operatingProfit, profitBudget) : 0,
    cost_rate_diff: plq.costRate != null && plq.budgetCostRate != null ? (plq.costRate - plq.budgetCostRate) * 100 : null,
    sales_per_hour: plFull ? (plFull.pl.sales_per_hour ?? null) : null,
  };
  return computeYLeague(categories, yItems, thresholdsByItem, metrics);
}

// ---- 人材サマリ（今月タブ・人材タブ共通の数字）----
export type StaffMember = {
  person_id: string; name: string; rank: string | null; joined_on: string | null; position: string | null; isNew: boolean;
  pending?: string | null; // 退職予定日（未反映の退職があるとき）
  transfer?: { id: string; toName: string; on: string } | null; // 所属変更の予約
};
export type IncomingTransfer = { reservationId: string; personId: string; name: string; fromStoreName: string | null; effectiveOn: string };
export type PeopleSummary = {
  partCount: number; employeeCount: number; rankComposition: { rank: string; count: number }[];
  hiredThisMonth: number; rankUpThisSeason: number | null;
};

const NEW_DAYS = 60; // 入店から2か月は「NEW」

// 共通：この店に配属中の人の雇用区分・最新ランクを取る（別クエリ＋JSで結合）
async function loadRosterRaw(supabase: SupabaseClient, storeId: string) {
  const { data: asg } = await supabase.from("assignments").select("person_id, position, start_on, end_on").eq("store_id", storeId);
  const asgRows = (asg ?? []) as { person_id: string; position: string | null; start_on: string; end_on: string | null }[];
  const ids = [...new Set(asgRows.map((r) => r.person_id))];
  if (!ids.length) return { asgRows, people: new Map<string, { display_name: string; joined_on: string | null }>(), ehByPerson: new Map<string, { kind: string; end_on: string | null }[]>(), latestRank: new Map<string, string | null>() };
  const [{ data: ppl }, { data: eh }, { data: rh }] = await Promise.all([
    supabase.from("people").select("id, display_name, joined_on").in("id", ids),
    supabase.from("employment_history").select("person_id, kind, end_on").in("person_id", ids),
    supabase.from("rank_history").select("person_id, achieved_on, rank_id").in("person_id", ids).order("achieved_on", { ascending: false }),
  ]);
  const rankIds = [...new Set(((rh ?? []) as { rank_id: string }[]).map((r) => r.rank_id))];
  const rankNameMap = new Map<string, string>();
  if (rankIds.length) {
    const { data: ranks } = await supabase.from("ranks").select("id, name").in("id", rankIds);
    for (const r of (ranks ?? []) as { id: string; name: string }[]) rankNameMap.set(r.id, r.name);
  }
  const latestRank = new Map<string, string | null>();
  for (const r of (rh ?? []) as { person_id: string; rank_id: string }[]) if (!latestRank.has(r.person_id)) latestRank.set(r.person_id, rankNameMap.get(r.rank_id) ?? null);
  const people = new Map<string, { display_name: string; joined_on: string | null }>();
  for (const p of (ppl ?? []) as { id: string; display_name: string; joined_on: string | null }[]) people.set(p.id, { display_name: p.display_name, joined_on: p.joined_on });
  const ehByPerson = new Map<string, { kind: string; end_on: string | null }[]>();
  for (const e of (eh ?? []) as { person_id: string; kind: string; end_on: string | null }[]) (ehByPerson.get(e.person_id) ?? ehByPerson.set(e.person_id, []).get(e.person_id)!).push({ kind: e.kind, end_on: e.end_on });
  return { asgRows, people, ehByPerson, latestRank };
}

export async function loadStaffList(supabase: SupabaseClient, storeId: string): Promise<{ active: StaffMember[]; left: StaffMember[]; incoming: IncomingTransfer[] }> {
  const { asgRows, people, ehByPerson, latestRank } = await loadRosterRaw(supabase, storeId);
  const today = jstDate();
  const mk = (r: { person_id: string; position: string | null; start_on: string; end_on: string | null }): StaffMember => {
    const joined = people.get(r.person_id)?.joined_on ?? r.start_on;
    const isNew = joined ? (new Date(today).getTime() - new Date(joined).getTime()) / 86400000 <= NEW_DAYS : false;
    return { person_id: r.person_id, name: people.get(r.person_id)?.display_name ?? "—", rank: latestRank.get(r.person_id) ?? null, joined_on: joined, position: r.position, isNew };
  };
  const partRows = asgRows.filter((r) => (ehByPerson.get(r.person_id) ?? []).some((e) => e.kind === "part_time"));
  const active = partRows.filter((r) => r.end_on == null).map(mk);
  // 退職予定（未反映の退職）・所属変更の予約を在籍中アルバイトに付ける
  if (active.length) {
    const ids = active.map((m) => m.person_id);
    const [{ data: pend }, { data: resv }] = await Promise.all([
      supabase.from("resignations").select("person_id, left_on").is("applied_at", null).is("cancelled_at", null).in("person_id", ids),
      supabase.from("assignment_reservations").select("id, person_id, to_store_id, effective_on").eq("status", "pending").in("person_id", ids),
    ]);
    const pmap = new Map((((pend ?? []) as { person_id: string; left_on: string }[])).map((r) => [r.person_id, r.left_on]));
    for (const m of active) m.pending = pmap.get(m.person_id) ?? null;
    const resvRows = ((resv ?? []) as { id: string; person_id: string; to_store_id: string; effective_on: string }[]);
    const toIds = [...new Set(resvRows.map((r) => r.to_store_id))];
    const nameMap = new Map<string, string>();
    if (toIds.length) { const { data: st } = await supabase.from("stores").select("id, name").in("id", toIds); for (const s of (st ?? []) as { id: string; name: string }[]) nameMap.set(s.id, s.name); }
    const rmap = new Map(resvRows.map((r) => [r.person_id, { id: r.id, toName: nameMap.get(r.to_store_id) ?? "別の店", on: r.effective_on }]));
    for (const m of active) m.transfer = rmap.get(m.person_id) ?? null;
  }
  // この店に移ってくる予定の人（店長以上。権限が無ければ空）
  let incoming: IncomingTransfer[] = [];
  const { data: inc } = await supabase.rpc("incoming_transfers", { p_store: storeId });
  if (Array.isArray(inc)) incoming = (inc as { reservation_id: string; person_id: string; name: string; from_store_name: string | null; effective_on: string }[])
    .map((r) => ({ reservationId: r.reservation_id, personId: r.person_id, name: r.name, fromStoreName: r.from_store_name, effectiveOn: r.effective_on }));
  return { active, left: partRows.filter((r) => r.end_on != null).map(mk), incoming };
}

export async function loadPeopleSummary(supabase: SupabaseClient, storeId: string): Promise<PeopleSummary> {
  const { asgRows, people, ehByPerson, latestRank } = await loadRosterRaw(supabase, storeId);
  const active = asgRows.filter((r) => r.end_on == null);
  const parts = active.filter((r) => (ehByPerson.get(r.person_id) ?? []).some((e) => e.kind === "part_time"));
  const employeeCount = active.filter((r) => (ehByPerson.get(r.person_id) ?? []).some((e) => e.kind === "employee" && e.end_on == null)).length;
  const rankComposition: { rank: string; count: number }[] = [];
  for (const r of parts) {
    const key = latestRank.get(r.person_id) || "（未設定）";
    const found = rankComposition.find((x) => x.rank === key);
    if (found) found.count++; else rankComposition.push({ rank: key, count: 1 });
  }
  const ms = monthStart(jstDate());
  const hiredThisMonth = parts.filter((r) => (people.get(r.person_id)?.joined_on ?? r.start_on) >= ms).length;
  let rankUpThisSeason: number | null = null;
  const { data: season } = await supabase.from("y_league_season").select("start_month").eq("is_current", true).maybeSingle();
  if (season) {
    const ids = parts.map((r) => r.person_id);
    if (ids.length) {
      const { data: rh } = await supabase.from("rank_history").select("person_id, achieved_on").in("person_id", ids).gte("achieved_on", (season as { start_month: string }).start_month);
      rankUpThisSeason = new Set(((rh ?? []) as { person_id: string }[]).map((r) => r.person_id)).size;
    } else rankUpThisSeason = 0;
  }
  return { partCount: parts.length, employeeCount, rankComposition, hiredThisMonth, rankUpThisSeason };
}

// ---- 会議タブ ----
export type MeetingRow = {
  id: string; typeName: string; held_at: string; participants: number; decisions: string | null;
  taskTotal: number; taskDone: number;
};
export async function loadMeetings(supabase: SupabaseClient, storeId: string): Promise<{ rows: MeetingRow[]; prevTasks: { title: string; status: string; due: string | null }[] }> {
  const { data } = await supabase.from("meeting_note").select("id, held_at, participants, decisions, type_id")
    .eq("store_id", storeId).order("held_at", { ascending: false }).limit(20);
  const notes = (data ?? []) as { id: string; held_at: string; participants: unknown[]; decisions: string | null; type_id: string }[];
  const typeIds = [...new Set(notes.map((n) => n.type_id))];
  const typeName = new Map<string, string>();
  if (typeIds.length) {
    const { data: types } = await supabase.from("meeting_type").select("id, name").in("id", typeIds);
    for (const t of (types ?? []) as { id: string; name: string }[]) typeName.set(t.id, t.name);
  }
  const ids = notes.map((n) => n.id);
  const taskByMeeting = new Map<string, { total: number; done: number }>();
  const tasksByMeeting = new Map<string, { title: string; status: string; due: string | null }[]>();
  if (ids.length) {
    const { data: tasks } = await supabase.from("tasks").select("source_meeting_id, status, title, due_on").in("source_meeting_id", ids);
    for (const t of (tasks ?? []) as { source_meeting_id: string; status: string; title: string; due_on: string | null }[]) {
      const e = taskByMeeting.get(t.source_meeting_id) ?? { total: 0, done: 0 };
      e.total++; if (t.status === "done") e.done++;
      taskByMeeting.set(t.source_meeting_id, e);
      (tasksByMeeting.get(t.source_meeting_id) ?? tasksByMeeting.set(t.source_meeting_id, []).get(t.source_meeting_id)!).push({ title: t.title, status: t.status, due: t.due_on });
    }
  }
  const rows: MeetingRow[] = notes.map((n) => {
    const tk = taskByMeeting.get(n.id) ?? { total: 0, done: 0 };
    return {
      id: n.id, typeName: typeName.get(n.type_id) ?? "ミーティング", held_at: n.held_at,
      participants: Array.isArray(n.participants) ? n.participants.length : 0,
      decisions: n.decisions, taskTotal: tk.total, taskDone: tk.done,
    };
  });
  const latestWithTasks = rows.find((r) => r.taskTotal > 0);
  const prevTasks = latestWithTasks ? (tasksByMeeting.get(latestWithTasks.id) ?? []) : [];
  return { rows, prevTasks };
}

export { PL_ACCOUNTS };
