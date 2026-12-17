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
      <h2 className="text-base font-bold text-white">らくしふの「外す言葉」</h2>
      <p className="mt-1 text-xs text-white/75">らくしふの［印］にこの言葉が入っていたら、ヘルプに回さずこの店の計算から外します（本部・研修など）。変えられるのは本部だけ。</p>
      <div className="mt-2 rounded-2xl border border-white/15 bg-neutral-900/90 p-3 backdrop-blur-xl">
        <div className="flex flex-wrap gap-1.5">
          {list.length === 0 && <span className="text-xs text-white/60">まだありません。</span>}
          {list.map((w) => (
            <span key={w} className="inline-flex items-center gap-1 rounded-full bg-white/12 px-2 py-0.5 text-sm text-white">
              {w}
              {canEdit && <button onClick={() => setList(list.filter((x) => x !== w))} className="text-rose-300 hover:text-rose-200" title="消す">×</button>}
            </span>
          ))}
        </div>
        {canEdit && (
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <input value={input} onChange={(e) => setInput(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); add(); } }} placeholder="例：本部 / MTG / 研修 / 面接" className="rounded-lg border border-white/25 bg-black/45 px-2 py-1 text-sm text-white" />
            <button onClick={add} className="rounded-lg bg-white/15 px-3 py-1 text-sm font-bold text-white">＋ 足す</button>
            <button onClick={save} disabled={busy} className="rounded-xl bg-amber-400 px-4 py-1.5 text-sm font-bold text-black disabled:opacity-50">{busy ? "保存中…" : "保存する"}</button>
            {msg && <span className="text-sm text-amber-300">{msg}</span>}
          </div>
        )}
      </div>
    </section>
  );
}
