import type { SupabaseClient } from "@supabase/supabase-js";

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
export async function featureStates(
  supabase: SupabaseClient,
): Promise<Map<string, FeatureState>> {
  const { data: tid } = await supabase.rpc("current_acting_tenant_id");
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
}

export function stateOf(states: Map<string, FeatureState>, featureKey: string): FeatureState {
  return states.get(featureKey) ?? "hidden";
}

// その部品を出してよいか（つながる機能が available か）
export function widgetAvailable(states: Map<string, FeatureState>, widget: WidgetKey): boolean {
  return stateOf(states, WIDGET[widget]) === "available";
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
