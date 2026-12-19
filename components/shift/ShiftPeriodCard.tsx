"use client";
import Link from "next/link";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { shiftSetDeadline, shiftEnsurePeriod, shiftPublish } from "@/app/(main)/shift/actions";

const md = (s: string) => `${Number(s.slice(5, 7))}/${Number(s.slice(8, 10))}`;

export default function ShiftPeriodCard(props: {
  storeId: string; today: string;
  period: { id: string | null; status: string; start: string; end: string; deadline: string | null } | null;
  submitted: number; members: number; nextExists: boolean; nextStart: string;
}) {
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [date, setDate] = useState(props.period?.deadline ?? "");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const p = props.period;
  const published = p?.status === "published" || p?.status === "locked";
  const remain = p?.deadline ? Math.ceil((new Date(p.deadline + "T00:00:00Z").getTime() - new Date(props.today + "T00:00:00Z").getTime()) / 86400000) : null;
  const statusLabel = !p ? "" : published ? "公開済み" : p.status === "building" ? "作成中" : "希望の受付中";

  async function saveDeadline() {
    if (!p?.id || !date) return;
    setBusy(true); setMsg("");
    const r = await shiftSetDeadline({ period: p.id, date });
    setBusy(false);
    if (r.ok) { setEditing(false); router.refresh(); } else setMsg(r.error ?? "変えられませんでした");
  }
  async function makeNext() {
    setBusy(true); setMsg("");
    const r = await shiftEnsurePeriod({ store: props.storeId, date: props.nextStart });
    setBusy(false); if (r.ok) router.refresh(); else setMsg(r.error ?? "");
  }
  async function publish() {
    if (!p?.id) return;
    if (!window.confirm("この半月のシフトを公開します。みんなに見えます。よろしいですか？")) return;
    setBusy(true); const r = await shiftPublish({ period: p.id }); setBusy(false);
    if (r.ok) router.refresh(); else setMsg(r.error ?? "");
  }

  const panel = "rounded-2xl border border-white/15 bg-neutral-900/90 p-3 backdrop-blur-xl";
  const btn = "rounded-lg border border-white/20 bg-black/25 px-3 py-1.5 text-sm text-white/85";
  return (
    <section className={panel}>
      <p className="text-sm font-bold text-white">今の半月</p>
      {p ? (
        <>
          <p className="mt-1 text-sm text-white">{md(p.start)}〜{md(p.end)}・{statusLabel}
            {p.deadline && <>・締切 {md(p.deadline)}{remain != null && !published && <span className={remain <= 1 ? "text-rose-300" : "text-white/70"}>（あと{Math.max(0, remain)}日）</span>}</>}
            ・提出 <b>{props.submitted}</b>/{props.members}人</p>
          {!published && (
            editing ? (
              <div className="mt-2 flex flex-wrap items-center gap-1 text-sm text-white">
                締切を <input type="date" value={date} onChange={(e) => setDate(e.target.value)} className="rounded border border-white/25 bg-black/45 px-1 py-0.5 text-white" /> に
                <button onClick={saveDeadline} disabled={busy} className="rounded bg-amber-400 px-2 py-0.5 font-bold text-black">変える</button>
                <button onClick={() => setEditing(false)} className="text-xs text-white/60">やめる</button>
              </div>
            ) : (
              <div className="mt-2 flex flex-wrap gap-1.5">
                <button onClick={() => setEditing(true)} className={btn}>締切を変える</button>
                <Link href={`/shift/manage?s=${props.storeId}`} className={btn}>希望の確認へ</Link>
                <Link href={`/shift/build?s=${props.storeId}`} className={btn}>シフトを作る（半月の表）</Link>
                <button onClick={publish} disabled={busy} className="rounded-lg bg-amber-400 px-3 py-1.5 text-sm font-bold text-black">公開する</button>
              </div>
            )
          )}
          {published && (
            <div className="mt-2 flex flex-wrap gap-1.5">
              <Link href={`/shift/build?s=${props.storeId}`} className={btn}>シフト表を見る</Link>
              {!props.nextExists && <button onClick={makeNext} disabled={busy} className={btn}>次の半月をつくる</button>}
            </div>
          )}
          {!props.nextExists && !published && <button onClick={makeNext} disabled={busy} className={`mt-2 ${btn}`}>次の半月をつくる</button>}
        </>
      ) : (
        <div className="mt-1">
          <p className="text-sm text-white/70">まだ半月がありません。</p>
          <button onClick={makeNext} disabled={busy} className={`mt-2 ${btn}`}>この半月をつくる</button>
        </div>
      )}
      {msg && <p className="mt-1 text-xs text-rose-300">{msg}</p>}
    </section>
  );
}
