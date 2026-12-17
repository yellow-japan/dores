"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { setLaborWorkWords } from "@/app/(main)/labor/actions";
import type { WorkWords } from "@/lib/labor";

const GROUPS: { key: keyof WorkWords; label: string }[] = [
  { key: "meeting", label: "ミーティング" }, { key: "recruit", label: "採用" }, { key: "conference", label: "会議" },
];

// らくしふの「印 → 仕事の種類」。印がこの言葉なら、人件費には入れて人時売上の時間からは外す。本部だけ編集。
export default function LaborWorkWords({ storeId, words, canEdit }: { storeId: string; words: WorkWords; canEdit: boolean }) {
  const router = useRouter();
  const [w, setW] = useState<WorkWords>({ meeting: words.meeting ?? [], recruit: words.recruit ?? [], conference: words.conference ?? [] });
  const [input, setInput] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");

  function add(k: keyof WorkWords) {
    const v = (input[k] ?? "").trim(); if (!v || w[k].includes(v)) { setInput({ ...input, [k]: "" }); return; }
    setW({ ...w, [k]: [...w[k], v] }); setInput({ ...input, [k]: "" });
  }
  async function save() {
    if (!canEdit) return;
    setBusy(true); setMsg("");
    const r = await setLaborWorkWords({ storeId, words: w });
    setBusy(false);
    setMsg(r.ok ? "保存しました" : r.error ?? "保存に失敗しました");
    if (r.ok) router.refresh();
  }

  return (
    <section className="mt-5">
      <h2 className="text-base font-bold text-white">らくしふの「種類の言葉」</h2>
      <p className="mt-1 text-xs text-white/75">らくしふの［印］がこの言葉なら、その種類の勤務として取り込みます（<b className="text-white">人件費には入れて、人時売上の時間からは外す</b>）。変えられるのは本部だけ。</p>
      <div className="mt-2 space-y-2 rounded-2xl border border-white/15 bg-neutral-900/90 p-3 backdrop-blur-xl">
        {GROUPS.map((g) => (
          <div key={g.key}>
            <p className="text-sm font-bold text-indigo-200">{g.label}</p>
            <div className="mt-1 flex flex-wrap items-center gap-1.5">
              {w[g.key].length === 0 && <span className="text-xs text-white/60">なし</span>}
              {w[g.key].map((x) => (
                <span key={x} className="inline-flex items-center gap-1 rounded-full bg-indigo-500/20 px-2 py-0.5 text-sm text-white">
                  {x}{canEdit && <button onClick={() => setW({ ...w, [g.key]: w[g.key].filter((y) => y !== x) })} className="text-rose-300 hover:text-rose-200" title="消す">×</button>}
                </span>
              ))}
              {canEdit && (
                <>
                  <input value={input[g.key] ?? ""} onChange={(e) => setInput({ ...input, [g.key]: e.target.value })} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); add(g.key); } }} placeholder="言葉を足す" className="w-32 rounded-lg border border-white/25 bg-black/45 px-2 py-1 text-sm text-white" />
                  <button onClick={() => add(g.key)} className="rounded-lg bg-white/15 px-2 py-1 text-xs font-bold text-white">＋</button>
                </>
              )}
            </div>
          </div>
        ))}
        {canEdit && (
          <div className="flex items-center gap-2 pt-1">
            <button onClick={save} disabled={busy} className="rounded-xl bg-amber-400 px-4 py-1.5 text-sm font-bold text-black disabled:opacity-50">{busy ? "保存中…" : "保存する"}</button>
            {msg && <span className="text-sm text-amber-300">{msg}</span>}
          </div>
        )}
      </div>
    </section>
  );
}
