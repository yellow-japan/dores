import { createClient } from "@/lib/supabase/server";
import { featureStates, stateOf } from "@/lib/widgets";
import { DeptMessage } from "@/components/dept/ui";
import DeptMeetingForm from "@/components/dept/DeptMeetingForm";

export const dynamic = "force-dynamic";

// 部署ミーティングの記録（店のミーティングシート meeting_note を、所属先＝部署で使う）。
export default async function DeptMeetingNewPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const supabase = await createClient();
  if (stateOf(await featureStates(supabase), "dept_page") !== "available") return <DeptMessage text="部署ページはまだ準備中です。" />;
  const { data: canView } = await supabase.rpc("can_view_department", { p_dept: id });
  if (canView !== true) return <DeptMessage text="この部署は見られません。" />;
  const [{ data: dept }, { data: typeId }, { data: members }, { data: canManage }] = await Promise.all([
    supabase.from("departments").select("name").eq("id", id).maybeSingle(),
    supabase.rpc("dept_meeting_type_id"),
    supabase.rpc("dept_members", { p_dept: id }),
    supabase.rpc("dept_can_manage", { p_dept: id }), // やること→部署タスクは責任者と本部だけ
  ]);
  if (!typeId) return <DeptMessage text="部署ミーティングの種類を用意できませんでした。" />;
  return (
    <DeptMeetingForm deptId={id} deptName={dept?.name ?? "部署"} typeId={typeId as string} canMakeTasks={canManage === true}
      members={((members ?? []) as { person_id: string; name: string }[]).map((m) => ({ id: m.person_id, name: m.name }))} />
  );
}
