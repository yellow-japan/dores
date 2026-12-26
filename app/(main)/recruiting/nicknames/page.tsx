import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { featureStates, stateOf } from "@/lib/widgets";
import { getIsMas } from "@/lib/data";
import LegalNameFix, { type LegalNameRow } from "@/components/recruiting/LegalNameFix";
import { rc } from "@/components/recruiting/ui";

export const dynamic = "force-dynamic";

// 本部だけ：採用から入って、名簿の名前がまだ応募のときの氏名（本名）のままの人。1人ずつニックネームに直す。
export default async function RecruitNicknamesPage() {
  const supabase = await createClient();
  if (stateOf(await featureStates(supabase), "recruiting") !== "available") {
    return <div className="space-y-4"><h1 className={rc.h1}>採用</h1><p className={rc.item + " text-sm text-black/80"}>この会社では採用はまだ使えません。</p></div>;
  }
  if (!(await getIsMas(supabase))) {
    return <div className="space-y-4"><Link href="/recruiting" className={rc.link}>← 採用</Link><p className={rc.item + " text-sm text-black/80"}>この一覧は本部だけが見られます。</p></div>;
  }
  const { data } = await supabase.rpc("recruit_legal_name_people");
  return (
    <div className={rc.screen + " space-y-4"}>
      <Link href="/recruiting" className={rc.link}>← 採用</Link>
      <LegalNameFix rows={(data ?? []) as LegalNameRow[]} />
    </div>
  );
}
