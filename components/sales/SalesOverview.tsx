"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { OverviewRow, OverviewThresholds } from "@/lib/sales-overview";

const yen = (n: number | null | undefined) => (n == null ? "—" : "¥" + Math.round(n).toLocaleString());
const pct = (r: number | null | undefined) => (r == null ? "—" : Math.round(r * 100) + "%");
function addDays(ymd: string, n: number): string {
  const [y, m, d] = ymd.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + n));
  return dt.toISOString().slice(0, 10);
}

type SortKey = "day_sales" | "mtd_sales" | "forecast_sales" | "day_budget_rate" | "mtd_cost_rate";

// 合計（見られる店だけの行から）。率は合計どうしで出す。
function totalOf(rows: OverviewRow[]): OverviewRow {
  const s = (f: (r: OverviewRow) => number | null) => rows.reduce((a, r) => a + (f(r) ?? 0), 0);
  const dSales = s((r) => r.day_sales), dBud = s((r) => r.day_budget), dPy = s((r) => r.day_prevyear);
  const mSales = s((r) => r.mtd_sales), mBud = s((r) => r.mtd_budget);
  const fSales = s((r) => r.forecast_sales), mB = s((r) => r.month_budget), mT = s((r) => r.month_target);
  const dG = s((r) => r.day_guests), mG = s((r) => r.mtd_guests);
  const dLab = s((r) => r.day_labor), mLab = s((r) => r.mtd_labor);
  const dPur = s((r) => (r.day_food ?? 0) + (r.day_drink ?? 0)), mPur = s((r) => r.mtd_purchase);
  const div = (a: number, b: number) => (b > 0 ? a / b : null);
  return {
    store_id: "", store_name: "合計", area_id: null, area_name: null,
    day_sales: dSales, day_budget: dBud, day_budget_rate: div(dSales, dBud), day_prevyear: dPy, day_prevyear_rate: div(dSales, dPy),
    mtd_sales: mSales, mtd_budget: mBud, mtd_budget_rate: div(mSales, mBud),
    forecast_sales: fSales, forecast_budget_rate: div(fSales, mB), forecast_target_rate: div(fSales, mT), month_budget: mB, month_target: mT,
    day_guests: dG, mtd_guests: mG, day_aov: dG > 0 ? Math.round(dSales / dG) : null, mtd_aov: mG > 0 ? Math.round(mSales / mG) : null,
    day_labor: dLab, mtd_labor: mLab, day_sph: dLab > 0 ? Math.round(dSales / dLab) : null, mtd_sph: mLab > 0 ? Math.round(mSales / mLab) : null,
    day_food: null, day_drink: null, mtd_purchase: mPur, day_cost_rate: div(dPur, dSales), mtd_cost_rate: div(mPur, mSales),
    budget_cost_rate: null,
  };
}

