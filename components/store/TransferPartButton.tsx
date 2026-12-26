"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { transferPart, transferStores, transferFloorShiftDays } from "@/app/(main)/store/actions";
import ModalPortal from "@/components/ui/ModalPortal";

// アルバイトの所属を変える／変更予約。移る店・いつから・理由を入れ、確認してから保存。
export default function TransferPartButton({ personId, name, storeId, today }: {
  personId: string; name: string; storeId: string; today: string;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [stores, setStores] = useState<{ id: string; name: string }[] | null>(null);
  const [toStore, setToStore] = useState("");
  const [when, setWhen] = useState<"now" | "reserve">("now");
  const [effOn, setEffOn] = useState(today);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [shiftDays, setShiftDays] = useState(0);
  const [keep, setKeep] = useState<boolean | null>(null); // 組みずみシフト：true=ヘルプで残す / false=消す

  async function openModal() {
    setOpen(true); setErr("");
    const r = await transferStores(storeId);
    if (r.ok) { setStores(r.stores); setToStore(r.stores[0]?.id ?? ""); }
    else setErr(r.error ?? "店の一覧を読めませんでした");
  }
  function reset() { setOpen(false); setConfirming(false); setStores(null); setToStore(""); setWhen("now"); setEffOn(today); setReason(""); setErr(""); setShiftDays(0); setKeep(null); }

  const effective = when === "now" ? today : effOn;
  const toName = stores?.find((s) => s.id === toStore)?.name ?? "";
  const dateJa = effective.replaceAll("-", "/");

  async function toConfirm() {
    setErr("");
    const d = await transferFloorShiftDays(personId, storeId, effective);
    setShiftDays(d.days); setKeep(d.days > 0 ? false : null);
    setConfirming(true);
  }

  async function save() {
    setBusy(true); setErr("");
    const res = await transferPart({ personId, toStore, effectiveOn: effective, reason: reason.trim() || null, today, keep: keep ?? false });
    setBusy(false);
    if (!res.ok) { setErr(res.error ?? "保存できませんでした"); setConfirming(false); return; }
    reset(); router.refresh();
  }

  return (
    <>
      <button onClick={openModal} className="rounded-lg border border-sky-400/30 bg-[#E3ECF5] px-2.5 py-1 text-xs font-bold text-[#2F5D8A] hover:bg-[#E3ECF5]">
        所属を変える
      </button>

      {open && (
        <ModalPortal onClose={reset}>
          <div>
            {!confirming ? (
              <>
                <h3 className="text-base font-bold text-ink">{name}さんの所属を変える</h3>
                <div className="mt-3 space-y-3">
                  <label className="block">
                    <span className="mb-1 block text-xs text-ink-sub">移る店（同じ会社。準備中の店も選べます）</span>
                    {stores === null ? <p className="text-xs text-ink-sub">読み込み中…</p> : (
                      <select value={toStore} onChange={(e) => setToStore(e.target.value)}
                        className="w-full rounded-lg border border-line bg-surface px-3 py-2 text-sm text-ink">
                        {stores.length === 0 && <option value="">（移れる店がありません）</option>}
                        {stores.map((s) => <option key={s.id} value={s.id} className="bg-surface-soft">{s.name}</option>)}
                      </select>
                    )}
                  </label>
                  <div>
                    <span className="mb-1 block text-xs text-ink-sub">いつから</span>
                    <div className="flex gap-1.5">
                      <button onClick={() => setWhen("now")} className={`rounded-lg px-3 py-1.5 text-sm ${when === "now" ? "bg-sky-400 font-bold text-ink" : "border border-line text-ink"}`}>今日から</button>
                      <button onClick={() => setWhen("reserve")} className={`rounded-lg px-3 py-1.5 text-sm ${when === "reserve" ? "bg-sky-400 font-bold text-ink" : "border border-line text-ink"}`}>日にちを決めて予約</button>
                    </div>
                    {when === "reserve" && (
                      <input type="date" value={effOn} min={today} onChange={(e) => setEffOn(e.target.value)}
                        className="mt-2 w-full rounded-lg border border-line bg-surface px-3 py-2 text-sm text-ink" />
                    )}
                  </div>
                  <label className="block">
                    <span className="mb-1 block text-xs text-ink-sub">理由（任意）</span>
                    <input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="補足があれば"
                      className="w-full rounded-lg border border-line bg-surface px-3 py-2 text-sm text-ink" />
                  </label>
                </div>
                {err && <p className="mt-2 text-xs text-danger">{err}</p>}
                <div className="mt-4 flex justify-end gap-2">
                  <button onClick={reset} className="rounded-lg border border-line px-3 py-1.5 text-sm text-ink-sub">やめる</button>
                  <button onClick={toConfirm} disabled={!toStore}
                    className="rounded-lg bg-sky-500 px-3 py-1.5 text-sm font-bold text-white hover:bg-sky-400 disabled:opacity-50">確認へ</button>
                </div>
              </>
            ) : (
              <>
                <h3 className="text-base font-bold text-ink">この内容で変更します</h3>
                <p className="mt-3 text-sm text-ink"><b>{name}</b> さんを <b>{dateJa}</b> から <b>{toName}</b> へ。</p>
                <p className="mt-1 text-[11px] text-ink-sub">それまでのシフトは今の店のままです。{when === "reserve" ? "予約した日の朝に自動で切り替わります。" : "今日から切り替わります。"}</p>
                {reason.trim() && <p className="mt-1 text-xs text-ink-sub">理由：{reason.trim()}</p>}
                {shiftDays > 0 && (
                  <div className="mt-3 rounded-lg border border-accent/40 bg-surface-soft p-2">
                    <p className="text-xs text-accent-strong">{dateJa} 以降に、今の店で組んだシフトが <b>{shiftDays}日</b> あります。どうしますか？</p>
                    <div className="mt-1.5 flex gap-1.5">
                      <button onClick={() => setKeep(false)} className={`rounded-lg px-3 py-1 text-sm ${keep === false ? "bg-rose-500 font-bold text-white" : "border border-line text-white"}`}>消す</button>
                      <button onClick={() => setKeep(true)} className={`rounded-lg px-3 py-1 text-sm ${keep === true ? "bg-teal-500 font-bold text-white" : "border border-line text-white"}`}>ヘルプとして残す</button>
                    </div>
                  </div>
                )}
                {err && <p className="mt-2 text-xs text-danger">{err}</p>}
                <div className="mt-4 flex justify-end gap-2">
                  <button onClick={() => setConfirming(false)} disabled={busy} className="rounded-lg border border-line px-3 py-1.5 text-sm text-ink-sub">もどる</button>
                  <button onClick={save} disabled={busy} className="rounded-lg bg-sky-500 px-3 py-1.5 text-sm font-bold text-white hover:bg-sky-400 disabled:opacity-50">
                    {busy ? "保存中…" : "変更する"}
                  </button>
                </div>
              </>
            )}
          </div>
        </ModalPortal>
      )}
    </>
  );
}
