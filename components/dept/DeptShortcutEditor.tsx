"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { SHORTCUT_PRESETS, type DeptShortcut } from "@/lib/dept";
import { SC, inputCls, inputStyle, btnPrimary } from "./ui";
import { errText } from "./DeptPageView";

// 部署の仕事の入口を足す・外す・並べかえる（責任者と本部。決まりは DB の関数が守る）。
export default function DeptShortcutEditor({ deptId, shortcuts }: { deptId: string; shortcuts: DeptShortcut[] }) {
  const router = useRouter();
  const [preset, setPreset] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  async function run(fn: () => PromiseLike<{ error: { message: string } | null }>) {
    setBusy(true); setErr("");
    const { error } = await fn();
    setBusy(false);
    if (error) { setErr(errText(error)); return false; }
    router.refresh();
    return true;
  }
  const sb = createClient();

  return (
    <div className="flex flex-col gap-2">
      {shortcuts.length > 0 && (
        <ul className="m-0 flex list-none flex-col gap-1.5 p-0">
          {shortcuts.map((t, i) => (
            <li key={t.id} className="flex items-center gap-1 rounded-xl py-1 pl-3 pr-1" style={{ background: SC.box }}>
              <span className="min-w-0 flex-1 truncate text-sm font-bold">{t.label}</span>
              <button type="button" aria-label="上へ" disabled={busy || i === 0} onClick={() => run(() => sb.rpc("dept_move_shortcut", { p_id: t.id, p_dir: -1 }))}
                className="flex size-11 items-center justify-center rounded-lg text-base disabled:opacity-30" style={{ color: SC.strong }}>↑</button>
              <button type="button" aria-label="下へ" disabled={busy || i === shortcuts.length - 1} onClick={() => run(() => sb.rpc("dept_move_shortcut", { p_id: t.id, p_dir: 1 }))}
                className="flex size-11 items-center justify-center rounded-lg text-base disabled:opacity-30" style={{ color: SC.strong }}>↓</button>
              <button type="button" aria-label="外す" disabled={busy} onClick={() => run(() => sb.rpc("dept_remove_shortcut", { p_id: t.id }))}
                className="flex size-11 items-center justify-center rounded-lg text-base disabled:opacity-30" style={{ color: SC.red }}>×</button>
            </li>
          ))}
        </ul>
      )}
      <div className="flex gap-2">
        <select aria-label="足す入口" className={inputCls} style={inputStyle} value={preset} onChange={(e) => setPreset(e.target.value)}>
          <option value="">足す入口を選ぶ…</option>
          {SHORTCUT_PRESETS.map((p, i) => <option key={p.label} value={String(i)}>{p.label}</option>)}
        </select>
        <button type="button" disabled={busy || preset === ""} className={`${btnPrimary} shrink-0`} style={{ background: SC.accent }}
          onClick={async () => {
            const p = SHORTCUT_PRESETS[Number(preset)];
            if (await run(() => sb.rpc("dept_add_shortcut", { p_dept: deptId, p_label: p.label, p_feature: p.feature_key, p_href: p.href(deptId) }))) setPreset("");
          }}>足す</button>
      </div>
      <p className="m-0 text-xs" style={{ color: SC.sub }}>まだ使えない機能は「準備中」と出て、押せません。</p>
      {err && <p className="m-0 text-xs" style={{ color: SC.red }}>{err}</p>}
    </div>
  );
}
