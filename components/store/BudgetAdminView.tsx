"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import type { BudgetRow, BudgetChange, CompanyPva, PvA, BudgetYear } from "@/lib/budget-admin";
import { saveBudgetAdminBatch, loadBudgetDays, type BudgetInput } from "@/app/(main)/budget/actions";
import type { BudgetSaved } from "@/lib/budget-admin";
import { budgetDiff } from "@/lib/budget-compare";
import StoreBg from "@/components/store/StoreBg";
import DailyCalendar from "@/components/store/DailyCalendar";
import type { CalendarDay } from "@/lib/daily-calendar";
import { rulesSummary, type ClosedDays } from "@/lib/closed-days";
import ClosedDaysEditor from "@/components/store/ClosedDaysEditor";
import ModalPortal from "@/components/ui/ModalPortal";

const yen = (n: number | null | undefined) => (n == null ? "—" : Math.round(n).toLocaleString("ja-JP"));
const man = (n: number | null | undefined) => (n == null ? "—" : `${Math.round(n / 10000).toLocaleString("ja-JP")}万`);
function shiftMonth(ms: string, n: number): string {
  const [y, m] = ms.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 10);
}
// 全角の数字・カンマ・空白が入っても同じ数として読む（「保存したのに変更あり」にならないように）
const num = (s: string): number | null => { const t = s.normalize("NFKC").replace(/[,\s]/g, ""); return t === "" ? null : Number(t); };
const pctBad = (s: string) => { const n = num(s); return n != null && (!Number.isFinite(n) || n < 0 || n > 100); };

type Row = { sales: string; costPct: string; laborPct: string; profit: string; guests: string; avgSpend: string; mode: "by_aov" | "by_guests" };
type Vals = Record<string, Row>;
// 入力欄（Enter で下の店の同じ欄へ）
type Col = "sales" | "costPct" | "laborPct" | "profit" | "avgSpend" | "guests";

// 売上・客単価・客数のどれかが変わったら、もう片方（客数 or 客単価）を計算し直す。
function recompute(v: Row, changed: "sales" | "avgSpend" | "guests"): Row {
  const sales = num(v.sales);
  if (changed === "guests") {
    v.mode = "by_guests";
    const g = num(v.guests);
    v.avgSpend = sales != null && g != null && g > 0 ? String(Math.round(sales / g)) : v.avgSpend;
    return v;
  }
  if (changed === "avgSpend") v.mode = "by_aov";
  if (v.mode === "by_aov") {
    const a = num(v.avgSpend);
    v.guests = sales != null && a != null && a > 0 ? String(Math.round(sales / a)) : v.guests;
  } else {
    const g = num(v.guests);
    v.avgSpend = sales != null && g != null && g > 0 ? String(Math.round(sales / g)) : v.avgSpend;
  }
  return v;
}

