import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { featureStates, stateOf } from "@/lib/widgets";
import { getViewableStores, jstDate } from "@/lib/store-page";
import { shiftPeriodFor } from "@/lib/shifts";
import ShiftManage, { type MDay } from "@/components/shift/ShiftManage";

export const dynamic = "force-dynamic";

// 店長：希望の確認（②）＋必要人数＋公開。
export default async function ShiftManagePage({ searchParams }: { searchParams: Promise<{ s?: string }> }) {
  const sp = await searchParams;
  const supabase = await createClient();
  if (stateOf(await featureStates(supabase), "shifts") !== "available") {
    return <div className="mx-auto mt-2 max-w-md rounded-[18px] border border-line bg-surface p-6 text-ink shadow-[0_8px_24px_rgba(0,0,0,0.18)]">シフトはまだ使えません。</div>;
  }
  const stores = await getViewableStores(supabase);
  if (stores.length === 0) return <div className="mx-auto mt-2 max-w-md rounded-[18px] border border-line bg-surface p-6 text-ink shadow-[0_8px_24px_rgba(0,0,0,0.18)]">見られる店舗がありません。</div>;
  const store = stores.find((s) => s.id === sp.s) ?? stores[0];
  const storeId = store.id;
  const { data: canManage } = await supabase.rpc("can_manage_store_staff", { p_store_id: storeId });
  if (canManage !== true) return <div className="mx-auto mt-2 max-w-md rounded-[18px] border border-line bg-surface p-6 text-ink shadow-[0_8px_24px_rgba(0,0,0,0.18)]">シフトを組めるのは店長以上・SV・本部だけです。</div>;

  const today = jstDate();
  let per = shiftPeriodFor(today);
  if (today > per.deadline) { const n = new Date(per.end + "T00:00:00Z"); n.setUTCDate(n.getUTCDate() + 1); per = shiftPeriodFor(n.toISOString().slice(0, 10)); }

  const [{ data: need }, { data: counts }, { data: reqs }, { data: dayOff }, { data: periodRow }, { data: members }] = await Promise.all([
    supabase.from("shift_need").select("dow_kind, slot, need_count").eq("store_id", storeId),
    supabase.rpc("shift_day_coverage", { p_store: storeId, p_start: per.start, p_end: per.end }),
    supabase.from("shift_requests").select("person_id").eq("store_id", storeId).gte("business_date", per.start).lte("business_date", per.end),
    supabase.from("shift_day_off").select("person_id, business_date, people(display_name)").eq("store_id", storeId).gte("business_date", per.start).lte("business_date", per.end),
    supabase.from("shift_periods").select("id, status").eq("store_id", storeId).eq("start_on", per.start).maybeSingle(),
    supabase.from("assignments").select("person_id, people(employment_status)").eq("store_id", storeId).is("end_on", null),
  ]);

  const needMap: Record<string, number> = {};
  for (const n of (need ?? []) as { dow_kind: string; slot: string; need_count: number }[]) needMap[`${n.dow_kind}:${n.slot}`] = n.need_count;
  const submitted = new Set(((reqs ?? []) as { person_id: string }[]).map((r) => r.person_id)).size;
  // 出勤回数（今月）：人ごと＋（本部）店ごとの平均
  const month = today.slice(0, 7) + "-01";
  const { data: isMas } = await supabase.rpc("is_mas");
  const [{ data: att }, { data: byStore }] = await Promise.all([
    supabase.rpc("shift_attendance_counts", { p_store: storeId, p_month: month }),
    isMas ? supabase.rpc("shift_attendance_by_store", { p_month: month }) : Promise.resolve({ data: [] }),
  ]);
  const attendance = ((att ?? []) as { person_id: string; name: string; planned: number; actual: number }[]);
  const storeAvg = ((byStore ?? []) as { store_id: string; name: string; avg_planned: number; ppl: number }[]);

  // 提出状況（提出済み/途中/まだ/入れる日なし）
  const subCounts = { submitted: 0, draft: 0, none: 0, todo: 0 };
  if (periodRow?.id) {
    const { data: ss } = await supabase.rpc("shift_submission_status", { p_store: storeId, p_period: periodRow.id });
    for (const r of (ss ?? []) as { status: string }[]) {
      if (r.status === "submitted") subCounts.submitted++;
      else if (r.status === "draft") subCounts.draft++;
      else if (r.status === "none") subCounts.none++;
      else subCounts.todo++;
    }
  }
  const memberCount = ((members ?? []) as unknown as { people: { employment_status: string } | null }[]).filter((m) => (m.people as unknown as { employment_status: string } | null)?.employment_status === "active").length;
  const offMap = new Map<string, string[]>();
  for (const o of (dayOff ?? []) as unknown as { business_date: string; people: { display_name: string } | null }[]) {
    const k = o.business_date.slice(0, 10); const nm = (o.people as unknown as { display_name: string } | null)?.display_name ?? "";
    (offMap.get(k) ?? offMap.set(k, []).get(k)!).push(nm);
  }
  const DOW = [0, 6];
  const days: MDay[] = ((counts ?? []) as { business_date: string; wish_lunch_min: number; wish_dinner_min: number; need_lunch: number; need_dinner: number }[]).map((c) => ({ business_date: c.business_date, lunch: c.wish_lunch_min, dinner: c.wish_dinner_min, need_lunch: c.need_lunch, need_dinner: c.need_dinner })).map((c) => {
    const ds = c.business_date.slice(0, 10); const dow = new Date(ds + "T00:00:00Z").getUTCDay();
    return { date: ds, dow, lunch: c.lunch, dinner: c.dinner, needLunch: c.need_lunch, needDinner: c.need_dinner, dayOff: offMap.get(ds) ?? [], holiday: DOW.includes(dow) };
  });

  return (
    <div className="mx-auto w-full max-w-3xl px-4 pb-28 pt-4">
      <div className="flex flex-wrap items-center gap-2">
        <Link href="/store" className="dores-label-cream inline-flex min-h-11 items-center text-sm text-ink">‹ 店舗</Link>
        <h1 className="dores-title-cream text-xl font-bold text-ink">シフトの希望（{store.name}）</h1>
        <Link href={`/shift/build?s=${storeId}`} className="ml-auto rounded-lg border border-line px-2.5 py-1 text-xs text-ink">シフト作成（半月の表）へ ›</Link>
        <Link href={`/shift/settings?s=${storeId}`} className="rounded-lg border border-line px-2.5 py-1 text-xs text-ink">店の設定</Link>
      </div>
      {stores.length > 1 && (
        <div className="mt-2 flex flex-wrap gap-1.5">
          {stores.map((s) => <Link key={s.id} href={`/shift/manage?s=${s.id}`} className={`rounded-full px-3 py-1 text-sm ${s.id === storeId ? "bg-accent text-white font-bold" : "border border-line bg-surface text-white"}`}>{s.name}</Link>)}
        </div>
      )}
      <ShiftManage
        key={`${storeId}:${per.start}`}  // 店・半月を変えたら必要人数などの状態を作り直す
        storeId={storeId} periodStart={per.start} periodEnd={per.end} deadline={per.deadline}
        periodId={(periodRow?.id as string | undefined) ?? null} status={(periodRow?.status as string | undefined) ?? "collecting"}
        submitted={submitted} memberCount={memberCount} need={needMap} days={days} subCounts={subCounts}
        attendance={attendance} storeAvg={storeAvg} attMonth={month}
      />
    </div>
  );
}
