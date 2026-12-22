import { TYPES, BALANCE, INSUFFICIENT, typeLabel, versionLabel, type TypeKey } from "@/lib/type-check";

// 面接官・店長が見るタイプ診断カード（本人には見せない画面で使う）。
//  v3：選んだ数の棒（数字なし）。v4：数と割合の棒＋「24問中20問に回答」。15問未満は「判定できない」（数は参考で薄く）。
//  dark＝人材ページ（暗い背景）用の色。
type Result = {
  version?: string; counts?: Record<string, number>; ratio?: Record<string, number>; answered?: number; total?: number; insufficient?: boolean;
  main?: string[]; sub?: string | null; balance?: boolean; speedFlag?: boolean; patternFlag?: boolean;
};
const ORDER: TypeKey[] = ["sun", "support", "care", "challenge", "steady"];

export default function TypeCheckResultCard({ result, compact, dark }: { result: Result; compact?: boolean; dark?: boolean }) {
  if (!result) return null;
  const ver = versionLabel(result.version);
  const insufficient = ver === "v4" && result.insufficient === true;
  const mainKey = (result.balance || insufficient ? null : (result.main?.[0] as TypeKey | undefined)) ?? null;
  const info = mainKey ? TYPES[mainKey] : null;
  const c = dark
    ? { box: "rounded-xl border border-white/10 bg-white/5 p-3", title: "text-sm font-bold text-white", big: "text-base font-bold text-white", sub: "text-white/70", track: "bg-white/10", bar: "bg-white/70", text: "text-white/80", b: "text-white", note: "text-white/45", flag: "text-amber-300", badge: "border-white/20 text-white/60" }
    : { box: "rounded-xl border border-black/15 bg-amber-100/55 p-3", title: "text-sm font-black text-black", big: "text-base font-bold text-black", sub: "text-black/70", track: "bg-black/10", bar: "bg-black/60", text: "text-black/75", b: "text-black", note: "text-black/45", flag: "text-amber-700", badge: "border-black/20 text-black/55" };

  const counts = result.counts ?? {};
  const max = Math.max(1, ...ORDER.map((k) => Number(counts[k] ?? 0)));
  const label = insufficient ? `${INSUFFICIENT.name}・${result.answered ?? 0}問`
    : result.balance ? `${BALANCE.emoji} ${BALANCE.name}` : typeLabel(result.main ?? [], result.sub ?? null, false);

  return (
    <div className={c.box}>
      <div className="flex items-start justify-between gap-2">
        <p className={c.title}>タイプ診断</p>
        <span className={`rounded border px-1.5 text-[10px] ${c.badge}`}>{ver}</span>
      </div>
      <p className={`mt-0.5 ${c.big}`}>{label}</p>
      {ver === "v4" && result.total != null && <p className={`text-[11px] ${c.sub}`}>{result.total}問中{result.answered ?? 0}問に回答</p>}
      <div className={`mt-2 space-y-1 ${insufficient ? "opacity-50" : ""}`}>
        {ORDER.map((k) => {
          const n = Number(counts[k] ?? 0);
          const r = result.ratio?.[k];
          return (
            <div key={k} className="flex items-center gap-2">
              <span className={`w-24 shrink-0 text-xs ${c.sub}`}>{TYPES[k].emoji} {TYPES[k].name}</span>
              <div className={`h-2 flex-1 rounded ${c.track}`}><div className={`h-2 rounded ${c.bar}`} style={{ width: `${Math.round((n / max) * 100)}%` }} /></div>
              {ver === "v4" && <span className={`w-16 shrink-0 text-right text-[11px] ${c.sub}`}>{n}問・{Math.round((r ?? 0) * 100)}%</span>}
            </div>
          );
        })}
      </div>
      {insufficient && <p className={`mt-1 text-[11px] ${c.note}`}>答えた数が少ないので、数は参考です。</p>}
      {!compact && (info || result.balance) && (
        <div className={`mt-2 space-y-0.5 text-xs ${c.text}`}>
          <p><b className={c.b}>特徴：</b>{info ? info.feature : BALANCE.feature}</p>
          <p><b className={c.b}>向いていること：</b>{info ? info.good : BALANCE.good}</p>
          {info && <p><b className={c.b}>伸ばし方：</b>{info.grow}</p>}
          <p><b className={c.b}>面接で聞くとよいこと：</b>{info ? info.ask : BALANCE.ask}</p>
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
