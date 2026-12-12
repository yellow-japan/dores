"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { addPeopleBulk, type AddPersonInput, type RoleInput } from "@/app/(main)/people/actions";
import type { PositionOptions } from "@/lib/people";

// 列：名前・社員番号・区分・所属店・役職・担当エリア・担当店・ランク・入社日
const COLS = "名前・社員番号・区分・所属店・役職・担当エリア・担当店・ランク・入社日";
type Parsed = { name: string; input: AddPersonInput | null; reason: string | null };

export default function BulkAddPanel({ options, onClose }: { options: PositionOptions; onClose: () => void }) {
  const router = useRouter();
  const [text, setText] = useState("");
  const [rows, setRows] = useState<Parsed[] | null>(null);
  const [saving, setSaving] = useState(false);
  const [result, setResult] = useState<{ added: { name: string; employee_code: string }[]; failed: { name: string; error: string }[] } | null>(null);

  const splitNames = (s: string) => s.split(/[,、・\s]+/).map((x) => x.trim()).filter(Boolean);
  const storeId = (name: string) => options.stores.find((s) => s.name === name)?.id ?? null;
  const areaId = (name: string) => options.areas.find((a) => a.name === name)?.id ?? null;

  function rolesFor(roleText: string, areaCell: string, storeCell: string): { roles: RoleInput[] } | { error: string } {
    const rt = roleText.trim();
    if (!rt || rt === "なし" || rt === "一般") return { roles: [] };
    if (rt === "店長") return { roles: [{ role: "LEA" }] };
    if (rt === "本部") return { roles: [{ role: "MAS" }] };
    let role: "AREA" | "MGR";
    if (rt === "スーパーバイザー" || rt === "SV" || rt === "エリア長") role = "AREA";
    else if (rt === "マネージャー") role = "MGR";
    else return { error: `役職「${rt}」が不明` };
    const roles: RoleInput[] = [];
    for (const a of splitNames(areaCell)) { const id = areaId(a); if (!id) return { error: `担当エリア「${a}」が見つからない` }; roles.push({ role, scope: "area", scope_id: id }); }
    for (const s of splitNames(storeCell)) { const id = storeId(s); if (!id) return { error: `担当店「${s}」が見つからない` }; roles.push({ role, scope: "store", scope_id: id }); }
    if (roles.length === 0) return { error: `${rt}の担当（エリア／店）が空` };
    return { roles };
  }

  function parse() {
    setResult(null);
    const delim = text.includes("\t") ? "\t" : ",";
    const lines = text.split(/\r?\n/).map((l) => l).filter((l) => l.trim());
    const grid = lines.map((l) => l.split(delim).map((c) => c.trim()));
    if (grid[0] && grid[0][0] === "名前") grid.shift(); // ヘッダー行は飛ばす
    const out: Parsed[] = grid.map((c) => {
      const [name = "", code = "", kindText = "", storeName = "", roleText = "", areaCell = "", storeCell = "", rankName = "", joined = ""] = c;
      if (!name.trim()) return { name: name || "(空)", input: null, reason: "名前が空" };
      const kind = kindText === "社員" ? "employee" : kindText === "アルバイト" ? "part" : null;
      if (!kind) return { name, input: null, reason: `区分「${kindText}」が不明（社員／アルバイト）` };
      const psid = storeId(storeName);
      if (!psid) return { name, input: null, reason: `所属店「${storeName}」が見つからない` };
      const rr = rolesFor(roleText, areaCell, storeCell);
      if ("error" in rr) return { name, input: null, reason: rr.error };
      let rankId: string | null = null;
      if (rankName.trim()) {
        const r = options.ranks.find((x) => x.name === rankName.trim() && (x.kind == null || x.kind === kind));
        if (!r) return { name, input: null, reason: `ランク「${rankName}」が見つからない（区分違いかも）` };
        rankId = r.id;
      }
      if (joined.trim() && !/^\d{4}-\d{2}-\d{2}$/.test(joined.trim())) return { name, input: null, reason: `入社日「${joined}」はYYYY-MM-DD で` };
      return {
        name, reason: null,
        input: { name: name.trim(), employee_code: code.trim() || null, kind, primary_store: psid, roles: rr.roles, rank_id: rankId, joined_on: joined.trim() || null, reason: "まとめて追加" },
      };
    });
    setRows(out);
  }

  async function run() {
    if (!rows) return;
    const valid = rows.filter((r) => r.input).map((r) => r.input!) as AddPersonInput[];
    if (valid.length === 0) return;
    setSaving(true);
    const res = await addPeopleBulk(valid);
    setSaving(false);
    setResult({ added: res.added, failed: res.failed });
    router.refresh();
  }

  const field = "w-full rounded-lg border border-white/15 bg-black/30 px-3 py-2 text-sm text-white outline-none focus:border-white/40";
  const okCount = rows?.filter((r) => r.input).length ?? 0;
  const ngCount = rows?.filter((r) => !r.input).length ?? 0;

  return (
    <div className="space-y-3">
      <p className="text-xs text-white/55">スプレッドシートの範囲をコピーして貼り付け（タブ区切り）、またはCSVを貼り付け。</p>
      <p className="text-[11px] text-white/40">列の順番：{COLS}（1行目に「名前…」の見出しがあれば自動で飛ばします）</p>
      <textarea className={`${field} h-32 font-mono text-xs`} value={text} onChange={(e) => setText(e.target.value)} placeholder={`たろう\t\t社員\tテスト店舗A\t店長\t\t\tメンバー\t2027-01-05`} />
      <div className="flex gap-2">
        <button onClick={parse} disabled={!text.trim()} className="rounded-lg border border-white/20 bg-white/10 px-3 py-1.5 text-xs font-bold text-white disabled:opacity-40">内容を確認する</button>
        <button onClick={onClose} className="rounded-lg border border-white/20 px-3 py-1.5 text-xs text-white/80">閉じる</button>
      </div>

      {rows && !result && (
        <div className="space-y-2">
          <p className="text-sm text-white/80">入る人 <span className="font-black text-emerald-300">{okCount}</span> ・ 止まる人 <span className="font-black text-rose-300">{ngCount}</span></p>
          <div className="overflow-hidden rounded-xl border border-white/10">
            <table className="w-full text-left text-xs">
              <thead className="bg-white/5 text-white/50"><tr><th className="px-2 py-1.5">名前</th><th className="px-2 py-1.5">状態</th></tr></thead>
              <tbody>
                {rows.map((r, i) => (
                  <tr key={i} className="border-t border-white/5">
                    <td className="px-2 py-1.5 text-white/85">{r.name}</td>
                    <td className="px-2 py-1.5">{r.input ? <span className="text-emerald-300">入る</span> : <span className="text-rose-300">止まる：{r.reason}</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="text-[11px] text-white/40">社員番号の重複は保存時に確認します（重複は止まります）。</p>
          <button onClick={run} disabled={saving || okCount === 0} className="rounded-xl bg-amber-400 px-4 py-2 text-sm font-black text-black hover:bg-amber-300 disabled:opacity-50">{saving ? "追加中…" : `入る ${okCount}人を追加`}</button>
        </div>
      )}

      {result && (
        <div className="space-y-2">
          <div className="rounded-xl border border-emerald-400/30 bg-emerald-500/10 px-3 py-2 text-sm text-emerald-100">
            追加できた人：<span className="font-black">{result.added.length}</span>人
            {result.added.length > 0 && <span className="text-emerald-200/70">（{result.added.map((a) => `${a.name} ${a.employee_code}`).join("・")}）</span>}
          </div>
          {result.failed.length > 0 && (
            <div className="rounded-xl border border-rose-400/30 bg-rose-500/10 px-3 py-2 text-sm text-rose-100">
              <p className="font-bold">止まった人：{result.failed.length}人</p>
              <ul className="mt-1 space-y-0.5 text-rose-200/80">{result.failed.map((f, i) => <li key={i}>・{f.name}：{f.error}</li>)}</ul>
            </div>
          )}
          <button onClick={() => { setRows(null); setResult(null); setText(""); }} className="rounded-lg border border-white/20 bg-white/10 px-3 py-1.5 text-xs font-bold text-white">続けて別の分を追加</button>
        </div>
      )}
    </div>
  );
}
