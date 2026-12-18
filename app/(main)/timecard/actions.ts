"use server";
import { createClient } from "@/lib/supabase/server";
const err = (e: { message: string } | null) => (e ? e.message.replace(/^.*:\s*/, "") : null);

// 端末を登録して鍵を1回だけ返す（店長以上）
export async function registerDevice(i: { store: string; label: string }) {
  const sb = await createClient();
  const { data, error } = await sb.rpc("register_timecard_device", { p_store: i.store, p_label: i.label });
  return { ok: !error, error: err(error), token: typeof data === "string" ? data : null };
}
export async function revokeDevice(i: { id: string }) {
  const sb = await createClient();
  const { error } = await sb.rpc("revoke_timecard_device", { p_id: i.id });
  return { ok: !error, error: err(error) };
}
// 店長が仮の暗証番号を出す
export async function setTempPin(i: { person: string; pin: string }) {
  const sb = await createClient();
  const { error } = await sb.rpc("set_temp_timecard_pin", { p_person: i.person, p_pin: i.pin });
  return { ok: !error, error: err(error) };
}
// 本人が自分の暗証番号を決める
export async function setMyPin(i: { pin: string }) {
  const sb = await createClient();
  const { error } = await sb.rpc("set_my_timecard_pin", { p_pin: i.pin });
  return { ok: !error, error: err(error) };
}
// 店長が1日の出勤・退勤・休憩を直す（ISO文字列で渡す）
export async function fixDay(i: { person: string; date: string; store: string; inAt: string | null; outAt: string | null; breakMin: number; reason: string }) {
  const sb = await createClient();
  const { error } = await sb.rpc("timecard_fix_day", { p_person: i.person, p_date: i.date, p_store: i.store, p_in: i.inAt, p_out: i.outAt, p_break_min: i.breakMin, p_reason: i.reason || null });
  return { ok: !error, error: err(error) };
}
export async function closeMonth(i: { store: string; month: string; close: boolean }) {
  const sb = await createClient();
  const { error } = await sb.rpc("timecard_close_month", { p_store: i.store, p_month: i.month, p_close: i.close });
  return { ok: !error, error: err(error) };
}
// 給与用の書き出し（行を返す。CSV化は画面で）
export async function exportRows(i: { store: string; from: string; to: string }) {
  const sb = await createClient();
  const { data, error } = await sb.rpc("timecard_export", { p_store: i.store, p_from: i.from, p_to: i.to });
  return { ok: !error, error: err(error), rows: (data ?? []) as { employee_code: string; name: string; business_date: string; in_at: string | null; out_at: string | null; break_min: number; work_min: number; night_min: number }[] };
}
