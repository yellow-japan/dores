import { createClient } from "@/lib/supabase/server";
import PlDelegateEditor from "@/components/store/PlDelegateEditor";
import { Card } from "@/components/ui/cream";

export const dynamic = "force-dynamic";

// PLの入力を任せる人（本部）。任された人は全店のPLを入れられる（確定の解除は本部だけ）。
export default async function PlDelegatesPage() {
  const supabase = await createClient();
  const { data: isMas } = await supabase.rpc("is_mas");
  if (isMas !== true) return <Card className="mx-auto mt-2 max-w-md">PLの入力を任せられるのは本部だけです。</Card>;
  const [{ data: list }, { data: people }] = await Promise.all([
    supabase.rpc("pl_entry_delegate_list"),
    supabase.from("people").select("id, display_name, employee_code").eq("employment_status", "active").order("employee_code").limit(2000),
  ]);
  return (
    <PlDelegateEditor
      delegates={(list ?? []) as { person_id: string; display_name: string; employee_code: string; granted_at: string; granted_by_name: string | null }[]}
      people={(people ?? []) as { id: string; display_name: string; employee_code: string }[]} />
  );
}
