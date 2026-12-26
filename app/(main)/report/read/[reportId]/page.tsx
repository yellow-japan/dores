import Link from "next/link";
import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getMe } from "@/lib/data";
import { getDailyReportDetail, QUALITY_GUIDE } from "@/lib/daily-report";
import ReportComments from "@/components/daily/ReportComments";

function fmt(date: string): string {
  return new Intl.DateTimeFormat("ja-JP", { year: "numeric", month: "long", day: "numeric", weekday: "short", timeZone: "Asia/Tokyo" }).format(new Date(date + "T00:00:00+09:00"));
}
const qCls: Record<number, string> = { 1: "bg-rose-500/80 text-white", 2: "bg-rose-500/70 text-white", 3: "bg-white/15 text-white", 4: "bg-emerald-400/70 text-black", 5: "bg-amber-400 text-black" };

export default async function ReportDetailPage({ params }: { params: Promise<{ reportId: string }> }) {
  const { reportId } = await params;
  const supabase = await createClient();
  const me = await getMe(supabase);

  const detail = await getDailyReportDetail(supabase, reportId);
  if (!detail) notFound();

  const { data: tid } = await supabase.rpc("current_tenant_id");
  const isAuthor = !!me && me.id === detail.person_id;

  return (
    <div className="space-y-5">
      <nav className="text-xs text-white/55">
        <Link href="/report/read" className="hover:underline">Other Member</Link>
        <span className="mx-1">›</span>
        <span className="text-white/80">{detail.person_name}</span>
      </nav>

      {/* プロフィール＋クオリティ */}
      <section className="rounded-2xl border border-white/15 bg-black/85 p-4 backdrop-blur-md">
        <div className="flex items-center gap-3">
          <span className={`grid h-12 w-12 shrink-0 place-items-center rounded-xl text-xl font-black ${detail.quality ? qCls[detail.quality] : "bg-white/10 text-white"}`}>{detail.quality ?? "—"}</span>
          <div className="min-w-0">
            <p className="truncate text-lg font-black text-white">{detail.person_name}</p>
            <p className="mt-0.5 text-xs text-white/60">
              {[detail.store_name, fmt(detail.report_date)].filter(Boolean).join(" ・ ")}
              {detail.on_time === false && <span className="ml-1 rounded-full bg-amber-400/20 px-2 py-0.5 text-[10px] text-amber-200">後から提出</span>}
            </p>
          </div>
        </div>
        {detail.quality != null && <p className="mt-2 text-xs text-white/55">営業クオリティ {detail.quality}：{QUALITY_GUIDE[detail.quality]}</p>}
      </section>

      {/* 本文 */}
      <section className="space-y-3 rounded-2xl border border-white/12 bg-black/85 p-4 backdrop-blur-md">
        {detail.answers.length === 0 ? (
          <p className="text-sm text-white/55">本文はありません（営業クオリティのみ）。</p>
        ) : detail.answers.map((a, i) => (
          <div key={i}>
            <p className="text-xs text-white/50">{a.label}</p>
            <p className="mt-0.5 whitespace-pre-wrap text-sm text-white/90">{a.value}</p>
          </div>
        ))}
      </section>

      {/* コメント・既読 */}
      <section className="rounded-2xl border border-white/12 bg-black/85 p-4 backdrop-blur-md">
        <h2 className="dores-label mb-2 text-sm font-bold text-white/90">コメント</h2>
        {me && tid && (
          <ReportComments reportId={detail.id} currentPersonId={me.id} currentTenantId={tid as string} isAuthor={isAuthor} />
        )}
      </section>
    </div>
  );
}
