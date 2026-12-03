"use client";

import { useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/client";

type Comment = { id: string; body: string; created_at: string; author: string };
type Reader = { name: string; at: string };

// 日報のコメント＋既読。開いたら既読を付ける。書いた本人は誰が読んだか分かる。
export default function ReportComments({
  reportId, currentPersonId, currentTenantId, isAuthor,
}: {
  reportId: string; currentPersonId: string; currentTenantId: string; isAuthor: boolean;
}) {
  const [comments, setComments] = useState<Comment[]>([]);
  const [readers, setReaders] = useState<Reader[]>([]);
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);

  async function loadComments() {
    const sb = createClient();
    const { data } = await sb
      .from("daily_report_comments")
      .select("id, body, created_at, people(display_name)")
      .eq("report_id", reportId)
      .order("created_at");
    setComments(((data ?? []) as unknown as { id: string; body: string; created_at: string; people: { display_name: string } | null }[])
      .map((c) => ({ id: c.id, body: c.body, created_at: c.created_at, author: c.people?.display_name ?? "—" })));
  }

  useEffect(() => {
    let alive = true;
    (async () => {
      const sb = createClient();
      // 開いたら既読を付ける（本人が自分のを見るときは付けない）
      if (!isAuthor) {
        try { await sb.from("daily_report_reads").upsert({ report_id: reportId, reader_person_id: currentPersonId }, { onConflict: "report_id,reader_person_id", ignoreDuplicates: true }); } catch { /* ok */ }
      }
      if (!alive) return;
      await loadComments();
      if (isAuthor) {
        const { data } = await sb.from("daily_report_reads").select("read_at, people(display_name)").eq("report_id", reportId).order("read_at");
        if (alive) setReaders(((data ?? []) as unknown as { read_at: string; people: { display_name: string } | null }[]).map((r) => ({ name: r.people?.display_name ?? "—", at: r.read_at })));
      }
    })();
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reportId]);

  async function send() {
    if (!body.trim()) return;
    setBusy(true);
    const { error } = await createClient().from("daily_report_comments").insert({
      tenant_id: currentTenantId, report_id: reportId, author_person_id: currentPersonId, body: body.trim(),
    });
    setBusy(false);
    if (!error) { setBody(""); await loadComments(); }
  }

  return (
    <div className="space-y-3">
      {isAuthor && (
        <p className="text-xs text-white/50">
          既読：{readers.length === 0 ? "まだいません" : readers.map((r) => r.name).join("・")}
        </p>
      )}

      <div className="space-y-2">
        {comments.length === 0 && <p className="text-sm text-white/50">コメントはまだありません。</p>}
        {comments.map((c) => (
          <div key={c.id} className="rounded-xl border border-white/10 bg-white/5 px-3 py-2">
            <div className="flex items-center gap-2">
              <span className="text-sm font-bold text-white">{c.author}</span>
              <span className="ml-auto text-[11px] text-white/40">{new Intl.DateTimeFormat("ja-JP", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Tokyo" }).format(new Date(c.created_at))}</span>
            </div>
            <p className="mt-0.5 whitespace-pre-wrap text-sm text-white/90">{c.body}</p>
          </div>
        ))}
      </div>

      <div className="flex items-end gap-2">
        <textarea value={body} onChange={(e) => setBody(e.target.value)} rows={2} placeholder="コメントを書く"
          className="w-full rounded-xl border border-white/15 bg-white/[0.06] px-3 py-2 text-sm text-white placeholder-white/30 outline-none focus:border-white/40" />
        <button onClick={send} disabled={busy || !body.trim()} className="rounded-xl bg-white px-3 py-2 text-sm font-bold text-black disabled:opacity-50">送る</button>
      </div>
    </div>
  );
}
