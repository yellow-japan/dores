"use client";
import { useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { createClient } from "@/lib/supabase/client";
import { computeLabor, cellsToSegments, hhmm, type LaborLine, type LaborSetting } from "@/lib/labor";
import { saveLaborPlan } from "@/app/(main)/labor/actions";

type Member = { id: string; name: string };
type Row = { key: string; name: string; kind: "part" | "staff" | "helpin"; personId: string | null; cells: number[] };
type Sales = Record<string, number | null | boolean>;
const yen = (n: number | null | undefined) => (n == null ? "—" : "¥" + Math.round(n).toLocaleString());
const CELL = 30;

function linesToRows(lines: LaborLine[]): Row[] {
  const byKey = new Map<string, Row>();
  for (const l of lines) {
    const key = (l.person_id || l.name || "?") + ":" + l.kind;
    let r = byKey.get(key);
    if (!r) { r = { key, name: l.name, kind: l.kind, personId: l.person_id ?? null, cells: [] }; byKey.set(key, r); }
    for (let m = l.start; m < l.end; m += CELL) r.cells.push(m);
  }
  return [...byKey.values()];
}
function rowsToLines(rows: Row[]): LaborLine[] {
  const out: LaborLine[] = [];
  for (const r of rows) for (const seg of cellsToSegments(r.cells, CELL))
    out.push({ person_id: r.personId, name: r.name, kind: r.kind, start: seg.start, end: seg.end });
  return out;
}

export default function LaborSim(props: {
  storeId: string; storeName: string; date: string; setting: LaborSetting; members: Member[]; holidays: string[];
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
  const [addKind, setAddKind] = useState<"part" | "staff" | "helpin">("part");
  const [addName, setAddName] = useState("");
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const painting = useRef<null | boolean>(null);

  const s = props.setting;
  const cols = useMemo(() => { const a: number[] = []; for (let m = s.open_min; m < s.close_min; m += CELL) a.push(m); return a; }, [s.open_min, s.close_min]);
  const holidaySet = useMemo(() => new Set(props.holidays), [props.holidays]);
  const weekendOrHoliday = useMemo(() => { const d = new Date(date + "T00:00:00+09:00"); return d.getDay() === 0 || d.getDay() === 6 || holidaySet.has(date); }, [date, holidaySet]);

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
  function addPerson() {
    if (addKind === "helpin") { if (!addName.trim()) return; setRows((rs) => [...rs, { key: "h:" + addName + Date.now(), name: addName.trim(), kind: "helpin", personId: null, cells: [] }]); setAddName(""); return; }
    const m = props.members.find((x) => x.id === addName); if (!m) return;
    setRows((rs) => [...rs, { key: addKind + ":" + m.id, name: m.name, kind: addKind, personId: m.id, cells: [] }]);
    setAddName("");
  }
  async function changeDate(d: string) {
    setDate(d);
    const [{ data: plan }, { data: ds }] = await Promise.all([
      sb.from("labor_plan").select("lines, sales_mode, manual_sales").eq("store_id", props.storeId).eq("business_date", d).maybeSingle(),
      sb.rpc("labor_day_sales", { p_store: props.storeId, p_date: d }),
    ]);
    setRows(linesToRows((plan?.lines ?? []) as LaborLine[]));
    setSalesMode((plan?.sales_mode ?? "target") as "target");
    setManualSales(plan?.manual_sales?.toString() ?? "");
    setSales((ds ?? { visible: true }) as Sales);
  }
  async function copyPrevWeek() {
    const d = new Date(date + "T00:00:00+09:00"); d.setDate(d.getDate() - 7);
    const prev = d.toISOString().slice(0, 10);
    const { data } = await sb.from("labor_plan").select("lines").eq("store_id", props.storeId).eq("business_date", prev).maybeSingle();
    if (data?.lines) { setRows(linesToRows(data.lines as LaborLine[])); setMsg(`前の週（${prev}）をコピーしました`); }
    else setMsg("前の週のシフトがありません");
  }
  async function save() {
    setBusy(true); setMsg("");
    const r = await saveLaborPlan({
      storeId: props.storeId, date, lines, inputMethod: "manual", salesMode,
      manualSales: salesMode === "manual" ? (manualSales.trim() === "" ? null : Number(manualSales)) : null,
    });
    setBusy(false);
    setMsg(r.ok ? "保存しました（全店一覧の人時売上に反映）" : r.error ?? "保存に失敗しました");
    if (r.ok) router.refresh();
  }

  const SALES: { k: "target" | "budget" | "recent" | "actual" | "manual"; label: string }[] = [
    { k: "target", label: "A 目標" }, { k: "budget", label: "B 予算" }, { k: "recent", label: "C 直近平均" }, { k: "actual", label: "実際" }, { k: "manual", label: "手入力" },
  ];
  const warnByPerson = (name: string) => calc.warnings.filter((w) => w.person === name).map((w) => w.type);

  return (
    <div className="mt-3 space-y-4">
      {/* 上：数字 */}
      <section className="rounded-2xl border border-white/15 bg-white/10 p-3 backdrop-blur-md">
        <div className="flex flex-wrap items-center gap-2">
          <label className="text-sm text-white/70">日付 <input type="date" value={date} onChange={(e) => changeDate(e.target.value)} className="rounded-lg border border-white/15 bg-black/30 px-2 py-1 text-white" /></label>
          <span className="text-xs text-white/45">{weekendOrHoliday ? "土日祝" : "平日"}の時給で計算</span>
        </div>
        <div className="mt-2 flex flex-wrap gap-1.5">
          {SALES.map((x) => {
            const v = x.k === "manual" ? null : sales[x.k];
            const disabled = x.k !== "manual" && (v == null);
            return (
              <button key={x.k} disabled={disabled} onClick={() => setSalesMode(x.k)}
                className={`rounded-full px-3 py-1 text-xs font-bold disabled:opacity-30 ${salesMode === x.k ? "bg-amber-400 text-black" : "border border-white/15 bg-black/25 text-white/75"}`}>
                {x.label}{x.k !== "manual" && typeof v === "number" ? ` ${yen(v)}` : ""}
              </button>
            );
          })}
          {salesMode === "manual" && <input type="number" value={manualSales} onChange={(e) => setManualSales(e.target.value)} placeholder="売上" className="w-28 rounded-lg border border-white/15 bg-black/30 px-2 py-1 text-right text-white" />}
        </div>
        <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
          <Stat label="人時売上" value={sph != null ? yen(sph) : "—"} big />
          <Stat label="総労働時間" value={`${calc.totalHours} h`} />
          <Stat label="人件費" value={yen(calc.laborCost)} sub={`社員 ${yen(calc.staffCost)}／バイト ${yen(calc.partCost)}`} />
          <Stat label="人件費率" value={laborRate != null ? `${Math.round(laborRate * 100)}%` : "—"} />
        </div>
      </section>

      {/* 人の山 */}
      <section className="rounded-2xl border border-white/10 bg-black/20 p-3">
        <p className="mb-1 text-xs text-white/55">時間帯ごとの人数</p>
        <div className="flex items-end gap-px overflow-x-auto" style={{ minHeight: 44 }}>
          {cols.map((m, i) => (
            <div key={m} className="flex min-w-[14px] flex-1 flex-col items-center">
              <div className="w-full rounded-t bg-amber-400/70" style={{ height: `${(headcount[i] / maxHc) * 36}px` }} title={`${hhmm(m % 1440)} ${headcount[i]}人`} />
              {m % 120 === 0 && <span className="mt-0.5 text-[8px] text-white/40">{Math.floor(m / 60)}</span>}
            </div>
          ))}
        </div>
      </section>

      {/* 塗るグリッド */}
      <section className="rounded-2xl border border-white/15 bg-white/5 p-2">
        <div className="overflow-x-auto" onPointerUp={() => (painting.current = null)} onPointerLeave={() => (painting.current = null)}>
          <table className="border-separate" style={{ borderSpacing: 0 }}>
            <thead>
              <tr>
                <th className="sticky left-0 z-10 bg-[#201f16] px-2 py-1 text-left text-[10px] text-white/50">人</th>
                {cols.map((m) => <th key={m} className="px-0 py-1 text-[8px] text-white/35" style={{ minWidth: 16 }}>{m % 60 === 0 ? Math.floor((m % 1440) / 60) : ""}</th>)}
                <th className="px-2 text-[10px] text-white/50">時間</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r, ri) => {
                const segs = cellsToSegments(r.cells, CELL);
                const hrs = segs.reduce((a, g) => a + (g.end - g.start), 0) / 60;
                const w = warnByPerson(r.name);
                return (
                  <tr key={r.key}>
                    <td className="sticky left-0 z-10 bg-[#201f16] px-2 py-1 text-[11px] text-white/90">
                      <span className={r.kind === "staff" ? "text-sky-300" : r.kind === "helpin" ? "text-emerald-300" : ""}>{r.name}</span>
                      {r.kind === "staff" && <span className="ml-1 text-[9px] text-white/40">社員</span>}
                      {r.kind === "helpin" && <span className="ml-1 text-[9px] text-white/40">ヘルプ</span>}
                      {w.includes("break") && <span className="ml-1 text-[9px] text-rose-300">休憩?</span>}
                      {w.includes("overlap") && <span className="ml-1 text-[9px] text-amber-300">重なり</span>}
                      <button onClick={() => setRows((rs) => rs.filter((_, i) => i !== ri))} className="ml-1 text-[9px] text-white/30">×</button>
                    </td>
                    {cols.map((m) => {
                      const on = r.cells.includes(m);
                      return (
                        <td key={m} className="p-0">
                          <div
                            onPointerDown={(e) => { if (!props.canEdit) return; e.preventDefault(); painting.current = !on; toggle(ri, m, !on); }}
                            onPointerEnter={() => { if (painting.current != null && props.canEdit) toggle(ri, m, painting.current); }}
                            className={`h-6 border-r border-white/5 ${on ? (r.kind === "staff" ? "bg-sky-400/70" : r.kind === "helpin" ? "bg-emerald-400/70" : "bg-amber-400/70") : "bg-white/[0.03]"} ${m % 60 === 0 ? "border-l border-white/10" : ""}`}
                            style={{ minWidth: 16, touchAction: "none" }}
                          />
                        </td>
                      );
                    })}
                    <td className="px-2 text-right text-[11px] text-white/70">{hrs ? `${hrs}h` : ""}</td>
                  </tr>
                );
              })}
              {rows.length === 0 && <tr><td colSpan={cols.length + 2} className="px-3 py-3 text-center text-sm text-white/45">下で人を足して、マスを塗ってください</td></tr>}
            </tbody>
          </table>
        </div>

        {/* 人を足す */}
        {props.canEdit && (
          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            <select value={addKind} onChange={(e) => { setAddKind(e.target.value as "part"); setAddName(""); }} className="rounded-lg border border-white/15 bg-black/30 px-2 py-1 text-sm text-white">
              <option value="part">アルバイト</option><option value="staff">社員</option><option value="helpin">ヘルプ受入</option>
            </select>
            {addKind === "helpin"
              ? <input value={addName} onChange={(e) => setAddName(e.target.value)} placeholder="ヘルプの名前" className="rounded-lg border border-white/15 bg-black/30 px-2 py-1 text-sm text-white" />
              : <select value={addName} onChange={(e) => setAddName(e.target.value)} className="rounded-lg border border-white/15 bg-black/30 px-2 py-1 text-sm text-white">
                  <option value="">名簿から選ぶ…</option>
                  {props.members.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
                </select>}
            <button onClick={addPerson} className="rounded-lg bg-white/15 px-3 py-1 text-sm font-bold text-white">＋ 足す</button>
            <button onClick={copyPrevWeek} className="rounded-lg border border-white/15 px-3 py-1 text-xs text-white/80">前の週をコピー</button>
          </div>
        )}
      </section>

      {props.canEdit && (
        <div className="flex items-center gap-2">
          <button onClick={save} disabled={busy} className="rounded-xl bg-amber-400 px-5 py-2.5 font-semibold text-black disabled:opacity-50">{busy ? "保存中…" : "保存する"}</button>
          {props.isMas && <Link href={`/labor/setting?s=${props.storeId}`} className="text-sm text-white/60 underline">店の設定</Link>}
          {msg && <span className="text-sm text-amber-300">{msg}</span>}
        </div>
      )}
      <p className="text-[11px] text-white/40">休憩は6時間超で自動（中抜けの空きが足りれば引きません）。深夜（22-5時）は×{s.night_mult}。保存すると全店一覧の人時売上に反映されます。</p>
    </div>
  );
}

function Stat({ label, value, sub, big }: { label: string; value: string; sub?: string; big?: boolean }) {
  return (
    <div className="rounded-xl border border-white/10 bg-black/25 px-3 py-2 text-center">
      <p className="text-[11px] text-white/50">{label}</p>
      <p className={`font-black text-white ${big ? "text-2xl" : "text-lg"}`}>{value}</p>
      {sub && <p className="text-[10px] text-white/45">{sub}</p>}
    </div>
  );
}