export default function BudgetAdminView(props: {
  month: string; rows: BudgetRow[]; areas: { id: string; name: string }[]; log: BudgetChange[]; pva: CompanyPva; yearData: BudgetYear; storeBudgetAvailable: boolean;
  initialView?: View; initialStore?: string | null;
}) {
  const router = useRouter();
  const [view, setView] = useState<View>(props.initialView ?? "input");
  // 日割りタブで選んでいる店（月を変えても URL の s で引き継ぐ）
  const [selStore, setSelStore] = useState<string | null>(props.initialStore ?? null);
  const [areaFilter, setAreaFilter] = useState<string>("all");
  const [pctInput, setPctInput] = useState("105");
  const [fullRebuild, setFullRebuild] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [showLog, setShowLog] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const r1 = (n: number | null) => (n == null ? "" : (Math.round(n * 10) / 10).toString());
  const fromRows = (rows: BudgetRow[]): Vals => {
    const init: Vals = {};
    for (const r of rows) init[r.store_id] = {
      sales: r.sales?.toString() ?? "", costPct: r1(r.costRate), laborPct: r1(r.laborRate),
      profit: r.profit?.toString() ?? "", guests: r.guests?.toString() ?? "",
      avgSpend: r.avgSpend?.toString() ?? "", mode: r.guestsMode,
    };
    return init;
  };
  const [vals, setVals] = useState<Vals>(() => fromRows(props.rows));
  // 表の数字がどの月のものか。月が変わったら（ページ側の key でも作り直すが念のため）表を作り直す。
  const [valsMonth, setValsMonth] = useState(props.month);
  if (valsMonth !== props.month) {
    setValsMonth(props.month); setVals(fromRows(props.rows));
    setMsg(null); setFullRebuild(false); setPicked(new Set());
  }

  const areasWithStores = new Set(props.rows.map((r) => r.area_id).filter(Boolean) as string[]);
  const areaOptions = props.areas.filter((a) => areasWithStores.has(a.id));
  const shown = props.rows.filter((r) => areaFilter === "all" || r.area_id === areaFilter);
  const setV = (id: string, k: keyof Row, v: string) => setVals((p) => ({ ...p, [id]: { ...p[id], [k]: v } }));
  // 売上・客単価・客数は、入れたら相手を自動計算
  const setCalc = (id: string, k: "sales" | "avgSpend" | "guests", v: string) =>
    setVals((p) => ({ ...p, [id]: recompute({ ...p[id], [k]: v }, k) }));

  // 保存していない変更（店ごと）
  //  サーバー（save_budget_admin）が保存する金額・客数・客単価と同じ計算で比べる（lib/budget-compare.ts）。
  const curOf = (v: Row) => ({ sales: num(v.sales), costPct: num(v.costPct), laborPct: num(v.laborPct), profit: num(v.profit), guests: v.guests.trim() === "" ? null : Math.round(Number(v.guests)), avgSpend: num(v.avgSpend), guestsMode: v.mode });
  // 保存した直後は、サーバーが返した新しい行（saved）と比べる。refresh で新しい props.rows が来たら saved は捨てる。
  const [saved, setSaved] = useState<Map<string, BudgetSaved>>(new Map());
  const rowsNow = useMemo(() => props.rows.map((r) => { const sv = saved.get(r.store_id); return sv ? { ...r, ...sv } : r; }), [props.rows, saved]);
  const changed = useMemo(() => {
    const out: (BudgetInput & { row: BudgetRow; fields: string[] })[] = [];
    for (const r of rowsNow) {
      if (!r.canEdit) continue;
      const v = vals[r.store_id]; if (!v) continue;
      const cur = curOf(v);
      const fields = budgetDiff(r, cur);
      if (fields.length > 0) out.push({ store_id: r.store_id, ...cur, row: r, fields });
    }
    return out;
  }, [rowsNow, vals]);
  // refresh のあとの新しい行が来たら、保存直後の行は捨てる（入力欄はさわらない＝refresh 中に入れた数字は上書きしない）
  const lastRows = useRef(props.rows);
  useEffect(() => {
    if (lastRows.current === props.rows) return;
    lastRows.current = props.rows;
    setSaved((m) => (m.size ? new Map() : m));
  }, [props.rows]);
  const dirty = changed.length > 0;
  const badPct = shown.some((r) => pctBad(vals[r.store_id].costPct) || pctBad(vals[r.store_id].laborPct));

  // ページを離れるときに止める（閉じる・再読み込み・ほかの画面へのリンク）
  useEffect(() => {
    if (!dirty) return;
    const onUnload = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ""; };
    const onClick = (e: MouseEvent) => {
      const a = (e.target as HTMLElement).closest("a");
      if (!a || a.target === "_blank" || !a.href) return;
      if (!window.confirm("保存していない変更があります。このページを離れますか？")) { e.preventDefault(); e.stopPropagation(); }
    };
    window.addEventListener("beforeunload", onUnload);
    document.addEventListener("click", onClick, true);
    return () => { window.removeEventListener("beforeunload", onUnload); document.removeEventListener("click", onClick, true); };
  }, [dirty]);
  const go = (href: string) => {
    if (dirty && !window.confirm("保存していない変更があります。このページを離れますか？")) return;
    // 月を変えても、見ているタブと選んでいる店はそのまま
    const u = new URL(href, window.location.origin);
    if (view !== "input") u.searchParams.set("v", view);
    if (selStore) u.searchParams.set("s", selStore);
    router.push(u.pathname + u.search);
  };
  const openDaily = (id: string) => { setSelStore(id); setView("daily"); };

  // 下書き：前月コピー／前年実績×%（チェックした店だけ。チェックが無ければ表に出ている全店）
  const targets = () => shown.filter((r) => r.canEdit && (picked.size === 0 || picked.has(r.store_id)));
  function copyPrev() {
    const t = targets();
    setVals((p) => {
      const next = { ...p };
      for (const r of t) next[r.store_id] = recompute({
        sales: r.prevSales?.toString() ?? "", costPct: r1(r.prevCostRate), laborPct: r1(r.prevLaborRate),
        profit: r.prevProfit?.toString() ?? "", guests: r.prevGuests?.toString() ?? "",
        avgSpend: r.prevAvgSpend?.toString() ?? "", mode: "by_aov",
      }, "avgSpend");
      return next;
    });
    setMsg(`前月の予算（客単価もいっしょに）を${t.length}店の下書きに入れました（保存するまで決まりません）`);
  }
  function draftLastYear() {
    const f = Number(pctInput) / 100;
    const t = targets().filter((r) => r.lastYearSales != null);
    setVals((p) => {
      const next = { ...p };
      for (const r of t) {
        // 売上＝前年×%、客単価＝前年実績の客単価、客数は自動
        next[r.store_id] = recompute({
          ...next[r.store_id], sales: String(Math.round(r.lastYearSales! * f)),
          avgSpend: r.lastYearAvgSpend != null ? String(r.lastYearAvgSpend) : next[r.store_id].avgSpend, mode: "by_aov",
        }, "avgSpend");
      }
      return next;
    });
    setMsg(`前年同月の実績 ×${pctInput}%（客単価は前年実績）を${t.length}店の下書きに入れました`);
  }

  // 「日割りを全部作り直す」で消える手直し・休み（保存する店の分）
  const wipe = useMemo(() => {
    const hit = changed.filter((c) => c.row.editedDays + c.row.closedDays > 0);
    return { stores: hit.length, edited: hit.reduce((a, c) => a + c.row.editedDays, 0), closed: hit.reduce((a, c) => a + c.row.closedDays, 0) };
  }, [changed]);

  async function saveAll() {
    // 表の月と保存する月がちがう＝前の月の数字が残っている。保存しない。
    if (valsMonth !== props.month) { setMsg("表の月と保存する月がちがいます。ページを読み込み直してください。"); return; }
    if (badPct) { setMsg("原価率・人件費率は 0〜100 で入れてください（赤い欄）"); return; }
    if (changed.length === 0) { setMsg("変更がありません"); return; }
    if (fullRebuild && wipe.stores > 0
      && !window.confirm(`日割りを全部作り直します。${wipe.stores}店で 手直し${wipe.edited}日・休み${wipe.closed}日 が消えます。よろしいですか？`)) return;
    setBusy(true); setMsg(null);
    const res = await saveBudgetAdminBatch(valsMonth, changed.map((c) => ({ store_id: c.store_id, sales: c.sales, costPct: c.costPct, laborPct: c.laborPct, profit: c.profit, guests: c.guests, avgSpend: c.avgSpend, guestsMode: c.guestsMode })), fullRebuild);
    setBusy(false);
    setMsg(res.ok ? `${res.saved}店を保存しました（変更${res.changed}件・日割りも更新）` : `一部失敗：${res.errors.map((e) => e.error).join("、")}`);
    if (res.saved > 0) {
      // 保存できた店（失敗した店は入力を残す）は、サーバーが返した新しい行で、すぐ入力欄を作り直す。
      // 日割り・予算実績・変更履歴はサーバーの計算なので、refresh は後ろでそのまま流す。
      const fresh = new Map(res.savedRows.map((r) => [r.store_id, r]));
      setSaved(fresh);
      setVals((prev) => {
        const next = { ...prev };
        for (const [id, r] of fresh) {
          const base = props.rows.find((x) => x.store_id === id);
          if (!base) continue;
          const f = fromRows([{ ...base, ...r }])[id];
          // 売上0などで人件費率が元にもどせないときは、入れてあった率をそのまま（金額は0円で同じ）
          if (f.laborPct === "" && prev[id]?.laborPct) f.laborPct = prev[id].laborPct;
          next[id] = f;
          const left = budgetDiff({ ...base, ...r }, curOf(f));
          if (left.length > 0) console.warn("[budget] 保存したのに差が残っています", id, left.join(","));
        }
        return next;
      });
      setFullRebuild(false); router.refresh();
    }
  }

  // Enter で下の店の同じ欄へ（Tab は右の欄へ＝ふつうのまま）
  const tableRef = useRef<HTMLTableElement>(null);
  function onEnter(e: React.KeyboardEvent<HTMLInputElement>, rowIdx: number, col: Col) {
    if (e.key !== "Enter") return;
    e.preventDefault();
    const nextInput = tableRef.current?.querySelector<HTMLInputElement>(`input[data-r="${rowIdx + 1}"][data-c="${col}"]:not(:disabled)`);
    nextInput?.focus(); nextInput?.select();
  }

  // 合計の行（表に出ている店。率は売上で重みづけした平均）
  const totals = useMemo(() => {
    let sales = 0, profit = 0, cw = 0, cs = 0, lw = 0, ls = 0, hasS = false, hasP = false;
    for (const r of shown) {
      const v = vals[r.store_id];
      const s = num(v.sales), pr = num(v.profit), c = num(v.costPct), l = num(v.laborPct);
      if (s != null) { sales += s; hasS = true; }
      if (pr != null) { profit += pr; hasP = true; }
      if (s != null && c != null) { cw += s * c; cs += s; }
      if (s != null && l != null) { lw += s * l; ls += s; }
    }
    return { sales: hasS ? sales : null, profit: hasP ? profit : null, cost: cs ? cw / cs : null, labor: ls ? lw / ls : null };
  }, [shown, vals]);

  const allPicked = shown.filter((r) => r.canEdit).every((r) => picked.has(r.store_id)) && picked.size > 0;
  const togglePick = (id: string) => setPicked((p) => { const n = new Set(p); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const toggleAll = () => setPicked(allPicked ? new Set() : new Set(shown.filter((r) => r.canEdit).map((r) => r.store_id)));

  const inp = "w-full rounded-md border bg-black/30 px-1.5 py-1 text-right text-sm tabular-nums text-white disabled:opacity-50";
  // 欄の枠の色：「保存していない変更」と同じ比べ方（数で比べる・lib/budget-compare.ts）で、変わった欄だけオレンジ
  const FIELD: Partial<Record<keyof Row, string>> = { sales: "sales", costPct: "cost", laborPct: "labor", profit: "profit", guests: "guests", avgSpend: "avgSpend" };
  const changedFields = new Map(changed.map((c) => [c.store_id, new Set(c.fields)]));
  const ring = (id: string, k: keyof Row, base?: string) => {
    const v = vals[id];
    if ((k === "costPct" || k === "laborPct") && pctBad(v[k])) return "border-rose-500 text-rose-300";
    if (base) return base;
    const f = FIELD[k];
    return f && changedFields.get(id)?.has(f) ? "border-amber-400/70" : "border-white/15";
  };
  // 店の列（固定）・見出し（固定）の背景：下の数字が透けない色
  const stickyBg = "bg-[#1d1d1b]";

  return (
    // ページ全体の最大幅（768px）をこえて、パソコンでは画面の幅いっぱいまで使う（シフトの半月の表と同じ）
    // transform は使わない（中の下の保存バー fixed がずれないように）＝負のマージンで横いっぱいに
    <div className="relative ml-[calc(50%-50vw)] w-screen max-w-[100vw] px-4 pb-44 pt-4">
     <div className="mx-auto max-w-[1600px]">
      <StoreBg />
      <h1 className="text-xl font-bold text-white">予算管理（本部）</h1>

      <div className="mt-2 flex flex-wrap items-center gap-2">
        <button onClick={() => go(`/budget?m=${shiftMonth(props.month, -1)}`)} className="rounded-lg border border-white/15 bg-black/30 px-3 py-1.5 text-white">◀</button>
        {(() => {
          const y = Number(props.month.slice(0, 4)), mo = Number(props.month.slice(5, 7));
          const sel = "rounded-lg border border-white/15 bg-black/30 px-2 py-1.5 text-white";
          const goYm = (yy: number, mm: number) => go(`/budget?m=${yy}-${String(mm).padStart(2, "0")}-01`);
          const years = Array.from({ length: 6 }, (_, i) => y - 2 + i);
          return (
            <>
              <select value={y} onChange={(e) => goYm(Number(e.target.value), mo)} className={sel}>
                {years.map((yy) => <option key={yy} value={yy}>{yy}年</option>)}
              </select>
              <select value={mo} onChange={(e) => goYm(y, Number(e.target.value))} className={sel}>
                {Array.from({ length: 12 }, (_, i) => i + 1).map((mm) => <option key={mm} value={mm}>{mm}月</option>)}
              </select>
            </>
          );
        })()}
        <button onClick={() => go(`/budget?m=${shiftMonth(props.month, 1)}`)} className="rounded-lg border border-white/15 bg-black/30 px-3 py-1.5 text-white">▶</button>
        <button onClick={() => go(`/budget?m=${new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 7)}-01`)} className="rounded-lg border border-white/15 bg-black/30 px-3 py-1.5 text-sm text-white/85">今月</button>
        <div className="ml-2 flex gap-1">
          <Tab on={view === "input"} onClick={() => setView("input")}>予算入力</Tab>
          <Tab on={view === "daily"} onClick={() => setView("daily")}>日割り</Tab>
          <Tab on={view === "year"} onClick={() => setView("year")}>年間</Tab>
          <Tab on={view === "pva"} onClick={() => setView("pva")}>全社予実</Tab>
        </div>
      </div>

      {view === "year" && <YearView yearData={props.yearData} month={props.month} go={go} />}
      {view === "pva" && <CompanyPvaView pva={props.pva} month={props.month} />}
      {view === "daily" && (
        <DailyTab rows={shown} month={props.month} selected={selStore} onSelect={setSelStore}
          onGoInput={() => setView("input")} available={props.storeBudgetAvailable}
          areaFilter={areaFilter} setAreaFilter={setAreaFilter} areaOptions={areaOptions} />
      )}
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
            <span className="text-xs text-white/60">{picked.size > 0 ? `チェックした${picked.size}店に入れます` : "チェックが無ければ表の全店に入れます"}</span>
          </div>
          <p className="mt-2 text-xs text-amber-300/80">※ 原価・人件費は売上に対する％で入れます（金額は自動計算）。<b>客単価を入れると客数が自動</b>・<b>客数を入れると客単価が自動</b>（黄色枠＝手で入れた方）。Enter で下の店へ・Tab で右の欄へ。予算を直すとYリーグの予算達成率・原価率（今の期）にも影響します。</p>

          {/* 表の箱：下の帯とドックに隠れない高さ（帯の分を引く） */}
          <div className="mt-3 max-h-[calc(100dvh-360px)] min-h-[300px] overflow-auto rounded-2xl border border-white/15 bg-neutral-900/90 backdrop-blur-xl">
            <table ref={tableRef} className="w-full min-w-[960px] table-fixed border-separate border-spacing-0 text-sm min-[1100px]:min-w-0">
              <colgroup>
                <col className="w-8" /><col className="w-[230px]" /><col className="w-[124px]" /><col className="w-[110px]" /><col className="w-[70px]" /><col className="w-[70px]" />
                <col className="w-[124px]" /><col className="w-[86px]" /><col className="w-[86px]" />
              </colgroup>
              <thead>
                <tr className="text-xs text-white/75">
                  <th className={`sticky left-0 top-0 z-30 ${stickyBg} px-1 py-2`}><input type="checkbox" checked={allPicked} onChange={toggleAll} aria-label="全部えらぶ" /></th>
                  <th className={`sticky left-8 top-0 z-30 ${stickyBg} px-2 py-2 text-left`}>店（📅＝日割り）</th>
                  <th className={`sticky top-0 z-20 ${stickyBg} px-1.5 py-2 text-right`}>売上予算</th>
                  <th className={`sticky top-0 z-20 ${stickyBg} px-1.5 py-2 text-right font-normal text-white/55`}>前年／前月</th>
                  <th className={`sticky top-0 z-20 ${stickyBg} px-1.5 py-2 text-right`}>原価率%</th>
                  <th className={`sticky top-0 z-20 ${stickyBg} px-1.5 py-2 text-right`}>人件費率%</th>
                  <th className={`sticky top-0 z-20 ${stickyBg} px-1.5 py-2 text-right`}>営業利益予算</th>
                  <th className={`sticky top-0 z-20 ${stickyBg} px-1.5 py-2 text-right`}>客単価</th>
                  <th className={`sticky top-0 z-20 ${stickyBg} px-1.5 py-2 text-right`}>客数</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((r, i) => {
                  const v = vals[r.store_id];
                  const cell = (col: Col, mode: "numeric" | "decimal", onChange: (x: string) => void, extra?: string) => (
                    <input inputMode={mode} disabled={!r.canEdit} value={v[col]} data-r={i} data-c={col}
                      onChange={(e) => onChange(e.target.value)} onKeyDown={(e) => onEnter(e, i, col)} onFocus={(e) => e.target.select()}
                      title={col === "sales" ? `前年 ${yen(r.lastYearSales)}・前月 ${yen(r.prevSales)}` : undefined}
                      className={`${inp} ${ring(r.store_id, col, extra)}`} />
                  );
                  const b = dailyBadge(r);
                  return (
                    <tr key={r.store_id}>
                      <td className={`sticky left-0 z-10 ${stickyBg} border-t border-white/10 px-1 py-1 text-center`}>
                        {r.canEdit && <input type="checkbox" checked={picked.has(r.store_id)} onChange={() => togglePick(r.store_id)} aria-label={`${r.name}をえらぶ`} />}
                      </td>
                      <td className={`sticky left-8 z-10 ${stickyBg} border-t border-white/10 px-2 py-1`}>
                        <div className="flex items-center gap-1.5">
                          <span className="min-w-0 flex-1 truncate font-medium text-white" title={r.name}>{r.name}</span>
                          <span className={`shrink-0 rounded-full border px-1.5 text-[10px] ${b.c}`} title={b.long}>{b.t}</span>
                          {props.storeBudgetAvailable && (
                            <button type="button" onClick={() => openDaily(r.store_id)} title="日割りを開く" aria-label={`${r.name}の日割り`}
                              className="shrink-0 rounded-md border border-white/15 px-1 text-sm leading-6 hover:bg-white/10">📅</button>
                          )}
                        </div>
                      </td>
                      <td className="border-t border-white/10 px-1.5 py-1">{cell("sales", "numeric", (x) => setCalc(r.store_id, "sales", x))}</td>
                      <td className="truncate border-t border-white/10 px-1.5 py-1 text-right text-[11px] text-white/50">{man(r.lastYearSales)}／{man(r.prevSales)}</td>
                      <td className="border-t border-white/10 px-1.5 py-1">{cell("costPct", "decimal", (x) => setV(r.store_id, "costPct", x))}</td>
                      <td className="border-t border-white/10 px-1.5 py-1">{cell("laborPct", "decimal", (x) => setV(r.store_id, "laborPct", x))}</td>
                      <td className="border-t border-white/10 px-1.5 py-1">{cell("profit", "numeric", (x) => setV(r.store_id, "profit", x))}</td>
                      <td className="border-t border-white/10 px-1.5 py-1">{cell("avgSpend", "numeric", (x) => setCalc(r.store_id, "avgSpend", x), v.mode === "by_aov" ? "border-amber-400/50" : "border-white/15")}</td>
                      <td className="border-t border-white/10 px-1.5 py-1">{cell("guests", "numeric", (x) => setCalc(r.store_id, "guests", x), v.mode === "by_guests" ? "border-amber-400/50" : "border-white/15")}</td>
                    </tr>
                  );
                })}
                {shown.length === 0 && <tr><td colSpan={9} className="px-3 py-4 text-center text-white/70">店がありません</td></tr>}
              </tbody>
              {shown.length > 0 && (
                <tfoot>
                  <tr className="text-xs font-bold text-white">
                    <td className={`sticky bottom-0 left-0 z-30 ${stickyBg} border-t border-white/25 px-1 py-2`} />
                    <td className={`sticky bottom-0 left-8 z-30 ${stickyBg} border-t border-white/25 px-2 py-2`}>{areaFilter === "all" ? "全店合計" : "エリア合計"}</td>
                    <td className={`sticky bottom-0 z-20 ${stickyBg} border-t border-white/25 px-1.5 py-2 text-right tabular-nums`}>{yen(totals.sales)}</td>
                    <td className={`sticky bottom-0 z-20 ${stickyBg} border-t border-white/25 px-1.5 py-2`} />
                    <td className={`sticky bottom-0 z-20 ${stickyBg} border-t border-white/25 px-1.5 py-2 text-right`}>{totals.cost == null ? "—" : totals.cost.toFixed(1)}</td>
                    <td className={`sticky bottom-0 z-20 ${stickyBg} border-t border-white/25 px-1.5 py-2 text-right`}>{totals.labor == null ? "—" : totals.labor.toFixed(1)}</td>
                    <td className={`sticky bottom-0 z-20 ${stickyBg} border-t border-white/25 px-1.5 py-2 text-right tabular-nums`}>{yen(totals.profit)}</td>
                    <td colSpan={2} className={`sticky bottom-0 z-20 ${stickyBg} border-t border-white/25 px-1.5 py-2 text-[10px] font-normal text-white/50`}>率は売上で重みづけした平均</td>
                  </tr>
                </tfoot>
              )}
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

          {/* まとめて保存の帯（画面の下・ドックの上に固定） */}
          <div className="fixed inset-x-0 bottom-[calc(84px+env(safe-area-inset-bottom))] z-30 px-4">
            <div className="mx-auto flex max-w-[1600px] flex-wrap items-center gap-2 rounded-2xl border border-white/15 bg-neutral-900/95 px-3 py-2 shadow-lg backdrop-blur-xl">
              <span className={`text-sm ${dirty ? "text-amber-300" : "text-white/60"}`}>{dirty ? `保存していない変更：${changed.length}店` : "変更なし"}</span>
              <label className="flex items-center gap-1 text-xs text-white/80">
                <input type="checkbox" checked={fullRebuild} onChange={(e) => setFullRebuild(e.target.checked)} />日割りを全部作り直す
              </label>
              {fullRebuild && <span className="text-xs text-rose-300">{wipe.stores > 0 ? `${wipe.stores}店で 手直し${wipe.edited}日・休み${wipe.closed}日 が消えます` : "消える手直し・休みはありません"}</span>}
              {msg && <span className="text-xs text-amber-300">{msg}</span>}
              <button onClick={saveAll} disabled={busy || !dirty || badPct} className="ml-auto rounded-xl bg-amber-400 px-4 py-2 font-semibold text-black disabled:opacity-50">{busy ? "保存中…" : "まとめて保存"}</button>
            </div>
          </div>

        </>
      )}
     </div>
    </div>
  );
}

