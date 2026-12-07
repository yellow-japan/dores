"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";

// 運営：会社ごとのホーム画面アイコンを差し替える（公開バケット pwa-icons へアップロード）。
//  置き場の約束：pwa-icons/<会社ID>/icon-192.png・icon-512.png・icon-maskable-512.png・apple-touch-180.png
type Company = { id: string; slug: string; display_name: string; icon_path: string | null };
const SLOTS = [
  { key: "icon-192.png", label: "通常 192px" },
  { key: "icon-512.png", label: "通常 512px" },
  { key: "icon-maskable-512.png", label: "丸切り抜き対応 512px（maskable）" },
  { key: "apple-touch-180.png", label: "iPhone用 180px（apple-touch）" },
];

export default function PwaIconAdmin({ companies }: { companies: Company[] }) {
  const router = useRouter();
  const sb = createClient();
  const [tenantId, setTenantId] = useState<string>(companies[0]?.id ?? "");
  const [files, setFiles] = useState<Record<string, File | null>>({});
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [msg, setMsg] = useState("");

  const current = companies.find((c) => c.id === tenantId);

  async function save() {
    setErr(""); setMsg("");
    if (!tenantId) { setErr("会社を選んでください。"); return; }
    const picked = SLOTS.filter((s) => files[s.key]);
    if (picked.length === 0) { setErr("アップロードする画像を選んでください。"); return; }
    setBusy(true);
    try {
      for (const s of picked) {
        const f = files[s.key]!;
        const { error } = await sb.storage.from("pwa-icons").upload(`${tenantId}/${s.key}`, f, { upsert: true, contentType: "image/png" });
        if (error) throw new Error(error.message);
      }
      const { error } = await sb.rpc("set_tenant_icon_path", { p_tenant: tenantId, p_path: tenantId });
      if (error) throw new Error(error.message.replace(/^.*:\s*/, ""));
      setMsg("アイコンを設定しました。");
      setFiles({});
      router.refresh();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "できませんでした。");
    } finally {
      setBusy(false);
    }
  }

  async function reset() {
    setErr(""); setMsg(""); setBusy(true);
    const { error } = await sb.rpc("set_tenant_icon_path", { p_tenant: tenantId, p_path: null });
    setBusy(false);
    if (error) { setErr(error.message.replace(/^.*:\s*/, "")); return; }
    setMsg("既定（同梱/DO'reS）に戻しました。");
    router.refresh();
  }

  const field = "rounded-lg border border-white/15 bg-black/30 px-3 py-2 text-sm text-white outline-none focus:border-white/40";

  return (
    <section className="space-y-3 rounded-2xl border border-white/12 bg-black/25 p-4 backdrop-blur-md">
      <h2 className="text-base font-bold text-white">ホーム画面アイコン</h2>
      <p className="text-xs text-white/55">会社ごとに、スマホのホーム画面アイコンを差し替えられます（PNG）。設定しない会社は、同梱アイコンか DO&rsquo;reS 共通になります。</p>

      <label className="block space-y-1">
        <span className="text-xs text-white/55">会社</span>
        <select value={tenantId} onChange={(e) => { setTenantId(e.target.value); setFiles({}); setMsg(""); setErr(""); }} className={`${field} w-full`}>
          {companies.map((c) => <option key={c.id} value={c.id}>{c.display_name}（{c.slug}）{c.icon_path ? "・設定済み" : ""}</option>)}
        </select>
      </label>

      <div className="space-y-2">
        {SLOTS.map((s) => (
          <label key={s.key} className="flex items-center justify-between gap-2 rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-sm text-white">
            <span className="min-w-0 truncate">{s.label}</span>
            <input type="file" accept="image/png" onChange={(e) => setFiles((p) => ({ ...p, [s.key]: e.target.files?.[0] ?? null }))}
              className="max-w-[55%] text-xs text-white/70 file:mr-2 file:rounded file:border-0 file:bg-white/15 file:px-2 file:py-1 file:text-xs file:text-white" />
          </label>
        ))}
      </div>

      {err && <p className="rounded-lg bg-rose-500/20 px-3 py-2 text-sm text-rose-100">{err}</p>}
      {msg && <p className="rounded-lg bg-emerald-400/15 px-3 py-2 text-sm text-emerald-100">{msg}</p>}

      <div className="flex flex-wrap gap-2">
        <button onClick={save} disabled={busy} className="rounded-lg bg-white px-4 py-2 text-sm font-black text-black hover:bg-white/90 disabled:opacity-60">{busy ? "保存中…" : "この会社に設定"}</button>
        {current?.icon_path && <button onClick={reset} disabled={busy} className="rounded-lg border border-white/15 bg-white/10 px-4 py-2 text-sm font-bold text-white hover:bg-white/20">既定に戻す</button>}
      </div>
    </section>
  );
}
