import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { featureStates, stateOf } from "@/lib/widgets";
import { isRecruiter, getFunnel, getRecruiterRates, getRetention, pct } from "@/lib/recruiting";
import { rc } from "@/components/recruiting/ui";

function ymRange(): { from: string; to: string } {
  const now = new Date();
  const to = now.toISOString().slice(0, 10);
  const from = new Date(Date.UTC(now.getUTCFullYear() - 1, now.getUTCMonth(), 1)).toISOString().slice(0, 10);
  return { from, to };
}

export default async function RecruitStatsPage() {
  const supabase = await createClient();
  const states = await featureStates(supabase);
  if (stateOf(states, "recruiting") !== "available") {
    return <div className="space-y-4"><h1 className={rc.h1}>採用の分析</h1><p className={rc.item + " text-sm text-black/80"}>この会社では採用はまだ使えません。</p></div>;
  }
  if (!(await isRecruiter(supabase))) {
    return <div className="space-y-4"><Link href="/recruiting" className={rc.link}>← 採用</Link><p className={rc.item + " text-sm text-black/80"}>分析を見られるのは採用部と本部だけです。</p></div>;
  }
  const { from, to } = ymRange();
  const [funnel, rates, retention] = await Promise.all([getFunnel(supabase, from, to), getRecruiterRates(supabase, from, to), getRetention(supabase)]);

  const byMonth = new Map<string, { applied: number; hired: number }>();
  const byStore = new Map<string, { applied: number; hired: number }>();
  const bySource = new Map<string, { applied: number; hired: number }>();
  const add = (m: Map<string, { applied: number; hired: number }>, k: string, a: number, h: number) => {
    const c = m.get(k) ?? { applied: 0, hired: 0 }; c.applied += a; c.hired += h; m.set(k, c);
  };
  for (const r of funnel) {
    add(byMonth, r.ym, r.applied, r.hired);
    add(byStore, r.store_name ?? "（店なし）", r.applied, r.hired);
    add(bySource, r.source_name ?? "（入口なし）", r.applied, r.hired);
  }

  const Block = ({ title, map }: { title: string; map: Map<string, { applied: number; hired: number }> }) => (
    <section className={`space-y-2 ${rc.card}`}>
      <h2 className={rc.h2}>{title}</h2>
      {map.size === 0 ? <p className="text-sm text-black/60">データがありません。</p> : (
        <table className="w-full text-sm">
          <thead><tr className="text-black/50"><th className="py-1 text-left font-medium"></th><th className="text-right font-medium">応募</th><th className="text-right font-medium">採用</th><th className="text-right font-medium">採用率</th></tr></thead>
          <tbody>
            {[...map.entries()].sort().map(([k, v]) => (
              <tr key={k} className="border-t border-black/15"><td className="py-1.5 text-black/85">{k}</td><td className="text-right text-black">{v.applied}</td><td className="text-right text-black">{v.hired}</td><td className="text-right font-bold text-black">{pct(v.hired, v.applied)}</td></tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );

  return (
    <div className={rc.screen + " space-y-4"}>
      <div className="flex items-center gap-2">
        <Link href="/recruiting" className={rc.link}>← 採用</Link>
        <h1 className={rc.h1}>採用の分析</h1>
      </div>
      <p className="text-xs text-black/50">期間：{from} 〜 {to}（直近1年）</p>

      <Block title="月ごと" map={byMonth} />
      <Block title="店舗ごと" map={byStore} />
      <Block title="応募の入口ごと" map={bySource} />

      <section className={`space-y-2 ${rc.card}`}>
        <h2 className={rc.h2}>面接官ごと（採用率・不採用率）</h2>
        {rates.length === 0 ? <p className="text-sm text-black/60">データがありません。</p> : (
          <table className="w-full text-sm">
            <thead><tr className="text-black/50"><th className="py-1 text-left font-medium">面接官</th><th className="text-right font-medium">判定</th><th className="text-right font-medium">採用率</th><th className="text-right font-medium">不採用率</th></tr></thead>
            <tbody>
              {rates.map((r) => (
                <tr key={r.interviewer_name} className="border-t border-black/15"><td className="py-1.5 text-black/85">{r.interviewer_name}</td><td className="text-right text-black">{r.decided}</td><td className="text-right font-bold text-emerald-800">{pct(r.hired, r.decided)}</td><td className="text-right text-black/70">{pct(r.rejected, r.decided)}</td></tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      <section className={`space-y-2 ${rc.card}`}>
        <h2 className={rc.h2}>面接官ごとの継続率</h2>
        <p className="text-xs text-black/50">その面接官が採用した子が、1・3・6か月後に在籍しているか（対象＝その月数が経った人）。</p>
        {retention.length === 0 ? <p className="text-sm text-black/60">データがありません。</p> : (
          <table className="w-full text-sm">
            <thead><tr className="text-black/50"><th className="py-1 text-left font-medium">面接官</th><th className="text-right font-medium">採用</th><th className="text-right font-medium">1か月</th><th className="text-right font-medium">3か月</th><th className="text-right font-medium">6か月</th></tr></thead>
            <tbody>
              {retention.map((r) => (
                <tr key={r.interviewer_name} className="border-t border-black/15">
                  <td className="py-1.5 text-black/85">{r.interviewer_name}</td>
                  <td className="text-right text-black">{r.hired}</td>
                  <td className="text-right text-black">{pct(r.stay1, r.elig1)}</td>
                  <td className="text-right text-black">{pct(r.stay3, r.elig3)}</td>
                  <td className="text-right font-bold text-black">{pct(r.stay6, r.elig6)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </div>
  );
}
