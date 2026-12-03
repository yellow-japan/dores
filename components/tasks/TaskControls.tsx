"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import type { ChecklistItem, TaskStatus } from "@/lib/tasks";

const STEPS: { key: TaskStatus; label: string }[] = [
  { key: "todo", label: "未着手" }, { key: "doing", label: "進行中" }, { key: "done", label: "完了" },
];

// 状態の切り替え・チェックリスト・期限の延長（can_edit_task の人だけ）。すべて関数経由。
export default function TaskControls({
  taskId, status, canEdit, checklist, dueOn,
}: { taskId: string; status: TaskStatus; canEdit: boolean; checklist: ChecklistItem[]; dueOn: string | null }) {
  const router = useRouter();
  const sb = createClient();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [newItem, setNewItem] = useState("");
  const [extOpen, setExtOpen] = useState(false);
  const [extDue, setExtDue] = useState(dueOn ?? "");
  const [extReason, setExtReason] = useState("");

  async function run(fn: () => PromiseLike<{ error: { message: string } | null }>) {
    setErr(""); setBusy(true);
    const { error } = await fn();
    setBusy(false);
    if (error) { setErr(error.message.replace(/^.*:\s*/, "") || "できませんでした。"); return; }
    router.refresh();
  }

  const done = checklist.filter((c) => c.done).length;

  return (
    <div className="space-y-4">
      {canEdit && (
        <div>
          <p className="mb-1.5 text-xs text-white/55">状態</p>
          <div className="flex gap-1.5">
            {STEPS.map((s) => (
              <button key={s.key} type="button" disabled={busy}
                onClick={() => run(() => sb.rpc("set_task_status", { p_task: taskId, p_status: s.key }))}
                className={`flex-1 rounded-lg border px-3 py-2 text-sm font-bold disabled:opacity-60 ${status === s.key ? (s.key === "done" ? "border-emerald-400/50 bg-emerald-400/20 text-emerald-100" : "border-amber-300/50 bg-amber-300/20 text-amber-100") : "border-white/15 bg-white/5 text-white/70 hover:bg-white/10"}`}>
                {s.label}
              </button>
            ))}
          </div>
        </div>
      )}

      {(checklist.length > 0 || canEdit) && (
        <div>
          <p className="mb-1.5 text-xs text-white/55">チェックリスト {checklist.length > 0 && <span className="text-white/40">（{done}/{checklist.length}）</span>}</p>
          <ul className="space-y-1.5">
            {checklist.map((c) => (
              <li key={c.id}>
                <label className={`flex items-center gap-2 rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-sm ${canEdit ? "cursor-pointer hover:bg-white/10" : ""}`}>
                  <input type="checkbox" checked={c.done} disabled={!canEdit || busy}
                    onChange={(e) => run(() => sb.rpc("toggle_checklist_item", { p_item: c.id, p_done: e.target.checked }))} />
                  <span className={c.done ? "text-white/45 line-through" : "text-white/90"}>{c.label}</span>
                  {c.done && c.done_by_name && <span className="ml-auto text-[10px] text-white/35">{c.done_by_name}</span>}
                </label>
              </li>
            ))}
          </ul>
          {canEdit && (
            <div className="mt-2 flex gap-2">
              <input className="flex-1 rounded-lg border border-white/15 bg-black/30 px-3 py-2 text-sm text-white placeholder:text-white/35 focus:outline-none" placeholder="手順を足す" value={newItem} onChange={(e) => setNewItem(e.target.value)} />
              <button type="button" disabled={busy || !newItem.trim()}
                onClick={() => run(async () => { const r = await sb.rpc("add_checklist_item", { p_task: taskId, p_label: newItem.trim() }); setNewItem(""); return r; })}
                className="rounded-lg border border-white/15 bg-white/10 px-3 py-2 text-sm font-bold text-white hover:bg-white/20 disabled:opacity-60">足す</button>
            </div>
          )}
        </div>
      )}

      {canEdit && (
        <div>
          {!extOpen ? (
            <button type="button" onClick={() => setExtOpen(true)} className="text-xs font-bold text-white/70 underline hover:text-white">期限を延ばす（理由が要ります）</button>
          ) : (
            <div className="space-y-2 rounded-lg border border-white/10 bg-white/5 p-3">
              <p className="text-xs text-white/60">新しい期限と、延ばす理由</p>
              <input type="date" className="w-full rounded-lg border border-white/15 bg-black/30 px-3 py-2 text-sm text-white focus:outline-none" value={extDue} onChange={(e) => setExtDue(e.target.value)} />
              <input className="w-full rounded-lg border border-white/15 bg-black/30 px-3 py-2 text-sm text-white placeholder:text-white/35 focus:outline-none" placeholder="理由を一言" value={extReason} onChange={(e) => setExtReason(e.target.value)} />
              <div className="flex gap-2">
                <button type="button" disabled={busy || !extDue || !extReason.trim()}
                  onClick={() => run(async () => { const r = await sb.rpc("extend_task_due", { p_task: taskId, p_new_due: extDue, p_reason: extReason.trim() }); if (!r.error) { setExtOpen(false); setExtReason(""); } return r; })}
                  className="rounded-lg bg-amber-400 px-3 py-2 text-sm font-black text-black hover:bg-amber-300 disabled:opacity-60">延長する</button>
                <button type="button" onClick={() => setExtOpen(false)} className="rounded-lg border border-white/15 px-3 py-2 text-sm text-white/70">やめる</button>
              </div>
            </div>
          )}
        </div>
      )}

      {err && <p className="text-xs text-rose-300">{err}</p>}
    </div>
  );
}
