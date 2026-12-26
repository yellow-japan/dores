import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { getIsMas } from "@/lib/data";
import { featureStates, widgetAvailable } from "@/lib/widgets";
import DepartmentsAdmin, { type Dept } from "@/components/tasks/DepartmentsAdmin";

// 本部が「部署」と「部署の責任者」「部署のメンバー」を登録する画面。
export default async function DepartmentsPage() {
  const supabase = await createClient();
  const [states, isMas] = await Promise.all([featureStates(supabase), getIsMas(supabase)]);
  if (!widgetAvailable(states, "task") || !isMas) {
    return <div className="space-y-4"><h1 className="text-xl font-black text-white">部署の登録</h1><p className="rounded-xl bg-white/10 px-3 py-3 text-sm text-white/80">この画面は本部（MAS）が使えます。</p></div>;
  }

  const [{ data: depts }, { data: leads }, { data: people }, { data: mems }] = await Promise.all([
    supabase.from("departments").select("id, name, sort_order").order("sort_order"),
    supabase.from("department_leads").select("department_id, person_id, people(display_name)").is("end_on", null),
    supabase.from("people").select("id, display_name").order("employee_code"),
    // 部署の所属（assignments の部署の行・今のもの）
    supabase.from("assignments").select("department_id, person_id, position, people(display_name)").not("department_id", "is", null).is("end_on", null),
  ]);
  const memRows = (mems ?? []) as unknown as { department_id: string; person_id: string; position: string | null; people: { display_name: string } | null }[];
  const leadRows = (leads ?? []) as unknown as { department_id: string; person_id: string; people: { display_name: string } | null }[];
  const departments: Dept[] = ((depts ?? []) as { id: string; name: string; sort_order: number }[]).map((d) => ({
    id: d.id, name: d.name, sort_order: d.sort_order,
    leads: leadRows.filter((l) => l.department_id === d.id).map((l) => ({ person_id: l.person_id, name: l.people?.display_name ?? "—" })),
    members: memRows.filter((m) => m.department_id === d.id).map((m) => ({ person_id: m.person_id, name: m.people?.display_name ?? "—", post: m.position })),
  }));
  const peopleOpts = ((people ?? []) as { id: string; display_name: string }[]).map((p) => ({ id: p.id, name: p.display_name }));

  return (
    <div className="space-y-5">
      <nav className="text-xs text-white/55"><Link href="/tasks" className="hover:underline">タスク</Link><span className="mx-1">›</span><span className="text-white/80">部署の登録</span></nav>
      <h1 className="text-xl font-black text-white">部署の登録</h1>
      <p className="text-sm text-white/70">部署と、各部署の責任者・メンバーを登録します。メンバーは部署ページを見られます。責任者は部署タスクを作れ、3日以上の遅れが知らされます。</p>
      <DepartmentsAdmin departments={departments} people={peopleOpts} />
    </div>
  );
}
