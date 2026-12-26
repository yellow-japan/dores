import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { featureStates, stateOf } from "@/lib/widgets";
import { getIsMas } from "@/lib/data";
import { photoPaths, signLibraryPaths, type PageJson } from "@/lib/library";
import { loadEditorOptions } from "@/lib/library-editor-data";
import LibraryEditor from "@/components/library/LibraryEditor";
import { NotAvailable } from "@/components/library/ui";

export const dynamic = "force-dynamic";

// ページを直す（本部・パソコン向け）。中身は作業用（公開している中身は、公開するまで変わらない）
export default async function LibraryEditPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const supabase = await createClient();
  if (stateOf(await featureStates(supabase), "library") !== "available") return <NotAvailable text="ライブラリーはまだ使えません。" />;
  if (!(await getIsMas(supabase))) return <NotAvailable text="ページを直せるのは本部だけです。" />;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const { data } = await supabase.rpc("library_get_page", { p_id: id, p_draft: true });
  const page = data as PageJson | null;
  if (!page) notFound();
  const [opts, urls] = await Promise.all([loadEditorOptions(supabase), signLibraryPaths(supabase, photoPaths(page.blocks, page.cover_path))]);
  return <div className="relative left-1/2 w-screen max-w-[100vw] -translate-x-1/2 px-3 pb-32 pt-3"><LibraryEditor opts={opts} initial={page} initialCategory={page.category_id} urls={urls} /></div>;
}
