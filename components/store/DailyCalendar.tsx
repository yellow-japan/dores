"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { saveDaily, resetDaily, resetDailyMonth } from "@/app/(main)/store/actions";
import { setClosedDate } from "@/app/(main)/store/closed-days/actions";
import ModalPortal from "@/components/ui/ModalPortal";
import type { CalendarDay } from "@/lib/daily-calendar";

// 予算（本部）・目標（店長）の日割りカレンダー。日を押して手直し／休み／自動にもどす。
// PCは月〜日の7列、スマホは週ごとに1日1行。
const DOW = ["日", "月", "火", "水", "木", "金", "土"];
const yen = (n: number) => `¥${Math.round(n).toLocaleString()}`;
const dowOf = (ymd: string) => new Date(ymd + "T00:00:00Z").getUTCDay();
const shift = (ms: string, n: number) => {
  const [y, m] = ms.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + n, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
};

export default function DailyCalendar(props: {
  kind: "budget" | "target"; storeId: string; month: string; monthAmount: number | null; days: CalendarDay[];
  onChanged?: () => void;  // ドロワーの中で使うとき：保存したら読み直す
  hideNav?: boolean;       // ドロワーの中では月を移らない
}) {
  const router = useRouter();
  const label = props.kind === "budget" ? "予算" : "目標";
  const base = props.kind === "budget" ? "/store/budget" : "/store/target";
  const [editing, setEditing] = useState<CalendarDay | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const total = props.days.reduce((s, d) => s + (d.amount ?? 0), 0);
  const edited = props.days.filter((d) => d.edited && !d.closed);
  const closed = props.days.filter((d) => d.closed);
  const ruleClosed = closed.filter((d) => d.ruleClosed);
  const autoCount = props.days.length - edited.length - closed.length;
  const matches = props.monthAmount != null && Math.round(total) === Math.round(props.monthAmount);
  const hasRows = props.days.some((d) => d.amount != null);

  async function resetAll() {
    if (!window.confirm(`${props.month.slice(0, 7)} の手直し・休みを全部やめて、自動の割り振りにもどします。よろしいですか？`)) return;
    setBusy(true); setMsg(null);
    const r = await resetDailyMonth(props.kind, props.storeId, props.month);
    setBusy(false);
    setMsg(r.ok ? "自動の割り振りにもどしました" : r.error ?? "もどせませんでした");
    if (r.ok) { router.refresh(); props.onChanged?.(); }
  }

  // 週（月曜はじまり）に分ける
  const weeks: (CalendarDay | null)[][] = [];
  let week: (CalendarDay | null)[] = Array((dowOf(props.days[0].date) + 6) % 7).fill(null);
  for (const d of props.days) {
    week.push(d);
    if (week.length === 7) { weeks.push(week); week = []; }
  }
  if (week.length) weeks.push([...week, ...Array(7 - week.length).fill(null)]);

  return (
    <div className="mt-4 rounded-2xl border border-line bg-surface-soft p-4 ">
      <div className="mb-3 flex items-center justify-between">
        <h2 className="text-[15px] font-semibold text-ink">日ごとの{label}</h2>
        {!props.hideNav && <div className="flex items-center gap-2 text-sm text-ink-sub">
          <Link href={`${base}?s=${props.storeId}&m=${shift(props.month, -1)}`} className="rounded-lg border border-line bg-surface px-2 py-1">‹</Link>
          <span>{props.month.slice(0, 7)}</span>
          <Link href={`${base}?s=${props.storeId}&m=${shift(props.month, 1)}`} className="rounded-lg border border-line bg-surface px-2 py-1">›</Link>
        </div>}
      </div>

      {props.monthAmount == null || !hasRows ? (
        <p className="text-sm text-ink-sub">先に月の{label}を保存すると、日割りがここに出ます。</p>
      ) : (
        <>
          <div className="mb-3 space-y-1 rounded-xl bg-surface px-3 py-2 text-sm">
            <p className={matches ? "text-[#4E6B2E]" : "text-danger"}>
              月の{label} {yen(props.monthAmount)} ／ 日の合計 {yen(total)} {matches ? "✓" : `✗（差 ${yen(total - props.monthAmount)}）`}
            </p>
            {props.kind === "target" && (
              <p className="text-xs text-ink-sub">
                本部の予算 {yen(props.days.reduce((s, d) => s + (d.budget ?? 0), 0))} ／ 直近4週の同じ曜日の平均で数えると {yen(props.days.reduce((s, d) => s + (d.closed ? 0 : d.avg4w ?? 0), 0))}
              </p>
            )}
            <p className="text-xs text-ink-sub">
              手で直した日 {edited.length}日（{yen(edited.reduce((s, d) => s + (d.amount ?? 0), 0))}）・自動の日 {autoCount}日・休み {closed.length - ruleClosed.length}日・定休日 {ruleClosed.length}日
            </p>
          </div>

          {/* PC：7列 */}
          <div className="hidden md:block">
            <div className="grid grid-cols-7 gap-1 text-center text-xs">
              {[1, 2, 3, 4, 5, 6, 0].map((w) => (
                <div key={w} className={w === 6 ? "text-[#2F5D8A]" : w === 0 ? "text-danger" : "text-ink-sub"}>{DOW[w]}</div>
              ))}
              {weeks.flat().map((d, i) => d ? (
                <button key={d.date} onClick={() => { setMsg(null); setEditing(d); }}
                  className={`min-h-[68px] rounded-lg border px-1 py-1 text-left ${d.closed ? "border-line bg-surface-soft" : "border-line bg-surface hover:bg-surface-soft"}`}>
                  <div className={`text-xs ${dayColor(d)}`}>{Number(d.date.slice(8))}{d.holiday && <span className="ml-1 text-[10px]">祝</span>}</div>
                  <Amount d={d} />
                  {props.kind === "target" ? <Refs d={d} /> : d.lastYear != null && <div className="text-[10px] text-ink-sub">前年 {yen(d.lastYear)}</div>}
                </button>
              ) : <div key={`e${i}`} />)}
            </div>
          </div>

          {/* スマホ：週ごとに1日1行 */}
          <div className="space-y-3 md:hidden">
            {weeks.map((wk, wi) => (
              <div key={wi} className="overflow-hidden rounded-xl border border-line">
                {wk.filter((d): d is CalendarDay => d != null).map((d) => (
                  <button key={d.date} onClick={() => { setMsg(null); setEditing(d); }}
                    className={`flex w-full items-center justify-between border-b border-line px-3 py-2 text-left last:border-b-0 ${d.closed ? "bg-surface-soft" : "bg-surface"}`}>
                    <span className={`w-20 text-sm ${dayColor(d)}`}>{d.date.slice(5).replace("-", "/")}（{DOW[dowOf(d.date)]}）</span>
                    <span className="flex-1 text-right"><Amount d={d} /></span>
                    <span className="w-28 text-right text-[10px] leading-tight text-ink-sub">
                      {props.kind === "target" ? <Refs d={d} /> : d.lastYear != null ? `前年 ${yen(d.lastYear)}` : ""}
                    </span>
                  </button>
                ))}
              </div>
            ))}
          </div>

          <button onClick={resetAll} disabled={busy || (edited.length === 0 && closed.every((d) => d.lockedByBudget || d.ruleClosed))}
            className="mt-4 w-full rounded-xl border border-line bg-surface py-2.5 text-sm text-ink disabled:opacity-40">
            手直しを全部やめて自動にもどす
          </button>
        </>
      )}
      {msg && <p className="mt-3 text-sm text-accent-strong">{msg}</p>}

      {editing && (
        <DayEditor kind={props.kind} storeId={props.storeId} day={editing} label={label}
          onClose={() => setEditing(null)}
          onDone={(m) => { setEditing(null); setMsg(m); router.refresh(); props.onChanged?.(); }} />
      )}
    </div>
  );
}

