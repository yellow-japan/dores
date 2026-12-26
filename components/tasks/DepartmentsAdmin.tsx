"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";

export type DeptLead = { person_id: string; name: string };
export type DeptMember = { person_id: string; name: string; post: string | null };
export type Dept = { id: string; name: string; sort_order: number; leads: DeptLead[]; members: DeptMember[] };

// 本部が部署と「部署の責任者」「部署のメンバー」を登録する画面（register_department / set_department_lead / set_department_member 経由）。
export default function DepartmentsAdmin({ departments, people }: { departments: Dept[]; people: { id: string; name: string }[] }) {
  const router = useRouter();
  const sb = createClient();
  const [newName, setNewName] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [pick, setPick] = useState<Record<string, string>>({});
  const [pickMem, setPickMem] = useState<Record<string, string>>({});
  const [post, setPost] = useState<Record<string, string>>({});

  async function run(fn: () => PromiseLike<{ error: { message: string } | null }>) {
    setErr(""); setBusy(true);
    const { error } = await fn();
    setBusy(false);
    if (error) { setErr(error.message.replace(/^.*:\s*/, "") || "できませんでした。"); return; }
    router.refresh();
  }

  return (
    <div className="space-y-4">
      <section className="rounded-2xl border border-white/15 bg-black/55 p-4 backdrop-blur-md">
        <h2 className="mb-2 text-base font-bold text-white">部署を足す</h2>
        <div className="flex gap-2">
          <input className="flex-1 rounded-lg border border-white/15 bg-black/30 px-3 py-2 text-sm text-white placeholder:text-white/35 focus:outline-none" placeholder="部署名（例：メニュー開発部）" value={newName} onChange={(e) => setNewName(e.target.value)} />
          <button type="button" disabled={busy || !newName.trim()}
            onClick={() => run(async () => { const r = await sb.rpc("register_department", { p_name: newName.trim(), p_sort: departments.length }); if (!r.error) setNewName(""); return r; })}
            className="rounded-lg bg-amber-400 px-4 py-2 text-sm font-black text-black hover:bg-amber-300 disabled:opacity-60">足す</button>
        </div>
      </section>

      {departments.length === 0 ? (
        <p className="rounded-xl bg-white/10 px-3 py-3 text-sm text-white/80">まだ部署がありません。</p>
      ) : (
        <ul className="space-y-3">
          {departments.map((d) => (
            <li key={d.id} className="rounded-2xl border border-white/12 bg-black/55 p-4 backdrop-blur-md">
              <h3 className="font-bold text-white">{d.name}</h3>
              <p className="mt-2 text-xs text-white/55">責任者</p>
              {d.leads.length === 0 ? (
                <p className="text-sm text-white/50">まだいません。</p>
              ) : (
                <ul className="mt-1 flex flex-wrap gap-2">
                  {d.leads.map((l) => (
                    <li key={l.person_id} className="flex items-center gap-1.5 rounded-full border border-white/15 bg-white/10 px-2.5 py-1 text-xs text-white/85">
                      {l.name}
                      <button type="button" disabled={busy} onClick={() => run(() => sb.rpc("set_department_lead", { p_dept: d.id, p_person: l.person_id, p_on: false }))}
                        className="text-white/45 hover:text-rose-300">×</button>
                    </li>
                  ))}
                </ul>
              )}
              <div className="mt-2 flex gap-2">
                <select className="flex-1 rounded-lg border border-white/15 bg-black/30 px-3 py-2 text-sm text-white focus:outline-none"
                  value={pick[d.id] ?? ""} onChange={(e) => setPick((c) => ({ ...c, [d.id]: e.target.value }))}>
                  <option value="" className="bg-neutral-800">責任者を選ぶ…</option>
                  {people.map((p) => <option key={p.id} value={p.id} className="bg-neutral-800">{p.name}</option>)}
                </select>
                <button type="button" disabled={busy || !pick[d.id]}
                  onClick={() => run(async () => { const r = await sb.rpc("set_department_lead", { p_dept: d.id, p_person: pick[d.id], p_on: true }); if (!r.error) setPick((c) => ({ ...c, [d.id]: "" })); return r; })}
                  className="rounded-lg border border-white/15 bg-white/10 px-3 py-2 text-sm font-bold text-white hover:bg-white/20 disabled:opacity-60">足す</button>
              </div>

              <p className="mt-4 text-xs text-white/55">メンバー（部署ページを見られる人）</p>
              {d.members.length === 0 ? (
                <p className="text-sm text-white/50">まだいません。</p>
              ) : (
                <ul className="mt-1 flex flex-wrap gap-2">
                  {d.members.map((m) => (
                    <li key={m.person_id} className="flex items-center gap-1.5 rounded-full border border-white/15 bg-white/10 px-2.5 py-1 text-xs text-white/85">
                      {m.name}{m.post ? `（${m.post}）` : ""}
                      <button type="button" disabled={busy} onClick={() => run(() => sb.rpc("set_department_member", { p_dept: d.id, p_person: m.person_id, p_on: false }))}
                        className="text-white/45 hover:text-rose-300">×</button>
                    </li>
                  ))}
                </ul>
              )}
              <div className="mt-2 flex flex-wrap gap-2">
                <select className="min-w-0 flex-1 rounded-lg border border-white/15 bg-black/30 px-3 py-2 text-sm text-white focus:outline-none"
                  value={pickMem[d.id] ?? ""} onChange={(e) => setPickMem((c) => ({ ...c, [d.id]: e.target.value }))}>
                  <option value="" className="bg-neutral-800">メンバーを選ぶ…</option>
                  {people.map((p) => <option key={p.id} value={p.id} className="bg-neutral-800">{p.name}</option>)}
                </select>
                <input className="w-28 rounded-lg border border-white/15 bg-black/30 px-3 py-2 text-sm text-white placeholder:text-white/35 focus:outline-none"
                  placeholder="役職（任意）" value={post[d.id] ?? ""} onChange={(e) => setPost((c) => ({ ...c, [d.id]: e.target.value }))} />
                <button type="button" disabled={busy || !pickMem[d.id]}
                  onClick={() => run(async () => {
                    const r = await sb.rpc("set_department_member", { p_dept: d.id, p_person: pickMem[d.id], p_on: true, p_position: post[d.id] || null });
                    if (!r.error) { setPickMem((c) => ({ ...c, [d.id]: "" })); setPost((c) => ({ ...c, [d.id]: "" })); }
                    return r;
                  })}
                  className="rounded-lg border border-white/15 bg-white/10 px-3 py-2 text-sm font-bold text-white hover:bg-white/20 disabled:opacity-60">足す</button>
              </div>
            </li>
          ))}
        </ul>
      )}
      {err && <p className="text-xs text-rose-300">{err}</p>}
    </div>
  );
}
