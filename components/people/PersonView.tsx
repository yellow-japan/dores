"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { createClient } from "@/lib/supabase/client";
import InviteActions from "@/components/people/InviteActions";
import PositionCard from "@/components/people/PositionCard";
import CancelResignButton from "@/components/people/CancelResignButton";
import RetireStaffButton from "@/components/people/RetireStaffButton";
import DeletePersonButton from "@/components/people/DeletePersonButton";
import type { PositionOptions, PersonPosition } from "@/lib/people";
import TypeCheckResultCard from "@/components/recruiting/TypeCheckResultCard";
import TypeCheckRating from "@/components/people/TypeCheckRating";
import { IconTarget, IconReport, IconStore, IconTask, IconStar, IconClock, IconChat, IconHistory, IconUser } from "@/components/icons";

const CARDS_KEY = "dores_person_cards";
const RECENT_KEY = "dores_recent_people";

export type HistoryRow = { kind: "join" | "assign" | "rank" | "code"; when: string | null; text: string };
export type DailyCard = { pureRate: number | null; resultRate: number | null; last7: { date: string; quality: number | null }[] } | null;
export type PrivateInfo = { legal_name: string | null; legal_name_kana: string | null; email: string | null; phone: string | null; birth_date: string | null } | null;

type Props = {
  personId: string;
  nickname: string;
  code: string;
  kind: "employee" | "part";
  storeName: string | null;
  tenureLabel: string | null;
  positionLabel: string | null;
  rankName: string | null;
  registered: boolean;
  hasActiveInvite: boolean;
  employmentLabel: string;
  isMas?: boolean;
  employmentStatus?: string;
  pendingResignation?: string | null;
  today?: string;
  roleWarnings?: string[];
  show: {
    skillRadar: boolean; dailyReport: boolean; storePage: boolean; tasks: boolean;
    quests: boolean; shifts: boolean; interviewSheet: boolean; privateInfo: boolean; procedures: boolean;
  };
  history: HistoryRow[];
  dailyCard?: DailyCard;
  taskCard?: { open: number; overdue: number; rate: number | null } | null;
  positionCard?: { canEdit: boolean; options: PositionOptions; current: PersonPosition } | null;
  typeCheck?: { main: string[]; sub: string | null; balance: boolean; version: string | null; result: Record<string, unknown> | null } | null;
  typeCheckStatus?: { visible: boolean; can_rate?: boolean; has_trial?: boolean; hidden?: boolean; my_rating?: string | null } | null;
};

function useCardState() {
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [ready, setReady] = useState(false);
  useEffect(() => {
    // localStorage はマウント後にしか読めない（SSR 不可）ので、ここで反映する
    // eslint-disable-next-line react-hooks/set-state-in-effect
    try { setOpen(JSON.parse(localStorage.getItem(CARDS_KEY) || "{}")); } catch { /* ok */ }
    setReady(true);
  }, []);
  const toggle = (id: string, def: boolean) => {
    setOpen((cur) => {
      const next = { ...cur, [id]: !(cur[id] ?? def) };
      try { localStorage.setItem(CARDS_KEY, JSON.stringify(next)); } catch { /* ok */ }
      return next;
    });
  };
  const isOpen = (id: string, def: boolean) => (ready ? (open[id] ?? def) : def);
  return { isOpen, toggle };
}

function Card({
  id, title, Icon, defaultOpen, badge, isOpen, toggle, children,
}: {
  id: string; title: string; Icon: (p: { className?: string }) => React.ReactElement; defaultOpen: boolean;
  badge?: string; isOpen: (id: string, d: boolean) => boolean; toggle: (id: string, d: boolean) => void;
  children: React.ReactNode;
}) {
  const opened = isOpen(id, defaultOpen);
  return (
    <section className="overflow-hidden rounded-2xl border border-white/12 bg-black/25 backdrop-blur-md">
      <button
        type="button"
        onClick={() => toggle(id, defaultOpen)}
        className="flex w-full items-center gap-2 px-4 py-3 text-left hover:bg-white/5"
      >
        <Icon className="h-5 w-5 text-white/80" />
        <h2 className="text-base font-bold text-white">{title}</h2>
        {badge && <span className="ml-auto text-xs text-white/55">{badge}</span>}
        <span className={`${badge ? "ml-2" : "ml-auto"} text-white/40`}>{opened ? "－" : "＋"}</span>
      </button>
      {opened && <div className="border-t border-white/10 px-4 py-3">{children}</div>}
    </section>
  );
}

