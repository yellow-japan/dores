import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { getViewableStores, jstDate } from "@/lib/store-page";
import { featureStates, stateOf } from "@/lib/widgets";
import { DEFAULT_SETTING, DEFAULT_WORK_WORDS, type LaborSetting, type LaborLine, type LaborWage, type LaborTimee, type MarkerMap, type WorkWords } from "@/lib/labor";
import { dowKind } from "@/lib/shifts";
import LaborSim from "@/components/store/LaborSim";

export const dynamic = "force-dynamic";

export default async function LaborPage({ searchParams }: { searchParams: Promise<{ s?: string; d?: string }> }) {
  const sp = await searchParams;
  const supabase = await createClient();

  if (stateOf(await featureStates(supabase), "labor_sim") !== "available") {
    return <div className="mx-auto max-w-md p-6 text-white/80">人時売上シミュレーターはまだ使えません。</div>;
  }
  const stores = await getViewableStores(supabase); // can_see_sales が通る店だけ
  if (stores.length === 0) return <div className="mx-auto max-w-md p-6 text-white/80">見られる店舗がありません。</div>;
  const selected = stores.find((s) => s.id === sp.s) ?? stores[0];
  const storeId = selected.id;

  const today = jstDate();
  // 見ていた日付は URL の d で引き継ぐ（店を切り替えても同じ日を開く）
  const date = sp.d && /^\d{4}-\d{2}-\d{2}$/.test(sp.d) ? sp.d : today;
  const [{ data: setRow }, { data: planRow }, { data: dsRow }, { data: asg }, { data: hol }, { data: wageRows }, { data: markerRows }] = await Promise.all([
    supabase.from("labor_store_setting").select("*").eq("store_id", storeId).maybeSingle(),
    supabase.from("labor_plan").select("lines, help_out, sales_mode, manual_sales, input_method").eq("store_id", storeId).eq("business_date", date).maybeSingle(),
    supabase.rpc("labor_day_sales", { p_store: storeId, p_date: date }),
    supabase.from("assignments").select("person_id, people(display_name)").eq("store_id", storeId).is("end_on", null),
    supabase.from("holidays").select("holiday_date").gte("holiday_date", date.slice(0, 4) + "-01-01").lte("holiday_date", (Number(date.slice(0, 4)) + 1) + "-12-31"),
    supabase.from("labor_wage").select("effective_from, part_wage_weekday, part_wage_weekend").eq("store_id", storeId).order("effective_from", { ascending: true }),
    supabase.from("labor_rk_marker").select("marker_key, store_id"),
  ]);
  const { data: helpRows } = await supabase.from("labor_help")
    .select("id, from_store, to_store, person_id, name, kind, segments, updated_by_store, updated_at")
    .eq("business_date", date).or(`from_store.eq.${storeId},to_store.eq.${storeId}`);
  const initialHelp = (helpRows ?? []) as unknown[];
  const markerMap: MarkerMap = Object.fromEntries(((markerRows ?? []) as { marker_key: string; store_id: string | null }[]).map((m) => [m.marker_key, m.store_id]));
  const excludeWords = (setRow?.rk_exclude_words as string[] | null) ?? ["本部", "研修"];
  const workWords = (setRow?.rk_work_words as WorkWords | null) ?? DEFAULT_WORK_WORDS;
  const wages = ((wageRows ?? []) as LaborWage[]).map((w) => ({ effective_from: w.effective_from, part_wage_weekday: Number(w.part_wage_weekday), part_wage_weekend: Number(w.part_wage_weekend) }));
  const { data: timeeRows } = await supabase.from("labor_timee_setting").select("effective_from, hourly, fee_rate").eq("store_id", storeId).order("effective_from", { ascending: true });
  const timees = ((timeeRows ?? []) as LaborTimee[]).map((w) => ({ effective_from: w.effective_from, hourly: Number(w.hourly), fee_rate: Number(w.fee_rate) }));
  const setting: LaborSetting = setRow ? {
    part_wage_weekday: Number(setRow.part_wage_weekday), part_wage_weekend: Number(setRow.part_wage_weekend), night_mult: Number(setRow.night_mult),
    staff_monthly: setRow.staff_monthly != null ? Number(setRow.staff_monthly) : null, staff_count: setRow.staff_count,
    staff_coef: Number(setRow.staff_coef), part_coef: Number(setRow.part_coef),
    break_threshold_h: Number(setRow.break_threshold_h), break_minutes: setRow.break_minutes,
    open_min: setRow.open_min, close_min: setRow.close_min, biz_days: setRow.biz_days,
  } : DEFAULT_SETTING;
  const members = ((asg ?? []) as unknown as { person_id: string; people: { display_name: string } | null }[])
    .map((a) => ({ id: a.person_id, name: a.people?.display_name ?? "（名前なし）" }));
  const holidays = ((hol ?? []) as { holiday_date: string }[]).map((h) => h.holiday_date);

  const { data: canEdit } = await supabase.rpc("can_manage_store_staff", { p_store_id: storeId });
  const { data: isMas } = await supabase.rpc("is_mas");

  // シフト機能ON（use_shifts）の店は、この画面を「シフト作成」として使う（保存は shifts へ・希望と必要人数を出す）
  const { data: sssRow } = await supabase.from("shift_store_setting").select("use_shifts").eq("store_id", storeId).maybeSingle();
  const useShifts = (sssRow?.use_shifts as boolean | undefined) === true;
  let dayRequests: { personId: string | null; name: string; start: number; end: number }[] = [];
  let need: { lunch: number; dinner: number } | undefined = undefined;
  let dayAsks: { id: string; personId: string; name: string; start: number | null; end: number | null; status: string }[] = [];
  if (useShifts) {
    const [{ data: reqs }, { data: needRows }, { data: asks }] = await Promise.all([
      supabase.from("shift_requests").select("person_id, start_min, end_min, people(display_name)").eq("store_id", storeId).eq("business_date", date),
      supabase.from("shift_need").select("dow_kind, slot, need_count").eq("store_id", storeId),
      supabase.from("shift_asks").select("id, person_id, start_min, end_min, status, people(display_name)").eq("store_id", storeId).eq("business_date", date).order("created_at"),
    ]);
    dayAsks = ((asks ?? []) as unknown as { id: string; person_id: string; start_min: number | null; end_min: number | null; status: string; people: { display_name: string } | null }[])
      .map((a) => ({ id: a.id, personId: a.person_id, name: a.people?.display_name ?? "（名前なし）", start: a.start_min, end: a.end_min, status: a.status }));
    dayRequests = ((reqs ?? []) as unknown as { person_id: string; start_min: number; end_min: number; people: { display_name: string } | null }[])
      .map((r) => ({ personId: r.person_id, name: r.people?.display_name ?? "（名前なし）", start: r.start_min, end: r.end_min }));
    const nmap: Record<string, number> = {};
    for (const n of (needRows ?? []) as { dow_kind: string; slot: string; need_count: number }[]) nmap[`${n.dow_kind}:${n.slot}`] = n.need_count;
    const dk = dowKind(date, new Set(holidays));
    need = { lunch: nmap[`${dk}:lunch`] ?? 0, dinner: nmap[`${dk}:dinner`] ?? 0 };
  }

  return (
    <div className="mx-auto w-full max-w-4xl px-4 pb-28 pt-4">
      <div className="flex flex-wrap items-center gap-2">
        <Link href="/store" className="text-sm text-white/60">‹ 店舗</Link>
        <h1 className="text-xl font-bold text-white">人時売上シミュレーター</h1>
      </div>
      <LaborSim
        key={storeId}
        storeId={storeId} storeName={selected.name} date={date}
        stores={stores.map((s) => ({ id: s.id, name: s.name }))}
        markerMap={markerMap} excludeWords={excludeWords} workWords={workWords}
        setting={setting} members={members} holidays={holidays} wages={wages} timees={timees}
        initialLines={(planRow?.lines ?? []) as LaborLine[]}
        initialHelp={initialHelp as never}
        initialSalesMode={(planRow?.sales_mode ?? "target") as "target"}
        initialManualSales={planRow?.manual_sales ?? null}
        daySales={(dsRow ?? { visible: true }) as Record<string, number | null | boolean>}
        canEdit={canEdit === true} isMas={isMas === true}
        useShifts={useShifts} dayRequests={dayRequests} need={need} dayAsks={dayAsks}
      />
    </div>
  );
}
