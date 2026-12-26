"use server";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { parsePlPaste, pasteValuesToSave } from "@/lib/pl";
import { monthStart } from "@/lib/store-page";

function err(e: { message: string } | null): string | null {
  return e ? e.message.replace(/^.*:\s*/, "") : null;
}

// 予算（本部）
export async function saveBudget(storeId: string, month: string, sales: number | null, profit: number | null, costRate: number | null, guests: number | null) {
  const supabase = await createClient();
  const { error } = await supabase.rpc("set_store_budget", {
    p_store: storeId, p_month: monthStart(month), p_sales: sales, p_profit: profit, p_cost_rate: costRate, p_guests: guests,
  });
  return { ok: !error, error: err(error) };
}

// 目標売上（店長）
export async function saveTarget(storeId: string, month: string, target: number | null) {
  const supabase = await createClient();
  const { error } = await supabase.rpc("set_store_target", { p_store: storeId, p_month: monthStart(month), p_target: target });
  return { ok: !error, error: err(error) };
}

// 曜日の重み
export async function saveWeekday(storeId: string, weekday: number, weight: number) {
  const supabase = await createClient();
  const { error } = await supabase.rpc("set_budget_weekday", { p_store: storeId, p_weekday: weekday, p_weight: weight });
  return { ok: !error, error: err(error) };
}

// 日別の手直し（予算=本部 / 目標=店長）。休みは closed=true。保存すると同じ月の自動の日が割り振り直される。
export async function saveDaily(kind: "budget" | "target", storeId: string, date: string, amount: number | null, closed: boolean) {
  const supabase = await createClient();
  const fn = kind === "budget" ? "set_budget_day" : "set_target_day";
  const { error } = await supabase.rpc(fn, { p_store: storeId, p_date: date, p_amount: amount, p_closed: closed });
  return { ok: !error, error: err(error) };
}

// 日別を自動にもどす（1日）
export async function resetDaily(kind: "budget" | "target", storeId: string, date: string) {
  const supabase = await createClient();
  const fn = kind === "budget" ? "reset_budget_day" : "reset_target_day";
  const { error } = await supabase.rpc(fn, { p_store: storeId, p_date: date });
  return { ok: !error, error: err(error) };
}

// 月の手直し・休みを全部やめて自動にもどす
export async function resetDailyMonth(kind: "budget" | "target", storeId: string, month: string) {
  const supabase = await createClient();
  const fn = kind === "budget" ? "reset_budget_month" : "reset_target_month";
  const { error } = await supabase.rpc(fn, { p_store: storeId, p_month: monthStart(month) });
  return { ok: !error, error: err(error) };
}

// PL：Excel貼り付けを「サーバー側で解析し直して」保存（会社の「読みかえの表」も使う）
export async function savePlPaste(storeId: string, month: string, rawText: string, status: "draft" | "confirmed") {
  const supabase = await createClient();
  const { data: aliases } = await supabase.from("pl_account_alias").select("alias, account_key");
  const parsed = parsePlPaste(rawText, undefined, (aliases ?? []) as { alias: string; account_key: string }[]);
  const lines: { key: string; amount: number | string | null }[] = pasteValuesToSave(parsed.matched);

  // ダイニーに1日でもあればダイニー優先。無い月だけExcelの売上/客数を上書き値に。
  const ms = monthStart(month);
  const me2 = new Date(new Date(ms + "T00:00:00Z").getTime() + 32 * 86400000).toISOString().slice(0, 7) + "-01";
  const { data: sd } = await supabase.from("store_daily_sales").select("net_sales, guests").eq("store_id", storeId).gte("business_date", ms).lt("business_date", me2);
  const diniiDays = (sd ?? []).length;
  if (diniiDays === 0) {
    if (parsed.matched["sales"] != null) lines.push({ key: "sales_override", amount: parsed.matched["sales"] });
    if (parsed.matched["guests"] != null) lines.push({ key: "guests_override", amount: parsed.matched["guests"] });
  }
  // まとめて書いた電気・ガス・水道は、分けた3つを空にする（二重にしない）
  if (parsed.matched["utilities"] != null) for (const k of ["electricity", "gas", "water"]) if (parsed.matched[k] == null) lines.push({ key: k, amount: null });

  const { error } = await supabase.rpc("pl_save_lines", { p_store: storeId, p_month: ms, p_lines: lines, p_via: "paste" });
  let error2: { message: string } | null = null;
  if (!error && status === "confirmed") error2 = (await supabase.rpc("set_pl_status", { p_store: storeId, p_month: ms, p_status: "confirmed" })).error;
  if (!error) {
    await supabase.rpc("log_pl_import", {
      p_store: storeId, p_month: ms, p_matched: lines.length,
      p_unmatched: parsed.unmatched, p_warnings: [],
    });
  }
  return { ok: !error && !error2, error: err(error ?? error2), matched: lines.length, unmatched: parsed.unmatched };
}

