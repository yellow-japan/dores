import { NextRequest, NextResponse } from "next/server";
import webpush from "web-push";
import { createServiceClient } from "@/lib/supabase/service";

// スマホの通知を送る（Vercel Cron が毎時叩く）。いま送る分を notifications_due が出し、Web Push で送る。
//  鍵(VAPID)は環境変数だけ。夜中や二重送信・本人OFFは notifications_due 側で除外済み。
export const dynamic = "force-dynamic";
export const maxDuration = 60;

type Due = { tenant_id: string; person_id: string; type: string; ref: string; title: string; body: string; url: string };
type Sub = { endpoint: string; p256dh: string; auth: string };

export async function GET(req: NextRequest) {
  // Vercel Cron の認証
  const secret = process.env.CRON_SECRET;
  const auth = req.headers.get("authorization");
  if (secret && auth !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const pub = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
  const priv = process.env.VAPID_PRIVATE_KEY;
  const subject = process.env.VAPID_SUBJECT;
  if (!pub || !priv || !subject) {
    return NextResponse.json({ error: "VAPIDの鍵が未設定です（Vercelの環境変数に入れてください）" }, { status: 503 });
  }
  webpush.setVapidDetails(subject, pub, priv);

  const sb = createServiceClient();
  await sb.rpc("auto_read_old_notifications"); // 30日より前の未確認を自動で確認済みに
  const { data: due, error } = await sb.rpc("notifications_due");
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  const rows = (due ?? []) as Due[];
  let sent = 0, failed = 0, noDevice = 0;

  for (const d of rows) {
    // その人の端末（複数OK）
    const { data: subs } = await sb.from("push_subscriptions").select("endpoint, p256dh, auth").eq("person_id", d.person_id);
    const list = (subs ?? []) as Sub[];
    if (list.length === 0) { noDevice++; continue; }

    // アイコンの数字：今の未確認件数＋この通知の1件（お知らせ/タスク期限/日報コメントだけ数える種類のとき）
    const { data: before } = await sb.rpc("unread_count_for", { p_person: d.person_id });
    const counted = ["notice", "task_due", "report_comment"].includes(d.type);
    const badge = (Number(before ?? 0)) + (counted ? 1 : 0);

    const payload = JSON.stringify({ title: d.title, body: d.body, url: d.url, tag: `${d.type}:${d.ref}`, badge });
    let anyOk = false;
    for (const s of list) {
      try {
        await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload);
        anyOk = true;
      } catch (e: unknown) {
        const code = (e as { statusCode?: number }).statusCode;
        // 端末が無効（登録解除・期限切れ）なら購読を消す
        if (code === 404 || code === 410) await sb.from("push_subscriptions").delete().eq("endpoint", s.endpoint);
        else failed++;
      }
    }
    if (anyOk) {
      await sb.rpc("mark_notification_sent", {
        p_tenant: d.tenant_id, p_person: d.person_id, p_type: d.type, p_ref: d.ref, p_title: d.title, p_body: d.body, p_url: d.url,
      });
      sent++;
    }
  }

  return NextResponse.json({ ok: true, candidates: rows.length, sent, failed, noDevice });
}
