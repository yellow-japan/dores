import { createClient } from "@/lib/supabase/server";
import { getMe, getIsMas } from "@/lib/data";
import { featureStates, stateOf } from "@/lib/widgets";
import NotificationSettings from "@/components/NotificationSettings";
import NotifHqSettings from "@/components/NotifHqSettings";

// 「通知の設定」：1か所に集約。
//   本人＝このスマホで受け取る＋種類ごとON/OFF＋テスト送信（全員）。
//   会社＝要らない通知をオフ（本部だけ）。
export default async function NotificationsPage() {
  const supabase = await createClient();
  const [me, states, isMas] = await Promise.all([
    getMe(supabase),
    featureStates(supabase),
    getIsMas(supabase),
  ]);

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
  let notifPrefs: { type: string; enabled: boolean }[] = [];
  if (me) {
    const { data } = await supabase.rpc("my_notification_prefs");
    notifPrefs = (data ?? []) as { type: string; enabled: boolean }[];
  }

  let companySettings: { type: string; enabled: boolean }[] = [];
  if (isMas) {
    const { data } = await supabase.rpc("my_company_notification_settings");
    companySettings = (data ?? []) as { type: string; enabled: boolean }[];
  }

  return (
    <div className="space-y-5">
      <h1 className="text-xl font-bold text-white">通知の設定</h1>

      {/* 本人（全員） */}
      <section className="rounded-2xl border border-white/12 bg-black/25 p-4 backdrop-blur-md">
        <h2 className="mb-2 text-base font-bold text-white">このスマホで受け取る</h2>
        {me ? (
          <NotificationSettings vapidPublicKey={vapidKey} prefs={notifPrefs} />
        ) : (
          <p className="text-sm text-white/55">ログインするとスマホで通知を受け取れます。</p>
        )}
      </section>

      {/* 会社（本部だけ） */}
      {isMas && (
        <section className="rounded-2xl border border-white/12 bg-black/25 p-4 backdrop-blur-md">
          <h2 className="text-base font-bold text-white">会社の通知（本部）</h2>
          <p className="mt-1 mb-3 text-sm text-white/60">
            既定は全部オン。<span className="text-white/85">要らないものだけオフ</span>にできます。
            オフにすると、その種類は会社の誰にも送られません。
          </p>
          <NotifHqSettings settings={companySettings} />
          <p className="mt-2 text-[11px] text-white/40">送る時刻などの細かい設定は運営が行います。</p>
        </section>
      )}
    </div>
  );
}