// PL：手入力の下書き保存（変わった科目だけ）。amount が null なら消す。key は科目、または sales_override/guests_override/sales_source。
export async function savePlLines(storeId: string, month: string, lines: { key: string; amount: number | string | null }[]) {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("pl_save_lines", { p_store: storeId, p_month: monthStart(month), p_lines: lines, p_via: "manual" });
  return { ok: !error, error: err(error), changed: (data as { changed?: number } | null)?.changed ?? 0 };
}

// PL：前の月をまるごとコピー（売上・客数・在庫はコピーしない）
export async function copyPlPrevMonth(storeId: string, month: string) {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("pl_copy_prev_month", { p_store: storeId, p_month: monthStart(month) });
  return { ok: !error, error: err(error), copied: (data as { copied?: number } | null)?.copied ?? 0 };
}

export async function setPlStatus(storeId: string, month: string, status: "draft" | "confirmed") {
  const supabase = await createClient();
  const { error } = await supabase.rpc("set_pl_status", { p_store: storeId, p_month: monthStart(month), p_status: status });
  return { ok: !error, error: err(error) };
}

// PL：入力を任せる／やめる（本部）
export async function setPlDelegate(personId: string, on: boolean) {
  const supabase = await createClient();
  const { error } = await supabase.rpc("set_pl_entry_delegate", { p_person: personId, p_on: on });
  revalidatePath("/pl/delegates");
  return { ok: !error, error: err(error) };
}

// PL：科目の読みかえを足す・外す（本部）
export async function savePlAlias(alias: string, key: string, note: string | null) {
  const supabase = await createClient();
  const { error } = await supabase.rpc("set_pl_alias", { p_alias: alias, p_key: key, p_note: note });
  revalidatePath("/pl/aliases");
  return { ok: !error, error: err(error) };
}
export async function removePlAlias(id: string) {
  const supabase = await createClient();
  const { error } = await supabase.rpc("remove_pl_alias", { p_id: id });
  revalidatePath("/pl/aliases");
  return { ok: !error, error: err(error) };
}

// ミーティングシートを保存（自動の数字 metrics も一緒に残す。参加者は使わない）
export async function saveMeeting(input: {
  id: string | null; typeId: string; storeId: string; title: string; heldAt: string;
  status: "draft" | "final"; answers: Record<string, string>; decisions: string; metrics?: Record<string, unknown>;
}) {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("save_meeting_note", {
    p_id: input.id, p_type: input.typeId, p_store: input.storeId, p_dept: null,
    p_title: input.title, p_held_at: input.heldAt, p_status: input.status,
    p_answers: input.answers, p_decisions: input.decisions, p_participants: [], p_metrics: input.metrics ?? {},
  });
  return { ok: !error, error: err(error), id: data as string | null };
}

// ミーティングの「やること」→店舗タスク（担当・期限つき）。ミーティングを書ける人が作れる。
export async function addMeetingTodo(meetingId: string, text: string, assignee: string | null, due: string | null) {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("add_meeting_todo", {
    p_note: meetingId, p_text: text, p_assignee: assignee || null, p_due: due || null,
  });
  return { ok: !error, error: err(error), id: data as string | null };
}

// シートにコメント（本部・SV・マネージャー）→書いた人に通知
export async function addMeetingComment(meetingId: string, body: string) {
  const supabase = await createClient();
  const { error } = await supabase.rpc("add_meeting_comment", { p_note: meetingId, p_body: body });
  return { ok: !error, error: err(error) };
}

// 既定のひな形に入れ直す（本部）
export async function resetMeetingTemplates() {
  const supabase = await createClient();
  const { error } = await supabase.rpc("reset_meeting_templates");
  return { ok: !error, error: err(error) };
}

// アルバイトを退職にする（店長以上）。未来日は退職予定。
export async function resignPart(input: {
  personId: string; storeId: string; leftOn: string; reason: string; note: string | null;
}) {
  const supabase = await createClient();
  const { error } = await supabase.rpc("resign_part_person", {
    p_person: input.personId, p_store: input.storeId, p_left_on: input.leftOn,
    p_reason: input.reason, p_note: input.note || null,
  });
  if (!error) { revalidatePath(`/people/person/${input.personId}`); revalidatePath("/people"); }
  return { ok: !error, error: err(error) };
}

