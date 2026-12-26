"use client";

import { useState } from "react";
import { sendBroadcastTest } from "@/app/(main)/notifications/actions";

type Store = { id: string; name: string };
type Person = { id: string; name: string };
type Result = { total: number; delivered: number; failed: number; notAllowed: string[] };

// 本部の「テスト通知を送る」：相手を選べる（全員／店ごと／人を選ぶ）。アルバイトは対象外。
export default function NotifBroadcastTest({ stores, people }: { stores: Store[]; people: Person[] }) {
  const [kind, setKind] = useState<"all" | "store" | "people">("all");
  const [storeId, setStoreId] = useState<string>(stores[0]?.id ?? "");
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [result, setResult] = useState<Result | null>(null);

  const toggle = (id: string) =>
    setPicked((cur) => { const n = new Set(cur); n.has(id) ? n.delete(id) : n.add(id); return n; });

  async function send() {
    setBusy(true); setErr(""); setResult(null);
    const res = await sendBroadcastTest({
      kind,
      storeId: kind === "store" ? storeId : null,
      personIds: kind === "people" ? [...picked] : [],
    });
    setBusy(false);
    if (!res.ok) { setErr(res.error); return; }
    setResult({ total: res.total, delivered: res.delivered, failed: res.failed, notAllowed: res.notAllowed });
  }

  const radio = "flex items-center gap-2 rounded-xl border px-3 py-2 text-sm cursor-pointer";
  const canSend = kind !== "store" ? true : !!storeId;
  const canSendPeople = kind !== "people" ? true : picked.size > 0;

  return (
    <div className="space-y-3">
      <p className="text-sm text-ink-sub">テストの通知を、選んだ相手に送れます。アルバイトは対象になりません。</p>

      {/* 相手の選び方 */}
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
        <label className={`${radio} ${kind === "all" ? "border-line bg-surface-soft text-ink" : "border-line text-ink-sub"}`}>
          <input type="radio" name="tgt" checked={kind === "all"} onChange={() => setKind("all")} /> 全員
        </label>
        <label className={`${radio} ${kind === "store" ? "border-line bg-surface-soft text-ink" : "border-line text-ink-sub"}`}>
          <input type="radio" name="tgt" checked={kind === "store"} onChange={() => setKind("store")} /> 店ごと
        </label>
        <label className={`${radio} ${kind === "people" ? "border-line bg-surface-soft text-ink" : "border-line text-ink-sub"}`}>
          <input type="radio" name="tgt" checked={kind === "people"} onChange={() => setKind("people")} /> 人を選ぶ
        </label>
      </div>

      {/* 店ごと */}
      {kind === "store" && (
        <select value={storeId} onChange={(e) => setStoreId(e.target.value)} className="w-full rounded-lg border border-line bg-surface px-3 py-2 text-sm text-ink">
          {stores.length === 0 && <option value="">店舗がありません</option>}
          {stores.map((s) => <option key={s.id} value={s.id} className="bg-surface-soft">{s.name}</option>)}
        </select>
      )}

      {/* 人を選ぶ */}
      {kind === "people" && (
        <div className="max-h-60 space-y-1 overflow-y-auto rounded-xl border border-line p-2">
          {people.length === 0 && <p className="px-2 py-1 text-sm text-ink-sub">対象の人がいません。</p>}
          {people.map((p) => (
            <label key={p.id} className="flex items-center gap-2 rounded-lg px-2 py-1.5 text-sm text-ink hover:bg-[#F7E3CC]">
              <input type="checkbox" checked={picked.has(p.id)} onChange={() => toggle(p.id)} className="h-4 w-4" />
              {p.name}
            </label>
          ))}
          {people.length > 0 && <p className="px-2 pt-1 text-[11px] text-ink-sub">選択中：{picked.size}人</p>}
        </div>
      )}

      <button
        onClick={send}
        disabled={busy || !canSend || !canSendPeople}
        className="rounded-xl bg-accent px-4 py-2 text-sm font-black text-white hover:bg-accent-strong disabled:opacity-50"
      >
        {busy ? "送信中…" : "テスト通知を送る"}
      </button>

      {err && <p className="text-sm text-danger">{err}</p>}

      {/* 結果 */}
      {result && (
        <div className="space-y-2 rounded-xl border border-line bg-surface p-3 text-sm">
          <div className="flex flex-wrap gap-x-5 gap-y-1">
            <span className="text-[#4E6B2E]">届けた：<b>{result.delivered}</b>人</span>
            <span className="text-ink-sub">送れなかった：<b>{result.failed}</b>人</span>
            <span className="text-ink-sub">対象：{result.total}人</span>
          </div>
          <div>
            <p className="text-ink-sub">通知を許可していない人（{result.notAllowed.length}人）</p>
            {result.notAllowed.length === 0 ? (
              <p className="mt-0.5 text-ink-sub">なし（全員が許可済み）</p>
            ) : (
              <p className="mt-0.5 text-ink">{result.notAllowed.join("、")}</p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
