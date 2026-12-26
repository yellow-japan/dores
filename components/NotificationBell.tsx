"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter, usePathname } from "next/navigation";
import { IconBell } from "@/components/icons";
import { getUnreadCount, getInbox, markNotificationRead, markAllNotificationsRead } from "@/app/(main)/notifications/actions";

type Item = { type: string; ref: string; title: string; body: string; url: string; sent_at: string; read_at: string | null };

const TYPE_LABEL: Record<string, string> = {
  daily_missing: "日報", daily_missing_lead: "日報", daily_rate_weekly: "日報", task_due: "タスク", overdue_summary: "期限切れ",
  schedule: "予定", notice: "お知らせ", report_comment: "コメント",
  shift_deadline: "シフト", shift_changed: "シフト",
};

// アイコンの数字（未確認件数）に合わせる。使えない端末は何もしない。
function setBadge(count: number) {
  try {
    if ("setAppBadge" in navigator) {
      if (count > 0) (navigator as Navigator & { setAppBadge: (n: number) => Promise<void> }).setAppBadge(count);
      else (navigator as Navigator & { clearAppBadge: () => Promise<void> }).clearAppBadge();
    }
  } catch { /* ignore */ }
}

export default function NotificationBell() {
  const router = useRouter();
  const pathname = usePathname();
  const [count, setCount] = useState(0);
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<Item[]>([]);
  const [loading, setLoading] = useState(false);

  const refreshCount = useCallback(async () => {
    const c = await getUnreadCount();
    setCount(c); setBadge(c);
  }, []);

  // 初回：未確認数を数える。通知を押して開いた1件（?nr=type:ref）は確認済みに。
  useEffect(() => {
    (async () => {
      try {
        const u = new URL(window.location.href);
        const nr = u.searchParams.get("nr");
        if (nr) {
          const i = nr.indexOf(":");
          if (i > 0) await markNotificationRead(nr.slice(0, i), nr.slice(i + 1));
          u.searchParams.delete("nr");
          window.history.replaceState({}, "", u.toString());
        }
      } catch { /* ignore */ }
      await refreshCount();
    })();
    const onFocus = () => refreshCount();
    const onChanged = () => refreshCount();
    window.addEventListener("focus", onFocus);
    window.addEventListener("notif-changed", onChanged);
    return () => { window.removeEventListener("focus", onFocus); window.removeEventListener("notif-changed", onChanged); };
  }, [refreshCount]);

  // 画面を移動したら数え直す（元の画面で確認した分を反映）
  useEffect(() => { refreshCount(); }, [pathname, refreshCount]);

  async function toggle() {
    const next = !open; setOpen(next);
    if (next) { setLoading(true); setItems(await getInbox()); setLoading(false); }
  }

  async function openItem(it: Item) {
    const c = await markNotificationRead(it.type, it.ref);
    setCount(c); setBadge(c);
    setOpen(false);
    router.push(it.url || "/");
  }

  async function readAll() {
    await markAllNotificationsRead();
    setCount(0); setBadge(0);
    setItems((cur) => cur.map((x) => ({ ...x, read_at: x.read_at ?? new Date().toISOString() })));
  }

  return (
    <div className="relative">
      <button onClick={toggle} aria-label="通知" className="relative grid h-11 w-11 place-items-center rounded-xl border border-line bg-surface text-ink">
        <IconBell className="h-5 w-5" />
        {count > 0 && (
          <span className="absolute -right-1 -top-1 grid h-5 min-w-[20px] place-items-center rounded-full bg-danger px-1 text-[11px] font-black text-white">
            {count > 99 ? "99+" : count}
          </span>
        )}
      </button>

      {open && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setOpen(false)} />
          <div className="absolute right-0 z-50 mt-2 max-h-[70vh] w-80 max-w-[85vw] overflow-y-auto rounded-2xl border border-line bg-surface p-2 shadow-xl">
            <div className="flex items-center justify-between px-2 py-1.5">
              <span className="text-sm font-bold text-ink">通知</span>
              {count > 0 && <button onClick={readAll} className="text-xs text-ink-sub underline">すべて確認済みに</button>}
            </div>
            {loading ? (
              <p className="px-2 py-6 text-center text-sm text-ink-sub">読み込み中…</p>
            ) : items.length === 0 ? (
              <p className="px-2 py-6 text-center text-sm text-ink-sub">通知はありません。</p>
            ) : (
              <ul className="space-y-1">
                {items.map((it) => (
                  <li key={`${it.type}:${it.ref}`}>
                    <button onClick={() => openItem(it)}
                      className={`flex w-full items-start gap-2 rounded-xl px-2 py-2 text-left hover:bg-[#F7E3CC] ${it.read_at ? "opacity-60" : ""}`}>
                      <span className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${it.read_at ? "bg-transparent" : "bg-rose-400"}`} />
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center gap-2">
                          <span className="truncate text-sm font-bold text-ink">{it.title}</span>
                          <span className="shrink-0 rounded border border-line px-1 text-[10px] text-ink-sub">{TYPE_LABEL[it.type] ?? it.type}</span>
                        </span>
                        {it.body && <span className="mt-0.5 block truncate text-xs text-ink-sub">{it.body}</span>}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </>
      )}
    </div>
  );
}
