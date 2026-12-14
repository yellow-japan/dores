"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { sc } from "./ui";
import type { StoreMapRow, StoreOption, MapSuggestion } from "@/lib/sales";

// 本部：ダイニー店名 → DO'reS店 の対応表。保留の店名を候補つきで出し、本部が決める。
export default function StoreMapEditor({ maps, stores, suggestions }: {
  maps: StoreMapRow[]; stores: StoreOption[]; suggestions: MapSuggestion[];
}) {
  const router = useRouter();
  const sb = createClient();
  const [busy, setBusy] = useState("");
  const [err, setErr] = useState("");
  const [newName, setNewName] = useState("");
  const [newStore, setNewStore] = useState("");

  async function save(name: string, storeId: string) {
    if (!name.trim() || !storeId) { setErr("店名と店を選んでください。"); return; }
    setErr(""); setBusy(name);
    const { error } = await sb.rpc("set_dinii_store_map", { p_name: name.trim(), p_store: storeId });
    setBusy("");
    if (error) { setErr(error.message.replace(/^.*:\s*/, "")); return; }
    setNewName(""); setNewStore(""); router.refresh();
  }
  async function remove(name: string) {
    setBusy(name);
    await sb.rpc("remove_dinii_store_map", { p_name: name });
    setBusy(""); router.refresh();
  }

  return (
    <div className="space-y-4">
      {/* 保留（対応表にない店名）＝候補つきで決める */}
      {suggestions.length > 0 && (
        <section className={sc.card + " space-y-2"}>
          <h2 className={sc.h2}>決めてほしい店名（{suggestions.length}）</h2>
          <p className="text-xs text-white/55">取り込みで出てきた、まだ対応表にない店名です。どの店か選んで登録してください。</p>
          {suggestions.map((s) => <SuggestRow key={s.dinii_name} s={s} stores={stores} busy={busy} onSave={save} />)}
        </section>
      )}

      {/* 新しく1件足す */}
      <section className={sc.card + " space-y-2"}>
        <h2 className={sc.h2}>手で1件足す</h2>
        <div className="flex flex-wrap gap-2">
          <input value={newName} onChange={(e) => setNewName(e.target.value)} className={`${sc.field} min-w-[12rem] flex-1`} placeholder="ダイニーの店名（CSVの表記）" />
          <select value={newStore} onChange={(e) => setNewStore(e.target.value)} className={sc.field}>
            <option value="">店を選ぶ…</option>
            {stores.map((s) => <option key={s.id} value={s.id}>{s.name}{s.status === "preparing" ? "（オープン前）" : ""}</option>)}
          </select>
          <button onClick={() => save(newName, newStore)} disabled={busy === newName} className={sc.btn}>足す</button>
        </div>
      </section>

      {err && <p className={sc.err}>{err}</p>}

      {/* いまの対応表 */}
      <section className={sc.card + " space-y-2"}>
        <h2 className={sc.h2}>いまの対応表（{maps.length}）</h2>
        {maps.length === 0 ? <p className="text-sm text-white/55">まだありません。</p> : (
          <div className="space-y-1.5">
            {maps.map((m) => (
              <div key={m.id} className={`flex items-center justify-between gap-2 ${sc.item} text-sm`}>
                <div className="min-w-0">
                  <span className="text-white">{m.dinii_name}</span>
                  <span className="text-white/40"> → </span>
                  <span className="text-white/80">{m.store_name}</span>
                </div>
                <button onClick={() => remove(m.dinii_name)} disabled={busy === m.dinii_name} className={sc.btnSub}>消す</button>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

function SuggestRow({ s, stores, busy, onSave }: {
  s: MapSuggestion; stores: StoreOption[]; busy: string; onSave: (name: string, storeId: string) => void;
}) {
  const [store, setStore] = useState(s.candidate_store_id ?? "");
  return (
    <div className={`flex flex-wrap items-center gap-2 ${sc.item}`}>
      <span className="min-w-[10rem] flex-1 text-sm text-white">{s.dinii_name}</span>
      <select value={store} onChange={(e) => setStore(e.target.value)} className={sc.field}>
        <option value="">店を選ぶ…</option>
        {stores.map((o) => <option key={o.id} value={o.id}>{o.name}{s.candidate_store_id === o.id ? "（候補）" : ""}{o.status === "preparing" ? "（オープン前）" : ""}</option>)}
      </select>
      <button onClick={() => onSave(s.dinii_name, store)} disabled={busy === s.dinii_name || !store} className={sc.btn}>この店に決める</button>
    </div>
  );
}
