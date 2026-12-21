import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { scoreTypeCheck, typeCheckComplete, type V4Picks, type V4Positions } from "@/lib/type-check";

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

  // タイプ診断は画面の result を信じず、サーバーで計算し直して入れる（版を見て v4／v3 を使い分ける）。
  const payload = body.payload as { answers?: { type_check?: { version?: string; picks?: unknown; positions?: V4Positions; durationSec?: number } } };
  const tc = payload?.answers?.type_check;
  if (tc && tc.picks && typeof tc.picks === "object") {
    if (tc.version === "v4" && !typeCheckComplete(tc.picks as V4Picks)) {
      return NextResponse.json({ error: "「あなたについて」の18問すべてで、近い・遠いを1つずつ選んでください。" }, { status: 400 });
    }
    tc.durationSec = Number(tc.durationSec) || 0;
    (tc as { result?: unknown }).result = scoreTypeCheck({ version: tc.version, picks: tc.picks, durationSec: tc.durationSec, positions: tc.positions });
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
