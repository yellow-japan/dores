import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { featureStates, stateOf } from "@/lib/widgets";
import { photoPaths, signLibraryPaths, type PageJson } from "@/lib/library";
import LibraryCook from "@/components/library/LibraryCook";
import { NotAvailable } from "@/components/library/ui";

export const dynamic = "force-dynamic";

// つくるモード：手順を1つずつ大きい字で。
export default async function LibraryCookPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const supabase = await createClient();
  if (stateOf(await featureStates(supabase), "library") !== "available") return <NotAvailable text="ライブラリーはまだ使えません。" />;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const { data } = await supabase.rpc("library_get_page", { p_id: id, p_draft: false });
  const page = data as PageJson | null;
  if (!page) notFound();
  const steps = page.blocks.flatMap((b) => (b.type === "steps" ? b.items.filter((s) => s.text.trim()) : []));
  const urls = await signLibraryPaths(supabase, photoPaths(page.blocks));
  return <div className="w-full px-2 pb-32 pt-3"><LibraryCook id={page.id} title={page.title} steps={steps} urls={urls} /></div>;
}
