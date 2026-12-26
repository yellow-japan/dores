import { NextRequest, NextResponse } from "next/server";
import { createServiceClient } from "@/lib/supabase/service";
import { flushTimecardPush } from "@/lib/timecard-push";

// タイムカード（Vercel Cron が15分ごと）：閉店の45分後に退勤の押し忘れを調べて店長・副店長へ。たまったお知らせをスマホに送る。
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (secret && req.headers.get("authorization") !== `Bearer ${secret}`) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const sb = createServiceClient();
  const { data: missed, error } = await sb.rpc("timecard_missed_out_scan", {});
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  const push = await flushTimecardPush();
  return NextResponse.json({ ok: true, missedOut: missed ?? 0, push });
}
