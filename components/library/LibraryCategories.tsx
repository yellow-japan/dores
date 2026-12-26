"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { saveCategory, archiveCategory, moveCategory } from "@/app/(main)/library/actions";
import { LB, LbShell, LbTitle, cardStyle, btnGhost, btnPrimary, inputStyle } from "@/components/library/ui";
import { TEMPLATE_LABEL, type Audience, type CategoryRow, type Template } from "@/lib/library";

// 区分の設定（本部）：大区分の一覧・小区分を足す・しまう・名前・見せる人の最初の設定・お知らせの最初の設定・ひな形・並べかえ
export default function LibraryCategories({ categories }: { categories: CategoryRow[] }) {
  const router = useRouter();
  const [open, setOpen] = useState<string | null>(categories.find((c) => !c.parent_id && !c.archived)?.id ?? null);
  const [newBig, setNewBig] = useState("");
  const [newSub, setNewSub] = useState("");
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const bigs = categories.filter((c) => !c.parent_id);
  const run = async (p: Promise<{ ok: boolean; error: string | null }>) => {
    setBusy(true); setMsg(""); const r = await p; setBusy(false);
    if (!r.ok) setMsg(r.error ?? "できませんでした"); else router.refresh();
    return r.ok;
  };
  const save = (c: CategoryRow, patch: { name?: string; aud?: Audience; notify?: boolean; tpl?: Template }) =>
    run(saveCategory({ id: c.id, parentId: c.parent_id, name: patch.name ?? c.name, defaultAudience: patch.aud ?? null, defaultNotify: patch.notify ?? null, defaultTemplate: patch.tpl ?? null }));

  return (
    <LbShell back={{ href: "/library", label: "ライブラリー" }} badge="本部">
      <LbTitle>区分の設定</LbTitle>
      <p className="m-0 text-[13px] leading-relaxed" style={{ color: LB.sub }}>大きい区分（レシピ・サービスなど）と、その中の小さい区分（オムライス・洋食など）を作れます。↑↓ で並べかえ。</p>
      {msg && <p className="m-0 text-sm font-bold" style={{ color: LB.red }}>{msg}</p>}

      {bigs.map((c, idx) => {
        const isOpen = open === c.id;
        const subs = categories.filter((s) => s.parent_id === c.id);
        const staff = c.default_audience?.who === "staff";
        return (
          <div key={c.id} className="flex flex-col gap-2.5 p-3" style={{ ...cardStyle, opacity: c.archived ? 0.6 : 1 }}>
            <div className="flex items-center gap-2">
              <div className="flex flex-none flex-col gap-1">
                <button onClick={() => run(moveCategory({ id: c.id, dir: -1 }))} disabled={busy || idx === 0} aria-label="上へ" className="h-8 w-9 rounded-lg text-xs disabled:opacity-30" style={btnGhost}>↑</button>
                <button onClick={() => run(moveCategory({ id: c.id, dir: 1 }))} disabled={busy || idx === bigs.length - 1} aria-label="下へ" className="h-8 w-9 rounded-lg text-xs disabled:opacity-30" style={btnGhost}>↓</button>
              </div>
              <button onClick={() => setOpen(isOpen ? null : c.id)} aria-expanded={isOpen} className="min-h-11 flex-1 text-left text-base font-bold">
                {c.name}{c.archived && <span className="ml-1 text-xs font-normal" style={{ color: LB.sub }}>（しまっています）</span>}
              </button>
              <span className="text-xs" style={{ color: LB.sub }}>{staff ? "社員だけ" : "全員"}</span>
              <span className="rounded-full px-2 text-[11px]" style={{ color: c.default_notify ? LB.strong : LB.sub, border: `1px solid ${c.default_notify ? LB.strong : LB.sub}` }}>お知らせ：{c.default_notify ? "する" : "しない"}</span>
              <span className="text-sm" style={{ color: LB.sub }} aria-hidden="true">{isOpen ? "▾" : "▸"}</span>
            </div>
            {isOpen && (
              <div className="flex flex-col gap-2.5">
                <div className="flex items-center justify-between gap-2 rounded-[10px] px-2.5 py-2" style={{ background: "#FFF3E6" }}>
                  <span className="text-[13px] leading-snug">新しく作ったときの<br />お知らせ（最初の設定）</span>
                  <button onClick={() => save(c, { notify: !c.default_notify })} disabled={busy} aria-pressed={c.default_notify} className="min-h-11 min-w-24 rounded-[10px] text-sm font-bold"
                    style={c.default_notify ? { background: LB.accent, color: "#FFFFFF", border: `1px solid ${LB.strong}` } : { background: "transparent", color: LB.body, border: `1px solid ${LB.sub}` }}>{c.default_notify ? "する" : "しない"}</button>
                </div>
                <div className="grid grid-cols-2 gap-2 text-[13px]" style={{ color: LB.sub }}>
                  <label className="flex flex-col gap-1">見せる人（最初の設定）
                    <select value={staff ? "staff" : "all"} disabled={busy} onChange={(e) => save(c, { aud: { ...(c.default_audience ?? { where: "all" }), who: e.target.value as "all" | "staff", where: c.default_audience?.where ?? "all" } })} className="min-h-11 rounded-[10px] px-2 text-sm" style={inputStyle}>
                      <option value="all">全員（アルバイトも）</option><option value="staff">社員だけ</option>
                    </select>
                  </label>
                  <label className="flex flex-col gap-1">ひな形（最初の設定）
                    <select value={c.default_template} disabled={busy} onChange={(e) => save(c, { tpl: e.target.value as Template })} className="min-h-11 rounded-[10px] px-2 text-sm" style={inputStyle}>
                      {(Object.keys(TEMPLATE_LABEL) as Template[]).map((t) => <option key={t} value={t}>{TEMPLATE_LABEL[t]}</option>)}
                    </select>
                  </label>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {subs.filter((s) => !s.archived).map((s) => (
                    <span key={s.id} className="flex items-center gap-1 rounded-full py-0.5 pl-3 pr-1 text-[13px]" style={{ border: `1px solid ${LB.line}` }}>
                      {s.name}
                      <button onClick={() => { const n = window.prompt("小さい区分の名前", s.name); if (n && n.trim() && n !== s.name) save(s, { name: n.trim() }); }} aria-label={`${s.name} の名前を変える`} className="h-8 w-8 rounded-full text-xs" style={{ color: LB.sub }}>✎</button>
                      <button onClick={() => { if (window.confirm(`「${s.name}」をしまいますか？（中のページは消えません）`)) run(archiveCategory({ id: s.id, archived: true })); }} aria-label={`${s.name} をしまう`} className="h-8 w-8 rounded-full text-xs" style={{ color: LB.sub }}>✕</button>
                    </span>
                  ))}
                  {subs.filter((s) => s.archived).map((s) => (
                    <button key={s.id} onClick={() => run(archiveCategory({ id: s.id, archived: false }))} className="min-h-9 rounded-full px-3 text-[12px]" style={{ border: `1px dashed ${LB.line}`, color: LB.sub }}>{s.name}（もどす）</button>
                  ))}
                  {subs.length === 0 && <span className="text-xs" style={{ color: LB.sub }}>小さい区分はまだありません。</span>}
                </div>
                <form className="flex gap-2" onSubmit={async (e) => { e.preventDefault(); if (!newSub.trim()) return; if (await run(saveCategory({ id: null, parentId: c.id, name: newSub.trim() }))) setNewSub(""); }}>
                  <input value={newSub} onChange={(e) => setNewSub(e.target.value)} placeholder="小さい区分を足す（例：パスタ）" aria-label="小さい区分の名前" className="min-h-11 min-w-0 flex-1 rounded-[10px] px-2.5 text-sm" style={inputStyle} />
                  <button disabled={busy} className="min-h-11 min-w-14 rounded-[10px] text-sm font-bold" style={btnPrimary}>足す</button>
                </form>
                <div className="flex flex-wrap gap-2">
                  <button onClick={() => { const n = window.prompt("大きい区分の名前", c.name); if (n && n.trim() && n !== c.name) save(c, { name: n.trim() }); }} className="min-h-11 rounded-[10px] px-3 text-[13px]" style={btnGhost}>名前を変える</button>
                  <button onClick={() => { if (c.archived || window.confirm(`「${c.name}」をしまいますか？（中のページは消えません）`)) run(archiveCategory({ id: c.id, archived: !c.archived })); }} className="min-h-11 rounded-[10px] px-3 text-[13px]" style={btnGhost}>{c.archived ? "もどす" : "しまう"}</button>
                </div>
              </div>
            )}
          </div>
        );
      })}

      <form className="flex gap-2 rounded-2xl p-3" style={{ border: `1px dashed ${LB.line}` }} onSubmit={async (e) => { e.preventDefault(); if (!newBig.trim()) return; if (await run(saveCategory({ id: null, parentId: null, name: newBig.trim() }))) setNewBig(""); }}>
        <input value={newBig} onChange={(e) => setNewBig(e.target.value)} placeholder="大きい区分を足す（例：衛生）" aria-label="大きい区分の名前" className="min-h-11 min-w-0 flex-1 rounded-[10px] px-2.5 text-sm" style={inputStyle} />
        <button disabled={busy} className="min-h-11 min-w-16 rounded-[10px] text-sm font-bold" style={btnPrimary}>足す</button>
      </form>
      <p className="m-0 text-xs leading-relaxed" style={{ color: LB.sub }}>「しまう」にした区分は一覧から消えますが、中のページは消えません。1つのページを2つの小さい区分に入れられます（例：チキンライス → オムライス・仕込み）。お知らせの最初の設定は、次の回から使います。</p>
    </LbShell>
  );
}
