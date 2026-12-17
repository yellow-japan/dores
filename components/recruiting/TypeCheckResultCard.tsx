import { TYPES, BALANCE, typeLabel, type TypeKey } from "@/lib/type-check";

// 面接官が見るタイプ診断カード（数字は出さない・棒の長さだけ）。本人には見せない画面で使う。
type Result = { counts?: Record<string, number>; main?: string[]; sub?: string | null; balance?: boolean; speedFlag?: boolean };
const ORDER: TypeKey[] = ["sun", "support", "care", "challenge", "steady"];

export default function TypeCheckResultCard({ result, compact }: { result: Result; compact?: boolean }) {
  if (!result) return null;
  const counts = result.counts ?? {};
  const max = Math.max(1, ...ORDER.map((k) => Number(counts[k] ?? 0)));
  const mainKey = (result.balance ? null : (result.main?.[0] as TypeKey | undefined)) ?? null;
  const info = mainKey ? TYPES[mainKey] : null;
  return (
    <div className="rounded-xl border border-black/15 bg-amber-100/55 p-3">
      <p className="text-sm font-black text-black">タイプ診断</p>
      <p className="mt-0.5 text-base font-bold text-black">{result.balance ? `${BALANCE.emoji} ${BALANCE.name}` : typeLabel(result.main ?? [], result.sub ?? null, false)}</p>
      <div className="mt-2 space-y-1">
        {ORDER.map((k) => (
          <div key={k} className="flex items-center gap-2">
            <span className="w-24 shrink-0 text-xs text-black/70">{TYPES[k].emoji} {TYPES[k].name}</span>
            <div className="h-2 flex-1 rounded bg-black/10"><div className="h-2 rounded bg-black/60" style={{ width: `${Math.round((Number(counts[k] ?? 0) / max) * 100)}%` }} /></div>
          </div>
        ))}
      </div>
      {!compact && (info || result.balance) && (
        <div className="mt-2 space-y-0.5 text-xs text-black/75">
          <p><b className="text-black">特徴：</b>{info ? info.feature : BALANCE.feature}</p>
          <p><b className="text-black">向いていること：</b>{info ? info.good : BALANCE.good}</p>
          {info && <p><b className="text-black">伸ばし方：</b>{info.grow}</p>}
          <p><b className="text-black">面接で聞くとよいこと：</b>{info ? info.ask : BALANCE.ask}</p>
        </div>
      )}
      {result.speedFlag && <p className="mt-1 text-[11px] text-amber-700">急いで答えた可能性あり</p>}
      <p className="mt-1 text-[11px] text-black/45">タイプに良い悪いはありません。採用の合否には使いません。</p>
    </div>
  );
}
