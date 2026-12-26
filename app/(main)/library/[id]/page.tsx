import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { featureStates, stateOf } from "@/lib/widgets";
import { photoPaths, signLibraryPaths, type PageJson } from "@/lib/library";
import { audienceNames } from "@/lib/library-server";
import LibraryPageView from "@/components/library/LibraryPageView";
import { NotAvailable } from "@/components/library/ui";

export const dynamic = "force-dynamic";

// ライブラリーの1ページ（公開した最新の版）。見られないページは「見つかりません」。
export default async function LibraryItemPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const supabase = await createClient();
  if (stateOf(await featureStates(supabase), "library") !== "available") return <NotAvailable text="ライブラリーはまだ使えません。" />;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const { data } = await supabase.rpc("library_get_page", { p_id: id, p_draft: false });
  const page = data as PageJson | null;
  if (!page) notFound();
  const [urls, names] = await Promise.all([signLibraryPaths(supabase, photoPaths(page.blocks, page.cover_path)), audienceNames(supabase, page.audience)]);
  return (
    <div className="w-full px-2 pb-32 pt-3">
      <LibraryPageView page={page} urls={urls} audienceText={names} />
    </div>
  );
}
