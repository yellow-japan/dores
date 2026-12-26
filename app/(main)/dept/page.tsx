import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { featureStates, stateOf } from "@/lib/widgets";
import { DeptMessage } from "@/components/dept/ui";
import type { MyDept } from "@/lib/dept";

export const dynamic = "force-dynamic";

// 自分の部署へ。所属・責任者の部署を先に、本部は並び順の先頭へ（部署の切りかえはページの上で）。
export default async function DeptIndex() {
  const supabase = await createClient();
  if (stateOf(await featureStates(supabase), "dept_page") !== "available") return <DeptMessage text="部署ページはまだ準備中です。" />;
  const { data } = await supabase.rpc("my_departments");
  const depts = (data ?? []) as MyDept[];
  if (depts.length === 0) return <DeptMessage text="見られる部署がありません。部署の所属は本部が「部署の登録」で決めます。" />;
  const mine = depts.find((d) => d.is_member || d.is_lead) ?? depts[0];
  redirect(`/dept/${mine.id}`);
}
