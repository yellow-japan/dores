"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { savePeoplePositionsBulk } from "@/app/(main)/people/actions";
import type { PositionOptions } from "@/lib/people";

// 一覧で複数人を選び、ランク・主所属・役職・区分をまとめて設定する。確認画面を出してから保存。
export default function BulkPositionBar({
  selectedIds, options, onClear,
}: {
  selectedIds: string[];
  options: PositionOptions;
  onClear: () => void;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  // それぞれ ""=変更しない
  const [kind, setKind] = useState("");
  const [role, setRole] = useState("");
  const [areaId, setAreaId] = useState("");
  const [primary, setPrimary] = useState("");
  const [rankId, setRankId] = useState("");
  const [effectiveOn, setEffectiveOn] = useState(new Date().toISOString().slice(0, 10));
  const [reason, setReason] = useState("");

  const n = selectedIds.length;
  const field = "w-full rounded-lg border border-white/15 bg-black/40 px-3 py-2 text-sm text-white outline-none focus:border-white/40";

  const anyChange = kind || role || primary || rankId;

  async function apply() {
    setSaving(true); setMsg(null);
    const res = await savePeoplePositionsBulk(selectedIds, {
      kind: kind ? (kind as "employee" | "part") : null,
      role: role ? (role as "none" | "LEA" | "AREA" | "MAS") : null,
      role_scope_id: role === "AREA" ? (areaId || null) : null,
      primary_store: primary || null,
      rank_id: rankId || null,
      effective_on: effectiveOn || null,
      reason: reason.trim() || null,
    });
    setSaving(false);
    if (res.ok) {
      setMsg({ ok: true, text: `${res.people}人に設定しました（${res.changed}件 変更）。` });
      setConfirm(false); setOpen(false);
      router.refresh();
      onClear();
    } else {
      setMsg({ ok: false, text: res.error });
      setConfirm(false);
    }
  }

  return (
    <div className="sticky bottom-[calc(130px+env(safe-area-inset-bottom))] z-10">
      <div className="rounded-2xl border border-amber-300/30 bg-black/70 p-3 backdrop-blur-xl">
        <div className="flex items-center gap-3">
          <span className="font-bold text-white">{n}人を選択中</span>
          <button onClick={onClear} className="text-xs text-white/60 underline">選択を消す</button>
          <button
            onClick={() => { setOpen((v) => !v); setMsg(null); }}
            className="ml-auto rounded-lg bg-amber-400 px-3 py-1.5 text-sm font-black text-black hover:bg-amber-300"
          >
            まとめて設定
          </button>
        </div>

        {open && (
          <div className="mt-3 space-y-3 border-t border-white/10 pt-3">
            <p className="text-[11px] text-white/50">変えたい項目だけ選びます（「変更しない」はそのまま）。</p>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Sel label="区分" value={kind} onChange={setKind} opts={[["employee", "社員"], ["part", "アルバイト"]]} field={field} />
              <Sel label="役職" value={role} onChange={setRole} opts={[["none", "なし"], ["LEA", "店長"], ["AREA", "スーパーバイザー"], ["MAS", "本部"]]} field={field} />
              {role === "AREA" && (
                <Sel label="担当エリア" value={areaId} onChange={setAreaId} opts={options.areas.map((a) => [a.id, a.name])} field={field} placeholder="選んでください" />
              )}
              <Sel label="主所属の店" value={primary} onChange={setPrimary} opts={options.stores.map((s) => [s.id, s.name])} field={field} />
              <Sel label="ランク" value={rankId} onChange={setRankId} opts={options.ranks.map((r) => [r.id, r.name])} field={field} />
              <div>
                <p className="mb-1 text-xs text-white/55">いつから</p>
                <input type="date" className={field} value={effectiveOn} onChange={(e) => setEffectiveOn(e.target.value)} />
              </div>
              <div className="sm:col-span-2">
                <p className="mb-1 text-xs text-white/55">理由（記録に残ります・任意）</p>
                <input type="text" className={field} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="例：配布前の一括設定" />
              </div>
            </div>

            {msg && <p className={`text-sm ${msg.ok ? "text-emerald-300" : "text-rose-300"}`}>{msg.text}</p>}

            {!confirm ? (
              <button
                disabled={!anyChange}
                onClick={() => setConfirm(true)}
                className="rounded-xl bg-amber-400 px-4 py-2 text-sm font-black text-black hover:bg-amber-300 disabled:opacity-40"
              >
                確認へ
              </button>
            ) : (
              <div className="rounded-xl border border-amber-300/30 bg-amber-300/10 p-3">
                <p className="text-sm text-white">
                  <span className="font-black">{n}人</span> に次を設定します：
                  {kind && <> 区分=<b>{kind === "part" ? "アルバイト" : "社員"}</b></>}
                  {role && <> 役職=<b>{{ none: "なし", LEA: "店長", AREA: "スーパーバイザー", MAS: "本部" }[role]}</b></>}
                  {primary && <> 主所属=<b>{options.stores.find((s) => s.id === primary)?.name}</b></>}
                  {rankId && <> ランク=<b>{options.ranks.find((r) => r.id === rankId)?.name}</b></>}
                </p>
                <div className="mt-2 flex gap-2">
                  <button disabled={saving} onClick={apply} className="rounded-lg bg-amber-400 px-4 py-2 text-sm font-black text-black hover:bg-amber-300 disabled:opacity-50">
                    {saving ? "保存中…" : "この内容で保存"}
                  </button>
                  <button disabled={saving} onClick={() => setConfirm(false)} className="rounded-lg border border-white/20 px-4 py-2 text-sm text-white/80">やめる</button>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

function Sel({
  label, value, onChange, opts, field, placeholder = "変更しない",
}: {
  label: string; value: string; onChange: (v: string) => void; opts: [string, string][]; field: string; placeholder?: string;
}) {
  return (
    <div>
      <p className="mb-1 text-xs text-white/55">{label}</p>
      <select className={field} value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">{placeholder}</option>
        {opts.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
      </select>
    </div>
  );
}
