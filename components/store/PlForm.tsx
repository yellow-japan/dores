"use client";
// PL の Excel 貼り付け（入力画面 PlEntryForm の「Excel貼り付け」タブ）。会社の「読みかえの表」も使って科目を読む。
import { Fragment, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { PL_ACCOUNTS, parsePlPaste, pasteValuesToSave, computePl } from "@/lib/pl";
import { savePlPaste } from "@/app/(main)/store/actions";
import { Button, softCls } from "@/components/ui/cream";

const yen = (n: number | null | undefined) => (n == null ? "—" : Math.round(n).toLocaleString("ja-JP"));

export default function PlPastePanel(props: {
  storeId: string; month: string; aliases: { alias: string; account_key: string }[]; locked: boolean;
}) {
  const router = useRouter();
  const [raw, setRaw] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // 貼り付けプレビュー（クライアントで解析）
  const preview = useMemo(() => {
    if (!raw.trim()) return null;
    const parsed = parsePlPaste(raw, undefined, props.aliases);
    const toSave = pasteValuesToSave(parsed.matched);
    const vals: Record<string, number> = {};
    for (const { key, amount } of toSave) vals[key] = amount;
    const computed = computePl({ values: vals, sales: parsed.matched["sales"] ?? null, guests: parsed.matched["guests"] ?? null });
    return { parsed, computed };
  }, [raw, props.aliases]);

  async function doPaste(status: "draft" | "confirmed") {
    setBusy(true); setMsg(null);
    const r = await savePlPaste(props.storeId, props.month, raw, status);
    setBusy(false);
    setMsg(r.ok ? `保存しました（科目${r.matched}件${r.unmatched.length ? "・読めなかった科目" + r.unmatched.length : ""}）` : r.error ?? "保存に失敗しました");
    if (r.ok) { setRaw(""); router.refresh(); }
  }

  return (
    <div className="flex flex-col gap-3">
      <p className="m-0 text-sm text-ink-sub">「PL作成ファイル」のPLシート（A1〜D50）をコピーして貼り付けます。科目の名前で読みます（読みかえの表も使います）。売上・客数は取り込みがある月は取り込みの数字を使います。</p>
      <textarea value={raw} onChange={(e) => setRaw(e.target.value)} rows={6} placeholder="ここに貼り付け（タブ区切り）" disabled={props.locked}
        className="w-full rounded-xl border border-line bg-white p-3 text-base text-ink outline-none focus:border-accent" />
      {preview && (
        <div className={`${softCls} p-3 text-sm`}>
          <div className="mb-2 text-ink-sub">読み取り（{Object.keys(preview.parsed.matched).length}科目）</div>
          <div className="grid grid-cols-3 gap-y-1 text-sm">
            <div className="text-ink-sub">科目</div><div className="text-right text-ink-sub">読み取り</div><div className="text-right text-ink-sub">計算</div>
            {["sales", "cost", "gross_profit", "labor_cost", "sga_total", "operating_profit"].map((k) => {
              const a = PL_ACCOUNTS.find((x) => x.key === k)!;
              return (
                <Fragment key={k}>
                  <div className="text-ink">{a.name}</div>
                  <div className="text-right tabular-nums text-ink-sub">{k in preview.parsed.matched ? yen(preview.parsed.matched[k]) : "—"}</div>
                  <div className="text-right tabular-nums text-ink">{yen(preview.computed[k] ?? null)}</div>
                </Fragment>
              );
            })}
          </div>
          {preview.parsed.unmatched.length > 0 && (
            <div className="mt-2 text-sm text-accent-strong">読めなかった科目：{preview.parsed.unmatched.join("、")}（そのまま保存できます。本部は「科目の読みかえ」で足せます）</div>
          )}
        </div>
      )}
      <div className="flex gap-2">
        <Button kind="secondary" className="flex-1" onClick={() => doPaste("draft")} disabled={busy || props.locked || !raw.trim()}>下書き保存</Button>
        <Button kind="primary" className="flex-1" onClick={() => doPaste("confirmed")} disabled={busy || props.locked || !raw.trim()}>確定して保存</Button>
      </div>
      {msg && <p className="m-0 text-sm text-accent-strong">{msg}</p>}
    </div>
  );
}
