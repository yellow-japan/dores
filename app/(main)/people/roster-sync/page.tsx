import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { getIsMas } from "@/lib/data";
import RosterSyncPanel, { type RunRow, type ReviewRow } from "@/components/people/RosterSyncPanel";

export const dynamic = "force-dynamic";

// 本部だけ：ポータルの名簿の取り込み。
export default async function RosterSyncPage() {
  const supabase = await createClient();
  const isMas = await getIsMas(supabase);
  if (!isMas) return <div className="mx-auto mt-2 max-w-md rounded-[18px] border border-line bg-surface p-6 text-ink shadow-[0_8px_24px_rgba(0,0,0,0.18)]">この画面は本部だけです。</div>;

  const { data: cfg } = await supabase.from("roster_sync_config").select("*").maybeSingle();
  const { data: runsRaw } = await supabase.from("roster_sync_runs").select("*").order("started_at", { ascending: false }).limit(10);
  const runs = (runsRaw ?? []) as RunRow[];

  // 直近の取り込みの「要確認」に出てくる旧番号 → 本番の人がいればリンクできるよう person_id を引く
  const latest = runs.find((r) => (r.review_items ?? []).length > 0);
  const legacies = [...new Set((latest?.review_items ?? []).map((x) => x.legacy).filter(Boolean))];
  const { data: codes } = legacies.length
    ? await supabase.from("person_codes").select("code, person_id").eq("kind", "legacy").in("code", legacies)
    : { data: [] as { code: string; person_id: string }[] };
  const legacyToPid: Record<string, string> = {};
  for (const c of (codes ?? []) as { code: string; person_id: string }[]) legacyToPid[c.code] = c.person_id;
  const review: ReviewRow[] = (latest?.review_items ?? []).map((x) => ({ ...x, personId: legacyToPid[x.legacy] ?? null }));

  return (
    <div className="mx-auto w-full max-w-2xl px-4 py-6">
      <Link href="/people" className="dores-label-cream inline-flex min-h-11 items-center text-sm text-ink">‹ 人材</Link>
      <h1 className="dores-title-cream mt-1 text-xl font-bold text-ink">ポータルの名簿の取り込み</h1>
      <RosterSyncPanel
        config={cfg ? { spreadsheet_id: cfg.spreadsheet_id, sheet_store: cfg.sheet_store, sheet_emp: cfg.sheet_emp, sheet_part: cfg.sheet_part, enabled: cfg.enabled } : null}
        runs={runs}
        review={review}
      />
    </div>
  );
}
