"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { createClient } from "@/lib/supabase/client";
import { QUALITY_GUIDE, type DailyItem, type DailyReport } from "@/lib/daily-report";

type Props = {
  date: string;
  items: DailyItem[];
  report: DailyReport;
  canWrite: boolean;      // 社員 かつ 窓の中（書ける日）
  editableReason?: string; // 書けない理由（窓の外・休み など）
  compact?: boolean;      // ホームの「今日の日報」用（簡易）
  stores: { id: string; name: string }[]; // 働いた店舗の選択肢
  defaultStoreId?: string | null;          // 初期値（所属店）
  numbers?: { sales: number | null; budgetRate: number | null; laborRate: number | null } | null; // マスター・店長：自動表示（手入力しない）
};

const DRAFT_PREFIX = "dores_dr_draft_";
// 働いた場所：店（いくつでも・所属以外も）とオフィス
type Place = { ids: string[]; office: boolean };

export default function DailyReportForm({ date, items, report, canWrite, editableReason, compact, stores, defaultStoreId, numbers }: Props) {
  const sb = useMemo(() => createClient(), []);
  const improveItem = items.find((i) => i.item_key === "improve");
  const [expanded, setExpanded] = useState(false);
  const shownItems = compact && !expanded ? items.filter((i) => i.item_key === "work" || i.item_key === "good") : items;

  const [quality, setQuality] = useState<number | null>(report?.quality ?? null);
  const [place, setPlace] = useState<Place>(() => {
    if (report && ((report.worked_store_ids?.length ?? 0) > 0 || report.worked_office)) return { ids: report.worked_store_ids ?? [], office: !!report.worked_office };
    const first = report?.store_id ?? defaultStoreId ?? stores[0]?.id ?? "";
    return { ids: first ? [first] : [], office: false };
  });
  const [answers, setAnswers] = useState<Record<string, string>>(report?.answers ?? {});
  const [submitted, setSubmitted] = useState(report?.status === "submitted");
  const [onTime, setOnTime] = useState<boolean | null>(report?.on_time ?? null);
  const [editing, setEditing] = useState(!report || report.status !== "submitted");
  const [save, setSave] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const [err, setErr] = useState("");
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // 通信が切れても失わないよう、変更はローカルにも残す
  const key = DRAFT_PREFIX + date;
  useEffect(() => {
    if (submitted) return;
    try {
      const raw = localStorage.getItem(key);
      if (raw) {
        const d = JSON.parse(raw);
        if (d && typeof d === "object") {
          // localStorage はマウント後にしか読めない（通信が切れても失わないため）
          // eslint-disable-next-line react-hooks/set-state-in-effect
          if (d.quality != null) setQuality(d.quality);
          if (d.answers) setAnswers((a) => ({ ...a, ...d.answers }));
        }
      }
    } catch { /* ok */ }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function persistLocal(q: number | null, ans: Record<string, string>) {
    try { localStorage.setItem(key, JSON.stringify({ quality: q, answers: ans })); } catch { /* ok */ }
  }

  async function doSave(submit: boolean, q: number | null, ans: Record<string, string>, pl: Place) {
    setErr("");
    setSave("saving");
    const { error } = await sb.rpc("save_daily_report", {
      p_report_date: date, p_quality: q, p_answers: ans, p_submit: submit, p_store_id: null, p_store_ids: pl.ids, p_office: pl.office,
    });
    if (error) {
      setSave("error");
      setErr(error.message.replace(/^.*:\s*/, "") || "保存できませんでした。");
      return false;
    }
    setSave("saved");
    if (!submit) { try { localStorage.removeItem(key); } catch { /* ok */ } }
    return true;
  }

  // 下書きの自動保存（変更の1.2秒後）
  function scheduleAutosave(q: number | null, ans: Record<string, string>, pl: Place) {
    persistLocal(q, ans);
    if (submitted) return; // 提出後は「直す」を押すまで自動保存しない
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => { void doSave(false, q, ans, pl); }, 1200);
  }

  function onQuality(v: number) {
    if (!editing) return;
    setQuality(v); scheduleAutosave(v, answers, place);
  }
  function onPlace(next: Place) {
    setPlace(next); scheduleAutosave(quality, answers, next);
  }
  function onAnswer(id: string, v: string) {
    const next = { ...answers, [id]: v };
    setAnswers(next); scheduleAutosave(quality, next, place);
  }

  const lowNeedsImprove = quality != null && quality <= 2;
  const improveEmpty = improveItem ? !(answers[improveItem.id] ?? "").trim() : false;
  const blockSubmit = quality == null || (lowNeedsImprove && improveEmpty);

  async function onSubmit() {
    if (timer.current) clearTimeout(timer.current);
    const okr = await doSave(true, quality, answers, place);
    if (okr) {
      setSubmitted(true); setEditing(false);
      try { localStorage.removeItem(key); } catch { /* ok */ }
      // on_time は初回提出のみサーバーで確定。簡易に「今日なら期限内」とみなして表示（正は再読込で反映）
      setOnTime((prev) => prev ?? true);
    }
  }

  // ---- 書けない日（窓の外・休み）----
  if (!canWrite) {
    return (
      <p className="rounded-xl bg-surface-soft px-3 py-3 text-sm text-ink-sub">
        {editableReason ?? "この日は書けません。"}
      </p>
    );
  }

  const statusBadge = submitted
    ? (onTime === false ? { t: "後から提出", c: "bg-surface-soft text-accent-strong" } : { t: "提出済み", c: "bg-[#E6EDDC] text-[#4E6B2E]" })
    : report?.status === "draft"
      ? { t: "下書き", c: "bg-[#E3ECF5] text-[#2F5D8A]" }
      : { t: "まだ", c: "bg-surface-soft text-ink-sub" };

  // ---- 提出後の表示（直すで再編集）----
  if (submitted && !editing) {
    return (
      <div className="space-y-2">
        <div className="flex items-center gap-2">
          <span className={`rounded-full px-2 py-0.5 text-[11px] ${statusBadge.c}`}>{statusBadge.t}</span>
          <span className="text-sm text-ink">営業クオリティ <b className="text-ink">{quality}</b></span>
          <button onClick={() => setEditing(true)} className="ml-auto rounded-lg border border-line px-3 py-1 text-xs font-bold text-ink hover:bg-[#F7E3CC]">直す</button>
        </div>
        {shownItems.map((it) => (answers[it.id]?.trim() ? (
          <p key={it.id} className="text-sm text-ink"><span className="text-ink-sub">{it.label}：</span>{answers[it.id]}</p>
        ) : null))}
        {compact && <Link href="/report" className="inline-block text-xs text-ink-sub underline">日報の画面へ</Link>}
      </div>
    );
  }

  // ---- 書く/直すフォーム ----
  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2">
        <span className={`rounded-full px-2 py-0.5 text-[11px] ${statusBadge.c}`}>{statusBadge.t}</span>
        <span className="ml-auto text-[11px] text-ink-sub">
          {save === "saving" ? "保存中…" : save === "saved" ? "下書き保存しました" : save === "error" ? "保存できませんでした" : ""}
        </span>
      </div>

      {/* 営業クオリティ（5段階） */}
      <div>
        <p className="mb-1 text-sm text-ink">営業クオリティ（5段階）</p>
        <div className="flex gap-1.5">
          {[1, 2, 3, 4, 5].map((v) => (
            <button key={v} type="button" onClick={() => onQuality(v)}
              className={`h-11 flex-1 rounded-xl border text-base font-black transition ${quality === v ? "border-accent/40 bg-accent text-white" : "border-line bg-surface-soft text-ink hover:bg-[#F7E3CC]"}`}>
              {v}
            </button>
          ))}
        </div>
        {quality != null && <p className="mt-1 text-xs text-ink-sub">{quality}：{QUALITY_GUIDE[quality]}</p>}
      </div>

      {/* 働いた場所（所属以外の店・オフィス・1日に複数もえらべる） */}
      {stores.length > 0 && (
        <div>
          <span className="mb-1 block text-sm text-ink">働いた場所<span className="ml-1 text-xs text-ink-sub">（いくつでも）</span></span>
          <div className="flex flex-wrap gap-1.5">
            {place.ids.map((id) => (
              <button key={id} type="button" disabled={!editing} onClick={() => onPlace({ ...place, ids: place.ids.filter((x) => x !== id) })}
                aria-label={`${stores.find((s) => s.id === id)?.name ?? "店"}を外す`}
                className="inline-flex min-h-11 items-center gap-1 rounded-full border border-accent bg-accent px-3 text-sm font-bold text-white disabled:opacity-60">
                {stores.find((s) => s.id === id)?.name ?? "店"}<span aria-hidden>×</span>
              </button>
            ))}
            <button type="button" disabled={!editing} aria-pressed={place.office} onClick={() => onPlace({ ...place, office: !place.office })}
              className={`inline-flex min-h-11 items-center rounded-full border px-3 text-sm font-bold disabled:opacity-60 ${place.office ? "border-accent bg-accent text-white" : "border-line bg-surface-soft text-ink"}`}>
              {place.office ? "オフィス ×" : "＋ オフィス"}
            </button>
          </div>
          {stores.some((s) => !place.ids.includes(s.id)) && (
            <select value="" disabled={!editing} onChange={(e) => { if (e.target.value) onPlace({ ...place, ids: [...place.ids, e.target.value] }); }}
              aria-label="店を足す"
              className="mt-1.5 min-h-11 w-full rounded-xl border border-line bg-white px-3 text-sm text-ink outline-none focus:border-accent">
              <option value="">＋ 店を足す（ヘルプ・掛け持ちなど）</option>
              {stores.filter((s) => !place.ids.includes(s.id)).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          )}
          {place.ids.length === 0 && !place.office && <p className="mt-1 text-xs text-ink-sub">何も選ばないと、所属の店になります。</p>}
        </div>
      )}

      {/* マスター・店長：その店の数字（自動表示・手入力しない） */}
      {numbers && (
        <div className="rounded-xl border border-line bg-surface p-3">
          <p className="mb-1 text-xs text-ink-sub">この店の数字（昨日まで・自動）</p>
          <div className="flex flex-wrap gap-x-5 gap-y-1 text-sm text-ink">
            <span>売上 <b>{numbers.sales != null ? "¥" + Math.round(numbers.sales).toLocaleString() : "—"}</b></span>
            <span>予算比 <b>{numbers.budgetRate != null ? Math.round(numbers.budgetRate * 100) + "%" : "—"}</b></span>
            <span>人件費率 <b>{numbers.laborRate != null ? Math.round(numbers.laborRate * 100) + "%" : "—"}</b></span>
          </div>
        </div>
      )}

      {/* 項目 */}
      {shownItems.map((it) => {
        const needHere = it.required_if_low && lowNeedsImprove;
        return (
          <label key={it.id} className="block">
            <span className="mb-1 block text-sm text-ink">
              {it.label}{needHere && <span className="ml-1 text-danger">（必須）</span>}
            </span>
            {it.input_type === "text" ? (
              <input value={answers[it.id] ?? ""} onChange={(e) => onAnswer(it.id, e.target.value)}
                className="min-h-[44px] w-full rounded-xl border border-line bg-white/[0.06] px-3 text-sm text-ink placeholder:text-ink-sub/70 outline-none focus:border-line" />
            ) : (
              <textarea value={answers[it.id] ?? ""} onChange={(e) => onAnswer(it.id, e.target.value)} rows={compact ? 2 : 3} placeholder="（ここに書く）"
                className="w-full rounded-xl border border-line bg-white/[0.06] px-3 py-2 text-sm text-ink placeholder:text-ink-sub/70 outline-none focus:border-line" />
            )}
          </label>
        );
      })}

      {lowNeedsImprove && improveEmpty && (
        <p className="text-xs text-danger">営業クオリティが2以下のときは「改善すること」を書いてください。</p>
      )}
      {err && <p className="text-sm text-danger">{err}</p>}

      <div className="flex items-center gap-2">
        <button type="button" onClick={onSubmit} disabled={blockSubmit}
          className="min-h-[48px] flex-1 rounded-xl bg-accent text-base font-black text-white transition hover:bg-accent-strong disabled:opacity-50">
          提出する
        </button>
        {compact && !expanded && items.length > shownItems.length && (
          <button type="button" onClick={() => setExpanded(true)} className="rounded-xl border border-line px-3 py-3 text-xs text-ink">くわしく</button>
        )}
        {compact && <Link href="/report" className="rounded-xl border border-line px-3 py-3 text-xs text-ink-sub">画面で</Link>}
      </div>
      {compact && <p className="text-[11px] text-ink-sub">下書きは自動で保存されます。「くわしく」で全部の項目を書けます。</p>}
    </div>
  );
}
