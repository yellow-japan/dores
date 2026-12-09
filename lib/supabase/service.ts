import { createClient as createSbClient } from "@supabase/supabase-js";

// service_role キーを使うサーバー専用クライアント（cron の自動取り込みだけで使う）。
//  絶対にブラウザ／クライアントコンポーネントから読み込まないこと。
//  環境変数：SUPABASE_SERVICE_ROLE_KEY（Vercel のサーバー側だけに置く）。
export function createServiceClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY!;
  return createSbClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}
