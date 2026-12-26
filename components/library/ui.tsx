// ライブラリーの画面で共通の色と部品（デザイン「DO'reS ライブラリー」）。背景のイラストの上にクリーム色の面を置く。
import Link from "next/link";

export const LB = {
  bg: "#FFEEDB", card: "#FFF8F0", soft: "#F7E3CC", line: "#E8CDB0", edge: "rgba(91,41,8,0.14)",
  accent: "#DB6010", strong: "#A6470A", text: "#1A1A1A", sub: "#5E5E5E", body: "#333333", red: "#A32018", green: "#4E6B2E",
  serif: "'EB Garamond', 'Shippori Mincho', 'Hiragino Mincho ProN', 'Yu Mincho', serif",
  sans: "-apple-system, BlinkMacSystemFont, 'Hiragino Sans', 'Noto Sans JP', sans-serif",
};
export const shadow = "0 1px 2px rgba(91,41,8,0.05), 0 10px 28px rgba(91,41,8,0.07)";
export const cardStyle: React.CSSProperties = { background: LB.card, border: `1px solid ${LB.edge}`, borderRadius: 16, boxShadow: shadow };
export const btnPrimary: React.CSSProperties = { background: LB.accent, color: "#FFFFFF", border: `1px solid ${LB.edge}` };
export const btnGhost: React.CSSProperties = { background: "transparent", color: LB.text, border: `1px solid ${LB.line}` };
export const inputStyle: React.CSSProperties = { background: LB.soft, color: LB.text, border: `1px solid ${LB.line}` };

// クリーム色の面（スマホは幅いっぱい・パソコンは wide で広く）
export function LbShell({ back, badge, wide, children }: { back?: { href: string; label: string }; badge?: string; wide?: boolean; children: React.ReactNode }) {
  return (
    <div className={`mx-auto w-full ${wide ? "max-w-6xl" : "max-w-md"} rounded-3xl px-4 pb-10 pt-5`} style={{ background: LB.bg, color: LB.text, fontFamily: LB.sans }}>
      {(back || badge) && (
        <div className="mb-2 flex items-center justify-between">
          {back ? <Link href={back.href} className="flex min-h-11 items-center text-sm" style={{ color: LB.sub }}>‹ {back.label}</Link> : <span />}
          {badge && <span className="rounded-full px-2.5 py-0.5 text-xs font-bold text-white" style={{ background: LB.accent }}>{badge}</span>}
        </div>
      )}
      <div className="flex flex-col gap-4">{children}</div>
    </div>
  );
}
export function LbTitle({ children, size = 34 }: { children: React.ReactNode; size?: number }) {
  return <h1 className="m-0 font-semibold tracking-wider" style={{ fontSize: size, fontFamily: LB.serif, lineHeight: 1.25 }}>{children}</h1>;
}
export function Tag({ children, strong }: { children: React.ReactNode; strong?: boolean }) {
  return strong
    ? <span className="rounded-full px-2.5 py-0.5 text-xs font-bold text-white" style={{ background: LB.accent }}>{children}</span>
    : <span className="rounded-full px-2.5 py-0.5 text-xs" style={{ border: `1px solid ${LB.line}`, color: LB.body }}>{children}</span>;
}
export function NotAvailable({ text }: { text: string }) {
  return <div className="mx-auto mt-2 max-w-md rounded-[18px] border border-line bg-surface p-6 text-ink shadow-[0_8px_24px_rgba(0,0,0,0.18)]">{text}</div>;
}