export default function SalesOverview({ date, rows, thresholds, areas }: {
  date: string; rows: OverviewRow[]; thresholds: OverviewThresholds; areas: { id: string; name: string }[];
}) {
  const router = useRouter();
  const [area, setArea] = useState<string>("all");
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 } | null>(null);

  const go = (d: string) => router.push(`/sales/overview?d=${d}`);
  const today = new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10);
  const canNext = date < addDays(today, -1);

  const rateColor = (r: number | null) => (r == null ? "text-white/80" : r >= thresholds.budget_good ? "text-emerald-300" : r < thresholds.budget_bad ? "text-rose-300" : "text-white");
  const costColor = (c: number | null, bcr: number | null) => (c == null || bcr == null ? "text-white/80" : c > bcr ? "text-rose-300" : "text-emerald-300");

  // エリアで絞る → エリアごとにまとめる
  const shown = area === "all" ? rows : rows.filter((r) => r.area_id === area);
  const groups = useMemo(() => {
    const byArea = new Map<string, { name: string; rows: OverviewRow[] }>();
    for (const r of shown) {
      const k = r.area_id ?? "none";
      if (!byArea.has(k)) byArea.set(k, { name: r.area_name ?? "（エリアなし）", rows: [] });
      byArea.get(k)!.rows.push(r);
    }
    const sortRows = (rs: OverviewRow[]) => sort ? [...rs].sort((a, b) => (((a[sort.key] ?? -Infinity) as number) - ((b[sort.key] ?? -Infinity) as number)) * sort.dir) : rs;
    return [...byArea.values()].map((g) => ({ ...g, rows: sortRows(g.rows) }));
  }, [shown, sort]);

  const onSort = (key: SortKey) => setSort((s) => (s && s.key === key ? { key, dir: (s.dir === 1 ? -1 : 1) } : { key, dir: -1 }));
  const sortMark = (key: SortKey) => (sort?.key === key ? (sort.dir === 1 ? " ▲" : " ▼") : "");

  const th = "whitespace-nowrap px-2 py-1.5 text-left text-[11px] font-bold text-white/70";
  const sortTh = (key: SortKey, label: string) => (
    <th className={th}><button onClick={() => onSort(key)} className="hover:text-white">{label}{sortMark(key)}</button></th>
  );
  const nameCell = "sticky left-0 z-10 whitespace-nowrap px-2 py-2 text-sm";

  function Row({ r, kind }: { r: OverviewRow; kind: "store" | "area" | "all" }) {
    const bg = kind === "store" ? "bg-neutral-900" : kind === "area" ? "bg-white/[0.06]" : "bg-amber-400/15";
    const strong = kind !== "store";
    return (
      <tr className={`border-b border-white/5 ${kind !== "store" ? "font-bold" : ""}`}>
        <td className={`${nameCell} ${bg} ${strong ? "text-white" : ""}`}>
          {kind === "store" ? <Link href={`/store?s=${r.store_id}`} className="text-white hover:underline">{r.store_name}</Link>
            : <span className="text-white/90">{r.store_name}{kind === "area" ? "（エリア計）" : ""}</span>}
        </td>
        {/* 前日売上（大きめ） */}
        <td className="whitespace-nowrap px-2 py-2">
          <div className="text-base font-black text-white">{yen(r.day_sales)}</div>
          <div className="text-[10px]"><span className={rateColor(r.day_budget_rate)}>予{pct(r.day_budget_rate)}</span> <span className="text-white/45">前年{pct(r.day_prevyear_rate)}</span></div>
        </td>
        {/* 今月累計 */}
        <td className="whitespace-nowrap px-2 py-2">
          <div className="text-sm text-white/90">{yen(r.mtd_sales)}</div>
          <div className={`text-[10px] ${rateColor(r.mtd_budget_rate)}`}>予{pct(r.mtd_budget_rate)}</div>
        </td>
        {/* 着地予想（中ぐらい） */}
        <td className="whitespace-nowrap px-2 py-2">
          <div className="text-sm font-bold text-amber-200">{yen(r.forecast_sales)}</div>
          <div className="text-[10px]"><span className={rateColor(r.forecast_budget_rate)}>予{pct(r.forecast_budget_rate)}</span> <span className="text-white/45">目{pct(r.forecast_target_rate)}</span></div>
        </td>
        {/* 客数 */}
        <td className="whitespace-nowrap px-2 py-2 text-xs text-white/80">{r.day_guests ?? "—"}<span className="text-white/35"> / {r.mtd_guests ?? "—"}</span></td>
        {/* 客単価 */}
        <td className="whitespace-nowrap px-2 py-2 text-xs text-white/80">{yen(r.day_aov)}<span className="text-white/35"> / {yen(r.mtd_aov)}</span></td>
        {/* 人時売上 */}
        <td className="whitespace-nowrap px-2 py-2 text-xs">{r.day_sph == null && r.mtd_sph == null ? <span className="text-white/35">準備中</span> : <span className="text-white/80">{yen(r.day_sph)}<span className="text-white/35"> / {yen(r.mtd_sph)}</span></span>}</td>
        {/* 仕入れ原価率 */}
        <td className="whitespace-nowrap px-2 py-2 text-xs">{r.day_cost_rate == null && r.mtd_cost_rate == null ? <span className="text-white/35">準備中</span> : <span><span className={costColor(r.day_cost_rate, r.budget_cost_rate)}>{pct(r.day_cost_rate)}</span><span className="text-white/35"> / {pct(r.mtd_cost_rate)}</span></span>}</td>
      </tr>
    );
  }

  return (
    <div className="space-y-3">
      {/* 日付・エリア */}
      <div className="flex flex-wrap items-center gap-2">
        <button onClick={() => go(addDays(date, -1))} className="rounded-lg border border-white/15 bg-black/30 px-3 py-1.5 text-sm text-white/80">‹ 前の日</button>
        <input type="date" value={date} max={addDays(today, -1)} onChange={(e) => e.target.value && go(e.target.value)}
          className="rounded-lg border border-white/15 bg-black/30 px-2 py-1.5 text-sm text-white" />
        <button onClick={() => canNext && go(addDays(date, 1))} disabled={!canNext} className="rounded-lg border border-white/15 bg-black/30 px-3 py-1.5 text-sm text-white/80 disabled:opacity-30">次の日 ›</button>
        <select value={area} onChange={(e) => setArea(e.target.value)} className="ml-auto rounded-lg border border-white/15 bg-black/30 px-2 py-1.5 text-sm text-white">
          <option value="all">全エリア</option>
          {areas.map((a) => <option key={a.id} value={a.id} className="bg-neutral-800">{a.name}</option>)}
        </select>
      </div>

      {shown.length === 0 ? (
        <p className="text-sm text-white/55">見られる店がありません。</p>
      ) : (
        <div className="overflow-x-auto rounded-2xl border border-white/10">
          <table className="min-w-[760px] border-collapse">
            <thead>
              <tr className="border-b border-white/10 bg-white/[0.03]">
                <th className={`${nameCell} ${th} bg-neutral-900`}>店</th>
                {sortTh("day_sales", "前日売上")}
                {sortTh("mtd_sales", "今月累計")}
                {sortTh("forecast_sales", "着地予想")}
                <th className={th}>客数<span className="text-white/35"> 前/累</span></th>
                <th className={th}>客単価</th>
                <th className={th}>人時売上</th>
                {sortTh("mtd_cost_rate", "原価率")}
              </tr>
            </thead>
            <tbody>
              {groups.map((g) => (
                <GroupRows key={g.name} g={g} Row={Row} totalOf={totalOf} showArea={area === "all"} />
              ))}
              {groups.length > 0 && <Row r={totalOf(shown)} kind="all" />}
            </tbody>
          </table>
        </div>
      )}
      <p className="text-[11px] text-white/40">初期は昨日。予算比100%以上=緑/95%未満=赤。原価率は予算原価率より高いと赤。人時売上・原価率はデータが入ると自動で出ます。店名を押すと店舗ページ。</p>
    </div>
  );
}

function GroupRows({ g, Row, totalOf, showArea }: {
  g: { name: string; rows: OverviewRow[] }; Row: (p: { r: OverviewRow; kind: "store" | "area" | "all" }) => React.ReactElement; totalOf: (rows: OverviewRow[]) => OverviewRow; showArea: boolean;
}) {
  return (
    <>
      {g.rows.map((r) => <Row key={r.store_id} r={r} kind="store" />)}
      {showArea && g.rows.length > 1 && <Row r={{ ...totalOf(g.rows), store_name: g.name }} kind="area" />}
    </>
  );
}
