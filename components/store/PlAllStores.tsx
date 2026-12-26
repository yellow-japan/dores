"use client";
import { Fragment, useRef, useState } from "react";
import Link from "next/link";
import * as htmlToImage from "html-to-image";

export type PlRow = {
  storeId: string; name: string; areaId: string; areaName: string;
  sales: number | null; salesYoY: number | null; costRate: number | null; laborRate: number | null;
  flRate: number | null; op: number | null; opRate: number | null; status: "draft" | "confirmed" | null;
};
type SortKey = "order" | "sales" | "costRate" | "laborRate" | "flRate" | "op";

const nf = (n: number) => Math.round(n).toLocaleString();
const ymLabel = (m: string) => `${Number(m.slice(0, 4))}/${Number(m.slice(5, 7))}`;
const monthShift = (ms: string, n: number) => { const d = new Date(ms + "T00:00:00Z"); d.setUTCMonth(d.getUTCMonth() + n); return d.toISOString().slice(0, 7); };
function Amt({ n }: { n: number | null }) { if (n == null) return <span className="text-ink-sub">—</span>; return n < 0 ? <span className="text-red-600">▲{nf(-n)}</span> : <span>{nf(n)}</span>; }
function Rate({ r, paren }: { r: number | null; paren?: boolean }) { if (r == null) return <span className="text-ink-sub">—</span>; const p = Math.round(r * 1000) / 10; const s = (p < 0 ? `▲${Math.abs(p)}` : `${p}`) + "%"; return <span className={p < 0 ? "text-red-600" : "text-ink-sub"}>{paren ? `(${s})` : s}</span>; }
const statusLabel = (s: string | null) => (s === "confirmed" ? "確定" : s === "draft" ? "速報" : "未入力");

