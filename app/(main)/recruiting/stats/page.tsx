import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { featureStates, stateOf } from "@/lib/widgets";
import { isRecruiter } from "@/lib/recruiting";
import RecruitStats from "@/components/recruiting/RecruitStats";
import { rc } from "@/components/recruiting/ui";
import { TYPES, BALANCE, type TypeKey } from "@/lib/type-check";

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

  // タイプ診断の割合（応募者全体・採用者。※月/エリア/店の絞り込み連動は次版）
  const tcFeat = stateOf(states, "recruit_type_check") === "available";
  let typeDist: { key: string; emoji: string; name: string; applied: number; hired: number }[] = [];
  if (tcFeat) {
    const { data: apps } = await supabase.from("applications").select("type_main, status").not("type_main", "is", null);
    const rows = (apps ?? []) as { type_main: string; status: string }[];
    const keys: (TypeKey | "balance")[] = ["sun", "support", "care", "challenge", "steady", "balance"];
    typeDist = keys.map((k) => ({
      key: k, emoji: k === "balance" ? BALANCE.emoji : TYPES[k].emoji, name: k === "balance" ? BALANCE.name : TYPES[k].name,
      applied: rows.filter((r) => r.type_main === k).length,
      hired: rows.filter((r) => r.type_main === k && r.status === "hired").length,
    })).filter((d) => d.applied > 0);
  }
  const tcTotal = typeDist.reduce((a, d) => a + d.applied, 0);

  return (
    <div className={rc.screen + " space-y-4"}>
      <div className="flex items-center gap-2">
        <Link href="/recruiting" className={rc.link}>← 採用</Link>
        <h1 className={rc.h1}>採用の分析</h1>
      </div>
      <p className="text-xs text-black/50">応募者の名前は分析には出しません。見られるのは採用部と本部だけです。</p>
      {tcFeat && tcTotal > 0 && (
        <section className={rc.cardLg + " space-y-2"}>
          <h2 className="text-sm font-black text-black">タイプ診断の割合（応募者 {tcTotal} 人）</h2>
          <div className="space-y-1">
            {typeDist.map((d) => (
              <div key={d.key} className="flex items-center gap-2 text-sm">
                <span className="w-28 shrink-0 text-black/70">{d.emoji} {d.name}</span>
                <div className="h-3 flex-1 rounded bg-black/10"><div className="h-3 rounded bg-black/60" style={{ width: `${Math.round((d.applied / tcTotal) * 100)}%` }} /></div>
                <span className="w-24 shrink-0 text-right text-xs text-black/60">応募{d.applied}・採用{d.hired}</span>
              </div>
            ))}
          </div>
          <p className="text-[11px] text-black/45">どんなタイプが来ているかを見るためのものです（合否の判断には使いません）。月・エリア・店での絞り込みは次版。</p>
        </section>
      )}
      <RecruitStats options={options} />
    </div>
  );
}
