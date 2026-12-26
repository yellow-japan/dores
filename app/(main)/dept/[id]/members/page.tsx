import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { getIsMas } from "@/lib/data";
import { featureStates, stateOf } from "@/lib/widgets";
import { DeptMessage, DCard, SC } from "@/components/dept/ui";

export const dynamic = "force-dynamic";

// 部署のメンバー一覧（名前と役職だけ）。見られるかどうかは dept_members（can_view_department）が決める。
export default async function DeptMembersPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const supabase = await createClient();
  if (stateOf(await featureStates(supabase), "dept_page") !== "available") return <DeptMessage text="部署ページはまだ準備中です。" />;
  const [{ data: dept }, { data, error }, isMas] = await Promise.all([
    supabase.from("departments").select("name").eq("id", id).maybeSingle(),
    supabase.rpc("dept_members", { p_dept: id }),
    getIsMas(supabase),
  ]);
  if (error) return <DeptMessage text="この部署は見られません。" />;
  const rows = (data ?? []) as { person_id: string; name: string; post: string | null; is_lead: boolean }[];

  return (
    <div className="mx-auto flex w-full max-w-xl flex-col gap-3">
      <DCard title={`${dept?.name ?? "部署"}のメンバー`} right={
        <Link href={`/dept/${id}`} className="flex min-h-11 items-center text-[13px] font-bold" style={{ color: SC.strong }}>‹ 部署へ</Link>
      }>
        {rows.length === 0 ? (
          <p className="m-0 text-sm" style={{ color: SC.sub }}>まだメンバーがいません。</p>
        ) : (
          <ul className="m-0 flex list-none flex-col gap-1.5 p-0">
            {rows.map((r) => (
              <li key={r.person_id} className="flex items-center justify-between gap-2 rounded-xl px-3 py-2.5" style={{ background: SC.box }}>
                <span className="min-w-0 truncate text-sm font-bold">{r.name}</span>
                <span className="shrink-0 text-xs" style={{ color: r.is_lead ? SC.strong : SC.sub }}>{r.is_lead ? "責任者" : r.post ?? ""}</span>
              </li>
            ))}
          </ul>
        )}
        {isMas && <Link href="/tasks/departments" className="text-[13px] font-bold" style={{ color: SC.strong }}>メンバーと責任者を変える（部署の登録）›</Link>}
      </DCard>
    </div>
  );
}
