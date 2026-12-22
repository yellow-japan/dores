import { cache } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getActingTenantId } from "@/lib/data";

/**
 * 部品（ウィジェット）→ つながる機能 の対応表。ここ1か所で持つ（指示書 2026-12-02・1回目）。
 * 部品は、つながる機能がその会社で「使える(available)」のときだけ出す。
 * 判定は tenant_features の状態（= DBの feature_available と同じ中身）を使う。
 *
 * 例外（Q1 代表決定 2026-12-02）：
 *   本部・エリア長・店長が使う「人材ページ（名簿・登録リンク・個人ページ）」は本部の道具なので、
 *   people 機能の ON/OFF ではなく“権限”で出す。people 機能の available は、
 *   社員ホームの「わたしの人材力」小窓の出し分けだけに使う（WIDGET.myPeoplePower）。
 */
export const WIDGET = {
  notices: "notices",
  calendar: "calendar",
  myStore: "store_page",
  shift: "shifts",
  task: "tasks",
  dailyReport: "daily_report",
  myPeoplePower: "people",
  skillRadar: "skill_radar",
  quests: "quests",
  interviewSheet: "interview_sheet",
  peopleAnalytics: "people_analytics",
} as const;

export type WidgetKey = keyof typeof WIDGET;

export type FeatureState = "available" | "preparing" | "hidden";

/**
 * 今いる会社（acting tenant）の、機能ごとの状態 Map。
 * RLS で自社（運営なら入っている会社）の行だけ返る。未設定の機能は hidden 扱い。
 */
// cache()：1リクエスト内で何度呼んでも問い合わせは1回だけ（同じ supabase を渡している前提）。
export const featureStates = cache(async (
  supabase: SupabaseClient,
): Promise<Map<string, FeatureState>> => {
  const tid = await getActingTenantId(supabase);
  const map = new Map<string, FeatureState>();
  if (!tid) return map;
  const { data } = await supabase
    .from("tenant_features")
    .select("feature_key, state")
    .eq("tenant_id", tid);
  for (const r of (data ?? []) as { feature_key: string; state: string }[]) {
    map.set(r.feature_key, (r.state as FeatureState) ?? "hidden");
  }
  return map;
});

export function stateOf(states: Map<string, FeatureState>, featureKey: string): FeatureState {
  return states.get(featureKey) ?? "hidden";
}

// その部品を出してよいか（つながる機能が available か）
export function widgetAvailable(states: Map<string, FeatureState>, widget: WidgetKey): boolean {
  return stateOf(states, WIDGET[widget]) === "available";
}

/**
 * 部品ごとの出し分け（指示書 2-6）。features の parent_key / requires_key を読む。
 *  部品が出る条件 ＝ 部品が available かつ 親(store_page)が available かつ 元の機能が available。
 *  出さない部品は、画面に出さず・データも読みに行かない。
 */
export type FeatureMeta = { parent_key: string | null; requires_key: string | null };

export async function featureCatalog(supabase: SupabaseClient): Promise<Map<string, FeatureMeta>> {
  const map = new Map<string, FeatureMeta>();
  const { data } = await supabase.from("features").select("key, parent_key, requires_key");
  for (const r of (data ?? []) as { key: string; parent_key: string | null; requires_key: string | null }[]) {
    map.set(r.key, { parent_key: r.parent_key ?? null, requires_key: r.requires_key ?? null });
  }
  return map;
}

// 元の機能（カンマ区切り）のどれか1つが available か。requires 無しは true。
export function requiresMet(states: Map<string, FeatureState>, requiresKey: string | null | undefined): boolean {
  if (!requiresKey) return true;
  return requiresKey
    .split(",")
    .map((k) => k.trim())
    .filter(Boolean)
    .some((k) => stateOf(states, k) === "available");
}

// その部品を店舗ページに出してよいか（部品 available ＋ 親 available ＋ 元の機能 available）
export function componentAvailable(
  states: Map<string, FeatureState>,
  catalog: Map<string, FeatureMeta>,
  key: string,
): boolean {
  if (stateOf(states, key) !== "available") return false;
  const meta = catalog.get(key);
  if (meta?.parent_key && stateOf(states, meta.parent_key) !== "available") return false;
  if (!requiresMet(states, meta?.requires_key)) return false;
  return true;
}

/**
 * 機能一覧（/apps）で、人の権限により出す／出さない（指示書 2026-12-02）。
 *  all=全員 / staff=社員（アルバイトには出さない） / manager=本部・エリア長・店長だけ
 *  ※ 仮置き。あとで会社・教育制度にあわせて見直す。
 */
export type Audience = "all" | "staff" | "manager";
export const FEATURE_AUDIENCE: Record<string, Audience> = {
  notices: "all",
  calendar: "all",
  shifts: "all",
  quests: "all",
  skill_radar: "all",
  daily_report: "staff",
  tasks: "staff",
  store_page: "staff",
  store_staff_list: "staff",
  store_people_power: "staff",
  labor_sim: "staff",
  pl: "staff",
  meeting_notes: "staff",
  budget_admin: "manager",
  timecard: "staff",
  people: "manager",
  interview_sheet: "manager",
  recruiting: "manager",
  people_analytics: "manager",
};
export function audienceOf(key: string): Audience {
  return FEATURE_AUDIENCE[key] ?? "all";
}
export function canSeeFeature(audience: Audience, isManager: boolean, isStaff: boolean): boolean {
  if (audience === "manager") return isManager;
  if (audience === "staff") return isManager || isStaff;
  return true;
}
