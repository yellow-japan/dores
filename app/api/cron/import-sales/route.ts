import { NextRequest, NextResponse } from "next/server";
import { createServiceClient } from "@/lib/supabase/service";
import { driveConfigured, getAccessToken, listCsvFiles, downloadFile, ensureSubfolder, moveFile, DONE_FOLDER, CHECK_FOLDER } from "@/lib/google/drive";
import { parseFilenameDates, parseDiniiCsv } from "@/lib/sales-csv";

// 取り込み結果に応じて Drive 上でファイルを移す。成功系→処理済み / 失敗→要確認。移動失敗でも取り込みは成功のまま。
async function sortImportedFile(
  token: string, importFolder: string, fileId: string, status: string,
  cache: { done?: string; check?: string },
): Promise<string> {
  const toDone = status === "success" || status === "partial" || status === "skipped";
  const name = toDone ? DONE_FOLDER : CHECK_FOLDER;
  try {
    if (toDone) cache.done ||= await ensureSubfolder(importFolder, DONE_FOLDER, token);
    else cache.check ||= await ensureSubfolder(importFolder, CHECK_FOLDER, token);
    await moveFile(fileId, (toDone ? cache.done : cache.check)!, token);
    return name;
  } catch {
    return "移動できませんでした";
  }
}

// 自動取り込み（Vercel Cron が2時間おきに叩く）。会社ごとに Drive の新しいCSVを読み込む。
//  一度読んだファイル（成功/対象外）は二度読まない。1日分でないファイルは記録だけ残す。
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(req: NextRequest) {
  // Vercel Cron は Authorization: Bearer <CRON_SECRET> を付けてくる
  const secret = process.env.CRON_SECRET;
  const auth = req.headers.get("authorization");
  if (secret && auth !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  if (!driveConfigured()) {
    return NextResponse.json({ error: "Google サービスアカウントが未設定です。" }, { status: 503 });
  }

  const sb = createServiceClient();
  const { data: targets, error } = await sb.rpc("sales_import_targets");
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  const token = await getAccessToken();
  const summary: { tenant: string; imported: number; skipped: number; failed: number }[] = [];

  for (const t of (targets ?? []) as { tenant_id: string; drive_folder_id: string }[]) {
    let imported = 0, skipped = 0, failed = 0;
    const folders: { done?: string; check?: string } = {};
    try {
      const files = await listCsvFiles(t.drive_folder_id, token);
      for (const f of files) {
        const done = await sb.rpc("sales_file_done", { p_tenant: t.tenant_id, p_file_id: f.id });
        if (done.data === true) { skipped++; continue; }
        const { from, to } = parseFilenameDates(f.name);
        let rows: ReturnType<typeof parseDiniiCsv> = [];
        try { if (from && to && from === to) rows = parseDiniiCsv(await downloadFile(f.id, token)); } catch { /* 下で failed に */ }
        const { data: res, error: impErr } = await sb.rpc("import_daily_sales", {
          p_tenant: t.tenant_id, p_file_name: f.name, p_file_id: f.id,
          p_period_from: from, p_period_to: to, p_rows: rows, p_source: "auto",
        });
        const status = impErr ? "failed" : ((res as { status?: string } | null)?.status ?? "failed");
        if (status === "failed") failed++; else imported++;
        // 取り込み後にファイルを移す（成功系→処理済み / 失敗→要確認）。失敗しても取り込みは成功のまま。
        const moved = await sortImportedFile(token, t.drive_folder_id, f.id, status, folders);
        await sb.rpc("set_sales_import_moved", { p_tenant: t.tenant_id, p_file_id: f.id, p_moved: moved });
      }
    } catch {
      failed++;
    }
    summary.push({ tenant: t.tenant_id, imported, skipped, failed });
  }

  return NextResponse.json({ ok: true, summary });
}