const Soon = ({ feature }: { feature: string }) => (
  <p className="text-sm text-white/55">{feature}はまもなく使えます（今は場所だけ）。</p>
);

export default function PersonView(props: Props) {
  const { isOpen, toggle } = useCardState();

  // 最近見た人（localStorage・person_id だけ）
  useEffect(() => {
    try {
      const ids: string[] = JSON.parse(localStorage.getItem(RECENT_KEY) || "[]");
      const next = [props.personId, ...ids.filter((x) => x !== props.personId)].slice(0, 5);
      localStorage.setItem(RECENT_KEY, JSON.stringify(next));
    } catch { /* ok */ }
  }, [props.personId]);

  const p = props;

  return (
    <div className="space-y-4">
      <nav className="text-xs text-white/55">
        <Link href="/people" className="hover:underline">人材</Link>
        <span className="mx-1">›</span>
        {p.storeName ? <><span>{p.storeName}</span><span className="mx-1">›</span></> : null}
        <span className="text-white/80">{p.kind === "part" ? "アルバイト" : "社員"}</span>
      </nav>

      {/* プロフィール */}
      <section className="rounded-2xl border border-white/15 bg-black/30 p-4 backdrop-blur-md">
        <div className="flex items-center gap-3">
          <span className="grid h-12 w-12 place-items-center rounded-full border border-white/15 bg-white/10 text-white"><IconUser className="h-6 w-6" /></span>
          <div className="min-w-0">
            <p className="truncate text-lg font-black text-white">{p.nickname}</p>
            <p className="mt-0.5 text-xs text-white/60">
              {[p.code, p.storeName, p.tenureLabel].filter(Boolean).join(" ・ ")}
            </p>
          </div>
        </div>
        <div className="mt-3 flex flex-wrap gap-2 text-xs">
          {p.kind === "employee" && p.positionLabel && (
            <span className="rounded-full border border-white/15 bg-white/10 px-2.5 py-1 text-white/85">役職：{p.positionLabel}</span>
          )}
          {p.kind === "employee" && (
            <span className="rounded-full border border-amber-300/30 bg-amber-300/15 px-2.5 py-1 text-amber-100">ランク：{p.rankName ?? "未設定"}</span>
          )}
          {p.kind === "part" && (
            <span className="rounded-full border border-amber-300/30 bg-amber-300/15 px-2.5 py-1 text-amber-100">ランク：{p.rankName ?? "未設定"}</span>
          )}
          <span className={`rounded-full px-2.5 py-1 ${p.registered ? "bg-emerald-400/20 text-emerald-200" : "bg-white/10 text-white/70"}`}>{p.registered ? "登録済み" : "未登録"}</span>
          <span className="rounded-full bg-white/10 px-2.5 py-1 text-white/70">{p.employmentLabel}</span>
        </div>
      </section>

      <p className="text-xs text-white/40">見出しを押すと たたむ／開く（開いたままかは、見る人ごとに覚えます）</p>

      {/* 立場（区分・役職・ランク・所属）。本部は編集、ほかは閲覧 */}
      {p.positionCard && (
        <Card id="position" title="立場" Icon={IconUser} defaultOpen={p.positionCard.canEdit}
          badge={p.positionCard.canEdit ? "本部が設定" : "閲覧"} isOpen={isOpen} toggle={toggle}>
          <PositionCard
            personId={p.personId}
            canEdit={p.positionCard.canEdit}
            options={p.positionCard.options}
            current={p.positionCard.current}
          />
        </Card>
      )}

      {/* タイプ診断（採用時に引き継ぎ／スタッフで試す。本部・その店の店長が育て方の参考に。本人には出さない）
          スタッフで試した結果は、見立て（店長）が入るまで隠す */}
      {(() => {
        const tc = p.typeCheck && (p.typeCheck.main.length > 0 || p.typeCheck.balance || p.typeCheck.result?.insufficient === true) ? p.typeCheck : null;
        const st = p.typeCheckStatus?.visible ? p.typeCheckStatus : null;
        if (!tc && !st?.hidden) return null;
        const result = tc ? ((tc.result ?? { main: tc.main, sub: tc.sub, balance: tc.balance, version: tc.version ?? "v1" }) as Parameters<typeof TypeCheckResultCard>[0]["result"]) : null;
        return (
          <Card id="typecheck" title="タイプ" Icon={IconUser} defaultOpen={false} badge="育成の参考" isOpen={isOpen} toggle={toggle}>
            {result && !st?.hidden
              ? <TypeCheckResultCard result={result} compact dark />
              : <p className="text-sm text-white/70">スタッフで試した診断があります。見立てを入れると見られます。</p>}
            {st?.can_rate && (st.has_trial || st.my_rating) && <TypeCheckRating personId={p.personId} current={st.my_rating ?? null} hidden={!!st.hidden} />}
            <p className="mt-2 text-xs text-white/45">タイプに良い悪いはありません。育て方・活躍の場を考えるための参考です。</p>
          </Card>
        );
      })()}

      {/* 人材力とランク */}
      <Card id="rank" title="人材力とランク" Icon={IconTarget} defaultOpen badge={p.rankName ?? "未設定"} isOpen={isOpen} toggle={toggle}>
        <dl className="space-y-1.5 text-sm">
          <div className="flex justify-between"><dt className="text-white/60">今のランク</dt><dd className="font-bold text-white">{p.rankName ?? "未設定"}</dd></div>
          <div className="flex justify-between"><dt className="text-white/60">人材力（クエスト達成率）</dt><dd className="text-white/55">準備中</dd></div>
        </dl>
      </Card>

      {/* 能力のバランス（本部・エリア長・skill_radar available） */}
      {p.show.skillRadar && (
        <Card id="radar" title="能力のバランス" Icon={IconTarget} defaultOpen isOpen={isOpen} toggle={toggle}>
          <Soon feature="能力のバランス" />
        </Card>
      )}

      {/* 日報（社員・daily_report available） */}
      {p.show.dailyReport && (
        <Card id="report" title="日報" Icon={IconReport} defaultOpen
          badge={p.dailyCard && p.dailyCard.pureRate != null ? `純 ${p.dailyCard.pureRate}%` : undefined}
          isOpen={isOpen} toggle={toggle}>
          {p.dailyCard ? (
            <div className="space-y-3">
              <div className="grid grid-cols-2 gap-3">
                <div className="rounded-xl border border-white/10 bg-white/5 p-2.5 text-center">
                  <p className="text-[11px] text-white/55">純提出率</p>
                  <p className="text-xl font-black text-amber-300">{p.dailyCard.pureRate == null ? "—" : p.dailyCard.pureRate + "%"}</p>
                </div>
                <div className="rounded-xl border border-white/10 bg-white/5 p-2.5 text-center">
                  <p className="text-[11px] text-white/55">結果の提出率</p>
                  <p className="text-xl font-black text-emerald-300">{p.dailyCard.resultRate == null ? "—" : p.dailyCard.resultRate + "%"}</p>
                </div>
              </div>
              <div>
                <p className="mb-1 text-[11px] text-white/50">この7日の営業クオリティ</p>
                <div className="flex items-end gap-1" style={{ height: 44 }}>
                  {p.dailyCard.last7.map((d) => (
                    <div key={d.date} className="flex flex-1 flex-col items-center justify-end" title={d.date}>
                      <div className={`w-full rounded-sm ${d.quality == null ? "bg-white/10" : d.quality <= 2 ? "bg-rose-500/80" : d.quality === 3 ? "bg-white/30" : d.quality === 4 ? "bg-emerald-400/70" : "bg-amber-400"}`}
                        style={{ height: d.quality == null ? 4 : d.quality * 8 }} />
                    </div>
                  ))}
                </div>
              </div>
              <Link href={`/report/read?person=${p.personId}`} className="inline-flex items-center gap-1 rounded-lg border border-white/15 bg-white/10 px-3 py-1.5 text-xs font-bold text-white hover:bg-white/20">日報を読む ›</Link>
            </div>
          ) : <Soon feature="日報" />}
        </Card>
      )}

      {/* 担当店舗（社員・store_page available） */}
      {p.show.storePage && (
        <Card id="store" title="担当店舗" Icon={IconStore} defaultOpen isOpen={isOpen} toggle={toggle}>
          <div className="flex flex-wrap gap-2">
            <span className="rounded-lg border border-white/15 bg-white/10 px-3 py-1.5 text-xs text-white/70">店舗のページへ（準備中）</span>
            {p.show.shifts && <span className="rounded-lg border border-white/15 bg-white/10 px-3 py-1.5 text-xs text-white/70">シフトを見る（準備中）</span>}
          </div>
        </Card>
      )}

      {/* タスク（社員・tasks available） */}
      {p.show.tasks && (
        <Card id="task" title="タスク" Icon={IconTask} defaultOpen
          badge={p.taskCard ? (p.taskCard.overdue > 0 ? `期限切れ ${p.taskCard.overdue}` : `${p.taskCard.open}件`) : undefined}
          isOpen={isOpen} toggle={toggle}>
          {p.taskCard ? (
            <div className="grid grid-cols-3 gap-3">
              <div className="rounded-xl border border-white/10 bg-white/5 p-2.5 text-center">
                <p className="text-[11px] text-white/55">抱えている</p>
                <p className="text-xl font-black text-white">{p.taskCard.open}</p>
              </div>
              <div className="rounded-xl border border-white/10 bg-white/5 p-2.5 text-center">
                <p className="text-[11px] text-white/55">期限切れ</p>
                <p className={`text-xl font-black ${p.taskCard.overdue > 0 ? "text-rose-300" : "text-white/80"}`}>{p.taskCard.overdue}</p>
              </div>
              <div className="rounded-xl border border-white/10 bg-white/5 p-2.5 text-center">
                <p className="text-[11px] text-white/55">今月の完了率</p>
                <p className="text-xl font-black text-emerald-300">{p.taskCard.rate == null ? "—" : p.taskCard.rate + "%"}</p>
              </div>
            </div>
          ) : <Soon feature="タスク" />}
        </Card>
      )}

      {/* クエスト（アルバイト・quests available） */}
      {p.show.quests && (
        <Card id="quests" title="クエスト" Icon={IconStar} defaultOpen isOpen={isOpen} toggle={toggle}><Soon feature="クエスト" /></Card>
      )}

      {/* シフト（アルバイト・shifts available） */}
      {p.show.shifts && p.kind === "part" && (
        <Card id="shift" title="シフト" Icon={IconClock} defaultOpen isOpen={isOpen} toggle={toggle}><Soon feature="シフト" /></Card>
      )}

      {/* 面談シート（本部・エリア長・interview_sheet available） */}
      {p.show.interviewSheet && (
        <Card id="interview" title="面談シート" Icon={IconChat} defaultOpen={false} isOpen={isOpen} toggle={toggle}><Soon feature="面談シート" /></Card>
      )}

      {/* 履歴（実装） */}
      <Card id="history" title="履歴" Icon={IconHistory} defaultOpen={false} badge={`${p.history.length}件`} isOpen={isOpen} toggle={toggle}>
        {p.history.length === 0 ? (
          <p className="text-sm text-white/55">履歴はありません。</p>
        ) : (
          <ul className="space-y-1.5 text-sm">
            {p.history.map((h, i) => (
              <li key={i} className="flex gap-2">
                <span className="w-24 shrink-0 text-white/45">{h.when ?? "—"}</span>
                <span className="text-white/85">{h.text}</span>
              </li>
            ))}
          </ul>
        )}
      </Card>

      {/* 個人情報（本部MASだけ・開いたときにだけ取りに行く＝記録と同時に返す） */}
      {p.show.privateInfo && (
        <Card id="private" title="個人情報" Icon={IconUser} defaultOpen={false} badge="本部（MAS）だけ" isOpen={isOpen} toggle={toggle}>
          <PrivatePanel personId={p.personId} />
        </Card>
      )}

      {/* 手続き（登録リンク出し直し＋準備中） */}
      {p.show.procedures && (
        <Card id="proc" title="手続き" Icon={IconUser} defaultOpen={false} isOpen={isOpen} toggle={toggle}>
          <div className="space-y-3">
            {!p.registered ? (
              <div>
                <p className="mb-1 text-sm text-white/70">登録リンク</p>
                <InviteActions personId={p.personId} personName={p.nickname} hasActiveInvite={p.hasActiveInvite} />
              </div>
            ) : (
              <p className="text-sm text-white/55">この人は登録済みです。</p>
            )}
            <p className="text-xs text-white/45">区分・役職・ランク・所属（異動）は上の「立場」で設定します。アルバイトの退職は店舗ページから店長以上ができます。</p>
            {p.isMas && p.kind === "employee" && p.employmentStatus === "active" && !p.pendingResignation && (
              <div className="border-t border-white/10 pt-3">
                <p className="mb-2 text-sm text-white/70">社員の退職（本部だけ）</p>
                <RetireStaffButton personId={p.personId} name={p.nickname} today={p.today ?? ""} warnings={p.roleWarnings ?? []} />
              </div>
            )}
            {p.isMas && !p.registered && (
              <div className="border-t border-white/10 pt-3">
                <p className="mb-1 text-sm text-white/70">削除（本部だけ）</p>
                <p className="mb-2 text-[11px] text-white/45">まだログイン登録していない人だけ。データが何も無ければ消せます。</p>
                <DeletePersonButton personId={p.personId} name={p.nickname} />
              </div>
            )}
            {p.isMas && (p.employmentStatus === "resigned" || p.pendingResignation) && (
              <div className="border-t border-white/10 pt-3">
                <p className="mb-2 text-sm text-white/70">
                  {p.employmentStatus === "resigned" ? "この人は退職しています。" : `退職予定：${(p.pendingResignation ?? "").replaceAll("-", "/")}`}
                </p>
                <CancelResignButton personId={p.personId} name={p.nickname} />
              </div>
            )}
          </div>
        </Card>
      )}
    </div>
  );
}

