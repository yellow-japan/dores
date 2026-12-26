import { createClient } from "@/lib/supabase/server";
import { PL_ACCOUNTS } from "@/lib/pl";
import PlAliasEditor from "@/components/store/PlAliasEditor";
import { Card } from "@/components/ui/cream";

export const dynamic = "force-dynamic";

// PL の科目の読みかえ（会社ごと・本部）。過去の帳票で名前や分け方がちがう科目を、どの科目として読むか。
export default async function PlAliasesPage() {
  const supabase = await createClient();
  const { data: isMas } = await supabase.rpc("is_mas");
  if (isMas !== true) return <Card className="mx-auto mt-2 max-w-md">科目の読みかえを変えられるのは本部だけです。</Card>;
  const [{ data: rows }, { data: accRows }] = await Promise.all([
    supabase.from("pl_account_alias").select("id, alias, account_key, note").order("account_key").order("alias"),
    supabase.from("pl_account").select("key, name, input_type, sort_order").order("sort_order"),
  ]);
  const accs = ((accRows ?? []) as { key: string; name: string; input_type: string }[]);
  const list = accs.length ? accs : PL_ACCOUNTS;
  const allowed = new Set(["purchase", "open_inventory", "close_inventory", "food_cost_rate", "drink_cost_rate"]);
  const accounts = list.filter((a) => a.input_type !== "calc" || allowed.has(a.key)).map((a) => ({ key: a.key, name: a.name }));
  return <PlAliasEditor rows={(rows ?? []) as { id: string; alias: string; account_key: string; note: string | null }[]} accounts={accounts} />;
}
