"use client";
// PLの入力を任せる人（本部）。人をさがして「任せる」、一覧から「やめる」。
import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { setPlDelegate } from "@/app/(main)/store/actions";
import { PageHeader, Card, Button, List, fieldCls } from "@/components/ui/cream";

type Delegate = { person_id: string; display_name: string; employee_code: string; granted_at: string; granted_by_name: string | null };
type Person = { id: string; display_name: string; employee_code: string };

export default function PlDelegateEditor({ delegates, people }: { delegates: Delegate[]; people: Person[] }) {
  const router = useRouter();
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const on = useMemo(() => new Set(delegates.map((d) => d.person_id)), [delegates]);
  const hits = useMemo(() => {
    const k = q.trim();
    if (!k) return [];
    return people.filter((p) => !on.has(p.id) && (p.display_name.includes(k) || p.employee_code.includes(k))).slice(0, 8);
  }, [q, people, on]);

  async function set(p: { id: string; name: string }, v: boolean) {
    setBusy(true); setMsg(null);
    const r = await setPlDelegate(p.id, v);
    setBusy(false);
    setMsg(r.ok ? { ok: true, text: v ? `${p.name}さんにPLの入力を任せました` : `${p.name}さんの担当をやめました` } : { ok: false, text: r.error ?? "できませんでした" });
    if (r.ok) { setQ(""); router.refresh(); }
  }

  return (
    <div className="flex flex-col gap-4">
      <PageHeader title="PLの入力を任せる人" back={{ href: "/pl/entry", label: "PLの入力状況" }}
        sub="任された人は、全店のPLを入れて確定できます（確定の解除は本部だけ）。店長・SV・本部は、任せなくても入れられます。" />
      <Card className="flex flex-col gap-3">
        <label className="flex flex-col gap-1">
          <span className="text-sm font-bold text-ink">人をさがす（名前・社員番号）</span>
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="例：Y000" className={fieldCls} />
        </label>
        {q.trim() && (hits.length === 0 ? <p className="m-0 text-sm text-ink-sub">見つかりません。</p> : (
          <List>
            {hits.map((p) => (
              <div key={p.id} className="flex min-h-12 items-center gap-3 px-3 py-2">
                <span className="min-w-0 flex-1 truncate font-bold text-ink">{p.display_name}<span className="ml-2 text-xs font-normal text-ink-sub">{p.employee_code}</span></span>
                <Button kind="small" disabled={busy} onClick={() => set({ id: p.id, name: p.display_name }, true)}>任せる</Button>
              </div>
            ))}
          </List>
        ))}
        {msg && <p className={`m-0 text-sm ${msg.ok ? "text-[#4E6B2E]" : "text-danger"}`}>{msg.text}</p>}
      </Card>
      <Card className="flex flex-col gap-2">
        <h2 className="m-0 font-serif text-lg font-semibold text-ink">いま任せている人（{delegates.length}人）</h2>
        {delegates.length === 0 ? <p className="m-0 text-sm text-ink-sub">まだいません。</p> : (
          <List>
            {delegates.map((d) => (
              <div key={d.person_id} className="flex min-h-12 items-center gap-3 px-3 py-2">
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-bold text-ink">{d.display_name}<span className="ml-2 text-xs font-normal text-ink-sub">{d.employee_code}</span></span>
                  <span className="block text-xs text-ink-sub">{new Date(d.granted_at).toLocaleDateString("ja-JP")}から{d.granted_by_name ? `（${d.granted_by_name}さんが任せた）` : ""}</span>
                </span>
                <Button kind="small" disabled={busy} onClick={() => set({ id: d.person_id, name: d.display_name }, false)}>やめる</Button>
              </div>
            ))}
          </List>
        )}
      </Card>
    </div>
  );
}
