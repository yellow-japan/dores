import { createClient } from "@/lib/supabase/server";
import { jstDate, monthStart } from "@/lib/store-page";
import { PL_ENTRY_FIRST_MONTH, type PlEntryStatus } from "@/lib/pl-entry";
import PlEntryStatusView from "@/components/store/PlEntryStatusView";
import { Card } from "@/components/ui/cream";

export const dynamic = "force-dynamic";

// PL の入力状況（本部・SV・店長・本部が任せた人）：たてに店（エリアごと）、よこに月。入れられる店だけ出る（can_edit_pl）。
export default async function PlEntryPage({ searchParams }: { searchParams: Promise<{ fc?: string }> }) {
  const sp = await searchParams;
  const supabase = await createClient();
  const fc = sp.fc === "1";
  const to = monthStart(jstDate());
  const [{ data, error }, { data: isMas }] = await Promise.all([
    supabase.rpc("pl_entry_status", { p_from: PL_ENTRY_FIRST_MONTH, p_to: to, p_fc: fc }),
    supabase.rpc("is_mas"),
  ]);
  const status = (data ?? { stores: [], cells: [] }) as PlEntryStatus;
  if (error || status.stores.length === 0) {
    return <Card className="mx-auto mt-2 max-w-md">PLを入れられるお店がありません（入れられるのは店長・SV・本部と、本部が入力を任せた人です）。</Card>;
  }
  return <PlEntryStatusView status={status} from={PL_ENTRY_FIRST_MONTH} to={to} fc={fc} isMas={isMas === true} />;
}
