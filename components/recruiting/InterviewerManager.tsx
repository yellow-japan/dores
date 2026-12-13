"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { rc } from "./ui";

type Row = { id: string; display_name: string; sort_order: number; active: boolean; person_id: string | null };

// 面接官の管理（採用部・本部）：登録・名前の変更・並べ替え・休止。実名は画面から入れる。
export default function InterviewerManager({ initial }: { initial: Row[] }) {
  const router = useRouter();
  const sb = createClient();
  const [rows, setRows] = useState<Row[]>(initial);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  async function save(id: string | null, display: string, active: boolean, sort: number) {
    setErr(""); setBusy(true);
    const { error } = await sb.rpc("save_interviewer", { p_id: id, p_name: display, p_active: active, p_sort: sort, p_person: null });
    setBusy(false);
    if (error) { setErr(error.message.replace(/^.*:\s*/, "")); return false; }
    router.refresh();
    return true;
  }

  async function add() {
    if (!name.trim()) return;
    const maxSort = rows.reduce((m, r) => Math.max(m, r.sort_order), 0);
    if (await save(null, name.trim(), true, maxSort + 1)) setName("");
  }

  async function move(i: number, dir: -1 | 1) {
    const j = i + dir;
    if (j < 0 || j >= rows.length) return;
    const a = rows[i], b = rows[j];
    await save(a.id, a.display_name, a.active, b.sort_order);
    await save(b.id, b.display_name, b.active, a.sort_order);
  }

  return (
    <section className={`space-y-3 ${rc.cardLg}`}>
      <h2 className={rc.h2}>面接官の管理</h2>
      <p className={`text-xs ${rc.sub}`}>合否のプルダウンに出る面接官です。休止すると新しい合否では選べなくなります（過去の記録は残ります）。</p>

      <div className="flex flex-wrap items-center gap-2">
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder="面接官の名前" className={rc.field + " w-auto"} />
        <button onClick={add} disabled={busy || !name.trim()} className="rounded-lg bg-black px-3 py-2 text-sm font-black text-white hover:bg-black/85 disabled:opacity-50">追加</button>
      </div>
      {err && <p className={rc.err}>{err}</p>}

      <ul className="divide-y divide-black/10">
        {rows.length === 0 && <li className="py-2 text-sm text-black/50">まだいません。上で追加してください。</li>}
        {rows.map((r, i) => (
          <li key={r.id} className="flex items-center gap-2 py-2">
            <div className="flex flex-col">
              <button onClick={() => move(i, -1)} disabled={busy || i === 0} className="px-1 text-black/50 disabled:opacity-20">▲</button>
              <button onClick={() => move(i, 1)} disabled={busy || i === rows.length - 1} className="px-1 text-black/50 disabled:opacity-20">▼</button>
            </div>
            <input defaultValue={r.display_name} onBlur={(e) => { const v = e.target.value.trim(); if (v && v !== r.display_name) save(r.id, v, r.active, r.sort_order); }}
              className={`${rc.field} flex-1 ${r.active ? "" : "opacity-50 line-through"}`} />
            <button onClick={() => save(r.id, r.display_name, !r.active, r.sort_order)} disabled={busy}
              className={`shrink-0 rounded-lg border px-3 py-1.5 text-xs font-bold ${r.active ? "border-black/20 text-black/70" : "border-emerald-600 text-emerald-700"}`}>
              {r.active ? "休止" : "復帰"}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
