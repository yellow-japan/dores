"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { ruleLabel, type ClosedDays } from "@/lib/closed-days";
import { addClosedRule, deleteClosedRule, setClosedDate } from "@/app/(main)/store/closed-days/actions";

// 定休日の設定（店舗ページの設定・予算管理の日割りタブの両方で使う）。
//  ルール（毎週○曜／毎月第n○曜・いつから〜いつまで）と、日付の決まり（その日だけ休み／その日だけ営業）。
//  変えると、その店の今月以降の日割りを作り直す（手で直した日はそのまま・過去の月は変えない）。作り直す前に確認する。
const DOW = ["日", "月", "火", "水", "木", "金", "土"];
const ym = (m: string) => `${Number(m.slice(5, 7))}月`;

export default function ClosedDaysEditor({ storeId, data, onChanged }: { storeId: string; data: ClosedDays; onChanged?: () => void }) {
  const router = useRouter();
  const [kind, setKind] = useState<"weekly" | "monthly_nth">("weekly");
  const [weekday, setWeekday] = useState(2);
  const [nth, setNth] = useState(2);
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const [date, setDate] = useState("");
  const [dateKind, setDateKind] = useState<"closed" | "open">("closed");
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const confirmRebuild = () => {
    if (data.months.length === 0) return true;
    return window.confirm(`${ym(data.months[0])}〜の日割りを作り直します（手直しした日はそのまま）。よろしいですか？`);
  };
  async function run(p: () => Promise<{ ok: boolean; error: string | null }>, done: string) {
    setBusy(true); setMsg(null);
    const r = await p();
    setBusy(false);
    setMsg(r.ok ? done : r.error ?? "保存できませんでした");
    if (r.ok) { router.refresh(); onChanged?.(); }
  }

  const sel = "rounded-lg border border-white/15 bg-black/30 px-2 py-1.5 text-sm text-white";
  return (
    <div className="space-y-4">
      <section>
        <h3 className="text-sm font-bold text-white">定休日のルール</h3>
        {data.rules.length === 0 ? <p className="mt-1 text-xs text-white/55">まだありません。</p> : (
          <ul className="mt-1 space-y-1">
            {data.rules.map((r) => (
              <li key={r.id} className="flex items-center justify-between rounded-lg bg-black/25 px-3 py-1.5 text-sm text-white">
                <span>{ruleLabel(r)}</span>
                {data.canEdit && <button disabled={busy} onClick={() => confirmRebuild() && run(() => deleteClosedRule(r.id), `${ruleLabel(r)} を消しました`)}
                  className="rounded border border-white/15 px-2 py-0.5 text-xs text-white/75">消す</button>}
              </li>
            ))}
          </ul>
        )}
        {data.canEdit && (
          <div className="mt-2 flex flex-wrap items-end gap-2 rounded-lg border border-white/10 p-2">
            <select value={kind} onChange={(e) => setKind(e.target.value as "weekly")} className={sel}>
              <option value="weekly">毎週</option><option value="monthly_nth">毎月 第n</option>
            </select>
            {kind === "monthly_nth" && (
              <select value={nth} onChange={(e) => setNth(Number(e.target.value))} className={sel}>
                {[1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>第{n}</option>)}<option value={-1}>最終</option>
              </select>
            )}
            <select value={weekday} onChange={(e) => setWeekday(Number(e.target.value))} className={sel}>
              {DOW.map((d, i) => <option key={i} value={i}>{d}曜</option>)}
            </select>
            <label className="text-[11px] text-white/60">いつから<input type="date" value={start} onChange={(e) => setStart(e.target.value)} className={`${sel} ml-1`} /></label>
            <label className="text-[11px] text-white/60">いつまで<input type="date" value={end} onChange={(e) => setEnd(e.target.value)} className={`${sel} ml-1`} /></label>
            <button disabled={busy} onClick={() => confirmRebuild() && run(() => addClosedRule(storeId, kind, weekday, kind === "monthly_nth" ? nth : null, start || null, end || null), "定休日を足しました")}
              className="rounded-lg bg-amber-400 px-3 py-1.5 text-sm font-semibold text-black disabled:opacity-50">足す</button>
          </div>
        )}
      </section>

      <section>
        <h3 className="text-sm font-bold text-white">日付の決まり（その日だけ）</h3>
        {data.dates.length === 0 ? <p className="mt-1 text-xs text-white/55">まだありません（年末年始・改装の休み、定休日の臨時営業など）。</p> : (
          <ul className="mt-1 space-y-1">
            {data.dates.map((d) => (
              <li key={d.business_date} className="flex items-center justify-between rounded-lg bg-black/25 px-3 py-1.5 text-sm text-white">
                <span>{d.business_date.replace(/-/g, "/")}（{DOW[new Date(d.business_date + "T00:00:00Z").getUTCDay()]}）{d.kind === "closed" ? "休み" : "この日だけ営業"}</span>
                {data.canEdit && <button disabled={busy} onClick={() => run(() => setClosedDate(storeId, d.business_date, null), "消しました")}
                  className="rounded border border-white/15 px-2 py-0.5 text-xs text-white/75">消す</button>}
              </li>
            ))}
          </ul>
        )}
        {data.canEdit && (
          <div className="mt-2 flex flex-wrap items-end gap-2 rounded-lg border border-white/10 p-2">
            <input type="date" value={date} onChange={(e) => setDate(e.target.value)} className={sel} />
            <select value={dateKind} onChange={(e) => setDateKind(e.target.value as "closed")} className={sel}>
              <option value="closed">その日だけ休み</option><option value="open">定休日だけど営業</option>
            </select>
            <button disabled={busy || !date} onClick={() => run(() => setClosedDate(storeId, date, dateKind), "登録しました")}
              className="rounded-lg bg-amber-400 px-3 py-1.5 text-sm font-semibold text-black disabled:opacity-50">登録</button>
          </div>
        )}
      </section>
      {!data.canEdit && <p className="text-xs text-white/55">定休日を変えられるのは本部と、この店の店長です。</p>}
      <p className="text-[11px] text-white/45">変えると、この店の今月以降の予算・目標の日割りを作り直します（手で直した日はそのまま・過去の月は変えません）。</p>
      {msg && <p className="text-sm text-amber-300">{msg}</p>}
    </div>
  );
}
