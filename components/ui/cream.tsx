// クリーム色のデザインの共通の部品（代表決定 2026-12-26：全部の画面をクリーム色にそろえる）。
//   色は globals.css の @theme（surface / surface-soft / ink / ink-sub / accent / accent-strong / danger / line）だけで変える。
//   お手本は店舗ページ・ライブラリー。背景のイラストの上に、不透明なカードを置く（ぼかしは使わない＝スマホで重い）。
//   押せる場所は 44pt 以上（min-h-11）。文字はカードの上で 4.5:1 以上（ink 16.5:1 / ink-sub 6.2:1 / accent-strong 5.7:1）。
import Link from "next/link";
import type { ReactNode } from "react";

const cx = (...a: (string | false | null | undefined)[]) => a.filter(Boolean).join(" ");

// --- カード・面 ----------------------------------------------------------------
export const cardCls = "rounded-[18px] border border-line bg-surface text-ink shadow-[0_8px_24px_rgba(0,0,0,0.18)]";
export const softCls = "rounded-xl border border-line bg-surface-soft text-ink";

// ページの枠。上から順にすき間をあけて並べる（いちばん下のドックの分のすき間は AppShell の main が持つ）。
export function Page({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cx("flex flex-col gap-4 pb-2", className)}>{children}</div>;
}

export function Card({ children, className, pad = true, id }: { children: ReactNode; className?: string; pad?: boolean; id?: string }) {
  return <section id={id} className={cx(cardCls, pad && "p-4", "scroll-mt-20", className)}>{children}</section>;
}

// 見出し（明朝）。level 1＝画面の見出し、2＝カードの見出し
export function Heading({ children, level = 2, right, sub }: { children: ReactNode; level?: 1 | 2; right?: ReactNode; sub?: ReactNode }) {
  const H = level === 1 ? "h1" : "h2";
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
      <div className="min-w-0">
        <H className={cx("m-0 font-serif font-semibold tracking-wide text-ink", level === 1 ? "text-[26px] leading-tight" : "text-lg")}>{children}</H>
        {sub && <p className="m-0 mt-0.5 text-sm text-ink-sub">{sub}</p>}
      </div>
      {right}
    </div>
  );
}

// 画面のいちばん上の見出しカード（見出し＋説明＋右のボタン）
export function PageHeader({ title, sub, right, back }: { title: ReactNode; sub?: ReactNode; right?: ReactNode; back?: { href: string; label: string } }) {
  return (
    <Card className="flex flex-col gap-1.5">
      {back && <Link href={back.href} className="-mt-1 flex min-h-11 w-fit items-center text-sm text-ink-sub">‹ {back.label}</Link>}
      <Heading level={1} right={right} sub={sub}>{title}</Heading>
    </Card>
  );
}

// --- ボタン ------------------------------------------------------------------
type BtnKind = "primary" | "secondary" | "small" | "danger";
export function btnCls(kind: BtnKind = "primary", extra?: string) {
  const base = "inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl px-4 text-sm font-bold transition disabled:opacity-50";
  const k = {
    primary: "bg-accent text-white hover:bg-accent-strong",
    secondary: "border border-line bg-surface-soft text-ink hover:bg-[#F7E3CC]",
    small: "min-w-11 border border-line bg-surface-soft px-3 text-xs text-ink hover:bg-[#F7E3CC]",
    danger: "border border-danger/40 bg-surface text-danger hover:bg-[#FBE9E4]",
  }[kind];
  return cx(base, k, extra);
}
export function Button({ kind = "primary", className, ...p }: React.ButtonHTMLAttributes<HTMLButtonElement> & { kind?: BtnKind }) {
  return <button type="button" {...p} className={btnCls(kind, className)} />;
}
export function ButtonLink({ href, kind = "primary", className, children }: { href: string; kind?: BtnKind; className?: string; children: ReactNode }) {
  return <Link href={href} className={btnCls(kind, className)}>{children}</Link>;
}

