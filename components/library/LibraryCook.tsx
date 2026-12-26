"use client";
/* eslint-disable @next/next/no-img-element -- 写真は Storage の期限つきリンク（next/image の設定がいらない <img> で出す） */
import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { LB, LbShell, cardStyle } from "@/components/library/ui";
import type { Step } from "@/lib/library";

type Sentinel = { release: () => Promise<void> };

// つくるモード：1手順ずつ・大きい字・画面を消さない（Wake Lock が使えるときだけ。使えなくてもエラーにしない）
export default function LibraryCook({ id, title, steps, urls }: { id: string; title: string; steps: Step[]; urls: Record<string, string> }) {
  const router = useRouter();
  const [i, setI] = useState(0);
  const [awake, setAwake] = useState(false);
  useEffect(() => {
    let lock: Sentinel | null = null;
    let gone = false;
    const take = async () => {
      try {
        const wl = (navigator as unknown as { wakeLock?: { request: (t: "screen") => Promise<Sentinel> } }).wakeLock;
        if (!wl || document.visibilityState !== "visible") return;
        lock = await wl.request("screen");
        if (gone) { lock.release().catch(() => {}); return; }
        setAwake(true);
      } catch { /* 使えない端末はそのまま */ }
    };
    take();
    const onVis = () => { if (document.visibilityState === "visible") take(); };
    document.addEventListener("visibilitychange", onVis);
    return () => { gone = true; document.removeEventListener("visibilitychange", onVis); lock?.release().catch(() => {}); };
  }, []);

  if (steps.length === 0) {
    return <LbShell back={{ href: `/library/${id}`, label: "もどる" }}><p className="m-0 text-sm" style={{ color: LB.sub }}>このページには手順がありません。</p></LbShell>;
  }
  const s = steps[Math.min(i, steps.length - 1)];
  const last = i >= steps.length - 1;
  return (
    <LbShell>
      <div className="flex items-center justify-between gap-2">
        <Link href={`/library/${id}`} className="flex min-h-11 items-center text-sm" style={{ color: LB.sub }}>✕ とじる</Link>
        <span className="truncate text-sm" style={{ color: LB.sub }}>{title}</span>
      </div>
      <div className="flex gap-1.5" aria-hidden="true">
        {steps.map((_, k) => <div key={k} className="h-1.5 flex-1 rounded" style={{ background: k <= i ? LB.accent : LB.soft }} />)}
      </div>
      <span className="text-[15px] font-bold" style={{ color: LB.strong }}>手順 {i + 1} / {steps.length}</span>
      {s.path && urls[s.path] && <img src={urls[s.path]} alt="" className="w-full rounded-2xl object-cover" />}
      {s.video && <div className="flex aspect-video w-full items-center justify-center rounded-2xl text-sm" style={{ background: LB.soft, color: LB.body }}>動画（次の回で使えます）：{s.video}</div>}
      <p className="m-0 min-h-[30vh] whitespace-pre-line text-2xl font-medium leading-relaxed">{s.text}</p>
      {s.tip && <div className="px-3 py-2.5 text-[15px] leading-relaxed" style={{ ...cardStyle, borderRadius: 12, color: LB.body }}>⚠ {s.tip}</div>}
      <div className="flex gap-2.5">
        <button onClick={() => setI((v) => Math.max(0, v - 1))} disabled={i === 0} className="min-h-[60px] flex-1 rounded-2xl text-[17px] font-bold disabled:opacity-40" style={{ ...cardStyle, color: LB.text }}>‹ もどる</button>
        <button onClick={() => (last ? router.push(`/library/${id}`) : setI((v) => v + 1))} className="min-h-[60px] flex-[2] rounded-2xl text-[17px] font-bold text-white" style={{ background: LB.accent }}>
          {last ? "できた！" : "つぎへ ›"}
        </button>
      </div>
      <p className="m-0 text-center text-xs" style={{ color: LB.sub }}>{awake ? "画面は消えません。手がふさがっていても見られます" : "この端末では画面が消えることがあります"}</p>
    </LbShell>
  );
}
