import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { parseFilenameDates, parseDiniiCsv } from "@/lib/sales-csv";

// 手動取り込み（本部）。画面からCSVの中身とファイル名を送る。ログインのまま（本部だけ）。
export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  let body: { file_name?: string; text?: string };
  try { body = await req.json(); } catch { return NextResponse.json({ error: "不正なリクエストです。" }, { status: 400 }); }
  const fileName = (body.file_name ?? "").trim();
  const text = body.text ?? "";
  if (!fileName || !text) return NextResponse.json({ error: "ファイルが読めませんでした。" }, { status: 400 });

  const { from, to } = parseFilenameDates(fileName);
  if (!from || !to) {
    return NextResponse.json({ error: "ファイル名から日付（YYYYMMDD-YYYYMMDD）が読めません。" }, { status: 400 });
  }
  const rows = from === to ? parseDiniiCsv(text) : [];

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("import_daily_sales", {
    p_tenant: null, p_file_name: fileName, p_file_id: null,
    p_period_from: from, p_period_to: to, p_rows: rows, p_source: "manual",
  });
  if (error) return NextResponse.json({ error: error.message.replace(/^.*:\s*/, "") }, { status: 400 });
  return NextResponse.json({ ok: true, result: data });
}
