// ライブラリー（サーバーだけ）：見せる人の名前（ランク・店・業態）を引く。
import type { SupabaseClient } from "@supabase/supabase-js";
import { audienceLabel, type Audience } from "@/lib/library";

export async function audienceNames(supabase: SupabaseClient, a: Audience | null | undefined): Promise<string> {
  if (!a) return audienceLabel(a);
  const [rank, stores, brands] = await Promise.all([
    a.who === "rank" && a.rank_id ? supabase.from("ranks").select("name").eq("id", a.rank_id).maybeSingle() : Promise.resolve({ data: null }),
    a.where === "stores" && a.store_ids?.length ? supabase.from("stores").select("name").in("id", a.store_ids) : Promise.resolve({ data: [] }),
    a.where === "brands" && a.brand_ids?.length ? supabase.from("brands").select("name").in("id", a.brand_ids) : Promise.resolve({ data: [] }),
  ]);
  return audienceLabel(a, {
    rank: (rank.data as { name: string } | null)?.name,
    stores: ((stores.data ?? []) as { name: string }[]).map((s) => s.name),
    brands: ((brands.data ?? []) as { name: string }[]).map((b) => b.name),
  });
}
