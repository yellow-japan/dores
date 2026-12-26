import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { featureStates, stateOf } from "@/lib/widgets";
import { isRecruiter, getApplications, getRecruitOptions, getSessions } from "@/lib/recruiting";
import InterviewSessionPanel from "@/components/recruiting/InterviewSessionPanel";
import RecruitAdmin from "@/components/recruiting/RecruitAdmin";
import ApplicationList from "@/components/recruiting/ApplicationList";
import { rc } from "@/components/recruiting/ui";

export default async function RecruitingPage() {
  const supabase = await createClient();
  const states = await featureStates(supabase);
  if (stateOf(states, "recruiting") !== "available") {
    return <div className="space-y-4"><h1 className={rc.h1}>採用</h1><p className={rc.item + " text-sm text-black/80"}>この会社では採用はまだ使えません。</p></div>;
  }
  if (!(await isRecruiter(supabase))) {
    return <div className="space-y-4"><h1 className={rc.h1}>採用</h1><p className={rc.item + " text-sm text-black/80"}>応募者を見られるのは採用部と本部だけです。</p></div>;
  }

  const [apps, options, sessions] = await Promise.all([getApplications(supabase), getRecruitOptions(supabase), getSessions(supabase)]);

  return (
    <div className={rc.screen + " space-y-4"}>
      <div className="flex items-center justify-between">
        <h1 className={rc.h1}>採用</h1>
        <div className="flex gap-2">
          <Link href="/recruiting/interviewers" className={rc.btnSub}>面接官</Link>
          <Link href="/recruiting/stats" className={rc.btnSub}>分析</Link>
          {options.isMas && <Link href="/recruiting/nicknames" className={rc.btnSub}>本名のままの人</Link>}
        </div>
      </div>

      {options.isMas && <RecruitAdmin departments={options.departments} sources={options.sources} />}
      <InterviewSessionPanel sessions={sessions} interviewers={options.interviewers} />
      <ApplicationList apps={apps} />
    </div>
  );
}
