import { createClient } from "@/lib/supabase/server";
import MeetingForm from "@/components/store/MeetingForm";

export const dynamic = "force-dynamic";

export default async function NewMeetingPage({ searchParams }: { searchParams: Promise<{ s?: string }> }) {
  const sp = await searchParams;
  const supabase = await createClient();
  const storeId = sp.s;
  if (!storeId) return <div className="rounded-[18px] border border-line bg-surface p-6 text-ink shadow-[0_8px_24px_rgba(0,0,0,0.18)]">店舗が指定されていません。</div>;

  const [{ data: store }, { data: types }, { data: asg }] = await Promise.all([
    supabase.from("stores").select("name").eq("id", storeId).maybeSingle(),
    supabase.from("meeting_type").select("id, name, code, template, write_scope").eq("is_active", true).order("sort_order"),
    supabase.from("assignments").select("person_id").eq("store_id", storeId).is("end_on", null),
  ]);
  const ids = [...new Set(((asg ?? []) as { person_id: string }[]).map((a) => a.person_id))];
  let members: { id: string; name: string }[] = [];
  if (ids.length) {
    const { data: ppl } = await supabase.from("people").select("id, display_name").in("id", ids);
    members = ((ppl ?? []) as { id: string; display_name: string }[]).map((p) => ({ id: p.id, name: p.display_name }));
  }
  type Item = { key: string; label: string; type?: string; options?: string[]; metrics?: string[]; default_metric?: string };
  // 書ける種類だけ
  const writable: { id: string; name: string; code: string; template: Item[] }[] = [];
  for (const t of (types ?? []) as { id: string; name: string; code: string; template: Item[] }[]) {
    const { data: can } = await supabase.rpc("can_write_meeting", { p_type: t.id, p_store: storeId, p_dept: null });
    if (can === true) writable.push({ id: t.id, name: t.name, code: t.code, template: Array.isArray(t.template) ? t.template : [] });
  }
  if (writable.length === 0) return <div className="mx-auto mt-2 max-w-md rounded-[18px] border border-line bg-surface p-6 text-ink shadow-[0_8px_24px_rgba(0,0,0,0.18)]">このお店で書けるミーティングの種類がありません。</div>;

  return <MeetingForm storeId={storeId} storeName={store?.name ?? "店舗"} types={writable} members={members} />;
}
