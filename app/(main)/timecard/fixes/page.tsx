import { createClient } from "@/lib/supabase/server";
import { featureStates, stateOf } from "@/lib/widgets";
import { getIsMas } from "@/lib/data";
import { jstDate } from "@/lib/store-page";
import TimecardFixStats, { type StatRow } from "@/components/timecard/TimecardFixStats";

export const dynamic = "force-dynamic";

// 本部：打刻を直した記録（月・店ごと、打刻100件あたり）。デザイン ⑤。人の名前は本部だけ。
export default async function TimecardFixesPage({ searchParams }: { searchParams: Promise<{ m?: string }> }) {
  const sp = await searchParams;
  const supabase = await createClient();
  if (stateOf(await featureStates(supabase), "timecard") !== "available") {
    return <div className="mx-auto mt-2 max-w-md rounded-[18px] border border-line bg-surface p-6 text-ink shadow-[0_8px_24px_rgba(0,0,0,0.18)]">タイムカードはまだ使えません。</div>;
  }
  if (!(await getIsMas(supabase))) return <div className="mx-auto mt-2 max-w-md rounded-[18px] border border-line bg-surface p-6 text-ink shadow-[0_8px_24px_rgba(0,0,0,0.18)]">この画面は本部だけが見られます。</div>;
  const month = sp.m && /^\d{4}-\d{2}$/.test(sp.m) ? sp.m : jstDate().slice(0, 7);
  const [{ data }, { data: setting }] = await Promise.all([
    supabase.rpc("timecard_fix_stats", { p_month: `${month}-01` }),
    supabase.from("timecard_company_setting").select("shift_gap_min").maybeSingle(),
  ]);
  return (
    <div className="mx-auto w-full max-w-md px-2 pb-28 pt-3">
      <TimecardFixStats month={month} rows={(data ?? []) as StatRow[]} gapMin={(setting?.shift_gap_min as number | undefined) ?? 30} />
    </div>
  );
}
