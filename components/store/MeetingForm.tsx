"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { saveMeeting, addMeetingTask } from "@/app/(main)/store/actions";
import StoreBg from "@/components/store/StoreBg";

type MType = { id: string; name: string; template: { key: string; label: string }[] };

export default function MeetingForm(props: { storeId: string; storeName: string; types: MType[]; members: { id: string; name: string }[] }) {
  const router = useRouter();
  const [typeId, setTypeId] = useState(props.types[0].id);
  const type = props.types.find((t) => t.id === typeId)!;
  const [heldAt, setHeldAt] = useState(() => new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 16));
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [decisions, setDecisions] = useState("");
  const [participants, setParticipants] = useState<string[]>([]);
  const [savedId, setSavedId] = useState<string | null>(null);
  const [taskTitle, setTaskTitle] = useState("");
  const [taskDue, setTaskDue] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function save(status: "draft" | "final") {
    setBusy(true); setMsg(null);
    const r = await saveMeeting({
      id: savedId, typeId, storeId: props.storeId, title: type.name, heldAt: new Date(heldAt).toISOString(),
      status, answers, decisions, participants,
    });
    setBusy(false);
    if (r.ok) { setSavedId(r.id); setMsg(status === "final" ? "確定して保存しました" : "下書き保存しました"); router.refresh(); }
    else setMsg(r.error ?? "保存に失敗しました");
  }
  async function makeTask() {
    if (!savedId || !taskTitle.trim()) return;
    const r = await addMeetingTask(props.storeId, savedId, taskTitle.trim(), taskDue || null);
    setMsg(r.ok ? "タスクを作りました" : r.error ?? "タスク作成に失敗しました");
    if (r.ok) { setTaskTitle(""); setTaskDue(""); }
  }

  return (
    <div className="mx-auto max-w-md px-4 pb-28 pt-4">
      <StoreBg />
      <Link href={`/store?s=${props.storeId}&tab=meeting`} className="text-sm text-white/60">‹ 店舗ページへ戻る</Link>
      <h1 className="mt-2 text-xl font-bold text-white">ミーティングを記入 — {props.storeName}</h1>

      <div className="mt-4 space-y-3 rounded-2xl border border-white/12 bg-black/30 p-4 backdrop-blur-md">
        <label className="block">
          <span className="text-sm text-white/70">種類</span>
          <select value={typeId} onChange={(e) => { setTypeId(e.target.value); setAnswers({}); }}
            className="mt-1 w-full rounded-lg border border-white/15 bg-black/30 px-3 py-2 text-white">
            {props.types.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
        </label>
        <label className="block">
          <span className="text-sm text-white/70">日時</span>
          <input type="datetime-local" value={heldAt} onChange={(e) => setHeldAt(e.target.value)}
            className="mt-1 w-full rounded-lg border border-white/15 bg-black/30 px-3 py-2 text-white" />
        </label>

        {type.template.map((item) => (
          <label key={item.key} className="block">
            <span className="text-sm text-white/70">{item.label}</span>
            <textarea value={answers[item.key] ?? ""} onChange={(e) => setAnswers({ ...answers, [item.key]: e.target.value })} rows={2}
              className="mt-1 w-full rounded-lg border border-white/15 bg-black/30 px-3 py-2 text-sm text-white" />
          </label>
        ))}

        <label className="block">
          <span className="text-sm text-white/70">決まったこと（アルバイトにはここだけ見せる種類があります）</span>
          <textarea value={decisions} onChange={(e) => setDecisions(e.target.value)} rows={2}
            className="mt-1 w-full rounded-lg border border-white/15 bg-black/30 px-3 py-2 text-sm text-white" />
        </label>

        <div>
          <span className="text-sm text-white/70">参加者</span>
          <div className="mt-1 flex flex-wrap gap-1.5">
            {props.members.map((m) => {
              const on = participants.includes(m.id);
              return (
                <button key={m.id} type="button"
                  onClick={() => setParticipants(on ? participants.filter((x) => x !== m.id) : [...participants, m.id])}
                  className={`rounded-full px-3 py-1 text-sm ${on ? "bg-amber-400 text-black" : "border border-white/12 bg-black/25 text-white/75"}`}>
                  {m.name}
                </button>
              );
            })}
            {props.members.length === 0 && <span className="text-xs text-white/45">この店の人がいません</span>}
          </div>
        </div>

        <div className="flex gap-2">
          <button onClick={() => save("draft")} disabled={busy} className="flex-1 rounded-xl border border-white/15 bg-black/30 py-3 text-white disabled:opacity-40">下書き保存</button>
          <button onClick={() => save("final")} disabled={busy} className="flex-1 rounded-xl bg-amber-400 py-3 font-semibold text-black disabled:opacity-40">確定して保存</button>
        </div>
      </div>

      {savedId && (
        <div className="mt-4 rounded-2xl border border-white/12 bg-black/30 p-4 backdrop-blur-md">
          <h2 className="mb-2 text-[15px] font-semibold text-white">次回までにやること → タスクにする</h2>
          <input value={taskTitle} onChange={(e) => setTaskTitle(e.target.value)} placeholder="やること"
            className="mb-2 w-full rounded-lg border border-white/15 bg-black/30 px-3 py-2 text-sm text-white" />
          <div className="flex gap-2">
            <input type="date" value={taskDue} onChange={(e) => setTaskDue(e.target.value)}
              className="rounded-lg border border-white/15 bg-black/30 px-3 py-2 text-sm text-white" />
            <button onClick={makeTask} className="rounded-lg bg-amber-400 px-4 py-2 text-sm font-semibold text-black">タスクを作る</button>
          </div>
        </div>
      )}

      {msg && <p className="mt-3 text-sm text-amber-300">{msg}</p>}
    </div>
  );
}
