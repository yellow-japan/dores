"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { jstLabel, type DeptIdea } from "@/lib/dept";
import { SC, DCard, inputCls, inputStyle, btnPrimary, btnSoft } from "./ui";
import { errText } from "./DeptPageView";

type Status = "open" | "decided" | "passed";
const TABS: { key: Status; label: string }[] = [
  { key: "open", label: "話し合い中" }, { key: "decided", label: "決まった" }, { key: "passed", label: "見送り" },
];

// 部署の案（ポータルの「部署の仮案」）。出す・コメントは部署の人、決める・見送るは責任者と本部。消さない。
export default function DeptIdeas(props: {
  deptId: string; canManage: boolean; ideas: DeptIdea[]; counts: Record<Status, number>;
  members: { id: string; name: string }[]; tasksAvailable: boolean;
}) {
  const router = useRouter();
  const [tab, setTab] = useState<Status>("open");
  const [adding, setAdding] = useState(false);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const list = props.ideas.filter((i) => i.status === tab);

  async function add() {
    setBusy(true); setErr("");
    const { error } = await createClient().rpc("dept_add_idea", { p_dept: props.deptId, p_title: title, p_body: body });
    setBusy(false);
    if (error) { setErr(errText(error)); return; }
    setTitle(""); setBody(""); setAdding(false); setTab("open"); router.refresh();
  }

  return (
    <DCard id="ideas" title="部署の案" right={!adding && (
      <button type="button" onClick={() => setAdding(true)} className="flex min-h-11 items-center text-[13px] font-bold" style={{ color: SC.strong }}>＋ 案を出す</button>
    )}>
      {adding && (
        <div className="flex flex-col gap-2 rounded-xl p-3" style={{ background: SC.box }}>
          <input className={inputCls} style={inputStyle} maxLength={120} placeholder="タイトル" value={title} onChange={(e) => setTitle(e.target.value)} />
          <textarea className={inputCls} style={inputStyle} rows={3} placeholder="中身（なくてもよい）" value={body} onChange={(e) => setBody(e.target.value)} />
          <div className="flex gap-2">
            <button type="button" disabled={busy || !title.trim()} onClick={add} className={btnPrimary} style={{ background: SC.accent }}>出す</button>
            <button type="button" disabled={busy} onClick={() => setAdding(false)} className={btnSoft} style={{ background: SC.card }}>やめる</button>
          </div>
          {err && <p className="m-0 text-xs" style={{ color: SC.red }}>{err}</p>}
        </div>
      )}
      <div role="tablist" className="grid grid-cols-3 gap-1 rounded-xl p-1" style={{ background: SC.box }}>
        {TABS.map((t) => (
          <button key={t.key} type="button" role="tab" aria-selected={tab === t.key} onClick={() => setTab(t.key)}
            className="min-h-10 rounded-lg px-1 text-[13px] font-bold"
            style={tab === t.key ? { background: SC.accent, color: "#FFFFFF" } : { color: SC.sub }}>
            {t.label} {props.counts[t.key] ?? 0}
          </button>
        ))}
      </div>
      {list.length === 0 ? (
        <p className="m-0 text-sm" style={{ color: SC.sub }}>{tab === "open" ? "話し合い中の案はありません。" : tab === "decided" ? "決まった案はまだありません。" : "見送った案はありません。"}</p>
      ) : (
        <ul className="m-0 flex list-none flex-col gap-2 p-0">
          {list.map((i) => <IdeaItem key={i.id} idea={i} canManage={props.canManage} members={props.members} tasksAvailable={props.tasksAvailable} />)}
        </ul>
      )}
    </DCard>
  );
}

