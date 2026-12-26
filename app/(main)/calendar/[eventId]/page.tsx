import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { getMe } from "@/lib/data";
import { featureStates, widgetAvailable } from "@/lib/widgets";
import { getEventDetail, jstDateOf, jstTimeOf, WEEKDAYS } from "@/lib/calendar";
import EventControls from "@/components/calendar/EventControls";

export default async function EventDetailPage({ params, searchParams }: { params: Promise<{ eventId: string }>; searchParams: Promise<{ d?: string }> }) {
  const supabase = await createClient();
  const states = await featureStates(supabase);
  const { eventId } = await params;
  const { d } = await searchParams;
  if (!widgetAvailable(states, "calendar")) {
    return <div className="space-y-4"><h1 className="dores-title-cream text-xl font-black text-ink">予定</h1><p className="rounded-xl bg-surface px-3 py-3 text-sm text-ink">この会社ではカレンダーはまだ使えません。</p></div>;
  }
  const me = await getMe(supabase);
  const detail = await getEventDetail(supabase, eventId, me?.id ?? null);
  if (!detail) {
    return <div className="space-y-4"><Link href="/calendar" className="text-sm text-ink-sub hover:text-ink">← カレンダー</Link><p className="rounded-xl bg-surface px-3 py-3 text-sm text-ink">予定が見つかりません。</p></div>;
  }
  const { ev } = detail;
  const occDate = /^\d{4}-\d{2}-\d{2}$/.test(d ?? "") ? d! : jstDateOf(new Date(ev.starts_at));
  const dow = WEEKDAYS[new Date(`${occDate}T00:00:00+09:00`).getUTCDay()];

  // 資料ファイルの一時URL（見てよい人だけ＝RLSで取れるときだけ署名できる）
  const fileLinks: Record<string, string> = {};
  for (const a of detail.attachments) {
    if (a.kind === "file" && a.storage_path) {
      const { data: sig } = await supabase.storage.from("calendar-files").createSignedUrl(a.storage_path, 300);
      if (sig?.signedUrl) fileLinks[a.id] = sig.signedUrl;
    }
  }

  return (
    <div className="space-y-4">
      <Link href="/calendar" className="text-sm text-ink-sub hover:text-ink">← カレンダー</Link>

      <section className="space-y-3 rounded-3xl border border-line bg-surface p-4 ">
        <div className="flex items-start gap-2.5">
          <span className="mt-1 h-10 w-1.5 shrink-0 rounded-full" style={{ background: ev.type_color }} />
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className={`text-lg font-black ${ev.status === "cancelled" ? "text-ink-sub line-through" : "text-ink"}`}>{ev.title}</h1>
              {ev.status === "cancelled" && <span className="rounded bg-[#FBE9E4] px-2 py-0.5 text-xs font-bold text-ink">中止</span>}
              {ev.status === "changed" && <span className="rounded bg-surface-soft px-2 py-0.5 text-xs font-bold text-ink">変更あり</span>}
            </div>
            {ev.type_name && <p className="mt-0.5 text-xs text-ink-sub">{ev.type_name}</p>}
          </div>
        </div>

        <dl className="space-y-1.5 text-sm">
          <div className="flex gap-2"><dt className="w-16 shrink-0 text-ink-sub">日時</dt>
            <dd className="text-ink">{Number(occDate.slice(5, 7))}月{Number(occDate.slice(8, 10))}日（{dow}）{ev.all_day ? " 終日" : ` ${jstTimeOf(new Date(ev.starts_at))}${ev.ends_at ? `〜${jstTimeOf(new Date(ev.ends_at))}` : ""}`}</dd>
          </div>
          {ev.location_text && <div className="flex gap-2"><dt className="w-16 shrink-0 text-ink-sub">場所</dt>
            <dd className="text-ink">{ev.location_text}{ev.location_url && <> ・ <a href={ev.location_url} target="_blank" rel="noopener noreferrer" className="text-[#2F5D8A] underline">地図</a></>}</dd></div>}
          {ev.meeting_url && <div className="flex gap-2"><dt className="w-16 shrink-0 text-ink-sub">オンライン</dt>
            <dd><a href={ev.meeting_url} target="_blank" rel="noopener noreferrer" className="text-[#2F5D8A] underline">会議に入る</a></dd></div>}
          {detail.targetSummary.length > 0 && <div className="flex gap-2"><dt className="w-16 shrink-0 text-ink-sub">対象</dt>
            <dd className="text-ink">{detail.targetSummary.join(" ／ ")}</dd></div>}
        </dl>

        {ev.body && <p className="whitespace-pre-wrap rounded-xl bg-surface-soft px-3 py-2 text-sm text-ink">{ev.body}</p>}

        {detail.attachments.length > 0 && (
          <div className="space-y-1.5">
            <p className="text-xs text-ink-sub">資料</p>
            {detail.attachments.map((a) => {
              const href = a.kind === "link" ? a.url : fileLinks[a.id];
              return href
                ? <a key={a.id} href={href} target="_blank" rel="noopener noreferrer" className="block rounded-lg border border-line bg-surface-soft px-3 py-2 text-sm text-[#2F5D8A] underline hover:bg-[#F7E3CC]">{a.title}</a>
                : <p key={a.id} className="rounded-lg border border-line bg-surface-soft px-3 py-2 text-sm text-ink-sub">{a.title}（開けません）</p>;
            })}
          </div>
        )}
      </section>

      <EventControls
        eventId={eventId} occurrenceDate={occDate} takeAttendance={ev.take_attendance}
        myAttendance={detail.myAttendance} canManage={detail.canManage}
        cancelled={ev.status === "cancelled"} isRecurring={ev.recur_freq !== "none"}
      />

      {/* 出欠の一覧（本部・作成者） */}
      {detail.canManage && ev.take_attendance && detail.roster && (
        <section className="space-y-2 rounded-2xl border border-line bg-surface p-4">
          <p className="text-sm font-bold text-ink">出欠の状況</p>
          <div className="grid grid-cols-3 gap-2 text-center text-sm">
            <div className="rounded-lg bg-[#E6EDDC] py-2"><p className="text-lg font-black text-[#4E6B2E]">{detail.roster.yes.length}</p><p className="text-xs text-ink-sub">出る</p></div>
            <div className="rounded-lg bg-[#FBE9E4] py-2"><p className="text-lg font-black text-danger">{detail.roster.no.length}</p><p className="text-xs text-ink-sub">出ない</p></div>
            <div className="rounded-lg bg-surface-soft py-2"><p className="text-lg font-black text-ink">{detail.roster.pending.length}</p><p className="text-xs text-ink-sub">まだ</p></div>
          </div>
          {detail.roster.no.length > 0 && (
            <div className="text-xs text-ink-sub">
              <p className="mt-1 font-bold text-ink">出ない</p>
              {detail.roster.no.map((r) => <p key={r.person_id}>・{r.name}{r.reason ? `（${r.reason}）` : ""}</p>)}
            </div>
          )}
          {detail.roster.pending.length > 0 && (
            <p className="text-xs text-ink-sub">まだ：{detail.roster.pending.map((r) => r.name).join("、")}</p>
          )}
        </section>
      )}
    </div>
  );
}
