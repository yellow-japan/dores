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
    return <div className="mx-auto mt-2 max-w-md rounded-[18px] border border-line bg-surface p-6 text-ink shadow-[0_8px_24px_rgba(0,0,0,0.18)]">{meta.reason ?? "このリンクは使えません。"}</div>;
  }
  return <TypeCheckTrialForm token={token} storeName={meta.store_name ?? ""} answered={Number(meta.answered ?? 0)} />;
}
