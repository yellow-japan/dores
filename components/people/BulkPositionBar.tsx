"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { savePeoplePositionsBulk, type RoleInput } from "@/app/(main)/people/actions";
import type { PositionOptions } from "@/lib/people";

const OVR_LABEL: Record<string, string> = { none: "役職どおり（段階なし）", LEA: "店長と同じ", AREA: "SV・マネージャーと同じ", MAS: "本部と同じ" };

// 一覧で複数人を選び、区分・役職（複数）・主所属・ランク・見られる段階をまとめて設定。確認画面→保存。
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

  const [kind, setKind] = useState("");      // ""=変更しない
  const [primary, setPrimary] = useState("");
  const [rankId, setRankId] = useState("");

  // 役職（まとめて設定する時だけ。SV/マネージャーはエリア・店 複数）
  const [rolesOn, setRolesOn] = useState(false);
  const [leaOn, setLeaOn] = useState(false);
  const [masOn, setMasOn] = useState(false);
  const [svAreas, setSvAreas] = useState<string[]>([]);
  const [svStores, setSvStores] = useState<string[]>([]);
  const [mgrAreas, setMgrAreas] = useState<string[]>([]);
  const [mgrStores, setMgrStores] = useState<string[]>([]);

  // 見られる段階
  const [ovrSel, setOvrSel] = useState("");  // ""=変更しない / none / LEA / AREA / MAS
  const [ovrScopes, setOvrScopes] = useState<string[]>([]);
  const [ovrExpires, setOvrExpires] = useState("");

  const [effectiveOn, setEffectiveOn] = useState(new Date().toISOString().slice(0, 10));
  const [reason, setReason] = useState("");

  const n = selectedIds.length;
  const field = "w-full rounded-lg border border-white/15 bg-black/40 px-3 py-2 text-sm text-white outline-none focus:border-white/40";
  const seg = (a: boolean) => `rounded-lg border px-3 py-1.5 text-sm ${a ? "border-white/50 bg-white/20 text-white" : "border-white/15 bg-white/5 text-white/70"}`;
  const toggleIn = (arr: string[], set: (v: string[]) => void, id: string) => set(arr.includes(id) ? arr.filter((x) => x !== id) : [...arr, id]);

  const anyChange = kind || primary || rankId || rolesOn || ovrSel;

  async function apply() {
    setSaving(true); setMsg(null);
    let roles: RoleInput[] | null = null;
    if (rolesOn) {
      roles = [];
      if (masOn) roles.push({ role: "MAS" });
      svAreas.forEach((id) => roles!.push({ role: "AREA", scope: "area", scope_id: id }));
      svStores.forEach((id) => roles!.push({ role: "AREA", scope: "store", scope_id: id }));
      mgrAreas.forEach((id) => roles!.push({ role: "MGR", scope: "area", scope_id: id }));
      mgrStores.forEach((id) => roles!.push({ role: "MGR", scope: "store", scope_id: id }));
      if (leaOn) roles.push({ role: "LEA" });
    }
    const res = await savePeoplePositionsBulk(selectedIds, {
      kind: kind ? (kind as "employee" | "part") : null,
      roles,
      primary_store: primary || null,
      rank_id: rankId || null,
      override_level: ovrSel ? (ovrSel as "none" | "LEA" | "AREA" | "MAS") : null,
      override_scope_ids: ovrSel === "LEA" || ovrSel === "AREA" ? ovrScopes : null,
      override_expires: ovrSel && ovrSel !== "none" ? (ovrExpires || null) : null,
      effective_on: effectiveOn || null,
      reason: reason.trim() || null,
    });
    setSaving(false);
    if (res.ok) {
      setMsg({ ok: true, text: `${res.people}人に設定しました（${res.changed}件 変更）。` });
      setConfirm(false); setOpen(false);
      router.refresh(); onClear();
    } else { setMsg({ ok: false, text: res.error }); setConfirm(false); }
  }

  return (
    <div className="sticky bottom-[calc(130px+env(safe-area-inset-bottom))] z-10">
      <div className="rounded-2xl border border-amber-300/30 bg-black/70 p-3 backdrop-blur-xl">
        <div className="flex items-center gap-3">
          <span className="font-bold text-white">{n}人を選択中</span>
          <button onClick={onClear} className="text-xs text-white/60 underline">選択を消す</button>
          <button onClick={() => { setOpen((v) => !v); setMsg(null); }} className="ml-auto rounded-lg bg-amber-400 px-3 py-1.5 text-sm font-black text-black hover:bg-amber-300">
            まとめて設定
          </button>
        </div>

        {open && (
          <div className="mt-3 space-y-3 border-t border-white/10 pt-3">
            <p className="text-[11px] text-white/50">変えたい項目だけ設定します（ほかはそのまま）。</p>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Sel label="区分" value={kind} onChange={setKind} opts={[["employee", "社員"], ["part", "アルバイト"]]} field={field} />
              <Sel label="主所属の店" value={primary} onChange={setPrimary} opts={options.stores.map((s) => [s.id, s.name])} field={field} />
              <Sel label="ランク" value={rankId} onChange={setRankId} opts={options.ranks.map((r) => [r.id, r.name])} field={field} />
            </div>

            {/* 役職をまとめて設定 */}
            <label className="flex items-center gap-2 text-sm text-white/85">
              <input type="checkbox" checked={rolesOn} onChange={(e) => setRolesOn(e.target.checked)} className="h-4 w-4" />
              役職をまとめて設定する（チェックした役職だけにする／全部外すと役職なし）
            </label>
            {rolesOn && (
              <div className="space-y-2 rounded-lg border border-white/10 p-2">
                <div className="flex flex-wrap gap-2">
                  <button type="button" className={seg(leaOn)} onClick={() => setLeaOn((v) => !v)}>店長</button>
                  <button type="button" className={seg(masOn)} onClick={() => setMasOn((v) => !v)}>本部</button>
                </div>
                <ScopeRows title="スーパーバイザー担当（エリア・店／FC含む）" areas={options.areas} stores={options.stores}
                  selAreas={svAreas} setAreas={setSvAreas} selStores={svStores} setStores={setSvStores} seg={seg} toggle={toggleIn} />
                <ScopeRows title="マネージャー担当（エリア・店／FC含む）" areas={options.areas} stores={options.stores}
                  selAreas={mgrAreas} setAreas={setMgrAreas} selStores={mgrStores} setStores={setMgrStores} seg={seg} toggle={toggleIn} />
                <p className="text-[11px] text-white/40">店長は各人の主所属の店になります。チェックした役職だけにします。</p>
              </div>
            )}

            {/* 見られる段階 */}
            <Sel label="見られる段階" value={ovrSel} onChange={(v) => { setOvrSel(v); setOvrScopes([]); }}
              opts={(["none", "LEA", "AREA", "MAS"] as const).map((l) => [l, OVR_LABEL[l]])} field={field} />
            {ovrSel === "LEA" && (
              <div className="flex flex-wrap gap-2">
                {options.stores.map((s) => <button key={s.id} type="button" className={seg(ovrScopes.includes(s.id))} onClick={() => toggleIn(ovrScopes, setOvrScopes, s.id)}>{s.name}</button>)}
              </div>
            )}
            {ovrSel === "AREA" && (
              <div className="flex flex-wrap gap-2">
                {options.areas.map((a) => <button key={a.id} type="button" className={seg(ovrScopes.includes(a.id))} onClick={() => toggleIn(ovrScopes, setOvrScopes, a.id)}>{a.name}</button>)}
              </div>
            )}
            {ovrSel && ovrSel !== "none" && (
              <div><p className="mb-1 text-xs text-white/55">段階のいつまで（空＝無期限）</p><input type="date" className={field} value={ovrExpires} onChange={(e) => setOvrExpires(e.target.value)} /></div>
            )}

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div><p className="mb-1 text-xs text-white/55">いつから</p><input type="date" className={field} value={effectiveOn} onChange={(e) => setEffectiveOn(e.target.value)} /></div>
              <div><p className="mb-1 text-xs text-white/55">理由（記録に残ります・任意）</p><input type="text" className={field} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="例：配布前の一括設定" /></div>
            </div>

            {msg && <p className={`text-sm ${msg.ok ? "text-emerald-300" : "text-rose-300"}`}>{msg.text}</p>}

            {!confirm ? (
              <button disabled={!anyChange} onClick={() => setConfirm(true)} className="rounded-xl bg-amber-400 px-4 py-2 text-sm font-black text-black hover:bg-amber-300 disabled:opacity-40">確認へ</button>
            ) : (
              <div className="rounded-xl border border-amber-300/30 bg-amber-300/10 p-3">
                <p className="text-sm text-white"><span className="font-black">{n}人</span> に設定します。よろしいですか？</p>
                <div className="mt-2 flex gap-2">
                  <button disabled={saving} onClick={apply} className="rounded-lg bg-amber-400 px-4 py-2 text-sm font-black text-black hover:bg-amber-300 disabled:opacity-50">{saving ? "保存中…" : "この内容で保存"}</button>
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

function ScopeRows({
  title, areas, stores, selAreas, setAreas, selStores, setStores, seg, toggle,
}: {
  title: string;
  areas: { id: string; name: string }[];
  stores: { id: string; name: string }[];
  selAreas: string[]; setAreas: (v: string[]) => void;
  selStores: string[]; setStores: (v: string[]) => void;
  seg: (a: boolean) => string;
  toggle: (arr: string[], set: (v: string[]) => void, id: string) => void;
}) {
  return (
    <div className="rounded-lg border border-white/10 p-2">
      <p className="mb-1 text-[11px] font-bold text-white/60">{title}</p>
      {areas.length > 0 && (
        <div className="mb-2 flex flex-wrap gap-2">
          {areas.map((a) => <button key={a.id} type="button" className={seg(selAreas.includes(a.id))} onClick={() => toggle(selAreas, setAreas, a.id)}>{a.name}</button>)}
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        {stores.map((s) => <button key={s.id} type="button" className={seg(selStores.includes(s.id))} onClick={() => toggle(selStores, setStores, s.id)}>{s.name}</button>)}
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
