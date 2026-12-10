import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { driveConfigured, getAccessToken, listCsvFiles, downloadFile } from "@/lib/google/drive";
import { parseFilenameDates, parseDiniiCsv } from "@/lib/sales-csv";

// 過去分のまとめ取り込み（本部・1回ずつ）。開始日を指定 → それ以降の1日分CSVを取り込む。
//  件数が多いときは1回あたりの上限で区切り、残りは「もう一度」で続ける。
export const dynamic = "force-dynamic";
export const maxDuration = 60;
const BATCH = 40; // 1回で処理するファイル数の上限

// 一時診断（本部だけ）。取り込みはせず、本番がどのSAで・どのフォルダを・何ファイル
//  見えているかを返すだけ。確認後にこのGETは削除する。
export async function GET() {
  const supabase = await createClient();
  const { data: mas } = await supabase.rpc("is_mas");
  if (mas !== true) return NextResponse.json({ error: "本部だけ" }, { status: 403 });
  const { data: cfg } = await supabase.from("sales_import_config").select("drive_folder_id").maybeSingle();
  const folder = cfg?.drive_folder_id ?? null;
  const diag: Record<string, unknown> = { saEmail: process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL ?? null, folder, configured: driveConfigured() };
  try {
    const token = await getAccessToken();
    diag.tokenOk = true;
    if (folder) {
      const files = await listCsvFiles(folder, token);
      diag.fileCount = files.length;
      diag.sampleNames = files.slice(0, 10).map((f) => f.name);
    }
  } catch (e) {
    diag.error = e instanceof Error ? e.message : String(e);
  }
  return NextResponse.json(diag);
}

export async function POST(req: NextRequest) {
  const supabase = await createClient();
  // 本部だけ
  const { data: mas } = await supabase.rpc("is_mas");
  if (mas !== true) return NextResponse.json({ error: "本部だけが使えます。" }, { status: 403 });
  if (!driveConfigured()) return NextResponse.json({ error: "Google サービスアカウントが未設定です。" }, { status: 503 });

  let body: { from?: string };
  try { body = await req.json(); } catch { return NextResponse.json({ error: "不正なリクエストです。" }, { status: 400 }); }
  const fromDate = (body.from ?? "").trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fromDate)) return NextResponse.json({ error: "開始日を選んでください。" }, { status: 400 });

  const { data: cfg } = await supabase.from("sales_import_config").select("drive_folder_id").maybeSingle();
  const folder = cfg?.drive_folder_id;
  if (!folder) return NextResponse.json({ error: "先にドライブのフォルダを設定してください。" }, { status: 400 });

  const token = await getAccessToken();
  const files = await listCsvFiles(folder, token);
  // 1日分で、開始日以降のものだけ。日付の新しい順でなく古い順に。
  const targets = files
    .map((f) => ({ f, d: parseFilenameDates(f.name) }))
    .filter((x) => x.d.from && x.d.to && x.d.from === x.d.to && x.d.from! >= fromDate)
    .sort((a, b) => (a.d.from! < b.d.from! ? -1 : 1));

  let imported = 0, failed = 0, processed = 0;
  for (const { f, d } of targets) {
    if (processed >= BATCH) break;
    processed++;
    try {
      const rows = parseDiniiCsv(await downloadFile(f.id, token));
      const { error } = await supabase.rpc("import_daily_sales", {
        p_tenant: null, p_file_name: f.name, p_file_id: f.id,
        p_period_from: d.from, p_period_to: d.to, p_rows: rows, p_source: "backfill",
      });
      if (error) failed++; else imported++;
    } catch { failed++; }
  }

  const remaining = Math.max(0, targets.length - processed);
  return NextResponse.json({ ok: true, imported, failed, processed, remaining, total: targets.length });
}
