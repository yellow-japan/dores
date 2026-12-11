"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { savePersonPosition, type PositionInput, type RoleInput } from "@/app/(main)/people/actions";
import type { PositionOptions, PersonPosition } from "@/lib/people";

const OVR_LABEL: Record<string, string> = { none: "役職どおり", LEA: "店長と同じ", AREA: "スーパーバイザー・マネージャーと同じ", MAS: "本部と同じ" };

export default function PositionCard({
  personId, canEdit, options, current,
}: {
  personId: string;
  canEdit: boolean;
  options: PositionOptions;
  current: PersonPosition;
}) {
  const router = useRouter();
  const [kind, setKind] = useState<"employee" | "part">(current.kind);

  // 役職（複数持てる）
  const curArea = current.roles.find((r) => r.role === "AREA");
  const curMgr = current.roles.find((r) => r.role === "MGR");
  const [masOn, setMasOn] = useState(current.roles.some((r) => r.role === "MAS"));
  const [leaOn, setLeaOn] = useState(current.roles.some((r) => r.role === "LEA"));
  const [areaOn, setAreaOn] = useState(!!curArea);
  const [areaScope, setAreaScope] = useState(curArea?.scope_id ?? "");
  const [mgrOn, setMgrOn] = useState(!!curMgr);
  const [mgrKind, setMgrKind] = useState<"area" | "store">(curMgr?.scope === "store" ? "store" : "area");
  const [mgrScope, setMgrScope] = useState(curMgr?.scope_id ?? "");

  const [primary, setPrimary] = useState(current.primary_store_id ?? "");
  const [concurrent, setConcurrent] = useState<string[]>(current.concurrent_store_ids);
  const [rankId, setRankId] = useState(current.rank_id ?? "");
  const [topDreamer, setTopDreamer] = useState(current.is_top_dreamer);

  // 見られる段階
  const [ovrLevel, setOvrLevel] = useState<"none" | "LEA" | "AREA" | "MAS">(current.override?.level ?? "none");
  const [ovrScopes, setOvrScopes] = useState<string[]>(current.override?.scope_ids ?? []);
  const [ovrExpires, setOvrExpires] = useState(current.override?.expires_on ?? "");

  const [effectiveOn, setEffectiveOn] = useState(new Date().toISOString().slice(0, 10));
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const storeName = (id: string | null) => options.stores.find((s) => s.id === id)?.name ?? "—";
  const areaName = (id: string | null) => options.areas.find((a) => a.id === id)?.name ?? "—";
  const rankName = (id: string | null) => options.ranks.find((r) => r.id === id)?.name ?? "未設定";
  const rankChoices = useMemo(() => options.ranks.filter((r) => r.kind == null || r.kind === kind), [options.ranks, kind]);

  // ---- 閲覧（本部以外） ----
  if (!canEdit) {
    const roleText = current.roles.length === 0 ? "なし"
      : current.roles.map((r) => ({ LEA: "店長", AREA: "スーパーバイザー", MGR: "マネージャー", MAS: "本部" }[r.role])).join("・");
    return (
      <dl className="space-y-1.5 text-sm">
        <Row k="区分" v={current.kind === "part" ? "アルバイト" : "社員"} />
        <Row k="役職" v={roleText} />
        {curArea && <Row k="SV担当エリア" v={areaName(curArea.scope_id)} />}
        {curMgr && <Row k="マネージャー担当" v={curMgr.scope === "store" ? storeName(curMgr.scope_id) : areaName(curMgr.scope_id)} />}
        <Row k="ランク" v={rankName(current.rank_id)} />
        <Row k="主所属" v={storeName(current.primary_store_id)} />
        {current.concurrent_store_ids.length > 0 && <Row k="兼務" v={current.concurrent_store_ids.map(storeName).join("・")} />}
        {current.kind === "part" && <Row k="トップドリーマー" v={current.is_top_dreamer ? "はい" : "いいえ"} />}
        {current.override && <Row k="見られる段階" v={`${OVR_LABEL[current.override.level]}${current.override.expires_on ? `（〜${current.override.expires_on}）` : ""}`} />}
        <p className="pt-1 text-[11px] text-white/40">立場を変えられるのは本部だけです。</p>
      </dl>
    );
  }

  const toggleIn = (arr: string[], set: (v: string[]) => void, id: string) =>
    set(arr.includes(id) ? arr.filter((x) => x !== id) : [...arr, id]);

  async function onSave() {
    setMsg(null);
    if (!primary) { setMsg({ ok: false, text: "主所属の店を選んでください。" }); return; }
    if (kind === "employee") {
      if (areaOn && !areaScope) { setMsg({ ok: false, text: "スーパーバイザーの担当エリアを選んでください。" }); return; }
      if (mgrOn && !mgrScope) { setMsg({ ok: false, text: "マネージャーの担当（エリア／店）を選んでください。" }); return; }
    }
    if (ovrLevel !== "none" && ovrLevel !== "MAS" && ovrScopes.length === 0) {
      setMsg({ ok: false, text: "見られる段階の対象（店／エリア）を選んでください。" }); return;
    }
    const roles: RoleInput[] = [];
    if (kind === "employee") {
      if (masOn) roles.push({ role: "MAS" });
      if (areaOn && areaScope) roles.push({ role: "AREA", scope_id: areaScope });
      if (mgrOn && mgrScope) roles.push({ role: "MGR", scope: mgrKind, scope_id: mgrScope });
      if (leaOn) roles.push({ role: "LEA" });
    }
    const input: PositionInput = {
      person_id: personId,
      kind,
      roles, // kind=part のときは空＝役職なし
      primary_store: primary,
      concurrent_stores: concurrent.filter((id) => id !== primary),
      rank_id: rankId || null,
      is_top_dreamer: kind === "part" ? topDreamer : false,
      override_level: ovrLevel,
      override_scope_ids: ovrLevel === "LEA" || ovrLevel === "AREA" ? ovrScopes : null,
      override_expires: ovrLevel === "none" ? null : (ovrExpires || null),
      effective_on: effectiveOn || null,
      reason: reason.trim() || null,
    };
    setSaving(true);
    const res = await savePersonPosition(input);
    setSaving(false);
    if (res.ok) {
      setMsg({ ok: true, text: res.changed > 0 ? `保存しました（${res.changed}件 変更）。` : "変更はありませんでした。" });
      setReason("");
      router.refresh();
    } else {
      setMsg({ ok: false, text: res.error });
    }
  }

  const seg = (active: boolean) =>
    `rounded-lg border px-3 py-1.5 text-sm ${active ? "border-white/50 bg-white/20 text-white" : "border-white/15 bg-white/5 text-white/70 hover:text-white"}`;
  const field = "w-full rounded-lg border border-white/15 bg-black/30 px-3 py-2 text-sm text-white outline-none focus:border-white/40";

  return (
    <div className="space-y-4">
      {/* 区分 */}
      <div>
        <p className="mb-1 text-xs text-white/55">区分</p>
        <div className="flex gap-2">
          <button type="button" className={seg(kind === "employee")} onClick={() => setKind("employee")}>社員</button>
          <button type="button" className={seg(kind === "part")} onClick={() => setKind("part")}>アルバイト</button>
        </div>
      </div>

      {/* 役職（社員だけ・複数可） */}
      {kind === "employee" && (
        <div className="space-y-2">
          <p className="text-xs text-white/55">役職（いくつでも）</p>
          <div className="flex flex-wrap gap-2">
            <button type="button" className={seg(leaOn)} onClick={() => setLeaOn((v) => !v)}>店長</button>
            <button type="button" className={seg(areaOn)} onClick={() => setAreaOn((v) => !v)}>スーパーバイザー</button>
            <button type="button" className={seg(mgrOn)} onClick={() => setMgrOn((v) => !v)}>マネージャー</button>
            <button type="button" className={seg(masOn)} onClick={() => setMasOn((v) => !v)}>本部</button>
          </div>
          {leaOn && <p className="text-[11px] text-white/40">店長は主所属の店の店長になります。</p>}
          {areaOn && (
            <div>
              <p className="mb-1 text-xs text-white/55">スーパーバイザーの担当エリア</p>
              <select className={field} value={areaScope} onChange={(e) => setAreaScope(e.target.value)}>
                <option value="">選んでください</option>
                {options.areas.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
              </select>
            </div>
          )}
          {mgrOn && (
            <div className="space-y-1">
              <p className="text-xs text-white/55">マネージャーの担当</p>
              <div className="flex gap-2">
                <button type="button" className={seg(mgrKind === "area")} onClick={() => { setMgrKind("area"); setMgrScope(""); }}>エリア</button>
                <button type="button" className={seg(mgrKind === "store")} onClick={() => { setMgrKind("store"); setMgrScope(""); }}>店</button>
              </div>
              <select className={field} value={mgrScope} onChange={(e) => setMgrScope(e.target.value)}>
                <option value="">選んでください</option>
                {(mgrKind === "area" ? options.areas : options.stores).map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
              </select>
            </div>
          )}
        </div>
      )}

      {/* ランク */}
      <div>
        <p className="mb-1 text-xs text-white/55">ランク（{kind === "part" ? "アルバイト" : "社員"}用）</p>
        <select className={field} value={rankId} onChange={(e) => setRankId(e.target.value)}>
          <option value="">未設定（変えない）</option>
          {rankChoices.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
        </select>
        {rankChoices.length === 0 && <p className="mt-1 text-[11px] text-amber-200/80">この区分のランクはまだ登録されていません。</p>}
      </div>

      {/* 主所属 */}
      <div>
        <p className="mb-1 text-xs text-white/55">主所属の店</p>
        <select className={field} value={primary} onChange={(e) => setPrimary(e.target.value)}>
          <option value="">選んでください</option>
          {options.stores.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
      </div>

      {/* 兼務 */}
      <div>
        <p className="mb-1 text-xs text-white/55">兼務の店（いくつでも）</p>
        <div className="flex flex-wrap gap-2">
          {options.stores.filter((s) => s.id !== primary).map((s) => (
            <button key={s.id} type="button" className={seg(concurrent.includes(s.id))} onClick={() => toggleIn(concurrent, setConcurrent, s.id)}>{s.name}</button>
          ))}
        </div>
      </div>

      {/* トップドリーマー（アルバイトだけ） */}
      {kind === "part" && (
        <label className="flex items-center gap-2 text-sm text-white/85">
          <input type="checkbox" checked={topDreamer} onChange={(e) => setTopDreamer(e.target.checked)} className="h-4 w-4" />
          トップドリーマーにする（自店の売上を見せる）
        </label>
      )}

      {/* 見られる段階（役職と別に、人ごとに広げる・期限つき） */}
      {kind === "employee" && (
        <div className="space-y-2 rounded-xl border border-white/10 bg-black/20 p-3">
          <p className="text-xs font-bold text-white/70">見られる段階（役職と別・期限つき）</p>
          <select className={field} value={ovrLevel} onChange={(e) => { setOvrLevel(e.target.value as typeof ovrLevel); setOvrScopes([]); }}>
            {(["none", "LEA", "AREA", "MAS"] as const).map((l) => <option key={l} value={l}>{OVR_LABEL[l]}</option>)}
          </select>
          {ovrLevel === "LEA" && (
            <div>
              <p className="mb-1 text-xs text-white/55">見られる店（いくつでも）</p>
              <div className="flex flex-wrap gap-2">
                {options.stores.map((s) => (
                  <button key={s.id} type="button" className={seg(ovrScopes.includes(s.id))} onClick={() => toggleIn(ovrScopes, setOvrScopes, s.id)}>{s.name}</button>
                ))}
              </div>
            </div>
          )}
          {ovrLevel === "AREA" && (
            <div>
              <p className="mb-1 text-xs text-white/55">見られるエリア（いくつでも）</p>
              <div className="flex flex-wrap gap-2">
                {options.areas.map((a) => (
                  <button key={a.id} type="button" className={seg(ovrScopes.includes(a.id))} onClick={() => toggleIn(ovrScopes, setOvrScopes, a.id)}>{a.name}</button>
                ))}
              </div>
            </div>
          )}
          {ovrLevel !== "none" && (
            <div>
              <p className="mb-1 text-xs text-white/55">いつまで（空＝無期限）</p>
              <input type="date" className={field} value={ovrExpires} onChange={(e) => setOvrExpires(e.target.value)} />
            </div>
          )}
          <p className="text-[11px] text-white/40">役職と段階の「一番上」に合わせて見える範囲が決まります。期限が過ぎたら自動で戻ります。個人情報・応募者は広がりません。</p>
        </div>
      )}

      {/* いつから・理由 */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div>
          <p className="mb-1 text-xs text-white/55">いつから</p>
          <input type="date" className={field} value={effectiveOn} onChange={(e) => setEffectiveOn(e.target.value)} />
        </div>
        <div>
          <p className="mb-1 text-xs text-white/55">理由（記録に残ります・任意）</p>
          <input type="text" className={field} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="例：昇格・異動・応援" />
        </div>
      </div>

      {msg && <p className={`text-sm ${msg.ok ? "text-emerald-300" : "text-rose-300"}`}>{msg.text}</p>}

      <button type="button" onClick={onSave} disabled={saving}
        className="rounded-xl bg-amber-400 px-4 py-2 text-sm font-black text-black hover:bg-amber-300 disabled:opacity-50">
        {saving ? "保存中…" : "立場を保存"}
      </button>
      <p className="text-[11px] text-white/40">保存するとすぐに見られる範囲に効きます（本人のログインし直しは不要）。</p>
    </div>
  );
}

function Row({ k, v }: { k: string; v: string }) {
  return (
    <div className="flex justify-between gap-3">
      <dt className="text-white/55">{k}</dt>
      <dd className="text-right font-medium text-white/90">{v}</dd>
    </div>
  );
}
