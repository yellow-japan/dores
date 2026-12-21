import { NextRequest, NextResponse } from "next/server";
import webpush from "web-push";
import { createServiceClient } from "@/lib/supabase/service";

// スマホの通知を送る（Vercel Cron が毎時叩く）。いま送る分を notifications_due が出し、Web Push で送る。
//  大人数（数千人）でも60秒に収まるよう：端末・未読数はまとめて取得、送信は並列（上限つき）、送信記録はまとめて1回。
//  鍵(VAPID)は環境変数だけ。夜中や二重送信・本人OFFは notifications_due 側で除外済み。
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const CONCURRENCY = 25; // 同時に送る数の上限
const CHUNK = 300;      // まとめ取得のかたまり

type Due = { tenant_id: string; person_id: string; type: string; ref: string; title: string; body: string; url: string };
type Sub = { person_id: string; endpoint: string; p256dh: string; auth: string };

function chunk<T>(a: T[], n: number): T[][] { const o: T[][] = []; for (let i = 0; i < a.length; i += n) o.push(a.slice(i, i + n)); return o; }
// 上限つきの並列実行
async function pool<T>(items: T[], limit: number, fn: (x: T) => Promise<void>): Promise<void> {
  let i = 0;
  const run = async () => { while (i < items.length) { const idx = i++; await fn(items[idx]); } };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, run));
}

export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  const auth = req.headers.get("authorization");
  if (secret && auth !== `Bearer ${secret}`) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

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
  const ids = [...new Set(rows.map((d) => d.person_id))];

  // 端末（複数OK）と未読数を、人ごとの往復をやめてまとめて取る
  const subsByPerson = new Map<string, Sub[]>();
  for (const grp of chunk(ids, CHUNK)) {
    const { data } = await sb.from("push_subscriptions").select("person_id, endpoint, p256dh, auth").in("person_id", grp);
    for (const s of (data ?? []) as Sub[]) (subsByPerson.get(s.person_id) ?? subsByPerson.set(s.person_id, []).get(s.person_id)!).push(s);
  }
  const unread = new Map<string, number>();
  for (const grp of chunk(ids, CHUNK)) {
    const { data } = await sb.rpc("unread_counts_for", { p_persons: grp });
    for (const r of (data ?? []) as { person_id: string; n: number }[]) unread.set(r.person_id, r.n);
  }

  const counted = new Set(["notice", "task_due", "report_comment"]);
  const sentRows: Record<string, string | null>[] = [];
  const deadEndpoints: string[] = [];
  let sent = 0, failed = 0, noDevice = 0;

  await pool(rows, CONCURRENCY, async (d) => {
    const list = subsByPerson.get(d.person_id) ?? [];
    if (list.length === 0) { noDevice++; return; }
    const badge = (unread.get(d.person_id) ?? 0) + (counted.has(d.type) ? 1 : 0);
    const payload = JSON.stringify({ title: d.title, body: d.body, url: d.url, tag: `${d.type}:${d.ref}`, badge });
    let anyOk = false;
    await Promise.all(list.map(async (s) => {
      try {
        await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload);
        anyOk = true;
      } catch (e: unknown) {
        const code = (e as { statusCode?: number }).statusCode;
        if (code === 404 || code === 410) deadEndpoints.push(s.endpoint); else failed++;
      }
    }));
    if (anyOk) { sentRows.push({ tenant: d.tenant_id, person: d.person_id, type: d.type, ref: d.ref, title: d.title, body: d.body, url: d.url || null }); sent++; }
  });

  // 送信記録をまとめて／無効な端末をまとめて消す
  for (const grp of chunk(sentRows, 500)) await sb.rpc("mark_notifications_sent_bulk", { p_rows: grp });
  for (const grp of chunk(deadEndpoints, 200)) await sb.from("push_subscriptions").delete().in("endpoint", grp);

  return NextResponse.json({ ok: true, candidates: rows.length, sent, failed, noDevice });
}
