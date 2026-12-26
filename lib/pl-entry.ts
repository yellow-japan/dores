// PL の手入力画面（/store/pl）と入力状況（/pl/entry）のための、純粋な定義とヘルパー。
import { parseNumberCell } from "@/lib/pl";

// pl_entry_load の返り値
export type PlEntryLoad = {
  store: { id: string; name: string; operation_type: string };
  month: string;
  days_in_month: number;
  statement: { status: "draft" | "confirmed"; sales_override: number | null; guests_override: number | null; sales_source: "auto" | "manual" | null; updated_at: string; confirmed_at: string | null } | null;
  lines: Record<string, { amount: number; via: "manual" | "paste" | "copy" | "auto" }>;
  prev_exists: boolean;
  prev_lines: Record<string, number>;
  daily: { days: number; sales: number | null; guests: number | null };
  labor: { plan_hours: number | null; actual_hours: number | null };
  history: { field: string; old_value: number | null; new_value: number | null; old_text: string | null; new_text: string | null; created_via: string; changed_at: string; changed_by_name: string | null }[];
};

// pl_entry_status の返り値
export type PlEntryStatus = {
  stores: { id: string; name: string; code: string; operation_type: string; status: string; area_id: string | null; area_name: string }[];
  cells: { store_id: string; month: string; status: "draft" | "confirmed" }[];
};

// 入力欄の区分（上から）。分け方を選べる科目はモードで出し分ける。
export const SECTION_TITLES = ["売上・客数", "原価", "人件費", "販管費", "指標"] as const;
export type SectionTitle = (typeof SECTION_TITLES)[number];

export const LABOR_FIELDS = ["salary", "help_adjust", "parttime_wage", "timee"];
export const SGA_FIELDS_BEFORE_UTIL = ["transport", "advertising", "recruiting_cost"];
export const UTIL_SPLIT = ["electricity", "gas", "water"];
export const SGA_FIELDS_AFTER_UTIL = [
  "legal_welfare", "welfare", "depreciation", "rent", "repair", "sanitation", "communication",
  "supplies", "tax_insurance", "fee", "royalty", "hq_fee", "voucher", "other", "rd",
];
export const PURCHASE_SPLIT = ["food_purchase", "drink_purchase"];
export const INVENTORY_SPLIT = ["food_inventory", "drink_inventory"];
export const INDICATOR_FIELDS = ["labor_hours", "business_days"];

// 固定費（前の月の値をはじめから入れておく）
export const FIXED_KEYS = new Set(["salary", "depreciation", "rent", "sanitation", "communication", "royalty", "hq_fee"]);

// 入力の文字 → 数（カンマ・円・▲△- を読む）。空なら null、読めなければ NaN。
export function parseInput(raw: string | undefined | null): number | null {
  if (raw == null) return null;
  const s = String(raw).trim();
  if (s === "") return null;
  const p = parseNumberCell(s);
  if (!p) return NaN;
  return p.isRate ? p.value * 100 : p.value;
}

// 数 → 入力欄の文字（カンマつき・マイナスは -）
export function formatInput(n: number | null | undefined, decimals = 0): string {
  if (n == null || Number.isNaN(n)) return "";
  return n.toLocaleString("ja-JP", { maximumFractionDigits: decimals });
}

// 月の文字
export const ymLabel = (m: string) => `${Number(m.slice(0, 4))}年${Number(m.slice(5, 7))}月`;
export function monthShiftYm(ms: string, n: number): string {
  const d = new Date(ms.slice(0, 7) + "-01T00:00:00Z");
  d.setUTCMonth(d.getUTCMonth() + n);
  return d.toISOString().slice(0, 7);
}
// from〜to の月（YYYY-MM-01）の並び
export function monthsBetween(from: string, to: string): string[] {
  const out: string[] = [];
  let m = from.slice(0, 7);
  const end = to.slice(0, 7);
  while (m <= end && out.length < 120) { out.push(m + "-01"); m = monthShiftYm(m, 1); }
  return out;
}

// PL を入れ始める月（過去の分はここから）
export const PL_ENTRY_FIRST_MONTH = "2025-12-01";

// 変更の記録の「どう入れたか」
export const VIA_LABEL: Record<string, string> = { manual: "手入力", paste: "貼り付け", copy: "コピー", auto: "自動" };
