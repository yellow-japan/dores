"use client";
import { useMemo, useRef, useState } from "react";
import { QUESTIONS, togglePick, V4_RULES, type TCOption, type TypeKey, type V4Positions } from "@/lib/type-check";

// タイプ診断 v4（24問）。各問で「いちばん近いもの」を1つ。飛ばしてよい。タイプ名・絵文字は出さない。答えは開くたびにばらばら。
//  親に picks・画面の位置・答えた数・秒数を渡す。結果は出さない（判定はサーバー）。応募フォームとスタッフで試す画面で共通。
function shuffle<T>(a: T[]): T[] { const r = [...a]; for (let i = r.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [r[i], r[j]] = [r[j], r[i]]; } return r; }
const nowMs = () => Date.now(); // 秒数の計測（イベント内で使う）

export type TypeCheckAnswer = { picks: Record<string, TypeKey>; positions: V4Positions; answered: number; durationSec: number };

export default function TypeCheckSection({ onChange }: { onChange: (a: TypeCheckAnswer) => void }) {
  const shuffled = useMemo(() => QUESTIONS.map((q) => ({ ...q, options: shuffle(q.options) as TCOption[] })), []);
  const [picks, setPicks] = useState<Record<string, TypeKey>>({});
  const [skipped, setSkipped] = useState<Record<string, boolean>>({});
  const startedAt = useRef<number | null>(null);

  function emit(next: Record<string, TypeKey>) {
    const positions: V4Positions = {};
    for (const q of shuffled) if (next[q.id]) positions[q.id] = q.options.findIndex((o) => o.key === next[q.id]);
    const dur = Math.round((nowMs() - (startedAt.current ?? nowMs())) / 1000);
    onChange({ picks: next, positions, answered: Object.keys(next).length, durationSec: dur });
  }
  function pick(qid: string, key: TypeKey) {
    if (startedAt.current == null) startedAt.current = nowMs();
    const next = togglePick(picks, qid, key);
    setPicks(next);
    if (next[qid]) setSkipped((s) => ({ ...s, [qid]: false }));
    emit(next);
  }
  function skip(qid: string) {
    const next = { ...picks }; delete next[qid];
    setPicks(next);
    setSkipped((s) => ({ ...s, [qid]: !s[qid] }));
    emit(next);
  }

  const answered = Object.keys(picks).length;
  const rest = V4_RULES.MIN_ANSWERED - answered;
  return (
    <div className="rounded-2xl border border-black/15 bg-white/70 p-4">
      <p className="text-sm font-black text-black">あなたについて（{QUESTIONS.length}問）</p>
      <p className="mt-1 text-xs text-black/60">正解はありません。それぞれの問題で、いちばん自分に近いものを<b>1つ</b>選んでください。答えにくい問題は飛ばしてかまいません。</p>
      <p className="sticky top-0 z-10 mt-1 bg-white/80 py-1 text-xs font-bold text-black/70">{answered} / {QUESTIONS.length}</p>
      <div className="mt-3 space-y-4">
        {shuffled.map((q, i) => {
          const sel = picks[q.id];
          const sk = !sel && skipped[q.id];
          return (
            <div key={q.id} className={`rounded-xl border border-black/10 bg-white/80 p-3 ${sk ? "opacity-50" : ""}`}>
              <p className="text-sm font-bold text-black">
                {sel ? <span className="mr-1 text-emerald-600">✓</span> : sk ? <span className="mr-1 text-black/50">−</span> : null}
                {i + 1}. {q.q}
              </p>
              <div className="mt-2 grid gap-1.5">
                {q.options.map((o) => (
                  <button key={o.key} type="button" onClick={() => pick(q.id, o.key)} aria-pressed={sel === o.key}
                    className={`min-h-12 rounded-lg border px-3 py-2 text-left text-sm ${sel === o.key ? "border-black bg-black text-white" : "border-black/20 bg-white text-black hover:bg-black/5"}`}>
                    {o.label}
                  </button>
                ))}
              </div>
              <button type="button" onClick={() => skip(q.id)} className="mt-1.5 text-[11px] text-black/50 underline">
                {sk ? "やっぱり答える" : "この問題は飛ばす"}
              </button>
            </div>
          );
        })}
      </div>
      {rest > 0 && <p className="mt-3 text-xs text-black/60">あと{rest}問で、面接で使える結果になります（飛ばしてもOK）。</p>}
    </div>
  );
}
