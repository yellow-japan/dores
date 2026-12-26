"use server";
// ライブラリーの操作。中身は全部 DB の関数（RPC）。見てよいか・作ってよいかは関数の中で確かめる。
import { createClient } from "@/lib/supabase/server";
import type { Audience, Block, Template } from "@/lib/library";
const err = (e: { message: string } | null) => (e ? e.message.replace(/^.*:\s*/, "") : null);

export type SavePageInput = {
  id: string | null; categoryId: string; template: Template; title: string; summary: string; blocks: Block[]; tags: string[];
  audience: Audience; requireRead: boolean; requireApproval: boolean; subcategoryIds: string[]; coverPath: string | null;
};
// 下書きを保存（新しいページは作る）。返り値はページの id
export async function savePage(i: SavePageInput) {
  const sb = await createClient();
  const { data, error } = await sb.rpc("library_save_page", {
    p_id: i.id, p_category: i.categoryId, p_template: i.template, p_title: i.title, p_summary: i.summary, p_blocks: i.blocks,
    p_tags: i.tags, p_audience: i.audience, p_require_read: i.requireRead, p_require_approval: i.requireApproval,
    p_subcategories: i.subcategoryIds, p_cover_path: i.coverPath,
  });
  return { ok: !error, error: err(error), id: typeof data === "string" ? data : null };
}
export async function publishPage(i: { id: string; note?: string }) {
  const sb = await createClient();
  const { data, error } = await sb.rpc("library_publish_page", { p_id: i.id, p_change_note: i.note ?? null });
  return { ok: !error, error: err(error), version: typeof data === "number" ? data : null };
}
export async function archivePage(i: { id: string; archived: boolean }) {
  const sb = await createClient();
  const { error } = await sb.rpc("library_archive_page", { p_id: i.id, p_archived: i.archived });
  return { ok: !error, error: err(error) };
}
export async function markRead(i: { id: string }) {
  const sb = await createClient();
  const { data, error } = await sb.rpc("library_mark_read", { p_id: i.id });
  return { ok: !error, error: err(error), readAt: typeof data === "string" ? data : null };
}
export async function saveCategory(i: { id: string | null; parentId: string | null; name: string; defaultAudience?: Audience | null; defaultNotify?: boolean | null; defaultTemplate?: Template | null }) {
  const sb = await createClient();
  const { data, error } = await sb.rpc("library_save_category", {
    p_id: i.id, p_parent: i.parentId, p_name: i.name, p_default_audience: i.defaultAudience ?? null,
    p_default_notify: i.defaultNotify ?? null, p_default_template: i.defaultTemplate ?? null,
  });
  return { ok: !error, error: err(error), id: typeof data === "string" ? data : null };
}
export async function archiveCategory(i: { id: string; archived: boolean }) {
  const sb = await createClient();
  const { error } = await sb.rpc("library_archive_category", { p_id: i.id, p_archived: i.archived });
  return { ok: !error, error: err(error) };
}
export async function moveCategory(i: { id: string; dir: -1 | 1 }) {
  const sb = await createClient();
  const { error } = await sb.rpc("library_move_category", { p_id: i.id, p_dir: i.dir });
  return { ok: !error, error: err(error) };
}
// 写真の期限つきリンク（エディタで入れた直後に見せる用）
export async function signPaths(i: { paths: string[] }) {
  const sb = await createClient();
  const list = [...new Set(i.paths.filter(Boolean))];
  if (list.length === 0) return {} as Record<string, string>;
  const { data } = await sb.storage.from("library").createSignedUrls(list, 60 * 60);
  const map: Record<string, string> = {};
  for (const r of data ?? []) if (r.path && r.signedUrl) map[r.path] = r.signedUrl;
  return map;
}
