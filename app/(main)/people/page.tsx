import { createClient } from "@/lib/supabase/server";
import InviteActions from "@/components/people/InviteActions";

/**
 * 人材（登録リンク）画面。
 * 見える範囲（MAS=全員 / LEA=自店 / AREA=担当エリア）の人を、店舗ごとに
 * 「未登録 / リンク送付済み / 登録済み」で表示し、未登録には登録リンクを出せる。
 * 表示の主役はニックネーム（display_name）。本名はここには出さない（本人とMASだけ）。
 */
type Person = {
  id: string;
  display_name: string;
  employee_code: string;
  auth_user_id: string | null;
  employment_status: string;
};

export default async function PeoplePage() {
  const supabase = await createClient();

  const [peopleRes, asgRes, invRes] = await Promise.all([
    supabase
      .from("people")
      .select("id, display_name, employee_code, auth_user_id, employment_status")
      .neq("employment_status", "resigned"),
    supabase
      .from("assignments")
      .select("person_id, stores(name)")
      .is("end_on", null)
      .not("store_id", "is", null),
    supabase.from("registration_invites").select("person_id").eq("status", "active"),
  ]);

  const people = (peopleRes.data ?? []) as Person[];
  const storeByPerson = new Map<string, string>();
  for (const a of (asgRes.data ?? []) as unknown as { person_id: string; stores: { name: string } | null }[]) {
    if (!storeByPerson.has(a.person_id) && a.stores?.name) storeByPerson.set(a.person_id, a.stores.name);
  }
  const activeInvite = new Set((invRes.data ?? []).map((r) => r.person_id));

  // 店舗ごとにまとめる
  const groups = new Map<string, Person[]>();
  for (const p of people) {
    const store = storeByPerson.get(p.id) ?? "所属なし";
    if (!groups.has(store)) groups.set(store, []);
    groups.get(store)!.push(p);
  }
  const storeNames = [...groups.keys()].sort((a, b) => (a === "所属なし" ? 1 : b === "所属なし" ? -1 : a.localeCompare(b, "ja")));

  const totalReg = people.filter((p) => p.auth_user_id).length;

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-black text-white">人材（登録リンク）</h1>
        <p className="mt-1 text-sm text-white/70">
          登録済み {totalReg} / {people.length} 人。未登録の人に、本人専用の登録リンクを出せます。
        </p>
      </div>

      {people.length === 0 && (
        <p className="rounded-xl bg-white/10 px-3 py-3 text-sm text-white/80">
          表示できる人がいません。（店長・本部の権限で見られる人が対象です）
        </p>
      )}

      {storeNames.map((store) => {
        const list = groups.get(store)!;
        const reg = list.filter((p) => p.auth_user_id).length;
        return (
          <section key={store} className="rounded-2xl border border-white/12 bg-black/25 p-4 backdrop-blur-md">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-base font-bold text-white">{store}</h2>
              <span className="rounded-full bg-white/10 px-2.5 py-1 text-xs text-white/80">
                {reg} / {list.length} 登録済み
              </span>
            </div>
            <ul className="space-y-3">
              {list
                .slice()
                .sort((a, b) => Number(!!a.auth_user_id) - Number(!!b.auth_user_id))
                .map((p) => {
                  const registered = !!p.auth_user_id;
                  const sent = !registered && activeInvite.has(p.id);
                  return (
                    <li key={p.id} className="rounded-xl bg-white/5 p-3">
                      <div className="flex items-center gap-2">
                        <span className="font-bold text-white">{p.display_name}</span>
                        <span className="text-[11px] text-white/40">{p.employee_code}</span>
                        <span
                          className={[
                            "ml-auto rounded-full px-2 py-0.5 text-[11px] font-medium",
                            registered
                              ? "bg-emerald-400/20 text-emerald-200"
                              : sent
                                ? "bg-sky-400/20 text-sky-200"
                                : "bg-white/10 text-white/70",
                          ].join(" ")}
                        >
                          {registered ? "登録済み" : sent ? "リンク送付済み" : "未登録"}
                        </span>
                      </div>
                      {!registered && (
                        <div className="mt-2">
                          <InviteActions
                            personId={p.id}
                            personName={p.display_name}
                            hasActiveInvite={sent}
                          />
                        </div>
                      )}
                    </li>
                  );
                })}
            </ul>
          </section>
        );
      })}
    </div>
  );
}
