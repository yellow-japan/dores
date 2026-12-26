import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { featureStates, stateOf } from "@/lib/widgets";
import { jstDate, monthStart, monthEnd, shiftMonth } from "@/lib/store-page";
import type { LaborLine } from "@/lib/labor";

export const dynamic = "force-dynamic";
const yen = (n: number | null) => (n == null ? "—" : "¥" + Math.round(n).toLocaleString());
const pct = (n: number | null) => (n == null ? "—" : `${Math.round(n * 100)}%`);
const METHOD: Record<string, string> = { manual: "塗り", rakushifu_paste: "らくしふ", dores_shift: "シフト" };
const SALEMODE: Record<string, string> = { target: "目標", budget: "予算", recent: "直近", actual: "実際", manual: "手入力" };

export default async function LaborMonthPage({ searchParams }: { searchParams: Promise<{ s?: string; m?: string }> }) {
  const sp = await searchParams;
  const supabase = await createClient();
  const storeId = sp.s;
  if (!storeId) return <div className="rounded-[18px] border border-line bg-surface p-6 text-ink shadow-[0_8px_24px_rgba(0,0,0,0.18)]">店舗が指定されていません。</div>;
  if (stateOf(await featureStates(supabase), "labor_sim") !== "available") {
    return <div className="mx-auto mt-2 max-w-md rounded-[18px] border border-line bg-surface p-6 text-ink shadow-[0_8px_24px_rgba(0,0,0,0.18)]">人時売上シミュレーターはまだ使えません。</div>;
  }
  const { data: canSee } = await supabase.rpc("can_see_sales", { p_store_id: storeId });
  if (canSee !== true) return <div className="mx-auto mt-2 max-w-md rounded-[18px] border border-line bg-surface p-6 text-ink shadow-[0_8px_24px_rgba(0,0,0,0.18)]">この店の数字は見られません。</div>;

  const ms = /^\d{4}-\d{2}$/.test(sp.m ?? "") ? `${sp.m}-01` : monthStart(jstDate());
  const me = monthEnd(ms);
  const today = jstDate();
  const [{ data: store }, { data: plans }, { data: tgt }, { data: bud }, { data: act }] = await Promise.all([
    supabase.from("stores").select("name").eq("id", storeId).maybeSingle(),
    supabase.from("labor_plan").select("business_date, lines, help_out, total_hours, labor_cost, sales_mode, input_method").eq("store_id", storeId).gte("business_date", ms).lte("business_date", me),
    supabase.from("store_target_daily").select("business_date, amount").eq("store_id", storeId).gte("business_date", ms).lte("business_date", me),
    supabase.from("store_budget_daily").select("business_date, amount").eq("store_id", storeId).gte("business_date", ms).lte("business_date", me),
    supabase.from("store_daily_sales").select("business_date, net_sales").eq("store_id", storeId).gte("business_date", ms).lte("business_date", me),
  ]);
  const tgtM = new Map((tgt ?? []).map((r: { business_date: string; amount: number }) => [r.business_date, Number(r.amount)]));
  const budM = new Map((bud ?? []).map((r: { business_date: string; amount: number }) => [r.business_date, Number(r.amount)]));
  const actM = new Map((act ?? []).map((r: { business_date: string; net_sales: number | null }) => [r.business_date, r.net_sales == null ? null : Number(r.net_sales)]));

  type HelpSeg = { start: number; end: number };
  type P = { business_date: string; lines: LaborLine[]; help_out: HelpSeg[] | null; total_hours: number | null; labor_cost: number | null; sales_mode: string; input_method: string };
  const rows = ((plans ?? []) as P[]).map((p) => {
    const headcount = new Set((p.lines ?? []).map((l) => l.person_id || l.name)).size;
    const planSales = p.sales_mode === "actual" ? actM.get(p.business_date) ?? null
      : p.sales_mode === "budget" ? budM.get(p.business_date) ?? null
      : p.sales_mode === "recent" ? (budM.get(p.business_date) ?? tgtM.get(p.business_date) ?? null)
      : p.sales_mode === "manual" ? null
      : tgtM.get(p.business_date) ?? null; // target
    const actual = actM.get(p.business_date) ?? null;
    const h = p.total_hours == null ? null : Number(p.total_hours);
    const cost = p.labor_cost == null ? null : Number(p.labor_cost);
    return {
      date: p.business_date, headcount, h, cost, method: p.input_method, mode: p.sales_mode,
      sphPlan: planSales != null && h ? Math.round(planSales / h) : null,
      ratePlan: planSales && cost != null ? cost / planSales : null,
      sphAct: actual != null && h ? Math.round(actual / h) : null,
      rateAct: actual && cost != null ? cost / actual : null,
      past: p.business_date < today,
    };
  }).sort((a, b) => a.date.localeCompare(b.date));

  const tot = {
    h: rows.reduce((a, r) => a + (r.h ?? 0), 0),
    cost: rows.reduce((a, r) => a + (r.cost ?? 0), 0),
  };

  // ヘルプの出し／受け（時間の合計・参考）。labor_help から：出した＝from_store、受けた＝to_store。
  const sumSeg = (segs: { start: number; end: number }[]) => (segs ?? []).reduce((a, s) => a + Math.max(0, (Number(s.end) - Number(s.start))), 0);
  const { data: helpRows } = await supabase.from("labor_help").select("from_store, to_store, segments")
    .gte("business_date", ms).lte("business_date", me)
    .or(`from_store.eq.${storeId},to_store.eq.${storeId}`);
  type HR = { from_store: string; to_store: string; segments: { start: number; end: number }[] };
  const HRs = (helpRows ?? []) as HR[];
  const helpOutMin = HRs.filter((h) => h.from_store === storeId).reduce((a, h) => a + sumSeg(h.segments), 0);
  const helpInMin = HRs.filter((h) => h.to_store === storeId).reduce((a, h) => a + sumSeg(h.segments), 0);
  const h1 = (min: number) => Math.round((min / 60) * 10) / 10;

  const mLabel = `${Number(ms.slice(0, 4))}年${Number(ms.slice(5, 7))}月`;
  return (
    <div className="mx-auto w-full max-w-4xl px-4 pb-24 pt-4">
      <div className="flex flex-wrap items-center gap-2">
        <Link href={`/labor?s=${storeId}`} className="dores-label-cream inline-flex min-h-11 items-center text-sm text-ink">‹ 日の画面</Link>
        <h1 className="dores-title-cream text-xl font-bold text-ink">人時売上（月）— {store?.name ?? ""}</h1>
      </div>
      <div className="mt-2 flex items-center gap-2">
        <Link href={`/labor/month?s=${storeId}&m=${shiftMonth(ms, -1).slice(0, 7)}`} className="rounded-lg border border-line bg-surface px-3 py-1.5 text-ink">◀</Link>
        <span className="font-bold text-ink">{mLabel}</span>
        <Link href={`/labor/month?s=${storeId}&m=${shiftMonth(ms, 1).slice(0, 7)}`} className="rounded-lg border border-line bg-surface px-3 py-1.5 text-ink">▶</Link>
      </div>

      <div className="mt-3 overflow-x-auto rounded-2xl border border-line bg-surface shadow-lg shadow-black/40">
        <table className="w-full min-w-[640px] text-sm">
          <thead className="bg-[#F7E3CC] text-xs text-ink">
            <tr>
              <th className="px-2 py-2 text-left">日</th><th className="px-2 py-2 text-right">人数</th>
              <th className="px-2 py-2 text-right">総労働</th><th className="px-2 py-2 text-right">人件費</th>
              <th className="px-2 py-2 text-right">人件費率(予定)</th><th className="px-2 py-2 text-right">人時売上(予定)</th>
              <th className="px-2 py-2 text-right">人件費率(実績)</th><th className="px-2 py-2 text-right">人時売上(実績)</th>
              <th className="px-2 py-2 text-center">入れ方</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 ? <tr><td colSpan={9} className="px-3 py-4 text-center text-ink-sub">この月のシフトはまだありません</td></tr> : rows.map((r) => (
              <tr key={r.date} className="border-t border-line">
                <td className="px-2 py-1.5"><Link href={`/labor?s=${storeId}`} className="text-ink hover:underline">{Number(r.date.slice(5, 7))}/{Number(r.date.slice(8, 10))}</Link></td>
                <td className="px-2 py-1.5 text-right text-ink">{r.headcount}</td>
                <td className="px-2 py-1.5 text-right text-ink">{r.h ?? "—"}h</td>
                <td className="px-2 py-1.5 text-right text-ink">{yen(r.cost)}</td>
                <td className="px-2 py-1.5 text-right text-ink">{pct(r.ratePlan)}</td>
                <td className="px-2 py-1.5 text-right font-bold text-accent-strong">{yen(r.sphPlan)}</td>
                <td className="px-2 py-1.5 text-right text-ink">{r.past ? pct(r.rateAct) : "—"}</td>
                <td className="px-2 py-1.5 text-right font-bold text-[#4E6B2E]">{r.past ? yen(r.sphAct) : "—"}</td>
                <td className="px-2 py-1.5 text-center text-[11px] text-ink-sub">{METHOD[r.method] ?? r.method}・{SALEMODE[r.mode] ?? r.mode}</td>
              </tr>
            ))}
            {rows.length > 0 && (
              <tr className="border-t-2 border-line bg-white/[0.06] font-bold">
                <td className="px-2 py-2 text-ink">月計</td><td></td>
                <td className="px-2 py-2 text-right text-ink">{Math.round(tot.h * 10) / 10}h</td>
                <td className="px-2 py-2 text-right text-ink">{yen(tot.cost)}</td>
                <td colSpan={5}></td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      {(helpOutMin > 0 || helpInMin > 0) && (
        <div className="mt-3 grid grid-cols-2 gap-2 sm:max-w-sm">
          <div className="rounded-xl border border-slate-300/30 bg-slate-500/10 px-3 py-2 text-center">
            <p className="text-xs text-ink-sub">他店へ出したヘルプ</p>
            <p className="text-lg font-black text-slate-100">{h1(helpOutMin)} h</p>
          </div>
          <div className="rounded-xl border border-[#4E6B2E]/40 bg-[#E6EDDC] px-3 py-2 text-center">
            <p className="text-xs text-ink-sub">他店から受けたヘルプ</p>
            <p className="text-lg font-black text-[#4E6B2E]">{h1(helpInMin)} h</p>
          </div>
        </div>
      )}
      <p className="mt-2 text-[11px] text-ink-sub">予定＝選んだ売上（目標/予算/直近）で計算。実績＝終わった日はダイニーの実売上で計算。日を押すとその日の画面へ。ヘルプ時間は参考（出した＝よそで働いた分・受けた＝よそから来た分）。</p>
    </div>
  );
}
