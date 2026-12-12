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

export default function DailyReportForm({ date, items, report, canWrite, editableReason, compact, stores, defaultStoreId, numbers }: Props) {
  const sb = useMemo(() => createClient(), []);
  const improveItem = items.find((i) => i.item_key === "improve");
  const [expanded, setExpanded] = useState(false);
  const shownItems = compact && !expanded ? items.filter((i) => i.item_key === "work" || i.item_key === "good") : items;

  const [quality, setQuality] = useState<number | null>(report?.quality ?? null);
  const [storeId, setStoreId] = useState<string>((report?.store_id ?? defaultStoreId ?? stores[0]?.id ?? "") as string);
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

  async function doSave(submit: boolean, q: number | null, ans: Record<string, string>, store: string) {
    setErr("");
    setSave("saving");
    const { error } = await sb.rpc("save_daily_report", {
      p_report_date: date, p_quality: q, p_answers: ans, p_submit: submit, p_store_id: store || null,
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
  function scheduleAutosave(q: number | null, ans: Record<string, string>, store: string) {
    persistLocal(q, ans);
    if (submitted) return; // 提出後は「直す」を押すまで自動保存しない
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => { void doSave(false, q, ans, store); }, 1200);
  }

  function onQuality(v: number) {
    if (!editing) return;
    setQuality(v); scheduleAutosave(v, answers, storeId);
  }
  function onStore(v: string) {
    setStoreId(v); scheduleAutosave(quality, answers, v);
  }
  function onAnswer(id: string, v: string) {
    const next = { ...answers, [id]: v };
    setAnswers(next); scheduleAutosave(quality, next, storeId);
  }

  const lowNeedsImprove = quality != null && quality <= 2;
  const improveEmpty = improveItem ? !(answers[improveItem.id] ?? "").trim() : false;
  const blockSubmit = quality == null || (lowNeedsImprove && improveEmpty);

  async function onSubmit() {
    if (timer.current) clearTimeout(timer.current);
    const okr = await doSave(true, quality, answers, storeId);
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
      <p className="rounded-xl bg-white/10 px-3 py-3 text-sm text-white/75">
        {editableReason ?? "この日は書けません。"}
      </p>
    );
  }

  const statusBadge = submitted
    ? (onTime === false ? { t: "後から提出", c: "bg-amber-400/20 text-amber-200" } : { t: "提出済み", c: "bg-emerald-400/20 text-emerald-200" })
    : report?.status === "draft"
      ? { t: "下書き", c: "bg-sky-400/20 text-sky-200" }
      : { t: "まだ", c: "bg-white/10 text-white/70" };

  // ---- 提出後の表示（直すで再編集）----
  if (submitted && !editing) {
    return (
      <div className="space-y-2">
        <div className="flex items-center gap-2">
          <span className={`rounded-full px-2 py-0.5 text-[11px] ${statusBadge.c}`}>{statusBadge.t}</span>
          <span className="text-sm text-white/80">営業クオリティ <b className="text-white">{quality}</b></span>
          <button onClick={() => setEditing(true)} className="ml-auto rounded-lg border border-white/20 px-3 py-1 text-xs font-bold text-white hover:bg-white/10">直す</button>
        </div>
        {shownItems.map((it) => (answers[it.id]?.trim() ? (
          <p key={it.id} className="text-sm text-white/80"><span className="text-white/50">{it.label}：</span>{answers[it.id]}</p>
        ) : null))}
        {compact && <Link href="/report" className="inline-block text-xs text-white/55 underline">日報の画面へ</Link>}
      </div>
    );
  }

  // ---- 書く/直すフォーム ----
  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2">
        <span className={`rounded-full px-2 py-0.5 text-[11px] ${statusBadge.c}`}>{statusBadge.t}</span>
        <span className="ml-auto text-[11px] text-white/45">
          {save === "saving" ? "保存中…" : save === "saved" ? "下書き保存しました" : save === "error" ? "保存できませんでした" : ""}
        </span>
      </div>

      {/* 営業クオリティ（5段階） */}
      <div>
        <p className="mb-1 text-sm text-white/80">営業クオリティ（5段階）</p>
        <div className="flex gap-1.5">
          {[1, 2, 3, 4, 5].map((v) => (
            <button key={v} type="button" onClick={() => onQuality(v)}
              className={`h-11 flex-1 rounded-xl border text-base font-black transition ${quality === v ? "border-amber-300 bg-amber-400 text-black" : "border-white/15 bg-white/10 text-white hover:bg-white/20"}`}>
              {v}
            </button>
          ))}
        </div>
        {quality != null && <p className="mt-1 text-xs text-white/55">{quality}：{QUALITY_GUIDE[quality]}</p>}
      </div>

      {/* 働いた店舗 */}
      {stores.length > 0 && (
        <label className="block">
          <span className="mb-1 block text-sm text-white/80">働いた店舗</span>
          <select value={storeId} onChange={(e) => onStore(e.target.value)}
            className="min-h-[44px] w-full rounded-xl border border-white/15 bg-white/[0.06] px-3 text-sm text-white outline-none focus:border-white/40">
            {stores.map((s) => <option key={s.id} value={s.id} className="bg-neutral-800">{s.name}</option>)}
          </select>
        </label>
      )}

      {/* マスター・店長：その店の数字（自動表示・手入力しない） */}
      {numbers && (
        <div className="rounded-xl border border-white/12 bg-black/25 p-3">
          <p className="mb-1 text-xs text-white/55">この店の数字（昨日まで・自動）</p>
          <div className="flex flex-wrap gap-x-5 gap-y-1 text-sm text-white/90">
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
            <span className="mb-1 block text-sm text-white/80">
              {it.label}{needHere && <span className="ml-1 text-rose-300">（必須）</span>}
            </span>
            {it.input_type === "text" ? (
              <input value={answers[it.id] ?? ""} onChange={(e) => onAnswer(it.id, e.target.value)}
                className="min-h-[44px] w-full rounded-xl border border-white/15 bg-white/[0.06] px-3 text-sm text-white placeholder-white/30 outline-none focus:border-white/40" />
            ) : (
              <textarea value={answers[it.id] ?? ""} onChange={(e) => onAnswer(it.id, e.target.value)} rows={compact ? 2 : 3} placeholder="（ここに書く）"
                className="w-full rounded-xl border border-white/15 bg-white/[0.06] px-3 py-2 text-sm text-white placeholder-white/30 outline-none focus:border-white/40" />
            )}
          </label>
        );
      })}

      {lowNeedsImprove && improveEmpty && (
        <p className="text-xs text-rose-300">営業クオリティが2以下のときは「改善すること」を書いてください。</p>
      )}
      {err && <p className="text-sm text-rose-300">{err}</p>}

      <div className="flex items-center gap-2">
        <button type="button" onClick={onSubmit} disabled={blockSubmit}
          className="min-h-[48px] flex-1 rounded-xl bg-amber-400 text-base font-black text-black transition hover:bg-amber-300 disabled:opacity-50">
          提出する
        </button>
        {compact && !expanded && items.length > shownItems.length && (
          <button type="button" onClick={() => setExpanded(true)} className="rounded-xl border border-white/15 px-3 py-3 text-xs text-white/80">くわしく</button>
        )}
        {compact && <Link href="/report" className="rounded-xl border border-white/15 px-3 py-3 text-xs text-white/60">画面で</Link>}
      </div>
      {compact && <p className="text-[11px] text-white/40">下書きは自動で保存されます。「くわしく」で全部の項目を書けます。</p>}
    </div>
  );
}
