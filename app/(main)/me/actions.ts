"use server";
import webpush from "web-push";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { getMe } from "@/lib/data";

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

// 「背景のイラストを薄くする」のオン/オフを保存（本人のみ）
export async function setBgDim(on: boolean) {
  const supabase = await createClient();
  const { error } = await supabase.rpc("set_bg_dim", { p_on: on });
  if (error) return { ok: false as const, error: error.message };
  revalidatePath("/", "layout");
  return { ok: true as const };
}

// 自分の端末に「テスト通知」を1通送る（自分の購読だけ・秘密鍵はサーバー環境変数のみ）
export async function sendTestPush() {
  const supabase = await createClient();
  const me = await getMe(supabase);
  if (!me) return { ok: false as const, error: "ログインが必要です" };

  const pub = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
  const priv = process.env.VAPID_PRIVATE_KEY;
  const subject = process.env.VAPID_SUBJECT;
  if (!pub || !priv || !subject) return { ok: false as const, error: "通知の鍵が未設定です（Vercelの環境変数をご確認ください）" };
  webpush.setVapidDetails(subject, pub, priv);

  // 自分の購読だけ（RLSで本人のみ取得できる）
  const { data: subs } = await supabase
    .from("push_subscriptions")
    .select("endpoint, p256dh, auth")
    .eq("person_id", me.id);
  const list = (subs ?? []) as { endpoint: string; p256dh: string; auth: string }[];
  if (list.length === 0) return { ok: false as const, error: "この端末で「通知を受け取る」を押してからお試しください" };

  const payload = JSON.stringify({
    title: "テスト通知",
    body: "届きました。設定はOKです。",
    url: "/me",
    tag: `test:${Date.now()}`,
  });

  let sent = 0;
  for (const s of list) {
    try {
      await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload);
      sent++;
    } catch (e: unknown) {
      const code = (e as { statusCode?: number }).statusCode;
      // 無効な端末（解除・期限切れ）は購読を消す
      if (code === 404 || code === 410) await supabase.rpc("delete_push_subscription", { p_endpoint: s.endpoint });
    }
  }
  if (sent === 0) return { ok: false as const, error: "送れませんでした（端末の通知許可をご確認ください）" };
  return { ok: true as const, sent };
}
