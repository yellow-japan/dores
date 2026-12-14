"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { createClient } from "@/lib/supabase/client";
import { saveMeeting, addMeetingTodo } from "@/app/(main)/store/actions";
import StoreBg from "@/components/store/StoreBg";

type Item = {
  key: string; label: string;
  type?: string; // short | long | select | money | todo | auto
  options?: string[]; metrics?: string[]; default_metric?: string;
};
type MType = { id: string; name: string; code?: string; template: Item[] };
type Member = { id: string; name: string };
type Metrics = Record<string, number | string | boolean | null>;
type Todo = { text: string; assignee: string; due: string };

const yen = (n: unknown) => (n == null || n === "" ? "—" : "¥" + Math.round(Number(n)).toLocaleString());
const MET: Record<string, { label: string; fmt: (v: unknown) => string }> = {
  y_sales: { label: "昨日の売上", fmt: yen }, y_guests: { label: "昨日の客数", fmt: (v) => (v == null ? "—" : `${v}人`) }, y_aov: { label: "昨日の客単価", fmt: yen },
  m_actual: { label: "今月の実績", fmt: yen }, m_forecast: { label: "着地予想", fmt: yen },
  m_budget_rate: { label: "予算比", fmt: (v) => (v == null ? "—" : `${v}%`) }, m_needed_daily: { label: "必要日販", fmt: yen },
  l_actual: { label: "先月の実績", fmt: yen }, l_budget_rate: { label: "先月の予算比", fmt: (v) => (v == null ? "—" : `${v}%`) },
  l_prevyear_rate: { label: "前年比", fmt: (v) => (v == null ? "—" : `${v}%`) }, l_guests: { label: "先月の客数", fmt: (v) => (v == null ? "—" : `${v}人`) },
  l_aov: { label: "先月の客単価", fmt: yen }, l_turnover_rate: { label: "先月の退職率", fmt: (v) => (v == null ? "—" : `${v}%`) },
};

