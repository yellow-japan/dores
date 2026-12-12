"use server";
import { createClient } from "@/lib/supabase/server";
import { revalidatePath } from "next/cache";

export type HomeItem = { widget_key: string; size: "small" | "medium" | "large"; sort_order: number; enabled: boolean };

// ホームの並びを立場ごとに保存（運営だけ）。DB の set_home_layout が権限を見る。
export async function saveHomeLayout(tenantId: string, level: number, items: HomeItem[]) {
  const supabase = await createClient();
  const { error } = await supabase.rpc("set_home_layout", {
    p_tenant: tenantId, p_level: level,
    p_items: items.map((it, i) => ({ ...it, sort_order: i + 1 })),
  });
  if (error) return { ok: false as const, error: error.message.replace(/^.*:\s*/, "") };
  revalidatePath("/platform/home");
  return { ok: true as const };
}
