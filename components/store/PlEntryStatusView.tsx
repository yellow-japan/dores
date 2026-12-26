// PL の入力状況の一覧。マスは「未入力（灰）・下書き（黄）・確定（緑）」。押すとその店・その月の入力の画面へ。
import Link from "next/link";
import { type PlEntryStatus, monthsBetween } from "@/lib/pl-entry";
import { PageHeader, Card, chipCls } from "@/components/ui/cream";

const CELL = {
  none: { cls: "bg-[#E4DED6] text-ink-sub", label: "未入力", mark: "" },
  draft: { cls: "bg-[#F6D36B] text-ink", label: "下書き", mark: "下" },
  confirmed: { cls: "bg-[#4E6B2E] text-white", label: "確定", mark: "✓" },
} as const;

export default function PlEntryStatusView({ status, from, to, fc, isMas }: { status: PlEntryStatus; from: string; to: string; fc: boolean; isMas: boolean }) {
  const months = monthsBetween(from, to);
  const byKey = new Map(status.cells.map((c) => [`${c.store_id}:${c.month.slice(0, 10)}`, c.status]));
  const count = { confirmed: 0, draft: 0, none: 0 };
  for (const s of status.stores) for (const m of months) count[byKey.get(`${s.id}:${m}`) ?? "none"]++;
  const areas: { name: string; stores: PlEntryStatus["stores"] }[] = [];
  for (const s of status.stores) { let g = areas.find((a) => a.name === s.area_name); if (!g) { g = { name: s.area_name, stores: [] }; areas.push(g); } g.stores.push(s); }

  return (
    <div className="flex flex-col gap-4">
      <PageHeader title="PLの入力状況" back={{ href: "/pl", label: "PL 全店一覧" }}
        sub="マスを押すと、その店・その月の入力の画面が開きます。"
        right={isMas ? (
          <span className="flex flex-wrap gap-2">
            <Link href="/pl/delegates" className={chipCls(false)}>入力を任せる人</Link>
            <Link href="/pl/aliases" className={chipCls(false)}>科目の読みかえ</Link>
          </span>
        ) : undefined} />
      <Card className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center gap-2 text-sm">
          {(["confirmed", "draft", "none"] as const).map((k) => (
            <span key={k} className="inline-flex items-center gap-1.5">
              <span className={`inline-grid h-6 w-6 place-items-center rounded-md text-xs font-bold ${CELL[k].cls}`}>{CELL[k].mark}</span>
              {CELL[k].label} <b className="tabular-nums">{count[k]}</b>
            </span>
          ))}
          <Link href={fc ? "/pl/entry" : "/pl/entry?fc=1"} className={`${chipCls(fc)} ml-auto`}>FCを含める</Link>
        </div>
        <div className="-mx-4 overflow-x-auto px-4">
          <table className="border-separate border-spacing-1 text-sm">
            <thead>
              <tr>
                <th className="sticky left-0 z-10 bg-surface px-1 text-left text-xs font-normal text-ink-sub">店</th>
                {months.map((m) => (
                  <th key={m} className="px-0.5 text-center text-xs font-normal text-ink-sub">
                    {m.slice(5, 7) === "01" || m === months[0] ? <span className="block">{m.slice(0, 4)}</span> : <span className="block">&nbsp;</span>}
                    {Number(m.slice(5, 7))}月
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {areas.map((a) => (
                <AreaRows key={a.name} name={a.name} stores={a.stores} months={months} byKey={byKey} />
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}

function AreaRows({ name, stores, months, byKey }: { name: string; stores: PlEntryStatus["stores"]; months: string[]; byKey: Map<string, "draft" | "confirmed"> }) {
  return (
    <>
      <tr><td colSpan={months.length + 1} className="sticky left-0 bg-surface pt-2 text-xs font-bold text-accent-strong">{name}</td></tr>
      {stores.map((s) => (
        <tr key={s.id}>
          <td className="sticky left-0 z-10 max-w-[9em] truncate bg-surface pr-2 text-left font-bold text-ink">
            {s.name}{s.operation_type === "fc" && <span className="ml-1 text-xs font-normal text-ink-sub">FC</span>}
          </td>
          {months.map((m) => {
            const st = byKey.get(`${s.id}:${m}`) ?? "none";
            return (
              <td key={m} className="p-0">
                <Link href={`/store/pl?s=${s.id}&m=${m.slice(0, 7)}`} title={`${s.name} ${Number(m.slice(5, 7))}月：${CELL[st].label}`}
                  aria-label={`${s.name} ${m.slice(0, 4)}年${Number(m.slice(5, 7))}月 ${CELL[st].label}`}
                  className={`grid h-11 w-11 place-items-center rounded-lg text-xs font-bold hover:outline hover:outline-2 hover:outline-accent ${CELL[st].cls}`}>
                  {CELL[st].mark}
                </Link>
              </td>
            );
          })}
        </tr>
      ))}
    </>
  );
}
