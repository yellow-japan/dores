"use client";
// 日報の目標と集計の設定（本部）。
import { useState } from "react";
import { useRouter } from "next/navigation";
import { saveDailyTarget, setExcludedDay } from "@/app/(main)/report/actions";
import { PageHeader, Card, Button, List, fieldCls } from "@/components/ui/cream";
import { addDays } from "@/lib/daily-report";

export type TargetSettings = {
  target_rate: number; target_basis: "result" | "pure"; started_on: string | null; lead_hour: number; lead_enabled: boolean;
  excluded: { id: string; date: string; store_id: string | null; store_name: string | null; note: string | null }[];
};

export default function DailyTargetSettings({ s, stores }: { s: TargetSettings; stores: { id: string; name: string }[] }) {
  const router = useRouter();
  const [rate, setRate] = useState(String(s.target_rate));
  const [basis, setBasis] = useState<"result" | "pure">(s.target_basis);
  const [hour, setHour] = useState(String(s.lead_hour));
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [store, setStore] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  async function saveTarget() {
    setBusy(true); setMsg(null);
    const r = await saveDailyTarget(Number(rate), basis, Number(hour));
    setBusy(false);
    setMsg(r.ok ? { ok: true, text: "保存しました" } : { ok: false, text: r.error ?? "保存できませんでした" });
    if (r.ok) router.refresh();
  }
  async function addDays_() {
    if (!from) return;
    const end = to && to >= from ? to : from;
    setBusy(true); setMsg(null);
    let n = 0;
    for (let d = from; d <= end && n < 62; d = addDays(d, 1), n++) {
      const r = await setExcludedDay(d, store || null, note.trim() || null, true);
      if (!r.ok) { setBusy(false); setMsg({ ok: false, text: r.error ?? "足せませんでした" }); return; }
    }
    setBusy(false);
    setMsg({ ok: true, text: `${n}日を足しました` });
    setFrom(""); setTo(""); setNote("");
    router.refresh();
  }
  async function remove(x: TargetSettings["excluded"][number]) {
    setBusy(true); setMsg(null);
    const r = await setExcludedDay(x.date, x.store_id, null, false);
    setBusy(false);
    setMsg(r.ok ? { ok: true, text: "外しました" } : { ok: false, text: r.error ?? "外せませんでした" });
    if (r.ok) router.refresh();
  }
  const fmt = (d: string) => new Intl.DateTimeFormat("ja-JP", { month: "numeric", day: "numeric", weekday: "short", timeZone: "Asia/Tokyo" }).format(new Date(d + "T00:00:00+09:00"));

  return (
    <div className="flex flex-col gap-4">
      <PageHeader title="目標と集計の設定" back={{ href: "/report/rates", label: "提出率" }} sub="日報の提出率の目標と、集計に入れない日を決めます（本部）。" />
      <Card className="flex flex-col gap-3">
        <h2 className="m-0 font-serif text-lg font-semibold text-ink">目標</h2>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <label className="flex flex-col gap-1">
            <span className="text-sm font-bold text-ink">目標（%）</span>
            <input value={rate} onChange={(e) => setRate(e.target.value)} inputMode="decimal" className={fieldCls} />
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-sm font-bold text-ink">目標の判定に使う率</span>
            <select value={basis} onChange={(e) => setBasis(e.target.value as "result" | "pure")} className={fieldCls}>
              <option value="result">結果の提出（最後に出せた）</option>
              <option value="pure">純提出（締切までに出せた）</option>
            </select>
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-sm font-bold text-ink">店長への「まだの人」通知</span>
            <select value={hour} onChange={(e) => setHour(e.target.value)} className={fieldCls}>
              {Array.from({ length: 17 }, (_, i) => i + 7).map((h) => <option key={h} value={h}>毎朝 {h}時（前の日の分）</option>)}
            </select>
          </label>
        </div>
        <Button onClick={saveTarget} disabled={busy}>保存する</Button>
        {!s.lead_enabled && <p className="m-0 text-xs text-ink-sub">店長への通知は「通知の設定」でオフになっています。</p>}
      </Card>

      <Card className="flex flex-col gap-3">
        <h2 className="m-0 font-serif text-lg font-semibold text-ink">集計に入れない日</h2>
        <p className="m-0 text-sm text-ink-sub">この日は、全員（店を選んだときはその店の人）の分母から外します。例：1/1〜1/3、店の休業日。</p>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <label className="flex flex-col gap-1"><span className="text-sm font-bold text-ink">この日から</span>
            <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className={fieldCls} /></label>
          <label className="flex flex-col gap-1"><span className="text-sm font-bold text-ink">この日まで（1日だけなら空）</span>
            <input type="date" value={to} onChange={(e) => setTo(e.target.value)} className={fieldCls} /></label>
          <label className="flex flex-col gap-1"><span className="text-sm font-bold text-ink">どこ</span>
            <select value={store} onChange={(e) => setStore(e.target.value)} className={fieldCls}>
              <option value="">会社全体</option>
              {stores.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
            </select></label>
          <label className="flex flex-col gap-1"><span className="text-sm font-bold text-ink">メモ（任意）</span>
            <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="例：お正月" className={fieldCls} /></label>
        </div>
        <Button onClick={addDays_} disabled={busy || !from}>足す</Button>
        {s.excluded.length === 0 ? <p className="m-0 text-sm text-ink-sub">まだありません。</p> : (
          <List>
            {s.excluded.map((x) => (
              <div key={x.id} className="flex min-h-12 items-center gap-3 px-3 py-2">
                <span className="min-w-0 flex-1">
                  <span className="block font-bold text-ink">{fmt(x.date)}・{x.store_name ?? "会社全体"}</span>
                  {x.note && <span className="block text-xs text-ink-sub">{x.note}</span>}
                </span>
                <Button kind="small" disabled={busy} onClick={() => remove(x)}>外す</Button>
              </div>
            ))}
          </List>
        )}
      </Card>
      {msg && <p className={`m-0 rounded-xl bg-surface px-3 py-2 text-sm ${msg.ok ? "text-[#4E6B2E]" : "text-danger"}`}>{msg.text}</p>}
    </div>
  );
}
