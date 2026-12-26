import webpush from "web-push";
import { createServiceClient } from "@/lib/supabase/service";

// タイムカードのお知らせ（timecard_notices）をスマホに送る。サーバー専用（service_role）。
//  cron（15分ごと）と、店長・本人の操作のあと（すぐ届けたいとき）から呼ぶ。送れなくても画面の操作は止めない。
type Notice = { id: string; person_id: string; type: string; ref: string; title: string; body: string; url: string | null };
type Sub = { person_id: string; endpoint: string; p256dh: string; auth: string };

export async function flushTimecardPush(): Promise<{ sent: number; noDevice: number; failed: number } | { error: string }> {
  const pub = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY, priv = process.env.VAPID_PRIVATE_KEY, subject = process.env.VAPID_SUBJECT;
  if (!pub || !priv || !subject || !process.env.SUPABASE_SERVICE_ROLE_KEY) return { error: "通知の鍵が未設定です" };
  webpush.setVapidDetails(subject, pub, priv);
  const sb = createServiceClient();
  const { data, error } = await sb.rpc("timecard_notices_unpushed", { p_limit: 500 });
  if (error) return { error: error.message };
  const rows = (data ?? []) as Notice[];
  if (rows.length === 0) return { sent: 0, noDevice: 0, failed: 0 };

  const ids = [...new Set(rows.map((r) => r.person_id))];
  const subs = new Map<string, Sub[]>();
  const { data: s } = await sb.from("push_subscriptions").select("person_id, endpoint, p256dh, auth").in("person_id", ids);
  for (const x of (s ?? []) as Sub[]) (subs.get(x.person_id) ?? subs.set(x.person_id, []).get(x.person_id)!).push(x);

  let sent = 0, noDevice = 0, failed = 0;
  const dead: string[] = [];
  await Promise.all(rows.map(async (n) => {
    const list = subs.get(n.person_id) ?? [];
    if (list.length === 0) { noDevice++; return; }
    const payload = JSON.stringify({ title: n.title, body: n.body, url: n.url ?? "/", tag: `${n.type}:${n.ref}` });
    await Promise.all(list.map(async (x) => {
      try { await webpush.sendNotification({ endpoint: x.endpoint, keys: { p256dh: x.p256dh, auth: x.auth } }, payload); sent++; }
      catch (e: unknown) {
        const code = (e as { statusCode?: number }).statusCode;
        if (code === 404 || code === 410) dead.push(x.endpoint); else failed++;
      }
    }));
  }));
  // 端末がない人の分も「送った」にする（何度も送らない。画面のお知らせには残る）
  await sb.rpc("timecard_notices_mark_pushed", { p_ids: rows.map((r) => r.id) });
  if (dead.length) await sb.from("push_subscriptions").delete().in("endpoint", dead);
  return { sent, noDevice, failed };
}

// 画面の操作のあとに呼ぶ（失敗しても無視）
export async function flushTimecardPushQuietly() {
  try { await flushTimecardPush(); } catch { /* 送れなくても操作は止めない */ }
}
