"use client";
// 店舗ページ「今日」タブの中身（デザイン「DO'reS 店舗ページ（スマホ）」）。文字は全部クリーム色のカードの上に置く。
//  データは store_today_summary（見られる人の決まりは DB の中で守る）と、今の着地予想・人時売上。
import Link from "next/link";
import type { Forecast } from "@/lib/store-page";

export type TodaySummary = {
  date: string; closed: boolean; can_sales: boolean; can_manage: boolean;
  sales?: { today_budget: number | null; today_target: number | null; today_budget_closed: boolean; y_date: string; y_sales: number | null; y_budget: number | null; y_target: number | null };
  shift?: {
    use_shifts: boolean; use_timecard: boolean; published: boolean;
    hours: { h: number; have: number; need: number | null }[];
    people: { name: string; start: number; end: number; help: boolean; home: string | null; status: "yet" | "work" | "break" | "done" }[];
  };
  todo: { kind: "overdue" | "today" | "check" | "report" | "library"; title: string; sub: string; href: string; count?: number }[];
};
type Sph = { visible?: boolean; days?: number; days_actual?: number; sph_target?: number | null; sph_recent?: number | null; sph_actual?: number | null };
export type QuickLink = { label: string; href: string };

export const SC = {
  card: "#FFF8F0", box: "#FFEEDB", soft: "#F7E3CC", accent: "#DB6010", text: "#1A1A1A", sub: "#5E5E5E", body: "#333333", strong: "#A6470A", red: "#A32018", green: "#4E6B2E",
  serif: "'EB Garamond', 'Shippori Mincho', 'Hiragino Mincho ProN', 'Yu Mincho', serif",
};
export const cardCls = "rounded-[18px] p-4 shadow-[0_8px_24px_rgba(0,0,0,0.18)]";
const yen = (n: number | null | undefined) => (n == null ? "—" : "¥" + Math.round(n).toLocaleString("ja-JP"));
const pct = (r: number | null | undefined) => (r == null ? "—" : Math.round(r * 100) + "%");
const ratio = (a: number | null | undefined, b: number | null | undefined) => (a == null || !b ? null : a / b);
const md = (ymd: string) => `${Number(ymd.slice(5, 7))}/${Number(ymd.slice(8, 10))}`;
const hm = (m: number) => `${Math.floor(m / 60)}:${String(m % 60).padStart(2, "0")}`;

export function TCard({ title, right, children }: { title: string; right?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className={`${cardCls} flex flex-col gap-3`} style={{ background: SC.card, color: SC.text }}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5">
        <h2 className="m-0 whitespace-nowrap text-lg font-bold">{title}</h2>
        {right}
      </div>
      {children}
    </section>
  );
}
function Box({ label, value, sub, subColor }: { label: string; value: React.ReactNode; sub?: React.ReactNode; subColor?: string }) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5 rounded-xl px-3 py-2.5" style={{ background: SC.box }}>
      <span className="text-xs" style={{ color: SC.sub }}>{label}</span>
      <span className="truncate text-[22px] font-bold">{value}</span>
      {sub != null && <span className="text-xs font-bold" style={{ color: subColor ?? SC.sub }}>{sub}</span>}
    </div>
  );
}
const rateColor = (r: number | null) => (r == null ? SC.sub : r >= 1 ? SC.green : SC.red);

// ---- 今日の売上（＋今月の着地予想） ----
export function SalesToday({ s, fc, closed }: { s: NonNullable<TodaySummary["sales"]>; fc: Forecast | null | undefined; closed: boolean }) {
  const yb = ratio(s.y_sales, s.y_budget), yt = ratio(s.y_sales, s.y_target);
  const short = fc && fc.budget != null && fc.forecast != null && fc.remainingDays > 0 && fc.forecast < fc.budget ? (fc.budget - fc.forecast) / fc.remainingDays : null;
  const isClosed = closed || s.today_budget_closed;
  return (
    <TCard title="今日の売上" right={<span className="text-xs" style={{ color: SC.sub }}>売上は次の日に入ります</span>}>
      <div className="grid grid-cols-2 gap-2">
        <Box label="今日の予算" value={isClosed ? "定休日" : yen(s.today_budget)} sub={isClosed ? undefined : `目標 ${yen(s.today_target)}`} />
        <Box label={`昨日（${md(s.y_date)}）の実績`} value={yen(s.y_sales)}
          sub={s.y_sales == null ? "まだ入っていません" : <>予算比 {pct(yb)}{yt != null && <span style={{ color: rateColor(yt) }}>・目標比 {pct(yt)}</span>}</>}
          subColor={rateColor(yb)} />
      </div>
      {fc && (
        <div className="flex flex-col gap-1 rounded-[14px] px-3.5 py-3 text-white" style={{ background: SC.accent }}>
          <div className="flex items-baseline justify-between">
            <span className="text-[13px] font-bold">{fc.isClosed ? "今月の実績（確定）" : "今月の着地予想"}</span>
            {!fc.isClosed && <span className="text-xs">残り{fc.remainingDays}日</span>}
          </div>
          <span className="text-[30px] font-semibold tracking-wide" style={{ fontFamily: SC.serif }}>{yen(fc.forecast)}</span>
          <span className="text-xs">
            予算比 {pct(fc.budgetRate)}
            {fc.target != null && <>・目標比 {pct(fc.targetRate)}</>}
            {short != null && <>　・　あと1日 {yen(short)} ずつ上がれば予算どおり</>}
            {short == null && fc.budget != null && fc.forecast != null && !fc.isClosed && fc.forecast >= fc.budget && <>　・　このままなら予算どおり</>}
          </span>
        </div>
      )}
    </TCard>
  );
}

