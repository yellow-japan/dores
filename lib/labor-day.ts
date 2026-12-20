import type { SupabaseClient } from "@supabase/supabase-js";
import { DEFAULT_SETTING, DEFAULT_WORK_WORDS, type LaborSetting, type LaborLine, type LaborWage, type LaborTimee, type MarkerMap, type WorkWords } from "@/lib/labor";
import { dowKind } from "@/lib/shifts";

// /labor（人時売上シミュ）と /shift/day（シフト作成の1日）で共用する、その店・その日の読み込み。
export async function loadLaborDay(supabase: SupabaseClient, storeId: string, date: string) {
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
  const { data: timeeRows } = await supabase.from("labor_timee_setting").select("effective_from, hourly, fee_rate").eq("store_id", storeId).order("effective_from", { ascending: true });
  const markerMap: MarkerMap = Object.fromEntries(((markerRows ?? []) as { marker_key: string; store_id: string | null }[]).map((m) => [m.marker_key, m.store_id]));
  const excludeWords = (setRow?.rk_exclude_words as string[] | null) ?? ["本部", "研修"];
  const workWords = (setRow?.rk_work_words as WorkWords | null) ?? DEFAULT_WORK_WORDS;
  const wages = ((wageRows ?? []) as LaborWage[]).map((w) => ({ effective_from: w.effective_from, part_wage_weekday: Number(w.part_wage_weekday), part_wage_weekend: Number(w.part_wage_weekend) }));
  const timees = ((timeeRows ?? []) as LaborTimee[]).map((w) => ({ effective_from: w.effective_from, hourly: Number(w.hourly), fee_rate: Number(w.fee_rate) }));
  const setting: LaborSetting = setRow ? {
    part_wage_weekday: Number(setRow.part_wage_weekday), part_wage_weekend: Number(setRow.part_wage_weekend), night_mult: Number(setRow.night_mult),
    staff_monthly: setRow.staff_monthly != null ? Number(setRow.staff_monthly) : null, staff_count: setRow.staff_count,
    staff_coef: Number(setRow.staff_coef), part_coef: Number(setRow.part_coef),
    break_threshold_h: Number(setRow.break_threshold_h), break_minutes: setRow.break_minutes,
    open_min: setRow.open_min, close_min: setRow.close_min, biz_days: setRow.biz_days,
  } : DEFAULT_SETTING;
  const { data: moRows } = await supabase.from("shift_member_order").select("person_id, sort_order").eq("store_id", storeId);
  const moMap = new Map(((moRows ?? []) as { person_id: string; sort_order: number }[]).map((r) => [r.person_id, r.sort_order]));
  const members = ((asg ?? []) as unknown as { person_id: string; people: { display_name: string } | null }[])
    .map((a) => ({ id: a.person_id, name: a.people?.display_name ?? "（名前なし）" }))
    .sort((a, b) => { const sa = moMap.get(a.id), sb = moMap.get(b.id); if (sa != null && sb != null) return sa - sb; if (sa != null) return -1; if (sb != null) return 1; return 0; });
  const holidays = ((hol ?? []) as { holiday_date: string }[]).map((h) => h.holiday_date);

  const [{ data: canEdit }, { data: isMas }, { data: sssRow }] = await Promise.all([
    supabase.rpc("can_manage_store_staff", { p_store_id: storeId }),
    supabase.rpc("is_mas"),
    supabase.from("shift_store_setting").select("use_shifts, lunch_start, lunch_end, dinner_start, dinner_end").eq("store_id", storeId).maybeSingle(),
  ]);
  const useShifts = (sssRow?.use_shifts as boolean | undefined) === true;
  const slots = { lunchStart: (sssRow?.lunch_start as number | undefined) ?? 660, lunchEnd: (sssRow?.lunch_end as number | undefined) ?? 840, dinnerStart: (sssRow?.dinner_start as number | undefined) ?? 1080, dinnerEnd: (sssRow?.dinner_end as number | undefined) ?? 1380 };
  // シフトの日データ（希望・必要人数・お願い）は常に読む。/labor は useShifts のときだけ画面に出す。
  const [{ data: reqs }, { data: needRows }, { data: asks }] = await Promise.all([
    supabase.from("shift_requests").select("person_id, start_min, end_min, people(display_name)").eq("store_id", storeId).eq("business_date", date),
    supabase.from("shift_need").select("dow_kind, slot, need_count").eq("store_id", storeId),
    supabase.from("shift_asks").select("id, person_id, start_min, end_min, status, people(display_name)").eq("store_id", storeId).eq("business_date", date).order("created_at"),
  ]);
  const dayAsks = ((asks ?? []) as unknown as { id: string; person_id: string; start_min: number | null; end_min: number | null; status: string; people: { display_name: string } | null }[])
    .map((a) => ({ id: a.id, personId: a.person_id, name: a.people?.display_name ?? "（名前なし）", start: a.start_min, end: a.end_min, status: a.status }));
  const dayRequests = ((reqs ?? []) as unknown as { person_id: string; start_min: number; end_min: number; people: { display_name: string } | null }[])
    .map((r) => ({ personId: r.person_id, name: r.people?.display_name ?? "（名前なし）", start: r.start_min, end: r.end_min }));
  const nmap: Record<string, number> = {};
  for (const n of (needRows ?? []) as { dow_kind: string; slot: string; need_count: number }[]) nmap[`${n.dow_kind}:${n.slot}`] = n.need_count;
  const dk = dowKind(date, new Set(holidays));
  const need = { lunch: nmap[`${dk}:lunch`] ?? 0, dinner: nmap[`${dk}:dinner`] ?? 0 };

  return {
    markerMap, excludeWords, workWords, setting, members, holidays, wages, timees,
    initialLines: (planRow?.lines ?? []) as LaborLine[],
    initialHelp: (helpRows ?? []) as unknown[],
    initialSalesMode: (planRow?.sales_mode ?? "target") as "target",
    initialManualSales: (planRow?.manual_sales ?? null) as number | null,
    daySales: (dsRow ?? { visible: true }) as Record<string, number | null | boolean>,
    canEdit: canEdit === true, isMas: isMas === true, useShifts, dayRequests, need, dayAsks, slots,
  };
}