export default function MeetingForm(props: { storeId: string; storeName: string; types: MType[]; members: Member[] }) {
  const router = useRouter();
  const sb = useMemo(() => createClient(), []);
  const [typeId, setTypeId] = useState(props.types[0].id);
  const type = props.types.find((t) => t.id === typeId)!;
  const [heldAt, setHeldAt] = useState(() => new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 16));
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [todos, setTodos] = useState<Record<string, Todo[]>>({});
  const [decisions, setDecisions] = useState("");
  const [savedId, setSavedId] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [metrics, setMetrics] = useState<Metrics | null>(null);
  const [handover, setHandover] = useState<string | null>(null);
  const [progress, setProgress] = useState<{ title: string; status: string; due_on: string | null; overdue: boolean; assignee: string | null }[]>([]);

  const heldDate = heldAt.slice(0, 10);

  // 種類・日付が変わったら自動の数字・引き継ぎ・前回進捗を取り直す
  const reload = useCallback(async () => {
    const [m, pg] = await Promise.all([
      sb.rpc("meeting_metrics", { p_store: props.storeId, p_asof: heldDate }),
      sb.rpc("meeting_prev_progress", { p_store: props.storeId, p_type: typeId }),
    ]);
    setMetrics((m.data ?? null) as Metrics | null);
    setProgress((pg.data ?? []) as typeof progress);
    if (type.code === "pre_shift") {
      const { data } = await sb.rpc("meeting_handover", { p_store: props.storeId });
      const row = Array.isArray(data) ? data[0] : null;
      setHandover((row?.handover as string) ?? null);
    } else setHandover(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sb, props.storeId, heldDate, typeId, type.code]);
  useEffect(() => { reload(); }, [reload]);

  const visible = metrics?.visible === true;

  async function recall() {
    const { data } = await sb.rpc("meeting_prev_answers", { p_store: props.storeId, p_type: typeId });
    if (data && typeof data === "object") {
      const a: Record<string, string> = {};
      for (const [k, v] of Object.entries(data as Record<string, unknown>)) a[k] = String(v ?? "");
      setAnswers(a); setMsg("前回の内容を呼び出しました");
    } else setMsg("前回の確定シートがありません");
  }

  function setTodoRows(key: string, rows: Todo[]) { setTodos({ ...todos, [key]: rows }); }
  function moneyDefault(item: Item): string {
    if (item.default_metric && visible && metrics?.[item.default_metric] != null) return String(metrics[item.default_metric]);
    return "";
  }

  async function save(status: "draft" | "final") {
    setBusy(true); setMsg(null);
    // やること項目は、答えに要約を入れておく（表示用）。進み具合はタスク側で見る。
    const ans = { ...answers };
    for (const it of type.template) if (it.type === "todo") ans[it.key] = (todos[it.key] ?? []).map((t) => t.text).filter(Boolean).join("\n");
    const r = await saveMeeting({
      id: savedId, typeId, storeId: props.storeId, title: type.name, heldAt: new Date(heldAt).toISOString(),
      status, answers: ans, decisions, metrics: visible ? (metrics as Record<string, unknown>) : {},
    });
    if (!r.ok) { setBusy(false); setMsg(r.error ?? "保存に失敗しました"); return; }
    setSavedId(r.id);
    // 確定のとき、やること→タスク（まだタスク化していない行）
    if (status === "final" && r.id) {
      for (const it of type.template) {
        if (it.type !== "todo") continue;
        for (const row of todos[it.key] ?? []) {
          if (!row.text.trim()) continue;
          await addMeetingTodo(r.id, row.text.trim(), row.assignee || null, row.due || null);
        }
      }
    }
    setBusy(false);
    setMsg(status === "final" ? "確定して保存しました（やることはタスクになりました）" : "下書き保存しました");
    router.refresh();
  }

  const inputCls = "mt-1 w-full rounded-lg border border-white/15 bg-black/30 px-3 py-2 text-sm text-white";

  return (
    <div className="mx-auto max-w-md px-4 pb-28 pt-4">
      <StoreBg />
      <Link href={`/store?s=${props.storeId}&tab=meeting`} className="text-sm text-white/60">‹ 店舗ページへ戻る</Link>
      <h1 className="mt-2 text-xl font-bold text-white">ミーティングを記入 — {props.storeName}</h1>

      {/* 営業前：昨日の引き継ぎ */}
      {type.code === "pre_shift" && handover && (
        <div className="mt-3 rounded-2xl border border-sky-400/30 bg-sky-500/10 p-3">
          <p className="text-xs font-bold text-sky-200">昨日の営業後からの引き継ぎ</p>
          <p className="mt-1 whitespace-pre-wrap text-sm text-white/90">{handover}</p>
        </div>
      )}

      {/* 前回のやることの進み具合 */}
      {progress.length > 0 && (
        <div className="mt-3 rounded-2xl border border-white/15 bg-white/10 p-3">
          <p className="text-xs font-bold text-white/80">前回のやること（進み具合）</p>
          <ul className="mt-1 space-y-1">
            {progress.map((p, i) => (
              <li key={i} className="flex items-center justify-between text-sm">
                <span className="text-white/85">{p.title}{p.assignee ? `（${p.assignee}）` : ""}</span>
                <span className={`shrink-0 text-xs font-bold ${p.status === "done" ? "text-emerald-300" : p.overdue ? "text-rose-300" : "text-amber-200"}`}>
                  {p.status === "done" ? "済み" : p.overdue ? "期限切れ" : "まだ"}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="mt-4 space-y-3 rounded-2xl border border-white/15 bg-white/10 p-4 backdrop-blur-md">
        <div className="flex items-center justify-between gap-2">
          <label className="block flex-1">
            <span className="text-sm text-white/70">種類</span>
            <select value={typeId} onChange={(e) => { setTypeId(e.target.value); setAnswers({}); setTodos({}); setSavedId(null); }} className={inputCls}>
              {props.types.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select>
          </label>
          <button onClick={recall} type="button" className="mt-5 shrink-0 rounded-lg border border-white/20 bg-white/10 px-2.5 py-2 text-xs text-white/80">前回を呼び出す</button>
        </div>
        <label className="block">
          <span className="text-sm text-white/70">日時</span>
          <input type="datetime-local" value={heldAt} onChange={(e) => setHeldAt(e.target.value)} className={inputCls} />
        </label>

        {type.template.map((item) => {
          const t = item.type ?? "long";
          if (t === "auto") {
            return (
              <div key={item.key} className="rounded-xl border border-amber-300/25 bg-amber-300/10 p-3">
                <p className="text-xs font-bold text-amber-100">{item.label}</p>
                {!visible ? <p className="mt-1 text-xs text-white/50">数字を見られる立場ではありません。</p> : (
                  <div className="mt-1 grid grid-cols-2 gap-x-3 gap-y-1 text-sm text-white/90">
                    {(item.metrics ?? []).map((mk) => (
                      <span key={mk}>{MET[mk]?.label ?? mk}：<b>{MET[mk] ? MET[mk].fmt(metrics?.[mk]) : String(metrics?.[mk] ?? "—")}</b></span>
                    ))}
                  </div>
                )}
              </div>
            );
          }
          return (
            <label key={item.key} className="block">
              <span className="text-sm text-white/70">{item.label}</span>
              {t === "short" && <input value={answers[item.key] ?? ""} onChange={(e) => setAnswers({ ...answers, [item.key]: e.target.value })} className={inputCls} />}
              {t === "long" && <textarea value={answers[item.key] ?? ""} onChange={(e) => setAnswers({ ...answers, [item.key]: e.target.value })} rows={2} className={inputCls} />}
              {t === "select" && (
                <select value={answers[item.key] ?? ""} onChange={(e) => setAnswers({ ...answers, [item.key]: e.target.value })} className={inputCls}>
                  <option value="">選ぶ…</option>
                  {(item.options ?? []).map((o) => <option key={o} value={o}>{o}</option>)}
                </select>
              )}
              {t === "money" && (
                <input type="number" inputMode="numeric" value={answers[item.key] ?? ""} placeholder={moneyDefault(item) ? `初期値 ${yen(moneyDefault(item))}` : ""}
                  onChange={(e) => setAnswers({ ...answers, [item.key]: e.target.value })} className={inputCls}
                  onFocus={(e) => { if (!answers[item.key] && moneyDefault(item)) { setAnswers({ ...answers, [item.key]: moneyDefault(item) }); (e.target as HTMLInputElement).select(); } }} />
              )}
              {t === "todo" && <TodoEditor rows={todos[item.key] ?? []} members={props.members} onChange={(rows) => setTodoRows(item.key, rows)} />}
            </label>
          );
        })}

        <label className="block">
          <span className="text-sm text-white/70">決まったこと（アルバイトにはここだけ見せる種類があります）</span>
          <textarea value={decisions} onChange={(e) => setDecisions(e.target.value)} rows={2} className={inputCls} />
        </label>

        <div className="flex gap-2">
          <button onClick={() => save("draft")} disabled={busy} className="flex-1 rounded-xl border border-white/15 bg-black/30 py-3 text-white disabled:opacity-40">下書き保存</button>
          <button onClick={() => save("final")} disabled={busy} className="flex-1 rounded-xl bg-amber-400 py-3 font-semibold text-black disabled:opacity-40">確定して保存</button>
        </div>
      </div>

      {msg && <p className="mt-3 text-sm text-amber-300">{msg}</p>}
    </div>
  );
}

function TodoEditor({ rows, members, onChange }: { rows: Todo[]; members: Member[]; onChange: (r: Todo[]) => void }) {
  const set = (i: number, patch: Partial<Todo>) => onChange(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const cls = "rounded-lg border border-white/15 bg-black/30 px-2 py-1.5 text-sm text-white";
  return (
    <div className="mt-1 space-y-2">
      {rows.map((r, i) => (
        <div key={i} className="rounded-lg border border-white/10 bg-black/20 p-2">
          <input value={r.text} onChange={(e) => set(i, { text: e.target.value })} placeholder="やること" className={`${cls} w-full`} />
          <div className="mt-1 flex flex-wrap gap-1.5">
            <select value={r.assignee} onChange={(e) => set(i, { assignee: e.target.value })} className={cls}>
              <option value="">担当（任意）</option>
              {members.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
            </select>
            <input type="date" value={r.due} onChange={(e) => set(i, { due: e.target.value })} className={cls} />
            <button type="button" onClick={() => onChange(rows.filter((_, j) => j !== i))} className="rounded-lg border border-white/15 px-2 py-1 text-xs text-white/60">消す</button>
          </div>
        </div>
      ))}
      <button type="button" onClick={() => onChange([...rows, { text: "", assignee: "", due: "" }])} className="rounded-lg border border-white/20 bg-white/10 px-3 py-1.5 text-xs font-bold text-white">＋ やることを足す</button>
      <p className="text-[11px] text-white/40">確定で保存すると、店舗タスクになります。次の回で進み具合が出ます。</p>
    </div>
  );
}
