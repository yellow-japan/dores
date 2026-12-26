"use client";
// PL の入力画面（/store/pl）。紙や PDF の PL を見ながら、パソコンで速く・まちがえずに入れるための画面。
//   ・上：店の選択（入れられる店が2つ以上の人）と月の ◀ ▶。保存していない入力があるときは画面の中で聞く。
//   ・区分ごとにたためる（売上・客数／原価／人件費／販管費／指標）。パソコンは2列、スマホは1列。
//   ・Enter で次の欄へ。カンマは自動。▲・△・- はマイナス。
//   ・下書きは自動で保存（入力が止まって数秒後と、欄を移るとき）。確定はボタン。
//   ・下に計算を固定して出す（原価・粗利益・人件費・販管費計・営業利益・FL・人時売上）＋帳票の営業利益との差。
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { computePl, closeInventoryOf, resolveSales } from "@/lib/pl";
import {
  type PlEntryLoad, LABOR_FIELDS, SGA_FIELDS_BEFORE_UTIL, SGA_FIELDS_AFTER_UTIL, UTIL_SPLIT, PURCHASE_SPLIT, INVENTORY_SPLIT,
  INDICATOR_FIELDS, FIXED_KEYS, parseInput, formatInput, ymLabel, monthShiftYm, VIA_LABEL,
} from "@/lib/pl-entry";
import { savePlLines, copyPlPrevMonth, setPlStatus } from "@/app/(main)/store/actions";
import { Card, Heading, Button, Badge, softCls, cardCls } from "@/components/ui/cream";
import ModalPortal from "@/components/ui/ModalPortal";
import PlPastePanel from "@/components/store/PlForm";

type Mode = "split" | "total";
type StoreOpt = { id: string; name: string; area_name: string };

const yen = (n: number | null | undefined) => (n == null || Number.isNaN(n) ? "—" : `${n < 0 ? "▲" : ""}${Math.abs(Math.round(n)).toLocaleString("ja-JP")}`);
const pct = (r: number | null | undefined) => (r == null || !Number.isFinite(r) ? "—" : `${(Math.round(r * 1000) / 10).toFixed(1)}%`);
const AUTOSAVE_MS = 2500;

