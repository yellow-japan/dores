import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { getMe } from "@/lib/data";
import { featureStates, widgetAvailable } from "@/lib/widgets";
import { canUseTasks, getMyTasks, getCreateOptions } from "@/lib/tasks";
import TaskCreateForm from "@/components/tasks/TaskCreateForm";
import TaskListItem from "@/components/tasks/TaskListItem";

// タスクのトップ：自分のタスク（期限切れを上に）＋作る＋（管理職は）期限切れ一覧・（本部は）部署の登録。
export default async function TasksPage() {
  const supabase = await createClient();
  const me = await getMe(supabase);
  const states = await featureStates(supabase);

  if (!widgetAvailable(states, "task")) {
    return <div className="space-y-4"><h1 className="text-xl font-black text-white">タスク</h1><p className="rounded-xl bg-white/10 px-3 py-3 text-sm text-white/80">この会社ではタスクはまだ使えません。</p></div>;
  }
  if (!me || !(await canUseTasks(supabase))) {
    return <div className="space-y-4"><h1 className="text-xl font-black text-white">タスク</h1><p className="rounded-xl bg-white/10 px-3 py-3 text-sm text-white/80">タスクを使えるのは社員です。</p></div>;
  }

  const [tasks, options] = await Promise.all([getMyTasks(supabase, me.id), getCreateOptions(supabase, me.id)]);
  const isManager = options.isMas || options.managerStores.length > 0 || options.myDepartments.length > 0;
  const overdueCount = tasks.filter((t) => t.overdue).length;

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-black text-white">タスク</h1>
        <div className="flex gap-2">
          {isManager && <Link href="/tasks/overdue" className="rounded-lg border border-white/15 bg-white/10 px-3 py-1.5 text-xs font-bold text-white hover:bg-white/20">期限切れ一覧</Link>}
          {options.isMas && <Link href="/tasks/departments" className="rounded-lg border border-white/15 bg-white/10 px-3 py-1.5 text-xs font-bold text-white hover:bg-white/20">部署の登録</Link>}
        </div>
      </div>

      <TaskCreateForm options={options} />

      <section className="space-y-2">
        <div className="flex items-center gap-2">
          <h2 className="text-base font-bold text-white">自分のタスク</h2>
          {overdueCount > 0 && <span className="rounded-full bg-rose-500/90 px-2 py-0.5 text-xs font-bold text-white">期限切れ {overdueCount}</span>}
        </div>
        {tasks.length === 0 ? (
          <p className="rounded-xl bg-white/10 px-3 py-3 text-sm text-white/80">いまあなたのタスクはありません。</p>
        ) : (
          <ul className="space-y-2">{tasks.map((t) => <li key={t.id}><TaskListItem t={t} /></li>)}</ul>
        )}
      </section>
    </div>
  );
}
