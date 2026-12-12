"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { saveNotificationSetting } from "@/app/platform/notifications/actions";

// 種類：ラベル・時刻を使うか（出来事で送る種類は時刻なし）
const TYPES: { type: string; label: string; scheduled: boolean; when: string }[] = [
  { type: "daily_missing", label: "日報の書き忘れ", scheduled: true, when: "決まった時刻" },
  { type: "task_due", label: "タスクの期限", scheduled: true, when: "決まった時刻" },
  { type: "overdue_summary", label: "期限切れのまとめ（店長・SV・本部）", scheduled: true, when: "決まった時刻" },
  { type: "schedule", label: "予定のお知らせ（前日）", scheduled: true, when: "前日の時刻" },
  { type: "notice", label: "お知らせ", scheduled: false, when: "出たとき" },
  { type: "report_comment", label: "日報へのコメント", scheduled: false, when: "ついたとき" },
];

type Row = { type: string; hour: number; enabled: boolean };

export default function NotificationSettingsEditor({ tenantId, tenantName, settings }: {
  tenantId: string; tenantName: string; settings: Row[];
}) {
  const router = useRouter();
  const byType = new Map(settings.map((s) => [s.type, s]));
  const init = TYPES.map((t) => {
    const s = byType.get(t.type);
    return { ...t, hour: s?.hour ?? (t.scheduled ? 9 : -1), enabled: s?.enabled ?? true };
  });
  const [rows, setRows] = useState(init);
  const [savingType, setSavingType] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ type: string; ok: boolean; text: string } | null>(null);

  const set = (type: string, k: "hour" | "enabled", v: number | boolean) =>
    setRows((r) => r.map((row) => (row.type === type ? { ...row, [k]: v } : row)));

  async function save(type: string) {
    const row = rows.find((r) => r.type === type)!;
    setSavingType(type); setMsg(null);
    const res = await saveNotificationSetting(tenantId, type, row.scheduled ? row.hour : -1, row.enabled);
    setSavingType(null);
    setMsg({ type, ok: res.ok, text: res.ok ? "保存しました" : res.error });
    if (res.ok) router.refresh();
  }

  return (
    <div className="space-y-3">
      <p className="text-sm text-white/70">{tenantName} の通知設定。時刻は日本時間。夜中（0〜7時）は送りません（日報23時は可）。</p>
      <div className="space-y-2">
        {rows.map((r) => (
          <div key={r.type} className="rounded-2xl border border-white/12 bg-black/25 p-3.5">
            <div className="flex items-center justify-between gap-2">
              <span className="font-bold text-white">{r.label}</span>
              <button onClick={() => save(r.type)} disabled={savingType === r.type} className="rounded-lg bg-amber-400 px-3 py-1 text-xs font-black text-black hover:bg-amber-300 disabled:opacity-50">
                {savingType === r.type ? "保存中…" : "保存"}
              </button>
            </div>
            <div className="mt-2 flex items-center gap-4 text-sm text-white/70">
              <label className="flex items-center gap-1.5"><input type="checkbox" checked={r.enabled} onChange={(e) => set(r.type, "enabled", e.target.checked)} className="h-4 w-4" />送る</label>
              {r.scheduled ? (
                <label className="flex items-center gap-1.5">時刻
                  <select value={r.hour} onChange={(e) => set(r.type, "hour", Number(e.target.value))} className="rounded-lg border border-white/15 bg-black/30 px-2 py-1 text-white">
                    {Array.from({ length: 24 }, (_, h) => <option key={h} value={h}>{h}時</option>)}
                  </select>
                </label>
              ) : <span className="text-white/45">{r.when}</span>}
            </div>
            {msg?.type === r.type && <p className={`mt-1 text-xs ${msg.ok ? "text-emerald-300" : "text-rose-300"}`}>{msg.text}</p>}
          </div>
        ))}
      </div>
      <p className="text-[11px] text-white/40">変えられるのは運営だけ。本人は種類ごとに自分で切れます（「わたし」の画面）。</p>
    </div>
  );
}
