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