type View = "input" | "daily" | "year" | "pva";

// 日割りの札（自動／手直し○日／休み○日／定休○日／未入力）
function dailyBadge(r: BudgetRow) {
  if (r.sales == null || r.dailyStatus === "未設定") return { t: "未入力", c: "border-white/20 text-white/55", long: "月の予算が入っていません" };
  const parts = [r.editedDays ? `手直し${r.editedDays}日` : "", r.closedDays ? `休み${r.closedDays}日` : "", r.ruleClosedDays ? `定休${r.ruleClosedDays}日` : ""].filter(Boolean);
  if (r.editedDays + r.closedDays === 0) return { t: r.ruleClosedDays ? `自動・定休${r.ruleClosedDays}` : "自動", c: "border-emerald-400/40 text-emerald-300", long: parts.join("・") || "自動の割り振り" };
  return { t: [r.editedDays ? `手${r.editedDays}` : "", r.closedDays ? `休${r.closedDays}` : "", r.ruleClosedDays ? `定${r.ruleClosedDays}` : ""].filter(Boolean).join("・"), c: "border-amber-400/50 text-amber-300", long: parts.join("・") };
}

// 日割りタブ：左に店の一覧、右にその店のカレンダー。店を押す／↑↓キーで店を移る。スマホは一覧 → カレンダー（戻る）。
function DailyTab(props: {
  rows: BudgetRow[]; month: string; selected: string | null; onSelect: (id: string) => void; onGoInput: () => void; available: boolean;
  areaFilter: string; setAreaFilter: (v: string) => void; areaOptions: { id: string; name: string }[];
}) {
  const { rows } = props;
  const sel = rows.find((r) => r.store_id === props.selected) ?? rows[0] ?? null;
  const [mobileCal, setMobileCal] = useState(!!props.selected);
  const [loaded, setLoaded] = useState<{ key: string; days: CalendarDay[]; monthAmount: number | null; closed: ClosedDays } | null>(null);
  const [editClosed, setEditClosed] = useState(false);
  const selId = sel?.store_id ?? null;
  const key = `${selId}:${props.month}`;
  const load = useCallback(() => { if (selId) loadBudgetDays(selId, props.month).then((d) => setLoaded({ key: `${selId}:${props.month}`, ...d })); }, [selId, props.month]);
  useEffect(() => { load(); }, [load]);
  const data = loaded?.key === key ? loaded : null;  // 店・月が変わったら、読み込むまで「読み込み中」
  useEffect(() => { if (selId && selId !== props.selected) props.onSelect(selId); }, [selId, props]);

  // ↑↓で前の店・次の店（入力中・小窓が開いているときは動かさない）
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
      const t = e.target as HTMLElement;
      if (t.closest("input, textarea, select, [role=dialog]") || document.querySelector("[role=dialog]")) return;
      const i = rows.findIndex((r) => r.store_id === selId);
      const n = rows[i + (e.key === "ArrowDown" ? 1 : -1)];
      if (n) { e.preventDefault(); props.onSelect(n.store_id); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [rows, selId, props]);

  if (!props.available) return <p className="mt-4 text-sm text-white/70">この会社では、予算の日割りはまだ使えません。</p>;
  return (
    <div className="mt-3 grid gap-3 md:grid-cols-[280px_1fr]">
      <div className={`${mobileCal ? "hidden md:block" : ""}`}>
        <select value={props.areaFilter} onChange={(e) => props.setAreaFilter(e.target.value)} className="mb-2 w-full rounded-lg border border-white/15 bg-black/30 px-2 py-1.5 text-white">
          <option value="all">全エリア</option>
          {props.areaOptions.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
        </select>
        <div className="max-h-[calc(100dvh-320px)] overflow-y-auto rounded-2xl border border-white/15 bg-neutral-900/90">
          {rows.length === 0 && <p className="px-3 py-4 text-sm text-white/60">店がありません</p>}
          {rows.map((r) => {
            const b = dailyBadge(r);
            const on = r.store_id === selId;
            return (
              <button key={r.store_id} type="button" onClick={() => { props.onSelect(r.store_id); setMobileCal(true); }}
                className={`flex w-full items-center gap-2 border-b border-white/5 px-3 py-2 text-left last:border-b-0 ${on ? "bg-amber-400/15" : "hover:bg-white/5"}`}>
                <span className="min-w-0 flex-1">
                  <span className={`block truncate text-sm ${on ? "font-bold text-white" : "text-white/85"}`}>{r.name}</span>
                  <span className="block text-[11px] text-white/50">{r.sales != null ? `月の予算 ${yen(r.sales)}` : "月の予算なし"}</span>
                </span>
                <span className={`shrink-0 rounded-full border px-1.5 text-[10px] ${b.c}`} title={b.long}>{b.t}</span>
              </button>
            );
          })}
        </div>
        <p className="mt-1 hidden text-[11px] text-white/60 md:block">↑↓キーで前の店・次の店</p>
      </div>

      <div className={`${mobileCal ? "" : "hidden md:block"}`}>
        <button type="button" onClick={() => setMobileCal(false)} className="mb-2 text-sm text-white/70 md:hidden">‹ 店の一覧へ</button>
        {!sel ? <p className="text-sm text-white/60">店を選んでください。</p> : (
          <div className="rounded-2xl border border-white/15 bg-white/[0.06] p-3">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-base font-bold text-white">{sel.name}</h2>
              <span className="text-xs text-white/60">定休日：{data ? rulesSummary(data.closed.rules) : "…"}</span>
              <button type="button" onClick={() => setEditClosed(true)} className="rounded-lg border border-white/15 px-2 py-0.5 text-xs text-white/80">変える</button>
              <Link href={`/store/budget?s=${sel.store_id}&m=${props.month}`} className="ml-auto text-[11px] text-white/50 underline">日割りのページで開く</Link>
            </div>
            {sel.sales == null ? (
              <div className="mt-4 rounded-xl bg-black/25 p-4 text-sm text-white/75">
                <p>先に予算入力で月の予算を入れてください。</p>
                <button type="button" onClick={props.onGoInput} className="mt-2 rounded-lg bg-amber-400 px-3 py-1.5 text-sm font-semibold text-black">予算入力へ</button>
              </div>
            ) : data
              ? <DailyCalendar kind="budget" storeId={sel.store_id} month={props.month} monthAmount={data.monthAmount} days={data.days} onChanged={load} hideNav />
              : <p className="mt-4 text-sm text-white/60">読み込み中…</p>}
          </div>
        )}
      </div>

      {editClosed && sel && data && (
        <ModalPortal onClose={() => setEditClosed(false)} maxWidth="max-w-xl">
          <div className="mb-3 flex items-center justify-between">
            <h3 className="text-base font-bold text-white">定休日 — {sel.name}</h3>
            <button onClick={() => setEditClosed(false)} className="rounded-lg border border-white/15 px-3 py-1 text-sm text-white/80">閉じる</button>
          </div>
          <ClosedDaysEditor storeId={sel.store_id} data={data.closed} onChanged={load} />
        </ModalPortal>
      )}
    </div>
  );
}

function YearView({ yearData, month, go }: { yearData: BudgetYear; month: string; go: (href: string) => void }) {
  const [metric, setMetric] = useState<"sales" | "cost" | "labor" | "profit">("sales");
  const labels: Record<string, string> = { sales: "売上予算", cost: "原価予算", labor: "人件費予算", profit: "営業利益予算" };
  const yen = (n: number | null | undefined) => (n == null ? "—" : Math.round(n).toLocaleString("ja-JP"));
  const months = Array.from({ length: 12 }, (_, i) => i + 1);
  function jump(mm: number) {
    const ms = `${yearData.year}-${String(mm).padStart(2, "0")}-01`;
    go(`/budget?m=${ms}`);
  }
  // 店ごとの年間合計
  const storeTotal = (sid: string) => months.reduce((s, m) => s + (yearData.data[sid]?.[m]?.[metric] ?? 0), 0);
  const monthTotal = (mm: number) => yearData.stores.reduce((s, st) => s + (yearData.data[st.id]?.[mm]?.[metric] ?? 0), 0);

  return (
    <div className="mt-3 space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <button onClick={() => go(`/budget?m=${shiftMonth(month, -12)}`)} className="rounded-lg border border-white/15 bg-black/30 px-3 py-1.5 text-white">◀</button>
        <span className="font-bold text-white">{yearData.year}年</span>
        <button onClick={() => go(`/budget?m=${shiftMonth(month, 12)}`)} className="rounded-lg border border-white/15 bg-black/30 px-3 py-1.5 text-white">▶</button>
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
  // 売上の達成率は「実績がある日までの日割り予算」とくらべる（店舗ページと同じ）。月が終わると月の予算と同じ数字。
  const base = (p: PvA) => (p.budgetToDate !== undefined ? p.budgetToDate : p.budget);
  const diff = (p: PvA) => { const b = base(p); return b == null || p.actual == null ? null : p.actual - b; };
  const rate = (p: PvA) => { const b = base(p); return b == null || b === 0 || p.actual == null ? null : p.actual / b; };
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
      <p className="text-xs text-white/75">{month.slice(0, 7)} の会社全体（直営の合計）。実績：売上＝ダイニー、原価・人件費・利益＝PL（未入力の店は実績に入りません）。<b>売上の達成率は「実績がある日までの日割り予算」</b>とくらべます（日割りを直すと変わる・月が終わると月の予算と同じ）。原価・人件費・利益は月の予算とくらべます。</p>
      <div className="overflow-x-auto rounded-2xl border border-white/15 bg-neutral-900/90 backdrop-blur-xl">
        <table className="w-full min-w-[600px] text-sm">
          <thead><tr className="bg-white/15 text-xs text-white/75"><th className="px-3 py-2 text-left">項目</th><th className="px-2 py-2 text-right">月の予算</th><th className="px-2 py-2 text-right">日割り予算（実績日まで）</th><th className="px-2 py-2 text-right">実績</th><th className="px-2 py-2 text-right">差</th><th className="px-2 py-2 text-right">達成率</th></tr></thead>
          <tbody>
            {items.map((it) => {
              const d = diff(it.p), rr = rate(it.p);
              const good = rr == null ? "" : it.lowerBetter ? (rr <= 1 ? "text-emerald-300" : "text-amber-300") : (rr >= 1 ? "text-emerald-300" : "text-amber-300");
              return (
                <tr key={it.label} className="border-t border-white/8">
                  <td className="px-3 py-2 font-medium text-white">{it.label}</td>
                  <td className="px-2 py-2 text-right text-white/80">{yen(it.p.budget)}</td>
                  <td className="px-2 py-2 text-right text-white/80">{it.p.budgetToDate !== undefined ? yen(it.p.budgetToDate) : "—"}</td>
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
        <h2 className="dores-label mb-2 text-sm font-bold text-white/90">店別（売上・営業利益の予実）</h2>
        <div className="overflow-x-auto rounded-2xl border border-white/15 bg-neutral-900/90 backdrop-blur-xl">
          <table className="w-full min-w-[760px] text-sm">
            <thead><tr className="bg-white/15 text-xs text-white/75"><th className="px-3 py-2 text-left">店</th><th className="px-2 py-2 text-right">売上 月の予算</th><th className="px-2 py-2 text-right">日割り予算</th><th className="px-2 py-2 text-right">売上実績</th><th className="px-2 py-2 text-right">達成</th><th className="px-2 py-2 text-right">利益予算</th><th className="px-2 py-2 text-right">利益実績</th><th className="px-2 py-2 text-right">達成</th></tr></thead>
            <tbody>
              {pva.stores.map((s) => (
                <tr key={s.store_id} className="border-t border-white/8">
                  <td className="px-3 py-2 font-medium text-white">{s.name}{!s.hasPl && <span className="ml-1 text-xs text-white/70">PL無</span>}</td>
                  <td className="px-2 py-2 text-right text-white/70">{yen(s.sales.budget)}</td>
                  <td className="px-2 py-2 text-right text-white/70">{yen(s.sales.budgetToDate)}{s.throughDate && <span className="ml-1 text-[10px] text-white/60">〜{s.throughDate.slice(5).replace("-", "/")}</span>}</td>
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