export default function PlEntryForm({ load, stores, names, aliases, isMas }: {
  load: PlEntryLoad; stores: StoreOpt[]; names: Record<string, string>; aliases: { alias: string; account_key: string }[]; isMas: boolean;
}) {
  const router = useRouter();
  const storeId = load.store.id;
  const month = load.month;
  const st = load.statement;
  const locked = st?.status === "confirmed";
  const name = (k: string) => names[k] ?? k;

  // ---- はじめの値 ---------------------------------------------------------
  const prevClose = load.prev_exists ? closeInventoryOf(load.prev_lines) : null;
  const firstMonth = prevClose == null; // 前の月の月末在庫が無い＝最初の月（月初在庫を入れる）
  const dailyDays = load.daily.days ?? 0;
  const dailyFull = dailyDays >= load.days_in_month;

  const initial = useMemo(() => {
    const v: Record<string, string> = {};
    const pending: Record<string, string> = {}; // 開いただけでは保存しない（はじめて何か入れたときに一緒に保存）
    for (const [k, l] of Object.entries(load.lines)) v[k] = formatInput(Number(l.amount), 2);
    if (st?.sales_override != null) v.sales_override = formatInput(Number(st.sales_override));
    if (st?.guests_override != null) v.guests_override = formatInput(Number(st.guests_override));
    // 固定費：今の月に無ければ前の月の値を入れておく
    if (!locked) for (const k of FIXED_KEYS) if (v[k] == null && load.prev_lines[k] != null) { v[k] = formatInput(Number(load.prev_lines[k])); pending[k] = v[k]; }
    // 2か月目からは月初在庫を前の月から出す（入れてあった値は消す）
    if (!locked && !firstMonth && v.open_inventory != null) { delete v.open_inventory; pending.open_inventory = ""; }
    return { v, pending };
  }, [load, st, locked, firstMonth]);

  const [vals, setVals] = useState<Record<string, string>>(initial.v);
  const [saved, setSaved] = useState<Record<string, string>>(() => {
    const s = { ...initial.v };
    for (const k of Object.keys(initial.pending)) { if (initial.pending[k] === "") s[k] = "__had__"; else delete s[k]; }
    return s;
  });
  const [salesManual, setSalesManual] = useState(st?.sales_source === "manual");
  const [savedSalesManual, setSavedSalesManual] = useState(st?.sales_source === "manual");
  const [purchaseMode, setPurchaseMode] = useState<Mode>(load.lines.purchase && !load.lines.food_purchase && !load.lines.drink_purchase ? "total" : "split");
  const [invMode, setInvMode] = useState<Mode>(load.lines.close_inventory && !load.lines.food_inventory && !load.lines.drink_inventory ? "total" : "split");
  const [utilMode, setUtilMode] = useState<Mode>(load.lines.utilities && !UTIL_SPLIT.some((k) => load.lines[k]) ? "total" : "split");
  const [touched, setTouched] = useState(false);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [check, setCheck] = useState(""); // 帳票の営業利益（確かめるだけ・保存しない）
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [tab, setTab] = useState<"manual" | "paste">("manual");
  const [leave, setLeave] = useState<string | null>(null); // 保存していないまま移るときの行き先
  const [negKey, setNegKey] = useState<string | null>(null);
  const [barOpen, setBarOpen] = useState(false); // スマホで下の計算を全部出すか
  const [askCopy, setAskCopy] = useState(false);

  // ---- 変わったもの ---------------------------------------------------------
  const dirtyLines = useCallback(() => {
    const out: { key: string; amount: number | string | null }[] = [];
    const keys = new Set([...Object.keys(vals), ...Object.keys(saved)]);
    for (const k of keys) {
      const now = vals[k] ?? "";
      const was = saved[k] ?? "";
      if (now === was) continue;
      const n = parseInput(now);
      if (n != null && Number.isNaN(n)) continue; // 読めない入力は送らない
      if (n == null && was === "") continue;
      out.push({ key: k, amount: n });
    }
    if (salesManual !== savedSalesManual) out.push({ key: "sales_source", amount: salesManual ? "manual" : "auto" });
    return out;
  }, [vals, saved, salesManual, savedSalesManual]);
  const dirty = !locked && touched && dirtyLines().length > 0;

  const doSave = useCallback(async (): Promise<boolean> => {
    if (locked) return true;
    const lines = dirtyLines();
    if (lines.length === 0) return true;
    setSaving(true);
    const r = await savePlLines(storeId, month, lines);
    setSaving(false);
    if (!r.ok) { setMsg({ ok: false, text: r.error ?? "保存できませんでした" }); return false; }
    const sent = Object.fromEntries(lines.map((l) => [l.key, l]));
    setSaved((prev) => {
      const next = { ...prev };
      for (const k of Object.keys(sent)) { if (k === "sales_source") continue; const v = vals[k] ?? ""; if (v === "") delete next[k]; else next[k] = v; }
      return next;
    });
    setSavedSalesManual(salesManual);
    const t = new Date();
    setMsg({ ok: true, text: `下書きを保存しました（${t.getHours()}:${String(t.getMinutes()).padStart(2, "0")}）` });
    return true;
  }, [dirtyLines, locked, month, salesManual, storeId, vals]);

  // 自動保存（入力が止まって数秒後）
  useEffect(() => {
    if (!dirty) return;
    const t = setTimeout(() => { void doSave(); }, AUTOSAVE_MS);
    return () => clearTimeout(t);
  }, [dirty, doSave]);

  // ブラウザを閉じるとき
  useEffect(() => {
    const h = (e: BeforeUnloadEvent) => { if (dirty) { e.preventDefault(); e.returnValue = ""; } };
    window.addEventListener("beforeunload", h);
    return () => window.removeEventListener("beforeunload", h);
  }, [dirty]);

  function setVal(k: string, v: string) { setTouched(true); setVals((p) => ({ ...p, [k]: v })); }
  function onBlurFmt(k: string) {
    const n = parseInput(vals[k]);
    if (n != null && !Number.isNaN(n)) setVals((p) => ({ ...p, [k]: formatInput(n, 2) }));
    if (dirty) void doSave();
  }

  // ---- モードの切りかえ（合計／分けて）--------------------------------------
  function switchMode(kind: "purchase" | "inv" | "util", to: Mode) {
    const map = { purchase: { split: PURCHASE_SPLIT, total: "purchase" }, inv: { split: INVENTORY_SPLIT, total: "close_inventory" }, util: { split: UTIL_SPLIT, total: "utilities" } }[kind];
    setTouched(true);
    setVals((p) => {
      const next = { ...p };
      if (to === "total") {
        const sum = map.split.reduce((a, k) => a + (parseInput(p[k]) || 0), 0);
        const any = map.split.some((k) => parseInput(p[k]) != null);
        next[map.total] = any ? formatInput(sum, 2) : (p[map.total] ?? "");
        for (const k of map.split) next[k] = "";
      } else {
        next[map.total] = "";
      }
      return next;
    });
    if (kind === "purchase") setPurchaseMode(to); else if (kind === "inv") setInvMode(to); else setUtilMode(to);
  }

  // ---- 計算 ---------------------------------------------------------------
  const numVals = useMemo(() => {
    const o: Record<string, number> = {};
    for (const [k, s] of Object.entries(vals)) { const n = parseInput(s); if (n != null && !Number.isNaN(n)) o[k] = n; }
    return o;
  }, [vals]);
  const resolved = resolveSales(
    { sales: load.daily.sales, guests: load.daily.guests, has: dailyDays > 0 },
    { sales_override: numVals.sales_override ?? null, guests_override: numVals.guests_override ?? null, sales_source: salesManual ? "manual" : null },
  );
  // 総労働時間：入れた値 → 打刻 → シフトの予定（帳票と同じ順）
  const hours = numVals.labor_hours ?? (load.labor.actual_hours || null) ?? (load.labor.plan_hours || null);
  const pl = computePl({
    values: { ...numVals, labor_hours: hours ?? undefined, open_inventory: firstMonth ? numVals.open_inventory : undefined },
    sales: resolved.sales, guests: resolved.guests, prevCloseInventory: prevClose,
  });
  const checkN = parseInput(check);
  const diff = checkN != null && !Number.isNaN(checkN) && pl.operating_profit != null ? pl.operating_profit - checkN : null;

  // ---- 移動（店・月）-------------------------------------------------------
  const hrefFor = (s: string, ym: string) => `/store/pl?s=${s}&m=${ym}`;
  function go(href: string) { if (dirty) setLeave(href); else router.push(href); }
  async function saveAndGo() { const href = leave!; if (await doSave()) { setLeave(null); router.push(href); } }

  // ---- 確定・解除・コピー ----------------------------------------------------
  async function confirmPl() {
    if (!(await doSave())) return;
    setSaving(true);
    const r = await setPlStatus(storeId, month, "confirmed");
    setSaving(false);
    setMsg(r.ok ? { ok: true, text: "確定しました" } : { ok: false, text: r.error ?? "確定できませんでした" });
    if (r.ok) router.refresh();
  }
  async function unconfirm() {
    const r = await setPlStatus(storeId, month, "draft");
    setMsg(r.ok ? { ok: true, text: "確定を解除しました" } : { ok: false, text: r.error ?? "解除できませんでした" });
    if (r.ok) router.refresh();
  }
  async function copyPrev() {
    setAskCopy(false);
    if (!(await doSave())) return;
    setSaving(true);
    const r = await copyPlPrevMonth(storeId, month);
    setSaving(false);
    setMsg(r.ok ? { ok: true, text: `前の月から${r.copied}科目コピーしました` } : { ok: false, text: r.error ?? "コピーできませんでした" });
    if (r.ok) router.refresh();
  }

  // ---- Enter で次の欄へ -----------------------------------------------------
  const formRef = useRef<HTMLDivElement>(null);
  function onKey(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
    e.preventDefault();
    const list = Array.from(formRef.current?.querySelectorAll<HTMLInputElement>("input[data-pl]") ?? []);
    const i = list.indexOf(e.currentTarget);
    const next = list[e.shiftKey ? i - 1 : i + 1];
    if (next) { next.focus(); next.select(); } else e.currentTarget.blur();
  }

  // ---- 部品 ---------------------------------------------------------------
  function numField({ k, label, hint, unit = "円" }: { k: string; label?: string; hint?: React.ReactNode; unit?: string }) {
    const raw = vals[k] ?? "";
    const n = parseInput(raw);
    const bad = n != null && Number.isNaN(n);
    const prevV = load.prev_lines[k];
    const same = FIXED_KEYS.has(k) && prevV != null && n != null && !bad && Number(prevV) === n;
    const via = load.lines[k]?.via;
    return (
      <label className="flex flex-col gap-1">
        <span className="flex flex-wrap items-center gap-1.5 text-sm font-bold text-ink">
          {label ?? name(k)}
          {same && <Badge>前の月と同じ</Badge>}
          {via && via !== "manual" && (saved[k] ?? "") === raw && <span className="text-xs font-normal text-ink-sub">（{VIA_LABEL[via]}）</span>}
        </span>
        <span className="flex items-center gap-1.5">
          <input data-pl={k} value={raw} disabled={locked} inputMode="numeric" enterKeyHint="next" autoComplete="off"
            onChange={(e) => setVal(k, e.target.value)} onBlur={() => onBlurFmt(k)} onKeyDown={onKey}
            onFocus={(e) => { setNegKey(k); e.currentTarget.select(); }}
            className={`min-h-11 w-full min-w-0 rounded-xl border bg-white px-3 text-right text-base tabular-nums text-ink outline-none focus:border-accent disabled:bg-surface-soft ${bad ? "border-danger" : "border-line"}`} />
          <span className="w-6 shrink-0 text-xs text-ink-sub">{unit}</span>
          {negKey === k && !locked && (
            <button type="button" onMouseDown={(e) => e.preventDefault()} aria-label="マイナスにする・もどす"
              onClick={() => { const x = parseInput(raw); if (x != null && !Number.isNaN(x)) setVal(k, formatInput(-x, 2)); else setVal(k, raw.startsWith("-") ? raw.slice(1) : "-" + raw); }}
              className="min-h-11 min-w-11 shrink-0 rounded-xl border border-line bg-surface-soft text-sm font-bold text-ink sm:hidden">±</button>
          )}
        </span>
        {bad && <span className="text-xs text-danger">数字で入れてください</span>}
        {hint && <span className="text-xs text-ink-sub">{hint}</span>}
      </label>
    );
  }
  function modeSwitch({ kind, mode, title, splitLabel, totalLabel }: { kind: "purchase" | "inv" | "util"; mode: Mode; title: string; splitLabel: string; totalLabel: string }) {
    return (
      <div className="flex flex-wrap items-center gap-2 sm:col-span-2">
        <span className="text-sm font-bold text-ink">{title}</span>
        <div className="ml-auto flex min-w-[14em] gap-1 rounded-xl border border-line bg-surface-soft p-1" role="radiogroup" aria-label={title}>
          {(["split", "total"] as Mode[]).map((m) => (
            <button key={m} type="button" role="radio" aria-checked={mode === m} disabled={locked} onClick={() => mode !== m && switchMode(kind, m)}
              className={`min-h-11 flex-1 whitespace-nowrap rounded-[10px] px-3 text-sm font-bold ${mode === m ? "bg-accent text-white" : "text-ink hover:bg-[#F7E3CC]"} disabled:opacity-60`}>
              {m === "split" ? splitLabel : totalLabel}
            </button>
          ))}
        </div>
      </div>
    );
  }
  function section({ title, sum, children }: { title: string; sum?: React.ReactNode; children: React.ReactNode }) {
    const o = open[title] !== false;
    return (
      <Card pad={false}>
        <button type="button" onClick={() => setOpen((p) => ({ ...p, [title]: !o }))} aria-expanded={o}
          className="flex min-h-12 w-full items-center gap-2 px-4 py-2 text-left">
          <span className="font-serif text-lg font-semibold text-ink">{title}</span>
          {sum != null && <span className="ml-auto text-sm tabular-nums text-ink-sub">{sum}</span>}
          <span aria-hidden className={`${sum != null ? "" : "ml-auto"} text-ink-sub`}>{o ? "▾" : "▸"}</span>
        </button>
        {o && <div className="grid grid-cols-1 gap-3 border-t border-line px-4 pb-4 pt-3 sm:grid-cols-2">{children}</div>}
      </Card>
    );
  }

  const statusBadge = st?.status === "confirmed" ? <Badge tone="good">確定</Badge> : st ? <Badge tone="accent">下書き</Badge> : <Badge>未入力</Badge>;
  const storeIdx = stores.findIndex((s) => s.id === storeId);

  return (
    <div className="flex flex-col gap-4" ref={formRef}>
      {/* 上：店と月 */}
      <Card className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <Link href="/pl/entry" onClick={(e) => { if (dirty) { e.preventDefault(); go("/pl/entry"); } }} className="flex min-h-11 items-center text-sm text-ink-sub">‹ 入力状況</Link>
          <span className="ml-auto text-sm text-ink-sub">{saving ? "保存中…" : dirty ? "まだ保存していません" : msg?.ok ? msg.text : ""}</span>
        </div>
        <Heading level={1} right={statusBadge}>PLの入力</Heading>
        <div className="flex flex-wrap items-center gap-2">
          {stores.length > 1 ? (
            <select value={storeId} onChange={(e) => go(hrefFor(e.target.value, month.slice(0, 7)))} aria-label="店"
              className="min-h-11 w-full min-w-0 rounded-xl border border-line bg-white px-3 text-base font-bold text-ink sm:w-auto sm:max-w-xs">
              {stores.map((s) => <option key={s.id} value={s.id}>{s.area_name}・{s.name}</option>)}
            </select>
          ) : <span className="text-base font-bold text-ink">{load.store.name}</span>}
          <div className="flex items-center gap-1">
            <button type="button" className="min-h-11 min-w-11 rounded-xl border border-line bg-surface-soft text-ink" aria-label="前の月" onClick={() => go(hrefFor(storeId, monthShiftYm(month, -1)))}>◀</button>
            <span className="min-w-[7.5em] text-center font-bold text-ink">{ymLabel(month)}</span>
            <button type="button" className="min-h-11 min-w-11 rounded-xl border border-line bg-surface-soft text-ink" aria-label="次の月" onClick={() => go(hrefFor(storeId, monthShiftYm(month, 1)))}>▶</button>
          </div>
          {stores.length > 1 && storeIdx >= 0 && storeIdx < stores.length - 1 && (
            <button type="button" className="min-h-11 rounded-xl border border-line bg-surface-soft px-3 text-sm font-bold text-ink" onClick={() => go(hrefFor(stores[storeIdx + 1].id, month.slice(0, 7)))}>次の店 ›</button>
          )}
        </div>
        <div className="flex flex-wrap gap-2">
          <Link href={`/store/pl/view?s=${storeId}&m=${month.slice(0, 7)}`} className="inline-flex min-h-11 items-center rounded-xl border border-line bg-surface-soft px-3 text-sm font-bold text-ink">帳票を見る</Link>
          {!locked && <Button kind="secondary" onClick={() => setAskCopy(true)} disabled={saving || !load.prev_exists}>前の月をまるごとコピー</Button>}
          {locked && isMas && <Button kind="danger" onClick={unconfirm}>確定を解除（本部）</Button>}
        </div>
        {locked && <p className={`${softCls} m-0 px-3 py-2 text-sm`}>この月は確定しています。直すときは、本部が「確定を解除」してから入れます。</p>}
        {msg && !msg.ok && <p className="m-0 text-sm text-danger">{msg.text}</p>}
        <div className={`${cardCls} flex gap-1 p-1 shadow-none`} role="tablist">
          {(["manual", "paste"] as const).map((t) => (
            <button key={t} type="button" role="tab" aria-selected={tab === t} onClick={() => setTab(t)}
              className={`min-h-11 flex-1 rounded-[10px] text-sm font-bold ${tab === t ? "bg-accent text-white" : "text-ink hover:bg-surface-soft"}`}>
              {t === "manual" ? "手入力" : "Excel貼り付け"}
            </button>
          ))}
        </div>
      </Card>

      {tab === "paste" ? (
        <Card><PlPastePanel storeId={storeId} month={month} aliases={aliases} locked={locked} /></Card>
      ) : (
        <>
          {section({ title: "売上・客数", sum: `売上 ${yen(resolved.sales)}`, children: <>
            {dailyDays === 0 ? (
              <>
                <p className="m-0 text-sm text-ink-sub sm:col-span-2">この月は売上の取り込みがありません。帳票の売上・客数を入れてください。</p>
                {numField({ k: "sales_override", label: "売上（税抜）" })}
                {numField({ k: "guests_override", label: "客数", unit: "人" })}
              </>
            ) : (
              <>
                <div className={`${softCls} flex flex-col gap-1 px-3 py-2 text-sm sm:col-span-2`}>
                  <span>取り込み：売上 <b className="tabular-nums">{yen(load.daily.sales)}</b> 円・客数 <b className="tabular-nums">{yen(load.daily.guests)}</b> 人</span>
                  <span className="text-ink-sub">{dailyFull ? `${load.days_in_month}日分そろっています。` : `${dailyDays}日分だけです（${load.days_in_month}日のうち）。`}</span>
                  {!dailyFull && (
                    <label className="flex min-h-11 items-center gap-2 font-bold text-ink">
                      <input type="checkbox" className="h-5 w-5 accent-[#DB6010]" checked={salesManual} disabled={locked}
                        onChange={(e) => { setTouched(true); setSalesManual(e.target.checked); }} />
                      帳票の売上・客数を使う
                    </label>
                  )}
                </div>
                {salesManual && !dailyFull && (
                  <>
                    {numField({ k: "sales_override", label: "売上（税抜・帳票）" })}
                    {numField({ k: "guests_override", label: "客数（帳票）", unit: "人" })}
                  </>
                )}
              </>
            )}
            {numField({ k: "food_sales", hint: "食材原価率の計算に使います" })}
            {numField({ k: "drink_sales", hint: "ドリンク原価率の計算に使います" })}
          </> })}

          {section({ title: "原価", sum: `原価 ${yen(pl.cost)}`, children: <>
            {firstMonth ? (
              numField({ k: "open_inventory", label: "月初在庫", hint: load.prev_exists ? "前の月に月末在庫が入っていないので、この月は入れます" : "前の月のPLが無いので、この月だけ入れます" })
            ) : (
              <div className={`${softCls} flex flex-col justify-center px-3 py-2 text-sm sm:col-span-2`}>
                <span>月初在庫 <b className="tabular-nums">{yen(prevClose)}</b> 円</span>
                <span className="text-xs text-ink-sub">前の月の月末在庫から自動で出しています</span>
              </div>
            )}
            {modeSwitch({ kind: "purchase", mode: purchaseMode, title: "仕入れ高", splitLabel: "分けて入れる", totalLabel: "合計で入れる" })}
            {purchaseMode === "split" ? PURCHASE_SPLIT.map((k) => <Fragment key={k}>{numField({ k: k })}</Fragment>) : numField({ k: "purchase", label: "仕入れ高（合計）" })}
            {modeSwitch({ kind: "inv", mode: invMode, title: "月末在庫", splitLabel: "分けて入れる", totalLabel: "合計で入れる" })}
            {invMode === "split" ? INVENTORY_SPLIT.map((k) => <Fragment key={k}>{numField({ k: k, label: `${name(k)}（月末）` })}</Fragment>) : numField({ k: "close_inventory", label: "月末在庫（合計）" })}
          </> })}

          {section({ title: "人件費", sum: `人件費 ${yen(pl.labor_cost)}`, children: <>
            {LABOR_FIELDS.map((k) => <Fragment key={k}>{numField({ k: k, hint: k === "help_adjust" ? "ほかの店へのヘルプはマイナスで入れます" : undefined })}</Fragment>)}
          </> })}

          {section({ title: "販管費", sum: `販管費計 ${yen(pl.sga_total)}`, children: <>
            {SGA_FIELDS_BEFORE_UTIL.map((k) => <Fragment key={k}>{numField({ k: k })}</Fragment>)}
            {modeSwitch({ kind: "util", mode: utilMode, title: "電気・ガス・水道", splitLabel: "分けて入れる", totalLabel: "まとめて入れる" })}
            {utilMode === "split" ? UTIL_SPLIT.map((k) => <Fragment key={k}>{numField({ k: k })}</Fragment>) : numField({ k: "utilities", label: "電気・ガス・水道（まとめ）", hint: "帳票では1行で出します" })}
            {SGA_FIELDS_AFTER_UTIL.map((k) => <Fragment key={k}>{numField({ k: k })}</Fragment>)}
          </> })}

          {section({ title: "指標", children: <>
            {INDICATOR_FIELDS.map((k) => (
              <Fragment key={k}>{numField({ k: k, unit: k === "labor_hours" ? "時間" : "日", hint: k === "labor_hours" && (load.labor.actual_hours || load.labor.plan_hours)
                  ? `空のときは ${load.labor.actual_hours ? `打刻 ${formatInput(Number(load.labor.actual_hours), 1)}` : `シフトの予定 ${formatInput(Number(load.labor.plan_hours), 1)}`} 時間を使います` : undefined })}</Fragment>
            ))}
          </> })}

          {load.history.length > 0 && (
            <Card pad={false}>
              <details>
                <summary className="flex min-h-12 cursor-pointer items-center px-4 font-serif text-lg font-semibold text-ink">変更の記録（{load.history.length}件）</summary>
                <ul className="m-0 list-none divide-y divide-line border-t border-line p-0">
                  {load.history.map((h, i) => (
                    <li key={i} className="flex flex-wrap gap-x-2 px-4 py-2 text-sm">
                      <span className="text-ink-sub">{new Date(h.changed_at).toLocaleString("ja-JP", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" })}</span>
                      <span className="font-bold">{h.field === "status" ? "状態" : h.field === "sales_source" ? "売上のとり方" : h.field === "sales_override" ? "売上（帳票）" : h.field === "guests_override" ? "客数（帳票）" : name(h.field)}</span>
                      <span className="tabular-nums">{h.old_text ?? h.new_text ? `${stLabel(h.old_text)} → ${stLabel(h.new_text)}` : `${yen(h.old_value)} → ${yen(h.new_value)}`}</span>
                      <span className="text-ink-sub">{VIA_LABEL[h.created_via] ?? h.created_via}・{h.changed_by_name ?? "—"}</span>
                    </li>
                  ))}
                </ul>
              </details>
            </Card>
          )}

          {!locked && (
            <div className="flex gap-2">
              <Button kind="secondary" className="flex-1" onClick={() => void doSave()} disabled={saving || !dirty}>下書き保存</Button>
              <Button kind="primary" className="flex-1" onClick={confirmPl} disabled={saving}>確定する</Button>
            </div>
          )}

          {/* 下に固定：計算（ドックの上）。スマホは3つだけ出して「くわしく」で全部 */}
          <div aria-hidden className="h-44" />
          <div className="fixed inset-x-0 bottom-[calc(100px+env(safe-area-inset-bottom))] z-10 px-4">
            <div className={`${cardCls} mx-auto max-w-3xl p-3`}>
              <p className={`m-0 mb-1 text-xs ${msg && !msg.ok ? "font-bold text-danger" : "text-ink-sub"}`} aria-live="polite">
                {saving ? "保存中…" : msg && !msg.ok ? msg.text : dirty ? "まだ保存していません（数秒で自動で保存します）" : msg?.ok ? msg.text : locked ? "確定しています" : "入れると自動で下書き保存します"}
              </p>
              <dl className="m-0 grid grid-cols-3 gap-x-3 gap-y-1 text-sm sm:grid-cols-6">
                <Stat label="原価" v={yen(pl.cost)} r={rate(pl.cost, pl.sales)} />
                <Stat label="粗利益" v={yen(pl.gross_profit)} r={rate(pl.gross_profit, pl.sales)} hide={!barOpen} />
                <Stat label="人件費" v={yen(pl.labor_cost)} r={rate(pl.labor_cost, pl.sales)} />
                <Stat label="販管費計" v={yen(pl.sga_total)} r={rate(pl.sga_total, pl.sales)} hide={!barOpen} />
                <Stat label="営業利益" v={yen(pl.operating_profit)} r={rate(pl.operating_profit, pl.sales)} strong />
                <Stat label="FL" v={yen(pl.fl_cost)} r={pct(pl.fl_rate)} hide={!barOpen} />
              </dl>
              <div className={`${barOpen ? "flex" : "hidden sm:flex"} mt-2 flex-wrap items-center gap-x-3 gap-y-1 border-t border-line pt-2 text-sm`}>
                <span className="text-ink-sub">人時売上 <b className="tabular-nums text-ink">{yen(pl.sales_per_hour)}</b></span>
                <label className="ml-auto flex items-center gap-1.5">
                  <span className="text-ink-sub">帳票の営業利益</span>
                  <input value={check} onChange={(e) => setCheck(e.target.value)} inputMode="numeric" placeholder="確かめる（任意）"
                    onBlur={() => { const n = parseInput(check); if (n != null && !Number.isNaN(n)) setCheck(formatInput(n)); }}
                    className="min-h-11 w-36 rounded-xl border border-line bg-white px-2 text-right text-base tabular-nums text-ink outline-none focus:border-accent" />
                </label>
              </div>
              {diff != null && (
                <p className={`m-0 mt-1 text-right text-sm font-bold ${Math.abs(diff) < 1 ? "text-[#4E6B2E]" : "text-danger"}`}>{Math.abs(diff) < 1 ? "帳票の営業利益と一致しています" : `帳票の営業利益とのずれ ${yen(diff)} 円`}</p>
              )}
              <button type="button" onClick={() => setBarOpen((v) => !v)} className="mt-1 min-h-11 w-full text-center text-xs font-bold text-ink-sub sm:hidden">{barOpen ? "たたむ ▾" : "くわしく ▴"}</button>
            </div>
          </div>
        </>
      )}

      {askCopy && (
        <ModalPortal onClose={() => setAskCopy(false)}>
          <div className="flex flex-col gap-3 p-1">
            <p className="m-0 font-bold text-ink">前の月の科目を、この月にコピーしますか？</p>
            <p className="m-0 text-sm text-ink-sub">売上・客数・在庫・営業日数・労働時間はコピーしません。この月に入れてある科目は、前の月の値になります。</p>
            <Button kind="primary" onClick={copyPrev} disabled={saving}>コピーする</Button>
            <Button kind="secondary" onClick={() => setAskCopy(false)}>やめる</Button>
          </div>
        </ModalPortal>
      )}
      {leave && (
        <ModalPortal onClose={() => setLeave(null)}>
          <div className="flex flex-col gap-3 p-1">
            <p className="m-0 font-bold text-ink">まだ保存していない入力があります。保存しますか？</p>
            <Button kind="primary" onClick={saveAndGo} disabled={saving}>保存して移る</Button>
            <Button kind="secondary" onClick={() => { const h = leave; setLeave(null); setTouched(false); router.push(h); }}>保存しないで移る</Button>
            <Button kind="secondary" onClick={() => setLeave(null)}>やめる</Button>
          </div>
        </ModalPortal>
      )}
    </div>
  );
}

function rate(v: number | null | undefined, sales: number | null | undefined) { return v == null || !sales ? "—" : pct(v / sales); }
function stLabel(s: string | null) { return s === "confirmed" ? "確定" : s === "draft" ? "下書き" : s === "manual" ? "帳票" : s === "auto" ? "取り込み" : "—"; }
function Stat({ label, v, r, strong, hide }: { label: string; v: string; r: string; strong?: boolean; hide?: boolean }) {
  return (
    <div className={`${hide ? "hidden sm:flex" : "flex"} min-w-0 flex-col`}>
      <dt className="text-xs text-ink-sub">{label}</dt>
      <dd className={`m-0 truncate tabular-nums ${strong ? "font-bold text-accent-strong" : "text-ink"}`}>{v}<span className="ml-1 text-xs text-ink-sub">{r}</span></dd>
    </div>
  );
}
