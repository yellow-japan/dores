"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";

// 本部：採用部の指定と、応募の入口マスタの追加。
export default function RecruitAdmin({
  departments, sources,
}: { departments: { id: string; name: string; is_recruiting: boolean }[]; sources: { id: string; name: string }[] }) {
  const router = useRouter();
  const sb = createClient();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [newSource, setNewSource] = useState("");

  async function toggleDept(id: string, on: boolean) {
    setBusy(true); await sb.rpc("set_department_recruiting", { p_dept: id, p_on: on }); setBusy(false); router.refresh();
  }
  async function addSource() {
    if (!newSource.trim()) return;
    setErr(""); setBusy(true);
    const { error } = await sb.rpc("add_recruit_source", { p_name: newSource.trim() });
    setBusy(false);
    if (error) { setErr(error.message.replace(/^.*:\s*/, "")); return; }
    setNewSource(""); router.refresh();
  }

  return (
    <details className="rounded-2xl border border-white/12 bg-black/25 p-4">
      <summary className="cursor-pointer text-sm font-bold text-white">本部の設定（採用部・応募の入口）</summary>
      <div className="mt-3 space-y-4">
        <div>
          <p className="mb-1.5 text-xs text-white/55">どの部署が「採用部」か（チェックした部署の人が応募者を見られる）</p>
          <div className="space-y-1">
            {departments.length === 0 && <p className="text-xs text-white/40">部署がありません。先に部署を登録してください。</p>}
            {departments.map((d) => (
              <label key={d.id} className="flex items-center gap-2 rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-sm text-white">
                <input type="checkbox" checked={d.is_recruiting} disabled={busy} onChange={(e) => toggleDept(d.id, e.target.checked)} /> {d.name}
              </label>
            ))}
          </div>
        </div>
        <div>
          <p className="mb-1.5 text-xs text-white/55">応募の入口（分析の集計軸）</p>
          <div className="mb-2 flex flex-wrap gap-1.5">
            {sources.map((s) => <span key={s.id} className="rounded-full bg-white/10 px-2.5 py-1 text-xs text-white">{s.name}</span>)}
          </div>
          <div className="flex gap-2">
            <input value={newSource} onChange={(e) => setNewSource(e.target.value)} placeholder="入口を足す（例：タウンワーク）"
              className="flex-1 rounded-lg border border-white/15 bg-black/30 px-3 py-1.5 text-sm text-white placeholder-white/35 outline-none focus:border-white/40" />
            <button onClick={addSource} disabled={busy} className="rounded-lg border border-white/20 bg-white/10 px-3 py-1.5 text-sm font-bold text-white hover:bg-white/20">足す</button>
          </div>
          {err && <p className="mt-1 text-xs text-rose-300">{err}</p>}
        </div>
      </div>
    </details>
  );
}
