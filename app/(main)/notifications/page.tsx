import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getMe, getIsMas } from "@/lib/data";
import { featureStates, stateOf } from "@/lib/widgets";
import NotificationSettings from "@/components/NotificationSettings";
import NotifHqSettings from "@/components/NotifHqSettings";
import NotifBroadcastTest from "@/components/NotifBroadcastTest";

// 「通知の設定」：1か所に集約。
//   本人＝このスマホで受け取る（許可）＋テスト送信（社員のみ・種類ごとの切替は無し）。
//   会社＝要らない通知をオフ（本部だけ）。
//   区分アルバイト(PART)には出さない。
export default async function NotificationsPage() {
  const supabase = await createClient();
  const [me, states, isMas, partRes] = await Promise.all([
    getMe(supabase),
    featureStates(supabase),
    getIsMas(supabase),
    supabase.rpc("am_i_part"),
  ]);
  const isPart = partRes?.data === true;

  // アルバイトは、シフトが使える会社でだけ（シフトの通知を受け取るため）このスマホの許可だけ出す。使えない会社のアルバイトは出さない。
  const shiftAvail = stateOf(states, "shift") === "available";
  if (isPart && !shiftAvail) redirect("/");

  const notifOn = stateOf(states, "notifications") === "available";
  if (!notifOn) {
    return (
      <div className="space-y-4">
        <h1 className="text-xl font-bold text-white">通知の設定</h1>
        <p className="text-sm text-white/55">通知はまもなく使えます（準備中）。</p>
      </div>
    );
  }

  const vapidKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY ?? "";

  let companySettings: { type: string; enabled: boolean }[] = [];
  let stores: { id: string; name: string }[] = [];
  let people: { id: string; name: string }[] = [];
  if (isMas) {
    const [cs, st, pp] = await Promise.all([
      supabase.rpc("my_company_notification_settings"),
      supabase.from("stores").select("id, name").order("name"),
      supabase.rpc("notification_test_recipients", { p_kind: "all", p_store: null, p_person_ids: null }),
    ]);
    companySettings = (cs.data ?? []) as { type: string; enabled: boolean }[];
    stores = (st.data ?? []) as { id: string; name: string }[];
    people = ((pp.data ?? []) as { person_id: string; display_name: string }[]).map((r) => ({ id: r.person_id, name: r.display_name }));
  }

  return (
    <div className="space-y-5">
      <h1 className="text-xl font-bold text-white">通知の設定</h1>

      {/* 本人（社員） */}
      <section className="rounded-2xl border border-white/12 bg-black/85 p-4 backdrop-blur-md">
        <h2 className="mb-2 text-base font-bold text-white">このスマホで受け取る</h2>
        {me ? (
          <NotificationSettings vapidPublicKey={vapidKey} />
        ) : (
          <p className="text-sm text-white/55">ログインするとスマホで通知を受け取れます。</p>
        )}
      </section>

      {/* 会社（本部だけ） */}
      {isMas && (
        <section className="rounded-2xl border border-white/12 bg-black/85 p-4 backdrop-blur-md">
          <h2 className="text-base font-bold text-white">会社の通知（本部）</h2>
          <p className="mt-1 mb-3 text-sm text-white/60">
            既定は全部オン。<span className="text-white/85">要らないものだけオフ</span>にできます。
            オフにすると、その種類は会社の誰にも送られません。
          </p>
          <NotifHqSettings settings={companySettings} />
          <p className="mt-2 text-[11px] text-white/55">送る時刻などの細かい設定は運営が行います。</p>
        </section>
      )}

      {/* テスト通知を送る（本部だけ） */}
      {isMas && (
        <section className="rounded-2xl border border-white/12 bg-black/85 p-4 backdrop-blur-md">
          <h2 className="mb-2 text-base font-bold text-white">テスト通知を送る</h2>
          <NotifBroadcastTest stores={stores} people={people} />
        </section>
      )}
    </div>
  );
}
