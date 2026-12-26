"use client";
/* eslint-disable @next/next/no-img-element -- 写真は Storage の期限つきリンク（next/image の設定がいらない <img> で出す） */
import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { markRead } from "@/app/(main)/library/actions";
import { LB, LbShell, LbTitle, Tag, cardStyle } from "@/components/library/ui";
import { mdOf, scaledAmount, type Block, type PageJson } from "@/lib/library";

// ページの見た目（レシピは材料の ×1〜×3・つくるモード。ほかのひな形はブロックを順に）。エディタの「スマホで見る」でも使う。
export default function LibraryPageView({ page, urls, audienceText, preview }: { page: PageJson; urls: Record<string, string>; audienceText: string; preview?: boolean }) {
  const router = useRouter();
  const [mult, setMult] = useState(1);
  const [readAt, setReadAt] = useState(page.read_at);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const isRecipe = page.template === "recipe";
  const cover = page.cover_path ? urls[page.cover_path] : null;
  const allergies = page.blocks.filter((b) => b.type === "caution" && b.level === "allergy" && b.text.trim()) as Extract<Block, { type: "caution" }>[];
  const hasSteps = page.blocks.some((b) => b.type === "steps" && b.items.some((s) => s.text.trim()));
  const published = page.status === "published" && !page.is_draft;

  async function read() {
    if (readAt || busy || preview) return;
    setBusy(true); setErr("");
    const r = await markRead({ id: page.id });
    setBusy(false);
    if (r.ok) { setReadAt(r.readAt ?? new Date().toISOString()); router.refresh(); } else setErr(r.error ?? "記録できませんでした");
  }

  return (
    <LbShell back={preview ? undefined : { href: `/library?c=${page.category_id}`, label: page.category_name }}>
      <div className="-mt-1 flex flex-wrap items-center justify-between gap-2">
        {page.is_draft ? <span className="rounded-full px-2.5 py-0.5 text-xs font-bold text-white" style={{ background: LB.sub }}>下書き（まだ公開していません）</span> : <span />}
        <span className="text-xs" style={{ color: LB.sub }}>{page.version > 0 ? `v${page.version}・${mdOf(page.published_at)} 更新` : ""}</span>
      </div>
      {page.can_edit && !preview && (
        <div className="-mt-2 flex flex-wrap items-center gap-2 text-sm">
          <Link href={`/library/${page.id}/edit`} className="flex min-h-11 items-center rounded-xl px-3 font-bold" style={{ border: `1px solid ${LB.accent}`, color: LB.strong }}>直す（本部）</Link>
          {page.dirty && page.version > 0 && <span className="text-xs" style={{ color: LB.strong }}>まだ公開していない直しがあります</span>}
        </div>
      )}

      {cover ? <img src={cover} alt="" className="aspect-[4/3] w-full rounded-2xl object-cover" />
        : isRecipe && <div className="flex aspect-[4/3] w-full items-end rounded-2xl p-3" style={{ background: "#F3D2B0" }}><span className="rounded-lg px-2 py-1 text-xs" style={{ background: LB.card, color: LB.body }}>完成写真（まだありません）</span></div>}

      <div className="flex flex-col gap-1.5">
        <LbTitle size={30}>{page.title || "（タイトルなし）"}</LbTitle>
        {page.summary && <p className="m-0 text-sm" style={{ color: LB.sub }}>{page.summary}</p>}
        <div className="flex flex-wrap gap-1.5">
          {page.subcategories.map((s) => <Tag key={s.id}>{s.name}</Tag>)}
          {page.tags.map((t, i) => <Tag key={t} strong={i === 0}>{t}</Tag>)}
        </div>
      </div>

      {page.change_note && page.version > 1 && (
        <div className="px-3 py-2.5 text-[13px] leading-relaxed" style={{ ...cardStyle, borderRadius: 12, color: LB.body }}>
          <b style={{ color: LB.strong }}>v{page.version} で変わったところ（{mdOf(page.published_at)}）</b><br />{page.change_note}
        </div>
      )}

      {allergies.map((a) => (
        <div key={a.id} className="px-3 py-2.5 text-[13px] leading-relaxed" style={{ ...cardStyle, borderRadius: 12, color: LB.body }}>
          <b style={{ color: LB.red }}>アレルギー</b>　{a.text}
        </div>
      ))}

      {isRecipe && hasSteps && (
        preview
          ? <span className="flex min-h-[52px] items-center justify-center rounded-2xl text-base font-bold text-white" style={{ background: LB.accent }}>▶ つくるモード（1手順ずつ・大きな字）</span>
          : <Link href={`/library/${page.id}/cook`} className="flex min-h-[52px] items-center justify-center gap-2 rounded-2xl text-base font-bold text-white" style={{ background: LB.accent }}>
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#FFFFFF" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><polygon points="6 4 20 12 6 20 6 4" /></svg>
              つくるモード（1手順ずつ・大きな字）
            </Link>
      )}

      {page.blocks.map((b) => <BlockView key={b.id} b={b} urls={urls} mult={mult} setMult={setMult} skipAllergy={allergies.length > 0} />)}

      {(published || preview) && (
        <button onClick={read} disabled={!!readAt || busy || preview} className="min-h-[52px] rounded-2xl text-base font-bold"
          style={readAt ? { background: "#E6EBD2", color: LB.green, border: "1px solid #5E7A3A" } : { background: LB.soft, color: LB.text, border: `1px solid ${LB.line}` }}>
          {readAt ? `✓ 読みました（${mdOf(readAt)}）` : page.require_read ? "読みました（読んだら押してください）" : "読みました"}
        </button>
      )}
      {err && <p className="m-0 text-center text-sm font-bold" style={{ color: LB.red }}>{err}</p>}
      <p className="m-0 text-center text-xs" style={{ color: LB.sub }}>
        {page.version > 0 ? `v${page.version}・${mdOf(page.published_at)} 更新　／　` : ""}見られる人：{audienceText}{page.created_by_name ? `　／　作った人：${page.created_by_name}` : ""}
      </p>
    </LbShell>
  );
}

