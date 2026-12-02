"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { kindLabel, roleLabel, type PersonLite } from "@/lib/people";
import type { StoreSummary } from "@/lib/people";
import { IconSearch, IconStore, IconChart } from "@/components/icons";

const PAGE = 20;
const RECENT_KEY = "dores_recent_people";

function regOf(p: PersonLite, invited: Set<string>): "registered" | "sent" | "unreg" {
  if (p.auth_user_id) return "registered";
  return invited.has(p.id) ? "sent" : "unreg";
}
const regBadge: Record<string, { t: string; c: string }> = {
  registered: { t: "登録済み", c: "bg-emerald-400/20 text-emerald-200" },
  sent: { t: "送付済み", c: "bg-sky-400/20 text-sky-200" },
  unreg: { t: "未登録", c: "bg-white/10 text-white/70" },
};

export default function PeopleTop({
  people,
  ranks,
  invited,
  stores,
  showAnalytics = false,
}: {
  people: PersonLite[];
  ranks: { id: string; name: string }[];
  invited: string[];
  stores: StoreSummary[];
  showAnalytics?: boolean;
}) {
  const invitedSet = useMemo(() => new Set(invited), [invited]);

  const [q, setQ] = useState("");
  const [kind, setKind] = useState<"all" | "employee" | "part">("all");
  const [rank, setRank] = useState<string>("all"); // 'all' | rank name | 'none'
  const [role, setRole] = useState<string>("all"); // 'all' | MAS/AREA/LEA
  const [onlyUnreg, setOnlyUnreg] = useState(false);
  const [page, setPage] = useState(1);

  // しぼり込みが変わったら1ページ目に戻す（描画中に前回値と比べる＝React推奨パターン）
  const filterSig = `${q}|${kind}|${rank}|${role}|${onlyUnreg}`;
  const [prevSig, setPrevSig] = useState(filterSig);
  if (filterSig !== prevSig) {
    setPrevSig(filterSig);
    setPage(1);
  }

  const rankNames = useMemo(() => [...new Set(ranks.map((r) => r.name))], [ranks]);

  const results = useMemo(() => {
    const k = q.trim().toLowerCase();
    return people.filter((p) => {
      if (k && !(`${p.display_name}`.toLowerCase().includes(k) || p.employee_code.toLowerCase().includes(k))) return false;
      if (kind !== "all" && p.kind !== kind) return false;
      if (rank === "none" && p.rank_name) return false;
      if (rank !== "all" && rank !== "none" && p.rank_name !== rank) return false;
      if (role !== "all" && !p.roles.includes(role)) return false;
      if (onlyUnreg && regOf(p, invitedSet) === "registered") return false;
      return true;
    });
  }, [people, q, kind, rank, role, onlyUnreg, invitedSet]);

  const pageCount = Math.max(1, Math.ceil(results.length / PAGE));
  const pageItems = results.slice((page - 1) * PAGE, page * PAGE);

  const unregCount = people.filter((p) => regOf(p, invitedSet) !== "registered").length;

  // 最近見た人（localStorage）
  const [recent, setRecent] = useState<PersonLite[]>([]);
  useEffect(() => {
    try {
      const ids: string[] = JSON.parse(localStorage.getItem(RECENT_KEY) || "[]");
      const byId = new Map(people.map((p) => [p.id, p]));
      // localStorage はマウント後にしか読めない（SSR 不可）ので、ここで反映する
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setRecent(ids.map((id) => byId.get(id)).filter(Boolean).slice(0, 5) as PersonLite[]);
    } catch { /* localStorage 不可でも動く */ }
  }, [people]);

  const chip = (active: boolean) =>
    `rounded-full border px-3 py-1 text-xs ${active ? "border-white/40 bg-white/15 text-white" : "border-white/15 bg-white/5 text-white/60 hover:text-white/85"}`;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-black text-white">人材</h1>
        <p className="mt-1 text-sm text-white/70">
          入口は4つ：①名前でさがす ②本部が見ておきたい人 ③条件でしぼる ④店舗から
        </p>
      </div>

      {/* 人材分析（本部・エリア長・people_analytics が使えるときだけ。中身は2回目） */}
      {showAnalytics && (
        <Link
          href="/people/analytics"
          className="flex items-center justify-between rounded-2xl border border-white/15 bg-black/25 px-4 py-3 backdrop-blur-md hover:bg-black/35"
        >
          <span className="flex items-center gap-2 font-bold text-white">
            <IconChart className="h-5 w-5" />
            人材分析
          </span>
          <span className="text-white/40">›</span>
        </Link>
      )}

      {/* ① 名前・番号でさがす */}
      <section>
        <h2 className="mb-2 text-sm font-bold text-white/85">① 名前・番号でさがす</h2>
        <label className="flex items-center gap-2 rounded-2xl border border-white/15 bg-black/25 px-3 py-2.5 backdrop-blur-md">
          <IconSearch className="h-5 w-5 text-white/50" />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="名前・番号でさがす"
            className="w-full bg-transparent text-sm text-white placeholder-white/40 outline-none"
          />
        </label>
      </section>

      {/* ② 本部が見ておきたい人（今は「登録リンクがまだ」だけ） */}
      <section>
        <h2 className="mb-2 text-sm font-bold text-white/85">② 本部が見ておきたい人</h2>
        <button
          type="button"
          onClick={() => { setOnlyUnreg(true); setKind("all"); setRank("all"); setRole("all"); }}
          className="flex w-full items-center justify-between rounded-2xl border border-white/15 bg-black/25 px-4 py-3 text-left backdrop-blur-md hover:bg-black/35"
        >
          <span>
            <span className="block font-bold text-white">登録リンクがまだ</span>
            <span className="block text-xs text-white/55">未登録・送付済み</span>
          </span>
          <span className="text-lg font-black text-white">{unregCount}人 ›</span>
        </button>
      </section>

      {/* ③ 条件でしぼる */}
      <section>
        <h2 className="mb-2 text-sm font-bold text-white/85">③ 条件でしぼる</h2>
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs text-white/40">区分</span>
            <button className={chip(kind === "all")} onClick={() => setKind("all")}>すべて</button>
            <button className={chip(kind === "employee")} onClick={() => setKind("employee")}>社員</button>
            <button className={chip(kind === "part")} onClick={() => setKind("part")}>アルバイト</button>
          </div>
          {(rankNames.length > 0) && (
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs text-white/40">ランク</span>
              <button className={chip(rank === "all")} onClick={() => setRank("all")}>すべて</button>
              {rankNames.map((r) => (
                <button key={r} className={chip(rank === r)} onClick={() => setRank(r)}>{r}</button>
              ))}
              <button className={chip(rank === "none")} onClick={() => setRank("none")}>未設定</button>
            </div>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs text-white/40">役職</span>
            <button className={chip(role === "all")} onClick={() => setRole("all")}>すべて</button>
            {["LEA", "AREA", "MAS"].map((r) => (
              <button key={r} className={chip(role === r)} onClick={() => setRole(r)}>{roleLabel[r]}</button>
            ))}
          </div>
          {(onlyUnreg || kind !== "all" || rank !== "all" || role !== "all" || q) && (
            <button
              onClick={() => { setQ(""); setKind("all"); setRank("all"); setRole("all"); setOnlyUnreg(false); }}
              className="text-xs text-white/50 underline"
            >
              しぼり込みを消す
            </button>
          )}
        </div>
      </section>

      {/* 結果（スマホ=カード / PC=表） */}
      <section>
        <div className="mb-2 flex items-center justify-between">
          <h2 className="text-sm font-bold text-white/85">
            {onlyUnreg ? "登録リンクがまだの人" : "しぼった人"}
          </h2>
          <span className="text-xs text-white/50">{results.length}人</span>
        </div>

        {results.length === 0 ? (
          <p className="rounded-xl bg-white/10 px-3 py-3 text-sm text-white/80">当てはまる人がいません。</p>
        ) : (
          <>
            {/* スマホ：カード */}
            <ul className="space-y-2 sm:hidden">
              {pageItems.map((p) => {
                const r = regBadge[regOf(p, invitedSet)];
                return (
                  <li key={p.id}>
                    <Link href={`/people/person/${p.id}`} className="flex items-center gap-2 rounded-xl border border-white/10 bg-white/5 px-3 py-3 hover:bg-white/10">
                      <span className="font-bold text-white">{p.display_name}</span>
                      <span className="text-[11px] text-white/40">{p.employee_code}</span>
                      <span className={`ml-auto rounded-full px-2 py-0.5 text-[11px] ${r.c}`}>{r.t}</span>
                    </Link>
                    <p className="mt-0.5 px-3 text-[11px] text-white/45">
                      {[kindLabel[p.kind], p.store_name, p.rank_name].filter(Boolean).join(" ・ ")}
                    </p>
                  </li>
                );
              })}
            </ul>

            {/* PC：表 */}
            <div className="hidden overflow-hidden rounded-xl border border-white/10 sm:block">
              <table className="w-full text-left text-sm">
                <thead className="bg-white/5 text-xs text-white/50">
                  <tr>
                    <th className="px-3 py-2">ニックネーム</th>
                    <th className="px-3 py-2">番号</th>
                    <th className="px-3 py-2">区分</th>
                    <th className="px-3 py-2">店舗</th>
                    <th className="px-3 py-2">ランク</th>
                    <th className="px-3 py-2">登録</th>
                  </tr>
                </thead>
                <tbody>
                  {pageItems.map((p) => {
                    const r = regBadge[regOf(p, invitedSet)];
                    return (
                      <tr key={p.id} className="border-t border-white/5 hover:bg-white/5">
                        <td className="px-3 py-2">
                          <Link href={`/people/person/${p.id}`} className="font-bold text-white hover:underline">{p.display_name}</Link>
                        </td>
                        <td className="px-3 py-2 text-white/50">{p.employee_code}</td>
                        <td className="px-3 py-2 text-white/70">{kindLabel[p.kind]}</td>
                        <td className="px-3 py-2 text-white/70">{p.store_name ?? "—"}</td>
                        <td className="px-3 py-2 text-white/70">{p.rank_name ?? "—"}</td>
                        <td className="px-3 py-2"><span className={`rounded-full px-2 py-0.5 text-[11px] ${r.c}`}>{r.t}</span></td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {pageCount > 1 && (
              <div className="mt-3 flex items-center justify-center gap-3 text-sm">
                <button disabled={page <= 1} onClick={() => setPage((p) => p - 1)} className="rounded-lg border border-white/15 px-3 py-1.5 text-white/80 disabled:opacity-40">前へ</button>
                <span className="text-white/60">{page} / {pageCount}</span>
                <button disabled={page >= pageCount} onClick={() => setPage((p) => p + 1)} className="rounded-lg border border-white/15 px-3 py-1.5 text-white/80 disabled:opacity-40">次へ</button>
              </div>
            )}
          </>
        )}
      </section>

      {/* ④ 店舗から */}
      <section>
        <h2 className="mb-2 text-sm font-bold text-white/85">④ 店舗から</h2>
        {stores.length === 0 ? (
          <p className="rounded-xl bg-white/10 px-3 py-3 text-sm text-white/80">見える店舗がありません。</p>
        ) : (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {stores.map((s) => (
              <Link key={s.id} href={`/people/stores/${s.id}`} className="rounded-2xl border border-white/12 bg-black/25 p-4 backdrop-blur-md hover:bg-black/35">
                <div className="flex items-center justify-between">
                  <span className="flex items-center gap-1.5 font-bold text-white"><IconStore className="h-4 w-4" />{s.name}</span>
                  <span className="text-white/40">›</span>
                </div>
                <p className="mt-1 text-xs text-white/60">社員 {s.employees} ・ アルバイト {s.parts}</p>
                <p className="text-xs text-white/45">登録 {s.registered} / {s.total}</p>
              </Link>
            ))}
          </div>
        )}
      </section>

      {/* 最近見た人 */}
      {recent.length > 0 && (
        <section>
          <h2 className="mb-2 text-sm font-bold text-white/85">最近見た人</h2>
          <ul className="space-y-2">
            {recent.map((p) => (
              <li key={p.id}>
                <Link href={`/people/person/${p.id}`} className="flex items-center gap-2 rounded-xl border border-white/10 bg-white/5 px-3 py-2.5 hover:bg-white/10">
                  <span className="font-bold text-white">{p.display_name}</span>
                  <span className="text-[11px] text-white/40">{p.employee_code}</span>
                  <span className="ml-auto text-[11px] text-white/45">{[kindLabel[p.kind], p.store_name].filter(Boolean).join(" ・ ")}</span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      <p className="text-xs text-white/40">
        本部は全員、エリア長は担当エリアの人だけが出ます。店長は自店の人だけです（名前の検索も自店の中だけ）。主役はニックネームです。
      </p>
    </div>
  );
}
