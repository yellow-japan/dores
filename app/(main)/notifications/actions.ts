"use server";

import { createClient } from "@/lib/supabase/server";

// 本部が会社の通知種類をオン/オフ（本部機能）。
export async function setNotificationEnabled(type: string, enabled: boolean) {
  const supabase = await createClient();
  const { error } = await supabase.rpc("set_notification_enabled", { p_type: type, p_enabled: enabled });
  if (error) return { ok: false as const, error: error.message };
  return { ok: true as const };
}