// --- 1行の項目（行全体が押せる） ------------------------------------------------
export function ListRow({ href, icon, title, sub, right, onClick, disabled }: {
  href?: string; icon?: ReactNode; title: ReactNode; sub?: ReactNode; right?: ReactNode; onClick?: () => void; disabled?: boolean;
}) {
  const inner = (
    <>
      {icon && <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-surface-soft text-accent-strong">{icon}</span>}
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[15px] font-bold text-ink">{title}</span>
        {sub && <span className="block truncate text-xs text-ink-sub">{sub}</span>}
      </span>
      {right ?? (href || onClick ? <span aria-hidden className="text-ink-sub">›</span> : null)}
    </>
  );
  const cls = cx("flex min-h-12 w-full items-center gap-3 px-3 py-2 text-left", disabled ? "opacity-60" : "hover:bg-surface-soft");
  if (href && !disabled) return <Link href={href} className={cls}>{inner}</Link>;
  if (onClick && !disabled) return <button type="button" onClick={onClick} className={cls}>{inner}</button>;
  return <div className={cls} aria-disabled={disabled || undefined}>{inner}</div>;
}
// ListRow をならべる入れ物（行のあいだに線）
export function List({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cx("divide-y divide-line overflow-hidden rounded-xl border border-line bg-surface", className)}>{children}</div>;
}

// --- 何もないとき --------------------------------------------------------------
export function EmptyState({ text, action, className }: { text: ReactNode; action?: { href: string; label: string }; className?: string }) {
  return (
    <div className={cx(softCls, "flex flex-col items-center gap-3 px-4 py-6 text-center", className)}>
      <p className="m-0 text-sm text-ink-sub">{text}</p>
      {action && <ButtonLink href={action.href} kind="primary">{action.label}</ButtonLink>}
    </div>
  );
}

// --- 入力・チップ ----------------------------------------------------------------
export const fieldCls = "min-h-11 w-full rounded-xl border border-line bg-white px-3 text-[15px] text-ink placeholder:text-ink-sub/70 outline-none focus:border-accent";
export function Field({ label, children, hint }: { label: ReactNode; children: ReactNode; hint?: ReactNode }) {
  return (
    <label className="flex flex-col gap-1">
      <span className="text-sm font-bold text-ink">{label}</span>
      {children}
      {hint && <span className="text-xs text-ink-sub">{hint}</span>}
    </label>
  );
}
export function chipCls(on: boolean) {
  return cx("inline-flex min-h-11 items-center rounded-full border px-3.5 text-sm font-bold",
    on ? "border-accent bg-accent text-white" : "border-line bg-surface-soft text-ink hover:bg-[#F7E3CC]");
}
export function Chip({ on = false, href, onClick, children }: { on?: boolean; href?: string; onClick?: () => void; children: ReactNode }) {
  if (href) return <Link href={href} className={chipCls(on)}>{children}</Link>;
  return <button type="button" onClick={onClick} className={chipCls(on)}>{children}</button>;
}
export function tabCls(on: boolean) {
  return cx("min-h-11 min-w-0 flex-1 whitespace-nowrap rounded-[10px] px-2 text-sm font-bold",
    on ? "bg-accent text-white" : "text-ink hover:bg-surface-soft");
}
// タブ（リンクで切りかえる。ボタンで切りかえるときは tabCls を使う）
export function Tabs({ items }: { items: { href: string; label: ReactNode; on: boolean }[] }) {
  return (
    <div className={cx(cardCls, "flex gap-1 p-1")} role="tablist">
      {items.map((t, i) => (
        <Link key={i} href={t.href} role="tab" aria-selected={t.on} className={cx(tabCls(t.on), "flex items-center justify-center")}>{t.label}</Link>
      ))}
    </div>
  );
}

// 小さい印（状態など）
export function Badge({ children, tone = "soft" }: { children: ReactNode; tone?: "soft" | "accent" | "danger" | "good" }) {
  const t = { soft: "border border-line bg-surface-soft text-ink", accent: "bg-accent-strong text-white", danger: "bg-danger text-white", good: "bg-[#4E6B2E] text-white" }[tone];
  return <span className={cx("inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-bold", t)}>{children}</span>;
}
