"use client";
/* eslint-disable @next/next/no-img-element -- 写真は Storage の期限つきリンク（next/image の設定がいらない <img> で出す） */
import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { savePage, publishPage, signPaths } from "@/app/(main)/library/actions";
import { LB, cardStyle, btnGhost, btnPrimary, inputStyle } from "@/components/library/ui";
import LibraryPageView from "@/components/library/LibraryPageView";
import { ADDABLE, BLOCK_LABEL, TEMPLATE_LABEL, audienceLabel, emptyBlock, newId, templateBlocks,
  type Audience, type Block, type PageJson, type Step, type Template } from "@/lib/library";
import type { EditorOptions } from "@/lib/library-editor-data";

const TEMPLATES: Template[] = ["recipe", "service", "bible", "blank"];
const hm = (d: Date) => `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
const field = "min-h-11 w-full rounded-[10px] px-2.5 text-[15px]";

// ページを作る・直す（本部・パソコン向け）。下書きは自動で保存。「公開する」で新しい版になる（前の版は残る）。
export default function LibraryEditor({ opts, initial, initialCategory, urls: initialUrls }: { opts: EditorOptions; initial: PageJson | null; initialCategory: string; urls: Record<string, string> }) {
  const router = useRouter();
  const sb = useMemo(() => createClient(), []);
  const bigs = opts.categories.filter((c) => !c.parent_id);
  const startCat = bigs.find((c) => c.id === initialCategory) ?? bigs[0];
  const [id, setId] = useState<string | null>(initial?.id ?? null);
  const [categoryId, setCategoryId] = useState(startCat.id);
  const [template, setTemplate] = useState<Template>(initial?.template ?? startCat.default_template);
  const [title, setTitle] = useState(initial?.title ?? "");
  const [summary, setSummary] = useState(initial?.summary ?? "");
  const [blocks, setBlocks] = useState<Block[]>(initial?.blocks?.length ? initial.blocks : templateBlocks(initial?.template ?? startCat.default_template));
  const [tags, setTags] = useState<string[]>(initial?.tags ?? []);
  const [tagInput, setTagInput] = useState("");
  const [audience, setAudience] = useState<Audience>(initial?.audience ?? startCat.default_audience ?? { who: "all", where: "all" });
  const [requireRead, setRequireRead] = useState(initial?.require_read ?? false);
  const [requireApproval, setRequireApproval] = useState(initial?.require_approval ?? false);
  const [subIds, setSubIds] = useState<string[]>(initial?.subcategories.map((s) => s.id) ?? []);
  const [coverPath, setCoverPath] = useState<string | null>(initial?.cover_path ?? null);
  const [urls, setUrls] = useState<Record<string, string>>(initialUrls);
  const [saved, setSaved] = useState<{ at: string | null; state: "idle" | "saving" | "error"; msg?: string }>({ at: null, state: "idle" });
  const [touched, setTouched] = useState(false);
  const [preview, setPreview] = useState(false);
  const [busy, setBusy] = useState(false);
  const version = initial?.version ?? 0;
  const subs = opts.categories.filter((c) => c.parent_id === categoryId);
  const touch = () => setTouched(true);

  const input = () => ({ id, categoryId, template, title, summary, blocks, tags, audience, requireRead, requireApproval, subcategoryIds: subIds, coverPath });
  const latest = useRef(input);
  useEffect(() => { latest.current = input; });
  const saving = useRef<Promise<string | null> | null>(null);

  async function doSave(): Promise<string | null> {
    if (saving.current) await saving.current;
    const run = (async () => {
      setSaved((s) => ({ ...s, state: "saving" }));
      const r = await savePage(latest.current());
      if (!r.ok || !r.id) { setSaved({ at: null, state: "error", msg: r.error ?? "保存できませんでした" }); return null; }
      if (!latest.current().id) { setId(r.id); window.history.replaceState(null, "", `/library/${r.id}/edit`); }
      setSaved({ at: hm(new Date()), state: "idle" });
      return r.id;
    })();
    saving.current = run;
    try { return await run; } finally { saving.current = null; }
  }

  // 自動保存（さわってから1.5秒）
  useEffect(() => {
    if (!touched) return;
    const t = setTimeout(() => { doSave(); }, 1500);
    return () => clearTimeout(t);
  }, [touched, categoryId, template, title, summary, blocks, tags, audience, requireRead, requireApproval, subIds, coverPath]);

  async function upload(file: File): Promise<string | null> {
    const pid = id ?? (await doSave());
    if (!pid) return null;
    const ext = (file.name.split(".").pop() || "jpg").toLowerCase().replace(/[^a-z0-9]/g, "") || "jpg";
    const path = `${opts.tenantId}/${pid}/${newId()}.${ext}`;
    const { error } = await sb.storage.from("library").upload(path, file, { contentType: file.type || undefined, upsert: false });
    if (error) { setSaved({ at: saved.at, state: "error", msg: "写真を入れられませんでした" }); return null; }
    const m = await signPaths({ paths: [path] });
    setUrls((u) => ({ ...u, ...m }));
    return path;
  }

  async function publish() {
    if (!title.trim()) { setSaved({ at: saved.at, state: "error", msg: "タイトルを入れてください" }); return; }
    const note = version > 0 ? window.prompt("どこを直したか（ひとこと・なくてもOK）") : "";
    if (note === null) return;
    setBusy(true);
    const pid = await doSave();
    if (!pid) { setBusy(false); return; }
    const r = await publishPage({ id: pid, note: note || undefined });
    setBusy(false);
    if (!r.ok) { setSaved({ at: saved.at, state: "error", msg: r.error ?? "公開できませんでした" }); return; }
    router.push(`/library/${pid}`);
  }

  function pickTemplate(t: Template) {
    if (t === template) return;
    // 中身（文字・写真）が入っていれば、入れかえる前に確かめる
    const hasContent = blocks.some((b) => JSON.stringify(b).replace(/"(id|type|level|title|path)":(null|"[^"]*")/g, "").match(/":"[^"]+"/));
    if (hasContent && !window.confirm("ひな形を変えると、ブロックをひな形のものに入れかえます（今の中身は消えます）。よろしいですか？")) return;
    setTemplate(t); setBlocks(templateBlocks(t)); touch();
  }
  const setBlock = (i: number, b: Block) => { setBlocks((bs) => bs.map((x, k) => (k === i ? b : x))); touch(); };
  const moveBlock = (i: number, d: -1 | 1) => { setBlocks((bs) => { const n = [...bs]; const j = i + d; if (j < 0 || j >= n.length) return bs; [n[i], n[j]] = [n[j], n[i]]; return n; }); touch(); };
  const removeBlock = (i: number) => { if (!window.confirm("このブロックを消しますか？")) return; setBlocks((bs) => bs.filter((_, k) => k !== i)); touch(); };
  const addTag = () => { const t = tagInput.trim(); if (t && !tags.includes(t)) { setTags([...tags, t]); touch(); } setTagInput(""); };
  const toggleSub = (sid: string) => {
    setSubIds((s) => (s.includes(sid) ? s.filter((x) => x !== sid) : s.length >= 2 ? s : [...s, sid])); touch();
  };
  const catName = bigs.find((c) => c.id === categoryId)?.name ?? "";

  const previewPage: PageJson = {
    id: id ?? "new", category_id: categoryId, category_name: catName, template, status: "draft", version, dirty: true, audience,
    require_read: requireRead, require_approval: requireApproval, published_at: initial?.published_at ?? null, updated_at: new Date().toISOString(), read_at: null, can_edit: false,
    subcategories: subs.filter((s) => subIds.includes(s.id)).map((s) => ({ id: s.id, name: s.name })), created_by_name: initial?.created_by_name ?? null, updated_by_name: null,
    title, summary, blocks, tags, cover_path: coverPath, is_draft: true,
  };
  const rankName = opts.ranks.find((r) => r.id === audience.rank_id)?.name;

  return (
    <div className="mx-auto w-full max-w-6xl rounded-3xl p-4 sm:p-6" style={{ background: LB.bg, color: LB.text, fontFamily: LB.sans }}>
      {/* 上：タイトル・保存の状態・スマホで見る・公開 */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-[260px] flex-1 flex-col gap-1">
          <span className="text-[13px]" style={{ color: LB.sub }}>
            <Link href="/library" style={{ color: LB.sub }}>ライブラリー</Link> › {catName} › {id ? "編集" : "新しいページ"}{version > 0 ? `（公開中 v${version}）` : ""}
          </span>
          <input value={title} onChange={(e) => { setTitle(e.target.value); touch(); }} placeholder="タイトル（例：ふわとろオムライス）" aria-label="タイトル"
            className="w-full min-w-0 bg-transparent text-[30px] font-semibold tracking-wider outline-none" style={{ fontFamily: LB.serif }} />
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <span className="rounded-full px-3 py-1 text-[13px]" style={{ color: saved.state === "error" ? LB.red : LB.strong, border: `1px solid ${LB.edge}` }}>
            {saved.state === "saving" ? "保存しています…" : saved.state === "error" ? saved.msg : saved.at ? `下書き・自動保存 ${saved.at}` : id ? "下書き" : "まだ保存していません"}
          </span>
          <button onClick={() => setPreview(true)} className="min-h-11 rounded-xl px-4 text-sm" style={{ ...cardStyle, borderRadius: 12 }}>スマホで見る</button>
          <button onClick={publish} disabled={busy} className="min-h-11 rounded-xl px-5 text-[15px] font-bold disabled:opacity-50" style={btnPrimary}>{version > 0 ? `公開する（v${version + 1}）` : "公開する"}</button>
        </div>
      </div>

      <div className="mt-4 flex flex-wrap items-start gap-4">
        {/* 左：ひな形とブロック */}
        <div className="flex min-w-0 flex-[999_1_560px] flex-col gap-3">
          <div className="flex flex-wrap items-center gap-2 text-[13px]" style={{ color: LB.sub }}>
            <span>ひな形：</span>
            {TEMPLATES.map((t) => (
              <button key={t} onClick={() => pickTemplate(t)} aria-pressed={t === template} className="min-h-11 rounded-full px-3.5"
                style={t === template ? { border: `1px solid ${LB.accent}`, color: LB.strong, fontWeight: 700 } : { border: `1px solid ${LB.line}`, color: LB.body }}>{TEMPLATE_LABEL[t]}</button>
            ))}
          </div>

          {blocks.map((b, i) => (
            <div key={b.id} className="flex gap-3 px-3.5 py-3" style={cardStyle}>
              <div className="flex flex-none flex-col items-center gap-1 pt-1">
                <button onClick={() => moveBlock(i, -1)} disabled={i === 0} aria-label="上へ" className="h-9 w-9 rounded-lg text-sm disabled:opacity-30" style={btnGhost}>↑</button>
                <button onClick={() => moveBlock(i, 1)} disabled={i === blocks.length - 1} aria-label="下へ" className="h-9 w-9 rounded-lg text-sm disabled:opacity-30" style={btnGhost}>↓</button>
                <button onClick={() => removeBlock(i)} aria-label="消す" className="h-9 w-9 rounded-lg text-sm" style={{ ...btnGhost, color: LB.red }}>✕</button>
              </div>
              <div className="flex min-w-0 flex-1 flex-col gap-2">
                <span className="text-xs font-bold" style={{ color: b.type === "caution" ? LB.red : b.type === "steps" ? LB.strong : b.type === "check" ? LB.green : LB.sub }}>{BLOCK_LABEL[b.type]}</span>
                <BlockEditor b={b} set={(nb) => setBlock(i, nb)} urls={urls} upload={upload} />
              </div>
            </div>
          ))}

          <div className="flex flex-wrap items-center gap-2 rounded-2xl p-3" style={{ border: `1px dashed ${LB.line}` }}>
            <span className="mr-1 text-[13px]" style={{ color: LB.sub }}>＋ ブロックを足す</span>
            {ADDABLE.map((t) => (
              <button key={t} onClick={() => { setBlocks((bs) => [...bs, emptyBlock(t)]); touch(); }} className="min-h-11 rounded-[10px] px-3 text-[13px]" style={inputStyle}>{BLOCK_LABEL[t]}</button>
            ))}
          </div>
        </div>

        {/* 右：写真・見せる人・分類とタグ・公開のしかた */}
        <div className="flex min-w-0 flex-[1_1_300px] flex-col gap-3">
          <Panel title="ひとことと写真">
            <input value={summary} onChange={(e) => { setSummary(e.target.value); touch(); }} placeholder="ひとこと（一覧に出る。例：キッチン・8分）" className={field} style={inputStyle} />
            <PhotoField path={coverPath} urls={urls} upload={upload} onChange={(p) => { setCoverPath(p); touch(); }} label="いちばん上の写真（完成写真など）" />
          </Panel>

          <Panel title="見せる人">
            {([["all", "全員（アルバイトも）"], ["staff", "社員だけ"], ["rank", "ランクで決める（○○以上）"]] as const).map(([v, l]) => (
              <label key={v} className="flex min-h-11 items-center gap-2 text-sm">
                <input type="radio" name="who" checked={audience.who === v} onChange={() => { setAudience({ ...audience, who: v }); touch(); }} className="h-4 w-4" /> {l}
              </label>
            ))}
            {audience.who === "rank" && (
              <select value={audience.rank_id ?? ""} onChange={(e) => { setAudience({ ...audience, rank_id: e.target.value || null }); touch(); }} className={field} style={inputStyle} aria-label="ランク">
                <option value="">ランクをえらぶ</option>
                {opts.ranks.map((r) => <option key={r.id} value={r.id}>{r.name}{r.kind === "part" ? "（アルバイト）" : r.kind === "employee" ? "（社員）" : ""} 以上</option>)}
              </select>
            )}
            <label className="flex flex-col gap-1 text-[13px]" style={{ color: LB.sub }}>店・業態
              <select value={audience.where} onChange={(e) => { setAudience({ ...audience, where: e.target.value as Audience["where"] }); touch(); }} className={field} style={inputStyle}>
                <option value="all">全店</option><option value="brands">業態をえらぶ</option><option value="stores">店をえらぶ</option>
              </select>
            </label>
            {audience.where !== "all" && (
              <div className="flex max-h-48 flex-col gap-0.5 overflow-y-auto rounded-[10px] p-2" style={inputStyle}>
                {(audience.where === "stores" ? opts.stores : opts.brands).map((o) => {
                  const key = audience.where === "stores" ? "store_ids" : "brand_ids";
                  const list = (audience[key] ?? []) as string[];
                  return (
                    <label key={o.id} className="flex min-h-10 items-center gap-2 text-sm">
                      <input type="checkbox" checked={list.includes(o.id)} className="h-4 w-4"
                        onChange={() => { setAudience({ ...audience, [key]: list.includes(o.id) ? list.filter((x) => x !== o.id) : [...list, o.id] }); touch(); }} /> {o.name}
                    </label>
                  );
                })}
              </div>
            )}
            <span className="text-xs" style={{ color: LB.sub }}>いま：{audienceLabel(audience, { rank: rankName, stores: opts.stores.filter((s) => audience.store_ids?.includes(s.id)).map((s) => s.name), brands: opts.brands.filter((b) => audience.brand_ids?.includes(b.id)).map((b) => b.name) })}</span>
          </Panel>

          <Panel title="分類とタグ">
            <label className="flex flex-col gap-1 text-[13px]" style={{ color: LB.sub }}>大きい区分
              <select value={categoryId} onChange={(e) => { setCategoryId(e.target.value); setSubIds([]); touch(); }} className={field} style={inputStyle}>
                {bigs.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </label>
            {subs.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {subs.map((s) => {
                  const on = subIds.includes(s.id);
                  return <button key={s.id} onClick={() => toggleSub(s.id)} aria-pressed={on} disabled={!on && subIds.length >= 2} className="min-h-11 rounded-full px-3 text-[13px] disabled:opacity-40"
                    style={on ? { background: LB.accent, color: "#FFFFFF", border: `1px solid ${LB.accent}` } : { border: `1px solid ${LB.line}`, color: LB.body }}>{s.name}</button>;
                })}
              </div>
            )}
            <span className="text-xs" style={{ color: LB.sub }}>小さい区分は2つまで入れられます（例：オムライス・仕込み）</span>
            <div className="flex flex-wrap gap-1.5">
              {tags.map((t) => (
                <span key={t} className="flex items-center gap-1 rounded-full py-0.5 pl-2.5 pr-1 text-xs" style={{ border: `1px solid ${LB.line}` }}>
                  {t}<button onClick={() => { setTags(tags.filter((x) => x !== t)); touch(); }} aria-label={`${t} を消す`} className="h-7 w-7 rounded-full" style={{ color: LB.sub }}>✕</button>
                </span>
              ))}
            </div>
            <div className="flex gap-2">
              <input value={tagInput} onChange={(e) => setTagInput(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && !e.nativeEvent.isComposing) { e.preventDefault(); addTag(); } }}
                placeholder="タグ（料理名・場面・ポジション・業態）" className={`${field} flex-1`} style={inputStyle} />
              <button onClick={addTag} className="min-h-11 rounded-[10px] px-3 text-sm font-bold" style={btnPrimary}>足す</button>
            </div>
          </Panel>

          <Panel title="公開のしかた">
            <label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" checked={requireRead} onChange={(e) => { setRequireRead(e.target.checked); touch(); }} className="h-4 w-4" /> 「読みました」を付けてもらう</label>
            <label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" checked={requireApproval} onChange={(e) => { setRequireApproval(e.target.checked); touch(); }} className="h-4 w-4" /> 代表の承認がいる（バイブルは必ず）</label>
            <span className="text-xs leading-relaxed" style={{ color: LB.sub }}>直して公開すると新しい版{version > 0 ? `（v${version + 1}）` : ""}になり、前の版は残ります。下書きを直しても、公開するまでは、みんなには前の版が見えます。</span>
          </Panel>
        </div>
      </div>

      {/* スマホで見る */}
      {preview && (
        <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/60 p-4" onClick={() => setPreview(false)}>
          <div className="w-full max-w-[400px]" onClick={(e) => e.stopPropagation()}>
            <div className="mb-2 flex justify-end"><button onClick={() => setPreview(false)} className="min-h-11 rounded-xl px-4 text-sm font-bold" style={{ background: LB.card }}>✕ とじる</button></div>
            <LibraryPageView page={previewPage} urls={urls} audienceText={audienceLabel(audience, { rank: rankName })} preview />
          </div>
        </div>
      )}
    </div>
  );
}

function Panel({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-2.5 p-3.5" style={cardStyle}>
      <h2 className="m-0 text-[15px] font-bold">{title}</h2>
      {children}
    </div>
  );
}

function PhotoField({ path, urls, upload, onChange, label }: { path: string | null | undefined; urls: Record<string, string>; upload: (f: File) => Promise<string | null>; onChange: (p: string | null) => void; label: string }) {
  const [busy, setBusy] = useState(false);
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-[13px]" style={{ color: LB.sub }}>{label}</span>
      {path && urls[path] && <img src={urls[path]} alt="" className="max-h-48 w-full rounded-xl object-cover" />}
      <div className="flex flex-wrap gap-2">
        <label className="flex min-h-11 cursor-pointer items-center rounded-[10px] px-3 text-sm" style={inputStyle}>
          {busy ? "入れています…" : path ? "写真を入れかえる" : "写真をえらぶ"}
          <input type="file" accept="image/*" className="hidden" onChange={async (e) => { const f = e.target.files?.[0]; e.target.value = ""; if (!f) return; setBusy(true); const p = await upload(f); setBusy(false); if (p) onChange(p); }} />
        </label>
        {path && <button onClick={() => onChange(null)} className="min-h-11 rounded-[10px] px-3 text-sm" style={btnGhost}>はずす</button>}
      </div>
    </div>
  );
}

function BlockEditor({ b, set, urls, upload }: { b: Block; set: (b: Block) => void; urls: Record<string, string>; upload: (f: File) => Promise<string | null> }) {
  const ta = "w-full rounded-[10px] px-2.5 py-2 text-[15px] leading-relaxed";
  switch (b.type) {
    case "heading":
      return <input value={b.text} onChange={(e) => set({ ...b, text: e.target.value })} placeholder="見出し" className={field} style={inputStyle} />;
    case "text":
      return <textarea rows={4} value={b.text} onChange={(e) => set({ ...b, text: e.target.value })} placeholder="文章" className={ta} style={inputStyle} />;
    case "photo":
      return (
        <>
          <PhotoField path={b.path} urls={urls} upload={upload} onChange={(p) => set({ ...b, path: p })} label="写真" />
          <input value={b.caption} onChange={(e) => set({ ...b, caption: e.target.value })} placeholder="写真のひとこと（なくてもOK）" className={field} style={inputStyle} />
        </>
      );
    case "ingredients":
      return (
        <div className="flex flex-col gap-2">
          <label className="flex items-center gap-2 text-[13px]" style={{ color: LB.sub }}>
            <input type="number" min={0} value={b.servings || ""} onChange={(e) => set({ ...b, servings: Math.max(0, Number(e.target.value) || 0) })} className="min-h-11 w-20 rounded-[10px] px-2 text-right" style={inputStyle} />
            食分（×2・×3 で分量が変わります。「少々」など数字でないものは変わりません）
          </label>
          {b.items.map((g, k) => (
            <div key={k} className="flex gap-1.5">
              <input value={g.name} onChange={(e) => set({ ...b, items: b.items.map((x, j) => (j === k ? { ...x, name: e.target.value } : x)) })} placeholder="材料" className="min-h-11 min-w-0 flex-[3] rounded-[10px] px-2" style={inputStyle} />
              <input inputMode="decimal" value={g.qty ?? ""} onChange={(e) => { const v = e.target.value.trim(); set({ ...b, items: b.items.map((x, j) => (j === k ? { ...x, qty: v === "" || isNaN(Number(v)) ? null : Number(v) } : x)) }); }} placeholder="数" className="min-h-11 w-16 rounded-[10px] px-2 text-right" style={inputStyle} />
              <input value={g.unit} onChange={(e) => set({ ...b, items: b.items.map((x, j) => (j === k ? { ...x, unit: e.target.value } : x)) })} placeholder="g・個・少々" className="min-h-11 w-20 rounded-[10px] px-2" style={inputStyle} />
              <button onClick={() => set({ ...b, items: b.items.filter((_, j) => j !== k) })} aria-label="この材料を消す" className="h-11 w-11 flex-none rounded-[10px]" style={btnGhost}>✕</button>
            </div>
          ))}
          <button onClick={() => set({ ...b, items: [...b.items, { name: "", qty: null, unit: "" }] })} className="min-h-11 self-start rounded-[10px] px-3 text-sm" style={btnGhost}>＋ 材料</button>
        </div>
      );
    case "steps":
      return (
        <div className="flex flex-col gap-3">
          {b.items.map((s, k) => {
            const up = (p: Partial<Step>) => set({ ...b, items: b.items.map((x, j) => (j === k ? { ...x, ...p } : x)) });
            return (
              <div key={k} className="flex flex-col gap-1.5 rounded-xl p-2.5" style={{ background: LB.bg }}>
                <div className="flex items-start gap-2">
                  <span className="flex h-7 w-7 flex-none items-center justify-center rounded-full text-sm font-bold text-white" style={{ background: LB.accent }}>{k + 1}</span>
                  <textarea rows={2} value={s.text} onChange={(e) => up({ text: e.target.value })} placeholder="この手順ですること" className={ta} style={inputStyle} />
                  <button onClick={() => set({ ...b, items: b.items.filter((_, j) => j !== k) })} aria-label="この手順を消す" className="h-11 w-11 flex-none rounded-[10px]" style={btnGhost}>✕</button>
                </div>
                <input value={s.tip ?? ""} onChange={(e) => up({ tip: e.target.value })} placeholder="⚠ 注意（なくてもOK）" className={field} style={inputStyle} />
                <input value={s.video ?? ""} onChange={(e) => up({ video: e.target.value })} placeholder="動画の名前（動画は次の回で使えます）" className={field} style={inputStyle} />
                <PhotoField path={s.path} urls={urls} upload={upload} onChange={(p) => up({ path: p })} label="写真（なくてもOK）" />
              </div>
            );
          })}
          <button onClick={() => set({ ...b, items: [...b.items, { text: "" }] })} className="min-h-11 self-start rounded-[10px] px-3 text-sm" style={btnGhost}>＋ 手順</button>
        </div>
      );
    case "caution":
      return (
        <div className="flex flex-col gap-1.5">
          <select value={b.level} onChange={(e) => set({ ...b, level: e.target.value as "allergy" | "warn" })} className={field} style={inputStyle}>
            <option value="allergy">アレルギー</option><option value="warn">注意</option>
          </select>
          <input value={b.text} onChange={(e) => set({ ...b, text: e.target.value })} placeholder={b.level === "allergy" ? "例：卵・乳・小麦" : "注意すること"} className={field} style={inputStyle} />
        </div>
      );
    case "check":
      return (
        <div className="flex flex-col gap-1.5">
          {b.items.map((x, k) => (
            <div key={k} className="flex gap-1.5">
              <input value={x} onChange={(e) => set({ ...b, items: b.items.map((y, j) => (j === k ? e.target.value : y)) })} placeholder="□ たしかめること" className={`${field} flex-1`} style={inputStyle} />
              <button onClick={() => set({ ...b, items: b.items.filter((_, j) => j !== k) })} aria-label="消す" className="h-11 w-11 flex-none rounded-[10px]" style={btnGhost}>✕</button>
            </div>
          ))}
          <button onClick={() => set({ ...b, items: [...b.items, ""] })} className="min-h-11 self-start rounded-[10px] px-3 text-sm" style={btnGhost}>＋ チェック</button>
        </div>
      );
    case "point":
      return (
        <>
          <input value={b.title} onChange={(e) => set({ ...b, title: e.target.value })} placeholder="名前（例：盛り付けのポイント）" className={field} style={inputStyle} />
          <textarea rows={3} value={b.text} onChange={(e) => set({ ...b, text: e.target.value })} placeholder="中身" className={ta} style={inputStyle} />
        </>
      );
    case "pdf":
    case "video":
      return (
        <>
          <input value={b.title} onChange={(e) => set({ ...b, title: e.target.value })} placeholder={b.type === "pdf" ? "PDF の名前" : "動画の名前"} className={field} style={inputStyle} />
          <span className="text-xs" style={{ color: LB.sub }}>{b.type === "pdf" ? "PDF" : "動画"}の中身は、次の回で入れられるようになります（ここには置くだけ）。</span>
        </>
      );
  }
}
