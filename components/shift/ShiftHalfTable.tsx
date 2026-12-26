"use client";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import { shiftPublish, shiftPublishCheck, shiftSetDeadline, shiftSavePersonDay, setShiftMemberOrder, setShiftDayNote, shiftSaveBulk } from "@/app/(main)/shift/actions";
import { hhmm, halfLabel, halfLabelFull } from "@/lib/shifts";
import TimeSelect, { tlabel } from "@/components/shift/TimeSelect";
import { mainKind, type HCell, type HPart } from "@/lib/shift-half-cells";

type Cell = HCell;
type Blk = { start: number; end: number; store_id: string; work: string; memo?: string };
export type HPerson = { key: string; personId: string | null; name: string; kindLabel: string; minor?: boolean; cells: Record<string, Cell>; hours: number; helpOutHours?: number; days: number; note?: string };
const PART_BG: Record<HPart["kind"], string> = { store: "bg-[#E6EDDC]", other: "bg-violet-600/40", help_in: "bg-teal-600/40", help_out: "bg-teal-600/40" };
const PART_BAND: Record<HPart["kind"], string> = { store: "bg-[#4E6B2E]", other: "bg-[#6B4FA0]", help_in: "bg-[#1F6B66]", help_out: "bg-[#1F6B66]" };
const tspan = (p: { start: number; end: number }) => `${hhmm(p.start)}-${hhmm(p.end)}`;
// 1行ぶんの文字（MTG 9:30-10:00／→渋谷 16:00-23:00／表参道から 17:00-23:00）
function partText(p: HPart) {
  if (p.kind === "help_out") return <><span className="text-[#1F6B66]">→{p.storeName}</span> {tspan(p)}</>;
  if (p.kind === "help_in") return <><span className="text-[#1F6B66]">{p.storeName}から</span> {tspan(p)}</>;
  if (p.kind === "other") return <><span className="text-[#5B3E8C]">{p.label}</span> {tspan(p)}</>;
  return <>{tspan(p)}</>;
}
export type HDay = { date: string; dow: number; lunch: number; dinner: number; needLunch: number; needDinner: number; note?: string;
  lunchMax?: number; dinnerMax?: number; wishLunch?: number; wishDinner?: number; closed?: boolean /* 店の定休日 */ };
const CHECK_LABEL: Record<string, string> = { understaffed: "人数たりない", dayoff_conflict: "休み希望の日に出勤", minor_night: "18歳未満が22時以降", highschool: "高校生", no_birthday: "生年月日なし（18歳未満か不明）", by_request: "お願いで短い時間" };
const DOW = ["日", "月", "火", "水", "木", "金", "土"];
const segText = (segs: { start: number; end: number }[]) => segs.map((s) => `${hhmm(s.start)}-${hhmm(s.end)}`).join(" / ");
const md = (s: string) => `${Number(s.slice(5, 7))}/${Number(s.slice(8, 10))}`;
// have/need の色（たりない＝青・多い＝オレンジ・ちょうど＝緑）
function hn(have: number, need: number) {
  const cls = need <= 0 ? "text-ink-sub" : have < need ? "text-[#2F5D8A]" : have > need ? "text-orange-300" : "text-[#4E6B2E]";
  return <span className={cls}>{have}/{need || "–"}</span>;
}
// 組んだ 最少(〜最多)/必要（色は最少で）＋ 希望を小さく灰色
function cov(min: number, max: number | undefined, need: number, wish: number | undefined) {
  const cls = need <= 0 ? "text-ink-sub" : min < need ? "text-[#2F5D8A]" : min > need ? "text-orange-300" : "text-[#4E6B2E]";
  const n = max != null && max !== min ? `${min}〜${max}` : `${min}`;
  return <span><span className={cls}>{n}/{need || "–"}</span>{wish ? <span className="ml-0.5 text-ink-sub">希{wish}</span> : null}</span>;
}

