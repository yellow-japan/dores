import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { driveConfigured, getAccessToken, listCsvFiles, downloadFile, ensureSubfolder, moveFile, getFolderMeta, getTokenEmail, DONE_FOLDER, CHECK_FOLDER } from "@/lib/google/drive";
import { parseFilenameDates, parseDiniiCsv } from "@/lib/sales-csv";

async function sortImportedFile(
  token: string, importFolder: string, fileId: string, status: string,
  cache: { done?: string; check?: string },
): Promise<string> {
  const toDone = status === "success" || status === "partial" || status === "skipped";
  try {
    if (toDone) cache.done ||= await ensureSubfolder(importFolder, DONE_FOLDER, token);
    else cache.check ||= await ensureSubfolder(importFolder, CHECK_FOLDER, token);
    await moveFile(fileId, (toDone ? cache.done : cache.check)!, token);
    return toDone ? DONE_FOLDER : CHECK_FOLDER;
  } catch {
    return "移動できませんでした";
  }
}

// 過去分のまとめ取り込み（本部・1回ずつ）。開始日を指定 → それ以降の1日分CSVを取り込む。
//  件数が多いときは1回あたりの上限で区切り、残りは「もう一度」で続ける。
export const dynamic = "force-dynamic";
export const maxDuration = 60;
const BATCH = 40; // 1回で処理するファイル数の上限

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

  const folders: { done?: string; check?: string } = {};
  let imported = 0, failed = 0, processed = 0;
  for (const { f, d } of targets) {
    if (processed >= BATCH) break;
    processed++;
    let status = "failed";
    try {
      const rows = parseDiniiCsv(await downloadFile(f.id, token));
      const { data: res, error } = await supabase.rpc("import_daily_sales", {
        p_tenant: null, p_file_name: f.name, p_file_id: f.id,
        p_period_from: d.from, p_period_to: d.to, p_rows: rows, p_source: "backfill",
      });
      status = error ? "failed" : ((res as { status?: string } | null)?.status ?? "failed");
      if (status === "failed") failed++; else imported++;
    } catch { failed++; }
    const moved = await sortImportedFile(token, folder, f.id, status, folders);
    await supabase.rpc("set_sales_import_moved", { p_tenant: null, p_file_id: f.id, p_moved: moved });
  }

  const remaining = Math.max(0, targets.length - processed);
  // total:0 の切り分け用の診断。
  const [meta, tokenEmail] = await Promise.all([
    getFolderMeta(folder, token).catch(() => ({ ok: false as const, status: 0, message: "確認に失敗" })),
    getTokenEmail(token).catch(() => null),
  ]);
  const diag = {
    serviceAccount: process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL ?? null, // 設定値（共有先と一致しているか）
    tokenEmail,                                                       // 実際にトークンを取った本人（Googleが見ているメール）
    folderId: folder,
    folderVisible: meta.ok,
    folderName: meta.ok ? meta.name : null,
    folderError: meta.ok ? null : `${meta.status}：${meta.message}`,  // files.get 失敗時のGoogleのエラー
    listed: files.length,
    matched: targets.length,
    sampleNames: files.slice(0, 5).map((f) => f.name),
  };
  return NextResponse.json({ ok: true, imported, failed, processed, remaining, total: targets.length, diag });
}
