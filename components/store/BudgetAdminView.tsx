"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import type { BudgetRow, BudgetChange, CompanyPva, PvA, BudgetYear } from "@/lib/budget-admin";
import { saveBudgetAdminBatch, type BudgetInput } from "@/app/(main)/budget/actions";
import StoreBg from "@/components/store/StoreBg";

const yen = (n: number | null | undefined) => (n == null ? "—" : Math.round(n).toLocaleString("ja-JP"));
function shiftMonth(ms: string, n: number): string {
  const [y, m] = ms.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 10);
}
const num = (s: string): number | null => (s.trim() === "" ? null : Number(s.replace(/,/g, "")));

type Vals = Record<string, { sales: string; costPct: string; laborPct: string; profit: string; guests: string; avgSpend: string; mode: "by_aov" | "by_guests" }>;

// 売上・客単価・客数のどれかが変わったら、もう片方（客数 or 客単価）を計算し直す。
function recompute(v: Vals[string], changed: "sales" | "avgSpend" | "guests"): Vals[string] {
  const toNum = (s: string): number | null => (s.trim() === "" ? null : Number(s.replace(/,/g, "")));
  const sales = toNum(v.sales);
  if (changed === "guests") {
    v.mode = "by_guests";
    const g = toNum(v.guests);
    v.avgSpend = sales != null && g != null && g > 0 ? String(Math.round(sales / g)) : v.avgSpend;
    return v;
  }
  if (changed === "avgSpend") v.mode = "by_aov";
  if (v.mode === "by_aov") {
    const a = toNum(v.avgSpend);
    v.guests = sales != null && a != null && a > 0 ? String(Math.round(sales / a)) : v.guests;
  } else {
    const g = toNum(v.guests);
    v.avgSpend = sales != null && g != null && g > 0 ? String(Math.round(sales / g)) : v.avgSpend;
  }
  return v;
}

