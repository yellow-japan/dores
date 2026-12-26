// タイムカードのスマホ画面（デザイン ②〜⑤）で共通の色・部品・時刻の関数。
import Link from "next/link";

export const TC = { bg: "#FFEEDB", card: "#FFF8F0", accent: "#DB6010", accentDark: "#A6470A", text: "#1A1A1A", sub: "#5E5E5E", line: "rgba(91,41,8,0.14)", red: "#A32018", green: "#4E6B2E", serif: "'EB Garamond', 'Shippori Mincho', serif" };

export const jstHM = (iso: string | null | undefined) => iso ? new Intl.DateTimeFormat("ja-JP", { timeZone: "Asia/Tokyo", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(iso)) : null;
export const hmMin = (m: number | null | undefined) => m == null ? "" : `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
export const shiftText = (s: number | null | undefined, e: number | null | undefined) => s == null ? "なし" : `${hmMin(s)}〜${hmMin(e)}`;
const WD = ["日", "月", "火", "水", "木", "金", "土"];
export const mdw = (ymd: string) => { const d = new Date(ymd + "T00:00:00Z"); return `${d.getUTCMonth() + 1}月${d.getUTCDate()}日（${WD[d.getUTCDay()]}）`; };
export const brkText = (m: number | null | undefined) => m == null ? "—" : m >= 60 ? `${Math.floor(m / 60)}時間${m % 60 ? `${m % 60}分` : ""}` : `${m}分`;
// 営業日 + "HH:MM" → ISO（5時より前は翌日の朝）
export function isoOf(date: string, hhmm: string): string {
  const [h] = hhmm.split(":").map(Number);
  let d = date;
  if (h < 5) { const n = new Date(date + "T00:00:00Z"); n.setUTCDate(n.getUTCDate() + 1); d = n.toISOString().slice(0, 10); }
  return `${d}T${hhmm}:00+09:00`;
}
export const KIND_LABEL: Record<string, string> = { out_missed: "退勤を押し忘れた", in_missed: "出勤を押し忘れた", break_wrong: "休憩をまちがえた", other: "そのほか" };

export function TcPage({ back, badge, title, sub, wide, children }: { back?: { href: string; label: string }; badge?: string; title: string; sub?: string; wide?: boolean; children: React.ReactNode }) {
  return (
    <div className={`mx-auto w-full ${wide ? "max-w-3xl" : "max-w-md"} rounded-3xl px-4 pb-10 pt-5`} style={{ background: TC.bg, color: TC.text, fontFamily: "-apple-system, BlinkMacSystemFont, 'Hiragino Sans', 'Noto Sans JP', sans-serif" }}>
      <div className="flex items-center justify-between">
        {back ? <Link href={back.href} className="text-sm" style={{ color: TC.sub }}>‹ {back.label}</Link> : <span />}
        {badge && <span className="rounded-full px-2.5 py-0.5 text-xs font-bold text-white" style={{ background: TC.accent }}>{badge}</span>}
      </div>
      <h1 className="mt-3 text-[28px] font-semibold tracking-wider" style={{ fontFamily: TC.serif }}>{title}</h1>
      {sub && <p className="text-[13px]" style={{ color: TC.sub }}>{sub}</p>}
      <div className="mt-3.5 flex flex-col gap-3.5">{children}</div>
    </div>
  );
}

export const cardStyle = (border?: string): React.CSSProperties => ({ background: TC.card, border: `1px solid ${border ?? TC.line}`, borderRadius: 16, boxShadow: "0 10px 28px rgba(91,41,8,0.07)" });
export const inputCls = "min-h-11 rounded-xl border px-3 text-[15px]";
export const inputStyle: React.CSSProperties = { background: TC.bg, borderColor: "#E8CDB0", color: TC.text };
export const btnPrimary: React.CSSProperties = { background: TC.accent, color: "#fff", border: 0 };
export const btnGhost: React.CSSProperties = { background: "transparent", color: TC.text, border: "1px solid rgba(91,41,8,0.2)" };
