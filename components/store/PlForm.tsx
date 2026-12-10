"use client";
import { Fragment, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { PL_ACCOUNTS, parsePlPaste, pasteValuesToSave, computePl } from "@/lib/pl";
import { savePlPaste, savePlManual, setPlStatus } from "@/app/(main)/store/actions";
import StoreBg from "@/components/store/StoreBg";

const yen = (n: number | null | undefined) => (n == null ? "—" : Math.round(n).toLocaleString("ja-JP"));

export default function PlForm(props: {
  storeId: string; storeName: string; month: string;
  initialValues: Record<string, number>; status: "draft" | "confirmed" | null; isMas: boolean;
}) {
  const router = useRouter();
  const [mode, setMode] = useState<"paste" | "manual">("paste");
  const [raw, setRaw] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [values, setValues] = useState<Record<string, string>>(() => {
    const v: Record<string, string> = {};
    for (const [k, n] of Object.entries(props.initialValues)) v[k] = String(n);
    return v;
  });

  // 貼り付けプレビュー（クライアントで解析）
  const preview = useMemo(() => {
    if (!raw.trim()) return null;
    const parsed = parsePlPaste(raw);
    const toSave = pasteValuesToSave(parsed.matched);
    const vals: Record<string, number> = {};
    for (const { key, amount } of toSave) vals[key] = amount;
    const computed = computePl({ values: vals, sales: parsed.matched["sales"] ?? null, guests: parsed.matched["guests"] ?? null });
    return { parsed, computed };
  }, [raw]);

  async function doPaste(status: "draft" | "confirmed") {
    setBusy(true); setMsg(null);
    const r = await savePlPaste(props.storeId, props.month, raw, status);
    setBusy(false);
    setMsg(r.ok ? `保存しました（科目${r.matched}件${r.unmatched.length ? "・未対応" + r.unmatched.length : ""}）` : r.error ?? "保存に失敗しました");
    if (r.ok) router.refresh();
  }
  async function doManual(status: "draft" | "confirmed") {
    setBusy(true); setMsg(null);
    const lines = PL_ACCOUNTS.filter((a) => a.input_type === "manual" || a.input_type === "fixed")
      .map((a) => ({ key: a.key, amount: values[a.key]?.trim() ? Number(values[a.key].replace(/,/g, "")) : null }))
      .filter((l) => l.amount != null);
    const r = await savePlManual(props.storeId, props.month, lines, status);
    setBusy(false);
    setMsg(r.ok ? "保存しました" : r.error ?? "保存に失敗しました");
    if (r.ok) router.refresh();
  }
  async function unconfirm() {
    const r = await setPlStatus(props.storeId, props.month, "draft");
    setMsg(r.ok ? "確定を解除しました" : r.error ?? "失敗しました");
    if (r.ok) router.refresh();
  }

  return (
    <div className="mx-auto max-w-md px-4 pb-28 pt-4">
      <StoreBg />
      <Link href={`/store?s=${props.storeId}&tab=month`} className="text-sm text-white/60">‹ 店舗ページへ戻る</Link>
      <h1 className="mt-2 text-xl font-bold text-white">PL — {props.storeName}</h1>
      <p className="text-sm text-white/55">{props.month.slice(0, 7)}　{props.status === "confirmed" ? "確定済み" : props.status === "draft" ? "下書き" : "未入力"}</p>
      {props.status === "confirmed" && props.isMas && (
        <button onClick={unconfirm} className="mt-2 rounded-lg border border-white/15 bg-black/25 px-3 py-1.5 text-sm text-white/80">確定を解除（本部）</button>
      )}

      <div className="mt-3 flex gap-2">
        <Tab on={mode === "paste"} onClick={() => setMode("paste")}>Excel貼り付け</Tab>
        <Tab on={mode === "manual"} onClick={() => setMode("manual")}>手入力</Tab>
      </div>

      {mode === "paste" ? (
        <div className="mt-3 space-y-3">
          <p className="text-xs text-white/55">「PL作成ファイル」のPLシート（A1〜D50）をコピーして貼り付け → 読み取り → 保存。売上・客数はダイニー優先。</p>
          <textarea value={raw} onChange={(e) => setRaw(e.target.value)} rows={6} placeholder="ここに貼り付け（タブ区切り）"
            className="w-full rounded-xl border border-white/15 bg-black/30 p-3 text-sm text-white" />
          {preview && (
            <div className="rounded-2xl border border-white/12 bg-black/30 p-3 text-sm">
              <div className="mb-2 text-white/70">プレビュー（{Object.keys(preview.parsed.matched).length}科目を認識）</div>
              <div className="grid grid-cols-3 gap-y-1 text-xs">
                <div className="text-white/50">科目</div><div className="text-right text-white/50">読み取り</div><div className="text-right text-white/50">計算値</div>
                {["sales", "cost", "gross_profit", "labor_cost", "sga_total", "operating_profit"].map((k) => {
                  const a = PL_ACCOUNTS.find((x) => x.key === k)!;
                  return (
                    <Fragment key={k}>
                      <div className="text-white/80">{a.name}</div>
                      <div className="text-right text-white/60">{k in preview.parsed.matched ? yen(preview.parsed.matched[k]) : "—"}</div>
                      <div className="text-right text-white">{yen(preview.computed[k] ?? null)}</div>
                    </Fragment>
                  );
                })}
              </div>
              {preview.parsed.unmatched.length > 0 && (
                <div className="mt-2 rounded-lg bg-amber-400/15 p-2 text-xs text-amber-200">未対応の科目：{preview.parsed.unmatched.join("、")}（無視して保存できます）</div>
              )}
            </div>
          )}
          <div className="flex gap-2">
            <button onClick={() => doPaste("draft")} disabled={busy || !raw.trim()} className="flex-1 rounded-xl border border-white/15 bg-black/30 py-3 text-white disabled:opacity-40">下書き保存</button>
            <button onClick={() => doPaste("confirmed")} disabled={busy || !raw.trim()} className="flex-1 rounded-xl bg-amber-400 py-3 font-semibold text-black disabled:opacity-40">確定して保存</button>
          </div>
        </div>
      ) : (
        <div className="mt-3 space-y-3">
          <p className="text-xs text-white/55">固定費などを直接入力（計算科目は自動）。売上・客数はダイニー優先。</p>
          <div className="space-y-2 rounded-2xl border border-white/12 bg-black/30 p-3">
            {PL_ACCOUNTS.filter((a) => (a.input_type === "manual" || a.input_type === "fixed") && a.in_pl).map((a) => (
              <label key={a.key} className="flex items-center justify-between gap-2">
                <span className="text-sm text-white/75">{a.name}</span>
                <input inputMode="numeric" value={values[a.key] ?? ""} onChange={(e) => setValues({ ...values, [a.key]: e.target.value })}
                  className="w-32 rounded-lg border border-white/15 bg-black/30 px-2 py-1.5 text-right text-white" />
              </label>
            ))}
          </div>
          <div className="flex gap-2">
            <button onClick={() => doManual("draft")} disabled={busy} className="flex-1 rounded-xl border border-white/15 bg-black/30 py-3 text-white disabled:opacity-40">下書き保存</button>
            <button onClick={() => doManual("confirmed")} disabled={busy} className="flex-1 rounded-xl bg-amber-400 py-3 font-semibold text-black disabled:opacity-40">確定して保存</button>
          </div>
        </div>
      )}
      {msg && <p className="mt-3 text-sm text-amber-300">{msg}</p>}
    </div>
  );
}
function Tab({ on, onClick, children }: { on: boolean; onClick: () => void; children: React.ReactNode }) {
  return <button onClick={onClick} className={`rounded-full px-4 py-2 text-sm ${on ? "bg-amber-400 text-black" : "border border-white/12 bg-black/25 text-white/80"}`}>{children}</button>;
}
