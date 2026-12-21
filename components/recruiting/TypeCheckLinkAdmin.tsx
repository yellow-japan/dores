"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { rc } from "@/components/recruiting/ui";
import { createTrialLink, revokeTrialLink } from "@/app/(main)/type-check/actions";

// 本部：スタッフ用の診断リンク（店ごと・期限つき）。リンクは作ったときに1回だけ表示（あとからは出せない）。
export default function TypeCheckLinkAdmin({ stores, links }: {
  stores: { id: string; name: string }[];
  links: { id: string; store: string; expires: string; active: boolean }[];
}) {
  const router = useRouter();
  const [store, setStore] = useState(stores[0]?.id ?? "");
  const [days, setDays] = useState("14");
  const [url, setUrl] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function make() {
    setBusy(true); setMsg(null); setUrl(null);
    const r = await createTrialLink(store, Number(days) || 14);
    setBusy(false);
    if (r.ok && r.token) { setUrl(`${window.location.origin}/type-check/trial?t=${r.token}`); router.refresh(); }
    else setMsg(r.error ?? "作れませんでした");
  }
  async function stop(id: string) {
    if (!window.confirm("このリンクを止めますか？（止めると、もう答えられません）")) return;
    const r = await revokeTrialLink(id);
    setMsg(r.ok ? "止めました" : r.error ?? "止められませんでした");
    if (r.ok) router.refresh();
  }

  return (
    <section className={rc.cardLg + " space-y-2"}>
      <h2 className={rc.h2}>スタッフ用の診断リンク</h2>
      <p className="text-xs text-black/60">店のスタッフ（ログインした人）に v4 の24問（飛ばせる）を試してもらうリンクです。その店に所属している人だけ答えられます。本人に結果は見せません。</p>
      <div className="flex flex-wrap items-end gap-2">
        <label><span className={rc.label}>店</span>
          <select value={store} onChange={(e) => setStore(e.target.value)} className={rc.field}>
            {stores.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </label>
        <label><span className={rc.label}>期限（日）</span>
          <input inputMode="numeric" value={days} onChange={(e) => setDays(e.target.value)} className={rc.field + " w-20"} />
        </label>
        <button type="button" onClick={make} disabled={busy || !store} className={rc.btn}>{busy ? "作成中…" : "リンクを作る"}</button>
      </div>
      {url && (
        <div className={rc.inner + " space-y-1"}>
          <p className="text-xs font-bold text-black">できました（このリンクは今だけ表示します。LINEなどでその店のスタッフに送ってください）</p>
          <p className="break-all text-xs text-black">{url}</p>
          <button type="button" onClick={() => navigator.clipboard?.writeText(url)} className={rc.btnSub}>コピー</button>
        </div>
      )}
      {msg && <p className="text-xs text-black/70">{msg}</p>}
      {links.length > 0 && (
        <div className="space-y-1">
          {links.map((l) => (
            <div key={l.id} className={rc.item + " flex items-center justify-between text-xs"}>
              <span>{l.store}・{l.expires} まで・{l.active ? "使える" : "終了"}</span>
              {l.active && <button type="button" onClick={() => stop(l.id)} className={rc.btnSub}>止める</button>}
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
