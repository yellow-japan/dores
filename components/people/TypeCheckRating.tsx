"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { TYPES, type TypeKey } from "@/lib/type-check";
import { saveTypeCheckRating } from "@/app/(main)/type-check/actions";

// 店長の「見立て」：このスタッフはどのタイプに見えるか（1つ）。スタッフで試した結果は、自分が見立てを入れるまで隠れる。
const ORDER: TypeKey[] = ["sun", "support", "care", "challenge", "steady"];

export default function TypeCheckRating({ personId, current, hidden }: { personId: string; current: string | null; hidden: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  async function pick(k: TypeKey) {
    setBusy(true); setMsg(null);
    const r = await saveTypeCheckRating(personId, k);
    setBusy(false);
    if (r.ok) { setMsg("見立てを保存しました"); router.refresh(); } else setMsg(r.error ?? "保存できませんでした");
  }

  return (
    <div className="mt-3 rounded-xl border border-white/10 bg-black/20 p-3">
      <p className="text-sm font-bold text-white">見立て（店長）</p>
      <p className="mt-0.5 text-xs text-white/55">
        {hidden ? "ふだんの様子から、いちばん近いタイプを1つ選んでください。選ぶと、スタッフで試した診断の結果が見られます。" : "ふだんの様子から見て、いちばん近いタイプ（あとで直せます）。"}
      </p>
      <div className="mt-2 grid grid-cols-2 gap-1.5 sm:grid-cols-3">
        {ORDER.map((k) => (
          <button key={k} type="button" disabled={busy} onClick={() => pick(k)}
            className={`min-h-10 rounded-lg border px-2 text-sm ${current === k ? "border-amber-300 bg-amber-300 font-bold text-black" : "border-white/15 bg-black/25 text-white/85"}`}>
            {TYPES[k].emoji} {TYPES[k].name}
          </button>
        ))}
      </div>
      {msg && <p className="mt-2 text-xs text-amber-300">{msg}</p>}
    </div>
  );
}
