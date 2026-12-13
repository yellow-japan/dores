import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { featureStates, stateOf } from "@/lib/widgets";
import { isRecruiter } from "@/lib/recruiting";
import RecruitStats from "@/components/recruiting/RecruitStats";
import { rc } from "@/components/recruiting/ui";

export const dynamic = "force-dynamic";

type Opt = { id: string; name: string; area_id?: string | null };

export default async function RecruitStatsPage() {
  const supabase = await createClient();
  const states = await featureStates(supabase);
  if (stateOf(states, "recruiting") !== "available") {
    return <div className="space-y-4"><h1 className={rc.h1}>採用の分析</h1><p className={rc.item + " text-sm text-black/80"}>この会社では採用はまだ使えません。</p></div>;
  }
  if (!(await isRecruiter(supabase))) {
    return <div className="space-y-4"><Link href="/recruiting" className={rc.link}>← 採用</Link><p className={rc.item + " text-sm text-black/80"}>分析を見られるのは採用部と本部だけです。</p></div>;
  }

  const { data } = await supabase.rpc("recruit_filter_options");
  const opt = (data ?? {}) as { areas?: Opt[]; stores?: Opt[]; interviewers?: Opt[] };
  const options = { areas: opt.areas ?? [], stores: opt.stores ?? [], interviewers: opt.interviewers ?? [] };

  return (
    <div className={rc.screen + " space-y-4"}>
      <div className="flex items-center gap-2">
        <Link href="/recruiting" className={rc.link}>← 採用</Link>
        <h1 className={rc.h1}>採用の分析</h1>
      </div>
      <p className="text-xs text-black/50">応募者の名前は分析には出しません。見られるのは採用部と本部だけです。</p>
      <RecruitStats options={options} />
    </div>
  );
}