// 個人情報パネルの中身。Card が開いているときだけ描画される＝開くたびにマウントされる。
// マウント時に get_person_private を呼ぶので、「開いたまま」で開いたときも必ず記録される。
function PrivatePanel({ personId }: { personId: string }) {
  const [status, setStatus] = useState<"loading" | "error" | "done">("loading");
  const [data, setData] = useState<PrivateInfo>(null);

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const { data: rows, error } = await createClient().rpc("get_person_private", { p_target: personId });
        if (!alive) return;
        if (error) { setStatus("error"); return; }
        const row = Array.isArray(rows) ? rows[0] : rows;
        setData(row ?? { legal_name: null, legal_name_kana: null, email: null, phone: null, birth_date: null });
        setStatus("done");
      } catch {
        if (alive) setStatus("error");
      }
    })();
    return () => { alive = false; };
  }, [personId]);

  if (status === "loading") return <p className="text-sm text-white/55">読み込み中…</p>;
  if (status === "error") return <p className="text-sm text-rose-300">表示できませんでした。</p>;

  const rows: [string, string | null][] = [
    ["本名", data?.legal_name ?? null],
    ["フリガナ", data?.legal_name_kana ?? null],
    ["メール", data?.email ?? null],
    ["電話", data?.phone ?? null],
    ["生年月日", data?.birth_date ?? null],
  ];
  return (
    <>
      <dl className="space-y-1.5 text-sm">
        {rows.map(([k, v]) => (
          <div key={k} className="flex justify-between gap-3">
            <dt className="text-white/55">{k}</dt>
            <dd className="text-right text-white/90">{v || <span className="text-white/35">未登録</span>}</dd>
          </div>
        ))}
      </dl>
      <p className="mt-2 text-[11px] text-white/40">開いたことは記録されます（記録は本部だけが見られます）。</p>
    </>
  );
}