// 社員を退職にする（本部だけ）。店舗の縛りなし。未来日は退職予定。
export async function resignStaff(input: {
  personId: string; leftOn: string; reason: string; note: string | null;
}) {
  const supabase = await createClient();
  const { error } = await supabase.rpc("resign_staff_person", {
    p_person: input.personId, p_left_on: input.leftOn, p_reason: input.reason, p_note: input.note || null,
  });
  if (!error) { revalidatePath(`/people/person/${input.personId}`); revalidatePath("/people"); }
  return { ok: !error, error: err(error) };
}

// 登録前の人を削除（本部だけ）。データがあれば関数側で断られる。
export async function deletePerson(personId: string) {
  const supabase = await createClient();
  const { error } = await supabase.rpc("delete_unregistered_person", { p_person: personId });
  // 消えたら人材一覧とその人のページのキャッシュを捨てる（一覧に残らないように）。
  if (!error) { revalidatePath("/people"); revalidatePath(`/people/person/${personId}`); }
  return { ok: !error, error: err(error) };
}

// 退職を取り消す（本部だけ）
export async function cancelResign(personId: string) {
  const supabase = await createClient();
  const { error } = await supabase.rpc("cancel_resignation", { p_person: personId });
  if (!error) { revalidatePath(`/people/person/${personId}`); revalidatePath("/people"); }
  return { ok: !error, error: err(error) };
}

// アルバイトの所属を変える／予約する（店長以上・自店/先の店）。今日=即・未来=予約。keep＝前店の組みずみシフトを残す(ヘルプ)/消す。
export async function transferPart(input: { personId: string; toStore: string; effectiveOn: string; reason: string | null; today: string; keep?: boolean }) {
  const supabase = await createClient();
  const now = input.effectiveOn <= input.today;
  const { error } = now
    ? await supabase.rpc("part_transfer_now", { p_person: input.personId, p_to_store: input.toStore, p_reason: input.reason || null, p_keep: input.keep ?? false })
    : await supabase.rpc("part_transfer_reserve", { p_person: input.personId, p_to_store: input.toStore, p_effective_on: input.effectiveOn, p_reason: input.reason || null, p_keep: input.keep ?? false });
  if (!error) { revalidatePath("/store"); revalidatePath(`/people/person/${input.personId}`); revalidatePath("/people"); }
  return { ok: !error, error: err(error) };
}

// 前の店で、移る日以降に組んだ店舗勤務シフトの日数（確認モーダル用）
export async function transferFloorShiftDays(personId: string, fromStore: string, effectiveOn: string) {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("transfer_floor_shift_days", { p_person: personId, p_from: fromStore, p_eff: effectiveOn });
  return { ok: !error, days: (data as number | null) ?? 0 };
}

// 所属変更の予約を取り消す（店長以上）
export async function transferPartCancel(reservationId: string) {
  const supabase = await createClient();
  const { error } = await supabase.rpc("part_transfer_cancel", { p_reservation: reservationId });
  if (!error) revalidatePath("/store");
  return { ok: !error, error: err(error) };
}

// 移れる店の一覧（同じ会社・準備中も可。退職や所属の変更ができる人だけ呼べる）
export async function transferStores(storeId: string) {
  const supabase = await createClient();
  const { data: cur } = await supabase.from("stores").select("company_id").eq("id", storeId).maybeSingle();
  const companyId = (cur?.company_id as string | undefined) ?? null;
  if (!companyId) return { ok: false as const, error: "店が見つかりません", stores: [] as { id: string; name: string }[] };
  const { data, error } = await supabase.from("stores").select("id, name").eq("company_id", companyId).neq("id", storeId).neq("status", "closed").order("name");
  return { ok: !error, error: err(error), stores: ((data ?? []) as { id: string; name: string }[]) };
}

// 店舗を追加（本部だけ）。採用の店舗選択には stores を見るので自動で出る。
export async function addStore(input: { name: string; area: string; operation: "direct" | "fc"; status: "preparing" | "open" }) {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("add_store", {
    p_name: input.name, p_area: input.area || null, p_operation: input.operation, p_status: input.status,
  });
  if (!error) revalidatePath("/store");
  return { ok: !error, error: err(error), id: (data as string) ?? null };
}
