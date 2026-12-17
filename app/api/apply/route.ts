import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { scoreTypeCheck } from "@/lib/type-check";

// 応募の送信だけサーバー経由にする（IP はサーバーでしか分からないため）。
//  受け取った IP はそのまま DB 関数に渡し、関数側でハッシュ化して保存する（生IPは残さない）。
export const dynamic = "force-dynamic";

function clientIp(req: NextRequest): string | null {
  const xff = req.headers.get("x-forwarded-for");
  if (xff) return xff.split(",")[0].trim();     // Vercel は先頭が実クライアント
  return req.headers.get("x-real-ip");
}

export async function POST(req: NextRequest) {
  let body: { token?: string; device?: string; payload?: unknown };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "不正なリクエストです。" }, { status: 400 });
  }
  const token = typeof body.token === "string" ? body.token : "";
  const device = typeof body.device === "string" ? body.device : null;
  if (!token || typeof body.payload !== "object" || body.payload === null) {
    return NextResponse.json({ error: "不正なリクエストです。" }, { status: 400 });
  }

  // タイプ診断は画面の result を信じず、サーバーで計算し直して入れる。
  const payload = body.payload as { answers?: { type_check?: { picks?: Record<string, string>; durationSec?: number } } };
  const tc = payload?.answers?.type_check;
  if (tc && tc.picks && typeof tc.picks === "object") {
    const result = scoreTypeCheck(tc.picks, Number(tc.durationSec) || 0);
    tc.durationSec = Number(tc.durationSec) || 0;
    (tc as { result?: unknown }).result = result;
  }

  const supabase = await createClient(); // ログインなし＝anon として RLS のもとで実行
  const { error } = await supabase.rpc("submit_application", {
    p_token: token,
    p_payload: body.payload,
    p_ip: clientIp(req),
    p_device: device,
  });
  if (error) {
    return NextResponse.json({ error: error.message.replace(/^.*:\s*/, "") || "送信できませんでした。" }, { status: 400 });
  }
  return NextResponse.json({ ok: true });
}
