"use server";
import { createClient } from "@/lib/supabase/server";
import { jstDate } from "@/lib/store-page";
import { loadClosedDays as load } from "@/lib/closed-days";

// 定休日：登録・消す・日付の決まり。権限は DB 関数（本部＝can_edit_budget／その店の店長など＝can_manage_store_staff）。
//  どれも、その店の「今月以降」の日割り（予算・目標）を作り直す（手で直した日はそのまま）。
function err(e: { message: string } | null): string | null {
  return e ? e.message.replace(/^.*:\s*/, "") : null;
}

export async function loadClosedDaysAction(storeId: string) {
  const supabase = await createClient();
  return load(supabase, storeId, jstDate(-31));
}

export async function addClosedRule(storeId: string, kind: "weekly" | "monthly_nth", weekday: number, nth: number | null, start: string | null, end: string | null) {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("add_store_closed_rule", { p_store: storeId, p_kind: kind, p_weekday: weekday, p_nth: nth, p_start: start || null, p_end: end || null });
  return { ok: !error, error: err(error), months: Number(data ?? 0) };
}

export async function deleteClosedRule(ruleId: string) {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("delete_store_closed_rule", { p_rule: ruleId });
  return { ok: !error, error: err(error), months: Number(data ?? 0) };
}

// kind：closed＝その日だけ休み／open＝定休日だけど営業／null＝決まりを消す
export async function setClosedDate(storeId: string, date: string, kind: "closed" | "open" | null) {
  const supabase = await createClient();
  const { error } = await supabase.rpc("set_store_closed_date", { p_store: storeId, p_date: date, p_kind: kind });
  return { ok: !error, error: err(error) };
}
