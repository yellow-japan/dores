"use server";
import { createClient } from "@/lib/supabase/server";

// 通知の購読を保存（「通知を受け取る」を押したとき）
export async function savePushSubscription(input: { endpoint: string; p256dh: string; auth: string; ua?: string }) {
  const supabase = await createClient();
  const { error } = await supabase.rpc("save_push_subscription", {
    p_endpoint: input.endpoint, p_p256dh: input.p256dh, p_auth: input.auth, p_ua: input.ua ?? null,
  });
  return error ? { ok: false as const, error: error.message } : { ok: true as const };
}

export async function deletePushSubscription(endpoint: string) {
  const supabase = await createClient();
  const { error } = await supabase.rpc("delete_push_subscription", { p_endpoint: endpoint });
  return error ? { ok: false as const, error: error.message } : { ok: true as const };
}

// 本人の種類ごとON/OFF
export async function setNotificationPref(type: string, enabled: boolean) {
  const supabase = await createClient();
  const { error } = await supabase.rpc("set_notification_pref", { p_type: type, p_enabled: enabled });
  return error ? { ok: false as const, error: error.message } : { ok: true as const };
}
