import type { SupabaseClient } from "@supabase/supabase-js";

// 日報 v1 のデータ層。主役はニックネーム・時刻は日本時間(JST)で考える。

export type DailyItem = {
  id: string;
  item_key: string;
  label: string;
  input_type: "text" | "textarea";
  required: boolean;
  required_if_low: boolean;
  sort_order: number;
};

export type DailySettings = {
  started_on: string | null;
  deadline_hour: number;
  backfill_days: number;
  yleague_start_date: string | null;
  yleague_period_months: number;
};

export type DailyReport = {
  id: string;
  report_date: string;
  status: "draft" | "submitted";
  quality: number | null;
  on_time: boolean | null;
  first_submitted_at: string | null;
  store_id: string | null;
  worked_store_ids?: string[];  // 働いた店（いくつでも）
  worked_office?: boolean;      // オフィスで働いた
  answers: Record<string, string>;
} | null;

// 営業クオリティ5段階の目安（正本どおり・画面に出す）
export const QUALITY_GUIDE: Record<number, string> = {
  5: "最高：お客様もスタッフも笑顔で、狙い以上の営業ができた",
  4: "良い：大きな問題がなく、良い場面が多かった",
  3: "普通：いつもどおり。良かった点も課題もあった",
  2: "課題あり：お客様を待たせた・連携がうまくいかなかったなど、直すべき場面があった",
  1: "大きな課題：クレーム・大きなミス・人手が足りないなどで、営業がくずれた",
};

