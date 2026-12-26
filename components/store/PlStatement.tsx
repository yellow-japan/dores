"use client";
import { Fragment, useRef, useState } from "react";
import Link from "next/link";
import * as htmlToImage from "html-to-image";
import { rateOfSales } from "@/lib/pl";
import { PL_MAIN_ORDER, PL_BOTTOM_ORDER, type PlStatementData, type PlColumn } from "@/lib/pl-statement";

type AccMeta = { name: string; is_rate: boolean; in_pl: boolean };
const nf = (n: number) => Math.round(n).toLocaleString();
const ymLabel = (m: string) => `${Number(m.slice(0, 4))}/${Number(m.slice(5, 7))}`;

// 金額（マイナスは ▲ 赤）
function Amt({ n, unit = "" }: { n: number | null; unit?: string }) {
  if (n == null) return <span className="text-ink-sub">—</span>;
  if (n < 0) return <span className="text-red-600">▲{nf(-n)}{unit}</span>;
  return <span>{nf(n)}{unit}</span>;
}
// 率（売上比など）。カッコ書き可。マイナスは ▲ 赤。
function pctText(r: number | null) {
  if (r == null) return null;
  const p = Math.round(r * 1000) / 10;
  return { s: (p < 0 ? `▲${Math.abs(p)}` : `${p}`) + "%", neg: p < 0 };
}
function Pct({ r, paren }: { r: number | null; paren?: boolean }) {
  const t = pctText(r);
  if (!t) return <span className="text-ink-sub">—</span>;
  return <span className={t.neg ? "text-red-600" : "text-ink-sub"}>{paren ? `(${t.s})` : t.s}</span>;
}
// 差（＋は黒／−は ▲ 赤）。単位つき。
function Diff({ n, unit }: { n: number | null; unit: string }) {
  if (n == null) return <span className="text-ink-sub">—</span>;
  if (n < 0) return <span className="text-red-600">▲{nf(-n)}{unit}</span>;
  return <span className="text-ink-sub">+{nf(n)}{unit}</span>;
}

