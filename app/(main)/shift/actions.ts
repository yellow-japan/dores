"use server";
import { createClient } from "@/lib/supabase/server";
import { shiftPeriodFor } from "@/lib/shifts";
const err = (e: { message: string } | null) => (e ? e.message.replace(/^.*:\s*/, "") : null);
const days = (from: string, to: string) => { const out: string[] = []; const a = new Date(from + "T00:00:00Z"), b = new Date(to + "T00:00:00Z"); for (const d = new Date(a); d <= b; d.setUTCDate(d.getUTCDate() + 1)) out.push(d.toISOString().slice(0, 10)); return out; };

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
// 前回（1つ前の半月）の希望を、同じ並び順でこの半月にコピー（すでに入っている日は上書きしない）
export async function shiftCopyPrev(i: { store: string; personId: string; periodStart: string; periodEnd: string }) {
  const sb = await createClient();
  const d = new Date(i.periodStart + "T00:00:00Z"); d.setUTCDate(d.getUTCDate() - 1);
  const prev = shiftPeriodFor(d.toISOString().slice(0, 10));
  const [{ data: prevReqs }, { data: curReqs }] = await Promise.all([
    sb.from("shift_requests").select("business_date, start_min, end_min, memo").eq("person_id", i.personId).gte("business_date", prev.start).lte("business_date", prev.end),
    sb.from("shift_requests").select("business_date").eq("person_id", i.personId).gte("business_date", i.periodStart).lte("business_date", i.periodEnd),
  ]);
  const target = days(i.periodStart, i.periodEnd);
  const taken = new Set(((curReqs ?? []) as { business_date: string }[]).map((r) => r.business_date.slice(0, 10)));
  const prevSorted = ((prevReqs ?? []) as { business_date: string; start_min: number; end_min: number; memo: string | null }[]).slice().sort((a, b) => a.business_date.localeCompare(b.business_date));
  const prev0 = new Date(prev.start + "T00:00:00Z").getTime();
  let n = 0; const failed: string[] = [];
  for (const pr of prevSorted) {
    const off = Math.round((new Date(pr.business_date.slice(0, 10) + "T00:00:00Z").getTime() - prev0) / 86400000);
    const tgt = target[off];
    if (!tgt || taken.has(tgt)) continue;
    // その日の提出先の店に入れる（予約で途中から別の店になる人に対応）
    const { data: sid } = await sb.rpc("shift_submit_store", { p_person: i.personId, p_date: tgt });
    const { error } = await sb.rpc("shift_request_upsert", { p_store: (sid as string | null) ?? i.store, p_date: tgt, p_person: i.personId, p_start: pr.start_min, p_end: pr.end_min, p_memo: pr.memo, p_help_ok: false, p_help_stores: [] });
    if (!error) { n++; taken.add(tgt); } else failed.push(tgt);
  }
  return { ok: true as const, n, failed };
}