// ---- 今日のシフト ----
const STATUS: Record<string, { label: string; fg: string; bg: string; dot: string }> = {
  work: { label: "勤務中", fg: "#FFFFFF", bg: SC.accent, dot: SC.accent },
  break: { label: "休憩中", fg: SC.text, bg: "#F3D2B0", dot: SC.accent },
  yet: { label: "これから", fg: SC.body, bg: SC.soft, dot: "#B08A6E" },
  done: { label: "退勤", fg: SC.body, bg: "#EFE0D0", dot: "#B08A6E" },
  help: { label: "ヘルプ", fg: "#FFFFFF", bg: "#5B2908", dot: "#5B2908" },
};
export function ShiftToday({ sh, href }: { sh: NonNullable<TodaySummary["shift"]>; href: string }) {
  const short = sh.hours.filter((x) => x.need != null && x.have < x.need);
  const max = Math.max(1, ...sh.hours.map((x) => Math.max(x.have, x.need ?? 0)));
  const msg = sh.people.length === 0 ? "" : short.length === 0 ? "足りています"
    : short.length === 1 ? `${short[0].h}時台が${short[0].need! - short[0].have}人たりない`
    : `${short.length}つの時間帯がたりない（${short[0].h}時台など）`;
  return (
    <TCard title="今日のシフト" right={msg && <span className="text-[13px] font-bold" style={{ color: short.length ? SC.red : SC.green }}>{msg}</span>}>
      {sh.people.length === 0 ? (
        <p className="m-0 text-sm" style={{ color: SC.sub }}>{sh.use_shifts ? "今日のシフトはまだありません。" : "この店はシフトをまだ使っていません。"}</p>
      ) : (
        <>
          <div className="flex h-[78px] items-end gap-1" aria-label="時間ごとの人数（足りている・足りない）">
            {sh.hours.map((x) => {
              const lack = x.need != null && x.have < x.need;
              return (
                <div key={x.h} className="flex min-w-0 flex-1 flex-col items-center gap-[3px]" title={`${x.h}時台 ${x.have}人${x.need != null ? `（必要${x.need}人）` : ""}`}>
                  <div className="w-full rounded" style={{ height: `${Math.max(4, Math.round((Math.max(x.have, lack ? x.need! : 0) / max) * 58))}px`, background: lack ? "#F3D2B0" : x.have ? SC.accent : SC.soft, border: lack ? `1px dashed ${SC.red}` : undefined }} />
                  <span className="text-[10px]" style={{ color: SC.sub }}>{x.h}</span>
                </div>
              );
            })}
          </div>
          <div className="flex gap-3 text-xs" style={{ color: SC.body }}>
            <span><span className="mr-1 inline-block h-2.5 w-2.5 rounded-[3px] align-middle" style={{ background: SC.accent }} />足りている</span>
            <span><span className="mr-1 inline-block h-2.5 w-2.5 rounded-[3px] align-middle" style={{ background: "#F3D2B0", border: `1px dashed ${SC.red}` }} />足りない</span>
          </div>
          <div className="flex flex-col">
            {sh.people.map((p, i) => {
              const st = STATUS[p.help && p.status === "yet" ? "help" : p.status] ?? STATUS.yet;
              return (
                <div key={i} className="flex items-center gap-2.5 py-2" style={{ borderTop: "1px solid rgba(91,41,8,0.1)" }}>
                  <span className="h-2 w-2 flex-none rounded-full" style={{ background: st.dot }} aria-hidden="true" />
                  <span className="min-w-0 flex-1 truncate text-[15px] font-bold">{p.name}{p.help && p.home && <span className="ml-1 text-xs font-normal" style={{ color: SC.sub }}>（{p.home}）</span>}</span>
                  <span className="whitespace-nowrap text-[13px]" style={{ color: SC.body }}>{hm(p.start)}〜{hm(p.end)}</span>
                  <span className="min-w-11 whitespace-nowrap rounded-full px-2 py-0.5 text-center text-[11px] font-bold" style={{ color: st.fg, background: st.bg }}>{p.help && p.status !== "yet" ? `ヘルプ・${st.label}` : st.label}</span>
                </div>
              );
            })}
          </div>
        </>
      )}
      <Link href={href} className="flex min-h-11 items-center justify-center rounded-xl text-sm font-bold" style={{ border: `1px solid ${SC.accent}`, color: SC.strong }}>シフト表を開く ›</Link>
    </TCard>
  );
}

