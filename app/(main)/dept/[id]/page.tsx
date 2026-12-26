import { createClient } from "@/lib/supabase/server";
import { featureStates, stateOf } from "@/lib/widgets";
import { FEATURE_NO_ROUTE_YET } from "@/lib/apps";
import { INTERNAL_KEYS, type DeptIdea, type DeptSummary, type MyDept } from "@/lib/dept";
import { DeptMessage } from "@/components/dept/ui";
import DeptPageView from "@/components/dept/DeptPageView";

export const dynamic = "force-dynamic";

// 部署ページ。見られるかどうかは dept_page_summary（can_view_department）が決める。
export default async function DeptPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const supabase = await createClient();
  const states = await featureStates(supabase);
  if (stateOf(states, "dept_page") !== "available") return <DeptMessage text="部署ページはまだ準備中です。" />;

  const [sumRes, deptsRes, ideasRes, membersRes, recRes] = await Promise.all([
    supabase.rpc("dept_page_summary", { p_dept: id }),
    supabase.rpc("my_departments"),
    supabase.rpc("dept_ideas", { p_dept: id, p_status: null }),
    supabase.rpc("dept_members", { p_dept: id }),
    supabase.rpc("is_recruiter"),
  ]);
  if (sumRes.error || !sumRes.data) return <DeptMessage text="この部署は見られません。" />;
  const summary = sumRes.data as DeptSummary;

  // 使えない機能（段階・会社の状態・見られる人の決まり）は「準備中」で押せない
  const usable = (key: string | null) => {
    if (!key || INTERNAL_KEYS.has(key)) return true;
    if (FEATURE_NO_ROUTE_YET.has(key) || stateOf(states, key) !== "available") return false;
    if (key === "recruiting" && recRes.data !== true) return false;
    return true;
  };
  const shortcuts = summary.shortcuts.map((s) => ({ ...s, usable: usable(s.feature_key) }));

  return (
    <DeptPageView
      summary={summary}
      shortcuts={shortcuts}
      depts={(deptsRes.data ?? []) as MyDept[]}
      ideas={(ideasRes.data ?? []) as DeptIdea[]}
      members={((membersRes.data ?? []) as { person_id: string; name: string }[]).map((m) => ({ id: m.person_id, name: m.name }))}
      tasksAvailable={stateOf(states, "tasks") === "available"}
      calendarAvailable={stateOf(states, "calendar") === "available"}
    />
  );
}
