"use client";
import { useMemo, useRef, useState } from "react";
import { QUESTIONS, type TCOption } from "@/lib/type-check";

// 応募アンケートのタイプ診断（20問）。タイプ名・絵文字は出さない。選択肢は開くたびにばらばら。
//  親に picks・全部答えたか・秒数を渡す。結果は出さない（判定はサーバー）。
function shuffle<T>(a: T[]): T[] { const r = [...a]; for (let i = r.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [r[i], r[j]] = [r[j], r[i]]; } return r; }
const nowMs = () => Date.now(); // 秒数の計測（イベント内で使う）

export default function TypeCheckSection({ onChange }: { onChange: (picks: Record<string, string>, allAnswered: boolean, durationSec: number) => void }) {
  const shuffled = useMemo(() => QUESTIONS.map((q) => ({ ...q, options: shuffle(q.options) as TCOption[] })), []);
  const [picks, setPicks] = useState<Record<string, string>>({});
  const startedAt = useRef<number | null>(null);

  function pick(qid: string, key: string) {
    if (startedAt.current == null) startedAt.current = nowMs();
    const next = { ...picks, [qid]: key };
    setPicks(next);
    const all = QUESTIONS.every((q) => next[q.id]);
    const dur = Math.round((nowMs() - (startedAt.current ?? nowMs())) / 1000);
    onChange(next, all, dur);
  }

  const answered = Object.keys(picks).filter((k) => picks[k]).length;
  return (
    <div className="rounded-2xl border border-black/15 bg-white/70 p-4">
      <p className="text-sm font-black text-black">あなたについて（20問）</p>
      <p className="mt-1 text-xs text-black/60">学校・部活・前のバイト・ふだんの生活など、思い浮かべやすい場面で、いちばん近いものを1つ選んでください。正解はありません。</p>
      <p className="mt-1 text-xs font-bold text-black/70">{answered} / 20</p>
      <div className="mt-3 space-y-4">
        {shuffled.map((q, i) => (
          <div key={q.id} className="rounded-xl border border-black/10 bg-white/80 p-3">
            <p className="text-sm font-bold text-black">{i + 1}. {q.q}</p>
            <div className="mt-2 grid gap-1.5">
              {q.options.map((o) => {
                const on = picks[q.id] === o.key;
                return (
                  <button key={o.key} type="button" onClick={() => pick(q.id, o.key)}
                    className={`rounded-lg border px-3 py-2 text-left text-sm ${on ? "border-black bg-black text-white" : "border-black/20 bg-white text-black hover:bg-black/5"}`}>
                    {o.label}
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
