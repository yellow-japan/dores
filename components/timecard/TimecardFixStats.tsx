"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { fixTopPeople, setShiftGap } from "@/app/(main)/timecard/actions";
import { TC, TcPage, KIND_LABEL, cardStyle, inputCls, inputStyle, btnPrimary } from "@/components/timecard/tc-ui";

export type StatRow = {
  store_id: string; store_name: string; punches: number; fixes: number; from_staff: number; after_close: number;
  per100: number | string | null; k_out: number; k_in: number; k_break: number; k_other: number; k_no_shift: number;
};
const shiftMonth = (m: string, n: number) => { const d = new Date(m + "-01T00:00:00Z"); d.setUTCMonth(d.getUTCMonth() + n); return d.toISOString().slice(0, 7); };

export default function TimecardFixStats({ month, rows, gapMin }: { month: string; rows: StatRow[]; gapMin: number }) {
  const router = useRouter();
  const [open, setOpen] = useState<string | null>(null);
  const [top, setTop] = useState<Record<string, { name: string; fixes: number; top_kind: string }[] | string>>({});
  const [gap, setGap] = useState(String(gapMin));
  const [msg, setMsg] = useState("");
  const total = rows.reduce((a, r) => a + r.fixes, 0);
  const staff = rows.reduce((a, r) => a + r.from_staff, 0);
  const after = rows.reduce((a, r) => a + r.after_close, 0);
  const maxRate = Math.max(0.1, ...rows.map((r) => Number(r.per100 ?? 0)));
  const color = (v: number) => (v >= 4 ? TC.red : v >= 2 ? TC.accent : TC.green);

  async function showTop(store: string) {
    setTop((t) => ({ ...t, [store]: "読んでいます…" }));
    const r = await fixTopPeople({ store, month: `${month}-01` });
    setTop((t) => ({ ...t, [store]: r.ok ? r.rows : (r.error ?? "見られません") }));
  }
  return (
    <TcPage back={{ href: "/timecard", label: "タイムカード" }} badge="本部" title="打刻を直した記録" sub={`${Number(month.slice(5, 7))}月・打刻100件あたりの直した回数で並べています`}>
      <div className="flex items-center justify-between text-sm">
        <button onClick={() => router.push(`/timecard/fixes?m=${shiftMonth(month, -1)}`)} className="rounded-lg px-2 py-1" style={{ border: `1px solid ${TC.line}` }}>‹ 前の月</button>
        <b>{month.replace("-", "年")}月</b>
        <button onClick={() => router.push(`/timecard/fixes?m=${shiftMonth(month, 1)}`)} className="rounded-lg px-2 py-1" style={{ border: `1px solid ${TC.line}` }}>次の月 ›</button>
      </div>
      <div className="grid grid-cols-3 gap-2">
        {[["直した回数", String(total)], ["本人から", total ? `${Math.round((staff * 100) / total)}%` : "—"], ["締めのあと", String(after)]].map(([l, v]) => (
          <div key={l} className="flex flex-col rounded-[14px] px-2.5 py-3" style={{ background: TC.card }}>
            <span className="text-[11px]" style={{ color: TC.sub }}>{l}</span><span className="text-[22px] font-bold">{v}</span>
          </div>
        ))}
      </div>
      {rows.length === 0 && <p className="text-sm" style={{ color: TC.sub }}>見られる店がありません。</p>}
      {rows.map((r) => {
        const rate = Number(r.per100 ?? 0), isOpen = open === r.store_id, t = top[r.store_id];
        return (
          <div key={r.store_id} className="flex flex-col gap-2 px-3.5 py-3" style={cardStyle(isOpen ? TC.accent : undefined)}>
            <button onClick={() => setOpen(isOpen ? null : r.store_id)} aria-expanded={isOpen} className="flex flex-col gap-2 text-left">
              <div className="flex w-full items-baseline justify-between">
                <span className="text-[15px] font-bold">{r.store_name}</span>
                <span className="text-sm font-bold" style={{ color: color(rate) }}>{r.per100 == null ? "打刻なし" : `${rate}件 / 100打刻`}</span>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded" style={{ background: "#F7E3CC" }} aria-hidden="true">
                <div className="h-1.5 rounded" style={{ width: `${Math.round((rate / maxRate) * 100)}%`, background: color(rate) }} />
              </div>
              <span className="text-xs" style={{ color: TC.sub }}>{r.fixes}回（打刻 {r.punches}件・本人から {r.from_staff}回{r.after_close ? `・締めのあと ${r.after_close}回` : ""}）</span>
            </button>
            {isOpen && (
              <div className="flex flex-col gap-1.5 border-t pt-2 text-[13px]" style={{ borderColor: "rgba(91,41,8,0.1)" }}>
                <span>退勤の押し忘れ　<b>{r.k_out}回</b></span>
                <span>出勤の押し忘れ　<b>{r.k_in}回</b></span>
                <span>休憩のまちがい　<b>{r.k_break}回</b></span>
                <span>そのほか　<b>{r.k_other}回</b></span>
                <span>シフトなしの打刻　<b>{r.k_no_shift}日</b></span>
                {t === undefined && <button onClick={() => showTop(r.store_id)} className="self-start font-bold" style={{ color: TC.accentDark }}>いちばん多い人を見る ›</button>}
                {typeof t === "string" && <span style={{ color: TC.sub }}>{t}</span>}
                {Array.isArray(t) && (t.length === 0 ? <span style={{ color: TC.sub }}>直した人はいません。</span> : (
                  <ul className="flex flex-col gap-0.5">
                    {t.map((p, i) => <li key={i}>{p.name}　<b>{p.fixes}回</b><span style={{ color: TC.sub }}>（多いのは {KIND_LABEL[p.top_kind] ?? p.top_kind}）</span></li>)}
                  </ul>
                ))}
              </div>
            )}
          </div>
        );
      })}
      <div className="flex flex-col gap-2 rounded-[14px] p-3.5 text-[13px]" style={{ background: TC.card }}>
        <span className="font-bold">会社の設定：「シフトずれ」の印</span>
        <span style={{ color: TC.sub }}>シフトの開始・終わりから何分ずれたら「あやしい打刻」に出すか。</span>
        <div className="flex items-center gap-2">
          <input type="number" min={5} max={240} value={gap} onChange={(e) => setGap(e.target.value)} className={`${inputCls} w-24 text-right`} style={inputStyle} />分以上
          <button onClick={async () => { const r = await setShiftGap({ min: Number(gap) }); setMsg(r.ok ? "決めました" : (r.error ?? "")); }} className="min-h-11 rounded-xl px-4 text-sm font-bold" style={btnPrimary}>決める</button>
        </div>
        {msg && <span style={{ color: TC.accentDark }}>{msg}</span>}
      </div>
      <p className="text-xs leading-relaxed" style={{ color: TC.sub }}>直しが多い店は、iPad の置き場所や声かけを見直すきっかけにします。</p>
    </TcPage>
  );
}
