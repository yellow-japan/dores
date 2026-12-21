import { createClient } from "@/lib/supabase/server";
import TypeCheckTrialForm from "@/components/recruiting/TypeCheckTrialForm";

// スタッフで試す（ログインしたその店のスタッフ）。リンク ?t=合言葉。結果は本人に見せない。
export const dynamic = "force-dynamic";

export default async function TypeCheckTrialPage({ searchParams }: { searchParams: Promise<{ t?: string }> }) {
  const sp = await searchParams;
  const token = sp.t ?? "";
  const supabase = await createClient();
  const { data } = await supabase.rpc("type_check_trial_meta", { p_token: token });
  const meta = (data ?? { valid: false }) as { valid: boolean; reason?: string; store_name?: string; answered?: number };
  if (!meta.valid) {
    return <div className="mx-auto max-w-md p-6 text-white/80">{meta.reason ?? "このリンクは使えません。"}</div>;
  }
  return <TypeCheckTrialForm token={token} storeName={meta.store_name ?? ""} answered={Number(meta.answered ?? 0)} />;
}
