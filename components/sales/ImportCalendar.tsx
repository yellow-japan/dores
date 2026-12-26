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
      <div className="mb-1 grid grid-cols-7 gap-1 text-center text-[11px] text-ink-sub">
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
              got ? "border-[#4E6B2E]/40 bg-[#E6EDDC] text-[#4E6B2E]"
                  : missing ? "border-danger/40 bg-[#FBE9E4] text-danger"
                  : "border-line bg-surface-soft text-ink-sub"}`}>
              <span>{c.day}</span>
              <span className="text-[10px]">{got ? "●" : missing ? "未" : ""}</span>
            </div>
          );
        })}
      </div>
      <p className="mt-2 text-[11px] text-ink-sub"><span className="text-[#4E6B2E]">●</span> 取り込めた日　<span className="text-danger">未</span> まだの日（過去）</p>
    </div>
  );
}