export default function PlAllStores({ rows, month, isMas, fc }: { rows: PlRow[]; month: string; isMas: boolean; fc: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const [sort, setSort] = useState<SortKey>("order");
  const [desc, setDesc] = useState(true);
  const [busy, setBusy] = useState(false);

  // エリアごと
  const areas: { id: string; name: string; rows: PlRow[] }[] = [];
  for (const r of rows) { let g = areas.find((a) => a.id === r.areaId); if (!g) { g = { id: r.areaId, name: r.areaName, rows: [] }; areas.push(g); } g.rows.push(r); }
  if (sort !== "order") { const val = (r: PlRow) => (r[sort] as number | null) ?? -Infinity; for (const g of areas) g.rows = [...g.rows].sort((a, b) => (desc ? val(b) - val(a) : val(a) - val(b))); }
  const sub = (rs: PlRow[]) => { const s = (f: (r: PlRow) => number | null) => rs.reduce((a, r) => a + (f(r) ?? 0), 0); const sales = s((r) => r.sales), op = s((r) => r.op); const cost = rs.reduce((a, r) => a + (r.costRate != null && r.sales != null ? r.costRate * r.sales : 0), 0); const labor = rs.reduce((a, r) => a + (r.laborRate != null && r.sales != null ? r.laborRate * r.sales : 0), 0); return { sales, op, costRate: sales ? cost / sales : null, laborRate: sales ? labor / sales : null, flRate: sales ? (cost + labor) / sales : null, opRate: sales ? op / sales : null }; };
  const total = sub(rows);

  function clickSort(k: SortKey) { if (k === sort) setDesc((d) => !d); else { setSort(k); setDesc(true); } }
  const th = (k: SortKey, label: string) => (<th className="cursor-pointer px-2 py-1.5 text-right hover:underline" onClick={() => clickSort(k)}>{label}{sort === k ? (desc ? " ↓" : " ↑") : ""}</th>);

  async function onImage() {
    const node = ref.current; if (!node) return; setBusy(true);
    try {
      const ratio = Math.max(2, Math.ceil(1200 / (node.offsetWidth || 720)));
      const url = await htmlToImage.toPng(node, { backgroundColor: "#ffffff", pixelRatio: ratio, width: node.offsetWidth, cacheBust: true });
      const blob = await (await fetch(url)).blob();
      const file = new File([blob], `PL全店_${ymLabel(month).replace("/", "-")}.png`, { type: "image/png" });
      const nav = navigator as Navigator & { canShare?: (d: { files: File[] }) => boolean };
      if (nav.share && nav.canShare && nav.canShare({ files: [file] })) await nav.share({ files: [file], title: "PL全店一覧" });
      else { const a = document.createElement("a"); a.href = url; a.download = file.name; a.click(); }
    } catch { /* noop */ } finally { setBusy(false); }
  }

  return (
    <div className="mx-auto w-full max-w-5xl px-4 pb-28 pt-4">
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <h1 className="dores-title-cream text-xl font-bold text-ink">PL 全店一覧</h1>
        <Link href={`/pl?m=${monthShift(month, -1)}${fc ? "&fc=1" : ""}`} className="rounded-lg border border-line bg-surface px-3 py-1 text-ink">◀</Link>
        <span className="font-bold text-ink">{ymLabel(month)}</span>
        <Link href={`/pl?m=${monthShift(month, 1)}${fc ? "&fc=1" : ""}`} className="rounded-lg border border-line bg-surface px-3 py-1 text-ink">▶</Link>
        <Link href={`/pl/total?m=${month.slice(0, 7)}${fc ? "&fc=1" : ""}`} className="rounded-lg border border-line bg-surface px-3 py-1 text-sm text-ink">全店合計の帳票</Link>
        <Link href="/pl/entry" className="rounded-lg border border-line bg-surface px-3 py-1 text-sm text-ink">入力状況</Link>
        {isMas && <Link href={`/pl?m=${month.slice(0, 7)}${fc ? "" : "&fc=1"}`} className={`rounded-full px-3 py-1 text-xs font-bold ${fc ? "bg-accent text-white" : "border border-line bg-surface-soft text-ink"}`}>FCを含める</Link>}
        <button onClick={onImage} disabled={busy} className="ml-auto rounded-lg bg-[#F7E3CC] px-3 py-1.5 text-sm font-bold text-ink hover:bg-[#F7E3CC] disabled:opacity-50">{busy ? "作成中…" : "画像にする"}</button>
      </div>

      <div ref={ref} className="overflow-x-auto rounded-lg bg-white p-4 text-ink shadow-lg">
        <div className="mb-2 text-lg font-bold">PL 全店一覧 — {Number(month.slice(0, 4))}年{Number(month.slice(5, 7))}月</div>
        <table className="w-full min-w-[720px] border-collapse text-sm">
          <thead>
            <tr className="border-b-2 border-neutral-300 text-xs text-ink-sub">
              <th className="sticky left-0 z-10 bg-white px-2 py-1.5 text-left">店舗</th>
              {th("sales", "売上")}<th className="px-2 py-1.5 text-right">前年比</th>
              {th("costRate", "原価率")}{th("laborRate", "人件費率")}{th("flRate", "FL率")}
              {th("op", "営業利益")}<th className="px-2 py-1.5 text-right">率</th><th className="px-2 py-1.5 text-center">状態</th>
            </tr>
          </thead>
          <tbody>
            {areas.map((g) => { const st = sub(g.rows); return (
              <Fragment key={g.id}>
                <tr className="bg-neutral-100 text-xs font-bold"><td className="sticky left-0 z-10 bg-neutral-100 px-2 py-1" colSpan={9}>{g.name}</td></tr>
                {g.rows.map((r) => (
                  <tr key={r.storeId} className="border-b border-neutral-100">
                    <td className="sticky left-0 z-10 bg-white px-2 py-1.5 text-left"><Link href={`/store/pl/view?s=${r.storeId}&m=${month.slice(0, 7)}`} className="font-bold text-blue-700 hover:underline">{r.name}</Link></td>
                    <td className="px-2 py-1.5 text-right tabular-nums"><Amt n={r.sales} /></td>
                    <td className="px-2 py-1.5 text-right text-xs tabular-nums"><Rate r={r.salesYoY} paren /></td>
                    <td className="px-2 py-1.5 text-right tabular-nums"><Rate r={r.costRate} /></td>
                    <td className="px-2 py-1.5 text-right tabular-nums"><Rate r={r.laborRate} /></td>
                    <td className="px-2 py-1.5 text-right tabular-nums"><Rate r={r.flRate} /></td>
                    <td className="px-2 py-1.5 text-right tabular-nums"><Amt n={r.op} /></td>
                    <td className="px-2 py-1.5 text-right text-xs tabular-nums"><Rate r={r.opRate} /></td>
                    <td className="px-2 py-1.5 text-center text-xs"><span className={r.status === "confirmed" ? "text-ink-sub" : r.status === "draft" ? "text-accent-strong" : "text-ink-sub"}>{statusLabel(r.status)}</span></td>
                  </tr>
                ))}
                <tr className="border-b border-neutral-200 text-xs font-bold text-ink-sub">
                  <td className="sticky left-0 z-10 bg-white px-2 py-1">{g.name} 計</td>
                  <td className="px-2 py-1 text-right tabular-nums"><Amt n={st.sales} /></td><td />
                  <td className="px-2 py-1 text-right tabular-nums"><Rate r={st.costRate} /></td>
                  <td className="px-2 py-1 text-right tabular-nums"><Rate r={st.laborRate} /></td>
                  <td className="px-2 py-1 text-right tabular-nums"><Rate r={st.flRate} /></td>
                  <td className="px-2 py-1 text-right tabular-nums"><Amt n={st.op} /></td>
                  <td className="px-2 py-1 text-right tabular-nums"><Rate r={st.opRate} /></td><td />
                </tr>
              </Fragment>
            ); })}
            <tr className="border-t-2 border-neutral-300 font-bold">
              <td className="sticky left-0 z-10 bg-white px-2 py-2">全店合計</td>
              <td className="px-2 py-2 text-right tabular-nums"><Amt n={total.sales} /></td><td />
              <td className="px-2 py-2 text-right tabular-nums"><Rate r={total.costRate} /></td>
              <td className="px-2 py-2 text-right tabular-nums"><Rate r={total.laborRate} /></td>
              <td className="px-2 py-2 text-right tabular-nums"><Rate r={total.flRate} /></td>
              <td className="px-2 py-2 text-right tabular-nums"><Amt n={total.op} /></td>
              <td className="px-2 py-2 text-right tabular-nums"><Rate r={total.opRate} /></td><td />
            </tr>
          </tbody>
        </table>
        {rows.length === 0 && <p className="py-4 text-center text-ink-sub">この月に見られる店のPLはありません。</p>}
      </div>
    </div>
  );
}