function BlockView({ b, urls, mult, setMult, skipAllergy }: { b: Block; urls: Record<string, string>; mult: number; setMult: (n: number) => void; skipAllergy: boolean }) {
  switch (b.type) {
    case "heading":
      return b.text ? <h2 className="m-0 mt-1 text-[21px] font-semibold tracking-wide" style={{ fontFamily: LB.serif }}>{b.text}</h2> : null;
    case "text":
      return b.text ? <p className="m-0 whitespace-pre-line text-[15px] leading-[1.8]">{b.text}</p> : null;
    case "photo":
      return b.path && urls[b.path] ? (
        <figure className="m-0 flex flex-col gap-1">
          <img src={urls[b.path]} alt={b.caption} className="w-full rounded-2xl object-cover" />
          {b.caption && <figcaption className="text-xs" style={{ color: LB.sub }}>{b.caption}</figcaption>}
        </figure>
      ) : null;
    case "ingredients":
      return (
        <div className="flex flex-col gap-3 p-3.5" style={cardStyle}>
          <div className="flex items-center justify-between gap-2">
            <h2 className="m-0 text-[21px] font-semibold tracking-wide" style={{ fontFamily: LB.serif }}>材料{b.servings ? `（${b.servings * mult}食分）` : ""}</h2>
            <div className="flex gap-1.5" role="group" aria-label="仕込み量">
              {[1, 2, 3].map((m) => (
                <button key={m} onClick={() => setMult(m)} aria-pressed={m === mult} className="min-h-11 min-w-11 rounded-[10px] text-sm font-bold"
                  style={m === mult ? { background: LB.accent, color: "#FFFFFF", border: `1px solid ${LB.accent}` } : { background: "transparent", color: LB.body, border: `1px solid ${LB.line}` }}>×{m}</button>
              ))}
            </div>
          </div>
          <div className="flex flex-col">
            {b.items.filter((g) => g.name.trim()).map((g, i) => (
              <div key={i} className="flex justify-between py-2.5 text-[15px]" style={{ borderBottom: `1px solid ${LB.line}` }}>
                <span>{g.name}</span><span className="font-bold">{scaledAmount(g, mult)}</span>
              </div>
            ))}
          </div>
        </div>
      );
    case "steps":
      return (
        <div className="flex flex-col gap-3">
          <h2 className="m-0 mt-1 text-[17px] font-bold">手順</h2>
          {b.items.filter((s) => s.text.trim()).map((s, i) => (
            <div key={i} className="flex flex-col gap-2.5 p-3" style={cardStyle}>
              <div className="flex items-start gap-2.5">
                <span className="flex h-7 w-7 flex-none items-center justify-center rounded-full text-sm font-bold text-white" style={{ background: LB.accent }}>{i + 1}</span>
                <p className="m-0 whitespace-pre-line text-[15px] leading-[1.7]">{s.text}</p>
              </div>
              {s.path && urls[s.path] && <img src={urls[s.path]} alt="" className="w-full rounded-[10px] object-cover" />}
              {s.video && <div className="flex aspect-video w-full items-center justify-center rounded-[10px] text-[13px]" style={{ background: LB.line, color: LB.body }}>動画（次の回で使えます）：{s.video}</div>}
              {s.tip && <div className="rounded-[10px] px-2.5 py-2 text-[13px] leading-relaxed" style={{ background: LB.bg, color: LB.body }}>⚠ {s.tip}</div>}
            </div>
          ))}
        </div>
      );
    case "caution":
      if (b.level === "allergy" && skipAllergy) return null;
      return b.text ? <div className="rounded-xl px-3 py-2.5 text-[14px] leading-relaxed" style={{ background: "#FBDDC0", color: LB.body }}>⚠ {b.text}</div> : null;
    case "check":
      return b.items.some((x) => x.trim()) ? (
        <div className="flex flex-col gap-1.5 p-3.5" style={cardStyle}>
          <span className="text-[13px] font-bold" style={{ color: LB.green }}>チェック</span>
          {b.items.filter((x) => x.trim()).map((x, i) => <label key={i} className="flex min-h-11 items-center gap-2 text-[15px]"><input type="checkbox" className="h-5 w-5" /> {x}</label>)}
        </div>
      ) : null;
    case "point":
      return b.text ? (
        <div className="flex flex-col gap-1.5 p-3.5" style={cardStyle}>
          <span className="text-[13px]" style={{ color: LB.sub }}>{b.title || "ポイント"}</span>
          <p className="m-0 whitespace-pre-line text-[15px] leading-[1.7]">{b.text}</p>
        </div>
      ) : null;
    case "pdf":
      return <div className="rounded-xl p-3 text-[13px]" style={{ border: `1px dashed ${LB.line}`, color: LB.sub }}>PDF{b.title ? `「${b.title}」` : ""}（次の回で使えます）</div>;
    case "video":
      return <div className="flex aspect-video w-full items-center justify-center rounded-2xl text-[13px]" style={{ background: LB.soft, color: LB.body }}>動画{b.title ? `「${b.title}」` : ""}（次の回で使えます）</div>;
  }
}
