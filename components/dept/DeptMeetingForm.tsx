"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { SC, DCard, inputCls, inputStyle, btnPrimary, btnSoft } from "./ui";
import { errText } from "./DeptPageView";

type Todo = { text: string; assignee: string; due: string };

// いまの日本時間を datetime-local の形（YYYY-MM-DDTHH:MM）で
function nowLocal(): string {
  const d = new Date(Date.now() + 9 * 3600e3);
  return d.toISOString().slice(0, 16);
}
const toIso = (v: string) => (v ? `${v}:00+09:00` : null);

// 部署ミーティングの記録。話したこと・決まったこと・次回の日時・やること（部署のタスクになる。作れるのは責任者と本部）。
export default function DeptMeetingForm({ deptId, deptName, typeId, canMakeTasks, members }: { deptId: string; deptName: string; typeId: string; canMakeTasks: boolean; members: { id: string; name: string }[] }) {
  const router = useRouter();
  const [heldAt, setHeldAt] = useState(nowLocal);
  const [talk, setTalk] = useState("");
  const [decisions, setDecisions] = useState("");
  const [nextAt, setNextAt] = useState("");
  const [todos, setTodos] = useState<Todo[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  async function save(status: "draft" | "final") {
    setBusy(true); setErr("");
    const sb = createClient();
    const { data: noteId, error } = await sb.rpc("save_meeting_note", {
      p_id: null, p_type: typeId, p_store: null, p_dept: deptId, p_title: `${deptName} 部署ミーティング`,
      p_held_at: toIso(heldAt), p_status: status, p_answers: { talk, next_at: toIso(nextAt) ?? "" },
      p_decisions: decisions, p_participants: [], p_metrics: {},
    });
    if (error || !noteId) { setBusy(false); setErr(errText(error)); return; }
    for (const t of todos.filter((x) => x.text.trim())) {
      const r = await sb.rpc("add_meeting_todo", { p_note: noteId, p_text: t.text.trim(), p_assignee: t.assignee || null, p_due: t.due || null });
      if (r.error) { setBusy(false); setErr(`記録は保存しました。やることの一部をタスクにできませんでした：${errText(r.error)}`); return; }
    }
    router.push(`/dept/${deptId}`);
    router.refresh();
  }
  const setTodo = (i: number, patch: Partial<Todo>) => setTodos((c) => c.map((t, j) => (j === i ? { ...t, ...patch } : t)));

  return (
    <div className="mx-auto flex w-full max-w-xl flex-col gap-3">
      <DCard title="部署ミーティングの記録" right={
        <Link href={`/dept/${deptId}`} className="flex min-h-11 items-center text-[13px] font-bold" style={{ color: SC.strong }}>‹ 部署へ</Link>
      }>
        <p className="m-0 text-[22px] font-semibold" style={{ fontFamily: SC.serif }}>{deptName}</p>
        <label className="flex flex-col gap-1 text-xs font-bold" style={{ color: SC.sub }}>した日時
          <input type="datetime-local" className={inputCls} style={inputStyle} value={heldAt} onChange={(e) => setHeldAt(e.target.value)} />
        </label>
        <label className="flex flex-col gap-1 text-xs font-bold" style={{ color: SC.sub }}>話したこと
          <textarea className={inputCls} style={inputStyle} rows={4} value={talk} onChange={(e) => setTalk(e.target.value)} />
        </label>
        <label className="flex flex-col gap-1 text-xs font-bold" style={{ color: SC.sub }}>決まったこと
          <textarea className={inputCls} style={inputStyle} rows={3} value={decisions} onChange={(e) => setDecisions(e.target.value)} />
        </label>
        <label className="flex flex-col gap-1 text-xs font-bold" style={{ color: SC.sub }}>次回の日時
          <input type="datetime-local" className={inputCls} style={inputStyle} value={nextAt} onChange={(e) => setNextAt(e.target.value)} />
        </label>
      </DCard>

      {canMakeTasks && <DCard title="次回までにやること" right={
        <button type="button" onClick={() => setTodos((c) => [...c, { text: "", assignee: "", due: "" }])} className="flex min-h-11 items-center text-[13px] font-bold" style={{ color: SC.strong }}>＋ 足す</button>
      }>
        <p className="m-0 text-xs" style={{ color: SC.sub }}>保存すると、部署のタスクになります。</p>
        {todos.map((t, i) => (
          <div key={i} className="flex flex-col gap-2 rounded-xl p-3" style={{ background: SC.box }}>
            <div className="flex gap-2">
              <input className={inputCls} style={inputStyle} placeholder="やること" value={t.text} onChange={(e) => setTodo(i, { text: e.target.value })} />
              <button type="button" aria-label="外す" onClick={() => setTodos((c) => c.filter((_, j) => j !== i))} className="flex size-11 shrink-0 items-center justify-center rounded-lg text-base" style={{ color: SC.red }}>×</button>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <select aria-label="担当" className={inputCls} style={inputStyle} value={t.assignee} onChange={(e) => setTodo(i, { assignee: e.target.value })}>
                <option value="">担当（あとで）</option>
                {members.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
              </select>
              <input type="date" aria-label="期限" className={inputCls} style={inputStyle} value={t.due} onChange={(e) => setTodo(i, { due: e.target.value })} />
            </div>
          </div>
        ))}
      </DCard>}

      <div className="grid grid-cols-2 gap-2">
        <button type="button" disabled={busy} onClick={() => save("draft")} className={btnSoft} style={{ background: SC.card, color: SC.text }}>下書きで保存</button>
        <button type="button" disabled={busy} onClick={() => save("final")} className={btnPrimary} style={{ background: SC.accent }}>記録する</button>
      </div>
      {err && <p className={`m-0 rounded-xl px-3 py-2 text-sm`} style={{ background: SC.card, color: SC.red }}>{err}</p>}
    </div>
  );
}