export default function ShiftHalfTable(props: {
  storeId: string; storeName: string; editable: boolean;
  stores: { id: string; name: string }[];
  periodStart: string; periodEnd: string; deadline: string; prevStart: string; nextStart: string;
  periodId: string | null; status: string;
  sub: { submitted: number; draft: number; none: number; todo: number }; unregistered: number;
  people: HPerson[]; days: HDay[];
  workTypes: { key: string; label: string }[]; blockMap: Record<string, Record<string, Blk[]>>;
  companyRule: { starts: number[]; end: number }; published: boolean;
}) {
  const router = useRouter();
  const [showReq, setShowReq] = useState(true);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const [checks, setChecks] = useState<{ kind: string; business_date: string | null; detail: string }[] | null>(null);
  const [dlEdit, setDlEdit] = useState(false);
  const [dl, setDl] = useState(props.deadline);
  const [edit, setEdit] = useState<{ person: string; name: string; date: string; blocks: Blk[]; dayNote: string; dayNote0: string } | null>(null);
  // まとめて登録
  const [selMode, setSelMode] = useState(false);
  const [sel, setSel] = useState<Set<string>>(new Set()); // `${personId}|${date}`
  const [bulkBlocks, setBulkBlocks] = useState<Blk[]>([{ start: 1020, end: 1320, store_id: props.storeId, work: props.workTypes[0]?.key ?? "store" }]);
  const dragging = useRef<null | { pi: number; di: number; x: number; y: number; moved: boolean; type: string }>(null);
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  // スマホは上の帯をたたんでおく（パソコンは CSS でいつも開く）
  const [topOpen, setTopOpen] = useState(false);
  // 略語の説明は、はじめに1回だけ出す（わかったを押したら次から出さない）
  const [legendOpen, setLegendOpen] = useState(false);
  useEffect(() => {
    try { if (localStorage.getItem("dores-shift-legend") !== "1") setLegendOpen(true); } catch { setLegendOpen(true); }
  }, []);
  const closeLegend = () => { setLegendOpen(false); try { localStorage.setItem("dores-shift-legend", "1"); } catch { /* 保存できなくても閉じる */ } };
  const selKey = (pid: string, date: string) => `${pid}|${date}`;
  function toggleKeys(keys: string[], add?: boolean) {
    setSel((prev) => { const n = new Set(prev); const on = add ?? !keys.every((k) => n.has(k)); for (const k of keys) { if (on) n.add(k); else n.delete(k); } return n; });
  }
  function selectRect(aPi: number, aDi: number, bPi: number, bDi: number) {
    const lo = Math.min(aPi, bPi), hi = Math.max(aPi, bPi), ld = Math.min(aDi, bDi), hd = Math.max(aDi, bDi);
    const keys: string[] = [];
    for (let p = lo; p <= hi; p++) { const pid = display[p]?.personId; if (!pid) continue; for (let d = ld; d <= hd; d++) if (props.days[d]) keys.push(selKey(pid, props.days[d].date)); }
    toggleKeys(keys, true);
  }
  async function runBulk(mode: "set" | "request" | "clear") {
    const cells = [...sel].map((k) => { const i = k.indexOf("|"); return { person: k.slice(0, i), date: k.slice(i + 1) }; });
    if (cells.length === 0) return;
    setBusy(true); setMsg("");
    const blocks = bulkBlocks.map((b) => ({ start: b.start, end: b.end, store_id: b.store_id, work: b.work }));
    const r = await shiftSaveBulk({ store: props.storeId, cells, blocks, mode });
    setBusy(false);
    if (!r.ok) { setMsg(r.error ?? "できませんでした"); return; }
    const extra = [r.blocked ? `${r.blocked}マスは移る先の店なので飛ばしました` : "", r.skipped ? `${r.skipped}マスは希望がなく飛ばしました` : ""].filter(Boolean).join("・");
    setMsg(`${r.done}マスに反映しました${extra ? "（" + extra + "）" : ""}`);
    setSel(new Set()); router.refresh();
  }
  const selPersons = new Set([...sel].map((k) => k.slice(0, k.indexOf("|")))).size;
  const selDays = new Set([...sel].map((k) => k.slice(k.indexOf("|") + 1))).size;
  // 並び：custom＝保存した順（props.people の順）。ほかは一時表示。
  const [sortBy, setSortBy] = useState<"custom" | "name" | "kind" | "hours" | "days">("custom");
  const [order, setOrder] = useState<HPerson[]>(props.people);
  useEffect(() => { setOrder(props.people); }, [props.people]);
  useEffect(() => {
    const move = (e: PointerEvent) => { const dr = dragging.current; if (dr && Math.abs(e.clientX - dr.x) + Math.abs(e.clientY - dr.y) > 10) dr.moved = true; };
    const up = () => { dragging.current = null; };
    window.addEventListener("pointermove", move); window.addEventListener("pointerup", up);
    return () => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); };
  }, []);
  const display = sortBy === "custom" ? order
    : [...order].sort((a, b) => sortBy === "name" ? a.name.localeCompare(b.name, "ja")
      : sortBy === "kind" ? (a.kindLabel === b.kindLabel ? 0 : a.kindLabel === "社員" ? -1 : 1)
        : sortBy === "hours" ? b.hours - a.hours : b.days - a.days);
  async function move(i: number, dir: -1 | 1) {
    const j = i + dir; if (j < 0 || j >= order.length) return;
    const next = [...order];[next[i], next[j]] = [next[j], next[i]]; setOrder(next);
    await setShiftMemberOrder({ store: props.storeId, personIds: next.map((p) => p.personId).filter((x): x is string => !!x) });
  }
  function openEditor(p: HPerson, date: string) {
    if (!props.editable || !p.personId) return;
    if (p.cells[date]?.kind === "moved") return; // 所属変更で入れられない日
    const bl = (props.blockMap[p.personId]?.[date] ?? []).map((b) => ({ ...b }));
    if (bl.length === 0) bl.push({ start: 600, end: 1380, store_id: props.storeId, work: props.workTypes[0]?.key ?? "store" });
    const note = props.days.find((d) => d.date === date)?.note ?? "";
    setEdit({ person: p.personId, name: p.name, date, blocks: bl, dayNote: note, dayNote0: note });
  }
  async function saveBlocks() {
    if (!edit) return;
    setBusy(true); setMsg("");
    const r = await shiftSavePersonDay({ store: props.storeId, date: edit.date, person: edit.person, blocks: edit.blocks });
    if (r.ok && edit.dayNote !== edit.dayNote0) await setShiftDayNote({ store: props.storeId, date: edit.date, note: edit.dayNote });
    setBusy(false);
    if (r.ok) { setEdit(null); router.refresh(); } else setMsg(r.error ?? "保存できませんでした");
  }

  const published = props.status === "published" || props.status === "locked";
  const totalHours = Math.round(props.people.reduce((a, p) => a + p.hours, 0) * 10) / 10;

  async function preflight() { if (!props.periodId) return; setBusy(true); setMsg(""); const r = await shiftPublishCheck({ period: props.periodId }); setBusy(false); if (!r.ok) { setMsg(r.error ?? "チェックできませんでした"); return; } setChecks(r.rows); }
  async function doPublish() { if (!props.periodId) return; setBusy(true); const r = await shiftPublish({ period: props.periodId }); setBusy(false); setChecks(null); if (r.ok) { setMsg("公開しました"); router.refresh(); } else setMsg(r.error ?? ""); }
  async function saveDl() { if (!props.periodId || !dl) return; setBusy(true); const r = await shiftSetDeadline({ period: props.periodId, date: dl }); setBusy(false); if (r.ok) { setDlEdit(false); router.refresh(); } else setMsg(r.error ?? ""); }

  // マスの中：コマ1つ＝大きく／2つ以上＝1行に1コマ（入りきらない分は「＋n」。押すと編集画面で全部出る）
  const MAX_LINES = 2;
  function partsView(parts: HPart[]) {
    if (parts.length === 1) {
      const p = parts[0];
      const head = p.kind === "help_out" ? <span className="text-xs font-bold text-[#1F6B66]">→{p.storeName}</span>
        : p.kind === "help_in" ? <span className="text-xs text-[#1F6B66]">{p.storeName}から</span>
          : p.kind === "other" ? <span className="text-xs text-[#5B3E8C]">{p.label}</span> : null;
      return <span className="flex flex-col items-center leading-tight">{head}<span className="text-[13px] font-medium text-ink">{tspan(p)}</span>{p.memo && <span className="max-w-full truncate text-xs text-accent-strong" title={p.memo}>📝{p.memo}</span>}</span>;
    }
    const shown = parts.slice(0, MAX_LINES);
    const rest = parts.length - shown.length;
    return (
      <span className="flex flex-col items-center gap-px text-xs font-medium leading-tight text-ink" title={parts.map((p) => `${p.kind === "help_out" ? "→" + p.storeName + " " : p.kind === "help_in" ? p.storeName + "から " : p.label ? p.label + " " : ""}${tspan(p)}${p.memo ? "（" + p.memo + "）" : ""}`).join("\n")}>
        {shown.map((p, i) => <span key={i} className="whitespace-nowrap">{partText(p)}</span>)}
        {rest > 0 && <span className="rounded bg-[#F7E3CC] px-1 text-xs text-ink">＋{rest}</span>}
      </span>
    );
  }
  function cellInner(c: Cell | undefined) {
    if (!c) return null;
    if (c.kind === "moved") {
      if (c.parts.length === 0) return <span className="text-xs text-ink-sub">{c.moveLabel === "まだ" ? "—" : c.moveLabel ?? "移動"}</span>;
      return <span className="opacity-50">{partsView(c.parts)}</span>;
    }
    if (c.kind === "off") return <span className="text-xs font-medium text-ink-sub">休み希望</span>;
    if (c.kind === "req") return showReq ? <span className="text-xs text-accent-strong">{segText(c.reqSegs ?? [])}</span> : null;
    return partsView(c.parts);
  }
  const isShift = (c?: Cell) => !!c && c.kind === "work" && c.parts.length > 0;
  const cellCls = (c: Cell | undefined) => {
    if (!c) return "";
    if (c.kind === "moved") return "bg-[repeating-linear-gradient(45deg,rgba(91,41,8,0.06)_0_6px,transparent_6px_12px)] cursor-default";
    if (c.kind === "off") return "bg-[repeating-linear-gradient(45deg,rgba(91,41,8,0.10)_0_6px,transparent_6px_12px)]";
    if (c.kind === "req") return "border border-dashed border-accent/40";
    const mk = mainKind(c.parts);
    let base = mk ? PART_BG[mk] : "";
    // 作成中（未公開）のシフトはうすく＋点線
    if (isShift(c) && !props.published) base += " opacity-60 outline-dashed outline-1 -outline-offset-1 outline-accent/50";
    return base;
  };
  // 背景と違う種類が混ざる日は、左はしに細い色の帯（MTG＝紫・ヘルプ＝teal）
  function mixBands(c: Cell | undefined) {
    if (!c || (c.kind !== "work" && c.kind !== "moved")) return null;
    const mk = mainKind(c.parts); if (!mk) return null;
    const others = [...new Set(c.parts.map((p) => PART_BAND[p.kind]))].filter((b) => b !== PART_BAND[mk]);
    if (others.length === 0) return null;
    return <span className="absolute inset-y-0 left-0 flex w-1 flex-col">{others.map((b) => <span key={b} className={`flex-1 ${b}`} />)}</span>;
  }

  const nameCol = "sticky left-0 z-10 w-[76px] min-w-[76px] bg-surface sm:w-[150px] sm:min-w-[150px]";

  return (
    <div className="mt-3 space-y-3">
      {/* 上の帯：スマホは1行にたたむ（最初からたたむ）。パソコンはいつも開く */}
      <section className="rounded-[18px] border border-line bg-surface p-3 shadow-[0_8px_24px_rgba(0,0,0,0.18)]">
        <button type="button" onClick={() => setTopOpen((v) => !v)} aria-expanded={topOpen}
          className="flex min-h-11 w-full items-center gap-2 text-left sm:hidden">
          <span className="min-w-0 flex-1 truncate text-sm font-bold text-ink">{halfLabelFull(props.periodStart, props.periodEnd)}・{published ? "公開済み" : "作成中"}・提出 {props.sub.submitted + props.sub.none}／まだ {props.sub.todo}</span>
          <span className="shrink-0 rounded-lg border border-line bg-surface-soft px-2.5 py-1 text-xs font-bold text-ink">{topOpen ? "とじる ▲" : "くわしく ▼"}</span>
        </button>
        <div className={`${topOpen ? "mt-2" : "hidden"} sm:mt-0 sm:block`}>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-sm text-ink">
          {props.stores.length > 1 && (
            <select value={props.storeId} onChange={(e) => router.push(`/shift/build?s=${e.target.value}`)} className="rounded-lg border border-line bg-surface px-2 py-1 text-ink">
              {props.stores.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          )}
          <span className="flex items-center gap-1">
            <Link href={`/shift/build?s=${props.storeId}&p=${props.prevStart}`} className="rounded border border-line px-1.5 text-xs text-ink">◀ {halfLabel(props.prevStart)}</Link>
            <b>{halfLabelFull(props.periodStart, props.periodEnd)}</b>
            <Link href={`/shift/build?s=${props.storeId}&p=${props.nextStart}`} className="rounded border border-line px-1.5 text-xs text-ink">{halfLabel(props.nextStart)} ▶</Link>
          </span>
          <span className={`rounded-full px-2 py-0.5 text-xs ${published ? "bg-[#E6EDDC] text-[#4E6B2E]" : "bg-surface-soft text-ink"}`}>{published ? "公開済み" : "作成中"}</span>
          {!published && (dlEdit
            ? <span className="flex items-center gap-1 text-xs">締切<input type="date" value={dl} onChange={(e) => setDl(e.target.value)} className="rounded border border-line bg-surface px-1 text-ink" /><button onClick={saveDl} disabled={busy} className="rounded bg-accent px-1.5 font-bold text-white">変更</button></span>
            : <span className="text-xs text-ink">締切 {md(props.deadline)} {props.editable && <button onClick={() => setDlEdit(true)} className="text-accent-strong underline">変える</button>}</span>)}
          <span className="text-xs text-ink">提出 <b className="text-[#4E6B2E]">{props.sub.submitted + props.sub.none}</b>・途中 {props.sub.draft}・まだ {props.sub.todo}{props.unregistered > 0 && <>・<span className="text-danger">未登録 {props.unregistered}</span></>}</span>
          <span className="text-xs text-ink-sub">総労働 {totalHours}h</span>
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <button onClick={() => setShowReq((v) => !v)} className="rounded-lg border border-line px-2.5 py-1 text-xs text-ink">{showReq ? "希望をかくす" : "希望を表示"}</button>
          <select value={sortBy} onChange={(e) => setSortBy(e.target.value as typeof sortBy)} className="rounded-lg border border-line bg-surface px-2 py-1 text-xs text-ink">
            <option value="custom">並び：自分で決めた順</option><option value="name">名前</option><option value="kind">社員→バイト</option><option value="hours">時間が多い順</option><option value="days">出勤日数</option>
          </select>
          {props.editable && props.periodId && <button onClick={preflight} disabled={busy} className="hidden min-h-11 rounded-lg bg-accent px-3 text-xs font-bold text-white disabled:opacity-50 sm:inline-flex sm:items-center">{published ? "もう一度公開" : "公開する"}</button>}
          {props.editable && <button onClick={() => { setSelMode((v) => !v); setSel(new Set()); }} className={`rounded-lg px-3 py-1 text-xs font-bold ${selMode ? "bg-[#2F5D8A] text-white" : "border border-[#2F5D8A]/40 text-[#2F5D8A]"}`}>{selMode ? "まとめて登録をやめる" : "まとめて登録"}</button>}
          {!props.editable && <span className="text-xs text-ink-sub">この店は見るだけです</span>}
          <button type="button" onClick={() => setLegendOpen((v) => !v)} className="ml-auto flex flex-wrap items-center gap-2 text-xs text-ink-sub" title="押すと表の見方">
            <span className="rounded bg-[#DCEBCF] px-1.5 text-ink">店舗勤務</span>
            <span className="rounded bg-[#E7DDF4] px-1.5 text-ink">MTG等</span>
            <span className="rounded bg-[#D3ECE9] px-1.5 text-ink">ヘルプ</span>
            <span className="rounded border border-dashed border-accent/40 px-1.5">希望</span>
            <span className="rounded border border-line px-1.5">？</span>
          </button>
        </div>
        </div>
        {msg && <p className="mt-1 text-xs text-accent-strong">{msg}</p>}
        {/* 略語の説明（はじめに1回だけ。押すとくわしく） */}
        {legendOpen && (
          <div className="mt-2 flex items-start gap-2 rounded-xl bg-surface-soft px-3 py-2 text-xs text-ink">
            <p className="m-0 flex-1">表の見方：<b>ラ</b>＝ランチ、<b>デ</b>＝ディナー（入った人数／要る人数）。<b>MTG等</b>＝ミーティング・研修など、お店の営業ではない時間。マスの色：緑＝店舗勤務・紫＝MTG等・青緑＝ヘルプ。</p>
            <button type="button" onClick={closeLegend} className="min-h-11 shrink-0 rounded-lg border border-line bg-surface px-2.5 text-xs font-bold text-ink">わかった</button>
          </div>
        )}
      </section>

      {checks && (
        <section className="rounded-2xl border border-accent/40 bg-surface p-3">
          <p className="text-sm font-bold text-ink">公開前のチェック</p>
          {checks.length === 0 ? <p className="mt-1 text-sm text-[#4E6B2E]">問題は見つかりませんでした。</p> : (
            <ul className="mt-2 max-h-72 space-y-1 overflow-y-auto text-sm">
              {checks.map((c, i) => (
                <li key={i}>{c.business_date
                  ? <Link href={`/shift/day?s=${props.storeId}&d=${String(c.business_date).slice(0, 10)}`} className="block rounded bg-surface px-2 py-1 hover:bg-surface-soft"><span className="rounded bg-surface-soft px-1 text-xs text-accent-strong">{CHECK_LABEL[c.kind] ?? c.kind}</span> <span className="text-ink">{md(String(c.business_date).slice(0, 10))} {c.detail}</span></Link>
                  : <span className="block rounded bg-surface px-2 py-1"><span className="rounded bg-surface-soft px-1 text-xs text-accent-strong">{CHECK_LABEL[c.kind] ?? c.kind}</span> <span className="text-ink">{c.detail}</span></span>}</li>
              ))}
            </ul>
          )}
          <div className="mt-2 flex gap-2"><button onClick={doPublish} disabled={busy} className="rounded-lg bg-accent px-3 py-1.5 text-sm font-bold text-white">このまま公開する</button><button onClick={() => setChecks(null)} className="rounded-lg border border-line px-3 py-1.5 text-sm text-ink">やめる</button></div>
        </section>
      )}

      {/* 表（人×日） */}
      <div className="overflow-auto rounded-2xl border border-line bg-surface" style={{ maxHeight: "70vh" }}>
        <table className="border-collapse text-left">
          <thead className="sticky top-0 z-20">
            <tr>
              <th className={`${nameCol} top-0 z-30 border-b border-line px-2 py-1.5 text-xs font-medium text-ink`}>名前</th>
              {props.days.map((d, di) => (
                <th key={d.date} className={`min-w-16 border-b border-l border-line px-1 py-1 text-center sm:min-w-[72px] ${d.closed ? "bg-surface-soft" : "bg-surface"}`}>
                  {selMode ? (
                    <button onClick={() => toggleKeys(display.filter((p) => p.personId).map((p) => selKey(p.personId!, d.date)))} className="block w-full rounded hover:bg-[#F7E3CC]"
                      aria-label="この日を全員えらぶ">
                      <div className={`text-sm font-bold ${d.dow === 0 ? "text-danger" : d.dow === 6 ? "text-[#2F5D8A]" : "text-ink"}`}>{Number(d.date.slice(8, 10))} <span className="text-xs font-normal">{DOW[d.dow]}</span></div>
                      <div className="text-xs text-[#2F5D8A]">列をえらぶ</div>
                    </button>
                  ) : (
                  <Link href={`/shift/day?s=${props.storeId}&d=${d.date}`} className="block rounded hover:bg-[#F7E3CC]">
                    <div className={`text-sm font-bold ${d.dow === 0 ? "text-danger" : d.dow === 6 ? "text-[#2F5D8A]" : "text-ink"}`}>{Number(d.date.slice(8, 10))} <span className="text-xs font-normal">{DOW[d.dow]}</span></div>
                    <div className="text-xs text-ink-sub" title="ランチ（入った人数／要る人数）">ラ {cov(d.lunch, d.lunchMax, d.needLunch, d.wishLunch)}</div>
                    <div className="text-xs text-ink-sub" title="ディナー（入った人数／要る人数）">デ {cov(d.dinner, d.dinnerMax, d.needDinner, d.wishDinner)}</div>
                    {d.closed && <div className="mt-0.5 rounded bg-[#F7E3CC] text-xs font-bold text-ink-sub">定休日</div>}
                    {d.note && <div className="mt-0.5 truncate text-xs text-accent-strong" title={d.note}>📝{d.note}</div>}
                  </Link>
                  )}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {display.map((p, pi) => (
              <tr key={p.key} className="odd:bg-white/[0.03]">
                <th className={`${nameCol} border-b border-line px-2 py-1 text-left align-top`}>
                  <div className="flex items-center gap-1">
                    {props.editable && sortBy === "custom" && p.personId && (
                      <span className="flex flex-col leading-none">
                        <button onClick={() => move(pi, -1)} className="text-xs text-ink-sub hover:text-ink">▲</button>
                        <button onClick={() => move(pi, 1)} className="text-xs text-ink-sub hover:text-ink">▼</button>
                      </span>
                    )}
                    {selMode && p.personId
                      ? <button onClick={() => toggleKeys(props.days.map((d) => selKey(p.personId!, d.date)))} className="truncate text-left text-sm font-bold text-[#2F5D8A] underline decoration-dotted">{p.name}<span className="ml-1 text-xs text-[#2F5D8A]">行</span></button>
                      : <span className="truncate text-sm font-bold text-ink">{p.name}</span>}
                  </div>
                  <div className="truncate text-xs text-ink-sub">{p.kindLabel}{(p.hours > 0 || p.days > 0) && `・${p.hours}h・${p.days}日`}{(p.helpOutHours ?? 0) > 0 && <span className="text-[#1F6B66]">（ヘルプ {p.helpOutHours}h）</span>}{p.minor &&<span className="ml-1 rounded bg-[#FBE9E4] px-1 text-xs text-danger">18歳未満</span>}</div>
                  {p.note && <div className="truncate text-xs font-bold text-[#2F5D8A]">{p.note}</div>}
                </th>
                {props.days.map((d, di) => {
                  const c = p.cells[d.date];
                  const selected = selMode && p.personId && sel.has(selKey(p.personId, d.date));
                  return (
                    <td key={d.date}
                      onClick={() => { if (!selMode) openEditor(p, d.date); }}
                      onPointerDown={(e) => { if (!selMode || !p.personId) return; dragging.current = { pi, di, x: e.clientX, y: e.clientY, moved: false, type: e.pointerType }; if (e.pointerType === "mouse") toggleKeys([selKey(p.personId, d.date)]); }}
                      onPointerEnter={(e) => { if (selMode && dragging.current && dragging.current.type === "mouse" && e.buttons === 1 && p.personId) selectRect(dragging.current.pi, dragging.current.di, pi, di); }}
                      onPointerUp={() => { const dr = dragging.current; if (selMode && dr && dr.type !== "mouse" && !dr.moved && p.personId) toggleKeys([selKey(p.personId, d.date)]); dragging.current = null; }}
                      className={`relative min-w-16 touch-pan-y border-b border-l border-line px-1 text-center align-middle select-none sm:min-w-[72px] ${d.closed && !c?.parts.length ? "bg-white/[0.07]" : ""} ${cellCls(c)} ${selected ? "outline outline-2 -outline-offset-2 outline-[#2F5D8A]" : ""} ${props.editable && p.personId ? "cursor-pointer hover:brightness-95" : ""}`} style={{ height: 52 }}>
                      {mixBands(c)}
                      {cellInner(c)}
                      {c?.reqText && <span className="absolute inset-x-0 bottom-0 truncate text-xs leading-tight text-ink-sub">{c.reqText}</span>}
                      {c?.parts.some((x) => x.byRequest) && <span className="absolute left-0.5 top-0.5 rounded bg-accent px-1 text-xs font-bold text-white">お願い</span>}
                      {c?.kind === "moved" && c.parts.length > 0 && <span className="absolute inset-x-0 top-0 truncate bg-[#FBE9E4] px-0.5 text-xs font-bold leading-tight text-ink" title="所属が移ったあとの日にシフトが残っています">！移ったあとにシフトあり</span>}
                      {c?.changed && <span className="absolute right-0.5 top-0.5 h-2 w-2 rounded-full bg-accent" title="公開後に変更" />}
                      {isShift(c) && !props.published && <span className="absolute right-0.5 top-0.5 text-xs text-ink-sub">作成中</span>}
                    </td>
                  );
                })}
              </tr>
            ))}
            {display.length === 0 && <tr><td className="px-3 py-6 text-center text-sm text-ink-sub" colSpan={props.days.length + 1}>まだ希望・シフトがありません。</td></tr>}
            <tr className="bg-surface">
              <th className={`${nameCol} border-t border-line px-2 py-1 text-left text-xs text-ink-sub`}>店舗勤務の人数</th>
              {props.days.map((d) => {
                const n = props.people.filter((p) => { const c = p.cells[d.date]; return c?.kind === "work" && c.parts.some((x) => x.kind === "store" || x.kind === "help_in"); }).length;
                return <td key={d.date} className="border-l border-t border-line px-1 py-1 text-center text-xs text-ink">{n}</td>;
              })}
            </tr>
          </tbody>
        </table>
      </div>

      {/* マスを押したときのブロック編集（時間×店×種類） */}
      {edit && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 p-3 sm:items-center" onClick={() => setEdit(null)}>
          <div className="w-full max-w-md rounded-2xl border border-line bg-surface p-4" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between">
              <p className="text-sm font-bold text-ink">{edit.name}・{md(edit.date)} の時間</p>
              <button onClick={() => setEdit(null)} className="text-ink-sub">✕</button>
            </div>
            <p className="mt-0.5 text-xs text-ink-sub">時間のまとまりごとに、店（所属／ヘルプ先）と種類を選びます。ほかの店を選ぶとヘルプになります。</p>
            {/* よく使う時間：会社の形＋夜だけ。先頭ブロックに入れる */}
            <div className="mt-2 flex flex-wrap gap-1">
              {[...props.companyRule.starts.map((s) => ({ s, e: props.companyRule.end })), { s: 1020, e: props.companyRule.end }].map((q, k) => (
                <button key={k} onClick={() => setEdit((st) => st && { ...st, blocks: [{ start: q.s, end: q.e, store_id: props.storeId, work: props.workTypes[0]?.key ?? "store" }] })}
                  className="rounded-lg border border-line px-2 py-0.5 text-xs text-ink">{tlabel(q.s)}〜{tlabel(q.e)}</button>
              ))}
            </div>
            <div className="mt-2 space-y-2">
              {edit.blocks.map((b, i) => (
                <div key={i} className={`flex flex-wrap items-center gap-1 rounded-lg border px-2 py-1.5 text-sm text-ink ${b.end <= b.start ? "border-danger/40 bg-[#FBE9E4]" : "border-line bg-surface"}`}>
                  <TimeSelect value={b.start} min={360} max={1680} onChange={(m) => setEdit((s) => s && { ...s, blocks: s.blocks.map((x, j) => j === i ? { ...x, start: m } : x) })} />
                  〜
                  <TimeSelect value={b.end} min={375} max={1740} onChange={(m) => setEdit((s) => s && { ...s, blocks: s.blocks.map((x, j) => j === i ? { ...x, end: m } : x) })} />
                  <select value={b.store_id} onChange={(e) => setEdit((s) => s && { ...s, blocks: s.blocks.map((x, j) => j === i ? { ...x, store_id: e.target.value } : x) })} className="rounded border border-line bg-surface px-1 py-0.5 text-ink">
                    <option value={props.storeId}>{props.stores.find((st) => st.id === props.storeId)?.name ?? "所属店"}（所属）</option>
                    {props.stores.filter((st) => st.id !== props.storeId).map((st) => <option key={st.id} value={st.id}>{st.name}（ヘルプ）</option>)}
                  </select>
                  <select value={b.work} onChange={(e) => setEdit((s) => s && { ...s, blocks: s.blocks.map((x, j) => j === i ? { ...x, work: e.target.value } : x) })} className="rounded border border-line bg-surface px-1 py-0.5 text-ink">
                    {props.workTypes.map((w) => <option key={w.key} value={w.key}>{w.label}</option>)}
                  </select>
                  <button onClick={() => setEdit((s) => s && { ...s, blocks: s.blocks.filter((_, j) => j !== i) })} className="ml-auto text-xs text-danger">消す</button>
                  <input value={b.memo ?? ""} onChange={(e) => setEdit((s) => s && { ...s, blocks: s.blocks.map((x, j) => j === i ? { ...x, memo: e.target.value } : x) })} placeholder="このコマのメモ（例：レジ締め・新人フォロー）" maxLength={60} className="w-full rounded border border-line bg-surface px-2 py-1 text-[13px] text-ink placeholder:text-ink-sub/70" />
                </div>
              ))}
              <button onClick={() => setEdit((s) => s && { ...s, blocks: [...s.blocks, { start: s.blocks.at(-1)?.end ?? 600, end: 1380, store_id: props.storeId, work: props.workTypes[0]?.key ?? "store" }] })} className="rounded-lg border border-line px-2.5 py-1 text-xs text-ink">＋ 時間を足す</button>
            </div>
            {edit.blocks.some((b) => b.end <= b.start) && <p className="mt-2 text-xs text-danger">終わりは開始より後にしてください</p>}
            <div className="mt-3 border-t border-line pt-2">
              <label className="text-xs text-ink-sub">この日のメモ（お店ぜんたい・{md(edit.date)}）</label>
              <input value={edit.dayNote} onChange={(e) => setEdit((s) => s && { ...s, dayNote: e.target.value })} placeholder="例：棚卸しの日・13時に業者さん" maxLength={120} className="mt-1 w-full rounded-lg border border-line bg-surface px-2 py-1.5 text-[13px] text-ink placeholder:text-ink-sub/70" />
            </div>
            {msg && <p className="mt-2 text-xs text-danger">{msg}</p>}
            <div className="mt-3 flex items-center gap-2">
              <button onClick={saveBlocks} disabled={busy || edit.blocks.some((b) => b.end <= b.start)} className="rounded-xl bg-accent px-4 py-2 text-sm font-black text-white disabled:opacity-50">保存</button>
              <button onClick={() => setEdit((s) => s && { ...s, blocks: [] })} className="text-xs text-ink-sub">ぜんぶ消す</button>
            </div>
          </div>
        </div>
      )}

      {/* スマホ：「公開する」を主のボタンにして、画面の下（ドックの上）に固定。ほかは「その他」＝上の帯を開く */}
      {mounted && props.editable && props.periodId && !selMode && !edit && !checks && createPortal(
        <div className="fixed inset-x-0 z-30 px-3 sm:hidden" style={{ bottom: "calc(84px + env(safe-area-inset-bottom))" }}>
          <div className="mx-auto flex max-w-md gap-2 rounded-2xl border border-line bg-surface p-2 shadow-[0_-4px_24px_rgba(0,0,0,0.28)]">
            <button type="button" onClick={() => { setTopOpen(true); window.scrollTo({ top: 0, behavior: "smooth" }); }} className="min-h-11 rounded-xl border border-line bg-surface-soft px-4 text-sm font-bold text-ink">その他</button>
            <button type="button" onClick={preflight} disabled={busy} className="min-h-11 flex-1 rounded-xl bg-accent px-4 text-sm font-bold text-white disabled:opacity-50">{published ? "もう一度公開する" : "公開する"}</button>
          </div>
        </div>,
        document.body)}

      {/* まとめて登録の下バー（ドックの上に固定。③の親が transform を持つため body へポータル） */}
      {mounted && selMode && sel.size > 0 && createPortal(
        <div className="fixed inset-x-0 z-40 border-t border-line bg-surface p-3 shadow-[0_-8px_24px_rgba(0,0,0,0.5)] " style={{ bottom: "calc(84px + env(safe-area-inset-bottom))" }}>
          <div className="mx-auto max-w-3xl space-y-2">
            <p className="text-xs text-ink"><b className="text-[#2F5D8A]">{sel.size}マス選択中</b>（{selPersons}人×{selDays}日）</p>
            <div className="flex flex-wrap gap-1">
              {[...props.companyRule.starts.map((s) => ({ s, e: props.companyRule.end })), { s: 1020, e: props.companyRule.end }].map((qk, k) => (
                <button key={k} onClick={() => setBulkBlocks([{ start: qk.s, end: qk.e, store_id: props.storeId, work: props.workTypes[0]?.key ?? "store" }])}
                  className="rounded-lg border border-line px-2 py-0.5 text-xs text-ink">{tlabel(qk.s)}〜{tlabel(qk.e)}</button>
              ))}
            </div>
            <div className="space-y-1.5">
              {bulkBlocks.map((b, i) => (
                <div key={i} className={`flex flex-wrap items-center gap-1 rounded-lg border px-2 py-1 text-sm text-ink ${b.end <= b.start ? "border-danger/40 bg-[#FBE9E4]" : "border-line bg-surface"}`}>
                  <TimeSelect value={b.start} min={360} max={1680} onChange={(m) => setBulkBlocks((bs) => bs.map((x, j) => j === i ? { ...x, start: m } : x))} />
                  〜
                  <TimeSelect value={b.end} min={375} max={1740} onChange={(m) => setBulkBlocks((bs) => bs.map((x, j) => j === i ? { ...x, end: m } : x))} />
                  <select value={b.store_id} onChange={(e) => setBulkBlocks((bs) => bs.map((x, j) => j === i ? { ...x, store_id: e.target.value } : x))} className="rounded border border-line bg-surface px-1 py-0.5 text-ink">
                    <option value={props.storeId}>{props.stores.find((st) => st.id === props.storeId)?.name ?? "所属店"}（所属）</option>
                    {props.stores.filter((st) => st.id !== props.storeId).map((st) => <option key={st.id} value={st.id}>{st.name}（ヘルプ）</option>)}
                  </select>
                  <select value={b.work} onChange={(e) => setBulkBlocks((bs) => bs.map((x, j) => j === i ? { ...x, work: e.target.value } : x))} className="rounded border border-line bg-surface px-1 py-0.5 text-ink">
                    {props.workTypes.map((w) => <option key={w.key} value={w.key}>{w.label}</option>)}
                  </select>
                  {bulkBlocks.length > 1 && <button onClick={() => setBulkBlocks((bs) => bs.filter((_, j) => j !== i))} className="text-xs text-danger">消す</button>}
                </div>
              ))}
              <button onClick={() => setBulkBlocks((bs) => [...bs, { start: bs.at(-1)?.end ?? 1020, end: 1320, store_id: props.storeId, work: props.workTypes[0]?.key ?? "store" }])} className="rounded-lg border border-line px-2.5 py-0.5 text-xs text-ink">＋ 時間を足す</button>
            </div>
            <div className="flex flex-wrap gap-2">
              <button onClick={() => runBulk("set")} disabled={busy || bulkBlocks.some((b) => b.end <= b.start)} className="rounded-xl bg-accent px-3 py-2 text-sm font-black text-white disabled:opacity-50">この内容で入れる</button>
              <button onClick={() => runBulk("request")} disabled={busy} className="rounded-xl border border-[#4E6B2E]/40 bg-[#E6EDDC] px-3 py-2 text-sm font-bold text-[#4E6B2E]">希望どおりに入れる</button>
              <button onClick={() => runBulk("clear")} disabled={busy} className="rounded-xl border border-danger/40 bg-[#FBE9E4] px-3 py-2 text-sm font-bold text-danger">消す</button>
              <button onClick={() => setSel(new Set())} className="rounded-xl border border-line px-3 py-2 text-sm text-ink">えらび直す</button>
            </div>
          </div>
        </div>,
        document.body)}
    </div>
  );
}