function dayColor(d: CalendarDay) {
  if (d.closed) return "text-ink-sub";
  const w = dowOf(d.date);
  return d.holiday || w === 0 ? "text-danger" : w === 6 ? "text-[#2F5D8A]" : "text-ink-sub";
}

// 目標のときの参考：本部の予算と、直近4週の同じ曜日の平均
function Refs({ d }: { d: CalendarDay }) {
  if (d.closed) return null;
  return (
    <>
      <div className="text-[10px] text-ink-sub">予算 {d.budget != null ? yen(d.budget) : "—"}</div>
      <div className="text-[10px] text-ink-sub">4週 {d.avg4w != null ? yen(d.avg4w) : "—"}</div>
    </>
  );
}

function Amount({ d }: { d: CalendarDay }) {
  if (d.closed) return <span className="text-xs text-ink-sub">{d.ruleClosed ? "定休日" : "休み"}</span>;
  if (d.amount == null) return <span className="text-xs text-ink-sub">—</span>;
  return d.edited
    ? <span className="text-[13px] font-bold text-accent-strong">{yen(d.amount)} ✎</span>
    : <span className="text-[13px] text-ink">{yen(d.amount)}</span>;
}

function DayEditor(props: {
  kind: "budget" | "target"; storeId: string; day: CalendarDay; label: string;
  onClose: () => void; onDone: (msg: string) => void;
}) {
  const { day } = props;
  const [val, setVal] = useState(day.closed || day.amount == null ? "" : String(Math.round(day.amount)));
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const n = val.trim() === "" ? null : Number(val.replace(/[,¥]/g, ""));
  const bump = (d: number) => setVal(String(Math.max(0, (n ?? 0) + d)));
  const title = `${day.date.slice(5).replace("-", "/")}（${DOW[dowOf(day.date)]}）${day.holiday ? `・${day.holiday}` : ""}`;

  async function run(p: Promise<{ ok: boolean; error: string | null }>, done: string) {
    setBusy(true); setErr(null);
    const r = await p;
    setBusy(false);
    if (r.ok) props.onDone(done); else setErr(r.error ?? "保存できませんでした");
  }

  return (
    <ModalPortal onClose={props.onClose}>
      <h3 className="text-base font-semibold text-ink">{title}</h3>
      <p className="mt-0.5 text-xs text-ink-sub">
        {day.ruleClosed ? "定休日" : day.closed ? "休み" : day.edited ? "手で直した日" : "自動の日"}
        {day.lastYear != null && ` ・前年同日 ${yen(day.lastYear)}`}
      </p>
      {props.kind === "target" && !day.closed && (
        <p className="mt-1 text-xs text-ink-sub">本部の予算 {day.budget != null ? yen(day.budget) : "—"} ・ 直近4週の同じ曜日の平均 {day.avg4w != null ? yen(day.avg4w) : "—"}</p>
      )}

      {day.ruleClosed ? (
        <div className="mt-4 space-y-2">
          <p className="rounded-lg bg-surface px-3 py-2 text-sm text-ink-sub">店の定休日です（予算・目標とも0円）。定休日の決まりは「定休日」の設定で変えられます。</p>
          <button disabled={busy} onClick={() => run(setClosedDate(props.storeId, day.date, "open"), `${title} は営業にしました`)}
            className="w-full rounded-xl bg-accent py-2.5 font-semibold text-white disabled:opacity-50">この日だけ営業する</button>
        </div>
      ) : day.lockedByBudget ? (
        <p className="mt-4 rounded-lg bg-surface px-3 py-2 text-sm text-ink-sub">本部が予算で休みにした日です。目標でも休みになります（外せるのは本部だけ）。</p>
      ) : (
        <>
          <label className="mt-4 block">
            <span className="text-sm text-ink-sub">{props.label}（税抜・円）</span>
            <input inputMode="numeric" value={val} onChange={(e) => setVal(e.target.value)} autoFocus
              className="mt-1 w-full rounded-lg border border-line bg-surface px-3 py-2 text-lg text-ink" />
          </label>
          {props.kind === "target" && (day.budget != null || day.avg4w != null) && (
            <div className="mt-2 grid grid-cols-2 gap-2">
              <button disabled={day.budget == null} onClick={() => setVal(String(Math.round(day.budget ?? 0)))} className="rounded-lg border border-line bg-surface py-1.5 text-sm text-ink disabled:opacity-40">予算と同じにする</button>
              <button disabled={day.avg4w == null} onClick={() => setVal(String(Math.round(day.avg4w ?? 0)))} className="rounded-lg border border-line bg-surface py-1.5 text-sm text-ink disabled:opacity-40">4週の平均にする</button>
            </div>
          )}
          <div className="mt-2 grid grid-cols-4 gap-2">
            {[-10000, -1000, 1000, 10000].map((d) => (
              <button key={d} onClick={() => bump(d)} className="rounded-lg border border-line bg-surface py-1.5 text-sm text-ink">
                {d > 0 ? "+" : "−"}{Math.abs(d).toLocaleString()}
              </button>
            ))}
          </div>
          <button disabled={busy || n == null || !Number.isFinite(n) || n < 0}
            onClick={() => run(saveDaily(props.kind, props.storeId, day.date, n, false), `${title} を ${yen(n ?? 0)} にしました`)}
            className="mt-4 w-full rounded-xl bg-accent py-2.5 font-semibold text-white disabled:opacity-50">
            {busy ? "保存中…" : "保存"}
          </button>
          <div className="mt-2 grid grid-cols-2 gap-2">
            <button disabled={busy || day.closed}
              onClick={() => run(saveDaily(props.kind, props.storeId, day.date, null, true), `${title} を休みにしました`)}
              className="rounded-xl border border-line bg-surface py-2 text-sm text-ink disabled:opacity-40">休みにする</button>
            <button disabled={busy || (!day.edited && !day.closed)}
              onClick={() => run(resetDaily(props.kind, props.storeId, day.date), `${title} を自動にもどしました`)}
              className="rounded-xl border border-line bg-surface py-2 text-sm text-ink disabled:opacity-40">自動にもどす</button>
          </div>
          <p className="mt-2 text-[11px] text-ink-sub">保存すると、ほかの自動の日が割り振り直されます（日の合計＝月の{props.label}）。</p>
        </>
      )}
      {err && <p className="mt-3 text-sm text-danger">{err}</p>}
      <button onClick={props.onClose} className="mt-3 w-full py-2 text-sm text-ink-sub">閉じる</button>
    </ModalPortal>
  );
}
