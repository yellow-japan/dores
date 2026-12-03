import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { featureStates, widgetAvailable } from "@/lib/widgets";
import { getOverdueTasks } from "@/lib/tasks";
import TaskListItem from "@/components/tasks/TaskListItem";

// 期限切れ一覧（本部・エリア長・店長・部署責任者）。3日以上を上に強調。RLSで範囲は絞られる。
export default async function OverduePage() {
  const supabase = await createClient();
  const states = await featureStates(supabase);
  if (!widgetAvailable(states, "task")) {
    return <div className="space-y-4"><h1 className="text-xl font-black text-white">期限切れ一覧</h1><p className="rounded-xl bg-white/10 px-3 py-3 text-sm text-white/80">この会社ではタスクはまだ使えません。</p></div>;
  }
  const rows = await getOverdueTasks(supabase);
  const over3 = rows.filter((t) => t.over3);
  const rest = rows.filter((t) => !t.over3);

  return (
    <div className="space-y-5">
      <nav className="text-xs text-white/55"><Link href="/tasks" className="hover:underline">タスク</Link><span className="mx-1">›</span><span className="text-white/80">期限切れ一覧</span></nav>
      <h1 className="text-xl font-black text-white">期限切れ一覧</h1>

      {rows.length === 0 ? (
        <p className="rounded-xl bg-emerald-400/10 px-3 py-3 text-sm text-emerald-100">期限切れのタスクはありません。</p>
      ) : (
        <>
          {over3.length > 0 && (
            <section className="space-y-2">
              <h2 className="text-sm font-bold text-rose-300">3日以上すぎている（{over3.length}）</h2>
              <ul className="space-y-2">{over3.map((t) => <li key={t.id}><TaskListItem t={t} /></li>)}</ul>
            </section>
          )}
          {rest.length > 0 && (
            <section className="space-y-2">
              <h2 className="text-sm font-bold text-white/80">期限切れ（{rest.length}）</h2>
              <ul className="space-y-2">{rest.map((t) => <li key={t.id}><TaskListItem t={t} /></li>)}</ul>
            </section>
          )}
        </>
      )}
    </div>
  );
}
