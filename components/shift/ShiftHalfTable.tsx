"use client";
import Link from "next/link";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { shiftPublish, shiftPublishCheck } from "@/app/(main)/shift/actions";
import { hhmm } from "@/lib/shifts";

type Cell = { kind: "store" | "other" | "help_in" | "help_out" | "off" | "req"; segs: { start: number; end: number }[]; work?: string; byRequest?: boolean };
export type HPerson = { key: string; name: string; part: boolean; minor?: boolean; cells: Record<string, Cell>; hours: number; days: number };
const CHECK_LABEL: Record<string, string> = { understaffed: "人数たりない", dayoff_conflict: "休み希望の日に出勤", minor_night: "18歳未満が22時以降", highschool: "高校生", no_birthday: "生年月日なし（18歳未満か不明）", by_request: "お願いで短い時間" };
export type HDay = { date: string; dow: number; lunch: number; dinner: number; needLunch: number; needDinner: number };

const DOW = ["日", "月", "火", "水", "木", "金", "土"];
const segText = (segs: { start: number; end: number }[]) => segs.map((s) => `${hhmm(s.start)}〜${hhmm(s.end)}`).join(" ");

// 差（希望−必要）のバッジ。+＝オーバー（オレンジ）／−＝たりない（青）／0＝緑。
function diffBadge(have: number, need: number) {
  if (need <= 0) return null;
  const d = have - need;
  const cls = d > 0 ? "bg-orange-500/25 text-orange-200" : d < 0 ? "bg-sky-500/25 text-sky-200" : "bg-emerald-500/25 text-emerald-200";
  return <span className={`rounded px-1 text-[10px] ${cls}`}>{d > 0 ? `+${d}` : d}</span>;
}

