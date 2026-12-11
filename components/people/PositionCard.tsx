"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { savePersonPosition, type PositionInput } from "@/app/(main)/people/actions";
import type { PositionOptions, PersonPosition } from "@/lib/people";

const ROLE_LABEL: Record<string, string> = { none: "なし", LEA: "店長", AREA: "スーパーバイザー", MAS: "本部" };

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
  const [role, setRole] = useState<PersonPosition["role"]>(current.role);
  const [areaId, setAreaId] = useState<string>(current.role === "AREA" ? (current.role_scope_id ?? "") : "");
  const [primary, setPrimary] = useState<string>(current.primary_store_id ?? "");
  const [concurrent, setConcurrent] = useState<string[]>(current.concurrent_store_ids);
  const [rankId, setRankId] = useState<string>(current.rank_id ?? "");
  const [topDreamer, setTopDreamer] = useState<boolean>(current.is_top_dreamer);
  const [effectiveOn, setEffectiveOn] = useState<string>(new Date().toISOString().slice(0, 10));
  const [reason, setReason] = useState<string>("");
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const storeName = (id: string | null) => options.stores.find((s) => s.id === id)?.name ?? "—";
  const areaName = (id: string | null) => options.areas.find((a) => a.id === id)?.name ?? "—";
  const rankName = (id: string | null) => options.ranks.find((r) => r.id === id)?.name ?? "未設定";

  // 区分に合うランクだけ（共通=null も出す）
  const rankChoices = useMemo(
    () => options.ranks.filter((r) => r.kind == null || r.kind === kind),
    [options.ranks, kind],
  );

  // ---- 閲覧（本部以外）：今の立場を表示するだけ ----
  if (!canEdit) {
    const concurrentNames = current.concurrent_store_ids.map(storeName).join("・");
    return (
      <dl className="space-y-1.5 text-sm">
        <Row k="区分" v={current.kind === "part" ? "アルバイト" : "社員"} />
        <Row k="役職" v={ROLE_LABEL[current.role]} />
        {current.role === "AREA" && <Row k="担当エリア" v={areaName(current.role_scope_id)} />}
        <Row k="ランク" v={rankName(current.rank_id)} />
        <Row k="主所属" v={storeName(current.primary_store_id)} />
        {current.concurrent_store_ids.length > 0 && <Row k="兼務" v={concurrentNames} />}
        {current.kind === "part" && <Row k="トップドリーマー" v={current.is_top_dreamer ? "はい" : "いいえ"} />}
        <p className="pt-1 text-[11px] text-white/40">立場を変えられるのは本部だけです。</p>
      </dl>
    );
  }

  const toggleConcurrent = (id: string) =>
    setConcurrent((cur) => (cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]));

  async function onSave() {
    setMsg(null);
    if (!primary) { setMsg({ ok: false, text: "主所属の店を選んでください。" }); return; }
    if (kind === "employee" && role === "AREA" && !areaId) { setMsg({ ok: false, text: "スーパーバイザーの担当エリアを選んでください。" }); return; }
    setSaving(true);
    const input: PositionInput = {
      person_id: personId,
      kind,
      role: kind === "part" ? "none" : role,
      role_scope_id: kind === "employee" && role === "AREA" ? areaId : null, // LEAは主所属店を自動で使う
      primary_store: primary,
      concurrent_stores: concurrent.filter((id) => id !== primary),
      rank_id: rankId || null,
      is_top_dreamer: kind === "part" ? topDreamer : false,
      effective_on: effectiveOn || null,
      reason: reason.trim() || null,
    };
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
          <button type="button" className={seg(kind === "part")} onClick={() => { setKind("part"); setRole("none"); }}>アルバイト</button>
        </div>
      </div>

      {/* 役職（社員だけ） */}
      {kind === "employee" && (
        <div>
          <p className="mb-1 text-xs text-white/55">役職</p>
          <div className="flex flex-wrap gap-2">
            {(["none", "LEA", "AREA", "MAS"] as const).map((r) => (
              <button key={r} type="button" className={seg(role === r)} onClick={() => setRole(r)}>{ROLE_LABEL[r]}</button>
            ))}
          </div>
          {role === "AREA" && (
            <div className="mt-2">
              <p className="mb-1 text-xs text-white/55">担当エリア</p>
              <select className={field} value={areaId} onChange={(e) => setAreaId(e.target.value)}>
                <option value="">選んでください</option>
                {options.areas.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
              </select>
            </div>
          )}
          {role === "LEA" && <p className="mt-1 text-[11px] text-white/40">店長は主所属の店の店長になります。</p>}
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
            <button key={s.id} type="button" className={seg(concurrent.includes(s.id))} onClick={() => toggleConcurrent(s.id)}>
              {s.name}
            </button>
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

      {/* いつから・理由 */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div>
          <p className="mb-1 text-xs text-white/55">いつから</p>
          <input type="date" className={field} value={effectiveOn} onChange={(e) => setEffectiveOn(e.target.value)} />
        </div>
        <div>
          <p className="mb-1 text-xs text-white/55">理由（記録に残ります・任意）</p>
          <input type="text" className={field} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="例：昇格・異動" />
        </div>
      </div>

      {msg && (
        <p className={`text-sm ${msg.ok ? "text-emerald-300" : "text-rose-300"}`}>{msg.text}</p>
      )}

      <button
        type="button"
        onClick={onSave}
        disabled={saving}
        className="rounded-xl bg-amber-400 px-4 py-2 text-sm font-black text-black hover:bg-amber-300 disabled:opacity-50"
      >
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
