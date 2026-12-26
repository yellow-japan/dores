"use client";

import { useState } from "react";
import Link from "next/link";
import { EmptyState, PageHeader, ButtonLink } from "@/components/ui/cream";

export type NoticeItem = {
  id: string;
  title: string;
  is_important: boolean;
  published_at: string | null;
  status: "draft" | "published" | "closed";
  isRead: boolean;
};

const statusLabel: Record<string, string> = { draft: "下書き", closed: "終了" };

export default function NoticeList({ items, isMas }: { items: NoticeItem[]; isMas: boolean }) {
  const [unreadOnly, setUnreadOnly] = useState(false);

  const sorted = [...items].sort((a, b) => {
    const ua = a.isRead ? 1 : 0;
    const ub = b.isRead ? 1 : 0;
    if (ua !== ub) return ua - ub;
    if (a.is_important !== b.is_important) return a.is_important ? -1 : 1;
    return (b.published_at ?? "").localeCompare(a.published_at ?? "");
  });
  const shown = unreadOnly ? sorted.filter((n) => !n.isRead && n.status === "published") : sorted;

  return (
    <div className="space-y-4 pt-2">
      <PageHeader title="お知らせ" right={isMas ? <ButtonLink href="/notices/new">＋ 新しく作る</ButtonLink> : undefined} />

      <label className="flex min-h-[44px] w-fit cursor-pointer select-none items-center gap-2 rounded-full border border-line bg-surface px-4 ">
        <input
          type="checkbox"
          checked={unreadOnly}
          onChange={(e) => setUnreadOnly(e.target.checked)}
          className="h-5 w-5 accent-[#DB6010]"
        />
        <span className="text-sm font-medium text-ink">未確認だけ</span>
      </label>

      <div className="space-y-2">
        {shown.length === 0 && (
          <EmptyState text={unreadOnly ? "未確認のお知らせはありません。" : "お知らせはまだありません。本部や店長が出すと、ここに出ます。"} />
        )}
        {shown.map((n) => (
          <Link
            key={n.id}
            href={`/notices/${n.id}`}
            className={[
              "flex items-center gap-2 rounded-2xl border px-4 py-4 transition",
              n.is_important
                ? "border-danger/40 bg-[#FBE9E4] hover:bg-[#FBE9E4]"
                : "border-line bg-surface hover:bg-surface-soft",
            ].join(" ")}
          >
            {!n.isRead && n.status === "published" && (
              <span className="h-2 w-2 shrink-0 rounded-full bg-accent" />
            )}
            {n.is_important && (
              <span className="shrink-0 rounded-md bg-danger px-1.5 py-0.5 text-xs font-bold text-white">
                重要
              </span>
            )}
            <span className="truncate text-sm font-medium text-ink">{n.title}</span>
            <span className="ml-auto shrink-0 text-[11px] text-ink-sub">
              {n.status !== "published"
                ? statusLabel[n.status]
                : n.isRead
                  ? "確認済み"
                  : "未確認"}
            </span>
          </Link>
        ))}
      </div>
    </div>
  );
}
