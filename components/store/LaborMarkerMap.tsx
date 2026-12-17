"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { setLaborRkMarker, deleteLaborRkMarker } from "@/app/(main)/labor/actions";
import { markerKey } from "@/lib/labor";

export type MarkerRow = { marker_key: string; marker: string; store_id: string | null };

// 会社の「らくしふの印 → 店」対応表。他店の印＝ヘルプの行き先。null＝店ではない（外すだけ）。本部だけ編集。
export default function LaborMarkerMap({ stores, markers, canEdit }: { stores: { id: string; name: string }[]; markers: MarkerRow[]; canEdit: boolean }) {
  const router = useRouter();
  const [newMarker, setNewMarker] = useState("");
  const [newStore, setNewStore] = useState<string>("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const nameOf = (id: string | null) => (id == null ? "店ではない（外すだけ）" : stores.find((s) => s.id === id)?.name ?? "（不明）");

  async function addOrSet(marker: string, storeVal: string) {
    if (!canEdit) return;
    const key = markerKey(marker);
    if (!key) { setMsg("印を入れてください"); return; }
    setBusy(true); setMsg("");
    const r = await setLaborRkMarker({ key, marker: marker.trim(), storeId: storeVal === "__off" ? null : storeVal });
    setBusy(false);
    if (r.ok) { setMsg("保存しました"); setNewMarker(""); setNewStore(""); router.refresh(); } else setMsg(r.error ?? "保存に失敗しました");
  }
  async function remove(m: MarkerRow) {
    if (!canEdit || !confirm(`印「${m.marker}」の対応を消しますか？`)) return;
    setBusy(true); setMsg("");
    const r = await deleteLaborRkMarker({ key: m.marker_key });
    setBusy(false);
    if (r.ok) { setMsg("消しました"); router.refresh(); } else setMsg(r.error ?? "削除に失敗しました");
  }

  return (
    <section className="mt-5">
      <h2 className="text-base font-bold text-white">らくしふの「印 → 店」対応（会社ぜんたい）</h2>
      <p className="mt-1 text-xs text-white/75">らくしふのセルの［印］が他店なら、その時間はヘルプとして行き先の店に自動で入ります。「店ではない」は外すだけ（本部など）。変えられるのは本部だけ。</p>

      <div className="mt-2 overflow-x-auto rounded-2xl border border-white/15 bg-neutral-900/90 backdrop-blur-xl">
        <table className="w-full min-w-[420px] text-sm">
          <thead className="bg-white/12 text-xs text-white/80"><tr><th className="px-3 py-2 text-left">印</th><th className="px-2 py-2 text-left">行き先</th><th className="px-2 py-2"></th></tr></thead>
          <tbody>
            {markers.length === 0 ? (
              <tr><td colSpan={3} className="px-3 py-4 text-center text-white/70">まだありません。らくしふに［印］が出てきたら、取り込み画面でも登録できます。</td></tr>
            ) : markers.map((m) => (
              <tr key={m.marker_key} className="border-t border-white/12">
                <td className="px-3 py-2 font-bold text-white">［{m.marker}］</td>
                <td className="px-2 py-2">
                  {canEdit ? (
                    <select value={m.store_id ?? "__off"} onChange={(e) => addOrSet(m.marker, e.target.value)} className="rounded-lg border border-white/25 bg-black/55 px-2 py-1 text-xs text-white">
                      <option value="__off">店ではない（外すだけ）</option>
                      {stores.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                    </select>
                  ) : <span className="text-white/85">{nameOf(m.store_id)}</span>}
                </td>
                <td className="px-2 py-2 text-right">{canEdit && <button onClick={() => remove(m)} className="rounded border border-rose-300/50 px-2 py-0.5 text-xs font-bold text-rose-200 hover:bg-rose-500/25">消す</button>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {canEdit && (
        <div className="mt-3 rounded-2xl border border-white/15 bg-neutral-900/90 p-3 backdrop-blur-xl">
          <p className="text-sm font-bold text-white">印を足す／直す</p>
          <div className="mt-2 flex flex-wrap items-end gap-2">
            <label className="text-xs text-white/80">印（らくしふの［ ］の中身）<br /><input value={newMarker} onChange={(e) => setNewMarker(e.target.value)} placeholder="例：Ye渋谷" className="mt-0.5 rounded-lg border border-white/25 bg-black/45 px-2 py-1 text-sm text-white" /></label>
            <label className="text-xs text-white/80">行き先<br />
              <select value={newStore} onChange={(e) => setNewStore(e.target.value)} className="mt-0.5 rounded-lg border border-white/25 bg-black/55 px-2 py-1 text-sm text-white">
                <option value="">選ぶ…</option>
                <option value="__off">店ではない（外すだけ）</option>
                {stores.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
            </label>
            <button onClick={() => addOrSet(newMarker, newStore)} disabled={busy || !newMarker.trim() || !newStore} className="rounded-xl bg-amber-400 px-4 py-2 text-sm font-bold text-black disabled:opacity-50">{busy ? "保存中…" : "登録"}</button>
          </div>
          {msg && <p className="mt-2 text-sm text-amber-300">{msg}</p>}
        </div>
      )}
    </section>
  );
}
