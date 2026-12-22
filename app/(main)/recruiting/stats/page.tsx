import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { featureStates, stateOf } from "@/lib/widgets";
import { isRecruiter } from "@/lib/recruiting";
import RecruitStats from "@/components/recruiting/RecruitStats";
import { rc } from "@/components/recruiting/ui";
import { TYPES, BALANCE, INSUFFICIENT, versionLabel, type TypeKey } from "@/lib/type-check";

export const dynamic = "force-dynamic";

type Opt = { id: string; name: string; area_id?: string | null };

export default async function RecruitStatsPage({ searchParams }: { searchParams: Promise<{ v?: string }> }) {
  const sp = await searchParams;
  const ver = sp.v === "v3" || sp.v === "v4" ? sp.v : "all";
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

  // タイプ診断の割合（応募者全体・採用・定着。v3 と v4 は type_main で合わせて数える。版で切り替えも。「判定できない」も1行）
  //  定着＝採用した人のうち、今も在籍している人。※月/エリア/店の絞り込み連動は次版
  const tcFeat = stateOf(states, "recruit_type_check") === "available";
  let typeDist: { key: string; emoji: string; name: string; applied: number; hired: number; stayed: number }[] = [];
  const { data: isMas } = await supabase.rpc("is_mas");
  if (tcFeat) {
    const { data: apps } = await supabase.from("applications").select("type_main, type_version, status, hired_person_id").not("type_main", "is", null);
    const rows = ((apps ?? []) as { type_main: string; type_version: string | null; status: string; hired_person_id: string | null }[])
      .filter((r) => ver === "all" || versionLabel(r.type_version) === ver);
    const hiredIds = rows.filter((r) => r.status === "hired" && r.hired_person_id).map((r) => r.hired_person_id!);
    const active = new Set<string>();
    for (let i = 0; i < hiredIds.length; i += 200) {
      const { data: ppl } = await supabase.from("people").select("id").in("id", hiredIds.slice(i, i + 200)).eq("employment_status", "active");
      for (const x of (ppl ?? []) as { id: string }[]) active.add(x.id);
    }
    const keys: (TypeKey | "balance" | "insufficient")[] = ["sun", "support", "care", "challenge", "steady", "balance", "insufficient"];
    const head = (k: TypeKey | "balance" | "insufficient") => k === "balance" ? BALANCE : k === "insufficient" ? INSUFFICIENT : TYPES[k];
    typeDist = keys.map((k) => ({
      key: k, emoji: head(k).emoji, name: head(k).name,
      applied: rows.filter((r) => r.type_main === k).length,
      hired: rows.filter((r) => r.type_main === k && r.status === "hired").length,
      stayed: rows.filter((r) => r.type_main === k && r.status === "hired" && r.hired_person_id && active.has(r.hired_person_id)).length,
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
      {tcFeat && (
        <section className={rc.cardLg + " space-y-2"}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-black text-black">タイプ診断の割合（応募者 {tcTotal} 人）</h2>
            <div className="flex gap-1">
              {(["all", "v3", "v4"] as const).map((x) => (
                <Link key={x} href={x === "all" ? "/recruiting/stats" : `/recruiting/stats?v=${x}`}
                  className={`rounded-full border px-2.5 py-0.5 text-xs ${ver === x ? "border-black bg-black text-white" : "border-black/20 text-black/70"}`}>
                  {x === "all" ? "合わせて" : x}
                </Link>
              ))}
            </div>
          </div>
          {tcTotal === 0 ? <p className="text-xs text-black/60">まだありません。</p> : (
            <div className="space-y-1">
              {typeDist.map((d) => (
                <div key={d.key} className="flex items-center gap-2 text-sm">
                  <span className="w-40 shrink-0 text-black/70">{d.emoji} {d.name}</span>
                  <div className="h-3 flex-1 rounded bg-black/10"><div className="h-3 rounded bg-black/60" style={{ width: `${Math.round((d.applied / tcTotal) * 100)}%` }} /></div>
                  <span className="w-36 shrink-0 text-right text-xs text-black/60">応募{d.applied}・採用{d.hired}・定着{d.stayed}</span>
                </div>
              ))}
            </div>
          )}
          <p className="text-[11px] text-black/45">どんなタイプが来ているかを見るためのものです（合否の判断には使いません）。定着＝採用した人のうち今も在籍。月・エリア・店での絞り込みは次版。</p>
          {isMas === true && <Link href="/recruiting/type-check" className="inline-block text-xs font-bold text-black underline">診断のたしかめ（本部）・スタッフ用の診断リンク →</Link>}
        </section>
      )}
      <RecruitStats options={options} />
    </div>
  );
}
