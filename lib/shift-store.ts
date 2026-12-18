import type { SupabaseClient } from "@supabase/supabase-js";

// 本人の所属店（主）で、シフト／タイムカードが「店ごと」にオンになっているか。
// 会社の機能（features）とは別に、店の shift_store_setting を見る。所属が無ければどちらも false。
export async function myStoreShiftFlags(
  supabase: SupabaseClient,
  meId: string,
): Promise<{ storeId: string | null; useShifts: boolean; useTimecard: boolean }> {
  const { data: asg } = await supabase
    .from("assignments").select("store_id")
    .eq("person_id", meId).is("end_on", null).not("store_id", "is", null).limit(1).maybeSingle();
  const storeId = (asg?.store_id as string | undefined) ?? null;
  if (!storeId) return { storeId: null, useShifts: false, useTimecard: false };
  const { data } = await supabase.from("shift_store_setting").select("use_shifts, use_timecard").eq("store_id", storeId).maybeSingle();
  return { storeId, useShifts: (data?.use_shifts as boolean | undefined) === true, useTimecard: (data?.use_timecard as boolean | undefined) === true };
}

// ある店で使えるか（作成画面などで使う）
export async function storeShiftFlags(
  supabase: SupabaseClient,
  storeId: string,
): Promise<{ useShifts: boolean; useTimecard: boolean }> {
  const { data } = await supabase.from("shift_store_setting").select("use_shifts, use_timecard").eq("store_id", storeId).maybeSingle();
  return { useShifts: (data?.use_shifts as boolean | undefined) === true, useTimecard: (data?.use_timecard as boolean | undefined) === true };
}
