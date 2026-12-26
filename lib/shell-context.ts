import { cache } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { fetchShellContext, type ShellContext } from "@/lib/shell-context-core";

export type { ShellContext };

// 画面の枠に要る「自分の」情報。layout とホームで同じ結果を使い回す（1回のリクエストの中で1回だけ聞く）。
// 関数がまだ本番に無い（SQL の Run 前）・失敗したときは null → 呼ぶ側は今までのやり方で動く。
export const getShellContext = cache(async (supabase: SupabaseClient): Promise<ShellContext | null> => fetchShellContext(supabase));
