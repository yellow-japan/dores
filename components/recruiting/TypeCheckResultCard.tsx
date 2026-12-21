import { TYPES, BALANCE, typeLabel, versionLabel, type TypeKey } from "@/lib/type-check";

// 面接官・店長が見るタイプ診断カード（本人には見せない画面で使う）。
//  v3：選んだ数の棒（数字なし）。v4：−18〜＋18 の横棒（0 が真ん中）＋苦手寄り（あるときだけ）。
//  dark＝人材ページ（暗い背景）用の色。
type Result = {
  version?: string; counts?: Record<string, number>; scores?: Record<string, number>;
  main?: string[]; sub?: string | null; balance?: boolean; weak?: string[] | null; speedFlag?: boolean; patternFlag?: boolean;
};
const ORDER: TypeKey[] = ["sun", "support", "care", "challenge", "steady"];
const V4_RANGE = 18;

export default function TypeCheckResultCard({ result, compact, dark }: { result: Result; compact?: boolean; dark?: boolean }) {
  if (!result) return null;
  const ver = versionLabel(result.version);
  const mainKey = (result.balance ? null : (result.main?.[0] as TypeKey | undefined)) ?? null;
  const info = mainKey ? TYPES[mainKey] : null;
  const c = dark
    ? { box: "rounded-xl border border-white/10 bg-white/5 p-3", title: "text-sm font-bold text-white", big: "text-base font-bold text-white", sub: "text-white/70", track: "bg-white/10", bar: "bg-white/70", neg: "bg-white/35", mid: "bg-white/40", text: "text-white/80", b: "text-white", note: "text-white/45", flag: "text-amber-300", badge: "border-white/20 text-white/60" }
    : { box: "rounded-xl border border-black/15 bg-amber-100/55 p-3", title: "text-sm font-black text-black", big: "text-base font-bold text-black", sub: "text-black/70", track: "bg-black/10", bar: "bg-black/60", neg: "bg-black/25", mid: "bg-black/40", text: "text-black/75", b: "text-black", note: "text-black/45", flag: "text-amber-700", badge: "border-black/20 text-black/55" };

  const counts = result.counts ?? {};
  const max3 = Math.max(1, ...ORDER.map((k) => Number(counts[k] ?? 0)));
  const weak = (result.weak ?? []).filter((k): k is TypeKey => k in TYPES);

  return (
    <div className={c.box}>
      <div className="flex items-start justify-between gap-2">
        <p className={c.title}>タイプ診断</p>
        <span className={`rounded border px-1.5 text-[10px] ${c.badge}`}>{ver}</span>
      </div>
      <p className={`mt-0.5 ${c.big}`}>{result.balance ? `${BALANCE.emoji} ${BALANCE.name}` : typeLabel(result.main ?? [], result.sub ?? null, false)}</p>
      <div className="mt-2 space-y-1">
        {ORDER.map((k) => {
          if (ver === "v3") {
            return (
              <div key={k} className="flex items-center gap-2">
                <span className={`w-24 shrink-0 text-xs ${c.sub}`}>{TYPES[k].emoji} {TYPES[k].name}</span>
                <div className={`h-2 flex-1 rounded ${c.track}`}><div className={`h-2 rounded ${c.bar}`} style={{ width: `${Math.round((Number(counts[k] ?? 0) / max3) * 100)}%` }} /></div>
              </div>
            );
          }
          const v = Number(result.scores?.[k] ?? 0);
          const w = `${(Math.min(Math.abs(v), V4_RANGE) / V4_RANGE) * 50}%`;
          return (
            <div key={k} className="flex items-center gap-2">
              <span className={`w-24 shrink-0 text-xs ${c.sub}`}>{TYPES[k].emoji} {TYPES[k].name}</span>
              <div className={`relative h-2 flex-1 rounded ${c.track}`}>
                <div className={`absolute top-[-2px] h-3 w-px ${c.mid}`} style={{ left: "50%" }} />
                <div className={`absolute h-2 rounded ${v >= 0 ? c.bar : c.neg}`} style={v >= 0 ? { left: "50%", width: w } : { right: "50%", width: w }} />
              </div>
              <span className={`w-7 shrink-0 text-right text-[11px] ${c.sub}`}>{v > 0 ? `+${v}` : v}</span>
            </div>
          );
        })}
      </div>
      {!compact && (info || result.balance) && (
        <div className={`mt-2 space-y-0.5 text-xs ${c.text}`}>
          <p><b className={c.b}>特徴：</b>{info ? info.feature : BALANCE.feature}</p>
          <p><b className={c.b}>向いていること：</b>{info ? info.good : BALANCE.good}</p>
          {info && <p><b className={c.b}>伸ばし方：</b>{info.grow}</p>}
          <p><b className={c.b}>面接で聞くとよいこと：</b>{info ? info.ask : BALANCE.ask}</p>
        </div>
      )}
      {ver === "v4" && weak.length > 0 && (
        <div className={`mt-2 space-y-0.5 text-xs ${c.text}`}>
          <p><b className={c.b}>苦手寄り：</b>{weak.map((k) => `${TYPES[k].emoji} ${TYPES[k].name}`).join("・")}</p>
          {weak.map((k) => <p key={k}>・{TYPES[k].weakTip}</p>)}
        </div>
      )}
      {(result.speedFlag || result.patternFlag) && (
        <p className={`mt-1 text-[11px] ${c.flag}`}>
          {[result.speedFlag && "急いで答えた可能性あり", result.patternFlag && "同じ位置ばかり選んでいる可能性あり"].filter(Boolean).join("・")}（参考程度に）
        </p>
      )}
      <p className={`mt-1 text-[11px] ${c.note}`}>タイプに良い悪いはありません。採用の合否には使いません。</p>
    </div>
  );
}
