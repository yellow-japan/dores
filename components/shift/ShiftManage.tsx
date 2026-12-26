"use client";
import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { setShiftNeed, shiftPublish } from "@/app/(main)/shift/actions";
import { halfLabelFull } from "@/lib/shifts";

export type MDay = { date: string; dow: number; lunch: number; dinner: number; needLunch: number; needDinner: number; dayOff: string[]; holiday: boolean };
const DOW = ["日", "月", "火", "水", "木", "金", "土"];
const md = (s: string) => `${Number(s.slice(5, 7))}/${Number(s.slice(8, 10))}（${DOW[new Date(s + "T00:00:00Z").getUTCDay()]}）`;

// 過不足のバッジ（差＝希望−必要）
function diffBadge(have: number, need: number) {
  if (need <= 0) return <span className="text-white/55">—</span>;
  const d = have - need;
  if (d > 0) return <span className="rounded bg-orange-500/25 px-1.5 py-0.5 text-xs font-bold text-orange-200">+{d} オーバー</span>;
  if (d < 0) return <span className="rounded bg-sky-500/25 px-1.5 py-0.5 text-xs font-bold text-sky-200">{d} たりない</span>;
  return <span className="rounded bg-emerald-500/25 px-1.5 py-0.5 text-xs font-bold text-emerald-200">ちょうど</span>;
}

