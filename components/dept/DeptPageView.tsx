"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { jstLabel, type DeptIdea, type DeptShortcut, type DeptSummary, type MyDept } from "@/lib/dept";
import { SC, cardCls, DCard, inputCls, inputStyle, btnPrimary, btnSoft } from "./ui";
import DeptShortcutEditor from "./DeptShortcutEditor";
import DeptIdeas from "./DeptIdeas";

type Shortcut = DeptShortcut & { usable: boolean };
const MARK: Record<string, { label: string; bg: string; fg: string }> = {
  overdue: { label: "期限切れ", bg: SC.red, fg: "#FFFFFF" },
  today: { label: "今日まで", bg: SC.accent, fg: "#FFFFFF" },
  review: { label: "確かめ待ち", bg: SC.soft, fg: SC.strong },
  upcoming: { label: "これから", bg: SC.box, fg: SC.sub },
};

export function errText(e: { message: string } | null): string {
  return e ? e.message.replace(/^.*:\s*/, "") || "できませんでした。" : "";
}

export default function DeptPageView(props: {
  summary: DeptSummary; shortcuts: Shortcut[]; depts: MyDept[]; ideas: DeptIdea[]; members: { id: string; name: string }[];
  tasksAvailable: boolean; calendarAvailable: boolean;
}) {
  const { summary: s } = props;
  const router = useRouter();
  const [editShortcuts, setEditShortcuts] = useState(false);

  return (
    <div className="mx-auto flex w-full max-w-xl flex-col gap-3">
      <Header {...props} onSwitch={(id) => router.push(`/dept/${id}`)} />

      <DCard title="部署の仕事" right={s.can_manage && (
        <button type="button" onClick={() => setEditShortcuts((v) => !v)} className="flex min-h-11 items-center text-[13px] font-bold" style={{ color: SC.strong }}>
          {editShortcuts ? "おわる" : "ならべる ›"}
        </button>
      )}>
        {editShortcuts ? (
          <DeptShortcutEditor deptId={s.id} shortcuts={props.shortcuts} />
        ) : props.shortcuts.length === 0 ? (
          <p className="m-0 text-sm" style={{ color: SC.sub }}>まだ入口がありません。{s.can_manage ? "「ならべる」から足せます。" : ""}</p>
        ) : (
          <div className="grid grid-cols-2 gap-2">
            {props.shortcuts.map((t) => <Tile key={t.id} t={t} />)}
          </div>
        )}
      </DCard>

      <DCard title="やること" right={props.tasksAvailable && s.can_manage && (
        <Link href="/tasks" className="flex min-h-11 items-center text-[13px] font-bold" style={{ color: SC.strong }}>＋ 作る</Link>
      )}>
        {s.todo.length === 0 ? (
          <p className="m-0 text-sm" style={{ color: SC.sub }}>いま部署のやることはありません。</p>
        ) : (
          <ul className="m-0 flex list-none flex-col gap-2 p-0">
            {s.todo.map((t) => {
              const m = MARK[t.mark] ?? MARK.upcoming;
              const row = (
                <div className="flex items-center gap-2 rounded-xl px-3 py-2.5" style={{ background: SC.box }}>
                  <span className="shrink-0 rounded-full px-2 py-0.5 text-[11px] font-bold" style={{ background: m.bg, color: m.fg }}>{m.label}</span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-bold">{t.title}</span>
                    <span className="block truncate text-xs" style={{ color: SC.sub }}>
                      {t.due_on ? `${jstLabel(t.due_on + "T00:00:00+09:00", false)}まで` : "期限なし"}{t.assignee ? `・${t.assignee}` : ""}
                      {t.checklist_total > 0 ? `・手順 ${t.checklist_done}/${t.checklist_total}` : ""}
                    </span>
                  </span>
                </div>
              );
              return <li key={t.id}>{props.tasksAvailable ? <Link href={`/tasks/${t.id}`}>{row}</Link> : row}</li>;
            })}
          </ul>
        )}
      </DCard>

      <DeptIdeas deptId={s.id} canManage={s.can_manage} ideas={props.ideas} counts={s.idea_counts} members={props.members} tasksAvailable={props.tasksAvailable} />

      <DCard title="部署ミーティング" right={
        <Link href={`/dept/${s.id}/meeting/new`} className={btnPrimary} style={{ background: SC.accent }}>＋ 記録する</Link>
      }>
        {!s.meeting ? (
          <p className="m-0 text-sm" style={{ color: SC.sub }}>まだ記録がありません。</p>
        ) : (
          <div className="flex flex-col gap-2">
            <span className="text-xs" style={{ color: SC.sub }}>前回 {jstLabel(s.meeting.held_at)}{s.meeting.status === "draft" ? "（下書き）" : ""}</span>
            <div className="rounded-xl px-3 py-2.5" style={{ background: SC.box }}>
              <span className="block text-xs font-bold" style={{ color: SC.sub }}>決まったこと</span>
              <p className="m-0 whitespace-pre-wrap break-words text-sm">{s.meeting.decisions?.trim() || "—"}</p>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div className="flex flex-col rounded-xl px-3 py-2.5" style={{ background: SC.box }}>
                <span className="text-xs" style={{ color: SC.sub }}>作ったタスク</span>
                <span className="text-sm font-bold">{s.meeting.tasks}件・{s.meeting.tasks_done}件完了</span>
              </div>
              <div className="flex flex-col rounded-xl px-3 py-2.5" style={{ background: SC.box }}>
                <span className="text-xs" style={{ color: SC.sub }}>次回</span>
                <span className="text-sm font-bold">{s.meeting.next_at ? jstLabel(s.meeting.next_at) : "未定"}</span>
              </div>
            </div>
          </div>
        )}
      </DCard>

      <DCard title="部署の予定" right={props.calendarAvailable && (
        <Link href="/calendar" className="flex min-h-11 items-center text-[13px] font-bold" style={{ color: SC.strong }}>カレンダー ›</Link>
      )}>
        {s.events.length === 0 ? (
          <p className="m-0 text-sm" style={{ color: SC.sub }}>これからの予定はありません。</p>
        ) : (
          <ul className="m-0 flex list-none flex-col gap-2 p-0">
            {s.events.map((e) => (
              <li key={e.id} className="flex flex-col rounded-xl px-3 py-2.5" style={{ background: SC.box }}>
                <span className="text-xs font-bold" style={{ color: SC.strong }}>
                  {jstLabel(e.starts_at, !e.all_day)}{e.recur_freq !== "none" ? "（くり返し）" : ""}
                </span>
                <span className="truncate text-sm font-bold">{e.title}</span>
                {e.location_text && <span className="truncate text-xs" style={{ color: SC.sub }}>{e.location_text}</span>}
              </li>
            ))}
          </ul>
        )}
      </DCard>
    </div>
  );
}

