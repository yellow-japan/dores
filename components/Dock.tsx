"use client";

import Link, { useLinkStatus } from "next/link";
import { usePathname } from "next/navigation";
import { IconHome, IconReport, IconTask, IconCalendar, IconClock, IconGrid, IconUser } from "@/components/icons";

// 下部のドック（マックのドック風）。ホーム・（日報）・（タスク）・（カレンダー）・機能・（PRIVATE）。
// 日報・タスク・カレンダーは、その会社で使える＆本人が使えるときだけ出す。
// マイページ（本人ページ・前の「PRIVATE」）は、本部(MAS)・運営には出さない（一般スタッフだけ）。
// いつも画面のいちばん下（fixed・bottom 0・iPhone の下のすき間は safe-area で空ける）。AppShell で body の直下に置く。
// 押した直後（次の画面を待っている間）だけ、アイコンの下に細い線を出す
function DockPending() {
  const { pending } = useLinkStatus();
  return (
    <span aria-hidden className={`pointer-events-none absolute inset-x-2 bottom-0 h-0.5 overflow-hidden rounded-full ${pending ? "opacity-100" : "opacity-0"}`}>
      <span className="dores-pending-bar block h-full w-2/5 rounded-full bg-accent" />
    </span>
  );
}

export default function Dock({ showReport = false, showTasks = false, showCalendar = false, showShift = false, showPrivate = true }: { showReport?: boolean; showTasks?: boolean; showCalendar?: boolean; showShift?: boolean; showPrivate?: boolean }) {
  const pathname = usePathname();

  const items = [
    { key: "home", label: "ホーム", href: "/", Icon: IconHome },
    ...(showShift ? [{ key: "shift", label: "シフト", href: "/shift", Icon: IconClock }] : []),
    ...(showReport ? [{ key: "report", label: "日報", href: "/report", Icon: IconReport }] : []),
    ...(showTasks ? [{ key: "tasks", label: "タスク", href: "/tasks", Icon: IconTask }] : []),
    ...(showCalendar ? [{ key: "calendar", label: "予定", href: "/calendar", Icon: IconCalendar }] : []),
    { key: "apps", label: "機能", href: "/apps", Icon: IconGrid },
    ...(showPrivate ? [{ key: "me", label: "マイページ", href: "/me", Icon: IconUser }] : []),
  ];

  const isActive = (href: string) => (href === "/" ? pathname === "/" : pathname.startsWith(href));

  return (
    <nav className="pointer-events-auto fixed inset-x-0 bottom-0 z-20 flex justify-center pb-[max(12px,env(safe-area-inset-bottom))] pt-2">
      <div className="flex items-end gap-1 rounded-2xl border border-line bg-surface px-2 py-1.5 shadow-[0_-4px_24px_rgba(0,0,0,0.28)] sm:gap-2 sm:px-3">
        {items.map((item) => {
          const active = isActive(item.href);
          return (
            <Link
              key={item.key}
              href={item.href}
              aria-label={item.label}
              className={[
                "group relative flex min-h-[44px] min-w-[44px] flex-col items-center justify-center gap-0.5 rounded-xl px-2 py-1 transition",
                active ? "" : "hover:bg-surface-soft",
              ].join(" ")}
            >
              <span
                className={[
                  "grid h-9 w-9 place-items-center rounded-lg border",
                  active ? "border-accent bg-accent text-white" : "border-line bg-surface-soft text-accent-strong",
                ].join(" ")}
              >
                <item.Icon className="h-5 w-5" />
              </span>
              <span className="text-[11px] font-bold text-ink">{item.label}</span>
              <DockPending />
            </Link>
          );
        })}
      </div>
    </nav>
  );
}
