// 機能一覧（/apps）の行き先。
//  ルール：会社で「使える(available)」になりうる“親(parent_key=null)”の機能は、
//  必ず FEATURE_HREF に行き先を入れる。まだ画面が無いものは FEATURE_NO_ROUTE_YET に入れる（準備中で出す）。
//  どちらにも無い機能があると run-apps-href テストで落ちる（行き先の入れ忘れ防止）。

export const FEATURE_HREF: Record<string, string> = {
  notices: "/notices",
  calendar: "/calendar",
  daily_report: "/report",
  tasks: "/tasks",
  people: "/people",
  people_analytics: "/people/analytics",
  recruiting: "/recruiting",
  notifications: "/notifications",
  sales_overview: "/sales/overview",
  labor_sim: "/labor",
  pl: "/pl",
  store_page: "/store",
  store_staff_list: "/store?tab=people",
  store_people_power: "/store?tab=people",
  meeting_notes: "/store?tab=meeting",
  budget_admin: "/budget",
  shifts: "/shift",
  timecard: "/timecard",
  dept_page: "/dept",
  library: "/library",
};

// まだ画面が無い機能（準備中で出す。available にはしない想定）。
export const FEATURE_NO_ROUTE_YET = new Set<string>([
  "quests",
  "skill_radar",
  "interview_sheet",
]);

export function featureHref(key: string): string | null {
  return FEATURE_HREF[key] ?? null;
}
