import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { featureStates, stateOf } from "@/lib/widgets";
import { rc } from "@/components/recruiting/ui";
import { computeValidation, TYPES, V4_RULES, VALIDATION_RULES, type TypeKey, type ValidationData } from "@/lib/type-check";
import TypeCheckLinkAdmin from "@/components/recruiting/TypeCheckLinkAdmin";

// 診断のたしかめ（本部だけ）。スタッフ用の診断リンク＋診断がうまく働いているかの割合。名前は出さない。
export const dynamic = "force-dynamic";
const ORDER: TypeKey[] = ["sun", "support", "care", "challenge", "steady"];
const pct = (r: number | null) => (r == null ? "—" : `${Math.round(r * 100)}%`);

export default async function TypeCheckValidationPage() {
  const supabase = await createClient();
  const back = <Link href="/recruiting/stats" className={rc.link}>← 採用の分析</Link>;
  if (stateOf(await featureStates(supabase), "recruit_type_check") !== "available") {
    return <div className={rc.screen + " space-y-3"}>{back}<p className={rc.item + " text-sm"}>この会社ではタイプ診断はまだ使えません。</p></div>;
  }
  const { data: isMas } = await supabase.rpc("is_mas");
  if (isMas !== true) {
    return <div className={rc.screen + " space-y-3"}>{back}<p className={rc.item + " text-sm"}>診断のたしかめを見られるのは本部だけです。</p></div>;
  }

  const [{ data: raw }, { data: stores }, { data: links }] = await Promise.all([
    supabase.rpc("type_check_validation_data"),
    supabase.from("stores").select("id, name, status").neq("status", "closed").order("store_code"),
    supabase.from("type_check_trial_links").select("id, store_id, expires_at, revoked_at, created_at").order("created_at", { ascending: false }).limit(30),
  ]);
  const v = computeValidation((raw ?? { responses: [], pairs: [] }) as ValidationData);
  const storeList = ((stores ?? []) as { id: string; name: string }[]).map((s) => ({ id: s.id, name: s.name }));
  const storeName = new Map(storeList.map((s) => [s.id, s.name]));
  const linkRows = ((links ?? []) as { id: string; store_id: string; expires_at: string; revoked_at: string | null }[]).map((l) => ({
    id: l.id, store: storeName.get(l.store_id) ?? "—", expires: l.expires_at.slice(0, 10),
    active: !l.revoked_at && new Date(l.expires_at) > new Date(),
  }));

  return (
    <div className={rc.screen + " space-y-4"}>
      <div className="flex items-center gap-2">{back}<h1 className={rc.h1}>診断のたしかめ</h1></div>
      <p className="text-xs text-black/60">タイプ診断 v4 がうまく働いているかを見る画面です（本部だけ）。名前は出さず、件数と割合だけです。v4 の答え {v.v4Count} 件（判定できた {v.judgedCount} 件）。</p>

      <TypeCheckLinkAdmin stores={storeList} links={linkRows} />

      <section className={rc.cardLg + " space-y-2"}>
        <h2 className={rc.h2}>① 診断と見立てが合った割合</h2>
        <p className="text-sm text-black">全体：<b>{pct(v.agreement.rate)}</b>（{v.agreement.match} / {v.agreement.total} 人）</p>
        <div className="grid grid-cols-1 gap-1 sm:grid-cols-2">
          {ORDER.map((k) => {
            const t = v.agreement.byType[k];
            return <p key={k} className="text-xs text-black/75">{TYPES[k].emoji} {TYPES[k].name}：{pct(t.total ? t.match / t.total : null)}（{t.match} / {t.total}）</p>;
          })}
        </div>
        <p className="text-[11px] text-black/45">店長の見立てが、診断のメインタイプに入っていれば「合った」。タイプ別は診断のメインで分けています。判定できない人は数えません。</p>
      </section>

      <section className={rc.cardLg + " space-y-2"}>
        <h2 className={rc.h2}>② 問題ごとの答えの分かれ方・飛ばされた割合・③ メインと同じだった割合</h2>
        <p className="text-xs text-black/60">⚠ ＝1つの答えに {Math.round(VALIDATION_RULES.SKEW_SHARE * 100)}% 以上集まった問題（効いていない）／− ＝飛ばされた割合が {Math.round(VALIDATION_RULES.SKIP_SHARE * 100)}% 以上／▼ ＝選んだ答えのタイプが最終メインと同じだった割合が {Math.round(VALIDATION_RULES.LOW_HIT * 100)}% 未満（入れ替え候補）。</p>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[520px] text-xs text-black">
            <thead><tr className="text-black/60">
              <th className="px-1 py-1 text-left">問題</th>
              {ORDER.map((k) => <th key={k} className="px-1 py-1">{TYPES[k].emoji}</th>)}
              <th className="px-1 py-1">集まり</th><th className="px-1 py-1">飛ばし</th><th className="px-1 py-1">メイン一致</th>
            </tr></thead>
            <tbody>
              {v.questions.map((q) => (
                <tr key={q.id} className="border-t border-black/10">
                  <td className="px-1 py-1">{q.id} {q.q}</td>
                  {ORDER.map((k) => <td key={k} className="px-1 py-1 text-center">{q.n ? q.picked[k] : "—"}</td>)}
                  <td className={`px-1 py-1 text-center ${q.skewed ? "font-bold text-rose-700" : ""}`}>{pct(q.topShare)}{q.skewed && " ⚠"}</td>
                  <td className={`px-1 py-1 text-center ${q.manySkips ? "font-bold text-rose-700" : ""}`}>{pct(q.skipShare)}{q.manySkips && " −"}</td>
                  <td className={`px-1 py-1 text-center ${q.lowHit ? "font-bold text-rose-700" : ""}`}>{pct(q.hitRate)}{q.lowHit && " ▼"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="text-[11px] text-black/45">タイプの列は、その答えが選ばれた数。</p>
      </section>

      <section className={rc.cardLg + " space-y-1"}>
        <h2 className={rc.h2}>④ 2回答えた人で、メインが同じだった割合</h2>
        <p className="text-sm text-black"><b>{pct(v.retest.rate)}</b>（{v.retest.same} / {v.retest.people} 人）</p>
        <p className="text-[11px] text-black/45">応募のときと試しのとき、または試しを2回（1〜2週あけて）。最後の2回を比べています（判定できない回は除く）。</p>
      </section>

      <section className={rc.cardLg + " space-y-1"}>
        <h2 className={rc.h2}>⑤ 「バランス」のしきい値を変えたら</h2>
        <div className="grid grid-cols-2 gap-1 sm:grid-cols-4">
          {v.balanceSim.map((b) => (
            <p key={b.threshold} className={`text-xs ${b.current ? "font-bold text-black" : "text-black/75"}`}>
              いちばん多いタイプ {Math.round(b.threshold * 100)}% 以下：{b.count} 人{v.judgedCount ? `（${Math.round((b.count / v.judgedCount) * 100)}%）` : ""}{b.current && " ← 今"}
            </p>
          ))}
        </div>
        <p className="text-[11px] text-black/45">今のしきい値：判定は {V4_RULES.MIN_ANSWERED} 問以上・バランスはいちばん多いタイプの割合 {Math.round(V4_RULES.BALANCE_RATIO * 100)}% 以下・速すぎは1問 {V4_RULES.SPEED_PER_Q} 秒未満・同じ位置ばかりは {Math.round(V4_RULES.PATTERN_SHARE * 100)}% 以上。試した結果を見て v4.1 で直します。</p>
      </section>
    </div>
  );
}
