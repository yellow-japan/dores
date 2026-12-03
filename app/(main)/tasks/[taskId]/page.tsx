import Link from "next/link";
import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getMe } from "@/lib/data";
import { featureStates, widgetAvailable } from "@/lib/widgets";
import { getTaskDetail, getCreateOptions, KIND_LABEL, STATUS_LABEL } from "@/lib/tasks";
import TaskControls from "@/components/tasks/TaskControls";
import BroadcastPanel from "@/components/tasks/BroadcastPanel";

function fmt(date: string | null): string {
  if (!date) return "期限なし";
  return new Intl.DateTimeFormat("ja-JP", { year: "numeric", month: "long", day: "numeric", weekday: "short", timeZone: "Asia/Tokyo" }).format(new Date(date + "T00:00:00+09:00"));
}

export default async function TaskDetailPage({ params }: { params: Promise<{ taskId: string }> }) {
  const { taskId } = await params;
  const supabase = await createClient();
  const me = await getMe(supabase);
  const states = await featureStates(supabase);
  if (!widgetAvailable(states, "task")) notFound();

  const detail = await getTaskDetail(supabase, taskId);
  if (!detail) notFound();

  // 一斉タスクは、店ごとの完了パネル用に「会社ID」と「自分が押せる店」を用意する
  let tenantId = "";
  let manageableStoreIds: string[] = [];
  if (detail.kind === "broadcast") {
    const [{ data: tid }, options] = await Promise.all([
      supabase.rpc("current_acting_tenant_id"),
      me ? getCreateOptions(supabase, me.id) : Promise.resolve(null),
    ]);
    tenantId = (tid as string) ?? "";
    manageableStoreIds = options ? options.managerStores.map((s) => s.id) : [];
  }

  return (
    <div className="space-y-4">
      <nav className="text-xs text-white/55">
        <Link href="/tasks" className="hover:underline">タスク</Link>
        <span className="mx-1">›</span>
        <span className="text-white/80">{KIND_LABEL[detail.kind]}</span>
      </nav>

      <section className="rounded-2xl border border-white/15 bg-black/30 p-4 backdrop-blur-md">
        <div className="flex items-start gap-2">
          <span className="shrink-0 rounded-md border border-white/15 bg-white/10 px-2 py-0.5 text-[11px] font-bold text-white/70">{KIND_LABEL[detail.kind]}</span>
          <h1 className="text-lg font-black text-white">{detail.title}</h1>
        </div>
        {detail.body && <p className="mt-2 whitespace-pre-wrap text-sm text-white/80">{detail.body}</p>}
        <dl className="mt-3 space-y-1.5 text-sm">
          <div className="flex justify-between"><dt className="text-white/55">期限</dt><dd className={detail.status !== "done" && detail.due_on && detail.due_on < new Date().toISOString().slice(0,10) ? "font-bold text-rose-300" : "text-white/90"}>{fmt(detail.due_on)}</dd></div>
          {detail.place && <div className="flex justify-between"><dt className="text-white/55">{detail.kind === "store" ? "店舗" : detail.kind === "department" ? "部署" : "対象"}</dt><dd className="text-white/90">{detail.place}</dd></div>}
          {detail.kind !== "broadcast" && <div className="flex justify-between"><dt className="text-white/55">担当</dt><dd className="text-white/90">{detail.assignee_name ?? "（未定）"}</dd></div>}
          <div className="flex justify-between"><dt className="text-white/55">状態</dt><dd className="text-white/90">{STATUS_LABEL[detail.status]}</dd></div>
          {detail.created_by_name && <div className="flex justify-between"><dt className="text-white/55">作成</dt><dd className="text-white/70">{detail.created_by_name}</dd></div>}
          {detail.completed_at && <div className="flex justify-between"><dt className="text-white/55">完了</dt><dd className="text-white/90">{detail.completed_by_name ?? "—"}{detail.completed_on_time === false && <span className="ml-2 rounded bg-rose-500/80 px-1.5 py-0.5 text-[10px] font-bold text-white">期限後</span>}</dd></div>}
          {detail.sourceNoticeTitle && <div className="flex justify-between"><dt className="text-white/55">お知らせ発</dt><dd className="truncate text-white/70">{detail.sourceNoticeTitle}</dd></div>}
        </dl>
      </section>

      {detail.kind === "broadcast" ? (
        <section className="rounded-2xl border border-white/12 bg-black/25 p-4 backdrop-blur-md">
          <BroadcastPanel taskId={detail.id} tenantId={tenantId} targets={detail.targets} manageableStoreIds={manageableStoreIds} />
          {detail.checklist.length > 0 && (
            <div className="mt-4 border-t border-white/10 pt-3">
              <TaskControls taskId={detail.id} status={detail.status} canEdit={detail.canEdit} checklist={detail.checklist} dueOn={detail.due_on} />
            </div>
          )}
        </section>
      ) : (
        <section className="rounded-2xl border border-white/12 bg-black/25 p-4 backdrop-blur-md">
          <TaskControls taskId={detail.id} status={detail.status} canEdit={detail.canEdit} checklist={detail.checklist} dueOn={detail.due_on} />
        </section>
      )}

      {detail.extensions.length > 0 && (
        <section className="rounded-2xl border border-white/10 bg-black/20 p-4">
          <h2 className="mb-2 text-sm font-bold text-white/80">期限の延長の記録</h2>
          <ul className="space-y-1.5 text-xs">
            {detail.extensions.map((e, i) => (
              <li key={i} className="flex flex-wrap gap-x-2 text-white/60">
                <span className="text-white/80">{e.from_due ?? "なし"} → {e.to_due ?? "なし"}</span>
                <span>・{e.reason}</span>
                {e.by_name && <span className="text-white/40">（{e.by_name}）</span>}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