export default function BudgetAdminView(props: {
  month: string; rows: BudgetRow[]; areas: { id: string; name: string }[]; log: BudgetChange[]; pva: CompanyPva; yearData: BudgetYear; storeBudgetAvailable: boolean;
}) {
  const router = useRouter();
  const [view, setView] = useState<"input" | "pva" | "year">("input");
  const [areaFilter, setAreaFilter] = useState<string>("all");
  const [pctInput, setPctInput] = useState("105");
  const [fullRebuild, setFullRebuild] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [showLog, setShowLog] = useState(false);
  const r1 = (n: number | null) => (n == null ? "" : (Math.round(n * 10) / 10).toString());
  const init: Vals = {};
  for (const r of props.rows) init[r.store_id] = {
    sales: r.sales?.toString() ?? "", costPct: r1(r.costRate), laborPct: r1(r.laborRate),
    profit: r.profit?.toString() ?? "", guests: r.guests?.toString() ?? "",
    avgSpend: r.avgSpend?.toString() ?? "", mode: r.guestsMode,
  };
  const [vals, setVals] = useState<Vals>(init);

  const areasWithStores = new Set(props.rows.map((r) => r.area_id).filter(Boolean) as string[]);
  const areaOptions = props.areas.filter((a) => areasWithStores.has(a.id));
  const shown = props.rows.filter((r) => areaFilter === "all" || r.area_id === areaFilter);
  const setV = (id: string, k: keyof Vals[string], v: string) => setVals((p) => ({ ...p, [id]: { ...p[id], [k]: v } }));
  // 売上・客単価・客数は、入れたら相手を自動計算
  const setCalc = (id: string, k: "sales" | "avgSpend" | "guests", v: string) =>
    setVals((p) => ({ ...p, [id]: recompute({ ...p[id], [k]: v }, k) }));

  function copyPrev() {
    setVals((p) => {
      const next = { ...p };
      for (const r of shown) if (r.canEdit) next[r.store_id] = recompute({
        sales: r.prevSales?.toString() ?? "", costPct: r1(r.prevCostRate), laborPct: r1(r.prevLaborRate),
        profit: r.prevProfit?.toString() ?? "", guests: r.prevGuests?.toString() ?? "",
        avgSpend: r.prevAvgSpend?.toString() ?? "", mode: "by_aov",
      }, "avgSpend");
      return next;
    });
    setMsg("前月の予算（客単価もいっしょに）を下書きに入れました（保存するまで決まりません）");
  }
  function draftLastYear() {
    const f = Number(pctInput) / 100;
    setVals((p) => {
      const next = { ...p };
      for (const r of shown) if (r.canEdit && r.lastYearSales != null) {
        // 売上＝前年×%、客単価＝前年実績の客単価、客数は自動
        next[r.store_id] = recompute({
          ...next[r.store_id], sales: String(Math.round(r.lastYearSales * f)),
          avgSpend: r.lastYearAvgSpend != null ? String(r.lastYearAvgSpend) : next[r.store_id].avgSpend, mode: "by_aov",
        }, "avgSpend");
      }
      return next;
    });
    setMsg(`前年同月の実績 ×${pctInput}%（客単価は前年実績）を下書きに入れました`);
  }

  async function saveAll() {
    setBusy(true); setMsg(null);
    const changed: BudgetInput[] = [];
    for (const r of props.rows) {
      if (!r.canEdit) continue;
      const v = vals[r.store_id];
      const cur = { sales: num(v.sales), costPct: v.costPct.trim() === "" ? null : Number(v.costPct), laborPct: v.laborPct.trim() === "" ? null : Number(v.laborPct), profit: num(v.profit), guests: v.guests.trim() === "" ? null : Math.round(Number(v.guests)), avgSpend: num(v.avgSpend), guestsMode: v.mode };
      const same = cur.sales === r.sales && cur.profit === r.profit && cur.guests === r.guests && cur.avgSpend === r.avgSpend
        && (cur.costPct ?? null) === (r.costRate == null ? null : Math.round(r.costRate * 10) / 10)
        && (cur.laborPct ?? null) === (r.laborRate == null ? null : Math.round(r.laborRate * 10) / 10);
      if (!same) changed.push({ store_id: r.store_id, ...cur });
    }
    if (changed.length === 0) { setBusy(false); setMsg("変更がありません"); return; }
    const res = await saveBudgetAdminBatch(props.month, changed, fullRebuild);
    setBusy(false);
    setMsg(res.ok ? `${res.saved}店を保存しました（変更${res.changed}件・日割りも更新）` : `一部失敗：${res.errors.map((e) => e.error).join("、")}`);
    if (res.saved > 0) router.refresh();
  }

  const statusCls: Record<string, string> = { "未設定": "text-white/70", "設定済み": "text-emerald-300", "手直しあり": "text-amber-300" };

  return (
    <div className="mx-auto max-w-5xl px-4 pb-28 pt-4">
      <StoreBg />
      <h1 className="text-xl font-bold text-white">予算管理（本部）</h1>

      <div className="mt-2 flex flex-wrap items-center gap-2">
        <button onClick={() => router.push(`/budget?m=${shiftMonth(props.month, -1)}`)} className="rounded-lg border border-white/15 bg-black/30 px-3 py-1.5 text-white">◀</button>
        {(() => {
          const y = Number(props.month.slice(0, 4)), mo = Number(props.month.slice(5, 7));
          const sel = "rounded-lg border border-white/15 bg-black/30 px-2 py-1.5 text-white";
          const go = (yy: number, mm: number) => router.push(`/budget?m=${yy}-${String(mm).padStart(2, "0")}-01`);
          const years = Array.from({ length: 6 }, (_, i) => y - 2 + i);
          return (
            <>
              <select value={y} onChange={(e) => go(Number(e.target.value), mo)} className={sel}>
                {years.map((yy) => <option key={yy} value={yy}>{yy}年</option>)}
              </select>
              <select value={mo} onChange={(e) => go(y, Number(e.target.value))} className={sel}>
                {Array.from({ length: 12 }, (_, i) => i + 1).map((mm) => <option key={mm} value={mm}>{mm}月</option>)}
              </select>
            </>
          );
        })()}
        <button onClick={() => router.push(`/budget?m=${shiftMonth(props.month, 1)}`)} className="rounded-lg border border-white/15 bg-black/30 px-3 py-1.5 text-white">▶</button>
        <button onClick={() => router.push(`/budget?m=${new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 7)}-01`)} className="rounded-lg border border-white/15 bg-black/30 px-3 py-1.5 text-sm text-white/85">今月</button>
        <div className="ml-2 flex gap-1">
          <Tab on={view === "input"} onClick={() => setView("input")}>予算入力</Tab>
          <Tab on={view === "year"} onClick={() => setView("year")}>年間</Tab>
          <Tab on={view === "pva"} onClick={() => setView("pva")}>全社予実</Tab>
        </div>
      </div>

      {view === "year" && <YearView yearData={props.yearData} month={props.month} />}
      {view === "pva" && <CompanyPvaView pva={props.pva} month={props.month} />}
      {view === "input" && (
        <>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <select value={areaFilter} onChange={(e) => setAreaFilter(e.target.value)} className="rounded-lg border border-white/15 bg-black/30 px-2 py-1.5 text-white">
              <option value="all">全エリア</option>
              {areaOptions.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
            </select>
            <button onClick={copyPrev} className="rounded-lg border border-white/15 bg-black/25 px-3 py-1.5 text-sm text-white/85">前月コピー</button>
            <div className="flex items-center gap-1">
              <button onClick={draftLastYear} className="rounded-lg border border-white/15 bg-black/25 px-3 py-1.5 text-sm text-white/85">前年実績 ×</button>
              <input value={pctInput} onChange={(e) => setPctInput(e.target.value)} className="w-14 rounded-lg border border-white/15 bg-black/30 px-2 py-1.5 text-right text-white" />
              <span className="text-sm text-white/80">%</span>
            </div>
            <label className="flex items-center gap-1 text-xs text-white/80">
              <input type="checkbox" checked={fullRebuild} onChange={(e) => setFullRebuild(e.target.checked)} />日割りを全部作り直す
            </label>
            <button onClick={saveAll} disabled={busy} className="ml-auto rounded-xl bg-amber-400 px-4 py-2 font-semibold text-black disabled:opacity-50">{busy ? "保存中…" : "まとめて保存"}</button>
          </div>
          <p className="mt-2 text-xs text-amber-300/80">※ 原価・人件費は売上に対する％で入れます（金額は自動計算）。<b>客単価を入れると客数が自動</b>・<b>客数を入れると客単価が自動</b>（黄色枠＝手で入れた方）。予算を直すとYリーグの予算達成率・原価率（今の期）にも影響します。</p>
          {msg && <p className="mt-2 text-sm text-amber-300">{msg}</p>}

          <div className="mt-3 overflow-x-auto rounded-2xl border border-white/15 bg-neutral-900/90 backdrop-blur-xl">
            <table className="w-full min-w-[940px] text-sm">
              <thead>
                <tr className="bg-white/15 text-xs text-white/75">
                  <th className="px-3 py-2 text-left">店</th>
                  <th className="px-2 py-2 text-right">売上予算</th>
                  <th className="px-2 py-2 text-right">原価率(%)</th>
                  <th className="px-2 py-2 text-right">人件費率(%)</th>
                  <th className="px-2 py-2 text-right">営業利益予算</th>
                  <th className="px-2 py-2 text-right">客単価</th>
                  <th className="px-2 py-2 text-right">客数(自動)</th>
                  <th className="px-2 py-2 text-center">日割り</th>
                  <th className="px-2 py-2 text-right">前年売上</th>
                  <th className="px-2 py-2"></th>
                </tr>
              </thead>
              <tbody>
                {shown.map((r) => {
                  const v = vals[r.store_id];
                  const inp = "w-24 rounded-md border border-white/15 bg-black/30 px-2 py-1 text-right text-white disabled:opacity-50";
                  return (
                    <tr key={r.store_id} className="border-t border-white/8">
                      <td className="px-3 py-2 font-medium text-white">{r.name}</td>
                      <td className="px-2 py-2 text-right"><input inputMode="numeric" disabled={!r.canEdit} value={v.sales} onChange={(e) => setCalc(r.store_id, "sales", e.target.value)} className={inp} /></td>
                      <td className="px-2 py-2 text-right"><input inputMode="decimal" disabled={!r.canEdit} value={v.costPct} onChange={(e) => setV(r.store_id, "costPct", e.target.value)} className="w-16 rounded-md border border-white/15 bg-black/30 px-2 py-1 text-right text-white disabled:opacity-50" /></td>
                      <td className="px-2 py-2 text-right"><input inputMode="decimal" disabled={!r.canEdit} value={v.laborPct} onChange={(e) => setV(r.store_id, "laborPct", e.target.value)} className="w-16 rounded-md border border-white/15 bg-black/30 px-2 py-1 text-right text-white disabled:opacity-50" /></td>
                      <td className="px-2 py-2 text-right"><input inputMode="numeric" disabled={!r.canEdit} value={v.profit} onChange={(e) => setV(r.store_id, "profit", e.target.value)} className={inp} /></td>
                      <td className="px-2 py-2 text-right"><input inputMode="numeric" disabled={!r.canEdit} value={v.avgSpend} onChange={(e) => setCalc(r.store_id, "avgSpend", e.target.value)} className={`w-16 rounded-md border px-2 py-1 text-right text-white disabled:opacity-50 ${v.mode === "by_aov" ? "border-amber-400/50 bg-black/30" : "border-white/15 bg-black/30"}`} /></td>
                      <td className="px-2 py-2 text-right"><input inputMode="numeric" disabled={!r.canEdit} value={v.guests} onChange={(e) => setCalc(r.store_id, "guests", e.target.value)} className={`w-16 rounded-md border px-2 py-1 text-right text-white disabled:opacity-50 ${v.mode === "by_guests" ? "border-amber-400/50 bg-black/30" : "border-white/15 bg-black/30"}`} /></td>
                      <td className={`px-2 py-2 text-center text-xs ${statusCls[r.dailyStatus]}`}>{r.dailyStatus === "手直しあり" ? `手直し ${r.editedDays}日` : r.dailyStatus}</td>
                      <td className="px-2 py-2 text-right text-white/75">{yen(r.lastYearSales)}</td>
                      <td className="px-2 py-2 text-right">{props.storeBudgetAvailable && <Link href={`/store/budget?s=${r.store_id}&m=${props.month}`} className="text-xs text-white/75 underline">日割り</Link>}</td>
                    </tr>
                  );
                })}
                {shown.length === 0 && <tr><td colSpan={10} className="px-3 py-4 text-center text-white/70">店がありません</td></tr>}
              </tbody>
            </table>
          </div>

          <button onClick={() => setShowLog((v) => !v)} className="mt-4 text-sm text-white/80 underline">{showLog ? "変更の記録を閉じる" : "変更の記録を見る"}</button>
          {showLog && (
            <div className="mt-2 space-y-1 rounded-2xl border border-white/15 bg-white/10 p-3 backdrop-blur-md text-xs text-white/75">
              {props.log.length === 0 ? <p className="text-white/70">記録はまだありません</p> : props.log.map((l, i) => (
                <div key={i} className="flex flex-wrap gap-x-2">
                  <span className="text-white/70">{l.changed_at.slice(0, 10)}</span><span className="text-white">{l.storeName}</span>
                  <span className="text-white/80">{l.month.slice(0, 7)}</span><span>{l.field}</span>
                  <span className="text-white/75">{yen(l.old_value)}→{yen(l.new_value)}</span>
                </div>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}

function YearView({ yearData, month }: { yearData: BudgetYear; month: string }) {
  const router = useRouter();
  const [metric, setMetric] = useState<"sales" | "cost" | "labor" | "profit">("sales");
  const labels: Record<string, string> = { sales: "売上予算", cost: "原価予算", labor: "人件費予算", profit: "営業利益予算" };
  const yen = (n: number | null | undefined) => (n == null ? "—" : Math.round(n).toLocaleString("ja-JP"));
  const months = Array.from({ length: 12 }, (_, i) => i + 1);
  function jump(mm: number) {
    const ms = `${yearData.year}-${String(mm).padStart(2, "0")}-01`;
    router.push(`/budget?m=${ms}`);
  }
  // 店ごとの年間合計
  const storeTotal = (sid: string) => months.reduce((s, m) => s + (yearData.data[sid]?.[m]?.[metric] ?? 0), 0);
  const monthTotal = (mm: number) => yearData.stores.reduce((s, st) => s + (yearData.data[st.id]?.[mm]?.[metric] ?? 0), 0);

  return (
    <div className="mt-3 space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <button onClick={() => router.push(`/budget?m=${shiftMonth(month, -12)}`)} className="rounded-lg border border-white/15 bg-black/30 px-3 py-1.5 text-white">◀</button>
        <span className="font-bold text-white">{yearData.year}年</span>
        <button onClick={() => router.push(`/budget?m=${shiftMonth(month, 12)}`)} className="rounded-lg border border-white/15 bg-black/30 px-3 py-1.5 text-white">▶</button>
        <select value={metric} onChange={(e) => setMetric(e.target.value as "sales")} className="rounded-lg border border-white/15 bg-black/30 px-2 py-1.5 text-white">
          {(["sales", "cost", "labor", "profit"] as const).map((k) => <option key={k} value={k}>{labels[k]}</option>)}
        </select>
        <span className="text-xs text-white/75">縦＝店舗・横＝月。セルを押すとその月の入力へ。</span>
      </div>
      <div className="overflow-x-auto rounded-2xl border border-white/15 bg-neutral-900/90 backdrop-blur-xl">
        <table className="min-w-[900px] text-sm">
          <thead>
            <tr className="bg-white/[0.06] text-xs text-white/80">
              <th className="sticky left-0 z-10 bg-[#2a2a1e] px-3 py-2 text-left">店 ＼ 月</th>
              {months.map((m) => <th key={m} className="cursor-pointer px-2 py-2 text-right hover:text-white" onClick={() => jump(m)}>{m}月</th>)}
              <th className="px-3 py-2 text-right">年計</th>
            </tr>
          </thead>
          <tbody>
            {yearData.stores.map((st) => (
              <tr key={st.id} className="border-t border-white/8">
                <td className="sticky left-0 z-10 bg-[#2a2a1e] px-3 py-2 font-medium text-white">{st.name}</td>
                {months.map((m) => {
                  const v = yearData.data[st.id]?.[m]?.[metric] ?? null;
                  return <td key={m} className={`cursor-pointer px-2 py-2 text-right ${v == null ? "text-white/65" : "text-white/85"} hover:bg-white/10`} onClick={() => jump(m)}>{v == null ? "—" : yen(v)}</td>;
                })}
                <td className="px-3 py-2 text-right font-bold text-white">{yen(storeTotal(st.id))}</td>
              </tr>
            ))}
            <tr className="border-t border-white/15 bg-white/[0.04]">
              <td className="sticky left-0 z-10 bg-[#2a2a1e] px-3 py-2 font-bold text-white">全店合計</td>
              {months.map((m) => <td key={m} className="px-2 py-2 text-right text-white/85">{yen(monthTotal(m))}</td>)}
              <td className="px-3 py-2 text-right font-bold text-amber-300">{yen(yearData.stores.reduce((s, st) => s + storeTotal(st.id), 0))}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  );
}

function CompanyPvaView({ pva, month }: { pva: CompanyPva; month: string }) {
  const diff = (p: PvA) => (p.budget == null || p.actual == null ? null : p.actual - p.budget);
  const rate = (p: PvA) => (p.budget == null || p.budget === 0 || p.actual == null ? null : p.actual / p.budget);
  const yen = (n: number | null | undefined) => (n == null ? "—" : Math.round(n).toLocaleString("ja-JP"));
  const pct = (r: number | null) => (r == null ? "—" : (r * 100).toFixed(0) + "%");
  const items: { label: string; p: PvA; lowerBetter?: boolean }[] = [
    { label: "売上", p: pva.total.sales },
    { label: "原価", p: pva.total.cost, lowerBetter: true },
    { label: "人件費", p: pva.total.labor, lowerBetter: true },
    { label: "営業利益", p: pva.total.profit },
  ];
  return (
    <div className="mt-3 space-y-4">
      <p className="text-xs text-white/75">{month.slice(0, 7)} の会社全体（直営の合計）。実績：売上＝ダイニー、原価・人件費・利益＝PL（未入力の店は実績に入りません）。</p>
      <div className="overflow-x-auto rounded-2xl border border-white/15 bg-neutral-900/90 backdrop-blur-xl">
        <table className="w-full min-w-[520px] text-sm">
          <thead><tr className="bg-white/15 text-xs text-white/75"><th className="px-3 py-2 text-left">項目</th><th className="px-2 py-2 text-right">予算</th><th className="px-2 py-2 text-right">実績</th><th className="px-2 py-2 text-right">差</th><th className="px-2 py-2 text-right">達成率</th></tr></thead>
          <tbody>
            {items.map((it) => {
              const d = diff(it.p), rr = rate(it.p);
              const good = rr == null ? "" : it.lowerBetter ? (rr <= 1 ? "text-emerald-300" : "text-amber-300") : (rr >= 1 ? "text-emerald-300" : "text-amber-300");
              return (
                <tr key={it.label} className="border-t border-white/8">
                  <td className="px-3 py-2 font-medium text-white">{it.label}</td>
                  <td className="px-2 py-2 text-right text-white/80">{yen(it.p.budget)}</td>
                  <td className="px-2 py-2 text-right text-white">{yen(it.p.actual)}</td>
                  <td className={`px-2 py-2 text-right ${d == null ? "text-white/70" : d >= 0 ? "text-emerald-300" : "text-amber-300"}`}>{d == null ? "—" : (d >= 0 ? "+" : "") + yen(d)}</td>
                  <td className={`px-2 py-2 text-right font-bold ${good}`}>{pct(rr)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <div>
        <h2 className="mb-2 text-sm font-bold text-white/85">店別（売上・営業利益の予実）</h2>
        <div className="overflow-x-auto rounded-2xl border border-white/15 bg-neutral-900/90 backdrop-blur-xl">
          <table className="w-full min-w-[640px] text-sm">
            <thead><tr className="bg-white/15 text-xs text-white/75"><th className="px-3 py-2 text-left">店</th><th className="px-2 py-2 text-right">売上予算</th><th className="px-2 py-2 text-right">売上実績</th><th className="px-2 py-2 text-right">達成</th><th className="px-2 py-2 text-right">利益予算</th><th className="px-2 py-2 text-right">利益実績</th><th className="px-2 py-2 text-right">達成</th></tr></thead>
            <tbody>
              {pva.stores.map((s) => (
                <tr key={s.store_id} className="border-t border-white/8">
                  <td className="px-3 py-2 font-medium text-white">{s.name}{!s.hasPl && <span className="ml-1 text-xs text-white/70">PL無</span>}</td>
                  <td className="px-2 py-2 text-right text-white/70">{yen(s.sales.budget)}</td>
                  <td className="px-2 py-2 text-right text-white">{yen(s.sales.actual)}</td>
                  <td className={`px-2 py-2 text-right ${rate(s.sales) == null ? "text-white/70" : rate(s.sales)! >= 1 ? "text-emerald-300" : "text-amber-300"}`}>{pct(rate(s.sales))}</td>
                  <td className="px-2 py-2 text-right text-white/70">{yen(s.profit.budget)}</td>
                  <td className="px-2 py-2 text-right text-white">{yen(s.profit.actual)}</td>
                  <td className={`px-2 py-2 text-right ${rate(s.profit) == null ? "text-white/70" : rate(s.profit)! >= 1 ? "text-emerald-300" : "text-amber-300"}`}>{pct(rate(s.profit))}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

function Tab({ on, onClick, children }: { on: boolean; onClick: () => void; children: React.ReactNode }) {
  return <button onClick={onClick} className={`rounded-full px-4 py-1.5 text-sm ${on ? "bg-amber-400 text-black" : "border border-white/15 bg-black/25 text-white/80"}`}>{children}</button>;
}
