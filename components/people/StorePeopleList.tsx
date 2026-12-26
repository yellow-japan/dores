"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { kindLabel, stuckBadge, type InviteProgress, type PersonLite } from "@/lib/people";
import InviteActions from "@/components/people/InviteActions";

const STEP = 30;

function reg(p: PersonLite, invited: Set<string>) {
  if (p.auth_user_id) return "registered" as const;
  return invited.has(p.id) ? "sent" : "unreg";
}
const badge: Record<string, { t: string; c: string }> = {
  registered: { t: "登録済み", c: "bg-emerald-400/20 text-emerald-200" },
  sent: { t: "送付済み", c: "bg-sky-400/20 text-sky-200" },
  unreg: { t: "未登録", c: "bg-white/10 text-white/70" },
};

export default function StorePeopleList({
  people,
  invited,
  progress = {},
}: {
  people: PersonLite[];
  invited: string[];
  progress?: InviteProgress;
}) {
  const invitedSet = useMemo(() => new Set(invited), [invited]);
  const [f, setF] = useState<"all" | "employee" | "part" | "unreg">("all");
  const [limit, setLimit] = useState(STEP);

  const list = useMemo(() => {
    return people.filter((p) => {
      if (f === "employee") return p.kind === "employee";
      if (f === "part") return p.kind === "part";
      if (f === "unreg") return reg(p, invitedSet) !== "registered";
      return true;
    });
  }, [people, f, invitedSet]);

  const shown = list.slice(0, limit);
  const chip = (active: boolean) =>
    `rounded-full border px-3 py-1 text-xs ${active ? "border-white/40 bg-white/15 text-white" : "border-white/15 bg-white/5 text-white/60 hover:text-white/85"}`;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <button className={chip(f === "all")} onClick={() => setF("all")}>すべて</button>
        <button className={chip(f === "employee")} onClick={() => setF("employee")}>社員</button>
        <button className={chip(f === "part")} onClick={() => setF("part")}>アルバイト</button>
        <button className={chip(f === "unreg")} onClick={() => setF("unreg")}>未登録だけ</button>
        <span className="ml-auto text-xs text-white/50">{list.length}人</span>
      </div>

      {list.length === 0 ? (
        <p className="rounded-xl bg-black/85 px-3 py-3 text-sm text-white/85">当てはまる人がいません。</p>
      ) : (
        <ul className="space-y-2">
          {shown.map((p) => {
            const r = (!p.auth_user_id && stuckBadge(progress[p.id])) || badge[reg(p, invitedSet)];
            const registered = !!p.auth_user_id;
            return (
              <li key={p.id} className="rounded-xl border border-white/10 bg-white/5 p-3">
                <div className="flex items-center gap-2">
                  <Link href={`/people/person/${p.id}`} className="font-bold text-white hover:underline">{p.display_name}</Link>
                  <span className="text-[11px] text-white/55">{p.employee_code}</span>
                  <span className="text-[11px] text-white/55">{kindLabel[p.kind]}</span>
                  <span className={`ml-auto rounded-full px-2 py-0.5 text-[11px] ${r.c}`}>{r.t}</span>
                </div>
                {!registered && (
                  <div className="mt-2">
                    <InviteActions personId={p.id} personName={p.display_name} hasActiveInvite={invitedSet.has(p.id)} />
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {limit < list.length && (
        <button
          onClick={() => setLimit((n) => n + STEP)}
          className="mx-auto block rounded-lg border border-white/15 bg-white/10 px-4 py-2 text-sm font-bold text-white hover:bg-white/20"
        >
          もっと見る（残り {list.length - limit}人）
        </button>
      )}
    </div>
  );
}
