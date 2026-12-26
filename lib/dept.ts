// 部署ページの型と、部署の仕事のタイルに出す「使えるか」の判定。見られるかどうかは DB（can_view_department）が決める。
export type DeptTodo = { id: string; title: string; due_on: string | null; status: string; assignee: string | null; mark: "overdue" | "today" | "review" | "upcoming"; checklist_done: number; checklist_total: number };
export type DeptShortcut = { id: string; label: string; feature_key: string | null; href: string; count: number | null; count_label: string | null };
export type DeptSummary = {
  id: string; name: string; purpose: string | null; can_manage: boolean; leads: string[]; member_count: number;
  shortcuts: DeptShortcut[]; todo: DeptTodo[]; idea_counts: { open: number; decided: number; passed: number };
  meeting: { id: string; held_at: string; status: string; decisions: string | null; next_at: string | null; tasks: number; tasks_done: number } | null;
  events: { id: string; title: string; starts_at: string; all_day: boolean; recur_freq: string; location_text: string | null }[];
};
export type DeptIdea = {
  id: string; title: string; body: string; status: "open" | "decided" | "passed"; created_by_name: string | null; created_at: string;
  decided_by_name: string | null; decided_at: string | null; pass_reason: string | null; task_id: string | null; task_status: string | null;
  comments: { id: string; body: string; by: string | null; at: string }[];
};
export type MyDept = { id: string; name: string; sort_order: number; is_lead: boolean; is_member: boolean };

// 部署の仕事の行き先として選べる機能（責任者・本部がタイルを足すときの候補）
export const SHORTCUT_PRESETS: { label: string; feature_key: string; href: (deptId: string) => string }[] = [
  { label: "採用", feature_key: "recruiting", href: () => "/recruiting" },
  { label: "面接官の管理", feature_key: "recruiting", href: () => "/recruiting/interviewers" },
  { label: "クエストの承認", feature_key: "quests", href: () => "/quests" },
  { label: "アカデミー（新人OJT）", feature_key: "academy", href: () => "/academy" },
  { label: "レシピ（ライブラリー）", feature_key: "library", href: () => "/library" },
  { label: "新メニューの案", feature_key: "dept_ideas", href: (d) => `/dept/${d}#ideas` },
  { label: "レシピを直したお知らせ", feature_key: "notices", href: () => "/notices" },
  { label: "原価と試食の記録", feature_key: "menu_cost", href: () => "/menu-cost" },
  { label: "部署のタスク", feature_key: "tasks", href: () => "/tasks" },
];
// 部署ページの中の行き先（機能の段階を見ない）
export const INTERNAL_KEYS = new Set(["dept_ideas"]);

const WD = ["日", "月", "火", "水", "木", "金", "土"];
export function jstLabel(iso: string, withTime = true): string {
  const d = new Date(new Date(iso).getTime() + 9 * 3600e3);
  const base = `${d.getUTCMonth() + 1}/${d.getUTCDate()}（${WD[d.getUTCDay()]}）`;
  return withTime ? `${base} ${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")}` : base;
}
