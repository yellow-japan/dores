import crypto from "node:crypto";

// Google ドライブをサービスアカウントで読む（サーバー専用）。
//  鍵は Vercel の環境変数だけに置く：
//   GOOGLE_SERVICE_ACCOUNT_EMAIL … サービスアカウントのメール
//   GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY … 秘密鍵（PEM。改行は \n でも実改行でも可）
//  共有：代表が、取り込みたいフォルダをこのサービスアカウントのメールに「閲覧者」で共有する。

const TOKEN_URL = "https://oauth2.googleapis.com/token";
// 取り込んだファイルを「処理済み」「要確認」へ移す（親の付け替え）ため、読み取り専用ではなく編集もできる範囲にする。
// ※サービスアカウントは共有されたフォルダ/ファイルにしか触れない（全ドライブを触れるわけではない）。
const SCOPE = "https://www.googleapis.com/auth/drive";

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

// 1フォルダ直下の CSV 一覧（ゴミ箱は除く）
async function listCsvInFolder(folderId: string, token: string): Promise<DriveFile[]> {
  const files: DriveFile[] = [];
  let pageToken: string | undefined;
  do {
    const params = new URLSearchParams({
      q: `'${folderId}' in parents and trashed = false and (mimeType = 'text/csv' or name contains '.csv')`,
      fields: "nextPageToken, files(id, name, modifiedTime)",
      orderBy: "name",
      pageSize: "1000",
      // 既定(corpora=user)は「共有されたフォルダ/ファイル」も含む。個人ドライブ共有はこれが確実
      // （corpora=allDrives だと共有ドライブ向けで、個人共有フォルダの中身を返さないことがある）。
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

// 1フォルダ直下のサブフォルダ（id・名前。ゴミ箱は除く）
export type DriveFolder = { id: string; name: string };
async function listSubfolders(folderId: string, token: string): Promise<DriveFolder[]> {
  const out: DriveFolder[] = [];
  let pageToken: string | undefined;
  do {
    const params = new URLSearchParams({
      q: `'${folderId}' in parents and trashed = false and mimeType = 'application/vnd.google-apps.folder'`,
      fields: "nextPageToken, files(id, name)",
      pageSize: "1000",
      supportsAllDrives: "true",
      includeItemsFromAllDrives: "true",
    });
    if (pageToken) params.set("pageToken", pageToken);
    const res = await fetch(`https://www.googleapis.com/drive/v3/files?${params}`, {
      headers: { authorization: `Bearer ${token}` },
    });
    if (!res.ok) throw new Error(`ドライブのフォルダ一覧取得に失敗しました（${res.status}）。フォルダの共有をご確認ください。`);
    const json = (await res.json()) as { files?: DriveFolder[]; nextPageToken?: string };
    out.push(...(json.files ?? []));
    pageToken = json.nextPageToken;
  } while (pageToken);
  return out;
}

// 取り込み後の移動先フォルダ名
export const DONE_FOLDER = "処理済み";
export const CHECK_FOLDER = "要確認";

// サブフォルダを探す。無ければ作る（親の直下）。id を返す。
export async function ensureSubfolder(parentId: string, name: string, token: string): Promise<string> {
  const subs = await listSubfolders(parentId, token);
  const found = subs.find((f) => f.name === name);
  if (found) return found.id;
  const res = await fetch(`https://www.googleapis.com/drive/v3/files?supportsAllDrives=true&fields=id`, {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify({ name, mimeType: "application/vnd.google-apps.folder", parents: [parentId] }),
  });
  if (!res.ok) throw new Error(`フォルダ「${name}」を作れませんでした（${res.status}）。`);
  return ((await res.json()) as { id: string }).id;
}

// ファイルを別フォルダへ移す（親の付け替えだけ。削除はしない）。
export async function moveFile(fileId: string, newParentId: string, token: string): Promise<void> {
  const g = await fetch(`https://www.googleapis.com/drive/v3/files/${fileId}?fields=parents&supportsAllDrives=true`, {
    headers: { authorization: `Bearer ${token}` },
  });
  if (!g.ok) throw new Error(`ファイルの親の取得に失敗（${g.status}）。`);
  const cur = ((await g.json()) as { parents?: string[] }).parents ?? [];
  if (cur.length === 1 && cur[0] === newParentId) return; // すでにそこにある
  const params = new URLSearchParams({ addParents: newParentId, removeParents: cur.join(","), supportsAllDrives: "true", fields: "id, parents" });
  const res = await fetch(`https://www.googleapis.com/drive/v3/files/${fileId}?${params}`, {
    method: "PATCH",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: "{}",
  });
  if (!res.ok) throw new Error(`ファイルの移動に失敗（${res.status}）。`);
}

// 登録フォルダの直下 ＋ その直下のサブフォルダ（1階層下まで。例：「処理済み」）の CSV 一覧。
//  親フォルダを登録すると、親直下の新しいCSVと「処理済み」内のCSVの両方を読む。
//  同じDriveファイルIDは1回だけ返す（二重取り込み防止は source_file_id 側でも効く）。
//  ※サブフォルダのさらに下（2階層以上）は見ない。
export async function listCsvFiles(folderId: string, token: string): Promise<DriveFile[]> {
  const subs = await listSubfolders(folderId, token);
  // 直下は新しい順（自動取り込みを速くするため先に処理）。サブ（処理済み・要確認など）は後ろ。
  const top = (await listCsvInFolder(folderId, token)).sort((a, b) => (a.modifiedTime < b.modifiedTime ? 1 : -1));
  const sub: DriveFile[] = [];
  for (const s of subs) sub.push(...(await listCsvInFolder(s.id, token)));
  // 同じファイルIDは1回だけ（親とサブに同一IDが見えた場合などの保険）
  const seen = new Set<string>();
  return [...top, ...sub].filter((f) => (seen.has(f.id) ? false : (seen.add(f.id), true)));
}

// このトークンが実際にどのアカウントか（Google が見ている本人）。診断用。
export async function getTokenEmail(token: string): Promise<string | null> {
  try {
    const res = await fetch(`https://www.googleapis.com/drive/v3/about?fields=user(emailAddress)`, {
      headers: { authorization: `Bearer ${token}` },
    });
    if (!res.ok) return null;
    const j = (await res.json()) as { user?: { emailAddress?: string } };
    return j.user?.emailAddress ?? null;
  } catch { return null; }
}

// サービスアカウントがそのフォルダを見えているか（files.get）。診断用。失敗時は Google のエラーをそのまま返す。
export type FolderProbe =
  | { ok: true; id: string; name: string }
  | { ok: false; status: number; message: string };
export async function getFolderMeta(folderId: string, token: string): Promise<FolderProbe> {
  const res = await fetch(`https://www.googleapis.com/drive/v3/files/${folderId}?fields=id,name,mimeType&supportsAllDrives=true`, {
    headers: { authorization: `Bearer ${token}` },
  });
  if (!res.ok) {
    let msg = res.statusText;
    try {
      const body = (await res.json()) as { error?: { message?: string } };
      if (body?.error?.message) msg = body.error.message;
    } catch { /* テキストが取れなければステータスだけ */ }
    return { ok: false, status: res.status, message: msg };
  }
  const j = (await res.json()) as { id: string; name: string };
  return { ok: true, id: j.id, name: j.name };
}

// ファイルの中身（テキスト）
export async function downloadFile(fileId: string, token: string): Promise<string> {
  const res = await fetch(`https://www.googleapis.com/drive/v3/files/${fileId}?alt=media&supportsAllDrives=true`, {
    headers: { authorization: `Bearer ${token}` },
  });
  if (!res.ok) throw new Error(`ファイルの取得に失敗しました（${res.status}）。`);
  return await res.text();
}