// 同じ時間を、まだ入れていない日にまとめて入れる（日ごとにその日の提出先の店へ）
export async function shiftBulkFill(i: { store: string; personId: string; dates: string[]; start: number; end: number }) {
  const sb = await createClient();
  let n = 0; const failed: string[] = [];
  for (const date of i.dates) {
    const { data: sid } = await sb.rpc("shift_submit_store", { p_person: i.personId, p_date: date });
    const { error } = await sb.rpc("shift_request_upsert", { p_store: (sid as string | null) ?? i.store, p_date: date, p_person: i.personId, p_start: i.start, p_end: i.end, p_memo: null, p_help_ok: false, p_help_stores: [] });
    if (!error) n++; else failed.push(date);
  }
  return { ok: true as const, n, failed };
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
// 店長：出勤のお願いを送る（返り値は group_id）
export async function shiftAskSend(i: { store: string; date: string; start: number; end: number; message: string; persons: string[] }) {
  const sb = await createClient();
  const { data, error } = await sb.rpc("shift_ask_send", { p_store: i.store, p_date: i.date, p_start: i.start, p_end: i.end, p_message: i.message || null, p_persons: i.persons });
  return { ok: !error, error: err(error), group: (data as string | null) ?? null, n: i.persons.length };
}
// 1人決まったら、同じお願いのほかの人を「もう決まりました」に
export async function shiftAskCloseSiblings(i: { id: string }) {
  const sb = await createClient();
  const { error } = await sb.rpc("shift_ask_close_siblings", { p_id: i.id });
  return { ok: !error, error: err(error) };
}
// A: 提出する／今回は入れる日なし
export async function shiftSubmit(i: { store: string; date: string }) {
  const sb = await createClient();
  const { error } = await sb.rpc("shift_submit", { p_store: i.store, p_date: i.date });
  return { ok: !error, error: err(error) };
}
export async function shiftSubmitNone(i: { store: string; date: string }) {
  const sb = await createClient();
  const { error } = await sb.rpc("shift_submit_none", { p_store: i.store, p_date: i.date });
  return { ok: !error, error: err(error) };
}
// B: アルバイトの提出の時間ルール（会社ごと・本部だけ）
export async function setShiftCompanyRule(i: { on: boolean; starts: number[]; end: number }) {
  const sb = await createClient();
  const { error } = await sb.rpc("set_shift_company_rule", { p_on: i.on, p_starts: i.starts, p_end: i.end });
  return { ok: !error, error: err(error) };
}
// E: 日ごとの必要人数の上書き
export async function setShiftNeedOverride(i: { store: string; date: string; slot: "lunch" | "dinner"; count: number | null; reason: string }) {
  const sb = await createClient();
  const { error } = await sb.rpc("set_shift_need_override", { p_store: i.store, p_date: i.date, p_slot: i.slot, p_count: i.count, p_reason: i.reason || null });
  return { ok: !error, error: err(error) };
}
// F: この時間だけでも募集
export async function shiftWantCreate(i: { store: string; date: string; start: number; end: number; count: number; message: string }) {
  const sb = await createClient();
  const { data, error } = await sb.rpc("shift_want_create", { p_store: i.store, p_date: i.date, p_start: i.start, p_end: i.end, p_count: i.count, p_message: i.message || null });
  return { ok: !error, error: err(error), id: (data as string | null) ?? null };
}
export async function shiftWantApply(i: { want: string }) {
  const sb = await createClient();
  const { error } = await sb.rpc("shift_want_apply", { p_want: i.want });
  return { ok: !error, error: err(error) };
}
export async function shiftWantClose(i: { want: string; status: "filled" | "closed" | "open" }) {
  const sb = await createClient();
  const { error } = await sb.rpc("shift_want_close", { p_want: i.want, p_status: i.status });
  return { ok: !error, error: err(error) };
}
// 店長：1人・1日のブロック（時間×店×種類）をまとめて保存（③のマス・④）
export async function shiftSavePersonDay(i: { store: string; date: string; person: string; blocks: { start: number; end: number; store_id: string; work: string; memo?: string; by_request?: boolean }[] }) {
  const sb = await createClient();
  const { error } = await sb.rpc("shift_save_person_day", { p_store: i.store, p_date: i.date, p_person: i.person, p_blocks: i.blocks });
  return { ok: !error, error: err(error) };
}
// 店長：まとめて登録（③の表でマスを複数えらんで一度に）。mode set/request/clear
export async function shiftSaveBulk(i: { store: string; cells: { person: string; date: string }[]; blocks: { start: number; end: number; store_id: string; work: string; memo?: string }[]; mode: "set" | "request" | "clear" }) {
  const sb = await createClient();
  const { data, error } = await sb.rpc("shift_save_bulk", { p_store: i.store, p_cells: i.cells, p_blocks: i.blocks, p_mode: i.mode });
  const r = (data ?? {}) as { done?: number; blocked?: number; skipped?: number };
  return { ok: !error, error: err(error), done: r.done ?? 0, blocked: r.blocked ?? 0, skipped: r.skipped ?? 0 };
}
// 店長：この日のメモ（お店ぜんたい）
export async function setShiftDayNote(i: { store: string; date: string; note: string }) {
  const sb = await createClient();
  const { error } = await sb.rpc("set_shift_day_note", { p_store: i.store, p_date: i.date, p_note: i.note });
  return { ok: !error, error: err(error) };
}
// 本部：仕事の種類を足す/直す
export async function setShiftWorkType(i: { key: string; label: string; color: string; countsSph: boolean; countsLabor: boolean; sort: number; hidden: boolean }) {
  const sb = await createClient();
  const { error } = await sb.rpc("set_shift_work_type", { p_key: i.key, p_label: i.label, p_color: i.color, p_counts_sph: i.countsSph, p_counts_labor: i.countsLabor, p_sort: i.sort, p_hidden: i.hidden });
  return { ok: !error, error: err(error) };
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
// 店長：代わり候補を並べる
export async function shiftCoverCandidates(i: { store: string; date: string; start: number; end: number }) {
  const sb = await createClient();
  const { data, error } = await sb.rpc("shift_cover_candidates", { p_store: i.store, p_date: i.date, p_start: i.start, p_end: i.end });
  return { ok: !error, error: err(error), rows: (data ?? []) as { person_id: string; name: string; rank: number; month_count: number; week_hours: number; under18: boolean }[] };
}
// 店長：半月の締切を変える（公開前だけ）
export async function shiftSetDeadline(i: { period: string; date: string }) {
  const sb = await createClient();
  const { error } = await sb.rpc("shift_period_set_deadline", { p_period: i.period, p_date: i.date });
  return { ok: !error, error: err(error) };
}
// 店長：半月の期間を作る（その日の半月。無ければ作る）
export async function shiftEnsurePeriod(i: { store: string; date: string }) {
  const sb = await createClient();
  const { error } = await sb.rpc("shift_period_ensure", { p_store: i.store, p_date: i.date });
  return { ok: !error, error: err(error) };
}
// 店長：公開前チェック
export async function shiftPublishCheck(i: { period: string }) {
  const sb = await createClient();
  const { data, error } = await sb.rpc("shift_publish_check", { p_period: i.period });
  return { ok: !error, error: err(error), rows: (data ?? []) as { kind: string; business_date: string | null; detail: string }[] };
}
// 店の設定（時間帯・締切・シフト機能ON）
// use/useTc は省略すると「今のまま」（必要人数・時間帯の保存で消さない）。スイッチを押したときだけ渡す。
export async function setShiftStoreSetting(i: { store: string; ls?: number; le?: number; ds?: number; de?: number; da?: number; db?: number; use?: boolean; useTc?: boolean }) {
  const sb = await createClient();
  const { error } = await sb.rpc("set_shift_store_setting", { p_store: i.store, p_ls: i.ls ?? null, p_le: i.le ?? null, p_ds: i.ds ?? null, p_de: i.de ?? null, p_da: i.da ?? null, p_db: i.db ?? null, p_use: i.use ?? null, p_use_tc: i.useTc ?? null });
  return { ok: !error, error: err(error) };
}
// 店長：名前の並び順を保存
export async function setShiftMemberOrder(i: { store: string; personIds: string[] }) {
  const sb = await createClient();
  const { error } = await sb.rpc("set_shift_member_order", { p_store: i.store, p_person_ids: i.personIds });
  return { ok: !error, error: err(error) };
}
