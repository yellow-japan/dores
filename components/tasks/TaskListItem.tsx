import Link from "next/link";
import { KIND_LABEL, STATUS_LABEL, type TaskRow } from "@/lib/tasks";

function fmtDue(date: string | null): string {
  if (!date) return "期限なし";
  return new Intl.DateTimeFormat("ja-JP", { month: "numeric", day: "numeric", weekday: "short", timeZone: "Asia/Tokyo" }).format(new Date(date + "T00:00:00+09:00"));
}

// 一覧の1行（サーバーで描画可）。期限切れは赤・3日超はさらに強調。
export default function TaskListItem({ t, showPlace = true }: { t: TaskRow; showPlace?: boolean }) {
  const border = t.over3 ? "border-rose-400/60 bg-rose-500/15" : t.overdue ? "border-rose-400/35 bg-rose-500/10" : "border-white/10 bg-white/5";
  return (
    <Link href={`/tasks/${t.id}`} className={`block rounded-xl border px-3 py-2.5 hover:bg-white/10 ${t.status === "done" ? "opacity-60" : ""} ${border}`}>
      <div className="flex items-center gap-2">
        <span className="shrink-0 rounded-md border border-white/15 bg-white/10 px-1.5 py-0.5 text-[10px] font-bold text-white/70">{KIND_LABEL[t.kind]}</span>
        <span className={`truncate font-bold ${t.status === "done" ? "text-white/60 line-through" : "text-white"}`}>{t.title}</span>
        <span className="ml-auto shrink-0 text-[11px] text-white/50">{STATUS_LABEL[t.status]}</span>
      </div>
      <div className="mt-1 flex items-center gap-2 pl-0.5 text-[11px]">
        <span className={t.overdue ? "font-bold text-rose-300" : "text-white/55"}>
          {t.overdue ? "期限切れ " : ""}{fmtDue(t.due_on)}
        </span>
        {showPlace && t.place && <span className="text-white/40">・{t.place}</span>}
        {t.assignee_name && <span className="text-white/40">・{t.assignee_name}</span>}
        {t.over3 && <span className="rounded bg-rose-500/80 px-1.5 py-0.5 text-[10px] font-bold text-white">3日超</span>}
      </div>
    </Link>
  );
}
