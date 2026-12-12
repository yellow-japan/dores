"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { addPerson, type AddPersonInput, type RoleInput, type SimilarPerson } from "@/app/(main)/people/actions";
import type { PositionOptions } from "@/lib/people";
import InviteActions from "@/components/people/InviteActions";

export default function AddPersonForm({ options, onClose }: { options: PositionOptions; onClose: () => void }) {
  const router = useRouter();
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const [kind, setKind] = useState<"employee" | "part">("employee");
  const [primary, setPrimary] = useState("");
  const [concurrent, setConcurrent] = useState<string[]>([]);
  const [masOn, setMasOn] = useState(false);
  const [leaOn, setLeaOn] = useState(false);
  const [svAreas, setSvAreas] = useState<string[]>([]);
  const [svStores, setSvStores] = useState<string[]>([]);
  const [mgrAreas, setMgrAreas] = useState<string[]>([]);
  const [mgrStores, setMgrStores] = useState<string[]>([]);
  const [rankId, setRankId] = useState("");
  const [topDreamer, setTopDreamer] = useState(false);
  const [joinedOn, setJoinedOn] = useState(new Date().toISOString().slice(0, 10));
  const [reason, setReason] = useState("");

  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [warn, setWarn] = useState<SimilarPerson[] | null>(null);
  const [added, setAdded] = useState<{ person_id: string; employee_code: string; name: string } | null>(null);

  const rankChoices = useMemo(() => options.ranks.filter((r) => r.kind == null || r.kind === kind), [options.ranks, kind]);
  const seg = (a: boolean) => `rounded-lg border px-3 py-1.5 text-sm ${a ? "border-white/50 bg-white/20 text-white" : "border-white/15 bg-white/5 text-white/70 hover:text-white"}`;
  const field = "w-full rounded-lg border border-white/15 bg-black/30 px-3 py-2 text-sm text-white outline-none focus:border-white/40";
  const toggle = (arr: string[], set: (v: string[]) => void, id: string) => set(arr.includes(id) ? arr.filter((x) => x !== id) : [...arr, id]);

  function buildInput(): AddPersonInput {
    const roles: RoleInput[] = [];
    if (kind === "employee") {
      if (masOn) roles.push({ role: "MAS" });
      svAreas.forEach((id) => roles.push({ role: "AREA", scope: "area", scope_id: id }));
      svStores.forEach((id) => roles.push({ role: "AREA", scope: "store", scope_id: id }));
      mgrAreas.forEach((id) => roles.push({ role: "MGR", scope: "area", scope_id: id }));
      mgrStores.forEach((id) => roles.push({ role: "MGR", scope: "store", scope_id: id }));
      if (leaOn) roles.push({ role: "LEA" });
    }
    return {
      name: name.trim(),
      employee_code: code.trim() || null,
      kind,
      primary_store: primary,
      concurrent_stores: concurrent.filter((id) => id !== primary),
      roles,
      rank_id: rankId || null,
      is_top_dreamer: kind === "part" ? topDreamer : false,
      joined_on: joinedOn || null,
      reason: reason.trim() || null,
    };
  }

  async function submit(confirmed: boolean) {
    setMsg(null); setWarn(null);
    if (!name.trim()) { setMsg({ ok: false, text: "名前（ニックネーム）を入れてください。" }); return; }
    if (!primary) { setMsg({ ok: false, text: "主所属の店を選んでください。" }); return; }
    setSaving(true);
    const res = await addPerson(buildInput(), confirmed);
    setSaving(false);
    if ("warning" in res && res.warning) { setWarn(res.similar); return; }
    if (res.ok) {
      setAdded({ person_id: res.person_id, employee_code: res.employee_code, name: name.trim() });
      router.refresh();
    } else {
      setMsg({ ok: false, text: res.error });
    }
  }

  // 追加できたら、登録リンクを出す画面に切り替える
  if (added) {
    return (
      <div className="space-y-3">
        <div className="rounded-xl border border-emerald-400/30 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-100">
          <p className="font-bold">{added.name} さんを追加しました（番号 {added.employee_code}）。</p>
          <p className="mt-1 text-emerald-200/80">続けて登録リンクを出して本人に送れます。</p>
        </div>
        <div>
          <p className="mb-1 text-sm text-white/70">登録リンク</p>
          <InviteActions personId={added.person_id} personName={added.name} hasActiveInvite={false} />
        </div>
        <div className="flex gap-2">
          <Link href={`/people/person/${added.person_id}`} className="rounded-lg border border-white/20 bg-white/10 px-3 py-1.5 text-xs font-bold text-white">個人ページへ</Link>
          <button onClick={() => { setAdded(null); setName(""); setCode(""); setPrimary(""); setConcurrent([]); setMasOn(false); setLeaOn(false); setSvAreas([]); setSvStores([]); setMgrAreas([]); setMgrStores([]); setRankId(""); setTopDreamer(false); setReason(""); }} className="rounded-lg bg-amber-400 px-3 py-1.5 text-xs font-black text-black">続けてもう1人</button>
          <button onClick={onClose} className="rounded-lg border border-white/20 px-3 py-1.5 text-xs text-white/80">閉じる</button>
        </div>
      </div>
    );
  }

  const Scope = ({ title, selAreas, setAreas, selStores, setStores }: { title: string; selAreas: string[]; setAreas: (v: string[]) => void; selStores: string[]; setStores: (v: string[]) => void }) => (
    <div className="rounded-xl border border-white/10 bg-black/20 p-2.5">
      <p className="mb-1.5 text-xs font-bold text-white/70">{title}</p>
      {options.areas.length > 0 && (<>
        <p className="mb-1 text-[11px] text-white/45">エリア</p>
        <div className="mb-2 flex flex-wrap gap-2">{options.areas.map((a) => <button key={a.id} type="button" className={seg(selAreas.includes(a.id))} onClick={() => toggle(selAreas, setAreas, a.id)}>{a.name}</button>)}</div>
      </>)}
      <p className="mb-1 text-[11px] text-white/45">店（FC含む）</p>
      <div className="flex flex-wrap gap-2">{options.stores.map((s) => <button key={s.id} type="button" className={seg(selStores.includes(s.id))} onClick={() => toggle(selStores, setStores, s.id)}>{s.name}</button>)}</div>
    </div>
  );

  return (
    <div className="space-y-4">
      <div>
        <p className="mb-1 text-xs text-white/55">名前（ニックネーム）※必須</p>
        <input className={field} value={name} onChange={(e) => setName(e.target.value)} placeholder="例：たろう" />
      </div>
      <div>
        <p className="mb-1 text-xs text-white/55">社員番号（空なら自動で振ります）</p>
        <input className={field} value={code} onChange={(e) => setCode(e.target.value)} placeholder="空欄でOK" />
      </div>

      <div>
        <p className="mb-1 text-xs text-white/55">区分 ※必須</p>
        <div className="flex gap-2">
          <button type="button" className={seg(kind === "employee")} onClick={() => setKind("employee")}>社員</button>
          <button type="button" className={seg(kind === "part")} onClick={() => setKind("part")}>アルバイト</button>
        </div>
      </div>

      <div>
        <p className="mb-1 text-xs text-white/55">主所属の店 ※必須</p>
        <select className={field} value={primary} onChange={(e) => setPrimary(e.target.value)}>
          <option value="">選んでください</option>
          {options.stores.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
      </div>
      <div>
        <p className="mb-1 text-xs text-white/55">兼務の店（任意）</p>
        <div className="flex flex-wrap gap-2">
          {options.stores.filter((s) => s.id !== primary).map((s) => <button key={s.id} type="button" className={seg(concurrent.includes(s.id))} onClick={() => toggle(concurrent, setConcurrent, s.id)}>{s.name}</button>)}
        </div>
      </div>

      {kind === "employee" && (
        <div className="space-y-3">
          <div>
            <p className="mb-1 text-xs text-white/55">役職（いくつでも・なし＝一般）</p>
            <div className="flex flex-wrap gap-2">
              <button type="button" className={seg(leaOn)} onClick={() => setLeaOn((v) => !v)}>店長</button>
              <button type="button" className={seg(masOn)} onClick={() => setMasOn((v) => !v)}>本部</button>
            </div>
            {leaOn && <p className="mt-1 text-[11px] text-white/40">店長は主所属の店の店長になります。</p>}
          </div>
          <Scope title="スーパーバイザー（担当：エリア・店。空ならなし）" selAreas={svAreas} setAreas={setSvAreas} selStores={svStores} setStores={setSvStores} />
          <Scope title="マネージャー（担当：エリア・店。FC店もOK。空ならなし）" selAreas={mgrAreas} setAreas={setMgrAreas} selStores={mgrStores} setStores={setMgrStores} />
        </div>
      )}

      <div>
        <p className="mb-1 text-xs text-white/55">ランク（{kind === "part" ? "アルバイト" : "社員"}用・任意）</p>
        <select className={field} value={rankId} onChange={(e) => setRankId(e.target.value)}>
          <option value="">未設定</option>
          {rankChoices.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
        </select>
      </div>
      {kind === "part" && (
        <label className="flex items-center gap-2 text-sm text-white/85">
          <input type="checkbox" checked={topDreamer} onChange={(e) => setTopDreamer(e.target.checked)} className="h-4 w-4" />
          トップドリーマーにする（自店の売上を見せる）
        </label>
      )}

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div>
          <p className="mb-1 text-xs text-white/55">入社日（空なら今日）</p>
          <input type="date" className={field} value={joinedOn} onChange={(e) => setJoinedOn(e.target.value)} />
        </div>
        <div>
          <p className="mb-1 text-xs text-white/55">理由（記録に残ります・任意）</p>
          <input className={field} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="例：中途入社・異動" />
        </div>
      </div>

      {warn && (
        <div className="rounded-xl border border-amber-300/40 bg-amber-300/10 p-3 text-sm text-amber-100">
          <p className="font-bold">同じエリアに同じ名前の人がいます。同じ人ではありませんか？</p>
          <ul className="mt-1 space-y-0.5 text-amber-200/90">
            {warn.map((s) => <li key={s.id}>・{s.display_name}（{s.employee_code}・{s.store_name}）</li>)}
          </ul>
          <div className="mt-2 flex gap-2">
            <button disabled={saving} onClick={() => submit(true)} className="rounded-lg bg-amber-400 px-3 py-1.5 text-xs font-black text-black">それでも追加する</button>
            <button disabled={saving} onClick={() => setWarn(null)} className="rounded-lg border border-white/20 px-3 py-1.5 text-xs text-white/80">やめる</button>
          </div>
        </div>
      )}

      {msg && <p className={`text-sm ${msg.ok ? "text-emerald-300" : "text-rose-300"}`}>{msg.text}</p>}

      {!warn && (
        <div className="flex gap-2">
          <button disabled={saving} onClick={() => submit(false)} className="rounded-xl bg-amber-400 px-4 py-2 text-sm font-black text-black hover:bg-amber-300 disabled:opacity-50">{saving ? "追加中…" : "この人を追加"}</button>
          <button disabled={saving} onClick={onClose} className="rounded-xl border border-white/20 px-4 py-2 text-sm text-white/80">閉じる</button>
        </div>
      )}
      <p className="text-[11px] text-white/40">本名・電話・生年月日などは入れません（本人が登録リンクから入れます）。</p>
    </div>
  );
}
