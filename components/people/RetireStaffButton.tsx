"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { resignStaff } from "@/app/(main)/store/actions";
import ModalPortal from "@/components/ui/ModalPortal";

const REASONS: { value: string; label: string }[] = [
  { value: "jiko", label: "自己都合" },
  { value: "gakugyo", label: "学業・就職" },
  { value: "tenkyo", label: "転居" },
  { value: "renraku", label: "連絡が取れない" },
  { value: "sonota", label: "その他" },
];

// 社員を「退職にする」（本部だけ）。日付・理由・ひとことを入れ、確認してから保存。
// warnings＝今その人が持っている役職の注意（例：「○○店の店長です」）。確認画面に出すが、止めはしない。
export default function RetireStaffButton({ personId, name, today, warnings }: {
  personId: string; name: string; today: string; warnings: string[];
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [leftOn, setLeftOn] = useState(today);
  const [reason, setReason] = useState("jiko");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  function reset() { setOpen(false); setConfirming(false); setLeftOn(today); setReason("jiko"); setNote(""); setErr(""); }

  async function save() {
    setBusy(true); setErr("");
    const res = await resignStaff({ personId, leftOn, reason, note: note.trim() || null });
    setBusy(false);
    // 失敗しても確認画面のまま。エラーをそのまま見せる（原因が分かるように）。
    if (!res.ok) { setErr(res.error ?? "保存できませんでした"); return; }
    reset();
    router.refresh();
  }

  const dateJa = leftOn ? leftOn.replaceAll("-", "/") : "";
  const future = leftOn > today;

  return (
    <>
      <button onClick={() => setOpen(true)} className="rounded-lg border border-danger/40 bg-[#FBE9E4] px-2.5 py-1 text-xs font-bold text-danger hover:bg-[#FBE9E4]">
        退職にする
      </button>

      {open && (
        <ModalPortal onClose={reset}>
          <div>
            {!confirming ? (
              <>
                <h3 className="text-base font-bold text-ink">{name}さんを退職にする</h3>
                <p className="mt-1 text-[11px] text-ink-sub">社員の退職は本部だけができます。</p>
                <div className="mt-3 space-y-3">
                  <label className="block">
                    <span className="mb-1 block text-xs text-ink-sub">退職日</span>
                    <input type="date" value={leftOn} onChange={(e) => setLeftOn(e.target.value)}
                      className="w-full rounded-lg border border-line bg-surface px-3 py-2 text-sm text-ink" />
                    {future && <span className="mt-1 block text-[11px] text-accent-strong">未来の日付＝「退職予定」。その日の翌日に自動で反映されます。</span>}
                  </label>
                  <label className="block">
                    <span className="mb-1 block text-xs text-ink-sub">理由</span>
                    <select value={reason} onChange={(e) => setReason(e.target.value)}
                      className="w-full rounded-lg border border-line bg-surface px-3 py-2 text-sm text-ink">
                      {REASONS.map((r) => <option key={r.value} value={r.value} className="bg-surface-soft">{r.label}</option>)}
                    </select>
                  </label>
                  <label className="block">
                    <span className="mb-1 block text-xs text-ink-sub">ひとこと（任意）</span>
                    <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="補足があれば"
                      className="w-full rounded-lg border border-line bg-surface px-3 py-2 text-sm text-ink" />
                  </label>
                </div>
                {err && <p className="mt-2 text-xs text-danger">{err}</p>}
                <div className="mt-4 flex justify-end gap-2">
                  <button onClick={reset} className="rounded-lg border border-line px-3 py-1.5 text-sm text-ink-sub">やめる</button>
                  <button onClick={() => { setErr(""); setConfirming(true); }} disabled={!leftOn}
                    className="rounded-lg bg-rose-500 px-3 py-1.5 text-sm font-bold text-white hover:bg-rose-400 disabled:opacity-50">確認へ</button>
                </div>
              </>
            ) : (
              <>
                <h3 className="text-base font-bold text-ink">この内容で退職にします</h3>
                {warnings.length > 0 && (
                  <div className="mt-3 rounded-lg border border-accent/40 bg-surface-soft px-3 py-2">
                    {warnings.map((w, i) => <p key={i} className="text-xs text-accent-strong">{w}</p>)}
                  </div>
                )}
                <p className="mt-3 text-sm text-ink">
                  <b>{name}</b> さんを <b>{dateJa}</b> 付けで退職にします。
                </p>
                <p className="mt-1 text-xs text-ink-sub">
                  理由：{REASONS.find((r) => r.value === reason)?.label}{note.trim() && `／${note.trim()}`}
                </p>
                <p className="mt-2 text-[11px] text-ink-sub">所属・役職・見られる段階は退職日で終了します（履歴は残ります）。個人情報は消えません。本部だけ取り消せます。</p>
                {err && (
                  <div className="mt-3 rounded-lg border border-danger/40 bg-[#FBE9E4] px-3 py-2">
                    <p className="text-xs font-bold text-danger">退職にできませんでした</p>
                    <p className="mt-0.5 break-all text-[11px] text-danger">{err}</p>
                  </div>
                )}
                <div className="mt-4 flex justify-end gap-2">
                  <button onClick={() => setConfirming(false)} disabled={busy} className="rounded-lg border border-line px-3 py-1.5 text-sm text-ink-sub">もどる</button>
                  <button onClick={save} disabled={busy} className="rounded-lg bg-rose-500 px-3 py-1.5 text-sm font-bold text-white hover:bg-rose-400 disabled:opacity-50">
                    {busy ? "保存中…" : "退職にする"}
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