export default function PlStatement({ data, accounts, storeName, month, navPath = "/store/pl/view", navQuery = "", canExport, backHref }: {
  data: PlStatementData; accounts: Record<string, AccMeta>; storeName: string; month: string; navPath?: string; navQuery?: string; canExport: boolean; backHref?: string;
}) {
  const navHref = (ym: string) => `${navPath}?${navQuery ? navQuery + "&" : ""}m=${ym}`;
  const ref = useRef<HTMLDivElement>(null);
  const [busy, setBusy] = useState("");
  const cols: { label: string; col: PlColumn; cur?: boolean }[] = [
    { label: "前年実績", col: data.prevYear }, { label: "前月実績", col: data.prev }, { label: "当月実績", col: data.cur, cur: true },
  ];
  const prevM = `${month.slice(0, 4)}-${month.slice(5, 7)}`;
  const fname = `PL_${storeName}_${prevM}`;

  async function makePng(): Promise<string | null> {
    const node = ref.current; if (!node) return null;
    const ratio = Math.max(2, Math.ceil(1200 / (node.offsetWidth || 720)));
    return htmlToImage.toPng(node, { backgroundColor: "#ffffff", pixelRatio: ratio, width: node.offsetWidth, cacheBust: true });
  }
  async function onImage() {
    setBusy("image");
    try {
      const url = await makePng(); if (!url) return;
      const blob = await (await fetch(url)).blob();
      const file = new File([blob], `${fname}.png`, { type: "image/png" });
      const nav = navigator as Navigator & { canShare?: (d: { files: File[] }) => boolean };
      if (nav.share && nav.canShare && nav.canShare({ files: [file] })) { await nav.share({ files: [file], title: fname }); }
      else { const a = document.createElement("a"); a.href = url; a.download = `${fname}.png`; a.click(); }
    } catch { /* ユーザーが共有をやめた等は無視 */ } finally { setBusy(""); }
  }
  async function onPrint() {
    setBusy("print");
    try {
      const url = await makePng(); if (!url) return;
      const w = window.open("", "_blank"); if (!w) return;
      w.document.write(`<!doctype html><html><head><title>${fname}</title><style>@page{size:A4 portrait;margin:8mm}html,body{margin:0}img{width:100%;height:auto;display:block}</style></head><body><img src="${url}" onload="setTimeout(function(){window.print()},200)"></body></html>`);
      w.document.close();
    } finally { setBusy(""); }
  }

  const row = (key: string, band?: boolean, indent?: boolean) => {
    const a = accounts[key]; if (!a) return null;
    // 電気・ガス・水道（まとめ）は、入れた月があるときだけ1行で出す
    if (key === "utilities") { if (!cols.some(({ col }) => col.computed.utilities != null)) return null; }
    else if (!a.in_pl) return null;
    return (
      <tr key={key} className={band ? "bg-neutral-100 font-bold" : ""}>
        <td className={`sticky left-0 z-10 whitespace-nowrap px-3 py-1.5 text-left ${band ? "bg-neutral-100" : "bg-white"} ${indent ? "pl-6 text-ink-sub" : ""}`}>{a.name}</td>
        {cols.map(({ col }, i) => {
          const amt = col.computed[key] ?? null;
          const isSales = key === "sales";
          const rate = isSales ? col.salesYoY : a.is_rate ? rateOfSales(amt, col.sales) : null;
          const showPct = isSales || a.is_rate;
          return (
            <Fragment key={i}>
              <td className="whitespace-nowrap px-3 py-1.5 text-right tabular-nums">{key === "food_cost_rate" || key === "drink_cost_rate" || key === "fl_rate" ? <Pct r={amt} /> : <Amt n={amt} />}</td>
              <td className="whitespace-nowrap px-2 py-1.5 text-right text-xs tabular-nums">{showPct ? <Pct r={rate} paren={isSales} /> : ""}</td>
            </Fragment>
          );
        })}
      </tr>
    );
  };

  return (
    <div className="mx-auto w-full max-w-4xl px-4 pb-28 pt-4">
      {/* ツールバー（画像には入らない） */}
      <div className="mb-3 flex flex-wrap items-center gap-2">
        {backHref && <Link href={backHref} className="text-sm text-ink">‹ もどる</Link>}
        <h1 className="dores-title-cream text-xl font-bold text-ink">損益計算書</h1>
        <Link href={navHref(monthShiftLabel(month, -1))} className="rounded-lg border border-line bg-surface px-3 py-1 text-ink">◀</Link>
        <span className="font-bold text-ink">{ymLabel(month)}</span>
        <Link href={navHref(monthShiftLabel(month, 1))} className="rounded-lg border border-line bg-surface px-3 py-1 text-ink">▶</Link>
        <span className="text-sm text-ink">{storeName}</span>
        {canExport && (
          <span className="ml-auto flex gap-2">
            <button onClick={onImage} disabled={!!busy} className="rounded-lg bg-[#F7E3CC] px-3 py-1.5 text-sm font-bold text-ink hover:bg-[#F7E3CC] disabled:opacity-50">{busy === "image" ? "作成中…" : "画像にする"}</button>
            <button onClick={onPrint} disabled={!!busy} className="rounded-lg bg-[#F7E3CC] px-3 py-1.5 text-sm font-bold text-ink hover:bg-[#F7E3CC] disabled:opacity-50">{busy === "print" ? "作成中…" : "印刷／PDF"}</button>
          </span>
        )}
      </div>

      {/* 白地の帳票（この中だけ画像・印刷になる） */}
      <div ref={ref} className="overflow-x-auto rounded-lg bg-white p-4 text-ink shadow-lg">
        <div className="mb-2 flex items-baseline justify-between">
          <div><div className="text-lg font-bold">損益計算書</div><div className="text-sm text-ink-sub">{storeName}</div></div>
          <div className="text-right text-sm text-ink-sub">{Number(month.slice(0, 4))}年{Number(month.slice(5, 7))}月</div>
        </div>
        <table className="w-full min-w-[640px] border-collapse text-sm">
          <thead>
            <tr className="border-b-2 border-neutral-300 text-xs text-ink-sub">
              <th className="sticky left-0 z-10 bg-white px-3 py-1.5 text-left">科目</th>
              {cols.map(({ label, col, cur }, i) => (
                <th key={i} colSpan={2} className={`px-3 py-1.5 text-right ${cur ? "font-bold text-ink" : ""}`}>{label}<div className="font-normal text-ink-sub">{ymLabel(col.month)}</div></th>
              ))}
            </tr>
          </thead>
          <tbody>
            {PL_MAIN_ORDER.map((r) => row(r.key, r.band, r.indent))}
          </tbody>
        </table>

        {/* 下の表：指標＋乖離 */}
        <div className="mt-4 text-xs font-bold text-ink-sub">指標</div>
        <table className="mt-1 w-full min-w-[640px] border-collapse text-sm">
          <tbody>
            {PL_BOTTOM_ORDER.map((key) => {
              const a = accounts[key]; if (!a) return null;
              return (
                <tr key={key} className="border-t border-neutral-200">
                  <td className="sticky left-0 z-10 whitespace-nowrap bg-white px-3 py-1.5 text-left">{a.name}</td>
                  {cols.map(({ col }, i) => {
                    const amt = col.computed[key] ?? null;
                    const unit = key === "guests" ? "名" : key === "labor_hours" ? "h" : key === "avg_spend" || key === "sales_per_hour" || key === "fl_cost" || key === "food_inventory" || key === "drink_inventory" ? "円" : "";
                    // 右セル：客数/客単価=前年同月差（前年列は—）、在庫=独自%、FLコスト=売上比、その他は空
                    let right: React.ReactNode = "";
                    if (key === "guests") right = col === data.prevYear ? <span className="text-ink-sub">—</span> : <Diff n={col.guestsDiff} unit="名" />;
                    else if (key === "avg_spend") right = col === data.prevYear ? <span className="text-ink-sub">—</span> : <Diff n={col.avgSpendDiff} unit="円" />;
                    else if (key === "food_inventory") right = <Pct r={col.computed.food_cost_rate ?? null} />;
                    else if (key === "drink_inventory") right = <Pct r={col.computed.drink_cost_rate ?? null} />;
                    else if (key === "fl_cost") right = <Pct r={rateOfSales(amt, col.sales)} />;
                    else if (key === "labor_hours") right = <span className="text-ink-sub">{col === data.cur ? laborSrcLabel(col.laborSource) : ""}</span>;
                    return (
                      <Fragment key={i}>
                        <td className="whitespace-nowrap px-3 py-1.5 text-right tabular-nums"><Amt n={amt} unit={unit} /></td>
                        <td className="whitespace-nowrap px-2 py-1.5 text-right text-xs tabular-nums">{right}</td>
                      </Fragment>
                    );
                  })}
                </tr>
              );
            })}
            {/* 乖離（シフト予定 vs 打刻実績） */}
            <tr className="border-t border-neutral-200"><td className="sticky left-0 z-10 bg-white px-3 py-1.5 text-left text-ink-sub">シフト時間（予定）</td>
              {cols.map(({ col }, i) => <Fragment key={i}><td className="px-3 py-1.5 text-right tabular-nums"><Amt n={col.planHours} unit="h" /></td><td /></Fragment>)}
            </tr>
            <tr><td className="sticky left-0 z-10 bg-white px-3 py-1.5 text-left text-ink-sub">実労働時間（打刻）</td>
              {cols.map(({ col }, i) => <Fragment key={i}><td className="px-3 py-1.5 text-right tabular-nums"><Amt n={col.actualHours} unit="h" /></td><td /></Fragment>)}
            </tr>
            <tr><td className="sticky left-0 z-10 bg-white px-3 py-1.5 text-left text-ink-sub">差（実績−予定）</td>
              {cols.map(({ col }, i) => {
                const d = col.actualHours != null && col.planHours != null ? Math.round((col.actualHours - col.planHours) * 10) / 10 : null;
                const r = d != null && col.planHours ? d / col.planHours : null;
                return <Fragment key={i}><td className="px-3 py-1.5 text-right tabular-nums">{col.actualHours == null ? <span className="text-ink-sub">—</span> : <span className={d != null && d > 0 ? "text-red-600" : ""}>{d != null && d > 0 ? "+" : ""}{d}h</span>}</td>
                  <td className="px-2 py-1.5 text-right text-xs tabular-nums">{r == null ? "" : <span className={r > 0 ? "text-red-600" : "text-ink-sub"}>{r > 0 ? "+" : ""}{Math.round(r * 1000) / 10}%</span>}</td></Fragment>;
              })}
            </tr>
          </tbody>
        </table>
        {data.cur.status === "draft" && <p className="mt-2 text-xs font-bold text-accent-strong">速報（下書き）</p>}
      </div>
    </div>
  );
}

function laborSrcLabel(s: string) { return s === "excel" ? "手入力から" : s === "actual" ? "打刻から" : s === "plan" ? "シフトから" : ""; }
function monthShiftLabel(ms: string, n: number): string { const d = new Date(ms + "T00:00:00Z"); d.setUTCMonth(d.getUTCMonth() + n); return d.toISOString().slice(0, 7); }
