"use server";
import { createClient } from "@/lib/supabase/server";
import { scoreTypeCheck, typeCheckComplete, TYPE_CHECK_VERSION, type V4Picks, type V4Positions } from "@/lib/type-check";

// タイプ診断 v4：スタッフで試す・見立て・リンク。権限は全部 DB 関数が見る。
function err(e: { message: string } | null): string | null {
  return e ? e.message.replace(/^.*:\s*/, "") : null;
}

// スタッフで試す：答えを送る。結果はここで計算し直す（画面の値は使わない）。本人には結果を返さない。
export async function submitTypeCheckTrial(token: string, picks: V4Picks, positions: V4Positions, durationSec: number) {
  if (!typeCheckComplete(picks)) return { ok: false, error: "18問すべてで、近い・遠いを1つずつ選んでください。" };
  const dur = Number(durationSec) || 0;
  const result = scoreTypeCheck({ version: TYPE_CHECK_VERSION, picks, durationSec: dur, positions });
  const supabase = await createClient();
  const { error } = await supabase.rpc("submit_type_check_trial", {
    p_token: token, p_answers: { version: TYPE_CHECK_VERSION, picks, positions, durationSec: dur }, p_result: result,
  });
  return { ok: !error, error: err(error) };
}

// 見立て（店長）
export async function saveTypeCheckRating(personId: string, typeKey: string) {
  const supabase = await createClient();
  const { error } = await supabase.rpc("set_type_check_rating", { p_person: personId, p_type: typeKey });
  return { ok: !error, error: err(error) };
}

// 本部：スタッフ用の診断リンクを作る／止める
export async function createTrialLink(storeId: string, days: number) {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("create_type_check_trial_link", { p_store: storeId, p_days: days });
  return { ok: !error, error: err(error), token: (data as string | null) ?? null };
}
export async function revokeTrialLink(linkId: string) {
  const supabase = await createClient();
  const { error } = await supabase.rpc("revoke_type_check_trial_link", { p_link: linkId });
  return { ok: !error, error: err(error) };
}
