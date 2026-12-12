"use server";
import { createClient } from "@/lib/supabase/server";
import { revalidatePath } from "next/cache";

// 見られる人の設定を変える（運営だけ・2段階認証）。DB の set_access_rule が権限を見る。
export async function saveAccessRule(input: {
  tenant_id: string; key: string; label: string; see_own: number; see_all: number;
}) {
  const supabase = await createClient();
  const { error } = await supabase.rpc("set_access_rule", {
    p_tenant: input.tenant_id, p_key: input.key, p_label: input.label,
    p_see_own: input.see_own, p_see_all: input.see_all,
  });
  if (error) return { ok: false as const, error: error.message.replace(/^.*:\s*/, "") };
  revalidatePath("/platform/access");
  return { ok: true as const };
}
