// ホームのいちばん上の「今日カード」（サーバー専用）。見た目は1つのカード、中身だけを立場でかえる。
//   アルバイト：今日のシフト（何時から何時・どの店）＋「シフトの希望を出す」。締切が近いときは締切も。
//   店長・社員：自分の店の今日（昨日の売上と予算比・今月の着地予想・今日の出勤の人数）。押すと店舗ページへ。
//   SV・マネージャー：担当の店の短い一覧（着地予想と予算比）。
//   本部・代表：出さない（今の「人材力」のカードのまま）。
//   売上が見られない人には数字を出さない（sales_overview は見られる店だけを返す＝can_see_sales）。
import type { SupabaseClient } from "@supabase/supabase-js";
import { jstDate } from "@/lib/store-page";
import { shiftPeriodFor, hhmm } from "@/lib/shifts";
import { loadSalesOverview, type OverviewRow } from "@/lib/sales-overview";

export type TodayCard =
  | {
      kind: "part";
      today: { store: string; times: string[] } | null; // 今日のシフト
      next: { date: string; time: string } | null;      // 今日がないときの次の出勤
      deadline: { date: string; daysLeft: number } | null; // 締切が近い（まだ出していない）
    }
  | {
      kind: "store";
      storeId: string; storeName: string;
      daySales: number | null; dayRate: number | null; forecast: number | null; forecastRate: number | null;
      seesSales: boolean;
      working: number | null; // 今日の出勤の人数
    }
  | {
      kind: "area";
      stores: { id: string; name: string; forecast: number | null; rate: number | null }[];
      more: number;
    }
  | null;

const md = (s: string) => `${Number(s.slice(5, 7))}/${Number(s.slice(8, 10))}`;
const segText = (segs: { start: number; end: number }[]) => segs.map((g) => `${hhmm(g.start)}〜${hhmm(g.end)}`);

export async function loadTodayCard(
  supabase: SupabaseClient,
  o: { meId: string; level: number; isPart: boolean; isRep: boolean; storeId: string | null; useShifts: boolean; storeOn: boolean },
): Promise<TodayCard> {
  if (o.isRep || o.level >= 6) return null; // 本部・代表は今の「人材力」のまま
  const today = jstDate();

  // --- アルバイト：今日のシフト ---
  if (o.isPart) {
    if (!o.useShifts) return null; // 店のシフトがオフなら出さない（今のまま）
    let per = shiftPeriodFor(today);
    if (today > per.deadline) { const n = new Date(per.end + "T00:00:00Z"); n.setUTCDate(n.getUTCDate() + 1); per = shiftPeriodFor(n.toISOString().slice(0, 10)); }
    const [{ data: todays }, { data: next }, { data: reqs }, { data: offs }] = await Promise.all([
      supabase.from("shifts").select("segments, stores(name)").eq("person_id", o.meId).eq("business_date", today),
      supabase.from("shifts").select("business_date, segments").eq("person_id", o.meId).gt("business_date", today).order("business_date").limit(1).maybeSingle(),
      supabase.from("shift_requests").select("business_date").eq("person_id", o.meId).gte("business_date", per.start).lte("business_date", per.end).limit(1),
      supabase.from("shift_day_off").select("business_date").eq("person_id", o.meId).gte("business_date", per.start).lte("business_date", per.end).limit(1),
    ]);
    const rows = (todays ?? []) as unknown as { segments: { start: number; end: number }[] | null; stores: { name: string } | null }[];
    const segs = rows.flatMap((r) => r.segments ?? []).sort((a, b) => a.start - b.start);
    const n = next as { business_date: string; segments: { start: number; end: number }[] | null } | null;
    const submitted = ((reqs ?? []) as unknown[]).length > 0 || ((offs ?? []) as unknown[]).length > 0;
    const daysLeft = Math.ceil((new Date(per.deadline + "T00:00:00Z").getTime() - new Date(today + "T00:00:00Z").getTime()) / 86400000);
    return {
      kind: "part",
      today: segs.length ? { store: rows[0]?.stores?.name ?? "お店", times: segText(segs) } : null,
      next: !segs.length && n ? { date: md(n.business_date.slice(0, 10)), time: (n.segments ?? [])[0] ? `${hhmm(n.segments![0].start)}〜` : "" } : null,
      deadline: !submitted && daysLeft >= 0 && daysLeft <= 5 ? { date: md(per.deadline), daysLeft } : null,
    };
  }

  if (!o.storeOn) return null; // 店舗ページが使えない会社では、店の今日は出さない

  // --- SV・マネージャー：担当の店 ---
  if (o.level === 5) {
    const { data: grants } = await supabase.from("role_grants").select("role, scope, scope_id")
      .eq("person_id", o.meId).in("role", ["AREA", "MGR"]).is("end_on", null).lte("start_on", today);
    const g = (grants ?? []) as { role: string; scope: string; scope_id: string | null }[];
    const areaIds = g.filter((x) => x.scope === "area" && x.scope_id).map((x) => x.scope_id!);
    const storeIds = new Set(g.filter((x) => x.scope === "store" && x.scope_id).map((x) => x.scope_id!));
    const { rows } = await loadSalesOverview(supabase, jstDate(-1));
    const mine = rows.filter((r: OverviewRow) => storeIds.has(r.store_id) || (r.area_id && areaIds.includes(r.area_id)))
      .filter((r) => r.store_status !== "preparing");
    if (mine.length === 0) return null;
    const sorted = [...mine].sort((a, b) => (a.forecast_budget_rate ?? 9) - (b.forecast_budget_rate ?? 9)); // 予算比の低い店を上に
    return {
      kind: "area",
      stores: sorted.slice(0, 5).map((r) => ({ id: r.store_id, name: r.store_name, forecast: r.forecast_sales, rate: r.forecast_budget_rate })),
      more: Math.max(0, sorted.length - 5),
    };
  }

  // --- 店長・社員：自分の店の今日 ---
  if (o.level >= 3 && o.storeId) {
    const [{ rows }, { data: st }, cnt] = await Promise.all([
      loadSalesOverview(supabase, jstDate(-1)),
      supabase.from("stores").select("name").eq("id", o.storeId).maybeSingle(),
      supabase.from("shifts").select("person_id", { count: "exact", head: true }).eq("store_id", o.storeId).eq("business_date", today),
    ]);
    const r = rows.find((x) => x.store_id === o.storeId) ?? null; // 見られないときは無い＝数字を出さない
    return {
      kind: "store", storeId: o.storeId, storeName: (st as { name: string } | null)?.name ?? r?.store_name ?? "お店",
      daySales: r?.day_sales ?? null, dayRate: r?.day_budget_rate ?? null,
      forecast: r?.forecast_sales ?? null, forecastRate: r?.forecast_budget_rate ?? null,
      seesSales: !!r,
      working: cnt.error ? null : (cnt.count ?? 0),
    };
  }
  return null;
}