export default function ShiftHalfTable(props: {
  storeId: string; editable: boolean; periodStart: string; periodEnd: string; deadline: string;
  periodId: string | null; status: string; people: HPerson[]; days: HDay[];
}) {
  const router = useRouter();
  const [showReq, setShowReq] = useState(true);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const [checks, setChecks] = useState<{ kind: string; business_date: string | null; detail: string }[] | null>(null);

  const published = props.status === "published" || props.status === "locked";
  const totalHours = Math.round(props.people.reduce((a, p) => a + p.hours, 0) * 10) / 10;
  const md = (s: string) => `${Number(s.slice(5, 7))}/${Number(s.slice(8, 10))}`;

  async function preflight() {
    if (!props.periodId) return;
    setBusy(true); setMsg("");
    const r = await shiftPublishCheck({ period: props.periodId });
    setBusy(false);
    if (!r.ok) { setMsg(r.error ?? "チェックできませんでした"); return; }
    setChecks(r.rows); // 空でもモーダルを出す（問題なし→そのまま公開できる）
  }
  async function doPublish() {
    if (!props.periodId) return;
    setBusy(true); setMsg("");
    const r = await shiftPublish({ period: props.periodId });
    setBusy(false); setChecks(null);
    if (r.ok) { setMsg("公開しました"); router.refresh(); } else setMsg(r.error ?? "公開できませんでした");
  }

  // セルの中身
  function cellInner(c: Cell | undefined) {
    if (!c) return null;
    if (c.kind === "off") return <span className="text-[10px] text-white/55">休み希望</span>;
    if (c.kind === "req") return showReq ? <span className="text-[10px] text-amber-200/80">{segText(c.segs)}</span> : null;
    if (c.kind === "help_out") return <span className="text-[10px] text-white/45 line-through">→ヘルプ</span>;
    const label = c.kind === "help_in" ? "ヘルプ" : c.work && c.work !== "store" ? ({ meeting: "MTG", recruit: "採用", conference: "会議" } as Record<string, string>)[c.work] ?? "" : "";
    return <span className="text-[10px] leading-tight">{label && <span className="mr-0.5 opacity-70">{label}</span>}{segText(c.segs)}{c.byRequest && <span className="ml-0.5 text-amber-200">お願い</span>}</span>;
  }
  const cellCls = (c: Cell | undefined) => {
    if (!c) return "";
    if (c.kind === "store") return "bg-emerald-500/20 text-emerald-100";
    if (c.kind === "other") return "bg-violet-500/25 text-violet-100";
    if (c.kind === "help_in") return "bg-teal-500/25 text-teal-100";
    if (c.kind === "help_out") return "bg-black/20";
    if (c.kind === "off") return "bg-white/5";
    if (c.kind === "req") return "border border-dashed border-amber-300/50 bg-transparent"; // 希望＝点線
    return "";
  };

  return (
    <div className="mt-3 space-y-3">
      {/* 上：まとめ＋ボタン */}
      <section className="rounded-2xl border border-white/15 bg-neutral-900/90 p-3 backdrop-blur-xl">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-white">
          <span>{md(props.periodStart)}〜{md(props.periodEnd)}</span>
          <span className="text-white/80">総労働 <b className="text-white">{totalHours}h</b></span>
          <span className="text-white/80">提出 <b className="text-white">{props.people.length}人</b></span>
          <span className={`rounded-full px-2 py-0.5 text-xs ${published ? "bg-emerald-400/20 text-emerald-200" : "bg-white/10 text-white/70"}`}>{published ? "公開ずみ" : "作成中"}</span>
          <span className="text-xs text-white/55">締切 {md(props.deadline)}</span>
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <button onClick={() => setShowReq((v) => !v)} className="rounded-lg border border-white/20 px-2.5 py-1 text-xs text-white/85">{showReq ? "希望をかくす" : "希望を表示"}</button>
          {props.editable && props.periodId && (
            <button onClick={preflight} disabled={busy} className="rounded-lg bg-amber-400 px-3 py-1 text-xs font-bold text-black disabled:opacity-50">{published ? "もう一度公開" : "公開する"}</button>
          )}
          {!props.editable && <span className="text-xs text-white/55">この店は見るだけです</span>}
        </div>
        {msg && <p className="mt-1 text-xs text-amber-300">{msg}</p>}
        <p className="mt-1 text-[11px] text-white/45">色：<span className="text-emerald-200">緑＝店舗勤務</span>／<span className="text-violet-200">紫＝ミーティング等</span>／<span className="text-teal-200">青緑＝ヘルプ受入</span>／点線＝希望（まだ）。日を押すと1日の表で組めます。</p>
      </section>

      {/* 公開前チェック */}
      {checks && (
        <section className="rounded-2xl border border-amber-300/50 bg-neutral-900 p-3">
          <p className="text-sm font-bold text-white">公開前のチェック</p>
          {checks.length === 0 ? (
            <p className="mt-1 text-sm text-emerald-300">問題は見つかりませんでした。</p>
          ) : (
            <ul className="mt-2 max-h-72 space-y-1 overflow-y-auto text-sm">
              {checks.map((c, i) => (
                <li key={i}>
                  {c.business_date
                    ? <Link href={`/shift/day?s=${props.storeId}&d=${String(c.business_date).slice(0, 10)}`} className="block rounded bg-black/30 px-2 py-1 hover:bg-black/50">
                        <span className="rounded bg-amber-400/20 px-1 text-[10px] text-amber-100">{CHECK_LABEL[c.kind] ?? c.kind}</span> <span className="text-white/85">{md(String(c.business_date).slice(0, 10))} {c.detail}</span>
                      </Link>
                    : <span className="block rounded bg-black/30 px-2 py-1"><span className="rounded bg-amber-400/20 px-1 text-[10px] text-amber-100">{CHECK_LABEL[c.kind] ?? c.kind}</span> <span className="text-white/85">{c.detail}</span></span>}
                </li>
              ))}
            </ul>
          )}
          <div className="mt-2 flex gap-2">
            <button onClick={doPublish} disabled={busy} className="rounded-lg bg-amber-400 px-3 py-1.5 text-sm font-bold text-black">このまま公開する</button>
            <button onClick={() => setChecks(null)} className="rounded-lg border border-white/25 px-3 py-1.5 text-sm text-white/85">やめる</button>
          </div>
        </section>
      )}

      {/* 表（人×日） */}
      <div className="overflow-x-auto rounded-2xl border border-white/12 bg-black/30">
        <table className="min-w-full border-collapse text-left">
          <thead>
            <tr>
              <th className="sticky left-0 z-10 bg-neutral-900 px-2 py-1.5 text-xs font-medium text-white/70">名前</th>
              {props.days.map((d) => (
                <th key={d.date} className="min-w-[72px] px-1 py-1 text-center">
                  <Link href={`/shift/day?s=${props.storeId}&d=${d.date}`} className="block hover:bg-white/10 rounded">
                    <div className={`text-xs font-bold ${d.dow === 0 ? "text-rose-300" : d.dow === 6 ? "text-sky-300" : "text-white"}`}>{Number(d.date.slice(8, 10))}<span className="ml-0.5 text-[10px] font-normal text-white/50">{DOW[d.dow]}</span></div>
                    <div className="flex items-center justify-center gap-0.5">L{diffBadge(d.lunch, d.needLunch)}</div>
                    <div className="flex items-center justify-center gap-0.5">D{diffBadge(d.dinner, d.needDinner)}</div>
                  </Link>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {props.people.map((p) => (
              <tr key={p.key} className="border-t border-white/8">
                <th className="sticky left-0 z-10 bg-neutral-900 px-2 py-1 text-left align-top">
                  <div className="text-xs font-medium text-white">{p.name}<span className="ml-1 text-[10px] text-white/45">{p.part ? "ア" : "社"}</span>{p.minor && <span className="ml-1 rounded bg-rose-500/25 px-1 text-[9px] text-rose-200">18歳未満</span>}</div>
                  <div className="text-[10px] text-white/50">{p.hours}h・{p.days}日</div>
                </th>
                {props.days.map((d) => {
                  const c = p.cells[d.date];
                  return <td key={d.date} className={`min-w-[72px] border-l border-white/8 px-1 py-1 text-center align-middle ${cellCls(c)}`}>{cellInner(c)}</td>;
                })}
              </tr>
            ))}
            {props.people.length === 0 && (
              <tr><td className="px-3 py-6 text-center text-sm text-white/55" colSpan={props.days.length + 1}>まだ希望・シフトがありません。</td></tr>
            )}
            {/* いちばん下：店舗勤務の人数 */}
            <tr className="border-t border-white/15 bg-black/40">
              <th className="sticky left-0 z-10 bg-neutral-900 px-2 py-1 text-left text-[11px] text-white/60">店舗勤務の人数</th>
              {props.days.map((d) => {
                const n = props.people.filter((p) => p.cells[d.date]?.kind === "store" || p.cells[d.date]?.kind === "help_in").length;
                return <td key={d.date} className="border-l border-white/8 px-1 py-1 text-center text-xs text-white/80">{n}</td>;
              })}
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  );
}