function IdeaItem({ idea, canManage, members, tasksAvailable }: { idea: DeptIdea; canManage: boolean; members: { id: string; name: string }[]; tasksAvailable: boolean }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<"" | "decide" | "pass">("");
  const [comment, setComment] = useState("");
  const [makeTask, setMakeTask] = useState(true);
  const [due, setDue] = useState("");
  const [assignee, setAssignee] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  async function run(fn: () => PromiseLike<{ error: { message: string } | null }>, after: () => void) {
    setBusy(true); setErr("");
    const { error } = await fn();
    setBusy(false);
    if (error) { setErr(errText(error)); return; }
    after(); router.refresh();
  }
  const sb = createClient();

  return (
    <li className="flex flex-col gap-2 rounded-xl px-3 py-2.5" style={{ background: SC.box }}>
      <button type="button" onClick={() => setOpen((v) => !v)} className="flex flex-col items-start gap-0.5 text-left">
        <span className="break-words text-sm font-bold">{idea.title}</span>
        <span className="text-xs" style={{ color: SC.sub }}>
          {idea.created_by_name ?? "—"}・{jstLabel(idea.created_at, false)}{idea.comments.length ? `・コメント${idea.comments.length}` : ""}
          {idea.status !== "open" && idea.decided_at ? `・${idea.status === "decided" ? "決めた" : "見送った"}：${idea.decided_by_name ?? "—"}` : ""}
        </span>
      </button>
      {open && (
        <div className="flex flex-col gap-2">
          {idea.body && <p className="m-0 whitespace-pre-wrap break-words text-sm" style={{ color: SC.body }}>{idea.body}</p>}
          {idea.status === "passed" && idea.pass_reason && (
            <p className="m-0 break-words rounded-lg px-2.5 py-2 text-sm" style={{ background: SC.card }}><span className="text-xs font-bold" style={{ color: SC.sub }}>見送りの理由 </span>{idea.pass_reason}</p>
          )}
          {idea.status === "decided" && idea.task_id && (
            tasksAvailable
              ? <Link href={`/tasks/${idea.task_id}`} className="text-[13px] font-bold" style={{ color: SC.strong }}>つながったタスクを見る ›{idea.task_status === "done" ? "（完了）" : ""}</Link>
              : <span className="text-xs" style={{ color: SC.sub }}>タスクになっています{idea.task_status === "done" ? "（完了）" : ""}</span>
          )}
          {idea.comments.length > 0 && (
            <ul className="m-0 flex list-none flex-col gap-1 p-0">
              {idea.comments.map((c) => (
                <li key={c.id} className="rounded-lg px-2.5 py-1.5 text-sm" style={{ background: SC.card }}>
                  <span className="block text-[11px]" style={{ color: SC.sub }}>{c.by ?? "—"}・{jstLabel(c.at)}</span>
                  <span className="whitespace-pre-wrap break-words">{c.body}</span>
                </li>
              ))}
            </ul>
          )}
          <div className="flex gap-2">
            <input className={inputCls} style={inputStyle} placeholder="コメント" value={comment} onChange={(e) => setComment(e.target.value)} />
            <button type="button" disabled={busy || !comment.trim()} className={`${btnSoft} shrink-0`} style={{ background: SC.card, color: SC.strong }}
              onClick={() => run(() => sb.rpc("dept_comment_idea", { p_idea: idea.id, p_body: comment }), () => setComment(""))}>送る</button>
          </div>

          {canManage && idea.status === "open" && mode === "" && (
            <div className="grid grid-cols-2 gap-2">
              <button type="button" onClick={() => setMode("decide")} className={btnPrimary} style={{ background: SC.accent }}>決まった</button>
              <button type="button" onClick={() => setMode("pass")} className={btnSoft} style={{ background: SC.card, color: SC.text }}>見送る</button>
            </div>
          )}
          {mode === "decide" && (
            <div className="flex flex-col gap-2 rounded-lg p-2.5" style={{ background: SC.card }}>
              <label className="flex min-h-11 items-center gap-2 text-sm font-bold">
                <input type="checkbox" className="size-5" checked={makeTask} onChange={(e) => setMakeTask(e.target.checked)} />タスクにする（部署のタスク）
              </label>
              {makeTask && (
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <label className="flex flex-col gap-1 text-xs" style={{ color: SC.sub }}>期限
                    <input type="date" className={inputCls} style={inputStyle} value={due} onChange={(e) => setDue(e.target.value)} />
                  </label>
                  <label className="flex flex-col gap-1 text-xs" style={{ color: SC.sub }}>担当
                    <select className={inputCls} style={inputStyle} value={assignee} onChange={(e) => setAssignee(e.target.value)}>
                      <option value="">（あとで決める）</option>
                      {members.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
                    </select>
                  </label>
                </div>
              )}
              <div className="flex gap-2">
                <button type="button" disabled={busy} className={btnPrimary} style={{ background: SC.accent }}
                  onClick={() => run(() => sb.rpc("dept_decide_idea", { p_idea: idea.id, p_make_task: makeTask, p_due: makeTask && due ? due : null, p_assignee: makeTask && assignee ? assignee : null }), () => setMode(""))}>決める</button>
                <button type="button" disabled={busy} onClick={() => setMode("")} className={btnSoft} style={{ background: SC.box }}>やめる</button>
              </div>
            </div>
          )}
          {mode === "pass" && (
            <div className="flex flex-col gap-2 rounded-lg p-2.5" style={{ background: SC.card }}>
              <textarea className={inputCls} style={inputStyle} rows={2} placeholder="見送りの理由（必ず書く）" value={reason} onChange={(e) => setReason(e.target.value)} />
              <div className="flex gap-2">
                <button type="button" disabled={busy || !reason.trim()} className={btnPrimary} style={{ background: SC.red }}
                  onClick={() => run(() => sb.rpc("dept_pass_idea", { p_idea: idea.id, p_reason: reason }), () => setMode(""))}>見送る</button>
                <button type="button" disabled={busy} onClick={() => setMode("")} className={btnSoft} style={{ background: SC.box }}>やめる</button>
              </div>
            </div>
          )}
          {err && <p className="m-0 text-xs" style={{ color: SC.red }}>{err}</p>}
        </div>
      )}
    </li>
  );
}
