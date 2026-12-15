"use client";
import { useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { createClient } from "@/lib/supabase/client";
import { computeLabor, cellsToSegments, hhmm, parseRakushifuDay, type LaborLine, type LaborSetting, type ParsedShift } from "@/lib/labor";
import { saveLaborPlan } from "@/app/(main)/labor/actions";
import { panel, seg } from "@/components/ui/surface";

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
  const [pasteOpen, setPasteOpen] = useState(false);
  const [pasteText, setPasteText] = useState("");
  const [parsed, setParsed] = useState<ParsedShift[] | null>(null);
  const [mapName, setMapName] = useState<Record<string, string>>({}); // displayName -> personId | 'helpin' | ''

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
    const uid = () => Math.random().toString(36).slice(2);
    // ヘルプ受入：名前が無くても足せる（「（名前なし）」で追加）
    if (addKind === "helpin") {
      const nm = addName.trim() || "（名前なし）";
      setRows((rs) => [...rs, { key: "h:" + uid(), name: nm, kind: "helpin", personId: null, cells: [] }]);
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
  async function doParse() {
    const ps = parseRakushifuDay(pasteText);
    // 保存済みの名寄せ＋名簿の近い名前で初期割当
    const { data: maps } = await sb.from("labor_name_map").select("display_name, person_id");
    const stored = new Map((maps ?? []).map((m: { display_name: string; person_id: string | null }) => [m.display_name, m.person_id]));
    const norm = (s: string) => s.replace(/[\s　]+/g, "");
    const mm: Record<string, string> = {};
    for (const p of ps) {
      if (stored.has(p.name)) mm[p.name] = (stored.get(p.name) as string) ?? "helpin";
      else { const hit = props.members.find((x) => norm(x.name) === norm(p.name) || norm(x.name).includes(norm(p.name))); mm[p.name] = hit ? hit.id : ""; }
    }
    setParsed(ps); setMapName(mm);
  }
  async function applyPaste() {
    if (!parsed) return;
    const newRows: Row[] = [];
    for (const p of parsed) {
      const sel = mapName[p.name];
      const kind: Row["kind"] = sel === "helpin" ? "helpin" : "part";
      const member = sel && sel !== "helpin" ? props.members.find((x) => x.id === sel) : null;
      const cells: number[] = [];
      for (const seg of p.segments) for (let m = Math.round(seg.start / CELL) * CELL; m < seg.end; m += CELL) cells.push(m);
      newRows.push({ key: (member?.id ?? p.name) + ":" + kind + Math.random(), name: member?.name ?? p.name, kind, personId: member?.id ?? null, cells });
      // 名寄せを覚える
      if (sel && sel !== "helpin") await sb.rpc("set_labor_name_map", { p_display: p.name, p_person: sel });
    }
    setRows(newRows); setPasteOpen(false); setParsed(null); setPasteText("");
    setMsg("らくしふを読み取りました（上書きになります。保存で確定）");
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
      <section className={`${panel} p-3`}>
        <div className="flex flex-wrap items-center gap-2">
          <label className="text-sm text-white">日付 <input type="date" value={date} onChange={(e) => changeDate(e.target.value)} className="rounded-lg border border-white/25 bg-black/45 px-2 py-1 text-white" /></label>
          <span className="text-xs text-white/75">{weekendOrHoliday ? "土日祝" : "平日"}の時給で計算</span>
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
          <Stat label="人件費" value={yen(calc.laborCost)} sub={`社員 ${yen(calc.staffCost)}／バイト ${yen(calc.partCost)}`} />
          <Stat label="人件費率" value={laborRate != null ? `${Math.round(laborRate * 100)}%` : "—"} />
        </div>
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
          <span className="text-white/70">マスを押す／なぞると塗れます</span>
        </div>
        <div className="overflow-x-auto" onPointerUp={() => (painting.current = null)} onPointerLeave={() => (painting.current = null)}>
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
                const w = warnByPerson(r.name);
                return (
                  <tr key={r.key}>
                    <td className="sticky left-0 z-10 bg-neutral-900 px-2 py-1 text-xs text-white">
                      <span className={r.kind === "staff" ? "text-sky-300" : r.kind === "helpin" ? "text-emerald-300" : ""}>{r.name}</span>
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
                            onPointerDown={(e) => { if (!props.canEdit) return; e.preventDefault(); painting.current = !on; toggle(ri, m, !on); }}
                            onPointerEnter={() => { if (painting.current != null && props.canEdit) toggle(ri, m, painting.current); }}
                            className={`h-6 border-r border-white/10 ${on ? (r.kind === "staff" ? "bg-sky-400" : r.kind === "helpin" ? "bg-emerald-400" : "bg-amber-400") : "bg-white/[0.05]"} ${m % 60 === 0 ? "border-l border-white/25" : ""}`}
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
              <option value="part">アルバイト</option><option value="staff">社員</option><option value="helpin">ヘルプ受入</option>
            </select>
            {addKind === "helpin"
              ? <input value={addName} onChange={(e) => setAddName(e.target.value)} placeholder="ヘルプの名前（無くてもOK）" className="rounded-lg border border-white/25 bg-black/45 px-2 py-1 text-sm text-white" />
              : <select value={addName} onChange={(e) => setAddName(e.target.value)} className="rounded-lg border border-white/15 bg-black/30 px-2 py-1 text-sm text-white">
                  <option value="">名簿から選ぶ…（選ばなくてもOK）</option>
                  {props.members.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
                </select>}
            <button onClick={addPerson} className="rounded-lg bg-white/15 px-3 py-1 text-sm font-bold text-white">＋ 足す</button>
            <button onClick={copyPrevWeek} className="rounded-lg border border-white/15 px-3 py-1 text-xs text-white/80">前の週をコピー</button>
            <button onClick={() => { setPasteOpen(true); setParsed(null); setPasteText(""); }} className="rounded-lg border border-white/15 px-3 py-1 text-xs text-white/80">らくしふから貼り付け</button>
          </div>
        )}
      </section>

      {/* らくしふ貼り付け */}
      {pasteOpen && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center overflow-y-auto p-4" onClick={() => setPasteOpen(false)}>
          <div className="absolute inset-0 bg-black/60" />
          <div className="relative my-auto max-h-[calc(100dvh-2rem)] w-full max-w-md overflow-y-auto rounded-2xl border border-white/15 bg-neutral-900 p-4" onClick={(e) => e.stopPropagation()}>
            <h3 className="text-base font-bold text-white">らくしふから貼り付け（{date} の分）</h3>
            {!parsed ? (
              <>
                <p className="mt-1 text-xs text-white/75">らくしふ「Excel出力」の表をコピーして貼り付け → 読み取る。各行の名前と時間（10:00-18:00・中抜けは複数）を読み取ります。貼り付けた文章は保存しません。</p>
                <textarea value={pasteText} onChange={(e) => setPasteText(e.target.value)} rows={8} placeholder="ここに貼り付け" className="mt-2 w-full rounded-lg border border-white/15 bg-black/30 px-2 py-2 text-xs text-white" />
                <div className="mt-2 flex justify-end gap-2">
                  <button onClick={() => setPasteOpen(false)} className="rounded-lg border border-white/15 px-3 py-1.5 text-sm text-white/80">やめる</button>
                  <button onClick={doParse} disabled={!pasteText.trim()} className="rounded-lg bg-amber-400 px-3 py-1.5 text-sm font-bold text-black disabled:opacity-50">読み取る</button>
                </div>
              </>
            ) : (
              <>
                <p className="mt-1 text-xs text-white/75">名前の対応を確認してください（覚えます）。ヘルプ受入は「ヘルプ」。</p>
                <ul className="mt-2 max-h-[40vh] space-y-1.5 overflow-y-auto">
                  {parsed.map((p) => (
                    <li key={p.name} className="flex items-center justify-between gap-2">
                      <span className="min-w-0 flex-1 truncate text-sm text-white/85">{p.name} <span className="text-xs text-white/65">{p.segments.map((s) => `${hhmm(s.start % 1440)}-${hhmm(s.end % 1440)}`).join(" ")}</span></span>
                      <select value={mapName[p.name] ?? ""} onChange={(e) => setMapName({ ...mapName, [p.name]: e.target.value })} className="shrink-0 rounded-lg border border-white/15 bg-black/30 px-2 py-1 text-xs text-white">
                        <option value="">選ぶ…</option>
                        <option value="helpin">ヘルプ受入</option>
                        {props.members.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
                      </select>
                    </li>
                  ))}
                </ul>
                <p className="mt-2 text-xs text-amber-200/80">取り込むと、この日のシフトは上書きになります。</p>
                <div className="mt-2 flex justify-end gap-2">
                  <button onClick={() => setParsed(null)} className="rounded-lg border border-white/15 px-3 py-1.5 text-sm text-white/80">もどる</button>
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
