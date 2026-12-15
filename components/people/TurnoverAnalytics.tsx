"use client";

import Link from "next/link";

type SeriesRow = { month: string; denom: number; leavers: number; rate: number | null };
type RankRow = { store_id: string; store_name: string; denom: number; leavers: number; rate: number | null };

function ym(m: string) { return `${Number(m.slice(5, 7))}月`; }

// 人材分析：退職率の12か月推移＋店の並び（高い順）。全社/エリア/店・社員/アルバイトで切替。名前は出さない。
export default function TurnoverAnalytics({
  scope, scopeId, kind, series, ranking, areas, stores,
}: {
  scope: string; scopeId: string | null; kind: string;
  series: SeriesRow[]; ranking: RankRow[];
  areas: { id: string; name: string }[]; stores: { id: string; name: string }[];
}) {
  const rows = [...series].sort((a, b) => a.month.localeCompare(b.month));
  const maxRate = Math.max(1, ...rows.map((r) => r.rate ?? 0));
  const last = rows[rows.length - 1];
  const rank = [...ranking].filter((r) => r.denom > 0).sort((a, b) => (b.rate ?? 0) - (a.rate ?? 0));
  const href = (q: Record<string, string | null>) => {
    const p = new URLSearchParams();
    const merged = { scope, id: scopeId, kind, ...q };
    for (const [k, v] of Object.entries(merged)) if (v) p.set(k, v);
    return `/people/analytics?${p.toString()}`;
  };
  const tab = (label: string, active: boolean, q: Record<string, string | null>) => (
    <Link href={href(q)} className={`rounded-full px-3 py-1 text-sm ${active ? "bg-amber-400 text-black" : "border border-white/15 bg-black/25 text-white/75"}`}>{label}</Link>
  );

  return (
    <div className="space-y-4">
      {/* 区分 */}
      <div className="flex flex-wrap gap-1.5">
        {tab("社員", kind === "employee", { kind: "employee" })}
        {tab("アルバイト", kind === "part_time", { kind: "part_time" })}
      </div>
      {/* 範囲 */}
      <div className="flex flex-wrap gap-1.5">
        {tab("全社", scope === "all", { scope: "all", id: null })}
        {areas.map((a) => tab(a.name, scope === "area" && scopeId === a.id, { scope: "area", id: a.id }))}
      </div>
      <div className="flex flex-wrap gap-1.5">
        {stores.map((s) => tab(s.name, scope === "store" && scopeId === s.id, { scope: "store", id: s.id }))}
      </div>

      {/* 推移 */}
      <section className="rounded-2xl border border-white/15 bg-neutral-900/90 p-4 backdrop-blur-xl shadow-lg shadow-black/40">
        <div className="flex items-baseline justify-between">
          <h2 className="font-bold text-white">退職率の推移（12か月）</h2>
          <span className="text-sm text-white/80">今月 {last?.rate != null ? `${last.rate}%` : "—"}（{last ? `${last.leavers}/${last.denom}人` : ""}）</span>
        </div>
        <div className="mt-3 flex items-end gap-1 border-b border-white/25" style={{ height: 90 }}>
          {rows.map((r) => (
            <div key={r.month} className="flex flex-1 flex-col items-center justify-end" title={`${ym(r.month)} ${r.rate ?? 0}% (${r.leavers}/${r.denom})`}>
              <span className="text-xs text-white/75">{r.rate != null ? `${r.rate}` : ""}</span>
              <div className="w-full rounded-t bg-amber-400" style={{ height: `${Math.round(((r.rate ?? 0) / maxRate) * 60)}px`, minHeight: r.rate ? 2 : 0 }} />
              <span className="mt-0.5 text-xs text-white/70">{ym(r.month).replace("月", "")}</span>
            </div>
          ))}
        </div>
      </section>

      {/* 店の並び（高い順） */}
      <section className="rounded-2xl border border-white/15 bg-neutral-900/90 p-4 backdrop-blur-xl shadow-lg shadow-black/40">
        <h2 className="font-bold text-white">店の並び（今月・高い順）</h2>
        {rank.length === 0 ? (
          <p className="mt-2 text-sm text-white/70">対象の店がありません。</p>
        ) : (
          <ul className="mt-2 divide-y divide-white/10">
            {rank.map((r) => (
              <li key={r.store_id} className="flex items-center justify-between py-2">
                <span className="text-white/90">{r.store_name}</span>
                <span className="text-sm"><b className="text-amber-300">{r.rate}%</b> <span className="text-white/70">（{r.leavers}/{r.denom}人）</span></span>
              </li>
            ))}
          </ul>
        )}
      </section>
      <p className="text-xs text-white/70">辞めた人の名前は出していません（数だけ）。退職日が分からない人は率に入れていません。</p>
    </div>
  );
}
