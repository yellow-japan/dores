"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import type { Target } from "@/lib/tasks";

// 一斉タスク：店ごとの完了。本部は全店の状況を見られる。自分が担当の店は「完了」を押せる（任意で写真）。
export default function BroadcastPanel({
  taskId, tenantId, targets, manageableStoreIds,
}: { taskId: string; tenantId: string; targets: Target[]; manageableStoreIds: string[] }) {
  const router = useRouter();
  const sb = createClient();
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState("");
  const manage = new Set(manageableStoreIds);
  const doneCount = targets.filter((t) => t.status === "done").length;

  async function toggle(storeId: string, done: boolean, file?: File | null) {
    setErr(""); setBusy(storeId);
    let photoPath: string | null = null;
    if (done && file) {
      // クリック時のハンドラ内。ファイル名の重複を避けるための時刻（描画ではない）
      // eslint-disable-next-line react-hooks/purity
      const path = `${tenantId}/${taskId}/${storeId}/${Date.now()}_${file.name.replace(/[^\w.\-]/g, "_")}`;
      const up = await sb.storage.from("task-photos").upload(path, file, { upsert: false });
      if (up.error) { setErr("写真をあげられませんでした。"); setBusy(null); return; }
      photoPath = path;
    }
    const { error } = await sb.rpc("complete_store_target", { p_task: taskId, p_store: storeId, p_done: done, p_photo_path: photoPath });
    setBusy(null);
    if (error) { setErr(error.message.replace(/^.*:\s*/, "") || "できませんでした。"); return; }
    router.refresh();
  }

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between">
        <p className="text-xs text-white/55">店ごとの完了</p>
        <span className="rounded-full bg-white/10 px-2 py-0.5 text-xs font-bold text-white/80">{doneCount}/{targets.length} 完了</span>
      </div>
      <ul className="space-y-1.5">
        {targets.map((t) => {
          const canPress = manage.has(t.store_id);
          return (
            <li key={t.store_id} className={`rounded-lg border px-3 py-2 ${t.status === "done" ? "border-emerald-400/30 bg-emerald-400/10" : "border-white/10 bg-white/5"}`}>
              <div className="flex items-center gap-2">
                <span className={`grid h-5 w-5 shrink-0 place-items-center rounded text-[11px] font-black ${t.status === "done" ? "bg-emerald-400 text-black" : "bg-white/15 text-white/70"}`}>{t.status === "done" ? "✓" : "—"}</span>
                <span className="font-bold text-white">{t.store_name}</span>
                {t.photo_path && <span className="text-[10px] text-white/45">📷 写真あり</span>}
                {t.status === "done" && t.completed_by_name && <span className="ml-auto text-[10px] text-white/40">{t.completed_by_name}</span>}
              </div>
              {canPress && (
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  {t.status === "done" ? (
                    <button type="button" disabled={busy === t.store_id} onClick={() => toggle(t.store_id, false)}
                      className="rounded-lg border border-white/15 px-3 py-1.5 text-xs font-bold text-white/80 hover:bg-white/10 disabled:opacity-60">取り消す</button>
                  ) : (
                    <>
                      <label className="rounded-lg border border-white/15 bg-white/10 px-3 py-1.5 text-xs font-bold text-white hover:bg-white/20 cursor-pointer">
                        写真をつけて完了
                        <input type="file" accept="image/*" className="hidden" disabled={busy === t.store_id}
                          onChange={(e) => toggle(t.store_id, true, e.target.files?.[0] ?? null)} />
                      </label>
                      <button type="button" disabled={busy === t.store_id} onClick={() => toggle(t.store_id, true)}
                        className="rounded-lg bg-emerald-400 px-3 py-1.5 text-xs font-black text-black hover:bg-emerald-300 disabled:opacity-60">完了にする</button>
                    </>
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ul>
      {err && <p className="text-xs text-rose-300">{err}</p>}
    </div>
  );
}
