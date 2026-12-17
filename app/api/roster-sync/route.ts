import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createServiceClient } from "@/lib/supabase/service";
import { runRosterSync } from "@/lib/roster-sync";

// 「今すぐ取り込む」。本部(MAS)だけ。body {dry:true}=下見 / {dry:false}=反映。
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(req: NextRequest) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "ログインしてください" }, { status: 401 });
  const { data: isMas } = await supabase.rpc("is_mas");
  if (isMas !== true) return NextResponse.json({ error: "本部だけが使えます" }, { status: 403 });
  const { data: pid } = await supabase.rpc("current_person_id");

  const body = (await req.json().catch(() => ({}))) as { dry?: boolean };
  const dry = body.dry !== false; // 既定は下見。反映は dry:false を明示。

  const sb = createServiceClient();
  try {
    const r = await runRosterSync(sb, { source: "manual", runBy: (pid as string) ?? null, dry });
    return NextResponse.json({ ok: true, ...r });
  } catch (e) {
    return NextResponse.json({ ok: false, error: (e as Error).message }, { status: 500 });
  }
}