function Tile({ t }: { t: Shortcut }) {
  const inner = (
    <div className="flex h-full min-h-[76px] flex-col justify-between gap-1 rounded-xl px-3 py-2.5" style={{ background: SC.box, opacity: t.usable ? 1 : 0.6 }}>
      <span className="break-words text-sm font-bold leading-snug">{t.label}</span>
      {!t.usable ? (
        <span className="text-xs font-bold" style={{ color: SC.sub }}>準備中</span>
      ) : t.count != null ? (
        <span className="text-xs" style={{ color: SC.sub }}>{t.count_label} <b className="text-base" style={{ color: t.count > 0 ? SC.strong : SC.text }}>{t.count}</b>{t.feature_key === "recruiting" ? "人" : "件"}</span>
      ) : <span className="text-xs" style={{ color: SC.strong }}>開く ›</span>}
    </div>
  );
  return t.usable ? <Link href={t.href}>{inner}</Link> : <div aria-disabled="true">{inner}</div>;
}

function Header(props: { summary: DeptSummary; depts: MyDept[]; onSwitch: (id: string) => void }) {
  const s = props.summary;
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [purpose, setPurpose] = useState(s.purpose ?? "");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  async function save() {
    setBusy(true); setErr("");
    const { error } = await createClient().rpc("dept_set_purpose", { p_dept: s.id, p_purpose: purpose });
    setBusy(false);
    if (error) { setErr(errText(error)); return; }
    setEditing(false); router.refresh();
  }

  return (
    <DCardPlain>
      {props.depts.length >= 2 && (
        <select aria-label="部署の切りかえ" className={inputCls} style={inputStyle} value={s.id} onChange={(e) => props.onSwitch(e.target.value)}>
          {props.depts.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
        </select>
      )}
      <h1 className="m-0 break-words text-[26px] font-semibold leading-tight" style={{ fontFamily: SC.serif }}>{s.name}</h1>
      {editing ? (
        <div className="flex flex-col gap-2">
          <textarea className={inputCls} style={inputStyle} rows={2} maxLength={200} value={purpose} onChange={(e) => setPurpose(e.target.value)} placeholder="この部署の目的（ひとこと）" />
          <div className="flex gap-2">
            <button type="button" disabled={busy} onClick={save} className={btnPrimary} style={{ background: SC.accent }}>保存</button>
            <button type="button" disabled={busy} onClick={() => { setEditing(false); setPurpose(s.purpose ?? ""); }} className={btnSoft} style={{ background: SC.box }}>やめる</button>
          </div>
          {err && <p className="m-0 text-xs" style={{ color: SC.red }}>{err}</p>}
        </div>
      ) : (
        <div className="flex items-start gap-2">
          <p className="m-0 min-w-0 flex-1 whitespace-pre-wrap break-words text-sm" style={{ color: s.purpose ? SC.body : SC.sub }}>{s.purpose || "目的はまだ書かれていません。"}</p>
          {s.can_manage && <button type="button" onClick={() => setEditing(true)} className="shrink-0 text-[13px] font-bold" style={{ color: SC.strong }}>書く</button>}
        </div>
      )}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl px-3 py-2" style={{ background: SC.box }}>
        <span className="min-w-0 text-sm"><span className="text-xs" style={{ color: SC.sub }}>責任者 </span><b>{s.leads.length ? s.leads.join("・") : "まだいません"}</b></span>
        <Link href={`/dept/${s.id}/members`} className="flex min-h-11 items-center text-[13px] font-bold" style={{ color: SC.strong }}>メンバー{s.member_count}人 ›</Link>
      </div>
    </DCardPlain>
  );
}

function DCardPlain({ children }: { children: React.ReactNode }) {
  return <section className={`${cardCls} flex flex-col gap-2.5`} style={{ background: SC.card, color: SC.text }}>{children}</section>;
}
