"use client";
import { useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { createClient } from "@/lib/supabase/client";
import { computeLabor, cellsToSegments, hhmm, parseRakushifuDay, parseRakushifuTable, effectiveWage, nextWage, effectiveTimee, classifyMarker, markerKey, WORK_LABEL, type LaborLine, type LaborSetting, type ParsedShift, type ParsedDay, type LaborWage, type LaborTimee, type MarkerMap, type WorkType, type WorkWords } from "@/lib/labor";
import { saveLaborPlan, saveLaborPlanMany, setLaborRkMarker, laborHelpUpsert, laborHelpDelete, helpCandidates } from "@/app/(main)/labor/actions";
import { shiftSaveDay, shiftAskSend, shiftAskCloseSiblings, setShiftNeedOverride, shiftWantCreate, shiftCoverCandidates } from "@/app/(main)/shift/actions";
import { panel, seg } from "@/components/ui/surface";

type Kind = "part" | "staff" | "helpin" | "helpstaff" | "timee";
type Member = { id: string; name: string };
type HelpKind = "part" | "staff" | "timee";
// 通常の行＝この店の勤務。dir が入る行＝ヘルプ（in=よそからもらう・out=よそへ出す）。helpId＝labor_help の1件。
type Row = { key: string; name: string; kind: Kind; work: WorkType; personId: string | null; cells: number[];
  byRequest?: boolean; // お店のお願いで短い時間（C）
  helpId?: string | null; dir?: "in" | "out"; otherStore?: string | null; helpKind?: HelpKind; updater?: string | null; updatedAt?: string | null };
// labor_help の1件（画面に渡す形）
export type HelpRecord = { id: string; from_store: string; to_store: string; person_id: string | null; name: string;
  kind: HelpKind; segments: { start: number; end: number }[]; updater?: string | null; updated_by_store?: string | null; updated_at?: string | null };
const WORK_TABS: WorkType[] = ["store", "meeting", "recruit", "conference"];
type Sales = Record<string, number | null | boolean>;
const yen = (n: number | null | undefined) => (n == null ? "—" : "¥" + Math.round(n).toLocaleString());
const CELL = 30;

function linesToRows(lines: LaborLine[]): Row[] {
  const byKey = new Map<string, Row>();
  for (const l of lines) {
    if (typeof l.source === "string" && l.source.startsWith("help:")) continue; // 古い help: 行は無視（ヘルプは labor_help から）
    const work = (l.work ?? "store") as WorkType;
    const key = (l.gid || (l.person_id || l.name || "?") + ":" + l.kind) + ":" + work;
    let r = byKey.get(key);
    if (!r) { r = { key, name: l.name, kind: l.kind, work, personId: l.person_id ?? null, cells: [] }; byKey.set(key, r); }
    // ④は30分のマスなので、15分の時間（例 10:15）は30分の格子にそろえる。
    //  そろえないと格子に乗らず、山の人数から漏れていた（③の過不足は15分で正しく数えている）。
    const s = Math.round(l.start / CELL) * CELL, e = Math.max(s + CELL, Math.round(l.end / CELL) * CELL);
    for (let m = s; m < e; m += CELL) if (!r.cells.includes(m)) r.cells.push(m);
  }
  return [...byKey.values()];
}
// 保存する「自分の勤務だけ」の行（ヘルプ dir は除く）
function rowsToOwnLines(rows: Row[]): LaborLine[] {
  const out: LaborLine[] = [];
  for (const r of rows) {
    if (r.dir) continue;
    const gid = r.personId ?? "row:" + r.key;
    for (const sg of cellsToSegments(r.cells, CELL)) out.push({ gid, person_id: r.personId, name: r.name, kind: r.kind, work: r.work, start: sg.start, end: sg.end });
  }
  return out;
}
// 画面の計算に使う行（自分の勤務＋もらうヘルプ dir in。出すヘルプ dir out は入れない）
function rowsToComputeLines(rows: Row[]): LaborLine[] {
  const out = rowsToOwnLines(rows);
  for (const r of rows) {
    if (r.dir !== "in") continue;
    const gid = r.personId ?? "help:" + r.key;
    for (const sg of cellsToSegments(r.cells, CELL)) out.push({ gid, person_id: r.personId, name: r.name, kind: r.kind, work: "store", start: sg.start, end: sg.end });
  }
  return out;
}
// labor_help レコード → 表示行（この店から見て in/out）
function buildHelpRows(recs: HelpRecord[], thisStore: string): Row[] {
  return recs.map((h) => {
    const dir: "in" | "out" = h.to_store === thisStore ? "in" : "out";
    const other = dir === "in" ? h.from_store : h.to_store;
    const kind: Kind = dir === "in" ? (h.kind === "staff" ? "helpstaff" : "helpin") : (h.kind as Kind);
    const cells: number[] = [];
    for (const sg of h.segments ?? []) for (let m = Math.round(sg.start / CELL) * CELL; m < sg.end; m += CELL) cells.push(m);
    return { key: "help:" + h.id, name: h.name, kind, work: "store" as WorkType, personId: h.person_id, cells, helpId: h.id, dir, otherStore: other, helpKind: h.kind, updater: h.updater ?? null, updatedAt: h.updated_at ?? null };
  });
}
// 保存用：ヘルプ行 → labor_help の希望形（id・from/to・区分・時間）
type HelpDesired = { id: string | null; from_store: string; to_store: string; person_id: string | null; name: string; kind: HelpKind; segments: { start: number; end: number }[]; dir: "in" | "out" };
type RouteHelp = { to_store: string; person_id: string | null; name: string; kind: HelpKind; start: number; end: number }; // らくしふ由来の他店ヘルプ
function helpDesired(rows: Row[], thisStore: string): HelpDesired[] {
  const out: HelpDesired[] = [];
  for (const r of rows) {
    if (!r.dir || !r.otherStore) continue;
    const segments = cellsToSegments(r.cells, CELL);
    if (segments.length === 0) continue; // 時間ゼロは消す扱い
    out.push({ id: r.helpId ?? null, from_store: r.dir === "out" ? thisStore : r.otherStore, to_store: r.dir === "out" ? r.otherStore : thisStore,
      person_id: r.personId, name: r.name, kind: r.helpKind ?? "part", segments, dir: r.dir });
  }
  return out;
}

export default function LaborSim(props: {
  storeId: string; storeName: string; date: string; setting: LaborSetting; members: Member[]; holidays: string[]; wages: LaborWage[]; timees: LaborTimee[];
  stores: { id: string; name: string }[]; markerMap: MarkerMap; excludeWords: string[]; workWords: WorkWords;
  initialLines: LaborLine[]; initialHelp: HelpRecord[]; initialSalesMode: "target" | "budget" | "recent" | "actual" | "manual"; initialManualSales: number | null;
  daySales: Sales; canEdit: boolean; isMas: boolean;
  // シフト機能ON（use_shifts）の店では、保存は shifts（shift_save_day）に書く。希望（点線）と必要人数も出す。
  useShifts?: boolean;
  dayRequests?: { personId: string | null; name: string; start: number; end: number }[];
  need?: { lunch: number; dinner: number };
  slots?: { lunchStart: number; lunchEnd: number; dinnerStart: number; dinnerEnd: number }; // 必要人数を当てるランチ/ディナーの時間（店の設定）
  dayAsks?: { id: string; personId: string; name: string; start: number | null; end: number | null; status: string }[];
  shiftMode?: boolean; // シフト作成の④画面（売上A/B/C選択を出さない・戻り先は半月の表・前後の日ボタン）
}) {
  const router = useRouter();
  const sb = useMemo(() => createClient(), []);
  const storeName = useMemo(() => new Map(props.stores.map((s) => [s.id, s.name])), [props.stores]);
  const [date, setDate] = useState(props.date);
  const [markerMap, setMarkerMap] = useState<MarkerMap>(props.markerMap);
  const [rows, setRows] = useState<Row[]>(() => [...linesToRows(props.initialLines), ...buildHelpRows(props.initialHelp, props.storeId)]);
  const initialHelpRef = useRef<HelpRecord[]>(props.initialHelp);
  const basePath = props.shiftMode ? "/shift/day" : "/labor";
  const autoMode = (sv: Sales): "target" | "budget" | "recent" | "actual" => ((["target", "budget", "recent", "actual"] as const).find((k) => typeof sv?.[k] === "number") ?? "target");
  const [salesMode, setSalesMode] = useState(props.shiftMode ? autoMode(props.daySales) : props.initialSalesMode);
  const [manualSales, setManualSales] = useState<string>(props.initialManualSales?.toString() ?? "");
  const [sales, setSales] = useState<Sales>(props.daySales);
  const [addKind, setAddKind] = useState<"part" | "staff" | "timee" | "helpin" | "helpout">("part");
  const [addName, setAddName] = useState("");
  const [step, setStep] = useState(30); // 表のマスの幅：30分 or 1時間（スマホで見やすく）
  const [helpStore, setHelpStore] = useState("");           // ヘルプの相手店
  const [helpPerson, setHelpPerson] = useState("");         // 選んだ候補の person_id（空＝手入力名）
  const [helpCands, setHelpCands] = useState<{ person_id: string; name: string; kind: string }[]>([]);
  const [tab, setTab] = useState<WorkType>("store"); // いま見ている仕事の種類
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const painting = useRef<null | boolean>(null);
  const lastCell = useRef<null | { ri: number; m: number }>(null); // 直前に塗ったマス（間を全部塗るため）
  const [pasteOpen, setPasteOpen] = useState(false);
  const [pasteText, setPasteText] = useState("");
  const [parsed, setParsed] = useState<ParsedShift[] | null>(null);
  const [mapName, setMapName] = useState<Record<string, string>>({}); // displayName -> personId | 'helpin' | ''
  const [parsedDays, setParsedDays] = useState<ParsedDay[] | null>(null); // 複数日表のとき
  const [pickedDate, setPickedDate] = useState<string | null>(null);     // 取り込む日
  const [excluded, setExcluded] = useState<Set<number>>(new Set());      // 外すシフト（parsedの添字）
  const [resolve, setResolve] = useState<Record<string, string>>({});    // 初めての印の行き先（markerKey -> storeId | '__off' | ''）
  const [restored, setRestored] = useState<Set<string>>(new Set());      // 印で外れた時間を「この店に戻す」（"行添字:開始分"）
  // 未保存の変更かどうかを見るための、保存済み状態のスナップショット（自分の勤務＋ヘルプ）
  const snap = (rs: Row[], mode: string, manual: string) => JSON.stringify({ lines: rowsToOwnLines(rs), help: helpDesired(rs, props.storeId), mode, manual });
  const savedRef = useRef<string>(snap(rows, props.initialSalesMode, props.initialManualSales?.toString() ?? ""));
  const isDirty = () => snap(rows, salesMode, manualSales) !== savedRef.current;
  // 店を切り替える（未保存なら確認）。見ていた日付は URL の d で引き継ぐ。
  function switchStore(id: string) {
    if (id === props.storeId) return;
    if (isDirty() && !window.confirm("保存していない変更があります。切り替えますか？")) return;
    router.push(`${basePath}?s=${id}&d=${date}`);
  }

  // その日に有効な時給（履歴）。無ければ設定の既定。計算はこの時給を使う。
  const eff = useMemo(() => effectiveWage(props.wages, date, { weekday: props.setting.part_wage_weekday, weekend: props.setting.part_wage_weekend }), [props.wages, date, props.setting.part_wage_weekday, props.setting.part_wage_weekend]);
  const upcoming = useMemo(() => nextWage(props.wages, date), [props.wages, date]);
  const effT = useMemo(() => effectiveTimee(props.timees, date), [props.timees, date]);
  const s = useMemo(() => ({ ...props.setting, part_wage_weekday: eff.weekday, part_wage_weekend: eff.weekend, timee_wage: effT?.hourly ?? null, timee_fee: effT?.fee ?? 0.30 }), [props.setting, eff, effT]);
  // 表に出す時間：既定 9:00〜23:30。その日のシフトが外にあれば自動で広げる（1時間単位にそろえる）。
  const VIEW_START = 540, VIEW_END = 1410;
  const cols = useMemo(() => {
    let lo = VIEW_START, hi = VIEW_END;
    for (const r of rows) for (const m of r.cells) { if (m < lo) lo = m; if (m + CELL > hi) hi = m + CELL; }
    lo = Math.floor(lo / 60) * 60; hi = Math.ceil(hi / 60) * 60;
    const a: number[] = []; for (let m = lo; m < hi; m += step) a.push(m); return a;
  }, [rows, step]);
  // シフト機能ON：まだこの店の勤務に入れていない希望（点線で出して、押すと入る）
  const ghostReqs = useMemo(() => {
    const have = new Set(rows.filter((r) => !r.dir && r.work === "store").map((r) => r.personId ?? r.name));
    return (props.dayRequests ?? []).filter((q) => !have.has(q.personId ?? q.name));
  }, [rows, props.dayRequests]);
  function addFromRequest(q: { personId: string | null; name: string; start: number; end: number }, byRequest = false) {
    const cells: number[] = []; for (let m = Math.round(q.start / CELL) * CELL; m < q.end; m += CELL) cells.push(m);
    setRows((rs) => [...rs, { key: (q.personId ?? q.name) + ":part:store:" + Math.random(), name: q.name, kind: "part", work: "store", personId: q.personId, cells, byRequest }]);
  }
  // 出勤のお願い（④）
  const [askOpen, setAskOpen] = useState(false);
  const [askStart, setAskStart] = useState("17:00");
  const [askEnd, setAskEnd] = useState("23:00");
  const [askMsg, setAskMsg] = useState("");
  const [askSel, setAskSel] = useState<Set<string>>(new Set());
  const askMin = (t: string) => { const [h, m] = t.split(":").map(Number); return h * 60 + m; };
  // その日この店の勤務に入っていない人（お願いを送れる相手）
  const notWorking = useMemo(() => {
    const working = new Set(rows.filter((r) => !r.dir && r.personId).map((r) => r.personId as string));
    return props.members.filter((m) => !working.has(m.id));
  }, [rows, props.members]);
  async function sendAsk() {
    if (askSel.size === 0) { setMsg("送る人をえらんでください"); return; }
    setBusy(true); setMsg("");
    const r = await shiftAskSend({ store: props.storeId, date, start: askMin(askStart), end: askMin(askEnd), message: askMsg, persons: [...askSel] });
    setBusy(false);
    if (r.ok) { setAskSel(new Set()); setAskMsg(""); setAskOpen(false); setMsg(`${r.n}人に出勤のお願いを送りました`); router.refresh(); } else setMsg(r.error ?? "送れませんでした");
  }
  // E 必要人数の上書き（この日だけ）
  const [tool, setTool] = useState<"" | "need" | "want" | "cover">("");
  const cellOn = (r: Row, m: number) => r.cells.includes(m) || (step === 60 && r.cells.includes(m + 30));
  function toggleWide(rowIdx: number, m: number, to?: boolean) {
    const marks = step === 60 ? [m, m + 30] : [m];
    setRows((rs) => rs.map((r, i) => {
      if (i !== rowIdx) return r;
      let cells = [...r.cells];
      for (const mm of marks) { const has = cells.includes(mm); const want = to ?? !has; if (want && !has) cells.push(mm); if (!want && has) cells = cells.filter((c) => c !== mm); }
      return { ...r, cells };
    }));
  }
  const [ovL, setOvL] = useState(""); const [ovD, setOvD] = useState(""); const [ovReason, setOvReason] = useState("");
  async function saveOverride() {
    setBusy(true); setMsg("");
    if (ovL !== "") await setShiftNeedOverride({ store: props.storeId, date, slot: "lunch", count: Number(ovL), reason: ovReason });
    if (ovD !== "") await setShiftNeedOverride({ store: props.storeId, date, slot: "dinner", count: Number(ovD), reason: ovReason });
    setBusy(false); setTool(""); setMsg("必要人数を変えました"); router.refresh();
  }
  // F この時間だけ募集
  const [wStart, setWStart] = useState("19:00"); const [wEnd, setWEnd] = useState("21:00"); const [wCount, setWCount] = useState("1"); const [wMsg, setWMsg] = useState("");
  async function createWant() {
    setBusy(true); setMsg("");
    const r = await shiftWantCreate({ store: props.storeId, date, start: askMin(wStart), end: askMin(wEnd), count: Number(wCount) || 1, message: wMsg });
    setBusy(false); if (r.ok) { setTool(""); setMsg("募集を出しました"); router.refresh(); } else setMsg(r.error ?? "出せませんでした");
  }
  // D 代わりを探す
  const [cStart, setCStart] = useState("17:00"); const [cEnd, setCEnd] = useState("23:00");
  const [coverList, setCoverList] = useState<{ person_id: string; name: string; rank: number; month_count: number; week_hours: number; under18: boolean }[] | null>(null);
  async function findCover() {
    setBusy(true); setMsg("");
    const r = await shiftCoverCandidates({ store: props.storeId, date, start: askMin(cStart), end: askMin(cEnd) });
    setBusy(false); if (r.ok) setCoverList(r.rows); else setMsg(r.error ?? "さがせませんでした");
  }
  const RANK_LABEL: Record<number, string> = { 1: "希望あり", 2: "ヘルプ可能", 3: "その他" };
  const holidaySet = useMemo(() => new Set(props.holidays), [props.holidays]);
  const weekendOrHoliday = useMemo(() => { const d = new Date(date + "T00:00:00+09:00"); return d.getDay() === 0 || d.getDay() === 6 || holidaySet.has(date); }, [date, holidaySet]);
  const usedWage = weekendOrHoliday ? eff.weekend : eff.weekday; // いま計算に使っている時給

  const lines = useMemo(() => rowsToComputeLines(rows), [rows]);
  const calc = useMemo(() => computeLabor(lines, s, weekendOrHoliday), [lines, s, weekendOrHoliday]);

  // らくしふの印の行き先：会社の対応表＋この画面で決めた分（resolve）。'__off'＝店ではない（外すだけ）。
  const effMap = useMemo(() => {
    const m: MarkerMap = { ...markerMap };
    for (const [k, v] of Object.entries(resolve)) { if (v === "__off") m[k] = null; else if (v) m[k] = v; }
    return m;
  }, [markerMap, resolve]);
  const verdictOf = (marker: string | null | undefined) => classifyMarker(marker, props.storeId, effMap, props.excludeWords, props.workWords);
  // 1人の1日を「この店に残す時間（種類ごと）/ 他店へ出すヘルプ」に分ける（印で判定。restored で外した分を店舗勤務に戻せる）。
  function splitShift(p: ParsedShift, idx: number, restoredSet?: Set<string>): { keepByWork: Partial<Record<WorkType, number[]>>; help: RouteHelp[]; keepKind: Kind; member: Member | null } {
    const sel = mapName[p.name];
    const keepKind: Kind = sel === "helpin" ? "helpin" : sel === "timee" ? "timee" : "part";
    const member = sel && sel !== "helpin" && sel !== "timee" ? props.members.find((x) => x.id === sel) ?? null : null;
    const helpKind = keepKind === "timee" ? "timee" : "part";
    const keepByWork: Partial<Record<WorkType, number[]>> = {}; const help: RouteHelp[] = [];
    const push = (w: WorkType, s: number, e: number) => { const a = keepByWork[w] ?? (keepByWork[w] = []); for (let m = Math.round(s / CELL) * CELL; m < e; m += CELL) a.push(m); };
    for (const sg of p.segments) {
      let v = verdictOf(sg.marker);
      if (restoredSet?.has(idx + ":" + sg.start)) v = { type: "keep" }; // 「店舗勤務に戻す」で上書き
      if (v.type === "help") { help.push({ to_store: v.toStore, person_id: member?.id ?? null, name: member?.name ?? p.name, kind: helpKind, start: sg.start, end: sg.end }); continue; }
      if (v.type === "exclude") continue; // 外す（本部・研修等）
      if (v.type === "work") push(v.work, sg.start, sg.end); // ミーティング/採用/会議
      else push("store", sg.start, sg.end); // keep / unknown ＝ 店舗勤務
    }
    return { keepByWork, help, keepKind, member };
  }
  // 決めた印の行き先を会社の対応表に覚える（本部だけ書ける。店長等は記憶だけ）。
  async function rememberResolved(markersByKey: Record<string, string>) {
    const seen = new Set<string>();
    for (const [key, text] of Object.entries(markersByKey)) {
      const v = resolve[key]; if (!v || seen.has(key)) continue; seen.add(key);
      if (props.isMas) await setLaborRkMarker({ key, marker: text, storeId: v === "__off" ? null : v });
    }
    if (Object.keys(resolve).length) setMarkerMap(effMap); // この画面では以後そのまま使う
  }

  const salesValue = useMemo(() => {
    if (salesMode === "manual") return manualSales.trim() === "" ? null : Number(manualSales);
    const v = sales[salesMode]; return typeof v === "number" ? v : null;
  }, [salesMode, manualSales, sales]);
  const sph = salesValue != null && calc.storeHours > 0 ? Math.round(salesValue / calc.storeHours) : null; // 人時売上は店舗勤務の時間だけで割る
  const laborRate = salesValue != null && salesValue > 0 ? calc.laborCost / salesValue : null;

  // 時間帯の人数（山）。店舗勤務だけ数える（ミーティング等・他店へ出すヘルプは数えない）。
  //  30分ごとに「ちょうどその時間にいる人数」を数える。1時間表示の棒は、その1時間の中の最少〜最多（色は最少）。
  const headcount = useMemo(() => {
    const at = (m: number) => rows.filter((r) => r.dir !== "out" && r.work === "store" && r.cells.includes(m)).length;
    return cols.map((m) => {
      if (step === 60) { const a = at(m), b = at(m + 30); return { min: Math.min(a, b), max: Math.max(a, b) }; }
      const a = at(m); return { min: a, max: a };
    });
  }, [cols, rows, step]);
  // タブごとの人数・時間（小さく表示）。時間は休憩を引いたあとの計算値（calc）に合わせる。
  const tabStat = useMemo(() => {
    const out: Record<WorkType, { people: number; hours: number }> = {
      store: { people: 0, hours: calc.storeHours }, meeting: { people: 0, hours: calc.otherHours.meeting },
      recruit: { people: 0, hours: calc.otherHours.recruit }, conference: { people: 0, hours: calc.otherHours.conference },
    };
    for (const r of rows) { if (r.dir === "out" || r.cells.length === 0) continue; out[r.work].people++; }
    return out;
  }, [rows, calc]);
  const maxHc = Math.max(1, ...headcount.map((h) => h.max));
  const SL = props.slots ?? { lunchStart: 660, lunchEnd: 840, dinnerStart: 1080, dinnerEnd: 1380 };

  function toggle(rowIdx: number, m: number, to?: boolean) {
    setRows((rs) => rs.map((r, i) => {
      if (i !== rowIdx) return r;
      const has = r.cells.includes(m);
      const want = to ?? !has;
      if (want === has) return r;
      return { ...r, cells: want ? [...r.cells, m] : r.cells.filter((c) => c !== m) };
    }));
  }
  // 同じ行の m1〜m2 の間のマスを、まとめて to に塗る（なぞりで途中を飛ばさない）
  function paintRange(rowIdx: number, m1: number, m2: number, to: boolean) {
    const lo = Math.min(m1, m2), hi = Math.max(m1, m2);
    setRows((rs) => rs.map((r, i) => {
      if (i !== rowIdx) return r;
      const set = new Set(r.cells);
      for (let m = lo; m <= hi; m += CELL) { if (to) set.add(m); else set.delete(m); }
      return { ...r, cells: [...set] };
    }));
  }
  // 指/マウスの座標の下にあるマスを塗る（pointerenterはスマホで最初のマスに捕まって動かないため、
  // pointermove＋elementFromPointで“今どのマスの上か”を毎回調べる）。前のマスから今のマスまで間も全部塗る。
  function paintAt(x: number, y: number) {
    if (painting.current == null || !props.canEdit) return;
    const el = document.elementFromPoint(x, y) as HTMLElement | null;
    const cell = el?.closest<HTMLElement>("[data-cell]");
    if (!cell) return;
    const ri = Number(cell.dataset.ri), m = Number(cell.dataset.m);
    if (Number.isNaN(ri) || Number.isNaN(m)) return;
    const prev = lastCell.current;
    if (prev && prev.ri === ri && prev.m !== m) paintRange(ri, prev.m, m + (step === 60 && m > prev.m ? 30 : 0), painting.current); // 同じ行なら間も塗る
    else toggleWide(ri, m, painting.current);
    lastCell.current = { ri, m };
  }
  // ヘルプの相手店を選んだら候補を読む
  async function onHelpStore(id: string) {
    setHelpStore(id); setHelpPerson(""); setHelpCands([]);
    if (!id) return;
    const r = await helpCandidates(id);
    if (r.ok) setHelpCands(r.rows);
  }
  function addPerson() {
    const uid = () => Math.random().toString(36).slice(2);
    // ヘルプ（よそから来る＝in / よそへ出す＝out）
    if (addKind === "helpin" || addKind === "helpout") {
      if (!helpStore) { setMsg("相手の店を選んでください"); return; }
      const dir: "in" | "out" = addKind === "helpin" ? "in" : "out";
      const cand = helpPerson ? helpCands.find((c) => c.person_id === helpPerson) : null;
      const nm = cand ? cand.name : (addName.trim() || "ヘルプ");
      const hk: HelpKind = cand ? (cand.kind === "employee" ? "staff" : "part") : "part";
      const kind: Kind = dir === "in" ? (hk === "staff" ? "helpstaff" : "helpin") : hk;
      setRows((rs) => [...rs, { key: "help:new:" + uid(), name: nm, kind, work: "store", personId: cand?.person_id ?? null, cells: [], helpId: null, dir, otherStore: helpStore, helpKind: hk }]);
      setAddName(""); setHelpPerson("");
      return;
    }
    if (addKind === "timee") {
      setRows((rs) => [...rs, { key: "timee:" + uid(), name: addName.trim() || "タイミー", kind: "timee", work: tab, personId: null, cells: [] }]);
      setAddName(""); return;
    }
    // アルバイト・社員：名簿から選べば本人、選ばなくても「（名前なし）」で足せる
    const m = addName ? props.members.find((x) => x.id === addName) : null;
    if (m) {
      if (rows.some((r) => r.personId === m.id && r.work === tab && !r.dir)) { setAddName(""); return; }
      setRows((rs) => [...rs, { key: addKind + ":" + m.id + ":" + tab, name: m.name, kind: addKind, work: tab, personId: m.id, cells: [] }]);
    } else {
      setRows((rs) => [...rs, { key: addKind + ":noname:" + uid(), name: "（名前なし）", kind: addKind, work: tab, personId: null, cells: [] }]);
    }
    setAddName("");
  }
  async function changeDate(d: string) {
    setDate(d);
    router.replace(`${basePath}?s=${props.storeId}&d=${d}`, { scroll: false }); // 見ていた日付をURLに（店ボタンに引き継ぐ）
    const [{ data: plan }, { data: ds }, { data: help }] = await Promise.all([
      sb.from("labor_plan").select("lines, sales_mode, manual_sales").eq("store_id", props.storeId).eq("business_date", d).maybeSingle(),
      sb.rpc("labor_day_sales", { p_store: props.storeId, p_date: d }),
      sb.from("labor_help").select("id, from_store, to_store, person_id, name, kind, segments, updated_by_store, updated_at").eq("business_date", d).or(`from_store.eq.${props.storeId},to_store.eq.${props.storeId}`),
    ]);
    const recs = (help ?? []) as HelpRecord[];
    initialHelpRef.current = recs;
    const newRows = [...linesToRows((plan?.lines ?? []) as LaborLine[]), ...buildHelpRows(recs, props.storeId)];
    const newMode = props.shiftMode ? autoMode((ds ?? { visible: true }) as Sales) : ((plan?.sales_mode ?? "target") as "target");
    const newManual = plan?.manual_sales?.toString() ?? "";
    setRows(newRows); setSalesMode(newMode); setManualSales(newManual);
    setSales((ds ?? { visible: true }) as Sales);
    savedRef.current = snap(newRows, newMode, newManual); // 読み込んだ日は「保存済み」
  }
  async function copyPrevWeek() {
    const d = new Date(date + "T00:00:00+09:00"); d.setDate(d.getDate() - 7);
    const prev = d.toISOString().slice(0, 10);
    const { data } = await sb.from("labor_plan").select("lines").eq("store_id", props.storeId).eq("business_date", prev).maybeSingle();
    if (data?.lines) { setRows(linesToRows(data.lines as LaborLine[])); setMsg(`前の週（${prev}）をコピーしました`); }
    else setMsg("前の週のシフトがありません");
  }
  // 貼り付けた文字から名前→割当の初期値を作る（保存済みの名寄せ＋名簿の近い名前）
  async function buildMap(names: string[]) {
    const { data: maps } = await sb.from("labor_name_map").select("display_name, person_id");
    const stored = new Map((maps ?? []).map((m: { display_name: string; person_id: string | null }) => [m.display_name, m.person_id]));
    const norm = (s: string) => s.replace(/[\s　]+/g, "");
    const mm: Record<string, string> = {};
    for (const nm of names) {
      if (mm[nm] !== undefined) continue;
      if (stored.has(nm)) mm[nm] = (stored.get(nm) as string) ?? "helpin";
      else { const hit = props.members.find((x) => norm(x.name) === norm(nm) || norm(x.name).includes(norm(nm))); mm[nm] = hit ? hit.id : ""; }
    }
    return mm;
  }
  // 「読み取る」：まず複数日の表として読み、ダメなら1日分として読む
  async function doParse() {
    const days = parseRakushifuTable(pasteText, date);
    if (days.length > 0) {
      const names = [...new Set(days.flatMap((d) => d.shifts.map((s) => s.name)))];
      setMapName(await buildMap(names));
      setParsedDays(days);
      // 1日だけならそのまま選ぶ。複数日は選んでもらう。
      if (days.length === 1) pickDay(days[0]);
      else { setParsed(null); setPickedDate(null); }
      return;
    }
    const ps = parseRakushifuDay(pasteText);
    setMapName(await buildMap(ps.map((p) => p.name)));
    setParsedDays(null); setPickedDate(date); setExcluded(new Set()); setRestored(new Set()); setParsed(ps);
  }
  // 複数日から1日を選ぶ（既定は印で自動判定。印で外れた分は「この店に戻す」で戻せる）
  function pickDay(d: ParsedDay) {
    setPickedDate(d.date);
    setExcluded(new Set()); setRestored(new Set());
    setParsed(d.shifts);
  }
  // 貼り付け中に出てくる「初めての印」（key→表示テキスト）。上の帯で行き先を聞く。
  function unknownMarkers(shifts: ParsedShift[]): Record<string, string> {
    const out: Record<string, string> = {};
    for (const p of shifts) for (const sg of p.segments) if (sg.marker) { const v = verdictOf(sg.marker); if (v.type === "unknown") out[markerKey(sg.marker)] = sg.marker; }
    return out;
  }
  async function applyPaste() {
    if (!parsed || !pickedDate) return;
    await rememberResolved(unknownMarkers(parsed));
    const newRows: Row[] = [];
    for (let i = 0; i < parsed.length; i++) {
      if (excluded.has(i)) continue; // まるごと外した
      const p = parsed[i];
      const { keepByWork, help, keepKind, member } = splitShift(p, i, restored);
      for (const w of WORK_TABS) { const cells = keepByWork[w]; if (cells && cells.length) newRows.push({ key: (member?.id ?? p.name) + ":" + keepKind + ":" + w + Math.random(), name: member?.name ?? p.name, kind: keepKind, work: w, personId: member?.id ?? null, cells }); }
      // 他店へ出すヘルプ＝dir:out 行として表示（保存で labor_help に入り、相手店にも出る）
      const byStore = new Map<string, RouteHelp[]>();
      for (const h of help) (byStore.get(h.to_store) ?? byStore.set(h.to_store, []).get(h.to_store)!).push(h);
      for (const [toStore, hs] of byStore) {
        const cells: number[] = []; for (const h of hs) for (let m = Math.round(h.start / CELL) * CELL; m < h.end; m += CELL) cells.push(m);
        const hk: HelpKind = hs[0].kind;
        newRows.push({ key: "helpout:" + toStore + ":" + (member?.id ?? p.name) + Math.random(), name: member?.name ?? p.name, kind: hk, work: "store", personId: member?.id ?? null, cells, helpId: null, dir: "out", otherStore: toStore, helpKind: hk });
      }
      const sel = mapName[p.name]; if (sel && sel !== "helpin") await sb.rpc("set_labor_name_map", { p_display: p.name, p_person: sel });
    }
    if (pickedDate !== date) await changeDate(pickedDate); // 別の日なら先にその日へ
    setRows(newRows);
    setPasteOpen(false); setParsed(null); setParsedDays(null); setPickedDate(null); setExcluded(new Set()); setRestored(new Set()); setPasteText("");
    setMsg(`らくしふ（${pickedDate.replaceAll("-", "/")}）を取り込みました。上書きになります。保存で確定。`);
  }
  // ParsedDay → 保存用の lines（この店に残す分）＋ help_out（他店へ出す分）。名寄せ・印を適用。
  function dayToSave(d: ParsedDay): { lines: LaborLine[]; help: RouteHelp[] } {
    const lines: LaborLine[] = []; const help: RouteHelp[] = [];
    for (let i = 0; i < d.shifts.length; i++) {
      const p = d.shifts[i];
      const { keepByWork, help: hs, keepKind, member } = splitShift(p, i);
      const gid = member?.id ?? "rk:" + p.name;
      for (const w of WORK_TABS) for (const sg of cellsToSegments(keepByWork[w] ?? [], CELL)) lines.push({ gid, person_id: member?.id ?? null, name: member?.name ?? p.name, kind: keepKind, work: w, start: sg.start, end: sg.end });
      help.push(...hs);
    }
    return { lines, help };
  }
  // らくしふで貼り付けた「全部の日」をまとめて登録（各日 save_labor_plan。印のヘルプも各日反映）。
  async function saveAllDays() {
    if (!parsedDays || !props.canEdit) return;
    setBusy(true); setMsg("");
    await rememberResolved(unknownMarkers(parsedDays.flatMap((d) => d.shifts)));
    for (const [disp, sel] of Object.entries(mapName)) if (sel && sel !== "helpin") await sb.rpc("set_labor_name_map", { p_display: disp, p_person: sel });
    const days = parsedDays.map((d) => ({ date: d.date, ...dayToSave(d) }));
    const r = await saveLaborPlanMany({ storeId: props.storeId, days });
    // 他店ヘルプ（印）を labor_help に反映（同じ人・日・行き先は上書き）
    for (const d of days) {
      const grp = new Map<string, RouteHelp[]>();
      for (const h of d.help) { const k = h.to_store + "|" + (h.person_id ?? h.name) + "|" + h.kind; (grp.get(k) ?? grp.set(k, []).get(k)!).push(h); }
      for (const hs of grp.values()) {
        const segments = cellsToSegments(hs.flatMap((h) => { const c: number[] = []; for (let m = Math.round(h.start / CELL) * CELL; m < h.end; m += CELL) c.push(m); return c; }), CELL);
        if (segments.length === 0) continue;
        await laborHelpUpsert({ id: null, date: d.date, from: props.storeId, to: hs[0].to_store, personId: hs[0].person_id, name: hs[0].name, kind: hs[0].kind, segments, source: "rakushifu", actorStore: props.storeId });
      }
    }
    setBusy(false);
    setPasteOpen(false); setParsed(null); setParsedDays(null); setPickedDate(null); setExcluded(new Set()); setRestored(new Set()); setPasteText("");
    await changeDate(date);
    const hn = days.reduce((a, d) => a + new Set(d.help.map((h) => h.to_store)).size, 0);
    setMsg(r.ok ? `らくしふ ${r.okN}日分を登録しました${hn > 0 ? "（ヘルプも相手店へ反映）" : "（全店一覧の人時売上に反映）"}` : `${r.okN}日登録・${r.failN}日失敗：${r.error ?? ""}`);
    if (r.okN > 0) router.refresh();
  }

  async function save() {
    setBusy(true); setMsg("");
    // ヘルプの差分（labor_help）：今の希望 vs 読み込んだ時点。消えた分は削除、残り/新規は upsert。
    const desired = helpDesired(rows, props.storeId);
    const keepIds = new Set(desired.map((d) => d.id).filter(Boolean) as string[]);
    let hn = 0; let herr: string | null = null;
    for (const rec of initialHelpRef.current) {
      if (!keepIds.has(rec.id)) { const d = await laborHelpDelete({ id: rec.id, actorStore: props.storeId }); if (!d.ok) herr = d.error ?? herr; }
    }
    for (const h of desired) {
      const u = await laborHelpUpsert({ id: h.id, date, from: h.from_store, to: h.to_store, personId: h.person_id, name: h.name, kind: h.kind, segments: h.segments, source: h.dir === "out" ? "manual_from" : "manual_to", actorStore: props.storeId });
      if (u.ok) hn++; else herr = u.error ?? herr;
    }
    // 自分の勤務を保存。シフト機能ONの店は shifts に保存（shift_save_day が labor_plan・store_labor_daily を作り直す）。
    let r: { ok: boolean; error: string | null };
    if (props.useShifts) {
      const payload = rows.filter((x) => !x.dir).map((x) => ({ person_id: x.personId, name: x.name, kind: x.kind, work: x.work, segments: cellsToSegments(x.cells, CELL), by_request: x.byRequest ?? false })).filter((x) => x.segments.length > 0);
      r = await shiftSaveDay({ store: props.storeId, date, rows: payload });
    } else {
      r = await saveLaborPlan({
        storeId: props.storeId, date, lines: rowsToOwnLines(rows), inputMethod: "manual", helpOut: [], salesMode,
        manualSales: salesMode === "manual" ? (manualSales.trim() === "" ? null : Number(manualSales)) : null,
      });
    }
    setBusy(false);
    const okAll = r.ok && !herr;
    setMsg(okAll ? (hn > 0 ? "保存しました（ヘルプは両方の店に反映）" : "保存しました（全店一覧の人時売上に反映）") : (herr ?? r.error ?? "保存に失敗しました"));
    if (okAll) { await changeDate(date); router.refresh(); }
  }

  const SALES: { k: "target" | "budget" | "recent" | "actual" | "manual"; label: string }[] = [
    { k: "target", label: "A 目標" }, { k: "budget", label: "B 予算" }, { k: "recent", label: "C 直近平均" }, { k: "actual", label: "実際" }, { k: "manual", label: "手入力" },
  ];
  const rowGid = (r: Row) => r.personId ?? (r.dir === "in" ? "help:" : "row:") + r.key; // compute lines と同じ付け方
  const warnByRow = (r: Row) => calc.warnings.filter((w) => (w.gid ? w.gid === rowGid(r) : w.person === r.name)).map((w) => w.type);

  return (
    <div className="mt-3 space-y-4">
      {props.stores.length > 1 && (
        <div className="flex flex-wrap gap-1.5">
          {props.stores.map((st) => (
            <button key={st.id} onClick={() => switchStore(st.id)} className={seg(st.id === props.storeId)}>{st.name}</button>
          ))}
        </div>
      )}
      {/* シフト機能ON：希望（点線）と必要人数（この店の作成画面として） */}
      {props.useShifts && (
        <section className={`${panel} p-3`}>
          <div className="flex items-center justify-between gap-2">
            <p className="text-sm font-bold text-white">シフト作成（1日）</p>
            <div className="flex items-center gap-2">
              {props.need && <span className="text-xs text-white/75">必要 ランチ{props.need.lunch}・ディナー{props.need.dinner}</span>}
              {props.shiftMode && <span className="flex items-center gap-1">
                <button onClick={() => changeDate(new Date(new Date(date + "T00:00:00Z").getTime() - 86400000).toISOString().slice(0, 10))} className="rounded-lg border border-white/25 px-2 py-1 text-xs text-white/85">◀前の日</button>
                <button onClick={() => changeDate(new Date(new Date(date + "T00:00:00Z").getTime() + 86400000).toISOString().slice(0, 10))} className="rounded-lg border border-white/25 px-2 py-1 text-xs text-white/85">次の日▶</button>
              </span>}
              <button onClick={() => router.push(`/shift/build?s=${props.storeId}`)} className="rounded-lg border border-white/25 px-2.5 py-1 text-xs text-white/85">‹ 半月の表</button>
            </div>
          </div>
          {ghostReqs.length > 0 ? (
            <div className="mt-2">
              <p className="text-xs text-white/70">まだ入れていない希望（押すと入ります）</p>
              <div className="mt-1 flex flex-wrap gap-1.5">
                {ghostReqs.map((q, i) => (
                  <button key={i} onClick={() => props.canEdit && addFromRequest(q)} disabled={!props.canEdit}
                    className="rounded-lg border border-dashed border-amber-300/60 bg-amber-400/10 px-2 py-1 text-xs text-amber-100 disabled:opacity-50">
                    {q.name} {hhmm(q.start)}〜{hhmm(q.end)} ＋
                  </button>
                ))}
              </div>
            </div>
          ) : <p className="mt-1 text-xs text-white/55">未反映の希望はありません。保存すると公開用のシフト（この日）になります。</p>}

          {/* 出勤のお願い */}
          <div className="mt-3 border-t border-white/10 pt-2">
            <div className="flex items-center justify-between">
              <p className="text-xs font-bold text-white/80">出勤のお願い</p>
              <button onClick={() => setAskOpen((v) => !v)} disabled={!props.canEdit} className="rounded-lg border border-white/25 px-2.5 py-1 text-xs text-white/85 disabled:opacity-50">この日に送る</button>
            </div>
            {(props.dayAsks ?? []).length > 0 && (
              <div className="mt-1 space-y-1">
                {(props.dayAsks ?? []).map((a) => (
                  <div key={a.id} className="flex items-center justify-between rounded bg-black/25 px-2 py-1 text-xs text-white/85">
                    <span>{a.name}{a.start != null && a.end != null ? ` ${hhmm(a.start)}〜${hhmm(a.end)}` : ""}</span>
                    <span className="flex items-center gap-2">
                      <span className={a.status === "yes" ? "text-emerald-300" : a.status === "no" ? "text-rose-300" : "text-white/50"}>{a.status === "yes" ? "出られる" : a.status === "no" ? "むずかしい" : "返事待ち"}</span>
                      {a.status === "yes" && a.start != null && a.end != null && <button onClick={() => { addFromRequest({ personId: a.personId, name: a.name, start: a.start!, end: a.end! }, true); shiftAskCloseSiblings({ id: a.id }); }} className="rounded bg-amber-400 px-2 py-0.5 font-bold text-black">シフトに入れる</button>}
                    </span>
                  </div>
                ))}
              </div>
            )}
            {askOpen && (
              <div className="mt-2 rounded-lg border border-white/15 bg-black/25 p-2">
                <div className="flex flex-wrap items-center gap-1 text-sm text-white">
                  <input type="time" value={askStart} onChange={(e) => setAskStart(e.target.value)} className="rounded border border-white/25 bg-black/45 px-1 py-0.5 text-white" />
                  <span className="text-white/60">〜</span>
                  <input type="time" value={askEnd} onChange={(e) => setAskEnd(e.target.value)} className="rounded border border-white/25 bg-black/45 px-1 py-0.5 text-white" />
                  <input value={askMsg} onChange={(e) => setAskMsg(e.target.value)} placeholder="ひとこと（任意）" className="flex-1 rounded border border-white/25 bg-black/45 px-2 py-0.5 text-white" />
                </div>
                <p className="mt-1 text-[11px] text-white/55">この日に入っていない人から選ぶ（複数可）</p>
                <div className="mt-1 flex flex-wrap gap-1">
                  {notWorking.map((m) => {
                    const on = askSel.has(m.id);
                    return <button key={m.id} onClick={() => setAskSel((s) => { const n = new Set(s); if (on) n.delete(m.id); else n.add(m.id); return n; })}
                      className={`rounded border px-2 py-0.5 text-xs ${on ? "border-amber-300 bg-amber-400/20 text-amber-100" : "border-white/20 text-white/70"}`}>{m.name}</button>;
                  })}
                  {notWorking.length === 0 && <span className="text-xs text-white/60">全員すでに入っています</span>}
                </div>
                <button onClick={sendAsk} disabled={busy} className="mt-2 rounded-lg bg-amber-400 px-3 py-1 text-sm font-bold text-black disabled:opacity-50">送る</button>
              </div>
            )}
          </div>

          {/* 店長の道具：必要人数の上書き・この時間だけ募集・代わりを探す */}
          <div className="mt-3 border-t border-white/10 pt-2">
            <div className="flex flex-wrap gap-1.5">
              <button onClick={() => setTool(tool === "need" ? "" : "need")} disabled={!props.canEdit} className="rounded-lg border border-white/25 px-2.5 py-1 text-xs text-white/85 disabled:opacity-50">この日の必要人数を変える</button>
              <button onClick={() => setTool(tool === "want" ? "" : "want")} disabled={!props.canEdit} className="rounded-lg border border-white/25 px-2.5 py-1 text-xs text-white/85 disabled:opacity-50">この時間だけ募集</button>
              <button onClick={() => setTool(tool === "cover" ? "" : "cover")} disabled={!props.canEdit} className="rounded-lg border border-white/25 px-2.5 py-1 text-xs text-white/85 disabled:opacity-50">代わりを探す</button>
            </div>
            {tool === "need" && (
              <div className="mt-2 flex flex-wrap items-center gap-1 rounded-lg border border-white/15 bg-black/25 px-3 py-2 text-sm text-white">
                <span className="text-xs text-white/70">この日だけ</span>
                ランチ<input type="number" min={0} value={ovL} onChange={(e) => setOvL(e.target.value)} placeholder={String(props.need?.lunch ?? 0)} className="w-14 rounded border border-white/25 bg-black/45 px-1 py-0.5 text-right" />
                ディナー<input type="number" min={0} value={ovD} onChange={(e) => setOvD(e.target.value)} placeholder={String(props.need?.dinner ?? 0)} className="w-14 rounded border border-white/25 bg-black/45 px-1 py-0.5 text-right" />
                <input value={ovReason} onChange={(e) => setOvReason(e.target.value)} placeholder="理由（団体予約など）" className="flex-1 rounded border border-white/25 bg-black/45 px-2 py-0.5" />
                <button onClick={saveOverride} disabled={busy} className="rounded bg-amber-400 px-2 py-0.5 font-bold text-black">変える</button>
              </div>
            )}
            {tool === "want" && (
              <div className="mt-2 flex flex-wrap items-center gap-1 rounded-lg border border-sky-300/40 bg-sky-400/10 px-3 py-2 text-sm text-white">
                <input type="time" value={wStart} onChange={(e) => setWStart(e.target.value)} className="rounded border border-white/25 bg-black/45 px-1 py-0.5" />〜
                <input type="time" value={wEnd} onChange={(e) => setWEnd(e.target.value)} className="rounded border border-white/25 bg-black/45 px-1 py-0.5" />
                <input type="number" min={1} value={wCount} onChange={(e) => setWCount(e.target.value)} className="w-12 rounded border border-white/25 bg-black/45 px-1 py-0.5 text-right" />人
                <input value={wMsg} onChange={(e) => setWMsg(e.target.value)} placeholder="ひとこと" className="flex-1 rounded border border-white/25 bg-black/45 px-2 py-0.5" />
                <button onClick={createWant} disabled={busy} className="rounded bg-sky-400 px-2 py-0.5 font-bold text-black">募集する</button>
              </div>
            )}
            {tool === "cover" && (
              <div className="mt-2 rounded-lg border border-white/15 bg-black/25 px-3 py-2">
                <div className="flex flex-wrap items-center gap-1 text-sm text-white">
                  <input type="time" value={cStart} onChange={(e) => setCStart(e.target.value)} className="rounded border border-white/25 bg-black/45 px-1 py-0.5" />〜
                  <input type="time" value={cEnd} onChange={(e) => setCEnd(e.target.value)} className="rounded border border-white/25 bg-black/45 px-1 py-0.5" />
                  <button onClick={findCover} disabled={busy} className="rounded bg-white/15 px-2 py-0.5 font-bold text-white">さがす</button>
                </div>
                {coverList && (
                  <div className="mt-2 space-y-1">
                    {coverList.map((c) => {
                      const on = askSel.has(c.person_id);
                      return (
                        <div key={c.person_id} className="flex items-center justify-between text-xs text-white/85">
                          <span>{c.name} <span className="text-white/60">{RANK_LABEL[c.rank]}・今月{c.month_count}回・今週{Math.round(c.week_hours)}h</span>{c.under18 && <span className="ml-1 rounded bg-rose-500/25 px-1 text-rose-200">18歳未満</span>}</span>
                          <button onClick={() => setAskSel((s) => { const n = new Set(s); if (on) n.delete(c.person_id); else n.add(c.person_id); return n; })}
                            className={`rounded border px-2 py-0.5 ${on ? "border-amber-300 bg-amber-400/20 text-amber-100" : "border-white/20 text-white/70"}`}>{on ? "選択中" : "お願いに追加"}</button>
                        </div>
                      );
                    })}
                    {coverList.length === 0 && <p className="text-xs text-white/60">候補がいません。</p>}
                    {askSel.size > 0 && <button onClick={() => { setAskStart(cStart); setAskEnd(cEnd); setAskOpen(true); setTool(""); }} className="mt-1 rounded bg-amber-400 px-2 py-0.5 text-xs font-bold text-black">選んだ人に出勤のお願いを送る（上の欄で送信）</button>}
                  </div>
                )}
              </div>
            )}
          </div>
        </section>
      )}
      {/* 上：数字 */}
      <section className={`${panel} p-3`}>
        <div className="flex flex-wrap items-center gap-2">
          <label className="text-sm text-white">日付 <input type="date" value={date} onChange={(e) => changeDate(e.target.value)} className="rounded-lg border border-white/25 bg-black/45 px-2 py-1 text-white" /></label>
          <span className="text-xs text-white/75">{weekendOrHoliday ? "土日祝" : "平日"} {yen(usedWage)}で計算</span>
          {upcoming && (
            <span className="rounded-full bg-amber-400/20 px-2 py-0.5 text-xs font-bold text-amber-200">
              {Number(upcoming.effective_from.slice(5, 7))}/{Number(upcoming.effective_from.slice(8, 10))}から時給が変わります（平日{yen(Number(upcoming.part_wage_weekday))}）
            </span>
          )}
        </div>
        {!props.shiftMode && <div className="mt-2 flex flex-wrap items-center gap-1.5">
          {SALES.map((x) => {
            const v = x.k === "manual" ? null : sales[x.k];
            const disabled = x.k !== "manual" && (v == null);
            return (
              <button key={x.k} disabled={disabled} onClick={() => setSalesMode(x.k)} className={seg(salesMode === x.k, disabled)}>
                {x.label}{x.k !== "manual" && typeof v === "number" ? ` ${yen(v)}` : ""}
                {disabled && <span className="ml-1 font-normal text-white/55">（未入力）</span>}
              </button>
            );
          })}
          {salesMode === "manual" && <input type="number" value={manualSales} onChange={(e) => setManualSales(e.target.value)} placeholder="売上" className="w-28 rounded-lg border border-white/25 bg-black/45 px-2 py-1 text-right text-white" />}
        </div>}
        {!props.shiftMode && SALES.some((x) => x.k !== "manual" && sales[x.k] == null) && (
          <p className="mt-1 text-xs text-white/75">「（未入力）」は、その売上がまだ無いので選べません。予算は予算管理、目標は店舗ページの今月タブで入れられます。</p>
        )}
        <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
          <Stat label="人時売上" value={sph != null ? yen(sph) : "—"} sub={`店舗勤務 ${calc.storeHours}h で計算`} big />
          <Stat label="総労働時間" value={`${calc.totalHours} h`} sub="全部（人件費のベース）" />
          <Stat label="人件費" value={yen(calc.laborCost)} sub={`社員 ${yen(calc.staffCost)}／バイト ${yen(calc.partCost)}／タイミー ${yen(calc.timeeCost)}`} />
          <Stat label="人件費率" value={laborRate != null ? `${Math.round(laborRate * 100)}%` : "—"} />
        </div>
        {(calc.otherHours.meeting > 0 || calc.otherHours.recruit > 0 || calc.otherHours.conference > 0) && (
          <p className="mt-2 text-xs text-white/75">ほか：ミーティング {calc.otherHours.meeting}h・採用 {calc.otherHours.recruit}h・会議 {calc.otherHours.conference}h（人件費には入っています／人時売上の時間には入りません）</p>
        )}
        {(!(s.staff_monthly && s.staff_monthly > 0) || !(s.staff_count && s.staff_count > 0)) && (
          <p className="mt-2 text-xs text-amber-200">社員費は店の設定が未入力です（本部）。社員の平均月給・人数を入れると人件費に反映されます。</p>
        )}
        {rows.some((r) => r.kind === "timee" && r.cells.length > 0) && !(s.timee_wage && s.timee_wage > 0) && (
          <p className="mt-1 text-xs text-amber-200">タイミーの時給は店の設定が未入力です（本部）。タイミーの時給・手数料を入れると費用に反映されます。</p>
        )}
      </section>

      {/* 人の山 */}
      <section className={`${panel} p-3`}>
        <div className="mb-1 flex items-center justify-between">
          <p className="text-xs font-bold text-white/85">時間帯ごとの人数</p>
          <p className="text-xs text-white/75">最大 {maxHc}人</p>
        </div>
        <div className="flex items-end gap-px border-b border-white/25 pb-0" style={{ minHeight: 52 }}>
          {cols.map((m, i) => {
            const need = (m >= SL.lunchStart && m < SL.lunchEnd) ? (props.need?.lunch ?? 0) : (m >= SL.dinnerStart && m < SL.dinnerEnd) ? (props.need?.dinner ?? 0) : 0;
            const hc = headcount[i]; // {min,max} ＝ その時間帯に同時にいる人数（1時間表示は最少〜最多）
            const barCls = need > 0 ? (hc.min < need ? "bg-sky-400" : hc.min > need ? "bg-orange-400" : "bg-emerald-400") : "bg-amber-400";
            const label = hc.max === 0 ? "" : hc.min === hc.max ? `${hc.min}` : `${hc.min}〜${hc.max}`;
            return (
              <div key={m} className={`relative flex flex-1 flex-col items-center justify-end ${m === 720 || m === 1020 ? "border-l-2 border-white/40" : m % 60 === 0 ? "border-l border-white/15" : ""}`} style={{ height: 48 }}>
                <span className="mb-0.5 text-[10px] font-bold text-white">{label}</span>
                <div className={`w-full rounded-t ${barCls}`} style={{ height: `${Math.max(hc.min > 0 ? 3 : 0, (hc.min / maxHc) * 40)}px` }} title={`${hhmm(m % 1440)} ${label}人${need > 0 ? `／必要${need}` : ""}`} />
                {need > 0 && <div className="pointer-events-none absolute inset-x-0 border-t border-dashed border-white/70" style={{ bottom: `${Math.min(40, (need / maxHc) * 40)}px` }} />}
              </div>
            );
          })}
        </div>
        <div className="flex">
          {cols.map((m) => (
            <div key={m} className="flex-1 text-center">
              {m % 60 === 0 ? <span className="text-xs font-bold text-white/85">{Math.floor((m % 1440) / 60)}</span> : ""}
            </div>
          ))}
        </div>
      </section>

      {/* 塗るグリッド */}
      <section className={`${panel} p-2`}>
        {/* 仕事の種類タブ（人時売上に入るのは店舗勤務だけ） */}
        <div className="mb-2 flex flex-wrap gap-1.5">
          {WORK_TABS.map((w) => {
            const st = tabStat[w];
            return (
              <button key={w} onClick={() => setTab(w)} className={seg(tab === w)}>
                {WORK_LABEL[w]}
                {st.people > 0 && <span className="ml-1 text-xs font-normal opacity-80">{st.people}人・{Math.round(st.hours * 10) / 10}h</span>}
                {w !== "store" && <span className="ml-1 text-xs font-normal opacity-70">(人時売上外)</span>}
              </button>
            );
          })}
        </div>
        <div className="mb-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 px-1 text-xs text-white/80">
          <span className="inline-flex items-center gap-1"><span className="inline-block h-3 w-3 rounded-sm bg-amber-400" />アルバイト</span>
          <span className="inline-flex items-center gap-1"><span className="inline-block h-3 w-3 rounded-sm bg-sky-400" />社員</span>
          <span className="inline-flex items-center gap-1"><span className="inline-block h-3 w-3 rounded-sm bg-emerald-400" />ヘルプ受入（他店から）</span>
          <span className="inline-flex items-center gap-1"><span className="inline-block h-3 w-3 rounded-sm bg-fuchsia-400" />タイミー</span>
          <span className="inline-flex items-center gap-1"><span className="inline-block h-3 w-3 rounded-sm bg-slate-400" />→他店へ（この店に入れない）</span>
          <span className="text-white/70">マスを押す／なぞると塗れます</span>
          <button onClick={() => setStep((v) => (v === 30 ? 60 : 30))} className="ml-auto rounded-lg border border-white/25 px-2.5 py-1 text-xs text-white/85">{step === 30 ? "1時間のマスにする（スマホ向け）" : "30分のマスにする"}</button>
        </div>
        <div
          onPointerMove={(e) => { if (painting.current != null) { e.preventDefault(); paintAt(e.clientX, e.clientY); } }}
          onPointerUp={() => { painting.current = null; lastCell.current = null; }}
          onPointerCancel={() => { painting.current = null; lastCell.current = null; }}
          onPointerLeave={() => { painting.current = null; lastCell.current = null; }}>
          <table className="w-full border-separate" style={{ tableLayout: "fixed", borderSpacing: 0 }}>
            <colgroup>
              <col className="w-24 sm:w-40" />
              {cols.map((m) => <col key={m} />)}
              <col className="w-12" />
            </colgroup>
            <thead>
              <tr>
                <th className="px-2 py-1 text-left text-xs text-white/85">人</th>
                {cols.map((m) => <th key={m} className={`py-1 text-center text-sm font-bold text-white ${m % 60 === 0 ? (m === 720 || m === 1020 ? "border-l-2 border-white/45" : "border-l border-white/20") : ""}`}>{m % 60 === 0 ? Math.floor((m % 1440) / 60) : ""}</th>)}
                <th className="px-1 text-xs text-white/85">時間</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r, ri) => {
                const segs = cellsToSegments(r.cells, CELL);
                const hrs = segs.reduce((a, g) => a + (g.end - g.start), 0) / 60;
                const w = warnByRow(r);
                const active = r.work === tab; // いまのタブの行だけ濃く
                return (
                  <tr key={r.key} className={`${active ? "" : "opacity-30"} ${ri % 2 ? "bg-white/[0.03]" : ""}`}>
                    <td className="px-2 py-1 align-top text-white">
                      <div className="flex items-center gap-1">
                        <span className={`truncate text-sm font-medium ${r.dir === "in" ? "text-emerald-300" : r.dir === "out" ? "text-slate-300" : r.kind === "staff" ? "text-sky-300" : r.kind === "timee" ? "text-fuchsia-300" : "text-white"}`}>{r.name}</span>
                        {props.canEdit && <button onClick={() => setRows((rs) => rs.filter((_, i) => i !== ri))} title="この行を消す" className="ml-auto shrink-0 rounded border border-rose-300/50 px-1.5 text-xs font-bold text-rose-200 hover:bg-rose-500/25">×</button>}
                      </div>
                      <div className="mt-0.5 flex flex-wrap items-center gap-1 text-[10px] leading-tight">
                        {r.work !== "store" && <span className="rounded bg-indigo-500/25 px-1 text-indigo-100">{WORK_LABEL[r.work]}</span>}
                        {r.dir === "in" && <span className="rounded bg-emerald-500/20 px-1 text-emerald-200">{storeName.get(r.otherStore ?? "") ?? "他店"}から{r.helpKind === "staff" ? "(社員)" : ""}</span>}
                        {r.dir === "out" && <span className="rounded bg-slate-500/25 px-1 text-slate-200">→{storeName.get(r.otherStore ?? "") ?? "他店"}</span>}
                        {!r.dir && r.work === "store" && r.kind === "staff" && <span className="text-white/80">社員</span>}
                        {!r.dir && r.work === "store" && r.kind === "timee" && <span className="text-white/80">タイミー</span>}
                        {w.includes("break") && <span className="text-rose-300">休憩?</span>}
                        {w.includes("overlap") && <span className="text-amber-300">重なり</span>}
                        {segs.length > 0 && <span className="text-white/80">{segs.map((g) => `${hhmm(g.start)}-${hhmm(g.end)}`).join(" / ")}</span>}
                      </div>
                    </td>
                    {cols.map((m) => {
                      const on = cellOn(r, m);
                      const segStart = on && !cellOn(r, m - step); // 帯の始まり＝ここに時間を出す
                      const seg = segStart ? segs.find((g) => g.start >= m && g.start < m + step) : undefined;
                      const slotBg = !on ? ((m >= 660 && m < 900) ? "bg-amber-400/[0.06]" : (m >= 1020 && m < 1380) ? "bg-sky-400/[0.06]" : "bg-white/[0.04]") : "";
                      return (
                        <td key={m} className="relative p-0">
                          <div
                            data-cell data-ri={ri} data-m={m}
                            onPointerDown={(e) => { if (!props.canEdit) return; e.preventDefault(); painting.current = !on; lastCell.current = { ri, m }; toggleWide(ri, m, !on); }}
                            className={`h-9 border-r border-white/10 ${on ? (r.dir === "in" ? (r.kind === "helpstaff" ? "bg-teal-400" : "bg-emerald-400") : r.dir === "out" ? "bg-slate-400" : r.kind === "staff" ? "bg-sky-400" : r.kind === "timee" ? "bg-fuchsia-400" : "bg-amber-400") : slotBg} ${m % 60 === 0 ? (m === 720 || m === 1020 ? "border-l-2 border-white/40" : "border-l border-white/20") : ""}`}
                            style={{ touchAction: "none" }}
                          />
                          {seg && <span className="pointer-events-none absolute left-0.5 top-1/2 z-10 -translate-y-1/2 whitespace-nowrap text-[10px] font-bold text-black/85">{hhmm(seg.start)}-{hhmm(seg.end)}</span>}
                        </td>
                      );
                    })}
                    <td className="px-1 text-right text-xs text-white/85">{hrs ? `${hrs}h` : ""}</td>
                  </tr>
                );
              })}
              {rows.length === 0 && <tr><td colSpan={cols.length + 2} className="px-3 py-3 text-center text-sm text-white/70">下で人を足して、マスを塗ってください</td></tr>}
            </tbody>
          </table>
        </div>

        {/* 人を足す */}
        {props.canEdit && (
          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            <select value={addKind} onChange={(e) => { setAddKind(e.target.value as "part"); setAddName(""); setHelpStore(""); setHelpPerson(""); setHelpCands([]); }} className="rounded-lg border border-white/15 bg-black/30 px-2 py-1 text-sm text-white">
              <option value="part">アルバイト</option><option value="staff">社員</option><option value="timee">タイミー</option>
              <option value="helpin">ヘルプ（よその店から来る）</option><option value="helpout">ヘルプ（よその店へ出す）</option>
            </select>
            {addKind === "helpin" || addKind === "helpout" ? (
              <>
                <select value={helpStore} onChange={(e) => onHelpStore(e.target.value)} className="rounded-lg border border-white/15 bg-black/30 px-2 py-1 text-sm text-white">
                  <option value="">{addKind === "helpin" ? "どの店から" : "どの店へ"}…</option>
                  {props.stores.filter((st) => st.id !== props.storeId).map((st) => <option key={st.id} value={st.id}>{st.name}</option>)}
                </select>
                <select value={helpPerson} onChange={(e) => setHelpPerson(e.target.value)} disabled={!helpStore} className="rounded-lg border border-white/15 bg-black/30 px-2 py-1 text-sm text-white disabled:opacity-50">
                  <option value="">{helpStore ? "名簿から選ぶ…（手入力も可）" : "先に店を選ぶ"}</option>
                  {helpCands.map((c) => <option key={c.person_id} value={c.person_id}>{c.name}（{c.kind === "employee" ? "社員" : "アルバイト"}）</option>)}
                </select>
                {!helpPerson && <input value={addName} onChange={(e) => setAddName(e.target.value)} placeholder="名前（名簿に無い人）" className="w-32 rounded-lg border border-white/25 bg-black/45 px-2 py-1 text-sm text-white" />}
              </>
            ) : addKind === "timee"
              ? <input value={addName} onChange={(e) => setAddName(e.target.value)} placeholder="タイミーの名前（任意・例 タイミー1）" className="rounded-lg border border-white/25 bg-black/45 px-2 py-1 text-sm text-white" />
              : <select value={addName} onChange={(e) => setAddName(e.target.value)} className="rounded-lg border border-white/15 bg-black/30 px-2 py-1 text-sm text-white">
                  <option value="">名簿から選ぶ…（選ばなくてもOK）</option>
                  {props.members.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
                </select>}
            <button onClick={addPerson} className="rounded-lg bg-white/15 px-3 py-1 text-sm font-bold text-white">＋ 足す</button>
            <button onClick={copyPrevWeek} className="rounded-lg border border-white/15 px-3 py-1 text-xs text-white/80">前の週をコピー</button>
            <button onClick={() => { setPasteOpen(true); setParsed(null); setParsedDays(null); setPickedDate(null); setExcluded(new Set()); setRestored(new Set()); setResolve({}); setPasteText(""); }} className="rounded-lg border border-white/15 px-3 py-1 text-xs text-white/80">らくしふから貼り付け</button>
          </div>
        )}
      </section>

      {/* らくしふ貼り付け */}
      {pasteOpen && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center overflow-y-auto p-4" onClick={() => setPasteOpen(false)}>
          <div className="absolute inset-0 bg-black/60" />
          <div className="relative my-auto max-h-[calc(100dvh-2rem)] w-full max-w-md overflow-y-auto rounded-2xl border border-white/15 bg-neutral-900 p-4" onClick={(e) => e.stopPropagation()}>
            <h3 className="text-base font-bold text-white">らくしふから貼り付け</h3>
            {!parsed && !parsedDays ? (
              // ① 貼り付け
              <>
                <p className="mt-1 text-xs text-white/75">らくしふ「Excel出力」の表をコピーして貼り付け → 読み取る。複数日の表（上の行に日付）でも、1日分でもOK。名前と時間（10:00-18:00・中抜けは複数）を読み取ります。貼り付けた文章は保存しません。</p>
                <textarea value={pasteText} onChange={(e) => setPasteText(e.target.value)} rows={8} placeholder="ここに貼り付け" className="mt-2 w-full rounded-lg border border-white/25 bg-black/45 px-2 py-2 text-xs text-white" />
                <div className="mt-2 flex justify-end gap-2">
                  <button onClick={() => setPasteOpen(false)} className="rounded-lg border border-white/15 px-3 py-1.5 text-sm text-white/80">やめる</button>
                  <button onClick={doParse} disabled={!pasteText.trim()} className="rounded-lg bg-amber-400 px-3 py-1.5 text-sm font-bold text-black disabled:opacity-50">読み取る</button>
                </div>
              </>
            ) : parsedDays && !pickedDate ? (
              // ② 取り込む日を選ぶ（複数日）／全部まとめて登録
              <>
                <p className="mt-1 text-xs text-white/75">1日ずつ選んでこの画面で直すか、「全部登録する」で貼り付けた全日をそのまま保存できます（名寄せは下で確認してから）。</p>
                {props.canEdit && (
                  <button onClick={saveAllDays} disabled={busy} className="mt-2 w-full rounded-lg bg-amber-400 px-3 py-2 text-sm font-bold text-black disabled:opacity-50">
                    {busy ? "登録中…" : `全部登録する（${parsedDays.length}日分）`}
                  </button>
                )}
                <p className="mt-2 text-xs text-white/75">▼ 1日ずつ直す場合は選んでください</p>
                <ul className="mt-1 max-h-[42vh] space-y-1.5 overflow-y-auto">
                  {parsedDays.map((d) => (
                    <li key={d.date}>
                      <button onClick={() => pickDay(d)} className="flex w-full items-center justify-between rounded-lg border border-white/20 bg-white/10 px-3 py-2 text-left hover:bg-white/20">
                        <span className="font-bold text-white">{d.date.replaceAll("-", "/")}</span>
                        <span className="text-xs text-white/80">{d.shifts.length}人 ›</span>
                      </button>
                    </li>
                  ))}
                </ul>
                <div className="mt-2 flex items-center justify-between gap-2">
                  <span className="text-xs text-white/70">名寄せ：下の「1日ずつ」で各名前の対応を一度決めると全日に効きます</span>
                  <button onClick={() => { setParsedDays(null); setParsed(null); }} className="rounded-lg border border-white/15 px-3 py-1.5 text-sm text-white/80">もどる</button>
                </div>
              </>
            ) : (
              // ③ 名前の対応＋印（店舗勤務だけ／他店ヘルプ）の確認
              (() => {
                const unknown = unknownMarkers(parsed!);
                const unkKeys = Object.keys(unknown);
                return (
                <>
                <p className="mt-1 text-xs text-white/75">{pickedDate?.replaceAll("-", "/")} の分。名前の対応を確認（覚えます）。らくしふの<b className="text-white">［印］</b>は自動で判定します（他店＝ヘルプ、本部など＝外す）。</p>
                {unkKeys.length > 0 && (
                  <div className="mt-2 rounded-lg border border-amber-300/40 bg-amber-400/10 p-2">
                    <p className="text-xs font-bold text-amber-100">はじめての印があります。どこの店ですか？（覚えます）</p>
                    {unkKeys.map((k) => (
                      <div key={k} className="mt-1 flex items-center gap-2">
                        <span className="min-w-0 flex-1 truncate text-sm text-white">［{unknown[k]}］</span>
                        <select value={resolve[k] ?? ""} onChange={(e) => setResolve({ ...resolve, [k]: e.target.value })} className="rounded-lg border border-white/25 bg-black/85 px-2 py-1 text-xs text-white">
                          <option value="">選ぶ…</option>
                          <option value={props.storeId}>この店（{props.storeName}）</option>
                          <option value="__off">店ではない（外す・本部など）</option>
                          {props.stores.filter((st) => st.id !== props.storeId).map((st) => <option key={st.id} value={st.id}>→ {st.name}へヘルプ</option>)}
                        </select>
                      </div>
                    ))}
                    {!props.isMas && <p className="mt-1 text-xs text-amber-200/80">※ 会社の対応表に覚えられるのは本部だけです（この取り込みには反映されます）。</p>}
                  </div>
                )}
                <ul className="mt-2 max-h-[42vh] space-y-1.5 overflow-y-auto">
                  {parsed!.map((p, i) => {
                    const off = excluded.has(i);
                    return (
                      <li key={i} className={`rounded-lg border px-2 py-1.5 ${off ? "border-white/10 bg-white/[0.03] opacity-60" : "border-white/12 bg-white/[0.06]"}`}>
                        <div className="flex items-center justify-between gap-2">
                          <span className="min-w-0 flex-1 truncate text-sm text-white">{p.name}</span>
                          <label className="flex shrink-0 items-center gap-1 text-xs text-white/80">
                            <input type="checkbox" checked={off} onChange={(e) => setExcluded((prev) => { const n = new Set(prev); if (e.target.checked) n.add(i); else n.delete(i); return n; })} />まるごと外す
                          </label>
                        </div>
                        {!off && (
                          <div className="mt-1 flex flex-wrap gap-1">
                            {p.segments.map((sg) => {
                              const rkey = i + ":" + sg.start;
                              const forced = restored.has(rkey);
                              const v = forced ? { type: "keep" as const } : verdictOf(sg.marker);
                              const t = `${hhmm(sg.start % 1440)}-${hhmm(sg.end % 1440)}`;
                              const cls = v.type === "keep" ? "border-white/25 bg-white/10 text-white"
                                : v.type === "work" ? "border-indigo-300/50 bg-indigo-400/15 text-indigo-100"
                                : v.type === "help" ? "border-emerald-300/50 bg-emerald-400/15 text-emerald-100"
                                : v.type === "exclude" ? "border-white/15 bg-white/[0.04] text-white/55 line-through"
                                : "border-amber-300/50 bg-amber-400/15 text-amber-100";
                              const tag = v.type === "work" ? WORK_LABEL[v.work] : v.type === "help" ? `→${storeName.get(v.toStore) ?? "他店"}` : v.type === "exclude" ? "外す" : v.type === "unknown" ? "？" : "";
                              const canRestore = sg.marker && (v.type === "help" || v.type === "exclude" || v.type === "work" || forced);
                              return (
                                <button key={rkey} type="button" disabled={!canRestore}
                                  onClick={() => canRestore && setRestored((prev) => { const n = new Set(prev); if (forced) n.delete(rkey); else n.add(rkey); return n; })}
                                  title={canRestore ? (forced ? "この店に戻しています（押すと元に）" : "この店に戻す") : ""}
                                  className={`rounded-md border px-1.5 py-0.5 text-xs ${cls} ${canRestore ? "cursor-pointer" : "cursor-default"}`}>
                                  {t}{tag && <span className="ml-1 font-bold">{tag}</span>}{sg.marker && <span className="ml-1 opacity-70">［{sg.marker}］</span>}
                                </button>
                              );
                            })}
                          </div>
                        )}
                        {!off && (
                          <select value={mapName[p.name] ?? ""} onChange={(e) => setMapName({ ...mapName, [p.name]: e.target.value })} className="mt-1 w-full rounded-lg border border-white/25 bg-black/45 px-2 py-1 text-xs text-white">
                            <option value="">選ぶ…（名簿）</option>
                            <option value="helpin">ヘルプ受入（この店に来る）</option>
                            <option value="timee">タイミー</option>
                            {props.members.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
                          </select>
                        )}
                        {off && p.raw && <p className="mt-0.5 text-xs text-white/60">元: {p.raw}</p>}
                      </li>
                    );
                  })}
                </ul>
                <p className="mt-2 text-xs text-amber-200/80">取り込むと、{pickedDate?.replaceAll("-", "/")} のシフトは上書き。<span className="text-emerald-200">→店名</span>は保存でその店に自動で入ります。<span className="line-through text-white/60">外す</span>は入りません。</p>
                <div className="mt-2 flex justify-end gap-2">
                  <button onClick={() => { if (parsedDays) { setParsed(null); setPickedDate(null); } else { setParsed(null); setParsedDays(null); } }} className="rounded-lg border border-white/15 px-3 py-1.5 text-sm text-white/80">もどる</button>
                  <button onClick={applyPaste} className="rounded-lg bg-amber-400 px-3 py-1.5 text-sm font-bold text-black">取り込む</button>
                </div>
                </>
                );
              })()
            )}
          </div>
        </div>
      )}

      {props.canEdit && (
        <div className="flex items-center gap-2">
          <button onClick={save} disabled={busy} className="rounded-xl bg-amber-400 px-5 py-2.5 font-semibold text-black disabled:opacity-50">{busy ? "保存中…" : "保存する"}</button>
          <Link href={`/labor/month?s=${props.storeId}`} className="text-sm text-white/80 underline">月で見る</Link>
          <Link href={`/shift/manage?s=${props.storeId}`} className="text-sm text-white/80 underline">シフトの希望</Link>
          {props.isMas && <Link href={`/labor/setting?s=${props.storeId}`} className="text-sm text-white/80 underline">店の設定</Link>}
          {msg && <span className="text-sm text-amber-300">{msg}</span>}
        </div>
      )}
      <p className="text-xs text-white/65">休憩は6時間超で自動（中抜けの空きが足りれば引きません）。深夜（22-5時）は×{s.night_mult}。保存すると全店一覧の人時売上に反映されます。</p>
    </div>
  );
}

function Stat({ label, value, sub, big }: { label: string; value: string; sub?: string; big?: boolean }) {
  return (
    <div className="rounded-xl border border-white/10 bg-black/25 px-3 py-2 text-center">
      <p className="text-xs text-white/75">{label}</p>
      <p className={`font-black text-white ${big ? "text-2xl" : "text-lg"}`}>{value}</p>
      {sub && <p className="text-xs text-white/70">{sub}</p>}
    </div>
  );
}
