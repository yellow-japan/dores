import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { featureStates, stateOf } from "@/lib/widgets";
import { getViewableStores } from "@/lib/store-page";
import TimecardReview, { type MissedRow, type ReqRow, type FlagRow, type PendingRow } from "@/components/timecard/TimecardReview";

export const dynamic = "force-dynamic";

// 営業日（朝5時くぎり）の今日
function businessToday(): string {
  const j = new Date(Date.now() + 9 * 3600 * 1000);
  if (j.getUTCHours() < 5) j.setUTCDate(j.getUTCDate() - 1);
  return j.toISOString().slice(0, 10);
}
const addDays = (ymd: string, n: number) => { const d = new Date(ymd + "T00:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };

// 店長：確かめること（退勤の押し忘れ・直してください・オフラインの確認待ち・あやしい打刻）。デザイン ②④。
export default async function TimecardReviewPage({ searchParams }: { searchParams: Promise<{ s?: string; d?: string }> }) {
  const sp = await searchParams;
  const supabase = await createClient();
  if (stateOf(await featureStates(supabase), "timecard") !== "available") {
    return <div className="mx-auto mt-2 max-w-md rounded-[18px] border border-line bg-surface p-6 text-ink shadow-[0_8px_24px_rgba(0,0,0,0.18)]">タイムカードはまだ使えません。</div>;
  }
  const stores = await getViewableStores(supabase);
  const store = stores.find((s) => s.id === sp.s) ?? stores[0];
  if (!store) return <div className="mx-auto mt-2 max-w-md rounded-[18px] border border-line bg-surface p-6 text-ink shadow-[0_8px_24px_rgba(0,0,0,0.18)]">見られる店舗がありません。</div>;
  const { data: canManage } = await supabase.rpc("can_manage_store_staff", { p_store_id: store.id });
  if (canManage !== true) return <div className="mx-auto mt-2 max-w-md rounded-[18px] border border-line bg-surface p-6 text-ink shadow-[0_8px_24px_rgba(0,0,0,0.18)]">見られるのは店長以上・SV・本部だけです。</div>;

  const today = businessToday();
  const date = sp.d && /^\d{4}-\d{2}-\d{2}$/.test(sp.d) ? sp.d : today;
  const [missed, reqs, pend, flags] = await Promise.all([
    supabase.rpc("timecard_missed_out_list", { p_store: store.id, p_date: date }),
    supabase.rpc("timecard_fix_requests_for", { p_store: store.id }),
    supabase.rpc("timecard_offline_pending_for", { p_store: store.id }),
    supabase.rpc("timecard_flags", { p_store: store.id, p_from: addDays(today, -13), p_to: today }),
  ]);

  return (
    <div className="mx-auto w-full max-w-md px-2 pb-28 pt-3">
      {stores.length > 1 && (
        <div className="mb-2 flex flex-wrap gap-1.5 rounded-[18px] border border-line bg-surface p-2 shadow-[0_8px_24px_rgba(0,0,0,0.18)]">
          {stores.map((s) => <Link key={s.id} href={`/timecard/review?s=${s.id}`} className={`rounded-full px-3 py-1 text-sm ${s.id === store.id ? "bg-accent font-bold text-white" : "border border-line bg-surface text-ink"}`}>{s.name}</Link>)}
        </div>
      )}
      <TimecardReview
        storeId={store.id} storeName={store.name} date={date} today={today}
        missed={(missed.data ?? []) as MissedRow[]} reqs={(reqs.data ?? []) as ReqRow[]}
        pending={(pend.data ?? []) as PendingRow[]} flags={(flags.data ?? []) as FlagRow[]}
      />
    </div>
  );
}
