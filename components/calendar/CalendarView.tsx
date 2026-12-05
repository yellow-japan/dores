"use client";

import { useState } from "react";
import Link from "next/link";
import type { Occurrence } from "@/lib/calendar";
import { jstTimeOf, WEEKDAYS } from "@/lib/calendar";

// 月・週・リストで見る。種類でしぼる。本部は全部・ほかは自分が対象の予定だけ（RLSで絞り済み）。
export default function CalendarView({
  occurrences, monthStr, prevMonth, nextMonth, types, today,
}: {
  occurrences: Occurrence[]; monthStr: string; prevMonth: string; nextMonth: string;
  types: string[]; today: string;
}) {
  const [view, setView] = useState<"list" | "month" | "week">("list");
  const [typeFilter, setTypeFilter] = useState<string>("all");

  const shown = occurrences.filter((o) => typeFilter === "all" || o.type_name === typeFilter);
  const [y, m] = monthStr.split("-").map(Number);

  const badge = (o: Occurrence) =>
    o.status === "cancelled" ? <span className="rounded bg-rose-500/80 px-1.5 py-0.5 text-[10px] font-bold text-white">中止</span>
    : o.status === "changed" ? <span className="rounded bg-amber-400/80 px-1.5 py-0.5 text-[10px] font-bold text-black">変更あり</span>
    : null;

  const Row = (o: Occurrence) => (
    <Link href={`/calendar/${o.event_id}?d=${o.occurrence_date}`} key={`${o.event_id}-${o.occurrence_date}`}
      className="flex items-center gap-2.5 rounded-lg border border-white/10 bg-black/25 px-3 py-2 hover:bg-black/40">
      <span className="h-8 w-1 shrink-0 rounded-full" style={{ background: o.type_color }} />
      <div className="min-w-0 flex-1">
        <p className={`truncate text-sm font-bold ${o.status === "cancelled" ? "text-white/50 line-through" : "text-white"}`}>{o.title}</p>
        <p className="truncate text-xs text-white/55">
          {o.all_day ? "終日" : jstTimeOf(new Date(o.start))}{o.type_name ? ` ・ ${o.type_name}` : ""}{o.location_text ? ` ・ ${o.location_text}` : ""}
        </p>
      </div>
      {badge(o)}
    </Link>
  );

  // 日付ごとにまとめる
  const byDate = new Map<string, Occurrence[]>();
  for (const o of shown) { const a = byDate.get(o.occurrence_date) ?? []; a.push(o); byDate.set(o.occurrence_date, a); }

  // 月グリッド
  const first = new Date(`${monthStr}-01T00:00:00+09:00`);
  const firstDow = first.getUTCDay();
  const daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const cells: (string | null)[] = [];
  for (let i = 0; i < firstDow; i++) cells.push(null);
  for (let d = 1; d <= daysInMonth; d++) cells.push(`${monthStr}-${String(d).padStart(2, "0")}`);
  while (cells.length % 7 !== 0) cells.push(null);

  const weekDates = (() => {
    const base = new Date(`${today}T00:00:00+09:00`);
    base.setUTCDate(base.getUTCDate() - base.getUTCDay());
    return Array.from({ length: 7 }, (_, i) => { const d = new Date(base); d.setUTCDate(d.getUTCDate() + i); return d.toISOString().slice(0, 10); });
  })();

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex gap-1">
          {(["list", "month", "week"] as const).map((v) => (
            <button key={v} onClick={() => setView(v)}
              className={`rounded-lg px-3 py-1.5 text-xs font-bold ${view === v ? "bg-white text-black" : "bg-white/10 text-white/70 hover:bg-white/20"}`}>
              {v === "list" ? "リスト" : v === "month" ? "月" : "週"}
            </button>
          ))}
        </div>
        <select value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)}
          className="rounded-lg border border-white/15 bg-black/30 px-2.5 py-1.5 text-xs text-white outline-none">
          <option value="all">すべての種類</option>
          {types.map((t) => <option key={t} value={t}>{t}</option>)}
        </select>
      </div>

      {view !== "week" && (
        <div className="flex items-center justify-between">
          <Link href={`/calendar?month=${prevMonth}`} className="rounded-lg bg-white/10 px-3 py-1 text-sm text-white hover:bg-white/20">←</Link>
          <span className="text-sm font-bold text-white">{y}年{m}月</span>
          <Link href={`/calendar?month=${nextMonth}`} className="rounded-lg bg-white/10 px-3 py-1 text-sm text-white hover:bg-white/20">→</Link>
        </div>
      )}

      {view === "list" && (
        [...byDate.keys()].sort().length === 0
          ? <p className="rounded-xl bg-white/10 px-3 py-3 text-sm text-white/80">この月に予定はありません。</p>
          : <div className="space-y-3">
              {[...byDate.keys()].sort().map((d) => (
                <div key={d}>
                  <p className="mb-1 text-xs font-bold text-white/70">{Number(d.slice(5, 7))}/{Number(d.slice(8, 10))}（{WEEKDAYS[new Date(`${d}T00:00:00+09:00`).getUTCDay()]}）{d === today && <span className="ml-1 rounded bg-white/20 px-1 text-[10px]">今日</span>}</p>
                  <div className="space-y-1.5">{byDate.get(d)!.map(Row)}</div>
                </div>
              ))}
            </div>
      )}

      {view === "month" && (
        <div>
          <div className="grid grid-cols-7 text-center text-[10px] text-white/45">{WEEKDAYS.map((w) => <div key={w} className="py-1">{w}</div>)}</div>
          <div className="grid grid-cols-7 gap-1">
            {cells.map((d, i) => (
              <div key={i} className={`min-h-[64px] rounded-lg border p-1 ${d === today ? "border-white/40 bg-white/10" : "border-white/8 bg-black/20"} ${d ? "" : "opacity-30"}`}>
                {d && <p className="text-[10px] text-white/55">{Number(d.slice(8, 10))}</p>}
                <div className="space-y-0.5">
                  {d && (byDate.get(d) ?? []).slice(0, 3).map((o) => (
                    <Link key={`${o.event_id}-${o.occurrence_date}`} href={`/calendar/${o.event_id}?d=${o.occurrence_date}`}
                      className="block truncate rounded px-1 text-[10px] text-white" style={{ background: `${o.type_color}cc` }}
                      title={o.title}>{o.status === "cancelled" ? "（中止）" : ""}{o.title}</Link>
                  ))}
                  {d && (byDate.get(d) ?? []).length > 3 && <p className="px-1 text-[9px] text-white/50">＋{(byDate.get(d) ?? []).length - 3}</p>}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {view === "week" && (
        <div className="space-y-3">
          {weekDates.map((d) => (
            <div key={d}>
              <p className="mb-1 text-xs font-bold text-white/70">{Number(d.slice(5, 7))}/{Number(d.slice(8, 10))}（{WEEKDAYS[new Date(`${d}T00:00:00+09:00`).getUTCDay()]}）{d === today && <span className="ml-1 rounded bg-white/20 px-1 text-[10px]">今日</span>}</p>
              <div className="space-y-1.5">
                {(byDate.get(d) ?? []).length === 0 ? <p className="px-1 text-xs text-white/35">—</p> : byDate.get(d)!.map(Row)}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
