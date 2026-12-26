"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { sc } from "./ui";
import type { SalesConfig } from "@/lib/sales";

// 本部：自動取り込みの設定（フォルダ）・手動取り込み（CSVドラッグ）・過去分のまとめ取り込み。
export default function SalesImportPanel({ config }: { config: SalesConfig }) {
  const router = useRouter();
  const sb = createClient();

  const [folder, setFolder] = useState(config.drive_folder_id ?? "");
  const [enabled, setEnabled] = useState(config.enabled);
  const [cfgMsg, setCfgMsg] = useState(""); const [cfgErr, setCfgErr] = useState(""); const [cfgBusy, setCfgBusy] = useState(false);

  const [upMsg, setUpMsg] = useState(""); const [upErr, setUpErr] = useState(""); const [upBusy, setUpBusy] = useState(false);
  const [drag, setDrag] = useState(false);

  const [from, setFrom] = useState(""); const [bfMsg, setBfMsg] = useState(""); const [bfErr, setBfErr] = useState(""); const [bfBusy, setBfBusy] = useState(false);
  const [bfDiag, setBfDiag] = useState<{ listed: number; matched: number; sampleNames: string[]; folderId?: string; folderVisible?: boolean; folderName?: string | null; serviceAccount?: string | null; tokenEmail?: string | null; folderError?: string | null } | null>(null);

  // ドライブのフォルダURL（リンク）を貼ってもOK。フォルダIDを自動で取り出す。
  function extractFolderId(input: string): string {
    const s = input.trim();
    const m = s.match(/\/folders\/([A-Za-z0-9_-]{10,})/) ?? s.match(/[?&]id=([A-Za-z0-9_-]{10,})/);
    return m ? m[1] : s;
  }

  async function saveConfig() {
    setCfgMsg(""); setCfgErr(""); setCfgBusy(true);
    const id = extractFolderId(folder);
    const { error } = await sb.rpc("set_sales_import_config", { p_folder: id || null, p_enabled: enabled });
    setCfgBusy(false);
    if (error) { setCfgErr(error.message.replace(/^.*:\s*/, "")); return; }
    setFolder(id);
    setCfgMsg("保存しました。" + (id && id !== folder.trim() ? "（リンクからフォルダIDを取り出しました）" : "")); router.refresh();
  }

  async function uploadFiles(files: FileList | File[]) {
    setUpMsg(""); setUpErr(""); setUpBusy(true);
    let ok = 0, held = 0, ng = 0;
    for (const f of Array.from(files)) {
      if (!/\.csv$/i.test(f.name)) { ng++; continue; }
      try {
        const text = await f.text();
        const res = await fetch("/api/sales/import", {
          method: "POST", headers: { "content-type": "application/json" },
          body: JSON.stringify({ file_name: f.name, text }),
        });
        const json = await res.json().catch(() => ({}));
        if (!res.ok) { ng++; if (!upErr) setUpErr(json?.error || "取り込みに失敗しました。"); }
        else { ok++; held += json?.result?.held ?? 0; }
      } catch { ng++; }
    }
    setUpBusy(false);
    setUpMsg(`取り込み：${ok}件完了${held ? `・保留 ${held}店（対応表をご確認ください）` : ""}${ng ? `・できなかったもの ${ng}件` : ""}`);
    router.refresh();
  }

  async function runBackfill() {
    setBfMsg(""); setBfErr(""); setBfDiag(null); setBfBusy(true);
    const res = await fetch("/api/sales/backfill", {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ from }),
    });
    const json = await res.json().catch(() => ({}));
    setBfBusy(false);
    if (!res.ok) { setBfErr(json?.error || "できませんでした。"); return; }
    setBfMsg(`取り込み ${json.imported}件${json.failed ? `・失敗 ${json.failed}件` : ""}${json.remaining ? `・残り ${json.remaining}件（「もう一度」で続けられます）` : "・完了"}`);
    if (json.diag) setBfDiag(json.diag);
    router.refresh();
  }

  return (
    <div className="space-y-4">
      {/* 自動取り込みの設定 */}
      <section className={sc.card + " space-y-3"}>
        <h2 className={sc.h2}>自動取り込みの設定</h2>
        <p className="text-xs text-white/55">DO&rsquo;reS 専用の Google サービスアカウントに、CSV の入ったドライブのフォルダを「閲覧者」で共有してください。そのフォルダの ID をここに入れます（2時間おきに自動で読み込みます）。</p>
        <label className="block space-y-1">
          <span className="text-xs text-white/55">ドライブのフォルダ ID（フォルダのリンクを貼ってもOK）</span>
          <input value={folder} onChange={(e) => setFolder(e.target.value)} className={`${sc.field} w-full`} placeholder="フォルダのリンクを貼り付け（またはID）" />
        </label>
        <label className="flex items-center gap-2 text-sm text-white/80">
          <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} /> 自動取り込みを有効にする
        </label>
        {cfgErr && <p className={sc.err}>{cfgErr}</p>}
        {cfgMsg && <p className={sc.okMsg}>{cfgMsg}</p>}
        <button onClick={saveConfig} disabled={cfgBusy} className={sc.btn}>{cfgBusy ? "保存中…" : "設定を保存"}</button>
      </section>

      {/* 手動取り込み */}
      <section className={sc.card + " space-y-3"}>
        <h2 className={sc.h2}>手動で取り込む（予備）</h2>
        <div
          onDragOver={(e) => { e.preventDefault(); setDrag(true); }}
          onDragLeave={() => setDrag(false)}
          onDrop={(e) => { e.preventDefault(); setDrag(false); if (e.dataTransfer.files?.length) uploadFiles(e.dataTransfer.files); }}
          className={`rounded-xl border-2 border-dashed px-4 py-8 text-center text-sm ${drag ? "border-white/60 bg-white/10" : "border-white/20"} text-white/70`}
        >
          ここに CSV をドラッグ＆ドロップ、または
          <label className="ml-1 cursor-pointer underline">
            ファイルを選ぶ
            <input type="file" accept=".csv" multiple className="hidden" onChange={(e) => { if (e.target.files?.length) uploadFiles(e.target.files); }} />
          </label>
          <p className="mt-1 text-xs text-white/55">ファイル名の日付（YYYYMMDD-YYYYMMDD）で日付を判定します。1日分のみ取り込みます。</p>
        </div>
        {upBusy && <p className="text-sm text-white/60">取り込み中…</p>}
        {upErr && <p className={sc.err}>{upErr}</p>}
        {upMsg && <p className={sc.okMsg}>{upMsg}</p>}
      </section>

      {/* 過去分 */}
      <section className={sc.card + " space-y-3"}>
        <h2 className={sc.h2}>過去分をまとめて取り込む（1回ずつ）</h2>
        <p className="text-xs text-white/55">ドライブにある過去の CSV を、開始日以降ぶんまとめて取り込みます。多いときは何回かに分けて実行してください。</p>
        <div className="flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-1 text-xs text-white/70">開始日
            <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className={sc.field} />
          </label>
          <button onClick={runBackfill} disabled={bfBusy || !from} className={sc.btnSub}>{bfBusy ? "取り込み中…" : "まとめて取り込む"}</button>
        </div>
        {bfErr && <p className={sc.err}>{bfErr}</p>}
        {bfMsg && <p className={sc.okMsg}>{bfMsg}</p>}
        {bfDiag && (
          <div className="rounded-lg border border-white/15 bg-black/20 px-3 py-2 text-xs text-white/70">
            {bfDiag.serviceAccount && <p className="break-all">設定のサービスアカウント：<b className="text-white">{bfDiag.serviceAccount}</b></p>}
            {bfDiag.tokenEmail && <p className="break-all">実際のアカウント(Google)：<b className="text-white">{bfDiag.tokenEmail}</b><br /><span className="text-white/60">（このメールに、フォルダを「編集者」で共有してください）</span></p>}
            <p className="mt-1">読み込み中のフォルダ：<b className="text-white">{bfDiag.folderVisible ? (bfDiag.folderName ?? "（名前不明）") : "見えていません"}</b></p>
            {bfDiag.folderError && <p className="break-all text-rose-300/90">フォルダ取得エラー：{bfDiag.folderError}</p>}
            {bfDiag.folderId && <p className="break-all text-white/55">ID: {bfDiag.folderId}</p>}
            <p className="mt-1">フォルダで見えたCSV：<b className="text-white">{bfDiag.listed}</b> 件／取り込み対象（1日分）：<b className="text-white">{bfDiag.matched}</b> 件</p>
            {bfDiag.folderVisible === false && <p className="mt-1 text-rose-300/90">このフォルダがサービスアカウントから見えていません。フォルダIDが違うか、共有がまだです。</p>}
            {bfDiag.folderVisible && bfDiag.listed === 0 && <p className="mt-1 text-amber-300/90">フォルダは見えていますが中身が0件です（共有の反映待ちのことがあります。少し待って再実行）。</p>}
            {bfDiag.listed > 0 && bfDiag.matched === 0 && (
              <p className="mt-1 text-amber-300/90">ファイルは見えていますが、名前から日付が読めていません。下の名前を代表にご相談ください。</p>
            )}
            {bfDiag.sampleNames?.length > 0 && (
              <p className="mt-1 break-all text-white/50">ファイル名の例：{bfDiag.sampleNames.join(" ／ ")}</p>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
