// ライブラリーのエディタで使う選択肢（区分・ランク・店・業態）と会社の id。サーバーだけ。
import type { SupabaseClient } from "@supabase/supabase-js";
import type { CategoryRow } from "@/lib/library";

export type EditorOptions = {
  tenantId: string; categories: CategoryRow[];
  ranks: { id: string; name: string; kind: string | null; sort_order: number }[];
  stores: { id: string; name: string }[]; brands: { id: string; name: string }[];
};

export async function loadEditorOptions(supabase: SupabaseClient): Promise<EditorOptions> {
  const [ten, cats, ranks, stores, brands] = await Promise.all([
    supabase.rpc("current_tenant_id"),
    supabase.rpc("library_categories_list", { p_include_archived: false }),
    supabase.from("ranks").select("id, name, kind, sort_order").order("kind").order("sort_order"),
    supabase.from("stores").select("id, name, status").neq("status", "closed").order("store_code"),
    supabase.from("brands").select("id, name").order("name"),
  ]);
  return {
    tenantId: String(ten.data ?? ""),
    categories: (cats.data ?? []) as CategoryRow[],
    ranks: (ranks.data ?? []) as EditorOptions["ranks"],
    stores: ((stores.data ?? []) as { id: string; name: string }[]).map((s) => ({ id: s.id, name: s.name })),
    brands: (brands.data ?? []) as EditorOptions["brands"],
  };
}
