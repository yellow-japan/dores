"use server";
import { createClient } from "@/lib/supabase/server";
import type { LaborLine } from "@/lib/labor";

function err(e: { message: string } | null): string | null {
  return e ? e.message.replace(/^.*:\s*/, "") : null;
}

// シフトを保存（計算して store_labor_daily にも反映）
export async function saveLaborPlan(input: {
  storeId: string; date: string; lines: LaborLine[]; inputMethod: "manual" | "rakushifu_paste" | "dores_shift";
  helpOut?: unknown[]; salesMode: "target" | "budget" | "recent" | "actual" | "manual"; manualSales: number | null;
}) {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("save_labor_plan", {
    p_store: input.storeId, p_date: input.date, p_lines: input.lines, p_input_method: input.inputMethod,
    p_help_out: input.helpOut ?? [], p_sales_mode: input.salesMode, p_manual_sales: input.manualSales,
  });
  return { ok: !error, error: err(error), result: data };
}

// らくしふ複数日：貼り付けた全部の日をまとめて登録（各日 save_labor_plan。印のヘルプも各日反映）
export async function saveLaborPlanMany(input: {
  storeId: string; days: { date: string; lines: LaborLine[]; help?: unknown[] }[];
}) {
  const supabase = await createClient();
  let okN = 0; let failN = 0; let firstError: string | null = null;
  for (const d of input.days) {
    const { error } = await supabase.rpc("save_labor_plan", {
      p_store: input.storeId, p_date: d.date, p_lines: d.lines, p_input_method: "rakushifu_paste",
      p_help_out: d.help ?? [], p_sales_mode: "target", p_manual_sales: null,
    });
    if (error) { failN++; if (!firstError) firstError = err(error); } else okN++;
  }
  return { ok: failN === 0, okN, failN, error: firstError };
}

// 会社の「らくしふの印 → 店」対応（本部だけ）。storeId=null は「店ではない」（外すだけ）。
export async function setLaborRkMarker(input: { key: string; marker: string; storeId: string | null }) {
  const supabase = await createClient();
  const { error } = await supabase.rpc("set_labor_rk_marker", { p_key: input.key, p_marker: input.marker, p_store: input.storeId });
  return { ok: !error, error: err(error) };
}
export async function deleteLaborRkMarker(input: { key: string }) {
  const supabase = await createClient();
  const { error } = await supabase.rpc("delete_labor_rk_marker", { p_key: input.key });
  return { ok: !error, error: err(error) };
}
// 店の「外す言葉」（印にこの語が入っていたら外す。本部だけ）
export async function setLaborExcludeWords(input: { storeId: string; words: string[] }) {
  const supabase = await createClient();
  const { error } = await supabase.rpc("set_labor_exclude_words", { p_store: input.storeId, p_words: input.words });
  return { ok: !error, error: err(error) };
}
// 店の「種類の言葉」（印がこの語なら、その仕事の種類で取り込む。本部だけ）
export async function setLaborWorkWords(input: { storeId: string; words: { meeting: string[]; recruit: string[]; conference: string[] } }) {
  const supabase = await createClient();
  const { error } = await supabase.rpc("set_labor_work_words", { p_store: input.storeId, p_words: input.words });
  return { ok: !error, error: err(error) };
}

// 時給（履歴）を足す/直す（本部だけ）
export async function setLaborWage(input: { storeId: string; effective: string; weekday: number; weekend: number }) {
  const supabase = await createClient();
  const { error } = await supabase.rpc("set_labor_wage", { p_store: input.storeId, p_effective: input.effective, p_weekday: input.weekday, p_weekend: input.weekend });
  return { ok: !error, error: err(error) };
}
// 時給を全店まとめて登録（本部だけ）
export async function setLaborWageAll(input: { effective: string; weekday: number; weekend: number }) {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("set_labor_wage_all", { p_effective: input.effective, p_weekday: input.weekday, p_weekend: input.weekend });
  return { ok: !error, error: err(error), count: typeof data === "number" ? data : null };
}
// 時給を消す（本部だけ・未来の開始日のみ）
export async function deleteLaborWage(input: { storeId: string; effective: string }) {
  const supabase = await createClient();
  const { error } = await supabase.rpc("delete_labor_wage", { p_store: input.storeId, p_effective: input.effective });
  return { ok: !error, error: err(error) };
}

// タイミーの時給・手数料率（履歴）を足す/直す（本部だけ）。fee は率（0.30=30%）。
export async function setLaborTimee(input: { storeId: string; effective: string; hourly: number; fee: number }) {
  const supabase = await createClient();
  const { error } = await supabase.rpc("set_labor_timee", { p_store: input.storeId, p_effective: input.effective, p_hourly: input.hourly, p_fee: input.fee });
  return { ok: !error, error: err(error) };
}
export async function setLaborTimeeAll(input: { effective: string; hourly: number; fee: number }) {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("set_labor_timee_all", { p_effective: input.effective, p_hourly: input.hourly, p_fee: input.fee });
  return { ok: !error, error: err(error), count: typeof data === "number" ? data : null };
}
export async function deleteLaborTimee(input: { storeId: string; effective: string }) {
  const supabase = await createClient();
  const { error } = await supabase.rpc("delete_labor_timee", { p_store: input.storeId, p_effective: input.effective });
  return { ok: !error, error: err(error) };
}

// 店の設定を保存（店長以上・SV・本部）
export async function setLaborSetting(input: {
  storeId: string; wd: number; we: number; night: number; staffMonthly: number | null; staffCount: number | null;
  staffCoef: number; partCoef: number; breakH: number; breakMin: number; open: number; close: number; bizDays: number;
}) {
  const supabase = await createClient();
  const { error } = await supabase.rpc("set_labor_store_setting", {
    p_store: input.storeId, p_wd: input.wd, p_we: input.we, p_night: input.night,
    p_staff_monthly: input.staffMonthly, p_staff_count: input.staffCount, p_staff_coef: input.staffCoef, p_part_coef: input.partCoef,
    p_break_h: input.breakH, p_break_min: input.breakMin, p_open: input.open, p_close: input.close, p_biz_days: input.bizDays,
  });
  return { ok: !error, error: err(error) };
}

// ヘルプ1件を足す/直す（出す店・もらう店のどちらからでも）。segments=[{start,end}]。
export async function laborHelpUpsert(input: { id: string | null; date: string; from: string; to: string; personId: string | null; name: string; kind: "part" | "staff" | "timee"; segments: { start: number; end: number }[]; source: string; actorStore: string }) {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("labor_help_upsert", {
    p_id: input.id, p_date: input.date, p_from: input.from, p_to: input.to, p_person: input.personId,
    p_name: input.name, p_kind: input.kind, p_segments: input.segments, p_source: input.source, p_actor_store: input.actorStore,
  });
  return { ok: !error, error: err(error), id: (data as string) ?? null };
}
export async function laborHelpDelete(input: { id: string; actorStore: string }) {
  const supabase = await createClient();
  const { error } = await supabase.rpc("labor_help_delete", { p_id: input.id, p_actor_store: input.actorStore });
  return { ok: !error, error: err(error) };
}
// ヘルプの人の候補（相手店の在籍者のニックネーム・区分・所属店だけ）
export async function helpCandidates(storeId: string) {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("help_candidates", { p_store: storeId });
  return { ok: !error, error: err(error), rows: ((data ?? []) as { person_id: string; name: string; kind: string }[]) };
}
