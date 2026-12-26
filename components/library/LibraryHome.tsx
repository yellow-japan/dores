"use client";
/* eslint-disable @next/next/no-img-element -- 写真は Storage の期限つきリンク（next/image の設定がいらない <img> で出す） */
import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { LB, LbShell, LbTitle, cardStyle, shadow } from "@/components/library/ui";
import { TEMPLATE_COLOR, TEMPLATE_KIND, type CategoryRow, type ListRow } from "@/lib/library";

export default function LibraryHome(props: {
  categories: CategoryRow[]; selected: string | null; sub: string | null; query: string;
  unread: { id: string; title: string; version: number }[]; rows: ListRow[]; urls: Record<string, string>; isMas: boolean;
}) {
  const router = useRouter();
  const [q, setQ] = useState(props.query);
  const [toast, setToast] = useState("");
  const bigs = props.categories.filter((c) => !c.parent_id);
  const subs = props.selected ? props.categories.filter((c) => c.parent_id === props.selected) : [];
  const cur = bigs.find((c) => c.id === props.selected);
  const go = (p: { c?: string | null; s?: string | null; q?: string }) => {
    const u = new URLSearchParams();
    if (p.q) u.set("q", p.q); else { if (p.c) u.set("c", p.c); if (p.s) u.set("s", p.s); }
    router.push(`/library${u.toString() ? `?${u}` : ""}`);
  };
  const listTitle = props.query ? `「${props.query}」の結果` : cur ? cur.name : "新しいもの";

  return (
    <LbShell back={{ href: "/apps", label: "機能" }}>
      <div className="flex items-end justify-between gap-2">
        <LbTitle>ライブラリー</LbTitle>
        {props.isMas && <Link href={`/library/new${props.selected ? `?c=${props.selected}` : ""}`} className="flex min-h-11 flex-none items-center whitespace-nowrap rounded-xl px-3 text-sm font-bold text-white" style={{ background: LB.accent }}>＋ 作る</Link>}
      </div>

      {/* さがす */}
      <form onSubmit={(e) => { e.preventDefault(); go({ q: q.trim() }); }} className="flex min-h-12 items-center gap-2.5 rounded-xl px-3" style={{ background: LB.soft, border: `1px solid ${LB.line}` }}>
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke={LB.sub} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="7" /><line x1="21" y1="21" x2="16.65" y2="16.65" /></svg>
        <input type="search" value={q} onChange={(e) => { setQ(e.target.value); if (!e.target.value && props.query) go({}); }} placeholder="さがす（例：オムライス・お出迎え）" aria-label="さがす"
          className="min-w-0 flex-1 bg-transparent text-[15px] outline-none" style={{ color: LB.text }} />
        <button type="button" onClick={() => { setToast("声でさがすのは準備中です"); setTimeout(() => setToast(""), 2500); }} aria-label="声でさがす（準備中）"
          className="flex h-11 w-11 items-center justify-center rounded-full" style={{ border: `1px solid ${LB.line}` }}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke={LB.sub} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="9" y="2" width="6" height="12" rx="3" /><path d="M5 10v1a7 7 0 0 0 14 0v-1" /><line x1="12" y1="18" x2="12" y2="22" /></svg>
        </button>
      </form>
      {toast && <p className="-mt-2 text-sm font-bold" style={{ color: LB.strong }}>{toast}</p>}

      {/* 大区分 */}
      {!props.query && (
        <div className="grid grid-cols-2 gap-2.5">
          {bigs.map((c) => {
            const on = c.id === props.selected;
            return (
              <button key={c.id} onClick={() => go(on ? {} : { c: c.id })} aria-pressed={on}
                className="flex min-h-[76px] flex-col justify-between rounded-2xl px-3.5 py-3 text-left" style={{ background: on ? "#FBDDC0" : LB.card, border: `1.5px solid ${LB.edge}` }}>
                <span className="text-base font-bold">{c.name}</span>
                <span className="text-xs" style={{ color: LB.sub }}>{c.page_count}ページ</span>
              </button>
            );
          })}
          {props.isMas && (
            <Link href="/library/categories" className="flex min-h-[76px] flex-col justify-center gap-0.5 rounded-2xl px-3.5 py-3" style={{ border: `1px dashed ${LB.line}`, color: LB.sub }}>
              <span className="text-[15px] font-bold">＋ 区分を足す</span>
              <span className="text-[11px]">本部だけに出ます</span>
            </Link>
          )}
        </div>
      )}

      {/* まだ読んでいないもの */}
      {!props.query && props.unread.length > 0 && (
        <div className="flex flex-col gap-2 px-3.5 py-3" style={cardStyle}>
          <span className="text-[13px] font-bold" style={{ color: LB.strong }}>まだ読んでいないもの {props.unread.length}件</span>
          {props.unread.map((u) => (
            <Link key={u.id} href={`/library/${u.id}`} className="flex min-h-11 items-center justify-between text-sm" style={{ color: LB.body }}>
              <span>{u.title}{u.version > 1 ? `（新しい版 v${u.version}）` : ""}</span><span>›</span>
            </Link>
          ))}
        </div>
      )}

      {/* 一覧 */}
      <div className="flex items-baseline justify-between">
        <h2 className="m-0 text-[21px] font-semibold tracking-wide" style={{ fontFamily: LB.serif }}>{listTitle}</h2>
        <span className="text-xs" style={{ color: LB.sub }}>新しい順</span>
      </div>
      {subs.length > 0 && (
        <div className="-mt-1 flex gap-2 overflow-x-auto pb-0.5" role="group" aria-label="小さい区分">
          {[{ id: null as string | null, name: "すべて" }, ...subs].map((s) => {
            const on = (s.id ?? null) === props.sub;
            return (
              <button key={s.id ?? "all"} onClick={() => go({ c: props.selected, s: s.id })} aria-pressed={on}
                className="min-h-11 flex-none rounded-full px-3.5 text-[13px] font-bold"
                style={on ? { background: LB.accent, color: "#FFFFFF", border: `1px solid ${LB.accent}` } : { background: "transparent", color: LB.body, border: `1px solid ${LB.line}` }}>{s.name}</button>
            );
          })}
        </div>
      )}
      <div className="flex flex-col gap-2.5">
        {props.rows.map((it) => {
          const url = it.cover_path ? props.urls[it.cover_path] : null;
          const draft = it.status === "draft";
          return (
            <Link key={it.id} href={`/library/${it.id}`} className="flex items-center gap-3 p-2.5" style={{ ...cardStyle, boxShadow: shadow }}>
              <div className="flex h-16 w-16 flex-none items-center justify-center overflow-hidden rounded-[10px] text-[11px] font-bold" style={{ background: TEMPLATE_COLOR[it.template] }}>
                {url ? <img src={url} alt="" className="h-full w-full object-cover" /> : TEMPLATE_KIND[it.template]}
              </div>
              <div className="flex min-w-0 flex-1 flex-col gap-1">
                <span className="text-[15px] font-bold">{it.title || "（タイトルなし）"}</span>
                {it.summary && <span className="truncate text-xs" style={{ color: LB.sub }}>{it.summary}</span>}
                <div className="flex flex-wrap gap-1.5">
                  {draft && <span className="rounded-full px-2 text-[11px] font-bold text-white" style={{ background: LB.sub }}>下書き</span>}
                  {[...it.sub_names, ...it.tags].slice(0, 4).map((t) => <span key={t} className="rounded-full px-2 text-[11px]" style={{ border: `1px solid ${LB.line}`, color: LB.body }}>{t}</span>)}
                </div>
              </div>
              {it.read_at && <span className="flex-none text-[11px]" style={{ color: LB.green }}>✓ 読んだ</span>}
            </Link>
          );
        })}
        {props.rows.length === 0 && (
          <p className="m-0 rounded-2xl p-5 text-center text-sm" style={{ color: LB.sub, border: `1px dashed ${LB.line}` }}>
            {props.query ? "見つかりませんでした" : "この区分にはまだページがありません"}
          </p>
        )}
      </div>
    </LbShell>
  );
}
