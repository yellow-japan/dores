import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { featureStates, stateOf } from "@/lib/widgets";
import { getViewableStores } from "@/lib/store-page";
import StoreShiftSettings, { type Settings } from "@/components/shift/StoreShiftSettings";

export const dynamic = "force-dynamic";

// 店長：店の設定（シフト/タイムカードのスイッチ・時間帯・締切・必要人数）。
export default async function ShiftSettingsPage({ searchParams }: { searchParams: Promise<{ s?: string }> }) {
  const sp = await searchParams;
  const supabase = await createClient();
  const states = await featureStates(supabase);
  const shiftsOn = stateOf(states, "shifts") === "available";
  const timecardOn = stateOf(states, "timecard") === "available";
  if (!shiftsOn && !timecardOn) return <div className="mx-auto max-w-md p-6 text-white/80">シフト・タイムカードはまだ使えません。</div>;

  const stores = await getViewableStores(supabase);
  if (stores.length === 0) return <div className="mx-auto max-w-md p-6 text-white/80">見られる店舗がありません。</div>;
  const store = stores.find((s) => s.id === sp.s) ?? stores[0];
  const storeId = store.id;
  const { data: canManage } = await supabase.rpc("can_manage_store_staff", { p_store_id: storeId });
  if (canManage !== true) return <div className="mx-auto max-w-md p-6 text-white/80">店の設定ができるのは店長以上・SV・本部だけです。</div>;

  const [{ data: row }, { data: needRows }] = await Promise.all([
    supabase.from("shift_store_setting").select("lunch_start, lunch_end, dinner_start, dinner_end, deadline_a_day, deadline_b_day, use_shifts, use_timecard, part_rule_on, part_starts, part_end").eq("store_id", storeId).maybeSingle(),
    supabase.from("shift_need").select("dow_kind, slot, need_count").eq("store_id", storeId),
  ]);
  const nmap: Record<string, number> = {};
  for (const n of (needRows ?? []) as { dow_kind: string; slot: string; need_count: number }[]) nmap[`${n.dow_kind}:${n.slot}`] = n.need_count;
  const settings: Settings = {
    lunchStart: (row?.lunch_start as number) ?? 660, lunchEnd: (row?.lunch_end as number) ?? 840,
    dinnerStart: (row?.dinner_start as number) ?? 1080, dinnerEnd: (row?.dinner_end as number) ?? 1380,
    deadlineADay: (row?.deadline_a_day as number) ?? 20, deadlineBDay: (row?.deadline_b_day as number) ?? 5,
    useShifts: (row?.use_shifts as boolean) ?? false, useTimecard: (row?.use_timecard as boolean) ?? false,
    needWeekdayLunch: nmap["weekday:lunch"] ?? 0, needWeekdayDinner: nmap["weekday:dinner"] ?? 0,
    needHolidayLunch: nmap["holiday:lunch"] ?? 0, needHolidayDinner: nmap["holiday:dinner"] ?? 0,
    partRuleOn: (row?.part_rule_on as boolean) ?? false, partStarts: (row?.part_starts as number[]) ?? [600, 630], partEnd: (row?.part_end as number) ?? 1380,
  };

  return (
    <div className="mx-auto w-full max-w-xl px-4 pb-28 pt-4">
      <div className="flex flex-wrap items-center gap-2">
        <Link href="/store" className="text-sm text-white/60">‹ 店舗</Link>
        <h1 className="text-xl font-bold text-white">店の設定（{store.name}）</h1>
      </div>
      {stores.length > 1 && (
        <div className="mt-2 flex flex-wrap gap-1.5">
          {stores.map((s) => <Link key={s.id} href={`/shift/settings?s=${s.id}`} className={`rounded-full px-3 py-1 text-sm ${s.id === storeId ? "bg-amber-400 text-black font-bold" : "border border-white/15 bg-black/25 text-white/80"}`}>{s.name}</Link>)}
        </div>
      )}
      <StoreShiftSettings storeId={storeId} shiftsOn={shiftsOn} timecardOn={timecardOn} initial={settings} />
    </div>
  );
}
