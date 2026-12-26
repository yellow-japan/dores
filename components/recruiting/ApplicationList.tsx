"use client";

import { useState } from "react";
import Link from "next/link";
import type { ApplicationRow, AppStatus } from "@/lib/recruiting";
import { APP_STATUS_LABEL } from "@/lib/recruiting";
import { rc } from "./ui";

// 応募者の一覧。月で切り替え＋状態（応募中/採用/不採用）で仕分け。応募中を上に。
const STATUS_ORDER: Record<AppStatus, number> = { applied: 0, hired: 1, rejected: 2 };

export default function ApplicationList({ apps }: { apps: ApplicationRow[] }) {
  const months = [...new Set(apps.map((a) => a.interview_on.slice(0, 7)))].sort().reverse();
  const [month, setMonth] = useState<string>("all");
  const [status, setStatus] = useState<string>("applied"); // 既定＝応募中

  const shown = apps
    .filter((a) => month === "all" || a.interview_on.slice(0, 7) === month)
    .filter((a) => status === "all" || a.status === status)
    .sort((a, b) => STATUS_ORDER[a.status] - STATUS_ORDER[b.status] || b.interview_on.localeCompare(a.interview_on));

  const counts = {
    applied: apps.filter((a) => a.status === "applied").length,
    hired: apps.filter((a) => a.status === "hired").length,
    rejected: apps.filter((a) => a.status === "rejected").length,
  };

  return (
    <section className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className={rc.h2}>応募者（{shown.length}）</h2>
        <div className="flex gap-2">
          <select value={status} onChange={(e) => setStatus(e.target.value)} className={rc.field + " w-auto"}>
            <option value="all">すべての状態</option>
            <option value="applied">応募中（{counts.applied}）</option>
            <option value="hired">採用（{counts.hired}）</option>
            <option value="rejected">不採用（{counts.rejected}）</option>
          </select>
          <select value={month} onChange={(e) => setMonth(e.target.value)} className={rc.field + " w-auto"}>
            <option value="all">すべての月</option>
            {months.map((m) => <option key={m} value={m}>{Number(m.slice(0, 4))}年{Number(m.slice(5, 7))}月</option>)}
          </select>
        </div>
      </div>

      {shown.length === 0 ? (
        <div className={rc.item + " space-y-2 text-sm text-black/70"}>
          <p>{status === "applied" && month === "all" ? "応募中の人はいません。" : "この条件の応募はありません。"}</p>
          {status !== "all" && (
            <button onClick={() => { setStatus("all"); setMonth("all"); }} className={rc.btnSub}>すべてを見る</button>
          )}
        </div>
      ) : (
        <ul className="space-y-2">
          {shown.map((a) => (
            <li key={a.id}>
              <Link href={`/recruiting/${a.id}`} className={`flex items-center justify-between ${rc.item} transition hover:bg-amber-100/80`}>
                <div className="min-w-0">
                  <p className={`truncate text-[15px] ${rc.title}`}>{a.applicant_name ?? "（氏名なし）"}{a.status === "hired" && a.hired_name && <span className="ml-1 text-xs font-bold text-emerald-800">→ {a.hired_name}{a.hired_code ? `（${a.hired_code}）` : ""}</span>}</p>
                  <p className="truncate text-xs text-black/60">{Number(a.interview_on.slice(5, 7))}/{Number(a.interview_on.slice(8, 10))}{a.store_name ? ` ・ ${a.store_name}` : ""}{a.source_name ? ` ・ ${a.source_name}` : ""}</p>
                </div>
                <span className={`shrink-0 rounded-full px-2.5 py-1 text-xs font-bold ${a.status === "hired" ? "bg-emerald-600 text-white" : a.status === "rejected" ? "bg-black/15 text-black/70" : "bg-black text-white"}`}>
                  {APP_STATUS_LABEL[a.status]}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
