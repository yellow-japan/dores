import { createClient } from "@/lib/supabase/server";
import { featureStates, stateOf } from "@/lib/widgets";
import { getIsMas } from "@/lib/data";
import { signLibraryPaths, type CategoryRow, type ListRow } from "@/lib/library";
import LibraryHome from "@/components/library/LibraryHome";
import { NotAvailable } from "@/components/library/ui";

export const dynamic = "force-dynamic";

// ライブラリーのホーム：さがす・大区分・まだ読んでいないもの・一覧（小区分でしぼる）。
export default async function LibraryPage({ searchParams }: { searchParams: Promise<{ c?: string; s?: string; q?: string }> }) {
  const sp = await searchParams;
  const supabase = await createClient();
  if (stateOf(await featureStates(supabase), "library") !== "available") return <NotAvailable text="ライブラリーはまだ使えません。" />;
  const q = (sp.q ?? "").trim();
  const [cats, unread, isMas] = await Promise.all([
    supabase.rpc("library_categories_list", { p_include_archived: false }),
    supabase.rpc("library_unread", { p_limit: 5 }),
    getIsMas(supabase),
  ]);
  const categories = (cats.data ?? []) as CategoryRow[];
  const bigs = categories.filter((c) => !c.parent_id);
  const cat = q ? null : bigs.find((c) => c.id === sp.c) ?? null;
  const sub = cat ? categories.find((c) => c.id === sp.s && c.parent_id === cat.id) ?? null : null;
  const { data: list } = await supabase.rpc("library_list_pages", {
    p_category: cat?.id ?? null, p_sub: sub?.id ?? null, p_query: q || null, p_drafts: isMas, p_limit: 60,
  });
  const rows = (list ?? []) as ListRow[];
  const urls = await signLibraryPaths(supabase, rows.map((r) => r.cover_path ?? "").filter(Boolean));
  return (
    <div className="w-full px-2 pb-32 pt-3">
      <LibraryHome
        categories={categories} selected={cat?.id ?? null} sub={sub?.id ?? null} query={q}
        unread={(unread.data ?? []) as { id: string; title: string; version: number }[]}
        rows={rows} urls={urls} isMas={isMas}
      />
    </div>
  );
}
