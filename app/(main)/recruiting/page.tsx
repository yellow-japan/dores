import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { featureStates, stateOf } from "@/lib/widgets";
import { isRecruiter, getApplications, getRecruitOptions, getSessions, APP_STATUS_LABEL } from "@/lib/recruiting";
import InterviewSessionPanel from "@/components/recruiting/InterviewSessionPanel";
import RecruitAdmin from "@/components/recruiting/RecruitAdmin";

export default async function RecruitingPage() {
  const supabase = await createClient();
  const states = await featureStates(supabase);
  if (stateOf(states, "recruiting") !== "available") {
    return <div className="space-y-4"><h1 className="text-xl font-black text-white">採用</h1><p className="rounded-xl bg-white/10 px-3 py-3 text-sm text-white/80">この会社では採用はまだ使えません。</p></div>;
  }
  if (!(await isRecruiter(supabase))) {
    return <div className="space-y-4"><h1 className="text-xl font-black text-white">採用</h1><p className="rounded-xl bg-white/10 px-3 py-3 text-sm text-white/80">応募者を見られるのは採用部と本部だけです。</p></div>;
  }

  const [apps, options, sessions] = await Promise.all([getApplications(supabase), getRecruitOptions(supabase), getSessions(supabase)]);

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-black text-white">採用</h1>
        <Link href="/recruiting/stats" className="rounded-lg border border-white/15 bg-white/10 px-3 py-1.5 text-xs font-bold text-white hover:bg-white/20">分析</Link>
      </div>

      {options.isMas && <RecruitAdmin departments={options.departments} sources={options.sources} />}
      <InterviewSessionPanel sessions={sessions} interviewers={options.interviewers} />

      <section className="space-y-2">
        <h2 className="text-base font-bold text-white">応募者</h2>
        {apps.length === 0 ? (
          <p className="rounded-xl bg-white/10 px-3 py-3 text-sm text-white/80">まだ応募はありません。</p>
        ) : (
          <ul className="space-y-1.5">
            {apps.map((a) => (
              <li key={a.id}>
                <Link href={`/recruiting/${a.id}`} className="flex items-center justify-between rounded-lg border border-white/10 bg-black/25 px-3 py-2.5 hover:bg-black/40">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-bold text-white">{a.applicant_name ?? "（氏名なし）"}</p>
                    <p className="truncate text-xs text-white/55">{a.interview_on}{a.store_name ? ` ・ ${a.store_name}` : ""}{a.source_name ? ` ・ ${a.source_name}` : ""}</p>
                  </div>
                  <span className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-bold ${a.status === "hired" ? "bg-emerald-500/80 text-white" : a.status === "rejected" ? "bg-white/15 text-white/70" : "bg-amber-400/80 text-black"}`}>
                    {APP_STATUS_LABEL[a.status]}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