export default function ShiftManage(props: {
  storeId: string; periodStart: string; periodEnd: string; deadline: string; periodId: string | null; status: string;
  submitted: number; memberCount: number; need: Record<string, number>; days: MDay[];
  subCounts?: { submitted: number; draft: number; none: number; todo: number };
  attendance?: { person_id: string; name: string; planned: number; actual: number }[];
  storeAvg?: { store_id: string; name: string; avg_planned: number; ppl: number }[];
  attMonth?: string;
}) {
  const router = useRouter();
  const [need, setNeed] = useState(props.need);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const overDays = props.days.filter((d) => (d.needLunch > 0 && d.lunch > d.needLunch) || (d.needDinner > 0 && d.dinner > d.needDinner)).length;

  async function saveNeed(dow: "weekday" | "holiday", slot: "lunch" | "dinner", v: number) {
    setNeed((n) => ({ ...n, [`${dow}:${slot}`]: v }));
    await setShiftNeed({ store: props.storeId, dow, slot, count: v });
    router.refresh();
  }
  async function publish() {
    if (!props.periodId) { setMsg("この半月の希望がまだありません"); return; }
    if (!confirm("この半月のシフトを公開しますか？みんなに見えます。")) return;
    setBusy(true); const r = await shiftPublish({ period: props.periodId }); setBusy(false);
    setMsg(r.ok ? "公開しました" : r.error ?? "公開できませんでした"); if (r.ok) router.refresh();
  }

  const panel = "rounded-2xl border border-white/15 bg-neutral-900/90 p-3 backdrop-blur-xl";
  return (
    <div className="mt-3 space-y-4">
      <section className={panel}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm text-white">{halfLabelFull(props.periodStart, props.periodEnd)}　締切 {md(props.deadline)}</p>
          <span className={`rounded-full px-2 py-0.5 text-xs font-bold ${props.status === "published" ? "bg-emerald-600 text-white" : "bg-white/15 text-white/80"}`}>{props.status === "published" ? "公開済み" : props.status === "building" ? "作成中" : "希望受付中"}</span>
        </div>
        {props.subCounts
          ? <p className="mt-1 text-sm text-white/85">提出済み <b className="text-emerald-200">{props.subCounts.submitted}</b>・途中 <b className="text-amber-200">{props.subCounts.draft}</b>・まだ <b className="text-white">{props.subCounts.todo}</b>・入れる日なし <b className="text-white/70">{props.subCounts.none}</b>　／　人数オーバーの日 <b className="text-orange-200">{overDays}</b> 日</p>
          : <p className="mt-1 text-sm text-white/85">提出 <b className="text-white">{props.submitted}</b> / {props.memberCount} 人　・　人数オーバーの日 <b className="text-orange-200">{overDays}</b> 日</p>}
        <div className="mt-2 flex flex-wrap gap-2">
          <Link href={`/shift/build?s=${props.storeId}`} className="rounded-lg border border-white/15 px-3 py-1.5 text-sm text-white/80">シフトを作る（半月の表）</Link>
          <button onClick={publish} disabled={busy} className="rounded-lg bg-amber-400 px-4 py-1.5 text-sm font-bold text-black disabled:opacity-50">公開する</button>
        </div>
        {msg && <p className="mt-1 text-sm text-amber-300">{msg}</p>}
      </section>

      {/* 必要人数 */}
      <section className={panel}>
        <p className="text-sm font-bold text-white">必要人数（ランチ／ディナー）</p>
        <div className="mt-2 grid grid-cols-2 gap-3">
          {(["weekday", "holiday"] as const).map((dow) => (
            <div key={dow}>
              <p className="text-xs text-white/70">{dow === "weekday" ? "平日" : "土日祝"}</p>
              {(["lunch", "dinner"] as const).map((slot) => (
                <label key={slot} className="mt-1 flex items-center justify-between gap-2 text-sm text-white/85">
                  <span>{slot === "lunch" ? "ランチ" : "ディナー"}</span>
                  <input type="number" min={0} value={need[`${dow}:${slot}`] ?? 0} onChange={(e) => saveNeed(dow, slot, Math.max(0, Number(e.target.value) || 0))}
                    className="w-16 rounded-lg border border-white/25 bg-black/45 px-2 py-1 text-right text-white" />
                </label>
              ))}
            </div>
          ))}
        </div>
      </section>

      {/* 日ごと */}
      <section className={panel}>
        <p className="text-sm font-bold text-white">日ごとの希望</p>
        <div className="mt-2 overflow-x-auto">
          <table className="w-full min-w-[480px] text-sm">
            <thead className="text-xs text-white/70"><tr><th className="px-2 py-1 text-left">日</th><th>ランチ 希望/必要</th><th>ディナー 希望/必要</th><th>休み希望</th></tr></thead>
            <tbody>
              {props.days.map((d) => (
                <tr key={d.date} className={`border-t border-white/10 ${(d.needLunch > 0 && d.lunch > d.needLunch) || (d.needDinner > 0 && d.dinner > d.needDinner) ? "bg-orange-500/5" : ""}`}>
                  <td className={`px-2 py-1.5 ${d.dow === 0 ? "text-rose-300" : d.dow === 6 ? "text-sky-300" : "text-white/85"}`}>{md(d.date)}</td>
                  <td className="px-2 py-1.5 text-center text-white/80">{d.lunch}/{d.needLunch} {diffBadge(d.lunch, d.needLunch)}</td>
                  <td className="px-2 py-1.5 text-center text-white/80">{d.dinner}/{d.needDinner} {diffBadge(d.dinner, d.needDinner)}</td>
                  <td className="px-2 py-1.5 text-center text-xs text-white/70">{d.dayOff.length > 0 ? d.dayOff.join("・") : ""}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* 出勤回数（今月） */}
      {props.attendance && props.attendance.length > 0 && (
        <section className="rounded-2xl border border-white/12 bg-black/25 p-3">
          <p className="text-sm font-bold text-white">出勤回数（{props.attMonth?.slice(0, 7)}）</p>
          <p className="mt-0.5 text-[11px] text-white/60">予定＝確定シフト（店舗勤務・ヘルプで行った日を含む）／実績＝打刻のある日。アルバイトには自分の回数だけ見えます。</p>
          <div className="mt-2 overflow-x-auto">
            <table className="min-w-full text-sm">
              <thead><tr className="text-left text-xs text-white/55"><th className="py-1 pr-3">名前</th><th className="pr-3">予定</th><th className="pr-3">実績</th></tr></thead>
              <tbody>
                {props.attendance.map((a) => (
                  <tr key={a.person_id} className="border-t border-white/8"><td className="py-1 pr-3 text-white">{a.name}</td><td className="pr-3 text-white/85">{a.planned}回</td><td className="pr-3 text-white/70">{a.actual > 0 ? `${a.actual}回` : "—"}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
          {props.storeAvg && props.storeAvg.length > 0 && (
            <div className="mt-3">
              <p className="text-xs font-bold text-white/70">店ごとのアルバイト平均出勤回数（本部）</p>
              <div className="mt-1 flex flex-wrap gap-2">
                {props.storeAvg.map((s) => (
                  <span key={s.store_id} className={`rounded-lg border px-2.5 py-1 text-xs ${s.store_id === props.storeId ? "border-amber-300 bg-amber-400/15 text-amber-100" : "border-white/15 bg-black/25 text-white/80"}`}>{s.name}：{s.avg_planned}回（{s.ppl}人）</span>
                ))}
              </div>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
