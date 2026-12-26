import LogoutButton from "@/components/LogoutButton";
import Dock from "@/components/Dock";
import PwaBoot from "@/components/PwaBoot";
import { bgImageStyle } from "@/lib/bg-image";
import NotificationBell from "@/components/NotificationBell";

type Props = {
  companyName: string;
  storeName?: string | null;
  backgroundUrl: string;
  showReport?: boolean;
  showTasks?: boolean;
  showCalendar?: boolean;
  showShift?: boolean;
  showPrivate?: boolean;
  showBell?: boolean;
  bgDim?: boolean;
  children: React.ReactNode;
};

// 全画面共通の枠：背景イラスト＋暗い膜／上部「DO'reS｜会社名＋店舗名」／下部ドック
// bgDim（本人設定「背景を薄くする」）がオンのときは、背景をぼかして暗い膜を濃くする。
// 背景とドックは body の直下に置く（transform のある親の中だと fixed がずれるため）。
// 背景の高さは 100lvh（globals.css の .dores-bg）＝ iPhone でアドレスバーが縮んでも、どこまでスクロールしても絵が見える。
export default function AppShell({ companyName, storeName, backgroundUrl, showReport, showTasks, showCalendar, showShift, showPrivate, showBell, bgDim, children }: Props) {
  const bg = bgImageStyle(backgroundUrl);
  return (
    <>
      {/* 背景イラスト（薄くする設定のときは少し拡大してぼかす） */}
      <div
        aria-hidden
        className={`dores-bg -z-10 bg-cover bg-center ${bg.className} ${bgDim ? "scale-105 blur-md" : ""}`}
        style={bg.style}
      />
      {/* 文字が読めるよう暗い膜。薄くする設定のときは濃いめ */}
      <div aria-hidden className={`dores-bg -z-10 ${bgDim ? "bg-black/75" : "bg-gradient-to-b from-black/40 via-black/25 to-black/50"}`} />

      <div className="relative min-h-dvh overflow-x-hidden">

      {/* 上部バー */}
      <header className="sticky top-0 z-20 flex items-center gap-3 px-4 pt-[max(10px,env(safe-area-inset-top))] pb-2">
        <div className="flex min-h-[44px] flex-1 items-center gap-2 rounded-2xl border border-white/15 bg-black/70 px-3">
          <span className="text-base font-black tracking-wide text-white">DO&rsquo;reS</span>
          <span className="text-white/55">｜</span>
          <span className="truncate text-sm font-bold text-white/90">{companyName}</span>
          {storeName && (
            <span className="ml-auto truncate rounded-full border border-white/15 bg-white/10 px-2.5 py-1 text-xs font-medium text-white/85">
              {storeName}
            </span>
          )}
        </div>
        {showBell && <NotificationBell />}
        <LogoutButton />
      </header>

      {/* 本体（下はドックに隠れないよう、ドックの高さ＋安全余白ぶん空ける） */}
      <main className="mx-auto w-full max-w-3xl px-4 pt-1 pb-[calc(130px+env(safe-area-inset-bottom))]">
        {children}
      </main>
      </div>

      <Dock showReport={showReport} showTasks={showTasks} showCalendar={showCalendar} showShift={showShift} showPrivate={showPrivate} />
      <PwaBoot />
    </>
  );
}