// JSTの「今日」(YYYY-MM-DD)
export function jstToday(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Tokyo" }).format(new Date());
}
export function addDays(date: string, n: number): string {
  const d = new Date(date + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
export function addMonths(date: string, n: number): string {
  const d = new Date(date + "T00:00:00Z");
  d.setUTCMonth(d.getUTCMonth() + n);
  return d.toISOString().slice(0, 10);
}

// 提出率を見る期間の選択肢（今月・先月・Yリーグの今期/前期）。期は設定があるときだけ。
export type PeriodOpt = { key: string; label: string; from: string; to: string };
export function periodOptions(settings: DailySettings | null): PeriodOpt[] {
  const today = jstToday();
  const firstThis = today.slice(0, 7) + "-01";
  const firstLast = addMonths(firstThis, -1);
  const lastLast = addDays(firstThis, -1);
  const opts: PeriodOpt[] = [
    { key: "this_month", label: "今月", from: firstThis, to: today },
    { key: "last_month", label: "先月", from: firstLast, to: lastLast },
  ];
  const start = settings?.yleague_start_date;
  const months = settings?.yleague_period_months ?? 4;
  if (start && start <= today) {
    // 今日が入る期の番号を探す
    let k = 0;
    while (addMonths(start, (k + 1) * months) <= today) k++;
    const termRange = (i: number) => ({ from: addMonths(start, i * months), to: addDays(addMonths(start, (i + 1) * months), -1) });
    const cur = termRange(k);
    opts.push({ key: "this_term", label: "今期", from: cur.from, to: cur.to < today ? cur.to : today });
    if (k > 0) { const prev = termRange(k - 1); opts.push({ key: "last_term", label: "前期", from: prev.from, to: prev.to }); }
  }
  return opts;
}

export type RateRow = { person_id: string; display_name: string; store_name: string | null; should_days: number; pure_days: number; result_days: number };

export async function ratesScope(supabase: SupabaseClient, from: string, to: string, storeId?: string): Promise<RateRow[]> {
  const { data } = await supabase.rpc("daily_report_rates_scope", { p_from: from, p_to: to, p_store: storeId ?? null });
  return (data ?? []) as RateRow[];
}
export async function notSubmitted(supabase: SupabaseClient, date: string, storeId?: string): Promise<{ person_id: string; display_name: string; store_name: string | null }[]> {
  const { data } = await supabase.rpc("daily_report_not_submitted", { p_date: date, p_store: storeId ?? null });
  return (data ?? []) as { person_id: string; display_name: string; store_name: string | null }[];
}

export async function getDailySettings(supabase: SupabaseClient): Promise<DailySettings | null> {
  const { data } = await supabase
    .from("daily_report_settings")
    .select("started_on, deadline_hour, backfill_days, yleague_start_date, yleague_period_months")
    .maybeSingle();
  return (data as DailySettings) ?? null;
}

// 自分に出す項目（使う=active・自分のランク以上、または段の役職＝店長以上）。
export async function getDailyItems(supabase: SupabaseClient): Promise<DailyItem[]> {
  const { data } = await supabase.rpc("daily_items_for_me");
  return (data ?? []) as DailyItem[];
}

export async function isDailyWriter(supabase: SupabaseClient, meId: string): Promise<boolean> {
  const { data } = await supabase.rpc("is_report_writer", { p_person: meId });
  return data === true;
}

// 日報を書かない人（代表など）。書く力は保てるが、ホームの「今日の日報」うながしは出さない。
export async function isDailyExempt(supabase: SupabaseClient, meId: string): Promise<boolean> {
  const { data } = await supabase.from("people").select("daily_report_exempt").eq("id", meId).maybeSingle();
  return (data as { daily_report_exempt: boolean } | null)?.daily_report_exempt === true;
}

// 「働いた店舗」の選択肢（自社の店・所属以外も選べる）
export async function pickableStores(supabase: SupabaseClient): Promise<{ id: string; name: string }[]> {
  const { data } = await supabase.rpc("daily_report_stores");
  return (data ?? []) as { id: string; name: string }[];
}
// 自分の所属店（働いた店舗の初期値）
export async function getMyStoreId(supabase: SupabaseClient, personId: string): Promise<string | null> {
  const { data } = await supabase
    .from("assignments").select("store_id")
    .eq("person_id", personId).is("end_on", null).not("store_id", "is", null)
    .order("assignment_type", { ascending: true }).limit(1).maybeSingle();
  return (data?.store_id as string) ?? null;
}

export async function getReportForDate(
  supabase: SupabaseClient,
  personId: string,
  date: string,
): Promise<DailyReport> {
  const { data } = await supabase
    .from("daily_reports")
    .select("id, report_date, status, quality, on_time, first_submitted_at, store_id, worked_store_ids, worked_office")
    .eq("person_id", personId)
    .eq("report_date", date)
    .maybeSingle();
  if (!data) return null;
  const { data: ans } = await supabase
    .from("daily_report_answers")
    .select("item_id, value_text")
    .eq("report_id", data.id);
  const answers: Record<string, string> = {};
  for (const a of (ans ?? []) as { item_id: string; value_text: string | null }[]) {
    answers[a.item_id] = a.value_text ?? "";
  }
  return { ...(data as Omit<NonNullable<DailyReport>, "answers">), answers };
}

// ===== 読む側（店長/エリア長/本部が、見てよい範囲の日報を読む） =====

export type ReportRow = {
  id: string;
  report_date: string;
  quality: number | null;
  on_time: boolean | null;
  person_id: string;
  person_name: string;
  store_name: string | null;
  snippet: string;
};

// 日報が使える会社で、見てよい範囲の日報の「読む道具」を使える人か（本部・エリア長・店長）
export async function canReadReports(supabase: SupabaseClient, meId: string): Promise<boolean> {
  const { data } = await supabase
    .from("role_grants")
    .select("id")
    .eq("person_id", meId)
    .in("role", ["MAS", "AREA", "LEA"])
    .is("end_on", null)
    .lte("start_on", new Date().toISOString().slice(0, 10))
    .limit(1);
  return (data?.length ?? 0) > 0;
}

// 日報を読める店の選択肢。役割で明示的に限定する（店長=自店／エリア長=担当エリアの店／本部=全店）。
//   stores=選択肢、allLabel=「すべて」の表示、single=1店だけなら その店（絞り込みを出さない）。
export type StoreScope = { stores: { id: string; name: string }[]; allLabel: string; single: { id: string; name: string } | null };
export async function reportStoreScope(supabase: SupabaseClient, meId: string): Promise<StoreScope> {
  const today = new Date().toISOString().slice(0, 10);
  const { data: grants } = await supabase
    .from("role_grants").select("role, scope, scope_id")
    .eq("person_id", meId).is("end_on", null).lte("start_on", today);
  const g = (grants ?? []) as { role: string; scope: string; scope_id: string | null }[];
  const isMas = g.some((x) => x.role === "MAS" && x.scope === "all");

  let stores: { id: string; name: string }[] = [];
  let allLabel = "すべての店";
  if (isMas) {
    const { data } = await supabase.from("stores").select("id, name").order("name");
    stores = (data ?? []) as { id: string; name: string }[];
  } else {
    const areaIds = g.filter((x) => x.role === "AREA" && x.scope === "area" && x.scope_id).map((x) => x.scope_id!);
    const storeIds = g.filter((x) => x.role === "LEA" && x.scope === "store" && x.scope_id).map((x) => x.scope_id!);
    const companyIds = g.filter((x) => x.role === "FC" && x.scope_id).map((x) => x.scope_id!);
    const seen = new Map<string, { id: string; name: string }>();
    if (storeIds.length) { const { data } = await supabase.from("stores").select("id, name").in("id", storeIds); (data ?? []).forEach((s) => seen.set(s.id, s)); }
    if (areaIds.length) { const { data } = await supabase.from("stores").select("id, name").in("area_id", areaIds); (data ?? []).forEach((s) => seen.set(s.id, s)); }
    if (companyIds.length) { const { data } = await supabase.from("stores").select("id, name").in("company_id", companyIds).eq("operation_type", "fc"); (data ?? []).forEach((s) => seen.set(s.id, s)); }
    stores = [...seen.values()].sort((a, b) => a.name.localeCompare(b.name, "ja"));
    allLabel = (areaIds.length || companyIds.length) ? "担当の店すべて" : "すべての店";
  }
  return { stores, allLabel, single: stores.length === 1 ? stores[0] : null };
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// 店の名前（まとめて1回）
async function storeNames(supabase: SupabaseClient, ids: string[]): Promise<Map<string, string>> {
  const uniq = [...new Set(ids)];
  if (uniq.length === 0) return new Map();
  const { data } = await supabase.from("stores").select("id, name").in("id", uniq);
  return new Map(((data ?? []) as { id: string; name: string }[]).map((x) => [x.id, x.name]));
}
// 働いた場所の表示（例「店A・店B・オフィス」）。何も無ければ null。
export function placeLabel(ids: string[] | null | undefined, office: boolean | null | undefined, names: Map<string, string>): string | null {
  const parts = (ids ?? []).map((id) => names.get(id) ?? "店");
  if (office) parts.push("オフィス");
  return parts.length ? parts.join("・") : null;
}

// 一覧（要約）。RLSで範囲は自動で絞られる。ページ送り（limit+1でhasMore判定）。
export async function listDailyReports(
  supabase: SupabaseClient,
  opts: { storeId?: string; date?: string; personId?: string; onlyLow?: boolean; limit: number; offset: number },
): Promise<{ rows: ReportRow[]; hasMore: boolean }> {
  let qb = supabase
    .from("daily_reports")
    .select("id, report_date, quality, on_time, person_id, worked_store_ids, worked_office, people(display_name), stores(name)")
    .eq("status", "submitted")
    .order("report_date", { ascending: false })
    .range(opts.offset, opts.offset + opts.limit); // limit+1件
  if (opts.storeId && UUID_RE.test(opts.storeId)) qb = qb.or(`store_id.eq.${opts.storeId},worked_store_ids.cs.{${opts.storeId}}`); // 働いた店のどれか
  if (opts.date) qb = qb.eq("report_date", opts.date);
  if (opts.personId) qb = qb.eq("person_id", opts.personId);
  if (opts.onlyLow) qb = qb.lte("quality", 2);
  const { data } = await qb;
  const raw = (data ?? []) as unknown as {
    id: string; report_date: string; quality: number | null; on_time: boolean | null;
    person_id: string; people: { display_name: string } | null; stores: { name: string } | null;
    worked_store_ids: string[] | null; worked_office: boolean | null;
  }[];
  const page = raw.slice(0, opts.limit);
  const names = await storeNames(supabase, page.flatMap((r) => r.worked_store_ids ?? []));
  // 1行の要約（良かったこと優先・なければ最初の答え）
  const ids = page.map((r) => r.id);
  const snippets = new Map<string, string>();
  if (ids.length) {
    const { data: ans } = await supabase
      .from("daily_report_answers")
      .select("report_id, value_text, daily_report_items(item_key, sort_order)")
      .in("report_id", ids);
    const byReport = new Map<string, { key: string; sort: number; v: string }[]>();
    for (const a of (ans ?? []) as unknown as { report_id: string; value_text: string | null; daily_report_items: { item_key: string; sort_order: number } | null }[]) {
      const v = (a.value_text ?? "").trim();
      if (!v) continue;
      const arr = byReport.get(a.report_id) ?? [];
      arr.push({ key: a.daily_report_items?.item_key ?? "", sort: a.daily_report_items?.sort_order ?? 99, v });
      byReport.set(a.report_id, arr);
    }
    for (const [rid, arr] of byReport) {
      arr.sort((x, y) => (x.key === "good" ? -1 : y.key === "good" ? 1 : x.sort - y.sort));
      snippets.set(rid, arr[0].v.replace(/\s+/g, " ").slice(0, 60));
    }
  }
  const rows: ReportRow[] = page.map((r) => ({
    id: r.id, report_date: r.report_date, quality: r.quality, on_time: r.on_time,
    person_id: r.person_id, person_name: r.people?.display_name ?? "—",
    store_name: placeLabel(r.worked_store_ids, r.worked_office, names) ?? r.stores?.name ?? null, snippet: snippets.get(r.id) ?? "",
  }));
  return { rows, hasMore: raw.length > opts.limit };
}

export type ReportDetail = {
  id: string; report_date: string; quality: number | null; on_time: boolean | null;
  person_id: string; person_name: string; store_name: string | null; first_submitted_at: string | null;
  answers: { label: string; value: string }[];
} | null;

export async function getDailyReportDetail(supabase: SupabaseClient, reportId: string): Promise<ReportDetail> {
  const { data } = await supabase
    .from("daily_reports")
    .select("id, report_date, quality, on_time, person_id, first_submitted_at, worked_store_ids, worked_office, people(display_name), stores(name)")
    .eq("id", reportId)
    .maybeSingle();
  if (!data) return null;
  const d = data as unknown as { id: string; report_date: string; quality: number | null; on_time: boolean | null; person_id: string; first_submitted_at: string | null; people: { display_name: string } | null; stores: { name: string } | null; worked_store_ids: string[] | null; worked_office: boolean | null };
  const names = await storeNames(supabase, d.worked_store_ids ?? []);
  const { data: ans } = await supabase
    .from("daily_report_answers")
    .select("value_text, daily_report_items(label, sort_order, active)")
    .eq("report_id", reportId);
  const answers = ((ans ?? []) as unknown as { value_text: string | null; daily_report_items: { label: string; sort_order: number } | null }[])
    .map((a) => ({ label: a.daily_report_items?.label ?? "", value: (a.value_text ?? "").trim(), sort: a.daily_report_items?.sort_order ?? 99 }))
    .filter((a) => a.value)
    .sort((x, y) => x.sort - y.sort)
    .map(({ label, value }) => ({ label, value }));
  return {
    id: d.id, report_date: d.report_date, quality: d.quality, on_time: d.on_time, person_id: d.person_id,
    person_name: d.people?.display_name ?? "—", store_name: placeLabel(d.worked_store_ids, d.worked_office, names) ?? d.stores?.name ?? null,
    first_submitted_at: d.first_submitted_at, answers,
  };
}

// 個人ページの日報カード用：今月の純/結果 と、直近7日の営業クオリティ
export type PersonDailySummary = {
  pureRate: number | null; resultRate: number | null; shouldDays: number;
  last7: { date: string; quality: number | null }[];
};
export async function getPersonDailySummary(supabase: SupabaseClient, personId: string): Promise<PersonDailySummary> {
  const today = jstToday();
  const from = today.slice(0, 7) + "-01";
  const { data: rate } = await supabase.rpc("daily_report_rates", { p_person: personId, p_from: from, p_to: today });
  const rr = (Array.isArray(rate) ? rate[0] : rate) as { should_days: number; pure_days: number; result_days: number } | undefined;
  const should = rr?.should_days ?? 0;
  const pureRate = should > 0 ? Math.round(((rr?.pure_days ?? 0) / should) * 100) : null;
  const resultRate = should > 0 ? Math.round(((rr?.result_days ?? 0) / should) * 100) : null;
  const from7 = addDays(today, -6);
  const { data: reps } = await supabase
    .from("daily_reports").select("report_date, quality")
    .eq("person_id", personId).eq("status", "submitted")
    .gte("report_date", from7).lte("report_date", today);
  const byDate = new Map((reps ?? []).map((r) => [r.report_date as string, r.quality as number | null]));
  const last7: { date: string; quality: number | null }[] = [];
  for (let i = 6; i >= 0; i--) { const d = addDays(today, -i); last7.push({ date: d, quality: byDate.get(d) ?? null }); }
  return { pureRate, resultRate, shouldDays: should, last7 };
}

// その日が休みに登録されているか
export async function isDayOff(supabase: SupabaseClient, personId: string, date: string): Promise<boolean> {
  const { data } = await supabase
    .from("daily_report_days_off")
    .select("id")
    .eq("person_id", personId)
    .eq("off_date", date)
    .maybeSingle();
  return !!data;
}

// ===== 提出率95%（目標・全体の率・店ごと・まだの人のフォロー） =====
export type RateSummary = {
  from: string; to: string; people: number; should_days: number; pure_days: number; result_days: number;
  pure_rate: number | null; result_rate: number | null; target_rate: number; target_basis: "result" | "pure";
};
export async function rateSummary(supabase: SupabaseClient, from: string, to: string): Promise<RateSummary | null> {
  const { data } = await supabase.rpc("daily_report_rate_summary", { p_from: from, p_to: to });
  return (data as RateSummary) ?? null;
}
export type StoreRate = { store_id: string; store_name: string; people: number; should_days: number; pure_days: number; result_days: number };
// 店ごとの率（期間の合計）。関数は月ごとに返すので、ここで店ごとに足す。
export async function storeRates(supabase: SupabaseClient, from: string, to: string): Promise<StoreRate[]> {
  const { data } = await supabase.rpc("daily_report_store_month_rates", { p_from: from, p_to: to });
  const m = new Map<string, StoreRate>();
  for (const r of (data ?? []) as StoreRate[]) {
    const e = m.get(r.store_id) ?? { store_id: r.store_id, store_name: r.store_name, people: 0, should_days: 0, pure_days: 0, result_days: 0 };
    e.people = Math.max(e.people, r.people); e.should_days += r.should_days; e.pure_days += r.pure_days; e.result_days += r.result_days;
    m.set(r.store_id, e);
  }
  return [...m.values()];
}
export type MissingFollow = { person_id: string; display_name: string; store_name: string | null; followed_at: string | null; followed_by_name: string | null; follow_count: number };
export async function missingFollow(supabase: SupabaseClient, date: string, storeId?: string): Promise<MissingFollow[]> {
  const { data } = await supabase.rpc("daily_report_missing_follow", { p_date: date, p_store: storeId ?? null });
  return (data ?? []) as MissingFollow[];
}
// 自分のくり返しの休み（今も続いている曜日）
export async function myWeeklyOff(supabase: SupabaseClient, personId: string): Promise<number[]> {
  const { data } = await supabase.from("daily_report_weekly_off").select("weekday").eq("person_id", personId).is("ends_on", null);
  return ((data ?? []) as { weekday: number }[]).map((r) => r.weekday).sort();
}
// 率（%・小数1けた）。分母0なら null。
export function ratePct(num: number, den: number): number | null {
  return den > 0 ? Math.round((num / den) * 1000) / 10 : null;
}
