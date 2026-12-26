"use client";
// PL の科目の読みかえの表（本部）。貼り付けのときに、帳票の名前をこの科目として読む。
import { useState } from "react";
import { useRouter } from "next/navigation";
import { savePlAlias, removePlAlias } from "@/app/(main)/store/actions";
import { PageHeader, Card, Button, List, fieldCls } from "@/components/ui/cream";

type Row = { id: string; alias: string; account_key: string; note: string | null };

export default function PlAliasEditor({ rows, accounts }: { rows: Row[]; accounts: { key: string; name: string }[] }) {
  const router = useRouter();
  const [alias, setAlias] = useState("");
  const [key, setKey] = useState(accounts[0]?.key ?? "");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const nameOf = (k: string) => accounts.find((a) => a.key === k)?.name ?? k;

  async function add() {
    setBusy(true); setMsg(null);
    const r = await savePlAlias(alias.trim(), key, note.trim() || null);
    setBusy(false);
    setMsg(r.ok ? { ok: true, text: `「${alias.trim()}」を「${nameOf(key)}」として読みます` } : { ok: false, text: r.error ?? "保存できませんでした" });
    if (r.ok) { setAlias(""); setNote(""); router.refresh(); }
  }
  async function remove(r: Row) {
    if (!window.confirm(`「${r.alias}」の読みかえを外しますか？`)) return;
    const res = await removePlAlias(r.id);
    setMsg(res.ok ? { ok: true, text: "外しました" } : { ok: false, text: res.error ?? "外せませんでした" });
    if (res.ok) router.refresh();
  }

  return (
    <div className="flex flex-col gap-4">
      <PageHeader title="科目の読みかえ" back={{ href: "/pl/entry", label: "PLの入力状況" }}
        sub="過去の帳票で名前や分け方がちがう科目を、どの科目として読むかを決めます。Excel貼り付けのときに使います。" />
      <Card className="flex flex-col gap-3">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <label className="flex flex-col gap-1">
            <span className="text-sm font-bold text-ink">帳票に書いてある名前</span>
            <input value={alias} onChange={(e) => setAlias(e.target.value)} placeholder="例：水道光熱費" className={fieldCls} />
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-sm font-bold text-ink">読みかえる科目</span>
            <select value={key} onChange={(e) => setKey(e.target.value)} className={fieldCls}>
              {accounts.map((a) => <option key={a.key} value={a.key}>{a.name}</option>)}
            </select>
          </label>
          <label className="flex flex-col gap-1 sm:col-span-2">
            <span className="text-sm font-bold text-ink">メモ（任意）</span>
            <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="例：電気・ガス・水道をまとめて書いた月" className={fieldCls} />
          </label>
        </div>
        <Button onClick={add} disabled={busy || !alias.trim() || !key}>足す</Button>
        {msg && <p className={`m-0 text-sm ${msg.ok ? "text-[#4E6B2E]" : "text-danger"}`}>{msg.text}</p>}
      </Card>
      <Card className="flex flex-col gap-2">
        <h2 className="m-0 font-serif text-lg font-semibold text-ink">いまの読みかえ（{rows.length}件）</h2>
        {rows.length === 0 ? <p className="m-0 text-sm text-ink-sub">まだありません。</p> : (
          <List>
            {rows.map((r) => (
              <div key={r.id} className="flex min-h-12 items-center gap-3 px-3 py-2">
                <span className="min-w-0 flex-1">
                  <span className="block font-bold text-ink">{r.alias} → {nameOf(r.account_key)}</span>
                  {r.note && <span className="block text-xs text-ink-sub">{r.note}</span>}
                </span>
                <Button kind="small" onClick={() => remove(r)}>外す</Button>
              </div>
            ))}
          </List>
        )}
      </Card>
    </div>
  );
}
