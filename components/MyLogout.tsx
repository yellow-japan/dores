"use client";

import { useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { IconLogout } from "@/components/icons";
import { Card, Button } from "@/components/ui/cream";

// マイページのいちばん下のログアウト。押すと画面の中で「ログアウトしますか？」と聞く（ブラウザの確認の窓は使わない）。
export default function MyLogout() {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  async function signOut() {
    setBusy(true);
    try { await createClient().auth.signOut(); } catch { /* 失敗してもログイン画面へ送る */ }
    window.location.href = "/login";
  }
  return (
    <Card className="flex flex-col gap-3">
      {!asking ? (
        <Button kind="danger" className="w-full" onClick={() => setAsking(true)}>
          <IconLogout className="h-5 w-5" />ログアウト
        </Button>
      ) : (
        <>
          <p className="m-0 text-center text-[15px] font-bold text-ink">ログアウトしますか？</p>
          <div className="grid grid-cols-2 gap-2">
            <Button kind="secondary" onClick={() => setAsking(false)} disabled={busy}>やめる</Button>
            <Button kind="primary" onClick={signOut} disabled={busy}>{busy ? "ログアウト中…" : "ログアウトする"}</Button>
          </div>
        </>
      )}
    </Card>
  );
}
