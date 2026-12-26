"use client";

import { useState } from "react";
import { setNotificationEnabled } from "@/app/(main)/notifications/actions";

// 6種類のラベルと「いつ送るか」の説明
const TYPES: { type: string; label: string; when: string }[] = [
  { type: "daily_missing", label: "日報の書き忘れ", when: "夜（社員で未提出のとき）" },
  { type: "task_due", label: "タスクの期限", when: "朝（担当のタスクが期限の日）" },
  { type: "overdue_summary", label: "期限切れのまとめ", when: "朝（店長・SV・本部に件数）" },
  { type: "schedule", label: "予定のお知らせ", when: "前日（明日の単発予定）" },
  { type: "notice", label: "お知らせ", when: "お知らせが出たとき" },
  { type: "report_comment", label: "日報へのコメント", when: "コメントがついたとき" },
  { type: "shift_deadline", label: "シフトの提出リマインド", when: "締切の前日・2日前（まだの人へ・アルバイトにも）" },
  { type: "shift_changed", label: "シフトの変更", when: "公開後に変わったとき（本人へ・アルバイトにも）" },
  { type: "daily_missing_lead", label: "日報 まだの人（店長へ）", when: "毎朝（前の日のまだの人をまとめて・時刻は日報の設定で）" },
  { type: "daily_rate_weekly", label: "先週の日報 提出率（本部へ）", when: "月曜の朝9時" },
];

type Row = { type: string; enabled: boolean };

export default function NotifHqSettings({ settings }: { settings: Row[] }) {
  const byType = new Map(settings.map((s) => [s.type, s.enabled]));
  const [rows, setRows] = useState(TYPES.map((t) => ({ ...t, enabled: byType.get(t.type) ?? true })));
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ type: string; ok: boolean; text: string } | null>(null);

  async function toggle(type: string, enabled: boolean) {
    setBusy(type); setMsg(null);
    // 画面を先に反映
    setRows((r) => r.map((row) => (row.type === type ? { ...row, enabled } : row)));
    const res = await setNotificationEnabled(type, enabled);
    setBusy(null);
    if (!res.ok) {
      // 失敗したら戻す
      setRows((r) => r.map((row) => (row.type === type ? { ...row, enabled: !enabled } : row)));
      setMsg({ type, ok: false, text: res.error });
    } else {
      setMsg({ type, ok: true, text: enabled ? "オンにしました" : "オフにしました" });
    }
  }

  return (
    <div className="space-y-2">
      {rows.map((r) => (
        <div key={r.type} className="rounded-2xl border border-line bg-surface p-3.5">
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="font-bold text-ink">{r.label}</p>
              <p className="mt-0.5 text-xs text-ink-sub">{r.when}</p>
            </div>
            <label className="flex shrink-0 items-center gap-2 text-sm text-ink">
              <span className={r.enabled ? "text-[#4E6B2E]" : "text-ink-sub"}>{r.enabled ? "オン" : "オフ"}</span>
              <input
                type="checkbox"
                checked={r.enabled}
                disabled={busy === r.type}
                onChange={(e) => toggle(r.type, e.target.checked)}
                className="h-5 w-5 disabled:opacity-50"
              />
            </label>
          </div>
          {msg?.type === r.type && (
            <p className={`mt-1.5 text-xs ${msg.ok ? "text-[#4E6B2E]" : "text-danger"}`}>{msg.text}</p>
          )}
        </div>
      ))}
    </div>
  );
}
