import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { featureStates, stateOf } from "@/lib/widgets";
import { isRecruiter } from "@/lib/recruiting";
import InterviewerManager from "@/components/recruiting/InterviewerManager";
import { rc } from "@/components/recruiting/ui";

export const dynamic = "force-dynamic";

// 面接官の管理（採用部・本部）。
export default async function InterviewersPage() {
  const supabase = await createClient();
  const states = await featureStates(supabase);
  if (stateOf(states, "recruiting") !== "available") {
    return <div className="space-y-4"><h1 className={rc.h1}>面接官の管理</h1><p className={rc.item + " text-sm text-black/80"}>この会社では採用はまだ使えません。</p></div>;
  }
  if (!(await isRecruiter(supabase))) {
    return <div className="space-y-4"><Link href="/recruiting" className={rc.link}>← 採用</Link><p className={rc.item + " text-sm text-black/80"}>使えるのは採用部と本部だけです。</p></div>;
  }
  const { data } = await supabase.rpc("list_interviewers", { p_include_inactive: true });
  const rows = (data ?? []) as { id: string; display_name: string; sort_order: number; active: boolean; person_id: string | null }[];

  return (
    <div className={rc.screen + " space-y-4"}>
      <Link href="/recruiting" className={rc.link}>← 採用</Link>
      <InterviewerManager initial={rows} />
    </div>
  );
}
