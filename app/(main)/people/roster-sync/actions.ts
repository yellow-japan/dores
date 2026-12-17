"use server";
import { createClient } from "@/lib/supabase/server";

function err(e: { message: string } | null): string | null {
  return e ? e.message.replace(/^.*:\s*/, "") : null;
}

// 名簿取り込みの設定（本部だけ）。スプレッドシートはURLでもIDでもOK。
export async function saveRosterConfig(input: { url: string; sheetStore: string; sheetEmp: string; sheetPart: string; enabled: boolean }) {
  const supabase = await createClient();
  const m = input.url.match(/\/spreadsheets\/d\/([a-zA-Z0-9_-]+)/);
  const id = (m ? m[1] : input.url).trim();
  const { error } = await supabase.rpc("set_roster_sync_config", {
    p_spreadsheet: id, p_store: input.sheetStore, p_emp: input.sheetEmp, p_part: input.sheetPart, p_enabled: input.enabled,
  });
  return { ok: !error, error: err(error) };
}
