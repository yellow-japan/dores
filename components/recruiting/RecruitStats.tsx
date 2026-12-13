"use client";

import { useEffect, useMemo, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { getAnalytics, pct, type AnalyticsGroup, type AnalyticsRow } from "@/lib/recruiting";
import { rc } from "./ui";

type Opt = { id: string; name: string; area_id?: string | null };
type Options = { areas: Opt[]; stores: Opt[]; interviewers: Opt[] };

const TABS: { key: AnalyticsGroup; label: string }[] = [
  { key: "month", label: "月ごと" },
  { key: "area", label: "エリアごと" },
  { key: "store", label: "店舗ごと" },
  { key: "interviewer", label: "面接官ごと" },
  { key: "source", label: "入口ごと" },
];

// JSTの今日・月頭
function jstToday(): Date { return new Date(new Date().toLocaleString("en-US", { timeZone: "Asia/Tokyo" })); }
function ym(d: Date): string { return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`; }
function monthStart(y: number, m: number): string { return `${y}-${String(m).padStart(2, "0")}-01`; }
function monthEnd(y: number, m: number): string { const d = new Date(y, m, 0); return `${y}-${String(m).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; }

export default function RecruitStats({ options }: { options: Options }) {
  const sb = useMemo(() => createClient(), []);
  const today = useMemo(() => jstToday(), []);
  const curY = today.getFullYear(), curM = today.getMonth() + 1;

  // 期間：'this'（今月）/ '3'（直近3か月）/ '12'（直近12か月）/ 'YYYY-MM'（特定の月）
  const [period, setPeriod] = useState<string>("this");
  const [area, setArea] = useState<string>("all");
  const [store, setStore] = useState<string>("all");
  const [interviewer, setInterviewer] = useState<string>("all");
  const [tab, setTab] = useState<AnalyticsGroup>("month");

  const [rows, setRows] = useState<AnalyticsRow[]>([]);
  const [monthSeries, setMonthSeries] = useState<AnalyticsRow[]>([]);
  const [loading, setLoading] = useState(true);

  // 直近12か月の軸（古→新）
  const months12 = useMemo(() => {
    const out: string[] = [];
    for (let i = 11; i >= 0; i--) { const d = new Date(curY, curM - 1 - i, 1); out.push(ym(d)); }
    return out;
  }, [curY, curM]);

  // 選んだ期間 → from/to
  const range = useMemo(() => {
    if (period === "3") { const s = new Date(curY, curM - 3, 1); return { from: monthStart(s.getFullYear(), s.getMonth() + 1), to: monthEnd(curY, curM) }; }
    if (period === "12") { const s = new Date(curY, curM - 12, 1); return { from: monthStart(s.getFullYear(), s.getMonth() + 1), to: monthEnd(curY, curM) }; }
    if (/^\d{4}-\d{2}$/.test(period)) { const [y, m] = period.split("-").map(Number); return { from: monthStart(y, m), to: monthEnd(y, m) }; }
    return { from: monthStart(curY, curM), to: monthEnd(curY, curM) }; // this
  }, [period, curY, curM]);

  const filters = useMemo(() => ({
    area: area === "all" ? null : area,
    store: store === "all" ? null : store,
    interviewer: interviewer === "all" ? null : interviewer,
  }), [area, store, interviewer]);

  // エリアで店を絞る
  const storesInArea = useMemo(
    () => (area === "all" ? options.stores : options.stores.filter((s) => s.area_id === area)),
    [options.stores, area],
  );

  useEffect(() => {
    let alive = true;
    setLoading(true);
    Promise.all([
      getAnalytics(sb, { from: range.from, to: range.to, ...filters }, tab),
      getAnalytics(sb, { from: monthStart(Number(months12[0].slice(0, 4)), Number(months12[0].slice(5, 7))), to: monthEnd(curY, curM), ...filters }, "month"),
    ]).then(([r, ms]) => {
      if (!alive) return;
      setRows(r); setMonthSeries(ms); setLoading(false);
    }).catch(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [range.from, range.to, filters, tab]);

  // 今月まとめ（フィルタ反映）
  const summary = useMemo(() => {
    const byYm = new Map(monthSeries.map((r) => [r.gkey, r]));
    const cur = byYm.get(ym(new Date(curY, curM - 1, 1)));
    const prev = byYm.get(ym(new Date(curY, curM - 2, 1)));
    const a = cur?.applied ?? 0, h = cur?.hired ?? 0;
    const pa = prev?.applied ?? 0, ph = prev?.hired ?? 0;
    return { applied: a, hired: h, rate: pct(h, a), dApplied: a - pa, dHired: h - ph };
  }, [monthSeries, curY, curM]);

  // 12か月の棒グラフ（0の月も出す）
  const bars = useMemo(() => {
    const byYm = new Map(monthSeries.map((r) => [r.gkey, r]));
    const data = months12.map((m) => ({ m, applied: byYm.get(m)?.applied ?? 0, hired: byYm.get(m)?.hired ?? 0 }));
    const max = Math.max(1, ...data.map((d) => d.applied));
    return { data, max };
  }, [monthSeries, months12]);

  // 表：0件は出さない（RPCが元から0を返さない）。並び：月は新しい順、他は応募の多い順。
  const sorted = useMemo(() => {
    const r = [...rows];
    if (tab === "month") r.sort((x, y) => y.gkey.localeCompare(x.gkey));
    else r.sort((x, y) => y.applied - x.applied || y.hired - x.hired);
    return r;
  }, [rows, tab]);

  const arrow = (d: number) => d > 0 ? <span className="text-emerald-700">↑{d}</span> : d < 0 ? <span className="text-rose-700">↓{-d}</span> : <span className="text-black/40">±0</span>;
  const monthLabel = (k: string) => /^\d{4}-\d{2}$/.test(k) ? `${Number(k.slice(0, 4))}年${Number(k.slice(5, 7))}月` : k;

  return (
    <div className="space-y-4">
      {/* 絞り込み */}
      <section className={`space-y-2 ${rc.card}`}>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          <label className="block"><span className={rc.label}>期間</span>
            <select value={period} onChange={(e) => setPeriod(e.target.value)} className={rc.field + " w-full"}>
              <option value="this">今月</option>
              <option value="3">直近3か月</option>
              <option value="12">直近12か月</option>
              <optgroup label="月を選ぶ">
                {months12.slice().reverse().map((m) => <option key={m} value={m}>{monthLabel(m)}</option>)}
              </optgroup>
            </select>
          </label>
          <label className="block"><span className={rc.label}>エリア</span>
            <select value={area} onChange={(e) => { setArea(e.target.value); setStore("all"); }} className={rc.field + " w-full"}>
              <option value="all">すべて</option>
              {options.areas.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
            </select>
          </label>
          <label className="block"><span className={rc.label}>店舗</span>
            <select value={store} onChange={(e) => setStore(e.target.value)} className={rc.field + " w-full"}>
              <option value="all">すべて</option>
              {storesInArea.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          </label>
          <label className="block"><span className={rc.label}>面接官</span>
            <select value={interviewer} onChange={(e) => setInterviewer(e.target.value)} className={rc.field + " w-full"}>
              <option value="all">すべて</option>
              {options.interviewers.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </label>
        </div>
      </section>

      {/* 今月のまとめ */}
      <section className="grid grid-cols-3 gap-2">
        <div className={`${rc.item} text-center`}>
          <p className="text-[11px] text-black/55">今月の応募</p>
          <p className="text-xl font-black text-black">{summary.applied}</p>
          <p className="text-[11px]">{arrow(summary.dApplied)} <span className="text-black/40">先月比</span></p>
        </div>
        <div className={`${rc.item} text-center`}>
          <p className="text-[11px] text-black/55">今月の採用</p>
          <p className="text-xl font-black text-black">{summary.hired}</p>
          <p className="text-[11px]">{arrow(summary.dHired)} <span className="text-black/40">先月比</span></p>
        </div>
        <div className={`${rc.item} text-center`}>
          <p className="text-[11px] text-black/55">採用率</p>
          <p className="text-xl font-black text-black">{summary.rate}</p>
          <p className="text-[11px] text-black/40">今月</p>
        </div>
      </section>

      {/* タブ */}
      <div className="flex flex-wrap gap-1.5">
        {TABS.map((t) => (
          <button key={t.key} onClick={() => setTab(t.key)}
            className={`rounded-full px-3 py-1.5 text-xs font-bold ${tab === t.key ? "bg-black text-white" : "border border-black/20 bg-white/60 text-black/70 hover:bg-white/80"}`}>
            {t.label}
          </button>
        ))}
      </div>

      {/* 月ごとは12か月の棒グラフ */}
      {tab === "month" && (
        <section className={`space-y-2 ${rc.card}`}>
          <h2 className={rc.h2}>12か月の推移（応募＝濃い／採用＝緑）</h2>
          <div className="flex items-end gap-1 overflow-x-auto pb-1" style={{ minHeight: 96 }}>
            {bars.data.map((d) => (
              <div key={d.m} className="flex min-w-[20px] flex-1 flex-col items-center gap-0.5">
                <div className="flex h-20 w-full items-end justify-center gap-0.5">
                  <div className="w-2 rounded-t bg-black/70" style={{ height: `${(d.applied / bars.max) * 100}%` }} title={`応募 ${d.applied}`} />
                  <div className="w-2 rounded-t bg-emerald-600" style={{ height: `${(d.hired / bars.max) * 100}%` }} title={`採用 ${d.hired}`} />
                </div>
                <span className="text-[9px] text-black/50">{Number(d.m.slice(5, 7))}月</span>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* 表 */}
      <section className={`space-y-2 ${rc.card}`}>
        {loading ? (
          <p className="text-sm text-black/60">読み込み中…</p>
        ) : sorted.length === 0 ? (
          <p className="text-sm text-black/60">この条件の応募はありません。</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[460px] text-sm">
              <thead>
                <tr className="text-black/50">
                  <th className="py-1 text-left font-medium">{TABS.find((t) => t.key === tab)?.label.replace("ごと", "")}</th>
                  <th className="text-right font-medium">応募</th>
                  <th className="text-right font-medium">合格</th>
                  <th className="text-right font-medium">不合格</th>
                  <th className="text-right font-medium">判定待ち</th>
                  <th className="text-right font-medium">採用率</th>
                  <th className="text-right font-medium">3か月在籍</th>
                </tr>
              </thead>
              <tbody>
                {sorted.map((r) => (
                  <tr key={r.gkey} className="border-t border-black/15">
                    <td className="py-1.5 text-black/85">{tab === "month" ? monthLabel(r.label) : r.label}</td>
                    <td className="text-right text-black">{r.applied}</td>
                    <td className="text-right text-emerald-800">{r.hired}</td>
                    <td className="text-right text-black/70">{r.rejected}</td>
                    <td className="text-right text-black/70">{r.pending}</td>
                    <td className="text-right font-bold text-black">{pct(r.hired, r.applied)}</td>
                    <td className="text-right text-black">{r.stay3_elig ? pct(r.stay3_stay, r.stay3_elig) : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
