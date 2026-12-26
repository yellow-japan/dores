import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { featureStates, widgetAvailable } from "@/lib/widgets";
import { getTargetOptions } from "@/lib/calendar";
import EventCreateForm from "@/components/calendar/EventCreateForm";

export default async function NewEventPage() {
  const supabase = await createClient();
  const states = await featureStates(supabase);
  if (!widgetAvailable(states, "calendar")) {
    return <div className="space-y-4"><h1 className="dores-title text-xl font-black text-white">予定を作る</h1><p className="rounded-xl bg-black/85 px-3 py-3 text-sm text-white/85">この会社ではカレンダーはまだ使えません。</p></div>;
  }
  const options = await getTargetOptions(supabase);
  if (!options.canManage) {
    return <div className="space-y-4"><h1 className="dores-title text-xl font-black text-white">予定を作る</h1><p className="rounded-xl bg-black/85 px-3 py-3 text-sm text-white/85">予定を作れるのは本部だけです。</p></div>;
  }
  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2">
        <Link href="/calendar" className="text-sm text-white/60 hover:text-white">← カレンダー</Link>
      </div>
      <EventCreateForm options={options} />
    </div>
  );
}
