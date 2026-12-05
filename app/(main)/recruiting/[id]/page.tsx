import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { featureStates, stateOf } from "@/lib/widgets";
import { isRecruiter, getApplicationDetail, APP_STATUS_LABEL } from "@/lib/recruiting";
import ApplicantDecision from "@/components/recruiting/ApplicantDecision";

const ANSWER_LABEL: Record<string, string> = {
  week: "週何回", time: "希望時間帯", weekday: "平日の希望", weekend: "土日祝の希望", sunday: "日曜の固定予定", effort: "頑張ってきたこと",
};

export default async function ApplicantDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const supabase = await createClient();
  const states = await featureStates(supabase);
  const { id } = await params;
  if (stateOf(states, "recruiting") !== "available") {
    return <div className="space-y-4"><h1 className="text-xl font-black text-white">応募者</h1><p className="rounded-xl bg-white/10 px-3 py-3 text-sm text-white/80">この会社では採用はまだ使えません。</p></div>;
  }
  if (!(await isRecruiter(supabase))) {
    return <div className="space-y-4"><Link href="/recruiting" className="text-sm text-white/60">← 採用</Link><p className="rounded-xl bg-white/10 px-3 py-3 text-sm text-white/80">応募者を見られるのは採用部と本部だけです。</p></div>;
  }
  // 中身を開く＝ここで get_application が呼ばれ、開いた記録が残る
  const detail = await getApplicationDetail(supabase, id);
  if (!detail) {
    return <div className="space-y-4"><Link href="/recruiting" className="text-sm text-white/60">← 採用</Link><p className="rounded-xl bg-white/10 px-3 py-3 text-sm text-white/80">応募が見つかりません。</p></div>;
  }
  const { row, priv, hiredPersonId } = detail;
  const answers = (priv && !priv.purged ? priv.answers : {}) as Record<string, unknown>;

  return (
    <div className="space-y-4">
      <Link href="/recruiting" className="text-sm text-white/60 hover:text-white">← 採用</Link>

      <section className="space-y-3 rounded-3xl border border-white/15 bg-black/35 p-4 backdrop-blur-xl">
        <div className="flex items-center justify-between gap-2">
          <h1 className="text-lg font-black text-white">{row.applicant_name ?? "（氏名なし）"}</h1>
          <span className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-bold ${row.status === "hired" ? "bg-emerald-500/80 text-white" : row.status === "rejected" ? "bg-white/15 text-white/70" : "bg-amber-400/80 text-black"}`}>{APP_STATUS_LABEL[row.status]}</span>
        </div>
        <dl className="space-y-1.5 text-sm">
          <div className="flex gap-2"><dt className="w-20 shrink-0 text-white/45">面接日</dt><dd className="text-white">{row.interview_on}</dd></div>
          {row.store_name && <div className="flex gap-2"><dt className="w-20 shrink-0 text-white/45">希望店</dt><dd className="text-white">{row.store_name}</dd></div>}
          {row.source_name && <div className="flex gap-2"><dt className="w-20 shrink-0 text-white/45">入口</dt><dd className="text-white">{row.source_name}</dd></div>}
          {priv && !priv.purged && priv.age != null && <div className="flex gap-2"><dt className="w-20 shrink-0 text-white/45">年齢</dt><dd className="text-white">{priv.age}</dd></div>}
          {priv && !priv.purged && priv.contact && <div className="flex gap-2"><dt className="w-20 shrink-0 text-white/45">連絡先</dt><dd className="text-white">{priv.contact}</dd></div>}
          {row.decided_by_name && <div className="flex gap-2"><dt className="w-20 shrink-0 text-white/45">判定</dt><dd className="text-white/85">{row.decided_by_name}{row.decided_at ? `・${row.decided_at.slice(0, 10)}` : ""}</dd></div>}
        </dl>

        {priv?.purged ? (
          <p className="rounded-lg bg-white/5 px-3 py-2 text-sm text-white/50">この応募の個人情報は保存期間（1年）を過ぎたため消えています。</p>
        ) : (
          Object.keys(answers).some((k) => answers[k]) && (
            <div className="space-y-1">
              <p className="text-xs text-white/55">アンケート</p>
              {Object.entries(answers).filter(([, v]) => v).map(([k, v]) => (
                <div key={k} className="rounded-lg bg-white/5 px-3 py-2 text-sm">
                  <span className="text-white/50">{ANSWER_LABEL[k] ?? k}：</span><span className="text-white/90">{String(v)}</span>
                </div>
              ))}
            </div>
          )
        )}
        <p className="text-[11px] text-white/35">この画面を開いたことは記録されます（個人情報の取り扱い）。</p>
      </section>

      <ApplicantDecision applicationId={id} status={row.status} hiredPersonId={hiredPersonId} />
    </div>
  );
}
