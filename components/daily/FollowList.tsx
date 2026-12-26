"use client";
// 「今日・昨日 まだの人」のフォロー（本部・店長）。1人ずつ「声をかけた」を残せる。休みだった人は代わりに休みにできる。
//   電話番号などの個人情報は出さない。
import { useState } from "react";
import { useRouter } from "next/navigation";
import type { MissingFollow } from "@/lib/daily-report";
import { markFollowed, setDayOffFor } from "@/app/(main)/report/actions";
import { cardCls, Button } from "@/components/ui/cream";

const hm = (s: string) => new Date(s).toLocaleString("ja-JP", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Tokyo" });

export default function FollowList({ days }: { days: { date: string; label: string; rows: MissingFollow[] }[] }) {
  const router = useRouter();
  const [tab, setTab] = useState(0);
  const [busy, setBusy] = useState<string | null>(null);
  const [done, setDone] = useState<Record<string, string>>({});
  const [err, setErr] = useState<string | null>(null);
  const day = days[tab];

  async function follow(r: MissingFollow) {
    setBusy(r.person_id); setErr(null);
    const res = await markFollowed(r.person_id, day.date);
    setBusy(null);
    if (!res.ok) { setErr(res.error); return; }
    setDone((d) => ({ ...d, [`${day.date}:${r.person_id}`]: res.at ?? new Date().toISOString() }));
  }
  async function off(r: MissingFollow) {
    setBusy(r.person_id); setErr(null);
    const res = await setDayOffFor(r.person_id, day.date, true);
    setBusy(null);
    if (!res.ok) { setErr(res.error); return; }
    router.refresh();
  }

  return (
    <section className={`${cardCls} flex flex-col gap-3 p-4`}>
      <div className="flex items-center gap-2">
        <h2 className="m-0 font-serif text-lg font-semibold text-ink">まだの人</h2>
        <div className="ml-auto flex gap-1 rounded-xl border border-line bg-surface-soft p-1" role="tablist">
          {days.map((d, i) => (
            <button key={d.date} type="button" role="tab" aria-selected={tab === i} onClick={() => setTab(i)}
              className={`min-h-11 rounded-[10px] px-3 text-sm font-bold ${tab === i ? "bg-accent text-white" : "text-ink"}`}>
              {d.label} {d.rows.length}人
            </button>
          ))}
        </div>
      </div>
      {err && <p className="m-0 text-sm text-danger">{err}</p>}
      {day.rows.length === 0 ? <p className="m-0 text-sm text-ink-sub">まだの人はいません。</p> : (
        <ul className="m-0 flex list-none flex-col divide-y divide-line rounded-xl border border-line p-0">
          {day.rows.map((r) => {
            const mine = done[`${day.date}:${r.person_id}`];
            const last = mine ?? r.followed_at;
            return (
              <li key={r.person_id} className="flex flex-wrap items-center gap-2 px-3 py-2">
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-bold text-ink">{r.display_name}</span>
                  <span className="block truncate text-xs text-ink-sub">{r.store_name ?? ""}</span>
                  {last && <span className="block text-xs text-[#4E6B2E]">声かけ {hm(last)}{mine ? "（あなた）" : r.followed_by_name ? `（${r.followed_by_name}）` : ""}</span>}
                </span>
                <Button kind="small" disabled={busy === r.person_id} onClick={() => off(r)}>休みだった</Button>
                <Button kind={last ? "small" : "primary"} className={last ? "" : "min-h-11 px-3 text-xs"} disabled={busy === r.person_id} onClick={() => follow(r)}>
                  {last ? "もう一度" : "声をかけた"}
                </Button>
              </li>
            );
          })}
        </ul>
      )}
      <p className="m-0 text-xs text-ink-sub">「休みだった」を押すと、その日はその人の分母から外れます（だれが押したかは残ります）。</p>
    </section>
  );
}
