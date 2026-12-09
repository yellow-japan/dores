import crypto from "node:crypto";

// Google ドライブをサービスアカウントで読む（サーバー専用）。
//  鍵は Vercel の環境変数だけに置く：
//   GOOGLE_SERVICE_ACCOUNT_EMAIL … サービスアカウントのメール
//   GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY … 秘密鍵（PEM。改行は \n でも実改行でも可）
//  共有：代表が、取り込みたいフォルダをこのサービスアカウントのメールに「閲覧者」で共有する。

const TOKEN_URL = "https://oauth2.googleapis.com/token";
const SCOPE = "https://www.googleapis.com/auth/drive.readonly";

export function driveConfigured(): boolean {
  return !!process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL && !!process.env.GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY;
}

function b64url(input: Buffer | string): string {
  return Buffer.from(input).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

// 秘密鍵を正しいPEMに整える。環境変数に入れる際の改行崩れに強くする：
//  ・そのままのPEM（実改行）もOK
//  ・\n を含む1行形式もOK（実改行に戻す）
//  ・BEGIN が見当たらなければ base64 とみなしてデコード（貼り付けで崩れない一番安全な形）
function normalizePrivateKey(raw: string): string {
  const s = raw.trim();
  if (!s) return s;
  if (s.includes("BEGIN")) return s.replace(/\\n/g, "\n");
  // base64（PEM全体をbase64化したもの）
  try {
    const decoded = Buffer.from(s.replace(/\s+/g, ""), "base64").toString("utf8");
    if (decoded.includes("BEGIN")) return decoded.replace(/\\n/g, "\n");
  } catch {
    // fallthrough
  }
  return s.replace(/\\n/g, "\n");
}

let cached: { token: string; exp: number } | null = null;

export async function getAccessToken(): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  if (cached && cached.exp - 60 > now) return cached.token;

  const email = process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL!;
  const key = normalizePrivateKey(process.env.GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY ?? "");
  const header = b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claim = b64url(JSON.stringify({ iss: email, scope: SCOPE, aud: TOKEN_URL, iat: now, exp: now + 3600 }));
  const signed = `${header}.${claim}`;
  const signature = b64url(crypto.sign("RSA-SHA256", Buffer.from(signed), key));
  const jwt = `${signed}.${signature}`;

  const res = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: jwt }),
  });
  if (!res.ok) throw new Error(`Google 認証に失敗しました（${res.status}）。サービスアカウントの設定をご確認ください。`);
  const json = (await res.json()) as { access_token: string; expires_in: number };
  cached = { token: json.access_token, exp: now + (json.expires_in ?? 3600) };
  return json.access_token;
}

export type DriveFile = { id: string; name: string; modifiedTime: string };

// フォルダ直下の CSV 一覧（ゴミ箱は除く）
export async function listCsvFiles(folderId: string, token: string): Promise<DriveFile[]> {
  const files: DriveFile[] = [];
  let pageToken: string | undefined;
  do {
    const params = new URLSearchParams({
      q: `'${folderId}' in parents and trashed = false and (mimeType = 'text/csv' or name contains '.csv')`,
      fields: "nextPageToken, files(id, name, modifiedTime)",
      orderBy: "name",
      pageSize: "1000",
      supportsAllDrives: "true",
      includeItemsFromAllDrives: "true",
    });
    if (pageToken) params.set("pageToken", pageToken);
    const res = await fetch(`https://www.googleapis.com/drive/v3/files?${params}`, {
      headers: { authorization: `Bearer ${token}` },
    });
    if (!res.ok) throw new Error(`ドライブの一覧取得に失敗しました（${res.status}）。フォルダの共有をご確認ください。`);
    const json = (await res.json()) as { files?: DriveFile[]; nextPageToken?: string };
    files.push(...(json.files ?? []));
    pageToken = json.nextPageToken;
  } while (pageToken);
  return files;
}

// ファイルの中身（テキスト）
export async function downloadFile(fileId: string, token: string): Promise<string> {
  const res = await fetch(`https://www.googleapis.com/drive/v3/files/${fileId}?alt=media&supportsAllDrives=true`, {
    headers: { authorization: `Bearer ${token}` },
  });
  if (!res.ok) throw new Error(`ファイルの取得に失敗しました（${res.status}）。`);
  return await res.text();
}