// ---- やること ----
const TODO_TAG: Record<string, { tag: string; fg: string; bg: string }> = {
  overdue: { tag: "期限切れ", fg: "#FFFFFF", bg: SC.red },
  today: { tag: "今日まで", fg: "#FFFFFF", bg: SC.accent },
  check: { tag: "確かめる", fg: SC.text, bg: "#F3D2B0" },
  report: { tag: "日報", fg: SC.text, bg: SC.soft },
  library: { tag: "読む", fg: SC.text, bg: "#FBDDC0" },
};
export function TodoToday({ todo }: { todo: TodaySummary["todo"] }) {
  return (
    <TCard title="やること" right={todo.length > 0 && <span className="text-[13px] font-bold" style={{ color: SC.strong }}>{todo.length}件</span>}>
      {todo.length === 0 ? <p className="m-0 text-sm" style={{ color: SC.sub }}>今日のやることはありません。</p> : (
        <div className="-mt-1 flex flex-col">
          {todo.map((d, i) => {
            const t = TODO_TAG[d.kind] ?? TODO_TAG.report;
            return (
              <Link key={i} href={d.href} className="flex min-h-[52px] items-center gap-2.5 py-1.5" style={{ borderTop: "1px solid rgba(91,41,8,0.1)", color: SC.text }}>
                <span className="w-[62px] flex-none rounded-lg px-1.5 py-0.5 text-center text-[11px] font-bold" style={{ color: t.fg, background: t.bg }}>{t.tag}</span>
                <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="truncate text-sm font-bold">{d.title}</span>
                  <span className="text-xs" style={{ color: SC.sub }}>{d.sub}</span>
                </span>
                <span className="text-base" style={{ color: SC.strong }} aria-hidden="true">›</span>
              </Link>
            );
          })}
        </div>
      )}
    </TCard>
  );
}

// ---- 人時売上（今月） ----
export function SphToday({ sph, monthLabel, href }: { sph: Sph | null | undefined; monthLabel: string; href: string }) {
  const has = sph && sph.visible !== false && (sph.days ?? 0) > 0;
  return (
    <TCard title={`人時売上（${monthLabel}）`} right={<Link href={href} className="flex min-h-11 items-center text-[13px] font-bold" style={{ color: SC.strong }}>シミュレーター ›</Link>}>
      {has ? (
        <div className="grid grid-cols-3 gap-2">
          {[["実績", sph!.sph_actual], ["目標", sph!.sph_target], ["直近4週", sph!.sph_recent]].map(([l, v]) => (
            <div key={l as string} className="flex min-w-0 flex-col gap-0.5 rounded-xl p-2.5" style={{ background: SC.box }}>
              <span className="text-[11px]" style={{ color: SC.sub }}>{l}</span>
              <span className="truncate text-lg font-bold">{yen(v as number | null)}</span>
            </div>
          ))}
        </div>
      ) : <p className="m-0 text-sm" style={{ color: SC.sub }}>この月はまだシフトが入っていません。シミュレーターでシフトを入れると、人時売上が出ます。</p>}
    </TCard>
  );
}

// ---- よく使うボタン ----
export function QuickTiles({ links }: { links: QuickLink[] }) {
  if (links.length === 0) return null;
  return (
    <section className={`${cardCls} grid grid-cols-3 gap-2 p-3.5`} style={{ background: SC.card }}>
      {links.map((l) => (
        <Link key={l.label} href={l.href} className="flex min-h-16 flex-col items-center justify-center gap-1 rounded-xl text-center text-xs font-bold" style={{ background: SC.box, color: SC.text }}>
          <span className="h-[22px] w-[22px] rounded-[7px]" style={{ background: SC.accent }} aria-hidden="true" />{l.label}
        </Link>
      ))}
    </section>
  );
}
