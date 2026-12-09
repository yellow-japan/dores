// 取り込みカレンダー：その月の「取り込めた日（●）／まだの日（・）」を一目で。
//  サーバーコンポーネント（描画のみ）。days は取り込み済みの日付("YYYY-MM-DD")の配列。
const WEEK = ["日", "月", "火", "水", "木", "金", "土"];

export default function ImportCalendar({ ym, days, today }: { ym: string; days: string[]; today: string }) {
  const [y, m] = ym.split("-").map(Number);
  const first = new Date(Date.UTC(y, m - 1, 1));
  const lead = first.getUTCDay();
  const daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const have = new Set(days);

  const cells: ({ day: number; date: string } | null)[] = [];
  for (let i = 0; i < lead; i++) cells.push(null);
  for (let d = 1; d <= daysInMonth; d++) cells.push({ day: d, date: `${ym}-${String(d).padStart(2, "0")}` });

  return (
    <div>
      <div className="mb-1 grid grid-cols-7 gap-1 text-center text-[11px] text-white/45">
        {WEEK.map((w) => <div key={w}>{w}</div>)}
      </div>
      <div className="grid grid-cols-7 gap-1">
        {cells.map((c, i) => {
          if (!c) return <div key={i} />;
          const got = have.has(c.date);
          const past = c.date < today;
          const missing = past && !got;
          return (
            <div key={i} className={`flex h-10 flex-col items-center justify-center rounded-lg border text-xs ${
              got ? "border-emerald-400/40 bg-emerald-400/15 text-emerald-100"
                  : missing ? "border-rose-400/30 bg-rose-500/10 text-rose-200"
                  : "border-white/10 bg-white/5 text-white/50"}`}>
              <span>{c.day}</span>
              <span className="text-[10px]">{got ? "●" : missing ? "未" : ""}</span>
            </div>
          );
        })}
      </div>
      <p className="mt-2 text-[11px] text-white/45"><span className="text-emerald-300">●</span> 取り込めた日　<span className="text-rose-200">未</span> まだの日（過去）</p>
    </div>
  );
}
