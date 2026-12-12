"use server";

import webpush from "web-push";
import { createClient } from "@/lib/supabase/server";
import { createServiceClient } from "@/lib/supabase/service";

// 本部が会社の通知種類をオン/オフ（本部機能）。
export async function setNotificationEnabled(type: string, enabled: boolean) {
  const supabase = await createClient();
  const { error } = await supabase.rpc("set_notification_enabled", { p_type: type, p_enabled: enabled });
  if (error) return { ok: false as const, error: error.message };
  return { ok: true as const };
}

type TestTarget = { kind: "all" | "store" | "people"; storeId?: string | null; personIds?: string[] };
type Recipient = { person_id: string; display_name: string; subscribed: boolean };

// 本部が「テスト通知」を相手を選んで送る（全員／店ごと／人を選ぶ）。アルバイトは対象外。
//   結果：届けた人数・通知を許可していない人の名前・送れなかった人数。本部だけ。
export async function sendBroadcastTest(target: TestTarget) {
  const supabase = await createClient();

  // 本部だけ
  const { data: isMas } = await supabase.rpc("is_mas");
  if (isMas !== true) return { ok: false as const, error: "送れるのは本部だけです" };

  const pub = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
  const priv = process.env.VAPID_PRIVATE_KEY;
  const subject = process.env.VAPID_SUBJECT;
  if (!pub || !priv || !subject) return { ok: false as const, error: "通知の鍵が未設定です（Vercelの環境変数をご確認ください）" };

  // 送信先（アルバイト除外・本部のみ。RPC側でも絞る）
  const { data: recData, error: recErr } = await supabase.rpc("notification_test_recipients", {
    p_kind: target.kind,
    p_store: target.kind === "store" ? (target.storeId ?? null) : null,
    p_person_ids: target.kind === "people" ? (target.personIds ?? []) : null,
  });
  if (recErr) return { ok: false as const, error: recErr.message };
  const recipients = (recData ?? []) as Recipient[];
  if (recipients.length === 0) return { ok: false as const, error: "送る相手がいません（選び直してください）" };

  const notAllowed = recipients.filter((r) => !r.subscribed).map((r) => r.display_name);
  const subscribedIds = recipients.filter((r) => r.subscribed).map((r) => r.person_id);

  webpush.setVapidDetails(subject, pub, priv);
  const svc = createServiceClient();

  // 購読している人の端末をまとめて取得
  const byPerson = new Map<string, { endpoint: string; p256dh: string; auth: string }[]>();
  if (subscribedIds.length > 0) {
    const { data: subs } = await svc
      .from("push_subscriptions")
      .select("person_id, endpoint, p256dh, auth")
      .in("person_id", subscribedIds);
    for (const s of (subs ?? []) as { person_id: string; endpoint: string; p256dh: string; auth: string }[]) {
      const arr = byPerson.get(s.person_id) ?? [];
      arr.push({ endpoint: s.endpoint, p256dh: s.p256dh, auth: s.auth });
      byPerson.set(s.person_id, arr);
    }
  }

  const payload = JSON.stringify({ title: "テスト通知", body: "本部からのテスト送信です。", url: "/", tag: `test:${Date.now()}` });

  let delivered = 0;
  let failed = 0;
  for (const pid of subscribedIds) {
    const list = byPerson.get(pid) ?? [];
    if (list.length === 0) { failed++; continue; }
    let anyOk = false;
    for (const s of list) {
      try {
        await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload);
        anyOk = true;
      } catch (e: unknown) {
        const code = (e as { statusCode?: number }).statusCode;
        if (code === 404 || code === 410) await svc.from("push_subscriptions").delete().eq("endpoint", s.endpoint);
      }
    }
    if (anyOk) delivered++; else failed++;
  }

  return { ok: true as const, total: recipients.length, delivered, failed, notAllowed };
}

// ---- 受け箱（通知の一覧・未確認件数・確認済みにする）----
export async function getUnreadCount() {
  const supabase = await createClient();
  const { data } = await supabase.rpc("my_unread_count");
  return Number(data ?? 0);
}

export async function getInbox() {
  const supabase = await createClient();
  const { data } = await supabase.rpc("my_inbox", { p_limit: 30 });
  return (data ?? []) as { type: string; ref: string; title: string; body: string; url: string; sent_at: string; read_at: string | null }[];
}

export async function markNotificationRead(type: string, ref: string) {
  const supabase = await createClient();
  await supabase.rpc("mark_notification_read", { p_type: type, p_ref: ref });
  const { data } = await supabase.rpc("my_unread_count");
  return Number(data ?? 0);
}

export async function markAllNotificationsRead() {
  const supabase = await createClient();
  await supabase.rpc("mark_all_notifications_read");
  return 0;
}
