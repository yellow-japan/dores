"use server";
import { createClient } from "@/lib/supabase/server";
import { revalidatePath } from "next/cache";

export async function saveNotificationSetting(tenantId: string, type: string, hour: number, enabled: boolean) {
  const supabase = await createClient();
  const { error } = await supabase.rpc("set_notification_setting", {
    p_tenant: tenantId, p_type: type, p_hour: hour, p_enabled: enabled,
  });
  if (error) return { ok: false as const, error: error.message.replace(/^.*:\s*/, "") };
  revalidatePath("/platform/notifications");
  return { ok: true as const };
}
