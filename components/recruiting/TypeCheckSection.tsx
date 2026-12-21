"use client";
import { useMemo, useRef, useState } from "react";
import { QUESTIONS, applyPick, v4Done, type TCOption, type TypeKey, type V4Picks, type V4Positions } from "@/lib/type-check";

// タイプ診断 v4（18問）。各問で「近い」「遠い」を1つずつ。タイプ名・絵文字は出さない。答えは開くたびにばらばら。
//  親に picks・画面の位置・全部そろったか・秒数を渡す。結果は出さない（判定はサーバー）。応募フォームとスタッフで試す画面で共通。
function shuffle<T>(a: T[]): T[] { const r = [...a]; for (let i = r.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [r[i], r[j]] = [r[j], r[i]]; } return r; }
const nowMs = () => Date.now(); // 秒数の計測（イベント内で使う）

export type TypeCheckAnswer = { picks: V4Picks; positions: V4Positions; allAnswered: boolean; durationSec: number };

export default function TypeCheckSection({ onChange }: { onChange: (a: TypeCheckAnswer) => void }) {
  const shuffled = useMemo(() => QUESTIONS.map((q) => ({ ...q, options: shuffle(q.options) as TCOption[] })), []);
  const [picks, setPicks] = useState<V4Picks>({});
  const startedAt = useRef<number | null>(null);

  function press(qid: string, key: TypeKey, kind: "most" | "least") {
    if (startedAt.current == null) startedAt.current = nowMs();
    const next = applyPick(picks, qid, key, kind);
    if (next === picks) return;
    setPicks(next);
    const positions: V4Positions = {};
    for (const q of shuffled) {
      const p = next[q.id];
      if (!p) continue;
      positions[q.id] = {
        most: p.most ? q.options.findIndex((o) => o.key === p.most) : undefined,
        least: p.least ? q.options.findIndex((o) => o.key === p.least) : undefined,
      };
    }
    const all = QUESTIONS.every((q) => v4Done(next[q.id]));
    const dur = Math.round((nowMs() - (startedAt.current ?? nowMs())) / 1000);
    onChange({ picks: next, positions, allAnswered: all, durationSec: dur });
  }

  const done = QUESTIONS.filter((q) => v4Done(picks[q.id])).length;
  return (
    <div className="rounded-2xl border border-black/15 bg-white/70 p-4">
      <p className="text-sm font-black text-black">あなたについて（{QUESTIONS.length}問）</p>
      <p className="mt-1 text-xs text-black/60">正解はありません。それぞれの問題で、いちばん自分に近いものと、いちばん自分らしくないものを1つずつ選んでください。深く考えず、パッと選んでください。</p>
      <p className="sticky top-0 z-10 mt-1 bg-white/80 py-1 text-xs font-bold text-black/70">{done} / {QUESTIONS.length}</p>
      <div className="mt-3 space-y-4">
        {shuffled.map((q, i) => {
          const p = picks[q.id] ?? {};
          return (
            <div key={q.id} className="rounded-xl border border-black/10 bg-white/80 p-3">
              <p className="text-sm font-bold text-black">
                {v4Done(p) && <span className="mr-1 text-emerald-600">✓</span>}{i + 1}. {q.q}
              </p>
              <div className="mt-2 grid gap-1.5">
                {q.options.map((o) => {
                  const isMost = p.most === o.key, isLeast = p.least === o.key;
                  return (
                    <div key={o.key} className={`flex items-center gap-2 rounded-lg border px-2 py-1 ${isMost ? "border-emerald-600 bg-emerald-50" : isLeast ? "border-slate-500 bg-slate-100" : "border-black/15 bg-white"}`}>
                      <span className="flex-1 text-sm text-black">{o.label}</span>
                      <button type="button" onClick={() => press(q.id, o.key, "most")} disabled={isLeast} aria-pressed={isMost}
                        className={`h-10 w-14 shrink-0 rounded-lg border text-sm font-bold disabled:opacity-30 ${isMost ? "border-emerald-700 bg-emerald-600 text-white" : "border-black/20 bg-white text-black"}`}>近い</button>
                      <button type="button" onClick={() => press(q.id, o.key, "least")} disabled={isMost} aria-pressed={isLeast}
                        className={`h-10 w-14 shrink-0 rounded-lg border text-sm font-bold disabled:opacity-30 ${isLeast ? "border-slate-700 bg-slate-600 text-white" : "border-black/20 bg-white text-black"}`}>遠い</button>
                    </div>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
