"use client";
import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { saveRosterConfig, attachPortalNumber } from "@/app/(main)/people/roster-sync/actions";

export type ReviewItem = { type: string; legacy: string; reason: string; samePersonId?: string; portalName?: string };
export type ReviewRow = ReviewItem & { personId: string | null };
export type RunRow = {
  id: string; started_at: string; finished_at: string | null; source: string; dry: boolean;
  added: number; resigned: number; transferred: number; roles: number; review: number;
  review_items: ReviewItem[]; error: string | null;
};
type Cfg = { spreadsheet_id: string | null; sheet_store: string; sheet_emp: string; sheet_part: string; enabled: boolean };
type Counts = { added: number; resigned: number; transferred: number; roles: number; review: number };

const dt = (s: string | null) => (s ? s.slice(0, 16).replace("T", " ") : "—");

export default function RosterSyncPanel({ config, runs, review }: { config: Cfg | null; runs: RunRow[]; review: ReviewRow[] }) {
  const router = useRouter();
  const [url, setUrl] = useState(config?.spreadsheet_id ?? "");
  const [enabled, setEnabled] = useState(config?.enabled ?? false);
  const [saveMsg, setSaveMsg] = useState("");
  const [busy, setBusy] = useState<"" | "save" | "dry" | "apply">("");
  const [preview, setPreview] = useState<Counts | null>(null);
  const [previewReview, setPreviewReview] = useState<ReviewItem[] | null>(null);
  const [msg, setMsg] = useState("");

  async function save() {
    setBusy("save"); setSaveMsg("");
    const r = await saveRosterConfig({ url, sheetStore: config?.sheet_store ?? "店舗", sheetEmp: config?.sheet_emp ?? "社員", sheetPart: config?.sheet_part ?? "アルバイト", enabled });
    setBusy("");
    setSaveMsg(r.ok ? "保存しました" : r.error ?? "保存に失敗しました");
    if (r.ok) router.refresh();
  }
  // 要確認「同じ名前の社員」：同じ人なら、その人にポータルの番号を付ける（次の取り込みから同じ人として扱う）
  async function attach(personId: string, legacy: string) {
    if (!window.confirm(`この人にポータルの番号（${legacy}）を付けます。同じ人で合っていますか？`)) return;
    setBusy("save"); setMsg("");
    const r = await attachPortalNumber(personId, legacy);
    setBusy("");
    setMsg(r.ok ? "番号を付けました。もう一度「下見」をすると、同じ人として扱われます。" : r.error ?? "付けられませんでした");
    if (r.ok) router.refresh();
  }
  async function run(dry: boolean) {
    setBusy(dry ? "dry" : "apply"); setMsg("");
    try {
      const res = await fetch("/api/roster-sync", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ dry }) });
      const j = await res.json();
      if (!j.ok) { setMsg(j.error ?? "失敗しました"); setBusy(""); return; }
      if (dry) { setPreview(j.counts); setPreviewReview(j.review ?? []); setMsg("下見です。内容を確認して「反映する」を押してください。"); }
      else { setPreview(null); setPreviewReview(null); setMsg(`反映しました（追加${j.counts.added}・退職${j.counts.resigned}・異動${j.counts.transferred}・役割${j.counts.roles}・要確認${j.counts.review}）`); router.refresh(); }
    } catch (e) { setMsg((e as Error).message); }
    setBusy("");
  }

  const box = "rounded-2xl border border-white/15 bg-neutral-900/90 p-4 backdrop-blur-xl";
  const btn = "rounded-xl px-4 py-2 text-sm font-bold disabled:opacity-50";

  return (
    <div className="mt-3 space-y-4">
      <p className="text-xs text-white/70">ポータルの従業員名簿（店舗・社員・アルバイト）を読んで、DO&rsquo;reS に反映します。<b className="text-white">追加・退職・異動</b>を自動で。ポータルは読むだけ。名前・給与などは読みません。</p>

      {/* 設定 */}
      <div className={box}>
        <p className="text-sm font-bold text-white">スプレッドシート</p>
        <input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="スプレッドシートのURL（またはID）" className="mt-2 w-full rounded-lg border border-white/25 bg-black/45 px-3 py-2 text-sm text-white" />
        <label className="mt-2 flex items-center gap-2 text-sm text-white/85"><input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />毎日の自動取り込みをオンにする（夜2時ごろ）</label>
        <div className="mt-2 flex items-center gap-2">
          <button onClick={save} disabled={busy !== ""} className={`${btn} bg-white/15 text-white`}>{busy === "save" ? "保存中…" : "設定を保存"}</button>
          {saveMsg && <span className="text-sm text-amber-300">{saveMsg}</span>}
        </div>
        <p className="mt-2 text-xs text-white/60">※ スプレッドシートを <code className="text-white/80">dores-sales@dores-517304.iam.gserviceaccount.com</code> に「閲覧者」で共有してください。</p>
      </div>

      {/* 取り込み */}
      <div className={box}>
        <p className="text-sm font-bold text-white">今すぐ取り込む</p>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <button onClick={() => run(true)} disabled={busy !== "" || !config?.spreadsheet_id} className={`${btn} bg-white/15 text-white`}>{busy === "dry" ? "下見中…" : "下見する"}</button>
          <button onClick={() => run(false)} disabled={busy !== "" || !preview} className={`${btn} bg-amber-400 text-black`}>{busy === "apply" ? "反映中…" : "反映する"}</button>
          {msg && <span className="text-sm text-amber-300">{msg}</span>}
        </div>
        {preview && (
          <div className="mt-3 grid grid-cols-5 gap-2 text-center">
            {([["追加", preview.added], ["退職", preview.resigned], ["異動", preview.transferred], ["役割", preview.roles], ["要確認", preview.review]] as const).map(([l, v]) => (
              <div key={l} className="rounded-xl border border-white/12 bg-black/25 px-2 py-2"><p className="text-xs text-white/70">{l}</p><p className="text-lg font-black text-white">{v}</p></div>
            ))}
          </div>
        )}
        {previewReview && previewReview.length > 0 && (
          <ul className="mt-2 space-y-1 text-xs text-amber-200/90">{previewReview.map((r, i) => <li key={i}>要確認：{r.reason}（旧番号 {r.legacy}）</li>)}</ul>
        )}
      </div>

      {/* 要確認（直近） */}
      {review.length > 0 && (
        <div className={box}>
          <p className="text-sm font-bold text-white">要確認（直近の取り込み）</p>
          <ul className="mt-2 space-y-1.5">
            {review.map((r, i) => (
              <li key={i} className="flex items-center justify-between gap-2 text-sm text-white/85">
                <span>{r.reason}<span className="ml-1 text-xs text-white/55">旧番号 {r.legacy}</span></span>
                {r.personId && <Link href={`/people/person/${r.personId}`} className="shrink-0 text-xs text-amber-300 underline">人材ページ</Link>}
                {!r.personId && r.type === "same_name" && r.samePersonId && (
                  <span className="flex shrink-0 items-center gap-2">
                    <Link href={`/people/person/${r.samePersonId}`} className="text-xs text-amber-300 underline">その人</Link>
                    <button onClick={() => attach(r.samePersonId!, r.legacy)} disabled={busy !== ""} className="rounded border border-amber-300/50 px-2 py-0.5 text-xs text-amber-200 disabled:opacity-50">同じ人（番号を付ける）</button>
                  </span>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* 記録 */}
      <div className={box}>
        <p className="text-sm font-bold text-white">取り込みの記録</p>
        <div className="mt-2 overflow-x-auto">
          <table className="w-full min-w-[520px] text-xs">
            <thead className="text-white/70"><tr><th className="px-2 py-1 text-left">日時</th><th>種類</th><th>追加</th><th>退職</th><th>異動</th><th>役割</th><th>要確認</th></tr></thead>
            <tbody>
              {runs.length === 0 ? <tr><td colSpan={7} className="px-2 py-3 text-center text-white/60">まだありません</td></tr> : runs.map((r) => (
                <tr key={r.id} className="border-t border-white/10 text-center text-white/85">
                  <td className="px-2 py-1 text-left">{dt(r.finished_at ?? r.started_at)}</td>
                  <td>{r.source === "cron" ? "自動" : "手動"}{r.dry ? "(下見)" : ""}</td>
                  <td>{r.added}</td><td>{r.resigned}</td><td>{r.transferred}</td><td>{r.roles}</td><td>{r.review}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
