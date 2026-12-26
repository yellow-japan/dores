import { createClient } from "@/lib/supabase/server";
import { featureStates, stateOf } from "@/lib/widgets";
import { getIsMas } from "@/lib/data";
import type { CategoryRow } from "@/lib/library";
import LibraryCategories from "@/components/library/LibraryCategories";
import { NotAvailable } from "@/components/library/ui";

export const dynamic = "force-dynamic";

// 区分の設定（本部だけ）
export default async function LibraryCategoriesPage() {
  const supabase = await createClient();
  if (stateOf(await featureStates(supabase), "library") !== "available") return <NotAvailable text="ライブラリーはまだ使えません。" />;
  if (!(await getIsMas(supabase))) return <NotAvailable text="区分の設定は本部だけです。" />;
  const { data } = await supabase.rpc("library_categories_list", { p_include_archived: true });
  return <div className="w-full px-2 pb-32 pt-3"><LibraryCategories categories={(data ?? []) as CategoryRow[]} /></div>;
}
