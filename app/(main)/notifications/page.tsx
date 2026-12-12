import { createClient } from "@/lib/supabase/server";
import { getIsMas } from "@/lib/data";
import NotifHqSettings from "@/components/NotifHqSettings";

// 「通知の設定」(本部)：会社で要らない通知をオフにできる。既定は6種類ともオン。
//   時刻など細かい設定は運営のまま。本人は自分の分を「わたし」で切れる。
export default async function NotificationsAdminPage() {
  const supabase = await createClient();
  const isMas = await getIsMas(supabase);
  if (!isMas) {
    return (
      <div className="space-y-4">
        <h1 className="text-xl font-bold text-white">通知の設定</h1>
        <p className="text-sm text-white/80">これを使えるのは本部だけです。</p>
      </div>
    );
  }

  const { data } = await supabase.rpc("my_company_notification_settings");
  const settings = (data ?? []) as { type: string; enabled: boolean }[];

  return (
    <div className="space-y-4">
      <h1 className="text-xl font-bold text-white">通知の設定</h1>
      <p className="text-sm text-white/65">
        会社の通知です。既定は全部オン。<span className="text-white/85">要らないものだけオフ</span>にできます。
        オフにすると、その種類は会社の誰にも送られません。
      </p>
      <NotifHqSettings settings={settings} />
      <p className="text-[11px] text-white/40">
        送る時刻などの細かい設定は運営が行います。社員は自分の分を「わたし」の画面で切れます。
      </p>
    </div>
  );
}
