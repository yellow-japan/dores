import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { getMe } from "@/lib/data";
import { featureStates, widgetAvailable } from "@/lib/widgets";
import { canReadReports, reportStoreScope, listDailyReports } from "@/lib/daily-report";
import ReportFilterBar from "@/components/daily/ReportFilterBar";

const PAGE = 30;
function fmt(date: string): string {
  return new Intl.DateTimeFormat("ja-JP", { month: "numeric", day: "numeric", weekday: "short", timeZone: "Asia/Tokyo" }).format(new Date(date + "T00:00:00+09:00"));
}
const qCls: Record<number, string> = { 1: "bg-rose-500/80", 2: "bg-rose-500/70", 3: "bg-white/15", 4: "bg-emerald-400/70", 5: "bg-amber-400" };

export default async function ReportReadPage({ searchParams }: { searchParams: Promise<{ store?: string; date?: string; low?: string; p?: string; person?: string }> }) {
  const sp = await searchParams;
  const supabase = await createClient();
  const me = await getMe(supabase);
  const states = await featureStates(supabase);

  if (!widgetAvailable(states, "dailyReport")) {
    return <div className="space-y-4"><h1 className="dores-title text-xl font-black text-white">日報</h1><p className="rounded-xl bg-black/85 px-3 py-3 text-sm text-white/85">この会社では日報はまだ使えません。</p></div>;
  }
  const canRead = me ? await canReadReports(supabase, me.id) : false;
  if (!canRead) {
    return <div className="space-y-4"><h1 className="dores-title text-xl font-black text-white">Other Member</h1><p className="rounded-xl bg-black/85 px-3 py-3 text-sm text-white/85">日報を読めるのは店長・エリア長・本部です。自分の日報は「日報」から書けます。</p></div>;
  }

  const page = Math.max(0, parseInt(sp.p ?? "0", 10) || 0);
  const [scope, { rows, hasMore }] = await Promise.all([
    reportStoreScope(supabase, me!.id),
    listDailyReports(supabase, { storeId: sp.store, date: sp.date, personId: sp.person, onlyLow: sp.low === "1", limit: PAGE, offset: page * PAGE }),
  ]);
  const qs = (p: number) => {
    const u = new URLSearchParams();
    if (sp.store) u.set("store", sp.store); if (sp.date) u.set("date", sp.date); if (sp.person) u.set("person", sp.person); if (sp.low) u.set("low", sp.low); if (p) u.set("p", String(p));
    return u.toString() ? "?" + u.toString() : "";
  };

  return (
    <div className="space-y-5">
      <div className="flex items-start justify-between gap-2">
        <div>
          <h1 className="dores-title text-xl font-black text-white">Other Member</h1>
        </div>
        <Link href="/report/rates" className="shrink-0 rounded-lg border border-white/15 bg-white/10 px-3 py-1.5 text-xs font-bold text-white hover:bg-white/20">提出率</Link>
      </div>

      <ReportFilterBar stores={scope.stores} storeId={sp.store ?? ""} date={sp.date ?? ""} onlyLow={sp.low === "1"} allLabel={scope.allLabel} single={scope.single} />

      {rows.length === 0 ? (
        <p className="rounded-xl bg-black/85 px-3 py-3 text-sm text-white/85">当てはまる日報がありません。</p>
      ) : (
        <ul className="space-y-2">
          {rows.map((r) => (
            <li key={r.id}>
              <Link href={`/report/read/${r.id}`} className={`block rounded-xl border px-3 py-2.5 hover:bg-white/10 ${r.quality != null && r.quality <= 2 ? "border-rose-400/40 bg-rose-500/10" : "border-white/10 bg-white/5"}`}>
                <div className="flex items-center gap-2">
                  <span className={`grid h-6 w-6 shrink-0 place-items-center rounded-md text-xs font-black ${r.quality ? qCls[r.quality] : "bg-white/10"} ${r.quality && r.quality >= 4 ? "text-black" : "text-white"}`}>{r.quality ?? "—"}</span>
                  <span className="font-bold text-white">{r.person_name}</span>
                  <span className="text-[11px] text-white/60">{r.store_name ?? ""}</span>
                  <span className="ml-auto text-[11px] text-white/50">{fmt(r.report_date)}</span>
                </div>
                {r.snippet && <p className="mt-1 truncate pl-8 text-xs text-white/60">{r.snippet}</p>}
              </Link>
            </li>
          ))}
        </ul>
      )}

      {(page > 0 || hasMore) && (
        <div className="flex items-center justify-center gap-3 text-sm">
          {page > 0 ? <Link href={"/report/read" + qs(page - 1)} className="rounded-lg border border-white/15 px-3 py-1.5 text-white/80">前へ</Link> : <span className="px-3 py-1.5 text-white/30">前へ</span>}
          <span className="text-white/50">{page + 1}</span>
          {hasMore ? <Link href={"/report/read" + qs(page + 1)} className="rounded-lg border border-white/15 px-3 py-1.5 text-white/80">次へ</Link> : <span className="px-3 py-1.5 text-white/30">次へ</span>}
        </div>
      )}
    </div>
  );
}
