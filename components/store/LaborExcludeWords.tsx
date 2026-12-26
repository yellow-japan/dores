"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { setLaborExcludeWords } from "@/app/(main)/labor/actions";

// 店の「外す言葉」。らくしふの［印］にこの語が入っていたら、ヘルプに回さず計算から外す（本部・MTG・研修・面接など）。本部だけ編集。
export default function LaborExcludeWords({ storeId, words, canEdit }: { storeId: string; words: string[]; canEdit: boolean }) {
  const router = useRouter();
  const [list, setList] = useState<string[]>(words);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");

  function add() {
    const w = input.trim(); if (!w || list.includes(w)) { setInput(""); return; }
    setList([...list, w]); setInput("");
  }
  async function save() {
    if (!canEdit) return;
    setBusy(true); setMsg("");
    const r = await setLaborExcludeWords({ storeId, words: list });
    setBusy(false);
    setMsg(r.ok ? "保存しました" : r.error ?? "保存に失敗しました");
    if (r.ok) router.refresh();
  }

  return (
    <section className="mt-5">
      <h2 className="text-base font-bold text-ink">らくしふの「外す言葉」</h2>
      <p className="mt-1 text-xs text-ink-sub">らくしふの［印］にこの言葉が入っていたら、ヘルプに回さずこの店の計算から外します（本部・研修など）。変えられるのは本部だけ。</p>
      <div className="mt-2 rounded-2xl border border-line bg-surface p-3 ">
        <div className="flex flex-wrap gap-1.5">
          {list.length === 0 && <span className="text-xs text-ink-sub">まだありません。</span>}
          {list.map((w) => (
            <span key={w} className="inline-flex items-center gap-1 rounded-full bg-[#F7E3CC] px-2 py-0.5 text-sm text-ink">
              {w}
              {canEdit && <button onClick={() => setList(list.filter((x) => x !== w))} className="text-danger hover:text-danger" title="消す">×</button>}
            </span>
          ))}
        </div>
        {canEdit && (
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <input value={input} onChange={(e) => setInput(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); add(); } }} placeholder="例：本部 / MTG / 研修 / 面接" className="rounded-lg border border-line bg-surface px-2 py-1 text-sm text-ink" />
            <button onClick={add} className="rounded-lg bg-[#F7E3CC] px-3 py-1 text-sm font-bold text-ink">＋ 足す</button>
            <button onClick={save} disabled={busy} className="rounded-xl bg-accent px-4 py-1.5 text-sm font-bold text-white disabled:opacity-50">{busy ? "保存中…" : "保存する"}</button>
            {msg && <span className="text-sm text-accent-strong">{msg}</span>}
          </div>
        )}
      </div>
    </section>
  );
}
