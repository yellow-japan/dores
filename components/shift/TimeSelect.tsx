"use client";
// 15分ごとのプルダウン＋−30/＋30。分で持つ（24:00=1440・24:30=1470…日またぎOK）。
export const tlabel = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;

export default function TimeSelect({ value, onChange, min = 360, max = 1740 }: { value: number; onChange: (m: number) => void; min?: number; max?: number }) {
  const opts: number[] = [];
  for (let m = min; m <= max; m += 15) opts.push(m);
  if (!opts.includes(value)) opts.push(value); // 既存の値が刻みに合わなくても出す
  opts.sort((a, b) => a - b);
  return (
    <span className="inline-flex items-center gap-0.5">
      <button type="button" onClick={() => onChange(Math.max(min, value - 30))} className="h-10 w-8 shrink-0 rounded-lg border border-white/20 bg-white/10 text-white">−</button>
      <select value={value} onChange={(e) => onChange(Number(e.target.value))} className="h-10 rounded-lg border border-white/25 bg-black/45 px-1 text-base text-white">
        {opts.map((m) => <option key={m} value={m}>{tlabel(m)}</option>)}
      </select>
      <button type="button" onClick={() => onChange(Math.min(max, value + 30))} className="h-10 w-8 shrink-0 rounded-lg border border-white/20 bg-white/10 text-white">＋</button>
    </span>
  );
}
