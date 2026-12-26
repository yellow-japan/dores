import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { isMas, getImportLogs, getImportedDays, getSalesConfig, IMPORT_STATUS_LABEL, IMPORT_SOURCE_LABEL } from "@/lib/sales";
import SalesImportPanel from "@/components/sales/SalesImportPanel";
import ImportCalendar from "@/components/sales/ImportCalendar";
import { sc, STATUS_COLOR } from "@/components/sales/ui";

function jstToday(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Tokyo", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
}

export default async function SalesImportPage({ searchParams }: { searchParams: Promise<{ ym?: string }> }) {
  const supabase = await createClient();
  if (!(await isMas(supabase))) {
    return <div className="space-y-4"><h1 className={sc.h1}>売上の取り込み</h1><p className={sc.item + " text-sm text-white/80"}>これを使えるのは本部だけです。</p></div>;
  }

  const sp = await searchParams;
  const today = jstToday();
  const ym = /^\d{4}-\d{2}$/.test(sp.ym ?? "") ? sp.ym! : today.slice(0, 7);

  const [logs, days, config] = await Promise.all([
    getImportLogs(supabase),
    getImportedDays(supabase, ym),
    getSalesConfig(supabase),
  ]);

  const [y, m] = ym.split("-").map(Number);
  const prev = new Date(Date.UTC(y, m - 2, 1)); const next = new Date(Date.UTC(y, m, 1));
  const ymStr = (d: Date) => `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h1 className={sc.h1}>売上の取り込み</h1>
        <Link href="/sales/stores" className={sc.btnSub}>店名の対応表</Link>
      </div>

      <SalesImportPanel config={config} />

      {/* カレンダー */}
      <section className={sc.card + " space-y-2"}>
        <div className="flex items-center justify-between">
          <h2 className={sc.h2}>取り込みカレンダー</h2>
          <div className="flex items-center gap-2 text-sm">
            <Link href={`/sales/import?ym=${ymStr(prev)}`} className={sc.btnSub}>←</Link>
            <span className="text-white/80">{y}年{m}月</span>
            <Link href={`/sales/import?ym=${ymStr(next)}`} className={sc.btnSub}>→</Link>
          </div>
        </div>
        <ImportCalendar ym={ym} days={[...days]} today={today} />
      </section>

      {/* 取り込みの記録 */}
      <section className={sc.card + " space-y-2"}>
        <h2 className={sc.h2}>取り込みの記録</h2>
        {logs.length === 0 ? <p className="text-sm text-white/55">まだ記録がありません。</p> : (
          <div className="space-y-1.5">
            {logs.map((l) => (
              <div key={l.id} className={`${sc.item} text-sm`}>
                <div className="flex items-center justify-between gap-2">
                  <span className="min-w-0 truncate text-white/85">{l.source_file}</span>
                  <span className={`shrink-0 font-bold ${STATUS_COLOR[l.status]}`}>{IMPORT_STATUS_LABEL[l.status]}</span>
                </div>
                <p className="text-xs text-white/50">
                  {l.period_from ?? "日付不明"}{l.period_from !== l.period_to ? `〜${l.period_to ?? ""}` : ""}
                  ・{IMPORT_SOURCE_LABEL[l.source] ?? l.source}・取り込み {l.imported_count}店
                  {l.held_rows.length > 0 && <>・保留 {l.held_rows.length}店</>}
                  {l.moved_to && <>・<span className={l.moved_to === "要確認" ? "text-amber-300/90" : l.moved_to === "移動できませんでした" ? "text-rose-300/90" : "text-white/55"}>{l.moved_to === "移動できませんでした" ? "移動できず" : `→${l.moved_to}`}</span></>}
                </p>
                {l.held_rows.length > 0 && (
                  <p className="mt-0.5 text-xs text-amber-300/90">知らない店名：{l.held_rows.map((h) => h.name).join("、")}（対応表で決めてください）</p>
                )}
                {l.note && l.status !== "success" && <p className="mt-0.5 text-xs text-white/60">{l.note}</p>}
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
