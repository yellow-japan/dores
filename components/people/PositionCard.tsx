"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { savePersonPosition, setDailyReportExempt, type PositionInput, type RoleInput } from "@/app/(main)/people/actions";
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

  // 役職（複数持てる。SV・マネージャーはエリアも店も複数）
  const scopeIds = (r: "AREA" | "MGR", sc: "area" | "store") =>
    current.roles.filter((x) => x.role === r && x.scope === sc && x.scope_id).map((x) => x.scope_id as string);
  const [masOn, setMasOn] = useState(current.roles.some((r) => r.role === "MAS"));
  const [leaOn, setLeaOn] = useState(current.roles.some((r) => r.role === "LEA"));
  const [svAreas, setSvAreas] = useState<string[]>(scopeIds("AREA", "area"));
  const [svStores, setSvStores] = useState<string[]>(scopeIds("AREA", "store"));
  const [mgrAreas, setMgrAreas] = useState<string[]>(scopeIds("MGR", "area"));
  const [mgrStores, setMgrStores] = useState<string[]>(scopeIds("MGR", "store"));

  const [primary, setPrimary] = useState(current.primary_store_id ?? "");
  const [concurrent, setConcurrent] = useState<string[]>(current.concurrent_store_ids);
  const [rankId, setRankId] = useState(current.rank_id ?? "");
  const [topDreamer, setTopDreamer] = useState(current.is_top_dreamer);

  // 見られる段階
  const [ovrLevel, setOvrLevel] = useState<"none" | "LEA" | "AREA" | "MAS">(current.override?.level ?? "none");
  const [ovrScopes, setOvrScopes] = useState<string[]>(current.override?.scope_ids ?? []);
  const [ovrExpires, setOvrExpires] = useState(current.override?.expires_on ?? "");

  // 日報を書かない人（代表など）。立場の保存とは別で、変えたらすぐ効く。
  const [exempt, setExempt] = useState(current.daily_report_exempt);
  const [exemptSaving, setExemptSaving] = useState(false);
  async function onToggleExempt(next: boolean) {
    setExemptSaving(true);
    const res = await setDailyReportExempt(personId, next);
    setExemptSaving(false);
    if (res.ok) { setExempt(next); router.refresh(); }
    else setMsg({ ok: false, text: res.error });
  }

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
    const uniqRoles = [...new Set(current.roles.map((r) => r.role))];
    const roleText = uniqRoles.length === 0 ? "なし"
      : uniqRoles.map((r) => ({ LEA: "店長", AREA: "スーパーバイザー", MGR: "マネージャー", MAS: "本部" }[r])).join("・");
    const scopeText = (role: "AREA" | "MGR") => current.roles.filter((r) => r.role === role)
      .map((r) => (r.scope === "store" ? storeName(r.scope_id) : areaName(r.scope_id))).join("・");
    return (
      <dl className="space-y-1.5 text-sm">
        <Row k="区分" v={current.kind === "part" ? "アルバイト" : "社員"} />
        <Row k="役職" v={roleText} />
        {current.roles.some((r) => r.role === "AREA") && <Row k="SV担当" v={scopeText("AREA")} />}
        {current.roles.some((r) => r.role === "MGR") && <Row k="マネージャー担当" v={scopeText("MGR")} />}
        <Row k="ランク" v={rankName(current.rank_id)} />
        <Row k="主所属" v={storeName(current.primary_store_id)} />
        {current.concurrent_store_ids.length > 0 && <Row k="兼務" v={current.concurrent_store_ids.map(storeName).join("・")} />}
        {current.kind === "part" && <Row k="トップドリーマー" v={current.is_top_dreamer ? "はい" : "いいえ"} />}
        {current.override && <Row k="見られる段階" v={`${OVR_LABEL[current.override.level]}${current.override.expires_on ? `（〜${current.override.expires_on}）` : ""}`} />}
        {current.daily_report_exempt && <Row k="日報" v="書かない" />}
        <p className="pt-1 text-[11px] text-white/40">立場を変えられるのは本部だけです。</p>
      </dl>
    );
  }

  const toggleIn = (arr: string[], set: (v: string[]) => void, id: string) =>
    set(arr.includes(id) ? arr.filter((x) => x !== id) : [...arr, id]);

  async function onSave() {
    setMsg(null);
    if (!primary) { setMsg({ ok: false, text: "主所属の店を選んでください。" }); return; }
    if (ovrLevel !== "none" && ovrLevel !== "MAS" && ovrScopes.length === 0) {
      setMsg({ ok: false, text: "見られる段階の対象（店／エリア）を選んでください。" }); return;
    }
    const roles: RoleInput[] = [];
    if (kind === "employee") {
      if (masOn) roles.push({ role: "MAS" });
      svAreas.forEach((id) => roles.push({ role: "AREA", scope: "area", scope_id: id }));
      svStores.forEach((id) => roles.push({ role: "AREA", scope: "store", scope_id: id }));
      mgrAreas.forEach((id) => roles.push({ role: "MGR", scope: "area", scope_id: id }));
      mgrStores.forEach((id) => roles.push({ role: "MGR", scope: "store", scope_id: id }));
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

      {/* 役職（社員だけ・複数可。SV/マネージャーはエリアも店も複数） */}
      {kind === "employee" && (
        <div className="space-y-3">
          <div>
            <p className="mb-1 text-xs text-white/55">役職（いくつでも）</p>
            <div className="flex flex-wrap gap-2">
              <button type="button" className={seg(leaOn)} onClick={() => setLeaOn((v) => !v)}>店長</button>
              <button type="button" className={seg(masOn)} onClick={() => setMasOn((v) => !v)}>本部</button>
            </div>
            {leaOn && <p className="mt-1 text-[11px] text-white/40">店長は主所属の店の店長になります。</p>}
          </div>

          <ScopePicker title="スーパーバイザー（担当：エリア・店。空ならSVなし）"
            areas={options.areas} stores={options.stores}
            selAreas={svAreas} setAreas={setSvAreas} selStores={svStores} setStores={setSvStores} seg={seg} />
          <ScopePicker title="マネージャー（担当：エリア・店。FC店もOK。空ならなし）"
            areas={options.areas} stores={options.stores}
            selAreas={mgrAreas} setAreas={setMgrAreas} selStores={mgrStores} setStores={setMgrStores} seg={seg} />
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

      {/* 日報を書かない（立場の保存とは別で、押したらすぐ効く） */}
      {kind === "employee" && (
        <div className="rounded-xl border border-white/10 bg-black/20 p-3">
          <label className="flex items-center gap-2 text-sm text-white/85">
            <input type="checkbox" checked={exempt} disabled={exemptSaving}
              onChange={(e) => onToggleExempt(e.target.checked)} className="h-4 w-4" />
            日報を書かない人にする（代表など）
          </label>
          <p className="mt-1 text-[11px] text-white/40">
            提出率の分母・まだの一覧・書き忘れ通知から外れます。本人はいつでも書けます。{exemptSaving && "　保存中…"}
          </p>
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

// SV・マネージャーの担当（エリア複数＋店複数）を選ぶ
function ScopePicker({
  title, areas, stores, selAreas, setAreas, selStores, setStores, seg,
}: {
  title: string;
  areas: { id: string; name: string }[];
  stores: { id: string; name: string }[];
  selAreas: string[]; setAreas: (v: string[]) => void;
  selStores: string[]; setStores: (v: string[]) => void;
  seg: (active: boolean) => string;
}) {
  const toggle = (arr: string[], set: (v: string[]) => void, id: string) =>
    set(arr.includes(id) ? arr.filter((x) => x !== id) : [...arr, id]);
  return (
    <div className="rounded-xl border border-white/10 bg-black/20 p-2.5">
      <p className="mb-1.5 text-xs font-bold text-white/70">{title}</p>
      {areas.length > 0 && (
        <>
          <p className="mb-1 text-[11px] text-white/45">エリア</p>
          <div className="mb-2 flex flex-wrap gap-2">
            {areas.map((a) => (
              <button key={a.id} type="button" className={seg(selAreas.includes(a.id))} onClick={() => toggle(selAreas, setAreas, a.id)}>{a.name}</button>
            ))}
          </div>
        </>
      )}
      <p className="mb-1 text-[11px] text-white/45">店（FC含む）</p>
      <div className="flex flex-wrap gap-2">
        {stores.map((s) => (
          <button key={s.id} type="button" className={seg(selStores.includes(s.id))} onClick={() => toggle(selStores, setStores, s.id)}>{s.name}</button>
        ))}
      </div>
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
