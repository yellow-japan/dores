"use client";

import { useState } from "react";
import Link from "next/link";
import type { Occurrence } from "@/lib/calendar";
import { jstTimeOf, WEEKDAYS } from "@/lib/calendar";
import { EmptyState, cardCls, tabCls, fieldCls, btnCls } from "@/components/ui/cream";

// 月・週・リストで見る。種類でしぼる。本部は全部・ほかは自分が対象の予定だけ（RLSで絞り済み）。
export default function CalendarView({
  occurrences, monthStr, prevMonth, nextMonth, types, today, canCreate = false,
}: {
  occurrences: Occurrence[]; monthStr: string; prevMonth: string; nextMonth: string;
  types: string[]; today: string; canCreate?: boolean;
}) {
  const [view, setView] = useState<"list" | "month" | "week">("list");
  const [typeFilter, setTypeFilter] = useState<string>("all");

  const shown = occurrences.filter((o) => typeFilter === "all" || o.type_name === typeFilter);
  const [y, m] = monthStr.split("-").map(Number);

  const badge = (o: Occurrence) =>
    o.status === "cancelled" ? <span className="rounded bg-[#FBE9E4] px-1.5 py-0.5 text-xs font-bold text-ink">中止</span>
    : o.status === "changed" ? <span className="rounded bg-surface-soft px-1.5 py-0.5 text-xs font-bold text-ink">変更あり</span>
    : null;

  const Row = (o: Occurrence) => (
    <Link href={`/calendar/${o.event_id}?d=${o.occurrence_date}`} key={`${o.event_id}-${o.occurrence_date}`}
      className="flex items-center gap-2.5 rounded-lg border border-line bg-surface px-3 py-2 hover:bg-surface-soft">
      <span className="h-8 w-1 shrink-0 rounded-full" style={{ background: o.type_color }} />
      <div className="min-w-0 flex-1">
        <p className={`truncate text-sm font-bold ${o.status === "cancelled" ? "text-ink-sub line-through" : "text-ink"}`}>{o.title}</p>
        <p className="truncate text-xs text-ink-sub">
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
      {/* 見方・種類・月の切りかえ（写真の上にじかに置かず、カードの上に） */}
      <div className={`${cardCls} flex flex-col gap-2 p-2`}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-1 gap-1 rounded-xl bg-surface-soft p-1">
            {(["list", "month", "week"] as const).map((v) => (
              <button key={v} onClick={() => setView(v)} className={tabCls(view === v)}>
                {v === "list" ? "リスト" : v === "month" ? "月" : "週"}
              </button>
            ))}
          </div>
          <select value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)} className={`${fieldCls} w-auto text-sm`}>
            <option value="all">すべての種類</option>
            {types.map((t) => <option key={t} value={t}>{t}</option>)}
          </select>
        </div>
        {view !== "week" && (
          <div className="flex items-center justify-between">
            <Link href={`/calendar?month=${prevMonth}`} aria-label="前の月" className={btnCls("small")}>←</Link>
            <span className="font-serif text-lg font-semibold text-ink">{y}年{m}月</span>
            <Link href={`/calendar?month=${nextMonth}`} aria-label="次の月" className={btnCls("small")}>→</Link>
          </div>
        )}
      </div>

      {view === "list" && (
        [...byDate.keys()].sort().length === 0
          ? <EmptyState text="この月の予定はまだありません。" action={canCreate ? { href: "/calendar/new", label: "＋ 予定を作る" } : undefined} />
          : <div className="space-y-3">
              {[...byDate.keys()].sort().map((d) => (
                <div key={d}>
                  <p className="dores-label-cream-cream mb-1 text-xs font-bold">{Number(d.slice(5, 7))}/{Number(d.slice(8, 10))}（{WEEKDAYS[new Date(`${d}T00:00:00+09:00`).getUTCDay()]}）{d === today && <span className="ml-1 rounded bg-[#F7E3CC] px-1 text-xs">今日</span>}</p>
                  <div className="space-y-1.5">{byDate.get(d)!.map(Row)}</div>
                </div>
              ))}
            </div>
      )}

      {view === "month" && (
        <div className={`${cardCls} p-2`}>
          <div className="grid grid-cols-7 text-center text-xs text-ink-sub">{WEEKDAYS.map((w) => <div key={w} className="py-1">{w}</div>)}</div>
          <div className="grid grid-cols-7 gap-1">
            {cells.map((d, i) => (
              <div key={i} className={`min-h-[64px] rounded-lg border p-1 ${d === today ? "border-line bg-surface-soft" : "border-line bg-surface"} ${d ? "" : "opacity-30"}`}>
                {d && <p className="text-xs text-ink-sub">{Number(d.slice(8, 10))}</p>}
                <div className="space-y-0.5">
                  {d && (byDate.get(d) ?? []).slice(0, 3).map((o) => (
                    <Link key={`${o.event_id}-${o.occurrence_date}`} href={`/calendar/${o.event_id}?d=${o.occurrence_date}`}
                      className="block truncate rounded px-1 text-xs font-bold text-white" style={{ background: o.type_color }}
                      title={o.title}>{o.status === "cancelled" ? "（中止）" : ""}{o.title}</Link>
                  ))}
                  {d && (byDate.get(d) ?? []).length > 3 && <p className="px-1 text-xs text-ink-sub">＋{(byDate.get(d) ?? []).length - 3}</p>}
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
              <p className="dores-label-cream-cream mb-1 text-xs font-bold">{Number(d.slice(5, 7))}/{Number(d.slice(8, 10))}（{WEEKDAYS[new Date(`${d}T00:00:00+09:00`).getUTCDay()]}）{d === today && <span className="ml-1 rounded bg-[#F7E3CC] px-1 text-xs">今日</span>}</p>
              <div className="space-y-1.5">
                {(byDate.get(d) ?? []).length === 0 ? <p className="m-0 rounded-xl bg-surface px-3 py-2 text-xs text-ink-sub">予定なし</p> : byDate.get(d)!.map(Row)}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
