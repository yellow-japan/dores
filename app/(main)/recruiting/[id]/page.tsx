import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { getMe } from "@/lib/data";
import { featureStates, stateOf } from "@/lib/widgets";
import { isRecruiter, getApplicationDetail, APP_STATUS_LABEL } from "@/lib/recruiting";
import ApplicantDecision from "@/components/recruiting/ApplicantDecision";
import TypeCheckResultCard from "@/components/recruiting/TypeCheckResultCard";
import InterviewNotes from "@/components/recruiting/InterviewNotes";
import { rc } from "@/components/recruiting/ui";

const ANSWER_LABEL: Record<string, string> = {
  week: "週何回", morning: "10時から出勤できる日", night: "23時半まで入れる日", sunday: "日曜の固定予定", effort: "頑張ってきたこと",
};

export default async function ApplicantDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const supabase = await createClient();
  const states = await featureStates(supabase);
  const { id } = await params;
  if (stateOf(states, "recruiting") !== "available") {
    return <div className="space-y-4"><h1 className={rc.h1}>応募者</h1><p className={rc.item + " text-sm text-black/80"}>この会社では採用はまだ使えません。</p></div>;
  }
  if (!(await isRecruiter(supabase))) {
    return <div className="space-y-4"><Link href="/recruiting" className={rc.link}>← 採用</Link><p className={rc.item + " text-sm text-black/80"}>応募者を見られるのは採用部と本部だけです。</p></div>;
  }
  await getMe(supabase);
  // 中身を開く＝ここで get_application が呼ばれ、開いた記録が残る
  const detail = await getApplicationDetail(supabase, id);
  if (!detail) {
    return <div className="space-y-4"><Link href="/recruiting" className={rc.link}>← 採用</Link><p className={rc.item + " text-sm text-black/80"}>応募が見つかりません。</p></div>;
  }
  const { row, priv, hiredPersonId } = detail;
  // 面接官の候補（休止は出さない）＋この応募の現在の面接官
  const { data: ivList } = await supabase.rpc("list_interviewers", { p_include_inactive: false });
  const interviewers = ((ivList ?? []) as { id: string; display_name: string }[]).map((r) => ({ id: r.id, name: r.display_name }));
  const { data: appRow } = await supabase.from("applications").select("interviewer_id").eq("id", id).maybeSingle();
  const currentInterviewerId = (appRow?.interviewer_id as string | null) ?? null;
  const answers = (priv && !priv.purged ? priv.answers : {}) as Record<string, unknown>;
  const notes = priv && !priv.purged
    ? { school: priv.school ?? "", school_year: priv.school_year ?? "", origin: priv.origin ?? "", residence: priv.residence ?? "", minutes: priv.minutes_to_store != null ? String(priv.minutes_to_store) : "", past_jobs: priv.past_jobs ?? "", impression: priv.impression ?? "", stars: priv.stars ?? 0 }
    : null;

  return (
    <div className={rc.screen + " space-y-4"}>
      <Link href="/recruiting" className={rc.link}>← 採用</Link>

      <section className={`space-y-3 ${rc.cardLg}`}>
        <div className="flex items-center justify-between gap-2">
          <h1 className={rc.h1}>{row.applicant_name ?? "（氏名なし）"}{row.status === "hired" && row.hired_name && <span className="ml-2 text-sm font-bold text-emerald-800">→ {row.hired_name}{row.hired_code ? `（${row.hired_code}）` : ""}</span>}</h1>
          <span className={`shrink-0 rounded-full px-2.5 py-1 text-xs font-bold ${row.status === "hired" ? "bg-emerald-600 text-white" : row.status === "rejected" ? "bg-black/15 text-black/70" : "bg-black text-white"}`}>{APP_STATUS_LABEL[row.status]}</span>
        </div>
        <dl className="space-y-1.5 text-sm">
          <div className="flex gap-2"><dt className="w-20 shrink-0 text-black/50">面接日</dt><dd className="text-black">{row.interview_on}</dd></div>
          {row.store_name && <div className="flex gap-2"><dt className="w-20 shrink-0 text-black/50">希望店</dt><dd className="text-black">{row.store_name}</dd></div>}
          {row.source_name && <div className="flex gap-2"><dt className="w-20 shrink-0 text-black/50">入口</dt><dd className="text-black">{row.source_name}</dd></div>}
          {priv && !priv.purged && priv.age != null && <div className="flex gap-2"><dt className="w-20 shrink-0 text-black/50">年齢</dt><dd className="text-black">{priv.age}</dd></div>}
          {priv && !priv.purged && priv.contact && <div className="flex gap-2"><dt className="w-20 shrink-0 text-black/50">連絡先</dt><dd className="text-black">{priv.contact}</dd></div>}
          {row.decided_by_name && <div className="flex gap-2"><dt className="w-20 shrink-0 text-black/50">判定</dt><dd className="text-black/80">{row.decided_by_name}{row.decided_at ? `・${row.decided_at.slice(0, 10)}` : ""}</dd></div>}
        </dl>

        {priv?.purged ? (
          <p className="rounded-lg border border-black/15 bg-amber-100/55 px-3 py-2 text-sm text-black/60">この応募の個人情報は保存期間（1年）を過ぎたため消えています。</p>
        ) : (
          <>
            {(() => {
              const tc = answers.type_check as { result?: Record<string, unknown> } | undefined;
              return tc?.result ? <TypeCheckResultCard result={tc.result} /> : null;
            })()}
            {Object.keys(answers).some((k) => k !== "type_check" && answers[k]) && (
              <div className="space-y-1">
                <p className={`text-xs ${rc.sub}`}>本人のアンケート</p>
                {Object.entries(answers).filter(([k, v]) => k !== "type_check" && v).map(([k, v]) => (
                  <div key={k} className="rounded-lg border border-black/10 bg-amber-100/55 px-3 py-2 text-sm">
                    <span className="text-black/50">{ANSWER_LABEL[k] ?? k}：</span><span className="font-medium text-black">{String(v)}</span>
                  </div>
                ))}
              </div>
            )}
          </>
        )}
        <p className="text-[11px] text-black/45">この画面を開いたことは記録されます（個人情報の取り扱い）。</p>
      </section>

      {/* 面接メモ（採用部・本部が打ち込む） */}
      {notes && <InterviewNotes applicationId={id} initial={notes} />}

      <ApplicantDecision applicationId={id} status={row.status} hiredPersonId={hiredPersonId} hiredName={row.hired_name} hiredCode={row.hired_code}
        storeName={row.store_name} interviewers={interviewers} currentInterviewerId={currentInterviewerId} />
    </div>
  );
}
