"use server";
import { createClient } from "@/lib/supabase/server";
const err = (e: { message: string } | null) => (e ? e.message.replace(/^.*:\s*/, "") : null);

// 本人（またはアルバイト本人の店長）が希望を入れる/直す
export async function shiftRequestUpsert(i: { store: string; date: string; person: string; start: number; end: number; memo: string; helpOk: boolean; helpStores: string[] }) {
  const sb = await createClient();
  const { error } = await sb.rpc("shift_request_upsert", { p_store: i.store, p_date: i.date, p_person: i.person, p_start: i.start, p_end: i.end, p_memo: i.memo || null, p_help_ok: i.helpOk, p_help_stores: i.helpStores });
  return { ok: !error, error: err(error) };
}
export async function shiftRequestDelete(i: { store: string; date: string; person: string }) {
  const sb = await createClient();
  const { error } = await sb.rpc("shift_request_delete", { p_store: i.store, p_date: i.date, p_person: i.person });
  return { ok: !error, error: err(error) };
}
// 社員の休み希望（押す＝設定・同じ日で取り消し・半月1日）
export async function shiftDayOffSet(i: { store: string; date: string }) {
  const sb = await createClient();
  const { error } = await sb.rpc("shift_day_off_set", { p_store: i.store, p_date: i.date });
  return { ok: !error, error: err(error) };
}
// 出勤のお願いに返事
export async function shiftAskReply(i: { id: string; yes: boolean }) {
  const sb = await createClient();
  const { error } = await sb.rpc("shift_ask_reply", { p_id: i.id, p_yes: i.yes });
  return { ok: !error, error: err(error) };
}
// 店長：必要人数
export async function setShiftNeed(i: { store: string; dow: "weekday" | "holiday"; slot: "lunch" | "dinner"; count: number }) {
  const sb = await createClient();
  const { error } = await sb.rpc("set_shift_need", { p_store: i.store, p_dow: i.dow, p_slot: i.slot, p_count: i.count });
  return { ok: !error, error: err(error) };
}
// 店長：出勤のお願いを送る
export async function shiftAskSend(i: { store: string; date: string; start: number; end: number; message: string; persons: string[] }) {
  const sb = await createClient();
  const { data, error } = await sb.rpc("shift_ask_send", { p_store: i.store, p_date: i.date, p_start: i.start, p_end: i.end, p_message: i.message || null, p_persons: i.persons });
  return { ok: !error, error: err(error), n: typeof data === "number" ? data : 0 };
}
// 店長：1日分のシフトを保存（③④の作成画面から）
export async function shiftSaveDay(i: { store: string; date: string; rows: unknown[] }) {
  const sb = await createClient();
  const { error } = await sb.rpc("shift_save_day", { p_store: i.store, p_date: i.date, p_rows: i.rows });
  return { ok: !error, error: err(error) };
}
// 店長：公開
export async function shiftPublish(i: { period: string }) {
  const sb = await createClient();
  const { error } = await sb.rpc("shift_publish", { p_period: i.period });
  return { ok: !error, error: err(error) };
}
// 店の設定（時間帯・締切・シフト機能ON）
export async function setShiftStoreSetting(i: { store: string; ls: number; le: number; ds: number; de: number; da: number; db: number; use: boolean }) {
  const sb = await createClient();
  const { error } = await sb.rpc("set_shift_store_setting", { p_store: i.store, p_ls: i.ls, p_le: i.le, p_ds: i.ds, p_de: i.de, p_da: i.da, p_db: i.db, p_use: i.use });
  return { ok: !error, error: err(error) };
}
