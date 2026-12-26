"use client";

import { Fragment, useMemo, useState } from "react";
import Link from "next/link";
import type { OverviewRow, OverviewThresholds } from "@/lib/sales-overview";
import { panel, tableWrap, seg } from "@/components/ui/surface";

const yen = (n: number | null | undefined) => (n == null ? "—" : "¥" + Math.round(n).toLocaleString());
const pct = (n: number | null | undefined) => (n == null ? "—" : `${Math.round(n * 100)}%`);
const num = (n: number | null | undefined) => (n == null ? "—" : Math.round(n).toLocaleString());

type SortKey = "order" | "day_sales" | "mtd_sales" | "forecast_sales" | "forecast_budget_rate" | "mtd_guests" | "mtd_aov";

// 予算比の色（本部が決めたしきい値）
function rateColor(r: number | null, t: OverviewThresholds): string {
  if (r == null) return "text-white/75";
  if (r >= t.budget_good) return "text-emerald-300";
  if (r < t.budget_bad) return "text-rose-300";
  return "text-amber-200";
}

type MeetingStatus = Record<string, { pre: boolean; post: boolean; month: boolean }>;

export default function StoreOverview({ rows: allRows, thresholds, date, isMas, meetingStatus }: { rows: OverviewRow[]; thresholds: OverviewThresholds; date: string; isMas?: boolean; meetingStatus?: MeetingStatus }) {
  const [sort, setSort] = useState<SortKey>("order");
  const [desc, setDesc] = useState(true);
  const [preOpen, setPreOpen] = useState(false);

  // 準備中（オープン前）は通常の行・合計から外し、下にまとめる
  const prep = useMemo(() => allRows.filter((r) => r.store_status === "preparing"), [allRows]);
  const rows = useMemo(() => allRows.filter((r) => r.store_status !== "preparing"), [allRows]);

  // エリアごとにまとめる（並びは渡された順＝店舗の並び順）
  const areas = useMemo(() => {
    const m = new Map<string, { name: string; rows: OverviewRow[] }>();
    for (const r of rows) {
      const key = r.area_id ?? "none";
      if (!m.has(key)) m.set(key, { name: r.area_name ?? "エリア未設定", rows: [] });
      m.get(key)!.rows.push(r);
    }
    // 各エリア内を並べ替え（既定は店舗順＝元の順）
    if (sort !== "order") {
      const val = (r: OverviewRow) => (r[sort] as number | null) ?? -Infinity;
      for (const g of m.values()) g.rows = [...g.rows].sort((a, b) => (desc ? val(b) - val(a) : val(a) - val(b)));
    }
    return [...m.values()];
  }, [rows, sort, desc]);

  const total = useMemo(() => {
    const sum = (f: (r: OverviewRow) => number | null) => rows.reduce((s, r) => s + (f(r) ?? 0), 0);
    const day = sum((r) => r.day_sales), mtd = sum((r) => r.mtd_sales), fore = sum((r) => r.forecast_sales);
    const mb = sum((r) => r.month_budget), g = sum((r) => r.mtd_guests);
    return { day, mtd, fore, rate: mb > 0 ? fore / mb : null, guests: g, aov: g > 0 ? mtd / g : null };
  }, [rows]);

  // ミーティングの記入状況の印（今日の営業前・営業後、今月の店舗ミーティング）
  const meetBadge = (storeId: string) => {
    const s = meetingStatus?.[storeId];
    if (!s) return null;
    // まだのもの（—）は出さない＝書いた印（✓）だけ
    const dot = (on: boolean, label: string) => (on ? (
      <span className="ml-1 rounded px-1 text-xs font-bold bg-emerald-500/20 text-emerald-200">{label}✓</span>
    ) : null);
    if (!s.pre && !s.post && !s.month) return null;
    return <span className="whitespace-nowrap">{dot(s.pre, "前")}{dot(s.post, "後")}{dot(s.month, "月")}</span>;
  };

  function clickSort(k: SortKey) {
    if (k === sort) setDesc((d) => !d);
    else { setSort(k); setDesc(true); }
  }
  const Th = ({ k, label }: { k: SortKey; label: string }) => (
    <th className="px-2 py-1.5 text-right font-medium">
      <button onClick={() => clickSort(k)} className={`hover:underline ${sort === k ? "text-white" : "text-white/75"}`}>
        {label}{sort === k ? (desc ? " ↓" : " ↑") : ""}
      </button>
    </th>
  );

  const subtotal = (rs: OverviewRow[]) => {
    const s = (f: (r: OverviewRow) => number | null) => rs.reduce((a, r) => a + (f(r) ?? 0), 0);
    const mtd = s((r) => r.mtd_sales), fore = s((r) => r.forecast_sales), mb = s((r) => r.month_budget), g = s((r) => r.mtd_guests);
    return { day: s((r) => r.day_sales), mtd, fore, rate: mb > 0 ? fore / mb : null, guests: g, aov: g > 0 ? mtd / g : null };
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-2 rounded-2xl border border-white/12 bg-black/85 p-4">
        <div>
          <h1 className="dores-title text-xl font-black text-white">店舗（全店一覧）</h1>
          <p className="mt-1 text-xs text-white/75">前日＝{date.replaceAll("-", "/")}。店名を押すとその店の店舗ページへ。見出しを押すと並べ替え。</p>
        </div>
        {isMas && (
          <div className="flex shrink-0 gap-1.5">
            <Link href="/store/new" className="rounded-lg border border-white/20 bg-white/10 px-3 py-1.5 text-xs font-bold text-white hover:bg-white/20">＋店舗を追加</Link>
            <Link href="/store/status" className="rounded-lg border border-white/20 bg-white/10 px-3 py-1.5 text-xs font-bold text-white hover:bg-white/20">店の状態・オープン日</Link>
            <Link href="/shift/settings" className="rounded-lg border border-white/20 bg-white/10 px-3 py-1.5 text-xs font-bold text-white hover:bg-white/20">シフト・タイムカードの設定</Link>
          </div>
        )}
      </div>

      {/* PC：表 */}
      <div className={`hidden overflow-hidden ${tableWrap} sm:block`}>
        <table className="w-full text-sm">
          <thead className="bg-white/12 text-xs text-white/80">
            <tr>
              <th className="px-2 py-1.5 text-left font-medium">店舗</th>
              <Th k="day_sales" label="前日" />
              <Th k="mtd_sales" label="今月実績" />
              <Th k="forecast_sales" label="着地予想" />
              <Th k="forecast_budget_rate" label="予算比" />
              <Th k="mtd_guests" label="客数" />
              <Th k="mtd_aov" label="客単価" />
            </tr>
          </thead>
          <tbody>
            {areas.map((g, gi) => {
              const st = subtotal(g.rows);
              return (
                <Fragment key={gi}>
                  <tr className="bg-white/[0.03]"><td colSpan={7} className="px-2 py-1 text-xs font-bold text-white/80">{g.name}</td></tr>
                  {g.rows.map((r) => (
                    <tr key={r.store_id} className="border-t border-white/5 hover:bg-white/5">
                      <td className="px-2 py-1.5"><Link href={`/store?s=${r.store_id}`} className="font-bold text-white hover:underline">{r.store_name}</Link>{meetBadge(r.store_id)}</td>
                      <td className="px-2 py-1.5 text-right text-white/85">{yen(r.day_sales)}</td>
                      <td className="px-2 py-1.5 text-right text-white/85">{yen(r.mtd_sales)}</td>
                      <td className="px-2 py-1.5 text-right font-bold text-amber-200">{yen(r.forecast_sales)}</td>
                      <td className={`px-2 py-1.5 text-right font-bold ${rateColor(r.forecast_budget_rate, thresholds)}`}>{pct(r.forecast_budget_rate)}</td>
                      <td className="px-2 py-1.5 text-right text-white/70">{num(r.mtd_guests)}</td>
                      <td className="px-2 py-1.5 text-right text-white/70">{yen(r.mtd_aov)}</td>
                    </tr>
                  ))}
                  <tr className="border-t border-white/10 bg-white/[0.04] text-xs">
                    <td className="px-2 py-1 font-bold text-white/80">{g.name} 小計</td>
                    <td className="px-2 py-1 text-right text-white/70">{yen(st.day)}</td>
                    <td className="px-2 py-1 text-right text-white/70">{yen(st.mtd)}</td>
                    <td className="px-2 py-1 text-right font-bold text-amber-200/90">{yen(st.fore)}</td>
                    <td className={`px-2 py-1 text-right font-bold ${rateColor(st.rate, thresholds)}`}>{pct(st.rate)}</td>
                    <td className="px-2 py-1 text-right text-white/80">{num(st.guests)}</td>
                    <td className="px-2 py-1 text-right text-white/80">{yen(st.aov)}</td>
                  </tr>
                </Fragment>
              );
            })}
            <tr className="border-t-2 border-white/20 bg-white/[0.06] font-bold">
              <td className="px-2 py-2 text-white">全店合計</td>
              <td className="px-2 py-2 text-right text-white">{yen(total.day)}</td>
              <td className="px-2 py-2 text-right text-white">{yen(total.mtd)}</td>
              <td className="px-2 py-2 text-right text-amber-200">{yen(total.fore)}</td>
              <td className={`px-2 py-2 text-right ${rateColor(total.rate, thresholds)}`}>{pct(total.rate)}</td>
              <td className="px-2 py-2 text-right text-white/80">{num(total.guests)}</td>
              <td className="px-2 py-2 text-right text-white/80">{yen(total.aov)}</td>
            </tr>
          </tbody>
        </table>
      </div>

      {/* スマホ：並べ替え＋カード */}
      <div className="sm:hidden">
        <div className="mb-2 flex flex-wrap gap-1.5">
          {([["order", "店舗順"], ["forecast_sales", "着地予想"], ["forecast_budget_rate", "予算比"], ["mtd_sales", "今月実績"], ["day_sales", "前日"]] as [SortKey, string][]).map(([k, l]) => (
            <button key={k} onClick={() => clickSort(k)} className={seg(sort === k)}>
              {l}{sort === k && k !== "order" ? (desc ? " ↓" : " ↑") : ""}
            </button>
          ))}
        </div>
        <div className="space-y-3">
          {areas.map((g, gi) => {
            const st = subtotal(g.rows);
            return (
              <div key={gi}>
                <div className="mb-1 flex items-center justify-between gap-2 rounded-lg border border-white/12 bg-neutral-900/80 px-3 py-1.5 backdrop-blur-lg">
                  <h2 className="text-sm font-bold text-white">{g.name}</h2>
                  <span className="text-xs text-white/80">小計 着地 {yen(st.fore)}・予算比 {pct(st.rate)}</span>
                </div>
                <div className="space-y-2">
                  {g.rows.map((r) => (
                    <Link key={r.store_id} href={`/store?s=${r.store_id}`} className="block rounded-xl border border-white/12 bg-neutral-900/85 p-3 backdrop-blur-lg hover:bg-neutral-800/85">
                      <div className="flex items-center justify-between">
                        <span className="font-bold text-white">{r.store_name}{meetBadge(r.store_id)}</span>
                        <span className={`text-sm font-bold ${rateColor(r.forecast_budget_rate, thresholds)}`}>予算比 {pct(r.forecast_budget_rate)}</span>
                      </div>
                      <div className="mt-1 grid grid-cols-2 gap-x-3 gap-y-0.5 text-xs text-white/70">
                        <span>着地予想 <b className="text-amber-200">{yen(r.forecast_sales)}</b></span>
                        <span>今月実績 {yen(r.mtd_sales)}</span>
                        <span>前日 {yen(r.day_sales)}</span>
                        <span>客数 {num(r.mtd_guests)}・単価 {yen(r.mtd_aov)}</span>
                      </div>
                    </Link>
                  ))}
                </div>
              </div>
            );
          })}
          <div className="rounded-xl border border-white/20 bg-neutral-900/90 p-3 text-sm font-bold text-white backdrop-blur-lg">
            全店合計：着地 <span className="text-amber-200">{yen(total.fore)}</span>・予算比 <span className={rateColor(total.rate, thresholds)}>{pct(total.rate)}</span>・今月 {yen(total.mtd)}
          </div>
        </div>
      </div>

      {/* オープン前（準備中）＝合計に入れない。店名だけ、たたんで出す。 */}
      {prep.length > 0 && (
        <section>
          <button
            type="button"
            onClick={() => setPreOpen((v) => !v)}
            className={`flex w-full items-center justify-between ${panel} px-4 py-3 text-left hover:bg-neutral-800/90`}
          >
            <span className="font-bold text-white/85">🚧 オープン前 <span className="text-sm font-normal text-white/75">（{prep.length}店）</span></span>
            <span className="text-white/70">{preOpen ? "▲" : "▼"}</span>
          </button>
          {preOpen && (
            <ul className="mt-2 space-y-2">
              {prep.map((r) => (
                <li key={r.store_id}>
                  <Link href={`/store?s=${r.store_id}`} className="flex items-center justify-between rounded-xl border border-white/12 bg-neutral-900/85 px-3 py-2.5 backdrop-blur-lg hover:bg-neutral-800/85">
                    <span className="font-bold text-white/85">{r.store_name}</span>
                    <span className="text-xs text-amber-200/80">オープン前</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      <p className="rounded-xl border border-white/10 bg-black/85 px-3 py-2 text-xs text-white/75">人時売上・仕入れ原価率は準備中です。見られる店だけを集計しています。オープン前の店は合計に入れていません。</p>
    </div>
  );
}
