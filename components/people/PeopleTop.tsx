"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { kindLabel, roleLabel, stuckBadge, type InviteProgress, type PersonLite } from "@/lib/people";
import type { StoreSummary, PositionOptions } from "@/lib/people";
import BulkPositionBar from "@/components/people/BulkPositionBar";
import AddPersonForm from "@/components/people/AddPersonForm";
import BulkAddPanel from "@/components/people/BulkAddPanel";
import { IconSearch, IconStore, IconChart } from "@/components/icons";
import { cardCls, chipCls, tabCls } from "@/components/ui/cream";

const PAGE = 20;
const RECENT_KEY = "dores_recent_people";

function regOf(p: PersonLite, invited: Set<string>): "registered" | "sent" | "unreg" {
  if (p.auth_user_id) return "registered";
  return invited.has(p.id) ? "sent" : "unreg";
}
const regBadge: Record<string, { t: string; c: string }> = {
  registered: { t: "登録済み", c: "bg-[#E6EDDC] text-[#4E6B2E]" },
  sent: { t: "送付済み", c: "bg-[#E3ECF5] text-[#2F5D8A]" },
  unreg: { t: "未登録", c: "bg-surface-soft text-ink-sub" },
};

export default function PeopleTop({
  people,
  resigned = [],
  ranks,
  invited,
  progress = {},
  stores,
  showAnalytics = false,
  isMas = false,
  areas = [],
  options,
}: {
  people: PersonLite[];
  resigned?: PersonLite[];
  ranks: { id: string; name: string }[];
  invited: string[];
  progress?: InviteProgress;
  stores: StoreSummary[];
  showAnalytics?: boolean;
  isMas?: boolean;
  areas?: { id: string; name: string }[];
  options: PositionOptions;
}) {
  const invitedSet = useMemo(() => new Set(invited), [invited]);

  const [q, setQ] = useState("");
  const [kind, setKind] = useState<"employee" | "part">("employee"); // 最初は社員
  const [rank, setRank] = useState<string>("all"); // 'all' | rank name | 'none'
  const [role, setRole] = useState<string>("all"); // 'all' | MAS/AREA/LEA
  const [areaId, setAreaId] = useState<string>("all");
  const [storeId, setStoreId] = useState<string>("all");
  const [onlyUnreg, setOnlyUnreg] = useState(false);
  const [onlyNoPosition, setOnlyNoPosition] = useState(false);
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [addMode, setAddMode] = useState<"none" | "one" | "bulk">("none");
  const [resignedOpen, setResignedOpen] = useState(false);
  const [resignedQ, setResignedQ] = useState("");

  // しぼり込みが変わったら1ページ目に戻す（描画中に前回値と比べる＝React推奨パターン）
  const filterSig = `${q}|${kind}|${rank}|${role}|${areaId}|${storeId}|${onlyUnreg}|${onlyNoPosition}`;
  const [prevSig, setPrevSig] = useState(filterSig);
  if (filterSig !== prevSig) {
    setPrevSig(filterSig);
    setPage(1);
  }

  const rankNames = useMemo(() => [...new Set(ranks.map((r) => r.name))], [ranks]);
  const storesInArea = useMemo(
    () => (areaId === "all" ? options.stores : options.stores.filter((s) => s.area_id === areaId)),
    [options.stores, areaId],
  );

  const empCount = useMemo(() => people.filter((p) => p.kind === "employee").length, [people]);
  const partCount = useMemo(() => people.filter((p) => p.kind === "part").length, [people]);

  const results = useMemo(() => {
    const k = q.trim().toLowerCase();
    return people.filter((p) => {
      if (p.kind !== kind) return false;
      if (k && !(`${p.display_name}`.toLowerCase().includes(k) || p.employee_code.toLowerCase().includes(k))) return false;
      if (rank === "none" && p.rank_name) return false;
      if (rank !== "all" && rank !== "none" && p.rank_name !== rank) return false;
      if (role !== "all" && !p.roles.includes(role)) return false;
      if (storeId !== "all" && p.store_id !== storeId) return false;
      else if (areaId !== "all" && p.area_id !== areaId) return false;
      if (onlyUnreg && regOf(p, invitedSet) === "registered") return false;
      if (onlyNoPosition && !(p.rank_name === null && p.store_id === null)) return false;
      return true;
    });
  }, [people, q, kind, rank, role, areaId, storeId, onlyUnreg, onlyNoPosition, invitedSet]);

  const pageCount = Math.max(1, Math.ceil(results.length / PAGE));
  const pageItems = results.slice((page - 1) * PAGE, page * PAGE);
  const unregCount = people.filter((p) => regOf(p, invitedSet) !== "registered").length;

  // 選択（一括設定・本部のみ）
  const toggleSel = (id: string) =>
    setSelected((cur) => { const n = new Set(cur); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const allResultsSelected = results.length > 0 && results.every((p) => selected.has(p.id));
  const selectAllResults = () =>
    setSelected((cur) => {
      const n = new Set(cur);
      if (allResultsSelected) results.forEach((p) => n.delete(p.id));
      else results.forEach((p) => n.add(p.id));
      return n;
    });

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

  const chip = (active: boolean) => chipCls(active);
  const tab = (active: boolean) => tabCls(active);

  // 店舗一覧をエリアごとにまとめる
  const areaName = (id: string | null) => areas.find((a) => a.id === id)?.name ?? "エリア未設定";
  const storesByArea = useMemo(() => {
    const m = new Map<string, StoreSummary[]>();
    for (const s of stores) {
      const key = s.area_id ?? "none";
      if (!m.has(key)) m.set(key, []);
      m.get(key)!.push(s);
    }
    return [...m.entries()].sort((a, b) => areaName(a[0] === "none" ? null : a[0]).localeCompare(areaName(b[0] === "none" ? null : b[0]), "ja"));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stores, areas]);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="dores-title-cream text-xl font-black text-ink">人材</h1>
        <p className="mt-1 text-sm text-ink-sub">社員／アルバイトで分けて見られます。名前でさがす・条件でしぼる・店舗から、もできます。</p>
      </div>

      {/* 社員／アルバイトのタブ */}
      <div className={`${cardCls} flex gap-1 p-1`} role="tablist">
        <button className={tab(kind === "employee")} onClick={() => { setKind("employee"); setRank("all"); }}>
          社員 <span className="opacity-80">{empCount}</span>
        </button>
        <button className={tab(kind === "part")} onClick={() => { setKind("part"); setRank("all"); }}>
          アルバイト <span className="opacity-80">{partCount}</span>
        </button>
      </div>

      {/* 人を追加（本部だけ） */}
      {isMas && (
        <section className="rounded-2xl border border-line bg-surface p-3 ">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-bold text-ink">人を追加</span>
            <span className="text-[11px] text-ink-sub">（基本は「採用」から。これは採用を通らない人・つなぎ用）</span>
            <div className="ml-auto flex gap-2">
              <button onClick={() => setAddMode(addMode === "one" ? "none" : "one")} className={`rounded-lg px-3 py-1.5 text-xs font-black ${addMode === "one" ? "bg-[#F7E3CC] text-white" : "bg-accent text-white hover:bg-accent-strong"}`}>＋ 1人追加</button>
              <button onClick={() => setAddMode(addMode === "bulk" ? "none" : "bulk")} className={`rounded-lg border border-line px-3 py-1.5 text-xs font-bold ${addMode === "bulk" ? "bg-[#F7E3CC] text-ink" : "bg-surface-soft text-ink"}`}>まとめて追加</button>
            </div>
          </div>
          {addMode === "one" && <div className="mt-3 border-t border-line pt-3"><AddPersonForm options={options} onClose={() => setAddMode("none")} /></div>}
          {addMode === "bulk" && <div className="mt-3 border-t border-line pt-3"><BulkAddPanel options={options} onClose={() => setAddMode("none")} /></div>}
        </section>
      )}

      {/* 人材分析（本部・エリア長・people_analytics が使えるときだけ。中身は2回目） */}
      {showAnalytics && (
        <Link
          href="/people/analytics"
          className="flex items-center justify-between rounded-2xl border border-line bg-surface px-4 py-3 hover:bg-surface-soft"
        >
          <span className="flex items-center gap-2 font-bold text-ink">
            <IconChart className="h-5 w-5" />
            人材分析
          </span>
          <span className="text-ink-sub">›</span>
        </Link>
      )}

      {/* 名簿の取り込み（本部だけ・ポータル→DO'reS） */}
      {isMas && (
        <Link
          href="/people/roster-sync"
          className="flex items-center justify-between rounded-2xl border border-line bg-surface px-4 py-3 hover:bg-surface-soft"
        >
          <span className="font-bold text-ink">🔄 ポータルの名簿の取り込み</span>
          <span className="text-ink-sub">›</span>
        </Link>
      )}

      {/* ① 名前・番号でさがす */}
      <section>
        <h2 className="dores-label-cream mb-2 text-sm font-bold text-ink">① 名前・番号でさがす</h2>
        <label className="flex items-center gap-2 rounded-2xl border border-line bg-surface px-3 py-2.5 ">
          <IconSearch className="h-5 w-5 text-ink-sub" />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="名前・番号でさがす"
            className="w-full bg-transparent text-sm text-ink placeholder:text-ink-sub/70 outline-none"
          />
        </label>
      </section>

      {/* ② 本部が見ておきたい人 */}
      <section>
        <h2 className="dores-label-cream mb-2 text-sm font-bold text-ink">② 本部が見ておきたい人</h2>
        <button
          type="button"
          onClick={() => { setOnlyUnreg(true); setRank("all"); setRole("all"); setOnlyNoPosition(false); }}
          className="flex w-full items-center justify-between rounded-2xl border border-line bg-surface px-4 py-3 text-left hover:bg-surface-soft"
        >
          <span>
            <span className="block font-bold text-ink">登録リンクがまだ</span>
            <span className="block text-xs text-ink-sub">未登録・送付済み</span>
          </span>
          <span className="text-lg font-black text-ink">{unregCount}人 ›</span>
        </button>
      </section>

      {/* ③ 条件でしぼる */}
      <section>
        <h2 className="dores-label-cream mb-2 text-sm font-bold text-ink">③ 条件でしぼる</h2>
        <div className="space-y-2 rounded-2xl border border-line bg-surface p-3">
          {/* エリア → 店 */}
          {areas.length > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs text-ink-sub">エリア</span>
              <select
                value={areaId}
                onChange={(e) => { setAreaId(e.target.value); setStoreId("all"); }}
                className="rounded-lg border border-line bg-surface px-2.5 py-1 text-xs text-ink outline-none"
              >
                <option value="all">全エリア</option>
                {areas.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
              </select>
              <span className="text-xs text-ink-sub">店</span>
              <select
                value={storeId}
                onChange={(e) => setStoreId(e.target.value)}
                className="rounded-lg border border-line bg-surface px-2.5 py-1 text-xs text-ink outline-none"
              >
                <option value="all">すべての店</option>
                {storesInArea.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
            </div>
          )}
          {(rankNames.length > 0) && (
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs text-ink-sub">ランク</span>
              <button className={chip(rank === "all")} onClick={() => setRank("all")}>すべて</button>
              {rankNames.map((r) => (
                <button key={r} className={chip(rank === r)} onClick={() => setRank(r)}>{r}</button>
              ))}
              <button className={chip(rank === "none")} onClick={() => setRank("none")}>未設定</button>
            </div>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs text-ink-sub">役職</span>
            <button className={chip(role === "all")} onClick={() => setRole("all")}>すべて</button>
            {["LEA", "AREA", "MGR", "MAS"].map((r) => (
              <button key={r} className={chip(role === r)} onClick={() => setRole(r)}>{roleLabel[r]}</button>
            ))}
            <button className={chip(onlyNoPosition)} onClick={() => setOnlyNoPosition((v) => !v)}>立場が未設定</button>
          </div>
          {(onlyUnreg || onlyNoPosition || rank !== "all" || role !== "all" || areaId !== "all" || storeId !== "all" || q) && (
            <button
              onClick={() => { setQ(""); setRank("all"); setRole("all"); setAreaId("all"); setStoreId("all"); setOnlyUnreg(false); setOnlyNoPosition(false); }}
              className="text-xs text-ink-sub underline"
            >
              しぼり込みを消す
            </button>
          )}
        </div>
      </section>

      {/* 結果（スマホ=カード / PC=表） */}
      <section>
        <div className="mb-2 flex items-center justify-between rounded-xl bg-surface px-3 py-1.5">
          <h2 className="text-sm font-bold text-ink">
            {onlyUnreg ? "登録リンクがまだの人" : `${kindLabel[kind]}の一覧`}
          </h2>
          <div className="flex items-center gap-3">
            {isMas && results.length > 0 && (
              <button onClick={selectAllResults} className="text-xs text-accent-strong underline">
                {allResultsSelected ? "選択を外す" : `${results.length}人を全部選ぶ`}
              </button>
            )}
            <span className="text-xs text-ink-sub">{results.length}人</span>
          </div>
        </div>

        {results.length === 0 ? (
          <p className="rounded-xl bg-surface px-3 py-3 text-sm text-ink">当てはまる人がいません。</p>
        ) : (
          <>
            {/* スマホ：1人を1行のカード（行全体が押せる。チェック欄は押しやすい大きさ） */}
            <ul className="m-0 flex list-none flex-col gap-2 p-0 sm:hidden">
              {pageItems.map((p) => {
                const r = (!p.auth_user_id && stuckBadge(progress[p.id])) || regBadge[regOf(p, invitedSet)];
                return (
                  <li key={p.id} className="flex items-stretch gap-2">
                    {isMas && (
                      <label className="grid w-11 shrink-0 cursor-pointer place-items-center rounded-xl border border-line bg-surface" aria-label={`${p.display_name}を選ぶ`}>
                        <input type="checkbox" checked={selected.has(p.id)} onChange={() => toggleSel(p.id)} className="h-6 w-6 accent-[#DB6010]" />
                      </label>
                    )}
                    <Link href={`/people/person/${p.id}`} className="flex min-h-14 min-w-0 flex-1 items-center gap-2 rounded-xl border border-line bg-surface px-3 py-2 hover:bg-surface-soft">
                      <span className="min-w-0 flex-1">
                        <span className="flex items-baseline gap-2">
                          <span className="truncate font-bold text-ink">{p.display_name}</span>
                          <span className="shrink-0 text-xs text-ink-sub">{p.employee_code}</span>
                        </span>
                        <span className="block truncate text-xs text-ink-sub">
                          {[p.position, p.store_name, p.rank_name].filter(Boolean).join(" ・ ") || "立場 未設定"}
                        </span>
                      </span>
                      <span className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-bold ${r.c}`}>{r.t}</span>
                      <span aria-hidden className="text-ink-sub">›</span>
                    </Link>
                  </li>
                );
              })}
            </ul>

            {/* PC：表 */}
            <div className="hidden overflow-hidden rounded-xl border border-line bg-surface sm:block">
              <table className="w-full text-left text-sm">
                <thead className="bg-surface-soft text-xs text-ink-sub">
                  <tr>
                    {isMas && <th className="w-8 px-3 py-2"></th>}
                    <th className="px-3 py-2">ニックネーム</th>
                    <th className="px-3 py-2">番号</th>
                    <th className="px-3 py-2">役職</th>
                    <th className="px-3 py-2">店舗</th>
                    <th className="px-3 py-2">ランク</th>
                    <th className="px-3 py-2">登録</th>
                  </tr>
                </thead>
                <tbody>
                  {pageItems.map((p) => {
                    const r = (!p.auth_user_id && stuckBadge(progress[p.id])) || regBadge[regOf(p, invitedSet)];
                    return (
                      <tr key={p.id} className="border-t border-line hover:bg-[#F7E3CC]">
                        {isMas && (
                          <td className="px-1 py-0"><label className="grid h-11 w-11 cursor-pointer place-items-center" aria-label={`${p.display_name}を選ぶ`}><input type="checkbox" checked={selected.has(p.id)} onChange={() => toggleSel(p.id)} className="h-5 w-5 accent-[#DB6010]" /></label></td>
                        )}
                        <td className="px-3 py-2">
                          <Link href={`/people/person/${p.id}`} className="font-bold text-ink hover:underline">{p.display_name}</Link>
                          {p.isTopDreamer && <span className="ml-1 text-xs text-accent-strong" title="トップドリーマー">★</span>}
                        </td>
                        <td className="px-3 py-2 text-ink-sub">{p.employee_code}</td>
                        <td className="px-3 py-2 text-ink-sub">{p.position ?? "—"}</td>
                        <td className="px-3 py-2 text-ink-sub">{p.store_name ?? "—"}</td>
                        <td className="px-3 py-2 text-ink-sub">{p.rank_name ?? "—"}</td>
                        <td className="px-3 py-2"><span className={`rounded-full px-2 py-0.5 text-xs font-bold ${r.c}`}>{r.t}</span></td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {pageCount > 1 && (
              <div className="mt-3 flex items-center justify-center gap-3 text-sm">
                <button disabled={page <= 1} onClick={() => setPage((p) => p - 1)} className="rounded-lg border border-line px-3 py-1.5 text-ink disabled:opacity-40">前へ</button>
                <span className="text-ink-sub">{page} / {pageCount}</span>
                <button disabled={page >= pageCount} onClick={() => setPage((p) => p + 1)} className="rounded-lg border border-line px-3 py-1.5 text-ink disabled:opacity-40">次へ</button>
              </div>
            )}
          </>
        )}
      </section>

      {/* 一括設定バー（本部・選択中だけ） */}
      {isMas && selected.size > 0 && (
        <BulkPositionBar selectedIds={[...selected]} options={options} onClear={() => setSelected(new Set())} />
      )}

      {/* ④ 店舗から（エリアごとにまとめる） */}
      <section>
        <h2 className="dores-label-cream mb-2 text-sm font-bold text-ink">④ 店舗から</h2>
        {stores.length === 0 ? (
          <p className="rounded-xl bg-surface px-3 py-3 text-sm text-ink">見える店舗がありません。</p>
        ) : (
          <div className="space-y-4">
            {storesByArea.map(([aid, list]) => {
              const emp = list.reduce((s, x) => s + x.employees, 0);
              const prt = list.reduce((s, x) => s + x.parts, 0);
              return (
                <div key={aid}>
                  <div className="mb-1.5 flex items-center justify-between rounded-xl border border-line bg-surface px-3 py-1.5 ">
                    <h3 className="text-xs font-bold text-ink">{areaName(aid === "none" ? null : aid)}</h3>
                    <span className="text-[11px] text-ink-sub">社員 {emp} ・ アルバイト {prt}</span>
                  </div>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    {list.map((s) => (
                      <Link key={s.id} href={`/people/stores/${s.id}`} className="rounded-2xl border border-line bg-surface p-4 hover:bg-surface-soft">
                        <div className="flex items-center justify-between">
                          <span className="flex items-center gap-1.5 font-bold text-ink"><IconStore className="h-4 w-4" />{s.name}</span>
                          <span className="text-ink-sub">›</span>
                        </div>
                        <p className="mt-1 text-xs text-ink-sub">社員 {s.employees} ・ アルバイト {s.parts}</p>
                        <p className="text-xs text-ink-sub">登録 {s.registered} / {s.total}</p>
                      </Link>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* 退職フォルダー（退職した人はここに入る。普段の一覧には出ない） */}
      <section>
        <button
          type="button"
          onClick={() => setResignedOpen((v) => !v)}
          className="flex w-full items-center justify-between rounded-2xl border border-line bg-surface px-4 py-3 text-left hover:bg-surface-soft"
        >
          <span className="flex items-center gap-2 font-bold text-ink">
            <span className="text-base">🗂️</span> 退職フォルダー
            <span className="text-xs font-normal text-ink-sub">退職した人</span>
          </span>
          <span className="flex items-center gap-2 text-ink-sub">
            <span className="text-sm font-black text-ink">{resigned.length}人</span>
            <span className="text-ink-sub">{resignedOpen ? "▲" : "▼"}</span>
          </span>
        </button>

        {resignedOpen && (
          <div className="mt-2 space-y-2">
            {resigned.length === 0 ? (
              <p className="rounded-xl bg-surface px-3 py-3 text-sm text-ink-sub">退職した人はいません。</p>
            ) : (
              <>
                <label className="flex items-center gap-2 rounded-xl border border-line bg-surface px-3 py-2">
                  <IconSearch className="h-4 w-4 text-ink-sub" />
                  <input
                    value={resignedQ}
                    onChange={(e) => setResignedQ(e.target.value)}
                    placeholder="退職した人を名前・番号でさがす"
                    className="w-full bg-transparent text-sm text-ink placeholder:text-ink-sub/70 outline-none"
                  />
                </label>
                <ul className="space-y-2">
                  {resigned
                    .filter((p) => {
                      const k = resignedQ.trim().toLowerCase();
                      return !k || p.display_name.toLowerCase().includes(k) || p.employee_code.toLowerCase().includes(k);
                    })
                    .map((p) => (
                      <li key={p.id}>
                        <Link
                          href={`/people/person/${p.id}`}
                          className="flex items-center gap-2 rounded-xl border border-line bg-surface px-3 py-2.5 hover:bg-surface-soft"
                        >
                          <span className="font-bold text-ink">{p.display_name}</span>
                          <span className="text-[11px] text-ink-sub">{p.employee_code}</span>
                          <span className="ml-auto flex items-center gap-2">
                            <span className="rounded-full bg-surface-soft px-2 py-0.5 text-[11px] text-ink-sub">{kindLabel[p.kind]}</span>
                            {p.left_on && <span className="text-[11px] text-ink-sub">{p.left_on.replaceAll("-", "/")} 退職</span>}
                          </span>
                        </Link>
                      </li>
                    ))}
                </ul>
                {isMas && <p className="dores-label-cream text-[11px] text-ink-sub">名前を押すとその人のページへ。本部は「手続き」から退職を取り消せます（在籍にもどすと一覧に戻ります）。</p>}
              </>
            )}
          </div>
        )}
      </section>

      {/* 最近見た人 */}
      {recent.length > 0 && (
        <section>
          <h2 className="dores-label-cream mb-2 text-sm font-bold text-ink">最近見た人</h2>
          <ul className="space-y-2">
            {recent.map((p) => (
              <li key={p.id}>
                <Link href={`/people/person/${p.id}`} className="flex items-center gap-2 rounded-xl border border-line bg-surface px-3 py-2.5 hover:bg-surface-soft">
                  <span className="font-bold text-ink">{p.display_name}</span>
                  <span className="text-[11px] text-ink-sub">{p.employee_code}</span>
                  <span className="ml-auto text-[11px] text-ink-sub">{[kindLabel[p.kind], p.store_name].filter(Boolean).join(" ・ ")}</span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      <p className="rounded-xl border border-line bg-surface px-3 py-2 text-xs text-ink-sub">
        本部は全員、スーパーバイザーは担当エリアの人だけが出ます。店長は自店の人だけです（名前の検索も自店の中だけ）。主役はニックネームです。
      </p>
    </div>
  );
}
