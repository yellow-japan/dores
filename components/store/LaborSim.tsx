"use client";
import { useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { createClient } from "@/lib/supabase/client";
import { computeLabor, cellsToSegments, hhmm, parseRakushifuDay, parseRakushifuTable, effectiveWage, nextWage, effectiveTimee, type LaborLine, type LaborSetting, type ParsedShift, type ParsedDay, type LaborWage, type LaborTimee } from "@/lib/labor";
import { saveLaborPlan, saveLaborPlanMany } from "@/app/(main)/labor/actions";
import { panel, seg } from "@/components/ui/surface";

type Member = { id: string; name: string };
type Row = { key: string; name: string; kind: "part" | "staff" | "helpin" | "timee"; personId: string | null; cells: number[] };
type Sales = Record<string, number | null | boolean>;
const yen = (n: number | null | undefined) => (n == null ? "—" : "¥" + Math.round(n).toLocaleString());
const CELL = 30;

function linesToRows(lines: LaborLine[]): Row[] {
  const byKey = new Map<string, Row>();
  for (const l of lines) {
    // 同じ行（人）でまとめる：gid優先。無ければ人ID、無ければ名前+区分（旧データ互換）。
    const key = l.gid || (l.person_id || l.name || "?") + ":" + l.kind;
    let r = byKey.get(key);
    if (!r) { r = { key, name: l.name, kind: l.kind, personId: l.person_id ?? null, cells: [] }; byKey.set(key, r); }
    for (let m = l.start; m < l.end; m += CELL) r.cells.push(m);
  }
  return [...byKey.values()];
}
function rowsToLines(rows: Row[]): LaborLine[] {
  const out: LaborLine[] = [];
  for (const r of rows) {
    const gid = r.personId ?? "row:" + r.key; // 人IDがあればそれ、無ければ行ごとに別ID（名前なし同士を合体させない）
    for (const seg of cellsToSegments(r.cells, CELL))
      out.push({ gid, person_id: r.personId, name: r.name, kind: r.kind, start: seg.start, end: seg.end });
  }
  return out;
}

export default function LaborSim(props: {
  storeId: string; storeName: string; date: string; setting: LaborSetting; members: Member[]; holidays: string[]; wages: LaborWage[]; timees: LaborTimee[];
  stores: { id: string; name: string }[];
  initialLines: LaborLine[]; initialSalesMode: "target" | "budget" | "recent" | "actual" | "manual"; initialManualSales: number | null;
  daySales: Sales; canEdit: boolean; isMas: boolean;
}) {
  const router = useRouter();
  const sb = useMemo(() => createClient(), []);
  const [date, setDate] = useState(props.date);
  const [rows, setRows] = useState<Row[]>(() => linesToRows(props.initialLines));
  const [salesMode, setSalesMode] = useState(props.initialSalesMode);
  const [manualSales, setManualSales] = useState<string>(props.initialManualSales?.toString() ?? "");
  const [sales, setSales] = useState<Sales>(props.daySales);
  const [addKind, setAddKind] = useState<"part" | "staff" | "helpin" | "timee">("part");
  const [addName, setAddName] = useState("");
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
  const [excluded, setExcluded] = useState<Set<number>>(new Set());      // 外すシフト（他店ヘルプ等・parsedの添字）
  // 未保存の変更かどうかを見るための、保存済み状態のスナップショット
  const snap = (rs: Row[], mode: string, manual: string) => JSON.stringify({ lines: rowsToLines(rs), mode, manual });
  const savedRef = useRef<string>(snap(rows, props.initialSalesMode, props.initialManualSales?.toString() ?? ""));
  const isDirty = () => snap(rows, salesMode, manualSales) !== savedRef.current;
  // 店を切り替える（未保存なら確認）。見ていた日付は URL の d で引き継ぐ。
  function switchStore(id: string) {
    if (id === props.storeId) return;
    if (isDirty() && !window.confirm("保存していない変更があります。切り替えますか？")) return;
    router.push(`/labor?s=${id}&d=${date}`);
  }

  // その日に有効な時給（履歴）。無ければ設定の既定。計算はこの時給を使う。
  const eff = useMemo(() => effectiveWage(props.wages, date, { weekday: props.setting.part_wage_weekday, weekend: props.setting.part_wage_weekend }), [props.wages, date, props.setting.part_wage_weekday, props.setting.part_wage_weekend]);
  const upcoming = useMemo(() => nextWage(props.wages, date), [props.wages, date]);
  const effT = useMemo(() => effectiveTimee(props.timees, date), [props.timees, date]);
  const s = useMemo(() => ({ ...props.setting, part_wage_weekday: eff.weekday, part_wage_weekend: eff.weekend, timee_wage: effT?.hourly ?? null, timee_fee: effT?.fee ?? 0.30 }), [props.setting, eff, effT]);
  const cols = useMemo(() => { const a: number[] = []; for (let m = s.open_min; m < s.close_min; m += CELL) a.push(m); return a; }, [s.open_min, s.close_min]);
  const holidaySet = useMemo(() => new Set(props.holidays), [props.holidays]);
  const weekendOrHoliday = useMemo(() => { const d = new Date(date + "T00:00:00+09:00"); return d.getDay() === 0 || d.getDay() === 6 || holidaySet.has(date); }, [date, holidaySet]);
  const usedWage = weekendOrHoliday ? eff.weekend : eff.weekday; // いま計算に使っている時給

  const lines = useMemo(() => rowsToLines(rows), [rows]);
  const calc = useMemo(() => computeLabor(lines, s, weekendOrHoliday), [lines, s, weekendOrHoliday]);

  const salesValue = useMemo(() => {
    if (salesMode === "manual") return manualSales.trim() === "" ? null : Number(manualSales);
    const v = sales[salesMode]; return typeof v === "number" ? v : null;
  }, [salesMode, manualSales, sales]);
  const sph = salesValue != null && calc.totalHours > 0 ? Math.round(salesValue / calc.totalHours) : null;
  const laborRate = salesValue != null && salesValue > 0 ? calc.laborCost / salesValue : null;

  // 時間帯の人数（山）
  const headcount = useMemo(() => cols.map((m) => rows.filter((r) => r.cells.includes(m)).length), [cols, rows]);
  const maxHc = Math.max(1, ...headcount);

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
    if (prev && prev.ri === ri && prev.m !== m) paintRange(ri, prev.m, m, painting.current); // 同じ行なら間も塗る
    else toggle(ri, m, painting.current);
    lastCell.current = { ri, m };
  }
  function addPerson() {
    const uid = () => Math.random().toString(36).slice(2);
    // ヘルプ受入・タイミー：名簿から選ばず、名前は任意（空なら既定名）
    if (addKind === "helpin" || addKind === "timee") {
      const nm = addName.trim() || (addKind === "timee" ? "タイミー" : "（名前なし）");
      setRows((rs) => [...rs, { key: addKind + ":" + uid(), name: nm, kind: addKind, personId: null, cells: [] }]);
      setAddName(""); return;
    }
    // アルバイト・社員：名簿から選べば本人、選ばなくても「（名前なし）」で足せる
    const m = addName ? props.members.find((x) => x.id === addName) : null;
    if (m) {
      if (rows.some((r) => r.personId === m.id)) { setAddName(""); return; } // 同じ人は二重に足さない
      setRows((rs) => [...rs, { key: addKind + ":" + m.id, name: m.name, kind: addKind, personId: m.id, cells: [] }]);
    } else {
      setRows((rs) => [...rs, { key: addKind + ":noname:" + uid(), name: "（名前なし）", kind: addKind, personId: null, cells: [] }]);
    }
    setAddName("");
  }
  async function changeDate(d: string) {
    setDate(d);
    router.replace(`/labor?s=${props.storeId}&d=${d}`, { scroll: false }); // 見ていた日付をURLに（店ボタンに引き継ぐ）
    const [{ data: plan }, { data: ds }] = await Promise.all([
      sb.from("labor_plan").select("lines, sales_mode, manual_sales").eq("store_id", props.storeId).eq("business_date", d).maybeSingle(),
      sb.rpc("labor_day_sales", { p_store: props.storeId, p_date: d }),
    ]);
    const newRows = linesToRows((plan?.lines ?? []) as LaborLine[]);
    const newMode = (plan?.sales_mode ?? "target") as "target";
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
    setParsedDays(null); setPickedDate(date); setExcluded(new Set()); setParsed(ps);
  }
  // 複数日から1日を選ぶ（既定は全員取り込み。他店ヘルプは「外す」で手動除外）
  function pickDay(d: ParsedDay) {
    setPickedDate(d.date);
    setExcluded(new Set());
    setParsed(d.shifts);
  }
  async function applyPaste() {
    if (!parsed || !pickedDate) return;
    const newRows: Row[] = [];
    for (let i = 0; i < parsed.length; i++) {
      if (excluded.has(i)) continue; // 外した（他店ヘルプ等）
      const p = parsed[i];
      const sel = mapName[p.name];
      const kind: Row["kind"] = sel === "helpin" ? "helpin" : sel === "timee" ? "timee" : "part";
      const member = sel && sel !== "helpin" && sel !== "timee" ? props.members.find((x) => x.id === sel) : null;
      const cells: number[] = [];
      for (const seg of p.segments) for (let m = Math.round(seg.start / CELL) * CELL; m < seg.end; m += CELL) cells.push(m);
      newRows.push({ key: (member?.id ?? p.name) + ":" + kind + Math.random(), name: member?.name ?? p.name, kind, personId: member?.id ?? null, cells });
      if (sel && sel !== "helpin") await sb.rpc("set_labor_name_map", { p_display: p.name, p_person: sel });
    }
    if (pickedDate !== date) await changeDate(pickedDate); // 別の日なら先にその日へ
    setRows(newRows);
    setPasteOpen(false); setParsed(null); setParsedDays(null); setPickedDate(null); setExcluded(new Set()); setPasteText("");
    setMsg(`らくしふ（${pickedDate.replaceAll("-", "/")}）を取り込みました。上書きになります。保存で確定。`);
  }
  // ParsedDay → 保存用の lines（名寄せ適用）。gid＝人IDor「rk:名前」。
  function dayToLines(d: ParsedDay): LaborLine[] {
    const out: LaborLine[] = [];
    for (const p of d.shifts) {
      const sel = mapName[p.name];
      const kind: Row["kind"] = sel === "helpin" ? "helpin" : sel === "timee" ? "timee" : "part";
      const member = sel && sel !== "helpin" && sel !== "timee" ? props.members.find((x) => x.id === sel) : null;
      const gid = member?.id ?? "rk:" + p.name;
      for (const seg of p.segments) out.push({ gid, person_id: member?.id ?? null, name: member?.name ?? p.name, kind, start: seg.start, end: seg.end });
    }
    return out;
  }
  // らくしふで貼り付けた「全部の日」をまとめて登録（各日 save_labor_plan）。
  async function saveAllDays() {
    if (!parsedDays || !props.canEdit) return;
    setBusy(true); setMsg("");
    for (const [disp, sel] of Object.entries(mapName)) if (sel && sel !== "helpin") await sb.rpc("set_labor_name_map", { p_display: disp, p_person: sel });
    const days = parsedDays.map((d) => ({ date: d.date, lines: dayToLines(d) }));
    const r = await saveLaborPlanMany({ storeId: props.storeId, days });
    setBusy(false);
    setPasteOpen(false); setParsed(null); setParsedDays(null); setPickedDate(null); setExcluded(new Set()); setPasteText("");
    await changeDate(date);
    setMsg(r.ok ? `らくしふ ${r.okN}日分を登録しました（全店一覧の人時売上に反映）` : `${r.okN}日登録・${r.failN}日失敗：${r.error ?? ""}`);
    if (r.okN > 0) router.refresh();
  }

  async function save() {
    setBusy(true); setMsg("");
    const r = await saveLaborPlan({
      storeId: props.storeId, date, lines, inputMethod: "manual", salesMode,
      manualSales: salesMode === "manual" ? (manualSales.trim() === "" ? null : Number(manualSales)) : null,
    });
    setBusy(false);
    setMsg(r.ok ? "保存しました（全店一覧の人時売上に反映）" : r.error ?? "保存に失敗しました");
    if (r.ok) { savedRef.current = snap(rows, salesMode, manualSales); router.refresh(); }
  }

  const SALES: { k: "target" | "budget" | "recent" | "actual" | "manual"; label: string }[] = [
    { k: "target", label: "A 目標" }, { k: "budget", label: "B 予算" }, { k: "recent", label: "C 直近平均" }, { k: "actual", label: "実際" }, { k: "manual", label: "手入力" },
  ];
  const rowGid = (r: Row) => r.personId ?? "row:" + r.key; // rowsToLines と同じ付け方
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
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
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
        </div>
        {SALES.some((x) => x.k !== "manual" && sales[x.k] == null) && (
          <p className="mt-1 text-xs text-white/75">「（未入力）」は、その売上がまだ無いので選べません。予算は予算管理、目標は店舗ページの今月タブで入れられます。</p>
        )}
        <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
          <Stat label="人時売上" value={sph != null ? yen(sph) : "—"} big />
          <Stat label="総労働時間" value={`${calc.totalHours} h`} />
          <Stat label="人件費" value={yen(calc.laborCost)} sub={`社員 ${yen(calc.staffCost)}／バイト ${yen(calc.partCost)}／タイミー ${yen(calc.timeeCost)}`} />
          <Stat label="人件費率" value={laborRate != null ? `${Math.round(laborRate * 100)}%` : "—"} />
        </div>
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
        <div className="flex items-end gap-px overflow-x-auto border-b border-white/25 pb-0" style={{ minHeight: 52 }}>
          {cols.map((m, i) => (
            <div key={m} className="flex min-w-[14px] flex-1 flex-col items-center justify-end">
              <span className="mb-0.5 text-xs font-bold text-amber-100">{headcount[i] > 0 ? headcount[i] : ""}</span>
              <div className="w-full rounded-t bg-amber-400" style={{ height: `${Math.max(headcount[i] > 0 ? 3 : 0, (headcount[i] / maxHc) * 40)}px` }} title={`${hhmm(m % 1440)} ${headcount[i]}人`} />
            </div>
          ))}
        </div>
        <div className="flex gap-px overflow-x-auto">
          {cols.map((m) => (
            <div key={m} className="min-w-[14px] flex-1 text-center">
              {m % 120 === 0 ? <span className="text-xs text-white/80">{Math.floor((m % 1440) / 60)}</span> : ""}
            </div>
          ))}
        </div>
      </section>

      {/* 塗るグリッド */}
      <section className={`${panel} p-2`}>
        <div className="mb-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 px-1 text-xs text-white/80">
          <span className="inline-flex items-center gap-1"><span className="inline-block h-3 w-3 rounded-sm bg-amber-400" />アルバイト</span>
          <span className="inline-flex items-center gap-1"><span className="inline-block h-3 w-3 rounded-sm bg-sky-400" />社員</span>
          <span className="inline-flex items-center gap-1"><span className="inline-block h-3 w-3 rounded-sm bg-emerald-400" />ヘルプ受入</span>
          <span className="inline-flex items-center gap-1"><span className="inline-block h-3 w-3 rounded-sm bg-fuchsia-400" />タイミー</span>
          <span className="text-white/70">マスを押す／なぞると塗れます</span>
        </div>
        <div className="overflow-x-auto"
          onPointerMove={(e) => { if (painting.current != null) { e.preventDefault(); paintAt(e.clientX, e.clientY); } }}
          onPointerUp={() => { painting.current = null; lastCell.current = null; }}
          onPointerCancel={() => { painting.current = null; lastCell.current = null; }}
          onPointerLeave={() => { painting.current = null; lastCell.current = null; }}>
          <table className="border-separate" style={{ borderSpacing: 0 }}>
            <thead>
              <tr>
                <th className="sticky left-0 z-10 bg-neutral-900 px-2 py-1 text-left text-xs text-white/85">人</th>
                {cols.map((m) => <th key={m} className={`px-0 py-1 text-xs text-white/80 ${m % 60 === 0 ? "border-l border-white/25" : ""}`} style={{ minWidth: 16 }}>{m % 120 === 0 ? Math.floor((m % 1440) / 60) : ""}</th>)}
                <th className="px-2 text-xs text-white/85">時間</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r, ri) => {
                const segs = cellsToSegments(r.cells, CELL);
                const hrs = segs.reduce((a, g) => a + (g.end - g.start), 0) / 60;
                const w = warnByRow(r);
                return (
                  <tr key={r.key}>
                    <td className="sticky left-0 z-10 bg-neutral-900 px-2 py-1 text-xs text-white">
                      <span className={r.kind === "staff" ? "text-sky-300" : r.kind === "helpin" ? "text-emerald-300" : r.kind === "timee" ? "text-fuchsia-300" : ""}>{r.name}</span>
                      {r.kind === "staff" && <span className="ml-1 text-xs text-white/65">社員</span>}
                      {r.kind === "helpin" && <span className="ml-1 text-xs text-white/65">ヘルプ</span>}
                      {w.includes("break") && <span className="ml-1 text-xs text-rose-300">休憩?</span>}
                      {w.includes("overlap") && <span className="ml-1 text-xs text-amber-300">重なり</span>}
                      {props.canEdit && <button onClick={() => setRows((rs) => rs.filter((_, i) => i !== ri))} title="この人を消す" className="ml-1 rounded border border-rose-300/50 px-1.5 text-xs font-bold text-rose-200 hover:bg-rose-500/25">× 消す</button>}
                    </td>
                    {cols.map((m) => {
                      const on = r.cells.includes(m);
                      return (
                        <td key={m} className="p-0">
                          <div
                            data-cell data-ri={ri} data-m={m}
                            onPointerDown={(e) => { if (!props.canEdit) return; e.preventDefault(); painting.current = !on; lastCell.current = { ri, m }; toggle(ri, m, !on); }}
                            className={`h-6 border-r border-white/10 ${on ? (r.kind === "staff" ? "bg-sky-400" : r.kind === "helpin" ? "bg-emerald-400" : r.kind === "timee" ? "bg-fuchsia-400" : "bg-amber-400") : "bg-white/[0.05]"} ${m % 60 === 0 ? "border-l border-white/25" : ""}`}
                            style={{ minWidth: 16, touchAction: "none" }}
                          />
                        </td>
                      );
                    })}
                    <td className="px-2 text-right text-xs text-white/80">{hrs ? `${hrs}h` : ""}</td>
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
            <select value={addKind} onChange={(e) => { setAddKind(e.target.value as "part"); setAddName(""); }} className="rounded-lg border border-white/15 bg-black/30 px-2 py-1 text-sm text-white">
              <option value="part">アルバイト</option><option value="staff">社員</option><option value="helpin">ヘルプ受入</option><option value="timee">タイミー</option>
            </select>
            {addKind === "helpin" || addKind === "timee"
              ? <input value={addName} onChange={(e) => setAddName(e.target.value)} placeholder={addKind === "timee" ? "タイミーの名前（任意・例 タイミー1）" : "ヘルプの名前（無くてもOK）"} className="rounded-lg border border-white/25 bg-black/45 px-2 py-1 text-sm text-white" />
              : <select value={addName} onChange={(e) => setAddName(e.target.value)} className="rounded-lg border border-white/15 bg-black/30 px-2 py-1 text-sm text-white">
                  <option value="">名簿から選ぶ…（選ばなくてもOK）</option>
                  {props.members.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
                </select>}
            <button onClick={addPerson} className="rounded-lg bg-white/15 px-3 py-1 text-sm font-bold text-white">＋ 足す</button>
            <button onClick={copyPrevWeek} className="rounded-lg border border-white/15 px-3 py-1 text-xs text-white/80">前の週をコピー</button>
            <button onClick={() => { setPasteOpen(true); setParsed(null); setParsedDays(null); setPickedDate(null); setExcluded(new Set()); setPasteText(""); }} className="rounded-lg border border-white/15 px-3 py-1 text-xs text-white/80">らくしふから貼り付け</button>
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
              // ③ 名前の対応＋他店ヘルプを外す
              <>
                <p className="mt-1 text-xs text-white/75">{pickedDate?.replaceAll("-", "/")} の分。名前の対応を確認（覚えます）。他店へのヘルプは「外す」でこの店の計算から外せます。</p>
                <ul className="mt-2 max-h-[45vh] space-y-1.5 overflow-y-auto">
                  {parsed!.map((p, i) => {
                    const off = excluded.has(i);
                    return (
                      <li key={i} className={`rounded-lg border px-2 py-1.5 ${off ? "border-white/10 bg-white/[0.03] opacity-60" : "border-white/12 bg-white/[0.06]"}`}>
                        <div className="flex items-center justify-between gap-2">
                          <span className="min-w-0 flex-1 truncate text-sm text-white">{p.name} <span className="text-xs text-white/75">{p.segments.map((s) => `${hhmm(s.start % 1440)}-${hhmm(s.end % 1440)}`).join(" ")}</span></span>
                          <label className="flex shrink-0 items-center gap-1 text-xs text-white/80">
                            <input type="checkbox" checked={off} onChange={(e) => setExcluded((prev) => { const n = new Set(prev); if (e.target.checked) n.add(i); else n.delete(i); return n; })} />外す
                          </label>
                        </div>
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
                <p className="mt-2 text-xs text-amber-200/80">取り込むと、{pickedDate?.replaceAll("-", "/")} のシフトは上書きになります（外した人は入りません）。</p>
                <div className="mt-2 flex justify-end gap-2">
                  <button onClick={() => { if (parsedDays) { setParsed(null); setPickedDate(null); } else { setParsed(null); setParsedDays(null); } }} className="rounded-lg border border-white/15 px-3 py-1.5 text-sm text-white/80">もどる</button>
                  <button onClick={applyPaste} className="rounded-lg bg-amber-400 px-3 py-1.5 text-sm font-bold text-black">取り込む</button>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {props.canEdit && (
        <div className="flex items-center gap-2">
          <button onClick={save} disabled={busy} className="rounded-xl bg-amber-400 px-5 py-2.5 font-semibold text-black disabled:opacity-50">{busy ? "保存中…" : "保存する"}</button>
          <Link href={`/labor/month?s=${props.storeId}`} className="text-sm text-white/80 underline">月で見る</Link>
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
