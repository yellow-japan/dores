"use server";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";

// 日報の提出率95%のための操作（休み・くり返しの休み・声かけ・目標・集計に入れない日）。権限は関数の中で確かめる。
function err(e: { message: string } | null): string | null {
  return e ? e.message.replace(/^.*:\s*/, "") : null;
}

// 本人の休み（今日から7日前まで）
export async function setMyDayOff(date: string, on: boolean) {
  const supabase = await createClient();
  const { error } = await supabase.rpc("register_day_off", { p_date: date, p_on: on });
  revalidatePath("/report"); revalidatePath("/");
  return { ok: !error, error: err(error) };
}

// 店長・本部が本人のかわりに休みを登録・取り消し
export async function setDayOffFor(personId: string, date: string, on: boolean) {
  const supabase = await createClient();
  const { error } = await supabase.rpc("set_day_off_for", { p_person: personId, p_date: date, p_on: on });
  revalidatePath("/report/rates");
  return { ok: !error, error: err(error) };
}

// くり返しの休み（毎週◯曜日）。personId が null なら自分。
export async function setWeeklyDayOff(personId: string | null, weekday: number, on: boolean) {
  const supabase = await createClient();
  const { error } = await supabase.rpc("set_weekly_day_off", { p_person: personId, p_weekday: weekday, p_on: on });
  revalidatePath("/report");
  return { ok: !error, error: err(error) };
}

// 声をかけた
export async function markFollowed(personId: string, date: string) {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("daily_report_mark_followed", { p_person: personId, p_date: date });
  return { ok: !error, error: err(error), at: (data as string | null) ?? null };
}

// 目標・判定に使う率・店長への通知の時刻（本部）
export async function saveDailyTarget(rate: number, basis: "result" | "pure", leadHour: number) {
  const supabase = await createClient();
  const { error } = await supabase.rpc("set_daily_report_target", { p_rate: rate, p_basis: basis, p_lead_hour: leadHour });
  revalidatePath("/report/settings"); revalidatePath("/report/rates");
  return { ok: !error, error: err(error) };
}

// 集計に入れない日（本部）
export async function setExcludedDay(date: string, storeId: string | null, note: string | null, on: boolean) {
  const supabase = await createClient();
  const { error } = await supabase.rpc("set_daily_report_excluded_day", { p_date: date, p_store: storeId, p_note: note, p_on: on });
  revalidatePath("/report/settings");
  return { ok: !error, error: err(error) };
}
