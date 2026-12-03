"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import type { CreateOptions, TaskKind } from "@/lib/tasks";

// タスクを作るフォーム（種類ごとに作れる人・入力が変わる）。create_task 経由。
export default function TaskCreateForm({ options }: { options: CreateOptions }) {
  const router = useRouter();
  const kinds = ([
    { key: "personal", label: "個人", can: options.canPersonal },
    { key: "store", label: "店舗", can: options.managerStores.length > 0 },
    { key: "department", label: "部署", can: options.myDepartments.length > 0 },
    { key: "broadcast", label: "全店一斉", can: options.isMas },
  ] as { key: TaskKind; label: string; can: boolean }[]).filter((k) => k.can);

  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState<TaskKind>(kinds[0]?.key ?? "personal");
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [due, setDue] = useState("");
  const [assignee, setAssignee] = useState("");
  const [storeId, setStoreId] = useState(options.managerStores[0]?.id ?? "");
  const [deptId, setDeptId] = useState(options.myDepartments[0]?.id ?? "");
  const [checklist, setChecklist] = useState("");
  const [targetAll, setTargetAll] = useState(true);
  const [targetStores, setTargetStores] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  if (kinds.length === 0) return null;

  function reset() {
    setTitle(""); setBody(""); setDue(""); setAssignee(""); setChecklist("");
    setTargetAll(true); setTargetStores([]); setErr("");
  }

  async function submit() {
    setErr("");
    if (!title.trim()) { setErr("タイトルを入れてください。"); return; }
    setBusy(true);
    const cl = checklist.split("\n").map((s) => s.trim()).filter(Boolean);
    const args: Record<string, unknown> = {
      p_kind: kind, p_title: title.trim(), p_body: body.trim() || null,
      p_due: due || null,
      p_assignee: kind === "broadcast" ? null : (assignee || null),
      p_store: kind === "store" ? storeId : null,
      p_department: kind === "department" ? deptId : null,
      p_checklist: cl,
      p_target_stores: kind === "broadcast" ? (targetAll ? null : targetStores) : null,
    };
    const { data, error } = await createClient().rpc("create_task", args);
    if (error) { setErr(error.message.replace(/^.*:\s*/, "") || "作れませんでした。"); setBusy(false); return; }
    setBusy(false);
    reset(); setOpen(false);
    if (typeof data === "string") router.push(`/tasks/${data}`);
    else router.refresh();
  }

  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)}
        className="flex min-h-[44px] w-full items-center justify-center gap-1 rounded-xl border border-white/15 bg-white/10 text-sm font-bold text-white hover:bg-white/20">
        ＋ タスクを作る
      </button>
    );
  }

  const field = "w-full rounded-lg border border-white/15 bg-black/30 px-3 py-2 text-sm text-white placeholder:text-white/35 focus:border-white/40 focus:outline-none";

  return (
    <section className="space-y-3 rounded-2xl border border-white/15 bg-black/30 p-4 backdrop-blur-md">
      <div className="flex items-center justify-between">
        <h2 className="text-base font-bold text-white">タスクを作る</h2>
        <button type="button" onClick={() => { reset(); setOpen(false); }} className="text-sm text-white/50 hover:text-white/80">閉じる</button>
      </div>

      {kinds.length > 1 && (
        <div className="flex flex-wrap gap-1.5">
          {kinds.map((k) => (
            <button key={k.key} type="button" onClick={() => setKind(k.key)}
              className={`rounded-lg border px-3 py-1.5 text-xs font-bold ${kind === k.key ? "border-amber-300/50 bg-amber-300/20 text-amber-100" : "border-white/15 bg-white/5 text-white/70 hover:bg-white/10"}`}>
              {k.label}
            </button>
          ))}
        </div>
      )}

      <input className={field} placeholder="タイトル（例：冷蔵庫の棚卸し）" value={title} onChange={(e) => setTitle(e.target.value)} />
      <textarea className={field} placeholder="メモ（任意）" rows={2} value={body} onChange={(e) => setBody(e.target.value)} />

      {kind === "store" && (
        <label className="block text-xs text-white/60">店舗
          <select className={field + " mt-1"} value={storeId} onChange={(e) => setStoreId(e.target.value)}>
            {options.managerStores.map((s) => <option key={s.id} value={s.id} className="bg-neutral-800">{s.name}</option>)}
          </select>
        </label>
      )}
      {kind === "department" && (
        <label className="block text-xs text-white/60">部署
          <select className={field + " mt-1"} value={deptId} onChange={(e) => setDeptId(e.target.value)}>
            {options.myDepartments.map((d) => <option key={d.id} value={d.id} className="bg-neutral-800">{d.name}</option>)}
          </select>
        </label>
      )}

      {kind !== "broadcast" && (
        <label className="block text-xs text-white/60">担当（任意・社員）
          <select className={field + " mt-1"} value={assignee} onChange={(e) => setAssignee(e.target.value)}>
            <option value="" className="bg-neutral-800">{kind === "personal" ? "自分" : "（あとで決める）"}</option>
            {options.people.map((p) => <option key={p.id} value={p.id} className="bg-neutral-800">{p.name}</option>)}
          </select>
        </label>
      )}

      {kind === "broadcast" && (
        <div className="space-y-2">
          <div className="flex gap-1.5">
            <button type="button" onClick={() => setTargetAll(true)} className={`rounded-lg border px-3 py-1.5 text-xs font-bold ${targetAll ? "border-amber-300/50 bg-amber-300/20 text-amber-100" : "border-white/15 bg-white/5 text-white/70"}`}>全店</button>
            <button type="button" onClick={() => setTargetAll(false)} className={`rounded-lg border px-3 py-1.5 text-xs font-bold ${!targetAll ? "border-amber-300/50 bg-amber-300/20 text-amber-100" : "border-white/15 bg-white/5 text-white/70"}`}>店を選ぶ</button>
          </div>
          {!targetAll && (
            <div className="max-h-40 space-y-1 overflow-auto rounded-lg border border-white/10 bg-black/20 p-2">
              {options.allStores.map((s) => (
                <label key={s.id} className="flex items-center gap-2 text-sm text-white/80">
                  <input type="checkbox" checked={targetStores.includes(s.id)}
                    onChange={(e) => setTargetStores((cur) => e.target.checked ? [...cur, s.id] : cur.filter((x) => x !== s.id))} />
                  {s.name}
                </label>
              ))}
            </div>
          )}
        </div>
      )}

      <div className="grid grid-cols-2 gap-2">
        <label className="block text-xs text-white/60">期限（任意）
          <input type="date" className={field + " mt-1"} value={due} onChange={(e) => setDue(e.target.value)} />
        </label>
      </div>

      <label className="block text-xs text-white/60">チェックリスト（1行に1つ・任意）
        <textarea className={field + " mt-1"} rows={3} placeholder={"例：\n火を入れる\n仕込み\n片付け"} value={checklist} onChange={(e) => setChecklist(e.target.value)} />
      </label>

      {err && <p className="text-xs text-rose-300">{err}</p>}
      <button type="button" onClick={submit} disabled={busy}
        className="flex min-h-[44px] w-full items-center justify-center rounded-xl bg-amber-400 text-sm font-black text-black hover:bg-amber-300 disabled:opacity-60">
        {busy ? "作成中…" : "このタスクを作る"}
      </button>
    </section>
  );
}
