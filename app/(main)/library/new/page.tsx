import { createClient } from "@/lib/supabase/server";
import { featureStates, stateOf } from "@/lib/widgets";
import { getIsMas } from "@/lib/data";
import { loadEditorOptions } from "@/lib/library-editor-data";
import LibraryEditor from "@/components/library/LibraryEditor";
import { NotAvailable } from "@/components/library/ui";

export const dynamic = "force-dynamic";

// ページを作る（本部・パソコン向け）
export default async function LibraryNewPage({ searchParams }: { searchParams: Promise<{ c?: string }> }) {
  const sp = await searchParams;
  const supabase = await createClient();
  if (stateOf(await featureStates(supabase), "library") !== "available") return <NotAvailable text="ライブラリーはまだ使えません。" />;
  if (!(await getIsMas(supabase))) return <NotAvailable text="ページを作れるのは本部だけです。" />;
  const opts = await loadEditorOptions(supabase);
  const bigs = opts.categories.filter((c) => !c.parent_id);
  const cat = bigs.find((c) => c.id === sp.c) ?? bigs[0];
  if (!cat) return <NotAvailable text="先に区分を作ってください（ライブラリー → 区分の設定）。" />;
  return <div className="relative left-1/2 w-screen max-w-[100vw] -translate-x-1/2 px-3 pb-32 pt-3"><LibraryEditor opts={opts} initial={null} initialCategory={cat.id} urls={{}} /></div>;
}
